/**
 * Descarrega andares fora de uso sem interromper trabalho em andamento.
 * Um andar com algum terminal ocupado é preservado por inteiro, pois o agente
 * pode estar operando os portais e apps ao redor.
 */
import type { AppState } from "../shared/types.ts";
import type { PtyManager } from "./pty-manager.ts";

export interface FloorUnloadResult {
	unloadedPtys: number;
	keptBusyPtys: number;
	unloadedPortals: number;
	linuxAppIds: string[];
}

export function unloadInactiveFloors(
	draft: AppState,
	pty: Pick<PtyManager, "hasOngoingWork" | "killMany">,
	floorKeys?: readonly string[],
): FloorUnloadResult {
	const result: FloorUnloadResult = {
		unloadedPtys: 0,
		keptBusyPtys: 0,
		unloadedPortals: 0,
		linuxAppIds: [],
	};
	const allowed = floorKeys ? new Set(floorKeys) : null;
	for (const ws of draft.workspaces) {
		const groundId = ws.floors[0]?.id;
		const activeFloorId = ws.activeFloorId ?? groundId;
		for (const floor of ws.floors) {
			if (ws.id === draft.activeWorkspaceId && floor.id === activeFloorId) continue;
			if (allowed && !allowed.has(`${ws.id}:${floor.id}`)) continue;
			const nodes = ws.nodes.filter((n) => (n.floorId ?? groundId) === floor.id);
			const terminalIds = nodes.filter((n) => n.kind === "terminal").map((n) => n.id);
			const busy = terminalIds.filter((id) => pty.hasOngoingWork(id));
			if (busy.length > 0) {
				result.keptBusyPtys += busy.length;
				continue;
			}
			result.unloadedPtys += pty.killMany(terminalIds);
			for (const node of nodes) {
				if (node.kind !== "portal") continue;
				if (node.linuxApp) result.linuxAppIds.push(node.id);
				if (!node.unloaded) {
					node.unloaded = true;
					result.unloadedPortals++;
				}
			}
			floor.unloaded = true;
		}
	}
	return result;
}
