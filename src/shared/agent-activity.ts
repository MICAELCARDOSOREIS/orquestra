/**
 * Estado dos agentes em execução.
 *
 * `hook`: o próprio agente avisou (integração por hooks ou `orquestra status`).
 * `output`: estimativa pela saída recente do terminal; só distingue atividade de silêncio.
 */

export type AgentState = "working" | "waiting" | "done" | "idle";

export interface AgentSignal {
	state: AgentState;
	at: number;
}

export interface AgentActivity {
	nodeId: string;
	workspaceId: string;
	state: AgentState;
	source: "hook" | "output";
	/** Início do estado atual (epoch em ms). */
	since: number;
	/** Pedido que pode ser respondido sem abrir o card. */
	request?: AgentRequest;
	/** Encerrado para poupar RAM; a conversa volta ao abrir o card. */
	sleeping?: boolean;
}

export interface AgentQuestion {
	question: string;
	header: string;
	multiSelect: boolean;
	options: Array<{ label: string; description: string }>;
}

export interface AgentRequest {
	id: string;
	kind: "permission" | "question" | "plan";
	title: string;
	/** Texto integral do que será executado ou alterado. */
	detail: string;
	/** O texto não coube: só pode ser aprovado no terminal, onde aparece inteiro. */
	truncated: boolean;
	questions: AgentQuestion[];
}

export type AgentDecision =
	| { behavior: "allow" }
	/** `message` diz ao agente o que mudar. */
	| { behavior: "deny"; message?: string }
	| { behavior: "answer"; answers: Record<string, string> };

export type AgentTurnOutcome = "running" | "done" | "failed" | "interrupted";

/** Um pedido feito a um agente e o que resultou dele. */
export interface AgentTurn {
	id: string;
	nodeId: string;
	workspaceId: string;
	/** Nome do card quando o pedido foi feito. */
	name: string;
	agent: AgentKind;
	prompt: string;
	message: string;
	startedAt: number;
	endedAt: number | null;
	outcome: AgentTurnOutcome;
	/** Arquivos alterados por ferramentas de edição; não inclui efeitos de comandos. */
	files: string[];
	/** Os de `files` cujas alterações foram registradas. */
	diffs: string[];
	/** Pasta de trabalho, para encurtar os caminhos. */
	cwd: string;
	commands: number;
}

export const AGENT_KINDS = ["claude", "codex", "opencode", "antigravity"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];
export type AgentIntegrationId = Exclude<AgentKind, "claude" | "antigravity">;

export interface AgentIntegration {
	id: AgentIntegrationId;
	name: string;
	enabled: boolean;
	/** Arquivo ou pasta alterada na configuração do usuário. */
	path: string;
	error?: string;
}

export interface TerminalMatch {
	nodeId: string;
	workspaceId: string;
	line: string;
}

export const AGENT_STATE_LABELS: Record<AgentState, string> = {
	waiting: "Precisa de você",
	working: "Trabalhando",
	done: "Terminou",
	idle: "Parado",
};

/** Ordem de atenção: o que depende do usuário vem primeiro. */
export const AGENT_STATE_ORDER: readonly AgentState[] = ["waiting", "done", "working", "idle"];

const OUTPUT_WINDOW_MS = 2_500;
/** Um agente trabalhando anima a tela; silêncio longo indica que o aviso de fim não chegou. */
const STALE_WORKING_MS = 20_000;

export function isAgentState(value: unknown): value is AgentState {
	return typeof value === "string" && Object.hasOwn(AGENT_STATE_LABELS, value);
}

export function resolveAgentState(
	signal: AgentSignal | undefined,
	lastActivityAt: number,
	now: number,
): Pick<AgentActivity, "state" | "source"> {
	if (!signal) {
		return {
			state: now - lastActivityAt < OUTPUT_WINDOW_MS ? "working" : "idle",
			source: "output",
		};
	}
	const quietFor = now - Math.max(lastActivityAt, signal.at);
	if (signal.state === "working" && quietFor > STALE_WORKING_MS) {
		return { state: "idle", source: "hook" };
	}
	return { state: signal.state, source: "hook" };
}

/** Localiza a linha mais recente que contém o termo, sem diferenciar acentos nem maiúsculas. */
export function findLastMatchingLine(text: string, query: string, maxChars = 140): string | null {
	const needle = foldText(query);
	if (!needle) return null;
	const lines = text.split(/[\r\n]+/);
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i]!.replace(/\s+/g, " ").trim();
		const at = foldText(line).indexOf(needle);
		if (at < 0) continue;
		if (line.length <= maxChars) return line;
		const start = Math.max(0, at - 40);
		return `${start > 0 ? "…" : ""}${line.slice(start, start + maxChars)}…`;
	}
	return null;
}

export function foldText(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export interface UsageWindow {
	/** Duração da janela da cota. */
	minutes: number;
	usedPercent: number;
	resetsAt: number;
}

/** Quanto da assinatura de uma conta já foi usado. */
export interface AgentUsage {
	agent: "claude" | "codex";
	account: string;
	windows: UsageWindow[];
	updatedAt: number;
}
