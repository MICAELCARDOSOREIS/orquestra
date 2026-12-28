import type {
	CanvasEdge,
	CanvasNode,
	Partitura,
	Workspace,
} from "../../../../../shared/types.ts";

export type PartituraNodeTemplate = Partitura["nodes"][number];
export type PartituraEdgeTemplate = Partitura["edges"][number];
export type PartituraScope = Partitura["scope"];

export function validatePartituraName(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return "Informe um nome para a partitura.";
	if (trimmed.length > 80) return "O nome da partitura deve ter no máximo 80 caracteres.";
	return null;
}

export function getActiveFloorNodes(workspace: Workspace): CanvasNode[] {
	const activeFloorId = workspace.activeFloorId || "floor-ground";
	return workspace.nodes.filter((n) => (n.floorId ?? "floor-ground") === activeFloorId);
}

export function buildTemplateFromWorkspace(workspace: Workspace): {
	nodes: PartituraNodeTemplate[];
	edges: PartituraEdgeTemplate[];
} {
	const floorNodes = getActiveFloorNodes(workspace);
	if (floorNodes.length === 0) {
		return { nodes: [], edges: [] };
	}

	let minX = Infinity;
	let minY = Infinity;
	for (const node of floorNodes) {
		minX = Math.min(minX, node.x);
		minY = Math.min(minY, node.y);
	}

	const keyByNodeId = new Map<string, string>();
	const templateNodes: PartituraNodeTemplate[] = floorNodes.map((node, idx) => {
		const templateKey = `n-${idx + 1}`;
		keyByNodeId.set(node.id, templateKey);
		const { id: _id, floorId: _floorId, ...rest } = node;
		return {
			...rest,
			x: Math.round(node.x - minX),
			y: Math.round(node.y - minY),
			templateKey,
		};
	});

	const templateEdges: PartituraEdgeTemplate[] = [];
	for (const edge of workspace.edges) {
		const fromKey = keyByNodeId.get(edge.fromId);
		const toKey = keyByNodeId.get(edge.toId);
		if (fromKey && toKey) {
			templateEdges.push({ fromKey, toKey });
		}
	}

	return { nodes: templateNodes, edges: templateEdges };
}

export function instantiatePartitura(
	partitura: Partitura,
	workspace: Workspace,
	generateId: (prefix: string) => string,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
	const floorId = workspace.activeFloorId || "floor-ground";
	const floorNodes = getActiveFloorNodes(workspace);
	const maxZ = workspace.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 0);

	// Desloca o bloco à direita dos nós já existentes no floor ativo para evitar sobreposição
	let offsetX = 0;
	let offsetY = 0;
	if (floorNodes.length > 0) {
		const rightmost = floorNodes.reduce(
			(acc, n) => (n.x + n.width > acc.x + acc.width ? n : acc),
			floorNodes[0]!,
		);
		offsetX = Math.round(rightmost.x + rightmost.width + 64);
		offsetY = Math.round(rightmost.y);
	}

	const idByTemplateKey = new Map<string, string>();
	const createdNodes: CanvasNode[] = partitura.nodes.map((tpl, idx) => {
		const { templateKey, ...rawNode } = tpl;
		const id = generateId(rawNode.kind);
		idByTemplateKey.set(templateKey, id);
		return {
			...rawNode,
			id,
			floorId,
			x: Math.round(rawNode.x + offsetX),
			y: Math.round(rawNode.y + offsetY),
			zIndex: maxZ + idx + 1,
		} as CanvasNode;
	});

	const createdEdges: CanvasEdge[] = [];
	for (const edgeTpl of partitura.edges) {
		const fromId = idByTemplateKey.get(edgeTpl.fromKey);
		const toId = idByTemplateKey.get(edgeTpl.toKey);
		if (fromId && toId && fromId !== toId) {
			createdEdges.push({
				id: generateId("edge"),
				fromId,
				toId,
			});
		}
	}

	return { nodes: createdNodes, edges: createdEdges };
}
