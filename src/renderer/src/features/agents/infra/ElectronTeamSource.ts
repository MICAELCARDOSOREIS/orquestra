import type { TeamSnapshot } from "../../../../../shared/agent-tasks.ts";
import type { ITeamSource } from "../model/TeamStore.ts";

export class ElectronTeamSource implements ITeamSource {
	load(): Promise<TeamSnapshot> {
		return window.orquestra.teamSnapshot();
	}
	subscribe(cb: (snapshot: TeamSnapshot) => void): () => void {
		return window.orquestra.onTeamChanged(cb);
	}
	cancel(taskId: string): Promise<boolean> {
		return window.orquestra.teamCancel(taskId);
	}
	resume(taskId: string): Promise<boolean> {
		return window.orquestra.teamResume(taskId);
	}
}
