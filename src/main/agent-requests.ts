/**
 * Pedidos de permissão e perguntas dos agentes à espera de resposta.
 *
 * O hook do agente fica aguardando no socket. A decisão só entra por `decide`, chamado pela
 * interface; nenhum comando da CLI chega até aqui, então um agente não aprova outro.
 * Sem decisão, o hook termina em silêncio e o agente segue com a pergunta dele no terminal.
 */

import crypto from "node:crypto";
import type {
	AgentDecision,
	AgentKind,
	AgentQuestion,
	AgentRequest,
} from "../shared/agent-activity.ts";

const MAX_DETAIL_CHARS = 8_000;
const MAX_PLAN_CHARS = 60_000;
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "apply_patch"]);
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

type Json = Record<string, unknown>;

interface Pending {
	nodeId: string;
	agent: AgentKind;
	toolKey: string;
	input: Json;
	request: AgentRequest;
	settle: (output: Json | null) => void;
}

const isRecord = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** Expõe caracteres invisíveis ou que invertem o texto, para que o pedido não engane quem lê. */
export function revealHidden(value: string): string {
	return value
		.replace(/\r\n/g, "\n")
		.replace(
			/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
			(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
		);
}

function parseQuestions(input: Json): AgentQuestion[] | null {
	if (!Array.isArray(input.questions) || input.questions.length === 0) return null;
	const parsed: AgentQuestion[] = [];
	for (const q of input.questions) {
		if (!isRecord(q) || !text(q.question) || !Array.isArray(q.options)) return null;
		parsed.push({
			question: text(q.question),
			header: text(q.header),
			multiSelect: q.multiSelect === true,
			options: q.options
				.filter(isRecord)
				.map((o) => ({ label: text(o.label), description: text(o.description) }))
				.filter((o) => o.label),
		});
	}
	return parsed;
}

const prefixLines = (value: string, prefix: string) =>
	value.replace(/\n$/, "").split("\n").map((line) => `${prefix}${line}`).join("\n");

/** Monta o que o usuário vê; `null` quando o pedido só faz sentido no terminal. */
export function describeRequest(tool: string, input: Json): Omit<AgentRequest, "id"> | null {
	if (tool === "ExitPlanMode") {
		const plan = revealHidden(text(input.plan)).trim();
		if (!plan) return null;
		return {
			kind: "plan",
			title: "Quer aprovação do plano",
			detail: plan.slice(0, MAX_PLAN_CHARS),
			truncated: plan.length > MAX_PLAN_CHARS,
			questions: [],
		};
	}
	if (tool === "AskUserQuestion") {
		const questions = parseQuestions(input);
		if (!questions) return null;
		return { kind: "question", title: "Tem uma pergunta", detail: "", truncated: false, questions };
	}
	let title = `Quer usar ${tool}`;
	let detail: string;
	const file = text(input.file_path) || text(input.notebook_path);
	if (SHELL_TOOLS.has(tool) && text(input.command)) {
		title = tool === "apply_patch" ? "Quer alterar arquivos" : "Quer executar um comando";
		if (input.dangerouslyDisableSandbox === true || input.sandbox_permissions === "require_escalated") {
			title += " sem isolamento";
		}
		detail = text(input.command);
	} else if (EDIT_TOOLS.has(tool) && file) {
		title = "Quer alterar um arquivo";
		const parts = [file];
		const edits = Array.isArray(input.edits) ? input.edits.filter(isRecord) : [input];
		for (const edit of edits) {
			if (edit.replace_all === true) parts.push("(todas as ocorrências)");
			if (text(edit.old_string)) parts.push(prefixLines(text(edit.old_string), "- "));
			const added = text(edit.new_string) || text(edit.new_source) || text(edit.content);
			if (added) parts.push(prefixLines(added, "+ "));
		}
		detail = parts.join("\n");
	} else {
		detail = JSON.stringify(input, null, 2);
	}
	detail = revealHidden(detail);
	return {
		kind: "permission",
		title: revealHidden(title),
		detail: detail.slice(0, MAX_DETAIL_CHARS),
		truncated: detail.length > MAX_DETAIL_CHARS,
		questions: [],
	};
}

/** Resposta no formato que Claude Code e Codex leem do hook `PermissionRequest`. */
function toHookOutput(entry: Pending, decision: AgentDecision): Json {
	const wrap = (value: Json) => ({
		hookSpecificOutput: { hookEventName: "PermissionRequest", decision: value },
	});
	if (decision.behavior === "deny") {
		const reason = decision.message?.trim();
		return wrap({
			behavior: "deny",
			message: reason
				? `O usuário não aprovou e pediu: ${reason}`
				: "O usuário negou este pedido pela Central do Orquestra.",
		});
	}
	if (decision.behavior === "answer") {
		return wrap({
			behavior: "allow",
			updatedInput: { ...entry.input, answers: decision.answers },
		});
	}
	// O Claude Code só dispensa a pergunta dele sobre o plano quando a entrada volta junto.
	return wrap({
		behavior: "allow",
		...(entry.request.kind === "plan" ? { updatedInput: entry.input } : {}),
	});
}

export function toolKey(tool: unknown, input: unknown): string {
	const data = isRecord(input) ? input : {};
	return `${text(tool)}\0${text(data.command) || text(data.file_path) || JSON.stringify(data)}`;
}

export class AgentRequests {
	readonly #pending = new Map<string, Pending>();
	readonly #onChange: () => void;

	constructor(onChange: () => void = () => {}) {
		this.#onChange = onChange;
	}

	/** Aguarda a decisão do usuário; resolve com `null` se o pedido for resolvido em outro lugar. */
	wait(
		nodeId: string,
		agent: AgentKind,
		tool: string,
		input: Json,
		signal?: AbortSignal,
	): Promise<Json | null> {
		const described = describeRequest(tool, input);
		if (!described || signal?.aborted) return Promise.resolve(null);
		const id = crypto.randomUUID();
		return new Promise((resolve) => {
			const abort = () => this.#settle(id, null);
			this.#pending.set(id, {
				nodeId,
				agent,
				toolKey: toolKey(tool, input),
				input,
				request: { id, ...described },
				settle: (output) => {
					signal?.removeEventListener("abort", abort);
					resolve(output);
				},
			});
			signal?.addEventListener("abort", abort, { once: true });
			this.#onChange();
		});
	}

	/** Pedido mais antigo do terminal. */
	current(nodeId: string): AgentRequest | undefined {
		for (const entry of this.#pending.values()) {
			if (entry.nodeId === nodeId) return entry.request;
		}
		return undefined;
	}

	/** Decisão do usuário sobre o pedido exato que ele viu. */
	decide(id: string, decision: AgentDecision): string | null {
		const entry = this.#pending.get(id);
		if (!entry) return null;
		const { request } = entry;
		if (decision.behavior === "allow" && (request.kind === "question" || request.truncated)) return null;
		if (decision.behavior === "answer") {
			if (request.kind !== "question") return null;
			if (!request.questions.every((q) => decision.answers[q.question]?.trim())) return null;
		}
		this.#settle(id, toHookOutput(entry, decision));
		return entry.nodeId;
	}

	/** A ferramenta rodou: o pedido dela já foi respondido no terminal. */
	dropTool(nodeId: string, key: string): void {
		for (const [id, entry] of this.#pending) {
			if (entry.nodeId === nodeId && entry.toolKey === key) return this.#settle(id, null);
		}
	}

	drop(nodeId: string, agent?: AgentKind): void {
		for (const [id, entry] of [...this.#pending]) {
			if (entry.nodeId === nodeId && (!agent || entry.agent === agent)) this.#settle(id, null);
		}
	}

	#settle(id: string, output: Json | null): void {
		const entry = this.#pending.get(id);
		if (!entry) return;
		this.#pending.delete(id);
		entry.settle(output);
		this.#onChange();
	}
}
