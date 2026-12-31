/**
 * Pedidos entre agentes guardados em disco (0600), para sobreviverem ao fechamento do app.
 * Quem lê decide o que fazer com eles: nada aqui volta a andar sozinho.
 */

import fs from "node:fs";
import path from "node:path";
import type { AgentTask, AgentTaskState } from "../shared/agent-tasks.ts";

const SAVE_DELAY_MS = 1_000;
const MAX_FINISHED = 50;
/** Texto somado de pedidos e resultados. */
const MAX_TOTAL_CHARS = 4_000_000;
/** Um arquivo maior que isso não foi gravado por nós. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;

const STATES = new Set<AgentTaskState>(["queued", "running", "paused", "done", "failed", "interrupted", "cancelled"]);

/** Pastas e arquivos só do agente até o pedido terminar, em caminhos absolutos. */
export interface TaskAreas {
	root: string;
	paths: string[];
}

export interface StoredTask {
	task: AgentTask;
	kind: "agent" | "shell";
	notify: boolean;
	/** O resultado já chegou a quem pediu, ou não precisa chegar. */
	noticed: boolean;
	/** O agente chegou a receber o pedido alguma vez. */
	started: boolean;
	/** Identificação do turno que ainda estava aberto; vazia se o agente não a informa. */
	turn?: string;
	areas?: TaskAreas;
	idleMs?: number;
}

const isText = (v: unknown): v is string => typeof v === "string";
const isTime = (v: unknown): boolean => v === null || (typeof v === "number" && Number.isFinite(v));
const isTextList = (v: unknown): boolean => Array.isArray(v) && v.every(isText);

function isStored(value: unknown): value is StoredTask {
	if (!value || typeof value !== "object") return false;
	const { task, kind, areas, idleMs, turn } = value as StoredTask;
	if (!task || typeof task !== "object" || (kind !== "agent" && kind !== "shell")) return false;
	return (
		[task.id, task.fromName, task.targetId, task.targetName, task.workspaceId, task.prompt, task.output].every(isText) &&
		[task.fromId, task.detail, turn].every((v) => v === undefined || isText(v)) &&
		STATES.has(task.state) &&
		typeof task.createdAt === "number" &&
		isTime(task.startedAt) &&
		isTime(task.endedAt) &&
		isTextList(task.files) &&
		(areas === undefined || (isText(areas?.root) && isTextList(areas.paths))) &&
		(idleMs === undefined || typeof idleMs === "number")
	);
}

const isFinished = ({ task }: StoredTask): boolean =>
	task.state !== "queued" && task.state !== "running" && task.state !== "paused";

/** O que cabe no arquivo: primeiro o que falta fazer, depois o que não foi entregue, depois o mais novo. */
export function fitToLimit(entries: readonly StoredTask[]): StoredTask[] {
	const rank = (entry: StoredTask) => (!isFinished(entry) ? 0 : entry.noticed ? 2 : 1);
	const ordered = [...entries].sort((a, b) => rank(a) - rank(b) || b.task.createdAt - a.task.createdAt);
	const kept = new Set<StoredTask>();
	let chars = 0;
	let finished = 0;
	for (const entry of ordered) {
		const size = entry.task.prompt.length + entry.task.output.length;
		if (chars + size > MAX_TOTAL_CHARS) continue;
		if (isFinished(entry) && ++finished > MAX_FINISHED) continue;
		chars += size;
		kept.add(entry);
	}
	return entries.filter((entry) => kept.has(entry));
}

export class AgentTasksFile {
	readonly #file: string;
	#timer: NodeJS.Timeout | null = null;
	#read: (() => StoredTask[]) | null = null;

	constructor(file: string) {
		this.#file = file;
	}

	load(): StoredTask[] {
		try {
			if (fs.statSync(this.#file).size > MAX_FILE_BYTES) return [];
			const parsed: unknown = JSON.parse(fs.readFileSync(this.#file, "utf8"));
			if (!Array.isArray(parsed)) return [];
			const seen = new Set<string>();
			return parsed.filter(isStored).filter(({ task }) => !seen.has(task.id) && seen.add(task.id));
		} catch {
			// Sem arquivo ou ilegível: começa vazio.
			return [];
		}
	}

	/** Agrupa as mudanças; o conteúdo só é lido na hora de gravar. */
	save(read: () => StoredTask[]): void {
		this.#read = read;
		if (this.#timer) return;
		this.#timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
		this.#timer.unref();
	}

	flush(): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		const read = this.#read;
		this.#read = null;
		if (!read) return;
		try {
			const tmp = `${this.#file}.tmp`;
			fs.mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
			fs.writeFileSync(tmp, JSON.stringify(fitToLimit(read())), { mode: 0o600 });
			fs.renameSync(tmp, this.#file);
		} catch (err) {
			console.error("[agentes] não foi possível gravar os pedidos:", err);
		}
	}
}
