/**
 * Matemática pura do canvas espacial infinito.
 *
 * Mantida sem dependências de DOM/React para validação determinística via TDD.
 */

import type { TerminalNode, Viewport } from "./types.ts";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.0;
export const DEFAULT_NODE_WIDTH = 680;
export const DEFAULT_NODE_HEIGHT = 440;
export const MIN_NODE_WIDTH = 360;
export const MIN_NODE_HEIGHT = 240;

export function clampZoom(zoom: number): number {
	if (!Number.isFinite(zoom)) return 1;
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 1000) / 1000));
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

/**
 * Aplica zoom mantendo fixo o ponto do mundo que está sob `anchorScreen`.
 */
export function zoomAtPoint(
	viewport: Viewport,
	nextZoomRaw: number,
	anchorScreen: { x: number; y: number },
): Viewport {
	const nextZoom = clampZoom(nextZoomRaw);
	const worldBefore = screenToWorld(viewport, anchorScreen);
	return {
		x: Math.round((anchorScreen.x - worldBefore.x * nextZoom) * 100) / 100,
		y: Math.round((anchorScreen.y - worldBefore.y * nextZoom) * 100) / 100,
		zoom: nextZoom,
	};
}

/**
 * Calcula um viewport centralizado que enquadra todos os cards na área visível.
 */
export function fitNodesInViewport(
	nodes: readonly Pick<TerminalNode, "x" | "y" | "width" | "height">[],
	containerWidth: number,
	containerHeight: number,
	padding = 80,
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

/**
 * Escolhe uma posição livre no mundo para um novo terminal sem empilhar exatamente
 * sobre cards existentes.
 */
export function findFreePosition(
	nodes: readonly Pick<TerminalNode, "x" | "y" | "width" | "height">[],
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
	let x = Math.round(center.x - width / 2);
	let y = Math.round(center.y - height / 2);

	const overlapsOrigin = (cx: number, cy: number): boolean =>
		nodes.some((n) => Math.abs(n.x - cx) < 36 && Math.abs(n.y - cy) < 36);

	if (nodes.length > 0 && overlapsOrigin(x, y)) {
		// Tenta colocar ao lado direito do card mais à direita se couber; caso contrário escalona.
		const rightmost = nodes.reduce((acc, n) => (n.x + n.width > acc.x + acc.width ? n : acc), nodes[0]!);
		const besideX = Math.round(rightmost.x + rightmost.width + 44);
		const besideY = Math.round(rightmost.y);
		if (!overlapsOrigin(besideX, besideY)) {
			return { x: besideX, y: besideY };
		}
		for (let step = 1; step <= 12; step++) {
			const tx = x + step * 48;
			const ty = y + step * 36;
			if (!overlapsOrigin(tx, ty)) return { x: tx, y: ty };
		}
	}

	return { x, y };
}
