export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

export type TerminalPresetId = "shell" | "antigravity" | "claude" | "codex" | "custom";

export interface TerminalPreset {
	readonly id: TerminalPresetId;
	readonly label: string;
	readonly command: string;
	readonly accent: string;
	readonly description: string;
}

export const TERMINAL_PRESETS: readonly TerminalPreset[] = [
	{
		id: "antigravity",
		label: "Antigravity",
		command: "agy",
		accent: "#60a5fa",
		description: "Sessão interativa do Antigravity CLI",
	},
	{
		id: "claude",
		label: "Claude Code",
		command: "claude",
		accent: "#f97316",
		description: "Sessão interativa do Claude Code",
	},
	{
		id: "codex",
		label: "Codex",
		command: "codex",
		accent: "#10b981",
		description: "Sessão interativa do Codex CLI",
	},
	{
		id: "shell",
		label: "Terminal",
		command: "",
		accent: "#a3a3a3",
		description: "Shell interativo no diretório do workspace",
	},
];

interface BaseNode {
	id: string;
	name: string;
	x: number;
	y: number;
	width: number;
	height: number;
	zIndex: number;
	accent: string;
}

export interface TerminalNode extends BaseNode {
	kind: "terminal";
	preset: TerminalPresetId;
	command: string;
	cwd?: string;
}

export interface NoteNode extends BaseNode {
	kind: "note";
	content: string;
	locked: boolean;
}

export interface PortalNode extends BaseNode {
	kind: "portal";
	url: string;
}

export type CanvasNode = TerminalNode | NoteNode | PortalNode;

export interface CanvasEdge {
	id: string;
	fromId: string;
	toId: string;
}

export interface Workspace {
	id: string;
	spaceId: string;
	name: string;
	rootDir: string;
	folderColor?: string;
	viewport: Viewport;
	nodes: CanvasNode[];
	edges: CanvasEdge[];
	createdAt: string;
	updatedAt: string;
}

export interface Space {
	id: string;
	name: string;
	color: string;
}

export interface AppState {
	schemaVersion: 1;
	activeSpaceId: string;
	activeWorkspaceId: string;
	spaces: Space[];
	workspaces: Workspace[];
}

export interface PtyStartRequest {
	nodeId: string;
	workspaceId: string;
	cwd: string;
	command?: string;
	cols: number;
	rows: number;
}

export interface PtyStartResponse {
	ok: boolean;
	pid?: number;
	reused?: boolean;
	replay?: string;
	error?: string;
}

export interface PtyDataEvent {
	nodeId: string;
	data: string;
}

export interface PtyStatusEvent {
	nodeId: string;
	workspaceId: string;
	status: "running" | "exited" | "error";
	pid?: number;
	exitCode?: number;
	error?: string;
}

export interface ActivePtyInfo {
	workspaceId: string;
	pid: number;
}

export interface OrquestraApi {
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<{ ok: true }>;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	getHomeDir(): Promise<string>;
	ptyStart(req: PtyStartRequest): Promise<PtyStartResponse>;
	ptyWrite(nodeId: string, data: string): void;
	ptyResize(nodeId: string, cols: number, rows: number): void;
	ptyKill(nodeId: string): Promise<void>;
	ptyUnloadWorkspace(workspaceId: string): Promise<number>;
	ptyListActive(): Promise<Record<string, ActivePtyInfo>>;
	onPtyData(cb: (ev: PtyDataEvent) => void): () => void;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}
