/** Handlers IPC da convivência na equipe: `files` (reservas), `restore` (pontos de retorno) e hooks. */

import fs from "node:fs";
import { isTaskOpen } from "../../shared/agent-tasks.ts";
import type { AppState, TerminalNode, Workspace } from "../../shared/types.ts";
import { applyRestorePoint, diffRestorePoint, listRestorePoints } from "../restore-points.ts";
import type { TeamGuard, TeamMember } from "../team-guard.ts";
import { asNumber, asString, findNodeAnywhere } from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

const DEFAULT_WAIT_MS = 90_000;

const queues = new WeakMap<TeamGuard, Promise<unknown>>();

/** Uma por vez: ações simultâneas não podem reservar a mesma área nem passar do limite da equipe. */
export function exclusive<T>(guard: TeamGuard, action: () => Promise<T>): Promise<T> {
	const run = (queues.get(guard) ?? Promise.resolve()).then(action);
	queues.set(guard, run.catch(() => {}));
	return run;
}

/** Sem links simbólicos: a mesma pasta aberta por dois caminhos é um projeto só. */
export function nodeRoot(ws: Workspace, node: TerminalNode): string {
	const floor = ws.floors.find((f) => f.id === (node.floorId ?? ws.floors[0]?.id));
	const dir = node.cwd || floor?.dirPath || ws.rootDir;
	try {
		return fs.realpathSync(dir);
	} catch {
		return dir;
	}
}

/** `null` se o terminal não for de uma equipe. */
export function teamMember(ctx: IpcHandlerContext, state: AppState, nodeId: string | undefined): TeamMember | null {
	const found = nodeId ? findNodeAnywhere(state, nodeId) : null;
	if (found?.node.kind !== "terminal") return null;
	const { node, workspace } = found;
	const leaderId = node.leaderId ?? (node.maestro ? node.id : undefined);
	if (!leaderId) return null;
	return {
		id: node.id,
		name: node.name,
		workspaceId: workspace.id,
		root: nodeRoot(workspace, node),
		isLeader: leaderId === node.id,
		teamBusy: Boolean(ctx.tasks?.list(leaderId).some((task) => task.fromId === leaderId && isTaskOpen(task))),
	};
}

export async function handleFiles(
	ctx: IpcHandlerContext,
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
	signal?: AbortSignal,
): Promise<IpcResponse> {
	if (!subaction || subaction === "list") return { id, ok: true, data: { files: ctx.guard.list() } };
	if (subaction !== "wait") {
		return { id, ok: false, error: `Subcomando 'files ${subaction}' desconhecido. Use list ou wait.` };
	}
	const file = asString(params.path);
	const member = teamMember(ctx, await ctx.deps.getState(), callerNodeId);
	if (!member) return { id, ok: false, error: "Execute dentro do terminal de um agente da equipe." };
	if (!file) return { id, ok: false, error: "Informe o arquivo: orquestra files wait <arquivo>." };
	const res = await ctx.guard.waitFile(member, file, asNumber(params.timeoutMs) ?? DEFAULT_WAIT_MS, signal);
	return {
		id,
		ok: true,
		data: {
			...res,
			next: res.free
				? "Leia o arquivo de novo antes de editar."
				: "Ainda ocupado. Espere outra vez ou encerre o turno dizendo o que falta.",
		},
	};
}

export async function handleRestore(
	ctx: IpcHandlerContext,
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const member = teamMember(ctx, await ctx.deps.getState(), callerNodeId);
	if (!member?.isLeader) return { id, ok: false, error: "Execute dentro do terminal do Maestro." };
	if (!subaction || subaction === "list") {
		return { id, ok: true, data: { points: await listRestorePoints(member.root) } };
	}
	const point = asString(params.point);
	if (!point) return { id, ok: false, error: "Informe o ponto de retorno. Veja com: orquestra restore list." };
	if (subaction === "diff") return { id, ok: true, data: { changes: await diffRestorePoint(member.root, point) } };
	if (subaction !== "apply") {
		return { id, ok: false, error: `Subcomando 'restore ${subaction}' desconhecido. Use list, diff ou apply.` };
	}
	if (member.teamBusy) return { id, ok: false, error: "A equipe ainda está trabalhando. Espere os pedidos terminarem ou cancele-os." };
	const { undo, removed } = await applyRestorePoint(member.root, point);
	return { id, ok: true, data: { applied: point, undo, removed, next: `Para desfazer: orquestra restore apply ${undo}` } };
}
