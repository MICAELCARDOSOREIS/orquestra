/**
 * Gerenciador de sessões PTY reais (`node-pty`) por card de terminal.
 *
 * Mantém:
 * - reuso de sessão ativa ao alternar entre workspaces (sem matar agentes em andamento);
 * - buffer circular limitado (120 KB) para replay imediato ao voltar ao workspace;
 * - unload explícito de todos os PTYs de um workspace para economia de RAM (11 GiB);
 * - injeção de `~/.local/bin` no PATH para garantir CLIs via fnm/usuário no Linux.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
	ActivePtyInfo,
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
	RemoteSpaceConfig,
} from "../shared/types.ts";
import {
	type AgentActivity,
	type AgentSignal,
	type AgentState,
	findLastMatchingLine,
	resolveAgentState,
	type TerminalMatch,
} from "../shared/agent-activity.ts";
import { TerminalStatusReader, usesProgress } from "./terminal-status.ts";
import type { PersistentBackend } from "./persistent-sessions.ts";
import { buildRemoteSpawnSpec, killTmuxSession, type RemoteExecutor } from "./remote-spaces.ts";

export interface PtyProcess {
	readonly pid: number;
	write(data: string): void;
	resize(cols: number, rows: number): void;
	kill(signal?: string): void;
	onData(listener: (data: string) => void): { dispose(): void } | void;
	onExit(listener: (ev: { exitCode: number; signal?: number }) => void): { dispose(): void } | void;
}

export interface PtySpawnOptions {
	name: string;
	cols: number;
	rows: number;
	cwd: string;
	env: Record<string, string>;
}

export type PtySpawner = (file: string, args: string[], options: PtySpawnOptions) => PtyProcess;

interface ManagedSession {
	nodeId: string;
	workspaceId: string;
	pty: PtyProcess;
	token: string;
	remote?: RemoteSpaceConfig;
	/** Vive no tmux do Orquestra: fechar o app só desconecta. */
	persistent: boolean;
	panePid?: number;
	replayChunks: string[];
	replayLength: number;
	totalChars: number;
	lastOutputAt: number;
	/** Última saída que não é eco de digitação nem redesenho por redimensionamento. */
	lastActivityAt: number;
	lastUserEventAt: number;
	signal?: AgentSignal;
	reported?: Pick<AgentActivity, "state" | "since">;
	detectedSessionId?: string;
	sessionScanTail: string;
	readonly status: TerminalStatusReader;
	/** O agente avisou pelo terminal que espera o usuário. Prevalece até ele mesmo avisar outra coisa. */
	blocked: boolean;
	dataDisposable?: { dispose(): void } | void;
	exitDisposable?: { dispose(): void } | void;
}

interface ExitedReplaySnapshot {
	replay: string;
	totalChars: number;
	exitedAt: number;
}

const MAX_REPLAY_CHARS = 120_000;
const MAX_EXITED_REPLAYS = 32;
const ECHO_WINDOW_MS = 300;
const MAX_PROCESS_TREE_SIZE = 128;
const MAX_PROCESS_CMD_CHARS = 200;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CLAUDE_RESUME_RE = /\bclaude\b[^\r\n]{0,80}--resume\s+([a-zA-Z0-9._:-]{4,128})/i;
const CODEX_RESUME_RE = /\bcodex\b[^\r\n]{0,80}\bresume\s+([a-zA-Z0-9._:-]{4,128})/i;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_ESCAPE_RE, "");
}

export function extractSessionIdFromOutput(text: string): string | null {
	const plain = stripAnsi(text);
	const claudeMatch = CLAUDE_RESUME_RE.exec(plain);
	if (claudeMatch?.[1]) return claudeMatch[1];
	const codexMatch = CODEX_RESUME_RE.exec(plain);
	if (codexMatch?.[1]) return codexMatch[1];
	return null;
}

function appendReplayChunk(session: ManagedSession, data: string): void {
	if (!data) return;
	if (data.length >= MAX_REPLAY_CHARS) {
		session.replayChunks = [data.slice(-MAX_REPLAY_CHARS)];
		session.replayLength = MAX_REPLAY_CHARS;
		return;
	}
	session.replayChunks.push(data);
	session.replayLength += data.length;
	while (session.replayLength > MAX_REPLAY_CHARS && session.replayChunks.length > 0) {
		const first = session.replayChunks[0]!;
		const excess = session.replayLength - MAX_REPLAY_CHARS;
		if (first.length <= excess) {
			session.replayChunks.shift();
			session.replayLength -= first.length;
		} else {
			session.replayChunks[0] = first.slice(excess);
			session.replayLength = MAX_REPLAY_CHARS;
		}
	}
}

function getReplayText(session: ManagedSession): string {
	if (session.replayChunks.length === 0) return "";
	if (session.replayChunks.length === 1) return session.replayChunks[0]!;
	const joined = session.replayChunks.join("");
	session.replayChunks = [joined];
	session.replayLength = joined.length;
	return joined;
}

function sliceSinceOffset(replay: string, totalChars: number, offset: number): string {
	const delta = totalChars - offset;
	if (delta <= 0) return "";
	if (delta >= replay.length) return replay;
	return replay.slice(replay.length - delta);
}

function isOnlyPromptEcho(delta: string, echoPrompt?: string): boolean {
	if (!echoPrompt) return false;
	const cleanPrompt = echoPrompt.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
	if (!cleanPrompt) return false;
	const cleanDelta = stripAnsi(delta).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
	if (!cleanDelta) return true;
	return cleanDelta === cleanPrompt || cleanPrompt.startsWith(cleanDelta);
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

interface ProcStatEntry {
	pid: number;
	ppid: number;
	name: string;
	state: string;
}

function parseProcStat(raw: string): ProcStatEntry | null {
	const openIdx = raw.indexOf("(");
	const closeIdx = raw.lastIndexOf(")");
	if (openIdx <= 0 || closeIdx <= openIdx) return null;
	const pid = Number.parseInt(raw.slice(0, openIdx).trim(), 10);
	if (!Number.isInteger(pid) || pid <= 0) return null;
	const name = raw.slice(openIdx + 1, closeIdx);
	const rest = raw.slice(closeIdx + 1).trim().split(/\s+/);
	const state = rest[0] ?? "?";
	const ppid = Number.parseInt(rest[1] ?? "", 10);
	if (!Number.isInteger(ppid) || ppid < 0) return null;
	return { pid, ppid, name, state };
}

function readProcCommand(procDir: string, pid: number, fallbackName: string): string {
	try {
		const raw = fs.readFileSync(path.join(procDir, String(pid), "cmdline"), "utf8");
		const cmd = raw.replace(/\0+/g, " ").trim();
		if (!cmd) return fallbackName;
		return cmd.length > MAX_PROCESS_CMD_CHARS
			? `${cmd.slice(0, MAX_PROCESS_CMD_CHARS - 1)}…`
			: cmd;
	} catch {
		return fallbackName;
	}
}

/**
 * Lê somente em modo leitura a árvore de processos a partir de `/proc` (sem shell).
 */
export function listProcessTreeFromProc(
	rootPid: number,
	procDir = "/proc",
): PtyProcessInfo[] {
	if (!Number.isInteger(rootPid) || rootPid <= 0) return [];
	let entries: string[];
	try {
		entries = fs.readdirSync(procDir);
	} catch {
		return [];
	}

	const byPid = new Map<number, ProcStatEntry>();
	const childrenByPpid = new Map<number, number[]>();

	for (const entry of entries) {
		if (!/^\d+$/.test(entry)) continue;
		try {
			const statRaw = fs.readFileSync(path.join(procDir, entry, "stat"), "utf8");
			const parsed = parseProcStat(statRaw);
			if (!parsed) continue;
			byPid.set(parsed.pid, parsed);
			const list = childrenByPpid.get(parsed.ppid);
			if (list) {
				list.push(parsed.pid);
			} else {
				childrenByPpid.set(parsed.ppid, [parsed.pid]);
			}
		} catch {
			// processo pode ter saído entre readdir e readFile
		}
	}

	if (!byPid.has(rootPid)) return [];

	const result: PtyProcessInfo[] = [];
	const queue: number[] = [rootPid];
	const visited = new Set<number>();

	while (queue.length > 0 && result.length < MAX_PROCESS_TREE_SIZE) {
		const pid = queue.shift()!;
		if (visited.has(pid)) continue;
		visited.add(pid);
		const info = byPid.get(pid);
		if (!info) continue;
		result.push({
			pid: info.pid,
			ppid: info.ppid,
			name: info.name,
			command: readProcCommand(procDir, info.pid, info.name),
			state: info.state,
			isRoot: info.pid === rootPid,
		});
		const children = childrenByPpid.get(pid);
		if (children) {
			children.sort((a, b) => a - b);
			for (const childPid of children) {
				if (!visited.has(childPid)) queue.push(childPid);
			}
		}
	}

	return result;
}
const BLOCKED_EXTRA_ENV = new Set([
	"LD_PRELOAD",
	"LD_LIBRARY_PATH",
	"LD_AUDIT",
	"NODE_OPTIONS",
	"ELECTRON_RUN_AS_NODE",
	"DYLD_INSERT_LIBRARIES",
]);

export function sanitizeExtraEnv(extraEnv?: Record<string, string>): Record<string, string> {
	if (!extraEnv) return {};
	const safe: Record<string, string> = {};
	for (const [key, value] of Object.entries(extraEnv)) {
		if (typeof value !== "string") continue;
		if (BLOCKED_EXTRA_ENV.has(key.toUpperCase())) continue;
		safe[key] = value;
	}
	return safe;
}

export function buildTerminalEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(baseEnv)) {
		if (typeof v === "string") env[k] = v;
	}
	const localBin = path.join(os.homedir(), ".local", "bin");
	const currentPath = env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
	if (!currentPath.split(":").includes(localBin)) {
		env.PATH = `${localBin}:${currentPath}`;
	}
	// Do AppImage; programas abertos no terminal se confundiriam com ele.
	for (const name of ["APPIMAGE", "APPDIR", "ARGV0", "OWD"]) delete env[name];
	env.TERM = "xterm-256color";
	env.COLORTERM = "truecolor";
	return env;
}

export function resolveShell(env: NodeJS.ProcessEnv = process.env): string {
	const candidate = env.SHELL?.trim();
	if (candidate && fs.existsSync(candidate)) return candidate;
	if (fs.existsSync("/bin/bash")) return "/bin/bash";
	return "/bin/sh";
}

export function clampGrid(cols: number, rows: number): { cols: number; rows: number } {
	return {
		cols: Math.min(500, Math.max(20, Math.floor(Number.isFinite(cols) ? cols : 80))),
		rows: Math.min(200, Math.max(6, Math.floor(Number.isFinite(rows) ? rows : 24))),
	};
}

export interface PtyManagerCallbacks {
	onData: (ev: PtyDataEvent) => void;
	onStatus: (ev: PtyStatusEvent) => void;
	onSessionId?: (ev: { nodeId: string; workspaceId: string; sessionId: string }) => void;
	/** O agente passou a esperar o usuário, ou deixou de esperar. */
	onBlocked?: (nodeId: string) => void;
}

export class PtyManager {
	readonly #spawn: PtySpawner;
	readonly #callbacks: PtyManagerCallbacks;
	readonly #env: NodeJS.ProcessEnv;
	readonly #listProcessTree: (rootPid: number) => PtyProcessInfo[];
	readonly #remoteExecutor?: RemoteExecutor;
	readonly #persistence?: PersistentBackend;
	readonly #sessions = new Map<string, ManagedSession>();
	readonly #lastExited = new Map<string, ExitedReplaySnapshot>();

	constructor(
		spawn: PtySpawner,
		callbacks: PtyManagerCallbacks,
		env: NodeJS.ProcessEnv = process.env,
		listProcessTree: (rootPid: number) => PtyProcessInfo[] = listProcessTreeFromProc,
		remoteExecutor?: RemoteExecutor,
		persistence?: PersistentBackend,
	) {
		this.#spawn = spawn;
		this.#callbacks = callbacks;
		this.#env = env;
		this.#listProcessTree = listProcessTree;
		this.#remoteExecutor = remoteExecutor;
		this.#persistence = persistence;
	}

	#recordExitedReplay(session: ManagedSession): void {
		this.#lastExited.delete(session.nodeId);
		this.#lastExited.set(session.nodeId, {
			replay: getReplayText(session),
			totalChars: session.totalChars,
			exitedAt: Date.now(),
		});
		while (this.#lastExited.size > MAX_EXITED_REPLAYS) {
			const oldestKey = this.#lastExited.keys().next().value;
			if (oldestKey === undefined) break;
			this.#lastExited.delete(oldestKey);
		}
	}

	#disposeAndKill(session: ManagedSession, detach = false): void {
		try {
			session.dataDisposable?.dispose();
		} catch {
			// ignora erro ao descartar listener
		}
		try {
			session.exitDisposable?.dispose();
		} catch {
			// ignora erro ao descartar listener
		}
		// Encerra a sessão antes do cliente: um reinício imediato não pode reencontrá-la viva.
		if (session.persistent && !detach) this.#persistence?.kill(session.nodeId);
		try {
			session.pty.kill();
		} catch {
			// já encerrado
		}
		if (session.remote?.kind === "tmux" && !detach) {
			void killTmuxSession(session.remote, session.nodeId, this.#remoteExecutor);
		}
	}

	getToken(nodeId: string): string | undefined {
		return this.#sessions.get(nodeId)?.token;
	}

	validateToken(nodeId: string, token?: string): boolean {
		const expected = this.#sessions.get(nodeId)?.token;
		if (!expected) return true;
		if (typeof token !== "string" || token.length !== expected.length) return false;
		return crypto.timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(token, "utf8"));
	}

	start(req: PtyStartRequest): PtyStartResponse {
		const existing = this.#sessions.get(req.nodeId);
		if (existing) {
			const size = clampGrid(req.cols, req.rows);
			try {
				existing.pty.resize(size.cols, size.rows);
			} catch {
				// ignora resize se processo acabou de sair
			}
			return {
				ok: true,
				pid: existing.pty.pid,
				reused: true,
				replay: getReplayText(existing),
			};
		}

		this.#lastExited.delete(req.nodeId);

		const cwd = req.cwd && fs.existsSync(req.cwd) ? req.cwd : os.homedir();
		const command = req.command?.trim() ?? "";
		let file: string;
		let args: string[];
		let history = "";
		const persistent = Boolean(
			req.persistent && !req.remote && this.#persistence?.supports(req.nodeId),
		);
		if (req.remote) {
			try {
				const spec = buildRemoteSpawnSpec(req.remote, command || undefined, {
					sessionSuffix: req.nodeId,
					cwd,
					env: sanitizeExtraEnv(req.extraEnv),
				});
				file = spec.file;
				args = spec.args;
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				this.#callbacks.onStatus({
					nodeId: req.nodeId,
					workspaceId: req.workspaceId,
					status: "error",
					error: message,
				});
				return { ok: false, error: message };
			}
		} else if (persistent) {
			history = this.#persistence!.history(req.nodeId);
			({ file, args } = this.#persistence!.spawnSpec(req.nodeId, resolveShell(this.#env), command, cwd));
		} else {
			file = resolveShell(this.#env);
			args = command ? ["-lc", command] : [];
		}
		const size = clampGrid(req.cols, req.rows);
		// Empurra o histórico para a rolagem antes de o tmux redesenhar a tela.
		if (history) history += "\r\n".repeat(size.rows);

		try {
			const safeExtra = {
				...sanitizeExtraEnv(req.extraEnv),
				...(persistent ? this.#persistence!.env(req.nodeId) : {}),
			};
			const token = safeExtra.ORQUESTRA_TOKEN?.trim() || crypto.randomBytes(24).toString("hex");
			const mergedEnv = {
				...buildTerminalEnv(this.#env),
				...safeExtra,
				ORQUESTRA_TOKEN: token,
			};
			const pty = this.#spawn(file, args, {
				name: "xterm-256color",
				cols: size.cols,
				rows: size.rows,
				cwd,
				env: mergedEnv,
			});

			const session: ManagedSession = {
				nodeId: req.nodeId,
				workspaceId: req.workspaceId,
				pty,
				token,
				remote: req.remote,
				persistent,
				replayChunks: [],
				replayLength: 0,
				totalChars: history.length,
				lastOutputAt: Date.now(),
				lastActivityAt: 0,
				lastUserEventAt: Date.now(),
				sessionScanTail: "",
				status: new TerminalStatusReader(persistent && usesProgress(req.command ?? "")),
				blocked: false,
			};
			appendReplayChunk(session, history);
			this.#sessions.set(req.nodeId, session);

			session.dataDisposable = pty.onData((data) => {
				// Garante que uma sessão antiga encerrada nunca vaze dados para uma nova sessão no mesmo nodeId.
				if (this.#sessions.get(req.nodeId) !== session) {
					return;
				}
				const now = Date.now();
				session.lastOutputAt = now;
				if (now - session.lastUserEventAt > ECHO_WINDOW_MS) session.lastActivityAt = now;
				session.totalChars += data.length;
				appendReplayChunk(session, data);

				session.sessionScanTail = (session.sessionScanTail + data).slice(-512);
				const detected = extractSessionIdFromOutput(session.sessionScanTail);
				if (detected && detected !== session.detectedSessionId) {
					session.detectedSessionId = detected;
					this.#callbacks.onSessionId?.({
						nodeId: req.nodeId,
						workspaceId: req.workspaceId,
						sessionId: detected,
					});
				}

				const blocked = session.status.read(data);
				if (blocked !== null && blocked !== session.blocked) {
					session.blocked = blocked;
					this.#callbacks.onBlocked?.(req.nodeId);
				}

				this.#callbacks.onData({ nodeId: req.nodeId, data });
			});

			session.exitDisposable = pty.onExit(({ exitCode }) => {
				// Evita que uma sessão antiga encerrada após restart emita status falso para a nova sessão.
				if (this.#sessions.get(req.nodeId) !== session) {
					return;
				}
				this.#recordExitedReplay(session);
				this.#sessions.delete(req.nodeId);
				try {
					session.dataDisposable?.dispose();
				} catch {
					// ignora
				}
				try {
					session.exitDisposable?.dispose();
				} catch {
					// ignora
				}
				this.#callbacks.onStatus({
					nodeId: req.nodeId,
					workspaceId: req.workspaceId,
					status: "exited",
					exitCode: (persistent ? this.#persistence?.takeExitCode(req.nodeId) : undefined) ?? exitCode,
				});
			});

			this.#callbacks.onStatus({
				nodeId: req.nodeId,
				workspaceId: req.workspaceId,
				status: "running",
				pid: pty.pid,
			});

			return { ok: true, pid: pty.pid, reused: false, replay: history };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.#callbacks.onStatus({
				nodeId: req.nodeId,
				workspaceId: req.workspaceId,
				status: "error",
				error: message,
			});
			return { ok: false, error: message };
		}
	}

	write(nodeId: string, data: string): void {
		const session = this.#sessions.get(nodeId);
		if (!session) return;
		session.lastUserEventAt = Date.now();
		// Responder ao agente encerra o "terminou" ou "precisa de você" sem esperar o próximo aviso.
		if (session.signal && session.signal.state !== "working" && /[\r\n]/.test(data)) {
			session.signal = { state: "working", at: Date.now() };
		}
		session.pty.write(data);
	}

	/** Registra o estado informado pelo próprio agente. */
	setAgentSignal(nodeId: string, state: AgentState): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		session.signal = { state, at: Date.now() };
		return true;
	}

	/** O usuário viu o resultado: "terminou" deixa de pedir atenção. */
	markAgentSeen(nodeId: string): void {
		const session = this.#sessions.get(nodeId);
		if (session?.signal?.state === "done") session.signal = { state: "idle", at: Date.now() };
	}

	listActivity(now = Date.now()): AgentActivity[] {
		return [...this.#sessions.values()].map((session) => {
			const { state, source } = session.blocked
				? ({ state: "waiting", source: "hook" } as const)
				: resolveAgentState(session.signal, session.lastActivityAt, now);
			if (session.reported?.state !== state) session.reported = { state, since: now };
			return {
				nodeId: session.nodeId,
				workspaceId: session.workspaceId,
				state,
				source,
				since: session.reported.since,
			};
		});
	}

	/** Procura no histórico em memória dos terminais abertos. */
	searchOutput(query: string): TerminalMatch[] {
		const matches: TerminalMatch[] = [];
		for (const session of this.#sessions.values()) {
			const line = findLastMatchingLine(stripAnsi(getReplayText(session)), query);
			if (line) matches.push({ nodeId: session.nodeId, workspaceId: session.workspaceId, line });
		}
		return matches;
	}

	resize(nodeId: string, cols: number, rows: number): void {
		const session = this.#sessions.get(nodeId);
		if (!session) return;
		const size = clampGrid(cols, rows);
		session.lastUserEventAt = Date.now();
		try {
			session.pty.resize(size.cols, size.rows);
		} catch {
			// processo pode ter encerrado entre a chamada e o resize
		}
	}

	kill(nodeId: string): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		this.#recordExitedReplay(session);
		this.#sessions.delete(nodeId);
		this.#disposeAndKill(session);
		return true;
	}

	/** Encerra a pedido do usuário e avisa o card, que passa a oferecer o reinício. */
	stop(nodeId: string, status: "exited" | "sleeping" = "exited"): boolean {
		const workspaceId = this.#sessions.get(nodeId)?.workspaceId;
		if (!workspaceId || !this.kill(nodeId)) return false;
		this.#callbacks.onStatus({ nodeId, workspaceId, status, exitCode: 0 });
		return true;
	}

	killMany(nodeIds: Iterable<string>): number {
		let count = 0;
		for (const id of nodeIds) {
			if (this.kill(id)) count++;
		}
		return count;
	}

	isRunning(nodeId: string): boolean {
		return this.#sessions.has(nodeId);
	}

	getOffset(nodeId: string): number {
		return this.#sessions.get(nodeId)?.totalChars ?? 0;
	}

	/**
	 * Aguarda nova saída real no PTY (ignorando eco imediato do prompt) e estabilização
	 * de silêncio (`idleMs`) sem processos filhos ativos. Preserva saída caso o processo saia
	 * no `onExit` e suporta cancelamento antecipado via `AbortSignal` (ask-back).
	 */
	async waitForResponse(
		nodeId: string,
		offset: number,
		{
			timeoutMs = 60_000,
			idleMs = 1_200,
			pollMs = 120,
			echoPrompt,
			signal,
			checkChildren = true,
		}: {
			timeoutMs?: number;
			idleMs?: number;
			pollMs?: number;
			echoPrompt?: string;
			signal?: AbortSignal;
			checkChildren?: boolean;
		} = {},
	): Promise<{ output: string; timedOut: boolean; exited?: boolean }> {
		const deadline = Date.now() + Math.max(500, timeoutMs);
		let sawRealOutput = false;
		let lastTotal = offset;
		let quietSince = Date.now();

		const currentSlice = (): { output: string; running: boolean } => {
			const session = this.#sessions.get(nodeId);
			if (session) {
				return {
					output: sliceSinceOffset(getReplayText(session), session.totalChars, offset),
					running: true,
				};
			}
			const exited = this.#lastExited.get(nodeId);
			if (exited) {
				return {
					output: sliceSinceOffset(exited.replay, exited.totalChars, offset),
					running: false,
				};
			}
			return { output: "", running: false };
		};

		while (Date.now() < deadline) {
			if (signal?.aborted) {
				return { output: currentSlice().output, timedOut: false };
			}
			const session = this.#sessions.get(nodeId);
			if (!session) {
				const exited = this.#lastExited.get(nodeId);
				return {
					output: exited ? sliceSinceOffset(exited.replay, exited.totalChars, offset) : "",
					timedOut: false,
					exited: true,
				};
			}
			if (session.totalChars !== lastTotal) {
				lastTotal = session.totalChars;
				const delta = sliceSinceOffset(getReplayText(session), session.totalChars, offset);
				if (delta.length > 0 && !isOnlyPromptEcho(delta, echoPrompt)) {
					sawRealOutput = true;
				}
				quietSince = Date.now();
			} else if (sawRealOutput && Date.now() - quietSince >= idleMs) {
				const hasActiveChild = checkChildren && this.listProcesses(nodeId).length > 1;
				if (!hasActiveChild) {
					return {
						output: sliceSinceOffset(getReplayText(session), session.totalChars, offset),
						timedOut: false,
					};
				}
			}
			await sleepWithSignal(pollMs, signal);
		}

		return {
			output: currentSlice().output,
			timedOut: true,
		};
	}

	unloadWorkspace(workspaceId: string): number {
		let count = 0;
		for (const [nodeId, session] of [...this.#sessions.entries()]) {
			if (session.workspaceId !== workspaceId) continue;
			this.#recordExitedReplay(session);
			this.#sessions.delete(nodeId);
			this.#disposeAndKill(session);
			count++;
		}
		return count;
	}

	listActive(): Record<string, ActivePtyInfo> {
		const result: Record<string, ActivePtyInfo> = {};
		for (const [nodeId, session] of this.#sessions.entries()) {
			result[nodeId] = { workspaceId: session.workspaceId, pid: this.#rootPid(session) };
		}
		return result;
	}

	listProcesses(nodeId: string): PtyProcessInfo[] {
		const session = this.#sessions.get(nodeId);
		if (!session) return [];
		const tree = this.#listProcessTree(this.#rootPid(session));
		if (!session.persistent || session.panePid === undefined || tree.length < 2) return tree;
		// O primeiro é só o invólucro que guarda o código de saída.
		return tree.slice(1).map((proc, index) => ({ ...proc, isRoot: index === 0 }));
	}

	/** Na sessão persistente o PTY é só o cliente; os processos pertencem ao servidor tmux. */
	#rootPid(session: ManagedSession): number {
		if (session.persistent) session.panePid ??= this.#persistence?.panePid(session.nodeId);
		return session.panePid ?? session.pty.pid;
	}

	getReplay(nodeId: string): string {
		const active = this.#sessions.get(nodeId);
		if (active) return getReplayText(active);
		return this.#lastExited.get(nodeId)?.replay ?? "";
	}

	isBusy(nodeId: string, quietWindowMs = 1500): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		return Date.now() - session.lastOutputAt < quietWindowMs;
	}

	/**
	 * Indica trabalho em andamento que não pode ser encerrado sem pedido explícito:
	 * agente trabalhando ou à espera de resposta, saída recente, processo filho vivo
	 * (build, servidor) ou sessão remota, cujos
	 * processos não são visíveis daqui.
	 */
	hasOngoingWork(nodeId: string, quietWindowMs = 15_000): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		if (session.remote || session.blocked) return true;
		if (session.signal) {
			const { state } = resolveAgentState(session.signal, session.lastActivityAt, Date.now());
			if (state === "working" || state === "waiting") return true;
		}
		return this.isBusy(nodeId, quietWindowMs) || this.listProcesses(nodeId).length > 1;
	}

	getExitedReplayStats(): { count: number; bytes: number } {
		let bytes = 0;
		for (const item of this.#lastExited.values()) {
			bytes += item.replay.length * 2;
		}
		return { count: this.#lastExited.size, bytes };
	}

	clearExitedReplays(): { count: number; bytes: number } {
		const stats = this.getExitedReplayStats();
		this.#lastExited.clear();
		return stats;
	}

	/** Com `detach`, sessões persistentes e tmux seguem vivas; as demais são encerradas. */
	killAll({ detach = false }: { detach?: boolean } = {}): void {
		for (const [nodeId, session] of [...this.#sessions.entries()]) {
			this.#recordExitedReplay(session);
			this.#sessions.delete(nodeId);
			this.#disposeAndKill(session, session.remote?.kind === "tmux" || (session.persistent && detach));
		}
	}
}
