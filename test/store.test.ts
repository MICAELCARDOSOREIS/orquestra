import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MAX_ZOOM } from "../src/shared/canvas-math.ts";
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
		assert.equal(initial.schemaVersion, 2);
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
						preset: "   ",
						command: "",
						x: 10,
						y: 20,
						width: 50,
						height: 50,
						zIndex: 0,
						accent: "red",
					},
					{
						id: "n2",
						kind: "terminal",
						name: "Opus",
						preset: "claude-opus",
						command: "claude --model opus",
						x: 40,
						y: 40,
						width: 600,
						height: 400,
						zIndex: 1,
						accent: "#f97316",
					},
				],
			},
		],
	};
	const clean = sanitizeState(dirty, "/home/teste");
	assert.equal(clean.activeWorkspaceId, clean.workspaces[0]!.id);
	assert.equal(clean.workspaces[0]!.viewport.zoom, MAX_ZOOM);
	const first = clean.workspaces[0]!.nodes[0]!;
	assert.equal(first.width, 360);
	assert.equal(first.height, 240);
	assert.equal(first.kind, "terminal");
	if (first.kind === "terminal") assert.equal(first.preset, "shell");
	assert.equal(first.accent, "#60a5fa");
	const second = clean.workspaces[0]!.nodes[1]!;
	assert.equal(second.kind, "terminal");
	if (second.kind === "terminal") assert.equal(second.preset, "claude-opus");
});

test("sanitizeState preserva notas, portais e filtra conexões órfãs ou duplicadas", () => {
	const base = createDefaultState("/home/teste");
	const dirty = {
		...base,
		workspaces: [
			{
				...base.workspaces[0],
				nodes: [
					base.workspaces[0]!.nodes[0],
					{ id: "note-1", kind: "note", name: "Notas", content: "oi", locked: false, x: 10, y: 10, width: 320, height: 280, zIndex: 2, accent: "#facc15" },
					{ id: "portal-1", kind: "portal", name: "Docs", url: "localhost:3000", x: 50, y: 50, width: 800, height: 500, zIndex: 3, accent: "#38bdf8" },
				],
				edges: [
					{ id: "e1", fromId: "term-inicial", toId: "note-1" },
					{ id: "e2", fromId: "note-1", toId: "term-inicial" },
					{ id: "e3", fromId: "term-inicial", toId: "inexistente" },
				],
			},
		],
	};
	const clean = sanitizeState(dirty, "/home/teste");
	assert.equal(clean.workspaces[0]!.nodes.length, 3);
	const portal = clean.workspaces[0]!.nodes[2]!;
	assert.equal(portal.kind, "portal");
	if (portal.kind === "portal") assert.equal(portal.url, "https://localhost:3000");
	assert.equal(clean.workspaces[0]!.edges.length, 1);
});

test("sanitizeState preserva space.remote válido e descarta configuração remota maliciosa", () => {
	const base = createDefaultState("/home/teste");
	const dirty = {
		...base,
		spaces: [
			{
				id: "sp-ssh",
				name: "VPS",
				color: "#38bdf8",
				remote: { kind: "ssh", host: "micael@vps.local", port: 2222, remoteDir: "/app" },
			},
			{
				id: "sp-bad",
				name: "Malicioso",
				color: "#f87171",
				remote: { kind: "ssh", host: "-oProxyCommand=evil" },
			},
		],
	};
	const clean = sanitizeState(dirty, "/home/teste");
	assert.deepEqual(clean.spaces[0]?.remote, {
		kind: "ssh",
		host: "micael@vps.local",
		port: 2222,
		remoteDir: "/app",
	});
	assert.equal(clean.spaces[1]?.remote, undefined);
});

test("WorkspaceStore grava com permissão 0600 e não marca erros de I/O como corrupt", async () => {
	await withTempDir(async (dir) => {
		const file = path.join(dir, "state.json");
		const store = new WorkspaceStore(file, "/home/teste");
		await store.save(createDefaultState("/home/teste"));

		const st = await fs.stat(file);
		assert.equal(st.mode & 0o777, 0o600);

		// Erro de I/O (EISDIR) deve ser relançado, sem criar backup .corrupt
		const dirAsState = path.join(dir, "dir-state");
		await fs.mkdir(dirAsState);
		const badStore = new WorkspaceStore(dirAsState, "/home/teste");
		await assert.rejects(() => badStore.load(), /EISDIR/i);
		const entries = await fs.readdir(dir);
		assert.equal(entries.some((f) => f.includes(".corrupt.")), false);
	});
});

test("sanitizeState preserva about:blank, proxyOnly, opacity de desenhos e remove roles/partituras órfãs", () => {
	const base = createDefaultState("/home/teste");
	const wsId = base.workspaces[0]!.id;
	const dirty = {
		...base,
		workspaces: [
			{
				...base.workspaces[0],
				nodes: [
					base.workspaces[0]!.nodes[0],
					{
						id: "p-blank",
						kind: "portal",
						name: "Vazio",
						url: "about:blank",
						proxyOnly: "api.local,*.corp.dev",
						x: 0,
						y: 0,
						width: 640,
						height: 480,
						zIndex: 2,
						accent: "#38bdf8",
					},
				],
				drawings: [
					{
						id: "d1",
						color: "#ef4444",
						size: 4,
						opacity: 0.45,
						points: [
							{ x: 0, y: 0 },
							{ x: 10, y: 10 },
						],
					},
				],
			},
		],
		roles: [
			{ id: "r-ok", name: "Ativo", prompt: "ok", scope: "workspace", workspaceId: wsId },
			{ id: "r-orphan", name: "Orfao", prompt: "x", scope: "workspace", workspaceId: "ws-inexistente" },
			{ id: "r-global", name: "Global", prompt: "g", scope: "global" },
		],
		partituras: [
			{ id: "p-ok", name: "P OK", scope: "workspace", workspaceId: wsId, nodes: [], edges: [], createdAt: "2026-01-01" },
			{ id: "p-orphan", name: "P Orfao", scope: "workspace", workspaceId: "ws-inexistente", nodes: [], edges: [], createdAt: "2026-01-01" },
			{ id: "p-global", name: "P Global", scope: "global", nodes: [], edges: [], createdAt: "2026-01-01" },
		],
	};

	const clean = sanitizeState(dirty, "/home/teste");
	const portal = clean.workspaces[0]!.nodes.find((n) => n.id === "p-blank");
	assert.equal(portal?.kind, "portal");
	if (portal?.kind === "portal") {
		assert.equal(portal.url, "about:blank");
		assert.equal(portal.proxyOnly, "api.local,*.corp.dev");
	}
	assert.equal(clean.workspaces[0]!.drawings?.[0]?.opacity, 0.45);
	assert.deepEqual(
		clean.roles.map((r) => r.id),
		["r-ok", "r-global"],
	);
	assert.deepEqual(
		clean.partituras.map((p) => p.id),
		["p-ok", "p-global"],
	);
});

test("CLI principal distingue primeiro acesso, preferência salva e perfil antigo", () => {
	const state = createDefaultState("/home/teste");
	const clean = () => sanitizeState(state, "/home/teste");
	assert.equal(clean().primaryCliId, null);
	state.primaryCliId = "codex";
	assert.equal(clean().primaryCliId, "codex");
	state.presets = state.presets.filter(item => item.id !== "codex");
	assert.equal(clean().primaryCliId, undefined);
	delete state.primaryCliId;
	assert.equal(clean().primaryCliId, undefined);
});
