import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultState } from "../src/main/store.ts";
import {
	CANVAS_PREF_KEYS,
	NOTE_PREF_PREFIXES,
	changes,
	defaults,
	getNotePrefKeys,
	removeNotePrefs,
	safeReadStorageBool,
	safeReadStorageJson,
	safeReadStorageNumber,
	safeReadStorageString,
	safeWriteStorage,
	sanitizePreferences,
} from "../src/shared/preferences.ts";

test("Preferências ignoram chaves desconhecidas e tipos indevidos", () => {
	assert.deepEqual(sanitizePreferences({ tray: "sim", turns: true, foo: true }), {
		...defaults,
		turns: true,
	});
});
test("Notificações distinguem pergunta, progresso e resposta, sem duplicar", () => {
	const before = createDefaultState("/tmp");
	const next = structuredClone(before);
	const node = next.workspaces[0]!.nodes[0]!;
	assert.equal(node.kind, "terminal");
	if (node.kind !== "terminal") return;
	node.threads = {
		blue: [
			{
				role: "agent",
				thread: "blue",
				id: "answer",
				createdAt: "2026-01-01",
				text: "mensagem",
				progress: true,
			},
		],
	};
	assert.deepEqual(changes(before, next), []);
	node.threads.blue![0]!.progress = false;
	assert.equal(changes(before, next)[0]?.key, "turns");
	node.threads.blue![0]!.question = { prompt: "Continuar?", options: [] };
	assert.equal(changes(before, next)[0]?.key, "questions");
	assert.deepEqual(changes(next, structuredClone(next)), []);
});
test("Mudança de estado de um PR pode gerar alerta de revisão e de PR", () => {
	const before = createDefaultState("/tmp"),
		after = structuredClone(before);
	const floor = after.workspaces[0]!.floors[0]!;
	floor.statusState = "review";
	floor.prNumber = 3;
	assert.deepEqual(
		changes(before, after).map((e) => e.key),
		["floors", "pullRequests"],
	);
});

test("Notificações capturam múltiplas mensagens adicionadas e novo floor criado com PR/revisão", () => {
	const before = createDefaultState("/tmp");
	const after = structuredClone(before);
	const node = after.workspaces[0]!.nodes[0]!;
	assert.equal(node.kind, "terminal");
	if (node.kind !== "terminal") return;
	node.threads = {
		blue: [
			{
				role: "agent",
				thread: "blue",
				id: "q1",
				createdAt: "2026-01-01T00:00:00Z",
				text: "Pergunta?",
				question: { prompt: "Aprovar?", options: [{ label: "Sim" }, { label: "Não" }] },
			},
			{
				role: "agent",
				thread: "blue",
				id: "a2",
				createdAt: "2026-01-01T00:00:01Z",
				text: "Finalizado",
			},
		],
	};
	after.workspaces[0]!.floors.push({
		id: "floor-pr-99",
		name: "PR 99",
		dirPath: "/tmp/pr99",
		isWorktree: true,
		isGround: false,
		statusState: "review",
		statusText: "Aguardando revisão",
		prNumber: 99,
	});
	const keys = changes(before, after).map((e) => e.key);
	assert.ok(keys.includes("questions"));
	assert.ok(keys.includes("turns"));
	assert.ok(keys.includes("floors"));
	assert.ok(keys.includes("pullRequests"));
});

test("getNotePrefKeys gera exatamente as 4 chaves retrocompatíveis para a nota", () => {
	assert.deepEqual(NOTE_PREF_PREFIXES, [
		"note-preview:",
		"note-size:",
		"note-family:",
		"note-mono:",
	]);
	assert.deepEqual(getNotePrefKeys("nota-123"), [
		"note-preview:nota-123",
		"note-size:nota-123",
		"note-family:nota-123",
		"note-mono:nota-123",
	]);
});

test("removeNotePrefs remove chaves de múltiplas notas e ignora erros e IDs vazios", () => {
	const store = new Map<string, string>([
		["note-preview:n1", "true"],
		["note-size:n1", "22"],
		["note-family:n1", "Adwaita Sans"],
		["note-mono:n1", "false"],
		["note-size:n2", "18"],
		["note-size:n3", "24"],
	]);

	removeNotePrefs(
		{
			removeItem(key) {
				store.delete(key);
			},
		},
		["n1", "", "n2"],
	);

	assert.equal(store.has("note-preview:n1"), false);
	assert.equal(store.has("note-size:n1"), false);
	assert.equal(store.has("note-family:n1"), false);
	assert.equal(store.has("note-mono:n1"), false);
	assert.equal(store.has("note-size:n2"), false);
	assert.equal(store.get("note-size:n3"), "24");

	// Garante que não lança erro quando o storage falha ao remover.
	assert.doesNotThrow(() => {
		removeNotePrefs(
			{
				removeItem() {
					throw new Error("Acesso negado ao storage");
				},
			},
			["n3"],
		);
	});
});

test("safeReadStorageJson lê JSON válido e devolve fallback em erro ou conteúdo inválido", () => {
	const fallback = { zoom: 1, showGrid: false };
	const okStorage = {
		getItem(key: string) {
			if (key === "ok") return JSON.stringify({ zoom: 1.5, showGrid: true });
			if (key === "corrompido") return "{zoom: 1.5";
			if (key === "vazio") return "";
			if (key === "nulo") return "null";
			return null;
		},
	};

	assert.deepEqual(safeReadStorageJson(okStorage, "ok", fallback), { zoom: 1.5, showGrid: true });
	assert.deepEqual(safeReadStorageJson(okStorage, "ausente", fallback), fallback);
	assert.deepEqual(safeReadStorageJson(okStorage, "corrompido", fallback), fallback);
	assert.deepEqual(safeReadStorageJson(okStorage, "vazio", fallback), fallback);
	assert.deepEqual(safeReadStorageJson(okStorage, "nulo", fallback), fallback);

	const failingStorage = {
		getItem() {
			throw new Error("Storage indisponível");
		},
	};
	assert.deepEqual(safeReadStorageJson(failingStorage, "qualquer", fallback), fallback);
});

test("Helpers de preferências do canvas preservam chaves e tratam valores inválidos/erros", () => {
	assert.equal(CANVAS_PREF_KEYS.layout, "orquestra.layout");
	assert.equal(CANVAS_PREF_KEYS.composer, "orquestra.composer");
	assert.equal(CANVAS_PREF_KEYS.font, "orquestra.font");

	const data = new Map<string, string>([
		["str", "antigravity"],
		["b-true", "true"],
		["b-false", "false"],
		["b-invalid", "talvez"],
		["num-ok", "12.5"],
		["num-low", "2"],
		["num-high", "99"],
		["num-nan", "abc"],
		["num-empty", "   "],
	]);
	const storage = {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => {
			data.set(k, v);
		},
	};

	assert.equal(safeReadStorageString(storage, "str", "code"), "antigravity");
	assert.equal(safeReadStorageString(storage, "missing", "code"), "code");

	assert.equal(safeReadStorageBool(storage, "b-true", false), true);
	assert.equal(safeReadStorageBool(storage, "b-false", true), false);
	assert.equal(safeReadStorageBool(storage, "b-invalid", true), true);
	assert.equal(safeReadStorageBool(storage, "missing", false), false);

	assert.equal(safeReadStorageNumber(storage, "num-ok", 16, 10, 24), 12.5);
	assert.equal(safeReadStorageNumber(storage, "num-low", 16, 10, 24), 10);
	assert.equal(safeReadStorageNumber(storage, "num-high", 16, 10, 24), 24);
	assert.equal(safeReadStorageNumber(storage, "num-nan", 16, 10, 24), 16);
	assert.equal(safeReadStorageNumber(storage, "num-empty", 16, 10, 24), 16);

	safeWriteStorage(storage, "saved", "ok");
	assert.equal(data.get("saved"), "ok");

	const failing = {
		getItem: () => {
			throw new Error("Sem acesso");
		},
		setItem: () => {
			throw new Error("Cota excedida");
		},
	};
	assert.equal(safeReadStorageString(failing, "k", "code"), "code");
	assert.equal(safeReadStorageBool(failing, "k", true), true);
	assert.equal(safeReadStorageNumber(failing, "k", 16, 10, 24), 16);
	assert.doesNotThrow(() => safeWriteStorage(failing, "k", "v"));
});
