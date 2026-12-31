/** Retoma um pedido que ficou em pausa quando o app fechou. */

import type { AgentTask } from "../../shared/agent-tasks.ts";
import { isAgentCommand } from "../agent-resume.ts";
import { exclusive } from "./handlers-team.ts";
import { startTarget } from "./handlers-terminal.ts";
import { findNodeAnywhere } from "./helpers.ts";
import type { IpcHandlerContext } from "./types.ts";

/** Na mesma fila de `delegate`: os dois conferem e reservam áreas. */
export function resumeTask(ctx: IpcHandlerContext, taskId: string): Promise<AgentTask> {
	return exclusive(ctx.guard, async () => {
		try {
			return await resume(ctx, taskId);
		} catch (err) {
			ctx.tasks?.resumeFailed(taskId, `Não foi possível retomar: ${err instanceof Error ? err.message : String(err)}`);
			throw err;
		}
	});
}

async function resume(ctx: IpcHandlerContext, taskId: string): Promise<AgentTask> {
	const { tasks, guard, deps } = ctx;
	const pty = deps.ptyManager;
	if (!tasks || !pty) throw new Error("Gerenciador de PTY indisponível.");
	const task = tasks.get(taskId);
	if (!task) throw new Error(`Pedido '${taskId}' não encontrado.`);
	if (task.state !== "paused") throw new Error(`O pedido '${taskId}' não está em pausa.`);

	const found = findNodeAnywhere(await deps.getState(), task.targetId);
	if (found?.node.kind !== "terminal") {
		throw new Error(`O card de "${task.targetName}" não existe mais. Cancele este pedido e faça outro a um agente aberto.`);
	}
	const { node, workspace } = found;
	const areas = tasks.areasOf(taskId);
	if (areas) guard.assertFree(areas.paths, areas.root, node.id);

	if (!pty.isRunning(node.id)) {
		const started = await startTarget(ctx, node, workspace);
		if (!started.ok) throw new Error(started.error ?? `Falha ao abrir "${node.name}".`);
	}
	// O card pode ter mudado de programa: num shell, o texto de um pedido viraria comando.
	const isAgent =
		isAgentCommand(node.command) || pty.listActivity().some((item) => item.nodeId === node.id && item.source === "hook");
	if (isAgent !== (tasks.kindOf(taskId) === "agent")) {
		throw new Error(`"${node.name}" ${isAgent ? "agora é um agente" : "não está com um agente aberto"}. Faça o pedido de novo.`);
	}
	return tasks.resume(taskId, { bootSignal: deps.reportsSessionStart?.(node.id) ?? false });
}
