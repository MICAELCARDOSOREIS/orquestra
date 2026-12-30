/**
 * Handlers IPC de automação e templates: routine, partitura, preset e role.
 */

import type {
	AgentRole,
	CanvasEdge,
	CanvasNode,
	Partitura,
	Routine,
	TerminalNode,
	TerminalPreset,
} from "../../shared/types.ts";
import { computeNextFireAt } from "../routines.ts";
import {
	addEdgeIfMissing,
	asBoolean,
	asNumber,
	asRawString,
	asString,
	findNodeAnywhere,
	makeId,
	nextZIndex,
	parseSchedule,
	parseToggleBoolean,
	resolveFloor,
	resolveNamedColor,
	resolveNode,
	resolveRole,
	resolveWorkspace,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

export async function handleRoutine(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		const wsFilter = asString(params.workspaceId);
		const routines = wsFilter
			? state.routines.filter((r) => r.workspaceId === wsFilter)
			: state.routines;
		return { id, ok: true, data: { routines } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		const command = asString(params.command);
		const schedule = parseSchedule(params.schedule);
		if (!name || !command || !schedule) {
			return {
				id,
				ok: false,
				error: "Parâmetros 'name', 'command' e 'schedule' válidos são obrigatórios (mínimo de 10s para --every).",
			};
		}
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const reminder = Boolean(asBoolean(params.reminder));
		const explicitTargetRef = asString(params.terminal) ?? asString(params.targetNodeId);
		let resolvedTargetId: string | undefined;
		if (explicitTargetRef) {
			const found = resolveNode(state, ws, explicitTargetRef, "terminal");
			if (!found) {
				return { id, ok: false, error: `Terminal alvo '${explicitTargetRef}' não encontrado.` };
			}
			resolvedTargetId = found.node.id;
		} else if (!reminder && callerNodeId && ws.nodes.some((n) => n.id === callerNodeId && n.kind === "terminal")) {
			resolvedTargetId = callerNodeId;
		}

		const enabled = asBoolean(params.enabled) ?? true;
		const nextFire = enabled ? computeNextFireAt(schedule, new Date()) : null;
		const customId = asString(params.id);
		const maxRuns = asNumber(params.count) ?? asNumber(params.maxRuns);
		const notify =
			params.noNotify !== undefined
				? !Boolean(params.noNotify)
				: params.notify !== undefined
					? Boolean(params.notify)
					: true;

		const routine: Routine = {
			id: customId ?? makeId("routine"),
			workspaceId: ws.id,
			name,
			command,
			schedule,
			targetNodeId: resolvedTargetId,
			...(reminder ? { reminder: true } : {}),
			preRun: asString(params.preRun),
			skipIfBusy: asBoolean(params.skipIfBusy) ?? true,
			notify,
			enabled,
			runsCount: 0,
			...(maxRuns !== undefined && maxRuns > 0 ? { maxRuns: Math.floor(maxRuns) } : {}),
			until: asString(params.until),
			nextFireAt: nextFire?.toISOString(),
		};
		state.routines.push(routine);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { routine } };
	}

	const targetRef = asString(params.target) ?? asString(params.id);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da rotina é obrigatório." };
	const lower = targetRef.toLowerCase();
	const idx = state.routines.findIndex(
		(r) => r.id === targetRef || r.name.toLowerCase() === lower,
	);
	if (idx === -1) return { id, ok: false, error: `Rotina '${targetRef}' não encontrada.` };
	const routine = state.routines[idx]!;

	if (subaction === "show") {
		return { id, ok: true, data: { routine } };
	}

	if (subaction === "edit") {
		const updated: Routine = { ...routine };
		const newName = asString(params.name);
		if (newName) updated.name = newName;
		const newCmd = asString(params.command);
		if (newCmd) updated.command = newCmd;
		if (params.schedule !== undefined) {
			const sched = parseSchedule(params.schedule);
			if (!sched) return { id, ok: false, error: "Agenda inválida (mínimo de 10s para --every)." };
			updated.schedule = sched;
			updated.nextFireAt = updated.enabled ? computeNextFireAt(sched, new Date())?.toISOString() : undefined;
		}
		if (params.until !== undefined) updated.until = asString(params.until);
		if (params.preRun !== undefined) updated.preRun = asString(params.preRun);
		const nextTargetRef = asString(params.terminal) ?? asString(params.targetNodeId);
		if (nextTargetRef !== undefined) {
			const ws = state.workspaces.find((w) => w.id === updated.workspaceId);
			const found = ws ? resolveNode(state, ws, nextTargetRef, "terminal") : null;
			if (!found) {
				return { id, ok: false, error: `Terminal alvo '${nextTargetRef}' não encontrado.` };
			}
			updated.targetNodeId = found.node.id;
		}
		const nextCount = asNumber(params.count) ?? asNumber(params.maxRuns);
		if (nextCount !== undefined) updated.maxRuns = nextCount > 0 ? Math.floor(nextCount) : undefined;
		if (params.skipIfBusy !== undefined) updated.skipIfBusy = Boolean(params.skipIfBusy);
		if (params.noNotify !== undefined) updated.notify = !Boolean(params.noNotify);
		else if (params.notify !== undefined) updated.notify = Boolean(params.notify);
		if (params.reminder !== undefined) updated.reminder = Boolean(params.reminder);
		state.routines[idx] = updated;
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { routine: updated } };
	}

	if (subaction === "enable") {
		const nextFire = computeNextFireAt(routine.schedule, new Date());
		state.routines[idx] = {
			...routine,
			enabled: true,
			nextFireAt: nextFire?.toISOString(),
		};
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { routine: state.routines[idx] } };
	}

	if (subaction === "disable") {
		state.routines[idx] = {
			...routine,
			enabled: false,
			nextFireAt: undefined,
		};
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { routine: state.routines[idx] } };
	}

	if (subaction === "run") {
		if (!ctx.deps.routineScheduler) {
			return { id, ok: false, error: "Agendador de rotinas indisponível." };
		}
		const result = await ctx.deps.routineScheduler.runNow(routine.id);
		if (!result.ok) {
			return { id, ok: false, error: result.error ?? "Falha ao executar rotina.", data: result };
		}
		return { id, ok: true, data: result };
	}

	if (subaction === "delete") {
		state.routines.splice(idx, 1);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: routine.id, name: routine.name } };
	}

	return { id, ok: false, error: `Subação de rotina inválida: '${subaction ?? ""}'.` };
}

export async function handlePartitura(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		const scopeFilter = asString(params.scope);
		const wsFilter = asString(params.workspaceId);
		const partituras = state.partituras.filter((p) => {
			if (scopeFilter && p.scope !== scopeFilter) return false;
			if (wsFilter && p.scope === "workspace" && p.workspaceId !== wsFilter) return false;
			return true;
		});
		return { id, ok: true, data: { partituras } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		if (!name) return { id, ok: false, error: "Parâmetro 'name' da partitura é obrigatório." };
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const rawScope = asString(params.scope)?.toLowerCase();
		const scope = rawScope === "workspace" || rawScope === "current" ? "workspace" : "global";
		const floorId = asString(params.floorId) ?? ws.activeFloorId;
		const withoutMe = Boolean(params.withoutMe);
		const includeCommands = parseToggleBoolean(params.commands) ?? true;
		const includeNoteText = parseToggleBoolean(params.noteText) ?? true;
		const callerIsMaestro = Boolean(
			callerNodeId &&
				findNodeAnywhere(state, callerNodeId)?.node.kind === "terminal" &&
				(findNodeAnywhere(state, callerNodeId)!.node as TerminalNode).maestro,
		);

		let templateNodes: Partitura["nodes"];
		let templateEdges: Partitura["edges"];

		if (Array.isArray(params.nodes)) {
			templateNodes = (params.nodes as Partitura["nodes"]).map((item) => {
				const copy = structuredClone(item) as unknown as Record<string, unknown>;
				if (copy.kind === "terminal") {
					// Nunca aceitar escalação de maestro:true a partir de payload arbitrário em params.nodes.
					delete copy.maestro;
					delete copy.lastSessionId;
				}
				return copy as unknown as Partitura["nodes"][number];
			});
			templateEdges = Array.isArray(params.edges) ? (params.edges as Partitura["edges"]) : [];
		} else {
			const floorNodes = ws.nodes.filter(
				(n) => (!n.floorId || n.floorId === floorId) && (!withoutMe || n.id !== callerNodeId),
			);
			const keyById = new Map<string, string>();
			templateNodes = floorNodes.map((n, idx) => {
				const key = `k${idx + 1}`;
				keyById.set(n.id, key);
				const { id: _oldId, floorId: _oldFloor, ...rest } = structuredClone(n);
				if (rest.kind === "terminal") {
					rest.lastSessionId = undefined;
					if (!includeCommands) rest.command = "";
					if (!callerIsMaestro) rest.maestro = false;
					return { ...rest, templateKey: key };
				}
				if (rest.kind === "note" && !includeNoteText) {
					return { ...rest, content: "", templateKey: key };
				}
				return { ...rest, templateKey: key };
			});
			templateEdges = ws.edges
				.filter((e) => keyById.has(e.fromId) && keyById.has(e.toId))
				.map((e) => ({
					fromKey: keyById.get(e.fromId)!,
					toKey: keyById.get(e.toId)!,
				}));
		}

		const resolvedColor = resolveNamedColor(params.color, "default");
		const partitura: Partitura = {
			id: makeId("part"),
			name,
			description: asString(params.description) ?? "",
			...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
			...(typeof resolvedColor === "string" ? { color: resolvedColor } : {}),
			scope,
			...(scope === "workspace" ? { workspaceId: ws.id } : {}),
			nodes: templateNodes,
			edges: templateEdges,
			createdAt: new Date().toISOString(),
		};

		state.partituras.push(partitura);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { partitura } };
	}

	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da partitura é obrigatório." };
	const lower = targetRef.toLowerCase();
	const idx = state.partituras.findIndex(
		(p) => p.id === targetRef || p.name.toLowerCase() === lower,
	);
	if (idx === -1) return { id, ok: false, error: `Partitura '${targetRef}' não encontrada.` };
	const partitura = state.partituras[idx]!;

	if (subaction === "update") {
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (asString(params.name)) partitura.name = asString(params.name)!;
		if (params.description !== undefined) partitura.description = asString(params.description) ?? "";
		if (params.icon !== undefined) partitura.icon = asString(params.icon);
		const resolvedColor = resolveNamedColor(params.color, "default");
		if (typeof resolvedColor === "string") partitura.color = resolvedColor;
		const rawScope = asString(params.scope)?.toLowerCase();
		if (rawScope === "workspace" || rawScope === "current") {
			partitura.scope = "workspace";
			if (ws) partitura.workspaceId = ws.id;
		} else if (rawScope === "global") {
			partitura.scope = "global";
			partitura.workspaceId = undefined;
		}
		if (ws && params.snapshot) {
			const floorId = asString(params.floorId) ?? ws.activeFloorId;
			const withoutMe = Boolean(params.withoutMe);
			const floorNodes = ws.nodes.filter(
				(n) => (!n.floorId || n.floorId === floorId) && (!withoutMe || n.id !== callerNodeId),
			);
			const keyById = new Map<string, string>();
			partitura.nodes = floorNodes.map((n, i) => {
				const key = `k${i + 1}`;
				keyById.set(n.id, key);
				const { id: _oldId, floorId: _oldFloor, ...rest } = structuredClone(n);
				if (rest.kind === "terminal") rest.lastSessionId = undefined;
				return { ...rest, templateKey: key };
			});
			partitura.edges = ws.edges
				.filter((e) => keyById.has(e.fromId) && keyById.has(e.toId))
				.map((e) => ({ fromKey: keyById.get(e.fromId)!, toKey: keyById.get(e.toId)! }));
		}
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { partitura } };
	}

	if (subaction === "insert") {
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };
		const floor = resolveFloor(ws, asString(params.floorId));
		const targetFloorId = floor?.id ?? ws.activeFloorId;
		const targetFloorDir = floor?.dirPath ?? ws.rootDir;
		const offsetX = Math.round(asNumber(params.offsetX) ?? 40);
		const offsetY = Math.round(asNumber(params.offsetY) ?? 40);

		let z = nextZIndex(ws.nodes);
		const idByKey = new Map<string, string>();
		const createdNodes: CanvasNode[] = [];

		for (const tpl of partitura.nodes) {
			const { templateKey, ...rest } = structuredClone(tpl);
			const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
			idByKey.set(templateKey, newId);
			const materialized = {
				...rest,
				id: newId,
				floorId: targetFloorId,
				x: rest.x + offsetX,
				y: rest.y + offsetY,
				zIndex: z++,
			} as CanvasNode;
			if (materialized.kind === "terminal") {
				materialized.lastSessionId = undefined;
				materialized.cwd = targetFloorDir;
			} else if (materialized.kind === "portal") {
				materialized.partition = `persist:orquestra-portal-${newId}`;
			}
			ws.nodes.push(materialized);
			createdNodes.push(materialized);
		}

		const createdEdges: CanvasEdge[] = [];
		for (const edgeTpl of partitura.edges) {
			const fromId = idByKey.get(edgeTpl.fromKey);
			const toId = idByKey.get(edgeTpl.toKey);
			if (fromId && toId && fromId !== toId) {
				createdEdges.push(addEdgeIfMissing(ws, fromId, toId));
			}
		}

		// Auto-conectar caller Maestro aos terminais inseridos
		const callerNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
		if (callerNode?.kind === "terminal" && callerNode.maestro) {
			for (const node of createdNodes) {
				if (node.kind === "terminal") {
					createdEdges.push(addEdgeIfMissing(ws, callerNode.id, node.id));
				}
			}
		}

		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { partituraId: partitura.id, createdNodes, createdEdges } };
	}

	if (subaction === "delete") {
		state.partituras.splice(idx, 1);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: partitura.id, name: partitura.name } };
	}

	return { id, ok: false, error: `Subação de partitura inválida: '${subaction ?? ""}'.` };
}

export async function handlePreset(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		return { id, ok: true, data: { presets: state.presets } };
	}

	if (subaction === "create") {
		const presetId = asString(params.id) ?? asString(params.name);
		const label = asString(params.label) ?? asString(params.name) ?? presetId;
		if (!presetId || !label) {
			return { id, ok: false, error: "Parâmetro 'id'/'name' do preset é obrigatório." };
		}
		if (state.presets.some((p) => p.id === presetId)) {
			return { id, ok: false, error: `Preset '${presetId}' já existe.` };
		}
		const resolvedColor = resolveNamedColor(params.accent ?? params.color, "default");
		const maestroToggle = parseToggleBoolean(params.maestro);
		const chatToggle = parseToggleBoolean(params.chat);
		const quickStartToggle = parseToggleBoolean(params.quickStart);
		const preset: TerminalPreset = {
			id: presetId,
			label,
			command: asRawString(params.command) ?? "",
			accent: typeof resolvedColor === "string" ? resolvedColor : "#60a5fa",
			description: asString(params.description) ?? "",
			...(maestroToggle !== undefined ? { maestro: maestroToggle } : {}),
			...(chatToggle !== undefined ? { chat: chatToggle } : {}),
			...(quickStartToggle !== undefined ? { quickStart: quickStartToggle } : {}),
			...(asString(params.account) ? { account: asString(params.account) } : {}),
		};
		state.presets.push(preset);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { preset } };
	}

	const targetRef = asString(params.target) ?? asString(params.id);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do preset é obrigatório." };
	const idx = state.presets.findIndex(
		(p) => p.id === targetRef || p.label.toLowerCase() === targetRef.toLowerCase(),
	);
	if (idx === -1) return { id, ok: false, error: `Preset '${targetRef}' não encontrado.` };
	const existing = state.presets[idx]!;

	if (subaction === "show") {
		return { id, ok: true, data: { preset: existing } };
	}

	if (subaction === "set") {
		const resolvedColor = resolveNamedColor(params.accent ?? params.color, "default");
		const maestroToggle = parseToggleBoolean(params.maestro);
		const chatToggle = parseToggleBoolean(params.chat);
		const quickStartToggle = parseToggleBoolean(params.quickStart);
		const updated: TerminalPreset = {
			...existing,
			label: asString(params.name) ?? asString(params.label) ?? existing.label,
			command: params.command !== undefined ? (asRawString(params.command) ?? "") : existing.command,
			accent: typeof resolvedColor === "string" ? resolvedColor : existing.accent,
			description: params.description !== undefined ? (asString(params.description) ?? "") : existing.description,
			...(maestroToggle !== undefined ? { maestro: maestroToggle } : {}),
			...(chatToggle !== undefined ? { chat: chatToggle } : {}),
			...(quickStartToggle !== undefined ? { quickStart: quickStartToggle } : {}),
			...(params.account !== undefined ? { account: asString(params.account) } : {}),
		};
		state.presets[idx] = updated;
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { preset: updated } };
	}

	if (subaction === "delete") {
		state.presets.splice(idx, 1);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: existing.id } };
	}

	return { id, ok: false, error: `Subação de preset inválida: '${subaction ?? ""}'.` };
}

export async function handleRole(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		return { id, ok: true, data: { roles: state.roles } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		const prompt = asRawString(params.prompt) ?? "";
		if (!name) return { id, ok: false, error: "Parâmetro 'name' do papel é obrigatório." };
		const rawScope = asString(params.scope)?.toLowerCase();
		const scope = rawScope === "workspace" || rawScope === "current" ? "workspace" : "global";
		const ws = scope === "workspace" ? resolveWorkspace(state, asString(params.workspaceId), callerNodeId) : undefined;
		const role: AgentRole = {
			id: asString(params.id) ?? makeId("role"),
			name,
			prompt,
			scope,
			...(scope === "workspace" && ws ? { workspaceId: ws.id } : {}),
		};
		state.roles.push(role);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { role } };
	}

	// Suporta `role assign <targetNode> <role|--none>` (padrão Maestri) e fallback legado `{ target: role, node: node }`.
	if (subaction === "assign") {
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const isMaestriStyle =
			params.targetNode !== undefined || params.role !== undefined || Boolean(params.none);
		const rawNodeRef = isMaestriStyle
			? (asString(params.targetNode) ?? asString(params.target) ?? "me")
			: (asString(params.node) ?? "me");
		const nodeRef = rawNodeRef.toLowerCase() === "me" ? callerNodeId : rawNodeRef;
		if (!nodeRef) return { id, ok: false, error: "Terminal alvo não informado." };

		const resolved = resolveNode(state, ws, nodeRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { id, ok: false, error: `Terminal '${nodeRef}' não encontrado.` };
		}

		if (params.none) {
			const targetWsId = resolved.workspace.id;
			const targetNodeId = resolved.node.id;
			const updatedNode = await ctx.commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				const freshNode = freshWs?.nodes.find(
					(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
				);
				if (!freshWs || !freshNode) return null;
				freshNode.roleId = undefined;
				freshWs.updatedAt = new Date().toISOString();
				return structuredClone(freshNode);
			});
			return { id, ok: true, data: { node: updatedNode, role: null, cleared: true } };
		}

		const roleRef = isMaestriStyle ? asString(params.role) : asString(params.target);
		if (!roleRef) return { id, ok: false, error: "Parâmetro 'role' (ou '--none') é obrigatório." };
		const role = resolveRole(state, roleRef);
		if (!role) return { id, ok: false, error: `Papel '${roleRef}' não encontrado.` };

		let syncedPath: string | undefined;
		if (ctx.deps.syncRoleFiles) {
			const floor = resolved.workspace.floors.find((f) => f.id === resolved.node.floorId);
			syncedPath = await ctx.deps.syncRoleFiles(
				resolved.node.cwd || floor?.dirPath || resolved.workspace.rootDir,
				role,
			);
		}
		const targetWsId = resolved.workspace.id;
		const targetNodeId = resolved.node.id;
		const updatedNode = await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			const freshNode = freshWs?.nodes.find(
				(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
			);
			if (!freshWs || !freshNode) return null;
			freshNode.roleId = role.id;
			freshWs.updatedAt = new Date().toISOString();
			return structuredClone(freshNode);
		});
		return { id, ok: true, data: { node: updatedNode, role, ...(syncedPath ? { syncedPath } : {}) } };
	}

	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do papel é obrigatório." };
	const idx = state.roles.findIndex(
		(r) => r.id === targetRef || r.name.toLowerCase() === targetRef.toLowerCase(),
	);
	if (idx === -1) return { id, ok: false, error: `Papel '${targetRef}' não encontrado.` };
	const role = state.roles[idx]!;

	if (subaction === "show") {
		return { id, ok: true, data: { role } };
	}

	if (subaction === "write") {
		const prompt = asRawString(params.prompt) ?? asRawString(params.content);
		if (prompt === undefined) return { id, ok: false, error: "Parâmetro 'prompt' é obrigatório." };
		role.prompt = prompt;
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { role } };
	}

	if (subaction === "edit") {
		if (asString(params.name)) role.name = asString(params.name)!;
		const oldText = asRawString(params.oldText);
		const newText = asRawString(params.newText);
		if (oldText && newText !== undefined) {
			if (!role.prompt.includes(oldText)) {
				return { id, ok: false, error: "Trecho antigo não encontrado no papel." };
			}
			role.prompt = role.prompt.replace(oldText, newText);
		} else if (params.prompt !== undefined) {
			role.prompt = asRawString(params.prompt) ?? "";
		}
		const rawScope = asString(params.scope)?.toLowerCase();
		if (rawScope === "workspace" || rawScope === "current") {
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (ws) {
				role.scope = "workspace";
				role.workspaceId = ws.id;
			}
		} else if (rawScope === "global") {
			role.scope = "global";
			role.workspaceId = undefined;
		}
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { role } };
	}

	if (subaction === "delete") {
		const usersCount = state.workspaces.reduce(
			(acc, ws) =>
				acc + ws.nodes.filter((n) => n.kind === "terminal" && n.roleId === role.id).length,
			0,
		);
		if (usersCount > 0 && !params.force) {
			return {
				id,
				ok: false,
				error: `Papel '${role.name}' está em uso por ${usersCount} terminal(is). Use --force para desatribuir e excluir.`,
			};
		}
		state.roles.splice(idx, 1);
		for (const ws of state.workspaces) {
			for (const n of ws.nodes) {
				if (n.kind === "terminal" && n.roleId === role.id) {
					n.roleId = undefined;
				}
			}
		}
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: role.id, name: role.name } };
	}

	return { id, ok: false, error: `Subação de papel inválida: '${subaction ?? ""}'.` };
}
