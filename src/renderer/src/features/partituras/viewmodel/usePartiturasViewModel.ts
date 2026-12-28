import { useCallback, useMemo, useState } from "react";
import type { AppState, Partitura } from "../../../../../shared/types.ts";
import type { PartituraScope } from "../model/partitura-model.ts";
import type {
	IPartituraUseCases,
	SavePartituraInput,
} from "../usecase/IPartituraUseCases.ts";
import { PartituraUseCases } from "../usecase/PartituraUseCases.ts";

const defaultPartituraUseCases: IPartituraUseCases = new PartituraUseCases();

export type PartituraScopeFilter = "all" | PartituraScope;

export interface UsePartiturasViewModelParams {
	readonly state: AppState;
	readonly workspaceId: string;
	readonly onStateChange: (nextState: AppState) => void;
}

export interface PartiturasViewModel {
	readonly partituras: readonly Partitura[];
	readonly scopeFilter: PartituraScopeFilter;
	readonly setScopeFilter: (filter: PartituraScopeFilter) => void;
	readonly error: string | null;
	readonly notice: string | null;
	readonly saveFromCurrentWorkspace: (input: SavePartituraInput) => Partitura | null;
	readonly applyPartitura: (partituraId: string) => boolean;
	readonly deletePartitura: (partituraId: string) => void;
	readonly clearFeedback: () => void;
}

export function usePartiturasViewModel(
	{ state, workspaceId, onStateChange }: UsePartiturasViewModelParams,
	useCases: IPartituraUseCases = defaultPartituraUseCases,
): PartiturasViewModel {
	const [scopeFilter, setScopeFilter] = useState<PartituraScopeFilter>("all");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const available = useMemo(
		() => useCases.listAvailable(state, workspaceId),
		[state, useCases, workspaceId],
	);

	const partituras = useMemo(() => {
		if (scopeFilter === "all") return available;
		return available.filter((p) => p.scope === scopeFilter);
	}, [available, scopeFilter]);

	const clearFeedback = useCallback(() => {
		setError(null);
		setNotice(null);
	}, []);

	const saveFromCurrentWorkspace = useCallback(
		(input: SavePartituraInput): Partitura | null => {
			setError(null);
			setNotice(null);
			try {
				const { state: nextState, created } = useCases.saveFromWorkspace(
					state,
					workspaceId,
					input,
				);
				onStateChange(nextState);
				setNotice(`Partitura "${created.name}" salva com ${created.nodes.length} card(s).`);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível salvar a partitura.");
				return null;
			}
		},
		[onStateChange, state, useCases, workspaceId],
	);

	const applyPartitura = useCallback(
		(partituraId: string): boolean => {
			setError(null);
			setNotice(null);
			try {
				const res = useCases.applyToWorkspace(state, workspaceId, partituraId);
				onStateChange(res.state);
				setNotice(
					`Partitura aplicada: ${res.addedNodes.length} card(s) e ${res.addedEdges.length} conexão(ões) adicionados.`,
				);
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível aplicar a partitura.");
				return false;
			}
		},
		[onStateChange, state, useCases, workspaceId],
	);

	const deletePartitura = useCallback(
		(partituraId: string) => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.deletePartitura(state, partituraId);
				onStateChange(nextState);
				setNotice("Partitura excluída.");
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível excluir a partitura.");
			}
		},
		[onStateChange, state, useCases],
	);

	return {
		partituras,
		scopeFilter,
		setScopeFilter,
		error,
		notice,
		saveFromCurrentWorkspace,
		applyPartitura,
		deletePartitura,
		clearFeedback,
	};
}
