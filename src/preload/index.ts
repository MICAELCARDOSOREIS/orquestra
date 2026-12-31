import { backups } from "./backups.ts";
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
	storageInfo: () => ipcRenderer.invoke("storage:info"),
	storagePick: () => ipcRenderer.invoke("storage:pick"),
	providers: () => ipcRenderer.invoke("providers:list"),
	openProviders: () => ipcRenderer.invoke("providers:open"),
	backups,
	preferences: value => ipcRenderer.invoke("desktop:prefs", value),
	desktopInfo: action => ipcRenderer.invoke("desktop:info", action),
	appUpdate: action => ipcRenderer.invoke("desktop:update", action),
	openEditor: (workspaceId, floorId, editor) => ipcRenderer.invoke("editor:open", workspaceId, floorId, editor),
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
	listFontFamilies: () => ipcRenderer.invoke("app:font-families"),
	moveLinkedNote: (id: string) => ipcRenderer.invoke("fs:move-note", id),
	writeLinkedNoteFile: (filePath: string, content: string) =>
		ipcRenderer.invoke("fs:write-note", { filePath, content }),
	gitDiff: (dirPath: string) => ipcRenderer.invoke("git:diff", dirPath),
	readTextFile: (filePath) => ipcRenderer.invoke("files:read-text", filePath),
	writeTextFile: (filePath, content, version) => ipcRenderer.invoke("files:write-text", filePath, content, version),
	gitRun: (req) => ipcRenderer.invoke("git:run", req),
	sendToAgent: (nodeId, text) => ipcRenderer.invoke("agent:send", nodeId, text),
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
	androidDevices: () => ipcRenderer.invoke("android:devices"),
	androidScreenshot: (deviceId: string) => ipcRenderer.invoke("android:screenshot", deviceId),
	androidKey: (deviceId: string, key: string) =>
		ipcRenderer.invoke("android:key", { deviceId, key }),
	linuxAppCheck: () => ipcRenderer.invoke("linux-app:check"),
	linuxAppListInstalled: () => ipcRenderer.invoke("linux-app:list-installed"),
	linuxAppStart: (nodeId, config) => ipcRenderer.invoke("linux-app:start", { nodeId, config }),
	linuxAppStop: (nodeId) => ipcRenderer.invoke("linux-app:stop", nodeId),
	linuxAppMaximize: (nodeId) => ipcRenderer.invoke("linux-app:maximize", nodeId),
	linuxAppResize: (nodeId, width, height) =>
		ipcRenderer.invoke("linux-app:resize", { nodeId, width, height }),
	linuxAppDetach: (nodeId, config) => ipcRenderer.invoke("linux-app:detach", { nodeId, config }),
	linuxAppAudioGet: (nodeId) => ipcRenderer.invoke("linux-app:audio-get", nodeId),
	linuxAppAudioMute: (nodeId, muted) => ipcRenderer.invoke("linux-app:audio-mute", { nodeId, muted }),
	linuxAppAudioVolume: (nodeId, volume) =>
		ipcRenderer.invoke("linux-app:audio-volume", { nodeId, volume }),
	linuxAppStats: (nodeId) => ipcRenderer.invoke("linux-app:stats", nodeId),
	linuxAppStatus: (nodeId) => ipcRenderer.invoke("linux-app:status", nodeId),
	linuxAppList: () => ipcRenderer.invoke("linux-app:list"),
	onLinuxAppStatus: (cb) => {
		const listener = (
			_event: Electron.IpcRendererEvent,
			payload: import("../shared/types.ts").LinuxAppSessionInfo,
		) => cb(payload);
		ipcRenderer.on("linux-app:status-changed", listener);
		return () => {
			ipcRenderer.removeListener("linux-app:status-changed", listener);
		};
	},
	memorySnapshot: () => ipcRenderer.invoke("memory:snapshot"),
	memoryReclaim: (options) => ipcRenderer.invoke("memory:reclaim", options),
	testRemoteSpace: (remote) => ipcRenderer.invoke("space:test-remote", remote),
	ptyStart: (req: PtyStartRequest) => ipcRenderer.invoke("pty:start", req),
	ptyWrite: (nodeId: string, data: string) => ipcRenderer.send("pty:write", { nodeId, data }),
	ptyResize: (nodeId: string, cols: number, rows: number) =>
		ipcRenderer.send("pty:resize", { nodeId, cols, rows }),
	ptyKill: (nodeId: string) => ipcRenderer.invoke("pty:kill", nodeId),
	ptyStop: (nodeId: string) => ipcRenderer.invoke("pty:stop", nodeId),
	ptyKillMany: (nodeIds: string[]) => ipcRenderer.invoke("pty:kill-many", nodeIds),
	ptyUnloadWorkspace: (workspaceId: string) =>
		ipcRenderer.invoke("pty:unload-workspace", workspaceId),
	ptyListActive: () => ipcRenderer.invoke("pty:list-active"),
	ptyListProcesses: (nodeId: string) => ipcRenderer.invoke("pty:list-processes", nodeId),
	agentActivity: () => ipcRenderer.invoke("agents:activity"),
	agentSeen: (nodeId) => ipcRenderer.send("agents:seen", nodeId),
	agentFocus: (nodeId) => ipcRenderer.send("agents:focus", nodeId),
	agentDecide: (requestId, decision) => ipcRenderer.invoke("agents:decide", requestId, decision),
	agentReply: (nodeId, text) => ipcRenderer.invoke("agents:reply", nodeId, text),
	mobileStatus: () => ipcRenderer.invoke("mobile:status"),
	mobileSetEnabled: (enabled) => ipcRenderer.invoke("mobile:set-enabled", enabled),
	mobilePair: () => ipcRenderer.invoke("mobile:pair"),
	mobileRevoke: (id) => ipcRenderer.invoke("mobile:revoke", id),
	agentUsage: () => ipcRenderer.invoke("agents:usage"),
	teamSnapshot: () => ipcRenderer.invoke("agents:team"),
	teamCancel: (taskId) => ipcRenderer.invoke("agents:team-cancel", taskId),
	teamResume: (taskId) => ipcRenderer.invoke("agents:team-resume", taskId),
	onTeamChanged: (cb) => {
		const listener = (
			_event: Electron.IpcRendererEvent,
			payload: import("../shared/agent-tasks.ts").TeamSnapshot,
		) => cb(payload);
		ipcRenderer.on("agents:team-changed", listener);
		return () => {
			ipcRenderer.removeListener("agents:team-changed", listener);
		};
	},
	agentHistory: () => ipcRenderer.invoke("agents:history"),
	agentHistoryClear: () => ipcRenderer.invoke("agents:history-clear"),
	agentHistoryDiff: (turnId, file) => ipcRenderer.invoke("agents:history-diff", turnId, file),
	agentSleepAfter: (minutes) => ipcRenderer.send("agents:sleep-after", minutes),
	agentIntegrations: () => ipcRenderer.invoke("agents:integrations"),
	agentIntegrationSet: (id, enabled) => ipcRenderer.invoke("agents:integration-set", id, enabled),
	onAgentActivity: (cb) => {
		const listener = (
			_event: Electron.IpcRendererEvent,
			payload: import("../shared/agent-activity.ts").AgentActivity[],
		) => cb(payload);
		ipcRenderer.on("agents:activity-changed", listener);
		return () => {
			ipcRenderer.removeListener("agents:activity-changed", listener);
		};
	},
	searchTerminals: (query) => ipcRenderer.invoke("pty:search", query),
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
