/** Handlers IPC dos pedidos entre terminais: `task` acompanha e `reply` responde. */

import { type AgentTask, isTaskOpen } from "../../shared/agent-tasks.ts";
import { asNumber, asRawString, asString } from "./helpers.ts";
import { resumeTask } from "./task-resume.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

const DEFAULT_WAIT_MS = 60_000;

/** Campos do pedido que interessam a quem chamou `ask`. */
export function taskResult(task: AgentTask): Record<string, unknown> {
	return {
		taskId: task.id,
		state: task.state,
		output: task.output,
		...(task.files.length ? { files: task.files } : {}),
		...(task.detail ? { detail: task.detail } : {}),
	};
}

export const nextStep = (taskId: string, automatic: boolean): string =>
	automatic
		? "O resultado chegará nesta conversa quando o pedido terminar. Não é preciso consultar: siga com outra parte ou encerre o turno."
		: `Acompanhe com: orquestra task wait ${taskId}`;

export async function handleTask(
	ctx: IpcHandlerContext,
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
	signal?: AbortSignal,
): Promise<IpcResponse> {
	const { tasks } = ctx;
	if (!tasks) return { id, ok: false, error: "Gerenciador de PTY indisponível." };
	if (!subaction || subaction === "list") {
		const list = tasks.list(callerNodeId).filter((task) => Boolean(params.all) || isTaskOpen(task) || task.state === "paused");
		return {
			id,
			ok: true,
			data: {
				tasks: list.map(({ output: _output, prompt, ...task }) => ({ ...task, prompt: prompt.slice(0, 200) })),
			},
		};
	}
	const taskId = asString(params.taskId);
	if (!taskId) return { id, ok: false, error: "Informe o identificador do pedido (ex.: p-1a2b3c4d)." };
	const task = tasks.get(taskId);
	if (!task || (callerNodeId && task.fromId !== callerNodeId && task.targetId !== callerNodeId)) {
		return { id, ok: false, error: `Pedido '${taskId}' não encontrado.` };
	}
	switch (subaction) {
		case "show":
			return { id, ok: true, data: task };
		case "wait": {
			if (callerNodeId && task.fromId !== callerNodeId) {
				return { id, ok: false, error: `O pedido '${taskId}' não foi feito por este terminal.` };
			}
			const res = await tasks.wait(taskId, asNumber(params.timeoutMs) ?? DEFAULT_WAIT_MS, signal);
			return { id, ok: true, data: { ...res.task, timedOut: res.timedOut } };
		}
		case "resume": {
			if (task.fromId !== callerNodeId) {
				return { id, ok: false, error: `Só quem fez o pedido '${taskId}' pode retomá-lo.` };
			}
			const resumed = await resumeTask(ctx, taskId);
			return { id, ok: true, data: { ...taskResult(resumed), next: nextStep(taskId, Boolean(callerNodeId)) } };
		}
		case "cancel":
			return { id, ok: true, data: tasks.cancel(taskId, callerNodeId) };
		default:
			return { id, ok: false, error: `Subcomando 'task ${subaction}' desconhecido. Use list, show, wait, resume ou cancel.` };
	}
}

export function handleReply(
	ctx: IpcHandlerContext,
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): IpcResponse {
	const taskId = asString(params.taskId);
	const text = asRawString(params.message);
	if (!callerNodeId) return { id, ok: false, error: "Execute dentro do terminal que recebeu o pedido." };
	if (!ctx.tasks || !taskId || !text?.trim()) {
		return { id, ok: false, error: "Informe o pedido e o resultado: orquestra reply <pedido> \"<resultado>\"." };
	}
	const task = ctx.tasks.reply(taskId, callerNodeId, text);
	return { id, ok: true, data: { taskId: task.id, state: task.state } };
}
