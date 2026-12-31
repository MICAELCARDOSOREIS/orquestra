import {
	Accessibility,
	Bell,
	Bot,
	Boxes,
	Code2,
	Cpu,
	Database,
	GitBranch,
	Info,
	Keyboard,
	LayoutGrid,
	Network,
	RotateCw,
	Settings2,
	Sparkles,
	Terminal as TerminalIcon,
	Zap,
} from "lucide-react";
import { screenToWorld } from "../../../../shared/canvas-math.ts";
import type {
	Band,
	CanvasNode,
	DrawingStroke,
	TerminalPreset,
	Viewport,
} from "../../../../shared/types.ts";
import type { BoxRect, ExtendedDrawingStroke, MinimapBounds } from "./canvas-types.ts";

export const SETTINGS_CATEGORIES = [
	["Sistema", Settings2, "iniciar sair bandeja sessão"],
	["Acessibilidade", Accessibility, "contraste reduzir movimento animações botão tamanho"],
	["Canvas", LayoutGrid, "grade câmera foco zoom minimapa mensagem"],
	["Notificações", Bell, "avisos alertas"],
	["Atalhos", Keyboard, "teclado comandos"],
	["Terminal", TerminalIcon, "fonte cursor"],
	["Agentes", Bot, "skills presets prompts contas codex opencode integração central"],
	["Ambientes", Boxes, "tmux docker podman"],
	["Git", GitBranch, "github gitlab provedores"],
	["Dispositivos", Network, "ssh rede"],
	["Dados", Database, "backup armazenamento restaurar"],
	["CLI", Code2, "socket comandos"],
	["Atualizações", RotateCw, "versões"],
	["Sobre", Info, "versão electron"],
] as const;

export const searchable = (text: string) =>
	text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

export const DRAW_COLORS = ["#38bdf8", "#facc15", "#f472b6", "#34d399", "#f97316", "#fafafa"];

export const FLOOR_STATUS_DOT: Record<string, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

export function getStrokeOpacity(stroke: DrawingStroke): number {
	const op = (stroke as ExtendedDrawingStroke).opacity;
	if (typeof op === "number" && Number.isFinite(op)) return op;
	return stroke.id.startsWith("draw-hl-") ? 0.38 : 1;
}

export const strokeToPath = (pts: ReadonlyArray<{ x: number; y: number }>) =>
	pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

export function renderPresetIcon(preset: TerminalPreset) {
	const id = preset.id.toLowerCase();
	if (id.includes("antigravity")) return <Sparkles size={13} style={{ color: preset.accent }} />;
	if (id.includes("claude")) return <Bot size={13} style={{ color: preset.accent }} />;
	if (id.includes("codex")) return <Cpu size={13} style={{ color: preset.accent }} />;
	if (id.includes("opencode")) return <Code2 size={13} style={{ color: preset.accent }} />;
	if (id === "shell") return <TerminalIcon size={13} style={{ color: preset.accent }} />;
	return <Zap size={13} style={{ color: preset.accent }} />;
}

const SNAP_GRID = 16;
const SNAP_THRESHOLD = 10;

export function snapNodePatch(
	movingId: string,
	patch: Partial<CanvasNode>,
	allNodes: readonly CanvasNode[],
): Partial<CanvasNode> {
	if (patch.x === undefined && patch.y === undefined) return patch;
	let nextX = patch.x !== undefined ? Math.round(patch.x / SNAP_GRID) * SNAP_GRID : undefined;
	let nextY = patch.y !== undefined ? Math.round(patch.y / SNAP_GRID) * SNAP_GRID : undefined;
	for (const other of allNodes) {
		if (other.id === movingId) continue;
		if (nextX !== undefined) {
			if (Math.abs(patch.x! - other.x) <= SNAP_THRESHOLD) nextX = other.x;
			else if (Math.abs(patch.x! - (other.x + other.width + 24)) <= SNAP_THRESHOLD) {
				nextX = other.x + other.width + 24;
			}
		}
		if (nextY !== undefined) {
			if (Math.abs(patch.y! - other.y) <= SNAP_THRESHOLD) nextY = other.y;
			else if (Math.abs(patch.y! - (other.y + other.height + 24)) <= SNAP_THRESHOLD) {
				nextY = other.y + other.height + 24;
			}
		}
	}
	return {
		...patch,
		...(nextX !== undefined ? { x: nextX } : {}),
		...(nextY !== undefined ? { y: nextY } : {}),
	};
}

export function computeBandRect(band: Band, visibleNodes: readonly CanvasNode[]): BoxRect | null {
	const members = visibleNodes.filter((n) => band.memberIds.includes(n.id));
	if (members.length === 0) return null;
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const m of members) {
		minX = Math.min(minX, m.x);
		minY = Math.min(minY, m.y);
		maxX = Math.max(maxX, m.x + m.width);
		maxY = Math.max(maxY, m.y + m.height);
	}
	const pad = 26;
	return {
		x: minX - pad,
		y: minY - pad - 10,
		width: maxX - minX + pad * 2,
		height: maxY - minY + pad * 2 + 10,
	};
}

export function computeMinimapBounds(
	viewport: Viewport,
	stageSize: { width: number; height: number },
	visibleNodes: readonly CanvasNode[],
): MinimapBounds {
	const topLeft = screenToWorld(viewport, { x: 0, y: 0 });
	const botRight = screenToWorld(viewport, { x: stageSize.width, y: stageSize.height });
	let minX = topLeft.x;
	let minY = topLeft.y;
	let maxX = botRight.x;
	let maxY = botRight.y;
	for (const n of visibleNodes) {
		minX = Math.min(minX, n.x);
		minY = Math.min(minY, n.y);
		maxX = Math.max(maxX, n.x + n.width);
		maxY = Math.max(maxY, n.y + n.height);
	}
	const pad = 200;
	minX -= pad;
	minY -= pad;
	maxX += pad;
	maxY += pad;
	return {
		minX,
		minY,
		width: Math.max(1, maxX - minX),
		height: Math.max(1, maxY - minY),
		viewLeft: topLeft.x,
		viewTop: topLeft.y,
		viewW: botRight.x - topLeft.x,
		viewH: botRight.y - topLeft.y,
	};
}
