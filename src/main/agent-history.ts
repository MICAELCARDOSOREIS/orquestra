/**
 * Histórico do que cada agente fez, um registro por pedido. Fica só neste computador, em arquivo
 * próprio (0600), limitado em quantidade e tamanho.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentChange } from "./agent-changes.ts";
import type { AgentKind, AgentTurn, AgentTurnOutcome } from "../shared/agent-activity.ts";

const MAX_TURNS = 200;
const MAX_FILES = 100;
const MAX_PROMPT = 600;
const MAX_MESSAGE = 2_000;
const MAX_FILE_DIFF = 20_000;
/** Só os pedidos mais recentes guardam o conteúdo alterado. */
const MAX_TOTAL_DIFF = 2_000_000;
const SAVE_DELAY_MS = 1_000;

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…` : value);

interface StoredTurn extends AgentTurn {
	/** Identificador do turno no próprio agente: avisos em segundo plano podem chegar fora de ordem. */
	ref?: string;
	changes: Record<string, string>;
}

function isTurn(value: unknown): value is StoredTurn {
	if (!value || typeof value !== "object") return false;
	const t = value as StoredTurn;
	return (
		[t.id, t.nodeId, t.workspaceId, t.name, t.agent, t.prompt, t.message, t.outcome].every(
			(v) => typeof v === "string",
		) &&
		typeof t.startedAt === "number" &&
		typeof t.commands === "number" &&
		Array.isArray(t.files) &&
		t.files.every((f) => typeof f === "string")
	);
}

export class AgentHistory {
	readonly #file: string | null;
	#turns: StoredTurn[] = [];
	#timer: NodeJS.Timeout | null = null;

	constructor(file: string | null) {
		this.#file = file;
		if (!file) return;
		try {
			const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
			if (Array.isArray(parsed)) {
				this.#turns = parsed
					.filter(isTurn)
					.slice(0, MAX_TURNS)
					.map((turn) => ({ ...turn, cwd: turn.cwd ?? "", changes: turn.changes ?? {} }));
			}
		} catch {
			// Sem histórico ou arquivo ilegível: começa vazio.
		}
		// O app foi fechado no meio do turno: o fim dele não será mais avisado.
		for (const turn of this.#turns) {
			if (turn.outcome === "running") {
				turn.outcome = "interrupted";
				turn.endedAt ??= turn.startedAt;
			}
		}
	}

	/** Do mais recente para o mais antigo. */
	list(): AgentTurn[] {
		return this.#turns.map(({ ref: _ref, changes, ...turn }) => ({
			...turn,
			files: [...turn.files],
			diffs: Object.keys(changes),
		}));
	}

	diff(turnId: string, file: string): string | null {
		const changes = this.#turns.find((t) => t.id === turnId)?.changes;
		return changes && Object.hasOwn(changes, file) ? changes[file]! : null;
	}

	begin(
		at: Pick<AgentTurn, "nodeId" | "workspaceId" | "name" | "cwd"> & { agent: AgentKind },
		prompt: string,
		ref: string,
		now = Date.now(),
	): void {
		// Mensagem enviada durante o trabalho entra no mesmo turno.
		const open = this.#open(at.nodeId);
		if (open && ref && open.ref === ref) return;
		if (open) this.#close(open, "interrupted", now);
		this.#turns.unshift({
			...at,
			id: crypto.randomUUID(),
			ref,
			prompt: clip(prompt.trim(), MAX_PROMPT),
			message: "",
			startedAt: now,
			endedAt: null,
			outcome: "running",
			files: [],
			diffs: [],
			changes: {},
			commands: 0,
		});
		this.#turns.length = Math.min(this.#turns.length, MAX_TURNS);
		this.#save();
	}

	addWork(nodeId: string, ref: string, changes: readonly AgentChange[], command: boolean): void {
		const turn =
			(ref && this.#turns.find((t) => t.nodeId === nodeId && t.ref === ref)) || this.#open(nodeId);
		if (!turn) return;
		if (command) turn.commands++;
		for (const { file, diff } of changes) {
			if (!turn.files.includes(file)) {
				if (turn.files.length >= MAX_FILES) continue;
				turn.files.push(file);
			}
			if (!diff) continue;
			const before = turn.changes[file];
			turn.changes[file] = clip(before ? `${before}\n${diff}` : diff, MAX_FILE_DIFF);
		}
		this.#trimChanges();
		this.#save();
	}

	end(nodeId: string, outcome: AgentTurnOutcome, message = "", now = Date.now()): void {
		const turn = this.#open(nodeId);
		if (!turn) return;
		turn.message = clip(message.trim(), MAX_MESSAGE);
		this.#close(turn, outcome, now);
		this.#save();
	}

	clear(): void {
		this.#turns = this.#turns.filter((t) => t.outcome === "running");
		this.#save();
		this.flush();
	}

	flush(): void {
		if (!this.#timer || !this.#file) return;
		clearTimeout(this.#timer);
		this.#timer = null;
		try {
			const tmp = `${this.#file}.tmp`;
			fs.mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
			fs.writeFileSync(tmp, JSON.stringify(this.#turns), { mode: 0o600 });
			fs.renameSync(tmp, this.#file);
		} catch (err) {
			console.error("[agentes] não foi possível gravar o histórico:", err);
		}
	}

	#trimChanges(): void {
		let total = 0;
		for (const turn of this.#turns) {
			total += Object.values(turn.changes).reduce((sum, diff) => sum + diff.length, 0);
			if (total > MAX_TOTAL_DIFF) turn.changes = {};
		}
	}

	#open(nodeId: string): StoredTurn | undefined {
		return this.#turns.find((t) => t.nodeId === nodeId && t.outcome === "running");
	}

	#close(turn: StoredTurn, outcome: AgentTurnOutcome, now: number): void {
		turn.outcome = outcome;
		turn.endedAt = now;
	}

	#save(): void {
		if (!this.#file || this.#timer) return;
		this.#timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
		this.#timer.unref();
	}
}
