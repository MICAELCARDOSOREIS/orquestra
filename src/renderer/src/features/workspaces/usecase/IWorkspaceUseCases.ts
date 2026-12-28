import type { ActivePtyInfo, AppState, PtyStatusEvent, Workspace } from "../../../../../shared/types.ts";

export interface CreateWorkspaceInput {
	readonly name: string;
	readonly rootDir: string;
	readonly groupName?: string;
	readonly folderName?: string;
}

export interface IWorkspaceUseCases {
	bootstrap(): Promise<{
		state: AppState;
		homeDir: string;
		activePtys: Record<string, ActivePtyInfo>;
	}>;
	persist(state: AppState): Promise<void>;
	subscribeState(cb: (state: AppState) => void): () => void;
	subscribePtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	createWorkspace(state: AppState, input: CreateWorkspaceInput): { state: AppState; created: Workspace };
	renameWorkspace(state: AppState, workspaceId: string, nextName: string): AppState;
	deleteWorkspace(state: AppState, workspaceId: string): Promise<AppState>;
	createSpace(state: AppState, name?: string): AppState;
	unloadWorkspace(workspaceId: string): Promise<number>;
	killNode(nodeId: string): Promise<void>;
}
