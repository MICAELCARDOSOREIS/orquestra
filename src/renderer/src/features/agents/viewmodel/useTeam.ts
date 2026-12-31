import { useSyncExternalStore } from "react";
import type { TeamSnapshot } from "../../../../../shared/agent-tasks.ts";
import type { NodeTeamInfo, TeamStore } from "../model/TeamStore.ts";

let registered: TeamStore | null = null;

export function registerTeamStore(store: TeamStore): void {
	registered = store;
}

function getStore(): TeamStore {
	if (!registered) throw new Error("TeamStore não registrado no container DI.");
	return registered;
}

export function useTeamSnapshot(): TeamSnapshot {
	const store = getStore();
	return useSyncExternalStore(store.subscribe, store.snapshot);
}

export function useNodeTeam(nodeId: string): NodeTeamInfo | null {
	const store = getStore();
	return useSyncExternalStore(store.subscribe, () => store.ofNode(nodeId));
}

/** `false` também quando o pedido já terminou ou o processo principal não respondeu. */
export const cancelTeamTask = (taskId: string): Promise<boolean> =>
	getStore().source.cancel(taskId).catch(() => false);

export const resumeTeamTask = (taskId: string): Promise<boolean> =>
	getStore().source.resume(taskId).catch(() => false);
