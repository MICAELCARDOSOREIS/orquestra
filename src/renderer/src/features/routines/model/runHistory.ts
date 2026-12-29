import type { AppState, Routine } from "../../../../../shared/types.ts";

export function listRunHistory(routines: readonly Routine[], routineId = "") {
	return routines
		.filter(r => !routineId || routineId === r.id)
		.flatMap(r => {
			// Dados anteriores ao histórico guardavam somente a última execução.
			const timestamps = r.runHistory ?? (r.lastRunAt ? [r.lastRunAt] : []);
			return timestamps.filter(at => Number.isFinite(Date.parse(at)))
				.map((at, index) => ({ id: r.id, name: r.name, at, index }));
		})
		.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function clearRunHistory(state: AppState, workspaceId: string, routineId = ""): AppState {
	return {
		...state,
		routines: state.routines.map(r =>
			r.workspaceId === workspaceId && (!routineId || routineId === r.id)
				? { ...r, runHistory: [] }
				: r,
		),
	};
}
