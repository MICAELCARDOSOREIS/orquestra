import { contextBridge, ipcRenderer } from "electron";
import type {
	AppState,
	OrquestraApi,
	PortalCommandRequest,
	PortalCommandResponse,
	PtyDataEvent,
	PtyStartRequest,
	PtyStatusEvent,
} from "../shared/types.ts";

const api: OrquestraApi = {
	loadState: () => ipcRenderer.invoke("state:load"),
	saveState: (state: AppState) => ipcRenderer.invoke("state:save", state),
	onStateChanged: (cb: (state: AppState) => void) => {
		const listener = (_event: Electron.IpcRendererEvent, payload: AppState) => cb(payload);
		ipcRenderer.on("state:changed", listener);
		return () => {
			ipcRenderer.removeListener("state:changed", listener);
		};
	},
	pickDirectory: (defaultPath?: string) => ipcRenderer.invoke("dialog:pick-dir", defaultPath),
	pickFiles: (defaultPath?: string) => ipcRenderer.invoke("dialog:pick-files", defaultPath),
	getHomeDir: () => ipcRenderer.invoke("app:home-dir"),
	getCliInfo: () => ipcRenderer.invoke("app:cli-info"),
	listDir: (dirPath: string) => ipcRenderer.invoke("fs:list-dir", dirPath),
	readFileSnippet: (filePath: string) => ipcRenderer.invoke("fs:read-snippet", filePath),
	writeLinkedNoteFile: (filePath: string, content: string) =>
		ipcRenderer.invoke("fs:write-note", { filePath, content }),
	gitDiff: (dirPath: string) => ipcRenderer.invoke("git:diff", dirPath),
	floorCreate: (req) => ipcRenderer.invoke("floor:create", req),
	floorLand: (req) => ipcRenderer.invoke("floor:land", req),
	floorDelete: (req) => ipcRenderer.invoke("floor:delete", req),
	floorUnload: (req) => ipcRenderer.invoke("floor:unload", req),
	routineRunNow: (routineId: string) => ipcRenderer.invoke("routine:run-now", routineId),
	notify: (title: string, body: string) => ipcRenderer.invoke("app:notify", { title, body }),
	onPortalCommand: (cb: (req: PortalCommandRequest) => void) => {
		const listener = (_event: Electron.IpcRendererEvent, payload: PortalCommandRequest) => cb(payload);
		ipcRenderer.on("portal:command", listener);
		return () => {
			ipcRenderer.removeListener("portal:command", listener);
		};
	},
	sendPortalCommandResult: (res: PortalCommandResponse) =>
		ipcRenderer.send("portal:command-result", res),
	androidScreenshot: (deviceId: string) => ipcRenderer.invoke("android:screenshot", deviceId),
	androidKey: (deviceId: string, key: string) =>
		ipcRenderer.invoke("android:key", { deviceId, key }),
	testRemoteSpace: (remote) => ipcRenderer.invoke("space:test-remote", remote),
	ptyStart: (req: PtyStartRequest) => ipcRenderer.invoke("pty:start", req),
	ptyWrite: (nodeId: string, data: string) => ipcRenderer.send("pty:write", { nodeId, data }),
	ptyResize: (nodeId: string, cols: number, rows: number) =>
		ipcRenderer.send("pty:resize", { nodeId, cols, rows }),
	ptyKill: (nodeId: string) => ipcRenderer.invoke("pty:kill", nodeId),
	ptyKillMany: (nodeIds: string[]) => ipcRenderer.invoke("pty:kill-many", nodeIds),
	ptyUnloadWorkspace: (workspaceId: string) =>
		ipcRenderer.invoke("pty:unload-workspace", workspaceId),
	ptyListActive: () => ipcRenderer.invoke("pty:list-active"),
	onPtyData: (cb: (ev: PtyDataEvent) => void) => {
		const listener = (_event: Electron.IpcRendererEvent, payload: PtyDataEvent) => cb(payload);
		ipcRenderer.on("pty:data", listener);
		return () => {
			ipcRenderer.removeListener("pty:data", listener);
		};
	},
	onPtyStatus: (cb: (ev: PtyStatusEvent) => void) => {
		const listener = (_event: Electron.IpcRendererEvent, payload: PtyStatusEvent) => cb(payload);
		ipcRenderer.on("pty:status", listener);
		return () => {
			ipcRenderer.removeListener("pty:status", listener);
		};
	},
};

contextBridge.exposeInMainWorld("orquestra", api);
