import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Notification, session, webContents } from "electron";
import * as pty from "node-pty";
import type {
	AgentRole,
	AppState,
	PortalCommandResponse,
	PortalNode,
	PtyStartRequest,
	TerminalNode,
} from "../shared/types.ts";
import { androidKey, androidScreenshot } from "./android-portal.ts";
import { assertInsideAllowedRoots, gitDiff, listDir, readFileSnippet } from "./fs-git.ts";
import { createFloorWorktree, deleteFloorWorktree, landFloorWorktree } from "./git-floors.ts";
import { IpcSocketServer } from "./ipc-socket.ts";
import { PtyManager } from "./pty-manager.ts";
import { testRemoteConnection } from "./remote-spaces.ts";
import { RoutineScheduler } from "./routines.ts";
import { WorkspaceStore } from "./store.ts";

let mainWindow: BrowserWindow | null = null;

function isAllowedWebviewUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

function sendNotification(title: string, body: string): void {
	if (Notification.isSupported()) {
		new Notification({ title, body }).show();
	}
}

const SAFE_SESSION_ID_RE = /^[a-zA-Z0-9._:-]{4,128}$/;

function buildResumeCommand(
	preset: string,
	command: string,
	lastSessionId?: string,
): string {
	if (!lastSessionId || !SAFE_SESSION_ID_RE.test(lastSessionId)) return command;
	const p = (preset || "").toLowerCase();
	if (p.includes("claude") && command && !command.includes("--resume")) {
		return `${command} --resume ${lastSessionId}`;
	}
	if (p.includes("codex") && command && !command.includes("resume")) {
		return `${command} resume ${lastSessionId}`;
	}
	return command;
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
	const body = `<working_directory>\n${workspaceRoot}\n</working_directory>\n\n<your_assigned_role>\n# ${role.name}\n\n${role.prompt}\n</your_assigned_role>\n`;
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

	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

	const devUrl = process.env.ORQUESTRA_DEV_URL;
	if (devUrl) {
		void win.loadURL(devUrl);
	} else {
		void win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
	}

	win.on("closed", () => {
		if (mainWindow === win) mainWindow = null;
	});

	return win;
}

void app.whenReady().then(async () => {
	const stateFile = path.join(app.getPath("userData"), "orquestra-state.json");
	const store = new WorkspaceStore(stateFile, os.homedir());
	let cachedState: AppState = await store.load();
	const appliedProxies = new Map<string, string>();
	// Credenciais HTTP 407 mantidas SOMENTE em memória (nunca persistidas nem logadas)
	const proxyAuthMap = new Map<string, { username: string; password: string }>();
	const partitionBySession = new WeakMap<Electron.Session, string>();

	app.on("login", (event, wc, _details, authInfo, callback) => {
		if (!authInfo.isProxy) return;
		const partition = partitionBySession.get(wc.session);
		const creds = partition ? proxyAuthMap.get(partition) : undefined;
		if (!creds) return;
		event.preventDefault();
		callback(creds.username, creds.password);
	});

	const applyPortalProxies = async (state: AppState): Promise<void> => {
		for (const ws of state.workspaces) {
			for (const node of ws.nodes) {
				if (node.kind !== "portal" || !node.proxy) continue;
				const partition = node.partition || `persist:orquestra-portal-${node.id}`;
				const rules = node.proxyAllowDirect ? `${node.proxy},direct://` : node.proxy;
				const bypass = node.proxyBypass || "<local>";
				const key = `${rules}|${bypass}`;
				if (appliedProxies.get(partition) === key) continue;
				appliedProxies.set(partition, key);
				try {
					const sess = session.fromPartition(partition);
					partitionBySession.set(sess, partition);
					await sess.setProxy({ proxyRules: rules, proxyBypassRules: bypass });
				} catch {
					// Proxy inválido não derruba o app
				}
			}
		}
	};

	let saveQueue: Promise<AppState> = Promise.resolve(cachedState);
	const getState = (): AppState => structuredClone(cachedState);
	const saveAndBroadcast = (nextState: AppState, broadcast = true): Promise<AppState> => {
		const task = saveQueue.then(async () => {
			const nextRevision = Math.max(cachedState.revision ?? 1, nextState.revision ?? 1) + 1;
			cachedState = await store.save({ ...nextState, revision: nextRevision });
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

	const ptyManager = new PtyManager(
		(file, args, options) => pty.spawn(file, args, options),
		{
			onData: (ev) => {
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("pty:data", ev);
				}
			},
			onStatus: (ev) => {
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("pty:status", ev);
				}
			},
		},
	);

	const startPtyWithRole = async (req: PtyStartRequest) => {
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

		const effectiveCommand = buildResumeCommand(
			node?.preset ?? "",
			req.command ?? node?.command ?? "",
			node?.lastSessionId,
		);
		if (node?.lastSessionId && SAFE_SESSION_ID_RE.test(node.lastSessionId)) {
			extraEnv.ORQUESTRA_SESSION_ID = node.lastSessionId;
		}

		return ptyManager.start({
			...req,
			command: effectiveCommand,
			extraEnv,
			...(req.remote ?? space?.remote ? { remote: req.remote ?? space?.remote } : {}),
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
			});
			if (res.ok && floor?.unloaded) {
				const next = getState();
				const targetWs = next.workspaces.find((w) => w.id === ws.id);
				const targetFloor = targetWs?.floors.find((f) => f.id === floor.id);
				if (targetFloor) {
					targetFloor.unloaded = false;
					await saveAndBroadcast(next, true);
				}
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

	ipcMain.on("portal:command-result", (_ev, res: PortalCommandResponse) => {
		const pending = pendingPortalCmds.get(res.requestId);
		if (!pending) return;
		clearTimeout(pending.timer);
		pendingPortalCmds.delete(res.requestId);
		pending.resolve({ ok: res.ok, data: res.data, error: res.error });
	});

	const executePortalCommand = async (
		nodeId: string,
		verb: string,
		args: Record<string, unknown>,
	): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
		// Upload Web real via Chrome DevTools Protocol (DOM.setFileInputFiles)
		if (verb === "upload") {
			const rawArgs = Array.isArray(args.args) ? args.args : [];
			const selector = String(args.selector ?? rawArgs[0] ?? "input[type='file']");
			const rawFile = String(args.value ?? args.file ?? rawArgs[1] ?? "");
			if (rawFile) {
				try {
					const safeFile = await assertInsideAllowedRoots(rawFile, getAllowedRoots(cachedState));
					const portalNode = cachedState.workspaces
						.flatMap((w) => w.nodes)
						.find((n): n is PortalNode => n.id === nodeId && n.kind === "portal");
					const targetPartition = portalNode
						? portalNode.partition || `persist:orquestra-portal-${portalNode.id}`
						: undefined;
					const targetSess = targetPartition ? session.fromPartition(targetPartition) : undefined;
					const wv = webContents
						.getAllWebContents()
						.find((wc) => wc.getType() === "webview" && (!targetSess || wc.session === targetSess));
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
										files: [safeFile],
									});
									return { ok: true, data: { selector, file: safeFile, method: "cdp" } };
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
			callback(permission === "clipboard-read" || permission === "notifications");
		});
		contents.setWindowOpenHandler(({ url }) => {
			if (isAllowedWebviewUrl(url)) {
				const parentUrl = contents.getURL();
				const next = getState();
				const ws =
					next.workspaces.find((w) => w.id === next.activeWorkspaceId) ?? next.workspaces[0];
				if (ws) {
					const parent =
						ws.nodes.find(
							(n): n is PortalNode => n.kind === "portal" && n.url === parentUrl,
						) ??
						ws.nodes.find(
							(n): n is PortalNode =>
								n.kind === "portal" && (!n.floorId || n.floorId === ws.activeFloorId),
						);
					const stackName = parent?.stackName || parent?.name || "Portais";
					if (parent && !parent.stackName) {
						parent.stackName = stackName;
					}
					const countInStack =
						ws.nodes.filter((n) => n.kind === "portal" && n.stackName === stackName).length + 1;
					const popupNode: PortalNode = {
						id: `portal-${crypto.randomBytes(4).toString("hex")}`,
						kind: "portal",
						floorId: parent?.floorId ?? ws.activeFloorId,
						stackName,
						name: `${parent?.name ?? "Portal"} #${countInStack}`,
						url,
						partition: parent?.partition || (parent ? `persist:orquestra-portal-${parent.id}` : undefined),
						x: parent?.x ?? 240,
						y: parent?.y ?? 140,
						width: parent?.width ?? 760,
						height: parent?.height ?? 560,
						zIndex: ws.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0) + 1,
						accent: parent?.accent ?? "#38bdf8",
					};
					ws.nodes.push(popupNode);
					void saveAndBroadcast(next, true);
				}
			}
			return { action: "deny" };
		});
	});

	const routineScheduler = new RoutineScheduler({
		getState,
		saveState: (s) => saveAndBroadcast(s, true),
		isNodeBusy: (nodeId) => ptyManager.isBusy(nodeId),
		sendCommand: async ({ nodeId, command }) => {
			const wasRunning = ptyManager.isRunning(nodeId);
			if (!wasRunning) {
				const started = await ensurePtyStarted(nodeId);
				if (!started) return;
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
		ptyManager,
		routineScheduler,
		notify: sendNotification,
		ensurePtyStarted,
		executePortalCommand,
		syncRoleFiles,
		setProxyAuth: (partition: string, username: string, password: string) => {
			proxyAuthMap.set(partition, { username, password });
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

	// ===== IPC Handlers =====
	ipcMain.handle("state:load", () => getState());
	ipcMain.handle("state:save", async (_ev, state: AppState) => {
		const incomingRev = state.revision ?? 0;
		const currentRev = cachedState.revision ?? 1;
		// Protege contra sobrescrita obsoleta do debounce do renderer após mutação da CLI/scheduler
		if (incomingRev > 0 && incomingRev < currentRev) {
			if (mainWindow && !mainWindow.isDestroyed()) {
				mainWindow.webContents.send("state:changed", cachedState);
			}
			return { ok: true as const, revision: currentRev };
		}
		const saved = await saveAndBroadcast(state, false);
		return { ok: true as const, revision: saved.revision };
	});
	ipcMain.handle("app:home-dir", () => os.homedir());
	ipcMain.handle("app:cli-info", () => ({ socketPath, cliPath }));
	ipcMain.handle("app:notify", (_ev, payload: { title: string; body: string }) => {
		sendNotification(payload.title || "Orquestra", payload.body || "");
	});

	ipcMain.handle("dialog:pick-dir", async (_ev, defaultPath?: string) => {
		const res = await dialog.showOpenDialog({
			title: "Escolher pasta do workspace",
			defaultPath: defaultPath || os.homedir(),
			properties: ["openDirectory", "createDirectory"],
		});
		if (res.canceled || res.filePaths.length === 0) return null;
		return res.filePaths[0] ?? null;
	});

	ipcMain.handle("dialog:pick-files", async (_ev, defaultPath?: string) => {
		const res = await dialog.showOpenDialog({
			title: "Anexar arquivos",
			defaultPath: defaultPath || os.homedir(),
			properties: ["openFile", "multiSelections"],
		});
		if (res.canceled) return [];
		return res.filePaths;
	});

	// Sandbox estrito: restringe leitura ao conjunto de workspaces/floors registrados
	ipcMain.handle("fs:list-dir", (_ev, dirPath: string) =>
		listDir(dirPath, getAllowedRoots(cachedState)),
	);
	ipcMain.handle("fs:read-snippet", (_ev, filePath: string) =>
		readFileSnippet(filePath, 64_000, getAllowedRoots(cachedState)),
	);
	ipcMain.handle("fs:write-note", async (_ev, payload: { filePath: string; content: string }) => {
		try {
			const safePath = await assertInsideAllowedRoots(
				payload.filePath,
				getAllowedRoots(cachedState),
			);
			await fsp.writeFile(safePath, payload.content, "utf8");
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("git:diff", (_ev, dirPath: string) =>
		gitDiff(dirPath, getAllowedRoots(cachedState)),
	);

	ipcMain.handle(
		"floor:create",
		async (
			_ev,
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
			_ev,
			req: {
				workspaceId: string;
				floorId: string;
				intoBranch?: string;
				deleteBranch?: boolean;
				keepFloor?: boolean;
			},
		) => {
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Floor não encontrado." };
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
			}
			return res;
		},
	);

	ipcMain.handle(
		"floor:delete",
		async (
			_ev,
			req: {
				workspaceId: string;
				floorId: string;
				keepBranch?: boolean;
				keepFolder?: boolean;
			},
		) => {
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Floor não encontrado." };
			const floorNodeIds = ws.nodes
				.filter((n) => n.floorId === floor.id && n.kind === "terminal")
				.map((n) => n.id);
			ptyManager.killMany(floorNodeIds);
			return deleteFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				keepBranch: req.keepBranch,
				keepFolder: req.keepFolder,
			});
		},
	);

	ipcMain.handle(
		"floor:unload",
		async (_ev, req: { workspaceId: string; floorId: string }) => {
			const next = getState();
			const ws = next.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return 0;
			const floorNodeIds = ws.nodes
				.filter((n) => (n.floorId ?? ws.floors[0]?.id) === floor.id && n.kind === "terminal")
				.map((n) => n.id);
			const killed = ptyManager.killMany(floorNodeIds);
			floor.unloaded = true;
			await saveAndBroadcast(next, true);
			return killed;
		},
	);

	ipcMain.handle("android:screenshot", async (_ev, deviceId: string) => {
		try {
			const b64 = await androidScreenshot(deviceId);
			return { ok: true, dataUrl: `data:image/png;base64,${b64}` };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("android:key", async (_ev, payload: { deviceId: string; key: string }) => {
		try {
			await androidKey(payload.deviceId, payload.key);
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	});
	ipcMain.handle("space:test-remote", (_ev, remote) => testRemoteConnection(remote));

	ipcMain.handle("routine:run-now", async (_ev, routineId: string) => {
		const res = await routineScheduler.runNow(routineId);
		return { ok: res.ok, error: res.error };
	});

	ipcMain.handle("pty:start", (_ev, req: PtyStartRequest) => startPtyWithRole(req));
	ipcMain.on("pty:write", (_ev, payload: { nodeId: string; data: string }) => {
		ptyManager.write(payload.nodeId, payload.data);
	});
	ipcMain.on("pty:resize", (_ev, payload: { nodeId: string; cols: number; rows: number }) => {
		ptyManager.resize(payload.nodeId, payload.cols, payload.rows);
	});
	ipcMain.handle("pty:kill", (_ev, nodeId: string) => {
		ptyManager.kill(nodeId);
	});
	ipcMain.handle("pty:kill-many", (_ev, nodeIds: string[]) => ptyManager.killMany(nodeIds));
	ipcMain.handle("pty:unload-workspace", (_ev, workspaceId: string) =>
		ptyManager.unloadWorkspace(workspaceId),
	);
	ipcMain.handle("pty:list-active", () => ptyManager.listActive());

	mainWindow = createWindow();

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			mainWindow = createWindow();
		}
	});

	app.on("before-quit", () => {
		routineScheduler.stop();
		void ipcServer.close();
		ptyManager.killAll();
	});
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});
