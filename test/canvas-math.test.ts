import assert from "node:assert/strict";
import test from "node:test";
import {
	boundsOf,
	clampZoom,
	clearCardPosition, focusCard, keepCardsInReach,
	computeEdgePath,
	expandNoteMentions,
	findFreePosition,
	fitNodesInViewport,
	getPortalChromeHeight,
	MAX_ZOOM,
	MIN_ZOOM,
	PORTAL_DEVICE_BAR_HEIGHT,
	PORTAL_HEADER_HEIGHT,
	PORTAL_STACK_TABS_HEIGHT,
	screenToWorld,
	stepZoom,
	worldToScreen,
	zoomAtPoint,
} from "../src/shared/canvas-math.ts";

test("clampZoom respeita limites mínimo e máximo e trata NaN", () => {
	assert.equal(clampZoom(0.05), 0.05);
	assert.equal(clampZoom(3), 3);
	assert.equal(clampZoom(-1), MIN_ZOOM);
	assert.equal(clampZoom(500), MAX_ZOOM);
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

	// Fronteira de palavra: não casa prefixo nem email
	const notes = [
		{
			id: "note-1",
			kind: "note" as const,
			name: "Plano",
			content: "Segredo",
			locked: false,
			x: 0,
			y: 0,
			width: 300,
			height: 200,
			zIndex: 1,
			accent: "#facc15",
		},
	];
	assert.equal(expandNoteMentions("Veja @PlanoB e contato@plano.com", notes), "Veja @PlanoB e contato@plano.com");
	assert.ok(expandNoteMentions("Veja (@Plano)!", notes).includes("[Nota: Plano]"));
});

test("getPortalChromeHeight calcula chrome exato com header, device bar e stack tabs", () => {
	assert.equal(getPortalChromeHeight({ hasDeviceBar: false, hasStackTabs: false }), PORTAL_HEADER_HEIGHT);
	assert.equal(
		getPortalChromeHeight({ hasDeviceBar: true, hasStackTabs: false }),
		PORTAL_HEADER_HEIGHT + PORTAL_DEVICE_BAR_HEIGHT,
	);
	assert.equal(
		getPortalChromeHeight({ hasDeviceBar: false, hasStackTabs: true }),
		PORTAL_HEADER_HEIGHT + PORTAL_STACK_TABS_HEIGHT,
	);
	assert.equal(
		getPortalChromeHeight({ hasDeviceBar: true, hasStackTabs: true }),
		PORTAL_HEADER_HEIGHT + PORTAL_DEVICE_BAR_HEIGHT + PORTAL_STACK_TABS_HEIGHT,
	);
});

test("um card maior não cobre o cabeçalho de um card menor ao nascer no mesmo centro", () => {
	const nodes = [{x: 0, y: 0, width: 660, height: 480}];
	const vp = {x: 50, y: 110, zoom: 1};
	for (const [width, height] of [[980,600], [390,908], [320,300]] as const) {
		const pos = findFreePosition(nodes, width, height, vp, 760, 700);
		for (const n of nodes) {
			assert.ok(pos.x >= n.x+n.width || pos.x+width <= n.x || pos.y >= n.y+n.height || pos.y+height <= n.y);
		}
		nodes.push({...pos,width,height});
	}
});

test("zoom de leitura e foco mantêm acessível o cabeçalho de cartões grandes", () => {
	const card = {x:1200,y:-900,width:1700,height:950};
	const stage = {width:900,height:620};
	const vp = focusCard(card,stage);
	assert.equal(vp.zoom,0.44);
	const corner = worldToScreen(vp,card);
	assert.ok(corner.x >= 20 && corner.x + card.width * vp.zoom <= 880);
	assert.ok(corner.y === 132 && corner.y + card.height * vp.zoom <= 550.5);
	assert.equal(keepCardsInReach(vp,[card],stage),vp);
	const lost = keepCardsInReach({...vp,x:8000,y:-6000},[card],stage);
	const point = worldToScreen(lost,card);
	assert.ok(point.x <= 760 && point.y + card.height * lost.zoom >= 212);
});

test("o passo do zoom sai de 100% até os extremos e nunca trava no meio", () => {
	for (const delta of [-0.1, 0.1]) {
		let zoom = 1;
		let steps = 0;
		for (let next = clampZoom(stepZoom(zoom, delta)); next !== zoom; next = clampZoom(stepZoom(zoom, delta))) {
			zoom = next;
			assert.ok(++steps < 60, `parou em ${zoom}`);
		}
		assert.equal(zoom, delta < 0 ? MIN_ZOOM : MAX_ZOOM);
	}
	assert.equal(clampZoom(stepZoom(0.7, -0.1)), 0.6);
});

test("a visão de todos os cards cabe entre as barras, mesmo com cards muito distantes", () => {
	const cards = [{x:-9000,y:-4000,width:980,height:600},{x:8000,y:5000,width:560,height:420}];
	const stage = {width:1200,height:800};
	const vp = focusCard(boundsOf(cards),stage);
	assert.ok(vp.zoom < 0.1);
	for (const card of cards) {
		const at = worldToScreen(vp,card);
		assert.ok(at.x >= 19 && at.x + card.width * vp.zoom <= 1181);
		assert.ok(at.y >= 131 && at.y + card.height * vp.zoom <= 731);
	}
});

test("encaixe preserva posições livres e resolve colisões pelos quatro lados", () => {
	const card = {x:0,y:0,width:300,height:200};
	for (const [x,y,dx,dy] of [[290,0,316,0],[-290,0,-316,0],[0,185,0,216],[0,-185,0,-216]] as const) {
		assert.deepEqual(clearCardPosition({...card,x,y},[card]),{x:dx,y:dy});
	}
	assert.deepEqual(clearCardPosition({...card,x:429,y:32},[card]),{x:429,y:32});
});
