import { CANVAS_BOTTOM, CANVAS_TOP, clearCardPosition } from "./canvas-math.ts";
import type { CanvasNode, TerminalBounds, Viewport } from "./types.ts";

export type Layout = Map<string, TerminalBounds>;
export type Edge = "left" | "right" | "top" | "bottom";
export type Direction = "left" | "right" | "up" | "down";
export type Stage = {width:number; height:number};

export function snapshot(cards: readonly CanvasNode[]): Layout {
	return new Map(cards.map(({id,x,y,width,height}) => [id,{x,y,width,height}]));
}

export function tile(cards: readonly CanvasNode[], stage: Stage, view: Viewport, gap = 24): Layout {
	const fixed = cards.filter(c => c.positionLocked);
	const movable = cards.filter(c => !c.positionLocked);
	const slots: TerminalBounds[] = [...fixed];
	const result: Layout = new Map();
	const cols = Math.max(1, Math.min(Math.ceil(Math.sqrt(movable.length)), Math.floor((stage.width-16) / (400 * view.zoom))));
	const width = Math.max(360,Math.floor(((stage.width-32)/view.zoom - gap*(cols-1))/cols));
	const rows = Math.max(1, Math.ceil(movable.length/cols));
	const height = Math.max(260,Math.floor(((stage.height-CANVAS_TOP-CANVAS_BOTTOM)/view.zoom-gap*(rows-1))/rows));
	let rowY = Math.round((CANVAS_TOP-view.y)/view.zoom);
	let rowHeight = 0;
	movable.forEach((card,index) => {
		if (index && index % cols === 0) { rowY += rowHeight + gap; rowHeight = 0; }
		const box = {
			x:Math.round((16-view.x)/view.zoom) + (index % cols)*(width+gap),
			y:rowY, width:card.kind === "portal" ? card.width : width,
			height:card.kind === "portal" ? card.height : height,
		};
		const placed = {...box,...clearCardPosition(box,slots)};
		rowHeight = Math.max(rowHeight,placed.height);
		result.set(card.id,placed);
		slots.push(placed);
	});
	return result;
}

function arrangeInFixedColumns(
	cards: readonly CanvasNode[],
	stage: Stage,
	view: Viewport,
	cols: number,
	gap: number,
): Layout {
	const fixed = cards.filter(c => c.positionLocked);
	const movable = cards.filter(c => !c.positionLocked);
	const result: Layout = new Map();
	if (!movable.length) return result;
	const slots: TerminalBounds[] = [...fixed];
	const safeCols = Math.max(1, Math.min(cols, movable.length));
	const rows = Math.max(1, Math.ceil(movable.length / safeCols));
	const width = Math.max(360, Math.floor(((stage.width - 32) / view.zoom - gap * (safeCols - 1)) / safeCols));
	const height = Math.max(260, Math.floor(((stage.height - CANVAS_TOP - CANVAS_BOTTOM) / view.zoom - gap * (rows - 1)) / rows));
	const startX = Math.round((16 - view.x) / view.zoom);
	let rowY = Math.round((CANVAS_TOP - view.y) / view.zoom);
	let rowHeight = 0;
	movable.forEach((card, index) => {
		if (index && index % safeCols === 0) {
			rowY += rowHeight + gap;
			rowHeight = 0;
		}
		const box = {
			x: startX + (index % safeCols) * (width + gap),
			y: rowY,
			width: card.kind === "portal" ? card.width : width,
			height: card.kind === "portal" ? card.height : height,
		};
		const placed = { ...box, ...clearCardPosition(box, slots) };
		rowHeight = Math.max(rowHeight, placed.height);
		result.set(card.id, placed);
		slots.push(placed);
	});
	return result;
}

export function arrangeColumns(cards: readonly CanvasNode[], stage: Stage, view: Viewport, gap = 28): Layout {
	const movableCount = cards.filter(c => !c.positionLocked).length;
	return arrangeInFixedColumns(cards, stage, view, Math.max(1, movableCount), gap);
}

export function arrangeTwoByTwo(cards: readonly CanvasNode[], stage: Stage, view: Viewport, gap = 28): Layout {
	return arrangeInFixedColumns(cards, stage, view, 2, gap);
}

export function splitBox(edge:Edge, stage:Stage, view:Viewport): TerminalBounds {
	const horizontal = edge==="left" || edge==="right";
	const width = (stage.width-32)/view.zoom;
	const height = (stage.height-CANVAS_TOP-CANVAS_BOTTOM)/view.zoom;
	const w = horizontal ? (width-20)/2 : width;
	const h = horizontal ? height : (height-20)/2;
	return {
		x:Math.round((16-view.x)/view.zoom + (edge==="right" ? w+20 : 0)),
		y:Math.round((CANVAS_TOP-view.y)/view.zoom + (edge==="bottom" ? h+20 : 0)),
		width:Math.floor(w),height:Math.floor(h)
	};
}

export function neighborCard<T extends Pick<CanvasNode, "id" | "x" | "y" | "width" | "height">>(
	current: T,
	cards: readonly T[],
	direction: Direction,
): T | null {
	const others = cards.filter(c => c.id !== current.id);
	if (!others.length) return null;
	const cx = current.x + current.width / 2;
	const cy = current.y + current.height / 2;
	const horizontal = direction === "left" || direction === "right";
	const sign = direction === "right" || direction === "down" ? 1 : -1;

	let best: T | null = null;
	let bestScore = Infinity;
	for (const card of others) {
		const nx = card.x + card.width / 2;
		const ny = card.y + card.height / 2;
		const primary = (horizontal ? nx - cx : ny - cy) * sign;
		if (primary <= 1) continue;
		const secondary = Math.abs(horizontal ? ny - cy : nx - cx);
		const score = primary + secondary * 2.5;
		if (score < bestScore) {
			bestScore = score;
			best = card;
		}
	}
	if (best) return best;

	const ordered = [...cards].sort((a, b) =>
		horizontal ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y,
	);
	const index = ordered.findIndex(c => c.id === current.id);
	if (index < 0) return others[0]!;
	return ordered[(index + sign + ordered.length) % ordered.length] ?? null;
}
