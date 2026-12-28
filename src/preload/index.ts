import { contextBridge, ipcRenderer } from "electron";
import type {
	AppState,
	OrquestraApi,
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
	getHomeDir: () => ipcRenderer.invoke("app:home-dir"),
	getCliInfo: () => ipcRenderer.invoke("app:cli-info"),
	listDir: (dirPath: string) => ipcRenderer.invoke("fs:list-dir", dirPath),
	readFileSnippet: (filePath: string) => ipcRenderer.invoke("fs:read-snippet", filePath),
	gitDiff: (dirPath: string) => ipcRenderer.invoke("git:diff", dirPath),
	floorCreate: (req) => ipcRenderer.invoke("floor:create", req),
	floorLand: (req) => ipcRenderer.invoke("floor:land", req),
	floorDelete: (req) => ipcRenderer.invoke("floor:delete", req),
	routineRunNow: (routineId: string) => ipcRenderer.invoke("routine:run-now", routineId),
	notify: (title: string, body: string) => ipcRenderer.invoke("app:notify", { title, body }),
	ptyStart: (req: PtyStartRequest) => ipcRenderer.invoke("pty:start", req),
	ptyWrite: (nodeId: string, data: string) => ipcRenderer.send("pty:write", { nodeId, data }),
	ptyResize: (nodeId: string, cols: number, rows: number) =>
		ipcRenderer.send("pty:resize", { nodeId, cols, rows }),
	ptyKill: (nodeId: string) => ipcRenderer.invoke("pty:kill", nodeId),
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
