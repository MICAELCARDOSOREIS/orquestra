/**
 * Handlers IPC de espaços, workspaces e floors (worktrees Git): space, workspace e floor.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type {
	CanvasNode,
	Floor,
	RemoteSpaceConfig,
	Space,
	TerminalNode,
	Workspace,
} from "../../shared/types.ts";
import { assertInsideAllowedRoots } from "../fs-git.ts";
import { sanitizeRemoteSpaceConfig, testRemoteConnection } from "../remote-spaces.ts";
import { createGroundFloor } from "../store.ts";
import {
	addEdgeIfMissing,
	asBoolean,
	asNumber,
	asString,
	isFloorStatusState,
	makeId,
	nextZIndex,
	resolveFloor,
	resolveGroundFloor,
	resolveNamedColor,
	resolveSpace,
	resolveWorkspace,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

export async function handleSpace(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		return { id, ok: true, data: { activeSpaceId: state.activeSpaceId, spaces: state.spaces } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		if (!name) return { id, ok: false, error: "Parâmetro 'name' do space é obrigatório." };
		const resolvedColor = resolveNamedColor(params.color, "default");
		let remote: RemoteSpaceConfig | undefined;
		if (params.remote !== undefined) {
			remote = sanitizeRemoteSpaceConfig(params.remote);
			if (!remote) {
				return { id, ok: false, error: "Configuração remota inválida (verifique tipo, host/container e porta)." };
			}
		}
		const space: Space = {
			id: makeId("space"),
			name,
			color: typeof resolvedColor === "string" ? resolvedColor : "#38bdf8",
			...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
			...(remote ? { remote } : {}),
		};
		state.spaces.push(space);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { space } };
	}

	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do space é obrigatório." };
	const idx = state.spaces.findIndex((s) => s.id === targetRef || s.name.toLowerCase() === targetRef.toLowerCase());
	if (idx === -1) return { id, ok: false, error: `Space '${targetRef}' não encontrado.` };
	const space = state.spaces[idx]!;

	if (subaction === "test") {
		if (!space.remote) {
			return { id, ok: false, error: `O space '${space.name}' é local (sem configuração remota).` };
		}
		const res = await testRemoteConnection(space.remote);
		return {
			id,
			ok: res.ok,
			...(res.message ? { data: { message: res.message, remote: space.remote } } : {}),
			...(res.error ? { error: res.error } : {}),
		};
	}

	if (subaction === "edit") {
		const newName = asString(params.name);
		if (newName) space.name = newName;
		const resolvedColor = resolveNamedColor(params.color, "default");
		if (resolvedColor === null) {
			space.color = "#e879a0";
		} else if (typeof resolvedColor === "string") {
			space.color = resolvedColor;
		}
		if (params.icon !== undefined) space.icon = asString(params.icon);
		if (params.remote !== undefined) {
			if (params.remote === null) {
				space.remote = undefined;
			} else {
				const cleanRemote = sanitizeRemoteSpaceConfig(params.remote);
				if (!cleanRemote) {
					return { id, ok: false, error: "Configuração remota inválida." };
				}
				space.remote = cleanRemote;
			}
		}
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { space } };
	}

	if (subaction === "move") {
		if (idx === 0) {
			return { id, ok: false, error: "O space padrão permanece sempre na primeira posição." };
		}
		const toIndex = asNumber(params.index) ?? asNumber(params.to);
		let targetIndex: number | undefined;
		if (toIndex !== undefined) {
			targetIndex = Math.floor(toIndex);
		} else if (params.direction === "left" || asBoolean(params.left)) {
			targetIndex = idx - 1;
		} else if (params.direction === "right" || asBoolean(params.right)) {
			targetIndex = idx + 1;
		}
		if (targetIndex === undefined) {
			return { id, ok: false, error: "Informe o índice (--to N / <indice>) ou direção (--left / --right)." };
		}
		// O space padrão (índice 0) permanece primeiro; demais ocupam [1 .. length-1].
		if (targetIndex <= 0) {
			return { id, ok: false, error: "O space padrão permanece sempre na primeira posição (use índice >= 1)." };
		}
		state.spaces.splice(idx, 1);
		const clamped = Math.max(1, Math.min(state.spaces.length, targetIndex));
		state.spaces.splice(clamped, 0, space);
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { spaces: state.spaces } };
	}

	if (subaction === "delete") {
		if (idx === 0 || state.spaces.length <= 1) {
			return { id, ok: false, error: "Não é possível remover o space padrão." };
		}
		state.spaces.splice(idx, 1);
		const fallbackId = state.spaces[0]!.id;
		for (const ws of state.workspaces) {
			if (ws.spaceId === space.id) ws.spaceId = fallbackId;
		}
		if (state.activeSpaceId === space.id) state.activeSpaceId = fallbackId;
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: space.id, name: space.name } };
	}

	return { id, ok: false, error: `Subação de space inválida: '${subaction ?? ""}'.` };
}

export async function handleWorkspace(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list") {
		const activePtys = ctx.deps.ptyManager?.listActive() ?? {};
		const workspaces = state.workspaces.map((w) => ({
			id: w.id,
			name: w.name,
			rootDir: w.rootDir,
			spaceId: w.spaceId,
			...(w.groupName ? { groupName: w.groupName } : {}),
			...(w.folderName ? { folderName: w.folderName } : {}),
			pinned: Boolean(w.pinned),
			active: w.id === state.activeWorkspaceId,
			activeFloorId: w.activeFloorId,
			floorsCount: w.floors.length,
			nodesCount: w.nodes.length,
			activePtysCount: Object.values(activePtys).filter((p) => p.workspaceId === w.id).length,
		}));
		return { id, ok: true, data: { activeWorkspaceId: state.activeWorkspaceId, workspaces } };
	}

	if (subaction === "create") {
		const name = asString(params.name);
		const rootDir = asString(params.rootDir) ?? asString(params.dir);
		if (!name || !rootDir) {
			return { id, ok: false, error: "Parâmetros 'name' e '--dir'/'rootDir' são obrigatórios." };
		}
		const resolvedDir = path.resolve(rootDir);
		const dirStat = await fs.stat(resolvedDir).catch(() => null);
		if (!dirStat || !dirStat.isDirectory()) {
			return { id, ok: false, error: `Diretório do workspace não existe: '${resolvedDir}'.` };
		}
		const now = new Date().toISOString();
		const ground = createGroundFloor(resolvedDir);
		const requestedSpace = asString(params.spaceId) ?? asString(params.space);
		const spaceObj = requestedSpace ? resolveSpace(state, requestedSpace) : undefined;
		const spaceId = spaceObj?.id ?? state.activeSpaceId;
		const resolvedColor = resolveNamedColor(params.folderColor ?? params.color, "default");
		const folderColor = typeof resolvedColor === "string" ? resolvedColor : "#e879a0";
		const groupName = asString(params.group);
		const folderName = asString(params.folder);

		const ws: Workspace = {
			id: makeId("ws"),
			spaceId,
			...(groupName ? { groupName } : {}),
			...(folderName ? { folderName } : {}),
			name,
			rootDir: resolvedDir,
			folderColor,
			activeFloorId: ground.id,
			floors: [ground],
			bands: [],
			drawings: [],
			viewport: { x: 160, y: 120, zoom: 1 },
			nodes: [],
			edges: [],
			createdAt: now,
			updatedAt: now,
		};

		const fromSource = asString(params.from);
		if (fromSource) {
			const sourceWs = resolveWorkspace(state, fromSource);
			if (sourceWs) {
				const sourceGround = resolveGroundFloor(sourceWs);
				const sourceNodes = sourceWs.nodes.filter(
					(n) => !n.floorId || !sourceGround || n.floorId === sourceGround.id,
				);
				const idByOld = new Map<string, string>();
				let z = 1;
				for (const item of sourceNodes) {
					const newId = makeId(item.kind === "terminal" ? "term" : item.kind);
					idByOld.set(item.id, newId);
					const clone = structuredClone(item) as CanvasNode;
					clone.id = newId;
					clone.floorId = ground.id;
					clone.zIndex = z++;
					if (clone.kind === "terminal") {
						clone.lastSessionId = undefined;
						clone.cwd = resolvedDir;
					} else if (clone.kind === "files") {
						clone.rootDir = resolvedDir;
					} else if (clone.kind === "portal") {
						clone.partition = `persist:orquestra-portal-${newId}`;
					}
					ws.nodes.push(clone);
				}
				for (const edge of sourceWs.edges) {
					const a = idByOld.get(edge.fromId);
					const b = idByOld.get(edge.toId);
					if (a && b && a !== b) addEdgeIfMissing(ws, a, b, edge.bandName);
				}
			} else {
				const tpl = state.partituras.find(
					(p) => p.id === fromSource || p.name.toLowerCase() === fromSource.toLowerCase(),
				);
				if (!tpl) {
					return { id, ok: false, error: `Workspace ou partitura '${fromSource}' não encontrado.` };
				}
				const idByKey = new Map<string, string>();
				let z = 1;
				for (const item of tpl.nodes) {
					const { templateKey, ...rest } = structuredClone(item);
					const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
					idByKey.set(templateKey, newId);
					const node = { ...rest, id: newId, floorId: ground.id, zIndex: z++ } as CanvasNode;
					if (node.kind === "terminal") {
						node.lastSessionId = undefined;
						node.cwd = resolvedDir;
					} else if (node.kind === "portal") {
						node.partition = `persist:orquestra-portal-${newId}`;
					}
					ws.nodes.push(node);
				}
				for (const edge of tpl.edges) {
					const a = idByKey.get(edge.fromKey);
					const b = idByKey.get(edge.toKey);
					if (a && b && a !== b) addEdgeIfMissing(ws, a, b);
				}
			}
		}

		await ctx.commitMutation((fresh) => {
			fresh.workspaces.push(ws);
			if (asBoolean(params.activate)) {
				fresh.activeWorkspaceId = ws.id;
				fresh.activeSpaceId = spaceId;
			}
		});
		return { id, ok: true, data: { workspace: ws } };
	}

	const targetWs = resolveWorkspace(state, asString(params.target) ?? asString(params.workspaceId), callerNodeId);
	if (!targetWs) return { id, ok: false, error: "Workspace não encontrado." };

	if (subaction === "rename") {
		const name = asString(params.name);
		if (!name) return { id, ok: false, error: "Parâmetro 'name' é obrigatório." };
		targetWs.name = name;
		targetWs.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { workspace: targetWs } };
	}

	if (subaction === "move") {
		if (params.root) {
			targetWs.groupName = undefined;
			targetWs.folderName = undefined;
		}
		if (params.group !== undefined) targetWs.groupName = asString(params.group);
		if (params.folder !== undefined) targetWs.folderName = asString(params.folder);
		const spaceRef = asString(params.spaceId) ?? asString(params.space);
		if (spaceRef) {
			const sp = resolveSpace(state, spaceRef);
			if (!sp) return { id, ok: false, error: `Space '${spaceRef}' não encontrado.` };
			targetWs.spaceId = sp.id;
		}
		if (params.pin) targetWs.pinned = true;
		if (params.unpin) targetWs.pinned = false;
		targetWs.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { workspace: targetWs } };
	}

	if (subaction === "delete") {
		if (state.workspaces.length <= 1) {
			return { id, ok: false, error: "Não é possível remover o único workspace." };
		}
		ctx.deps.ptyManager?.unloadWorkspace(targetWs.id);
		state.workspaces = state.workspaces.filter((w) => w.id !== targetWs.id);
		if (state.activeWorkspaceId === targetWs.id) {
			state.activeWorkspaceId = state.workspaces[0]!.id;
			state.activeSpaceId = state.workspaces[0]!.spaceId;
		}
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: targetWs.id, name: targetWs.name } };
	}

	if (subaction === "unload") {
		const unloadedCount = ctx.deps.ptyManager?.unloadWorkspace(targetWs.id) ?? 0;
		const linuxAppIds = targetWs.nodes
			.filter((n) => n.kind === "portal" && Boolean(n.linuxApp))
			.map((n) => n.id);
		let stoppedLinuxApps = 0;
		if (linuxAppIds.length > 0 && ctx.deps.linuxAppManager) {
			if (ctx.deps.linuxAppManager.stopMany) {
				stoppedLinuxApps = await ctx.deps.linuxAppManager.stopMany(linuxAppIds);
			} else {
				for (const appId of linuxAppIds) {
					const stopped = await ctx.deps.linuxAppManager.stop(appId);
					if (stopped) stoppedLinuxApps++;
				}
			}
		}
		let unloadedPortals = 0;
		for (const node of targetWs.nodes) {
			if (node.kind === "portal" && !node.unloaded) {
				node.unloaded = true;
				unloadedPortals++;
			}
		}
		if (unloadedPortals > 0) {
			await ctx.deps.saveState(state);
		}
		return {
			id,
			ok: true,
			data: {
				workspaceId: targetWs.id,
				name: targetWs.name,
				unloadedCount,
				stoppedLinuxApps,
				unloadedPortals,
			},
		};
	}

	return { id, ok: false, error: `Subação de workspace inválida: '${subaction ?? ""}'.` };
}

export async function handleFloor(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();

	if (subaction === "list" && params.all) {
		const all = state.workspaces.map((w) => ({
			workspaceId: w.id,
			workspaceName: w.name,
			activeFloorId: w.activeFloorId,
			floors: w.floors,
		}));
		return { id, ok: true, data: { workspaces: all } };
	}

	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	if (subaction === "list") {
		return { id, ok: true, data: { workspaceId: ws.id, activeFloorId: ws.activeFloorId, floors: ws.floors } };
	}

	if (subaction === "create") {
		const fromRef = asString(params.fromFloor) ?? asString(params.from);
		const copyGround = Boolean(asBoolean(params.copyGround));
		let sourceFloor: Floor | undefined;
		let fromPath: string | undefined;
		if (fromRef) {
			const maybeFloor = resolveFloor(ws, fromRef);
			if (maybeFloor) {
				sourceFloor = maybeFloor;
			} else {
				const candidatePath = path.resolve(ws.rootDir, fromRef);
				const dirStat = await fs.stat(candidatePath).catch(() => null);
				if (dirStat?.isDirectory()) {
					fromPath = candidatePath;
				} else {
					return { id, ok: false, error: `Floor ou diretório de origem '${fromRef}' não encontrado.` };
				}
			}
		}
		if (copyGround && !sourceFloor) {
			sourceFloor = resolveGroundFloor(ws);
		}

		const rawPr = params.pr ?? params.pullRequest;
		const prRef = asString(rawPr) ?? (asNumber(rawPr) !== undefined ? String(rawPr) : undefined);
		const copyMode = Boolean(asBoolean(params.copyMode) ?? asBoolean(params.copy));
		let res;
		if (prRef) {
			res = await ctx.floorOps.createPr({
				rootDir: fromPath ?? ws.rootDir,
				pr: prRef,
				name: asString(params.name),
				copyMode,
			});
		} else {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' do floor é obrigatório." };
			res = await ctx.floorOps.create({
				rootDir: ws.rootDir,
				name,
				branch: asString(params.branch),
				existingBranch: asBoolean(params.existingBranch),
				noGit: asBoolean(params.noGit),
				copyMode,
				dirPath: asString(params.dirPath),
				...(fromPath ? { fromPath } : {}),
			});
		}
		if (!res.ok || !res.floor) {
			return { id, ok: false, error: res.error ?? "Falha ao criar floor." };
		}
		const createdFloor = res.floor;
		const targetWsId = ws.id;
		const sourceFloorId = sourceFloor?.id;
		const sourceFloorIsGround = Boolean(sourceFloor?.isGround);
		const sourceFloorDir = sourceFloor?.dirPath;
		const partituraRef = asString(params.partitura);

		const meta = await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			if (!freshWs) return null;
			freshWs.floors.push(createdFloor);

			let appliedPartitura: string | undefined;
			let copiedNodesCount: number | undefined;
			if (partituraRef) {
				const tpl = fresh.partituras.find(
					(p) => p.id === partituraRef || p.name.toLowerCase() === partituraRef.toLowerCase(),
				);
				if (tpl) {
					appliedPartitura = tpl.name;
					const idByKey = new Map<string, string>();
					let z = nextZIndex(freshWs.nodes);
					for (const item of tpl.nodes) {
						const { templateKey, ...rest } = structuredClone(item);
						const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
						idByKey.set(templateKey, newId);
						const clone = { ...rest, id: newId, floorId: createdFloor.id, zIndex: z++ } as CanvasNode;
						if (clone.kind === "terminal") {
							clone.lastSessionId = undefined;
							clone.cwd = createdFloor.dirPath;
						} else if (clone.kind === "portal") {
							clone.partition = `persist:orquestra-portal-${newId}`;
						}
						freshWs.nodes.push(clone);
					}
					for (const edgeTpl of tpl.edges) {
						const a = idByKey.get(edgeTpl.fromKey);
						const b = idByKey.get(edgeTpl.toKey);
						if (a && b && a !== b) addEdgeIfMissing(freshWs, a, b);
					}
				}
			} else if (sourceFloorId) {
				const sourceNodes = freshWs.nodes.filter(
					(n) => n.floorId === sourceFloorId || (sourceFloorIsGround && !n.floorId),
				);
				const idByOldId = new Map<string, string>();
				let z = nextZIndex(freshWs.nodes);
				for (const item of sourceNodes) {
					const newId = makeId(item.kind === "terminal" ? "term" : item.kind);
					idByOldId.set(item.id, newId);
					const clone = structuredClone(item) as CanvasNode;
					clone.id = newId;
					clone.floorId = createdFloor.id;
					clone.zIndex = z++;
					if (clone.kind === "terminal") {
						clone.lastSessionId = undefined;
						if (!clone.cwd || clone.cwd === sourceFloorDir) {
							clone.cwd = createdFloor.dirPath;
						}
					} else if (clone.kind === "files") {
						if (!clone.rootDir || clone.rootDir === sourceFloorDir) {
							clone.rootDir = createdFloor.dirPath;
						}
					} else if (clone.kind === "portal") {
						clone.partition = `persist:orquestra-portal-${newId}`;
					}
					freshWs.nodes.push(clone);
				}
				const sourceIdSet = new Set(sourceNodes.map((n) => n.id));
				for (const edge of freshWs.edges) {
					if (!sourceIdSet.has(edge.fromId) || !sourceIdSet.has(edge.toId)) continue;
					const a = idByOldId.get(edge.fromId);
					const b = idByOldId.get(edge.toId);
					if (a && b && a !== b) addEdgeIfMissing(freshWs, a, b, edge.bandName);
				}
				copiedNodesCount = sourceNodes.length;
			}

			if (asBoolean(params.activate)) {
				freshWs.activeFloorId = createdFloor.id;
			}
			freshWs.updatedAt = new Date().toISOString();
			return { appliedPartitura, copiedNodesCount };
		});
		void ctx.deps.floorScripts?.afterCreate(targetWsId, createdFloor.id);

		return {
			id,
			ok: true,
			data: {
				floor: createdFloor,
				message: res.message,
				...(meta?.appliedPartitura ? { appliedPartitura: meta.appliedPartitura } : {}),
				...(sourceFloorId && meta?.copiedNodesCount !== undefined
					? { copiedFromFloor: sourceFloorId, copiedNodesCount: meta.copiedNodesCount }
					: {}),
			},
		};
	}

	const callerNodeForFloor = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
	const floorTargetRef =
		asString(params.floor) ??
		asString(params.target) ??
		(subaction === "status" ? callerNodeForFloor?.floorId : undefined);
	const floor = resolveFloor(ws, floorTargetRef);
	if (!floor) return { id, ok: false, error: "Floor não encontrado." };

	if (subaction === "checks") {
		const checksRes = await ctx.floorOps.checks({ rootDir: ws.rootDir, floor });
		return {
			id,
			ok: checksRes.ok,
			data: checksRes,
			...(checksRes.error ? { error: checksRes.error } : {}),
		};
	}

	if (subaction === "set-dir") {
		const dirPath = asString(params.dirPath);
		if (!dirPath) return { id, ok: false, error: "Parâmetro 'dirPath' é obrigatório." };
		floor.dirPath = await assertInsideAllowedRoots(dirPath, ctx.allowedRoots(state));
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { floor } };
	}

	if (subaction === "unload") {
		const nodeIds = ws.nodes.filter((n) => n.floorId === floor.id && n.kind === "terminal").map((n) => n.id);
		let unloadedCount = 0;
		if (ctx.deps.ptyManager?.killMany) {
			unloadedCount = ctx.deps.ptyManager.killMany(nodeIds);
		} else if (ctx.deps.ptyManager) {
			for (const nid of nodeIds) {
				if (ctx.deps.ptyManager.kill(nid)) unloadedCount++;
			}
		}
		floor.unloaded = true;
		floor.asleepReason = params.keepUnloaded ? "kept_unloaded" : "asleep";
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { floor, unloadedCount } };
	}

	if (subaction === "load") {
		const floorIdToLoad = floor.id;
		const targetWsId = ws.id;
		const terminalIds = ws.nodes
			.filter(
				(n) =>
					n.kind === "terminal" &&
					(n.floorId === floorIdToLoad || (floor.isGround && !n.floorId)),
			)
			.map((n) => n.id);
		await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			const freshFloor = freshWs?.floors.find((f) => f.id === floorIdToLoad);
			if (!freshWs || !freshFloor) return;
			freshFloor.unloaded = false;
			freshFloor.asleepReason = undefined;
			if (asBoolean(params.activate)) freshWs.activeFloorId = freshFloor.id;
			freshWs.updatedAt = new Date().toISOString();
		});
		let startedCount = 0;
		if (ctx.deps.ensurePtyStarted) {
			for (const tid of terminalIds) {
				if (await ctx.deps.ensurePtyStarted(tid)) startedCount++;
			}
		} else if (ctx.deps.ptyManager) {
			const stAfter = await ctx.deps.getState();
			const wsAfter = stAfter.workspaces.find((w) => w.id === targetWsId);
			const floorAfter = wsAfter?.floors.find((f) => f.id === floorIdToLoad);
			if (wsAfter) {
				for (const tid of terminalIds) {
					const term = wsAfter.nodes.find(
						(n): n is TerminalNode => n.id === tid && n.kind === "terminal",
					);
					if (!term) continue;
					const res = ctx.deps.ptyManager.start({
						nodeId: term.id,
						workspaceId: wsAfter.id,
						cwd: term.cwd || floorAfter?.dirPath || wsAfter.rootDir,
						command: term.command,
						cols: 120,
						rows: 36,
					});
					if (res.ok) startedCount++;
				}
			}
		}
		const updatedState = await ctx.deps.getState();
		const updatedWs = updatedState.workspaces.find((w) => w.id === targetWsId);
		const updatedFloor = updatedWs?.floors.find((f) => f.id === floorIdToLoad) ?? floor;
		return {
			id,
			ok: true,
			data: {
				floor: updatedFloor,
				activeFloorId: updatedWs?.activeFloorId ?? ws.activeFloorId,
				startedCount,
			},
		};
	}

	if (subaction === "status") {
		const wantsMutation = Boolean(
			params.clear ||
				params.statusState !== undefined ||
				typeof params.statusText === "string" ||
				typeof params.progress === "string" ||
				asBoolean(params.activate),
		);
		const callerFloorId = callerNodeForFloor?.floorId ?? resolveGroundFloor(ws)?.id;
		if (wantsMutation && callerFloorId && floor.id !== callerFloorId) {
			const isCallerMaestro =
				callerNodeForFloor?.kind === "terminal" && Boolean(callerNodeForFloor.maestro);
			if (!isCallerMaestro) {
				return {
					id,
					ok: false,
					error: "Acesso negado: apenas um terminal em modo Maestro pode alterar o status de outro floor.",
				};
			}
		}

		let mutated = false;
		if (params.clear) {
			floor.statusState = "idle";
			floor.statusText = "";
			floor.progress = undefined;
			mutated = true;
		}
		if (params.statusState !== undefined) {
			if (!isFloorStatusState(params.statusState)) {
				return { id, ok: false, error: "Estado de floor inválido (use idle|working|blocked|review|done)." };
			}
			floor.statusState = params.statusState;
			mutated = true;
		} else if (typeof params.statusText === "string" && params.statusText.trim() && !params.clear) {
			// Padrão Maestri: --state assume 'working' ao postar texto de status.
			floor.statusState = "working";
			mutated = true;
		}
		if (typeof params.statusText === "string") {
			floor.statusText = params.statusText;
			mutated = true;
		}
		if (typeof params.progress === "string") {
			floor.progress = params.progress;
			mutated = true;
		}
		if (asBoolean(params.activate)) {
			ws.activeFloorId = floor.id;
			mutated = true;
		}
		if (mutated) {
			ws.updatedAt = new Date().toISOString();
			await ctx.deps.saveState(state);
			const handledByPrefs = Boolean(ctx.deps.floorNotifyHandledByPreferences?.());
			if (
				!handledByPrefs &&
				(floor.statusState === "blocked" ||
					floor.statusState === "review" ||
					floor.statusState === "done")
			) {
				await ctx.deps.notify?.(
					`Floor ${floor.name}: ${floor.statusState}`,
					floor.statusText || `Status alterado para ${floor.statusState}.`,
				);
			}
		}
		return { id, ok: true, data: { floor, activeFloorId: ws.activeFloorId } };
	}

	const callerNode = callerNodeForFloor;
	const groundFloor = resolveGroundFloor(ws);

	if (subaction === "land") {
		const res = await ctx.floorOps.land({
			rootDir: ws.rootDir,
			floor,
			intoBranch: asString(params.intoBranch),
			deleteBranch: asBoolean(params.deleteBranch),
			keepFloor: asBoolean(params.keepFloor),
			callerFloorId: callerNode?.floorId,
			groundFloorId: groundFloor?.id,
			beforeRemove: async () => ctx.deps.floorScripts?.teardown(ws, floor),
		});
		if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao fazer land do floor." };

		const updatedFloor = res.floor ?? { ...floor, statusState: "done" as const };
		const targetWsId = ws.id;
		const targetFloorId = floor.id;
		const shouldRemoveFloor = Boolean(floor.isWorktree && !params.keepFloor);
		await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			if (!freshWs) return;
			if (shouldRemoveFloor) {
				for (const n of freshWs.nodes) {
					if (n.floorId === targetFloorId) ctx.deps.ptyManager?.kill(n.id);
				}
				const removedNodeIds = new Set(
					freshWs.nodes.filter((n) => n.floorId === targetFloorId).map((n) => n.id),
				);
				freshWs.nodes = freshWs.nodes.filter((n) => !removedNodeIds.has(n.id));
				freshWs.edges = freshWs.edges.filter(
					(e) => !removedNodeIds.has(e.fromId) && !removedNodeIds.has(e.toId),
				);
				freshWs.bands = freshWs.bands.filter((b) => b.floorId !== targetFloorId);
				freshWs.drawings = freshWs.drawings.filter((d) => d.floorId !== targetFloorId);
				freshWs.floors = freshWs.floors.filter((f) => f.id !== targetFloorId);
				if (freshWs.activeFloorId === targetFloorId) {
					freshWs.activeFloorId = resolveGroundFloor(freshWs)?.id ?? freshWs.floors[0]?.id ?? "";
				}
			} else {
				const idx = freshWs.floors.findIndex((f) => f.id === targetFloorId);
				if (idx !== -1) freshWs.floors[idx] = updatedFloor;
			}
			freshWs.updatedAt = new Date().toISOString();
		});
		return { id, ok: true, data: { floor: updatedFloor, message: res.message } };
	}

	if (subaction === "delete") {
		const res = await ctx.floorOps.delete({
			rootDir: ws.rootDir,
			floor,
			keepBranch: asBoolean(params.keepBranch),
			keepFolder: asBoolean(params.keepFolder),
			force: asBoolean(params.force),
			callerFloorId: callerNode?.floorId,
			groundFloorId: groundFloor?.id,
			beforeRemove: async () => ctx.deps.floorScripts?.teardown(ws, floor),
		});
		if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao excluir floor." };

		const targetWsId = ws.id;
		const targetFloorId = floor.id;
		await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			if (!freshWs) return;
			for (const n of freshWs.nodes) {
				if (n.floorId === targetFloorId) ctx.deps.ptyManager?.kill(n.id);
			}
			freshWs.nodes = freshWs.nodes.filter((n) => n.floorId !== targetFloorId);
			const remainingIds = new Set(freshWs.nodes.map((n) => n.id));
			freshWs.edges = freshWs.edges.filter((e) => remainingIds.has(e.fromId) && remainingIds.has(e.toId));
			freshWs.bands = freshWs.bands.filter((b) => b.floorId !== targetFloorId);
			freshWs.drawings = freshWs.drawings.filter((d) => d.floorId !== targetFloorId);
			freshWs.floors = freshWs.floors.filter((f) => f.id !== targetFloorId);
			if (freshWs.activeFloorId === targetFloorId) {
				freshWs.activeFloorId = resolveGroundFloor(freshWs)?.id ?? freshWs.floors[0]?.id ?? "";
			}
			freshWs.updatedAt = new Date().toISOString();
		});
		return { id, ok: true, data: { deletedId: floor.id, name: floor.name, message: res.message } };
	}

	return { id, ok: false, error: `Subação de floor inválida: '${subaction ?? ""}'.` };
}
