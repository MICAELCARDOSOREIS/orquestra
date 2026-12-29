import assert from "node:assert/strict";
import test from "node:test";
import type { AppState, Partitura } from "../../../../../shared/types.ts";
import { exportLayouts, importLayouts, MAX_LAYOUT_BYTES } from "../model/layout-file.ts";
import { PartituraUseCases } from "../usecase/PartituraUseCases.ts";

const cases = new PartituraUseCases();
const layout: Partitura = {
	id: "old", name: "Análise", description: "Primeira equipe", createdAt: "", scope: "global",
	nodes: (["terminal", "note", "files", "text", "portal"] as const).map((kind, i) => ({
		kind, templateKey: "n-" + i, name: "Card " + i,
		x: i * 440, y: 80, width: 400, height: 380, accent: "#9933ff", zIndex: i + 1,
		command: "segredo", lastSessionId: "segredo", cwd: "segredo", roleId: "segredo",
		url: "segredo", text: "segredo", content: "segredo", linkedFilePath: "segredo",
	})),
	edges: [{ fromKey: "n-0", toKey: "n-1" }],
};
const original = {
	workspaces: [{ id: "local", activeFloorId: "térreo", nodes: [], edges: [], bands: [] }],
	partituras: [],
} as unknown as AppState;

test("exporta apenas dados visuais e conserva conexões", () => {
	const text = exportLayouts([layout]);
	assert.doesNotMatch(text, /segredo|linkedFilePath|lastSessionId|command|roleId|url|workspaceId/);
	const [copy] = importLayouts(text);
	assert.deepEqual(copy?.edges, layout.edges);
	assert.deepEqual(copy?.nodes.map((n) => [n.kind, n.x, n.width]), layout.nodes.map((n) => [n.kind, n.x, n.width]));
});

test("importação é local, não altera o canvas e resolve nomes repetidos", () => {
	const imported = cases.importLayouts(original, "local", exportLayouts([layout, layout]));
	assert.equal(imported.workspaces, original.workspaces);
	assert.equal(original.partituras.length, 0);
	assert.deepEqual(imported.partituras.map((p) => p.name), ["Análise", "Análise (2)"]);
	assert.equal(new Set(imported.partituras.map((p) => p.id)).size, 2);
	assert.ok(imported.partituras.every((p) => p.scope === "workspace" && p.workspaceId === "local"));
	assert.throws(() => cases.importLayouts(original, "inexistente", exportLayouts([layout])));
});

test("descarta propriedades ativas mesmo em JSON alterado e ao aplicar no canvas", () => {
	const file = JSON.parse(exportLayouts([layout]));
	for (const n of file.layouts[0].nodes) {
		Object.assign(n, { command: "segredo", preset: "segredo", account: "segredo", roleId: "segredo",
			simulatorId: "segredo", linkedFilePath: "segredo", proxy: "segredo", url: "segredo",
			content: "segredo", selectedFile: "segredo", rootDir: "segredo", lastSessionId: "segredo" });
	}
	const imported = cases.importLayouts(original, "local", JSON.stringify(file));
	const result = cases.applyToWorkspace(imported, "local", imported.partituras[0]!.id);
	assert.doesNotMatch(JSON.stringify(result), /segredo/);
	const terminal = result.addedNodes.find((n) => n.kind === "terminal");
	assert.equal(terminal?.command, "");
	assert.equal(terminal?.preset, "shell");
	const portal = result.addedNodes.find((n) => n.kind === "portal");
	assert.equal(portal?.unloaded, true);
	assert.equal(portal?.url, "about:blank");
	assert.equal(result.addedEdges[0]?.fromId, terminal?.id);
});

test("recusa versões, arquivos grandes, estruturas inválidas e chaves repetidas sem importar parcialmente", () => {
	for (const malformed of ["{", "null", "x".repeat(MAX_LAYOUT_BYTES + 1), '{"version":2}'])
		assert.throws(() => importLayouts(malformed));
	const file = JSON.parse(exportLayouts([layout]));
	const l = file.layouts[0], n = l.nodes[0];
	for (const invalid of [
		{ ...l, nodes: [] }, { ...l, nodes: [n, n] }, { ...l, nodes: Array(129).fill(n) },
		{ ...l, edges: [{ fromKey: "n-0", toKey: "fantasma" }] },
		...[{ x: null }, { width: -1 }, { height: 2e7 }, { kind: "inválido" }, { accent: "url(exemplo)" }]
			.map((patch) => ({ ...l, nodes: [{ ...n, ...patch }, ...l.nodes.slice(1)] })),
	]) {
		const unsafe = JSON.stringify({ ...file, layouts: [l, invalid] });
		assert.throws(() => cases.importLayouts(original, "local", unsafe));
		assert.equal(original.partituras.length, 0);
	}
});
