/**
 * Handlers IPC de orquestração do canvas: recruit, dismiss, connect, band e arrange.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../../shared/canvas-math.ts";
import type {
	Band,
	CanvasEdge,
	CanvasNode,
	TerminalNode,
	TerminalPresetId,
	Workspace,
} from "../../shared/types.ts";
import {
	addEdgeIfMissing,
	ARRANGE_GAP,
	asBoolean,
	asNumber,
	asRawString,
	asString,
	asStringArray,
	ensureBandConnections,
	makeId,
	nextZIndex,
	renderAsciiMap,
	resolveBand,
	resolveFloor,
	resolveNamedColor,
	resolveNode,
	resolvePreset,
	resolveRole,
	resolveWorkspace,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

export async function handleRecruit(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
	team: Pick<TerminalNode, "responsibility" | "leaderId"> = {},
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const replaceRef = asString(params.replace);
	const explicitName = asString(params.name);

	if (replaceRef && (asString(params.floorId) || asString(params.workspaceId))) {
		return {
			id,
			ok: false,
			error: "'--replace' não pode ser combinado com '--floor' ou '--workspace'.",
		};
	}

	const explicitDir = asString(params.dir) ?? asString(params.cwd);
	if (asString(params.dir)) {
		const stat = await fs.stat(path.resolve(explicitDir!)).catch(() => null);
		if (!stat || !stat.isDirectory()) {
			return { id, ok: false, error: `Diretório '--dir' não existe: '${explicitDir}'.` };
		}
	}

	const spaceRef = asString(params.space) ?? asString(params.spaceId);
	let ws: Workspace | null;
	if (spaceRef) {
		const spaceLower = spaceRef.toLowerCase();
		const targetSpace = state.spaces.find(
			(s) => s.id === spaceRef || s.name.toLowerCase() === spaceLower,
		);
		if (!targetSpace) {
			return { id, ok: false, error: `Space '${spaceRef}' não encontrado.` };
		}
		if (targetSpace.remote) {
			return { id, ok: false, error: "recruit --space suporta apenas spaces locais existentes." };
		}
		const explicitWsRef = asString(params.workspaceId);
		if (explicitWsRef) {
			const lowerWs = explicitWsRef.toLowerCase();
			const explicitWs = state.workspaces.find(
				(w) => w.id === explicitWsRef || w.name.toLowerCase() === lowerWs,
			);
			if (!explicitWs) return { id, ok: false, error: "Workspace não encontrado." };
			if (explicitWs.spaceId !== targetSpace.id) {
				return {
					id,
					ok: false,
					error: `Workspace '${explicitWs.name}' não pertence ao space '${targetSpace.name}'.`,
				};
			}
			ws = explicitWs;
		} else {
			const currentWs = resolveWorkspace(state, undefined, callerNodeId);
			ws =
				currentWs && currentWs.spaceId === targetSpace.id
					? currentWs
					: (state.workspaces.find((w) => w.spaceId === targetSpace.id) ?? null);
		}
		if (!ws) {
			return { id, ok: false, error: `Nenhum workspace encontrado no space '${targetSpace.name}'.` };
		}
	} else {
		ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId) ?? null;
	}
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const explicitPreset = asString(params.preset);
	const presetDef = explicitPreset ? resolvePreset(state, explicitPreset) : undefined;
	const explicitCommand = asRawString(params.command);
	const rawColor = params.color ?? params.accent;
	const resolvedColor = resolveNamedColor(rawColor, "default");
	const icon = asString(params.icon);

	const roleRef = asString(params.roleId) ?? asString(params.role);
	const roleObj = roleRef ? resolveRole(state, roleRef) : undefined;
	const roleId = roleObj?.id ?? roleRef;
	const account = asString(params.account);

	if (replaceRef) {
		const oldResolved = resolveNode(state, ws, replaceRef, "terminal");
		if (!oldResolved || oldResolved.node.kind !== "terminal") {
			return { id, ok: false, error: `Terminal para substituir '${replaceRef}' não encontrado.` };
		}
		const oldNodeId = oldResolved.node.id;
		const oldWsId = oldResolved.workspace.id;
		const oldFloorDir = oldResolved.workspace.floors.find(
			(f) => f.id === oldResolved.node.floorId,
		)?.dirPath;
		const nextCwd = explicitDir ? path.resolve(explicitDir) : oldResolved.node.cwd;

		if (roleObj && ctx.deps.syncRoleFiles) {
			await ctx.deps.syncRoleFiles(
				nextCwd || oldFloorDir || oldResolved.workspace.rootDir,
				roleObj,
			);
		}

		ctx.deps.ptyManager?.kill(oldNodeId);
		const updatedNode = await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === oldWsId);
			const target = freshWs?.nodes.find(
				(n): n is TerminalNode => n.id === oldNodeId && n.kind === "terminal",
			);
			if (!freshWs || !target) return null;
			if (explicitName) target.name = explicitName;
			if (explicitPreset) {
				target.preset = presetDef?.id ?? explicitPreset;
				target.command = explicitCommand ?? presetDef?.command ?? target.command;
				if (!resolvedColor && presetDef?.accent) target.accent = presetDef.accent;
			} else if (explicitCommand !== undefined) {
				target.command = explicitCommand;
			}
			if (typeof resolvedColor === "string") target.accent = resolvedColor;
			if (icon !== undefined) target.icon = icon;
			if (roleId !== undefined) target.roleId = roleId;
			if (account !== undefined) target.account = account;
			else if (explicitPreset && presetDef?.account) target.account = presetDef.account;
			if (params.maestro !== undefined) target.maestro = Boolean(params.maestro);
			if (nextCwd) target.cwd = nextCwd;
			target.lastSessionId = undefined;
			freshWs.updatedAt = new Date().toISOString();
			return structuredClone(target);
		});

		if (!updatedNode) {
			return { id, ok: false, error: `Terminal para substituir '${replaceRef}' não encontrado.` };
		}
		// Reinicia o processo do terminal substituído in-place.
		if (ctx.deps.ensurePtyStarted) {
			await ctx.deps.ensurePtyStarted(oldNodeId);
		} else if (ctx.deps.ptyManager) {
			const stAfter = await ctx.deps.getState();
			const wsAfter = stAfter.workspaces.find((w) => w.id === oldWsId);
			const floorAfter = wsAfter?.floors.find((f) => f.id === updatedNode.floorId);
			ctx.deps.ptyManager.start({
				nodeId: oldNodeId,
				workspaceId: oldWsId,
				cwd: updatedNode.cwd || floorAfter?.dirPath || wsAfter?.rootDir || "",
				command: updatedNode.command,
				cols: 120,
				rows: 36,
			});
		}
		return { id, ok: true, data: { node: updatedNode, replaced: true } };
	}

	const name = explicitName ?? "Recruit";
	const presetRaw = explicitPreset ?? "shell";
	const fallbackPresetDef = resolvePreset(state, presetRaw);
	const preset: TerminalPresetId = fallbackPresetDef?.id ?? presetRaw;
	const command = explicitCommand ?? fallbackPresetDef?.command ?? "";
	const accent =
		typeof resolvedColor === "string"
			? resolvedColor
			: (fallbackPresetDef?.accent ?? "#60a5fa");
	const finalAccount = account ?? fallbackPresetDef?.account;

	const floor = resolveFloor(ws, asString(params.floorId));
	const targetCwd = explicitDir ? path.resolve(explicitDir) : floor?.dirPath;
	if (roleObj && ctx.deps.syncRoleFiles) {
		await ctx.deps.syncRoleFiles(targetCwd || floor?.dirPath || ws.rootDir, roleObj);
	}

	const targetWsId = ws.id;
	const targetFloorId = floor?.id ?? ws.activeFloorId;
	const bandRef = asString(params.band);

	const created = await ctx.commitMutation((fresh) => {
		const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
		if (!freshWs) return null;
		const pos = findFreePosition(
			freshWs.nodes,
			DEFAULT_NODE_WIDTH,
			DEFAULT_NODE_HEIGHT,
			freshWs.viewport,
			1280,
			760,
		);
		const node: TerminalNode = {
			id: makeId("term"),
			kind: "terminal",
			floorId: targetFloorId,
			name,
			preset,
			command,
			cwd: targetCwd,
			...(icon ? { icon } : {}),
			...(roleId ? { roleId } : {}),
			...(finalAccount ? { account: finalAccount } : {}),
			...team,
			maestro: asBoolean(params.maestro) ?? Boolean(fallbackPresetDef?.maestro),
			...(fallbackPresetDef?.chat ? { chatMode: true } : {}),
			x: asNumber(params.x) ?? pos.x,
			y: asNumber(params.y) ?? pos.y,
			width: Math.max(360, Math.round(asNumber(params.width) ?? DEFAULT_NODE_WIDTH)),
			height: Math.max(240, Math.round(asNumber(params.height) ?? DEFAULT_NODE_HEIGHT)),
			zIndex: nextZIndex(freshWs.nodes),
			accent,
		};
		freshWs.nodes.push(node);

		let edge: CanvasEdge | undefined;
		if (
			callerNodeId &&
			asBoolean(params.connectToCaller) !== false &&
			freshWs.nodes.some((n) => n.id === callerNodeId)
		) {
			edge = addEdgeIfMissing(freshWs, callerNodeId, node.id);
		}

		if (bandRef) {
			const band = resolveBand(freshWs, bandRef);
			if (band && !band.memberIds.includes(node.id)) {
				band.memberIds.push(node.id);
				ensureBandConnections(freshWs, band);
			}
		}
		freshWs.updatedAt = new Date().toISOString();
		return { node: structuredClone(node), edge: edge ? structuredClone(edge) : undefined };
	});

	if (!created) return { id, ok: false, error: "Workspace não encontrado." };
	return { id, ok: true, data: { node: created.node, ...(created.edge ? { edge: created.edge } : {}) } };
}

export async function handleDismiss(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const resolved = resolveNode(state, ws, targetRef);
	if (!resolved) {
		return { id, ok: false, error: `Card '${targetRef}' não encontrado.` };
	}

	const targetWs = resolved.workspace;
	const targetId = resolved.node.id;
	ctx.deps.ptyManager?.kill(targetId);
	targetWs.nodes = targetWs.nodes.filter((n) => n.id !== targetId);
	targetWs.edges = targetWs.edges.filter((e) => e.fromId !== targetId && e.toId !== targetId);

	// Remove de bands e auto-dissolve bands com menos de 2 membros
	targetWs.bands = targetWs.bands
		.map((b) => ({ ...b, memberIds: b.memberIds.filter((mid) => mid !== targetId) }))
		.filter((b) => b.memberIds.length >= 2);

	targetWs.updatedAt = new Date().toISOString();
	await ctx.deps.saveState(state);
	return { id, ok: true, data: { dismissedId: targetId, name: resolved.node.name } };
}

export async function handleConnect(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const fromRef = asString(params.from) ?? callerNodeId;
	const toRef = asString(params.to);
	if (!fromRef || !toRef) {
		return { id, ok: false, error: "Parâmetros 'from' e 'to' são obrigatórios." };
	}

	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const fromResolved = resolveNode(state, ws, fromRef);
	const toResolved = resolveNode(state, ws, toRef);
	if (!fromResolved || !toResolved) {
		return { id, ok: false, error: "Nó de origem ou destino não encontrado." };
	}
	if (fromResolved.workspace.id !== toResolved.workspace.id) {
		return { id, ok: false, error: "Conexões exigem nós no mesmo workspace." };
	}
	if (fromResolved.node.id === toResolved.node.id) {
		return { id, ok: false, error: "Não é possível conectar um card a si mesmo." };
	}

	const targetWs = fromResolved.workspace;
	const a = fromResolved.node.id;
	const b = toResolved.node.id;

	if (asBoolean(params.disconnect)) {
		const before = targetWs.edges.length;
		targetWs.edges = targetWs.edges.filter(
			(e) => !((e.fromId === a && e.toId === b) || (e.fromId === b && e.toId === a)),
		);
		targetWs.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { removed: targetWs.edges.length < before } };
	}

	const edge = addEdgeIfMissing(targetWs, a, b, asString(params.bandName));
	targetWs.updatedAt = new Date().toISOString();
	await ctx.deps.saveState(state);
	return { id, ok: true, data: { edge } };
}

export async function handleBand(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	if (subaction === "list") {
		return { id, ok: true, data: { bands: ws.bands } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		if (!name) return { id, ok: false, error: "Parâmetro 'name' da band é obrigatório." };
		const floor = resolveFloor(ws, asString(params.floorId));
		const targetFloorId = floor?.id ?? ws.activeFloorId;
		const resolvedColor = resolveNamedColor(params.color, "default");
		const color = typeof resolvedColor === "string" ? resolvedColor : "#a855f7";

		const occupiedIds = new Set<string>();
		for (const b of ws.bands) {
			for (const mid of b.memberIds) occupiedIds.add(mid);
		}

		const memberIds = new Set<string>();
		const callerNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
		const callerOnTargetFloor =
			callerNode && (callerNode.floorId ?? ws.floors[0]?.id) === targetFloorId;
		if (!params.withoutMe && callerNode && callerOnTargetFloor && !occupiedIds.has(callerNode.id)) {
			memberIds.add(callerNode.id);
		}

		const explicitMembers = asStringArray(params.members);
		if (explicitMembers.length > 0) {
			for (const ref of explicitMembers) {
				const r = resolveNode(state, ws, ref);
				if (!r || r.workspace.id !== ws.id) continue;
				if (occupiedIds.has(r.node.id)) {
					return {
						id,
						ok: false,
						error: `Card '${r.node.name}' já pertence a outra band.`,
					};
				}
				memberIds.add(r.node.id);
			}
		} else if (callerNodeId) {
			// Sem agentes listados: reúne todos os terminais conectados ao caller no floor alvo fora de outras bands.
			const connectedToCaller = new Set<string>();
			for (const edge of ws.edges) {
				if (edge.fromId === callerNodeId) connectedToCaller.add(edge.toId);
				if (edge.toId === callerNodeId) connectedToCaller.add(edge.fromId);
			}
			for (const n of ws.nodes) {
				if (n.kind !== "terminal") continue;
				if ((n.floorId ?? ws.floors[0]?.id) !== targetFloorId) continue;
				if (!connectedToCaller.has(n.id) || occupiedIds.has(n.id)) continue;
				memberIds.add(n.id);
			}
		}

		if (memberIds.size < 2) {
			return { id, ok: false, error: "Uma band precisa de pelo menos 2 membros." };
		}

		const band: Band = {
			id: makeId("band"),
			floorId: targetFloorId,
			name,
			color,
			...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
			memberIds: [...memberIds],
		};
		ws.bands.push(band);
		ensureBandConnections(ws, band);
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { band } };
	}

	const targetRef = asString(params.target) ?? asString(params.name);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da band é obrigatório." };
	const bandIdx = ws.bands.findIndex((b) => b.id === targetRef || b.name.toLowerCase() === targetRef.toLowerCase());
	if (bandIdx === -1) return { id, ok: false, error: `Band '${targetRef}' não encontrada.` };
	const band = ws.bands[bandIdx]!;

	if (subaction === "add") {
		const memberRef = asString(params.member);
		if (!memberRef) return { id, ok: false, error: "Parâmetro 'member' é obrigatório." };
		const resolved = resolveNode(state, ws, memberRef);
		if (!resolved || resolved.workspace.id !== ws.id) {
			return { id, ok: false, error: `Card '${memberRef}' não encontrado neste workspace.` };
		}
		const existingOtherBand = ws.bands.find(
			(b) => b.id !== band.id && b.memberIds.includes(resolved.node.id),
		);
		if (existingOtherBand) {
			return {
				id,
				ok: false,
				error: `Card '${resolved.node.name}' já pertence à band '${existingOtherBand.name}'.`,
			};
		}
		// Herda conexões externas da band (tudo que já está conectado aos membros da band).
		const currentMemberSet = new Set(band.memberIds);
		const externalPeers = new Set<string>();
		for (const edge of ws.edges) {
			const fromIn = currentMemberSet.has(edge.fromId);
			const toIn = currentMemberSet.has(edge.toId);
			if (fromIn && !toIn) externalPeers.add(edge.toId);
			else if (toIn && !fromIn) externalPeers.add(edge.fromId);
		}
		if (!band.memberIds.includes(resolved.node.id)) {
			band.memberIds.push(resolved.node.id);
		}
		ensureBandConnections(ws, band);
		for (const extId of externalPeers) {
			if (extId !== resolved.node.id) {
				addEdgeIfMissing(ws, resolved.node.id, extId, band.name);
			}
		}
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { band } };
	}

	if (subaction === "remove") {
		const memberRef = asString(params.member);
		if (!memberRef) return { id, ok: false, error: "Parâmetro 'member' é obrigatório." };
		const resolved = resolveNode(state, ws, memberRef);
		const removeId = resolved?.node.id ?? memberRef;
		band.memberIds = band.memberIds.filter((mid) => mid !== removeId);
		let dissolved = false;
		if (band.memberIds.length < 2) {
			ws.bands.splice(bandIdx, 1);
			dissolved = true;
		}
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { dissolved, ...(dissolved ? { dissolvedId: band.id } : { band }) } };
	}

	if (subaction === "dissolve") {
		ws.bands.splice(bandIdx, 1);
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { dissolved: true, dissolvedId: band.id, name: band.name } };
	}

	return { id, ok: false, error: `Subação de band inválida: '${subaction ?? ""}'.` };
}

export async function handleArrange(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	if (params.map) {
		const floorId = asString(params.floorId) ?? ws.activeFloorId;
		const floorNodes = ws.nodes.filter((n) => !n.floorId || n.floorId === floorId);
		return { id, ok: true, data: { map: renderAsciiMap(floorNodes), nodesCount: floorNodes.length } };
	}

	const rawTargetRef = asString(params.target) ?? callerNodeId;
	if (!rawTargetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };
	const targetRef = rawTargetRef.toLowerCase() === "me" && callerNodeId ? callerNodeId : rawTargetRef;

	const kindFilter = asString(params.kind) as CanvasNode["kind"] | undefined;
	const resolved = resolveNode(state, ws, targetRef, kindFilter);
	if (!resolved) return { id, ok: false, error: `Card '${rawTargetRef}' não encontrado.` };

	const node = resolved.node;
	if (node.kind === "note" && node.locked) {
		return { id, ok: false, error: `Nota '${node.name}' está bloqueada e não pode ser modificada.` };
	}
	const newName = asString(params.name);
	if (newName) {
		node.name = newName;
		if (node.kind === "note") node.pinnedName = true;
	}
	if (params.connector) {
		const edge = resolved.workspace.edges.find((e) => e.fromId === node.id || e.toId === node.id);
		if (edge) {
			const peerId = edge.fromId === node.id ? edge.toId : edge.fromId;
			const peer = resolved.workspace.nodes.find((n) => n.id === peerId);
			if (peer) {
				node.x = peer.x + peer.width + ARRANGE_GAP;
				node.y = Math.round(peer.y + (peer.height - node.height) / 2);
			}
		}
	}
	const sizeStr = asString(params.size);
	if (sizeStr) {
		if (sizeStr.toLowerCase() === "default") {
			if (node.kind === "note") {
				node.width = DEFAULT_NOTE_WIDTH;
				node.height = DEFAULT_NOTE_HEIGHT;
			} else if (node.kind === "portal") {
				node.width = DEFAULT_PORTAL_WIDTH;
				node.height = DEFAULT_PORTAL_HEIGHT;
			} else {
				node.width = DEFAULT_NODE_WIDTH;
				node.height = DEFAULT_NODE_HEIGHT;
			}
		} else {
			const full = /^(\d+)x(\d+)$/i.exec(sizeStr);
			const widthOnly = /^(\d+)x$/i.exec(sizeStr);
			const heightOnly = /^x(\d+)$/i.exec(sizeStr);
			if (full) {
				node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(full[1])));
				node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(full[2])));
			} else if (widthOnly) {
				node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(widthOnly[1])));
			} else if (heightOnly) {
				node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(heightOnly[1])));
			} else {
				return { id, ok: false, error: "Formato de --size inválido (use WxH, Wx, xH ou default)." };
			}
		}
	}

	const rightOf = asString(params.rightOf);
	const leftOf = asString(params.leftOf);
	const above = asString(params.above);
	const below = asString(params.below);
	if (rightOf || leftOf || above || below) {
		const rawAnchorRef = rightOf ?? leftOf ?? above ?? below!;
		const anchorRef =
			rawAnchorRef.toLowerCase() === "me" && callerNodeId ? callerNodeId : rawAnchorRef;
		const anchor = resolveNode(state, resolved.workspace, anchorRef);
		if (!anchor) return { id, ok: false, error: `Card de referência '${rawAnchorRef}' não encontrado.` };
		if (rightOf) {
			node.x = anchor.node.x + anchor.node.width + ARRANGE_GAP;
			node.y = anchor.node.y;
		} else if (leftOf) {
			node.x = anchor.node.x - node.width - ARRANGE_GAP;
			node.y = anchor.node.y;
		} else if (above) {
			node.x = anchor.node.x;
			node.y = anchor.node.y - node.height - ARRANGE_GAP;
		} else if (below) {
			node.x = anchor.node.x;
			node.y = anchor.node.y + anchor.node.height + ARRANGE_GAP;
		}
	}

	const atStr = asString(params.at);
	if (atStr) {
		const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(atStr);
		if (!m) return { id, ok: false, error: "Formato de --at inválido (use X,Y)." };
		const dx = Number(m[1]);
		const dy = Number(m[2]);
		const originNode = callerNodeId
			? (resolved.workspace.nodes.find((n) => n.id === callerNodeId) ??
				ws.nodes.find((n) => n.id === callerNodeId))
			: undefined;
		if (originNode) {
			node.x = Math.round(originNode.x + dx);
			node.y = Math.round(originNode.y + dy);
		} else {
			node.x = Math.round(dx);
			node.y = Math.round(dy);
		}
	}

	const x = asNumber(params.x);
	if (x !== undefined) node.x = Math.round(x);
	const y = asNumber(params.y);
	if (y !== undefined) node.y = Math.round(y);
	const width = asNumber(params.width);
	if (width !== undefined) node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Math.round(width)));
	const height = asNumber(params.height);
	if (height !== undefined) node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Math.round(height)));
	const resolvedColor = resolveNamedColor(
		params.accent ?? params.color,
		node.kind === "note" || node.kind === "portal" ? "note" : "default",
	);
	if (typeof resolvedColor === "string") node.accent = resolvedColor;
	if (params.icon !== undefined) node.icon = asString(params.icon);
	if (params.stackName !== undefined) node.stackName = asString(params.stackName);
	const floorId = asString(params.floorId);
	if (floorId && resolved.workspace.floors.some((f) => f.id === floorId)) {
		node.floorId = floorId;
	}
	resolved.workspace.updatedAt = new Date().toISOString();

	await ctx.deps.saveState(state);
	return { id, ok: true, data: { node } };
}
