import { deepEqual, mergeThreeWay } from "../../../../../shared/state-merge.ts";
import type { AppState, CanvasNode, Workspace } from "../../../../../shared/types.ts";

const MAX_ENTRIES = 60;
const MERGE_WINDOW_MS = 600;

/** Mudanças de navegação, de sessão ou feitas pelo sistema: não fazem parte do que se desfaz. */
const IGNORED_KEYS = [
	"zIndex",
	"unloaded",
	"lastSessionId",
	"threads",
	"activeThread",
	"url",
	"linkedFilePath",
	"selectedFile",
] as const;

type Content = Pick<Workspace, "nodes" | "edges" | "bands" | "drawings">;

interface Entry {
	scope: string;
	before: Content;
	after: Content;
	/** Cards e campos alterados; edições iguais e seguidas viram um passo só. */
	signature: string;
	gesture: number | null;
	at: number;
}

const contentOf = (ws: Workspace): Content => ({
	nodes: ws.nodes,
	edges: ws.edges,
	bands: ws.bands ?? [],
	drawings: ws.drawings ?? [],
});

const activeOf = (state: AppState): Workspace | undefined =>
	state.workspaces.find((w) => w.id === state.activeWorkspaceId);

const scopeOf = (ws: Workspace): string => `${ws.id}:${ws.activeFloorId}`;

const hasSession = (node: CanvasNode): boolean => node.kind === "terminal" || node.kind === "portal";

function diffSignature(before: Content, after: Content): string {
	const parts: string[] = [];
	const previous = new Map(before.nodes.map((n) => [n.id, n]));
	for (const node of after.nodes) {
		const old = previous.get(node.id);
		previous.delete(node.id);
		if (old === node) continue;
		if (!old) {
			parts.push(`+${node.id}`);
			continue;
		}
		const a = old as unknown as Record<string, unknown>;
		const b = node as unknown as Record<string, unknown>;
		const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
			(key) => !(IGNORED_KEYS as readonly string[]).includes(key) && !deepEqual(a[key], b[key]),
		);
		if (keys.length) parts.push(`${node.id}:${keys.sort().join(",")}`);
	}
	for (const id of previous.keys()) parts.push(`-${id}`);
	for (const key of ["edges", "bands", "drawings"] as const) {
		if (before[key] !== after[key] && !deepEqual(before[key], after[key])) parts.push(key);
	}
	return parts.sort().join("|");
}

/** Troca `from` por `to` sobre o estado atual, preservando o que mudou por fora (agentes, CLI). */
function applyChange(current: Content, from: Content, to: Content): Content {
	const fromById = new Map(from.nodes.map((n) => [n.id, n]));
	const target: Content = {
		...to,
		nodes: to.nodes.map((node) => {
			const old = fromById.get(node.id) as unknown as Record<string, unknown> | undefined;
			if (!old) return node;
			const copy = { ...node } as unknown as Record<string, unknown>;
			for (const key of IGNORED_KEYS) {
				if (key in old) copy[key] = old[key];
				else delete copy[key];
			}
			return copy as unknown as CanvasNode;
		}),
	};
	const merged = mergeThreeWay(from, target, current);
	// Desfazer nunca encerra um terminal ou portal: isso exige fechar o card.
	const kept = current.nodes.filter(
		(node) => hasSession(node) && !merged.nodes.some((n) => n.id === node.id),
	);
	const nodes = kept.length ? [...merged.nodes, ...kept] : merged.nodes;
	const ids = new Set(nodes.map((n) => n.id));
	return {
		...merged,
		nodes,
		edges: merged.edges.filter((e) => ids.has(e.fromId) && ids.has(e.toId)),
	};
}

/** Desfazer e refazer do canvas, separado por workspace e andar. */
export class WorkspaceHistory {
	#past: Entry[] = [];
	#future: Entry[] = [];

	record(
		beforeState: AppState,
		afterState: AppState,
		gesture: number | null,
		now = Date.now(),
	): void {
		const before = activeOf(beforeState);
		const after = activeOf(afterState);
		if (!before || !after || before === after || scopeOf(before) !== scopeOf(after)) return;
		const from = contentOf(before);
		const to = contentOf(after);
		const signature = diffSignature(from, to);
		if (!signature) return;
		const known = new Set(from.nodes.map((n) => n.id));
		if (to.nodes.some((n) => !known.has(n.id) && hasSession(n))) return;

		const scope = scopeOf(after);
		const last = this.#past.at(-1);
		const continues =
			last?.scope === scope &&
			this.#future.length === 0 &&
			(gesture !== null
				? last.gesture === gesture
				: last.gesture === null && last.signature === signature && now - last.at < MERGE_WINDOW_MS);
		this.#future = this.#future.filter((entry) => entry.scope !== scope);
		if (last && continues) {
			last.after = to;
			last.at = now;
			return;
		}
		this.#past.push({ scope, before: from, after: to, signature, gesture, at: now });
		if (this.#past.length > MAX_ENTRIES) this.#past.shift();
	}

	can(state: AppState | null, redo: boolean): boolean {
		const ws = state && activeOf(state);
		if (!ws) return false;
		const scope = scopeOf(ws);
		return (redo ? this.#future : this.#past).some((entry) => entry.scope === scope);
	}

	/** Retira o próximo passo e devolve a função que o aplica ao estado, ou `null` se não há passo. */
	travel(state: AppState, redo: boolean): ((current: AppState) => AppState) | null {
		const ws = activeOf(state);
		if (!ws) return null;
		const scope = scopeOf(ws);
		const [source, target] = redo ? [this.#future, this.#past] : [this.#past, this.#future];
		const index = source.findLastIndex((entry) => entry.scope === scope);
		if (index < 0) return null;
		const [entry] = source.splice(index, 1);
		target.push(entry!);
		// Um passo já percorrido não absorve a próxima edição.
		entry!.at = 0;
		entry!.gesture = null;
		const [from, to] = redo ? [entry!.before, entry!.after] : [entry!.after, entry!.before];
		return (current) => ({
			...current,
			workspaces: current.workspaces.map((w) =>
				w.id === ws.id ? { ...w, ...applyChange(contentOf(w), from, to) } : w,
			),
		});
	}
}
