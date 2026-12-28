import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Notification } from "electron";
import * as pty from "node-pty";
import type { AppState, PtyStartRequest } from "../shared/types.ts";
import { gitDiff, listDir, readFileSnippet } from "./fs-git.ts";
import { createFloorWorktree, deleteFloorWorktree, landFloorWorktree } from "./git-floors.ts";
import { IpcSocketServer } from "./ipc-socket.ts";
import { PtyManager } from "./pty-manager.ts";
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

	const getState = (): AppState => structuredClone(cachedState);
	const saveAndBroadcast = async (nextState: AppState, broadcast = true): Promise<AppState> => {
		cachedState = await store.save(nextState);
		if (broadcast && mainWindow && !mainWindow.isDestroyed()) {
			mainWindow.webContents.send("state:changed", cachedState);
		}
		return cachedState;
	};

	const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
	const socketPath = path.join(runtimeDir, `orquestra-${process.pid}.sock`);
	const cliDir = path.resolve(__dirname, "..", "bin");
	const cliPath = path.join(cliDir, "orquestra-cli.mjs");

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

	const routineScheduler = new RoutineScheduler({
		getState,
		saveState: (s) => saveAndBroadcast(s, true),
		isNodeBusy: (nodeId) => ptyManager.isBusy(nodeId),
		sendCommand: ({ nodeId, command }) => {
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
		await saveAndBroadcast(state, false);
		return { ok: true as const };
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

	ipcMain.handle("fs:list-dir", (_ev, dirPath: string) => listDir(dirPath));
	ipcMain.handle("fs:read-snippet", (_ev, filePath: string) => readFileSnippet(filePath));
	ipcMain.handle("git:diff", (_ev, dirPath: string) => gitDiff(dirPath));

	ipcMain.handle(
		"floor:create",
		async (_ev, req: { workspaceId: string; name: string; branch?: string; noGit?: boolean }) => {
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			if (!ws) return { ok: false, error: "Workspace não encontrado." };
			return createFloorWorktree({
				rootDir: ws.rootDir,
				name: req.name,
				branch: req.branch,
				noGit: req.noGit,
			});
		},
	);

	ipcMain.handle(
		"floor:land",
		async (
			_ev,
			req: { workspaceId: string; floorId: string; intoBranch?: string; deleteBranch?: boolean },
		) => {
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Floor não encontrado." };
			return landFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				intoBranch: req.intoBranch,
				deleteBranch: req.deleteBranch,
			});
		},
	);

	ipcMain.handle(
		"floor:delete",
		async (_ev, req: { workspaceId: string; floorId: string; keepBranch?: boolean }) => {
			const ws = cachedState.workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Floor não encontrado." };
			return deleteFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				keepBranch: req.keepBranch,
			});
		},
	);

	ipcMain.handle("routine:run-now", async (_ev, routineId: string) => {
		const res = await routineScheduler.runNow(routineId);
		return { ok: res.ok, error: res.error };
	});

	ipcMain.handle("pty:start", (_ev, req: PtyStartRequest) => {
		const currentPath = process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
		const withCliPath =
			fs.existsSync(cliDir) && !currentPath.split(":").includes(cliDir)
				? `${cliDir}:${currentPath}`
				: currentPath;
		return ptyManager.start({
			...req,
			extraEnv: {
				...(req.extraEnv ?? {}),
				ORQUESTRA_SOCKET: socketPath,
				ORQUESTRA_NODE_ID: req.nodeId,
				ORQUESTRA_WORKSPACE_ID: req.workspaceId,
				ORQUESTRA_CLI: cliPath,
				PATH: withCliPath,
			},
		});
	});
	ipcMain.on("pty:write", (_ev, payload: { nodeId: string; data: string }) => {
		ptyManager.write(payload.nodeId, payload.data);
	});
	ipcMain.on("pty:resize", (_ev, payload: { nodeId: string; cols: number; rows: number }) => {
		ptyManager.resize(payload.nodeId, payload.cols, payload.rows);
	});
	ipcMain.handle("pty:kill", (_ev, nodeId: string) => {
		ptyManager.kill(nodeId);
	});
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
