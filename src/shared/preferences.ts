import type { AppState } from "./types.ts";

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
