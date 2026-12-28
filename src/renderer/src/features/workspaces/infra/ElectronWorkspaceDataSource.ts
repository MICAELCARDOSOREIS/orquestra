import type { ActivePtyInfo, AppState, PtyStatusEvent, RemoteSpaceConfig } from "../../../../../shared/types.ts";
import type { IWorkspaceDataSource, SaveStateResult } from "../model/IWorkspaceDataSource.ts";

export class ElectronWorkspaceDataSource implements IWorkspaceDataSource {
	loadState(): Promise<AppState> {
		return window.orquestra.loadState();
	}

	saveState(state: AppState): Promise<SaveStateResult> {
		return window.orquestra.saveState(state);
	}

	onStateChanged(cb: (state: AppState) => void): () => void {
		return window.orquestra.onStateChanged(cb);
	}

	getHomeDir(): Promise<string> {
		return window.orquestra.getHomeDir();
	}

	pickDirectory(defaultPath?: string): Promise<string | null> {
		return window.orquestra.pickDirectory(defaultPath);
	}

	testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }> {
		return window.orquestra.testRemoteSpace(remote);
	}

	listActivePtys(): Promise<Record<string, ActivePtyInfo>> {
		return window.orquestra.ptyListActive();
	}

	unloadWorkspacePtys(workspaceId: string): Promise<number> {
		return window.orquestra.ptyUnloadWorkspace(workspaceId);
	}

	killNodePty(nodeId: string): Promise<void> {
		return window.orquestra.ptyKill(nodeId);
	}

	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		return window.orquestra.onPtyStatus(cb);
	}
}
