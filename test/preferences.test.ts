import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultState } from "../src/main/store.ts";
import { changes, defaults, sanitizePreferences } from "../src/shared/preferences.ts";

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
