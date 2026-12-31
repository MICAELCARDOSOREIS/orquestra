import assert from "node:assert/strict";
import test from "node:test";
import type { TeamSnapshot, TeamWait } from "../../../../../shared/agent-tasks.ts";
import {
	describePrompt,
	describeWait,
	describeWaitShort,
	type ITeamSource,
	taskSince,
	teamElsewhere,
	TeamStore,
	type TeamTask,
	viewTeam,
} from "../model/TeamStore.ts";

const task = (patch: Partial<TeamTask>): TeamTask => ({
	id: "p-1", fromId: "m", fromName: "Maestro", targetId: "b", targetName: "Backend", workspaceId: "w",
	prompt: "criar a rota", state: "running", files: [], createdAt: 1, startedAt: 2, endedAt: null, ...patch,
});
const wait: TeamWait = { workspaceId: "w", nodeId: "f", name: "Frontend", kind: "file", target: "server/api.ts", ownerId: "b", ownerName: "Backend" };
const reserved = (path: string, ownerId = "b") => ({ workspaceId: "w", path, ownerId, ownerName: ownerId, kind: "file" as const });

function setup(load: () => Promise<TeamSnapshot>) {
	let emit: (snapshot: TeamSnapshot) => void = () => {};
	const source: ITeamSource = {
		load,
		subscribe: (cb) => {
			emit = cb;
			return () => {};
		},
		cancel: async () => true,
		resume: async () => true,
	};
	return { store: new TeamStore(source), emit: (snapshot: TeamSnapshot) => emit(snapshot) };
}

test("sem o canal no processo principal, a equipe fica vazia e sem erro", async () => {
	const { store } = setup(() => Promise.reject(new Error("No handler registered")));
	store.subscribe(() => {});
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(store.snapshot(), { tasks: [], reservations: [], waits: [] });
});

test("a leitura inicial não desfaz um aviso mais novo", async () => {
	let answer: (snapshot: TeamSnapshot) => void = () => {};
	const { store, emit } = setup(() => new Promise((resolve) => (answer = resolve)));
	store.subscribe(() => {});
	emit({ tasks: [task({})], reservations: [], waits: [] });
	answer({ tasks: [], reservations: [], waits: [] });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(store.snapshot().tasks.length, 1);
});

test("só muda o objeto do agente que mudou", () => {
	const { store, emit } = setup(() => new Promise(() => {}));
	store.subscribe(() => {});
	emit({ tasks: [], reservations: [reserved("a.ts"), reserved("c.ts", "t")], waits: [] });
	const [b, t] = [store.ofNode("b"), store.ofNode("t")];
	emit({ tasks: [task({})], reservations: [reserved("a.ts"), reserved("b.ts"), reserved("c.ts", "t")], waits: [wait] });
	assert.notEqual(store.ofNode("b"), b);
	assert.equal(store.ofNode("t"), t);
	assert.deepEqual(store.ofNode("f")?.waits, [wait]);
	assert.equal(store.ofNode("z"), null);
});

test("agrupa por quem pediu, só do workspace atual, com os terminados à parte", () => {
	const snapshot: TeamSnapshot = {
		tasks: [
			task({ id: "p-5", workspaceId: "outro", targetId: "x" }),
			task({ id: "p-4", state: "queued", createdAt: 4, startedAt: null }),
			task({ id: "p-3", state: "paused", createdAt: 3 }),
			task({ id: "p-2", state: "failed", endedAt: 9 }),
			task({ id: "p-1" }),
			task({ id: "p-0", fromId: undefined, fromName: "CLI" }),
		],
		reservations: [reserved("a.ts")],
		waits: [wait, { ...wait, workspaceId: "outro" }],
	};
	const view = viewTeam(snapshot, "w");
	assert.deepEqual(view.groups.map((g) => [g.fromName, g.tasks.map((t) => t.id)]), [
		["Maestro", ["p-3", "p-1", "p-4"]],
		["CLI", ["p-0"]],
	]);
	assert.deepEqual(view.finished.map((t) => t.id), ["p-2"]);
	assert.deepEqual(view.agents.map((a) => a.nodeId), ["f", "b"]);
	assert.equal(view.pending, 4);
	assert.deepEqual(teamElsewhere(snapshot, "w"), [{ workspaceId: "outro", nodeId: "x", pending: 1, waiting: 1 }]);
});

test("mostra o pedido, não a apresentação feita ao delegar", () => {
	assert.equal(describePrompt("Sua responsabilidade: API\nSeus arquivos: docs\n\ncriar a rota\n\ncom testes"), "criar a rota\n\ncom testes");
	assert.equal(describePrompt("Outros agentes trabalham na mesma pasta: não desfaça nada.\n\ncriar a rota"), "criar a rota");
	assert.equal(describePrompt("  criar a rota\n\ncom testes"), "criar a rota\n\ncom testes");
	assert.equal(describePrompt("Seus arquivos: docs"), "Seus arquivos: docs");
});

test("textos de espera e tempo de cada estado", () => {
	assert.equal(describeWait(wait), "Espera server/api.ts, com Backend");
	assert.equal(describeWaitShort(wait), "Espera api.ts");
	const command: TeamWait = { ...wait, kind: "command", target: "npm run build" };
	assert.equal(describeWait(command), "Espera a vez de rodar npm run build, depois de Backend");
	assert.equal(describeWaitShort(command), "Espera a vez");
	assert.equal(taskSince(task({})), 2);
	assert.equal(taskSince(task({ state: "paused" })), 1);
	assert.equal(taskSince(task({ state: "done", endedAt: 7 })), 7);
});
