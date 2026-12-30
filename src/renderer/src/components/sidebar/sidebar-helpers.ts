import type { ActivePtyInfo, FloorStatusState, Workspace } from "../../../../shared/types.ts";

export const FLOOR_DOT: Record<FloorStatusState, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

export const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#a855f7", "#38bdf8"];

export const WORKSPACE_ORDER_STORAGE_KEY = "orquestra.sidebar.workspaceOrder.v1";

/** Carrega o mapa de ordenação personalizada dos workspaces por espaço. */
export function loadWorkspaceOrderMap(): Record<string, string[]> {
	try {
		const raw = window.localStorage.getItem(WORKSPACE_ORDER_STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object") return {};
		return parsed as Record<string, string[]>;
	} catch {
		return {};
	}
}

/** Persiste o mapa de ordenação dos workspaces no localStorage. */
export function saveWorkspaceOrderMap(map: Record<string, string[]>): void {
	try {
		window.localStorage.setItem(WORKSPACE_ORDER_STORAGE_KEY, JSON.stringify(map));
	} catch {
		// Ignora erro de quota/acesso ao localStorage
	}
}

/** Ordena workspaces do espaço conforme a lista salva de IDs. */
export function orderWorkspacesByOrderList(
	spaceWorkspaces: readonly Workspace[],
	savedOrder: readonly string[],
): Workspace[] {
	const orderIndex = new Map(savedOrder.map((id, idx) => [id, idx]));
	return [...spaceWorkspaces].sort((a, b) => {
		const ia = orderIndex.get(a.id);
		const ib = orderIndex.get(b.id);
		if (ia !== undefined && ib !== undefined) return ia - ib;
		if (ia !== undefined) return -1;
		if (ib !== undefined) return 1;
		return 0;
	});
}

/** Filtra workspaces por nome, diretório raiz, grupo ou pasta. */
export function filterWorkspacesByQuery(
	workspaces: readonly Workspace[],
	query: string,
): Workspace[] {
	if (!query.trim()) return [...workspaces];
	const q = query.trim().toLowerCase();
	return workspaces.filter(
		(ws) =>
			ws.name.toLowerCase().includes(q) ||
			ws.rootDir.toLowerCase().includes(q) ||
			(ws.groupName?.toLowerCase().includes(q) ?? false) ||
			(ws.folderName?.toLowerCase().includes(q) ?? false),
	);
}

/** Separa workspaces não-fixados em itens raiz e grupos por `groupName`. */
export function groupUnpinnedWorkspaces(unpinned: readonly Workspace[]): {
	rootItems: Workspace[];
	groupMap: Map<string, Workspace[]>;
} {
	const rootItems = unpinned.filter((ws) => !ws.groupName);
	const groupMap = new Map<string, Workspace[]>();
	for (const ws of unpinned) {
		if (!ws.groupName) continue;
		const bucket = groupMap.get(ws.groupName) ?? [];
		bucket.push(ws);
		groupMap.set(ws.groupName, bucket);
	}
	return { rootItems, groupMap };
}

/** Move um ID de workspace uma posição para cima ou para baixo na lista. */
export function moveWorkspaceIdInOrder(
	orderedIds: readonly string[],
	workspaceId: string,
	direction: "up" | "down",
): string[] | null {
	const ids = [...orderedIds];
	const idx = ids.indexOf(workspaceId);
	if (idx === -1) return null;
	const targetIdx = direction === "up" ? idx - 1 : idx + 1;
	if (targetIdx < 0 || targetIdx >= ids.length) return null;
	const [moved] = ids.splice(idx, 1);
	if (!moved) return null;
	ids.splice(targetIdx, 0, moved);
	return ids;
}

/** Reposiciona `sourceId` imediatamente antes de `targetId` na lista. */
export function dropWorkspaceIdBefore(
	orderedIds: readonly string[],
	sourceId: string,
	targetId: string,
): string[] | null {
	if (sourceId === targetId) return null;
	const ids = [...orderedIds];
	const fromIdx = ids.indexOf(sourceId);
	const toIdx = ids.indexOf(targetId);
	if (fromIdx === -1 || toIdx === -1) return null;
	const [moved] = ids.splice(fromIdx, 1);
	if (!moved) return null;
	ids.splice(toIdx, 0, moved);
	return ids;
}

/** Conta quantos PTYs ativos pertencem ao workspace informado. */
export function countLivePtys(
	activePtys: Readonly<Record<string, ActivePtyInfo>>,
	workspaceId: string,
): number {
	return Object.values(activePtys).filter((p) => p.workspaceId === workspaceId).length;
}

/** Conta quantos workspaces pertencem ao espaço informado. */
export function countWorkspacesInSpace(
	workspaces: readonly Workspace[],
	spaceId: string,
): number {
	return workspaces.filter((ws) => ws.spaceId === spaceId).length;
}
