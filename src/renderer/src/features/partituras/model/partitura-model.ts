import type {
	Band,
	CanvasEdge,
	CanvasNode,
	Partitura,
	Workspace,
} from "../../../../../shared/types.ts";

export interface PartituraBandRef {
	readonly name: string;
	readonly color: string;
	readonly icon?: string;
}

export type PartituraNodeTemplate = Partitura["nodes"][number] & {
	readonly templateBands?: PartituraBandRef[];
};

export type PartituraEdgeTemplate = Partitura["edges"][number];
export type PartituraScope = Partitura["scope"];

export interface BuildPartituraTemplateOptions {
	readonly includeCommands?: boolean;
	readonly includeNoteText?: boolean;
}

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

export function buildTemplateFromWorkspace(
	workspace: Workspace,
	options: BuildPartituraTemplateOptions = {},
): {
	nodes: PartituraNodeTemplate[];
	edges: PartituraEdgeTemplate[];
} {
	const includeCommands = options.includeCommands !== false;
	const includeNoteText = options.includeNoteText !== false;
	const activeFloorId = workspace.activeFloorId || "floor-ground";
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

	const floorBands = (workspace.bands ?? []).filter(
		(b) => (b.floorId ?? "floor-ground") === activeFloorId,
	);
	const bandsByNodeId = new Map<string, PartituraBandRef[]>();
	for (const band of floorBands) {
		const ref: PartituraBandRef = {
			name: band.name,
			color: band.color,
			...(band.icon ? { icon: band.icon } : {}),
		};
		for (const memberId of band.memberIds) {
			const list = bandsByNodeId.get(memberId) ?? [];
			list.push(ref);
			bandsByNodeId.set(memberId, list);
		}
	}

	const keyByNodeId = new Map<string, string>();
	const templateNodes: PartituraNodeTemplate[] = floorNodes.map((node, idx) => {
		const templateKey = `n-${idx + 1}`;
		keyByNodeId.set(node.id, templateKey);
		const nodeBands = bandsByNodeId.get(node.id);
		const { id: _id, floorId: _floorId, ...rest } = node;

		if (rest.kind === "terminal") {
			const { cwd: _cwd, threads: _threads, ...cleanTerm } = rest;
			return {
				...cleanTerm,
				command: includeCommands ? cleanTerm.command : "",
				x: Math.round(node.x - minX),
				y: Math.round(node.y - minY),
				templateKey,
				...(nodeBands && nodeBands.length > 0 ? { templateBands: nodeBands } : {}),
			} as PartituraNodeTemplate;
		}

		if (rest.kind === "note") {
			return {
				...rest,
				content: includeNoteText ? rest.content : "",
				x: Math.round(node.x - minX),
				y: Math.round(node.y - minY),
				templateKey,
				...(nodeBands && nodeBands.length > 0 ? { templateBands: nodeBands } : {}),
			} as PartituraNodeTemplate;
		}

		return {
			...rest,
			x: Math.round(node.x - minX),
			y: Math.round(node.y - minY),
			templateKey,
			...(nodeBands && nodeBands.length > 0 ? { templateBands: nodeBands } : {}),
		} as PartituraNodeTemplate;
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
): { nodes: CanvasNode[]; edges: CanvasEdge[]; bands: Band[] } {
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
	const bandBuckets = new Map<string, { ref: PartituraBandRef; memberIds: string[] }>();

	const createdNodes: CanvasNode[] = (partitura.nodes as PartituraNodeTemplate[]).map(
		(tpl, idx) => {
			const { templateKey, templateBands, ...rawNode } = tpl;
			const id = generateId(rawNode.kind);
			idByTemplateKey.set(templateKey, id);

			if (Array.isArray(templateBands)) {
				for (const ref of templateBands) {
					if (!ref?.name) continue;
					const bucketKey = `${ref.name}::${ref.color ?? "#3b82f6"}`;
					const bucket = bandBuckets.get(bucketKey) ?? { ref, memberIds: [] };
					bucket.memberIds.push(id);
					bandBuckets.set(bucketKey, bucket);
				}
			}

			return {
				...rawNode,
				id,
				floorId,
				x: Math.round(rawNode.x + offsetX),
				y: Math.round(rawNode.y + offsetY),
				zIndex: maxZ + idx + 1,
			} as CanvasNode;
		},
	);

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

	const createdBands: Band[] = [];
	for (const { ref, memberIds } of bandBuckets.values()) {
		const uniqueMembers = Array.from(new Set(memberIds));
		if (uniqueMembers.length < 2) continue;
		createdBands.push({
			id: generateId("band"),
			floorId,
			name: ref.name,
			color: ref.color || "#3b82f6",
			...(ref.icon ? { icon: ref.icon } : {}),
			memberIds: uniqueMembers,
		});
	}

	return { nodes: createdNodes, edges: createdEdges, bands: createdBands };
}
