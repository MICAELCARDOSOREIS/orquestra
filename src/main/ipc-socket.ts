/**
 * Servidor IPC sobre Unix Domain Socket com protocolo NDJSON (permissão 0600 sem janela TOCTOU).
 *
 * Expõe as ações de orquestração do canvas para o CLI (`bin/orquestra-cli.mjs`)
 * e agentes conectados: list, ask, delegate, task, reply, files, board, restore, check, say, recall, notify, recruit, dismiss,
 * connect, band, arrange, note, portal, space, workspace, floor, routine,
 * partitura, preset, role e debug.
 */

import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { AppState } from "../shared/types.ts";
import { AgentTasks } from "./agent-tasks.ts";
import { AgentTasksFile } from "./agent-tasks-file.ts";
import type { MissedTurn } from "./missed-turns.ts";
import { TeamGuard } from "./team-guard.ts";
import { TeamView } from "./team-view.ts";
import type { TeamSnapshot } from "../shared/agent-tasks.ts";
import {
	createFloorWorktree,
	createPullRequestFloor,
	deleteFloorWorktree,
	getFloorPrChecks,
	landFloorWorktree,
} from "./git-floors.ts";
import { handlePartitura, handlePreset, handleRole, handleRoutine } from "./ipc/handlers-automation.ts";
import { handleBoard } from "./ipc/handlers-board.ts";
import { handleNote } from "./ipc/handlers-note.ts";
import { handleArrange, handleBand, handleConnect, handleDismiss, handleRecruit } from "./ipc/handlers-orchestration.ts";
import { handleLinuxApp, handleNiri, handlePortal } from "./ipc/handlers-portal.ts";
import {
	handleAsk,
	handleCheck,
	handleDebug,
	handleHook,
	handleList,
	handleNotify,
	handleStatus,
	handleRecall,
	handleSay,
} from "./ipc/handlers-terminal.ts";
import { handleDelegate } from "./ipc/handlers-delegate.ts";
import { handleFiles, handleRestore } from "./ipc/handlers-team.ts";
import { handleReply, handleTask } from "./ipc/handlers-task.ts";
import { resumeTask } from "./ipc/task-resume.ts";
import { handleFloor, handleSpace, handleWorkspace } from "./ipc/handlers-workspace.ts";
import {
	ANDROID_PORTAL_VERBS,
	asString,
	findNodeAnywhere,
	getAllowedRoots,
	isPrivilegedAction,
	MAX_LINE_BYTES,
	PORTAL_BRIDGE_VERBS,
} from "./ipc/helpers.ts";
import type {
	FloorOps,
	IpcHandlerContext,
	IpcRequest,
	IpcResponse,
	IpcSocketServerDeps,
} from "./ipc/types.ts";

export { resolveNamedColor } from "./ipc/helpers.ts";
export type { IpcRequest, IpcResponse, IpcSocketServerDeps } from "./ipc/types.ts";

export class IpcSocketServer {
	readonly #deps: IpcSocketServerDeps;
	readonly #floorOps: FloorOps;
	#server: net.Server | null = null;
	readonly #connections = new Set<net.Socket>();
	readonly #tasks: AgentTasks | null;
	readonly #guard: TeamGuard;
	readonly #team: TeamView;
	#queue: Promise<void> = Promise.resolve();

	constructor(deps: IpcSocketServerDeps) {
		this.#deps = deps;
		const { ptyManager } = deps;
		this.#guard = new TeamGuard({
			isRunning: (nodeId) => ptyManager?.isRunning(nodeId) ?? false,
			isWorking: (nodeId) => {
				const state = ptyManager?.listActivity().find((item) => item.nodeId === nodeId)?.state;
				return state === "working" || state === "waiting";
			},
			onChange: () => this.#team.touch(),
		});
		this.#tasks = deps.ptyManager
			? new AgentTasks({
					pty: deps.ptyManager,
					hasDraft: deps.hasDraft,
					turnFiles: deps.turnFiles,
					onFinish: (task) => this.#guard.taskEnded(task.id, task.targetId),
					onReserve: ({ id, targetId, targetName, workspaceId }, { root, paths }) =>
						this.#guard.reserve(id, { id: targetId, name: targetName, workspaceId, root }, paths),
					onChange: () => this.#team.touch(),
					...(deps.tasksFile ? { file: new AgentTasksFile(deps.tasksFile) } : {}),
				})
			: null;
		this.#team = new TeamView(this.#tasks, this.#guard, (snapshot) => deps.onTeamChanged?.(snapshot));
		this.#floorOps = {
			create: deps.floorOps?.create ?? createFloorWorktree,
			land: deps.floorOps?.land ?? landFloorWorktree,
			delete: deps.floorOps?.delete ?? deleteFloorWorktree,
			createPr: deps.floorOps?.createPr ?? createPullRequestFloor,
			checks: deps.floorOps?.checks ?? getFloorPrChecks,
		};
	}

	get socketPath(): string {
		return this.#deps.socketPath;
	}

	/** O terminal fez ou recebeu um pedido ainda em aberto. */
	isEngaged(nodeId: string): boolean {
		return this.#tasks?.isEngaged(nodeId) ?? false;
	}

	/** Turnos que acabaram com o app fechado, em sessões persistentes. */
	replayMissedTurns(missed: readonly MissedTurn[]): void {
		this.#tasks?.replay(missed);
	}

	teamSnapshot(): TeamSnapshot {
		return this.#team.snapshot();
	}

	/** Cancelamento pelo usuário, na Central. */
	cancelTask(taskId: string): boolean {
		return this.#tasks?.cancelByUser(taskId) ?? false;
	}

	/** Retomada pelo usuário; o motivo de uma recusa fica no próprio pedido. */
	resumeTask(taskId: string): Promise<boolean> {
		return resumeTask(this.#makeContext(), taskId).then(
			() => true,
			() => false,
		);
	}

	async #commitMutation<T>(updater: (state: AppState) => T): Promise<T> {
		if (this.#deps.mutateState) {
			let result!: T;
			await this.#deps.mutateState((draft) => {
				result = updater(draft);
			});
			return result;
		}
		const state = await this.#deps.getState();
		const result = updater(state);
		await this.#deps.saveState(state);
		return result;
	}

	async start(): Promise<void> {
		if (this.#server) return;
		const socketPath = this.#deps.socketPath;
		await fs.mkdir(path.dirname(socketPath), { recursive: true, mode: 0o700 });
		await fs.unlink(socketPath).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== "ENOENT") throw err;
		});

		const server = net.createServer((socket) => {
			this.#handleConnection(socket);
		});

		// Não muta process.umask global através de await; aplica chmod 0600 logo ao escutar.
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(socketPath, () => {
				server.off("error", reject);
				resolve();
			});
		});
		await fs.chmod(socketPath, 0o600);

		this.#server = server;
	}

	async close(): Promise<void> {
		const server = this.#server;
		this.#server = null;

		this.#tasks?.close();
		this.#team.close();

		for (const conn of this.#connections) {
			conn.destroy();
		}
		this.#connections.clear();

		if (server) {
			await new Promise<void>((resolve) => {
				server.close(() => resolve());
			});
		}

		await fs.unlink(this.#deps.socketPath).catch(() => {});
	}

	#handleConnection(socket: net.Socket): void {
		this.#connections.add(socket);
		socket.setEncoding("utf8");
		let buffer = "";
		let aborted = false;

		socket.on("close", () => {
			this.#connections.delete(socket);
		});
		socket.on("error", () => {
			this.#connections.delete(socket);
		});

		socket.on("data", (chunk: string) => {
			if (aborted) return;
			buffer += chunk;

			let newlineIdx = buffer.indexOf("\n");
			while (newlineIdx !== -1) {
				const rawLine = buffer.slice(0, newlineIdx);
				buffer = buffer.slice(newlineIdx + 1);
				if (Buffer.byteLength(rawLine, "utf8") > MAX_LINE_BYTES) {
					aborted = true;
					this.#writeResponse(socket, { ok: false, error: "Mensagem excede o limite de 1 MiB." });
					socket.destroy();
					return;
				}
				const line = rawLine.trim();
				if (line) {
					this.#enqueueLine(socket, line);
				}
				newlineIdx = buffer.indexOf("\n");
			}

			if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
				aborted = true;
				this.#writeResponse(socket, { ok: false, error: "Mensagem excede o limite de 1 MiB." });
				socket.destroy();
			}
		});
	}

	#enqueueLine(socket: net.Socket, line: string): void {
		let req: IpcRequest;
		try {
			const parsed: unknown = JSON.parse(line);
			if (!parsed || typeof parsed !== "object" || typeof (parsed as IpcRequest).action !== "string") {
				this.#writeResponse(socket, { ok: false, error: "Requisição IPC inválida: campo 'action' obrigatório." });
				return;
			}
			req = parsed as IpcRequest;
		} catch {
			this.#writeResponse(socket, { ok: false, error: "JSON inválido." });
			return;
		}

		const action = req.action.trim().toLowerCase();
		const subaction = asString(req.subaction)?.toLowerCase() ?? (action.includes(".") || action.includes(":") ? action.split(/[.:]/, 2)[1] : undefined);
		const baseAction = action.includes(".") || action.includes(":") ? action.split(/[.:]/, 2)[0] ?? action : action;
		const isLongRunning =
			(baseAction === "ask" && !req.params?.noWait) ||
			((baseAction === "task" || baseAction === "files") && subaction === "wait") ||
			(baseAction === "portal" &&
				Boolean(subaction && (PORTAL_BRIDGE_VERBS.has(subaction) || ANDROID_PORTAL_VERBS.has(subaction))));

		// Requisições longas (ask síncrono e automação de portal) rodam fora da fila global
		// para evitar deadlock quando o agente alvo chama orquestra list/note/say/ask.
		if (baseAction === "hook" || (isLongRunning && baseAction !== "portal")) {
			// Vale enquanto houver alguém esperando: o hook do agente ou quem chamou `ask`.
			const abort = new AbortController();
			const onClose = () => abort.abort();
			socket.once("close", onClose);
			void this.dispatch(req, abort.signal)
				.catch((err) => ({
					id: req.id,
					ok: false,
					error: err instanceof Error ? err.message : String(err),
				}))
				.then((response) => {
					socket.off("close", onClose);
					this.#writeResponse(socket, response);
				});
			return;
		}
		if (isLongRunning) {
			void this.dispatch(req)
				.then((response) => this.#writeResponse(socket, response))
				.catch((err) => {
					const message = err instanceof Error ? err.message : String(err);
					this.#writeResponse(socket, { id: req.id, ok: false, error: message });
				});
			return;
		}

		this.#queue = this.#queue
			.then(async () => {
				const response = await this.dispatch(req);
				this.#writeResponse(socket, response);
			})
			.catch((err) => {
				const message = err instanceof Error ? err.message : String(err);
				this.#writeResponse(socket, { id: req.id, ok: false, error: message });
			});
	}

	#writeResponse(socket: net.Socket, response: IpcResponse): void {
		if (socket.destroyed || !socket.writable) return;
		socket.write(`${JSON.stringify(response)}\n`);
	}

	#allowedRoots(state: AppState): string[] {
		return getAllowedRoots(state);
	}

	#makeContext(): IpcHandlerContext {
		return {
			deps: this.#deps,
			floorOps: this.#floorOps,
			tasks: this.#tasks,
			guard: this.#guard,
			commitMutation: (updater) => this.#commitMutation(updater),
			allowedRoots: (state) => this.#allowedRoots(state),
		};
	}

	async #checkMaestroGuard(
		action: string,
		subaction: string | undefined,
		callerNodeId: string | undefined,
	): Promise<string | null> {
		if (!isPrivilegedAction(action, subaction)) return null;
		const label = subaction ? `${action} ${subaction}` : action;
		// Fail-closed: ações privilegiadas exigem callerNodeId válido com maestro: true
		if (!callerNodeId) {
			return `Acesso negado: informe um terminal Maestro válido (ORQUESTRA_NODE_ID) para executar '${label}'.`;
		}
		const state = await this.#deps.getState();
		const found = findNodeAnywhere(state, callerNodeId);
		if (!found || found.node.kind !== "terminal") {
			return `Acesso negado: terminal chamador '${callerNodeId}' não encontrado para executar '${label}'.`;
		}
		if (!found.node.maestro) {
			return `Acesso negado: o terminal '${found.node.name}' não está em modo Maestro para executar '${label}'.`;
		}
		return null;
	}

	async dispatch(req: IpcRequest, signal?: AbortSignal): Promise<IpcResponse> {
		const id = req.id;
		const params = req.params ?? {};
		const callerNodeId = asString(req.callerNodeId);

		let action = req.action.trim().toLowerCase();
		let subaction = asString(req.subaction)?.toLowerCase();
		if (!subaction && (action.includes(".") || action.includes(":"))) {
			const [main, sub] = action.split(/[.:]/, 2);
			action = main ?? action;
			subaction = sub;
		}

		try {
			// Valida token efêmero do PTY (impede spoofing de callerNodeId por outro terminal).
			if (callerNodeId && this.#deps.ptyManager?.validateToken) {
				const tokenValid = this.#deps.ptyManager.validateToken(callerNodeId, asString(req.token));
				if (!tokenValid) {
					return {
						id,
						ok: false,
						error: `Acesso negado: token IPC inválido ou ausente para '${callerNodeId}'.`,
					};
				}
			}

			const guardError = await this.#checkMaestroGuard(action, subaction, callerNodeId);
			if (guardError) {
				return { id, ok: false, error: guardError };
			}

			const ctx = this.#makeContext();
			switch (action) {
				case "list":
					return await handleList(ctx, id, params, callerNodeId);
				case "ask":
					return await handleAsk(ctx, id, params, callerNodeId, signal);
				case "delegate":
					return await handleDelegate(ctx, id, params, callerNodeId);
				case "task":
					return await handleTask(ctx, id, subaction, params, callerNodeId, signal);
				case "files":
					return await handleFiles(ctx, id, subaction, params, callerNodeId, signal);
				case "board":
					return await handleBoard(ctx, id, subaction, params, callerNodeId);
				case "restore":
					return await handleRestore(ctx, id, subaction, params, callerNodeId);
				case "reply":
					return handleReply(ctx, id, params, callerNodeId);
				case "check":
					return await handleCheck(ctx, id, params, callerNodeId);
				case "say":
					return await handleSay(ctx, id, params, callerNodeId);
				case "recall":
					return await handleRecall(ctx, id, subaction, params, callerNodeId);
				case "status":
					return handleStatus(ctx, id, params, callerNodeId);
				case "hook":
					return await handleHook(ctx, id, params, callerNodeId, signal);
				case "notify":
					return await handleNotify(ctx, id, params);
				case "recruit":
					return await handleRecruit(ctx, id, params, callerNodeId);
				case "dismiss":
					return await handleDismiss(ctx, id, params, callerNodeId);
				case "connect":
					return await handleConnect(ctx, id, params, callerNodeId);
				case "band":
					return await handleBand(ctx, id, subaction, params, callerNodeId);
				case "arrange":
					return await handleArrange(ctx, id, params, callerNodeId);
				case "note":
					return await handleNote(ctx, id, subaction, params, callerNodeId);
				case "portal":
					return await handlePortal(ctx, id, subaction, params, callerNodeId);
				case "niri":
					return await handleNiri(id, subaction, params);
				case "app":
					return await handleLinuxApp(ctx, id, subaction, params, callerNodeId);
				case "space":
					return await handleSpace(ctx, id, subaction, params);
				case "workspace":
					return await handleWorkspace(ctx, id, subaction, params, callerNodeId);
				case "floor":
					return await handleFloor(ctx, id, subaction, params, callerNodeId);
				case "routine":
					return await handleRoutine(ctx, id, subaction, params, callerNodeId);
				case "partitura":
					return await handlePartitura(ctx, id, subaction, params, callerNodeId);
				case "preset":
					return await handlePreset(ctx, id, subaction, params);
				case "role":
					return await handleRole(ctx, id, subaction, params, callerNodeId);
				case "debug":
					return await handleDebug(ctx, id, callerNodeId);
				default:
					return { id, ok: false, error: `Ação desconhecida: '${req.action}'.` };
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { id, ok: false, error: message };
		}
	}
}
