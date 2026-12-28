import type { AppState } from "../../../../../shared/types.ts";
import type { SaveStateResult } from "./IWorkspaceDataSource.ts";

export interface StateSyncTimerApi {
	setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
	clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export interface StateSyncCoordinatorOptions {
	readonly debounceMs?: number;
	readonly persist: (state: AppState) => Promise<SaveStateResult>;
	readonly onRevisionUpdated?: (revision: number) => void;
	readonly onError?: (err: unknown) => void;
	readonly timers?: StateSyncTimerApi;
}

/**
 * Coordena persistência debounced e revisões otimistas entre Renderer e Main
 * (correção do Bug #12 — race condition Main x Renderer).
 */
export class StateSyncCoordinator {
	#revision = 1;
	#timer: ReturnType<typeof setTimeout> | null = null;
	#saveSeq = 0;
	readonly #debounceMs: number;
	readonly #persist: (state: AppState) => Promise<SaveStateResult>;
	readonly #onRevisionUpdated?: (revision: number) => void;
	readonly #onError?: (err: unknown) => void;
	readonly #timers: StateSyncTimerApi;

	constructor(options: StateSyncCoordinatorOptions) {
		this.#debounceMs = options.debounceMs ?? 200;
		this.#persist = options.persist;
		this.#onRevisionUpdated = options.onRevisionUpdated;
		this.#onError = options.onError;
		this.#timers = options.timers ?? {
			setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
			clearTimeout: (id) => globalThis.clearTimeout(id),
		};
	}

	get revision(): number {
		return this.#revision;
	}

	get hasPendingSave(): boolean {
		return this.#timer !== null;
	}

	syncRevision(revision?: number): void {
		if (typeof revision === "number" && Number.isInteger(revision) && revision > 0) {
			this.#revision = revision;
		}
	}

	cancelPendingSave(): void {
		if (this.#timer !== null) {
			this.#timers.clearTimeout(this.#timer);
			this.#timer = null;
		}
	}

	handleIncomingMainState(nextState: AppState): AppState {
		this.cancelPendingSave();
		this.#saveSeq += 1;
		this.syncRevision(nextState.revision);
		return nextState;
	}

	scheduleSave(nextState: AppState): void {
		this.cancelPendingSave();
		const seq = ++this.#saveSeq;
		this.#timer = this.#timers.setTimeout(() => {
			this.#timer = null;
			const payload: AppState = {
				...nextState,
				revision: this.#revision,
			};
			void this.#persist(payload)
				.then((res) => {
					if (seq !== this.#saveSeq) return;
					if (typeof res?.revision === "number" && Number.isInteger(res.revision) && res.revision > 0) {
						this.#revision = res.revision;
						this.#onRevisionUpdated?.(res.revision);
					}
				})
				.catch((err) => {
					if (seq !== this.#saveSeq) return;
					this.#onError?.(err);
				});
		}, this.#debounceMs);
	}

	dispose(): void {
		this.cancelPendingSave();
		this.#saveSeq += 1;
	}
}
