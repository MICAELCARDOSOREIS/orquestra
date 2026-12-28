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
import path from "node:path";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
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
import type { PtyManager } from "./pty-manager.ts";
import { computeNextFireAt, parseHumanDuration, type RoutineScheduler } from "./routines.ts";
import { createGroundFloor } from "./store.ts";

const MAX_LINE_BYTES = 1024 * 1024;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_THREADS = new Set<ChatThreadColor>([
	"blue",
	"purple",
	"pink",
	"red",
	"orange",
	"yellow",
	"green",
]);
const PORTAL_BRIDGE_VERBS = new Set([
	"snapshot",
	"click",
	"fill",
	"type",
	"key",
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
	> & { getOffset?: (nodeId: string) => number };
	ensurePtyStarted?: (nodeId: string) => Promise<boolean>;
	executePortalCommand?: (
		nodeId: string,
		verb: string,
		args: Record<string, unknown>,
	) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
	syncRoleFiles?: (workspaceRoot: string, role: AgentRole) => Promise<string>;
	setProxyAuth?: (partition: string, username: string, password: string) => void;
	routineScheduler?: Pick<RoutineScheduler, "runNow">;
	notify?: (title: string, body: string) => void | Promise<void>;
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
	return input.replace(/\\(x[0-9a-fA-F]{2}|[nrtes\\])/g, (_match, seq: string) => {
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
		if (!intervalCandidate || intervalCandidate < 1) return null;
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
		const wsName = ref.slice(atIdx + 3).trim();
		const otherWs = resolveWorkspace(state, wsName);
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
	if (action === "recruit" || action === "dismiss" || action === "band") return true;
	if (action === "floor" && (subaction === "land" || subaction === "delete")) return true;
	if (action === "workspace" && (subaction === "create" || subaction === "delete")) return true;
	if (action === "routine" && subaction === "delete") return true;
	if (action === "space" && (subaction === "create" || subaction === "edit" || subaction === "delete")) return true;
	if (action === "preset" && (subaction === "create" || subaction === "set" || subaction === "delete")) return true;
	if (
		action === "role" &&
		(subaction === "create" || subaction === "write" || subaction === "edit" || subaction === "delete")
	) {
		return true;
	}
	return false;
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

	async start(): Promise<void> {
		if (this.#server) return;
		const socketPath = this.#deps.socketPath;
		await fs.mkdir(path.dirname(socketPath), { recursive: true });
		await fs.unlink(socketPath).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== "ENOENT") throw err;
		});

		const server = net.createServer((socket) => {
			this.#handleConnection(socket);
		});

		// Fecha a janela TOCTOU criando o socket já com umask restritivo (0077 -> 0600)
		const previousUmask = process.umask(0o077);
		try {
			await new Promise<void>((resolve, reject) => {
				server.once("error", reject);
				server.listen(socketPath, () => {
					server.off("error", reject);
					resolve();
				});
			});
			await fs.chmod(socketPath, 0o600);
		} finally {
			process.umask(previousUmask);
		}

		this.#server = server;
	}

	async close(): Promise<void> {
		const server = this.#server;
		this.#server = null;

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

		socket.on("close", () => {
			this.#connections.delete(socket);
		});
		socket.on("error", () => {
			this.#connections.delete(socket);
		});

		socket.on("data", (chunk: string) => {
			buffer += chunk;
			if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
				this.#writeResponse(socket, { ok: false, error: "Mensagem excede o limite de 1 MiB." });
				socket.end();
				return;
			}

			let newlineIdx = buffer.indexOf("\n");
			while (newlineIdx !== -1) {
				const line = buffer.slice(0, newlineIdx).trim();
				buffer = buffer.slice(newlineIdx + 1);
				newlineIdx = buffer.indexOf("\n");
				if (!line) continue;

				this.#enqueueLine(socket, line);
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

	async #askSingleTarget(
		state: AppState,
		ws: Workspace,
		targetRef: string,
		prompt: string,
		opts: { raw: boolean; noWait: boolean; timeoutMs?: number; idleMs?: number },
	): Promise<{ ok: boolean; targetId?: string; targetName?: string; workspaceName?: string; sent?: boolean; output?: string; timedOut?: boolean; error?: string }> {
		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}

		const target = resolved.node;
		const targetWs = resolved.workspace;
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
			const res = await pty.waitForResponse(target.id, offset, {
				timeoutMs: opts.timeoutMs ?? 60_000,
				idleMs: opts.idleMs ?? 1_200,
			});
			return {
				ok: true,
				targetId: target.id,
				targetName: target.name,
				workspaceName: targetWs.name,
				sent: true,
				output: res.output,
				timedOut: res.timedOut,
			};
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

		let text = asRawString(params.message) ?? asRawString(params.text) ?? "";
		const filePath = asString(params.file);
		if (filePath) {
			const safeFile = await assertInsideAllowedRoots(filePath, this.#allowedRoots(state));
			text = await fs.readFile(safeFile, "utf8");
		}
		const questionPrompt = asString(params.question);
		if (!text && !questionPrompt) {
			return { id, ok: false, error: "Informe mensagem, --file ou --question." };
		}

		const thread = normalizeThread(params.thread, node.activeThread ?? "blue");
		const attachments = asStringArray(params.attachments);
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
			question = { prompt: questionPrompt, options };
		}

		const message: ChatMessage = {
			id: makeId("msg"),
			role: "agent",
			thread,
			text: text || questionPrompt || "",
			createdAt: new Date().toISOString(),
			...(params.progress ? { progress: true } : {}),
			...(attachments.length > 0 ? { attachments } : {}),
			...(question ? { question } : {}),
		};

		node.threads ??= {};
		const list = node.threads[thread] ?? [];
		list.push(message);
		node.threads[thread] = list;
		node.activeThread = thread;
		resolved.workspace.updatedAt = new Date().toISOString();

		await this.#deps.saveState(state);
		return { id, ok: true, data: { nodeId: node.id, thread, message } };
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
			const summary = Object.entries(threads).map(([color, msgs]) => ({
				thread: color,
				count: msgs?.length ?? 0,
				lastAt: msgs && msgs.length > 0 ? msgs[msgs.length - 1]!.createdAt : null,
			}));
			return { id, ok: true, data: { nodeId: node.id, activeThread: node.activeThread ?? "blue", threads: summary } };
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

		const fromRaw = asString(params.from);
		if (fromRaw) {
			const fromMs = Date.parse(fromRaw);
			if (Number.isNaN(fromMs)) return { id, ok: false, error: `Data '--from' inválida: '${fromRaw}'.` };
			messages = messages.filter((m) => Date.parse(m.createdAt) >= fromMs);
		}
		const toRaw = asString(params.to);
		if (toRaw) {
			const toMs = Date.parse(toRaw);
			if (Number.isNaN(toMs)) return { id, ok: false, error: `Data '--to' inválida: '${toRaw}'.` };
			messages = messages.filter((m) => Date.parse(m.createdAt) <= toMs);
		}

		const lastRaw = params.last;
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
		} else {
			const lastN = asNumber(lastRaw) ?? asNumber(params.turns);
			if (lastN !== undefined && lastN > 0) {
				messages = messages.slice(-Math.floor(lastN));
			}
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
		const title = asString(params.title) ?? "Orquestra";
		await this.#deps.notify?.(title, body);
		return { id, ok: true, data: { title, body } };
	}

	async #handleRecruit(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const name = asString(params.name);
		if (!name) return { id, ok: false, error: "Parâmetro 'name' é obrigatório." };

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const presetRaw = asString(params.preset) ?? "shell";
		const presetDef = resolvePreset(state, presetRaw);
		const preset: TerminalPresetId = presetDef?.id ?? presetRaw;
		const command = asRawString(params.command) ?? presetDef?.command ?? "";
		const accentRaw = asString(params.accent);
		const accent =
			accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : (presetDef?.accent ?? "#60a5fa");

		const roleRef = asString(params.roleId) ?? asString(params.role);
		const roleObj = roleRef ? resolveRole(state, roleRef) : undefined;
		const roleId = roleObj?.id ?? roleRef;
		const account = asString(params.account) ?? presetDef?.account;
		const replaceRef = asString(params.replace);

		if (replaceRef) {
			const oldResolved = resolveNode(state, ws, replaceRef, "terminal");
			if (!oldResolved || oldResolved.node.kind !== "terminal") {
				return { id, ok: false, error: `Terminal para substituir '${replaceRef}' não encontrado.` };
			}
			const oldNode = oldResolved.node;
			this.#deps.ptyManager?.kill(oldNode.id);
			oldNode.name = name;
			oldNode.preset = preset;
			oldNode.command = command;
			oldNode.accent = accent;
			if (roleId !== undefined) oldNode.roleId = roleId;
			if (account !== undefined) oldNode.account = account;
			if (params.maestro !== undefined) oldNode.maestro = Boolean(params.maestro);
			if (asString(params.cwd)) oldNode.cwd = asString(params.cwd);
			if (roleObj && this.#deps.syncRoleFiles) {
				const floor = oldResolved.workspace.floors.find((f) => f.id === oldNode.floorId);
				await this.#deps.syncRoleFiles(oldNode.cwd || floor?.dirPath || oldResolved.workspace.rootDir, roleObj);
			}
			oldResolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: oldNode, replaced: true } };
		}

		const floor = resolveFloor(ws, asString(params.floorId));
		const pos = findFreePosition(ws.nodes, DEFAULT_NODE_WIDTH, DEFAULT_NODE_HEIGHT, ws.viewport, 1280, 760);

		const node: TerminalNode = {
			id: makeId("term"),
			kind: "terminal",
			floorId: floor?.id ?? ws.activeFloorId,
			name,
			preset,
			command,
			cwd: asString(params.cwd) ?? floor?.dirPath,
			...(roleId ? { roleId } : {}),
			...(account ? { account } : {}),
			maestro: asBoolean(params.maestro) ?? Boolean(presetDef?.maestro),
			...(presetDef?.chat ? { chatMode: true } : {}),
			x: asNumber(params.x) ?? pos.x,
			y: asNumber(params.y) ?? pos.y,
			width: Math.max(360, Math.round(asNumber(params.width) ?? DEFAULT_NODE_WIDTH)),
			height: Math.max(240, Math.round(asNumber(params.height) ?? DEFAULT_NODE_HEIGHT)),
			zIndex: nextZIndex(ws.nodes),
			accent,
		};

		ws.nodes.push(node);
		let edge: CanvasEdge | undefined;
		if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
			edge = addEdgeIfMissing(ws, callerNodeId, node.id);
		}

		const bandRef = asString(params.band);
		if (bandRef) {
			const band = resolveBand(ws, bandRef);
			if (band && !band.memberIds.includes(node.id)) {
				band.memberIds.push(node.id);
				ensureBandConnections(ws, band);
			}
		}

		if (roleObj && this.#deps.syncRoleFiles) {
			await this.#deps.syncRoleFiles(node.cwd || floor?.dirPath || ws.rootDir, roleObj);
		}

		ws.updatedAt = new Date().toISOString();
		await this.#deps.saveState(state);
		return { id, ok: true, data: { node, ...(edge ? { edge } : {}) } };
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
			const colorRaw = asString(params.color);
			const color = colorRaw && HEX_COLOR_RE.test(colorRaw) ? colorRaw : "#a855f7";

			const memberIds = new Set<string>();
			if (!params.withoutMe && callerNodeId && ws.nodes.some((n) => n.id === callerNodeId)) {
				memberIds.add(callerNodeId);
			}
			for (const ref of asStringArray(params.members)) {
				const r = resolveNode(state, ws, ref);
				if (r && r.workspace.id === ws.id) memberIds.add(r.node.id);
			}
			if (memberIds.size < 2) {
				return { id, ok: false, error: "Uma band precisa de pelo menos 2 membros." };
			}

			const band: Band = {
				id: makeId("band"),
				floorId: floor?.id ?? ws.activeFloorId,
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
			if (!band.memberIds.includes(resolved.node.id)) {
				band.memberIds.push(resolved.node.id);
			}
			ensureBandConnections(ws, band);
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

		const targetRef = asString(params.target) ?? callerNodeId;
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

		const kindFilter = asString(params.kind) as CanvasNode["kind"] | undefined;
		const resolved = resolveNode(state, ws, targetRef, kindFilter);
		if (!resolved) return { id, ok: false, error: `Card '${targetRef}' não encontrado.` };

		const node = resolved.node;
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
				const m = /^(\d+)x(\d+)$/i.exec(sizeStr);
				if (!m) return { id, ok: false, error: "Formato de --size inválido (use WxH ou default)." };
				node.width = Math.max(MIN_NODE_WIDTH, Number(m[1]));
				node.height = Math.max(MIN_NODE_HEIGHT, Number(m[2]));
			}
		}

		const rightOf = asString(params.rightOf);
		const leftOf = asString(params.leftOf);
		const above = asString(params.above);
		const below = asString(params.below);
		if (rightOf || leftOf || above || below) {
			const anchorRef = rightOf ?? leftOf ?? above ?? below!;
			const anchor = resolveNode(state, resolved.workspace, anchorRef);
			if (!anchor) return { id, ok: false, error: `Card de referência '${anchorRef}' não encontrado.` };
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

		const x = asNumber(params.x);
		if (x !== undefined) node.x = Math.round(x);
		const y = asNumber(params.y);
		if (y !== undefined) node.y = Math.round(y);
		const width = asNumber(params.width);
		if (width !== undefined) node.width = Math.max(MIN_NODE_WIDTH, Math.round(width));
		const height = asNumber(params.height);
		if (height !== undefined) node.height = Math.max(MIN_NODE_HEIGHT, Math.round(height));
		const accent = asString(params.accent) ?? asString(params.color);
		if (accent && HEX_COLOR_RE.test(accent)) node.accent = accent;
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
			const accentRaw = asString(params.accent);
			const accent = accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : "#facc15";
			const floor = resolveFloor(ws, asString(params.floorId));
			const pos = findFreePosition(ws.nodes, DEFAULT_NOTE_WIDTH, DEFAULT_NOTE_HEIGHT, ws.viewport, 1280, 760);

			const note: NoteNode = {
				id: makeId("note"),
				kind: "note",
				floorId: floor?.id ?? ws.activeFloorId,
				stackName: asString(params.stackName),
				name,
				pinnedName,
				content,
				locked: Boolean(params.locked),
				linkedFilePath: asString(params.linkedFilePath),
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
			const content = await fs.readFile(resolvedPath, "utf8");
			const isCopy = Boolean(params.copy);
			const name = asString(params.name) ?? path.basename(resolvedPath);
			const floor = resolveFloor(ws, asString(params.floorId));
			const pos = findFreePosition(ws.nodes, DEFAULT_NOTE_WIDTH, DEFAULT_NOTE_HEIGHT, ws.viewport, 1280, 760);

			const note: NoteNode = {
				id: makeId("note"),
				kind: "note",
				floorId: floor?.id ?? ws.activeFloorId,
				name,
				pinnedName: true,
				content,
				locked: false,
				...(isCopy ? {} : { linkedFilePath: resolvedPath }),
				x: pos.x,
				y: pos.y,
				width: DEFAULT_NOTE_WIDTH,
				height: DEFAULT_NOTE_HEIGHT,
				zIndex: nextZIndex(ws.nodes),
				accent: "#facc15",
			};
			ws.nodes.push(note);
			if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
				addEdgeIfMissing(ws, callerNodeId, note.id);
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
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

			const proxyPasswordEnv = asString(params.proxyPasswordEnv);
			let resolvedProxySecret: string | undefined;
			if (proxyPasswordEnv) {
				if (!/^[A-Z_][A-Z0-9_]*$/i.test(proxyPasswordEnv)) {
					return { id, ok: false, error: `Nome de variável '--proxy-password-env' inválido: '${proxyPasswordEnv}'.` };
				}
				const envVal = process.env[proxyPasswordEnv];
				if (!envVal) {
					return { id, ok: false, error: `Variável de ambiente '${proxyPasswordEnv}' não está definida.` };
				}
				resolvedProxySecret = envVal;
			} else if (typeof params.proxyPassword === "string" && params.proxyPassword.length > 0) {
				resolvedProxySecret = params.proxyPassword;
			}

			const floor = resolveFloor(ws, asString(params.floorId));
			const pos = findFreePosition(ws.nodes, DEFAULT_PORTAL_WIDTH, DEFAULT_PORTAL_HEIGHT, ws.viewport, 1280, 760);
			const accentRaw = asString(params.accent);
			const accent = accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : "#38bdf8";
			const portalId = makeId("portal");
			const partition = asString(params.partition) ?? `persist:orquestra-portal-${portalId}`;
			const proxyOnly = Boolean(params.proxyOnly);
			const proxyAllowDirect = proxyOnly ? false : Boolean(params.proxyAllowDirect);
			const proxyBypass = proxyOnly ? "<-loopback>" : asString(params.proxyBypass);

			const portal: PortalNode = {
				id: portalId,
				kind: "portal",
				floorId: floor?.id ?? ws.activeFloorId,
				name: asString(params.name) ?? (simulatorId ? `Android ${simulatorId}` : new URL(resolvedUrl).hostname),
				url: resolvedUrl,
				partition,
				...(simulatorId ? { simulatorId } : {}),
				...(asString(params.userAgent) ? { userAgent: asString(params.userAgent) } : {}),
				...(asString(params.proxy) ? { proxy: asString(params.proxy) } : {}),
				...(proxyBypass ? { proxyBypass } : {}),
				...(proxyAllowDirect ? { proxyAllowDirect: true } : {}),
				...(asString(params.stackName) ? { stackName: asString(params.stackName) } : {}),
				x: asNumber(params.x) ?? pos.x,
				y: asNumber(params.y) ?? pos.y,
				width: DEFAULT_PORTAL_WIDTH,
				height: DEFAULT_PORTAL_HEIGHT,
				zIndex: nextZIndex(ws.nodes),
				accent,
			};
			if (resolvedProxySecret && this.#deps.setProxyAuth) {
				this.#deps.setProxyAuth(partition, asString(params.proxyUser) ?? "", resolvedProxySecret);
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
					...(proxyPasswordEnv ? { proxyPasswordEnvSet: true } : {}),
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
			const copy: PortalNode = {
				...portal,
				id: makeId("portal"),
				name: asString(params.name) ?? `${portal.name} (cópia)`,
				x: portal.x + 40,
				y: portal.y + 40,
				zIndex: nextZIndex(resolved.workspace.nodes),
				partition,
			};
			resolved.workspace.nodes.push(copy);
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
			const proxyPasswordEnv = asString(params.proxyPasswordEnv);
			let resolvedProxySecret: string | undefined;
			if (proxyPasswordEnv) {
				if (!/^[A-Z_][A-Z0-9_]*$/i.test(proxyPasswordEnv)) {
					return { id, ok: false, error: `Nome de variável '--proxy-password-env' inválido: '${proxyPasswordEnv}'.` };
				}
				const envVal = process.env[proxyPasswordEnv];
				if (!envVal) {
					return { id, ok: false, error: `Variável de ambiente '${proxyPasswordEnv}' não está definida.` };
				}
				resolvedProxySecret = envVal;
			} else if (typeof params.proxyPassword === "string" && params.proxyPassword.length > 0) {
				resolvedProxySecret = params.proxyPassword;
			}
			if (params.proxy !== undefined) portal.proxy = asString(params.proxy);
			if (params.proxyOnly) {
				portal.proxyAllowDirect = false;
				portal.proxyBypass = "<-loopback>";
			} else {
				if (params.proxyBypass !== undefined) portal.proxyBypass = asString(params.proxyBypass);
				if (params.proxyAllowDirect !== undefined) portal.proxyAllowDirect = Boolean(params.proxyAllowDirect);
			}
			if (resolvedProxySecret && this.#deps.setProxyAuth) {
				const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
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
			return { id, ok: true, data: { node: portal, ...(proxyPasswordEnv ? { proxyPasswordEnvSet: true } : {}) } };
		}

		if (subaction === "close") {
			resolved.workspace.nodes = resolved.workspace.nodes.filter((n) => n.id !== portal.id);
			resolved.workspace.edges = resolved.workspace.edges.filter(
				(e) => e.fromId !== portal.id && e.toId !== portal.id,
			);
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { closedId: portal.id, name: portal.name } };
		}

		if (subaction && portal.simulatorId && ANDROID_PORTAL_VERBS.has(subaction)) {
			const dev = portal.simulatorId;
			const argsList = Array.isArray(params.args) ? params.args.map(String) : [];
			const opts = this.#deps.androidOptions;
			switch (subaction) {
				case "snapshot":
				case "a11y": {
					const snap = await androidSnapshot(dev, opts);
					return { id, ok: true, data: { deviceId: dev, elements: snap.elements } };
				}
				case "tap": {
					const x = asNumber(params.x) ?? Number(argsList[0]);
					const y = asNumber(params.y) ?? Number(argsList[1]);
					if (!Number.isFinite(x) || !Number.isFinite(y)) {
						return { id, ok: false, error: "Informe coordenadas x e y válidas para tap." };
					}
					await androidTap(dev, x, y, opts);
					return { id, ok: true, data: { deviceId: dev, x, y } };
				}
				case "swipe": {
					const x1 = asNumber(params.x1) ?? Number(argsList[0]);
					const y1 = asNumber(params.y1) ?? Number(argsList[1]);
					const x2 = asNumber(params.x2) ?? Number(argsList[2]);
					const y2 = asNumber(params.y2) ?? Number(argsList[3]);
					const ms = asNumber(params.ms) ?? (argsList[4] ? Number(argsList[4]) : 250);
					if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
						return { id, ok: false, error: "Informe x1 y1 x2 y2 válidos para swipe." };
					}
					await androidSwipe(dev, x1, y1, x2, y2, ms, opts);
					return { id, ok: true, data: { deviceId: dev, x1, y1, x2, y2, ms } };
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
					const orientation = asString(params.orientation) ?? argsList[0] ?? "portrait";
					await androidRotate(dev, orientation, opts);
					return { id, ok: true, data: { deviceId: dev, orientation } };
				}
				case "screenshot": {
					const imageBase64 = await androidScreenshot(dev, opts);
					return { id, ok: true, data: { deviceId: dev, format: "png", base64: imageBase64 } };
				}
				case "shutdown":
					await androidShutdown(dev, opts);
					return { id, ok: true, data: { deviceId: dev, action: "shutdown" } };
			}
		}

		if (subaction && PORTAL_BRIDGE_VERBS.has(subaction)) {
			if (!this.#deps.executePortalCommand) {
				return { id, ok: false, error: "Ponte de comandos do portal indisponível." };
			}
			const bridgeRes = await this.#deps.executePortalCommand(portal.id, subaction, params);
			return {
				id,
				ok: bridgeRes.ok,
				...(bridgeRes.data !== undefined ? { data: bridgeRes.data } : {}),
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
			const colorRaw = asString(params.color);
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
				color: colorRaw && HEX_COLOR_RE.test(colorRaw) ? colorRaw : "#38bdf8",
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
			const colorRaw = asString(params.color);
			if (colorRaw && HEX_COLOR_RE.test(colorRaw)) space.color = colorRaw;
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
			const toIndex = asNumber(params.index);
			if (toIndex === undefined) return { id, ok: false, error: "Parâmetro 'index' é obrigatório." };
			state.spaces.splice(idx, 1);
			const clamped = Math.max(0, Math.min(state.spaces.length, Math.floor(toIndex)));
			state.spaces.splice(clamped, 0, space);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { spaces: state.spaces } };
		}

		if (subaction === "delete") {
			if (state.spaces.length <= 1) {
				return { id, ok: false, error: "Não é possível remover o último space." };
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
			const rootDir = asString(params.rootDir);
			if (!name || !rootDir) {
				return { id, ok: false, error: "Parâmetros 'name' e 'rootDir' são obrigatórios." };
			}
			const resolvedDir = path.resolve(rootDir);
			const now = new Date().toISOString();
			const ground = createGroundFloor(resolvedDir);
			const requestedSpace = asString(params.spaceId);
			const spaceObj = requestedSpace ? resolveSpace(state, requestedSpace) : undefined;
			const spaceId = spaceObj?.id ?? state.activeSpaceId;
			const colorRaw = asString(params.folderColor);
			const folderColor = colorRaw && HEX_COLOR_RE.test(colorRaw) ? colorRaw : "#e879a0";

			const ws: Workspace = {
				id: makeId("ws"),
				spaceId,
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

			const fromTemplate = asString(params.from);
			if (fromTemplate) {
				const tpl = state.partituras.find(
					(p) => p.id === fromTemplate || p.name.toLowerCase() === fromTemplate.toLowerCase(),
				);
				if (!tpl) {
					return { id, ok: false, error: `Template/partitura '${fromTemplate}' não encontrado.` };
				}
				const idByKey = new Map<string, string>();
				let z = 1;
				for (const item of tpl.nodes) {
					const { templateKey, ...rest } = item;
					const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
					idByKey.set(templateKey, newId);
					ws.nodes.push({ ...rest, id: newId, floorId: ground.id, zIndex: z++ } as CanvasNode);
				}
				for (const edge of tpl.edges) {
					const a = idByKey.get(edge.fromKey);
					const b = idByKey.get(edge.toKey);
					if (a && b && a !== b) addEdgeIfMissing(ws, a, b);
				}
			}

			state.workspaces.push(ws);
			if (asBoolean(params.activate)) {
				state.activeWorkspaceId = ws.id;
				state.activeSpaceId = spaceId;
			}
			await this.#deps.saveState(state);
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
			const prRef = asString(params.pr) ?? (asNumber(params.pr) !== undefined ? String(params.pr) : undefined);
			let res;
			if (prRef) {
				res = await this.#floorOps.createPr({
					rootDir: ws.rootDir,
					pr: prRef,
					name: asString(params.name),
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
					copyMode: asBoolean(params.copyMode),
					dirPath: asString(params.dirPath),
				});
			}
			if (!res.ok || !res.floor) {
				return { id, ok: false, error: res.error ?? "Falha ao criar floor." };
			}
			ws.floors.push(res.floor);

			let appliedPartitura: string | undefined;
			const partituraRef = asString(params.partitura);
			if (partituraRef) {
				const tpl = state.partituras.find(
					(p) => p.id === partituraRef || p.name.toLowerCase() === partituraRef.toLowerCase(),
				);
				if (tpl) {
					appliedPartitura = tpl.name;
					const idByKey = new Map<string, string>();
					let z = nextZIndex(ws.nodes);
					for (const item of tpl.nodes) {
						const { templateKey, ...rest } = item;
						const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
						idByKey.set(templateKey, newId);
						ws.nodes.push({ ...rest, id: newId, floorId: res.floor.id, zIndex: z++ } as CanvasNode);
					}
					for (const edgeTpl of tpl.edges) {
						const a = idByKey.get(edgeTpl.fromKey);
						const b = idByKey.get(edgeTpl.toKey);
						if (a && b && a !== b) addEdgeIfMissing(ws, a, b);
					}
				}
			}

			if (asBoolean(params.activate)) {
				ws.activeFloorId = res.floor.id;
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return {
				id,
				ok: true,
				data: { floor: res.floor, message: res.message, ...(appliedPartitura ? { appliedPartitura } : {}) },
			};
		}

		const floor = resolveFloor(ws, asString(params.target));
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
			floor.unloaded = false;
			floor.asleepReason = undefined;
			if (asBoolean(params.activate)) ws.activeFloorId = floor.id;
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { floor, activeFloorId: ws.activeFloorId } };
		}

		if (subaction === "status") {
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
				if (
					floor.statusState === "blocked" ||
					floor.statusState === "review" ||
					floor.statusState === "done"
				) {
					await this.#deps.notify?.(
						`Floor ${floor.name}: ${floor.statusState}`,
						floor.statusText || `Status alterado para ${floor.statusState}.`,
					);
				}
			}
			return { id, ok: true, data: { floor, activeFloorId: ws.activeFloorId } };
		}

		const callerNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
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
			if (floor.isWorktree && !params.keepFloor) {
				for (const n of ws.nodes) {
					if (n.floorId === floor.id) this.#deps.ptyManager?.kill(n.id);
				}
				const removedNodeIds = new Set(
					ws.nodes.filter((n) => n.floorId === floor.id).map((n) => n.id),
				);
				ws.nodes = ws.nodes.filter((n) => !removedNodeIds.has(n.id));
				ws.edges = ws.edges.filter(
					(e) => !removedNodeIds.has(e.fromId) && !removedNodeIds.has(e.toId),
				);
				ws.bands = ws.bands.filter((b) => b.floorId !== floor.id);
				ws.drawings = ws.drawings.filter((d) => d.floorId !== floor.id);
				ws.floors = ws.floors.filter((f) => f.id !== floor.id);
				if (ws.activeFloorId === floor.id) {
					ws.activeFloorId = groundFloor?.id ?? ws.floors[0]?.id ?? "";
				}
			} else {
				const idx = ws.floors.findIndex((f) => f.id === floor.id);
				if (idx !== -1) ws.floors[idx] = updatedFloor;
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { floor: updatedFloor, message: res.message } };
		}

		if (subaction === "delete") {
			const res = await this.#floorOps.delete({
				rootDir: ws.rootDir,
				floor,
				keepBranch: asBoolean(params.keepBranch),
				keepFolder: asBoolean(params.keepFolder),
				callerFloorId: callerNode?.floorId,
				groundFloorId: groundFloor?.id,
			});
			if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao excluir floor." };

			for (const n of ws.nodes) {
				if (n.floorId === floor.id) this.#deps.ptyManager?.kill(n.id);
			}
			ws.nodes = ws.nodes.filter((n) => n.floorId !== floor.id);
			const remainingIds = new Set(ws.nodes.map((n) => n.id));
			ws.edges = ws.edges.filter((e) => remainingIds.has(e.fromId) && remainingIds.has(e.toId));
			ws.bands = ws.bands.filter((b) => b.floorId !== floor.id);
			ws.drawings = ws.drawings.filter((d) => d.floorId !== floor.id);
			ws.floors = ws.floors.filter((f) => f.id !== floor.id);
			if (ws.activeFloorId === floor.id) {
				ws.activeFloorId = groundFloor?.id ?? ws.floors[0]?.id ?? "";
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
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
				return { id, ok: false, error: "Parâmetros 'name', 'command' e 'schedule' válidos são obrigatórios." };
			}
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

			const enabled = asBoolean(params.enabled) ?? true;
			const nextFire = enabled ? computeNextFireAt(schedule, new Date()) : null;
			const customId = asString(params.id);
			const routine: Routine = {
				id: customId ?? makeId("routine"),
				workspaceId: ws.id,
				name,
				command,
				schedule,
				targetNodeId: asString(params.targetNodeId),
				reminder: asBoolean(params.reminder),
				preRun: asString(params.preRun),
				skipIfBusy: asBoolean(params.skipIfBusy) ?? true,
				notify: asBoolean(params.notify) ?? false,
				enabled,
				runsCount: 0,
				maxRuns: asNumber(params.maxRuns),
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
				if (!sched) return { id, ok: false, error: "Agenda inválida." };
				updated.schedule = sched;
				updated.nextFireAt = updated.enabled ? computeNextFireAt(sched, new Date())?.toISOString() : undefined;
			}
			if (params.until !== undefined) updated.until = asString(params.until);
			if (params.preRun !== undefined) updated.preRun = asString(params.preRun);
			if (params.targetNodeId !== undefined) updated.targetNodeId = asString(params.targetNodeId);
			if (params.maxRuns !== undefined) updated.maxRuns = asNumber(params.maxRuns);
			if (params.skipIfBusy !== undefined) updated.skipIfBusy = Boolean(params.skipIfBusy);
			if (params.notify !== undefined) updated.notify = Boolean(params.notify);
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

			const scope = params.scope === "workspace" ? "workspace" : "global";
			const floorId = asString(params.floorId) ?? ws.activeFloorId;
			const withoutMe = Boolean(params.withoutMe);
			const includeCommands = params.commands !== false;
			const includeNoteText = params.noteText !== false;

			let templateNodes: Partitura["nodes"];
			let templateEdges: Partitura["edges"];

			if (Array.isArray(params.nodes)) {
				templateNodes = params.nodes as Partitura["nodes"];
				templateEdges = Array.isArray(params.edges) ? (params.edges as Partitura["edges"]) : [];
			} else {
				const floorNodes = ws.nodes.filter(
					(n) => (!n.floorId || n.floorId === floorId) && (!withoutMe || n.id !== callerNodeId),
				);
				const keyById = new Map<string, string>();
				templateNodes = floorNodes.map((n, idx) => {
					const key = `k${idx + 1}`;
					keyById.set(n.id, key);
					const { id: _oldId, floorId: _oldFloor, ...rest } = n;
					if (rest.kind === "terminal" && !includeCommands) {
						return { ...rest, command: "", templateKey: key };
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

			const partitura: Partitura = {
				id: makeId("part"),
				name,
				description: asString(params.description) ?? "",
				...(asString(params.icon) ? { icon: asString(params.icon) } : {}),
				...(asString(params.color) && HEX_COLOR_RE.test(asString(params.color)!) ? { color: asString(params.color) } : {}),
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
			if (params.color !== undefined && asString(params.color) && HEX_COLOR_RE.test(asString(params.color)!)) {
				partitura.color = asString(params.color);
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
					const { id: _oldId, floorId: _oldFloor, ...rest } = n;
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
			const offsetX = Math.round(asNumber(params.offsetX) ?? 40);
			const offsetY = Math.round(asNumber(params.offsetY) ?? 40);

			let z = nextZIndex(ws.nodes);
			const idByKey = new Map<string, string>();
			const createdNodes: CanvasNode[] = [];

			for (const tpl of partitura.nodes) {
				const { templateKey, ...rest } = tpl;
				const newId = makeId(rest.kind === "terminal" ? "term" : rest.kind);
				idByKey.set(templateKey, newId);
				const materialized = {
					...rest,
					id: newId,
					floorId: floor?.id ?? ws.activeFloorId,
					x: rest.x + offsetX,
					y: rest.y + offsetY,
					zIndex: z++,
				} as CanvasNode;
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
			const accentRaw = asString(params.accent) ?? asString(params.color);
			const preset: TerminalPreset = {
				id: presetId,
				label,
				command: asRawString(params.command) ?? "",
				accent: accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : "#60a5fa",
				description: asString(params.description) ?? "",
				...(params.maestro ? { maestro: true } : {}),
				...(params.chat ? { chat: true } : {}),
				...(params.quickStart !== undefined ? { quickStart: Boolean(params.quickStart) } : {}),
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
			const accentRaw = asString(params.accent) ?? asString(params.color);
			const updated: TerminalPreset = {
				...existing,
				label: asString(params.label) ?? existing.label,
				command: params.command !== undefined ? (asRawString(params.command) ?? "") : existing.command,
				accent: accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : existing.accent,
				description: params.description !== undefined ? (asString(params.description) ?? "") : existing.description,
				...(params.maestro !== undefined ? { maestro: Boolean(params.maestro) } : {}),
				...(params.chat !== undefined ? { chat: Boolean(params.chat) } : {}),
				...(params.quickStart !== undefined ? { quickStart: Boolean(params.quickStart) } : {}),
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
			const scope = params.scope === "workspace" ? "workspace" : "global";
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
			await this.#deps.saveState(state);
			return { id, ok: true, data: { role } };
		}

		if (subaction === "assign") {
			const rawNodeRef = asString(params.node) ?? "me";
			const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };
			const nodeRef = rawNodeRef.toLowerCase() === "me" ? callerNodeId : rawNodeRef;
			if (!nodeRef) return { id, ok: false, error: "Terminal alvo não informado." };
			const resolved = resolveNode(state, ws, nodeRef, "terminal");
			if (!resolved || resolved.node.kind !== "terminal") {
				return { id, ok: false, error: `Terminal '${nodeRef}' não encontrado.` };
			}
			resolved.node.roleId = role.id;
			let syncedPath: string | undefined;
			if (this.#deps.syncRoleFiles) {
				const floor = resolved.workspace.floors.find((f) => f.id === resolved.node.floorId);
				syncedPath = await this.#deps.syncRoleFiles(
					resolved.node.cwd || floor?.dirPath || resolved.workspace.rootDir,
					role,
				);
			}
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: resolved.node, role, ...(syncedPath ? { syncedPath } : {}) } };
		}

		if (subaction === "delete") {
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
