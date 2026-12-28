export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

export type TerminalPresetId = "shell" | "antigravity" | "claude" | "codex" | "opencode" | "custom";

export interface TerminalPreset {
	readonly id: TerminalPresetId;
	readonly label: string;
	readonly command: string;
	readonly accent: string;
	readonly description: string;
	readonly maestro?: boolean;
}

export const DEFAULT_TERMINAL_PRESETS: readonly TerminalPreset[] = [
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
		id: "opencode",
		label: "OpenCode",
		command: "opencode",
		accent: "#a855f7",
		description: "Sessão interativa do OpenCode",
	},
	{
		id: "shell",
		label: "Terminal",
		command: "",
		accent: "#a3a3a3",
		description: "Shell interativo no diretório do workspace",
	},
];

// Mantido para compatibilidade com código existente
export const TERMINAL_PRESETS = DEFAULT_TERMINAL_PRESETS;

export interface AgentRole {
	id: string;
	name: string;
	prompt: string;
	scope: "global" | "workspace";
	workspaceId?: string;
}

interface BaseNode {
	id: string;
	name: string;
	floorId?: string;
	stackName?: string;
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
	roleId?: string;
	maestro?: boolean;
}

export interface NoteNode extends BaseNode {
	kind: "note";
	content: string;
	locked: boolean;
	linkedFilePath?: string;
}

export interface PortalNode extends BaseNode {
	kind: "portal";
	url: string;
}

export interface FileTreeNode extends BaseNode {
	kind: "files";
	rootDir?: string;
	selectedFile?: string;
}

export type CanvasNode = TerminalNode | NoteNode | PortalNode | FileTreeNode;

export interface CanvasEdge {
	id: string;
	fromId: string;
	toId: string;
	bandName?: string;
}

export type FloorStatusState = "idle" | "working" | "blocked" | "review" | "done";

export interface Floor {
	id: string;
	name: string;
	dirPath: string;
	branch?: string;
	isWorktree: boolean;
	isGround?: boolean;
	statusState: FloorStatusState;
	statusText: string;
	progress?: string;
}

export type RoutineSchedule =
	| { kind: "every"; intervalSeconds: number }
	| { kind: "daily"; time: string }
	| { kind: "weekly"; days: string[]; time: string }
	| { kind: "once"; at: string };

export interface Routine {
	id: string;
	workspaceId: string;
	name: string;
	command: string;
	schedule: RoutineSchedule;
	targetNodeId?: string;
	reminder?: boolean;
	preRun?: string;
	skipIfBusy: boolean;
	notify: boolean;
	enabled: boolean;
	runsCount: number;
	maxRuns?: number;
	lastRunAt?: string;
	nextFireAt?: string;
}

export interface Partitura {
	id: string;
	name: string;
	description: string;
	scope: "global" | "workspace";
	workspaceId?: string;
	nodes: Array<Omit<CanvasNode, "id" | "floorId"> & { templateKey: string }>;
	edges: Array<{ fromKey: string; toKey: string }>;
	createdAt: string;
}

export interface Workspace {
	id: string;
	spaceId: string;
	groupName?: string;
	folderName?: string;
	pinned?: boolean;
	name: string;
	rootDir: string;
	folderColor?: string;
	activeFloorId: string;
	floors: Floor[];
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
	schemaVersion: 2;
	activeSpaceId: string;
	activeWorkspaceId: string;
	spaces: Space[];
	workspaces: Workspace[];
	presets: TerminalPreset[];
	roles: AgentRole[];
	routines: Routine[];
	partituras: Partitura[];
}

export interface PtyStartRequest {
	nodeId: string;
	workspaceId: string;
	cwd: string;
	command?: string;
	cols: number;
	rows: number;
	extraEnv?: Record<string, string>;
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

export interface DirEntry {
	name: string;
	path: string;
	isDirectory: boolean;
	size?: number;
}

export interface FloorActionResult {
	ok: boolean;
	floor?: Floor;
	message?: string;
	error?: string;
}

export interface OrquestraApi {
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<{ ok: true }>;
	onStateChanged(cb: (state: AppState) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	getHomeDir(): Promise<string>;
	getCliInfo(): Promise<{ socketPath: string; cliPath: string }>;
	listDir(dirPath: string): Promise<DirEntry[]>;
	readFileSnippet(filePath: string): Promise<{ content: string; truncated: boolean }>;
	gitDiff(dirPath: string): Promise<{ branch: string; status: string; diff: string }>;
	floorCreate(req: {
		workspaceId: string;
		name: string;
		branch?: string;
		noGit?: boolean;
	}): Promise<FloorActionResult>;
	floorLand(req: {
		workspaceId: string;
		floorId: string;
		intoBranch?: string;
		deleteBranch?: boolean;
	}): Promise<FloorActionResult>;
	floorDelete(req: {
		workspaceId: string;
		floorId: string;
		keepBranch?: boolean;
	}): Promise<FloorActionResult>;
	routineRunNow(routineId: string): Promise<{ ok: boolean; error?: string }>;
	notify(title: string, body: string): Promise<void>;
	ptyStart(req: PtyStartRequest): Promise<PtyStartResponse>;
	ptyWrite(nodeId: string, data: string): void;
	ptyResize(nodeId: string, cols: number, rows: number): void;
	ptyKill(nodeId: string): Promise<void>;
	ptyUnloadWorkspace(workspaceId: string): Promise<number>;
	ptyListActive(): Promise<Record<string, ActivePtyInfo>>;
	onPtyData(cb: (ev: PtyDataEvent) => void): () => void;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}
