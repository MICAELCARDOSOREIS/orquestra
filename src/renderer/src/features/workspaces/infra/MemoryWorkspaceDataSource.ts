import type { ActivePtyInfo, AppState, PtyStatusEvent, RemoteSpaceConfig } from "../../../../../shared/types.ts";
import type { IWorkspaceDataSource, SaveStateResult } from "../model/IWorkspaceDataSource.ts";

export class MemoryWorkspaceDataSource implements IWorkspaceDataSource {
	state: AppState;
	homeDir: string;
	activePtys: Record<string, ActivePtyInfo> = {};
	unloadedWorkspaces: string[] = [];
	killedNodes: string[] = [];
	savedStates: AppState[] = [];
	readonly #stateListeners = new Set<(state: AppState) => void>();
	readonly #ptyStatusListeners = new Set<(ev: PtyStatusEvent) => void>();

	constructor(initialState: AppState, homeDir = "/home/test") {
		this.state = structuredClone(initialState);
		this.homeDir = homeDir;
	}

	async loadState(): Promise<AppState> {
		return structuredClone(this.state);
	}

	async saveState(state: AppState): Promise<SaveStateResult> {
		const nextRevision = Math.max(this.state.revision ?? 1, state.revision ?? 1) + 1;
		const cloned = structuredClone({ ...state, revision: nextRevision });
		this.savedStates.push(structuredClone(state));
		this.state = cloned;
		return { ok: true, revision: nextRevision };
	}

	onStateChanged(cb: (state: AppState) => void): () => void {
		this.#stateListeners.add(cb);
		return () => {
			this.#stateListeners.delete(cb);
		};
	}

	emitStateChanged(nextState: AppState): void {
		this.state = structuredClone(nextState);
		for (const listener of this.#stateListeners) {
			listener(structuredClone(nextState));
		}
	}

	async getHomeDir(): Promise<string> {
		return this.homeDir;
	}

	async pickDirectory(defaultPath?: string): Promise<string | null> {
		return defaultPath ?? this.homeDir;
	}

	async testRemoteSpace(remote: RemoteSpaceConfig): Promise<{ ok: boolean; message?: string; error?: string }> {
		return { ok: true, message: `Fake OK: ${remote.kind}:${remote.host}` };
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

	onPtyStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		this.#ptyStatusListeners.add(cb);
		return () => {
			this.#ptyStatusListeners.delete(cb);
		};
	}

	emitPtyStatus(ev: PtyStatusEvent): void {
		for (const listener of this.#ptyStatusListeners) {
			listener(ev);
		}
	}
}
