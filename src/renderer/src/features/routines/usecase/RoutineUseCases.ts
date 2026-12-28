import type { AppState, Routine, RoutineSchedule } from "../../../../../shared/types.ts";
import {
	DomainError,
	InfrastructureError,
	ValidationError,
} from "../../../shared/errors/domain-errors.ts";
import {
	type IRoutineDataSource,
	validateRoutineSchedule,
	validateRoutineUntil,
} from "../model/IRoutineDataSource.ts";
import type {
	CreateRoutineInput,
	IRoutineUseCases,
	UpdateRoutineInput,
} from "./IRoutineUseCases.ts";

function uid(prefix: string): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeSchedule(schedule: RoutineSchedule): RoutineSchedule {
	if (schedule.kind === "every") {
		return { kind: "every", intervalSeconds: Math.round(schedule.intervalSeconds) };
	}
	if (schedule.kind === "daily") {
		return { kind: "daily", time: schedule.time.trim() };
	}
	if (schedule.kind === "weekly") {
		return {
			kind: "weekly",
			days: Array.from(new Set(schedule.days)),
			time: schedule.time.trim(),
		};
	}
	return { kind: "once", at: schedule.at.trim() };
}

export class RoutineUseCases implements IRoutineUseCases {
	readonly #dataSource: IRoutineDataSource;

	constructor(dataSource: IRoutineDataSource) {
		this.#dataSource = dataSource;
	}

	listForWorkspace(state: AppState, workspaceId: string): Routine[] {
		return state.routines.filter((r) => r.workspaceId === workspaceId);
	}

	createRoutine(
		state: AppState,
		input: CreateRoutineInput,
	): { state: AppState; created: Routine } {
		const workspaceExists = state.workspaces.some((w) => w.id === input.workspaceId);
		if (!workspaceExists) {
			throw new DomainError("Workspace não encontrado para criar a rotina.", "WORKSPACE_NOT_FOUND");
		}

		const name = input.name.trim();
		const command = input.command.trim();
		if (!name) throw new ValidationError("Informe um nome para a rotina.");
		if (!command) throw new ValidationError("Informe o comando ou mensagem da rotina.");

		const scheduleError = validateRoutineSchedule(input.schedule);
		if (scheduleError) throw new ValidationError(scheduleError);

		const untilError = validateRoutineUntil(input.until);
		if (untilError) throw new ValidationError(untilError);

		if (
			input.maxRuns !== undefined &&
			(!Number.isInteger(input.maxRuns) || input.maxRuns <= 0)
		) {
			throw new ValidationError(
				"O limite máximo de execuções deve ser um número inteiro maior que zero.",
			);
		}

		const created: Routine = {
			id: uid("routine"),
			workspaceId: input.workspaceId,
			name,
			command,
			schedule: sanitizeSchedule(input.schedule),
			targetNodeId: input.targetNodeId?.trim() || undefined,
			reminder: Boolean(input.reminder),
			preRun: input.preRun?.trim() || undefined,
			skipIfBusy: input.skipIfBusy ?? true,
			notify: input.notify ?? true,
			enabled: true,
			runsCount: 0,
			maxRuns: input.maxRuns,
			until: input.until?.trim() || undefined,
		};

		return {
			created,
			state: {
				...state,
				routines: [...state.routines, created],
			},
		};
	}

	updateRoutine(state: AppState, routineId: string, patch: UpdateRoutineInput): AppState {
		const existing = state.routines.find((r) => r.id === routineId);
		if (!existing) {
			throw new DomainError("Rotina não encontrada.", "ROUTINE_NOT_FOUND");
		}

		const name = patch.name !== undefined ? patch.name.trim() : existing.name;
		const command = patch.command !== undefined ? patch.command.trim() : existing.command;
		if (!name) throw new ValidationError("O nome da rotina não pode ficar vazio.");
		if (!command) throw new ValidationError("O comando ou mensagem da rotina não pode ficar vazio.");

		const schedule = patch.schedule ? sanitizeSchedule(patch.schedule) : existing.schedule;
		const scheduleError = validateRoutineSchedule(schedule);
		if (scheduleError) throw new ValidationError(scheduleError);

		const untilError = validateRoutineUntil(patch.until);
		if (untilError) throw new ValidationError(untilError);

		if (
			patch.maxRuns !== undefined &&
			patch.maxRuns !== null &&
			(!Number.isInteger(patch.maxRuns) || patch.maxRuns <= 0)
		) {
			throw new ValidationError(
				"O limite máximo de execuções deve ser um número inteiro maior que zero.",
			);
		}

		const nextMaxRuns =
			patch.maxRuns === null
				? undefined
				: patch.maxRuns !== undefined
					? patch.maxRuns
					: existing.maxRuns;

		return {
			...state,
			routines: state.routines.map((r) =>
				r.id === routineId
					? {
							...r,
							name,
							command,
							schedule,
							targetNodeId:
								patch.targetNodeId !== undefined
									? patch.targetNodeId.trim() || undefined
									: r.targetNodeId,
							reminder: patch.reminder !== undefined ? patch.reminder : r.reminder,
							preRun: patch.preRun !== undefined ? patch.preRun.trim() || undefined : r.preRun,
							skipIfBusy: patch.skipIfBusy !== undefined ? patch.skipIfBusy : r.skipIfBusy,
							notify: patch.notify !== undefined ? patch.notify : r.notify,
							enabled: patch.enabled !== undefined ? patch.enabled : r.enabled,
							maxRuns: nextMaxRuns,
							until: patch.until !== undefined ? patch.until.trim() || undefined : r.until,
						}
					: r,
			),
		};
	}

	toggleRoutine(state: AppState, routineId: string): AppState {
		const existing = state.routines.find((r) => r.id === routineId);
		if (!existing) {
			throw new DomainError("Rotina não encontrada.", "ROUTINE_NOT_FOUND");
		}
		return {
			...state,
			routines: state.routines.map((r) =>
				r.id === routineId ? { ...r, enabled: !r.enabled } : r,
			),
		};
	}

	deleteRoutine(state: AppState, routineId: string): AppState {
		const exists = state.routines.some((r) => r.id === routineId);
		if (!exists) {
			throw new DomainError("Rotina não encontrada.", "ROUTINE_NOT_FOUND");
		}
		return {
			...state,
			routines: state.routines.filter((r) => r.id !== routineId),
		};
	}

	/**
	 * Bug #4: o scheduler do processo Main já incrementa `runsCount`, dispara notificação
	 * e faz broadcast do novo estado via `state:changed`. O renderer apenas valida a
	 * existência da rotina e delega `runNow(id)` sem sobrescrever estado nem duplicar efeitos.
	 */
	async runNow(state: AppState, routineId: string): Promise<{ state: AppState }> {
		const routine = state.routines.find((r) => r.id === routineId);
		if (!routine) {
			throw new DomainError("Rotina não encontrada.", "ROUTINE_NOT_FOUND");
		}

		const res = await this.#dataSource.runNow(routineId);
		if (!res.ok) {
			throw new InfrastructureError(res.error ?? `Falha ao executar rotina "${routine.name}".`);
		}

		return { state };
	}
}
