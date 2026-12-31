/** `orquestra delegate`: cria o agente da equipe, se preciso, e entrega o trabalho a ele. */

import path from "node:path";
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH, findFreePosition } from "../../shared/canvas-math.ts";
import type { TerminalNode, Workspace } from "../../shared/types.ts";
import { MAX_TEAM, TEAM_RULES } from "../agent-instructions.ts";
import { learnsAtLaunch } from "../agent-launch.ts";
import { isAgentCommand } from "../agent-resume.ts";
import { handleRecruit } from "./handlers-orchestration.ts";
import { exclusive, nodeRoot } from "./handlers-team.ts";
import { createRestorePoint } from "../restore-points.ts";
import { isTaskOpen } from "../../shared/agent-tasks.ts";
import { askSingleTarget } from "./handlers-terminal.ts";
import { ARRANGE_GAP, asRawString, asString, asStringArray, findNodeAnywhere, resolvePreset } from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

const MAX_RESPONSIBILITY = 2_000;
const MAX_NAME = 60;

export function handleDelegate(...args: Parameters<typeof delegate>): Promise<IpcResponse> {
	return exclusive(args[0].guard, () => delegate(...args));
}

async function delegate(
	ctx: IpcHandlerContext,
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const fail = (error: string): IpcResponse => ({ id, ok: false, error });
	const name = asString(params.name)?.replace(/\s+/g, " ");
	const prompt = asRawString(params.prompt);
	const responsibility = asString(params.responsibility);
	if (!name || !prompt?.trim()) {
		return fail('Informe o agente e o pedido: orquestra delegate "<nome>" "<pedido>" --as "<responsabilidade>".');
	}
	if (name.length > MAX_NAME) return fail(`O nome do agente passa de ${MAX_NAME} caracteres.`);
	if (responsibility && responsibility.length > MAX_RESPONSIBILITY) {
		return fail(`A responsabilidade passa de ${MAX_RESPONSIBILITY} caracteres. Deixe os detalhes no pedido.`);
	}

	const state = await ctx.deps.getState();
	const found = callerNodeId ? findNodeAnywhere(state, callerNodeId) : null;
	if (found?.node.kind !== "terminal") return fail("Execute dentro do terminal do Maestro.");
	const { workspace: ws, node: leader } = found;

	const lower = name.toLowerCase();
	const existing = ws.nodes.find(
		(n): n is TerminalNode => n.kind === "terminal" && n.name.toLowerCase() === lower,
	);
	const root = nodeRoot(ws, leader);
	// Antes de criar o agente: uma divisão inválida não deixa um terminal sem trabalho.
	const areas = ctx.guard.parseAreas(asStringArray(params.files), root, existing?.id);
	let nodeId: string;
	if (existing) {
		if (existing.id === leader.id) return fail("O Maestro não pode delegar a si mesmo.");
		if (!isAgentCommand(existing.command)) return fail(`'${existing.name}' é um terminal comum, não um agente.`);
		nodeId = existing.id;
		if (responsibility && responsibility !== existing.responsibility) {
			await ctx.commitMutation((fresh) => {
				const node = findNodeAnywhere(fresh, nodeId)?.node;
				if (node?.kind === "terminal") node.responsibility = responsibility;
			});
		}
	} else {
		if (!responsibility) return fail(`'${name}' ainda não existe. Informe a responsabilidade com --as.`);
		const team = ws.nodes.filter((n) => n.kind === "terminal" && n.leaderId === leader.id);
		if (team.length >= MAX_TEAM) {
			return fail(`A equipe já tem ${MAX_TEAM} agentes. Delegue a um deles: ${team.map((n) => n.name).join(", ")}.`);
		}
		const presetRef = asString(params.preset);
		const own = resolvePreset(state, leader.preset);
		const preset = presetRef
			? resolvePreset(state, presetRef)
			: own && isAgentCommand(own.command)
				? own
				: resolvePreset(state, "claude");
		if (!preset || !isAgentCommand(preset.command)) {
			return fail(`O preset '${presetRef ?? "claude"}' não abre um agente.`);
		}
		const refusal = ctx.deps.agentMemory?.refusal(preset.command, team.map((n) => n.name));
		if (refusal) return fail(refusal);
		const created = await handleRecruit(
			ctx,
			id,
			{
				name,
				preset: preset.id,
				workspaceId: ws.id,
				floorId: leader.floorId ?? ws.floors[0]?.id,
				...(leader.cwd ? { cwd: leader.cwd } : {}),
				...(leader.account && preset.id === leader.preset ? { account: leader.account } : {}),
				maestro: false,
				...positionBelow(ws, leader),
			},
			leader.id,
			{ responsibility, leaderId: leader.id },
		);
		if (!created.ok) return created;
		nodeId = (created.data as { node: TerminalNode }).node.id;
	}

	// Só no começo de uma rodada: no meio dela, o ponto guardaria trabalho pela metade.
	const teamIdle = !ctx.tasks?.list(leader.id).some((t) => t.team && t.fromId === leader.id && isTaskOpen(t));
	const restorePoint = teamIdle
		? await createRestorePoint(root, `Antes da equipe de ${leader.name}`).then(
				(point) => point?.id ?? "indisponível: a pasta não está no Git",
				(err: unknown) => `indisponível: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`,
			)
		: undefined;

	const fresh = await ctx.deps.getState();
	const freshWs = fresh.workspaces.find((w) => w.id === ws.id);
	if (!freshWs) return fail("Workspace não encontrado.");
	const target = freshWs.nodes.find((n): n is TerminalNode => n.id === nodeId && n.kind === "terminal");
	// Quem não as recebeu ao abrir, ou não foi aberto para esta equipe, precisa delas no pedido.
	const needsRules = !learnsAtLaunch(target?.command ?? "") || target?.leaderId !== leader.id;
	const intro = [
		responsibility ? `Sua responsabilidade: ${responsibility}` : "",
		areas.length ? `Seus arquivos: ${areas.map((a) => path.relative(root, a) || ".").join(", ")}` : "",
		needsRules ? TEAM_RULES : "",
	].filter(Boolean);
	const text = intro.length ? `${intro.join("\n")}\n\n${prompt}` : prompt;
	const { ok, error, ...data } = await askSingleTarget(ctx, fresh, freshWs, nodeId, text, {
		raw: false,
		noWait: true,
		silent: false,
		team: true,
		...(areas.length ? { areas: { root, paths: areas } } : {}),
		callerNodeId: leader.id,
	});
	if (!ok) return fail(error ?? "Não foi possível entregar o pedido.");
	return { id, ok: true, data: { created: !existing, ...data, ...(restorePoint ? { restorePoint } : {}) } };
}

/** A equipe se forma em fila abaixo de quem coordena. */
function positionBelow(ws: Workspace, leader: TerminalNode): { x: number; y: number } {
	const floorId = leader.floorId ?? ws.floors[0]?.id;
	const center = {
		x: leader.x + leader.width / 2,
		y: leader.y + leader.height + ARRANGE_GAP * 2 + DEFAULT_NODE_HEIGHT / 2,
	};
	return findFreePosition(
		ws.nodes.filter((n) => (n.floorId ?? ws.floors[0]?.id) === floorId),
		DEFAULT_NODE_WIDTH,
		DEFAULT_NODE_HEIGHT,
		{ x: -center.x, y: -center.y, zoom: 1 },
		0,
		0,
	);
}
