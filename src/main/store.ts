/**
 * Persistência atômica de espaços, workspaces, floors, bands, drawings, cards
 * (terminal/nota/portal/files/text), conexões, presets, roles, rotinas e partituras.
 *
 * Sanitiza TODAS as coleções sem casts cegos (`as`) — correção do Bug #7 da auditoria Prisma.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { sanitizeRemoteSpaceConfig } from "./remote-spaces.ts";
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
import type { FloorScripts, SavedPrompt } from "../shared/types.ts";
import {
	CHAT_THREAD_COLORS,
	DEFAULT_TERMINAL_PRESETS,
	type AgentRole,
	type AppState,
	type Band,
	type CanvasEdge,
	type CanvasNode,
	type ChatMessage,
	type ChatThreadColor,
	type DrawingStroke,
	type Floor,
	type FloorStatusState,
	type Partitura,
	type Routine,
	type RoutineSchedule,
	type Space,
	type TerminalPreset,
	type Viewport,
	type Workspace,
} from "../shared/types.ts";

const VALID_THREADS = new Set<string>(CHAT_THREAD_COLORS.map((c) => c.id));
const HEX_RE = /^#[0-9a-f]{6}$/i;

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
		revision: 1,
		primaryCliId: null,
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
				bands: [],
				drawings: [],
				viewport: { x: 160, y: 120, zoom: 1 },
				nodes: [
					{
						id: "term-inicial",
						kind: "terminal",
						floorId: ground.id,
						name: "Terminal",
						preset: "shell",
						command: "",
						maestro: true,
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
	const limits: [number,number] | undefined = Array.isArray(v.limits) &&
		Number.isFinite(v.limits[0]) && Number.isFinite(v.limits[1])
		? [Math.max(.25,Math.min(1,v.limits[0])),Math.max(1,Math.min(2,v.limits[1]))] : undefined;
	return {
		...(limits ? {limits} : {}),
		x: typeof v.x === "number" && Number.isFinite(v.x) ? v.x : 160,
		y: typeof v.y === "number" && Number.isFinite(v.y) ? v.y : 120,
		zoom: clampZoom(typeof v.zoom === "number" ? v.zoom : 1, limits),
	};
}

function sanitizePortalUrl(raw: unknown): string {
	if (typeof raw !== "string") return "https://example.com";
	const trimmed = raw.trim();
	if (!trimmed) return "https://example.com";
	if (trimmed.toLowerCase() === "about:blank") return "about:blank";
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
					unloaded: Boolean(f.unloaded),
					...(f.asleepReason === "asleep" || f.asleepReason === "kept_unloaded"
						? { asleepReason: f.asleepReason }
						: {}),
					...(typeof f.prNumber === "number" && Number.isInteger(f.prNumber) && f.prNumber > 0
						? { prNumber: f.prNumber }
						: {}),
					...(typeof f.prUrl === "string" && f.prUrl.trim() ? { prUrl: f.prUrl.trim() } : {}),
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

function sanitizeChatMessage(raw: unknown, fallbackThread: ChatThreadColor): ChatMessage | null {
	if (!raw || typeof raw !== "object") return null;
	const m = raw as Record<string, unknown>;
	if (typeof m.id !== "string" || typeof m.text !== "string") return null;
	const role = m.role === "user" || m.role === "agent" || m.role === "system" ? m.role : "agent";
	const thread =
		typeof m.thread === "string" && VALID_THREADS.has(m.thread)
			? (m.thread as ChatThreadColor)
			: fallbackThread;
	return {
		id: m.id,
		role,
		thread,
		text: m.text,
		createdAt: typeof m.createdAt === "string" ? m.createdAt : new Date().toISOString(),
		...(m.progress ? { progress: true } : {}),
		...(Array.isArray(m.attachments)
			? { attachments: m.attachments.filter((a): a is string => typeof a === "string") }
			: {}),
		...(m.question && typeof m.question === "object"
			? {
					question: {
						prompt: String((m.question as Record<string, unknown>).prompt ?? ""),
						options: Array.isArray((m.question as Record<string, unknown>).options)
							? ((m.question as Record<string, unknown>).options as Array<Record<string, unknown>>)
									.filter((o) => o && typeof o.label === "string")
									.map((o) => ({
										label: String(o.label),
										...(typeof o.detail === "string" ? { detail: o.detail } : {}),
										...(o.recommended ? { recommended: true } : {}),
									}))
							: [],
						...(typeof (m.question as Record<string, unknown>).selected === "string"
							? { selected: String((m.question as Record<string, unknown>).selected) }
							: {}),
					},
				}
			: {}),
	};
}

function sanitizeThreads(raw: unknown): Partial<Record<ChatThreadColor, ChatMessage[]>> | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const out: Partial<Record<ChatThreadColor, ChatMessage[]>> = {};
	for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
		if (!VALID_THREADS.has(key) || !Array.isArray(list)) continue;
		const color = key as ChatThreadColor;
		out[color] = list
			.map((item) => sanitizeChatMessage(item, color))
			.filter((m): m is ChatMessage => m !== null)
			.slice(-200);
	}
	return out;
}

function sanitizeNode(
	raw: unknown,
	index: number,
	defaultFloorId: string,
	floorIds: Set<string>,
): CanvasNode | null {
	if (!raw || typeof raw !== "object") return null;
	const n = raw as Record<string, unknown>;
	if (typeof n.id !== "string" || !n.id.trim()) return null;

	const x = typeof n.x === "number" && Number.isFinite(n.x) ? n.x : index * 48;
	const y = typeof n.y === "number" && Number.isFinite(n.y) ? n.y : index * 36;
	const zIndex =
		typeof n.zIndex === "number" && Number.isInteger(n.zIndex) && n.zIndex > 0
			? n.zIndex
			: index + 1;
	const accent = typeof n.accent === "string" && HEX_RE.test(n.accent) ? n.accent : "#60a5fa";
	const floorId =
		typeof n.floorId === "string" && floorIds.has(n.floorId) ? n.floorId : defaultFloorId;
	const stackName =
		typeof n.stackName === "string" && n.stackName.trim() ? n.stackName.trim() : undefined;
	const icon = typeof n.icon === "string" && n.icon.trim() ? n.icon.trim() : undefined;

	if (n.kind === "note") {
		return {
			id: n.id,
			...(n.positionLocked === true ? {positionLocked:true} : {}),
			kind: "note",
			floorId,
			stackName,
			icon,
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Nota ${index + 1}`,
			content: typeof n.content === "string" ? n.content : "",
			locked: Boolean(n.locked),
			pinnedName: Boolean(n.pinnedName),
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
			...(n.positionLocked === true ? {positionLocked:true} : {}),
			kind: "portal",
			floorId,
			stackName,
			icon,
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Portal ${index + 1}`,
			url: sanitizePortalUrl(n.url),
			partition:
				typeof n.partition === "string" && n.partition.trim()
					? n.partition.trim()
					: `persist:orquestra-portal-${n.id}`,
			unloaded: Boolean(n.unloaded),
			userAgent:
				typeof n.userAgent === "string" && n.userAgent.trim() ? n.userAgent.trim() : undefined,
			proxy: typeof n.proxy === "string" && n.proxy.trim() ? n.proxy.trim() : undefined,
			proxyBypass:
				typeof n.proxyBypass === "string" && n.proxyBypass.trim() ? n.proxyBypass.trim() : undefined,
			...(typeof n.proxyOnly === "string" && n.proxyOnly.trim() ? { proxyOnly: n.proxyOnly.trim() } : {}),
			...(n.proxyAllowDirect ? { proxyAllowDirect: true } : {}),
			simulatorId:
				typeof n.simulatorId === "string" && n.simulatorId.trim() ? n.simulatorId.trim() : undefined,
			...(n.linuxApp &&
			typeof n.linuxApp === "object" &&
			typeof (n.linuxApp as Record<string, unknown>).command === "string" &&
			((n.linuxApp as Record<string, unknown>).command as string).trim()
				? {
						linuxApp: {
							command: ((n.linuxApp as Record<string, unknown>).command as string).trim(),
							...(Array.isArray((n.linuxApp as Record<string, unknown>).args)
								? {
										args: ((n.linuxApp as Record<string, unknown>).args as unknown[]).filter(
											(a): a is string => typeof a === "string",
										),
									}
								: {}),
							...(typeof (n.linuxApp as Record<string, unknown>).preset === "string" &&
							((n.linuxApp as Record<string, unknown>).preset as string).trim()
								? { preset: ((n.linuxApp as Record<string, unknown>).preset as string).trim() }
								: {}),
							...(typeof (n.linuxApp as Record<string, unknown>).width === "number" &&
							Number.isFinite((n.linuxApp as Record<string, unknown>).width)
								? {
										width: Math.max(
											320,
											Math.min(3840, Math.round((n.linuxApp as Record<string, unknown>).width as number)),
										),
									}
								: {}),
							...(typeof (n.linuxApp as Record<string, unknown>).height === "number" &&
							Number.isFinite((n.linuxApp as Record<string, unknown>).height)
								? {
										height: Math.max(
											240,
											Math.min(2160, Math.round((n.linuxApp as Record<string, unknown>).height as number)),
										),
									}
								: {}),
						},
					}
				: {}),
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
			...(n.positionLocked === true ? {positionLocked:true} : {}),
			kind: "files",
			floorId,
			stackName,
			icon,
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

	if (n.kind === "text") {
		return {
			id: n.id,
			...(n.positionLocked === true ? {positionLocked:true} : {}),
			kind: "text",
			floorId,
			stackName,
			icon,
			name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : "Texto",
			text: typeof n.text === "string" ? n.text : "Texto",
			fontSize:
				typeof n.fontSize === "number" && Number.isFinite(n.fontSize)
					? Math.min(72, Math.max(12, Math.round(n.fontSize)))
					: 20,
			x,
			y,
			width:
				typeof n.width === "number" && Number.isFinite(n.width)
					? Math.max(140, Math.round(n.width))
					: 280,
			height:
				typeof n.height === "number" && Number.isFinite(n.height)
					? Math.max(48, Math.round(n.height))
					: 84,
			zIndex,
			accent,
		};
	}

	const rawPreset = typeof n.preset === "string" && n.preset.trim() ? n.preset.trim() : "shell";
	const activeThread =
		typeof n.activeThread === "string" && VALID_THREADS.has(n.activeThread)
			? (n.activeThread as ChatThreadColor)
			: "blue";

	return {
		id: n.id,
		...(n.positionLocked === true ? {positionLocked:true} : {}),
		kind: "terminal",
		floorId,
		stackName,
		icon,
		name: typeof n.name === "string" && n.name.trim() ? n.name.trim() : `Terminal ${index + 1}`,
		preset: rawPreset,
		command: typeof n.command === "string" ? n.command : "",
		cwd: typeof n.cwd === "string" && n.cwd.trim() ? n.cwd.trim() : undefined,
		roleId: typeof n.roleId === "string" && n.roleId.trim() ? n.roleId.trim() : undefined,
		account: typeof n.account === "string" && n.account.trim() ? n.account.trim() : undefined,
		lastSessionId:
			typeof n.lastSessionId === "string" && n.lastSessionId.trim()
				? n.lastSessionId.trim()
				: undefined,
		maestro: Boolean(n.maestro),
		monitorActivity: n.monitorActivity === true,
		terminalFont: typeof n.terminalFont === "number" && Number.isFinite(n.terminalFont)
			? Math.max(10, Math.min(32, n.terminalFont)) : undefined,
		chatMode: Boolean(n.chatMode),
		activeThread,
		threads: sanitizeThreads(n.threads),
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

function sanitizeBands(raw: unknown, floorIds: Set<string>, defaultFloorId: string, nodeIds: Set<string>): Band[] {
	if (!Array.isArray(raw)) return [];
	const bands: Band[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const b = item as Record<string, unknown>;
		if (typeof b.id !== "string" || typeof b.name !== "string" || !b.name.trim()) continue;
		const memberIds = Array.isArray(b.memberIds)
			? [...new Set(b.memberIds.filter((id): id is string => typeof id === "string" && nodeIds.has(id)))]
			: [];
		if (memberIds.length < 2) continue;
		bands.push({
			id: b.id,
			floorId: typeof b.floorId === "string" && floorIds.has(b.floorId) ? b.floorId : defaultFloorId,
			name: b.name.trim(),
			color: typeof b.color === "string" && HEX_RE.test(b.color) ? b.color : "#3b82f6",
			icon: typeof b.icon === "string" && b.icon.trim() ? b.icon.trim() : undefined,
			memberIds,
		});
	}
	return bands;
}

function sanitizeDrawings(raw: unknown, floorIds: Set<string>, defaultFloorId: string): DrawingStroke[] {
	if (!Array.isArray(raw)) return [];
	const strokes: DrawingStroke[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const s = item as Record<string, unknown>;
		if (typeof s.id !== "string" || !Array.isArray(s.points)) continue;
		const points = s.points
			.filter(
				(p): p is { x: number; y: number } =>
					Boolean(p && typeof p === "object") &&
					typeof (p as Record<string, unknown>).x === "number" &&
					Number.isFinite((p as Record<string, unknown>).x) &&
					typeof (p as Record<string, unknown>).y === "number" &&
					Number.isFinite((p as Record<string, unknown>).y),
			)
			.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
		if (points.length < 2) continue;
		strokes.push({
			id: s.id,
			floorId: typeof s.floorId === "string" && floorIds.has(s.floorId) ? s.floorId : defaultFloorId,
			color: typeof s.color === "string" && HEX_RE.test(s.color) ? s.color : "#38bdf8",
			width:
				typeof s.width === "number" && Number.isFinite(s.width)
					? Math.min(24, Math.max(1, Math.round(s.width)))
					: 3,
			...(typeof s.opacity === "number" && Number.isFinite(s.opacity)
				? { opacity: Math.min(1, Math.max(0.05, Math.round(s.opacity * 100) / 100)) }
				: {}),
			points,
		});
	}
	return strokes;
}

function sanitizePresets(raw: unknown, fallback: readonly TerminalPreset[]): TerminalPreset[] {
	if (!Array.isArray(raw) || raw.length === 0) return fallback.map((p) => ({ ...p }));
	const seen = new Set<string>();
	const out: TerminalPreset[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const p = item as Record<string, unknown>;
		const id = typeof p.id === "string" ? p.id.trim() : "";
		const label = typeof p.label === "string" ? p.label.trim() : "";
		if (!id || !label || seen.has(id)) continue;
		seen.add(id);
		out.push({
			id,
			label,
			command: typeof p.command === "string" ? p.command : "",
			accent: typeof p.accent === "string" && HEX_RE.test(p.accent) ? p.accent : "#60a5fa",
			description: typeof p.description === "string" ? p.description : "",
			...(p.maestro ? { maestro: true } : {}),
			...(p.chat ? { chat: true } : {}),
			quickStart: p.quickStart !== false,
			...(typeof p.account === "string" && p.account.trim() ? { account: p.account.trim() } : {}),
		});
	}
	return out.length > 0 ? out : fallback.map((p) => ({ ...p }));
}

function sanitizeFloorScripts(raw: unknown): { scripts?: FloorScripts } {
	if (!raw || typeof raw !== "object") return {};
	const scripts: FloorScripts = {};
	for (const kind of ["setup", "run", "teardown"] as const) {
		const value = (raw as Record<string, unknown>)[kind];
		if (typeof value === "string" && value.trim() && !value.includes("\0")) scripts[kind] = value.trim().slice(0, 8_000);
	}
	return Object.keys(scripts).length > 0 ? { scripts } : {};
}

function sanitizeSavedPrompts(raw: unknown): SavedPrompt[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: SavedPrompt[] = [];
	for (const item of raw) {
		const p = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
		if (typeof p.id !== "string" || typeof p.name !== "string" || typeof p.text !== "string") continue;
		if (!p.id.trim() || !p.name.trim() || !p.text.trim() || seen.has(p.id)) continue;
		seen.add(p.id);
		out.push({ id: p.id, name: p.name.trim(), text: p.text });
	}
	return out;
}

function sanitizeRoles(raw: unknown, workspaceIds: Set<string>): AgentRole[] {
	if (!Array.isArray(raw)) return [];
	const out: AgentRole[] = [];
	const seen = new Set<string>();
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const r = item as Record<string, unknown>;
		if (typeof r.id !== "string" || !r.id.trim() || seen.has(r.id)) continue;
		if (typeof r.name !== "string" || !r.name.trim()) continue;
		seen.add(r.id);
		const scope = r.scope === "workspace" ? "workspace" : "global";
		if (scope === "workspace") {
			if (typeof r.workspaceId !== "string" || !workspaceIds.has(r.workspaceId)) {
				continue;
			}
		}
		out.push({
			id: r.id.trim(),
			name: r.name.trim(),
			prompt: typeof r.prompt === "string" ? r.prompt : "",
			scope,
			...(scope === "workspace" ? { workspaceId: r.workspaceId as string } : {}),
		});
	}
	return out;
}

function sanitizeSchedule(raw: unknown): RoutineSchedule | null {
	if (!raw || typeof raw !== "object") return null;
	const s = raw as Record<string, unknown>;
	if (s.kind === "every" && typeof s.intervalSeconds === "number" && Number.isFinite(s.intervalSeconds) && s.intervalSeconds >= 10) {
		return { kind: "every", intervalSeconds: Math.round(s.intervalSeconds) };
	}
	if (s.kind === "daily" && typeof s.time === "string" && /^\d{1,2}:\d{2}/.test(s.time.trim())) {
		return { kind: "daily", time: s.time.trim() };
	}
	if (s.kind === "weekly" && Array.isArray(s.days) && typeof s.time === "string" && /^\d{1,2}:\d{2}/.test(s.time.trim())) {
		const days = s.days.filter((d): d is string => typeof d === "string" && d.trim().length > 0);
		if (days.length > 0) return { kind: "weekly", days, time: s.time.trim() };
	}
	if (s.kind === "once" && typeof s.at === "string" && s.at.trim()) {
		return { kind: "once", at: s.at.trim() };
	}
	return null;
}

function sanitizeRoutines(raw: unknown, workspaceIds: Set<string>): Routine[] {
	if (!Array.isArray(raw)) return [];
	const out: Routine[] = [];
	const seen = new Set<string>();
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const r = item as Record<string, unknown>;
		if (typeof r.id !== "string" || !r.id.trim() || seen.has(r.id)) continue;
		if (typeof r.name !== "string" || !r.name.trim()) continue;
		if (typeof r.workspaceId !== "string" || !workspaceIds.has(r.workspaceId)) continue;
		const schedule = sanitizeSchedule(r.schedule);
		if (!schedule) continue;
		seen.add(r.id);
		out.push({
			id: r.id.trim(),
			workspaceId: r.workspaceId,
			name: r.name.trim(),
			command: typeof r.command === "string" ? r.command : "",
			schedule,
			...(typeof r.targetNodeId === "string" && r.targetNodeId.trim() ? { targetNodeId: r.targetNodeId.trim() } : {}),
			...(r.reminder ? { reminder: true } : {}),
			...(typeof r.preRun === "string" && r.preRun.trim() ? { preRun: r.preRun.trim() } : {}),
			skipIfBusy: r.skipIfBusy !== false,
			notify: r.notify !== false,
			enabled: r.enabled !== false,
			runsCount: typeof r.runsCount === "number" && Number.isInteger(r.runsCount) && r.runsCount >= 0 ? r.runsCount : 0,
			...(typeof r.maxRuns === "number" && Number.isInteger(r.maxRuns) && r.maxRuns > 0 ? { maxRuns: r.maxRuns } : {}),
			...(typeof r.until === "string" && r.until.trim() ? { until: r.until.trim() } : {}),
			...(typeof r.lastRunAt === "string" ? { lastRunAt: r.lastRunAt } : {}),
			...(Array.isArray(r.runHistory) ? {
				runHistory: r.runHistory.filter((at): at is string =>
					typeof at === "string" && Number.isFinite(Date.parse(at))).slice(0, 100),
			} : {}),
			...(typeof r.nextFireAt === "string" ? { nextFireAt: r.nextFireAt } : {}),
		});
	}
	return out;
}

function sanitizePartituras(raw: unknown, workspaceIds: Set<string>): Partitura[] {
	if (!Array.isArray(raw)) return [];
	const out: Partitura[] = [];
	const seen = new Set<string>();
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const p = item as Record<string, unknown>;
		if (typeof p.id !== "string" || !p.id.trim() || seen.has(p.id)) continue;
		if (typeof p.name !== "string" || !p.name.trim()) continue;
		if (!Array.isArray(p.nodes)) continue;
		seen.add(p.id);
		const scope = p.scope === "workspace" ? "workspace" : "global";
		if (scope === "workspace") {
			if (typeof p.workspaceId !== "string" || !workspaceIds.has(p.workspaceId)) {
				continue;
			}
		}
		out.push({
			id: p.id.trim(),
			name: p.name.trim(),
			description: typeof p.description === "string" ? p.description : "",
			...(typeof p.icon === "string" && p.icon.trim() ? { icon: p.icon.trim() } : {}),
			...(typeof p.color === "string" && HEX_RE.test(p.color) ? { color: p.color } : {}),
			scope,
			...(scope === "workspace" ? { workspaceId: p.workspaceId as string } : {}),
			nodes: (() => {
				const cleanNodes: Partitura["nodes"] = [];
				for (let nIdx = 0; nIdx < p.nodes.length; nIdx++) {
					const rawNode = p.nodes[nIdx];
					if (!rawNode || typeof rawNode !== "object") continue;
					const rec = rawNode as Record<string, unknown>;
					const templateKey =
						typeof rec.templateKey === "string" && rec.templateKey.trim()
							? rec.templateKey.trim()
							: `node-${nIdx + 1}`;
					const sanitized = sanitizeNode(
						{ ...rec, id: templateKey },
						nIdx,
						"floor-ground",
						new Set(["floor-ground"]),
					);
					if (!sanitized) continue;
					const { id: _id, floorId: _floorId, ...rest } = sanitized;
					cleanNodes.push({ ...rest, templateKey });
				}
				return cleanNodes;
			})(),
			edges: Array.isArray(p.edges)
				? p.edges
						.filter(
							(e): e is { fromKey: string; toKey: string } =>
								Boolean(e && typeof e === "object") &&
								typeof (e as Record<string, unknown>).fromKey === "string" &&
								typeof (e as Record<string, unknown>).toKey === "string",
						)
						.map((e) => ({ fromKey: e.fromKey, toKey: e.toKey }))
				: [],
			createdAt: typeof p.createdAt === "string" ? p.createdAt : new Date().toISOString(),
		});
	}
	return out;
}

export function sanitizeState(raw: unknown, homeDir: string): AppState {
	const fallback = createDefaultState(homeDir);
	if (!raw || typeof raw !== "object") return fallback;
	const data = raw as Record<string, unknown>;

	const spaces: Space[] = Array.isArray(data.spaces)
		? data.spaces
				.filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
				.map((s, idx) => {
					const remote = sanitizeRemoteSpaceConfig(s.remote);
					return {
						id: typeof s.id === "string" && s.id.trim() ? s.id : `space-${idx + 1}`,
						name: typeof s.name === "string" && s.name.trim() ? s.name.trim() : `Espaço ${idx + 1}`,
						...(typeof s.icon === "string" && s.icon.trim() ? { icon: s.icon.trim() } : {}),
						color: typeof s.color === "string" && HEX_RE.test(s.color) ? s.color : "#e879a0",
						...(remote ? { remote } : {}),
					};
				})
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
							typeof w.folderColor === "string" && HEX_RE.test(w.folderColor)
								? w.folderColor
								: "#e879a0",
						activeFloorId,
						floors,
						bands: sanitizeBands(w.bands, floorIds, floors[0]!.id, nodeIds),
						drawings: sanitizeDrawings(w.drawings, floorIds, floors[0]!.id),
						viewport: sanitizeViewport(w.viewport),
						nodes,
						edges: sanitizeEdges(w.edges, nodeIds),
						...sanitizeFloorScripts(w.scripts),
						createdAt: typeof w.createdAt === "string" ? w.createdAt : now,
						updatedAt: typeof w.updatedAt === "string" ? w.updatedAt : now,
					};
				})
		: [];

	const validWorkspaces = workspaces.length > 0 ? workspaces : fallback.workspaces;
	const workspaceIds = new Set(validWorkspaces.map((w) => w.id));
	const activeWorkspaceId =
		typeof data.activeWorkspaceId === "string" && workspaceIds.has(data.activeWorkspaceId)
			? data.activeWorkspaceId
			: validWorkspaces[0]!.id;

	const activeWorkspace = validWorkspaces.find((w) => w.id === activeWorkspaceId)!;
	const activeSpaceId =
		typeof data.activeSpaceId === "string" && spaceIds.has(data.activeSpaceId)
			? data.activeSpaceId
			: activeWorkspace.spaceId;

	const presets = sanitizePresets(data.presets, fallback.presets);
	return {
		schemaVersion: 2,
		...(data.primaryCliId === null ? { primaryCliId: null } :
			typeof data.primaryCliId === "string" && presets.some(p => p.id === data.primaryCliId)
				? { primaryCliId: data.primaryCliId } : {}),
		revision: typeof data.revision === "number" && Number.isInteger(data.revision) && data.revision > 0 ? data.revision : 1,
		activeSpaceId,
		activeWorkspaceId,
		spaces: validSpaces,
		workspaces: validWorkspaces,
		presets,
		roles: sanitizeRoles(data.roles, workspaceIds),
		routines: sanitizeRoutines(data.routines, workspaceIds),
		partituras: sanitizePartituras(data.partituras, workspaceIds),
		savedPrompts: sanitizeSavedPrompts(data.savedPrompts),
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
		let content: string;
		try {
			content = await fs.readFile(this.#filePath, "utf8");
		} catch (err) {
			const code = (err as NodeJS.ErrnoException)?.code;
			if (code === "ENOENT") {
				const fresh = createDefaultState(this.#homeDir);
				await this.save(fresh);
				return fresh;
			}
			// Erros transitórios de E/S (EACCES, EMFILE, EIO) não devem destruir o estado salvo.
			throw err;
		}
		try {
			const parsed: unknown = JSON.parse(content);
			return sanitizeState(parsed, this.#homeDir);
		} catch (err) {
			if (err instanceof SyntaxError) {
				const backupPath = `${this.#filePath}.corrupt.${Date.now()}`;
				await fs.rename(this.#filePath, backupPath).catch(() => {});
				const fresh = createDefaultState(this.#homeDir);
				await this.save(fresh);
				return fresh;
			}
			throw err;
		}
	}

	async save(state: AppState): Promise<AppState> {
		const clean = sanitizeState(state, this.#homeDir);
		await fs.mkdir(path.dirname(this.#filePath), { recursive: true, mode: 0o700 });
		const nonce = crypto.randomBytes(4).toString("hex");
		const tempPath = `${this.#filePath}.tmp.${process.pid}.${Date.now()}.${nonce}`;
		try {
			await fs.writeFile(tempPath, JSON.stringify(clean, null, 2), {
				encoding: "utf8",
				mode: 0o600,
			});
			await fs.rename(tempPath, this.#filePath);
		} catch (err) {
			await fs.unlink(tempPath).catch(() => {});
			throw err;
		}
		return clean;
	}
}
