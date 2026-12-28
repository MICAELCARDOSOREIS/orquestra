export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

/**
 * Aberto para presets customizados ilimitados (ex.: "claude-opus", "codex-fast"),
 * mantendo os IDs padrão conhecidos.
 */
export type TerminalPresetId = string;

export interface TerminalPreset {
	readonly id: TerminalPresetId;
	readonly label: string;
	readonly command: string;
	readonly accent: string;
	readonly description: string;
	readonly maestro?: boolean;
	readonly chat?: boolean;
	readonly quickStart?: boolean;
	readonly account?: string;
}

export const DEFAULT_TERMINAL_PRESETS: readonly TerminalPreset[] = [
	{
		id: "antigravity",
		label: "Antigravity",
		command: "agy",
		accent: "#60a5fa",
		description: "Sessão interativa do Antigravity CLI",
		quickStart: true,
	},
	{
		id: "claude",
		label: "Claude Code",
		command: "claude",
		accent: "#f97316",
		description: "Sessão interativa do Claude Code",
		quickStart: true,
	},
	{
		id: "codex",
		label: "Codex",
		command: "codex",
		accent: "#10b981",
		description: "Sessão interativa do Codex CLI",
		quickStart: true,
	},
	{
		id: "opencode",
		label: "OpenCode",
		command: "opencode",
		accent: "#a855f7",
		description: "Sessão interativa do OpenCode",
		quickStart: true,
	},
	{
		id: "shell",
		label: "Terminal",
		command: "",
		accent: "#a3a3a3",
		description: "Shell interativo no diretório do workspace",
		quickStart: true,
	},
];

export const TERMINAL_PRESETS = DEFAULT_TERMINAL_PRESETS;

export interface AgentRole {
	id: string;
	name: string;
	prompt: string;
	scope: "global" | "workspace";
	workspaceId?: string;
}

export type ChatThreadColor =
	| "blue"
	| "purple"
	| "pink"
	| "red"
	| "orange"
	| "yellow"
	| "green";

export const CHAT_THREAD_COLORS: readonly { id: ChatThreadColor; label: string; hex: string }[] = [
	{ id: "blue", label: "Azul", hex: "#3b82f6" },
	{ id: "purple", label: "Roxo", hex: "#a855f7" },
	{ id: "pink", label: "Rosa", hex: "#ec4899" },
	{ id: "red", label: "Vermelho", hex: "#ef4444" },
	{ id: "orange", label: "Laranja", hex: "#f97316" },
	{ id: "yellow", label: "Amarelo", hex: "#eab308" },
	{ id: "green", label: "Verde", hex: "#22c55e" },
];

export interface ChatQuestionOption {
	label: string;
	detail?: string;
	recommended?: boolean;
}

export interface ChatMessage {
	id: string;
	role: "user" | "agent" | "system";
	thread: ChatThreadColor;
	text: string;
	createdAt: string;
	progress?: boolean;
	attachments?: string[];
	question?: {
		prompt: string;
		options: ChatQuestionOption[];
		selected?: string;
	};
}

interface BaseNode {
	id: string;
	name: string;
	floorId?: string;
	stackName?: string;
	icon?: string;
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
	account?: string;
	lastSessionId?: string;
	maestro?: boolean;
	chatMode?: boolean;
	activeThread?: ChatThreadColor;
	threads?: Partial<Record<ChatThreadColor, ChatMessage[]>>;
}

export interface NoteNode extends BaseNode {
	kind: "note";
	content: string;
	locked: boolean;
	pinnedName?: boolean;
	linkedFilePath?: string;
}

export interface PortalNode extends BaseNode {
	kind: "portal";
	url: string;
	partition?: string;
	unloaded?: boolean;
	userAgent?: string;
	proxy?: string;
	proxyBypass?: string;
	proxyAllowDirect?: boolean;
	simulatorId?: string;
}

export interface FileTreeNode extends BaseNode {
	kind: "files";
	rootDir?: string;
	selectedFile?: string;
}

export interface TextNode extends BaseNode {
	kind: "text";
	text: string;
	fontSize?: number;
}

export type CanvasNode = TerminalNode | NoteNode | PortalNode | FileTreeNode | TextNode;

export interface CanvasEdge {
	id: string;
	fromId: string;
	toId: string;
	bandName?: string;
}

export interface Band {
	id: string;
	floorId: string;
	name: string;
	color: string;
	icon?: string;
	memberIds: string[];
}

export interface DrawingStroke {
	id: string;
	floorId: string;
	color: string;
	width: number;
	points: Array<{ x: number; y: number }>;
}

export type FloorStatusState = "idle" | "working" | "blocked" | "review" | "done";

export interface Floor {
	id: string;
	name: string;
	dirPath: string;
	branch?: string;
	isWorktree: boolean;
	isGround?: boolean;
	unloaded?: boolean;
	asleepReason?: "asleep" | "kept_unloaded";
	prNumber?: number;
	prUrl?: string;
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
	until?: string;
	lastRunAt?: string;
	nextFireAt?: string;
}

export interface Partitura {
	id: string;
	name: string;
	description: string;
	icon?: string;
	color?: string;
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
	bands: Band[];
	drawings: DrawingStroke[];
	viewport: Viewport;
	nodes: CanvasNode[];
	edges: CanvasEdge[];
	createdAt: string;
	updatedAt: string;
}

export type RemoteSpaceKind = "ssh" | "docker" | "podman";

export interface RemoteSpaceConfig {
	kind: RemoteSpaceKind;
	host: string;
	port?: number;
	remoteDir?: string;
	identityFile?: string;
}

export interface Space {
	id: string;
	name: string;
	icon?: string;
	color: string;
	remote?: RemoteSpaceConfig;
}

export interface AppState {
	schemaVersion: 2;
	revision?: number;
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
	roleId?: string;
	cols: number;
	rows: number;
	extraEnv?: Record<string, string>;
	remote?: RemoteSpaceConfig;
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
	worktreeRemoved?: boolean;
	message?: string;
	error?: string;
}

export interface PortalCommandRequest {
	requestId: string;
	nodeId: string;
	verb: string;
	args: Record<string, unknown>;
}

export interface PortalCommandResponse {
	requestId: string;
	ok: boolean;
	data?: unknown;
	error?: string;
}

export interface OrquestraApi {
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<{ ok: true; revision?: number }>;
	onStateChanged(cb: (state: AppState) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	pickFiles(defaultPath?: string): Promise<string[]>;
	getHomeDir(): Promise<string>;
	getCliInfo(): Promise<{ socketPath: string; cliPath: string }>;
	listDir(dirPath: string): Promise<DirEntry[]>;
	readFileSnippet(filePath: string): Promise<{ content: string; truncated: boolean }>;
	writeLinkedNoteFile(filePath: string, content: string): Promise<{ ok: boolean; error?: string }>;
	gitDiff(dirPath: string): Promise<{ branch: string; status: string; diff: string }>;
	floorCreate(req: {
		workspaceId: string;
		name: string;
		branch?: string;
		existingBranch?: boolean;
		noGit?: boolean;
		copyMode?: boolean;
		dirPath?: string;
	}): Promise<FloorActionResult>;
	floorLand(req: {
		workspaceId: string;
		floorId: string;
		intoBranch?: string;
		deleteBranch?: boolean;
		keepFloor?: boolean;
	}): Promise<FloorActionResult>;
	floorDelete(req: {
		workspaceId: string;
		floorId: string;
		keepBranch?: boolean;
		keepFolder?: boolean;
	}): Promise<FloorActionResult>;
	floorUnload(req: { workspaceId: string; floorId: string }): Promise<number>;
	routineRunNow(routineId: string): Promise<{ ok: boolean; error?: string }>;
	notify(title: string, body: string): Promise<void>;
	onPortalCommand(cb: (req: PortalCommandRequest) => void): () => void;
	sendPortalCommandResult(res: PortalCommandResponse): void;
	androidScreenshot(deviceId: string): Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
	androidKey(deviceId: string, key: string): Promise<{ ok: boolean; error?: string }>;
	testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }>;
	ptyStart(req: PtyStartRequest): Promise<PtyStartResponse>;
	ptyWrite(nodeId: string, data: string): void;
	ptyResize(nodeId: string, cols: number, rows: number): void;
	ptyKill(nodeId: string): Promise<void>;
	ptyKillMany(nodeIds: string[]): Promise<number>;
	ptyUnloadWorkspace(workspaceId: string): Promise<number>;
	ptyListActive(): Promise<Record<string, ActivePtyInfo>>;
	onPtyData(cb: (ev: PtyDataEvent) => void): () => void;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}
