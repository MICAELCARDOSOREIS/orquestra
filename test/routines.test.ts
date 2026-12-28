import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { computeNextFireAt, parseCommandArgs, parseHumanDuration, RoutineScheduler } from "../src/main/routines.ts";
import { createDefaultState } from "../src/main/store.ts";
import type { AppState, Routine } from "../src/shared/types.ts";

function createTestState(routines: Routine[]): AppState {
	const state = createDefaultState(os.tmpdir());
	state.routines = routines;
	return state;
}

test("computeNextFireAt calcula agendas every, daily, weekly e once", () => {
	const base = new Date(2026, 11, 28, 10, 0, 0, 0); // 2026-12-28 (segunda-feira) 10:00 local

	const every = computeNextFireAt({ kind: "every", intervalSeconds: 90 }, base);
	assert.equal(every?.getTime(), base.getTime() + 90_000);

	const dailyLater = computeNextFireAt({ kind: "daily", time: "14:30" }, base);
	assert.equal(dailyLater?.getDate(), 28);
	assert.equal(dailyLater?.getHours(), 14);
	assert.equal(dailyLater?.getMinutes(), 30);

	const dailyPast = computeNextFireAt({ kind: "daily", time: "09:15" }, base);
	assert.equal(dailyPast?.getDate(), 29);
	assert.equal(dailyPast?.getHours(), 9);
	assert.equal(dailyPast?.getMinutes(), 15);

	// 2026-12-28 é segunda (1); próxima quarta (3) é dia 30
	const weekly = computeNextFireAt({ kind: "weekly", days: ["qua", "fri"], time: "08:00" }, base);
	assert.equal(weekly?.getDate(), 30);
	assert.equal(weekly?.getHours(), 8);
	assert.equal(weekly?.getMinutes(), 0);

	const futureIso = new Date(base.getTime() + 3600_000).toISOString();
	const onceFuture = computeNextFireAt({ kind: "once", at: futureIso }, base);
	assert.equal(onceFuture?.toISOString(), futureIso);

	const pastIso = new Date(base.getTime() - 1000).toISOString();
	const oncePast = computeNextFireAt({ kind: "once", at: pastIso }, base);
	assert.equal(oncePast, null);
});

test("parseCommandArgs separa argumentos respeitando aspas sem invocar shell", () => {
	assert.deepEqual(parseCommandArgs(`node -e "console.log('ola mundo')"`), [
		"node",
		"-e",
		"console.log('ola mundo')",
	]);
	assert.deepEqual(parseCommandArgs(`git status --short`), ["git", "status", "--short"]);
});

test("RoutineScheduler executa preRun real com {{output}}, respeita skipIfBusy e reminder", async () => {
	const baseTime = new Date("2026-12-28T15:00:00.000Z");
	let busy = true;

	let state = createTestState([
		{
			id: "r-prerun",
			workspaceId: "ws-principal",
			name: "Resumo com preRun",
			command: "echo resultado={{output}}",
			schedule: { kind: "every", intervalSeconds: 60 },
			targetNodeId: "term-inicial",
			preRun: `node -e "process.stdout.write('42-itens')"`,
			skipIfBusy: true,
			notify: true,
			enabled: true,
			runsCount: 0,
			nextFireAt: new Date(baseTime.getTime() - 1000).toISOString(),
		},
		{
			id: "r-reminder",
			workspaceId: "ws-principal",
			name: "Pausa",
			command: "Hora de revisar o PR",
			schedule: { kind: "once", at: new Date(baseTime.getTime() - 500).toISOString() },
			reminder: true,
			skipIfBusy: false,
			notify: true,
			enabled: true,
			runsCount: 0,
			nextFireAt: new Date(baseTime.getTime() - 500).toISOString(),
		},
	]);

	const sent: Array<{ nodeId: string; command: string }> = [];
	const notifications: Array<{ title: string; body: string }> = [];

	const scheduler = new RoutineScheduler({
		getState: () => state,
		saveState: (next) => {
			state = next;
		},
		isNodeBusy: () => busy,
		sendCommand: ({ nodeId, command }) => {
			sent.push({ nodeId, command });
		},
		notify: (title, body) => {
			notifications.push({ title, body });
		},
		now: () => baseTime,
	});

	// Primeiro tick: r-prerun deve ser pulada porque terminal está ocupado; r-reminder dispara e desabilita (once)
	await scheduler.tick(baseTime);
	assert.equal(sent.length, 0);
	assert.equal(notifications.length, 1);
	assert.deepEqual(notifications[0], { title: "Pausa", body: "Hora de revisar o PR" });
	assert.equal(state.routines.find((r) => r.id === "r-reminder")?.enabled, false);
	assert.equal(state.routines.find((r) => r.id === "r-reminder")?.runsCount, 1);
	assert.equal(state.routines.find((r) => r.id === "r-prerun")?.runsCount, 0);

	// Libera terminal e avança relógio para o próximo disparo de r-prerun
	busy = false;
	const nextTime = new Date(baseTime.getTime() + 65_000);
	await scheduler.tick(nextTime);
	assert.equal(sent.length, 1);
	assert.deepEqual(sent[0], { nodeId: "term-inicial", command: "echo resultado=42-itens" });
	assert.equal(state.routines.find((r) => r.id === "r-prerun")?.runsCount, 1);
	assert.equal(notifications.length, 2);
});

test("RoutineScheduler pula execução quando preRun falha e suporta runNow(id)", async () => {
	let state = createTestState([
		{
			id: "r-fail-prerun",
			workspaceId: "ws-principal",
			name: "Gate Falho",
			command: "rodar {{output}}",
			schedule: { kind: "every", intervalSeconds: 300 },
			targetNodeId: "term-inicial",
			preRun: `node -e "process.exit(1)"`,
			skipIfBusy: false,
			notify: false,
			enabled: true,
			runsCount: 0,
		},
		{
			id: "r-manual",
			workspaceId: "ws-principal",
			name: "Manual",
			command: "npm run test",
			schedule: { kind: "daily", time: "23:59" },
			targetNodeId: "term-inicial",
			skipIfBusy: false,
			notify: false,
			enabled: false,
			runsCount: 0,
			maxRuns: 1,
		},
	]);

	const sent: string[] = [];
	const scheduler = new RoutineScheduler({
		getState: () => state,
		saveState: (next) => {
			state = next;
		},
		sendCommand: ({ command }) => {
			sent.push(command);
		},
	});

	const skipped = await scheduler.runNow("r-fail-prerun");
	assert.equal(skipped.ok, false);
	assert.equal(skipped.skipped, true);
	assert.equal(skipped.reason, "preRun_failed");
	assert.equal(sent.length, 0);

	const manual = await scheduler.runNow("r-manual");
	assert.equal(manual.ok, true);
	assert.deepEqual(sent, ["npm run test"]);
	const updated = state.routines.find((r) => r.id === "r-manual");
	assert.equal(updated?.runsCount, 1);
	assert.equal(updated?.enabled, false);

	const missing = await scheduler.runNow("nao-existe");
	assert.equal(missing.ok, false);
	assert.equal(missing.reason, "not_found");
});

test("parseHumanDuration converte durações humanas e rejeita formatos inválidos", () => {
	assert.equal(parseHumanDuration(90), 90);
	assert.equal(parseHumanDuration("45s"), 45);
	assert.equal(parseHumanDuration("30m"), 1800);
	assert.equal(parseHumanDuration("2h"), 7200);
	assert.equal(parseHumanDuration("1h30m"), 5400);
	assert.equal(parseHumanDuration("1h 2m 3s"), 3723);
	assert.equal(parseHumanDuration("120"), 120);
	assert.equal(parseHumanDuration("0s"), null);
	assert.equal(parseHumanDuration(""), null);
	assert.equal(parseHumanDuration("abc"), null);
	assert.equal(parseHumanDuration("10x"), null);
});

test("RoutineScheduler desativa rotina após data until e injeta env vars no preRun", async () => {
	const baseTime = new Date("2026-12-28T15:00:00.000Z");
	let state = createTestState([
		{
			id: "r-expired",
			workspaceId: "ws-principal",
			name: "Expirada",
			command: "echo oi",
			schedule: { kind: "every", intervalSeconds: 60 },
			targetNodeId: "term-inicial",
			skipIfBusy: false,
			notify: false,
			enabled: true,
			runsCount: 0,
			until: new Date(baseTime.getTime() - 10_000).toISOString(),
			nextFireAt: new Date(baseTime.getTime() - 1_000).toISOString(),
		},
		{
			id: "r-env",
			workspaceId: "ws-principal",
			name: "Checar Env",
			command: "res={{output}}",
			schedule: { kind: "every", intervalSeconds: 60 },
			targetNodeId: "term-inicial",
			preRun: `node -e "process.stdout.write([process.env.ORQUESTRA_WORKSPACE_NAME, process.env.ORQUESTRA_ROUTINE_NAME, process.env.ORQUESTRA_TERMINAL_NAME, process.env.ORQUESTRA_WORKSPACE_DIR].join('|'))"`,
			skipIfBusy: false,
			notify: false,
			enabled: true,
			runsCount: 0,
		},
	]);

	const sent: string[] = [];
	const scheduler = new RoutineScheduler({
		getState: () => state,
		saveState: (next) => {
			state = next;
		},
		sendCommand: ({ command }) => {
			sent.push(command);
		},
		now: () => baseTime,
	});

	await scheduler.tick(baseTime);
	const expired = state.routines.find((r) => r.id === "r-expired");
	assert.equal(expired?.enabled, false);
	assert.equal(expired?.nextFireAt, undefined);
	assert.equal(sent.length, 0);

	const envRes = await scheduler.runNow("r-env", baseTime);
	assert.equal(envRes.ok, true);
	const ws = state.workspaces[0]!;
	const term = ws.nodes.find((n) => n.id === "term-inicial")!;
	assert.equal(
		sent[0],
		`res=${ws.name}|Checar Env|${term.name}|${ws.rootDir}`,
	);
});
