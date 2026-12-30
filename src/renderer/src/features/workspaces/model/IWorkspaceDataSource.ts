import type { ActivePtyInfo, AppState, PtyStatusEvent, RemoteSpaceConfig } from "../../../../../shared/types.ts";

export interface SaveStateResult {
	readonly ok: boolean;
	readonly revision?: number;
}

export interface IWorkspaceDataSource {
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<SaveStateResult>;
	onStateChanged(cb: (state: AppState) => void): () => void;
	getHomeDir(): Promise<string>;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }>;
	listActivePtys(): Promise<Record<string, ActivePtyInfo>>;
	unloadWorkspacePtys(workspaceId: string): Promise<number>;
	killNodePty(nodeId: string): Promise<void>;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}
