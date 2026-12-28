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
	pickDirectory: (defaultPath?: string) => ipcRenderer.invoke("dialog:pick-dir", defaultPath),
	getHomeDir: () => ipcRenderer.invoke("app:home-dir"),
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
