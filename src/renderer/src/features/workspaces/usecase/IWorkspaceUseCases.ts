import type {
	ActivePtyInfo,
	AppState,
	Band,
	ChatMessage,
	ChatThreadColor,
	DrawingStroke,
	PortalNode,
	PtyStatusEvent,
	RemoteSpaceConfig,
	TextNode,
	Workspace,
} from "../../../../../shared/types.ts";
import type { SaveStateResult } from "../model/IWorkspaceDataSource.ts";

export interface CreateWorkspaceInput {
	readonly name: string;
	readonly rootDir: string;
	readonly spaceId?: string;
	readonly groupName?: string;
	readonly folderName?: string;
	readonly pinned?: boolean;
	readonly cloneFromWorkspaceId?: string;
}

export interface EditSpacePatch {
	readonly name?: string;
	readonly color?: string;
	readonly icon?: string;
	readonly remote?: RemoteSpaceConfig | null;
}

export interface MoveWorkspaceTarget {
	readonly spaceId?: string;
	readonly groupName?: string;
	readonly folderName?: string;
}

export type AddDrawingStrokeInput = Omit<DrawingStroke, "id" | "floorId"> & {
	readonly id?: string;
	readonly floorId?: string;
};

export type AppendChatMessageInput = Omit<ChatMessage, "id" | "createdAt" | "thread"> & {
	readonly id?: string;
	readonly createdAt?: string;
	readonly thread?: ChatThreadColor;
};

export interface IWorkspaceUseCases {
	bootstrap(): Promise<{
		state: AppState;
		homeDir: string;
		activePtys: Record<string, ActivePtyInfo>;
	}>;
	persist(state: AppState): Promise<SaveStateResult>;
	subscribeState(cb: (state: AppState) => void): () => void;
	subscribePtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }>;

	// Spaces
	createSpace(state: AppState, name?: string, color?: string, icon?: string): AppState;
	editSpace(state: AppState, spaceId: string, patch: EditSpacePatch): AppState;
	deleteSpace(state: AppState, spaceId: string): AppState;

	// Workspaces
	createWorkspace(state: AppState, input: CreateWorkspaceInput): { state: AppState; created: Workspace };
	renameWorkspace(state: AppState, workspaceId: string, nextName: string): AppState;
	deleteWorkspace(state: AppState, workspaceId: string): Promise<AppState>;
	togglePinWorkspace(state: AppState, workspaceId: string): AppState;
	moveWorkspace(state: AppState, workspaceId: string, target: MoveWorkspaceTarget): AppState;
	duplicateWorkspace(
		state: AppState,
		sourceId: string,
		name: string,
		rootDir: string,
	): { state: AppState; created: Workspace };
	unloadWorkspace(workspaceId: string): Promise<number>;
	killNode(nodeId: string): Promise<void>;

	// Bands
	createBand(
		state: AppState,
		workspaceId: string,
		name: string,
		memberIds: string[],
		color?: string,
	): { state: AppState; band: Band };
	addNodeToBand(state: AppState, workspaceId: string, bandId: string, nodeId: string): AppState;
	removeNodeFromBand(state: AppState, workspaceId: string, bandId: string, nodeId: string): AppState;
	dissolveBand(state: AppState, workspaceId: string, bandId: string): AppState;

	// Drawings
	addDrawingStroke(state: AppState, workspaceId: string, stroke: AddDrawingStrokeInput): AppState;
	clearFloorDrawings(state: AppState, workspaceId: string, floorId?: string): AppState;

	// TextNode
	addTextNode(
		state: AppState,
		workspaceId: string,
		x: number,
		y: number,
		text?: string,
	): { state: AppState; created: TextNode };

	// Stacks / Fichários & Portal
	stackNodes(state: AppState, workspaceId: string, nodeIds: string[], stackName: string): AppState;
	unstackNode(state: AppState, workspaceId: string, nodeId: string): AppState;
	duplicatePortal(
		state: AppState,
		workspaceId: string,
		portalId: string,
	): { state: AppState; created: PortalNode };

	// Chat & Maestro / Role em TerminalNode
	toggleTerminalChat(state: AppState, workspaceId: string, nodeId: string): AppState;
	setTerminalThread(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		thread: ChatThreadColor,
	): AppState;
	appendChatMessage(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		msg: AppendChatMessageInput,
	): AppState;
	answerChatQuestion(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		messageId: string,
		selectedLabel: string,
	): AppState;
	toggleTerminalMaestro(state: AppState, workspaceId: string, nodeId: string): AppState;
	assignTerminalRole(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		roleId?: string,
	): AppState;
}
