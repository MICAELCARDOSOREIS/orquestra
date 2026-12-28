/**
 * Servidor IPC sobre Unix Domain Socket com protocolo NDJSON (permissão 0600).
 *
 * Expõe as ações de orquestração do canvas para o CLI (`bin/orquestra-cli.mjs`)
 * e agentes conectados: list, ask, check, notify, recruit, dismiss, connect,
 * arrange, note, portal, workspace, floor, routine e partitura.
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
	AppState,
	CanvasEdge,
	CanvasNode,
	Floor,
	FloorStatusState,
	NoteNode,
	Partitura,
	PortalNode,
	Routine,
	RoutineSchedule,
	TerminalNode,
	TerminalPresetId,
	Workspace,
} from "../shared/types.ts";
import {
	createFloorWorktree,
	deleteFloorWorktree,
	landFloorWorktree,
} from "./git-floors.ts";
import type { PtyManager } from "./pty-manager.ts";
import { computeNextFireAt, type RoutineScheduler } from "./routines.ts";
import { createGroundFloor } from "./store.ts";

const MAX_LINE_BYTES = 1024 * 1024;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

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
		"start" | "write" | "kill" | "unloadWorkspace" | "listActive" | "getReplay" | "isBusy"
	>;
	routineScheduler?: Pick<RoutineScheduler, "runNow">;
	notify?: (title: string, body: string) => void | Promise<void>;
	floorOps?: {
		create: typeof createFloorWorktree;
		land: typeof landFloorWorktree;
		delete: typeof deleteFloorWorktree;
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

function nextZIndex(nodes: readonly CanvasNode[]): number {
	let max = 0;
	for (const n of nodes) {
		if (n.zIndex > max) max = n.zIndex;
	}
	return max + 1;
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
		return { ok: true, url: parsed.toString().replace(/\/$/, "") === withScheme ? withScheme : parsed.toString() };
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
		const intervalSeconds = asNumber(s.intervalSeconds);
		if (!intervalSeconds || intervalSeconds < 1) return null;
		return { kind: "every", intervalSeconds: Math.floor(intervalSeconds) };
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

export class IpcSocketServer {
	readonly #deps: IpcSocketServerDeps;
	readonly #floorOps: {
		create: typeof createFloorWorktree;
		land: typeof landFloorWorktree;
		delete: typeof deleteFloorWorktree;
	};
	#server: net.Server | null = null;
	readonly #connections = new Set<net.Socket>();
	#queue: Promise<void> = Promise.resolve();

	constructor(deps: IpcSocketServerDeps) {
		this.#deps = deps;
		this.#floorOps = deps.floorOps ?? {
			create: createFloorWorktree,
			land: landFloorWorktree,
			delete: deleteFloorWorktree,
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
		this.#queue = this.#queue
			.then(async () => {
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

				const response = await this.dispatch(req);
				this.#writeResponse(socket, response);
			})
			.catch((err) => {
				const message = err instanceof Error ? err.message : String(err);
				this.#writeResponse(socket, { ok: false, error: message });
			});
	}

	#writeResponse(socket: net.Socket, response: IpcResponse): void {
		if (socket.destroyed || !socket.writable) return;
		socket.write(`${JSON.stringify(response)}\n`);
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
			switch (action) {
				case "list":
					return await this.#handleList(id, params, callerNodeId);
				case "ask":
					return await this.#handleAsk(id, params, callerNodeId);
				case "check":
					return await this.#handleCheck(id, params, callerNodeId);
				case "notify":
					return await this.#handleNotify(id, params);
				case "recruit":
					return await this.#handleRecruit(id, params, callerNodeId);
				case "dismiss":
					return await this.#handleDismiss(id, params, callerNodeId);
				case "connect":
					return await this.#handleConnect(id, params, callerNodeId);
				case "arrange":
					return await this.#handleArrange(id, params, callerNodeId);
				case "note":
					return await this.#handleNote(id, subaction, params, callerNodeId);
				case "portal":
					return await this.#handlePortal(id, subaction, params, callerNodeId);
				case "workspace":
					return await this.#handleWorkspace(id, subaction, params, callerNodeId);
				case "floor":
					return await this.#handleFloor(id, subaction, params, callerNodeId);
				case "routine":
					return await this.#handleRoutine(id, subaction, params, callerNodeId);
				case "partitura":
					return await this.#handlePartitura(id, subaction, params, callerNodeId);
				default:
					return { id, ok: false, error: `Ação desconhecida: '${req.action}'.` };
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { id, ok: false, error: message };
		}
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
			...(node.kind === "terminal"
				? {
						preset: node.preset,
						active: Boolean(activePtys[node.id]),
						busy: this.#deps.ptyManager?.isBusy(node.id) ?? false,
						maestro: Boolean(node.maestro),
					}
				: {}),
			...(node.kind === "note" ? { locked: node.locked, stackName: node.stackName } : {}),
			...(node.kind === "portal" ? { url: node.url } : {}),
		});

		const youNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
		const connected = visibleNodes.filter((n) => connectedIds.has(n.id)).map(summarize);

		return {
			id,
			ok: true,
			data: {
				workspaceId: ws.id,
				workspaceName: ws.name,
				activeFloorId: ws.activeFloorId,
				...(youNode ? { you: summarize(youNode) } : {}),
				connected,
				nodes: visibleNodes.map(summarize),
				edges: ws.edges,
			},
		};
	}

	async #handleAsk(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const targetRef = asString(params.target);
		const prompt = asRawString(params.prompt);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };
		if (prompt === undefined) return { id, ok: false, error: "Parâmetro 'prompt' é obrigatório." };

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const resolved = resolveNode(state, ws, targetRef, "terminal");
		if (!resolved || resolved.node.kind !== "terminal") {
			return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
		}

		const target = resolved.node;
		const targetWs = resolved.workspace;
		const pty = this.#deps.ptyManager;
		if (!pty) {
			return { id, ok: false, error: "Gerenciador de PTY indisponível." };
		}

		const active = pty.listActive();
		if (!active[target.id]) {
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
				return { id, ok: false, error: startRes.error ?? "Falha ao iniciar terminal alvo." };
			}
		}

		const raw = Boolean(params.raw);
		const payload = raw ? decodeRawEscapes(prompt) : `${prompt}\r`;
		pty.write(target.id, payload);

		return {
			id,
			ok: true,
			data: {
				targetId: target.id,
				targetName: target.name,
				sent: true,
				output: pty.getReplay(target.id),
			},
		};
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
		const preset: TerminalPresetId =
			presetRaw === "antigravity" ||
			presetRaw === "claude" ||
			presetRaw === "codex" ||
			presetRaw === "opencode" ||
			presetRaw === "custom"
				? presetRaw
				: "shell";

		const presetDef = state.presets.find((p) => p.id === preset);
		const command = asRawString(params.command) ?? presetDef?.command ?? "";
		const accentRaw = asString(params.accent);
		const accent =
			accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : (presetDef?.accent ?? "#60a5fa");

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
			roleId: asString(params.roleId),
			maestro: asBoolean(params.maestro) ?? false,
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

	async #handleArrange(
		id: string | undefined,
		params: Record<string, unknown>,
		callerNodeId?: string,
	): Promise<IpcResponse> {
		const targetRef = asString(params.target) ?? callerNodeId;
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		const resolved = resolveNode(state, ws, targetRef);
		if (!resolved) return { id, ok: false, error: `Card '${targetRef}' não encontrado.` };

		const node = resolved.node;
		const newName = asString(params.name);
		if (newName) node.name = newName;
		const x = asNumber(params.x);
		if (x !== undefined) node.x = Math.round(x);
		const y = asNumber(params.y);
		if (y !== undefined) node.y = Math.round(y);
		const width = asNumber(params.width);
		if (width !== undefined) node.width = Math.max(MIN_NODE_WIDTH, Math.round(width));
		const height = asNumber(params.height);
		if (height !== undefined) node.height = Math.max(MIN_NODE_HEIGHT, Math.round(height));
		const accent = asString(params.accent);
		if (accent && HEX_COLOR_RE.test(accent)) node.accent = accent;
		if (params.stackName !== undefined) {
			node.stackName = asString(params.stackName);
		}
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
			const name = asString(params.name) ?? `Nota ${ws.nodes.filter((n) => n.kind === "note").length + 1}`;
			const content = asRawString(params.content) ?? "";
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

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da nota é obrigatório." };
		const resolved = resolveNode(state, ws, targetRef, "note");
		if (!resolved || resolved.node.kind !== "note") {
			return { id, ok: false, error: `Nota '${targetRef}' não encontrada.` };
		}
		const note = resolved.node;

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
					totalLines: lines.length,
				},
			};
		}

		if (subaction === "write") {
			if (note.locked) return { id, ok: false, error: `Nota '${note.name}' está bloqueada para edição.` };
			const content = asRawString(params.content);
			if (content === undefined) return { id, ok: false, error: "Parâmetro 'content' é obrigatório." };
			note.content = content;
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
		const state = await this.#deps.getState();
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "create") {
			const rawUrl = asString(params.url);
			if (!rawUrl) return { id, ok: false, error: "Parâmetro 'url' é obrigatório." };
			const normalized = normalizePortalUrl(rawUrl);
			if (!normalized.ok) return { id, ok: false, error: normalized.error };

			const floor = resolveFloor(ws, asString(params.floorId));
			const pos = findFreePosition(ws.nodes, DEFAULT_PORTAL_WIDTH, DEFAULT_PORTAL_HEIGHT, ws.viewport, 1280, 760);
			const accentRaw = asString(params.accent);
			const accent = accentRaw && HEX_COLOR_RE.test(accentRaw) ? accentRaw : "#38bdf8";

			const portal: PortalNode = {
				id: makeId("portal"),
				kind: "portal",
				floorId: floor?.id ?? ws.activeFloorId,
				name: asString(params.name) ?? new URL(normalized.url).hostname,
				url: normalized.url,
				x: asNumber(params.x) ?? pos.x,
				y: asNumber(params.y) ?? pos.y,
				width: DEFAULT_PORTAL_WIDTH,
				height: DEFAULT_PORTAL_HEIGHT,
				zIndex: nextZIndex(ws.nodes),
				accent,
			};
			ws.nodes.push(portal);
			if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
				addEdgeIfMissing(ws, callerNodeId, portal.id);
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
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
			resolved.workspace.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { node: portal } };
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

		return { id, ok: false, error: `Subação de portal inválida: '${subaction ?? ""}'.` };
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
			const spaceId =
				requestedSpace && state.spaces.some((s) => s.id === requestedSpace)
					? requestedSpace
					: state.activeSpaceId;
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
				viewport: { x: 160, y: 120, zoom: 1 },
				nodes: [],
				edges: [],
				createdAt: now,
				updatedAt: now,
			};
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
		const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
		if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

		if (subaction === "list") {
			return { id, ok: true, data: { workspaceId: ws.id, activeFloorId: ws.activeFloorId, floors: ws.floors } };
		}

		if (subaction === "create") {
			const name = asString(params.name);
			if (!name) return { id, ok: false, error: "Parâmetro 'name' do floor é obrigatório." };
			const res = await this.#floorOps.create({
				rootDir: ws.rootDir,
				name,
				branch: asString(params.branch),
				noGit: asBoolean(params.noGit),
			});
			if (!res.ok || !res.floor) {
				return { id, ok: false, error: res.error ?? "Falha ao criar floor." };
			}
			ws.floors.push(res.floor);
			if (asBoolean(params.activate)) {
				ws.activeFloorId = res.floor.id;
			}
			ws.updatedAt = new Date().toISOString();
			await this.#deps.saveState(state);
			return { id, ok: true, data: { floor: res.floor, message: res.message } };
		}

		const floor = resolveFloor(ws, asString(params.target));
		if (!floor) return { id, ok: false, error: "Floor não encontrado." };

		if (subaction === "status") {
			let mutated = false;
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
			}
			return { id, ok: true, data: { floor, activeFloorId: ws.activeFloorId } };
		}

		if (subaction === "land") {
			const res = await this.#floorOps.land({
				rootDir: ws.rootDir,
				floor,
				intoBranch: asString(params.intoBranch),
				deleteBranch: asBoolean(params.deleteBranch),
			});
			if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao fazer land do floor." };

			const updatedFloor = res.floor ?? { ...floor, statusState: "done" as const };
			if (floor.isWorktree) {
				for (const n of ws.nodes) {
					if (n.floorId === floor.id) this.#deps.ptyManager?.kill(n.id);
				}
				ws.floors = ws.floors.filter((f) => f.id !== floor.id);
				if (ws.activeFloorId === floor.id) {
					ws.activeFloorId = ws.floors.find((f) => f.isGround)?.id ?? ws.floors[0]?.id ?? "";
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
			});
			if (!res.ok) return { id, ok: false, error: res.error ?? "Falha ao excluir floor." };

			for (const n of ws.nodes) {
				if (n.floorId === floor.id) this.#deps.ptyManager?.kill(n.id);
			}
			ws.nodes = ws.nodes.filter((n) => n.floorId !== floor.id);
			const remainingIds = new Set(ws.nodes.map((n) => n.id));
			ws.edges = ws.edges.filter((e) => remainingIds.has(e.fromId) && remainingIds.has(e.toId));
			ws.floors = ws.floors.filter((f) => f.id !== floor.id);
			if (ws.activeFloorId === floor.id) {
				ws.activeFloorId = ws.floors.find((f) => f.isGround)?.id ?? ws.floors[0]?.id ?? "";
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
			const routine: Routine = {
				id: makeId("routine"),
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
				nextFireAt: nextFire?.toISOString(),
			};
			state.routines.push(routine);
			await this.#deps.saveState(state);
			return { id, ok: true, data: { routine } };
		}

		const targetRef = asString(params.target);
		if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da rotina é obrigatório." };
		const lower = targetRef.toLowerCase();
		const idx = state.routines.findIndex(
			(r) => r.id === targetRef || r.name.toLowerCase() === lower,
		);
		if (idx === -1) return { id, ok: false, error: `Rotina '${targetRef}' não encontrada.` };
		const routine = state.routines[idx]!;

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

			let templateNodes: Partitura["nodes"];
			let templateEdges: Partitura["edges"];

			if (Array.isArray(params.nodes)) {
				templateNodes = params.nodes as Partitura["nodes"];
				templateEdges = Array.isArray(params.edges) ? (params.edges as Partitura["edges"]) : [];
			} else {
				const floorNodes = ws.nodes.filter((n) => !n.floorId || n.floorId === floorId);
				const keyById = new Map<string, string>();
				templateNodes = floorNodes.map((n, idx) => {
					const key = `k${idx + 1}`;
					keyById.set(n.id, key);
					const { id: _oldId, floorId: _oldFloor, ...rest } = n;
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
}
