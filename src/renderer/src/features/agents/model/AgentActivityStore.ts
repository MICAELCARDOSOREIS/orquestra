import type { MobileAccessStatus, MobilePairing } from "../../../../../shared/mobile-access.ts";
import {
	AGENT_STATE_ORDER,
	type AgentActivity,
	type AgentDecision,
	type AgentIntegration,
	type AgentIntegrationId,
	type AgentState,
	type AgentTurn,
	type AgentUsage,
	type AgentTurnOutcome,
	type TerminalMatch,
} from "../../../../../shared/agent-activity.ts";

export interface IAgentActivitySource {
	load(): Promise<AgentActivity[]>;
	subscribe(cb: (items: AgentActivity[]) => void): () => void;
	markSeen(nodeId: string): void;
	setFocus(nodeId: string | null): void;
	searchTerminals(query: string): Promise<TerminalMatch[]>;
	decide(requestId: string, decision: AgentDecision): Promise<boolean>;
	reply(nodeId: string, text: string): Promise<boolean>;
	usage(): Promise<AgentUsage[]>;
	history(): Promise<AgentTurn[]>;
	historyDiff(turnId: string, file: string): Promise<string | null>;
	clearHistory(): Promise<void>;
	mobileStatus(): Promise<MobileAccessStatus>;
	setMobileEnabled(enabled: boolean): Promise<MobileAccessStatus>;
	pairMobile(): Promise<MobilePairing | null>;
	revokeMobile(id: string): Promise<MobileAccessStatus>;
	integrations(): Promise<AgentIntegration[]>;
	setIntegration(id: AgentIntegrationId, enabled: boolean): Promise<AgentIntegration>;
}

/** Fonte única do estado dos agentes: cada card assina só o próprio, sem renderizar o app todo. */
export class AgentActivityStore {
	/** Consultas e respostas sem estado próprio vão direto à fonte. */
	readonly source: IAgentActivitySource;
	readonly #listeners = new Set<() => void>();
	#items: readonly AgentActivity[] = [];
	#byId = new Map<string, AgentActivity>();
	#stop: (() => void) | null = null;

	constructor(source: IAgentActivitySource) {
		this.source = source;
	}

	subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		if (!this.#stop) {
			this.#stop = this.source.subscribe((items) => this.#set(items));
			void this.source.load().then((items) => this.#set(items)).catch(() => {});
		}
		return () => {
			this.#listeners.delete(listener);
			if (this.#listeners.size > 0) return;
			this.#stop?.();
			this.#stop = null;
		};
	};

	list = (): readonly AgentActivity[] => this.#items;
	stateOf = (nodeId: string): AgentState | null => this.#byId.get(nodeId)?.state ?? null;
	markSeen(nodeId: string): void {
		if (this.stateOf(nodeId) === "done") this.source.markSeen(nodeId);
	}

	#set(items: AgentActivity[]): void {
		this.#items = items;
		this.#byId = new Map(items.map((item) => [item.nodeId, item]));
		for (const listener of this.#listeners) listener();
	}
}

/** Agentes por ordem de atenção; no mesmo estado, quem espera há mais tempo vem primeiro. */
export function sortByAttention(items: readonly AgentActivity[]): AgentActivity[] {
	return [...items].sort(
		(a, b) =>
			AGENT_STATE_ORDER.indexOf(a.state) - AGENT_STATE_ORDER.indexOf(b.state) || a.since - b.since,
	);
}

/** Próximo agente que pede atenção, percorrendo a fila a partir do card atual. */
export function nextAttention(
	items: readonly AgentActivity[],
	currentNodeId: string | null,
): AgentActivity | null {
	const queue = sortByAttention(items).filter((i) => i.state === "waiting" || i.state === "done");
	if (queue.length === 0) return null;
	const at = queue.findIndex((i) => i.nodeId === currentNodeId);
	return queue[(at + 1) % queue.length] ?? null;
}

export function summarizeActivity(items: readonly AgentActivity[]): {
	tone: AgentState | "none";
	text: string;
} {
	const count = (state: AgentState) => items.filter((i) => i.state === state).length;
	const waiting = count("waiting");
	if (waiting) {
		return { tone: "waiting", text: waiting === 1 ? "1 precisa de você" : `${waiting} precisam de você` };
	}
	const done = count("done");
	if (done) return { tone: "done", text: done === 1 ? "1 terminou" : `${done} terminaram` };
	const working = count("working");
	if (working) return { tone: "working", text: `${working} trabalhando` };
	if (items.length) {
		return { tone: "idle", text: items.length === 1 ? "1 parado" : `${items.length} parados` };
	}
	return { tone: "none", text: "Nenhum aberto" };
}

export function formatElapsed(since: number, now: number): string {
	const minutes = Math.floor(Math.max(0, now - since) / 60_000);
	if (minutes < 1) return "agora";
	if (minutes < 60) return `há ${minutes} min`;
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? `há ${hours} h` : `há ${Math.floor(hours / 24)} d`;
}

export function formatDuration(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1_000));
	if (seconds < 1) return "menos de 1 s";
	if (seconds < 60) return `${seconds} s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
	return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}

export const TURN_OUTCOME_LABELS: Record<AgentTurnOutcome, string> = {
	running: "Trabalhando",
	done: "Terminou",
	failed: "Falhou",
	interrupted: "Interrompido",
};

/** "2 arquivos · 3 comandos", ou o que houver. */
export function summarizeTurnWork(turn: Pick<AgentTurn, "files" | "commands">): string {
	const { length } = turn.files;
	return [
		length > 0 && (length === 1 ? "1 arquivo" : `${length} arquivos`),
		turn.commands > 0 && (turn.commands === 1 ? "1 comando" : `${turn.commands} comandos`),
	]
		.filter(Boolean)
		.join(" · ");
}

/** Agentes parados que aceitam uma nova mensagem; em outro estado o texto cairia em um diálogo. */
export const canReply = (item: AgentActivity): boolean =>
	!item.sleeping && item.source === "hook" && (item.state === "done" || item.state === "idle");

/** Caminho relativo à pasta do agente, quando o arquivo está nela. */
export const shortenPath = (file: string, cwd: string): string =>
	cwd && file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;

export type DiffLineKind = "add" | "del" | "hunk" | "same";

export const diffLineKind = (line: string): DiffLineKind =>
	line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "same";
