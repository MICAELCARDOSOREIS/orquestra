import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FloorScriptRunner, runFloorScript } from "../src/main/floor-scripts.ts";
import { createDefaultState, sanitizeState } from "../src/main/store.ts";
import type { Floor } from "../src/shared/types.ts";
import {
	applyMentionInsert,
	buildMentionCandidates,
	filterMentionCandidates,
	hasActiveMentionQuery,
} from "../src/renderer/src/components/terminal/mentions.ts";
import { MemoryFloorDataSource } from "../src/renderer/src/features/floors/infra/MemoryFloorDataSource.ts";
import { FloorUseCases } from "../src/renderer/src/features/floors/usecase/FloorUseCases.ts";
import { upsertPrompt } from "../src/renderer/src/features/prompts/model/saved-prompts.ts";

function setup(scripts: { setup?: string; teardown?: string; run?: string }) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "orq-scripts-"));
	const dir = path.join(root, "andar");
	fs.mkdirSync(dir);
	let state = createDefaultState(root);
	const workspace = state.workspaces[0]!;
	workspace.scripts = scripts;
	const floor: Floor = { id: "f1", name: "Meu andar", dirPath: dir, branch: "floor/x", isWorktree: true, statusState: "idle", statusText: "" };
	const history: string[] = [];
	const runner = new FloorScriptRunner(() => state, async (updater) => {
		const draft = structuredClone(state);
		state = updater(draft) ?? draft;
		const f = state.workspaces[0]!.floors.find((x) => x.id === "f1");
		if (f) history.push(`${f.statusState}:${f.statusText}`);
		return state;
	});
	return { root, dir, workspace, floor, runner, history, clean: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("a preparação espera o andar ser gravado e informa o resultado", async () => {
	const t = setup({ setup: 'printf "%s|%s" "$ORQUESTRA_FLOOR_NAME" "$ORQUESTRA_FLOOR_BRANCH" > feito' });
	try {
		const { scripts } = t.workspace;
		delete t.workspace.scripts;
		const task = t.runner.afterCreate(t.workspace.id, "f1");
		setTimeout(() => {
			t.workspace.scripts = scripts;
			t.workspace.floors.push(t.floor);
		}, 150);
		await task;
		assert.equal(fs.readFileSync(path.join(t.dir, "feito"), "utf8"), "Meu andar|floor/x");
		assert.deepEqual(t.history, ["working:Preparando o andar…", "idle:Andar preparado."]);
	} finally {
		t.clean();
	}
});

test("falha na preparação marca o andar como bloqueado com o motivo", async () => {
	const t = setup({ setup: "echo sem dependências >&2; exit 3" });
	try {
		t.workspace.floors.push(t.floor);
		await t.runner.afterCreate(t.workspace.id, "f1");
		assert.equal(t.history.at(-1), "blocked:Preparação falhou: sem dependências");
	} finally {
		t.clean();
	}
});

test("andar só visual não roda scripts na pasta do projeto", async () => {
	const t = setup({ setup: "touch preparado", teardown: "touch limpo" });
	try {
		const visual = { ...t.floor, dirPath: t.root, isWorktree: false };
		t.workspace.floors.push(visual);
		await t.runner.afterCreate(t.workspace.id, "f1");
		await t.runner.teardown(t.workspace, visual);
		assert.deepEqual(fs.readdirSync(t.root), ["andar"]);
	} finally {
		t.clean();
	}
});

test("tempo esgotado encerra também os processos filhos", async () => {
	const t = setup({});
	try {
		const res = await runFloorScript("sleep 31.7 & echo $! > pid; wait", t.workspace, t.floor, 600);
		assert.deepEqual(res, { ok: false, detail: "tempo esgotado" });
		const pid = Number(fs.readFileSync(path.join(t.dir, "pid"), "utf8"));
		await new Promise((r) => setTimeout(r, 100));
		const stat = fs.existsSync(`/proc/${pid}/stat`) ? fs.readFileSync(`/proc/${pid}/stat`, "utf8") : "";
		assert.ok(!stat || / Z /.test(stat), "o filho continuou vivo");
	} finally {
		t.clean();
	}
});

test("scripts e prompts sobrevivem à gravação e entradas inválidas caem fora", () => {
	const state = createDefaultState("/tmp") as unknown as Record<string, unknown>;
	(state.workspaces as Array<Record<string, unknown>>)[0]!.scripts = { setup: " npm ci ", run: 4, outro: "x" };
	state.savedPrompts = [{ id: "a", name: "rev", text: "Revise" }, { id: "a", name: "dup", text: "x" }, { id: "b", name: " " }];
	const clean = sanitizeState(state, "/tmp");
	assert.deepEqual(clean.workspaces[0]!.scripts, { setup: "npm ci" });
	assert.deepEqual(clean.savedPrompts, [{ id: "a", name: "rev", text: "Revise" }]);
});

test("Executar abre um card no andar e reaproveita o existente", async () => {
	const ds = new MemoryFloorDataSource();
	const uc = new FloorUseCases(ds);
	const t = setup({});
	t.clean();
	const ws = uc.setScripts({ ...t.workspace, floors: [...t.workspace.floors, t.floor] }, { run: " npm run dev ", setup: " " });
	assert.deepEqual(ws.scripts, { run: "npm run dev" });
	const first = uc.runFloor(ws, "f1");
	const card = first.workspace.nodes.find((n) => n.id === first.nodeId);
	assert.ok(card?.kind === "terminal" && card.command === "npm run dev" && card.cwd === t.floor.dirPath);
	assert.equal(first.workspace.activeFloorId, "f1");
	const second = uc.runFloor(first.workspace, "f1");
	assert.equal(second.nodeId, first.nodeId);
	assert.equal(second.workspace.nodes.length, first.workspace.nodes.length);

	const pr = await uc.openPr(ws, { floorId: "f1", title: "Título", body: "", base: "develop" });
	const floor = pr.workspace.floors.find((f) => f.id === "f1")!;
	assert.deepEqual([floor.statusState, floor.prNumber, floor.prUrl], ["review", 7, "https://exemplo.test/pr/7"]);
	assert.deepEqual(ds.operationLog, [`pr:${t.floor.dirPath}:develop`]);
});

test("$ insere o prompt salvo literalmente e não confunde com @ nem com texto comum", () => {
	const prompts = upsertPrompt([], { id: "1", name: "revisar", text: "Custa $& e $1" });
	const all = buildMentionCandidates([], [], [], prompts);
	assert.deepEqual(filterMentionCandidates(all, "olá $rev").map((c) => c.label), ["$revisar"]);
	assert.ok(filterMentionCandidates(all, "@").every((c) => c.label.startsWith("@")));
	assert.equal(applyMentionInsert("olá $rev", prompts[0]!.text), "olá Custa $& e $1");
	assert.equal(hasActiveMentionQuery("custa US$rev"), false);
	assert.throws(() => upsertPrompt(prompts, { id: "2", name: "REVISAR", text: "x" }), /Já existe/);
});
