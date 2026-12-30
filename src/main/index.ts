import { execFile } from "node:child_process";
import { registerStorage } from "./storage.ts";
import { registerProviders } from "./providers.ts";
import { desktop } from "./desktop.ts";
import { registerBackups } from "./backups.ts";
import { spawn as launchEditor } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import { moveNote } from "./move-note.ts";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Notification, session, shell, webContents } from "electron";
import * as pty from "node-pty";
import type {
	AgentRole,
	AppState,
	PortalCommandResponse,
	PortalNode,
	PtyStartRequest,
	PtyStartResponse,
	TerminalNode,
} from "../shared/types.ts";
import { androidKey, androidScreenshot, listAndroidDevices } from "./android-portal.ts";
import { listInstalledLinuxApps } from "./linux-app-desktop.ts";
import { LinuxAppPortalManager } from "./linux-app-portal.ts";
import { withClaudeHooks, writeClaudeHookSettings } from "./agent-hooks.ts";
import { isSafeSessionId, resumeCommand } from "./agent-resume.ts";
import { AgentHub } from "./agent-hub.ts";
import { AgentIntegrations } from "./agent-integrations.ts";
import { registerMemoryHandlers } from "./memory-monitor.ts";
import { assertInsideAllowedRoots, gitDiff, listDir, readFileSnippet } from "./fs-git.ts";
import { registerGitActions, toPastedPrompt } from "./git-actions.ts";
import { createFloorWorktree, deleteFloorWorktree, landFloorWorktree } from "./git-floors.ts";
import { IpcSocketServer } from "./ipc-socket.ts";
import { PersistentSessions } from "./persistent-sessions.ts";
import { PtyManager } from "./pty-manager.ts";
import { testRemoteConnection } from "./remote-spaces.ts";
import { RoutineScheduler } from "./routines.ts";
import { WorkspaceStore } from "./store.ts";

let mainWindow: BrowserWindow | null = null;

const NOTE_EXT_RE = /\.(md|txt|markdown)$/i;
const SAFE_PROXY_HOST_LIST_RE = /^[a-zA-Z0-9.,*:\-_<>[\]/\s]+$/;

function isAllowedWebviewUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

function isLoopbackDevUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
		const host = parsed.hostname.toLowerCase();
		return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
	} catch {
		return false;
	}
}

export function isValidProxyUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (!trimmed || /[\s;,\x00-\x1f\x7f]/.test(trimmed)) return false;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "socks5:") {
			return false;
		}
		if (!parsed.hostname || !parsed.port) return false;
		const port = Number(parsed.port);
		if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
		// Nunca permite senha/credenciais embutidas na URL de proxy.
		if (parsed.username || parsed.password) return false;
		return true;
	} catch {
		return false;
	}
}

export function buildChromiumProxyConfig(
	node: Pick<PortalNode, "proxy" | "proxyBypass" | "proxyOnly" | "proxyAllowDirect">,
): { proxyRules: string; proxyBypassRules: string } | null {
	if (!node.proxy || !isValidProxyUrl(node.proxy)) return null;
	const cleanProxy = node.proxy.trim();
	const proxyOnly = node.proxyOnly?.trim();
	if (proxyOnly && SAFE_PROXY_HOST_LIST_RE.test(proxyOnly)) {
		const hosts = proxyOnly
			.split(",")
			.map((h) => h.trim())
			.filter(Boolean);
		if (hosts.length > 0) {
			return {
				proxyRules: cleanProxy,
				proxyBypassRules: ["*", ...hosts.map((h) => `-${h}`)].join(","),
			};
		}
	}
	const proxyRules = node.proxyAllowDirect ? `${cleanProxy},direct://` : cleanProxy;
	const rawBypass = node.proxyBypass?.trim();
	const proxyBypassRules =
		rawBypass && SAFE_PROXY_HOST_LIST_RE.test(rawBypass) ? rawBypass : "<local>";
	return { proxyRules, proxyBypassRules };
}

function getGlobalSkillRoots(): string[] {
	const home = os.homedir();
	return [
		path.join(home, ".agents", "skills"),
		path.join(home, ".claude", "skills"),
		path.join(home, ".gemini", "config", "skills"),
	];
}

function getReadAllowedRoots(state: AppState): string[] {
	return [...new Set([...getAllowedRoots(state), ...getGlobalSkillRoots()])];
}

function sendNotification(title: string, body: string): void {
	if (Notification.isSupported()) {
		new Notification({ title, body }).show();
	}
}

function getAllowedRoots(state: AppState): string[] {
	const roots = new Set<string>();
	for (const ws of state.workspaces) {
		if (ws.rootDir) roots.add(path.resolve(ws.rootDir));
		for (const f of ws.floors) {
			if (f.dirPath) roots.add(path.resolve(f.dirPath));
		}
	}
	return [...roots];
}

async function syncRoleFiles(workspaceRoot: string, role: AgentRole): Promise<string> {
	const safeId = role.id.replace(/[^a-zA-Z0-9_-]/g, "_");
	const roleDir = path.join(workspaceRoot, ".orquestra", "roles", safeId);
	await fsp.mkdir(roleDir, { recursive: true });
	const cliGuide = [
		"<orquestra_cli>",
		"Apps gráficos Linux embutidos podem ser lançados e controlados via `orquestra app ...`:",
		"- `orquestra app check | list | status <alvo>`",
		"- `orquestra app start [--name <nome>] [--width <n>] [--height <n>] [--isolated] [--] <comando...>`",
		"- `orquestra app wait <alvo> [--state <running|stopped>] [--timeout <ms>]`",
		"- `orquestra app screenshot <alvo> [--out <arquivo.png>]`",
		"- `orquestra app type <alvo> [--] <texto>` | `orquestra app key <alvo> <tecla>`",
		"- `orquestra app click <alvo> <x> <y> [--right|--middle|--double]` | `move` | `drag` | `scroll`",
		"- `orquestra app resize <alvo> <largura> <altura>` | `maximize <alvo>` | `stop <alvo>`",
		"</orquestra_cli>",
	].join("\n");
	const body = `<working_directory>\n${workspaceRoot}\n</working_directory>\n\n<your_assigned_role>\n# ${role.name}\n\n${role.prompt}\n</your_assigned_role>\n\n${cliGuide}\n`;
	const agentsFile = path.join(roleDir, "AGENTS.md");
	const claudeFile = path.join(roleDir, "CLAUDE.md");
	await Promise.all([
		fsp.writeFile(agentsFile, body, "utf8"),
		fsp.writeFile(claudeFile, body, "utf8"),
	]);
	return roleDir;
}

function createWindow(): BrowserWindow {
	const win = new BrowserWindow({
		title: "Orquestra",
		width: 1440,
		height: 900,
		minWidth: 960,
		minHeight: 620,
		backgroundColor: "#171717",
		autoHideMenuBar: true,
		webPreferences: {
			preload: path.join(__dirname, "preload.cjs"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webviewTag: true,
		},
	});

	// Hardening para <webview> de Portais Web
	win.webContents.on("will-attach-webview", (event, webPreferences, params) => {
		delete webPreferences.preload;
		webPreferences.nodeIntegration = false;
		webPreferences.contextIsolation = true;
		webPreferences.sandbox = true;
		if (params.src && !isAllowedWebviewUrl(params.src)) {
			event.preventDefault();
		}
	});

	win.webContents.setWindowOpenHandler(({ url }) => {
		if (isAllowedWebviewUrl(url)) {
			void shell.openExternal(url).catch(() => {});
		}
		return { action: "deny" };
	});

	const devUrl = process.env.ORQUESTRA_DEV_URL;
	if (devUrl && isLoopbackDevUrl(devUrl)) {
		void win.loadURL(devUrl);
	} else {
		void win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
	}

	win.on("closed", () => {
		if (mainWindow === win) mainWindow = null;
	});

	return win;
}

// Contenção leve de memória para máquinas com ~11 GiB RAM (sem afetar aceleração gráfica).
app.commandLine.appendSwitch("renderer-process-limit", "6");
app.commandLine.appendSwitch("disk-cache-size", "67108864");

void app.whenReady().then(async () => {
	const isAuthorizedSender = (
		event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent,
	): boolean =>
		Boolean(
			mainWindow &&
				!mainWindow.isDestroyed() &&
				event.sender === mainWindow.webContents &&
				event.senderFrame === event.sender.mainFrame,
		);
	const assertAuthorizedSender = (
		event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent,
	): void => {
		if (!isAuthorizedSender(event)) {
			throw new Error("Janela ou frame inválido.");
		}
	};

	const system = desktop();
	const storageDir = registerStorage(isAuthorizedSender);
	const stateFile = path.join(storageDir, "orquestra-state.json");
	const store = new WorkspaceStore(stateFile, os.homedir());
	let cachedState: AppState = await store.load();
	const appliedProxies = new Map<string, string>();
	// Credenciais HTTP 407 mantidas SOMENTE em memória (nunca persistidas nem logadas)
	const proxyAuthMap = new Map<string, { username: string; password: string }>();
	const proxyAuthAttempts = new Map<string, { count: number; resetAt: number }>();
	const partitionBySession = new WeakMap<Electron.Session, string>();

	app.on("login", (event, wc, _details, authInfo, callback) => {
		if (!authInfo.isProxy) return;
		const partition = wc ? partitionBySession.get(wc.session) : undefined;
		const creds = partition ? proxyAuthMap.get(partition) : undefined;
		if (!creds || !partition) return;
		event.preventDefault();
		const attemptKey = `${partition}|${authInfo.host}:${authInfo.port}`;
		const now = Date.now();
		const prev = proxyAuthAttempts.get(attemptKey);
		const nextCount = prev && prev.resetAt > now ? prev.count + 1 : 1;
		proxyAuthAttempts.set(attemptKey, { count: nextCount, resetAt: now + 10_000 });
		// Evita loop infinito de 407 caso a credencial de proxy esteja incorreta.
		if (nextCount > 3) {
			callback();
			return;
		}
		callback(creds.username, creds.password);
	});

	const applyPortalProxies = async (state: AppState): Promise<void> => {
		const activeProxyPartitions = new Set<string>();
		for (const ws of state.workspaces) {
			for (const node of ws.nodes) {
				if (node.kind !== "portal") continue;
				const partition = node.partition || `persist:orquestra-portal-${node.id}`;
				try {
					const sess = session.fromPartition(partition);
					partitionBySession.set(sess, partition);
				} catch {
					continue;
				}
				const cfg = buildChromiumProxyConfig(node);
				if (!cfg) continue;
				activeProxyPartitions.add(partition);
				const key = `${cfg.proxyRules}|${cfg.proxyBypassRules}`;
				if (appliedProxies.get(partition) === key) continue;
				appliedProxies.set(partition, key);
				try {
					const sess = session.fromPartition(partition);
					await sess.setProxy(cfg);
				} catch {
					// Proxy inválido não derruba o app
				}
			}
		}

		// Revoga proxy em sessões cujos portais tiveram proxy removido ou foram fechados.
		for (const partition of [...appliedProxies.keys()]) {
			if (activeProxyPartitions.has(partition)) continue;
			appliedProxies.delete(partition);
			proxyAuthMap.delete(partition);
			for (const key of [...proxyAuthAttempts.keys()]) {
				if (key.startsWith(`${partition}|`)) proxyAuthAttempts.delete(key);
			}
			try {
				const sess = session.fromPartition(partition);
				await sess.setProxy({ mode: "direct" });
			} catch {
				// ignora falha ao resetar proxy
			}
		}
	};

	let saveQueue: Promise<unknown> = Promise.resolve();
	flushSaves = () => saveQueue;
	const getState = (): AppState => structuredClone(cachedState);
	const saveAndBroadcast = (nextState: AppState, broadcast = true): Promise<AppState> => {
		const task = saveQueue.then(async () => {
			const nextRevision = Math.max(cachedState.revision ?? 1, nextState.revision ?? 1) + 1;
			const previous = cachedState;
			cachedState = await store.save({ ...nextState, revision: nextRevision });
			system.notify(previous, cachedState);
			void applyPortalProxies(cachedState);
			if (broadcast && mainWindow && !mainWindow.isDestroyed()) {
				mainWindow.webContents.send("state:changed", cachedState);
			}
			return cachedState;
		});
		saveQueue = task.catch(() => cachedState);
		return task;
	};

	const mutateState = (
		updater: (draft: AppState) => AppState | void,
		broadcast = true,
	): Promise<AppState> => {
		const task = saveQueue.then(async () => {
			const draft = structuredClone(cachedState);
			const returned = updater(draft);
			const nextState = returned ?? draft;
			const nextRevision = (cachedState.revision ?? 1) + 1;
			const previous = cachedState;
			cachedState = await store.save({ ...nextState, revision: nextRevision });
			system.notify(previous, cachedState);
			void applyPortalProxies(cachedState);
			if (broadcast && mainWindow && !mainWindow.isDestroyed()) {
				mainWindow.webContents.send("state:changed", cachedState);
			}
			return cachedState;
		});
		saveQueue = task.catch(() => cachedState);
		return task;
	};

	void applyPortalProxies(cachedState);

	const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
	const socketPath = path.join(runtimeDir, `orquestra-${process.pid}.sock`);
	const cliDir = path.resolve(__dirname, "..", "bin");
	const cliPath = path.join(cliDir, "orquestra-cli.mjs");

	let claudeHooksFile: string | null = null;
	try {
		claudeHooksFile = writeClaudeHookSettings(app.getPath("userData"));
	} catch (err) {
		console.error("[agentes] hooks indisponíveis; usando a estimativa pela saída:", err);
	}

	const buildCliEnv = (base: Record<string, string> = {}): Record<string, string> => {
		const currentPath = process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
		const withCliPath =
			fs.existsSync(cliDir) && !currentPath.split(":").includes(cliDir)
				? `${cliDir}:${currentPath}`
				: currentPath;
		return {
			...base,
			ORQUESTRA_SOCKET: socketPath,
			ORQUESTRA_CLI: cliPath,
			PATH: withCliPath,
		};
	};

	let agentHub: AgentHub | null = null;
	const resumedAt = new Map<string, number>();
	const saveSession = (workspaceId: string, nodeId: string, sessionId: string | undefined): void => {
		if (sessionId !== undefined && !isSafeSessionId(sessionId)) return;
		void mutateState((draft) => {
			const node = draft.workspaces
				.find((w) => w.id === workspaceId)
				?.nodes.find((n): n is TerminalNode => n.id === nodeId && n.kind === "terminal");
			if (node && node.lastSessionId !== sessionId) node.lastSessionId = sessionId;
		}, true);
	};
	const persistent = new PersistentSessions(app.getPath("userData"), runtimeDir);
	const ptyManager = new PtyManager(
		(file, args, options) => pty.spawn(file, args, options),
		{
			onData: (ev) => {
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("pty:data", ev);
				}
			},
			onStatus: (ev) => {
				if (ev.status !== "running") agentHub?.terminalClosed(ev.nodeId);
				// Retomada que falha ao abrir (conversa apagada): o próximo início será do zero.
				const resumed = resumedAt.get(ev.nodeId);
				if (ev.status === "exited" && ev.exitCode && resumed && Date.now() - resumed < 20_000) {
					saveSession(ev.workspaceId, ev.nodeId, undefined);
				}
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("pty:status", ev);
				}
			},
			onSessionId: ({ nodeId, workspaceId, sessionId }) => saveSession(workspaceId, nodeId, sessionId),
		},
		undefined,
		undefined,
		undefined,
		persistent,
	);

	const accountsDir = path.join(os.homedir(), ".orquestra", "accounts");
	agentHub = new AgentHub({
		pty: ptyManager,
		historyFile: path.join(app.getPath("userData"), "agent-history.json"),
		integrations: new AgentIntegrations(
			() => [
				process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
				...(fs.existsSync(accountsDir) ? fs.readdirSync(accountsDir) : [])
					.map((name) => path.join(accountsDir, name, "codex"))
					.filter((dir) => fs.existsSync(dir)),
			],
			path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode"),
		),
		describeNode: (workspaceId, nodeId) => {
			const ws = cachedState.workspaces.find((w) => w.id === workspaceId);
			const node = ws?.nodes.find((n) => n.id === nodeId);
			return {
				name: node?.name ?? "Agente",
				cwd: (node?.kind === "terminal" && node.cwd) || ws?.rootDir || "",
				command:
					node?.kind === "terminal" && !cachedState.spaces.find((s) => s.id === ws?.spaceId)?.remote
						? (node.command ?? "")
						: "",
			};
		},
		saveSession,
		send: (channel, payload) => {
			if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
		},
		notify: (kind, text) => system.notifyAgent(kind, text),
	});
	agentHub.registerIpc(ipcMain, isAuthorizedSender);
	setInterval(() => agentHub?.publish(), 1_000).unref();
	setInterval(() => agentHub?.sleepIdle(), 30_000).unref();

	// Gerenciador de portais de aplicativos Linux (labwc/wayvnc) com push de status ao renderer.
	const linuxAppManager = new LinuxAppPortalManager({
		onStatusChange: (info) => {
			if (mainWindow && !mainWindow.isDestroyed()) {
				mainWindow.webContents.send("linux-app:status-changed", info);
			}
		},
	});

	const startPtyWithRole = async (req: PtyStartRequest): Promise<PtyStartResponse> => {
		const waking = agentHub?.isSleeping(req.nodeId) ?? false;
		if (waking && !req.wake) {
			return { ok: true, sleeping: true, replay: ptyManager.getReplay(req.nodeId) };
		}
		const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
		const space = ws ? cachedState.spaces.find((s) => s.id === ws.spaceId) : undefined;
		const node = ws?.nodes.find(
			(n): n is TerminalNode => n.id === req.nodeId && n.kind === "terminal",
		);
		const roleId = req.roleId ?? node?.roleId;
		const role = roleId ? cachedState.roles.find((r) => r.id === roleId) : undefined;
		const extraEnv: Record<string, string> = buildCliEnv({
			...(req.extraEnv ?? {}),
			ORQUESTRA_NODE_ID: req.nodeId,
			ORQUESTRA_WORKSPACE_ID: req.workspaceId,
			...(node?.maestro ? { ORQUESTRA_MAESTRO: "1" } : {}),
		});

		// Isolamento real de credenciais multi-conta por CLI (--account)
		if (node?.account && node.account !== "Default") {
			const safeAcc = node.account.replace(/[^a-zA-Z0-9_-]/g, "_");
			const accBase = path.join(os.homedir(), ".orquestra", "accounts", safeAcc);
			try {
				await fsp.mkdir(path.join(accBase, "claude"), { recursive: true });
				await fsp.mkdir(path.join(accBase, "codex"), { recursive: true });
				extraEnv.ORQUESTRA_ACCOUNT = node.account;
				if ((node.preset || "").toLowerCase().includes("claude")) {
					extraEnv.CLAUDE_CONFIG_DIR = path.join(accBase, "claude");
				} else if ((node.preset || "").toLowerCase().includes("codex")) {
					extraEnv.CODEX_HOME = path.join(accBase, "codex");
				}
			} catch {
				// Falha ao criar pasta de conta não impede abertura do PTY
			}
		}

		if (role && ws) {
			try {
				const roleDir = await syncRoleFiles(req.cwd || ws.rootDir, role);
				extraEnv.ORQUESTRA_ROLE_ID = role.id;
				extraEnv.ORQUESTRA_ROLE_NAME = role.name;
				extraEnv.ORQUESTRA_ROLE_DIR = roleDir;
				extraEnv.ORQUESTRA_ROLE_FILE = path.join(roleDir, "AGENTS.md");
			} catch {
				// Falha ao gravar arquivo auxiliar de role não impede abertura do PTY
			}
		}

		const baseCommand = req.command ?? node?.command ?? "";
		const sessionId = waking || system.restore ? node?.lastSessionId : undefined;
		const effectiveCommand = resumeCommand(baseCommand, sessionId) ?? baseCommand;
		if (isSafeSessionId(sessionId)) {
			extraEnv.ORQUESTRA_SESSION_ID = sessionId;
		}

		const remote = req.remote ?? space?.remote;
		// O tmux do usuário também sobrevive ao app: o token precisa valer na próxima abertura.
		if (remote?.kind === "tmux") Object.assign(extraEnv, persistent.env(req.nodeId));
		if (waking) agentHub?.wake(req.nodeId);
		if (effectiveCommand === baseCommand) resumedAt.delete(req.nodeId);
		else if (!ptyManager.isRunning(req.nodeId)) resumedAt.set(req.nodeId, Date.now());
		return ptyManager.start({
			...req,
			command: remote ? effectiveCommand : withClaudeHooks(effectiveCommand, claudeHooksFile),
			extraEnv,
			// Uma sessão que ficou viva é reencontrada mesmo que a preferência tenha sido desligada.
			persistent: !remote && (system.persist || persistent.list().has(req.nodeId)),
			...(remote ? { remote } : {}),
		});
	};

	const ensurePtyStarted = async (nodeId: string): Promise<boolean> => {
		if (ptyManager.isRunning(nodeId)) return true;
		for (const ws of cachedState.workspaces) {
			const node = ws.nodes.find(
				(n): n is TerminalNode => n.id === nodeId && n.kind === "terminal",
			);
			if (!node) continue;
			const floor =
				ws.floors.find((f) => f.id === (node.floorId ?? ws.activeFloorId)) ?? ws.floors[0];
			const cwd = node.cwd || floor?.dirPath || ws.rootDir;
			const res = await startPtyWithRole({
				nodeId: node.id,
				workspaceId: ws.id,
				cwd,
				command: node.command,
				roleId: node.roleId,
				cols: 120,
				rows: 32,
				wake: true,
			});
			if (res.ok && floor?.unloaded) {
				await mutateState((draft) => {
					const targetWs = draft.workspaces.find((w) => w.id === ws.id);
					const targetFloor = targetWs?.floors.find((f) => f.id === floor.id);
					if (targetFloor) {
						targetFloor.unloaded = false;
						targetFloor.asleepReason = undefined;
					}
				}, true);
			}
			return res.ok;
		}
		return false;
	};

	// Ponte portal:command <-> portal:command-result para automação do <webview> via CLI
	const pendingPortalCmds = new Map<
		string,
		{
			resolve: (res: { ok: boolean; data?: unknown; error?: string }) => void;
			timer: ReturnType<typeof setTimeout>;
		}
	>();

	const rejectAllPendingPortalCmds = (reason: string): void => {
		for (const [reqId, pending] of [...pendingPortalCmds.entries()]) {
			clearTimeout(pending.timer);
			pendingPortalCmds.delete(reqId);
			pending.resolve({ ok: false, error: reason });
		}
	};

	ipcMain.on("portal:command-result", (ev, res: PortalCommandResponse) => {
		if (!isAuthorizedSender(ev) || !res || typeof res.requestId !== "string") return;
		const pending = pendingPortalCmds.get(res.requestId);
		if (!pending) return;
		clearTimeout(pending.timer);
		pendingPortalCmds.delete(res.requestId);
		pending.resolve({ ok: Boolean(res.ok), data: res.data, error: res.error });
	});

	const executePortalCommand = async (
		nodeId: string,
		verb: string,
		args: Record<string, unknown>,
	): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
		const portalOwnerWs = cachedState.workspaces.find((w) =>
			w.nodes.some((n) => n.id === nodeId && n.kind === "portal"),
		);
		const portalNode = portalOwnerWs?.nodes.find(
			(n): n is PortalNode => n.id === nodeId && n.kind === "portal",
		);
		if (
			portalOwnerWs &&
			portalNode &&
			(portalOwnerWs.id !== cachedState.activeWorkspaceId ||
				(portalNode.floorId && portalNode.floorId !== portalOwnerWs.activeFloorId))
		) {
			return {
				ok: false,
				error: "Portal não está montado no workspace/floor ativo no momento.",
			};
		}

		// Upload Web real via Chrome DevTools Protocol (DOM.setFileInputFiles)
		if (verb === "upload") {
			const rawArgs = Array.isArray(args.args) ? args.args : [];
			const selector = String(args.selector ?? rawArgs[0] ?? "input[type='file']");
			const rawFiles =
				rawArgs.length > 1
					? rawArgs.slice(1).map(String)
					: [String(args.value ?? args.file ?? "")].filter(Boolean);
			if (rawFiles.length > 0 && !selector.startsWith("@e")) {
				try {
					const allowedRoots = getAllowedRoots(cachedState);
					const safeFiles = await Promise.all(
						rawFiles.map((f) => assertInsideAllowedRoots(f, allowedRoots)),
					);
					const targetPartition = portalNode
						? portalNode.partition || `persist:orquestra-portal-${portalNode.id}`
						: undefined;
					const targetSess = targetPartition ? session.fromPartition(targetPartition) : undefined;
					const candidates = webContents
						.getAllWebContents()
						.filter((wc) => wc.getType() === "webview" && (!targetSess || wc.session === targetSess));
					const wv =
						(portalNode ? candidates.find((wc) => wc.getURL() === portalNode.url) : undefined) ??
						candidates[0];
					if (wv && !wv.isDestroyed()) {
						wv.debugger.attach("1.3");
						try {
							const doc = (await wv.debugger.sendCommand("DOM.getDocument", { depth: 1 })) as {
								root?: { nodeId: number };
							};
							if (doc.root?.nodeId) {
								const query = (await wv.debugger.sendCommand("DOM.querySelector", {
									nodeId: doc.root.nodeId,
									selector,
								})) as { nodeId: number };
								if (query.nodeId) {
									await wv.debugger.sendCommand("DOM.setFileInputFiles", {
										nodeId: query.nodeId,
										files: safeFiles,
									});
									return { ok: true, data: { selector, files: safeFiles, file: safeFiles[0], method: "cdp" } };
								}
							}
						} finally {
							try {
								wv.debugger.detach();
							} catch {
								// já desconectado
							}
						}
					}
				} catch (err) {
					return { ok: false, error: err instanceof Error ? err.message : String(err) };
				}
			}
		}

		if (!mainWindow || mainWindow.isDestroyed()) {
			return { ok: false, error: "Janela principal indisponível." };
		}
		const requestId = crypto.randomBytes(6).toString("hex");
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				pendingPortalCmds.delete(requestId);
				resolve({ ok: false, error: `Timeout ao executar '${verb}' no portal.` });
			}, 20_000);
			pendingPortalCmds.set(requestId, { resolve, timer });
			mainWindow?.webContents.send("portal:command", { requestId, nodeId, verb, args });
		});
	};

	// Intercepta popups OAuth de <webview> abrindo como nova página no fichário do portal pai
	app.on("web-contents-created", (_event, contents) => {
		if (contents.getType() !== "webview") return;
		contents.session.setPermissionRequestHandler((_wc, permission, callback) => {
			// Nunca auto-aprovar clipboard-read para páginas externas em webviews.
			callback(permission === "notifications");
		});
		contents.setWindowOpenHandler(({ url }) => {
			if (isAllowedWebviewUrl(url)) {
				const parentUrl = contents.getURL();
				const ownerPartition = partitionBySession.get(contents.session);
				void mutateState((draft) => {
					// Localiza o portal pai exclusivamente pela session/partition correspondente.
					let targetWs: (typeof draft.workspaces)[number] | undefined;
					let parent: PortalNode | undefined;
					for (const ws of draft.workspaces) {
						const matches = ws.nodes.filter((n): n is PortalNode => {
							if (n.kind !== "portal") return false;
							const part = n.partition || `persist:orquestra-portal-${n.id}`;
							if (ownerPartition) return part === ownerPartition;
							try {
								return session.fromPartition(part) === contents.session;
							} catch {
								return false;
							}
						});
						if (matches.length > 0) {
							targetWs = ws;
							parent = matches.find((n) => n.url === parentUrl) ?? matches[0];
							break;
						}
					}
					if (!targetWs || !parent) return;
					const stackName = parent.stackName || parent.name || "Portais";
					if (!parent.stackName) {
						parent.stackName = stackName;
					}
					const countInStack =
						targetWs.nodes.filter((n) => n.kind === "portal" && n.stackName === stackName).length + 1;
					const popupNode: PortalNode = {
						id: `portal-${crypto.randomBytes(4).toString("hex")}`,
						kind: "portal",
						floorId: parent.floorId ?? targetWs.activeFloorId,
						stackName,
						name: `${parent.name} #${countInStack}`,
						url,
						partition: parent.partition || `persist:orquestra-portal-${parent.id}`,
						x: parent.x,
						y: parent.y,
						width: parent.width,
						height: parent.height,
						zIndex: targetWs.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0) + 1,
						accent: parent.accent ?? "#38bdf8",
					};
					targetWs.nodes.push(popupNode);
				}, true);
			}
			return { action: "deny" };
		});
	});

	const routineScheduler = new RoutineScheduler({
		getState,
		saveState: (s) => saveAndBroadcast(s, true),
		mutateState: (fn) => mutateState(fn, true),
		isNodeBusy: (nodeId) => ptyManager.isBusy(nodeId),
		sendCommand: async ({ nodeId, command }) => {
			const wasRunning = ptyManager.isRunning(nodeId);
			if (!wasRunning) {
				const started = await ensurePtyStarted(nodeId);
				if (!started) return false;
				// Aguarda inicialização breve do shell/agente recém-acordado
				await new Promise((r) => setTimeout(r, 600));
			}
			ptyManager.write(nodeId, `${command}\r`);
		},
		notify: sendNotification,
	});
	routineScheduler.start();

	const ipcServer = new IpcSocketServer({
		socketPath,
		getState,
		saveState: (s) => saveAndBroadcast(s, true),
		mutateState: (fn) => mutateState(fn, true),
		ptyManager,
		routineScheduler,
		linuxAppManager,
		notify: sendNotification,
		floorNotifyHandledByPreferences: () => system.notifiesFloors,
		ensurePtyStarted,
		onAgentSignal: (nodeId) => agentHub?.signalChanged(nodeId),
		onAgentHook: async (...args) => (await agentHub?.handleHook(...args)) ?? null,
		executePortalCommand,
		syncRoleFiles,
		setProxyAuth: (partition: string, username: string, password: string) => {
			proxyAuthMap.set(partition, { username, password });
		},
		clearProxyAuth: (partition: string) => {
			proxyAuthMap.delete(partition);
			for (const key of [...proxyAuthAttempts.keys()]) {
				if (key.startsWith(`${partition}|`)) proxyAuthAttempts.delete(key);
			}
		},
		floorOps: {
			create: createFloorWorktree,
			land: landFloorWorktree,
			delete: deleteFloorWorktree,
		},
	});
	await ipcServer.start().catch((err) => {
		process.stderr.write(`orquestra: falha ao iniciar socket IPC: ${String(err)}\n`);
	});
	try {
		persistent.linkSocket(socketPath);
	} catch (err) {
		console.error("[sessões] caminho estável do socket indisponível:", err);
	}
	// Reconecta já o que ficou aberto, para a Central mostrar o estado real sem esperar cada card.
	for (const nodeId of persistent.list().keys()) void ensurePtyStarted(nodeId);

	// ===== IPC Handlers =====
	ipcMain.handle("editor:open", async (event, workspaceId: string, floorId: string, editor: string) => {
		if (!isAuthorizedSender(event)) return false;
		if (typeof workspaceId !== "string" || typeof floorId !== "string" || typeof editor !== "string") return false;
		const ws = getState().workspaces.find(w => w.id === workspaceId);
		const floor = ws?.floors.find(f => f.id === floorId);
		const folder = floor?.dirPath || ws?.rootDir;
		if (!folder || !floor || !path.isAbsolute(folder)) return false;
		if (editor !== "code" && editor !== "antigravity") return false;
		if (!(await fsp.stat(folder).catch(() => null))?.isDirectory()) return false;
		return new Promise<boolean>(resolve => {
			const child = launchEditor(editor, [folder], { detached: true, stdio: "ignore", shell: false });
			child.once("error", () => resolve(false));
			child.once("spawn", () => { child.unref(); resolve(true); });
		});
	});
	ipcMain.handle("state:load", (ev) => {
		assertAuthorizedSender(ev);
		return getState();
	});
	ipcMain.handle("state:save", async (ev, state: AppState) => {
		assertAuthorizedSender(ev);
		if (!state || typeof state !== "object") {
			return { ok: false as const, stale: true as const, state: getState() };
		}
		const task = saveQueue.then(async () => {
			const incomingRev = state.revision;
			const currentRev = cachedState.revision ?? 1;
			// Protege contra sobrescrita obsoleta do debounce do renderer após mutação da CLI/scheduler
			if (
				typeof incomingRev !== "number" ||
				!Number.isInteger(incomingRev) ||
				incomingRev <= 0 ||
				incomingRev < currentRev
			) {
				const latest = getState();
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("state:changed", latest);
				}
				return { ok: false as const, stale: true as const, state: latest };
			}
			const nextRevision = Math.max(currentRev, incomingRev) + 1;
			const previous = cachedState;
			cachedState = await store.save({ ...state, revision: nextRevision });
			system.notify(previous, cachedState);
			void applyPortalProxies(cachedState);
			return { ok: true as const, revision: cachedState.revision };
		});
		saveQueue = task.catch(() => cachedState);
		return task;
	});
	ipcMain.handle("app:font-families", (ev) => {
		assertAuthorizedSender(ev);
		return new Promise<string[]>(resolve => {
			execFile("fc-list", [":", "family"], {timeout: 3000, encoding: "utf8"}, (error, output) => {
				const families = error ? [] : output.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
				resolve([...new Set(families)].sort((a,b) => a.localeCompare(b,"pt-BR")));
			});
		});
	});
	ipcMain.handle("app:home-dir", (ev) => {
		assertAuthorizedSender(ev);
		return os.homedir();
	});
	ipcMain.handle("app:cli-info", (ev) => {
		assertAuthorizedSender(ev);
		return { socketPath, cliPath };
	});
	ipcMain.handle("app:notify", (ev, payload: { title?: string; body?: string }) => {
		assertAuthorizedSender(ev);
		if (!payload || typeof payload !== "object") return;
		sendNotification(
			typeof payload.title === "string" && payload.title ? payload.title : "Orquestra",
			typeof payload.body === "string" ? payload.body.slice(0, 500) : "",
		);
	});

	ipcMain.handle("dialog:pick-dir", async (ev, defaultPath?: string) => {
		assertAuthorizedSender(ev);
		const res = await dialog.showOpenDialog({
			title: "Escolher pasta do workspace",
			defaultPath: typeof defaultPath === "string" && defaultPath ? defaultPath : os.homedir(),
			properties: ["openDirectory", "createDirectory"],
		});
		if (res.canceled || res.filePaths.length === 0) return null;
		return res.filePaths[0] ?? null;
	});

	ipcMain.handle("dialog:pick-files", async (ev, defaultPath?: string) => {
		assertAuthorizedSender(ev);
		const res = await dialog.showOpenDialog({
			title: "Anexar arquivos",
			defaultPath: typeof defaultPath === "string" && defaultPath ? defaultPath : os.homedir(),
			properties: ["openFile", "multiSelections"],
		});
		if (res.canceled) return [];
		return res.filePaths;
	});

	// Sandbox estrito: leitura inclui workspaces/floors + pastas padrão somente-leitura de skills globais
	ipcMain.handle("fs:list-dir", (ev, dirPath: string) => {
		assertAuthorizedSender(ev);
		if (typeof dirPath !== "string") throw new Error("Caminho inválido.");
		return listDir(dirPath, getReadAllowedRoots(cachedState));
	});
	ipcMain.handle("fs:read-snippet", (ev, filePath: string) => {
		assertAuthorizedSender(ev);
		if (typeof filePath !== "string") throw new Error("Caminho inválido.");
		return readFileSnippet(filePath, 64_000, getReadAllowedRoots(cachedState));
	});
	ipcMain.handle("fs:move-note", async (event, id: string) => {
		try {
			assertAuthorizedSender(event);
			if (typeof id !== "string" || !id.trim()) throw new Error("ID de nota inválido.");
			const findNote = () => cachedState.workspaces.flatMap(ws => ws.nodes).find(n => n.id === id);
			const note = findNote();
			if (note?.kind !== "note" || !note.linkedFilePath) throw new Error("Aguarde o salvamento da nota vinculada.");
			const source = note.linkedFilePath;
			const choice = await dialog.showOpenDialog(mainWindow!, {
				title: `Mover ${path.basename(source)} para…`, defaultPath: path.dirname(source),
				properties: ["openDirectory"], buttonLabel: "Mover para esta pasta",
			});
			if (choice.canceled || !choice.filePaths[0]) return {ok:false, canceled:true};
			await moveNote(source, choice.filePaths[0], getAllowedRoots(cachedState), note.content, async destination => {
				await mutateState((next) => {
					const current = next.workspaces.flatMap(ws => ws.nodes).find(n => n.id === id);
					if (current?.kind !== "note" || current.linkedFilePath !== source || current.content !== note.content) {
						throw new Error("A nota mudou. Tente novamente.");
					}
					for (const ws of next.workspaces) {
						for (const n of ws.nodes) {
							if (n.kind === "note" && n.linkedFilePath === source) n.linkedFilePath = destination;
						}
					}
				}, true);
			});
			return {ok:true};
		} catch (err) {
			return {ok:false, error:err instanceof Error ? err.message : String(err)};
		}
	});
	ipcMain.handle("fs:write-note", async (ev, payload: { filePath: string; content: string }) => {
		try {
			assertAuthorizedSender(ev);
			if (!payload || typeof payload.filePath !== "string" || typeof payload.content !== "string") {
				return { ok: false, error: "Payload de escrita de nota inválido." };
			}
			const allowedRoots = getAllowedRoots(cachedState);
			const safePath = await assertInsideAllowedRoots(payload.filePath, allowedRoots);
			const isActiveLinkedNote = cachedState.workspaces.some((ws) =>
				ws.nodes.some(
					(n) =>
						n.kind === "note" &&
						n.linkedFilePath &&
						path.resolve(n.linkedFilePath) === safePath,
				),
			);
			if (!isActiveLinkedNote && !NOTE_EXT_RE.test(safePath)) {
				return {
					ok: false,
					error: "Escrita permitida apenas para notas vinculadas ativas ou arquivos .md/.txt/.markdown.",
				};
			}
			const existingStat = await fsp.lstat(safePath).catch(() => null);
			if (existingStat) {
				if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
					return { ok: false, error: "Recusado: destino é link simbólico ou não é arquivo regular." };
				}
			}
			const tmpPath = `${safePath}.orq-tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
			try {
				await fsp.writeFile(tmpPath, payload.content, {
					encoding: "utf8",
					mode: existingStat ? existingStat.mode & 0o777 : 0o600,
				});
				await fsp.rename(tmpPath, safePath);
			} catch (err) {
				await fsp.unlink(tmpPath).catch(() => {});
				throw err;
			}
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("git:diff", (ev, dirPath: string) => {
		assertAuthorizedSender(ev);
		if (typeof dirPath !== "string") return { branch: "", status: "", diff: "" };
		return gitDiff(dirPath, getAllowedRoots(cachedState));
	});

	registerGitActions(ipcMain, assertAuthorizedSender, () => getAllowedRoots(cachedState), async (nodeId, text) => {
		const node = cachedState.workspaces.flatMap((w) => w.nodes).find((n) => n.id === nodeId);
		// Em um shell comum o texto viraria comando.
		if (node?.kind !== "terminal" || node.preset === "shell" || !node.command.trim()) return false;
		const wasRunning = ptyManager.isRunning(nodeId);
		if (!(await ensurePtyStarted(nodeId))) return false;
		for (let i = 0; !wasRunning && i < 40; i++) {
			await new Promise((r) => setTimeout(r, 250));
			if (i > 8 && !ptyManager.isBusy(nodeId)) break;
		}
		ptyManager.write(nodeId, `${toPastedPrompt(text)}\r`);
		return true;
	});

	ipcMain.handle(
		"floor:create",
		async (
			ev,
			req: {
				workspaceId: string;
				name: string;
				branch?: string;
				existingBranch?: boolean;
				noGit?: boolean;
				copyMode?: boolean;
				dirPath?: string;
			},
		) => {
			assertAuthorizedSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.name !== "string") {
				return { ok: false, error: "Requisição de criação de andar inválida." };
			}
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			if (!ws) return { ok: false, error: "Workspace não encontrado." };
			return createFloorWorktree({
				rootDir: ws.rootDir,
				name: req.name,
				branch: req.branch,
				existingBranch: req.existingBranch,
				noGit: req.noGit,
				copyMode: req.copyMode,
				dirPath: req.dirPath,
			});
		},
	);

	ipcMain.handle(
		"floor:land",
		async (
			ev,
			req: {
				workspaceId: string;
				floorId: string;
				intoBranch?: string;
				deleteBranch?: boolean;
				keepFloor?: boolean;
			},
		) => {
			assertAuthorizedSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") {
				return { ok: false, error: "Requisição de land inválida." };
			}
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Andar não encontrado." };
			const res = await landFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				intoBranch: req.intoBranch,
				deleteBranch: req.deleteBranch,
				keepFloor: req.keepFloor,
			});
			if (res.ok && res.worktreeRemoved && !req.keepFloor) {
				const floorNodeIds = ws.nodes
					.filter((n) => n.floorId === floor.id && n.kind === "terminal")
					.map((n) => n.id);
				ptyManager.killMany(floorNodeIds);
				const floorLinuxAppIds = ws.nodes
					.filter((n) => n.floorId === floor.id && n.kind === "portal" && Boolean(n.linuxApp))
					.map((n) => n.id);
				if (floorLinuxAppIds.length > 0) {
					await linuxAppManager.stopMany(floorLinuxAppIds);
				}
			}
			return res;
		},
	);

	ipcMain.handle(
		"floor:delete",
		async (
			ev,
			req: {
				workspaceId: string;
				floorId: string;
				keepBranch?: boolean;
				keepFolder?: boolean;
				force?: boolean;
			},
		) => {
			assertAuthorizedSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") {
				return { ok: false, error: "Requisição de exclusão de andar inválida." };
			}
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Andar não encontrado." };
			const floorNodeIds = ws.nodes
				.filter((n) => n.floorId === floor.id && n.kind === "terminal")
				.map((n) => n.id);
			ptyManager.killMany(floorNodeIds);
			const floorLinuxAppIds = ws.nodes
				.filter((n) => n.floorId === floor.id && n.kind === "portal" && Boolean(n.linuxApp))
				.map((n) => n.id);
			if (floorLinuxAppIds.length > 0) {
				await linuxAppManager.stopMany(floorLinuxAppIds);
			}
			return deleteFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				keepBranch: req.keepBranch,
				keepFolder: req.keepFolder,
				force: req.force,
			});
		},
	);

	ipcMain.handle(
		"floor:unload",
		async (ev, req: { workspaceId: string; floorId: string }) => {
			assertAuthorizedSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") return 0;
			let killed = 0;
			let linuxAppIds: string[] = [];
			await mutateState((draft) => {
				const ws = draft.workspaces.find((w) => w.id === req.workspaceId);
				const floor = ws?.floors.find((f) => f.id === req.floorId);
				if (!ws || !floor) return;
				const floorNodes = ws.nodes.filter(
					(n) => (n.floorId ?? ws.floors[0]?.id) === floor.id,
				);
				const floorNodeIds = floorNodes
					.filter((n) => n.kind === "terminal")
					.map((n) => n.id);
				linuxAppIds = floorNodes
					.filter((n) => n.kind === "portal" && Boolean(n.linuxApp))
					.map((n) => n.id);
				for (const node of floorNodes) {
					if (node.kind === "portal" && !node.unloaded) {
						node.unloaded = true;
					}
				}
				killed = ptyManager.killMany(floorNodeIds);
				floor.unloaded = true;
			}, true);
			if (linuxAppIds.length > 0) {
				killed += await linuxAppManager.stopMany(linuxAppIds);
			}
			return killed;
		},
	);

	ipcMain.handle("android:devices", (ev) => {
		assertAuthorizedSender(ev);
		return listAndroidDevices();
	});
	ipcMain.handle("android:screenshot", async (ev, deviceId: string) => {
		assertAuthorizedSender(ev);
		if (typeof deviceId !== "string" || !deviceId.trim()) {
			return { ok: false, error: "Dispositivo Android inválido." };
		}
		try {
			const b64 = await androidScreenshot(deviceId);
			return { ok: true, dataUrl: `data:image/png;base64,${b64}` };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("android:key", async (ev, payload: { deviceId: string; key: string }) => {
		assertAuthorizedSender(ev);
		if (!payload || typeof payload.deviceId !== "string" || typeof payload.key !== "string") {
			return { ok: false, error: "Parâmetros de tecla Android inválidos." };
		}
		try {
			await androidKey(payload.deviceId, payload.key);
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("linux-app:check", (ev) => {
		assertAuthorizedSender(ev);
		return linuxAppManager.check();
	});
	ipcMain.handle("linux-app:list-installed", (ev) => {
		assertAuthorizedSender(ev);
		return listInstalledLinuxApps();
	});
	ipcMain.handle(
		"linux-app:start",
		async (
			ev,
			payload: {
				nodeId?: string;
				config?: {
					command?: string;
					args?: string[];
					preset?: string;
					width?: number;
					height?: number;
					isolatedProfile?: boolean;
				};
			},
		) => {
			assertAuthorizedSender(ev);
			if (!payload || typeof payload.nodeId !== "string" || !payload.nodeId.trim() || !payload.config || typeof payload.config.command !== "string") {
				return { ok: false, error: "Configuração de app Linux inválida." };
			}
			return linuxAppManager.start(payload.nodeId, {
				command: payload.config.command,
				args: Array.isArray(payload.config.args) ? payload.config.args.filter((a): a is string => typeof a === "string") : undefined,
				preset: typeof payload.config.preset === "string" ? payload.config.preset : undefined,
				width: typeof payload.config.width === "number" ? payload.config.width : undefined,
				height: typeof payload.config.height === "number" ? payload.config.height : undefined,
				...(payload.config.isolatedProfile === true ? { isolatedProfile: true } : {}),
			});
		},
	);
	ipcMain.handle("linux-app:stop", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string" || !nodeId.trim()) return false;
		return linuxAppManager.stop(nodeId);
	});
	ipcMain.handle("linux-app:maximize", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string" || !nodeId.trim()) return false;
		return linuxAppManager.maximize(nodeId);
	});
	ipcMain.handle(
		"linux-app:resize",
		(ev, payload: { nodeId?: string; width?: number; height?: number }) => {
			assertAuthorizedSender(ev);
			if (
				!payload ||
				typeof payload.nodeId !== "string" ||
				!payload.nodeId.trim() ||
				typeof payload.width !== "number" ||
				typeof payload.height !== "number"
			) {
				return { ok: false, error: "Parâmetros de redimensionamento inválidos." };
			}
			return linuxAppManager.resize(payload.nodeId, payload.width, payload.height);
		},
	);
	ipcMain.handle(
		"linux-app:detach",
		async (
			ev,
			payload: {
				nodeId?: string;
				config?: {
					command?: string;
					args?: string[];
					preset?: string;
					width?: number;
					height?: number;
					isolatedProfile?: boolean;
				};
			},
		) => {
			assertAuthorizedSender(ev);
			if (
				!payload ||
				typeof payload.nodeId !== "string" ||
				!payload.nodeId.trim() ||
				!payload.config ||
				typeof payload.config.command !== "string"
			) {
				return { ok: false, error: "Configuração inválida para destacar aplicativo." };
			}
			return linuxAppManager.detach(payload.nodeId, {
				command: payload.config.command,
				args: Array.isArray(payload.config.args)
					? payload.config.args.filter((a): a is string => typeof a === "string")
					: undefined,
				preset: typeof payload.config.preset === "string" ? payload.config.preset : undefined,
				width: typeof payload.config.width === "number" ? payload.config.width : undefined,
				height: typeof payload.config.height === "number" ? payload.config.height : undefined,
				...(payload.config.isolatedProfile === true ? { isolatedProfile: true } : {}),
			});
		},
	);
	ipcMain.handle("linux-app:audio-get", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string" || !nodeId.trim()) {
			return { available: false, found: false, muted: false, volume: 100, sinkInputIds: [] };
		}
		return linuxAppManager.getAudio(nodeId);
	});
	ipcMain.handle(
		"linux-app:audio-mute",
		(ev, payload: { nodeId?: string; muted?: boolean }) => {
			assertAuthorizedSender(ev);
			if (!payload || typeof payload.nodeId !== "string" || !payload.nodeId.trim()) {
				return { available: false, found: false, muted: false, volume: 100, sinkInputIds: [] };
			}
			return linuxAppManager.setAudioMute(payload.nodeId, Boolean(payload.muted));
		},
	);
	ipcMain.handle(
		"linux-app:audio-volume",
		(ev, payload: { nodeId?: string; volume?: number }) => {
			assertAuthorizedSender(ev);
			if (
				!payload ||
				typeof payload.nodeId !== "string" ||
				!payload.nodeId.trim() ||
				typeof payload.volume !== "number"
			) {
				return { available: false, found: false, muted: false, volume: 100, sinkInputIds: [] };
			}
			return linuxAppManager.setAudioVolume(payload.nodeId, payload.volume);
		},
	);
	ipcMain.handle("linux-app:stats", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string" || !nodeId.trim()) return { pids: 0, memoryMb: 0 };
		return linuxAppManager.getMetrics(nodeId);
	});
	ipcMain.handle("linux-app:status", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string" || !nodeId.trim()) return null;
		return linuxAppManager.getStatus(nodeId);
	});
	ipcMain.handle("linux-app:list", (ev) => {
		assertAuthorizedSender(ev);
		return linuxAppManager.list();
	});
	ipcMain.handle("space:test-remote", (ev, remote) => {
		assertAuthorizedSender(ev);
		return testRemoteConnection(remote);
	});

	ipcMain.handle("routine:run-now", async (ev, routineId: string) => {
		assertAuthorizedSender(ev);
		if (typeof routineId !== "string" || !routineId.trim()) {
			return { ok: false, error: "ID de rotina inválido." };
		}
		const res = await routineScheduler.runNow(routineId);
		return { ok: res.ok, error: res.error };
	});

	ipcMain.handle("pty:start", (ev, req: PtyStartRequest) => {
		assertAuthorizedSender(ev);
		if (!req || typeof req.nodeId !== "string" || typeof req.workspaceId !== "string") {
			return { ok: false, error: "Requisição de PTY inválida." };
		}
		return startPtyWithRole(req);
	});
	ipcMain.on("pty:write", (ev, payload: { nodeId?: string; data?: string }) => {
		if (!isAuthorizedSender(ev)) return;
		if (!payload || typeof payload.nodeId !== "string" || typeof payload.data !== "string") return;
		agentHub?.userTyped(payload.nodeId, payload.data);
		ptyManager.write(payload.nodeId, payload.data);
	});
	ipcMain.on("pty:resize", (ev, payload: { nodeId?: string; cols?: number; rows?: number }) => {
		if (!isAuthorizedSender(ev)) return;
		if (
			!payload ||
			typeof payload.nodeId !== "string" ||
			typeof payload.cols !== "number" ||
			typeof payload.rows !== "number"
		) {
			return;
		}
		ptyManager.resize(payload.nodeId, payload.cols, payload.rows);
	});
	ipcMain.handle("pty:kill", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		if (typeof nodeId !== "string") return;
		agentHub?.forget(nodeId);
		ptyManager.kill(nodeId);
	});
	ipcMain.handle("pty:stop", (ev, nodeId: unknown) => {
		assertAuthorizedSender(ev);
		return typeof nodeId === "string" && ptyManager.stop(nodeId);
	});
	ipcMain.handle("pty:kill-many", (ev, nodeIds: string[]) => {
		assertAuthorizedSender(ev);
		if (!Array.isArray(nodeIds)) return 0;
		return ptyManager.killMany(nodeIds.filter((id): id is string => typeof id === "string"));
	});
	ipcMain.handle("pty:unload-workspace", (ev, workspaceId: string) => {
		assertAuthorizedSender(ev);
		if (typeof workspaceId !== "string") return 0;
		const ws = getState().workspaces.find((w) => w.id === workspaceId);
		const linuxAppIds = ws
			? ws.nodes.filter((n) => n.kind === "portal" && Boolean(n.linuxApp)).map((n) => n.id)
			: [];
		if (linuxAppIds.length > 0) {
			void linuxAppManager.stopMany(linuxAppIds);
		}
		return ptyManager.unloadWorkspace(workspaceId);
	});
	ipcMain.handle("pty:list-active", (ev) => {
		assertAuthorizedSender(ev);
		return ptyManager.listActive();
	});
	ipcMain.handle("pty:list-processes", (ev, nodeId: string) => {
		assertAuthorizedSender(ev);
		return typeof nodeId === "string" ? ptyManager.listProcesses(nodeId) : [];
	});

	registerMemoryHandlers({
		assertAuthorizedSender,
		getState,
		mutateState,
		ptyManager,
		linuxAppManager,
	});
	registerProviders(getState, isAuthorizedSender);
	await registerBackups(
		getState,
		async (state) => {
			await saveAndBroadcast(state);
		},
		storageDir,
		{
			isAuthorizedSender,
			onAfterRestore: async (restoredState) => {
				const validTerminalIds = new Set(
					restoredState.workspaces.flatMap((w) =>
						w.nodes.filter((n) => n.kind === "terminal").map((n) => n.id),
					),
				);
				const orphanIds = Object.keys(ptyManager.listActive()).filter(
					(id) => !validTerminalIds.has(id),
				);
				if (orphanIds.length > 0) ptyManager.killMany(orphanIds);
				await applyPortalProxies(restoredState);
			},
		},
	);
	mainWindow = createWindow();
	mainWindow.on("closed", () => {
		rejectAllPendingPortalCmds("Janela principal fechada.");
	});
	system.attach(mainWindow);

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			mainWindow = createWindow();
			mainWindow.on("closed", () => {
				rejectAllPendingPortalCmds("Janela principal fechada.");
			});
			system.attach(mainWindow);
		}
	});

	app.on("before-quit", () => {
		if (!system.exiting) return;
		rejectAllPendingPortalCmds("Orquestra encerrando.");
		routineScheduler.stop();
		void ipcServer.close();
		try {
			fs.unlinkSync(socketPath);
		} catch {
			// já removido
		}
		agentHub?.history.flush();
		ptyManager.killAll({ detach: system.persist });
		linuxAppManager.stopAllSync();
	});
});

// Preserva a última edição: só encerra depois de esvaziar a fila de gravação.
let flushSaves: (() => Promise<unknown>) | null = null;
app.on("will-quit", (event) => {
	if (!flushSaves) return;
	event.preventDefault();
	const flush = flushSaves;
	flushSaves = null;
	// `app.exit`: a limpeza de `before-quit` já rodou e um segundo `app.quit` aqui não encerra o processo.
	void Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => app.exit());
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});
