/**
 * Central de agentes no processo principal: recebe os avisos dos agentes, publica o estado para a
 * interface e leva de volta as respostas do usuário.
 */

import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import {
	type AgentActivity,
	type AgentDecision,
	type AgentKind,
	type AgentState,
	type AgentUsage,
	AGENT_STATE_LABELS,
} from "../shared/agent-activity.ts";
import path from "node:path";
import { changesFromTool } from "./agent-changes.ts";
import { AgentHistory } from "./agent-history.ts";
import type { AgentIntegrations } from "./agent-integrations.ts";
import { AgentRequests, toolKey } from "./agent-requests.ts";
import { agentOfCommand, isSafeSessionId, resumeCommand } from "./agent-resume.ts";
import type { PtyManager } from "./pty-manager.ts";

type Json = Record<string, unknown>;

const SUBMIT_DELAY_MS = 150;
const MAX_REPLY_CHARS = 20_000;
const MAX_FEEDBACK_CHARS = 5_000;
const AGENT_PROCESS_RE = /^(claude|codex|opencode|agy)/i;

/** O que se sabe da conversa aberta em um terminal. */
interface Conversation {
	/** Sessão do último pedido. */
	id: string;
	/** Já tem mensagens e pertence ao agente que o card abre: pode ser retomada. */
	resumable: boolean;
	/** Tarefas em segundo plano ou agendadas, que morreriam com o processo. */
	background: boolean;
	/** Texto digitado e ainda não enviado. */
	draft: boolean;
	/** Estimativa de caracteres digitados e não enviados; apagar tudo volta a zero. */
	typed: number;
	/** Processos que já existiam no primeiro pedido, como servidores MCP. */
	baseline: Set<number> | null;
	leftAt: number;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

export interface AgentHubDeps {
	pty: Pick<
		PtyManager,
		| "listActivity"
		| "listProcesses"
		| "setAgentSignal"
		| "markAgentSeen"
		| "searchOutput"
		| "stop"
		| "write"
	>;
	historyFile: string | null;
	integrations: AgentIntegrations;
	readUsage?: () => Promise<AgentUsage[]>;
	describeNode: (workspaceId: string, nodeId: string) => {
		name: string;
		cwd: string;
		/** Vazio se o card não existir mais ou rodar em outra máquina. */
		command: string;
	};
	/** Guarda a conversa do card para retomá-la depois. */
	saveSession: (workspaceId: string, nodeId: string, sessionId: string) => void;
	send: (channel: string, payload: unknown) => void;
	notify: (kind: "questions" | "turns", text: string) => void;
	/** Participa de um pedido entre agentes ainda em aberto. */
	isEngaged?: (nodeId: string) => boolean;
}

export class AgentHub {
	readonly #deps: AgentHubDeps;
	readonly #requests = new AgentRequests(() => this.publish());
	readonly history: AgentHistory;
	readonly #conversations = new Map<string, Conversation>();
	/** Agentes em repouso, com o estado que tinham ao parar. */
	readonly #sleeping = new Map<string, AgentActivity>();
	#sleepAfterMs = 0;
	#last: AgentActivity[] = [];
	#focused: string | null = null;

	constructor(deps: AgentHubDeps) {
		this.#deps = deps;
		this.history = new AgentHistory(deps.historyFile);
	}

	activity(): AgentActivity[] {
		const running = this.#deps.pty.listActivity().map((item): AgentActivity => {
			const request = this.#requests.current(item.nodeId);
			return request ? { ...item, state: "waiting", request } : item;
		});
		return [...running, ...this.#sleeping.values()];
	}

	/** Só envia à interface quando algo mudou. */
	publish(): void {
		const next = this.activity();
		const previous = new Map(this.#last.map((item) => [item.nodeId, item]));
		const same =
			next.length === this.#last.length &&
			next.every((item) => {
				const prev = previous.get(item.nodeId);
				return (
					prev?.state === item.state &&
					prev.source === item.source &&
					prev.sleeping === item.sleeping &&
					prev.request?.id === item.request?.id
				);
			});
		if (same) return;
		this.#last = next;
		// Card fechado ou andar descarregado: nem sempre há aviso de encerramento do terminal.
		const open = new Set(next.map((item) => item.nodeId));
		for (const nodeId of previous.keys()) if (!open.has(nodeId)) this.terminalClosed(nodeId);
		for (const item of next) {
			if (item.state !== "waiting" && item.state !== "done") continue;
			if (previous.get(item.nodeId)?.state === item.state) continue;
			const { name } = this.#deps.describeNode(item.workspaceId, item.nodeId);
			this.#deps.notify(
				item.state === "waiting" ? "questions" : "turns",
				`${name}: ${AGENT_STATE_LABELS[item.state].toLowerCase()}.`,
			);
		}
		this.#deps.send("agents:activity-changed", next);
	}

	/**
	 * Aviso de um agente. Em pedidos de permissão, só responde quando o usuário decide
	 * ou quando o pedido é resolvido no terminal (`null`).
	 */
	async handleHook(
		nodeId: string,
		agent: AgentKind,
		event: Json,
		signal?: AbortSignal,
	): Promise<Json | null> {
		const { pty } = this.#deps;
		const current = pty.listActivity().find((item) => item.nodeId === nodeId);
		if (!current) return null;
		const ref = str(event.prompt_id) || str(event.turn_id);
		const input = rec(event.tool_input);
		const set = (state: AgentState) => {
			pty.setAgentSignal(nodeId, state);
			this.publish();
		};
		const finish = (state: AgentState, outcome: "done" | "failed" | "interrupted") => {
			this.#requests.drop(nodeId, agent);
			this.history.end(nodeId, outcome, str(event.last_assistant_message));
			set(state);
		};

		switch (event.hook_event_name) {
			case "SessionStart":
				// Compactar a conversa também reinicia a sessão, mas o turno continua. E o Codex só
				// avisa o início junto do primeiro pedido, às vezes depois dele.
				if (event.source === "compact") return null;
				if (str(event.session_id) && this.#conversations.get(nodeId)?.id === event.session_id) return null;
				this.#track(nodeId, agent, current.workspaceId, event, event.source === "resume");
				finish("idle", "interrupted");
				break;
			case "UserPromptSubmit": {
				const { name, cwd } = this.#deps.describeNode(current.workspaceId, nodeId);
				this.#requests.drop(nodeId, agent);
				this.#track(nodeId, agent, current.workspaceId, event, true);
				this.history.begin(
					{ nodeId, workspaceId: current.workspaceId, name, agent, cwd: str(event.cwd) || cwd },
					str(event.prompt),
					ref,
				);
				set("working");
				break;
			}
			case "PreToolUse":
			case "Notification":
				set("waiting");
				break;
			case "PermissionRequest": {
				set("waiting");
				// O Codex só mostra a pergunta dele quando o hook termina: com o card em uso, não a segura.
				if (agent === "codex" && this.#focused === nodeId) return null;
				return this.#requests.wait(nodeId, agent, str(event.tool_name), input, signal);
			}
			case "PostToolUse": {
				this.#requests.dropTool(nodeId, toolKey(event.tool_name, input));
				const { cwd } = this.#deps.describeNode(current.workspaceId, nodeId);
				const base = str(event.cwd) || cwd;
				const tool = str(event.tool_name);
				const changes = changesFromTool(tool, input, rec(event.tool_response));
				this.history.addWork(
					nodeId,
					ref,
					changes.map((c) => ({ ...c, file: path.resolve(base || "/", c.file) })),
					Boolean(str(input.command)) && tool !== "apply_patch",
				);
				// Avisos chegam em segundo plano: um atrasado não pode reabrir um turno encerrado.
				if (current.state === "waiting") set("working");
				break;
			}
			case "PermissionResolved":
				this.#requests.drop(nodeId, agent);
				set("working");
				break;
			case "Stop": {
				const conversation = this.#conversations.get(nodeId);
				if (conversation) {
					conversation.background = [event.background_tasks, event.session_crons].some(
						(list) => Array.isArray(list) && list.length > 0,
					);
				}
				finish("done", "done");
				break;
			}
			case "StopFailure":
				finish("waiting", "failed");
				break;
			case "Interrupt":
				finish("idle", "interrupted");
				break;
		}
		return null;
	}

	/** Estado informado por `orquestra status`. */
	signalChanged(nodeId: string): void {
		this.#requests.drop(nodeId);
		this.publish();
	}

	/** Enter ou um atalho de opção no terminal: o usuário está respondendo por lá. */
	userTyped(nodeId: string, data: string): void {
		if (/[\r\n]|^[1-9]$/.test(data)) this.#requests.drop(nodeId);
		const conversation = this.#conversations.get(nodeId);
		// Sequências de escape são setas, foco e respostas do terminal, não texto.
		if (!conversation || /^\x1b(?!\[200~)/.test(data)) return;
		conversation.draft = !/[\r\n]$/.test(data);
		// Enter, Ctrl+C e Ctrl+U esvaziam o campo.
		if (!conversation.draft || /[\x03\x15]$/.test(data)) conversation.typed = 0;
		else if (/^[\x7f\b]+$/.test(data)) conversation.typed = Math.max(0, conversation.typed - data.length);
		// Em um pedido, a tecla escolhe a opção: não sobra texto no campo.
		else if (this.#deps.pty.listActivity().find((i) => i.nodeId === nodeId)?.state !== "waiting") {
			conversation.typed += data.length;
		}
	}

	/** Escrever agora misturaria o texto com o que o usuário está digitando. */
	hasDraft(nodeId: string): boolean {
		return (this.#conversations.get(nodeId)?.typed ?? 0) > 0;
	}

	/** Arquivos alterados no turno mais recente do agente. */
	turnFiles(nodeId: string): string[] {
		return this.history.list().find((turn) => turn.nodeId === nodeId)?.files ?? [];
	}

	focus(nodeId: string | null): void {
		const left = this.#focused ? this.#conversations.get(this.#focused) : undefined;
		if (left) left.leftAt = Date.now();
		this.#focused = nodeId;
		if (nodeId) this.#requests.drop(nodeId, "codex");
	}

	terminalClosed(nodeId: string): void {
		this.#conversations.delete(nodeId);
		this.#requests.drop(nodeId);
		this.history.end(nodeId, "interrupted");
	}

	/** Card fechado ou reiniciado do zero. */
	forget(nodeId: string): void {
		if (this.#sleeping.delete(nodeId)) this.publish();
	}

	isSleeping(nodeId: string): boolean {
		return this.#sleeping.has(nodeId);
	}

	/** O agente vai ser reaberto. */
	wake(nodeId: string): void {
		this.forget(nodeId);
	}

	setSleepAfter(minutes: number): void {
		this.#sleepAfterMs = minutes * 60_000;
	}

	/** Põe em repouso quem está parado além do limite. Devolve os encerrados. */
	sleepIdle(now = Date.now()): string[] {
		for (const [nodeId, item] of this.#sleeping) {
			if (!this.#deps.describeNode(item.workspaceId, nodeId).command) this.forget(nodeId);
		}
		if (this.#sleepAfterMs <= 0) return [];
		const slept: string[] = [];
		for (const item of this.activity()) {
			const sessionId = this.#conversations.get(item.nodeId)?.id ?? "";
			if (!this.#canSleep(item, now)) continue;
			if (!this.#deps.pty.stop(item.nodeId, "sleeping")) continue;
			this.#deps.saveSession(item.workspaceId, item.nodeId, sessionId);
			this.#sleeping.set(item.nodeId, { ...item, sleeping: true });
			slept.push(item.nodeId);
		}
		if (slept.length > 0) this.publish();
		return slept;
	}

	/** Na dúvida, fica acordado: só repousa quem comprovadamente volta sem perder nada. */
	#canSleep(item: AgentActivity, now: number): boolean {
		if (item.sleeping || item.source !== "hook" || item.request) return false;
		if (item.state !== "idle" && item.state !== "done") return false;
		if (this.#deps.isEngaged?.(item.nodeId)) return false;
		const conversation = this.#conversations.get(item.nodeId);
		if (!conversation?.resumable || conversation.background || conversation.draft) return false;
		if (item.nodeId === this.#focused) return false;
		if (now - Math.max(item.since, conversation.leftAt) < this.#sleepAfterMs) return false;
		const { command } = this.#deps.describeNode(item.workspaceId, item.nodeId);
		if (!resumeCommand(command, conversation.id)) return false;
		// Um processo iniciado durante a conversa (servidor, build) morreria junto.
		return this.#deps.pty
			.listProcesses(item.nodeId)
			.every((p) => p.isRoot || conversation.baseline?.has(p.pid) || AGENT_PROCESS_RE.test(p.name));
	}

	#track(nodeId: string, agent: AgentKind, workspaceId: string, event: Json, started: boolean): void {
		const id = str(event.session_id);
		const { command } = this.#deps.describeNode(workspaceId, nodeId);
		const previous = this.#conversations.get(nodeId);
		const resumable = started && isSafeSessionId(id) && agentOfCommand(command) === agent;
		this.#conversations.set(nodeId, {
			id,
			resumable,
			background: false,
			draft: false,
			typed: 0,
			baseline:
				previous?.baseline ??
				(started ? new Set(this.#deps.pty.listProcesses(nodeId).map((p) => p.pid)) : null),
			leftAt: previous?.leftAt ?? 0,
		});
		if (resumable) this.#deps.saveSession(workspaceId, nodeId, id);
	}

	/** Decisão vinda de fora do processo: valida a forma antes. */
	decideUntrusted(id: string, decision: unknown): boolean {
		const parsed = parseDecision(decision);
		return parsed ? this.decide(id, parsed) : false;
	}

	decide(id: string, decision: AgentDecision): boolean {
		const nodeId = this.#requests.decide(id, decision);
		if (!nodeId) return false;
		if (!this.#requests.current(nodeId)) this.#deps.pty.setAgentSignal(nodeId, "working");
		this.publish();
		return true;
	}

	/** Envia texto a um agente parado. Em outros estados o texto cairia em um diálogo ou no shell. */
	reply(nodeId: string, text: string): boolean {
		const clean = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
		const item = this.activity().find((i) => i.nodeId === nodeId);
		if (!clean || clean.length > MAX_REPLY_CHARS || item?.sleeping) return false;
		if (item?.source !== "hook" || (item.state !== "done" && item.state !== "idle")) return false;
		const { pty } = this.#deps;
		pty.write(nodeId, clean.includes("\n") ? `\x1b[200~${clean}\x1b[201~` : clean);
		setTimeout(() => {
			pty.write(nodeId, "\r");
			this.publish();
		}, SUBMIT_DELAY_MS);
		return true;
	}

	registerIpc(ipcMain: IpcMain, isAuthorized: (ev: IpcMainEvent | IpcMainInvokeEvent) => boolean): void {
		const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
			ipcMain.handle(channel, (ev, ...args: unknown[]) => {
				if (!isAuthorized(ev)) throw new Error("Remetente não autorizado.");
				return fn(...args);
			});
		handle("agents:activity", () => this.activity());
		handle("agents:usage", () => this.#deps.readUsage?.() ?? []);
		handle("agents:history", () => this.history.list());
		handle("agents:history-diff", (turnId, file) =>
			typeof turnId === "string" && typeof file === "string" ? this.history.diff(turnId, file) : null,
		);
		handle("agents:history-clear", () => this.history.clear());
		handle("agents:decide", (id, decision) => typeof id === "string" && this.decideUntrusted(id, decision));
		handle("agents:reply", (nodeId, text) =>
			typeof nodeId === "string" && typeof text === "string" ? this.reply(nodeId, text) : false,
		);
		handle("agents:integrations", () => this.#deps.integrations.list());
		handle("agents:integration-set", (id, enabled) => {
			if ((id !== "codex" && id !== "opencode") || typeof enabled !== "boolean") {
				throw new Error("Integração inválida.");
			}
			return this.#deps.integrations.set(id, enabled);
		});
		handle("pty:search", (query) =>
			typeof query === "string" ? this.#deps.pty.searchOutput(query.slice(0, 200)) : [],
		);
		ipcMain.on("agents:seen", (ev, nodeId: unknown) => {
			if (!isAuthorized(ev) || typeof nodeId !== "string") return;
			this.#deps.pty.markAgentSeen(nodeId);
			this.publish();
		});
		ipcMain.on("agents:sleep-after", (ev, minutes: unknown) => {
			if (!isAuthorized(ev) || typeof minutes !== "number") return;
			// Um valor fora do esperado desliga, em vez de encerrar agentes cedo demais.
			this.setSleepAfter(Number.isInteger(minutes) && minutes >= 5 && minutes <= 1_440 ? minutes : 0);
		});
		ipcMain.on("agents:focus", (ev, nodeId: unknown) => {
			if (isAuthorized(ev)) this.focus(typeof nodeId === "string" ? nodeId : null);
		});
	}
}

function parseDecision(value: unknown): AgentDecision | null {
	const data = rec(value);
	if (data.behavior === "allow") return { behavior: "allow" };
	if (data.behavior === "deny") {
		return { behavior: "deny", message: str(data.message).slice(0, MAX_FEEDBACK_CHARS) };
	}
	if (data.behavior !== "answer") return null;
	const answers = Object.entries(rec(data.answers));
	if (!answers.every(([, v]) => typeof v === "string")) return null;
	return { behavior: "answer", answers: Object.fromEntries(answers) as Record<string, string> };
}
