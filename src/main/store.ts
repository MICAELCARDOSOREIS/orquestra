/**
 * Persistência atômica de espaços, workspaces, cards (terminal/nota/portal) e conexões.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
	clampZoom,
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../shared/canvas-math.ts";
import type { AppState, CanvasEdge, CanvasNode, Space, Viewport, Workspace } from "../shared/types.ts";

export function createDefaultState(homeDir: string): AppState {
	const now = new Date().toISOString();
	const spaceId = "space-principal";
	const workspaceId = "ws-principal";
	return {
		schemaVersion: 1,
		activeSpaceId: spaceId,
		activeWorkspaceId: workspaceId,
		spaces: [
			{
				id: spaceId,
				name: "Principal",
				color: "#e879a0",
			},
		],
		workspaces: [
			{
				id: workspaceId,
				spaceId,
				name: path.basename(homeDir) || "Workspace",
				rootDir: homeDir,
				folderColor: "#e879a0",
				viewport: { x: 160, y: 120, zoom: 1 },
				nodes: [
					{
						id: "term-inicial",
						kind: "terminal",
						name: "Terminal",
						preset: "shell",
						command: "",
						x: 0,
						y: 0,
						width: DEFAULT_NODE_WIDTH,
						height: DEFAULT_NODE_HEIGHT,
						zIndex: 1,
						accent: "#60a5fa",
					},
				],
				edges: [],
				createdAt: now,
				updatedAt: now,
			},
		],
	};
}

function sanitizeViewport(raw: unknown): Viewport {
	if (!raw || typeof raw !== "object") return { x: 160, y: 120, zoom: 1 };
	const v = raw as Record<string, unknown>;
	return {
		x: typeof v.x === "number" && Number.isFinite(v.x) ? v.x : 160,
		y: typeof v.y === "number" && Number.isFinite(v.y) ? v.y : 120,
		zoom: clampZoom(typeof v.zoom === "number" ? v.zoom : 1),
	};
}

function sanitizePortalUrl(raw: unknown): string {
	if (typeof raw !== "string") return "https://example.com";
	const trimmed = raw.trim();
	if (!trimmed) return "https://example.com";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return `https://${trimmed}`;
}

function sanitizeNode(raw: unknown, index: number): CanvasNode | null {
	if (!raw || typeof raw !== "object") return null;
	const n = raw as Record<string, unknown>;
	if (typeof n.id !== "string" || !n.id.trim()) return null;

	const x = typeof n.x === "number" && Number.isFinite(n.x) ? n.x : index * 48;
	const y = typeof n.y === "number" && Number.isFinite(n.y) ? n.y : index * 36;
	const zIndex =
		typeof n.zIndex === "number" && Number.isInteger(n.zIndex) && n.zIndex > 0
			? n.zIndex
			: index + 1;
	const accent =
		typeof n.accent === "string" && /^#[0-9a-f]{6}$/i.test(n.accent) ? n.accent : "#60a5fa";

	if (n.kind === "note") {
		return {
			id: n.id,
			kind: "note",
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Nota ${index + 1}`,
			content: typeof n.content === "string" ? n.content : "",
			locked: Boolean(n.locked),
			x,
			y,
			width:
				typeof n.width === "number" && Number.isFinite(n.width)
					? Math.max(MIN_NODE_WIDTH, Math.round(n.width))
					: DEFAULT_NOTE_WIDTH,
			height:
				typeof n.height === "number" && Number.isFinite(n.height)
					? Math.max(MIN_NODE_HEIGHT, Math.round(n.height))
					: DEFAULT_NOTE_HEIGHT,
			zIndex,
			accent,
		};
	}

	if (n.kind === "portal") {
		return {
			id: n.id,
			kind: "portal",
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Portal ${index + 1}`,
			url: sanitizePortalUrl(n.url),
			x,
			y,
			width:
				typeof n.width === "number" && Number.isFinite(n.width)
					? Math.max(MIN_NODE_WIDTH, Math.round(n.width))
					: DEFAULT_PORTAL_WIDTH,
			height:
				typeof n.height === "number" && Number.isFinite(n.height)
					? Math.max(MIN_NODE_HEIGHT, Math.round(n.height))
					: DEFAULT_PORTAL_HEIGHT,
			zIndex,
			accent,
		};
	}

	const preset =
		n.preset === "antigravity" ||
		n.preset === "claude" ||
		n.preset === "codex" ||
		n.preset === "custom"
			? n.preset
			: "shell";

	return {
		id: n.id,
		kind: "terminal",
		name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Terminal ${index + 1}`,
		preset,
		command: typeof n.command === "string" ? n.command : "",
		cwd: typeof n.cwd === "string" && n.cwd.trim() ? n.cwd.trim() : undefined,
		x,
		y,
		width:
			typeof n.width === "number" && Number.isFinite(n.width)
				? Math.max(360, Math.round(n.width))
				: DEFAULT_NODE_WIDTH,
		height:
			typeof n.height === "number" && Number.isFinite(n.height)
				? Math.max(240, Math.round(n.height))
				: DEFAULT_NODE_HEIGHT,
		zIndex,
		accent,
	};
}

function sanitizeEdges(raw: unknown, nodeIds: Set<string>): CanvasEdge[] {
	if (!Array.isArray(raw)) return [];
	const seenPairs = new Set<string>();
	const edges: CanvasEdge[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const e = item as Record<string, unknown>;
		if (
			typeof e.id !== "string" ||
			typeof e.fromId !== "string" ||
			typeof e.toId !== "string" ||
			e.fromId === e.toId ||
			!nodeIds.has(e.fromId) ||
			!nodeIds.has(e.toId)
		) {
			continue;
		}
		const key = [e.fromId, e.toId].sort().join("::");
		if (seenPairs.has(key)) continue;
		seenPairs.add(key);
		edges.push({ id: e.id, fromId: e.fromId, toId: e.toId });
	}
	return edges;
}

export function sanitizeState(raw: unknown, homeDir: string): AppState {
	const fallback = createDefaultState(homeDir);
	if (!raw || typeof raw !== "object") return fallback;
	const data = raw as Record<string, unknown>;

	const spaces: Space[] = Array.isArray(data.spaces)
		? data.spaces
				.filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
				.map((s, idx) => ({
					id: typeof s.id === "string" && s.id.trim() ? s.id : `space-${idx + 1}`,
					name: typeof s.name === "string" && s.name.trim() ? s.name.trim() : `Espaço ${idx + 1}`,
					color:
						typeof s.color === "string" && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#e879a0",
				}))
		: [];

	const validSpaces = spaces.length > 0 ? spaces : fallback.spaces;
	const spaceIds = new Set(validSpaces.map((s) => s.id));
	const defaultSpaceId = validSpaces[0]!.id;

	const workspaces: Workspace[] = Array.isArray(data.workspaces)
		? data.workspaces
				.filter((w): w is Record<string, unknown> => Boolean(w && typeof w === "object"))
				.map((w, idx) => {
					const now = new Date().toISOString();
					const spaceId =
						typeof w.spaceId === "string" && spaceIds.has(w.spaceId) ? w.spaceId : defaultSpaceId;
					const nodes = Array.isArray(w.nodes)
						? w.nodes
								.map((node, nIdx) => sanitizeNode(node, nIdx))
								.filter((node): node is CanvasNode => node !== null)
						: [];
					const nodeIds = new Set(nodes.map((n) => n.id));
					return {
						id: typeof w.id === "string" && w.id.trim() ? w.id : `ws-${idx + 1}`,
						spaceId,
						name:
							typeof w.name === "string" && w.name.trim() ? w.name.trim() : `Workspace ${idx + 1}`,
						rootDir: typeof w.rootDir === "string" && w.rootDir.trim() ? w.rootDir.trim() : homeDir,
						folderColor:
							typeof w.folderColor === "string" && /^#[0-9a-f]{6}$/i.test(w.folderColor)
								? w.folderColor
								: "#e879a0",
						viewport: sanitizeViewport(w.viewport),
						nodes,
						edges: sanitizeEdges(w.edges, nodeIds),
						createdAt: typeof w.createdAt === "string" ? w.createdAt : now,
						updatedAt: typeof w.updatedAt === "string" ? w.updatedAt : now,
					};
				})
		: [];

	const validWorkspaces = workspaces.length > 0 ? workspaces : fallback.workspaces;
	const activeWorkspaceId =
		typeof data.activeWorkspaceId === "string" &&
		validWorkspaces.some((w) => w.id === data.activeWorkspaceId)
			? data.activeWorkspaceId
			: validWorkspaces[0]!.id;

	const activeWorkspace = validWorkspaces.find((w) => w.id === activeWorkspaceId)!;
	const activeSpaceId =
		typeof data.activeSpaceId === "string" && spaceIds.has(data.activeSpaceId)
			? data.activeSpaceId
			: activeWorkspace.spaceId;

	return {
		schemaVersion: 1,
		activeSpaceId,
		activeWorkspaceId,
		spaces: validSpaces,
		workspaces: validWorkspaces,
	};
}

export class WorkspaceStore {
	readonly #filePath: string;
	readonly #homeDir: string;

	constructor(filePath: string, homeDir: string) {
		this.#filePath = filePath;
		this.#homeDir = homeDir;
	}

	async load(): Promise<AppState> {
		try {
			const content = await fs.readFile(this.#filePath, "utf8");
			const parsed: unknown = JSON.parse(content);
			return sanitizeState(parsed, this.#homeDir);
		} catch (err) {
			const code = (err as NodeJS.ErrnoException)?.code;
			if (code !== "ENOENT") {
				const backupPath = `${this.#filePath}.corrupt.${Date.now()}`;
				await fs.rename(this.#filePath, backupPath).catch(() => {});
			}
			const fresh = createDefaultState(this.#homeDir);
			await this.save(fresh);
			return fresh;
		}
	}

	async save(state: AppState): Promise<AppState> {
		const clean = sanitizeState(state, this.#homeDir);
		await fs.mkdir(path.dirname(this.#filePath), { recursive: true });
		const tempPath = `${this.#filePath}.tmp.${process.pid}.${Date.now()}`;
		await fs.writeFile(tempPath, JSON.stringify(clean, null, 2), "utf8");
		await fs.rename(tempPath, this.#filePath);
		return clean;
	}
}
