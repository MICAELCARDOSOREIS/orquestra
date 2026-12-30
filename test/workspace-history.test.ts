import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkspaceHistory } from "../src/renderer/src/features/workspaces/model/workspace-history.ts";
import type { AppState, CanvasNode, Workspace } from "../src/shared/types.ts";

const note = (id: string, x = 0, content = "a"): CanvasNode => ({
	id, kind: "note", name: id, x, y: 0, width: 100, height: 100, zIndex: 1, accent: "#fff",
	content, locked: false, floorId: "f",
});
const terminal = (id: string): CanvasNode => ({
	id, kind: "terminal", name: id, x: 0, y: 0, width: 100, height: 100, zIndex: 1, accent: "#fff",
	preset: "shell", command: "", floorId: "f",
});
const make = (nodes: CanvasNode[], extra: Partial<Workspace> = {}): AppState =>
	({
		activeWorkspaceId: "w",
		workspaces: [{ id: "w", activeFloorId: "f", nodes, edges: [], bands: [], drawings: [], ...extra }],
	}) as unknown as AppState;
const nodes = (state: AppState) => state.workspaces[0]!.nodes;

describe("desfazer do canvas", () => {
	it("junta um arraste em um passo e volta à origem", () => {
		const h = new WorkspaceHistory();
		const [a, b, c] = [make([note("n", 0)]), make([note("n", 10)]), make([note("n", 20)])];
		h.record(a, b, 1);
		h.record(b, c, 1);
		const undone = h.travel(c, false)!(c);
		assert.equal(nodes(undone)[0]!.x, 0);
		assert.equal(h.can(undone, false), false);
		assert.equal(nodes(h.travel(undone, true)!(undone))[0]!.x, 20);
	});

	it("separa edições de texto por pausa", () => {
		const h = new WorkspaceHistory();
		const s = ["a", "ab", "abc", "abcd"].map((text) => make([note("n", 0, text)]));
		h.record(s[0]!, s[1]!, null, 1_000);
		h.record(s[1]!, s[2]!, null, 1_200);
		h.record(s[2]!, s[3]!, null, 9_000);
		const once = h.travel(s[3]!, false)!(s[3]!);
		assert.equal((nodes(once)[0] as { content: string }).content, "abc");
		const twice = h.travel(once, false)!(once);
		assert.equal((nodes(twice)[0] as { content: string }).content, "a");
	});

	it("restaura um card fechado com as conexões", () => {
		const h = new WorkspaceHistory();
		const edges = [{ id: "e", fromId: "a", toId: "b" }];
		const before = make([note("a"), terminal("b")], { edges });
		const after = make([note("a")]);
		h.record(before, after, null);
		const undone = h.travel(after, false)!(after);
		assert.deepEqual(nodes(undone).map((n) => n.id).sort(), ["a", "b"]);
		assert.deepEqual(undone.workspaces[0]!.edges, edges);
	});

	it("preserva o que um agente mudou depois da edição", () => {
		const h = new WorkspaceHistory();
		const before = make([note("n", 0)]);
		const after = make([note("n", 50)]);
		h.record(before, after, null);
		const now = make([note("n", 50, "escrito pelo agente"), note("nova")]);
		const undone = h.travel(now, false)!(now);
		assert.equal(nodes(undone)[0]!.x, 0);
		assert.equal((nodes(undone)[0] as { content: string }).content, "escrito pelo agente");
		assert.equal(nodes(undone).length, 2);
	});

	it("nunca remove terminais: nem ao desfazer a criação, nem ao refazer o fechamento", () => {
		const h = new WorkspaceHistory();
		h.record(make([]), make([terminal("t")]), null);
		assert.equal(h.can(make([terminal("t")]), false), false);
		h.record(make([terminal("t")]), make([]), null);
		const restored = h.travel(make([]), false)!(make([]));
		assert.equal(nodes(restored).length, 1);
		assert.equal(nodes(h.travel(restored, true)!(restored)).length, 1);
	});

	it("ignora seleção e estado de sessão", () => {
		const h = new WorkspaceHistory();
		const a = make([terminal("t")]);
		h.record(a, make([{ ...terminal("t"), zIndex: 9, lastSessionId: "s" } as CanvasNode]), null);
		assert.equal(h.can(a, false), false);
	});
});
