/**
 * Persistência atômica de espaços, workspaces, floors, cards (terminal/nota/portal/files),
 * conexões, presets, roles, rotinas e partituras (schemaVersion 2).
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
import {
	DEFAULT_TERMINAL_PRESETS,
	type AgentRole,
	type AppState,
	type CanvasEdge,
	type CanvasNode,
	type Floor,
	type FloorStatusState,
	type Partitura,
	type Routine,
	type Space,
	type TerminalPreset,
	type Viewport,
	type Workspace,
} from "../shared/types.ts";

export function createGroundFloor(rootDir: string): Floor {
	return {
		id: "floor-ground",
		name: "Ground",
		dirPath: rootDir,
		isWorktree: false,
		isGround: true,
		statusState: "idle",
		statusText: "",
	};
}

export function createDefaultState(homeDir: string): AppState {
	const now = new Date().toISOString();
	const spaceId = "space-principal";
	const workspaceId = "ws-principal";
	const ground = createGroundFloor(homeDir);
	return {
		schemaVersion: 2,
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
				activeFloorId: ground.id,
				floors: [ground],
				viewport: { x: 160, y: 120, zoom: 1 },
				nodes: [
					{
						id: "term-inicial",
						kind: "terminal",
						floorId: ground.id,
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
		presets: DEFAULT_TERMINAL_PRESETS.map((p) => ({ ...p })),
		roles: [],
		routines: [],
		partituras: [],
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

function sanitizeFloorStatus(raw: unknown): FloorStatusState {
	if (raw === "working" || raw === "blocked" || raw === "review" || raw === "done") return raw;
	return "idle";
}

function sanitizeFloors(raw: unknown, rootDir: string): Floor[] {
	const list: Floor[] = Array.isArray(raw)
		? raw
				.filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
				.map((f, idx) => ({
					id: typeof f.id === "string" && f.id.trim() ? f.id : `floor-${idx + 1}`,
					name: typeof f.name === "string" && f.name.trim() ? f.name.trim() : `Floor ${idx + 1}`,
					dirPath: typeof f.dirPath === "string" && f.dirPath.trim() ? f.dirPath.trim() : rootDir,
					branch: typeof f.branch === "string" && f.branch.trim() ? f.branch.trim() : undefined,
					isWorktree: Boolean(f.isWorktree),
					isGround: Boolean(f.isGround),
					statusState: sanitizeFloorStatus(f.statusState),
					statusText: typeof f.statusText === "string" ? f.statusText : "",
					progress: typeof f.progress === "string" ? f.progress : undefined,
				}))
		: [];
	if (list.length === 0) return [createGroundFloor(rootDir)];
	if (!list.some((f) => f.isGround)) {
		list[0] = { ...list[0]!, isGround: true };
	}
	return list;
}

function sanitizeNode(raw: unknown, index: number, defaultFloorId: string, floorIds: Set<string>): CanvasNode | null {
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
	const floorId =
		typeof n.floorId === "string" && floorIds.has(n.floorId) ? n.floorId : defaultFloorId;
	const stackName =
		typeof n.stackName === "string" && n.stackName.trim() ? n.stackName.trim() : undefined;

	if (n.kind === "note") {
		return {
			id: n.id,
			kind: "note",
			floorId,
			stackName,
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Nota ${index + 1}`,
			content: typeof n.content === "string" ? n.content : "",
			locked: Boolean(n.locked),
			linkedFilePath:
				typeof n.linkedFilePath === "string" && n.linkedFilePath.trim()
					? n.linkedFilePath.trim()
					: undefined,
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
			floorId,
			stackName,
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

	if (n.kind === "files") {
		return {
			id: n.id,
			kind: "files",
			floorId,
			stackName,
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : "Arquivos & Git",
			rootDir: typeof n.rootDir === "string" && n.rootDir.trim() ? n.rootDir.trim() : undefined,
			selectedFile:
				typeof n.selectedFile === "string" && n.selectedFile.trim()
					? n.selectedFile.trim()
					: undefined,
			x,
			y,
			width:
				typeof n.width === "number" && Number.isFinite(n.width)
					? Math.max(360, Math.round(n.width))
					: 560,
			height:
				typeof n.height === "number" && Number.isFinite(n.height)
					? Math.max(260, Math.round(n.height))
					: 460,
			zIndex,
			accent,
		};
	}

	const preset =
		n.preset === "antigravity" ||
		n.preset === "claude" ||
		n.preset === "codex" ||
		n.preset === "opencode" ||
		n.preset === "custom"
			? n.preset
			: "shell";

	return {
		id: n.id,
		kind: "terminal",
		floorId,
		stackName,
		name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Terminal ${index + 1}`,
		preset,
		command: typeof n.command === "string" ? n.command : "",
		cwd: typeof n.cwd === "string" && n.cwd.trim() ? n.cwd.trim() : undefined,
		roleId: typeof n.roleId === "string" && n.roleId.trim() ? n.roleId.trim() : undefined,
		maestro: Boolean(n.maestro),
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
		edges.push({
			id: e.id,
			fromId: e.fromId,
			toId: e.toId,
			...(typeof e.bandName === "string" && e.bandName.trim()
				? { bandName: e.bandName.trim() }
				: {}),
		});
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
					const rootDir =
						typeof w.rootDir === "string" && w.rootDir.trim() ? w.rootDir.trim() : homeDir;
					const floors = sanitizeFloors(w.floors, rootDir);
					const floorIds = new Set(floors.map((f) => f.id));
					const activeFloorId =
						typeof w.activeFloorId === "string" && floorIds.has(w.activeFloorId)
							? w.activeFloorId
							: floors[0]!.id;
					const nodes = Array.isArray(w.nodes)
						? w.nodes
								.map((node, nIdx) => sanitizeNode(node, nIdx, floors[0]!.id, floorIds))
								.filter((node): node is CanvasNode => node !== null)
						: [];
					const nodeIds = new Set(nodes.map((n) => n.id));
					return {
						id: typeof w.id === "string" && w.id.trim() ? w.id : `ws-${idx + 1}`,
						spaceId,
						groupName:
							typeof w.groupName === "string" && w.groupName.trim() ? w.groupName.trim() : undefined,
						folderName:
							typeof w.folderName === "string" && w.folderName.trim()
								? w.folderName.trim()
								: undefined,
						pinned: Boolean(w.pinned),
						name:
							typeof w.name === "string" && w.name.trim() ? w.name.trim() : `Workspace ${idx + 1}`,
						rootDir,
						folderColor:
							typeof w.folderColor === "string" && /^#[0-9a-f]{6}$/i.test(w.folderColor)
								? w.folderColor
								: "#e879a0",
						activeFloorId,
						floors,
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

	const presets: TerminalPreset[] =
		Array.isArray(data.presets) && data.presets.length > 0
			? (data.presets as TerminalPreset[])
			: fallback.presets;

	const roles: AgentRole[] = Array.isArray(data.roles) ? (data.roles as AgentRole[]) : [];
	const routines: Routine[] = Array.isArray(data.routines) ? (data.routines as Routine[]) : [];
	const partituras: Partitura[] = Array.isArray(data.partituras)
		? (data.partituras as Partitura[])
		: [];

	return {
		schemaVersion: 2,
		activeSpaceId,
		activeWorkspaceId,
		spaces: validSpaces,
		workspaces: validWorkspaces,
		presets,
		roles,
		routines,
		partituras,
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
