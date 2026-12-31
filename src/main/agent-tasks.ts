/**
 * Pedidos entre terminais. Cada pedido espera o agente alvo ficar livre, é entregue identificado,
 * termina pelo aviso do próprio agente e volta sozinho a quem pediu.
 *
 * Em terminais sem aviso (shell e agentes sem integração), o fim é estimado pelo silêncio da saída.
 * Ao fechar o app, o que estava em aberto fica em pausa e só volta à fila quando alguém o retoma.
 */

import crypto from "node:crypto";
import type { AgentActivity, AgentKind } from "../shared/agent-activity.ts";
import { type AgentTask, type AgentTaskState, isTaskOpen } from "../shared/agent-tasks.ts";
import type { AgentTasksFile, StoredTask, TaskAreas } from "./agent-tasks-file.ts";
import type { MissedTurn } from "./missed-turns.ts";
import { type PtyManager, stripAnsi } from "./pty-manager.ts";

type Json = Record<string, unknown>;

const TICK_MS = 250;
const SUBMIT_DELAY_MS = 150;
/** Colar um texto longo pode engolir o primeiro Enter. */
const RETRY_ENTER_MS = 4_000;
const ACK_TIMEOUT_MS = 20_000;
/** O aviso de fim se perdeu: o agente está parado há tempo demais. */
const LOST_STOP_MS = 60_000;
/** Agente sem aviso de início cujo campo de mensagem não reconhecemos: depois disso, tenta mesmo assim. */
const SILENT_AGENT_BOOT_MS = 30_000;
/**
 * O campo de mensagem está pronto (Antigravity, Codex, Gemini e OpenCode). O OpenCode mostra o campo
 * antes de carregar o modelo; só o nome dele ("Build · modelo") indica que já aceita um pedido.
 */
const INPUT_READY_RE = /for\s*shortcuts|ask\s*codex|type\s*your\s*message|\b(?:build|plan)\s*·\s*(?!no\s*provider)\S/gi;
/** Pergunta feita antes de abrir uma pasta nova: o Enter responderia "sim" pelo usuário. */
const TRUST_RE = /do\s*you\s*trust|yes,\s*i\s*trust|trust\s*(?:this|the)\s*(?:folder|files|contents)/gi;
/** Tanto texto depois da pergunta indica que ela já foi respondida, mesmo sem reconhecer a tela. */
const TRUST_PASSED_CHARS = 4_000;
/** Agentes sem aviso: servidores MCP são processos filhos permanentes, então só o silêncio conta. */
const SILENT_AGENT_IDLE_MS = 5_000;
/** Limite da espera por silêncio, que não tem outro jeito de acabar. */
const WATCH_LIMIT_MS = 30 * 60_000;
const MAX_FINISHED = 200;
const MAX_OPEN_PER_TARGET = 50;
const MAX_PROMPT_CHARS = 100_000;
const MAX_OUTPUT_CHARS = 50_000;
/** O resultado entra na conversa de quem pediu: o resto fica em `orquestra task show`. */
const MAX_NOTICE_CHARS = 12_000;
/** Na tela basta o começo de um pedido longo. */
const MAX_VIEW_PROMPT = 4_000;
const MAX_VIEW_FINISHED = 20;

const PAUSED_QUEUED = "O app fechou antes de o agente receber o pedido.";
const PAUSED_RUNNING = "O app fechou durante o trabalho: parte dele pode já estar feita.";
const NOT_DELIVERED = "O app fechou antes de este resultado chegar a quem pediu.";
const FINISHED_AWAY = "O agente terminou depois que o Orquestra fechou.";
const AWAY_DELEGATED = "O agente parou com o app fechado, à espera de pedidos que delegou. Retome para ele continuar.";
const RESUMED =
	"Este pedido foi retomado: você já o tinha recebido antes de o Orquestra fechar. Parte do trabalho pode já estar feita; confira o estado atual dos arquivos antes de continuar.";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Remove controles: um texto não pode encerrar a colagem nem acionar teclas no alvo. */
const cleanText = (text: string): string =>
	text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").trim();

const oneLine = (text: string): string => cleanText(text).replace(/\s+/g, " ").replace(/"/g, "'").slice(0, 80);

type TaskPty = Pick<PtyManager, "write" | "isRunning" | "listActivity" | "getOffset" | "getReplay" | "waitForResponse">;

export interface AgentTasksDeps {
	pty: TaskPty;
	/** Há texto digitado e não enviado no terminal. */
	hasDraft?: (nodeId: string) => boolean;
	/** Arquivos alterados no último turno do agente. */
	turnFiles?: (nodeId: string) => string[];
	/** O pedido terminou. O texto devolvido acompanha o resultado. */
	onFinish?: (task: AgentTask) => string | undefined;
	/** O pedido entrou na fila com áreas só dele. */
	onReserve?: (task: AgentTask, areas: TaskAreas) => void;
	onChange?: () => void;
	/** Sem arquivo, os pedidos não sobrevivem ao fechamento do app. */
	file?: Pick<AgentTasksFile, "load" | "save" | "flush">;
}

export interface TaskRequest {
	fromId?: string;
	fromName: string;
	targetId: string;
	targetName: string;
	workspaceId: string;
	prompt: string;
	/** `shell` recebe o texto puro, na hora; `agent` entra na fila. */
	kind: "agent" | "shell";
	/** O agente avisa quando inicia a sessão: antes disso há telas de confiança ou login. */
	bootSignal?: boolean;
	/** Devolver o resultado a quem pediu quando ninguém estiver esperando. */
	notify: boolean;
	team?: boolean;
	areas?: TaskAreas;
	idleMs?: number;
}

interface Entry {
	task: AgentTask;
	req: TaskRequest;
	createdOffset: number;
	expectsAck: boolean;
	/** Comando do próprio agente, como `/clear`: pode não abrir um turno. */
	command: boolean;
	acked: boolean;
	/** O turno acabou, mas o agente ainda espera pedidos que delegou. */
	held: { output: string } | null;
	idleSince: number | null;
	/** Chamadas de `ask` e `task wait` em andamento. */
	waiters: number;
	noticed: boolean;
	abort: AbortController;
	queuedAt: number;
	/** O agente já recebeu este pedido alguma vez. */
	started: boolean;
	/** Turno aberto deste pedido. Numa sessão persistente, ele pode acabar depois que o app fechou. */
	turn?: string;
	/** Terminou, mas o app fechou antes da entrega: só sai do arquivo por último. */
	undelivered: boolean;
}

interface Submission {
	at: number;
	retried: boolean;
}

export class AgentTasks {
	readonly #deps: AgentTasksDeps;
	#entries: Entry[] = [];
	/** Agentes sem aviso de início que já mostraram o campo de mensagem. */
	readonly #ready = new Map<string, number>();
	/** Texto enviado e ainda não confirmado pelo agente. */
	readonly #submitted = new Map<string, Submission>();
	readonly #listeners = new Set<() => void>();
	/** Fim que chegou antes do aviso de início: os avisos vêm em segundo plano. */
	readonly #earlyStop = new Map<string, { ref: string; event: Json }>();
	#timer: NodeJS.Timeout | null = null;
	#closed = false;

	constructor(deps: AgentTasksDeps) {
		this.#deps = deps;
		this.#entries = (deps.file?.load() ?? []).map(restoreEntry);
	}

	create(req: TaskRequest): AgentTask {
		if (req.prompt.length > MAX_PROMPT_CHARS) {
			throw new Error(`O pedido passa de ${MAX_PROMPT_CHARS} caracteres. Grave o conteúdo em um arquivo e envie o caminho.`);
		}
		if (req.kind === "agent" && !cleanText(req.prompt)) throw new Error("O pedido está vazio.");
		this.#assertRoom(req.targetId, req.targetName);
		const entry = newEntry(
			{
				id: `p-${crypto.randomBytes(4).toString("hex")}`,
				...(req.fromId ? { fromId: req.fromId } : {}),
				fromName: req.fromName,
				targetId: req.targetId,
				targetName: req.targetName,
				workspaceId: req.workspaceId,
				prompt: req.prompt,
				...(req.team ? { team: true } : {}),
				state: "queued",
				output: "",
				files: [],
				createdAt: Date.now(),
				startedAt: null,
				endedAt: null,
			},
			req,
		);
		this.#entries.push(entry);
		this.#enqueue(entry);
		return this.#view(entry);
	}

	/** Devolve à fila um pedido em pausa. O terminal do agente já precisa estar aberto. */
	resume(id: string, target: { bootSignal: boolean }): AgentTask {
		const entry = this.#find(id);
		if (entry?.task.state !== "paused") throw new Error(`O pedido '${id}' não está em pausa.`);
		const { task, req, started } = entry;
		this.#assertRoom(task.targetId, task.targetName);
		const again = newEntry(
			{ ...task, state: "queued", detail: undefined, startedAt: null, endedAt: null },
			{ ...req, bootSignal: target.bootSignal },
		);
		again.started = started;
		// Se o turno antigo ainda acabar antes da entrega, o trabalho não é pedido de novo.
		again.turn = entry.turn;
		this.#entries[this.#entries.indexOf(entry)] = again;
		this.#enqueue(again);
		return this.#view(again);
	}

	/** Mostra no próprio pedido em pausa por que não deu para retomá-lo. */
	resumeFailed(id: string, reason: string): void {
		const entry = this.#find(id);
		if (entry?.task.state !== "paused") return;
		entry.task.detail = reason;
		this.#touch();
	}

	/** Áreas que um pedido em pausa volta a reservar. */
	areasOf(id: string): TaskAreas | undefined {
		return this.#find(id)?.req.areas;
	}

	kindOf(id: string): TaskRequest["kind"] | undefined {
		return this.#find(id)?.req.kind;
	}

	get(id: string): AgentTask | null {
		const entry = this.#find(id);
		return entry ? this.#view(entry) : null;
	}

	/** Pedidos feitos ou recebidos por um terminal; sem terminal, todos. */
	list(nodeId?: string): AgentTask[] {
		return this.#entries
			.filter(({ task }) => !nodeId || task.fromId === nodeId || task.targetId === nodeId)
			.map((entry) => this.#view(entry));
	}

	/** Para a tela: o que falta terminar e os últimos resultados, do mais novo ao mais antigo. */
	recent(): Array<Omit<AgentTask, "output">> {
		let finished = 0;
		return this.#entries
			.map(({ task }) => task)
			.reverse()
			.sort((a, b) => b.createdAt - a.createdAt)
			.filter((task) => !isSettled(task) || ++finished <= MAX_VIEW_FINISHED)
			.map(({ output: _output, ...task }) => ({
				...task,
				files: [...task.files],
				prompt: task.prompt.length > MAX_VIEW_PROMPT ? `${task.prompt.slice(0, MAX_VIEW_PROMPT)}…` : task.prompt,
			}));
	}

	/** Espera o fim. Se o tempo acabar ou quem espera desistir, o resultado volta sozinho depois. */
	async wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: AgentTask; timedOut: boolean }> {
		const entry = this.#find(id);
		if (!entry) throw new Error(`Pedido '${id}' não encontrado.`);
		entry.waiters++;
		try {
			const deadline = Date.now() + Math.max(500, timeoutMs);
			while (isTaskOpen(entry.task) && Date.now() < deadline && !signal?.aborted) {
				await this.#changed(Math.min(deadline - Date.now(), 1_000), signal);
			}
			const timedOut = isTaskOpen(entry.task);
			if (!timedOut && !signal?.aborted && !this.#closed) {
				entry.noticed = true;
				entry.undelivered = false;
				this.#touch();
			}
			return { task: this.#view(entry), timedOut };
		} finally {
			entry.waiters--;
			this.#schedule();
		}
	}

	/** O alvo respondeu por comando, sem esperar o fim do turno. */
	reply(id: string, nodeId: string, text: string): AgentTask {
		const entry = this.#find(id);
		if (!entry || entry.task.targetId !== nodeId) {
			throw new Error(`O pedido '${id}' não foi feito a este terminal.`);
		}
		// Em pausa também vale: numa sessão persistente, o agente pode ter terminado com o app fechado.
		if (entry.task.state !== "running" && entry.task.state !== "paused") {
			throw new Error(`O pedido '${id}' não está em andamento.`);
		}
		this.#finish(entry, "done", text);
		return this.#view(entry);
	}

	/** `caller` pergunta de volta a quem está parado esperando por ele: a pergunta é a resposta. */
	answerWaiting(callerId: string, targetId: string, text: string): AgentTask | null {
		const entry = this.#open().find(
			({ task, waiters }) =>
				waiters > 0 && task.state === "running" && task.fromId === targetId && task.targetId === callerId,
		);
		if (!entry) return null;
		entry.task.answeredByAsk = true;
		this.#finish(entry, "done", text);
		return this.#view(entry);
	}

	cancel(id: string, nodeId?: string): AgentTask {
		const entry = this.#find(id);
		if (!entry || (nodeId && entry.task.fromId !== nodeId)) {
			throw new Error(`O pedido '${id}' não foi feito por este terminal.`);
		}
		if (isSettled(entry.task)) throw new Error(`O pedido '${id}' já terminou.`);
		entry.noticed = true;
		this.#finish(entry, "cancelled", "", leftover(entry));
		return this.#view(entry);
	}

	/** Cancelado na Central: quem pediu é avisado, para não esperar um resultado que não virá. */
	cancelByUser(id: string): boolean {
		const entry = this.#find(id);
		if (!entry || isSettled(entry.task)) return false;
		this.#finish(entry, "cancelled", "", ["Cancelado pelo usuário.", leftover(entry)].filter(Boolean).join(" "));
		return true;
	}

	/** Terminal com pedido em aberto ou resultado a receber: não pode entrar em repouso. */
	isEngaged(nodeId: string): boolean {
		return this.#entries.some(
			(entry) =>
				(isTaskOpen(entry.task) && (entry.task.targetId === nodeId || entry.task.fromId === nodeId)) ||
				(!entry.noticed && entry.task.fromId === nodeId),
		);
	}

	/** Aviso de um hook do agente aberto em `nodeId`. */
	onHook(nodeId: string, agent: AgentKind, event: Json): void {
		const name = event.hook_event_name;
		const entry = this.#running(nodeId);
		const ref = turnRef(event);
		if (this.#leftTurn(nodeId, agent, event)) return;
		if (name === "UserPromptSubmit") {
			this.#submitted.delete(nodeId);
			if (entry) {
				entry.turn = ref;
				this.#touch();
				entry.acked = true;
				entry.held = null;
				entry.idleSince = null;
			}
			const early = this.#earlyStop.get(nodeId);
			this.#earlyStop.delete(nodeId);
			if (early && ref && early.ref === ref) this.#turnEnded(nodeId, early.event);
		} else if (name === "Stop" || name === "StopFailure" || name === "Interrupt") {
			if (entry && !entry.acked) this.#earlyStop.set(nodeId, { ref, event });
			else this.#turnEnded(nodeId, event);
		}
		// O Codex avisa o início da sessão junto do primeiro pedido, às vezes depois dele.
		else if (name === "SessionStart" && agent !== "codex" && event.source !== "compact" && entry?.acked) {
			this.#finish(entry, "interrupted", "", "A conversa do agente foi reiniciada.");
		}
		this.#schedule();
	}

	/** Avisos dados com o app fechado. Concluem o que terminou; nada é enviado a nenhum agente. */
	replay(missed: readonly MissedTurn[]): void {
		for (const { nodeId, at, agent, event } of missed) this.#leftTurn(nodeId, agent, event, at);
	}

	/** Estado informado por `orquestra status`, de agentes sem hooks. */
	onStatus(nodeId: string, state: string): void {
		const entry = this.#running(nodeId);
		if (!entry || entry.req.kind !== "agent" || entry.acked) return;
		if (state === "done") this.#finish(entry, "done", this.#screen(entry));
	}

	close(): void {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		for (const entry of this.#open()) {
			pause(entry);
			entry.abort.abort();
		}
		if (!this.#closed) {
			this.#deps.file?.save(() => this.#stored());
			this.#deps.file?.flush();
		}
		this.#closed = true;
		this.#submitted.clear();
		for (const listener of [...this.#listeners]) listener();
		this.#entries = [];
	}

	#assertRoom(targetId: string, targetName: string): void {
		if (this.#open().filter((e) => e.task.targetId === targetId).length < MAX_OPEN_PER_TARGET) return;
		throw new Error(`'${targetName}' já tem ${MAX_OPEN_PER_TARGET} pedidos em aberto.`);
	}

	#enqueue(entry: Entry): void {
		// Antes de andar: se o pedido acabar já no primeiro passo, a reserva é desfeita com ele.
		if (entry.req.areas) this.#deps.onReserve?.(this.#view(entry), entry.req.areas);
		this.#tick();
		this.#schedule();
		this.#touch();
	}

	#touch(): void {
		if (this.#closed) return;
		this.#deps.file?.save(() => this.#stored());
		this.#deps.onChange?.();
	}

	#stored(): StoredTask[] {
		return this.#entries.map(({ task, req, noticed, undelivered, started, turn }) => ({
			task,
			kind: req.kind,
			notify: req.notify,
			noticed: noticed && !undelivered,
			started,
			...(turn !== undefined ? { turn } : {}),
			...(req.areas ? { areas: req.areas } : {}),
			...(req.idleMs !== undefined ? { idleMs: req.idleMs } : {}),
		}));
	}

	/** O turno que estava aberto quando o app fechou acabou, ou deu lugar a outro. Diz se o aviso era dele. */
	#leftTurn(nodeId: string, agent: AgentKind, event: Json, at = Date.now()): boolean {
		const entry = this.#entries.find(
			({ task, turn }) =>
				turn !== undefined && task.targetId === nodeId && (task.state === "paused" || task.state === "queued"),
		);
		if (!entry || at < (entry.task.startedAt ?? 0)) return false;
		const name = event.hook_event_name;
		const restarted = name === "SessionStart" && agent !== "codex" && event.source !== "compact";
		if (name === "UserPromptSubmit" || restarted) {
			entry.turn = undefined;
			this.#touch();
			return false;
		}
		if (name !== "Stop" && name !== "StopFailure" && name !== "Interrupt") return false;
		const ref = turnRef(event);
		if (ref && entry.turn && ref !== entry.turn) return false;
		entry.turn = undefined;
		const paused = entry.task.state === "paused";
		// Sem os resultados que pediu, o agente parou no meio.
		const delegated = this.#entries.some(
			(other) =>
				other.task.fromId === nodeId &&
				other.task.targetId !== nodeId &&
				(!isSettled(other.task) || other.undelivered || !other.noticed),
		);
		if (delegated && name === "Stop") {
			if (paused) entry.task.detail = AWAY_DELEGATED;
			this.#touch();
			return true;
		}
		entry.undelivered = paused && entry.req.notify && Boolean(entry.task.fromId);
		this.#finishTurn(entry, event, [FINISHED_AWAY, entry.undelivered ? NOT_DELIVERED : ""].filter(Boolean).join(" "));
		return true;
	}

	#turnEnded(nodeId: string, event: Json): void {
		const entry = this.#running(nodeId);
		if (!entry) return;
		entry.turn = undefined;
		entry.task.files = this.#files(entry);
		if (event.hook_event_name === "Stop" && this.#awaitsOthers(nodeId)) {
			entry.held = { output: str(event.last_assistant_message) };
		} else this.#finishTurn(entry, event);
	}

	#finishTurn(entry: Entry, event: Json, note = ""): void {
		const output = str(event.last_assistant_message);
		const name = event.hook_event_name;
		const background = Array.isArray(event.background_tasks) && event.background_tasks.length > 0;
		const [state, detail]: [AgentTaskState, string] =
			name === "Interrupt"
				? ["interrupted", "O trabalho foi interrompido no terminal."]
				: name === "StopFailure"
					? ["failed", "O agente parou por causa de um erro."]
					: ["done", background ? "Ainda há tarefas em segundo plano no terminal dele." : ""];
		this.#finish(entry, state, output, [note, detail].filter(Boolean).join(" "));
	}

	/** Quem delegou só termina depois de receber o que pediu. */
	#awaitsOthers(nodeId: string): boolean {
		return this.#entries.some(
			({ task, noticed }) => task.fromId === nodeId && !noticed && task.targetId !== nodeId,
		);
	}

	#hasOpenDelegations(nodeId: string): boolean {
		return this.#open().some(({ task }) => task.fromId === nodeId && task.targetId !== nodeId);
	}

	#files(entry: Entry): string[] {
		return [...new Set([...entry.task.files, ...(this.#deps.turnFiles?.(entry.task.targetId) ?? [])])];
	}

	#tick(): void {
		const activity = new Map(this.#deps.pty.listActivity().map((item) => [item.nodeId, item]));
		const now = Date.now();
		for (const [nodeId, sent] of this.#submitted) this.#checkSubmission(nodeId, sent, activity.get(nodeId), now);
		for (const entry of this.#open()) {
			if (entry.task.state === "running") this.#checkRunning(entry, activity.get(entry.task.targetId), now);
		}
		// Resultados primeiro: quem delegou pode depender deles para terminar o próprio pedido.
		this.#deliverNotices(activity);
		for (const entry of this.#open()) {
			if (entry.task.state === "queued") this.#tryStart(entry, activity.get(entry.task.targetId), now);
		}
		this.#trim();
		this.#deps.onChange?.();
		if (!this.#hasWork() && this.#timer) {
			clearInterval(this.#timer);
			this.#timer = null;
		}
	}

	#checkSubmission(nodeId: string, sent: Submission, item: AgentActivity | undefined, now: number): void {
		if (!item || now - sent.at > ACK_TIMEOUT_MS) {
			this.#submitted.delete(nodeId);
			const entry = this.#running(nodeId);
			if (item && entry?.expectsAck && !entry.acked) {
				this.#finish(entry, "failed", "", "O agente não confirmou o recebimento. Veja o card dele.");
			}
			return;
		}
		// Nunca em um pedido de permissão: o Enter o aprovaria.
		if (!sent.retried && item.state !== "waiting" && now - sent.at > RETRY_ENTER_MS) {
			sent.retried = true;
			this.#deps.pty.write(nodeId, "\r");
		}
	}

	#checkRunning(entry: Entry, item: AgentActivity | undefined, now: number): void {
		if (!item) {
			// Em `shell` e agentes sem aviso, quem observa a saída também vê o encerramento.
			if (entry.expectsAck || entry.acked) {
				this.#finish(entry, "interrupted", this.#screen(entry), "O terminal foi encerrado.");
			}
			return;
		}
		if (entry.command && !entry.acked && (item.state === "idle" || item.state === "done")) {
			this.#finish(entry, "done", this.#screen(entry));
			return;
		}
		entry.task.detail = item.state === "waiting" ? "O agente espera uma resposta sua no card dele." : undefined;
		if (entry.held) {
			if (this.#awaitsOthers(entry.task.targetId)) {
				entry.task.detail = "O agente espera o resultado de pedidos que delegou.";
			} else this.#finish(entry, "done", entry.held.output);
			return;
		}
		if (!entry.acked || item.state === "working" || item.state === "waiting") {
			entry.idleSince = null;
			return;
		}
		entry.idleSince ??= now;
		if (now - entry.idleSince > LOST_STOP_MS) {
			this.#finish(entry, "interrupted", this.#screen(entry), "O agente parou sem avisar o fim.");
		}
	}

	#tryStart(entry: Entry, item: AgentActivity | undefined, now: number): void {
		const { task, req } = entry;
		if (!item) {
			if (!this.#deps.pty.isRunning(task.targetId)) this.#finish(entry, "interrupted", "", "O terminal foi encerrado.");
			return;
		}
		if (req.kind === "agent") {
			const blocked = this.#running(task.targetId)
				? "O agente está atendendo outro pedido."
				: this.#blockedBy(item, req, now - entry.queuedAt);
			task.detail = blocked;
			if (blocked) return;
		}
		task.state = "running";
		task.startedAt = now;
		task.detail = undefined;
		entry.turn = undefined;
		const again = entry.started;
		entry.started = true;
		this.#touch();
		entry.createdOffset = this.#deps.pty.getOffset(task.targetId);
		this.#earlyStop.delete(task.targetId);
		if (req.kind === "shell") {
			this.#deps.pty.write(task.targetId, `${req.prompt}\r`);
			void this.#watchOutput(entry, req.prompt);
			return;
		}
		const text = cleanText(req.prompt);
		// Comandos do agente (`/clear`) só valem no começo da mensagem e podem não gerar aviso.
		const reports = item.source === "hook";
		const command = /^\/\S+[^\n]*$/.test(text);
		entry.command = command && reports;
		entry.expectsAck = reports && !command;
		const message = command
			? text
			: [this.#header(entry, reports), again ? RESUMED : "", text].filter(Boolean).join("\n\n");
		this.#submit(task.targetId, message, entry.expectsAck);
		if (!reports) void this.#watchOutput(entry, message);
	}

	#header({ task }: Entry, reportsEnd: boolean): string {
		const from = `[Orquestra] Pedido ${task.id} de "${oneLine(task.fromName)}".`;
		return reportsEnd
			? `${from} Sua mensagem final será enviada a quem pediu: inclua nela o resultado, o que foi verificado e o que ficou pendente.`
			: `${from} Ao terminar, envie o resultado com este comando:\norquestra reply ${task.id} - <<'EOF'\n<resultado>\nEOF`;
	}

	/** Por que o texto não pode ser escrito agora, ou nada se o terminal estiver livre. */
	#blockedBy(item: AgentActivity, req: Pick<TaskRequest, "bootSignal">, waitedMs: number): string | undefined {
		if (this.#submitted.has(item.nodeId)) return "O agente está recebendo outra mensagem.";
		if (item.state === "waiting") return "O agente espera uma resposta sua no card dele.";
		if (item.state === "working") return "O agente está trabalhando.";
		if (item.source === "output") {
			if (req.bootSignal) return "O agente ainda está iniciando ou pede uma confirmação no card dele.";
			const boot = this.#silentBoot(item.nodeId, waitedMs);
			if (boot) return boot;
		}
		if (this.#deps.hasDraft?.(item.nodeId)) return "Há um texto não enviado no card do agente.";
		return undefined;
	}

	/** Sem aviso de início, só a tela diz se o agente já pode receber texto. */
	#silentBoot(nodeId: string, waitedMs: number): string | undefined {
		const { pty } = this.#deps;
		const offset = pty.getOffset(nodeId);
		// Um contador menor é outro processo no mesmo card.
		if (offset >= (this.#ready.get(nodeId) ?? Number.POSITIVE_INFINITY)) return undefined;
		const screen = stripAnsi(pty.getReplay(nodeId));
		const ready = lastMatch(screen, INPUT_READY_RE);
		const trust = lastMatch(screen, TRUST_RE);
		if (trust > ready && screen.length - trust < TRUST_PASSED_CHARS) return "O agente pede uma confirmação no card dele.";
		if (ready < 0 && waitedMs < SILENT_AGENT_BOOT_MS) return "O agente está iniciando.";
		this.#ready.set(nodeId, offset);
		return undefined;
	}

	#submit(nodeId: string, text: string, expectsAck: boolean): void {
		const { pty } = this.#deps;
		pty.write(nodeId, text.includes("\n") ? `\x1b[200~${text}\x1b[201~` : text);
		if (expectsAck) this.#submitted.set(nodeId, { at: Date.now(), retried: false });
		setTimeout(() => {
			// Um pedido de permissão que surgiu neste intervalo não pode receber o Enter.
			if (pty.listActivity().find((i) => i.nodeId === nodeId)?.state !== "waiting") pty.write(nodeId, "\r");
		}, SUBMIT_DELAY_MS);
	}

	/** Sem aviso de fim: observa a saída até ela silenciar. */
	async #watchOutput(entry: Entry, echoPrompt: string): Promise<void> {
		const { task, req, abort } = entry;
		const res = await this.#deps.pty.waitForResponse(task.targetId, entry.createdOffset, {
			timeoutMs: WATCH_LIMIT_MS,
			idleMs: req.idleMs ?? (req.kind === "agent" ? SILENT_AGENT_IDLE_MS : 1_200),
			checkChildren: req.kind === "shell",
			echoPrompt,
			signal: abort.signal,
		});
		// Um agente que confirmou o recebimento vai avisar o fim por conta própria.
		if (abort.signal.aborted || entry.acked || !isTaskOpen(task)) return;
		// Quieto porque espera quem ele chamou: ainda não terminou.
		if (!res.timedOut && !res.exited && this.#hasOpenDelegations(task.targetId)) {
			setTimeout(() => void this.#watchOutput(entry, echoPrompt), RECHECK_DELEGATIONS_MS);
			return;
		}
		// Um servidor deixado rodando não interessa a quem pediu meia hora depois.
		if (res.timedOut) entry.noticed = true;
		this.#finish(
			entry,
			res.timedOut ? "interrupted" : "done",
			stripAnsi(res.output),
			res.timedOut
				? "Continua em execução além do limite de acompanhamento."
				: res.exited
					? "O terminal foi encerrado."
					: undefined,
		);
	}

	#screen({ task, createdOffset }: Entry): string {
		const { pty } = this.#deps;
		const added = Math.max(0, pty.getOffset(task.targetId) - createdOffset);
		return added > 0 ? stripAnsi(pty.getReplay(task.targetId).slice(-added)) : "";
	}

	#deliverNotices(activity: Map<string, AgentActivity>): void {
		const pending = new Map<string, Entry[]>();
		for (const entry of this.#entries) {
			const { fromId } = entry.task;
			if (!fromId || entry.noticed || isTaskOpen(entry.task) || entry.waiters > 0) continue;
			pending.set(fromId, [...(pending.get(fromId) ?? []), entry]);
		}
		for (const [nodeId, entries] of pending) {
			const item = activity.get(nodeId);
			// Num shell o texto viraria comando: ali o resultado fica para `orquestra task`.
			if (item?.source !== "hook") {
				for (const entry of entries) entry.noticed = true;
				this.#touch();
				continue;
			}
			if (this.#blockedBy(item, {}, 0)) continue;
			for (const entry of entries) entry.noticed = true;
			this.#touch();
			const own = this.#running(nodeId);
			if (own) own.held = null;
			const teamDone =
				entries.some((e) => e.task.team) && !this.#open().some((e) => e.task.team && e.task.fromId === nodeId);
			const text = noticeText(entries.map((e) => e.task));
			this.#submit(nodeId, teamDone ? `${text}\n\n---\n\n${TEAM_DONE}` : text, true);
		}
	}

	#finish(entry: Entry, state: AgentTaskState, output: string, detail?: string): void {
		const { task } = entry;
		if (isSettled(task)) return;
		const wasOpen = isTaskOpen(task);
		const clean = cleanText(output);
		task.state = state;
		// O fim importa mais: é onde ficam a conclusão e os erros.
		task.output = clean.length > MAX_OUTPUT_CHARS ? `…${clean.slice(-MAX_OUTPUT_CHARS)}` : clean;
		// Em pausa não há reserva a desfazer, e o agente pode estar em outro pedido.
		const extra = wasOpen ? this.#deps.onFinish?.(this.#view(entry)) : undefined;
		task.detail = [detail, extra].filter(Boolean).join(" ") || undefined;
		task.endedAt = Date.now();
		entry.held = null;
		entry.turn = undefined;
		entry.abort.abort();
		for (const listener of [...this.#listeners]) listener();
		this.#schedule();
		this.#touch();
	}

	#view({ task }: Entry): AgentTask {
		return { ...task, files: [...task.files] };
	}

	#find(id: string): Entry | undefined {
		return this.#entries.find((e) => e.task.id === id);
	}

	#open(): Entry[] {
		return this.#entries.filter((e) => isTaskOpen(e.task));
	}

	#running(nodeId: string): Entry | undefined {
		return this.#entries.find(
			(e) => e.req.kind === "agent" && e.task.targetId === nodeId && e.task.state === "running",
		);
	}

	#hasWork(): boolean {
		return this.#submitted.size > 0 || this.#entries.some((e) => isTaskOpen(e.task) || !e.noticed);
	}

	#schedule(): void {
		if (this.#timer || !this.#hasWork()) return;
		this.#timer = setInterval(() => this.#tick(), TICK_MS);
		this.#timer.unref();
	}

	#trim(): void {
		let extra = this.#entries.filter((e) => isSettled(e.task) && e.noticed).length - MAX_FINISHED;
		if (extra <= 0) return;
		this.#entries = this.#entries.filter((e) => !isSettled(e.task) || !e.noticed || extra-- <= 0);
	}

	#changed(ms: number, signal?: AbortSignal): Promise<void> {
		return new Promise((resolve) => {
			const finish = () => {
				clearTimeout(timer);
				this.#listeners.delete(finish);
				signal?.removeEventListener("abort", finish);
				resolve();
			};
			const timer = setTimeout(finish, Math.max(0, ms));
			this.#listeners.add(finish);
			signal?.addEventListener("abort", finish, { once: true });
		});
	}
}

const turnRef = (event: Json): string => str(event.prompt_id) || str(event.turn_id);

const isSettled = (task: Pick<AgentTask, "state">): boolean => !isTaskOpen(task) && task.state !== "paused";

const newEntry = (task: AgentTask, req: TaskRequest): Entry => ({
	task,
	req,
	createdOffset: 0,
	expectsAck: false,
	command: false,
	acked: false,
	held: null,
	idleSince: null,
	waiters: 0,
	noticed: !req.notify || !req.fromId,
	abort: new AbortController(),
	queuedAt: Date.now(),
	started: false,
	undelivered: false,
});

/** `noticed`: em pausa, nada é enviado a quem pediu. */
function pause(entry: Entry): void {
	entry.task.state = "paused";
	entry.task.detail = entry.started ? PAUSED_RUNNING : PAUSED_QUEUED;
	entry.noticed = true;
}

/** Nada é enviado a um agente na abertura: isso gastaria a cota do usuário sem ele pedir. */
function restoreEntry({ task, kind, notify, noticed, started, turn, areas, idleMs }: StoredTask): Entry {
	const { fromId, fromName, targetId, targetName, workspaceId, prompt, team } = task;
	const entry = newEntry(task, {
		...(fromId ? { fromId } : {}),
		fromName,
		targetId,
		targetName,
		workspaceId,
		prompt,
		kind,
		notify: Boolean(notify),
		...(team ? { team: true } : {}),
		...(areas ? { areas } : {}),
		...(idleMs !== undefined ? { idleMs } : {}),
	});
	entry.started = Boolean(started) || task.startedAt !== null;
	entry.turn = turn;
	if (!isSettled(task)) pause(entry);
	else if (!noticed) {
		entry.undelivered = true;
		if (!task.detail?.includes(NOT_DELIVERED)) task.detail = [task.detail, NOT_DELIVERED].filter(Boolean).join(" ");
	}
	entry.noticed = true;
	return entry;
}

/** O que pode ter sobrado de um pedido cancelado. */
const leftover = ({ task, started }: Entry): string | undefined =>
	task.state === "running"
		? "O agente já tinha começado e pode continuar trabalhando."
		: started
			? "Parte do trabalho pode já ter sido feita."
			: undefined;

const lastMatch = (text: string, re: RegExp): number => [...text.matchAll(re)].at(-1)?.index ?? -1;

const RECHECK_DELEGATIONS_MS = 2_000;

const TEAM_DONE =
	"[Orquestra] Não há mais pedidos em aberto. Se o trabalho estiver completo, rode você a verificação do projeto (testes, tipos e build que existirem) e delegue cada erro a quem cuidou do arquivo. Só depois dê por pronto.";

const OUTCOME: Record<AgentTaskState, string> = {
	queued: "está na fila",
	running: "está em andamento",
	paused: "está em pausa",
	done: "concluiu",
	failed: "falhou",
	interrupted: "foi interrompido",
	cancelled: "foi cancelado",
};

/** O que chega na conversa de quem pediu; vários resultados prontos vão em uma mensagem só. */
export function noticeText(tasks: readonly AgentTask[]): string {
	const limit = Math.floor(MAX_NOTICE_CHARS / tasks.length);
	return tasks
		.map((task) => {
			const title = `[Orquestra] Resultado do pedido ${task.id} feito a "${oneLine(task.targetName)}" (${OUTCOME[task.state]}).`;
			const cut = task.output.length > limit;
			const output = cut
				? `${task.output.slice(0, limit / 2)}\n[…]\n${task.output.slice(-limit / 2)}\n(Cortado. Texto completo: orquestra task show ${task.id})`
				: task.output || "(sem mensagem final)";
			const files = task.files.slice(0, 30).map((file) => `- ${file}`);
			if (task.files.length > 30) files.push(`- e mais ${task.files.length - 30}`);
			return [
				title,
				task.detail ?? "",
				output,
				files.length ? `Arquivos alterados:\n${files.join("\n")}` : "",
			]
				.filter(Boolean)
				.join("\n\n");
		})
		.join("\n\n---\n\n");
}
