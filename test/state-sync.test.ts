import assert from "node:assert/strict";
import test from "node:test";
import { StateSyncCoordinator } from "../src/renderer/src/features/workspaces/model/state-sync.ts";
import { mergeThreeWay } from "../src/shared/state-merge.ts";
import { unloadInactiveFloors } from "../src/main/floor-unload.ts";
import { createDefaultState } from "../src/main/store.ts";
import type { AppState } from "../src/shared/types.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Simula o handler `state:save` do main com relógio curto. */
function setup(saveMs = 20) {
	let main: AppState = { ...createDefaultState("/home/teste"), revision: 1 };
	let ui = main;
	let stale = 0;
	const receive = (next: AppState) => {
		ui = sync.handleIncomingMainState(structuredClone(next));
	};
	const sync = new StateSyncCoordinator({
		debounceMs: 20,
		onRevisionUpdated: (revision) => {
			ui = { ...ui, revision };
		},
		persist: async (payload) => {
			await sleep(saveMs);
			if (payload.revision! < main.revision!) {
				stale++;
				receive(main);
				return { ok: false };
			}
			main = structuredClone({ ...payload, revision: main.revision! + 1 });
			return { ok: true, revision: main.revision };
		},
	});
	sync.reset(ui);
	return {
		sync,
		rename: (name: string) => {
			ui = { ...ui, workspaces: ui.workspaces.map((w, i) => (i ? w : { ...w, name })) };
			sync.scheduleSave(ui);
		},
		moveCamera: (x: number) => {
			ui = {
				...ui,
				workspaces: ui.workspaces.map((w, i) => (i ? w : { ...w, viewport: { ...w.viewport, x } })),
			};
			sync.scheduleSave(ui);
		},
		mutateMain: (fn: (draft: AppState) => void) => {
			main = structuredClone(main);
			fn(main);
			main.revision = main.revision! + 1;
			receive(main);
		},
		get main() {
			return main;
		},
		get ui() {
			return ui;
		},
		get stale() {
			return stale;
		},
	};
}

test("sincronização: edição feita durante a gravação anterior não é perdida", async () => {
	const s = setup();
	s.rename("A");
	await sleep(28);
	s.moveCamera(777);
	await sleep(150);
	assert.equal(s.main.workspaces[0]!.name, "A");
	assert.equal(s.main.workspaces[0]!.viewport.x, 777);
	assert.equal(s.ui.workspaces[0]!.viewport.x, 777);
	assert.equal(s.stale, 0);
});

test("sincronização: gravação mais lenta que o debounce nunca usa revisão antiga", async () => {
	const s = setup(70);
	for (let i = 1; i <= 6; i++) {
		s.moveCamera(i);
		await sleep(30);
	}
	await sleep(300);
	assert.equal(s.main.workspaces[0]!.viewport.x, 6);
	assert.equal(s.stale, 0);
});

test("sincronização: mudança da CLI é mesclada com a edição pendente", async () => {
	const s = setup();
	s.rename("Meu nome");
	s.mutateMain((draft) => {
		draft.workspaces[0]!.nodes[0]!.name = "Pela CLI";
	});
	assert.equal(s.ui.workspaces[0]!.name, "Meu nome");
	assert.equal(s.ui.workspaces[0]!.nodes[0]!.name, "Pela CLI");
	await sleep(150);
	assert.equal(s.main.workspaces[0]!.name, "Meu nome");
	assert.equal(s.main.workspaces[0]!.nodes[0]!.name, "Pela CLI");
});

test("sincronização: flush envia a edição pendente mesmo com gravação em voo", async () => {
	const s = setup();
	s.rename("A");
	await sleep(28);
	s.rename("B");
	s.sync.flush();
	await sleep(120);
	assert.equal(s.main.workspaces[0]!.name, "B");
});

test("mergeThreeWay respeita inclusões, exclusões e campos de cada lado", () => {
	const base = { v: 1, list: [{ id: "a", n: 1, m: 1 }, { id: "b", n: 1, m: 1 }, { id: "c", n: 1, m: 1 }] };
	const local = {
		v: 1,
		list: [{ ...base.list[0]!, n: 2 }, base.list[2]!, { id: "novoLocal", n: 0, m: 0 }],
	};
	const remote = structuredClone({
		v: 9,
		list: [{ ...base.list[0]!, m: 5 }, base.list[1]!, { id: "novoRemoto", n: 0, m: 0 }],
	});
	const merged = mergeThreeWay(base, local, remote);
	assert.equal(merged.v, 9);
	assert.deepEqual(merged.list.map((i) => i.id).sort(), ["a", "novoLocal", "novoRemoto"]);
	assert.deepEqual(merged.list.find((i) => i.id === "a"), { id: "a", n: 2, m: 5 });
});

test("unloadInactiveFloors preserva andar ocupado e respeita os andares pedidos", () => {
	const state = createDefaultState("/home/teste");
	const base = state.workspaces[0]!;
	const make = (id: string) => ({
		...structuredClone(base),
		id,
		nodes: base.nodes.map((n) => ({ ...structuredClone(n), id: `${id}-term` })),
	});
	state.workspaces = [make("ativo"), make("ocupado"), make("ocioso"), make("recente")];
	state.activeWorkspaceId = "ativo";
	const floorId = base.floors[0]!.id;
	const killed: string[] = [];
	const result = unloadInactiveFloors(
		state,
		{
			hasOngoingWork: (id) => id === "ocupado-term",
			killMany: (ids) => {
				const list = [...ids];
				killed.push(...list);
				return list.length;
			},
		},
		["ativo", "ocupado", "ocioso"].map((id) => `${id}:${floorId}`),
	);
	assert.deepEqual(killed, ["ocioso-term"]);
	assert.equal(result.keptBusyPtys, 1);
	assert.deepEqual(
		state.workspaces.map((w) => Boolean(w.floors[0]!.unloaded)),
		[false, false, true, false],
	);
});
