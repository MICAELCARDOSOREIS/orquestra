/**
 * Histórico recente e favoritos de comandos do modal "App Linux embutido".
 * Persistido em `localStorage` com limite enxuto e acesso seguro.
 */

export interface LinuxAppHistoryEntry {
	command: string;
	name?: string;
	width: number;
	height: number;
	isolatedProfile?: boolean;
	favorite?: boolean;
	lastUsedAt: number;
}

const STORAGE_KEY = "orquestra.linux-app.history.v1";
const MAX_RECENT = 10;

export function loadLinuxAppHistory(): LinuxAppHistoryEntry[] {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter(
				(item): item is LinuxAppHistoryEntry =>
					Boolean(item) &&
					typeof item.command === "string" &&
					item.command.trim().length > 0 &&
					typeof item.width === "number" &&
					typeof item.height === "number",
			)
			.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.lastUsedAt - a.lastUsedAt);
	} catch {
		return [];
	}
}

function saveLinuxAppHistory(entries: LinuxAppHistoryEntry[]): LinuxAppHistoryEntry[] {
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
	} catch {
		// armazenamento cheio/indisponível
	}
	return entries;
}

export function recordLinuxAppHistory(entry: Omit<LinuxAppHistoryEntry, "lastUsedAt" | "favorite">): LinuxAppHistoryEntry[] {
	const existing = loadLinuxAppHistory();
	const prev = existing.find((e) => e.command === entry.command);
	const merged: LinuxAppHistoryEntry = {
		...entry,
		favorite: prev?.favorite ?? false,
		lastUsedAt: Date.now(),
	};
	const rest = existing.filter((e) => e.command !== entry.command);
	const favorites = rest.filter((e) => e.favorite);
	const recents = rest.filter((e) => !e.favorite);
	const next = [merged, ...favorites, ...recents].slice(
		0,
		MAX_RECENT + favorites.length + (merged.favorite ? 1 : 0),
	);
	next.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.lastUsedAt - a.lastUsedAt);
	return saveLinuxAppHistory(next);
}

export function toggleLinuxAppFavorite(command: string): LinuxAppHistoryEntry[] {
	const existing = loadLinuxAppHistory();
	const next = existing.map((e) =>
		e.command === command ? { ...e, favorite: !e.favorite } : e,
	);
	next.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.lastUsedAt - a.lastUsedAt);
	return saveLinuxAppHistory(next);
}

export function removeLinuxAppHistory(command: string): LinuxAppHistoryEntry[] {
	const next = loadLinuxAppHistory().filter((e) => e.command !== command);
	return saveLinuxAppHistory(next);
}
