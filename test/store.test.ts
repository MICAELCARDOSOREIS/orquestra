import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDefaultState, sanitizeState, WorkspaceStore } from "../src/main/store.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-store-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test("WorkspaceStore cria estado padrão no primeiro load e persiste atomicamente", async () => {
	await withTempDir(async (dir) => {
		const file = path.join(dir, "state.json");
		const store = new WorkspaceStore(file, "/home/teste");
		const initial = await store.load();
		assert.equal(initial.schemaVersion, 1);
		assert.equal(initial.spaces.length, 1);
		assert.equal(initial.workspaces.length, 1);
		assert.equal(initial.workspaces[0]?.rootDir, "/home/teste");

		initial.workspaces[0]!.name = "Projeto X";
		initial.workspaces[0]!.viewport = { x: -120, y: 80, zoom: 1.25 };
		await store.save(initial);

		const reloaded = await store.load();
		assert.equal(reloaded.workspaces[0]?.name, "Projeto X");
		assert.deepEqual(reloaded.workspaces[0]?.viewport, { x: -120, y: 80, zoom: 1.25 });
	});
});

test("WorkspaceStore faz backup e recupera estado limpo quando JSON está corrompido", async () => {
	await withTempDir(async (dir) => {
		const file = path.join(dir, "state.json");
		await fs.writeFile(file, "{ json quebrado", "utf8");
		const store = new WorkspaceStore(file, "/home/teste");
		const recovered = await store.load();
		assert.equal(recovered.workspaces.length, 1);
		const files = await fs.readdir(dir);
		assert.ok(files.some((f) => f.startsWith("state.json.corrupt.")));
	});
});

test("sanitizeState corrige valores inválidos de zoom, dimensões e activeWorkspaceId", () => {
	const base = createDefaultState("/home/teste");
	const dirty = {
		...base,
		activeWorkspaceId: "inexistente",
		workspaces: [
			{
				...base.workspaces[0],
				viewport: { x: Number.NaN, y: 50, zoom: 99 },
				nodes: [
					{
						id: "n1",
						kind: "terminal",
						name: " ",
						preset: "desconhecido",
						command: "",
						x: 10,
						y: 20,
						width: 50,
						height: 50,
						zIndex: 0,
						accent: "red",
					},
				],
			},
		],
	};
	const clean = sanitizeState(dirty, "/home/teste");
	assert.equal(clean.activeWorkspaceId, clean.workspaces[0]!.id);
	assert.equal(clean.workspaces[0]!.viewport.zoom, 2);
	assert.equal(clean.workspaces[0]!.nodes[0]!.width, 360);
	assert.equal(clean.workspaces[0]!.nodes[0]!.height, 240);
	assert.equal(clean.workspaces[0]!.nodes[0]!.preset, "shell");
	assert.equal(clean.workspaces[0]!.nodes[0]!.accent, "#60a5fa");
});
