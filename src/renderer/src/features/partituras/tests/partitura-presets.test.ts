import assert from "node:assert/strict";
import test from "node:test";
import type { AppState } from "../../../../../shared/types.ts";
import {
	applyBuiltinPartituraToState,
	BUILTIN_LINUX_PARTITURAS,
} from "../model/partitura-presets.ts";

function makeMinimalState(): AppState {
	const now = "2026-12-29T00:00:00.000Z";
	return {
		schemaVersion: 2,
		revision: 1,
		activeSpaceId: "space-default",
		activeWorkspaceId: "ws-1",
		spaces: [{ id: "space-default", name: "Principal", color: "#3b82f6" }],
		workspaces: [
			{
				id: "ws-1",
				spaceId: "space-default",
				name: "Teste",
				rootDir: "/tmp/teste",
				activeFloorId: "floor-ground",
				floors: [
					{
						id: "floor-ground",
						name: "Térreo",
						dirPath: "/tmp/teste",
						isWorktree: false,
						isGround: true,
						statusState: "idle",
						statusText: "",
					},
				],
				bands: [],
				drawings: [],
				viewport: { x: 0, y: 0, zoom: 1 },
				nodes: [],
				edges: [],
				createdAt: now,
				updatedAt: now,
			},
		],
		presets: [],
		roles: [],
		routines: [],
		partituras: [],
	};
}

test("BUILTIN_LINUX_PARTITURAS inclui templates válidos com Apps Linux e Spotify Web nativo", () => {
	assert.equal(BUILTIN_LINUX_PARTITURAS.length, 3);
	const godot = BUILTIN_LINUX_PARTITURAS.find((p) => p.id === "builtin-gamedev-godot");
	const web = BUILTIN_LINUX_PARTITURAS.find((p) => p.id === "builtin-devweb-firefox-mobile");
	const foco = BUILTIN_LINUX_PARTITURAS.find((p) => p.id === "builtin-foco-spotify-web");
	assert.ok(godot && web && foco);

	let seq = 0;
	const state = makeMinimalState();
	const next = applyBuiltinPartituraToState(state, "ws-1", web, (prefix) => `${prefix}-${++seq}`);
	const ws = next.workspaces[0]!;
	assert.equal(ws.nodes.length, 3);
	assert.equal(ws.edges.length, 2);
	const ff = ws.nodes.find((n) => n.kind === "portal" && n.linuxApp?.command === "firefox");
	assert.ok(ff && ff.kind === "portal");
	assert.equal(ff.linuxApp?.isolatedProfile, true);
	// Estado original não sofreu mutação
	assert.equal(state.workspaces[0]!.nodes.length, 0);
});
