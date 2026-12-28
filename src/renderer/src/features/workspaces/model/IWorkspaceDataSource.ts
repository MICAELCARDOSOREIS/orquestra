import type { ActivePtyInfo, AppState, PtyStatusEvent } from "../../../../../shared/types.ts";

export interface SaveStateResult {
	readonly ok: true;
	readonly revision?: number;
}

export interface IWorkspaceDataSource {
	loadState(): Promise<AppState>;
	saveState(state: AppState): Promise<SaveStateResult>;
	onStateChanged(cb: (state: AppState) => void): () => void;
	getHomeDir(): Promise<string>;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	listActivePtys(): Promise<Record<string, ActivePtyInfo>>;
	unloadWorkspacePtys(workspaceId: string): Promise<number>;
	killNodePty(nodeId: string): Promise<void>;
	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void;
}
