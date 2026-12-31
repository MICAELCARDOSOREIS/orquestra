/**
 * Constantes, validações, parsing e resolvedores compartilhados do servidor IPC.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
	AgentRole,
	AppState,
	Band,
	CanvasEdge,
	CanvasNode,
	ChatThreadColor,
	Floor,
	FloorStatusState,
	RoutineSchedule,
	Space,
	TerminalPreset,
	Workspace,
} from "../../shared/types.ts";
import { parseHumanDuration } from "../routines.ts";


export const MAX_LINE_BYTES = 1024 * 1024;
export const MAX_SAY_FILE_BYTES = 256 * 1024;
export const MAX_NOTIFY_CHARS = 500;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
export const NOTE_EXT_RE = /\.(md|txt|markdown)$/i;
export const SAFE_PROXY_HOST_LIST_RE = /^[a-zA-Z0-9.,*:\-_<>[\]/\s]+$/;

const MAESTRI_COLOR_MAP: Readonly<Record<string, string>> = {
	blue: "#3b82f6",
	red: "#ef4444",
	yellow: "#eab308",
	green: "#22c55e",
	purple: "#a855f7",
	orange: "#f97316",
	pink: "#ec4899",
	teal: "#14b8a6",
	cyan: "#06b6d4",
	white: "#f8fafc",
	charcoal: "#334155",
	slate: "#64748b",
	midnight: "#1e293b",
};

const MAESTRI_NOTE_COLOR_MAP: Readonly<Record<string, string>> = {
	...MAESTRI_COLOR_MAP,
	yellow: "#fff9c4",
};

export function resolveNamedColor(
	raw: unknown,
	kind: "default" | "note" = "default",
): string | null | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	const lower = trimmed.toLowerCase();
	if (lower === "none" || lower === "default") return null;
	if (HEX_COLOR_RE.test(trimmed)) return trimmed;
	const table = kind === "note" ? MAESTRI_NOTE_COLOR_MAP : MAESTRI_COLOR_MAP;
	return table[lower];
}

export function parseToggleBoolean(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value === "string") {
		const lower = value.trim().toLowerCase();
		if (lower === "on" || lower === "true" || lower === "1") return true;
		if (lower === "off" || lower === "false" || lower === "0") return false;
	}
	return undefined;
}

export function isValidProxyUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (!trimmed || /[\s;,\x00-\x1f\x7f]/.test(trimmed)) return false;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "socks5:") {
			return false;
		}
		if (!parsed.hostname || !parsed.port) return false;
		const port = Number(parsed.port);
		if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
		if (parsed.username || parsed.password) return false;
		return true;
	} catch {
		return false;
	}
}

export function parseLocalDateBoundary(raw: string, endOfDay: boolean): number {
	const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
	if (dateOnly) {
		const year = Number(dateOnly[1]);
		const month = Number(dateOnly[2]);
		const day = Number(dateOnly[3]);
		return endOfDay
			? new Date(year, month - 1, day, 23, 59, 59, 999).getTime()
			: new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
	}
	return Date.parse(raw);
}

export const VALID_THREADS_LIST: readonly ChatThreadColor[] = [
	"blue",
	"purple",
	"pink",
	"red",
	"orange",
	"yellow",
	"green",
];
const VALID_THREADS = new Set<ChatThreadColor>(VALID_THREADS_LIST);
export const PORTAL_BRIDGE_VERBS = new Set([
	"snapshot",
	"click",
	"fill",
	"type",
	"key",
	"focus",
	"clear",
	"hover",
	"scroll",
	"scrollintoview",
	"select",
	"selectall",
	"drag",
	"upload",
	"check",
	"uncheck",
	"text",
	"html",
	"evaluate",
	"wait",
	"screenshot",
	"back",
	"forward",
	"reload",
	"info",
	"resize",
	"ua",
	"logs-start",
	"logs",
]);
export const ANDROID_PORTAL_VERBS = new Set([
	"tap",
	"swipe",
	"button",
	"home",
	"lock",
	"launch",
	"terminate",
	"rotate",
	"shutdown",
	"a11y",
	"snapshot",
	"type",
	"screenshot",
]);
export const ARRANGE_GAP = 32;

export function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomBytes(4).toString("hex")}`;
}

export function asString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function asRawString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function asBoolean(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

export function asStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim());
}

export function nextZIndex(nodes: readonly CanvasNode[]): number {
	let max = 0;
	for (const n of nodes) {
		if (n.zIndex > max) max = n.zIndex;
	}
	return max + 1;
}

export function deriveNoteTitle(content: string, fallback: string): string {
	const firstLine = content
		.split(/\r?\n/)
		.map((l) => l.replace(/^#+\s*/, "").trim())
		.find((l) => l.length > 0);
	if (!firstLine) return fallback;
	return firstLine.slice(0, 60);
}

export function normalizeThread(raw: unknown, fallback: ChatThreadColor = "blue"): ChatThreadColor {
	if (typeof raw === "string") {
		const lower = raw.trim().toLowerCase() as ChatThreadColor;
		if (VALID_THREADS.has(lower)) return lower;
	}
	return fallback;
}

export function normalizePortalUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: false, error: "URL vazia." };
	const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
	try {
		const parsed = new URL(withScheme);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return { ok: false, error: `Protocolo de URL não permitido: ${parsed.protocol}` };
		}
		return {
			ok: true,
			url: parsed.toString().replace(/\/$/, "") === withScheme ? withScheme : parsed.toString(),
		};
	} catch {
		return { ok: false, error: `URL inválida: '${raw}'.` };
	}
}

export function decodeRawEscapes(input: string): string {
	return input.replace(/\\(x[0-9a-fA-F]{2}|[nrte\\])/g, (_match, seq: string) => {
		if (seq === "n") return "\n";
		if (seq === "r") return "\r";
		if (seq === "t") return "\t";
		if (seq === "e") return "\x1b";
		if (seq === "\\") return "\\";
		if (seq.startsWith("x")) {
			return String.fromCharCode(Number.parseInt(seq.slice(1), 16));
		}
		return seq;
	});
}

export function parseSchedule(raw: unknown): RoutineSchedule | null {
	if (!raw || typeof raw !== "object") return null;
	const s = raw as Record<string, unknown>;
	if (s.kind === "every") {
		const intervalCandidate =
			s.intervalSeconds !== undefined
				? parseHumanDuration(s.intervalSeconds as string | number)
				: s.every !== undefined
					? parseHumanDuration(s.every as string | number)
					: null;
		// Alinhado com store.ts (sanitizeSchedule exige intervalSeconds >= 10).
		if (!intervalCandidate || intervalCandidate < 10) return null;
		return { kind: "every", intervalSeconds: Math.floor(intervalCandidate) };
	}
	if (s.kind === "daily") {
		const time = asString(s.time);
		if (!time) return null;
		return { kind: "daily", time };
	}
	if (s.kind === "weekly") {
		const time = asString(s.time);
		const days = Array.isArray(s.days)
			? s.days.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
			: [];
		if (!time || days.length === 0) return null;
		return { kind: "weekly", days, time };
	}
	if (s.kind === "once") {
		const at = asString(s.at);
		if (!at || Number.isNaN(Date.parse(at))) return null;
		return { kind: "once", at };
	}
	return null;
}

export function isFloorStatusState(value: unknown): value is FloorStatusState {
	return (
		value === "idle" ||
		value === "working" ||
		value === "blocked" ||
		value === "review" ||
		value === "done"
	);
}

export function resolveWorkspace(
	state: AppState,
	workspaceRef?: string,
	callerNodeId?: string,
): Workspace | undefined {
	if (workspaceRef) {
		const byId = state.workspaces.find((w) => w.id === workspaceRef);
		if (byId) return byId;
		const lower = workspaceRef.toLowerCase();
		const byName = state.workspaces.find((w) => w.name.toLowerCase() === lower);
		if (byName) return byName;
	}
	if (callerNodeId) {
		const owner = state.workspaces.find((w) => w.nodes.some((n) => n.id === callerNodeId));
		if (owner) return owner;
	}
	return state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0];
}

export function findNodeAnywhere(
	state: AppState,
	nodeId: string,
): { workspace: Workspace; node: CanvasNode } | null {
	for (const ws of state.workspaces) {
		const node = ws.nodes.find((n) => n.id === nodeId);
		if (node) return { workspace: ws, node };
	}
	return null;
}

export function resolveNode(
	state: AppState,
	ws: Workspace,
	ref: string,
	kind?: CanvasNode["kind"],
): { workspace: Workspace; node: CanvasNode } | null {
	const atIdx = ref.indexOf(" @ ");
	if (atIdx !== -1) {
		const nodeName = ref.slice(0, atIdx).trim();
		const targetScope = ref.slice(atIdx + 3).trim();
		const gtIdx = targetScope.indexOf(" > ");
		if (gtIdx !== -1) {
			const spaceName = targetScope.slice(0, gtIdx).trim();
			const wsName = targetScope.slice(gtIdx + 3).trim();
			const sp = resolveSpace(state, spaceName);
			if (sp) {
				const lowerWs = wsName.toLowerCase();
				const otherWs = state.workspaces.find(
					(w) => w.spaceId === sp.id && (w.id === wsName || w.name.toLowerCase() === lowerWs),
				);
				if (otherWs) return resolveNode(state, otherWs, nodeName, kind);
			}
		}
		const otherWs = resolveWorkspace(state, targetScope);
		if (otherWs) {
			return resolveNode(state, otherWs, nodeName, kind);
		}
	}

	const pool = kind ? ws.nodes.filter((n) => n.kind === kind) : ws.nodes;
	const byId = pool.find((n) => n.id === ref);
	if (byId) return { workspace: ws, node: byId };

	const lower = ref.toLowerCase();
	const byName = pool.find((n) => n.name.toLowerCase() === lower);
	if (byName) return { workspace: ws, node: byName };

	return null;
}

export function resolveFloor(ws: Workspace, ref?: string): Floor | undefined {
	if (!ref) {
		return ws.floors.find((f) => f.id === ws.activeFloorId) ?? ws.floors[0];
	}
	const byId = ws.floors.find((f) => f.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return ws.floors.find((f) => f.name.toLowerCase() === lower || f.branch?.toLowerCase() === lower);
}

export async function savePrivateCapture(raw: string, prefix: string): Promise<{ path: string; savedBytes: number }> {
	const cleaned = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim();
	const buf = Buffer.from(cleaned, "base64");
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-captures-"));
	const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "portal";
	const fileName = `${safePrefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}.png`;
	const filePath = path.join(dir, fileName);
	await fs.writeFile(filePath, buf, { flag: "wx", mode: 0o600 });
	return { path: filePath, savedBytes: buf.length };
}

export function resolveGroundFloor(ws: Workspace): Floor | undefined {
	return ws.floors.find((f) => f.isGround) ?? ws.floors[0];
}

export function resolveBand(ws: Workspace, ref: string): Band | undefined {
	const byId = ws.bands.find((b) => b.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return ws.bands.find((b) => b.name.toLowerCase() === lower);
}

export function resolveRole(state: AppState, ref: string): AgentRole | undefined {
	const byId = state.roles.find((r) => r.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.roles.find((r) => r.name.toLowerCase() === lower);
}

export function resolvePreset(state: AppState, ref: string): TerminalPreset | undefined {
	const byId = state.presets.find((p) => p.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.presets.find((p) => p.id.toLowerCase() === lower || p.label.toLowerCase() === lower);
}

export function resolveSpace(state: AppState, ref: string): Space | undefined {
	const byId = state.spaces.find((s) => s.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.spaces.find((s) => s.name.toLowerCase() === lower);
}

export function addEdgeIfMissing(ws: Workspace, fromId: string, toId: string, bandName?: string): CanvasEdge {
	const existing = ws.edges.find(
		(e) =>
			(e.fromId === fromId && e.toId === toId) || (e.fromId === toId && e.toId === fromId),
	);
	if (existing) {
		if (bandName) existing.bandName = bandName;
		return existing;
	}
	const edge: CanvasEdge = {
		id: makeId("edge"),
		fromId,
		toId,
		...(bandName ? { bandName } : {}),
	};
	ws.edges.push(edge);
	return edge;
}

export function ensureBandConnections(ws: Workspace, band: Band): void {
	for (let i = 0; i < band.memberIds.length; i++) {
		for (let j = i + 1; j < band.memberIds.length; j++) {
			const a = band.memberIds[i]!;
			const b = band.memberIds[j]!;
			addEdgeIfMissing(ws, a, b, band.name);
		}
	}
}

export function buildTransitiveNoteTree(ws: Workspace, startIds: Set<string>): Array<{ id: string; name: string; depth: number; viaId: string }> {
	const visited = new Set<string>(startIds);
	const queue: Array<{ nodeId: string; depth: number }> = [];
	for (const id of startIds) {
		const node = ws.nodes.find((n) => n.id === id);
		if (node?.kind === "note") {
			queue.push({ nodeId: id, depth: 0 });
		}
	}

	const tree: Array<{ id: string; name: string; depth: number; viaId: string }> = [];
	while (queue.length > 0) {
		const { nodeId, depth } = queue.shift()!;
		for (const edge of ws.edges) {
			const neighborId =
				edge.fromId === nodeId ? edge.toId : edge.toId === nodeId ? edge.fromId : null;
			if (!neighborId || visited.has(neighborId)) continue;
			const neighbor = ws.nodes.find((n) => n.id === neighborId);
			if (!neighbor || neighbor.kind !== "note") continue;
			visited.add(neighborId);
			tree.push({ id: neighbor.id, name: neighbor.name, depth: depth + 1, viaId: nodeId });
			queue.push({ nodeId: neighborId, depth: depth + 1 });
		}
	}
	return tree;
}

export function renderAsciiMap(nodes: readonly CanvasNode[]): string {
	if (nodes.length === 0) return "(canvas vazio)";
	const cols = 64;
	const rows = 20;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const n of nodes) {
		minX = Math.min(minX, n.x);
		minY = Math.min(minY, n.y);
		maxX = Math.max(maxX, n.x + n.width);
		maxY = Math.max(maxY, n.y + n.height);
	}
	const spanX = Math.max(1, maxX - minX);
	const spanY = Math.max(1, maxY - minY);
	const grid: string[][] = Array.from({ length: rows }, () => Array.from({ length: cols }, () => " "));

	for (const n of nodes) {
		const cx = Math.min(cols - 1, Math.max(0, Math.floor(((n.x - minX) / spanX) * (cols - 10))));
		const cy = Math.min(rows - 1, Math.max(0, Math.floor(((n.y - minY) / spanY) * (rows - 1))));
		const tag = n.kind === "terminal" ? "T" : n.kind === "note" ? "N" : n.kind === "portal" ? "P" : n.kind === "files" ? "F" : "X";
		const label = `[${tag}:${n.name.slice(0, 10)}]`;
		for (let i = 0; i < label.length && cx + i < cols; i++) {
			grid[cy]![cx + i] = label[i]!;
		}
	}
	return grid.map((r) => r.join("").replace(/\s+$/, "")).filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1]!.length > 0)).join("\n");
}

export function isPrivilegedAction(action: string, subaction?: string): boolean {
	if (action === "recruit" || action === "delegate" || action === "restore" || action === "dismiss" || action === "band" || action === "connect") {
		return true;
	}
	if (action === "board" && subaction === "write") return true;
	if (
		action === "floor" &&
		(subaction === "create" ||
			subaction === "delete" ||
			subaction === "land" ||
			subaction === "load" ||
			subaction === "unload" ||
			subaction === "set-dir")
	) {
		return true;
	}
	if (
		action === "workspace" &&
		(subaction === "create" ||
			subaction === "rename" ||
			subaction === "move" ||
			subaction === "delete" ||
			subaction === "unload")
	) {
		return true;
	}
	if (
		action === "routine" &&
		(subaction === "create" ||
			subaction === "edit" ||
			subaction === "run" ||
			subaction === "enable" ||
			subaction === "disable" ||
			subaction === "delete")
	) {
		return true;
	}
	if (
		action === "partitura" &&
		(subaction === "create" ||
			subaction === "update" ||
			subaction === "insert" ||
			subaction === "delete")
	) {
		return true;
	}
	if (
		action === "space" &&
		(subaction === "create" ||
			subaction === "edit" ||
			subaction === "delete" ||
			subaction === "move")
	) {
		return true;
	}
	if (action === "preset" && (subaction === "create" || subaction === "set" || subaction === "delete")) {
		return true;
	}
	if (
		action === "role" &&
		(subaction === "create" ||
			subaction === "write" ||
			subaction === "edit" ||
			subaction === "delete" ||
			subaction === "assign")
	) {
		return true;
	}
	return false;
}

export function getAllowedRoots(state: AppState): string[] {
	const roots = new Set<string>();
	for (const ws of state.workspaces) {
		if (ws.rootDir) roots.add(path.resolve(ws.rootDir));
		for (const f of ws.floors) {
			if (f.dirPath) roots.add(path.resolve(f.dirPath));
		}
	}
	return [...roots];
}
