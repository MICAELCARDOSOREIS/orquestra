import type { AppState } from "./types.ts";

export interface StorageReader {
	getItem(key: string): string | null;
}

export interface StorageWriter {
	setItem(key: string, value: string): void;
}

export interface StorageRemover {
	removeItem(key: string): void;
}

/**
 * Chaves centralizadas das preferências locais do canvas e do terminal,
 * preservando os nomes históricos já gravados em `localStorage`.
 */
export const CANVAS_PREF_KEYS = {
	contrast: "orquestra.contrast",
	reduced: "orquestra.reduced",
	grid: "orquestra.grid",
	minimap: "orquestra.minimap",
	hover: "orquestra.hover",
	pan: "orquestra.pan",
	zoom: "orquestra.zoom",
	font: "orquestra.font",
	blink: "orquestra.blink",
	composer: "orquestra.composer",
	miniSidebar: "orquestra.miniSidebar",
	editor: "orquestra.editor",
	layout: "orquestra.layout",
} as const;

export const NOTE_PREF_PREFIXES = [
	"note-preview:",
	"note-size:",
	"note-family:",
	"note-mono:",
] as const;

/**
 * Retorna as quatro chaves de preferência local associadas a uma nota,
 * preservando os prefixos históricos gravados em `localStorage`.
 */
export function getNotePrefKeys(noteId: string): [string, string, string, string] {
	return [
		`${NOTE_PREF_PREFIXES[0]}${noteId}`,
		`${NOTE_PREF_PREFIXES[1]}${noteId}`,
		`${NOTE_PREF_PREFIXES[2]}${noteId}`,
		`${NOTE_PREF_PREFIXES[3]}${noteId}`,
	];
}

/**
 * Remove com segurança todas as chaves de preferência das notas informadas.
 */
export function removeNotePrefs(storage: StorageRemover, noteIds: readonly string[]): void {
	if (!storage || noteIds.length === 0) return;
	for (const noteId of noteIds) {
		if (!noteId) continue;
		for (const key of getNotePrefKeys(noteId)) {
			try {
				storage.removeItem(key);
			} catch {
				// Ignora falha de acesso ao storage (ex.: contexto restrito ou indisponível).
			}
		}
	}
}

/**
 * Lê e desserializa um valor JSON do storage, devolvendo `fallback` se a chave
 * não existir, o JSON estiver corrompido ou o storage lançar erro.
 */
export function safeReadStorageJson<T>(storage: StorageReader, key: string, fallback: T): T {
	try {
		const raw = storage.getItem(key);
		if (raw === null) return fallback;
		const parsed: unknown = JSON.parse(raw);
		if (parsed === null || parsed === undefined) return fallback;
		return parsed as T;
	} catch {
		return fallback;
	}
}

/**
 * Lê uma string do storage com fallback seguro contra indisponibilidade.
 */
export function safeReadStorageString(storage: StorageReader, key: string, fallback: string): string {
	try {
		const raw = storage.getItem(key);
		return raw === null ? fallback : raw;
	} catch {
		return fallback;
	}
}

/**
 * Lê um booleano (`"true"` / `"false"`) do storage, retornando `fallback`
 * para valores ausentes ou inválidos.
 */
export function safeReadStorageBool(storage: StorageReader, key: string, fallback: boolean): boolean {
	try {
		const raw = storage.getItem(key);
		if (raw === "true") return true;
		if (raw === "false") return false;
		return fallback;
	} catch {
		return fallback;
	}
}

/**
 * Lê um número finito do storage e aplica limites opcionais (`min`, `max`).
 */
export function safeReadStorageNumber(
	storage: StorageReader,
	key: string,
	fallback: number,
	min?: number,
	max?: number,
): number {
	try {
		const raw = storage.getItem(key);
		if (raw === null || raw.trim() === "") return fallback;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed)) return fallback;
		let value = parsed;
		if (min !== undefined) value = Math.max(min, value);
		if (max !== undefined) value = Math.min(max, value);
		return value;
	} catch {
		return fallback;
	}
}

/**
 * Grava uma chave no storage ignorando falhas de cota ou contextos restritos.
 */
export function safeWriteStorage(storage: StorageWriter, key: string, value: string): void {
	try {
		storage.setItem(key, value);
	} catch {
		// Ignora falha de acesso/cota no storage.
	}
}

export const defaults = {
	confirmExit: false,
	tray: false,
	restore: true,
	persist: false,
	updates: false,
	flash: false,
	badge: false,
	turns: false,
	questions: false,
	floors: false,
	pullRequests: false,
};
export type Preferences = typeof defaults;
export function sanitizePreferences(input: unknown): Preferences {
	const prefs = { ...defaults };
	if (input && typeof input === "object") {
		for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
			const value = (input as Record<string, unknown>)[key];
			if (typeof value === "boolean") prefs[key] = value;
		}
	}
	return prefs;
}

export function changes(before: AppState, after: AppState) {
	const events: { key: "turns" | "questions" | "floors" | "pullRequests"; body: string }[] = [];
	for (const ws of after.workspaces) {
		const prev = before.workspaces.find((w) => w.id === ws.id);
		if (!prev || prev === ws) continue;
		for (const floor of ws.floors) {
			const old = prev.floors.find((f) => f.id === floor.id);
			if (!old) {
				if (["blocked", "review"].includes(floor.statusState)) {
					events.push({ key: "floors", body: floor.name + " precisa de atenção." });
				}
				if (floor.prNumber) {
					events.push({ key: "pullRequests", body: "Mudança no andar do PR #" + floor.prNumber });
				}
				continue;
			}
			if (old.statusState !== floor.statusState && ["blocked", "review"].includes(floor.statusState))
				events.push({ key: "floors", body: floor.name + " precisa de atenção." });
			if (floor.prNumber && (floor.prNumber !== old.prNumber || floor.statusState !== old.statusState))
				events.push({ key: "pullRequests", body: "Mudança no andar do PR #" + floor.prNumber });
		}
		for (const node of ws.nodes) {
			if (node.kind !== "terminal" || !node.threads) continue;
			const old = prev.nodes.find((n) => n.id === node.id);
			if (old?.kind !== "terminal") continue;
			for (const color of Object.keys(node.threads) as (keyof typeof node.threads)[]) {
				const list = node.threads[color] ?? [];
				const prevIds = new Set((old.threads?.[color] ?? []).map((m) => m.id));
				for (const msg of list) {
					if (!msg || msg.role !== "agent" || msg.progress || prevIds.has(msg.id)) continue;
					events.push(
						msg.question
							? { key: "questions", body: node.name + " fez uma pergunta." }
							: { key: "turns", body: node.name + " respondeu." },
					);
				}
			}
		}
	}
	return events;
}
