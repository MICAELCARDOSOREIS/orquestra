import type { AppState } from "./types.ts";

export interface StorageReader {
	getItem(key: string): string | null;
}

export interface StorageRemover {
	removeItem(key: string): void;
}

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

export const defaults = {
	confirmExit: false,
	tray: false,
	restore: true,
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
					events.push({ key: "pullRequests", body: "Mudança no floor do PR #" + floor.prNumber });
				}
				continue;
			}
			if (old.statusState !== floor.statusState && ["blocked", "review"].includes(floor.statusState))
				events.push({ key: "floors", body: floor.name + " precisa de atenção." });
			if (floor.prNumber && (floor.prNumber !== old.prNumber || floor.statusState !== old.statusState))
				events.push({ key: "pullRequests", body: "Mudança no floor do PR #" + floor.prNumber });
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
