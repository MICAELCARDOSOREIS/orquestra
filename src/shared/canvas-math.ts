/**
 * Matemática pura do canvas espacial infinito, conexões SVG e expansão de @menções.
 */

import type { CanvasNode, NoteNode, Viewport } from "./types.ts";

/** Sem trava de uso: só o ponto em que os cards somem da tela ou o Chromium deixa de desenhá-los bem. */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 5;
export const DEFAULT_NODE_WIDTH = 980;
export const DEFAULT_NODE_HEIGHT = 600;
export const DEFAULT_NOTE_WIDTH = 560;
export const DEFAULT_NOTE_HEIGHT = 420;
export const DEFAULT_PORTAL_WIDTH = 920;
export const DEFAULT_PORTAL_HEIGHT = 600;
export const MIN_NODE_WIDTH = 260;
export const MIN_NODE_HEIGHT = 180;
export const PORTAL_HEADER_HEIGHT = 36;
export const PORTAL_DEVICE_BAR_HEIGHT = 28;
export const PORTAL_STACK_TABS_HEIGHT = 26;
export const PORTAL_MIN_WIDTH = 320;
export const PORTAL_MIN_VIEWPORT_HEIGHT = 240;

export function getPortalChromeHeight(options: {
	hasDeviceBar: boolean;
	hasStackTabs: boolean;
}): number {
	return (
		PORTAL_HEADER_HEIGHT +
		(options.hasDeviceBar ? PORTAL_DEVICE_BAR_HEIGHT : 0) +
		(options.hasStackTabs ? PORTAL_STACK_TABS_HEIGHT : 0)
	);
}

export function clampZoom(zoom: number): number {
	if (!Number.isFinite(zoom)) return 1;
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 1000) / 1000));
}

/** `delta` vale entre 50% e 100%; fora disso é proporcional, para o passo parecer igual de longe e de perto. */
export function stepZoom(zoom: number, delta: number): number {
	return zoom + delta * (zoom < 0.5 ? zoom * 2 : Math.max(1, zoom));
}

export function screenToWorld(
	viewport: Viewport,
	point: { x: number; y: number },
): { x: number; y: number } {
	return {
		x: (point.x - viewport.x) / viewport.zoom,
		y: (point.y - viewport.y) / viewport.zoom,
	};
}

export function worldToScreen(
	viewport: Viewport,
	point: { x: number; y: number },
): { x: number; y: number } {
	return {
		x: point.x * viewport.zoom + viewport.x,
		y: point.y * viewport.zoom + viewport.y,
	};
}

export function zoomAtPoint(
	viewport: Viewport,
	nextZoomRaw: number,
	anchorScreen: { x: number; y: number },
): Viewport {
	const nextZoom = clampZoom(nextZoomRaw);
	const worldBefore = screenToWorld(viewport, anchorScreen);
	return {
		...viewport,
		x: Math.round((anchorScreen.x - worldBefore.x * nextZoom) * 100) / 100,
		y: Math.round((anchorScreen.y - worldBefore.y * nextZoom) * 100) / 100,
		zoom: nextZoom,
	};
}

export function fitNodesInViewport(
	nodes: readonly Pick<CanvasNode, "x" | "y" | "width" | "height">[],
	containerWidth: number,
	containerHeight: number,
	padding = 96,
): Viewport {
	if (nodes.length === 0 || containerWidth <= 0 || containerHeight <= 0) {
		return { x: Math.round(containerWidth / 2), y: Math.round(containerHeight / 2), zoom: 1 };
	}

	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const node of nodes) {
		minX = Math.min(minX, node.x);
		minY = Math.min(minY, node.y);
		maxX = Math.max(maxX, node.x + node.width);
		maxY = Math.max(maxY, node.y + node.height);
	}

	const contentW = Math.max(1, maxX - minX);
	const contentH = Math.max(1, maxY - minY);
	const availW = Math.max(100, containerWidth - padding * 2);
	const availH = Math.max(100, containerHeight - padding * 2);
	const zoom = clampZoom(Math.min(1, availW / contentW, availH / contentH));
	const centerX = minX + contentW / 2;
	const centerY = minY + contentH / 2;

	return {
		x: Math.round(containerWidth / 2 - centerX * zoom),
		y: Math.round(containerHeight / 2 - centerY * zoom),
		zoom,
	};
}

/** Menor área que contém todos os cards. */
export function boundsOf(cards: readonly CardRect[]): CardRect {
	const x = Math.min(...cards.map((card) => card.x));
	const y = Math.min(...cards.map((card) => card.y));
	return {
		x,
		y,
		width: Math.max(1, ...cards.map((card) => card.x + card.width - x)),
		height: Math.max(1, ...cards.map((card) => card.y + card.height - y)),
	};
}

type CardRect = Pick<CanvasNode, "x" | "y" | "width" | "height">;
type StageSize = { width: number; height: number };

// As barras ficam fora da região onde se lê e se manipula o cartão.
export const CANVAS_TOP = 132;
export const CANVAS_BOTTOM = 70;

export function focusCard(card: CardRect, stage: StageSize, requestedZoom = 1): Viewport {
	const width = Math.max(1, stage.width - 40);
	const height = Math.max(1, stage.height - CANVAS_TOP - CANVAS_BOTTOM);
	const zoom = clampZoom(Math.min(requestedZoom, width / card.width, height / card.height));
	return {
		x: Math.round(20 + Math.max(0, (width - card.width * zoom) / 2) - card.x * zoom),
		y: Math.round(CANVAS_TOP + Math.max(0, (height - card.height * zoom) / 2) - card.y * zoom),
		zoom,
	};
}

// Mantém uma parte utilizável de pelo menos um cartão ao navegar por áreas vazias.
export function keepCardsInReach(view: Viewport, cards: readonly CardRect[], stage: StageSize): Viewport {
	if (!cards.length || stage.width < 200 || stage.height < 300) return view;
	let nearest = view;
	let distance = Infinity;
	for (const card of cards) {
		const left = view.x + card.x * view.zoom;
		const top = view.y + card.y * view.zoom;
		const w = Math.min(140, card.width * view.zoom);
		const h = Math.min(80, card.height * view.zoom);
		const dx = Math.max(w - card.width * view.zoom - left, Math.min(0, stage.width - w - left));
		const dy = Math.max(CANVAS_TOP + h - card.height * view.zoom - top,
			Math.min(0, stage.height - CANVAS_BOTTOM - h - top));
		if (!dx && !dy) return view;
		const d = dx * dx + dy * dy;
		if (d < distance) {
			distance = d;
			nearest = { ...view, x: view.x + dx, y: view.y + dy };
		}
	}
	return nearest;
}

// Preserva a posição exata quando livre. Ao colidir, procura o lado mais próximo.
export function clearCardPosition(card: CardRect, others: readonly CardRect[]) {
	const {x,y,width,height} = card;
	const gap = 16;
	const free = (pos: {x:number; y:number}) => others.every(n =>
		pos.x + width + gap <= n.x || pos.x >= n.x + n.width + gap ||
		pos.y + height + gap <= n.y || pos.y >= n.y + n.height + gap);
	if (free(card)) return {x,y};
	const candidates = others.flatMap(n => [
		{x:n.x + n.width + gap, y}, {x:n.x - width - gap, y},
		{x, y:n.y + n.height + gap}, {x, y:n.y - height - gap},
	]);
	const distance = (p: {x:number; y:number}) => Math.abs(p.x-x) + Math.abs(p.y-y);
	return candidates.sort((a,b) => distance(a)-distance(b)).find(free)!;
}

export function findFreePosition(
	nodes: readonly Pick<CanvasNode, "x" | "y" | "width" | "height">[],
	width: number,
	height: number,
	viewport: Viewport,
	containerWidth: number,
	containerHeight: number,
): { x: number; y: number } {
	const center = screenToWorld(viewport, {
		x: containerWidth / 2,
		y: containerHeight / 2,
	});
	const x = Math.round(center.x - width / 2);
	const y = Math.round(center.y - height / 2);

	const gap = 32;
	const available = (px: number, py: number) => nodes.every(n =>
		px + width + gap <= n.x || px >= n.x + n.width + gap ||
		py + height + gap <= n.y || py >= n.y + n.height + gap
	);
	if (available(x, y)) return { x, y };

	// Procura primeiro perto do centro e mantém os cabeçalhos acessíveis.
	const options = nodes.flatMap(n => [
		{ x: Math.ceil(n.x + n.width + gap), y },
		{ x: Math.floor(n.x - width - gap), y },
		{ x, y: Math.ceil(n.y + n.height + gap) },
		{ x, y: Math.floor(n.y - height - gap) },
	]);
	const distance = (point: { x: number; y: number }) =>
		Math.abs(point.x - x) / (width + gap) + Math.abs(point.y - y) / (height + gap);
	options.sort((a,b) => distance(a) - distance(b));
	// A posição à direita do último card sempre está livre.
	return options.find(pos => available(pos.x, pos.y))!;
}

/**
 * Calcula o caminho cúbico SVG (cabo/rope) ligando as bordas mais próximas de dois cards.
 */
export function computeEdgePath(
	from: Pick<CanvasNode, "x" | "y" | "width" | "height">,
	to: Pick<CanvasNode, "x" | "y" | "width" | "height">,
): { d: string; x1: number; y1: number; x2: number; y2: number } {
	const fx = from.x + from.width / 2;
	const fy = from.y + from.height / 2;
	const tx = to.x + to.width / 2;
	const ty = to.y + to.height / 2;

	let x1 = fx;
	let y1 = fy;
	let x2 = tx;
	let y2 = ty;

	if (Math.abs(tx - fx) >= Math.abs(ty - fy)) {
		x1 = tx >= fx ? from.x + from.width : from.x;
		x2 = tx >= fx ? to.x : to.x + to.width;
		const dx = Math.max(60, Math.abs(x2 - x1) * 0.45);
		const c1x = tx >= fx ? x1 + dx : x1 - dx;
		const c2x = tx >= fx ? x2 - dx : x2 + dx;
		return {
			d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
			x1,
			y1,
			x2,
			y2,
		};
	}

	y1 = ty >= fy ? from.y + from.height : from.y;
	y2 = ty >= fy ? to.y : to.y + to.height;
	const dy = Math.max(60, Math.abs(y2 - y1) * 0.45);
	const c1y = ty >= fy ? y1 + dy : y1 - dy;
	const c2y = ty >= fy ? y2 - dy : y2 + dy;
	return {
		d: `M ${x1} ${y1} C ${x1} ${c1y}, ${x2} ${c2y}, ${x2} ${y2}`,
		x1,
		y1,
		x2,
		y2,
	};
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Expande referências `@NomeDaNota` no texto do composer usando notas conectadas/do workspace,
 * exigindo fronteira de palavra para evitar falsos positivos (ex.: `@Plano` em `@PlanoB` ou `a@plano.com`).
 */
export function expandNoteMentions(text: string, notes: readonly NoteNode[]): string {
	if (!text.includes("@") || notes.length === 0) return text;
	const attached: NoteNode[] = [];
	for (const note of notes) {
		const name = note.name.trim();
		if (!name || !note.content.trim()) continue;
		const pattern = new RegExp(
			`(?<![\\p{L}\\p{N}_-])@${escapeRegExp(name)}(?![\\p{L}\\p{N}_-])`,
			"iu",
		);
		if (pattern.test(text)) {
			attached.push(note);
		}
	}
	if (attached.length === 0) return text;
	const blocks = attached.map((n) => `[Nota: ${n.name}]\n${n.content.trim()}`).join("\n\n");
	return `${text}\n\n${blocks}`;
}
