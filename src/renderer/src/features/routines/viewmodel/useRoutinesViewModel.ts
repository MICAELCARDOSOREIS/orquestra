import { useCallback, useMemo, useState } from "react";
import type { AppState, Routine } from "../../../../../shared/types.ts";
import { clearRunHistory } from "../model/runHistory.ts";
import { InfrastructureError } from "../../../shared/errors/domain-errors.ts";
import type {
	CreateRoutineInput,
	IRoutineUseCases,
	UpdateRoutineInput,
} from "../usecase/IRoutineUseCases.ts";

let registeredRoutineUseCases: IRoutineUseCases | null = null;

const unconfiguredRoutineUseCases: IRoutineUseCases = {
	listForWorkspace: (state, workspaceId) =>
		state.routines.filter((r) => r.workspaceId === workspaceId),
	createRoutine: () => {
		throw new InfrastructureError(
			"RoutineUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	updateRoutine: () => {
		throw new InfrastructureError(
			"RoutineUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	toggleRoutine: () => {
		throw new InfrastructureError(
			"RoutineUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	deleteRoutine: () => {
		throw new InfrastructureError(
			"RoutineUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	runNow: async () => {
		throw new InfrastructureError(
			"RoutineUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
};

export function registerDefaultRoutineUseCases(useCases: IRoutineUseCases): void {
	registeredRoutineUseCases = useCases;
}

export function getDefaultRoutineUseCases(): IRoutineUseCases {
	return registeredRoutineUseCases ?? unconfiguredRoutineUseCases;
}

export interface UseRoutinesViewModelParams {
	readonly state: AppState;
	readonly workspaceId: string;
	readonly onStateChange: (nextState: AppState) => void;
}

export interface RoutinesViewModel {
	readonly routines: readonly Routine[];
	readonly runningId: string | null;
	readonly error: string | null;
	readonly notice: string | null;
	readonly createRoutine: (input: Omit<CreateRoutineInput, "workspaceId">) => Routine | null;
	readonly updateRoutine: (routineId: string, patch: UpdateRoutineInput) => boolean;
	readonly toggleRoutine: (routineId: string) => void;
	readonly deleteRoutine: (routineId: string) => void;
	readonly runNow: (routineId: string) => Promise<boolean>;
	readonly clearHistory: (routineId: string) => void;
	readonly clearFeedback: () => void;
}

export function useRoutinesViewModel(
	{ state, workspaceId, onStateChange }: UseRoutinesViewModelParams,
	useCases: IRoutineUseCases = getDefaultRoutineUseCases(),
): RoutinesViewModel {
	const [runningId, setRunningId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const routines = useMemo(
		() => useCases.listForWorkspace(state, workspaceId),
		[state, useCases, workspaceId],
	);

	const clearFeedback = useCallback(() => {
		setError(null);
		setNotice(null);
	}, []);

	const createRoutine = useCallback(
		(input: Omit<CreateRoutineInput, "workspaceId">): Routine | null => {
			setError(null);
			setNotice(null);
			try {
				const { state: nextState, created } = useCases.createRoutine(state, {
					...input,
					workspaceId,
				});
				onStateChange(nextState);
				setNotice(`Rotina "${created.name}" criada.`);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível criar a rotina.");
				return null;
			}
		},
		[onStateChange, state, useCases, workspaceId],
	);

	const updateRoutine = useCallback(
		(routineId: string, patch: UpdateRoutineInput): boolean => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.updateRoutine(state, routineId, patch);
				onStateChange(nextState);
				setNotice("Rotina atualizada.");
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível atualizar a rotina.");
				return false;
			}
		},
		[onStateChange, state, useCases],
	);

	const toggleRoutine = useCallback(
		(routineId: string) => {
			setError(null);
			try {
				const nextState = useCases.toggleRoutine(state, routineId);
				onStateChange(nextState);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível alternar a rotina.");
			}
		},
		[onStateChange, state, useCases],
	);

	const deleteRoutine = useCallback(
		(routineId: string) => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.deleteRoutine(state, routineId);
				onStateChange(nextState);
				setNotice("Rotina removida.");
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível remover a rotina.");
			}
		},
		[onStateChange, state, useCases],
	);

	const runNow = useCallback(
		async (routineId: string): Promise<boolean> => {
			setRunningId(routineId);
			setError(null);
			setNotice(null);
			try {
				// Bug #4: não chamar onStateChange aqui; o Main faz broadcast do estado atualizado.
				await useCases.runNow(state, routineId);
				setNotice("Rotina disparada com sucesso.");
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Falha ao executar rotina.");
				return false;
			} finally {
				setRunningId(null);
			}
		},
		[state, useCases],
	);

	return {
		routines,
		runningId,
		error,
		notice,
		createRoutine,
		updateRoutine,
		toggleRoutine,
		deleteRoutine,
		runNow,
		clearHistory: (routineId) => {
			onStateChange(clearRunHistory(state, workspaceId, routineId));
			setError(null);
			setNotice("Histórico limpo.");
		},
		clearFeedback,
	};
}
