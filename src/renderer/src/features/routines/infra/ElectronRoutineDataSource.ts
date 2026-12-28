import type { IRoutineDataSource, RoutineRunResult } from "../model/IRoutineDataSource.ts";

export class ElectronRoutineDataSource implements IRoutineDataSource {
	runNow(routineId: string): Promise<RoutineRunResult> {
		return window.orquestra.routineRunNow(routineId);
	}

	notify(title: string, body: string): Promise<void> {
		return window.orquestra.notify(title, body);
	}
}
