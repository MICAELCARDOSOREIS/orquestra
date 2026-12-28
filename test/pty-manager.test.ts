import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import {
	buildTerminalEnv,
	clampGrid,
	PtyManager,
	type PtyProcess,
	type PtySpawnOptions,
} from "../src/main/pty-manager.ts";
import type { PtyDataEvent, PtyStatusEvent } from "../src/shared/types.ts";

class FakePty implements PtyProcess {
	readonly pid: number;
	readonly writes: string[] = [];
	readonly resizes: Array<{ cols: number; rows: number }> = [];
	killed = false;
	#dataListeners: Array<(d: string) => void> = [];
	#exitListeners: Array<(ev: { exitCode: number }) => void> = [];

	constructor(pid: number) {
		this.pid = pid;
	}

	write(data: string): void {
		this.writes.push(data);
	}

	resize(cols: number, rows: number): void {
		this.resizes.push({ cols, rows });
	}

	kill(): void {
		this.killed = true;
	}

	onData(listener: (data: string) => void): void {
		this.#dataListeners.push(listener);
	}

	onExit(listener: (ev: { exitCode: number }) => void): void {
		this.#exitListeners.push(listener);
	}

	emitData(text: string): void {
		for (const fn of this.#dataListeners) fn(text);
	}

	emitExit(exitCode: number): void {
		for (const fn of this.#exitListeners) fn({ exitCode });
	}
}

test("buildTerminalEnv inclui ~/.local/bin e TERM truecolor", () => {
	const env = buildTerminalEnv({ PATH: "/usr/bin:/bin" });
	assert.ok(env.PATH?.includes(".local/bin"));
	assert.equal(env.TERM, "xterm-256color");
	assert.equal(env.COLORTERM, "truecolor");
});

test("clampGrid limita colunas e linhas em faixas seguras", () => {
	assert.deepEqual(clampGrid(5, 2), { cols: 20, rows: 6 });
	assert.deepEqual(clampGrid(900, 500), { cols: 500, rows: 200 });
	assert.deepEqual(clampGrid(Number.NaN, 30), { cols: 80, rows: 30 });
});

test("PtyManager gerencia spawn, reuso com replay, unload por workspace e exit", () => {
	let nextPid = 1000;
	const spawned: Array<{ file: string; args: string[]; options: PtySpawnOptions; pty: FakePty }> = [];
	const dataEvents: PtyDataEvent[] = [];
	const statusEvents: PtyStatusEvent[] = [];

	const manager = new PtyManager(
		(file, args, options) => {
			const fake = new FakePty(++nextPid);
			spawned.push({ file, args, options, pty: fake });
			return fake;
		},
		{
			onData: (ev) => dataEvents.push(ev),
			onStatus: (ev) => statusEvents.push(ev),
		},
		{ SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
	);

	const r1 = manager.start({
		nodeId: "n1",
		workspaceId: "ws1",
		cwd: os.homedir(),
		command: "agy",
		cols: 100,
		rows: 30,
	});
	assert.equal(r1.ok, true);
	assert.equal(r1.reused, false);
	assert.deepEqual(spawned[0]?.args, ["-lc", "agy"]);

	spawned[0]!.pty.emitData("Olá Orquestra\r\n");
	assert.equal(dataEvents.length, 1);

	// Reabrir o mesmo nodeId reutiliza a sessão e devolve replay
	const r1Again = manager.start({
		nodeId: "n1",
		workspaceId: "ws1",
		cwd: os.homedir(),
		cols: 120,
		rows: 40,
	});
	assert.equal(r1Again.reused, true);
	assert.equal(r1Again.replay, "Olá Orquestra\r\n");
	assert.deepEqual(spawned[0]!.pty.resizes, [{ cols: 120, rows: 40 }]);

	// Segundo workspace
	manager.start({
		nodeId: "n2",
		workspaceId: "ws2",
		cwd: os.homedir(),
		cols: 80,
		rows: 24,
	});
	assert.equal(Object.keys(manager.listActive()).length, 2);

	// Unload apenas ws1
	const unloaded = manager.unloadWorkspace("ws1");
	assert.equal(unloaded, 1);
	assert.equal(spawned[0]!.pty.killed, true);
	assert.equal(spawned[1]!.pty.killed, false);

	// Exit limpa sessão restante
	spawned[1]!.pty.emitExit(0);
	assert.equal(Object.keys(manager.listActive()).length, 0);
	assert.equal(statusEvents.at(-1)?.status, "exited");
	assert.equal(statusEvents.at(-1)?.exitCode, 0);
});

test("PtyManager bloqueia variáveis perigosas em extraEnv e ignora onExit de sessão antiga pós-restart", () => {
	let nextPid = 2000;
	const spawned: Array<{ options: PtySpawnOptions; pty: FakePty }> = [];
	const statusEvents: PtyStatusEvent[] = [];

	const manager = new PtyManager(
		(_file, _args, options) => {
			const fake = new FakePty(++nextPid);
			spawned.push({ options, pty: fake });
			return fake;
		},
		{
			onData: () => {},
			onStatus: (ev) => statusEvents.push(ev),
		},
		{ SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
	);

	manager.start({
		nodeId: "n-sec",
		workspaceId: "ws1",
		cwd: os.homedir(),
		cols: 80,
		rows: 24,
		extraEnv: {
			ORQUESTRA_NODE_ID: "n-sec",
			LD_PRELOAD: "/tmp/evil.so",
			NODE_OPTIONS: "--require /tmp/evil.js",
		},
	});
	assert.equal(spawned[0]!.options.env.ORQUESTRA_NODE_ID, "n-sec");
	assert.equal(spawned[0]!.options.env.LD_PRELOAD, undefined);
	assert.equal(spawned[0]!.options.env.NODE_OPTIONS, undefined);

	// Reinicia a mesma sessão e simula onExit atrasado da sessão antiga
	manager.kill("n-sec");
	manager.start({
		nodeId: "n-sec",
		workspaceId: "ws1",
		cwd: os.homedir(),
		cols: 80,
		rows: 24,
	});
	const countBefore = statusEvents.length;
	spawned[0]!.pty.emitExit(143);
	assert.equal(statusEvents.length, countBefore);
	assert.equal(Object.keys(manager.listActive()).length, 1);
});

test("waitForResponse continua funcionando após replay ultrapassar 120 KB", async () => {
	let activeFake: FakePty | null = null;
	const manager = new PtyManager(
		() => {
			activeFake = new FakePty(300);
			return activeFake;
		},
		{ onData: () => {}, onStatus: () => {} },
	);

	manager.start({ nodeId: "big", workspaceId: "ws1", cwd: os.homedir(), cols: 80, rows: 24 });
	assert.ok(activeFake);
	const fake = activeFake as FakePty;
	fake.emitData("x".repeat(125_000));
	const offset = manager.getOffset("big");
	assert.equal(offset, 125_000);

	setTimeout(() => fake.emitData("RESPOSTA_FINAL_120K"), 40);
	const res = await manager.waitForResponse("big", offset, { idleMs: 120, timeoutMs: 2000, pollMs: 25 });
	assert.equal(res.timedOut, false);
	assert.equal(res.output, "RESPOSTA_FINAL_120K");
});
