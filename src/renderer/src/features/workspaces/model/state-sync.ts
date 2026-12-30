import { mergeThreeWay } from "../../../../../shared/state-merge.ts";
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
 * Coordena persistência debounced e revisões otimistas entre Renderer e Main.
 *
 * Garantias:
 * - só uma gravação em voo por vez, sempre com a última revisão confirmada;
 * - edições locais não gravadas são mescladas ao estado vindo do main, nunca descartadas.
 */
export class StateSyncCoordinator {
	#revision = 1;
	#timer: ReturnType<typeof setTimeout> | null = null;
	/** Último estado conhecido em comum com o main. */
	#base: AppState | null = null;
	/** Última edição local ainda sem confirmação do main. */
	#dirty: AppState | null = null;
	#inFlight: AppState | null = null;
	#disposed = false;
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

	/** Define o ponto de partida carregado do disco. */
	reset(state: AppState): void {
		this.#base = state;
		this.#dirty = null;
		this.syncRevision(state.revision);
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

	/** Recebe o estado do main e devolve o que a interface deve exibir. */
	handleIncomingMainState(nextState: AppState): AppState {
		const local = this.#dirty ?? this.#inFlight;
		const base = this.#base;
		this.#base = nextState;
		this.syncRevision(nextState.revision);
		if (!local || !base) return nextState;
		const merged: AppState = {
			...mergeThreeWay(base, local, nextState),
			revision: nextState.revision,
		};
		this.scheduleSave(merged);
		return merged;
	}

	scheduleSave(nextState: AppState): void {
		this.cancelPendingSave();
		this.#dirty = nextState;
		this.#timer = this.#timers.setTimeout(() => {
			this.#timer = null;
			this.#send();
		}, this.#debounceMs);
	}

	/** Envia já a edição pendente (ex.: janela fechando). */
	flush(): void {
		this.cancelPendingSave();
		if (this.#dirty && this.#inFlight) {
			// Sem tempo de esperar a resposta: o main processa em fila, então a próxima revisão é previsível.
			const local = this.#dirty;
			this.#dirty = null;
			void this.#persist({ ...local, revision: this.#revision + 1 }).catch(() => {});
			return;
		}
		this.#send();
	}

	#send(): void {
		// Com gravação em voo, a edição segue em #dirty e é enviada quando a resposta chegar.
		if (!this.#dirty || this.#inFlight) return;
		const local = this.#dirty;
		this.#dirty = null;
		this.#inFlight = local;
		const sentRevision = this.#revision;
		void this.#persist({ ...local, revision: sentRevision })
			.then((res) => {
				this.#inFlight = null;
				if (this.#disposed) return;
				// Gravação obsoleta: o main também envia `state:changed`, que já mescla e reagenda.
				if (res?.ok === false) {
					if (this.#revision === sentRevision) this.#dirty ??= local;
					return;
				}
				const revision = res?.revision;
				if (typeof revision === "number" && Number.isInteger(revision) && revision > this.#revision) {
					this.#revision = revision;
					this.#base = local;
					this.#onRevisionUpdated?.(revision);
				}
				if (this.#dirty && this.#timer === null) this.#send();
			})
			.catch((err) => {
				this.#inFlight = null;
				if (this.#disposed) return;
				// Mantém a edição para a próxima gravação ou mesclagem.
				this.#dirty ??= local;
				this.#onError?.(err);
			});
	}

	dispose(): void {
		this.flush();
		this.#disposed = true;
	}
}
