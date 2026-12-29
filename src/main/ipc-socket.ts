/**
 * Servidor IPC sobre Unix Domain Socket com protocolo NDJSON (permissão 0600 sem janela TOCTOU).
 *
 * Expõe as ações de orquestração do canvas para o CLI (`bin/orquestra-cli.mjs`)
 * e agentes conectados: list, ask, check, say, recall, notify, recruit, dismiss,
 * connect, band, arrange, note, portal, space, workspace, floor, routine,
 * partitura, preset, role e debug.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
	getPortalChromeHeight,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../shared/canvas-math.ts";
import type {
	AgentRole,
	AppState,
	Band,
	CanvasEdge,
	CanvasNode,
	ChatMessage,
	ChatQuestionOption,
	ChatThreadColor,
	Floor,
	FloorStatusState,
	NoteNode,
	Partitura,
	PortalNode,
	RemoteSpaceConfig,
	Routine,
	RoutineSchedule,
	Space,
	TerminalNode,
	TerminalPreset,
	TerminalPresetId,
	Workspace,
} from "../shared/types.ts";
import { assertInsideAllowedRoots } from "./fs-git.ts";
import { sanitizeRemoteSpaceConfig, testRemoteConnection } from "./remote-spaces.ts";
import {
	androidHome,
	androidKey,
	androidLaunch,
	androidLock,
	androidRotate,
	androidScreenshot,
	androidShutdown,
	androidSnapshot,
	androidSwipe,
	androidTap,
	androidTerminate,
	androidType,
	listAndroidDevices,
	type AndroidPortalOptions,
} from "./android-portal.ts";
import {
	createFloorWorktree,
	createPullRequestFloor,
	deleteFloorWorktree,
	getFloorPrChecks,
	landFloorWorktree,
} from "./git-floors.ts";
import type { LinuxAppPortalManager } from "./linux-app-portal.ts";
import type { PtyManager } from "./pty-manager.ts";
import { computeNextFireAt, parseHumanDuration, type RoutineScheduler } from "./routines.ts";
import { createGroundFloor } from "./store.ts";

const MAX_LINE_BYTES = 1024 * 1024;
const MAX_SAY_FILE_BYTES = 256 * 1024;
const MAX_NOTIFY_CHARS = 500;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const NOTE_EXT_RE = /\.(md|txt|markdown)$/i;
const SAFE_PROXY_HOST_LIST_RE = /^[a-zA-Z0-9.,*:\-_<>[\]/\s]+$/;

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

function parseToggleBoolean(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value === "string") {
		const lower = value.trim().toLowerCase();
		if (lower === "on" || lower === "true" || lower === "1") return true;
		if (lower === "off" || lower === "false" || lower === "0") return false;
	}
	return undefined;
}

function isValidProxyUrl(raw: string): boolean {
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

function parseLocalDateBoundary(raw: string, endOfDay: boolean): number {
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

const VALID_THREADS_LIST: readonly ChatThreadColor[] = [
	"blue",
	"purple",
	"pink",
	"red",
	"orange",
	"yellow",
	"green",
];
const VALID_THREADS = new Set<ChatThreadColor>(VALID_THREADS_LIST);
const PORTAL_BRIDGE_VERBS = new Set([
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
const ANDROID_PORTAL_VERBS = new Set([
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
const ARRANGE_GAP = 32;

export interface IpcRequest {
	id?: string;
	action: string;
	subaction?: string;
	callerNodeId?: string;
	token?: string;
	params?: Record<string, unknown>;
}

export interface IpcResponse {
	id?: string;
	ok: boolean;
	data?: unknown;
	error?: string;
}

export interface IpcSocketServerDeps {
	socketPath: string;
	getState: () => AppState | Promise<AppState>;
	saveState: (state: AppState) => AppState | Promise<AppState | void> | void;
	mutateState?: (
		updater: (state: AppState) => AppState | void,
	) => AppState | Promise<AppState | void>;
	ptyManager?: Pick<
		PtyManager,
		| "start"
		| "write"
		| "kill"
		| "killMany"
		| "isRunning"
		| "waitForResponse"
		| "unloadWorkspace"
		| "listActive"
		| "getReplay"
		| "isBusy"
	> & {
		getOffset?: (nodeId: string) => number;
		validateToken?: (nodeId: string, token?: string) => boolean;
		getToken?: (nodeId: string) => string | undefined;
	};
	ensurePtyStarted?: (nodeId: string) => Promise<boolean>;
	executePortalCommand?: (
		nodeId: string,
		verb: string,
		args: Record<string, unknown>,
	) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
	syncRoleFiles?: (workspaceRoot: string, role: AgentRole) => Promise<string>;
	setProxyAuth?: (partition: string, username: string, password: string) => void;
	clearProxyAuth?: (partition: string) => void;
	routineScheduler?: Pick<RoutineScheduler, "runNow">;
	linuxAppManager?: Pick<
		LinuxAppPortalManager,
		| "check"
		| "start"
		| "stop"
		| "maximize"
		| "getStatus"
		| "list"
		| "screenshot"
		| "typeText"
		| "sendKey"
	>;
	notify?: (title: string, body: string) => void | Promise<void>;
	floorNotifyHandledByPreferences?: () => boolean;
	androidOptions?: AndroidPortalOptions;
	floorOps?: {
		create: typeof createFloorWorktree;
		land: typeof landFloorWorktree;
		delete: typeof deleteFloorWorktree;
		createPr?: typeof createPullRequestFloor;
		checks?: typeof getFloorPrChecks;
	};
}

function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomBytes(4).toString("hex")}`;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asRawString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

function asStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim());
}

function nextZIndex(nodes: readonly CanvasNode[]): number {
	let max = 0;
	for (const n of nodes) {
		if (n.zIndex > max) max = n.zIndex;
	}
	return max + 1;
}

function deriveNoteTitle(content: string, fallback: string): string {
	const firstLine = content
		.split(/\r?\n/)
		.map((l) => l.replace(/^#+\s*/, "").trim())
		.find((l) => l.length > 0);
	if (!firstLine) return fallback;
	return firstLine.slice(0, 60);
}

function normalizeThread(raw: unknown, fallback: ChatThreadColor = "blue"): ChatThreadColor {
	if (typeof raw === "string") {
		const lower = raw.trim().toLowerCase() as ChatThreadColor;
		if (VALID_THREADS.has(lower)) return lower;
	}
	return fallback;
}

function normalizePortalUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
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

function decodeRawEscapes(input: string): string {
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

function parseSchedule(raw: unknown): RoutineSchedule | null {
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

function isFloorStatusState(value: unknown): value is FloorStatusState {
	return (
		value === "idle" ||
		value === "working" ||
		value === "blocked" ||
		value === "review" ||
		value === "done"
	);
}

function resolveWorkspace(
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

function findNodeAnywhere(
	state: AppState,
	nodeId: string,
): { workspace: Workspace; node: CanvasNode } | null {
	for (const ws of state.workspaces) {
		const node = ws.nodes.find((n) => n.id === nodeId);
		if (node) return { workspace: ws, node };
	}
	return null;
}

function resolveNode(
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

function resolveFloor(ws: Workspace, ref?: string): Floor | undefined {
	if (!ref) {
		return ws.floors.find((f) => f.id === ws.activeFloorId) ?? ws.floors[0];
	}
	const byId = ws.floors.find((f) => f.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return ws.floors.find((f) => f.name.toLowerCase() === lower || f.branch?.toLowerCase() === lower);
}

async function savePrivateCapture(raw: string, prefix: string): Promise<{ path: string; savedBytes: number }> {
	const cleaned = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim();
	const buf = Buffer.from(cleaned, "base64");
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-captures-"));
	const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "portal";
	const fileName = `${safePrefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}.png`;
	const filePath = path.join(dir, fileName);
	await fs.writeFile(filePath, buf, { flag: "wx", mode: 0o600 });
	return { path: filePath, savedBytes: buf.length };
}

function resolveGroundFloor(ws: Workspace): Floor | undefined {
	return ws.floors.find((f) => f.isGround) ?? ws.floors[0];
}

function resolveBand(ws: Workspace, ref: string): Band | undefined {
	const byId = ws.bands.find((b) => b.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return ws.bands.find((b) => b.name.toLowerCase() === lower);
}

function resolveRole(state: AppState, ref: string): AgentRole | undefined {
	const byId = state.roles.find((r) => r.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.roles.find((r) => r.name.toLowerCase() === lower);
}

function resolvePreset(state: AppState, ref: string): TerminalPreset | undefined {
	const byId = state.presets.find((p) => p.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.presets.find((p) => p.id.toLowerCase() === lower || p.label.toLowerCase() === lower);
}

function resolveSpace(state: AppState, ref: string): Space | undefined {
	const byId = state.spaces.find((s) => s.id === ref);
	if (byId) return byId;
	const lower = ref.toLowerCase();
	return state.spaces.find((s) => s.name.toLowerCase() === lower);
}

function addEdgeIfMissing(ws: Workspace, fromId: string, toId: string, bandName?: string): CanvasEdge {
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

function ensureBandConnections(ws: Workspace, band: Band): void {
	for (let i = 0; i < band.memberIds.length; i++) {
		for (let j = i + 1; j < band.memberIds.length; j++) {
			const a = band.memberIds[i]!;
			const b = band.memberIds[j]!;
			addEdgeIfMissing(ws, a, b, band.name);
		}
	}
}

function buildTransitiveNoteTree(ws: Workspace, startIds: Set<string>): Array<{ id: string; name: string; depth: number; viaId: string }> {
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

function renderAsciiMap(nodes: readonly CanvasNode[]): string {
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

function isPrivilegedAction(action: string, subaction?: string): boolean {
	if (action === "recruit" || action === "dismiss" || action === "band" || action === "connect") {
		return true;
	}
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

interface PendingAskEntry {
	callerId: string;
	targetId: string;
	abort: AbortController;
	resolve: (reply: string) => void;
}

export class IpcSocketServer {
	readonly #deps: IpcSocketServerDeps;
	readonly #floorOps: {
		create: typeof createFloorWorktree;
		land: typeof landFloorWorktree;
		delete: typeof deleteFloorWorktree;
		createPr: typeof createPullRequestFloor;
		checks: typeof getFloorPrChecks;
	};
	#server: net.Server | null = null;
	readonly #connections = new Set<net.Socket>();
	readonly #pendingAsks = new Map<string, PendingAskEntry[]>();
	#queue: Promise<void> = Promise.resolve();

	constructor(deps: IpcSocketServerDeps) {
		this.#deps = deps;
		this.#floorOps = {
			create: deps.floorOps?.create ?? createFloorWorktree,
			land: deps.floorOps?.land ?? landFloorWorktree,
			delete: deps.floorOps?.delete ?? deleteFloorWorktree,
			createPr: deps.floorOps?.createPr ?? createPullRequestFloor,
			checks: deps.floorOps?.checks ?? getFloorPrChecks,
		};
	}

	get socketPath(): string {
		return this.#deps.socketPath;
	}

	async #commitMutation<T>(updater: (state: AppState) => T): Promise<T> {
		if (this.#deps.mutateState) {
			let result!: T;
			await this.#deps.mutateState((draft) => {
				result = updater(draft);
			});
			return result;
		}
		const state = await this.#deps.getState();
		const result = updater(state);
		await this.#deps.saveState(state);
		return result;
	}

	async start(): Promise<void> {
		if (this.#server) return;
		const socketPath = this.#deps.socketPath;
		await fs.mkdir(path.dirname(socketPath), { recursive: true, mode: 0o700 });
		await fs.unlink(socketPath).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== "ENOENT") throw err;
		});

		const server = net.createServer((socket) => {
			this.#handleConnection(socket);
		});

		// Não muta process.umask global através de await; aplica chmod 0600 logo ao escutar.
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(socketPath, () => {
				server.off("error", reject);
				resolve();
			});
		});
		await fs.chmod(socketPath, 0o600);

		this.#server = server;
	}

	async close(): Promise<void> {
		const server = this.#server;
		this.#server = null;

		for (const entries of this.#pendingAsks.values()) {
			for (const entry of entries) {
				entry.abort.abort();
			}
		}
		this.#pendingAsks.clear();

		for (const conn of this.#connections) {
			conn.destroy();
		}
		this.#connections.clear();

		if (server) {
			await new Promise<void>((resolve) => {
				server.close(() => resolve());
			});
		}

		await fs.unlink(this.#deps.socketPath).catch(() => {});
	}

	#handleConnection(socket: net.Socket): void {
		this.#connections.add(socket);
		socket.setEncoding("utf8");
		let buffer = "";
		let aborted = false;

		socket.on("close", () => {
			this.#connections.delete(socket);
		});
		socket.on("error", () => {
			this.#connections.delete(socket);
		});

		socket.on("data", (chunk: string) => {
			if (aborted) return;
			buffer += chunk;

			let newlineIdx = buffer.indexOf("\n");
			while (newlineIdx !== -1) {
				const rawLine = buffer.slice(0, newlineIdx);
				buffer = buffer.slice(newlineIdx + 1);
				if (Buffer.byteLength(rawLine, "utf8") > MAX_LINE_BYTES) {
					aborted = true;
					this.#writeResponse(socket, { ok: false, error: "Mensagem excede o limite de 1 MiB." });
					socket.destroy();
					return;
				}
				const line = rawLine.trim();
				if (line) {
					this.#enqueueLine(socket, line);
				}
				newlineIdx = buffer.indexOf("\n");
			}

			if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
				aborted = true;
				this.#writeResponse(socket, { ok: false, error: "Mensagem excede o limite de 1 MiB." });
				socket.destroy();
			}
		});
	}

	#enqueueLine(socket: net.Socket, line: string): void {
		let req: IpcRequest;
		try {
			const parsed: unknown = JSON.parse(line);
			if (!parsed || typeof parsed !== "object" || typeof (parsed as IpcRequest).action !== "string") {
				this.#writeResponse(socket, { ok: false, error: "Requisição IPC inválida: campo 'action' obrigatório." });
				return;
			}
			req = parsed as IpcRequest;
		} catch {
			this.#writeResponse(socket, { ok: false, error: "JSON inválido." });
			return;
		}

		const action = req.action.trim().toLowerCase();
		const subaction = asString(req.subaction)?.toLowerCase() ?? (action.includes(".") || action.includes(":") ? action.split(/[.:]/, 2)[1] : undefined);
		const baseAction = action.includes(".") || action.includes(":") ? action.split(/[.:]/, 2)[0] ?? action : action;
		const isLongRunning =
			(baseAction === "ask" && !req.params?.noWait) ||
			(baseAction === "portal" &&
				Boolean(subaction && (PORTAL_BRIDGE_VERBS.has(subaction) || ANDROID_PORTAL_VERBS.has(subaction))));

		// Requisições longas (ask síncrono e automação de portal) rodam fora da fila global
		// para evitar deadlock quando o agente alvo chama orquestra list/note/say/ask.
		if (isLongRunning) {
			void this.dispatch(req)
				.then((response) => this.#writeResponse(socket, response))
				.catch((err) => {
					const message = err instanceof Error ? err.message : String(err);
					this.#writeResponse(socket, { id: req.id, ok: false, error: message });
				});
			return;
		}

		this.#queue = this.#queue
			.then(async () => {
				const response = await this.dispatch(req);
				this.#writeResponse(socket, response);
			})
			.catch((err) => {
				const message = err instanceof Error ? err.message : String(err);
				this.#writeResponse(socket, { id: req.id, ok: false, error: message });
			});
	}

	#writeResponse(socket: net.Socket, response: IpcResponse): void {
		if (socket.destroyed || !socket.writable) return;
		socket.write(`${JSON.stringify(response)}\n`);
	}

	#allowedRoots(state: AppState): string[] {
		const roots = new Set<string>();
		for (const ws of state.workspaces) {
			if (ws.rootDir) roots.add(path.resolve(ws.rootDir));
			for (const f of ws.floors) {
				if (f.dirPath) roots.add(path.resolve(f.dirPath));
			}
		}
		return [...roots];
	}

	async #checkMaestroGuard(
		action: string,
		subaction: string | undefined,
		callerNodeId: string | undefined,
	): Promise<string | null> {
		if (!isPrivilegedAction(action, subaction)) return null;
		const label = subaction ? `${action} ${subaction}` : action;
		// Fail-closed: ações privilegiadas exigem callerNodeId válido com maestro: true
		if (!callerNodeId) {
			return `Acesso negado: informe um terminal Maestro válido (ORQUESTRA_NODE_ID) para executar '${label}'.`;
		}
		const state = await this.#deps.getState();
		const found = findNodeAnywhere(state, callerNodeId);
		if (!found || found.node.kind !== "terminal") {
			return `Acesso negado: terminal chamador '${callerNodeId}' não encontrado para executar '${label}'.`;
		}
		if (!found.node.maestro) {
			return `Acesso negado: o terminal '${found.node.name}' não está em modo Maestro para executar '${label}'.`;
		}
		return null;
	}

	async dispatch(req: IpcRequest): Promise<IpcResponse> {
		const id = req.id;
		const params = req.params ?? {};
		const callerNodeId = asString(req.callerNodeId);

		let action = req.action.trim().toLowerCase();
		let subaction = asString(req.subaction)?.toLowerCase();
		if (!subaction && (action.includes(".") || action.includes(":"))) {
			const [main, sub] = action.split(/[.:]/, 2);
			action = main ?? action;
			subaction = sub;
		}

		try {
			// Valida token efêmero do PTY (impede spoofing de callerNodeId por outro terminal).
			if (callerNodeId && this.#deps.ptyManager?.validateToken) {
				const tokenValid = this.#deps.ptyManager.validateToken(callerNodeId, asString(req.token));
				if (!tokenValid) {
					return {
						id,
						ok: false,
						error: `Acesso negado: token IPC inválido ou ausente para '${callerNodeId}'.`,
					};
				}
			}

			const guardError = await this.#checkMaestroGuard(action, subaction, callerNodeId);
			if (guardError) {
				return { id, ok: false, error: guardError };
			}

			switch (action) {
				case "list":
					return await this.#handleList(id, params, callerNodeId);
				case "ask":
					return await this.#handleAsk(id, params, callerNodeId);
				case "check":
					return await this.#handleCheck(id, params, callerNodeId);
				case "say":
					return await this.#handleSay(id, params, callerNodeId);
				case "recall":
					return await this.#handleRecall(id, subaction, params, callerNodeId);
				case "notify":
					return await this.#handleNotify(id, params);
				case "recruit":
					return await this.#handleRecruit(id, params, callerNodeId);
				case "dismiss":
					return await this.#handleDismiss(id, params, callerNodeId);
				case "connect":
					return await this.#handleConnect(id, params, callerNodeId);
				case "band":
					return await this.#handleBand(id, subaction, params, callerNodeId);
				case "arrange":
					return await this.#handleArrange(id, params, callerNodeId);
				case "note":
					return await this.#handleNote(id, subaction, params, callerNodeId);
				case "portal":
					return await this.#handlePortal(id, subaction, params, callerNodeId);
				case "app":
					return await this.#handleLinuxApp(id, subaction, params, callerNodeId);
				case "space":
					return await this.#handleSpace(id, subaction, params);
				case "workspace":
					return await this.#handleWorkspace(id, subaction, params, callerNodeId);
				case "floor":
					return await this.#handleFloor(id, subaction, params, callerNodeId);
				case "routine":
					return await this.#handleRoutine(id, subaction, params, callerNodeId);
				case "partitura":
					return await this.#handlePartitura(id, subaction, params, callerNodeId);
				case "preset":
					return await this.#handlePreset(id, subaction, params);
				case "role":
					return await this.#handleRole(id, subaction, params, callerNodeId);
				case "debug":
					return await this.#handleDebug(id, callerNodeId);
				default:
					return { id, ok: false, error: `Ação desconhecida: '${req.action}'.` };
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { id, ok: false, error: message };
		}
	}

	async #handleLinuxApp(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const mgr = this.#deps.linuxAppManager;
		if (!mgr) {
			return { id, ok: false, error: "Portal de apps Linux indisponível nesta instância." };
		}
		const sub = (subaction ?? "list").toLowerCase();

		if (sub === "check") {
			return { id, ok: true, data: mgr.check() };
		}

		const state = await this.#deps.getState();
		const workspaceRef = asString(params.workspaceId) ?? asString(params.workspace);

		if (sub === "list") {
			const ws = workspaceRef ? resolveWorkspace(state, workspaceRef, callerNodeId) : undefined;
			const activeSessions = new Map(mgr.list().map((s) => [s.nodeId, s]));
			const pools = ws ? [ws] : state.workspaces;
			const apps = pools.flatMap((w) =>
				w.nodes
					.filter((n): n is PortalNode => n.kind === "portal" && Boolean(n.linuxApp))
					.map((n) => ({
						nodeId: n.id,
						name: n.name,
						workspaceId: w.id,
						workspaceName: w.name,
						command: n.linuxApp!.command,
						status: activeSessions.get(n.id) ?? null,
					})),
			);
			return { id, ok: true, data: { apps, running: mgr.list() } };
		}

		const resolveAppPortal = (targetRef: string | undefined) => {
			if (!targetRef) return null;
			const ws = resolveWorkspace(state, workspaceRef, callerNodeId);
			const pools = ws
				? [ws, ...state.workspaces.filter((w) => w.id !== ws.id)]
				: state.workspaces;
			for (const w of pools) {
				const found = w.nodes.find(
					(n): n is PortalNode =>
						n.kind === "portal" &&
						Boolean(n.linuxApp) &&
						(n.id === targetRef || n.name.toLowerCase() === targetRef.toLowerCase()),
				);
				if (found) return { workspace: w, node: found };
			}
			return null;
		};

		if (sub === "start") {
			const rawCommand = asRawString(params.command)?.trim();
			const targetRef = asString(params.target);
			const existing = targetRef ? resolveAppPortal(targetRef) : null;
			if (!rawCommand && !existing) {
				return {
					id,
					ok: false,
					error: "Informe o comando para iniciar (ex.: `orquestra app start spotify`).",
				};
			}
			const width = Math.max(
				320,
				Math.min(3840, Math.round(asNumber(params.width) ?? existing?.node.linuxApp?.width ?? 1280)),
			);
			const height = Math.max(
				240,
				Math.min(2160, Math.round(asNumber(params.height) ?? existing?.node.linuxApp?.height ?? 720)),
			);
			let nodeId: string;
			let name: string;
			const command = rawCommand ?? existing!.node.linuxApp!.command;
			const config = { command, width, height };

			if (existing) {
				nodeId = existing.node.id;
				name = asString(params.name) ?? existing.node.name;
				await this.#commitMutation((draft) => {
					const ws = draft.workspaces.find((w) => w.id === existing.workspace.id);
					const node = ws?.nodes.find((n): n is PortalNode => n.id === nodeId && n.kind === "portal");
					if (node) {
						node.name = name;
						node.unloaded = false;
						node.linuxApp = config;
					}
				});
			} else {
				const ws = resolveWorkspace(state, workspaceRef, callerNodeId);
				if (!ws) return { id, ok: false, error: "Workspace não encontrado." };
				nodeId = makeId("portal");
				name = asString(params.name) ?? command.split(/\s+/)[0] ?? "App Linux";
				const pos = findFreePosition(
					ws.nodes.filter((n) => !n.floorId || n.floorId === ws.activeFloorId),
					DEFAULT_PORTAL_WIDTH,
					DEFAULT_PORTAL_HEIGHT,
					ws.viewport,
					1280,
					720,
				);
				const maxZ = ws.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
				await this.#commitMutation((draft) => {
					const targetWs = draft.workspaces.find((w) => w.id === ws.id);
					if (!targetWs) return;
					targetWs.nodes.push({
						id: nodeId,
						kind: "portal",
						floorId: targetWs.activeFloorId,
						name,
						url: "about:blank",
						partition: `persist:orquestra-portal-${nodeId}`,
						linuxApp: config,
						x: pos.x,
						y: pos.y,
						width: DEFAULT_PORTAL_WIDTH,
						height: DEFAULT_PORTAL_HEIGHT,
						zIndex: maxZ + 1,
						accent: "#a78bfa",
					});
				});
			}

			const result = await mgr.start(nodeId, config);
			return result.ok
				? { id, ok: true, data: { nodeId, name, session: result.session } }
				: { id, ok: false, error: result.error ?? "Falha ao iniciar app Linux." };
		}

		const targetRef = asString(params.target);
		const resolved = resolveAppPortal(targetRef);
		const nodeId = resolved?.node.id ?? targetRef;
		if (!nodeId) {
			return { id, ok: false, error: "Informe o nome ou ID do card de app Linux." };
		}

		switch (sub) {
			case "stop": {
				const stopped = await mgr.stop(nodeId);
				return { id, ok: true, data: { nodeId, stopped } };
			}
			case "maximize": {
				const ok = mgr.maximize(nodeId);
				return ok
					? { id, ok: true, data: { nodeId, maximized: true } }
					: { id, ok: false, error: "Sessão Linux não está em execução." };
			}
			case "status": {
				return { id, ok: true, data: mgr.getStatus(nodeId) };
			}
			case "screenshot": {
				const outPath = asString(params.out);
				const shot = await mgr.screenshot(nodeId, outPath);
				return shot.ok
					? { id, ok: true, data: shot }
					: { id, ok: false, error: shot.error ?? "Falha ao capturar tela." };
			}
			case "type": {
				const text = asRawString(params.text);
				if (!text) return { id, ok: false, error: "Informe o texto para digitar." };
				const res = await mgr.typeText(nodeId, text);
				return res.ok
					? { id, ok: true, data: { nodeId, typed: true } }
					: { id, ok: false, error: res.error ?? "Falha ao digitar texto." };
			}
			case "key": {
				const key = asString(params.key);
				if (!key) return { id, ok: false, error: "Informe a tecla (ex.: enter, esc, ctrl+l)." };
				const res = await mgr.sendKey(nodeId, key);
				return res.ok
					? { id, ok: true, data: { nodeId, key } }
					: { id, ok: false, error: res.error ?? "Falha ao enviar tecla." };
			}
			default:
				return {
					id,
					ok: false,
					error: `Subação 'app ${sub}' desconhecida. Use: check, list, start, stop, status, maximize, screenshot, type ou key.`,
				};
		}
	}

	async #handleDebug(id: string | undefined, callerNodeId?: string): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const activePtys = this.#deps.ptyManager?.listActive() ?? {};
		return {
			id,
			ok: true,
			data: {
				status: "ok",
				socketPath: this.#deps.socketPath,
				callerNodeId: callerNodeId ?? null,
				pid: process.pid,
				activeWorkspaceId: state.activeWorkspaceId,
				workspacesCount: state.workspaces.length,
				activePtysCount: Object.keys(activePtys).length,
				revision: state.revision ?? 0,
				env: {
					ORQUESTRA_SOCKET: process.env.ORQUESTRA_SOCKET ?? this.#deps.socketPath,
					ORQUESTRA_NODE_ID: callerNodeId ?? process.env.ORQUESTRA_NODE_ID ?? null,
				},
			},
		};
	}

	async #handleList(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const floorFilter = asString(params.floorId);
		const activePtys = this.#deps.ptyManager?.listActive() ?? {};

		const connectedIds = new Set<string>();
		if (callerNodeId) {
			for (const edge of ws.edges) {
				if (edge.fromId === callerNodeId) connectedIds.add(edge.toId);
				if (edge.toId === callerNodeId) connectedIds.add(edge.fromId);
			}
			// Membros da mesma band se enxergam automaticamente
			for (const band of ws.bands) {
				if (band.memberIds.includes(callerNodeId)) {
					for (const memberId of band.memberIds) {
						if (memberId !== callerNodeId) connectedIds.add(memberId);
					}
				}
			}
		}

		const visibleNodes = floorFilter
			? ws.nodes.filter((n) => n.floorId === floorFilter)
			: ws.nodes;

		const summarize = (node: CanvasNode) => ({
			id: node.id,
			name: node.name,
			kind: node.kind,
			floorId: node.floorId,
			connected: connectedIds.has(node.id),
			...(node.stackName ? { stackName: node.stackName } : {}),
			...(node.kind === "terminal"
				? {
						preset: node.preset,
						active: Boolean(activePtys[node.id]),
						busy: this.#deps.ptyManager?.isBusy(node.id) ?? false,
						maestro: Boolean(node.maestro),
						...(node.roleId ? { roleId: node.roleId } : {}),
						...(node.account ? { account: node.account } : {}),
					}
				: {}),
			...(node.kind === "note"
				? {
						locked: node.locked,
						pinnedName: Boolean(node.pinnedName),
						...(node.linkedFilePath ? { linkedFilePath: node.linkedFilePath } : {}),
					}
				: {}),
			...(node.kind === "portal" ? { url: node.url, unloaded: Boolean(node.unloaded) } : {}),
		});

		const youNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
		const connected = visibleNodes.filter((n) => connectedIds.has(n.id)).map(summarize);
		const noteTree = callerNodeId ? buildTransitiveNoteTree(ws, connectedIds) : [];

		return {
			id,
			ok: true,
			data: {
				workspaceId: ws.id,
				workspaceName: ws.name,
				activeFloorId: ws.activeFloorId,
				...(youNode ? { you: summarize(youNode) } : {}),
				connected,
				noteTree,
				bands: ws.bands,
				nodes: visibleNodes.map(summarize),
				edges: ws.edges,
			},
		};
	}

	#pendingAskKey(callerId: string, targetId: string): string {
		return `${callerId}=>${targetId}`;
	}

	#resolvePendingAskBack(callerId: string, targetId: string, reply: string): boolean {
		// Se `targetId` (quem chamou o ask original) está esperando por `callerId` (quem agora responde de volta):
		const key = this.#pendingAskKey(targetId, callerId);
		const list = this.#pendingAsks.get(key);
		if (!list || list.length === 0) return false;
		const entry = list.shift()!;
		if (list.length === 0) this.#pendingAsks.delete(key);
		entry.abort.abort();
		entry.resolve(reply);
		return true;
	}

	async #askSingleTarget(
		state: AppState,
		ws: Workspace,
		targetRef: string,
		prompt: string,
		opts: { raw: boolean; noWait: boolean; timeoutMs?: number; idleMs?: number; callerNodeId?: string },
	): Promise<{ ok: boolean; targetId?: string; targetName?: string; workspaceName?: string; sent?: boolean; output?: string; timedOut?: boolean; askBack?: boolean; resolvedPendingAsk?: boolean; error?: string }> {
		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}

		const target = resolved.node;
		const targetWs = resolved.workspace;

		// Ask-back pattern: se o alvo estava esperando resposta deste caller, resolve imediatamente o ask pendente.
		if (!opts.raw && opts.callerNodeId && opts.callerNodeId !== target.id) {
			if (this.#resolvePendingAskBack(opts.callerNodeId, target.id, prompt)) {
				return {
					ok: true,
					targetId: target.id,
					targetName: target.name,
					workspaceName: targetWs.name,
					sent: true,
					resolvedPendingAsk: true,
					output: "",
					timedOut: false,
				};
			}
		}

		const pty = this.#deps.ptyManager;
		if (!pty) {
			return { ok: false, error: "Gerenciador de PTY indisponível." };
		}

		const isActive = pty.isRunning
			? pty.isRunning(target.id)
			: Boolean(pty.listActive()[target.id]);
		if (!isActive) {
			if (this.#deps.ensurePtyStarted) {
				const started = await this.#deps.ensurePtyStarted(target.id);
				if (!started && !pty.listActive()[target.id]) {
					return { ok: false, error: `Falha ao despertar terminal '${target.name}'.` };
				}
				// Aguarda breve prontidão do shell/agente recém-acordado antes de injetar o prompt.
				const bootDeadline = Date.now() + 450;
				while (Date.now() < bootDeadline && pty.getReplay(target.id).length === 0) {
					await new Promise((r) => setTimeout(r, 50));
				}
			} else {
				const floor = targetWs.floors.find((f) => f.id === target.floorId);
				const startRes = pty.start({
					nodeId: target.id,
					workspaceId: targetWs.id,
					cwd: target.cwd || floor?.dirPath || targetWs.rootDir,
					command: target.command,
					cols: 120,
					rows: 36,
				});
				if (!startRes.ok) {
					return { ok: false, error: startRes.error ?? "Falha ao iniciar terminal alvo." };
				}
			}
		}

		const offset = pty.getOffset ? pty.getOffset(target.id) : pty.getReplay(target.id).length;
		const payload = opts.raw ? decodeRawEscapes(prompt) : `${prompt}\r`;
		pty.write(target.id, payload);

		if (opts.noWait) {
			return {
				ok: true,
				targetId: target.id,
				targetName: target.name,
				workspaceName: targetWs.name,
				sent: true,
				output: pty.getReplay(target.id),
				timedOut: false,
			};
		}

		if (pty.waitForResponse) {
			const abort = new AbortController();
			let askBackReply: string | undefined;
			let pendingEntry: PendingAskEntry | undefined;
			let pendingKey: string | undefined;

			const askBackPromise =
				opts.callerNodeId && opts.callerNodeId !== target.id
					? new Promise<string>((resolve) => {
							pendingKey = this.#pendingAskKey(opts.callerNodeId!, target.id);
							pendingEntry = {
								callerId: opts.callerNodeId!,
								targetId: target.id,
								abort,
								resolve: (reply) => {
									askBackReply = reply;
									resolve(reply);
								},
							};
							const bucket = this.#pendingAsks.get(pendingKey) ?? [];
							bucket.push(pendingEntry);
							this.#pendingAsks.set(pendingKey, bucket);
						})
					: null;

			try {
				const waitPromise = pty.waitForResponse(target.id, offset, {
					timeoutMs: opts.timeoutMs ?? 60_000,
					idleMs: opts.idleMs ?? 1_200,
					...(opts.raw ? {} : { echoPrompt: prompt }),
					signal: abort.signal,
				});

				if (askBackPromise) {
					const winner = await Promise.race([
						waitPromise.then((res) => ({ kind: "pty" as const, res })),
						askBackPromise.then((reply) => ({ kind: "askBack" as const, reply })),
					]);
					if (winner.kind === "askBack" || askBackReply !== undefined) {
						return {
							ok: true,
							targetId: target.id,
							targetName: target.name,
							workspaceName: targetWs.name,
							sent: true,
							output: askBackReply ?? (winner.kind === "askBack" ? winner.reply : ""),
							timedOut: false,
							askBack: true,
						};
					}
					return {
						ok: true,
						targetId: target.id,
						targetName: target.name,
						workspaceName: targetWs.name,
						sent: true,
						output: winner.res.output,
						timedOut: winner.res.timedOut,
					};
				}

				const res = await waitPromise;
				return {
					ok: true,
					targetId: target.id,
					targetName: target.name,
					workspaceName: targetWs.name,
					sent: true,
					output: res.output,
					timedOut: res.timedOut,
				};
			} finally {
				abort.abort();
				if (pendingKey && pendingEntry) {
					const bucket = this.#pendingAsks.get(pendingKey);
					if (bucket) {
						const remaining = bucket.filter((e) => e !== pendingEntry);
						if (remaining.length > 0) this.#pendingAsks.set(pendingKey, remaining);
						else this.#pendingAsks.delete(pendingKey);
					}
				}
			}
		}

		return {
			ok: true,
			targetId: target.id,
			targetName: target.name,
			workspaceName: targetWs.name,
			sent: true,
			output: pty.getReplay(target.id),
			timedOut: false,
		};
	}

	async #handleAsk(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const raw = Boolean(params.raw);
		const noWait = Boolean(params.noWait);
		const timeoutMs = asNumber(params.timeoutMs);
		const idleMs = asNumber(params.idleMs);

		const rawBatch = params.batch;
		if (rawBatch !== undefined) {
			let items: Array<{ target: string; prompt: string }> = [];
			if (Array.isArray(rawBatch)) {
				items = rawBatch
					.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
					.map((item) => ({
						target: asString(item.target) ?? "",
						prompt: asRawString(item.prompt) ?? "",
					}))
					.filter((item) => item.target.length > 0);
			} else if (rawBatch && typeof rawBatch === "object") {
				items = Object.entries(rawBatch as Record<string, unknown>)
					.map(([target, value]) => ({
						target: target.trim(),
						prompt: typeof value === "string" ? value : "",
					}))
					.filter((item) => item.target.length > 0);
			}
			if (items.length === 0) {
				return { id, ok: false, error: "Parâmetro 'batch' vazio ou inválido." };
			}
			const results = await Promise.all(
				items.map((item) =>
					this.#askSingleTarget(state, ws, item.target, item.prompt, {
						raw,
						noWait,
						timeoutMs,
						idleMs,
						callerNodeId,
					}),
				),
			);
			const allOk = results.every((r) => r.ok);
			return { id, ok: allOk, data: { batch: true, results } };
		}

		const targetRef = asString(params.target);
		const prompt = asRawString(params.prompt);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };
		if (prompt === undefined) return { id, ok: false, error: "Parâmetro 'prompt' é obrigatório." };

		const result = await this.#askSingleTarget(state, ws, targetRef, prompt, {
			raw,
			noWait,
			timeoutMs,
			idleMs,
			callerNodeId,
		});
		if (!result.ok) return { id, ok: false, error: result.error };
		return { id, ok: true, data: result };
	}

	async #handleCheck(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved) {
			return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}

		const pty = this.#deps.ptyManager;
		const active = Boolean(pty?.listActive()[resolved.node.id]);
		const busy = pty?.isBusy(resolved.node.id) ?? false;
		const replay = pty?.getReplay(resolved.node.id) ?? "";
		const maxLines = Math.max(1, Math.floor(asNumber(params.lines) ?? 80));
		const lines = replay.split(/\r?\n/);
		const output = lines.slice(-maxLines).join("\n");

		return {
			id,
			ok: true,
			data: {
				targetId: resolved.node.id,
				targetName: resolved.node.name,
				active,
				busy,
				output,
			},
		};
	}

	async #handleSay(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const targetRef = asString(params.target) ?? callerNodeId;
		if (!targetRef) {
			return { id, ok: false, error: "Terminal chamador ou 'target' não informado." };
		}
		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}
		const node = resolved.node;
		const allowedRoots = this.#allowedRoots(state);

		const isProgress = Boolean(params.progress);
		const filePath = asString(params.file);
		const rawAttachments = asStringArray(params.attachments);
		const questionPrompt = asString(params.question);

		if (questionPrompt && (isProgress || filePath || rawAttachments.length > 0)) {
			return {
				id,
				ok: false,
				error: "Parâmetro '--question' não pode ser combinado com '--progress', '--file' ou '--attach'.",
			};
		}
		if (isProgress && rawAttachments.length > 0) {
			return {
				id,
				ok: false,
				error: "Parâmetro '--attach' não pode ser combinado com '--progress'.",
			};
		}

		let text = asRawString(params.message) ?? asRawString(params.text) ?? "";
		if (filePath) {
			const safeFile = await assertInsideAllowedRoots(filePath, allowedRoots);
			const stat = await fs.stat(safeFile);
			if (!stat.isFile()) {
				return { id, ok: false, error: `Arquivo '--file' inválido: '${filePath}'.` };
			}
			if (stat.size > MAX_SAY_FILE_BYTES) {
				return {
					id,
					ok: false,
					error: `Arquivo '--file' excede o limite de 256 KB (${stat.size} bytes).`,
				};
			}
			text = await fs.readFile(safeFile, "utf8");
		}

		const attachments: string[] = [];
		for (const att of rawAttachments) {
			const safeAtt = await assertInsideAllowedRoots(att, allowedRoots);
			const stat = await fs.stat(safeAtt).catch(() => null);
			if (!stat || !stat.isFile()) {
				return { id, ok: false, error: `Anexo não encontrado ou não é arquivo regular: '${att}'.` };
			}
			attachments.push(safeAtt);
		}

		if (!text && !questionPrompt && attachments.length === 0) {
			return { id, ok: false, error: "Informe mensagem, --file, --attach ou --question." };
		}

		const thread = normalizeThread(params.thread, node.activeThread ?? "blue");
		let question: ChatMessage["question"];
		if (questionPrompt) {
			const rawOptions = Array.isArray(params.options) ? params.options : [];
			const options: ChatQuestionOption[] = rawOptions
				.filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
				.map((o) => ({
					label: asString(o.label) ?? "",
					...(asString(o.detail) ? { detail: asString(o.detail) } : {}),
					...(o.recommended ? { recommended: true } : {}),
				}))
				.filter((o) => o.label.length > 0);
			if (options.length < 2) {
				return {
					id,
					ok: false,
					error: "Parâmetro '--question' exige pelo menos 2 opções (--option).",
				};
			}
			question = { prompt: questionPrompt, options };
		}

		const message: ChatMessage = {
			id: makeId("msg"),
			role: "agent",
			thread,
			text: text || questionPrompt || "",
			createdAt: new Date().toISOString(),
			...(isProgress ? { progress: true } : {}),
			...(attachments.length > 0 ? { attachments } : {}),
			...(question ? { question } : {}),
		};

		const targetNodeId = node.id;
		const targetWsId = resolved.workspace.id;
		await this.#commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			const freshNode = freshWs?.nodes.find(
				(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
			);
			if (!freshWs || !freshNode) return;
			freshNode.threads ??= {};
			const list = freshNode.threads[thread] ?? [];
			list.push(message);
			freshNode.threads[thread] = list;
			freshNode.activeThread = thread;
			freshWs.updatedAt = new Date().toISOString();
		});
		return { id, ok: true, data: { nodeId: targetNodeId, thread, message } };
	}

	async #handleRecall(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const targetRef = asString(params.target) ?? callerNodeId;
		if (!targetRef) {
			return { id, ok: false, error: "Terminal chamador ou 'target' não informado." };
		}
		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}
		const node = resolved.node;
		const threads = node.threads ?? {};

		if (subaction === "list") {
			// Sempre lista as 7 threads do Maestri Chat marcando as vazias.
			const summary = VALID_THREADS_LIST.map((color) => {
				const msgs = threads[color] ?? [];
				return {
					thread: color,
					count: msgs.length,
					empty: msgs.length === 0,
					lastAt: msgs.length > 0 ? msgs[msgs.length - 1]!.createdAt : null,
				};
			});
			return {
				id,
				ok: true,
				data: { nodeId: node.id, activeThread: node.activeThread ?? "blue", threads: summary },
			};
		}

		if (subaction === "attachment") {
			const attRef = asString(params.attachment);
			if (!attRef) {
				return { id, ok: false, error: "Parâmetro 'attachment' é obrigatório." };
			}
			const lower = attRef.toLowerCase();
			const allMsgs = Object.values(threads).flatMap((list) => list ?? []);
			for (const msg of allMsgs) {
				for (const att of msg.attachments ?? []) {
					if (
						att === attRef ||
						path.basename(att).toLowerCase() === lower ||
						att.toLowerCase().includes(lower)
					) {
						return {
							id,
							ok: true,
							data: {
								nodeId: node.id,
								messageId: msg.id,
								thread: msg.thread,
								createdAt: msg.createdAt,
								attachment: att,
							},
						};
					}
				}
			}
			return { id, ok: false, error: `Anexo '${attRef}' não encontrado no histórico.` };
		}

		let messages: ChatMessage[];
		if (params.all) {
			messages = Object.values(threads)
				.flatMap((list) => list ?? [])
				.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
		} else {
			const thread = normalizeThread(params.thread, node.activeThread ?? "blue");
			messages = [...(threads[thread] ?? [])];
		}

		// Por padrão omite atualizações provisórias (--progress), conforme Maestri recall.
		if (!params.includeProgress) {
			messages = messages.filter((m) => !m.progress);
		}

		const fromRaw = asString(params.from);
		if (fromRaw) {
			const fromMs = parseLocalDateBoundary(fromRaw, false);
			if (Number.isNaN(fromMs)) return { id, ok: false, error: `Data '--from' inválida: '${fromRaw}'.` };
			messages = messages.filter((m) => Date.parse(m.createdAt) >= fromMs);
		}
		const toRaw = asString(params.to);
		if (toRaw) {
			const toMs = parseLocalDateBoundary(toRaw, true);
			if (Number.isNaN(toMs)) return { id, ok: false, error: `Data '--to' inválida: '${toRaw}'.` };
			messages = messages.filter((m) => Date.parse(m.createdAt) <= toMs);
		}

		const sliceLastTurns = (list: ChatMessage[], turnsCount: number): ChatMessage[] => {
			if (list.length === 0) return [];
			const turns: ChatMessage[][] = [];
			for (const msg of list) {
				if (msg.role === "user" || turns.length === 0) {
					turns.push([msg]);
				} else if (turns[turns.length - 1]![0]!.role !== "user") {
					turns.push([msg]);
				} else {
					turns[turns.length - 1]!.push(msg);
				}
			}
			return turns.slice(-turnsCount).flat();
		};

		const lastRaw = params.last;
		const turnsRaw = asNumber(params.turns);
		if (turnsRaw !== undefined && (turnsRaw < 1 || turnsRaw > 500)) {
			return { id, ok: false, error: "Parâmetro '--turns' deve estar entre 1 e 500." };
		}

		const nowMs = Date.now();
		if (typeof lastRaw === "string") {
			const token = lastRaw.trim().toLowerCase();
			if (token === "day") {
				messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 86_400_000);
			} else if (token === "week") {
				messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 7 * 86_400_000);
			} else if (token === "month") {
				messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 30 * 86_400_000);
			} else {
				const parsed = Number(token);
				if (Number.isFinite(parsed) && parsed > 0) {
					messages = messages.slice(-Math.floor(parsed));
				}
			}
		} else if (asNumber(lastRaw) !== undefined && asNumber(lastRaw)! > 0) {
			messages = messages.slice(-Math.floor(asNumber(lastRaw)!));
		} else if (turnsRaw !== undefined) {
			messages = sliceLastTurns(messages, Math.floor(turnsRaw));
		} else if (!params.all && !fromRaw && !toRaw) {
			// Padrão Maestri: últimos 10 turnos quando nenhum filtro de janela é informado.
			messages = sliceLastTurns(messages, 10);
		}

		return {
			id,
			ok: true,
			data: {
				nodeId: node.id,
				thread: params.all ? "all" : normalizeThread(params.thread, node.activeThread ?? "blue"),
				total: messages.length,
				messages,
			},
		};
	}

	async #handleNotify(
		id: string | undefined,
		params: Record<string, unknown>,
	): Promise<IpcResponse> {
		const body = asString(params.message) ?? asString(params.body);
		if (!body) return { id, ok: false, error: "Parâmetro 'message' é obrigatório." };
		if (body.length > MAX_NOTIFY_CHARS) {
			return {
				id,
				ok: false,
				error: `Mensagem de notificação excede o limite de ${MAX_NOTIFY_CHARS} caracteres.`,
			};
		}
		const title = asString(params.title) ?? "Orquestra";
		await this.#deps.notify?.(title, body);
		return { id, ok: true, data: { title, body } };
	}

	async #handleRecruit(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const replaceRef = asString(params.replace);
		const explicitName = asString(params.name);

		if (replaceRef && (asString(params.floorId) || asString(params.workspaceId))) {
			return {
				id,
				ok: false,
				error: "'--replace' não pode ser combinado com '--floor' ou '--workspace'.",
			};
		}

		const explicitDir = asString(params.dir) ?? asString(params.cwd);
		if (asString(params.dir)) {
			const stat = await fs.stat(path.resolve(explicitDir!)).catch(() => null);
			if (!stat || !stat.isDirectory()) {
				return { id, ok: false, error: `Diretório '--dir' não existe: '${explicitDir}'.` };
			}
		}

		const spaceRef = asString(params.space) ?? asString(params.spaceId);
		let ws: Workspace | null;
		if (spaceRef) {
			const spaceLower = spaceRef.toLowerCase();
			const targetSpace = state.spaces.find(
				(s) => s.id === spaceRef || s.name.toLowerCase() === spaceLower,
			);
			if (!targetSpace) {
				return { id, ok: false, error: `Space '${spaceRef}' não encontrado.` };
			}
			if (targetSpace.remote) {
				return { id, ok: false, error: "recruit --space suporta apenas spaces locais existentes." };
			}
			const explicitWsRef = asString(params.workspaceId);
			if (explicitWsRef) {
				const lowerWs = explicitWsRef.toLowerCase();
				const explicitWs = state.workspaces.find(
					(w) => w.id === explicitWsRef || w.name.toLowerCase() === lowerWs,
				);
				if (!explicitWs) return { id, ok: false, error: "Workspace não encontrado." };
				if (explicitWs.spaceId !== targetSpace.id) {
					return {
						id,
						ok: false,
						error: `Workspace '${explicitWs.name}' não pertence ao space '${targetSpace.name}'.`,
					};
				}
				ws = explicitWs;
			} else {
				const currentWs = resolveWorkspace(state, undefined, callerNodeId);
				ws =
					currentWs && currentWs.spaceId === targetSpace.id
						? currentWs
						: (state.workspaces.find((w) => w.spaceId === targetSpace.id) ?? null);
			}
			if (!ws) {
				return { id, ok: false, error: `Nenhum workspace encontrado no space '${targetSpace.name}'.` };
			}
		} else {
			ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId) ?? null;
		}
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const explicitPreset = asString(params.preset);
		const presetDef = explicitPreset ? resolvePreset(state, explicitPreset) : undefined;
		const explicitCommand = asRawString(params.command);
		const rawColor = params.color ?? params.accent;
		const resolvedColor = resolveNamedColor(rawColor, "default");
		const icon = asString(params.icon);

		const roleRef = asString(params.roleId) ?? asString(params.role);
		const roleObj = roleRef ? resolveRole(state, roleRef) : undefined;
		const roleId = roleObj?.id ?? roleRef;
		const account = asString(params.account);

		if (replaceRef) {
			const oldResolved = resolveNode(state, ws, replaceRef, "terminal");
			if (!oldResolved || oldResolved.node.kind !== "terminal") {
				return { id, ok: false, error: `Terminal para substituir '${replaceRef}' não encontrado.` };
			}
			const oldNodeId = oldResolved.node.id;
			const oldWsId = oldResolved.workspace.id;
			const oldFloorDir = oldResolved.workspace.floors.find(
				(f) => f.id === oldResolved.node.floorId,
			)?.dirPath;
			const nextCwd = explicitDir ? path.resolve(explicitDir) : oldResolved.node.cwd;

			if (roleObj && this.#deps.syncRoleFiles) {
				await this.#deps.syncRoleFiles(
					nextCwd || oldFloorDir || oldResolved.workspace.rootDir,
					roleObj,
				);
			}

			this.#deps.ptyManager?.kill(oldNodeId);
			const updatedNode = await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === oldWsId);
				const target = freshWs?.nodes.find(
					(n): n is TerminalNode => n.id === oldNodeId && n.kind === "terminal",
				);
				if (!freshWs || !target) return null;
				if (explicitName) target.name = explicitName;
				if (explicitPreset) {
					target.preset = presetDef?.id ?? explicitPreset;
					target.command = explicitCommand ?? presetDef?.command ?? target.command;
					if (!resolvedColor && presetDef?.accent) target.accent = presetDef.accent;
				} else if (explicitCommand !== undefined) {
					target.command = explicitCommand;
				}
				if (typeof resolvedColor === "string") target.accent = resolvedColor;
				if (icon !== undefined) target.icon = icon;
				if (roleId !== undefined) target.roleId = roleId;
				if (account !== undefined) target.account = account;
				else if (explicitPreset && presetDef?.account) target.account = presetDef.account;
				if (params.maestro !== undefined) target.maestro = Boolean(params.maestro);
				if (nextCwd) target.cwd = nextCwd;
				target.lastSessionId = undefined;
				freshWs.updatedAt = new Date().toISOString();
				return structuredClone(target);
			});

			if (!updatedNode) {
				return { id, ok: false, error: `Terminal para substituir '${replaceRef}' não encontrado.` };
			}
			// Reinicia o processo do terminal substituído in-place.
			if (this.#deps.ensurePtyStarted) {
				await this.#deps.ensurePtyStarted(oldNodeId);
			} else if (this.#deps.ptyManager) {
				const stAfter = await this.#deps.getState();
				const wsAfter = stAfter.workspaces.find((w) => w.id === oldWsId);
				const floorAfter = wsAfter?.floors.find((f) => f.id === updatedNode.floorId);
				this.#deps.ptyManager.start({
					nodeId: oldNodeId,
					workspaceId: oldWsId,
					cwd: updatedNode.cwd || floorAfter?.dirPath || wsAfter?.rootDir || "",
					command: updatedNode.command,
					cols: 120,
					rows: 36,
				});
			}
			return { id, ok: true, data: { node: updatedNode, replaced: true } };
		}

		const name = explicitName ?? "Recruit";
		const presetRaw = explicitPreset ?? "shell";
		const fallbackPresetDef = resolvePreset(state, presetRaw);
		const preset: TerminalPresetId = fallbackPresetDef?.id ?? presetRaw;
		const command = explicitCommand ?? fallbackPresetDef?.command ?? "";
		const accent =
			typeof resolvedColor === "string"
				? resolvedColor
				: (fallbackPresetDef?.accent ?? "#60a5fa");
		const finalAccount = account ?? fallbackPresetDef?.account;

		const floor = resolveFloor(ws, asString(params.floorId));
		const targetCwd = explicitDir ? path.resolve(explicitDir) : floor?.dirPath;
		if (roleObj && this.#deps.syncRoleFiles) {
			await this.#deps.syncRoleFiles(targetCwd || floor?.dirPath || ws.rootDir, roleObj);
		}

		const targetWsId = ws.id;
		const targetFloorId = floor?.id ?? ws.activeFloorId;
		const bandRef = asString(params.band);

		const created = await this.#commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			if (!freshWs) return null;
			const pos = findFreePosition(
				freshWs.nodes,
				DEFAULT_NODE_WIDTH,
				DEFAULT_NODE_HEIGHT,
				freshWs.viewport,
				1280,
				760,
			);
			const node: TerminalNode = {
				id: makeId("term"),
				kind: "terminal",
				floorId: targetFloorId,
				name,
				preset,
				command,
				cwd: targetCwd,
				...(icon ? { icon } : {}),
				...(roleId ? { roleId } : {}),
				...(finalAccount ? { account: finalAccount } : {}),
				maestro: asBoolean(params.maestro) ?? Boolean(fallbackPresetDef?.maestro),
				...(fallbackPresetDef?.chat ? { chatMode: true } : {}),
				x: asNumber(params.x) ?? pos.x,
				y: asNumber(params.y) ?? pos.y,
				width: Math.max(360, Math.round(asNumber(params.width) ?? DEFAULT_NODE_WIDTH)),
				height: Math.max(240, Math.round(asNumber(params.height) ?? DEFAULT_NODE_HEIGHT)),
				zIndex: nextZIndex(freshWs.nodes),
				accent,
			};
			freshWs.nodes.push(node);

			let edge: CanvasEdge | undefined;
			if (
				callerNodeId &&
				asBoolean(params.connectToCaller) !== false &&
				freshWs.nodes.some((n) => n.id === callerNodeId)
			) {
				edge = addEdgeIfMissing(freshWs, callerNodeId, node.id);
			}

			if (bandRef) {
				const band = resolveBand(freshWs, bandRef);
				if (band && !band.memberIds.includes(node.id)) {
					band.memberIds.push(node.id);
					ensureBandConnections(freshWs, band);
				}
			}
			freshWs.updatedAt = new Date().toISOString();
			return { node: structuredClone(node), edge: edge ? structuredClone(edge) : undefined };
		});

		if (!created) return { id, ok: false, error: "Workspace não encontrado." };
		return { id, ok: true, data: { node: created.node, ...(created.edge ? { edge: created.edge } : {}) } };
	}

	async #handleDismiss(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const resolved = resolveNode(state, ws, targetRef);
		if (!resolved) {
			return { id, ok: false, error: `Card '${targetRef}' não encontrado.` };
		}

		const targetWs = resolved.workspace;
		const targetId = resolved.node.id;
		this.#deps.ptyManager?.kill(targetId);
		targetWs.nodes = targetWs.nodes.filter((n) => n.id !== targetId);
		targetWs.edges = targetWs.edges.filter((e) => e.fromId !== targetId && e.toId !== targetId);

		// Remove de bands e auto-dissolve bands com menos de 2 membros
		targetWs.bands = targetWs.bands
			.map((b) => ({ ...b, memberIds: b.memberIds.filter((mid) => mid !== targetId) }))
			.filter((b) => b.memberIds.length >= 2);

		targetWs.updatedAt = new Date().toISOString();
		await this.#deps.saveState(state);
		return { id, ok: true, data: { dismissedId: targetId, name: resolved.node.name } };
	}

	async #handleConnect(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const fromRef = asString(params.from) ?? callerNodeId;
		const toRef = asString(params.to);
		if (!fromRef || !toRef) {
			return { id, ok: false, error: "Parâmetros 'from' e 'to' são obrigatórios." };
		}

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const fromResolved = resolveNode(state, ws, fromRef);
		const toResolved = resolveNode(state, ws, toRef);
		if (!fromResolved || !toResolved) {
			return { id, ok: false, error: "Nó de origem ou destino não encontrado." };
		}
		if (fromResolved.workspace.id !== toResolved.workspace.id) {
			return { id, ok: false, error: "Conexões exigem nós no mesmo workspace." };
		}
		if (fromResolved.node.id === toResolved.node.id) {
			return { id, ok: false, error: "Não é possível conectar um card a si mesmo." };
		}

		const targetWs = fromResolved.workspace;
		const a = fromResolved.node.id;
		const b = toResolved.node.id;

		if (asBoolean(params.disconnect)) {
			const before = targetWs.edges.length;
			targetWs.edges = targetWs.edges.filter(
				(e) => !((e.fromId === a && e.toId === b) || (e.fromId === b && e.toId === a)),
			);
			targetWs.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { removed: targetWs.edges.length < before } };
		}

		const edge = addEdgeIfMissing(targetWs, a, b, asString(params.bandName));
		targetWs.updatedAt = new Date().toISOString();
		await this.#deps.saveState(state);
		return { id, ok: true, data: { edge } };
	}

	async #handleBand(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "list") {
			return { id, ok: true, data: { bands: ws.bands } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' da band é obrigatório." };
			const floor = resolveFloor(ws, asString(params.floorId));
			const targetFloorId = floor?.id ?? ws.activeFloorId;
			const resolvedColor = resolveNamedColor(params.color, "default");
			const color = typeof resolvedColor === "string" ? resolvedColor : "#a855f7";

			const occupiedIds = new Set<string>();
			for (const b of ws.bands) {
				for (const mid of b.memberIds) occupiedIds.add(mid);
			}

			const memberIds = new Set<string>();
			const callerNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
			const callerOnTargetFloor =
				callerNode && (callerNode.floorId ?? ws.floors[0]?.id) === targetFloorId;
			if (!params.withoutMe && callerNode && callerOnTargetFloor && !occupiedIds.has(callerNode.id)) {
				memberIds.add(callerNode.id);
			}

			const explicitMembers = asStringArray(params.members);
			if (explicitMembers.length > 0) {
				for (const ref of explicitMembers) {
					const r = resolveNode(state, ws, ref);
					if (!r || r.workspace.id !== ws.id) continue;
					if (occupiedIds.has(r.node.id)) {
						return {
							id,
							ok: false,
							error: `Card '${r.node.name}' já pertence a outra band.`,
						};
					}
					memberIds.add(r.node.id);
				}
			} else if (callerNodeId) {
				// Sem agentes listados: reúne todos os terminais conectados ao caller no floor alvo fora de outras bands.
				const connectedToCaller = new Set<string>();
				for (const edge of ws.edges) {
					if (edge.fromId === callerNodeId) connectedToCaller.add(edge.toId);
					if (edge.toId === callerNodeId) connectedToCaller.add(edge.fromId);
				}
				for (const n of ws.nodes) {
					if (n.kind !== "terminal") continue;
					if ((n.floorId ?? ws.floors[0]?.id) !== targetFloorId) continue;
					if (!connectedToCaller.has(n.id) || occupiedIds.has(n.id)) continue;
					memberIds.add(n.id);
				}
			}

			if (memberIds.size < 2) {
				return { id, ok: false, error: "Uma band precisa de pelo menos 2 membros." };
			}

			const band: Band = {
				id: makeId("band"),
				floorId: targetFloorId,
				name,
				color,
				...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
				memberIds: [...memberIds],
			};
			ws.bands.push(band);
			ensureBandConnections(ws, band);
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { band } };
		}

		const targetRef = asString(params.target) ?? asString(params.name);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da band é obrigatório." };
		const bandIdx = ws.bands.findIndex((b) => b.id === targetRef || b.name.toLowerCase() === targetRef.toLowerCase());
		if (bandIdx === -1) return { id, ok: false, error: `Band '${targetRef}' não encontrada.` };
		const band = ws.bands[bandIdx]!;

		if (subaction === "add") {
			const memberRef = asString(params.member);
			if (!memberRef) return { id, ok: false, error: "Parâmetro 'member' é obrigatório." };
			const resolved = resolveNode(state, ws, memberRef);
			if (!resolved || resolved.workspace.id !== ws.id) {
				return { id, ok: false, error: `Card '${memberRef}' não encontrado neste workspace.` };
			}
			const existingOtherBand = ws.bands.find(
				(b) => b.id !== band.id && b.memberIds.includes(resolved.node.id),
			);
			if (existingOtherBand) {
				return {
					id,
					ok: false,
					error: `Card '${resolved.node.name}' já pertence à band '${existingOtherBand.name}'.`,
				};
			}
			// Herda conexões externas da band (tudo que já está conectado aos membros da band).
			const currentMemberSet = new Set(band.memberIds);
			const externalPeers = new Set<string>();
			for (const edge of ws.edges) {
				const fromIn = currentMemberSet.has(edge.fromId);
				const toIn = currentMemberSet.has(edge.toId);
				if (fromIn && !toIn) externalPeers.add(edge.toId);
				else if (toIn && !fromIn) externalPeers.add(edge.fromId);
			}
			if (!band.memberIds.includes(resolved.node.id)) {
				band.memberIds.push(resolved.node.id);
			}
			ensureBandConnections(ws, band);
			for (const extId of externalPeers) {
				if (extId !== resolved.node.id) {
					addEdgeIfMissing(ws, resolved.node.id, extId, band.name);
				}
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { band } };
		}

		if (subaction === "remove") {
			const memberRef = asString(params.member);
			if (!memberRef) return { id, ok: false, error: "Parâmetro 'member' é obrigatório." };
			const resolved = resolveNode(state, ws, memberRef);
			const removeId = resolved?.node.id ?? memberRef;
			band.memberIds = band.memberIds.filter((mid) => mid !== removeId);
			let dissolved = false;
			if (band.memberIds.length < 2) {
				ws.bands.splice(bandIdx, 1);
				dissolved = true;
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { dissolved, ...(dissolved ? { dissolvedId: band.id } : { band }) } };
		}

		if (subaction === "dissolve") {
			ws.bands.splice(bandIdx, 1);
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { dissolved: true, dissolvedId: band.id, name: band.name } };
		}

		return { id, ok: false, error: `Subação de band inválida: '${subaction ?? ""}'.` };
	}

	async #handleArrange(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (params.map) {
			const floorId = asString(params.floorId) ?? ws.activeFloorId;
			const floorNodes = ws.nodes.filter((n) => !n.floorId || n.floorId === floorId);
			return { id, ok: true, data: { map: renderAsciiMap(floorNodes), nodesCount: floorNodes.length } };
		}

		const rawTargetRef = asString(params.target) ?? callerNodeId;
		if (!rawTargetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };
		const targetRef = rawTargetRef.toLowerCase() === "me" && callerNodeId ? callerNodeId : rawTargetRef;

		const kindFilter = asString(params.kind) as CanvasNode["kind"] | undefined;
		const resolved = resolveNode(state, ws, targetRef, kindFilter);
		if (!resolved) return { id, ok: false, error: `Card '${rawTargetRef}' não encontrado.` };

		const node = resolved.node;
		if (node.kind === "note" && node.locked) {
			return { id, ok: false, error: `Nota '${node.name}' está bloqueada e não pode ser modificada.` };
		}
		const newName = asString(params.name);
		if (newName) {
			node.name = newName;
			if (node.kind === "note") node.pinnedName = true;
		}
		if (params.connector) {
			const edge = resolved.workspace.edges.find((e) => e.fromId === node.id || e.toId === node.id);
			if (edge) {
				const peerId = edge.fromId === node.id ? edge.toId : edge.fromId;
				const peer = resolved.workspace.nodes.find((n) => n.id === peerId);
				if (peer) {
					node.x = peer.x + peer.width + ARRANGE_GAP;
					node.y = Math.round(peer.y + (peer.height - node.height) / 2);
				}
			}
		}
		const sizeStr = asString(params.size);
		if (sizeStr) {
			if (sizeStr.toLowerCase() === "default") {
				if (node.kind === "note") {
					node.width = DEFAULT_NOTE_WIDTH;
					node.height = DEFAULT_NOTE_HEIGHT;
				} else if (node.kind === "portal") {
					node.width = DEFAULT_PORTAL_WIDTH;
					node.height = DEFAULT_PORTAL_HEIGHT;
				} else {
					node.width = DEFAULT_NODE_WIDTH;
					node.height = DEFAULT_NODE_HEIGHT;
				}
			} else {
				const full = /^(\d+)x(\d+)$/i.exec(sizeStr);
				const widthOnly = /^(\d+)x$/i.exec(sizeStr);
				const heightOnly = /^x(\d+)$/i.exec(sizeStr);
				if (full) {
					node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(full[1])));
					node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(full[2])));
				} else if (widthOnly) {
					node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(widthOnly[1])));
				} else if (heightOnly) {
					node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(heightOnly[1])));
				} else {
					return { id, ok: false, error: "Formato de --size inválido (use WxH, Wx, xH ou default)." };
				}
			}
		}

		const rightOf = asString(params.rightOf);
		const leftOf = asString(params.leftOf);
		const above = asString(params.above);
		const below = asString(params.below);
		if (rightOf || leftOf || above || below) {
			const rawAnchorRef = rightOf ?? leftOf ?? above ?? below!;
			const anchorRef =
				rawAnchorRef.toLowerCase() === "me" && callerNodeId ? callerNodeId : rawAnchorRef;
			const anchor = resolveNode(state, resolved.workspace, anchorRef);
			if (!anchor) return { id, ok: false, error: `Card de referência '${rawAnchorRef}' não encontrado.` };
			if (rightOf) {
				node.x = anchor.node.x + anchor.node.width + ARRANGE_GAP;
				node.y = anchor.node.y;
			} else if (leftOf) {
				node.x = anchor.node.x - node.width - ARRANGE_GAP;
				node.y = anchor.node.y;
			} else if (above) {
				node.x = anchor.node.x;
				node.y = anchor.node.y - node.height - ARRANGE_GAP;
			} else if (below) {
				node.x = anchor.node.x;
				node.y = anchor.node.y + anchor.node.height + ARRANGE_GAP;
			}
		}

		const atStr = asString(params.at);
		if (atStr) {
			const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(atStr);
			if (!m) return { id, ok: false, error: "Formato de --at inválido (use X,Y)." };
			const dx = Number(m[1]);
			const dy = Number(m[2]);
			const originNode = callerNodeId
				? (resolved.workspace.nodes.find((n) => n.id === callerNodeId) ??
					ws.nodes.find((n) => n.id === callerNodeId))
				: undefined;
			if (originNode) {
				node.x = Math.round(originNode.x + dx);
				node.y = Math.round(originNode.y + dy);
			} else {
				node.x = Math.round(dx);
				node.y = Math.round(dy);
			}
		}

		const x = asNumber(params.x);
		if (x !== undefined) node.x = Math.round(x);
		const y = asNumber(params.y);
		if (y !== undefined) node.y = Math.round(y);
		const width = asNumber(params.width);
		if (width !== undefined) node.width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Math.round(width)));
		const height = asNumber(params.height);
		if (height !== undefined) node.height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Math.round(height)));
		const resolvedColor = resolveNamedColor(
			params.accent ?? params.color,
			node.kind === "note" || node.kind === "portal" ? "note" : "default",
		);
		if (typeof resolvedColor === "string") node.accent = resolvedColor;
		if (params.icon !== undefined) node.icon = asString(params.icon);
		if (params.stackName !== undefined) node.stackName = asString(params.stackName);
		const floorId = asString(params.floorId);
		if (floorId && resolved.workspace.floors.some((f) => f.id === floorId)) {
			node.floorId = floorId;
		}
		resolved.workspace.updatedAt = new Date().toISOString();

		await this.#deps.saveState(state);
		return { id, ok: true, data: { node } };
	}

	async #handleNote(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "create") {
			const content = asRawString(params.content) ?? "";
			const explicitName = asString(params.name);
			const fallbackName = `Nota ${ws.nodes.filter((n) => n.kind === "note").length + 1}`;
			const name = explicitName ?? deriveNoteTitle(content, fallbackName);
			const pinnedName = Boolean(explicitName) || Boolean(params.pinnedName);
			const resolvedColor = resolveNamedColor(params.color ?? params.accent, "note");
			const accent = typeof resolvedColor === "string" ? resolvedColor : "#fff9c4";
			const floor = resolveFloor(ws, asString(params.floorId));
			const pos = findFreePosition(ws.nodes, DEFAULT_NOTE_WIDTH, DEFAULT_NOTE_HEIGHT, ws.viewport, 1280, 760);

			let safeLinkedPath: string | undefined;
			const rawLinkedPath = asString(params.linkedFilePath);
			if (rawLinkedPath) {
				if (!NOTE_EXT_RE.test(rawLinkedPath)) {
					return { id, ok: false, error: "Notas vinculadas aceitam apenas extensões .md, .txt ou .markdown." };
				}
				safeLinkedPath = await assertInsideAllowedRoots(rawLinkedPath, this.#allowedRoots(state));
			}

			let stackName = asString(params.stackName);
			if (!stackName && params.stack === true) {
				const existingStacks = [
					...new Set(ws.nodes.filter((n) => n.kind === "note" && n.stackName).map((n) => n.stackName!)),
				];
				if (existingStacks.length === 1) {
					stackName = existingStacks[0];
				} else {
					return { id, ok: false, error: "Informe o nome do fichário em --stack." };
				}
			}

			const note: NoteNode = {
				id: makeId("note"),
				kind: "note",
				floorId: floor?.id ?? ws.activeFloorId,
				stackName,
				name,
				pinnedName,
				content,
				locked: Boolean(params.locked),
				linkedFilePath: safeLinkedPath,
				x: asNumber(params.x) ?? pos.x,
				y: asNumber(params.y) ?? pos.y,
				width: DEFAULT_NOTE_WIDTH,
				height: DEFAULT_NOTE_HEIGHT,
				zIndex: nextZIndex(ws.nodes),
				accent,
			};
			ws.nodes.push(note);

			let edge: CanvasEdge | undefined;
			if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
				edge = addEdgeIfMissing(ws, callerNodeId, note.id);
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: note, ...(edge ? { edge } : {}) } };
		}

		if (subaction === "import") {
			const filePath = asString(params.file);
			if (!filePath) return { id, ok: false, error: "Parâmetro 'file' é obrigatório." };
			const resolvedPath = await assertInsideAllowedRoots(filePath, this.#allowedRoots(state));
			if (!NOTE_EXT_RE.test(resolvedPath)) {
				return {
					id,
					ok: false,
					error: "note import aceita apenas arquivos de texto/Markdown (.md, .txt ou .markdown).",
				};
			}
			const content = await fs.readFile(resolvedPath, "utf8");
			const isCopy = Boolean(params.copy);
			const name = asString(params.name) ?? path.basename(resolvedPath);
			const floor = resolveFloor(ws, asString(params.floorId));
			const targetWsId = ws.id;
			const targetFloorId = floor?.id ?? ws.activeFloorId;

			const note = await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				if (!freshWs) return null;
				const pos = findFreePosition(
					freshWs.nodes,
					DEFAULT_NOTE_WIDTH,
					DEFAULT_NOTE_HEIGHT,
					freshWs.viewport,
					1280,
					760,
				);
				const createdNote: NoteNode = {
					id: makeId("note"),
					kind: "note",
					floorId: targetFloorId,
					name,
					pinnedName: true,
					content,
					locked: false,
					...(isCopy ? {} : { linkedFilePath: resolvedPath }),
					x: pos.x,
					y: pos.y,
					width: DEFAULT_NOTE_WIDTH,
					height: DEFAULT_NOTE_HEIGHT,
					zIndex: nextZIndex(freshWs.nodes),
					accent: "#fff9c4",
				};
				freshWs.nodes.push(createdNote);
				if (
					callerNodeId &&
					asBoolean(params.connectToCaller) !== false &&
					freshWs.nodes.some((n) => n.id === callerNodeId)
				) {
					addEdgeIfMissing(freshWs, callerNodeId, createdNote.id);
				}
				freshWs.updatedAt = new Date().toISOString();
				return structuredClone(createdNote);
			});
			if (!note) return { id, ok: false, error: "Workspace não encontrado." };
			return { id, ok: true, data: { node: note, linked: !isCopy } };
		}

		if (subaction === "delete" && params.stack) {
			const stackName = asString(params.target) ?? asString(params.stackName);
			if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
			const removedIds = new Set(
				ws.nodes.filter((n) => n.kind === "note" && n.stackName === stackName).map((n) => n.id),
			);
			ws.nodes = ws.nodes.filter((n) => !removedIds.has(n.id));
			ws.edges = ws.edges.filter((e) => !removedIds.has(e.fromId) && !removedIds.has(e.toId));
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { stackName, deletedCount: removedIds.size } };
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da nota é obrigatório." };
		const resolved = resolveNode(state, ws, targetRef, "note");
		if (!resolved || resolved.node.kind !== "note") {
			return { id, ok: false, error: `Nota '${targetRef}' não encontrada.` };
		}
		const note = resolved.node;

		if (subaction === "stack") {
			const stackName = asString(params.stackName);
			if (!stackName) return { id, ok: false, error: "Parâmetro 'stackName' é obrigatório." };
			note.stackName = stackName;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: note } };
		}

		if (subaction === "unstack") {
			note.stackName = undefined;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: note } };
		}

		if (subaction === "read") {
			const lines = note.content.split(/\r?\n/);
			const startLine = asNumber(params.startLine);
			const lineCount = asNumber(params.lineCount);
			let content = note.content;
			if (startLine !== undefined) {
				const startIdx = Math.max(0, Math.floor(startLine) - 1);
				const endIdx = lineCount !== undefined ? startIdx + Math.max(0, Math.floor(lineCount)) : undefined;
				content = lines.slice(startIdx, endIdx).join("\n");
			}
			return {
				id,
				ok: true,
				data: {
					id: note.id,
					name: note.name,
					content,
					locked: note.locked,
					pinnedName: Boolean(note.pinnedName),
					...(note.linkedFilePath ? { linkedFilePath: note.linkedFilePath } : {}),
					totalLines: lines.length,
				},
			};
		}

		if (subaction === "write") {
			if (note.locked) return { id, ok: false, error: `Nota '${note.name}' está bloqueada para edição.` };
			const content = asRawString(params.content);
			if (content === undefined) return { id, ok: false, error: "Parâmetro 'content' é obrigatório." };
			note.content = content;
			if (!note.pinnedName) {
				note.name = deriveNoteTitle(content, note.name);
			}
			if (note.linkedFilePath) {
				const safeLinked = await assertInsideAllowedRoots(note.linkedFilePath, this.#allowedRoots(state));
				await fs.writeFile(safeLinked, content, "utf8");
			}
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: note } };
		}

		if (subaction === "edit") {
			if (note.locked) return { id, ok: false, error: `Nota '${note.name}' está bloqueada para edição.` };
			const oldText = asRawString(params.oldText) ?? asRawString(params.old);
			const newText = asRawString(params.newText) ?? asRawString(params.new);
			if (!oldText || newText === undefined) {
				return { id, ok: false, error: "Parâmetros 'oldText' e 'newText' são obrigatórios." };
			}
			if (!note.content.includes(oldText)) {
				return { id, ok: false, error: "Trecho antigo não encontrado na nota." };
			}
			note.content = asBoolean(params.replaceAll)
				? note.content.replaceAll(oldText, newText)
				: note.content.replace(oldText, newText);
			if (!note.pinnedName) {
				note.name = deriveNoteTitle(note.content, note.name);
			}
			if (note.linkedFilePath) {
				const safeLinked = await assertInsideAllowedRoots(note.linkedFilePath, this.#allowedRoots(state));
				await fs.writeFile(safeLinked, note.content, "utf8");
			}
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: note } };
		}

		if (subaction === "delete") {
			resolved.workspace.nodes = resolved.workspace.nodes.filter((n) => n.id !== note.id);
			resolved.workspace.edges = resolved.workspace.edges.filter(
				(e) => e.fromId !== note.id && e.toId !== note.id,
			);
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: note.id, name: note.name } };
		}

		return { id, ok: false, error: `Subação de nota inválida: '${subaction ?? ""}'.` };
	}

	async #handlePortal(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		if (subaction === "devices") {
			const devices = await listAndroidDevices(this.#deps.androidOptions);
			return { id, ok: true, data: { devices } };
		}

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "create") {
			const simulatorId = asString(params.simulator) ?? asString(params.simulatorId);
			const rawUrl = asString(params.url);
			let resolvedUrl = "about:blank";
			if (rawUrl) {
				const normalized = normalizePortalUrl(rawUrl);
				if (!normalized.ok) return { id, ok: false, error: normalized.error };
				resolvedUrl = normalized.url;
			} else if (!simulatorId) {
				return { id, ok: false, error: "Parâmetro 'url' (ou '--simulator <id>') é obrigatório." };
			}

			// Senha de proxy deve vir resolvida do cliente CLI (nunca ler process.env do Electron).
			if (asString(params.proxyPasswordEnv)) {
				return {
					id,
					ok: false,
					error: "Resolva '--proxy-password-env' na CLI antes de enviar (o servidor não lê variáveis de ambiente do processo principal).",
				};
			}
			const resolvedProxySecret =
				typeof params.proxyPassword === "string" && params.proxyPassword.length > 0
					? params.proxyPassword
					: undefined;

			const rawProxy = asString(params.proxy);
			if (rawProxy && !isValidProxyUrl(rawProxy)) {
				return {
					id,
					ok: false,
					error: `Proxy inválido: '${rawProxy}'. Use http://, https:// ou socks5:// com host:porta e sem senha embutida.`,
				};
			}
			const rawProxyBypass = asString(params.proxyBypass);
			if (rawProxyBypass && !SAFE_PROXY_HOST_LIST_RE.test(rawProxyBypass)) {
				return { id, ok: false, error: "Lista '--proxy-bypass' contém caracteres inválidos." };
			}
			const rawProxyOnly = typeof params.proxyOnly === "string" ? params.proxyOnly.trim() : undefined;
			if (rawProxyOnly && !SAFE_PROXY_HOST_LIST_RE.test(rawProxyOnly)) {
				return { id, ok: false, error: "Lista '--proxy-only' contém caracteres inválidos." };
			}

			const floor = resolveFloor(ws, asString(params.floorId));
			const resolvedColor = resolveNamedColor(params.color ?? params.accent, "note");
			const accent = typeof resolvedColor === "string" ? resolvedColor : "#38bdf8";
			const portalId = makeId("portal");
			const partition = asString(params.partition) ?? `persist:orquestra-portal-${portalId}`;

			let stackName = asString(params.stackName);
			if (!stackName && params.stack === true) {
				const existingStacks = [
					...new Set(ws.nodes.filter((n) => n.kind === "portal" && n.stackName).map((n) => n.stackName!)),
				];
				if (existingStacks.length === 1) stackName = existingStacks[0];
			}

			let width = asNumber(params.width) ?? DEFAULT_PORTAL_WIDTH;
			let height = asNumber(params.height) ?? DEFAULT_PORTAL_HEIGHT;
			const sizeStr = asString(params.size);
			if (sizeStr) {
				const sizeMatch = /^(\d+)x(\d+)$/i.exec(sizeStr);
				if (!sizeMatch) {
					return { id, ok: false, error: "Formato de '--size' inválido (use WxH, ex.: 390x844)." };
				}
				const chromeHeight = getPortalChromeHeight({
					hasDeviceBar: !simulatorId,
					hasStackTabs: Boolean(stackName),
				});
				width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(sizeMatch[1])));
				height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(sizeMatch[2]) + chromeHeight));
			}

			const pos = findFreePosition(ws.nodes, width, height, ws.viewport, 1280, 760);
			const proxyAllowDirect = rawProxyOnly ? false : Boolean(params.proxyAllowDirect);

			const portal: PortalNode = {
				id: portalId,
				kind: "portal",
				floorId: floor?.id ?? ws.activeFloorId,
				name: asString(params.name) ?? (simulatorId ? `Android ${simulatorId}` : new URL(resolvedUrl).hostname),
				url: resolvedUrl,
				partition,
				...(simulatorId ? { simulatorId } : {}),
				...(asString(params.userAgent) ? { userAgent: asString(params.userAgent) } : {}),
				...(rawProxy ? { proxy: rawProxy } : {}),
				...(rawProxyBypass ? { proxyBypass: rawProxyBypass } : {}),
				...(rawProxyOnly ? { proxyOnly: rawProxyOnly } : {}),
				...(proxyAllowDirect ? { proxyAllowDirect: true } : {}),
				...(stackName ? { stackName } : {}),
				x: asNumber(params.x) ?? pos.x,
				y: asNumber(params.y) ?? pos.y,
				width: Math.round(width),
				height: Math.round(height),
				zIndex: nextZIndex(ws.nodes),
				accent,
			};
			if (resolvedProxySecret && this.#deps.setProxyAuth) {
				this.#deps.setProxyAuth(
					partition,
					asString(params.proxyUser) ?? asString(params.proxyUsername) ?? "",
					resolvedProxySecret,
				);
			}
			ws.nodes.push(portal);
			if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
				addEdgeIfMissing(ws, callerNodeId, portal.id);
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return {
				id,
				ok: true,
				data: {
					node: portal,
					...(resolvedProxySecret ? { proxyAuthConfigured: true } : {}),
				},
			};
		}

		if (subaction === "close" && params.stack) {
			const stackName = asString(params.target) ?? asString(params.stackName);
			if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
			const removedIds = new Set(
				ws.nodes.filter((n) => n.kind === "portal" && n.stackName === stackName).map((n) => n.id),
			);
			ws.nodes = ws.nodes.filter((n) => !removedIds.has(n.id));
			ws.edges = ws.edges.filter((e) => !removedIds.has(e.fromId) && !removedIds.has(e.toId));
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { stackName, closedCount: removedIds.size } };
		}

		if ((subaction === "unload" || subaction === "load") && params.stack) {
			const stackName = asString(params.target) ?? asString(params.stackName);
			if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
			const matched = ws.nodes.filter(
				(n): n is PortalNode => n.kind === "portal" && n.stackName === stackName,
			);
			if (matched.length === 0) {
				return { id, ok: false, error: `Fichário de portais '${stackName}' não encontrado.` };
			}
			for (const p of matched) {
				p.unloaded = subaction === "unload";
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return {
				id,
				ok: true,
				data: {
					stackName,
					affectedCount: matched.length,
					unloaded: subaction === "unload",
				},
			};
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do portal é obrigatório." };
		const resolved = resolveNode(state, ws, targetRef, "portal");
		if (!resolved || resolved.node.kind !== "portal") {
			return { id, ok: false, error: `Portal '${targetRef}' não encontrado.` };
		}
		const portal = resolved.node;

		if (subaction === "navigate") {
			const rawUrl = asString(params.url);
			if (!rawUrl) return { id, ok: false, error: "Parâmetro 'url' é obrigatório." };
			const normalized = normalizePortalUrl(rawUrl);
			if (!normalized.ok) return { id, ok: false, error: normalized.error };
			portal.url = normalized.url;
			portal.unloaded = false;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
		}

		if (subaction === "duplicate") {
			const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
			portal.partition = partition;
			let dupStack = asString(params.stackName) ?? portal.stackName;
			if (params.stack === true && !asString(params.stackName)) {
				const existingStacks = [
					...new Set(
						resolved.workspace.nodes
							.filter((n) => n.kind === "portal" && n.stackName)
							.map((n) => n.stackName!),
					),
				];
				if (existingStacks.length === 1) dupStack = existingStacks[0];
			}
			const copy: PortalNode = {
				...portal,
				id: makeId("portal"),
				name: asString(params.name) ?? `${portal.name} (cópia)`,
				...(dupStack ? { stackName: dupStack } : {}),
				x: portal.x + 40,
				y: portal.y + 40,
				zIndex: nextZIndex(resolved.workspace.nodes),
				partition,
			};
			resolved.workspace.nodes.push(copy);
			if (
				callerNodeId &&
				asBoolean(params.connectToCaller) !== false &&
				resolved.workspace.nodes.some((n) => n.id === callerNodeId)
			) {
				addEdgeIfMissing(resolved.workspace, callerNodeId, copy.id);
			}
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: copy } };
		}

		if (subaction === "unload") {
			portal.unloaded = true;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
		}

		if (subaction === "load") {
			portal.unloaded = false;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
		}

		if (subaction === "stack") {
			const stackName = asString(params.stackName);
			if (!stackName) return { id, ok: false, error: "Parâmetro 'stackName' é obrigatório." };
			portal.stackName = stackName;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
		}

		if (subaction === "unstack") {
			portal.stackName = undefined;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
		}

		if (subaction === "edit") {
			const rawUrl = asString(params.url);
			if (rawUrl) {
				const normalized = normalizePortalUrl(rawUrl);
				if (!normalized.ok) return { id, ok: false, error: normalized.error };
				portal.url = normalized.url;
			}
			if (asString(params.proxyPasswordEnv)) {
				return {
					id,
					ok: false,
					error: "Resolva '--proxy-password-env' na CLI antes de enviar (o servidor não lê variáveis de ambiente do processo principal).",
				};
			}
			const resolvedProxySecret =
				typeof params.proxyPassword === "string" && params.proxyPassword.length > 0
					? params.proxyPassword
					: undefined;

			const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
			if (params.noProxy) {
				portal.proxy = undefined;
				portal.proxyBypass = undefined;
				portal.proxyOnly = undefined;
				portal.proxyAllowDirect = undefined;
				this.#deps.clearProxyAuth?.(partition);
			} else {
				if (params.proxy !== undefined) {
					const nextProxy = asString(params.proxy);
					if (nextProxy && !isValidProxyUrl(nextProxy)) {
						return {
							id,
							ok: false,
							error: `Proxy inválido: '${nextProxy}'. Use http://, https:// ou socks5:// com host:porta e sem senha embutida.`,
						};
					}
					portal.proxy = nextProxy;
					if (!nextProxy) this.#deps.clearProxyAuth?.(partition);
				}
				if (params.proxyOnly !== undefined) {
					const nextOnly = typeof params.proxyOnly === "string" ? params.proxyOnly.trim() : "";
					if (nextOnly && !SAFE_PROXY_HOST_LIST_RE.test(nextOnly)) {
						return { id, ok: false, error: "Lista '--proxy-only' contém caracteres inválidos." };
					}
					portal.proxyOnly = nextOnly || undefined;
					if (nextOnly) portal.proxyAllowDirect = false;
				}
				if (params.proxyBypass !== undefined) {
					const nextBypass = typeof params.proxyBypass === "string" ? params.proxyBypass.trim() : "";
					if (nextBypass && !SAFE_PROXY_HOST_LIST_RE.test(nextBypass)) {
						return { id, ok: false, error: "Lista '--proxy-bypass' contém caracteres inválidos." };
					}
					portal.proxyBypass = nextBypass || undefined;
				}
				if (params.noProxyAllowDirect) {
					portal.proxyAllowDirect = undefined;
				} else if (params.proxyAllowDirect !== undefined) {
					portal.proxyAllowDirect = Boolean(params.proxyAllowDirect) || undefined;
				}
			}

			if (params.noProxyPassword) {
				this.#deps.clearProxyAuth?.(partition);
			} else if (resolvedProxySecret && this.#deps.setProxyAuth) {
				portal.partition = partition;
				this.#deps.setProxyAuth(partition, asString(params.proxyUser) ?? "", resolvedProxySecret);
			}

			if (params.userAgent !== undefined) portal.userAgent = asString(params.userAgent);
			if (params.simulator !== undefined || params.simulatorId !== undefined) {
				portal.simulatorId = asString(params.simulator) ?? asString(params.simulatorId);
			}
			if (params.name !== undefined && asString(params.name)) portal.name = asString(params.name)!;
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return {
				id,
				ok: true,
				data: {
					node: portal,
					...(resolvedProxySecret ? { proxyAuthConfigured: true } : {}),
				},
			};
		}

		if (subaction === "close") {
			const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
			resolved.workspace.nodes = resolved.workspace.nodes.filter((n) => n.id !== portal.id);
			resolved.workspace.edges = resolved.workspace.edges.filter(
				(e) => e.fromId !== portal.id && e.toId !== portal.id,
			);
			const stillUsesPartition = resolved.workspace.nodes.some(
				(n) => n.kind === "portal" && (n.partition ?? `persist:orquestra-portal-${n.id}`) === partition,
			);
			if (!stillUsesPartition) {
				this.#deps.clearProxyAuth?.(partition);
			}
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { closedId: portal.id, name: portal.name } };
		}

		// `portal info` nunca acorda portais descarregados e também suporta portais Android.
		if (subaction === "info") {
			const stackCount = portal.stackName
				? resolved.workspace.nodes.filter(
						(n) => n.kind === "portal" && n.stackName === portal.stackName,
					).length
				: 0;
			const chromeHeight = getPortalChromeHeight({
				hasDeviceBar: !portal.simulatorId,
				hasStackTabs: stackCount > 1,
			});
			const baseInfo: Record<string, unknown> = {
				id: portal.id,
				name: portal.name,
				url: portal.url,
				unloaded: Boolean(portal.unloaded),
				state: portal.unloaded ? "unloaded" : "loaded",
				width: portal.width,
				height: portal.height,
				viewportWidth: Math.max(0, Math.round(portal.width)),
				viewportHeight: Math.max(0, Math.round(portal.height - chromeHeight)),
				partition: portal.partition ?? `persist:orquestra-portal-${portal.id}`,
				...(portal.userAgent ? { userAgent: portal.userAgent } : {}),
				...(portal.proxy ? { proxy: portal.proxy } : {}),
				...(portal.proxyBypass ? { proxyBypass: portal.proxyBypass } : {}),
				...(portal.proxyOnly ? { proxyOnly: portal.proxyOnly } : {}),
				...(portal.proxyAllowDirect ? { proxyAllowDirect: true } : {}),
				...(portal.simulatorId ? { simulatorId: portal.simulatorId, kind: "android" } : { kind: "web" }),
			};
			if (!portal.unloaded && !portal.simulatorId && this.#deps.executePortalCommand) {
				const live = await this.#deps.executePortalCommand(portal.id, "info", params).catch(() => null);
				if (live?.ok && live.data && typeof live.data === "object") {
					return { id, ok: true, data: { ...baseInfo, ...(live.data as Record<string, unknown>) } };
				}
			}
			return { id, ok: true, data: baseInfo };
		}

		const checkArgsList = Array.isArray(params.args) ? params.args : [];
		const isCheckScreenshot =
			subaction === "check" && checkArgsList.length === 0 && !asString(params.selector);
		const effectiveSubaction = isCheckScreenshot ? "screenshot" : subaction;
		const shouldSaveCapture = Boolean(params.saveCapture) || isCheckScreenshot;

		if (effectiveSubaction && portal.simulatorId && ANDROID_PORTAL_VERBS.has(effectiveSubaction)) {
			const dev = portal.simulatorId;
			const argsList = Array.isArray(params.args) ? params.args.map(String) : [];
			const opts = this.#deps.androidOptions;
			const parseAndroidPoint = async (
				rawX: unknown,
				rawY: unknown,
				token?: string,
			): Promise<{ x: number; y: number } | null> => {
				if (typeof rawX === "number" && Number.isFinite(rawX) && typeof rawY === "number" && Number.isFinite(rawY)) {
					return { x: rawX, y: rawY };
				}
				if (token && token.includes(",")) {
					const [cx, cy] = token.split(",").map((v) => Number(v.trim()));
					if (Number.isFinite(cx) && Number.isFinite(cy)) return { x: cx!, y: cy! };
				}
				if (token && /^@e\d+$/i.test(token)) {
					const snap = await androidSnapshot(dev, opts);
					const el = snap.elements.find((e) => e.ref.toLowerCase() === token.toLowerCase());
					if (el) return { x: el.x, y: el.y };
				}
				return null;
			};

			switch (effectiveSubaction) {
				case "snapshot":
				case "a11y": {
					const snap = await androidSnapshot(dev, opts);
					return { id, ok: true, data: { deviceId: dev, elements: snap.elements } };
				}
				case "tap": {
					let pt = await parseAndroidPoint(asNumber(params.x), asNumber(params.y), argsList[0]);
					if (!pt) {
						const x = Number(argsList[0]);
						const y = Number(argsList[1]);
						if (Number.isFinite(x) && Number.isFinite(y)) pt = { x, y };
					}
					if (!pt) {
						return { id, ok: false, error: "Informe coordenadas x,y (ou x y / @ref) válidas para tap." };
					}
					await androidTap(dev, pt.x, pt.y, opts);
					return { id, ok: true, data: { deviceId: dev, x: pt.x, y: pt.y } };
				}
				case "swipe": {
					let p1 = await parseAndroidPoint(asNumber(params.x1), asNumber(params.y1), argsList[0]);
					let p2 = p1 ? await parseAndroidPoint(asNumber(params.x2), asNumber(params.y2), argsList[1]) : null;
					let ms = asNumber(params.ms);
					if (p1 && p2) {
						ms ??= argsList[2] ? Number(argsList[2]) : 250;
					} else {
						const x1 = asNumber(params.x1) ?? Number(argsList[0]);
						const y1 = asNumber(params.y1) ?? Number(argsList[1]);
						const x2 = asNumber(params.x2) ?? Number(argsList[2]);
						const y2 = asNumber(params.y2) ?? Number(argsList[3]);
						ms ??= argsList[4] ? Number(argsList[4]) : 250;
						if ([x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
							p1 = { x: x1, y: y1 };
							p2 = { x: x2, y: y2 };
						}
					}
					if (!p1 || !p2) {
						return { id, ok: false, error: "Informe x1,y1 x2,y2 (ou @ref1 @ref2 / x1 y1 x2 y2) válidos para swipe." };
					}
					await androidSwipe(dev, p1.x, p1.y, p2.x, p2.y, Number.isFinite(ms) ? ms : 250, opts);
					return { id, ok: true, data: { deviceId: dev, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, ms: Number.isFinite(ms) ? ms : 250 } };
				}
				case "button": {
					const key = asString(params.key) ?? argsList[0] ?? "back";
					await androidKey(dev, key, opts);
					return { id, ok: true, data: { deviceId: dev, key } };
				}
				case "home":
					await androidHome(dev, opts);
					return { id, ok: true, data: { deviceId: dev, action: "home" } };
				case "lock":
					await androidLock(dev, opts);
					return { id, ok: true, data: { deviceId: dev, action: "lock" } };
				case "type": {
					const text = asRawString(params.text) ?? asRawString(params.value) ?? argsList.join(" ");
					await androidType(dev, text, opts);
					return { id, ok: true, data: { deviceId: dev, typed: text.length } };
				}
				case "launch": {
					const pkg = asString(params.packageName) ?? argsList[0];
					if (!pkg) return { id, ok: false, error: "Informe o nome do pacote Android." };
					await androidLaunch(dev, pkg, opts);
					return { id, ok: true, data: { deviceId: dev, packageName: pkg } };
				}
				case "terminate": {
					const pkg = asString(params.packageName) ?? argsList[0];
					if (!pkg) return { id, ok: false, error: "Informe o nome do pacote Android." };
					await androidTerminate(dev, pkg, opts);
					return { id, ok: true, data: { deviceId: dev, packageName: pkg } };
				}
				case "rotate": {
					const orientation = asString(params.orientation) ?? argsList[0];
					const rotInfo = await androidRotate(dev, orientation, opts);
					return { id, ok: true, data: { deviceId: dev, ...(orientation ? { orientation } : {}), ...rotInfo } };
				}
				case "screenshot": {
					const imageBase64 = await androidScreenshot(dev, opts);
					const saved = shouldSaveCapture
						? await savePrivateCapture(imageBase64, "android")
						: undefined;
					return {
						id,
						ok: true,
						data: {
							deviceId: dev,
							format: "png",
							base64: imageBase64,
							...(saved ? { path: saved.path, savedBytes: saved.savedBytes } : {}),
						},
					};
				}
				case "shutdown":
					await androidShutdown(dev, opts);
					return { id, ok: true, data: { deviceId: dev, action: "shutdown" } };
			}
		}

		if (effectiveSubaction && PORTAL_BRIDGE_VERBS.has(effectiveSubaction)) {
			if (!this.#deps.executePortalCommand) {
				return { id, ok: false, error: "Ponte de comandos do portal indisponível." };
			}
			const bridgeRes = await this.#deps.executePortalCommand(portal.id, effectiveSubaction, params);
			let savedCapture: { path: string; savedBytes: number } | undefined;
			if (
				bridgeRes.ok &&
				shouldSaveCapture &&
				effectiveSubaction === "screenshot" &&
				bridgeRes.data &&
				typeof bridgeRes.data === "object"
			) {
				const rec = bridgeRes.data as Record<string, unknown>;
				const rawImg =
					typeof rec.dataUrl === "string"
						? rec.dataUrl
						: typeof rec.base64 === "string"
							? rec.base64
							: undefined;
				if (rawImg) {
					savedCapture = await savePrivateCapture(rawImg, "portal");
				}
			}
			const finalData =
				savedCapture && bridgeRes.data && typeof bridgeRes.data === "object"
					? { ...(bridgeRes.data as Record<string, unknown>), path: savedCapture.path, savedBytes: savedCapture.savedBytes }
					: bridgeRes.data;
			return {
				id,
				ok: bridgeRes.ok,
				...(finalData !== undefined ? { data: finalData } : {}),
				...(bridgeRes.error ? { error: bridgeRes.error } : {}),
			};
		}

		return { id, ok: false, error: `Subação de portal inválida: '${subaction ?? ""}'.` };
	}

	async #handleSpace(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			return { id, ok: true, data: { activeSpaceId: state.activeSpaceId, spaces: state.spaces } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' do space é obrigatório." };
			const resolvedColor = resolveNamedColor(params.color, "default");
			let remote: RemoteSpaceConfig | undefined;
			if (params.remote !== undefined) {
				remote = sanitizeRemoteSpaceConfig(params.remote);
				if (!remote) {
					return { id, ok: false, error: "Configuração remota inválida (verifique tipo, host/container e porta)." };
				}
			}
			const space: Space = {
				id: makeId("space"),
				name,
				color: typeof resolvedColor === "string" ? resolvedColor : "#38bdf8",
				...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
				...(remote ? { remote } : {}),
			};
			state.spaces.push(space);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { space } };
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do space é obrigatório." };
		const idx = state.spaces.findIndex((s) => s.id === targetRef || s.name.toLowerCase() === targetRef.toLowerCase());
		if (idx === -1) return { id, ok: false, error: `Space '${targetRef}' não encontrado.` };
		const space = state.spaces[idx]!;

		if (subaction === "test") {
			if (!space.remote) {
				return { id, ok: false, error: `O space '${space.name}' é local (sem configuração remota).` };
			}
			const res = await testRemoteConnection(space.remote);
			return {
				id,
				ok: res.ok,
				...(res.message ? { data: { message: res.message, remote: space.remote } } : {}),
				...(res.error ? { error: res.error } : {}),
			};
		}

		if (subaction === "edit") {
			const newName = asString(params.name);
			if (newName) space.name = newName;
			const resolvedColor = resolveNamedColor(params.color, "default");
			if (resolvedColor === null) {
				space.color = "#e879a0";
			} else if (typeof resolvedColor === "string") {
				space.color = resolvedColor;
			}
			if (params.icon !== undefined) space.icon = asString(params.icon);
			if (params.remote !== undefined) {
				if (params.remote === null) {
					space.remote = undefined;
				} else {
					const cleanRemote = sanitizeRemoteSpaceConfig(params.remote);
					if (!cleanRemote) {
						return { id, ok: false, error: "Configuração remota inválida." };
					}
					space.remote = cleanRemote;
				}
			}
			await this.#deps.saveState(state);
			return { id, ok: true, data: { space } };
		}

		if (subaction === "move") {
			if (idx === 0) {
				return { id, ok: false, error: "O space padrão permanece sempre na primeira posição." };
			}
			const toIndex = asNumber(params.index) ?? asNumber(params.to);
			let targetIndex: number | undefined;
			if (toIndex !== undefined) {
				targetIndex = Math.floor(toIndex);
			} else if (params.direction === "left" || asBoolean(params.left)) {
				targetIndex = idx - 1;
			} else if (params.direction === "right" || asBoolean(params.right)) {
				targetIndex = idx + 1;
			}
			if (targetIndex === undefined) {
				return { id, ok: false, error: "Informe o índice (--to N / <indice>) ou direção (--left / --right)." };
			}
			// O space padrão (índice 0) permanece primeiro; demais ocupam [1 .. length-1].
			if (targetIndex <= 0) {
				return { id, ok: false, error: "O space padrão permanece sempre na primeira posição (use índice >= 1)." };
			}
			state.spaces.splice(idx, 1);
			const clamped = Math.max(1, Math.min(state.spaces.length, targetIndex));
			state.spaces.splice(clamped, 0, space);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { spaces: state.spaces } };
		}

		if (subaction === "delete") {
			if (idx === 0 || state.spaces.length <= 1) {
				return { id, ok: false, error: "Não é possível remover o space padrão." };
			}
			state.spaces.splice(idx, 1);
			const fallbackId = state.spaces[0]!.id;
			for (const ws of state.workspaces) {
				if (ws.spaceId === space.id) ws.spaceId = fallbackId;
			}
			if (state.activeSpaceId === space.id) state.activeSpaceId = fallbackId;
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: space.id, name: space.name } };
		}

		return { id, ok: false, error: `Subação de space inválida: '${subaction ?? ""}'.` };
	}

	async #handleWorkspace(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			const activePtys = this.#deps.ptyManager?.listActive() ?? {};
			const workspaces = state.workspaces.map((w) => ({
				id: w.id,
				name: w.name,
				rootDir: w.rootDir,
				spaceId: w.spaceId,
				...(w.groupName ? { groupName: w.groupName } : {}),
				...(w.folderName ? { folderName: w.folderName } : {}),
				pinned: Boolean(w.pinned),
				active: w.id === state.activeWorkspaceId,
				activeFloorId: w.activeFloorId,
				floorsCount: w.floors.length,
				nodesCount: w.nodes.length,
				activePtysCount: Object.values(activePtys).filter((p) => p.workspaceId === w.id).length,
			}));
			return { id, ok: true, data: { activeWorkspaceId: state.activeWorkspaceId, workspaces } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			const rootDir = asString(params.rootDir) ?? asString(params.dir);
			if (!name || !rootDir) {
				return { id, ok: false, error: "Parâmetros 'name' e '--dir'/'rootDir' são obrigatórios." };
			}
			const resolvedDir = path.resolve(rootDir);
			const dirStat = await fs.stat(resolvedDir).catch(() => null);
			if (!dirStat || !dirStat.isDirectory()) {
				return { id, ok: false, error: `Diretório do workspace não existe: '${resolvedDir}'.` };
			}
			const now = new Date().toISOString();
			const ground = createGroundFloor(resolvedDir);
			const requestedSpace = asString(params.spaceId) ?? asString(params.space);
			const spaceObj = requestedSpace ? resolveSpace(state, requestedSpace) : undefined;
			const spaceId = spaceObj?.id ?? state.activeSpaceId;
			const resolvedColor = resolveNamedColor(params.folderColor ?? params.color, "default");
			const folderColor = typeof resolvedColor === "string" ? resolvedColor : "#e879a0";
			const groupName = asString(params.group);
			const folderName = asString(params.folder);

			const ws: Workspace = {
				id: makeId("ws"),
				spaceId,
				...(groupName ? { groupName } : {}),
				...(folderName ? { folderName } : {}),
				name,
				rootDir: resolvedDir,
				folderColor,
				activeFloorId: ground.id,
				floors: [ground],
				bands: [],
				drawings: [],
				viewport: { x: 160, y: 120, zoom: 1 },
				nodes: [],
				edges: [],
				createdAt: now,
				updatedAt: now,
			};

			const fromSource = asString(params.from);
			if (fromSource) {
				const sourceWs = resolveWorkspace(state, fromSource);
				if (sourceWs) {
					const sourceGround = resolveGroundFloor(sourceWs);
					const sourceNodes = sourceWs.nodes.filter(
						(n) => !n.floorId || !sourceGround || n.floorId === sourceGround.id,
					);
					const idByOld = new Map<string, string>();
					let z = 1;
					for (const item of sourceNodes) {
						const newId = makeId(item.kind === "terminal" ? "term" : item.kind);
						idByOld.set(item.id, newId);
						const clone = structuredClone(item) as CanvasNode;
						clone.id = newId;
						clone.floorId = ground.id;
						clone.zIndex = z++;
						if (clone.kind === "terminal") {
							clone.lastSessionId = undefined;
							clone.cwd = resolvedDir;
						} else if (clone.kind === "files") {
							clone.rootDir = resolvedDir;
						} else if (clone.kind === "portal") {
							clone.partition = `persist:orquestra-portal-${newId}`;
						}
						ws.nodes.push(clone);
					}
					for (const edge of sourceWs.edges) {
						const a = idByOld.get(edge.fromId);
						const b = idByOld.get(edge.toId);
						if (a && b && a !== b) addEdgeIfMissing(ws, a, b, edge.bandName);
					}
				} else {
					const tpl = state.partituras.find(
						(p) => p.id === fromSource || p.name.toLowerCase() === fromSource.toLowerCase(),
					);
					if (!tpl) {
						return { id, ok: false, error: `Workspace ou partitura '${fromSource}' não encontrado.` };
					}
					const idByKey = new Map<string, string>();
					let z = 1;
					for (const item of tpl.nodes) {
						const { templateKey, ...rest } = structuredClone(item);
						const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
						idByKey.set(templateKey, newId);
						const node = { ...rest, id: newId, floorId: ground.id, zIndex: z++ } as CanvasNode;
						if (node.kind === "terminal") {
							node.lastSessionId = undefined;
							node.cwd = resolvedDir;
						} else if (node.kind === "portal") {
							node.partition = `persist:orquestra-portal-${newId}`;
						}
						ws.nodes.push(node);
					}
					for (const edge of tpl.edges) {
						const a = idByKey.get(edge.fromKey);
						const b = idByKey.get(edge.toKey);
						if (a && b && a !== b) addEdgeIfMissing(ws, a, b);
					}
				}
			}

			await this.#commitMutation((fresh) => {
				fresh.workspaces.push(ws);
				if (asBoolean(params.activate)) {
					fresh.activeWorkspaceId = ws.id;
					fresh.activeSpaceId = spaceId;
				}
			});
			return { id, ok: true, data: { workspace: ws } };
		}

		const targetWs = resolveWorkspace(state, asString(params.target) ?? asString(params.workspaceId), callerNodeId);
		if (!targetWs) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "rename") {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' é obrigatório." };
			targetWs.name = name;
			targetWs.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { workspace: targetWs } };
		}

		if (subaction === "move") {
			if (params.root) {
				targetWs.groupName = undefined;
				targetWs.folderName = undefined;
			}
			if (params.group !== undefined) targetWs.groupName = asString(params.group);
			if (params.folder !== undefined) targetWs.folderName = asString(params.folder);
			const spaceRef = asString(params.spaceId) ?? asString(params.space);
			if (spaceRef) {
				const sp = resolveSpace(state, spaceRef);
				if (!sp) return { id, ok: false, error: `Space '${spaceRef}' não encontrado.` };
				targetWs.spaceId = sp.id;
			}
			if (params.pin) targetWs.pinned = true;
			if (params.unpin) targetWs.pinned = false;
			targetWs.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { workspace: targetWs } };
		}

		if (subaction === "delete") {
			if (state.workspaces.length <= 1) {
				return { id, ok: false, error: "Não é possível remover o único workspace." };
			}
			this.#deps.ptyManager?.unloadWorkspace(targetWs.id);
			state.workspaces = state.workspaces.filter((w) => w.id !== targetWs.id);
			if (state.activeWorkspaceId === targetWs.id) {
				state.activeWorkspaceId = state.workspaces[0]!.id;
				state.activeSpaceId = state.workspaces[0]!.spaceId;
			}
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: targetWs.id, name: targetWs.name } };
		}

		if (subaction === "unload") {
			const unloadedCount = this.#deps.ptyManager?.unloadWorkspace(targetWs.id) ?? 0;
			return { id, ok: true, data: { workspaceId: targetWs.id, name: targetWs.name, unloadedCount } };
		}

		return { id, ok: false, error: `Subação de workspace inválida: '${subaction ?? ""}'.` };
	}

	async #handleFloor(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list" && params.all) {
			const all = state.workspaces.map((w) => ({
				workspaceId: w.id,
				workspaceName: w.name,
				activeFloorId: w.activeFloorId,
				floors: w.floors,
			}));
			return { id, ok: true, data: { workspaces: all } };
		}

		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "list") {
			return { id, ok: true, data: { workspaceId: ws.id, activeFloorId: ws.activeFloorId, floors: ws.floors } };
		}

		if (subaction === "create") {
			const fromRef = asString(params.fromFloor) ?? asString(params.from);
			const copyGround = Boolean(asBoolean(params.copyGround));
			let sourceFloor: Floor | undefined;
			let fromPath: string | undefined;
			if (fromRef) {
				const maybeFloor = resolveFloor(ws, fromRef);
				if (maybeFloor) {
					sourceFloor = maybeFloor;
				} else {
					const candidatePath = path.resolve(ws.rootDir, fromRef);
					const dirStat = await fs.stat(candidatePath).catch(() => null);
					if (dirStat?.isDirectory()) {
						fromPath = candidatePath;
					} else {
						return { id, ok: false, error: `Floor ou diretório de origem '${fromRef}' não encontrado.` };
					}
				}
			}
			if (copyGround && !sourceFloor) {
				sourceFloor = resolveGroundFloor(ws);
			}

			const rawPr = params.pr ?? params.pullRequest;
			const prRef = asString(rawPr) ?? (asNumber(rawPr) !== undefined ? String(rawPr) : undefined);
			const copyMode = Boolean(asBoolean(params.copyMode) ?? asBoolean(params.copy));
			let res;
			if (prRef) {
				res = await this.#floorOps.createPr({
					rootDir: fromPath ?? ws.rootDir,
					pr: prRef,
					name: asString(params.name),
					copyMode,
				});
			} else {
				const name = asString(params.name);
				if (!name) return { id, ok: false, error: "Parâmetro 'name' do floor é obrigatório." };
				res = await this.#floorOps.create({
					rootDir: ws.rootDir,
					name,
					branch: asString(params.branch),
					existingBranch: asBoolean(params.existingBranch),
					noGit: asBoolean(params.noGit),
					copyMode,
					dirPath: asString(params.dirPath),
					...(fromPath ? { fromPath } : {}),
				});
			}
			if (!res.ok || !res.floor) {
				return { id, ok: false, error: res.error ?? "Falha ao criar floor." };
			}
			const createdFloor = res.floor;
			const targetWsId = ws.id;
			const sourceFloorId = sourceFloor?.id;
			const sourceFloorIsGround = Boolean(sourceFloor?.isGround);
			const sourceFloorDir = sourceFloor?.dirPath;
			const partituraRef = asString(params.partitura);

			const meta = await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				if (!freshWs) return null;
				freshWs.floors.push(createdFloor);

				let appliedPartitura: string | undefined;
				let copiedNodesCount: number | undefined;
				if (partituraRef) {
					const tpl = fresh.partituras.find(
						(p) => p.id === partituraRef || p.name.toLowerCase() === partituraRef.toLowerCase(),
					);
					if (tpl) {
						appliedPartitura = tpl.name;
						const idByKey = new Map<string, string>();
						let z = nextZIndex(freshWs.nodes);
						for (const item of tpl.nodes) {
							const { templateKey, ...rest } = structuredClone(item);
							const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
							idByKey.set(templateKey, newId);
							const clone = { ...rest, id: newId, floorId: createdFloor.id, zIndex: z++ } as CanvasNode;
							if (clone.kind === "terminal") {
								clone.lastSessionId = undefined;
								clone.cwd = createdFloor.dirPath;
							} else if (clone.kind === "portal") {
								clone.partition = `persist:orquestra-portal-${newId}`;
							}
							freshWs.nodes.push(clone);
						}
						for (const edgeTpl of tpl.edges) {
							const a = idByKey.get(edgeTpl.fromKey);
							const b = idByKey.get(edgeTpl.toKey);
							if (a && b && a !== b) addEdgeIfMissing(freshWs, a, b);
						}
					}
				} else if (sourceFloorId) {
					const sourceNodes = freshWs.nodes.filter(
						(n) => n.floorId === sourceFloorId || (sourceFloorIsGround && !n.floorId),
					);
					const idByOldId = new Map<string, string>();
					let z = nextZIndex(freshWs.nodes);
					for (const item of sourceNodes) {
						const newId = makeId(item.kind === "terminal" ? "term" : item.kind);
						idByOldId.set(item.id, newId);
						const clone = structuredClone(item) as CanvasNode;
						clone.id = newId;
						clone.floorId = createdFloor.id;
						clone.zIndex = z++;
						if (clone.kind === "terminal") {
							clone.lastSessionId = undefined;
							if (!clone.cwd || clone.cwd === sourceFloorDir) {
								clone.cwd = createdFloor.dirPath;
							}
						} else if (clone.kind === "files") {
							if (!clone.rootDir || clone.rootDir === sourceFloorDir) {
								clone.rootDir = createdFloor.dirPath;
							}
						} else if (clone.kind === "portal") {
							clone.partition = `persist:orquestra-portal-${newId}`;
						}
						freshWs.nodes.push(clone);
					}
					const sourceIdSet = new Set(sourceNodes.map((n) => n.id));
					for (const edge of freshWs.edges) {
						if (!sourceIdSet.has(edge.fromId) || !sourceIdSet.has(edge.toId)) continue;
						const a = idByOldId.get(edge.fromId);
						const b = idByOldId.get(edge.toId);
						if (a && b && a !== b) addEdgeIfMissing(freshWs, a, b, edge.bandName);
					}
					copiedNodesCount = sourceNodes.length;
				}

				if (asBoolean(params.activate)) {
					freshWs.activeFloorId = createdFloor.id;
				}
				freshWs.updatedAt = new Date().toISOString();
				return { appliedPartitura, copiedNodesCount };
			});

			return {
				id,
				ok: true,
				data: {
					floor: createdFloor,
					message: res.message,
					...(meta?.appliedPartitura ? { appliedPartitura: meta.appliedPartitura } : {}),
					...(sourceFloorId && meta?.copiedNodesCount !== undefined
						? { copiedFromFloor: sourceFloorId, copiedNodesCount: meta.copiedNodesCount }
						: {}),
				},
			};
		}

		const callerNodeForFloor = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
		const floorTargetRef =
			asString(params.floor) ??
			asString(params.target) ??
			(subaction === "status" ? callerNodeForFloor?.floorId : undefined);
		const floor = resolveFloor(ws, floorTargetRef);
		if (!floor) return { id, ok: false, error: "Floor não encontrado." };

		if (subaction === "checks") {
			const checksRes = await this.#floorOps.checks({ rootDir: ws.rootDir, floor });
			return {
				id,
				ok: checksRes.ok,
				data: checksRes,
				...(checksRes.error ? { error: checksRes.error } : {}),
			};
		}

		if (subaction === "set-dir") {
			const dirPath = asString(params.dirPath);
			if (!dirPath) return { id, ok: false, error: "Parâmetro 'dirPath' é obrigatório." };
			floor.dirPath = await assertInsideAllowedRoots(dirPath, this.#allowedRoots(state));
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { floor } };
		}

		if (subaction === "unload") {
			const nodeIds = ws.nodes.filter((n) => n.floorId === floor.id && n.kind === "terminal").map((n) => n.id);
			let unloadedCount = 0;
			if (this.#deps.ptyManager?.killMany) {
				unloadedCount = this.#deps.ptyManager.killMany(nodeIds);
			} else if (this.#deps.ptyManager) {
				for (const nid of nodeIds) {
					if (this.#deps.ptyManager.kill(nid)) unloadedCount++;
				}
			}
			floor.unloaded = true;
			floor.asleepReason = params.keepUnloaded ? "kept_unloaded" : "asleep";
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { floor, unloadedCount } };
		}

		if (subaction === "load") {
			const floorIdToLoad = floor.id;
			const targetWsId = ws.id;
			const terminalIds = ws.nodes
				.filter(
					(n) =>
						n.kind === "terminal" &&
						(n.floorId === floorIdToLoad || (floor.isGround && !n.floorId)),
				)
				.map((n) => n.id);
			await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				const freshFloor = freshWs?.floors.find((f) => f.id === floorIdToLoad);
				if (!freshWs || !freshFloor) return;
				freshFloor.unloaded = false;
				freshFloor.asleepReason = undefined;
				if (asBoolean(params.activate)) freshWs.activeFloorId = freshFloor.id;
				freshWs.updatedAt = new Date().toISOString();
			});
			let startedCount = 0;
			if (this.#deps.ensurePtyStarted) {
				for (const tid of terminalIds) {
					if (await this.#deps.ensurePtyStarted(tid)) startedCount++;
				}
			} else if (this.#deps.ptyManager) {
				const stAfter = await this.#deps.getState();
				const wsAfter = stAfter.workspaces.find((w) => w.id === targetWsId);
				const floorAfter = wsAfter?.floors.find((f) => f.id === floorIdToLoad);
				if (wsAfter) {
					for (const tid of terminalIds) {
						const term = wsAfter.nodes.find(
							(n): n is TerminalNode => n.id === tid && n.kind === "terminal",
						);
						if (!term) continue;
						const res = this.#deps.ptyManager.start({
							nodeId: term.id,
							workspaceId: wsAfter.id,
							cwd: term.cwd || floorAfter?.dirPath || wsAfter.rootDir,
							command: term.command,
							cols: 120,
							rows: 36,
						});
						if (res.ok) startedCount++;
					}
				}
			}
			const updatedState = await this.#deps.getState();
			const updatedWs = updatedState.workspaces.find((w) => w.id === targetWsId);
			const updatedFloor = updatedWs?.floors.find((f) => f.id === floorIdToLoad) ?? floor;
			return {
				id,
				ok: true,
				data: {
					floor: updatedFloor,
					activeFloorId: updatedWs?.activeFloorId ?? ws.activeFloorId,
					startedCount,
				},
			};
		}

		if (subaction === "status") {
			const wantsMutation = Boolean(
				params.clear ||
					params.statusState !== undefined ||
					typeof params.statusText === "string" ||
					typeof params.progress === "string" ||
					asBoolean(params.activate),
			);
			const callerFloorId = callerNodeForFloor?.floorId ?? resolveGroundFloor(ws)?.id;
			if (wantsMutation && callerFloorId && floor.id !== callerFloorId) {
				const isCallerMaestro =
					callerNodeForFloor?.kind === "terminal" && Boolean(callerNodeForFloor.maestro);
				if (!isCallerMaestro) {
					return {
						id,
						ok: false,
						error: "Acesso negado: apenas um terminal em modo Maestro pode alterar o status de outro floor.",
					};
				}
			}

			let mutated = false;
			if (params.clear) {
				floor.statusState = "idle";
				floor.statusText = "";
				floor.progress = undefined;
				mutated = true;
			}
			if (params.statusState !== undefined) {
				if (!isFloorStatusState(params.statusState)) {
					return { id, ok: false, error: "Estado de floor inválido (use idle|working|blocked|review|done)." };
				}
				floor.statusState = params.statusState;
				mutated = true;
			} else if (typeof params.statusText === "string" && params.statusText.trim() && !params.clear) {
				// Padrão Maestri: --state assume 'working' ao postar texto de status.
				floor.statusState = "working";
				mutated = true;
			}
			if (typeof params.statusText === "string") {
				floor.statusText = params.statusText;
				mutated = true;
			}
			if (typeof params.progress === "string") {
				floor.progress = params.progress;
				mutated = true;
			}
			if (asBoolean(params.activate)) {
				ws.activeFloorId = floor.id;
				mutated = true;
			}
			if (mutated) {
				ws.updatedAt = new Date().toISOString();
				await this.#deps.saveState(state);
				const handledByPrefs = Boolean(this.#deps.floorNotifyHandledByPreferences?.());
				if (
					!handledByPrefs &&
					(floor.statusState === "blocked" ||
						floor.statusState === "review" ||
						floor.statusState === "done")
				) {
					await this.#deps.notify?.(
						`Floor ${floor.name}: ${floor.statusState}`,
						floor.statusText || `Status alterado para ${floor.statusState}.`,
					);
				}
			}
			return { id, ok: true, data: { floor, activeFloorId: ws.activeFloorId } };
		}

		const callerNode = callerNodeForFloor;
		const groundFloor = resolveGroundFloor(ws);

		if (subaction === "land") {
			const res = await this.#floorOps.land({
				rootDir: ws.rootDir,
				floor,
				intoBranch: asString(params.intoBranch),
				deleteBranch: asBoolean(params.deleteBranch),
				keepFloor: asBoolean(params.keepFloor),
				callerFloorId: callerNode?.floorId,
				groundFloorId: groundFloor?.id,
			});
			if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao fazer land do floor." };

			const updatedFloor = res.floor ?? { ...floor, statusState: "done" as const };
			const targetWsId = ws.id;
			const targetFloorId = floor.id;
			const shouldRemoveFloor = Boolean(floor.isWorktree && !params.keepFloor);
			await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				if (!freshWs) return;
				if (shouldRemoveFloor) {
					for (const n of freshWs.nodes) {
						if (n.floorId === targetFloorId) this.#deps.ptyManager?.kill(n.id);
					}
					const removedNodeIds = new Set(
						freshWs.nodes.filter((n) => n.floorId === targetFloorId).map((n) => n.id),
					);
					freshWs.nodes = freshWs.nodes.filter((n) => !removedNodeIds.has(n.id));
					freshWs.edges = freshWs.edges.filter(
						(e) => !removedNodeIds.has(e.fromId) && !removedNodeIds.has(e.toId),
					);
					freshWs.bands = freshWs.bands.filter((b) => b.floorId !== targetFloorId);
					freshWs.drawings = freshWs.drawings.filter((d) => d.floorId !== targetFloorId);
					freshWs.floors = freshWs.floors.filter((f) => f.id !== targetFloorId);
					if (freshWs.activeFloorId === targetFloorId) {
						freshWs.activeFloorId = resolveGroundFloor(freshWs)?.id ?? freshWs.floors[0]?.id ?? "";
					}
				} else {
					const idx = freshWs.floors.findIndex((f) => f.id === targetFloorId);
					if (idx !== -1) freshWs.floors[idx] = updatedFloor;
				}
				freshWs.updatedAt = new Date().toISOString();
			});
			return { id, ok: true, data: { floor: updatedFloor, message: res.message } };
		}

		if (subaction === "delete") {
			const res = await this.#floorOps.delete({
				rootDir: ws.rootDir,
				floor,
				keepBranch: asBoolean(params.keepBranch),
				keepFolder: asBoolean(params.keepFolder),
				force: asBoolean(params.force),
				callerFloorId: callerNode?.floorId,
				groundFloorId: groundFloor?.id,
			});
			if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao excluir floor." };

			const targetWsId = ws.id;
			const targetFloorId = floor.id;
			await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				if (!freshWs) return;
				for (const n of freshWs.nodes) {
					if (n.floorId === targetFloorId) this.#deps.ptyManager?.kill(n.id);
				}
				freshWs.nodes = freshWs.nodes.filter((n) => n.floorId !== targetFloorId);
				const remainingIds = new Set(freshWs.nodes.map((n) => n.id));
				freshWs.edges = freshWs.edges.filter((e) => remainingIds.has(e.fromId) && remainingIds.has(e.toId));
				freshWs.bands = freshWs.bands.filter((b) => b.floorId !== targetFloorId);
				freshWs.drawings = freshWs.drawings.filter((d) => d.floorId !== targetFloorId);
				freshWs.floors = freshWs.floors.filter((f) => f.id !== targetFloorId);
				if (freshWs.activeFloorId === targetFloorId) {
					freshWs.activeFloorId = resolveGroundFloor(freshWs)?.id ?? freshWs.floors[0]?.id ?? "";
				}
				freshWs.updatedAt = new Date().toISOString();
			});
			return { id, ok: true, data: { deletedId: floor.id, name: floor.name, message: res.message } };
		}

		return { id, ok: false, error: `Subação de floor inválida: '${subaction ?? ""}'.` };
	}

	async #handleRoutine(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			const wsFilter = asString(params.workspaceId);
			const routines = wsFilter
				? state.routines.filter((r) => r.workspaceId === wsFilter)
				: state.routines;
			return { id, ok: true, data: { routines } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			const command = asString(params.command);
			const schedule = parseSchedule(params.schedule);
			if (!name || !command || !schedule) {
				return {
					id,
					ok: false,
					error: "Parâmetros 'name', 'command' e 'schedule' válidos são obrigatórios (mínimo de 10s para --every).",
				};
			}
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

			const reminder = Boolean(asBoolean(params.reminder));
			const explicitTargetRef = asString(params.terminal) ?? asString(params.targetNodeId);
			let resolvedTargetId: string | undefined;
			if (explicitTargetRef) {
				const found = resolveNode(state, ws, explicitTargetRef, "terminal");
				if (!found) {
					return { id, ok: false, error: `Terminal alvo '${explicitTargetRef}' não encontrado.` };
				}
				resolvedTargetId = found.node.id;
			} else if (!reminder && callerNodeId && ws.nodes.some((n) => n.id === callerNodeId && n.kind === "terminal")) {
				resolvedTargetId = callerNodeId;
			}

			const enabled = asBoolean(params.enabled) ?? true;
			const nextFire = enabled ? computeNextFireAt(schedule, new Date()) : null;
			const customId = asString(params.id);
			const maxRuns = asNumber(params.count) ?? asNumber(params.maxRuns);
			const notify =
				params.noNotify !== undefined
					? !Boolean(params.noNotify)
					: params.notify !== undefined
						? Boolean(params.notify)
						: true;

			const routine: Routine = {
				id: customId ?? makeId("routine"),
				workspaceId: ws.id,
				name,
				command,
				schedule,
				targetNodeId: resolvedTargetId,
				...(reminder ? { reminder: true } : {}),
				preRun: asString(params.preRun),
				skipIfBusy: asBoolean(params.skipIfBusy) ?? true,
				notify,
				enabled,
				runsCount: 0,
				...(maxRuns !== undefined && maxRuns > 0 ? { maxRuns: Math.floor(maxRuns) } : {}),
				until: asString(params.until),
				nextFireAt: nextFire?.toISOString(),
			};
			state.routines.push(routine);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { routine } };
		}

		const targetRef = asString(params.target) ?? asString(params.id);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da rotina é obrigatório." };
		const lower = targetRef.toLowerCase();
		const idx = state.routines.findIndex(
			(r) => r.id === targetRef || r.name.toLowerCase() === lower,
		);
		if (idx === -1) return { id, ok: false, error: `Rotina '${targetRef}' não encontrada.` };
		const routine = state.routines[idx]!;

		if (subaction === "show") {
			return { id, ok: true, data: { routine } };
		}

		if (subaction === "edit") {
			const updated: Routine = { ...routine };
			const newName = asString(params.name);
			if (newName) updated.name = newName;
			const newCmd = asString(params.command);
			if (newCmd) updated.command = newCmd;
			if (params.schedule !== undefined) {
				const sched = parseSchedule(params.schedule);
				if (!sched) return { id, ok: false, error: "Agenda inválida (mínimo de 10s para --every)." };
				updated.schedule = sched;
				updated.nextFireAt = updated.enabled ? computeNextFireAt(sched, new Date())?.toISOString() : undefined;
			}
			if (params.until !== undefined) updated.until = asString(params.until);
			if (params.preRun !== undefined) updated.preRun = asString(params.preRun);
			const nextTargetRef = asString(params.terminal) ?? asString(params.targetNodeId);
			if (nextTargetRef !== undefined) {
				const ws = state.workspaces.find((w) => w.id === updated.workspaceId);
				const found = ws ? resolveNode(state, ws, nextTargetRef, "terminal") : null;
				if (!found) {
					return { id, ok: false, error: `Terminal alvo '${nextTargetRef}' não encontrado.` };
				}
				updated.targetNodeId = found.node.id;
			}
			const nextCount = asNumber(params.count) ?? asNumber(params.maxRuns);
			if (nextCount !== undefined) updated.maxRuns = nextCount > 0 ? Math.floor(nextCount) : undefined;
			if (params.skipIfBusy !== undefined) updated.skipIfBusy = Boolean(params.skipIfBusy);
			if (params.noNotify !== undefined) updated.notify = !Boolean(params.noNotify);
			else if (params.notify !== undefined) updated.notify = Boolean(params.notify);
			if (params.reminder !== undefined) updated.reminder = Boolean(params.reminder);
			state.routines[idx] = updated;
			await this.#deps.saveState(state);
			return { id, ok: true, data: { routine: updated } };
		}

		if (subaction === "enable") {
			const nextFire = computeNextFireAt(routine.schedule, new Date());
			state.routines[idx] = {
				...routine,
				enabled: true,
				nextFireAt: nextFire?.toISOString(),
			};
			await this.#deps.saveState(state);
			return { id, ok: true, data: { routine: state.routines[idx] } };
		}

		if (subaction === "disable") {
			state.routines[idx] = {
				...routine,
				enabled: false,
				nextFireAt: undefined,
			};
			await this.#deps.saveState(state);
			return { id, ok: true, data: { routine: state.routines[idx] } };
		}

		if (subaction === "run") {
			if (!this.#deps.routineScheduler) {
				return { id, ok: false, error: "Agendador de rotinas indisponível." };
			}
			const result = await this.#deps.routineScheduler.runNow(routine.id);
			if (!result.ok) {
				return { id, ok: false, error: result.error ?? "Falha ao executar rotina.", data: result };
			}
			return { id, ok: true, data: result };
		}

		if (subaction === "delete") {
			state.routines.splice(idx, 1);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: routine.id, name: routine.name } };
		}

		return { id, ok: false, error: `Subação de rotina inválida: '${subaction ?? ""}'.` };
	}

	async #handlePartitura(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			const scopeFilter = asString(params.scope);
			const wsFilter = asString(params.workspaceId);
			const partituras = state.partituras.filter((p) => {
				if (scopeFilter && p.scope !== scopeFilter) return false;
				if (wsFilter && p.scope === "workspace" && p.workspaceId !== wsFilter) return false;
				return true;
			});
			return { id, ok: true, data: { partituras } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' da partitura é obrigatório." };
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

			const rawScope = asString(params.scope)?.toLowerCase();
			const scope = rawScope === "workspace" || rawScope === "current" ? "workspace" : "global";
			const floorId = asString(params.floorId) ?? ws.activeFloorId;
			const withoutMe = Boolean(params.withoutMe);
			const includeCommands = parseToggleBoolean(params.commands) ?? true;
			const includeNoteText = parseToggleBoolean(params.noteText) ?? true;
			const callerIsMaestro = Boolean(
				callerNodeId &&
					findNodeAnywhere(state, callerNodeId)?.node.kind === "terminal" &&
					(findNodeAnywhere(state, callerNodeId)!.node as TerminalNode).maestro,
			);

			let templateNodes: Partitura["nodes"];
			let templateEdges: Partitura["edges"];

			if (Array.isArray(params.nodes)) {
				templateNodes = (params.nodes as Partitura["nodes"]).map((item) => {
					const copy = structuredClone(item) as unknown as Record<string, unknown>;
					if (copy.kind === "terminal") {
						// Nunca aceitar escalação de maestro:true a partir de payload arbitrário em params.nodes.
						delete copy.maestro;
						delete copy.lastSessionId;
					}
					return copy as unknown as Partitura["nodes"][number];
				});
				templateEdges = Array.isArray(params.edges) ? (params.edges as Partitura["edges"]) : [];
			} else {
				const floorNodes = ws.nodes.filter(
					(n) => (!n.floorId || n.floorId === floorId) && (!withoutMe || n.id !== callerNodeId),
				);
				const keyById = new Map<string, string>();
				templateNodes = floorNodes.map((n, idx) => {
					const key = `k${idx + 1}`;
					keyById.set(n.id, key);
					const { id: _oldId, floorId: _oldFloor, ...rest } = structuredClone(n);
					if (rest.kind === "terminal") {
						rest.lastSessionId = undefined;
						if (!includeCommands) rest.command = "";
						if (!callerIsMaestro) rest.maestro = false;
						return { ...rest, templateKey: key };
					}
					if (rest.kind === "note" && !includeNoteText) {
						return { ...rest, content: "", templateKey: key };
					}
					return { ...rest, templateKey: key };
				});
				templateEdges = ws.edges
					.filter((e) => keyById.has(e.fromId) && keyById.has(e.toId))
					.map((e) => ({
						fromKey: keyById.get(e.fromId)!,
						toKey: keyById.get(e.toId)!,
					}));
			}

			const resolvedColor = resolveNamedColor(params.color, "default");
			const partitura: Partitura = {
				id: makeId("part"),
				name,
				description: asString(params.description) ?? "",
				...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
				...(typeof resolvedColor === "string" ? { color: resolvedColor } : {}),
				scope,
				...(scope === "workspace" ? { workspaceId: ws.id } : {}),
				nodes: templateNodes,
				edges: templateEdges,
				createdAt: new Date().toISOString(),
			};

			state.partituras.push(partitura);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { partitura } };
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da partitura é obrigatório." };
		const lower = targetRef.toLowerCase();
		const idx = state.partituras.findIndex(
			(p) => p.id === targetRef || p.name.toLowerCase() === lower,
		);
		if (idx === -1) return { id, ok: false, error: `Partitura '${targetRef}' não encontrada.` };
		const partitura = state.partituras[idx]!;

		if (subaction === "update") {
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (asString(params.name)) partitura.name = asString(params.name)!;
			if (params.description !== undefined) partitura.description = asString(params.description) ?? "";
			if (params.icon !== undefined) partitura.icon = asString(params.icon);
			const resolvedColor = resolveNamedColor(params.color, "default");
			if (typeof resolvedColor === "string") partitura.color = resolvedColor;
			const rawScope = asString(params.scope)?.toLowerCase();
			if (rawScope === "workspace" || rawScope === "current") {
				partitura.scope = "workspace";
				if (ws) partitura.workspaceId = ws.id;
			} else if (rawScope === "global") {
				partitura.scope = "global";
				partitura.workspaceId = undefined;
			}
			if (ws && params.snapshot) {
				const floorId = asString(params.floorId) ?? ws.activeFloorId;
				const withoutMe = Boolean(params.withoutMe);
				const floorNodes = ws.nodes.filter(
					(n) => (!n.floorId || n.floorId === floorId) && (!withoutMe || n.id !== callerNodeId),
				);
				const keyById = new Map<string, string>();
				partitura.nodes = floorNodes.map((n, i) => {
					const key = `k${i + 1}`;
					keyById.set(n.id, key);
					const { id: _oldId, floorId: _oldFloor, ...rest } = structuredClone(n);
					if (rest.kind === "terminal") rest.lastSessionId = undefined;
					return { ...rest, templateKey: key };
				});
				partitura.edges = ws.edges
					.filter((e) => keyById.has(e.fromId) && keyById.has(e.toId))
					.map((e) => ({ fromKey: keyById.get(e.fromId)!, toKey: keyById.get(e.toId)! }));
			}
			await this.#deps.saveState(state);
			return { id, ok: true, data: { partitura } };
		}

		if (subaction === "insert") {
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };
			const floor = resolveFloor(ws, asString(params.floorId));
			const targetFloorId = floor?.id ?? ws.activeFloorId;
			const targetFloorDir = floor?.dirPath ?? ws.rootDir;
			const offsetX = Math.round(asNumber(params.offsetX) ?? 40);
			const offsetY = Math.round(asNumber(params.offsetY) ?? 40);

			let z = nextZIndex(ws.nodes);
			const idByKey = new Map<string, string>();
			const createdNodes: CanvasNode[] = [];

			for (const tpl of partitura.nodes) {
				const { templateKey, ...rest } = structuredClone(tpl);
				const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
				idByKey.set(templateKey, newId);
				const materialized = {
					...rest,
					id: newId,
					floorId: targetFloorId,
					x: rest.x + offsetX,
					y: rest.y + offsetY,
					zIndex: z++,
				} as CanvasNode;
				if (materialized.kind === "terminal") {
					materialized.lastSessionId = undefined;
					materialized.cwd = targetFloorDir;
				} else if (materialized.kind === "portal") {
					materialized.partition = `persist:orquestra-portal-${newId}`;
				}
				ws.nodes.push(materialized);
				createdNodes.push(materialized);
			}

			const createdEdges: CanvasEdge[] = [];
			for (const edgeTpl of partitura.edges) {
				const fromId = idByKey.get(edgeTpl.fromKey);
				const toId = idByKey.get(edgeTpl.toKey);
				if (fromId && toId && fromId !== toId) {
					createdEdges.push(addEdgeIfMissing(ws, fromId, toId));
				}
			}

			// Auto-conectar caller Maestro aos terminais inseridos
			const callerNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
			if (callerNode?.kind === "terminal" && callerNode.maestro) {
				for (const node of createdNodes) {
					if (node.kind === "terminal") {
						createdEdges.push(addEdgeIfMissing(ws, callerNode.id, node.id));
					}
				}
			}

			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { partituraId: partitura.id, createdNodes, createdEdges } };
		}

		if (subaction === "delete") {
			state.partituras.splice(idx, 1);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: partitura.id, name: partitura.name } };
		}

		return { id, ok: false, error: `Subação de partitura inválida: '${subaction ?? ""}'.` };
	}

	async #handlePreset(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			return { id, ok: true, data: { presets: state.presets } };
		}

		if (subaction === "create") {
			const presetId = asString(params.id) ?? asString(params.name);
			const label = asString(params.label) ?? asString(params.name) ?? presetId;
			if (!presetId || !label) {
				return { id, ok: false, error: "Parâmetro 'id'/'name' do preset é obrigatório." };
			}
			if (state.presets.some((p) => p.id === presetId)) {
				return { id, ok: false, error: `Preset '${presetId}' já existe.` };
			}
			const resolvedColor = resolveNamedColor(params.accent ?? params.color, "default");
			const maestroToggle = parseToggleBoolean(params.maestro);
			const chatToggle = parseToggleBoolean(params.chat);
			const quickStartToggle = parseToggleBoolean(params.quickStart);
			const preset: TerminalPreset = {
				id: presetId,
				label,
				command: asRawString(params.command) ?? "",
				accent: typeof resolvedColor === "string" ? resolvedColor : "#60a5fa",
				description: asString(params.description) ?? "",
				...(maestroToggle !== undefined ? { maestro: maestroToggle } : {}),
				...(chatToggle !== undefined ? { chat: chatToggle } : {}),
				...(quickStartToggle !== undefined ? { quickStart: quickStartToggle } : {}),
				...(asString(params.account) ? { account: asString(params.account) } : {}),
			};
			state.presets.push(preset);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { preset } };
		}

		const targetRef = asString(params.target) ?? asString(params.id);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do preset é obrigatório." };
		const idx = state.presets.findIndex(
			(p) => p.id === targetRef || p.label.toLowerCase() === targetRef.toLowerCase(),
		);
		if (idx === -1) return { id, ok: false, error: `Preset '${targetRef}' não encontrado.` };
		const existing = state.presets[idx]!;

		if (subaction === "show") {
			return { id, ok: true, data: { preset: existing } };
		}

		if (subaction === "set") {
			const resolvedColor = resolveNamedColor(params.accent ?? params.color, "default");
			const maestroToggle = parseToggleBoolean(params.maestro);
			const chatToggle = parseToggleBoolean(params.chat);
			const quickStartToggle = parseToggleBoolean(params.quickStart);
			const updated: TerminalPreset = {
				...existing,
				label: asString(params.name) ?? asString(params.label) ?? existing.label,
				command: params.command !== undefined ? (asRawString(params.command) ?? "") : existing.command,
				accent: typeof resolvedColor === "string" ? resolvedColor : existing.accent,
				description: params.description !== undefined ? (asString(params.description) ?? "") : existing.description,
				...(maestroToggle !== undefined ? { maestro: maestroToggle } : {}),
				...(chatToggle !== undefined ? { chat: chatToggle } : {}),
				...(quickStartToggle !== undefined ? { quickStart: quickStartToggle } : {}),
				...(params.account !== undefined ? { account: asString(params.account) } : {}),
			};
			state.presets[idx] = updated;
			await this.#deps.saveState(state);
			return { id, ok: true, data: { preset: updated } };
		}

		if (subaction === "delete") {
			state.presets.splice(idx, 1);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: existing.id } };
		}

		return { id, ok: false, error: `Subação de preset inválida: '${subaction ?? ""}'.` };
	}

	async #handleRole(
		id: string | undefined,
		subaction: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const state = await this.#deps.getState();

		if (subaction === "list") {
			return { id, ok: true, data: { roles: state.roles } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			const prompt = asRawString(params.prompt) ?? "";
			if (!name) return { id, ok: false, error: "Parâmetro 'name' do papel é obrigatório." };
			const rawScope = asString(params.scope)?.toLowerCase();
			const scope = rawScope === "workspace" || rawScope === "current" ? "workspace" : "global";
			const ws = scope === "workspace" ? resolveWorkspace(state, asString(params.workspaceId), callerNodeId) : undefined;
			const role: AgentRole = {
				id: asString(params.id) ?? makeId("role"),
				name,
				prompt,
				scope,
				...(scope === "workspace" && ws ? { workspaceId: ws.id } : {}),
			};
			state.roles.push(role);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { role } };
		}

		// Suporta `role assign <targetNode> <role|--none>` (padrão Maestri) e fallback legado `{ target: role, node: node }`.
		if (subaction === "assign") {
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

			const isMaestriStyle =
				params.targetNode !== undefined || params.role !== undefined || Boolean(params.none);
			const rawNodeRef = isMaestriStyle
				? (asString(params.targetNode) ?? asString(params.target) ?? "me")
				: (asString(params.node) ?? "me");
			const nodeRef = rawNodeRef.toLowerCase() === "me" ? callerNodeId : rawNodeRef;
			if (!nodeRef) return { id, ok: false, error: "Terminal alvo não informado." };

			const resolved = resolveNode(state, ws, nodeRef, "terminal");
			if (!resolved || resolved.node.kind !== "terminal") {
				return { id, ok: false, error: `Terminal '${nodeRef}' não encontrado.` };
			}

			if (params.none) {
				const targetWsId = resolved.workspace.id;
				const targetNodeId = resolved.node.id;
				const updatedNode = await this.#commitMutation((fresh) => {
					const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
					const freshNode = freshWs?.nodes.find(
						(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
					);
					if (!freshWs || !freshNode) return null;
					freshNode.roleId = undefined;
					freshWs.updatedAt = new Date().toISOString();
					return structuredClone(freshNode);
				});
				return { id, ok: true, data: { node: updatedNode, role: null, cleared: true } };
			}

			const roleRef = isMaestriStyle ? asString(params.role) : asString(params.target);
			if (!roleRef) return { id, ok: false, error: "Parâmetro 'role' (ou '--none') é obrigatório." };
			const role = resolveRole(state, roleRef);
			if (!role) return { id, ok: false, error: `Papel '${roleRef}' não encontrado.` };

			let syncedPath: string | undefined;
			if (this.#deps.syncRoleFiles) {
				const floor = resolved.workspace.floors.find((f) => f.id === resolved.node.floorId);
				syncedPath = await this.#deps.syncRoleFiles(
					resolved.node.cwd || floor?.dirPath || resolved.workspace.rootDir,
					role,
				);
			}
			const targetWsId = resolved.workspace.id;
			const targetNodeId = resolved.node.id;
			const updatedNode = await this.#commitMutation((fresh) => {
				const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
				const freshNode = freshWs?.nodes.find(
					(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
				);
				if (!freshWs || !freshNode) return null;
				freshNode.roleId = role.id;
				freshWs.updatedAt = new Date().toISOString();
				return structuredClone(freshNode);
			});
			return { id, ok: true, data: { node: updatedNode, role, ...(syncedPath ? { syncedPath } : {}) } };
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do papel é obrigatório." };
		const idx = state.roles.findIndex(
			(r) => r.id === targetRef || r.name.toLowerCase() === targetRef.toLowerCase(),
		);
		if (idx === -1) return { id, ok: false, error: `Papel '${targetRef}' não encontrado.` };
		const role = state.roles[idx]!;

		if (subaction === "show") {
			return { id, ok: true, data: { role } };
		}

		if (subaction === "write") {
			const prompt = asRawString(params.prompt) ?? asRawString(params.content);
			if (prompt === undefined) return { id, ok: false, error: "Parâmetro 'prompt' é obrigatório." };
			role.prompt = prompt;
			await this.#deps.saveState(state);
			return { id, ok: true, data: { role } };
		}

		if (subaction === "edit") {
			if (asString(params.name)) role.name = asString(params.name)!;
			const oldText = asRawString(params.oldText);
			const newText = asRawString(params.newText);
			if (oldText && newText !== undefined) {
				if (!role.prompt.includes(oldText)) {
					return { id, ok: false, error: "Trecho antigo não encontrado no papel." };
				}
				role.prompt = role.prompt.replace(oldText, newText);
			} else if (params.prompt !== undefined) {
				role.prompt = asRawString(params.prompt) ?? "";
			}
			const rawScope = asString(params.scope)?.toLowerCase();
			if (rawScope === "workspace" || rawScope === "current") {
				const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
				if (ws) {
					role.scope = "workspace";
					role.workspaceId = ws.id;
				}
			} else if (rawScope === "global") {
				role.scope = "global";
				role.workspaceId = undefined;
			}
			await this.#deps.saveState(state);
			return { id, ok: true, data: { role } };
		}

		if (subaction === "delete") {
			const usersCount = state.workspaces.reduce(
				(acc, ws) =>
					acc + ws.nodes.filter((n) => n.kind === "terminal" && n.roleId === role.id).length,
				0,
			);
			if (usersCount > 0 && !params.force) {
				return {
					id,
					ok: false,
					error: `Papel '${role.name}' está em uso por ${usersCount} terminal(is). Use --force para desatribuir e excluir.`,
				};
			}
			state.roles.splice(idx, 1);
			for (const ws of state.workspaces) {
				for (const n of ws.nodes) {
					if (n.kind === "terminal" && n.roleId === role.id) {
						n.roleId = undefined;
					}
				}
			}
			await this.#deps.saveState(state);
			return { id, ok: true, data: { deletedId: role.id, name: role.name } };
		}

		return { id, ok: false, error: `Subação de papel inválida: '${subaction ?? ""}'.` };
	}
}
