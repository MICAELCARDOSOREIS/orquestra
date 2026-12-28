import assert from "node:assert/strict";
import test from "node:test";
import {
	clampZoom,
	computeEdgePath,
	expandNoteMentions,
	findFreePosition,
	fitNodesInViewport,
	MAX_ZOOM,
	MIN_ZOOM,
	screenToWorld,
	worldToScreen,
	zoomAtPoint,
} from "../src/shared/canvas-math.ts";

test("clampZoom respeita limites mínimo e máximo e trata NaN", () => {
	assert.equal(clampZoom(0.05), MIN_ZOOM);
	assert.equal(clampZoom(5), MAX_ZOOM);
	assert.equal(clampZoom(Number.NaN), 1);
	assert.equal(clampZoom(1.25), 1.25);
});

test("screenToWorld e worldToScreen são inversos exatos", () => {
	const vp = { x: 240, y: -120, zoom: 1.5 };
	const world = screenToWorld(vp, { x: 540, y: 180 });
	assert.deepEqual(world, { x: 200, y: 200 });
	assert.deepEqual(worldToScreen(vp, world), { x: 540, y: 180 });
});

test("zoomAtPoint mantém fixo o ponto sob o cursor", () => {
	const vp = { x: 100, y: 80, zoom: 1 };
	const anchor = { x: 400, y: 300 };
	const worldBefore = screenToWorld(vp, anchor);
	const zoomed = zoomAtPoint(vp, 1.5, anchor);
	const worldAfter = screenToWorld(zoomed, anchor);
	assert.ok(Math.abs(worldBefore.x - worldAfter.x) < 0.01);
	assert.ok(Math.abs(worldBefore.y - worldAfter.y) < 0.01);
});

test("fitNodesInViewport enquadra múltiplos cards sem estourar limites", () => {
	const vp = fitNodesInViewport(
		[
			{ x: 0, y: 0, width: 680, height: 440 },
			{ x: 740, y: 0, width: 680, height: 440 },
		],
		1200,
		800,
		80,
	);
	assert.ok(vp.zoom > MIN_ZOOM && vp.zoom <= 1);
	const leftEdge = worldToScreen(vp, { x: 0, y: 0 }).x;
	const rightEdge = worldToScreen(vp, { x: 1420, y: 0 }).x;
	assert.ok(leftEdge >= 79);
	assert.ok(rightEdge <= 1121);
});

test("findFreePosition evita empilhar novo terminal exatamente sobre existente", () => {
	const vp = { x: 600, y: 400, zoom: 1 };
	const pos1 = findFreePosition([], 680, 440, vp, 1200, 800);
	const pos2 = findFreePosition(
		[{ x: pos1.x, y: pos1.y, width: 680, height: 440 }],
		680,
		440,
		vp,
		1200,
		800,
	);
	assert.notDeepEqual(pos1, pos2);
	assert.ok(pos2.x >= pos1.x + 680);
});

test("computeEdgePath liga as bordas mais próximas em curva bezier", () => {
	const edge = computeEdgePath(
		{ x: 0, y: 0, width: 400, height: 300 },
		{ x: 600, y: 0, width: 400, height: 300 },
	);
	assert.equal(edge.x1, 400);
	assert.equal(edge.x2, 600);
	assert.ok(edge.d.startsWith("M 400 150 C "));
});

test("expandNoteMentions anexa conteúdo das notas citadas com @", () => {
	const expanded = expandNoteMentions("Revise @Plano por favor", [
		{
			id: "note-1",
			kind: "note",
			name: "Plano",
			content: "Fazer Fatia 2",
			locked: false,
			x: 0,
			y: 0,
			width: 300,
			height: 200,
			zIndex: 1,
			accent: "#facc15",
		},
	]);
	assert.ok(expanded.includes("[Nota: Plano]"));
	assert.ok(expanded.includes("Fazer Fatia 2"));
});
