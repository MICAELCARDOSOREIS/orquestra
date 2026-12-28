import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import * as pty from "node-pty";
import type { AppState, PtyStartRequest } from "../shared/types.ts";
import { PtyManager } from "./pty-manager.ts";
import { WorkspaceStore } from "./store.ts";

let mainWindow: BrowserWindow | null = null;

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

void app.whenReady().then(() => {
	const stateFile = path.join(app.getPath("userData"), "orquestra-state.json");
	const store = new WorkspaceStore(stateFile, os.homedir());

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

	ipcMain.handle("state:load", () => store.load());
	ipcMain.handle("state:save", async (_ev, state: AppState) => {
		await store.save(state);
		return { ok: true as const };
	});
	ipcMain.handle("app:home-dir", () => os.homedir());
	ipcMain.handle("dialog:pick-dir", async (_ev, defaultPath?: string) => {
		const res = await dialog.showOpenDialog({
			title: "Escolher pasta do workspace",
			defaultPath: defaultPath || os.homedir(),
			properties: ["openDirectory", "createDirectory"],
		});
		if (res.canceled || res.filePaths.length === 0) return null;
		return res.filePaths[0] ?? null;
	});

	ipcMain.handle("pty:start", (_ev, req: PtyStartRequest) => ptyManager.start(req));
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
		ptyManager.killAll();
	});
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});
