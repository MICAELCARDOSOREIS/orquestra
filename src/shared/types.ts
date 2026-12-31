export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

/**
 * Aberto para presets customizados ilimitados (ex.: "claude-opus", "codex-fast"),
 * mantendo os IDs padrão conhecidos.
 */
import type { GitReply, GitRequest } from "./git.ts";
import type { MobileAccessStatus, MobilePairing } from "./mobile-access.ts";
import type {
	AgentActivity,
	AgentDecision,
	AgentIntegration,
	AgentIntegrationId,
	AgentTurn,
	AgentUsage,
	TerminalMatch,
} from "./agent-activity.ts";
import type { TeamSnapshot } from "./agent-tasks.ts";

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
	positionLocked?: boolean;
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

export type TerminalBounds = Pick<TerminalNode, "x" | "y" | "width" | "height">;
export type TerminalOptions = { bounds?: TerminalBounds } & Partial<Pick<TerminalNode, "name" | "cwd" | "accent" | "maestro" | "monitorActivity" | "terminalFont" | "roleId" | "account" | "chatMode">>;

export interface TerminalNode extends BaseNode {
	monitorActivity?: boolean;
	terminalFont?: number;
	kind: "terminal";
	preset: TerminalPresetId;
	command: string;
	cwd?: string;
	roleId?: string;
	account?: string;
	lastSessionId?: string;
	maestro?: boolean;
	/** O que este agente faz na equipe. */
	responsibility?: string;
	/** Maestro que criou este agente. */
	leaderId?: string;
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

export interface LinuxAppConfig {
	command: string;
	args?: string[];
	preset?: string;
	width?: number;
	height?: number;
	isolatedProfile?: boolean;
}

export interface LinuxAppPreset {
	id: string;
	label: string;
	command: string;
	args?: string[];
	installed: boolean;
}

export interface InstalledLinuxApp {
	id: string;
	name: string;
	command: string;
	category?: string;
}

export interface LinuxAppDependencyStatus {
	ok: boolean;
	labwc: boolean;
	wayvnc: boolean;
	wlrRandr?: boolean;
	gpu: boolean;
	missing: string[];
	installCommand?: string;
	presets: LinuxAppPreset[];
}

export interface LinuxAppSessionInfo {
	nodeId: string;
	state: "running" | "stopped" | "error";
	wsUrl?: string;
	username?: string;
	password?: string;
	waylandDisplay?: string;
	display?: string;
	renderer?: "gles2" | "pixman";
	width: number;
	height: number;
	pid?: number;
	command: string;
	error?: string;
	exitCode?: number | null;
	stderrTail?: string;
}

export interface LinuxAppStartResult {
	ok: boolean;
	session?: LinuxAppSessionInfo;
	error?: string;
	missingDeps?: string[];
	installCommand?: string;
}

export interface PortalNode extends BaseNode {
	kind: "portal";
	url: string;
	partition?: string;
	unloaded?: boolean;
	userAgent?: string;
	proxy?: string;
	proxyBypass?: string;
	proxyOnly?: string;
	proxyAllowDirect?: boolean;
	simulatorId?: string;
	linuxApp?: LinuxAppConfig;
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
	opacity?: number;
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
	/** Disparos mais recentes primeiro. Um vetor vazio significa histórico limpo. */
	runHistory?: string[];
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

/** Comandos do usuário para o ciclo de vida dos andares. Nunca lidos do repositório. */
export interface FloorScripts {
	/** Ao criar um andar com pasta própria. */
	setup?: string;
	/** Sob demanda, em um card de terminal. */
	run?: string;
	/** Antes de apagar a pasta do andar. */
	teardown?: string;
}

export type UpdateAction = "check" | "download" | "restart";
export interface UpdateStatus {
	message: string;
	/** Próximo passo oferecido ao usuário. */
	next?: UpdateAction;
}

export type TextFile = { ok: true; content: string; version: string } | { ok: false; error: string };
export type TextFileSaved = { ok: true; version: string } | { ok: false; error: string; conflict?: boolean };

export interface SavedPrompt {
	id: string;
	name: string;
	text: string;
}

export interface Workspace {
	scripts?: FloorScripts;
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

export type RemoteSpaceKind = "ssh" | "docker" | "podman" | "tmux" | "sandbox";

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
	/** null aguarda a primeira escolha. Perfis antigos não têm este campo. */
	primaryCliId?: string | null;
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
	savedPrompts?: SavedPrompt[];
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
	/** Retoma um agente em repouso; sem isto ele continua em repouso. */
	wake?: boolean;
	/** Mantém a sessão viva ao fechar o app. Decidido pelo processo principal. */
	persistent?: boolean;
}

export interface PtyStartResponse {
	ok: boolean;
	pid?: number;
	reused?: boolean;
	/** Nada foi aberto: o agente segue em repouso e `replay` traz a última tela. */
	sleeping?: boolean;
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
	status: "running" | "exited" | "error" | "sleeping";
	pid?: number;
	exitCode?: number;
	error?: string;
}

export interface ActivePtyInfo {
	workspaceId: string;
	pid: number;
}

export interface PtyProcessInfo {
	pid: number;
	ppid: number;
	name: string;
	command: string;
	state: string;
	isRoot: boolean;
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

export type BackupReason = "manual" | "auto" | "pre-restaura";
export type DataFolderTarget = "backups" | "data" | "portals";
export type PortalClearMode = "cache" | "data" | "remove-orphan";

export interface BackupEntry {
	id: string;
	fileName: string;
	createdAt: string;
	reason: BackupReason;
	sizeBytes: number;
	revision?: number;
	workspaceCount: number;
	spaceCount: number;
	nodeCount: number;
	sha256?: string;
}

export interface BackupSettings {
	autoEnabled: boolean;
	intervalMinutes: number;
	maxAutoBackups: number;
	lastAutoBackupAt?: string;
}

export interface DataPathsInfo {
	userDataDir: string;
	stateFile: string;
	stateSizeBytes: number;
	backupsDir: string;
	backupsTotalBytes: number;
	backupsCount: number;
	partitionsDir: string;
	portalsTotalBytes: number;
}

export interface BackupsInfoResponse extends DataPathsInfo {
	settings: BackupSettings;
}

export interface PortalStorageEntry {
	partition: string;
	folderName: string;
	portalNames: string[];
	urls: string[];
	sizeBytes: number;
	existsOnDisk: boolean;
	orphaned: boolean;
}

export type BackupCreateResult =
	| { ok: true; entry: BackupEntry }
	| { ok: false; error: string };

export type BackupRestoreResult =
	| { ok: true; restored: BackupEntry; preBackup: BackupEntry }
	| { ok: false; error: string };

export type SimpleActionResult = { ok: true } | { ok: false; error: string };

export type SettingsUpdateResult =
	| { ok: true; settings: BackupSettings }
	| { ok: false; error: string };

export type ClearAllCachesResult =
	| { ok: true; cleared: number }
	| { ok: false; error: string };

export type StateSaveResponse =
	| { ok: true; revision?: number }
	| { ok: false; stale: true; state: AppState };

export interface OrquestraApi {
	storageInfo(): Promise<string>;
	storagePick(): Promise<string>;
	providers(): Promise<string>;
	openProviders(): Promise<string>;
	backups: typeof import("../preload/backups.ts").backups;
	preferences(value?: import("./preferences.ts").Preferences): Promise<import("./preferences.ts").Preferences>;
	desktopInfo(action:string): Promise<string>;
	appUpdate(action: UpdateAction): Promise<UpdateStatus>;
	openEditor(workspaceId: string, floorId: string, editor: "code" | "antigravity"): Promise<boolean>;
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<{ ok: boolean; revision?: number }>;
	onStateChanged(cb: (state: AppState) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	pickFiles(defaultPath?: string): Promise<string[]>;
	getHomeDir(): Promise<string>;
	getCliInfo(): Promise<{ socketPath: string; cliPath: string }>;
	listDir(dirPath: string): Promise<DirEntry[]>;
	readFileSnippet(filePath: string): Promise<{ content: string; truncated: boolean }>;
	listFontFamilies(): Promise<string[]>;
	moveLinkedNote(id: string): Promise<{ok: boolean; error?: string; canceled?: boolean}>;
	writeLinkedNoteFile(filePath: string, content: string): Promise<{ ok: boolean; error?: string }>;
	gitDiff(dirPath: string): Promise<{ branch: string; status: string; diff: string }>;
	gitRun(req: GitRequest): Promise<GitReply>;
	readTextFile(filePath: string): Promise<TextFile>;
	writeTextFile(filePath: string, content: string, version: string): Promise<TextFileSaved>;
	/** Entrega uma instrução a um agente, abrindo-o se estiver parado. */
	sendToAgent(nodeId: string, text: string): Promise<boolean>;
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
	androidDevices(): Promise<Array<{ id: string; state: string; model?: string }>>;
	androidScreenshot(deviceId: string): Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
	androidKey(deviceId: string, key: string): Promise<{ ok: boolean; error?: string }>;
	linuxAppCheck(): Promise<LinuxAppDependencyStatus>;
	linuxAppListInstalled(): Promise<InstalledLinuxApp[]>;
	linuxAppStart(nodeId: string, config: LinuxAppConfig): Promise<LinuxAppStartResult>;
	linuxAppStop(nodeId: string): Promise<boolean>;
	linuxAppMaximize(nodeId: string): Promise<boolean>;
	linuxAppResize(
		nodeId: string,
		width: number,
		height: number,
	): Promise<{
		ok: boolean;
		width?: number;
		height?: number;
		missingWlrRandr?: boolean;
		installCommand?: string;
		error?: string;
	}>;
	linuxAppDetach(
		nodeId: string,
		config: LinuxAppConfig,
	): Promise<{ ok: boolean; pid?: number; error?: string }>;
	linuxAppAudioGet(nodeId: string): Promise<{
		available: boolean;
		found: boolean;
		muted: boolean;
		volume: number;
		sinkInputIds: number[];
	}>;
	linuxAppAudioMute(
		nodeId: string,
		muted: boolean,
	): Promise<{
		available: boolean;
		found: boolean;
		muted: boolean;
		volume: number;
		sinkInputIds: number[];
	}>;
	linuxAppAudioVolume(
		nodeId: string,
		volume: number,
	): Promise<{
		available: boolean;
		found: boolean;
		muted: boolean;
		volume: number;
		sinkInputIds: number[];
	}>;
	linuxAppStats(nodeId: string): Promise<{ pids: number; memoryMb: number }>;
	linuxAppStatus(nodeId: string): Promise<LinuxAppSessionInfo | null>;
	linuxAppList(): Promise<LinuxAppSessionInfo[]>;
	onLinuxAppStatus(cb: (info: LinuxAppSessionInfo) => void): () => void;
	memorySnapshot(): Promise<MemorySnapshot>;
	memoryReclaim(options?: MemoryReclaimOptions): Promise<MemoryReclaimResult>;
	testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }>;
	ptyStart(req: PtyStartRequest): Promise<PtyStartResponse>;
	ptyWrite(nodeId: string, data: string): void;
	ptyResize(nodeId: string, cols: number, rows: number): void;
	ptyKill(nodeId: string): Promise<void>;
	/** Encerra e deixa o card no estado "sessão encerrada". */
	ptyStop(nodeId: string): Promise<boolean>;
	ptyKillMany(nodeIds: string[]): Promise<number>;
	ptyUnloadWorkspace(workspaceId: string): Promise<number>;
	ptyListActive(): Promise<Record<string, ActivePtyInfo>>;
	ptyListProcesses(nodeId: string): Promise<PtyProcessInfo[]>;
	agentActivity(): Promise<AgentActivity[]>;
	agentSeen(nodeId: string): void;
	/** Informa o card em uso com a janela em foco. */
	agentFocus(nodeId: string | null): void;
	/** Responde ao pedido exibido; `false` se ele já não estiver pendente. */
	agentDecide(requestId: string, decision: AgentDecision): Promise<boolean>;
	/** Envia texto a um agente parado; `false` se ele não puder receber agora. */
	agentReply(nodeId: string, text: string): Promise<boolean>;
	mobileStatus(): Promise<MobileAccessStatus>;
	mobileSetEnabled(enabled: boolean): Promise<MobileAccessStatus>;
	mobilePair(): Promise<MobilePairing | null>;
	mobileRevoke(id: string): Promise<MobileAccessStatus>;
	agentUsage(): Promise<AgentUsage[]>;
	/** Pedidos, reservas e esperas das equipes. */
	teamSnapshot(): Promise<TeamSnapshot>;
	onTeamChanged(callback: (snapshot: TeamSnapshot) => void): () => void;
	/** `false` se o pedido não existir ou já tiver terminado. */
	teamCancel(taskId: string): Promise<boolean>;
	/** Retoma um pedido em pausa, abrindo o agente se preciso. */
	teamResume(taskId: string): Promise<boolean>;
	agentHistory(): Promise<AgentTurn[]>;
	agentHistoryClear(): Promise<void>;
	/** O que o agente mudou no arquivo naquele pedido; `null` se não houver registro. */
	agentHistoryDiff(turnId: string, file: string): Promise<string | null>;
	/** Minutos parado até um agente entrar em repouso; 0 desliga. */
	agentSleepAfter(minutes: number): void;
	agentIntegrations(): Promise<AgentIntegration[]>;
	agentIntegrationSet(id: AgentIntegrationId, enabled: boolean): Promise<AgentIntegration>;
	onAgentActivity(cb: (items: AgentActivity[]) => void): () => void;
	searchTerminals(query: string): Promise<TerminalMatch[]>;
	onPtyData(cb: (ev: PtyDataEvent) => void): () => void;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}

export interface MemoryLinuxAppItem {
	nodeId: string;
	name: string;
	command: string;
	memoryMb: number;
	pids: number;
}

export interface MemoryTerminalItem {
	nodeId: string;
	name: string;
	memoryMb: number;
	pids: number;
	/** Trabalhando, à espera de resposta ou com um processo que não se sabe se terminou. */
	busy: boolean;
}

export interface MemorySnapshot {
	systemTotalMb: number;
	systemAvailableMb: number;
	systemUsedPct: number;
	electronMb: number;
	electronProcesses: number;
	linuxAppsMb: number;
	linuxApps: MemoryLinuxAppItem[];
	/** Terminais com tudo o que roda neles, do maior para o menor. */
	terminals: MemoryTerminalItem[];
	terminalsMb: number;
	activePtys: number;
	exitedReplays: number;
	exitedReplayMb: number;
	loadedWebPortals: number;
	totalMb: number;
	lowMemory: boolean;
}

export interface MemoryReclaimOptions {
	/** Descarrega andares fora de uso. Andares com terminal ocupado são sempre preservados. */
	unloadInactive?: boolean;
	/** Restringe `unloadInactive` a estes andares, no formato `workspaceId:floorId`. */
	floorKeys?: string[];
	clearCaches?: boolean;
	clearReplays?: boolean;
}

export interface MemoryReclaimResult {
	ok: boolean;
	/** Terminais mantidos porque há trabalho em andamento no andar. */
	keptBusyPtys: number;
	unloadedPtys: number;
	stoppedLinuxApps: number;
	unloadedPortals: number;
	clearedReplays: number;
	clearedCaches: number;
	reclaimedMb: number;
}
