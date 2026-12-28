import type { IRoutineDataSource, RoutineRunResult } from "../model/IRoutineDataSource.ts";

export class MemoryRoutineDataSource implements IRoutineDataSource {
	readonly executedRoutineIds: string[] = [];
	readonly notifications: Array<{ title: string; body: string }> = [];
	nextRunError: string | null = null;

	async runNow(routineId: string): Promise<RoutineRunResult> {
		this.executedRoutineIds.push(routineId);
		if (this.nextRunError) {
			const error = this.nextRunError;
			this.nextRunError = null;
			return { ok: false, error };
		}
		return { ok: true };
	}

	async notify(title: string, body: string): Promise<void> {
		this.notifications.push({ title, body });
	}
}
