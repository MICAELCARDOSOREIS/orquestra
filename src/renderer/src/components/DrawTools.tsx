import {
	ArrowUpRight,
	Circle,
	Eraser,
	Highlighter,
	Minus,
	Pencil,
	Plus,
	Redo2,
	Slash,
	Square,
	Undo2,
} from "lucide-react";
import type { CSSProperties } from "react";
import { NoteMenu } from "../features/notes/view/NoteMenu.tsx";

const tools = [
	["Caneta", Pencil],
	["Marca-texto", Highlighter],
	["Seta", ArrowUpRight],
	["Linha", Slash],
	["Retângulo", Square],
	["Elipse", Circle],
	["Borracha", Eraser],
] as const;
export type Tool = typeof tools[number][0];
const colors: ReadonlyArray<readonly [string, string]> = [
	["#000000", "Preto"],
	["#555555", "Cinza escuro"],
	["#999999", "Cinza claro"],
	["#ffffff", "Branco"],
	["#ff3b30", "Vermelho"],
	["#ff9500", "Laranja"],
	["#ffcc00", "Amarelo"],
	["#34c759", "Verde"],
	["#007aff", "Azul"],
	["#5856d6", "Índigo"],
	["#af52de", "Roxo"],
	["#ff2d55", "Rosa"],
];
type Point = { x: number; y: number };

export function shape(tool: Tool, a: Point, b: Point, width: number): Point[] {
	if (tool === "Retângulo") return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
	if (tool === "Elipse") {
		const cx = (a.x + b.x) / 2;
		const cy = (a.y + b.y) / 2;
		const rx = Math.abs(b.x - a.x) / 2;
		const ry = Math.abs(b.y - a.y) / 2;
		if (rx < 1 && ry < 1) return [a, b];
		const steps = 32;
		const pts: Point[] = [];
		for (let i = 0; i <= steps; i++) {
			const theta = (i / steps) * Math.PI * 2;
			pts.push({
				x: Math.round(cx + Math.cos(theta) * rx),
				y: Math.round(cy + Math.sin(theta) * ry),
			});
		}
		return pts;
	}
	if (tool !== "Seta") return [a, b];
	const angle = Math.atan2(b.y - a.y, b.x - a.x);
	const length = Math.min(Math.hypot(b.x - a.x, b.y - a.y) * 0.45, 12 + width * 2);
	const wing = (delta: number) => ({
		x: b.x - length * Math.cos(angle + delta),
		y: b.y - length * Math.sin(angle + delta),
	});
	return [a, b, wing(0.55), b, wing(-0.55)];
}

function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const lenSq = dx * dx + dy * dy;
	if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitTestStroke(
	stroke: { width: number; points: ReadonlyArray<Point> },
	point: Point,
	tolerance: number,
): boolean {
	const threshold = Math.max(tolerance, stroke.width / 2 + 6);
	const pts = stroke.points;
	if (pts.length === 0) return false;
	if (pts.length === 1) {
		return Math.hypot(point.x - pts[0]!.x, point.y - pts[0]!.y) <= threshold;
	}
	for (let i = 0; i < pts.length - 1; i++) {
		if (pointToSegmentDistance(point, pts[i]!, pts[i + 1]!) <= threshold) {
			return true;
		}
	}
	return false;
}

interface Props {
	tool: Tool;
	color: string;
	width: number;
	onTool: (t: Tool) => void;
	onColor: (c: string) => void;
	onWidth: (w: number) => void;
	canUndo?: boolean;
	canRedo?: boolean;
	onUndo?: () => void;
	onRedo?: () => void;
}

export function DrawTools({
	tool,
	color,
	width,
	onTool,
	onColor,
	onWidth,
	canUndo = false,
	canRedo = false,
	onUndo,
	onRedo,
}: Props) {
	return (
		<>
			{tools.map(([name, Icon]) => (
				<button
					key={name}
					type="button"
					title={name}
					aria-label={name}
					className={tool === name ? "icon-btn active" : "icon-btn"}
					aria-pressed={tool === name}
					onClick={() => onTool(name)}
				>
					<Icon size={15} aria-hidden="true" />
				</button>
			))}
			<span className="toolbar-divider" aria-hidden="true" />
			<NoteMenu
				label="Cor do traço"
				icon={
					<span
						style={{
							background: color,
							width: 14,
							height: 14,
							borderRadius: "50%",
							border: "1px solid #ffffff44",
						}}
					/>
				}
			>
				{(close) => (
					<div className="draw-swatches">
						{colors.map(([hex, label]) => {
							const active = color.toLowerCase() === hex.toLowerCase();
							return (
								<button
									type="button"
									key={hex}
									role="menuitemradio"
									title={label}
									aria-label={hex}
									aria-checked={active}
									className={`color-dot-btn ${active ? "active" : ""}`}
									style={{ "--swatch-color": hex } as CSSProperties}
									onClick={() => {
										onColor(hex);
										close();
									}}
								/>
							);
						})}
						<input
							type="color"
							title="Cor personalizada"
							aria-label="Cor personalizada"
							value={color}
							onChange={(e) => onColor(e.target.value)}
						/>
					</div>
				)}
			</NoteMenu>
			<span className="toolbar-divider" aria-hidden="true" />
			<button
				type="button"
				className="icon-btn"
				title="Traço mais fino"
				aria-label="Traço mais fino"
				disabled={width <= 1 || tool === "Borracha"}
				onClick={() => onWidth(width - 1)}
			>
				<Minus size={13} aria-hidden="true" />
			</button>
			<output style={{ fontSize: "var(--ui-label)", minWidth: 32, textAlign: "center" }}>{width} pt</output>
			<button
				type="button"
				className="icon-btn"
				title="Traço mais grosso"
				aria-label="Traço mais grosso"
				disabled={width >= 24 || tool === "Borracha"}
				onClick={() => onWidth(width + 1)}
			>
				<Plus size={13} aria-hidden="true" />
			</button>
			{(onUndo || onRedo) && (
				<>
					<span className="toolbar-divider" aria-hidden="true" />
					{onUndo && (
						<button
							type="button"
							className="icon-btn"
							title="Desfazer traço (Ctrl+Z)"
							aria-label="Desfazer traço"
							disabled={!canUndo}
							onClick={onUndo}
						>
							<Undo2 size={14} aria-hidden="true" />
						</button>
					)}
					{onRedo && (
						<button
							type="button"
							className="icon-btn"
							title="Refazer traço (Ctrl+Shift+Z)"
							aria-label="Refazer traço"
							disabled={!canRedo}
							onClick={onRedo}
						>
							<Redo2 size={14} aria-hidden="true" />
						</button>
					)}
				</>
			)}
		</>
	);
}
