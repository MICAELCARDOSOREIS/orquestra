import type { AppState, Routine, RoutineSchedule } from "../../../../../shared/types.ts";

export interface CreateRoutineInput {
	readonly workspaceId: string;
	readonly name: string;
	readonly command: string;
	readonly schedule: RoutineSchedule;
	readonly targetNodeId?: string;
	readonly reminder?: boolean;
	readonly preRun?: string;
	readonly skipIfBusy?: boolean;
	readonly notify?: boolean;
	readonly maxRuns?: number;
	readonly until?: string;
}

export interface UpdateRoutineInput {
	readonly name?: string;
	readonly command?: string;
	readonly schedule?: RoutineSchedule;
	readonly targetNodeId?: string;
	readonly reminder?: boolean;
	readonly preRun?: string;
	readonly skipIfBusy?: boolean;
	readonly notify?: boolean;
	readonly enabled?: boolean;
	readonly maxRuns?: number | null;
	readonly until?: string;
}

export interface IRoutineUseCases {
	listForWorkspace(state: AppState, workspaceId: string): Routine[];
	createRoutine(state: AppState, input: CreateRoutineInput): { state: AppState; created: Routine };
	updateRoutine(state: AppState, routineId: string, patch: UpdateRoutineInput): AppState;
	toggleRoutine(state: AppState, routineId: string): AppState;
	deleteRoutine(state: AppState, routineId: string): AppState;
	runNow(state: AppState, routineId: string): Promise<{ state: AppState }>;
}
