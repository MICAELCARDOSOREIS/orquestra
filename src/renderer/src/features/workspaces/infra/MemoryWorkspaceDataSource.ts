import type { ActivePtyInfo, AppState, PtyStatusEvent } from "../../../../../shared/types.ts";
import type { IWorkspaceDataSource } from "../model/IWorkspaceDataSource.ts";

export class MemoryWorkspaceDataSource implements IWorkspaceDataSource {
	state: AppState;
	homeDir: string;
	activePtys: Record<string, ActivePtyInfo> = {};
	unloadedWorkspaces: string[] = [];
	killedNodes: string[] = [];

	constructor(initialState: AppState, homeDir = "/home/test") {
		this.state = structuredClone(initialState);
		this.homeDir = homeDir;
	}

	async loadState(): Promise<AppState> {
		return structuredClone(this.state);
	}

	async saveState(state: AppState): Promise<void> {
		this.state = structuredClone(state);
	}

	onStateChanged(_cb: (state: AppState) => void): () => void {
		return () => {};
	}

	async getHomeDir(): Promise<string> {
		return this.homeDir;
	}

	async pickDirectory(defaultPath?: string): Promise<string | null> {
		return defaultPath ?? this.homeDir;
	}

	async listActivePtys(): Promise<Record<string, ActivePtyInfo>> {
		return { ...this.activePtys };
	}

	async unloadWorkspacePtys(workspaceId: string): Promise<number> {
		this.unloadedWorkspaces.push(workspaceId);
		let removed = 0;
		for (const [nodeId, info] of Object.entries(this.activePtys)) {
			if (info.workspaceId === workspaceId) {
				delete this.activePtys[nodeId];
				removed++;
			}
		}
		return removed;
	}

	async killNodePty(nodeId: string): Promise<void> {
		this.killedNodes.push(nodeId);
		delete this.activePtys[nodeId];
	}

	onPtyStatus(_cb: (ev: PtyStatusEvent) => void): () => void {
		return () => {};
	}
}
