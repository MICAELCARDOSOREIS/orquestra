/**
 * Gerenciador de sessões PTY reais (`node-pty`) por card de terminal.
 *
 * Mantém:
 * - reuso de sessão ativa ao alternar entre workspaces (sem matar agentes em andamento);
 * - buffer circular limitado (120 KB) para replay imediato ao voltar ao workspace;
 * - unload explícito de todos os PTYs de um workspace para economia de RAM (11 GiB);
 * - injeção de `~/.local/bin` no PATH para garantir CLIs via fnm/usuário no Linux.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
	ActivePtyInfo,
	PtyDataEvent,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../shared/types.ts";
import { buildRemoteSpawnSpec } from "./remote-spaces.ts";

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
	replay: string;
	totalChars: number;
	lastOutputAt: number;
}

const MAX_REPLAY_CHARS = 120_000;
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
}

export class PtyManager {
	readonly #spawn: PtySpawner;
	readonly #callbacks: PtyManagerCallbacks;
	readonly #env: NodeJS.ProcessEnv;
	readonly #sessions = new Map<string, ManagedSession>();

	constructor(
		spawn: PtySpawner,
		callbacks: PtyManagerCallbacks,
		env: NodeJS.ProcessEnv = process.env,
	) {
		this.#spawn = spawn;
		this.#callbacks = callbacks;
		this.#env = env;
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
				replay: existing.replay,
			};
		}

		const cwd = req.cwd && fs.existsSync(req.cwd) ? req.cwd : os.homedir();
		const command = req.command?.trim() ?? "";
		let file: string;
		let args: string[];
		if (req.remote) {
			try {
				const spec = buildRemoteSpawnSpec(req.remote, command || undefined);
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
		} else {
			file = resolveShell(this.#env);
			args = command ? ["-lc", command] : [];
		}
		const size = clampGrid(req.cols, req.rows);

		try {
			const mergedEnv = {
				...buildTerminalEnv(this.#env),
				...sanitizeExtraEnv(req.extraEnv),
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
				replay: "",
				totalChars: 0,
				lastOutputAt: Date.now(),
			};
			this.#sessions.set(req.nodeId, session);

			pty.onData((data) => {
				session.lastOutputAt = Date.now();
				session.totalChars += data.length;
				session.replay = (session.replay + data).slice(-MAX_REPLAY_CHARS);
				this.#callbacks.onData({ nodeId: req.nodeId, data });
			});

			pty.onExit(({ exitCode }) => {
				// Evita que uma sessão antiga encerrada após restart emita status falso para a nova sessão.
				if (this.#sessions.get(req.nodeId) !== session) {
					return;
				}
				this.#sessions.delete(req.nodeId);
				this.#callbacks.onStatus({
					nodeId: req.nodeId,
					workspaceId: req.workspaceId,
					status: "exited",
					exitCode,
				});
			});

			this.#callbacks.onStatus({
				nodeId: req.nodeId,
				workspaceId: req.workspaceId,
				status: "running",
				pid: pty.pid,
			});

			return { ok: true, pid: pty.pid, reused: false, replay: "" };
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
		session.pty.write(data);
	}

	resize(nodeId: string, cols: number, rows: number): void {
		const session = this.#sessions.get(nodeId);
		if (!session) return;
		const size = clampGrid(cols, rows);
		try {
			session.pty.resize(size.cols, size.rows);
		} catch {
			// processo pode ter encerrado entre a chamada e o resize
		}
	}

	kill(nodeId: string): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		this.#sessions.delete(nodeId);
		try {
			session.pty.kill();
		} catch {
			// já encerrado
		}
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
	 * Aguarda nova saída no PTY e estabilização de silêncio (`idleMs`), retornando
	 * apenas o trecho emitido após `offset` (contador monotônico, seguro após 120 KB).
	 */
	async waitForResponse(
		nodeId: string,
		offset: number,
		{ timeoutMs = 60_000, idleMs = 1_200, pollMs = 120 }: { timeoutMs?: number; idleMs?: number; pollMs?: number } = {},
	): Promise<{ output: string; timedOut: boolean }> {
		const deadline = Date.now() + Math.max(500, timeoutMs);
		let sawNewOutput = false;
		let lastTotal = offset;
		let quietSince = Date.now();

		const sliceSince = (session: ManagedSession): string => {
			const delta = session.totalChars - offset;
			if (delta <= 0) return "";
			if (delta >= session.replay.length) return session.replay;
			return session.replay.slice(session.replay.length - delta);
		};

		while (Date.now() < deadline) {
			const session = this.#sessions.get(nodeId);
			if (!session) {
				return { output: "", timedOut: false };
			}
			if (session.totalChars !== lastTotal) {
				sawNewOutput = true;
				lastTotal = session.totalChars;
				quietSince = Date.now();
			} else if (sawNewOutput && Date.now() - quietSince >= idleMs) {
				return { output: sliceSince(session), timedOut: false };
			}
			await new Promise((r) => setTimeout(r, pollMs));
		}

		const session = this.#sessions.get(nodeId);
		return {
			output: session ? sliceSince(session) : "",
			timedOut: true,
		};
	}

	unloadWorkspace(workspaceId: string): number {
		let count = 0;
		for (const [nodeId, session] of [...this.#sessions.entries()]) {
			if (session.workspaceId !== workspaceId) continue;
			this.#sessions.delete(nodeId);
			try {
				session.pty.kill();
			} catch {
				// já encerrado
			}
			count++;
		}
		return count;
	}

	listActive(): Record<string, ActivePtyInfo> {
		const result: Record<string, ActivePtyInfo> = {};
		for (const [nodeId, session] of this.#sessions.entries()) {
			result[nodeId] = { workspaceId: session.workspaceId, pid: session.pty.pid };
		}
		return result;
	}

	getReplay(nodeId: string): string {
		return this.#sessions.get(nodeId)?.replay ?? "";
	}

	isBusy(nodeId: string, quietWindowMs = 1500): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		return Date.now() - session.lastOutputAt < quietWindowMs;
	}

	killAll(): void {
		for (const [nodeId, session] of [...this.#sessions.entries()]) {
			this.#sessions.delete(nodeId);
			try {
				session.pty.kill();
			} catch {
				// já encerrado
			}
		}
	}
}
