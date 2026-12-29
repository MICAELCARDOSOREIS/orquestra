import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	buildTerminalEnv,
	clampGrid,
	extractSessionIdFromOutput,
	listProcessTreeFromProc,
	PtyManager,
	type PtyProcess,
	type PtySpawnOptions,
} from "../src/main/pty-manager.ts";
import { MemoryTerminalDataSource } from "../src/renderer/src/features/terminals/infra/MemoryTerminalDataSource.ts";
import { TerminalUseCases } from "../src/renderer/src/features/terminals/usecase/TerminalUseCases.ts";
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

test("listProcessTreeFromProc lê apenas a subárvore do PID raiz em modo leitura", () => {
	const tmpProc = fs.mkdtempSync(path.join(os.tmpdir(), "orq-proc-"));
	try {
		const writeProc = (pid: number, stat: string, cmdline: string) => {
			const dir = path.join(tmpProc, String(pid));
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, "stat"), stat, "utf8");
			fs.writeFileSync(path.join(dir, "cmdline"), cmdline, "utf8");
		};

		writeProc(100, "100 (bash) S 1 100 100 0 -1 4194304", "/bin/bash\0-l\0");
		writeProc(105, "105 (node (worker)) R 100 105 100 0 -1 4194304", "node\0worker.js\0");
		writeProc(110, "110 (sleep) S 105 105 100 0 -1 4194304", "sleep\x0060\x00");
		writeProc(999, "999 (outro) S 1 999 999 0 -1 4194304", "/usr/bin/outro\0");

		const tree = listProcessTreeFromProc(100, tmpProc);
		assert.deepEqual(tree, [
			{ pid: 100, ppid: 1, name: "bash", command: "/bin/bash -l", state: "S", isRoot: true },
			{
				pid: 105,
				ppid: 100,
				name: "node (worker)",
				command: "node worker.js",
				state: "R",
				isRoot: false,
			},
			{ pid: 110, ppid: 105, name: "sleep", command: "sleep 60", state: "S", isRoot: false },
		]);

		assert.deepEqual(listProcessTreeFromProc(404, tmpProc), []);
	} finally {
		fs.rmSync(tmpProc, { recursive: true, force: true });
	}
});

test("PtyManager.listProcesses e TerminalUseCases.listProcesses respeitam escopo do PTY", async () => {
	const queriedPids: number[] = [];
	const manager = new PtyManager(
		() => new FakePty(4321),
		{ onData: () => {}, onStatus: () => {} },
		{ SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
		(rootPid) => {
			queriedPids.push(rootPid);
			return [
				{
					pid: rootPid,
					ppid: 1,
					name: "bash",
					command: "/bin/bash",
					state: "S",
					isRoot: true,
				},
			];
		},
	);

	assert.deepEqual(manager.listProcesses("inexistente"), []);
	assert.deepEqual(queriedPids, []);

	manager.start({ nodeId: "n-proc", workspaceId: "ws1", cwd: os.homedir(), cols: 80, rows: 24 });
	const procs = manager.listProcesses("n-proc");
	assert.equal(procs.length, 1);
	assert.equal(procs[0]?.pid, 4321);
	assert.deepEqual(queriedPids, [4321]);

	const ds = new MemoryTerminalDataSource();
	ds.processesByNode.set("n-proc", procs);
	const useCases = new TerminalUseCases(ds);
	assert.deepEqual(await useCases.listProcesses("   "), []);
	assert.deepEqual(await useCases.listProcesses("n-proc"), procs);
});

test("PtyManager emite ORQUESTRA_TOKEN, valida token, limpa disposables/tmux no kill e captura sessionId real", async () => {
	const disposed: string[] = [];
	const tmuxKills: Array<{ bin: string; args: string[] }> = [];
	const sessionEvents: Array<{ nodeId: string; sessionId: string }> = [];
	const dataEvents: PtyDataEvent[] = [];

	class DisposableFakePty extends FakePty {
		override onData(listener: (data: string) => void): { dispose(): void } {
			super.onData(listener);
			return { dispose: () => disposed.push("data") };
		}
		override onExit(listener: (ev: { exitCode: number }) => void): { dispose(): void } {
			super.onExit(listener);
			return { dispose: () => disposed.push("exit") };
		}
	}

	const spawned: Array<{ opts: PtySpawnOptions; pty: DisposableFakePty }> = [];
	const manager = new PtyManager(
		(_file, _args, opts) => {
			const p = new DisposableFakePty(5000 + spawned.length);
			spawned.push({ opts, pty: p });
			return p;
		},
		{
			onData: (ev) => dataEvents.push(ev),
			onStatus: () => {},
			onSessionId: (ev) => sessionEvents.push({ nodeId: ev.nodeId, sessionId: ev.sessionId }),
		},
		{ SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
		() => [],
		async (bin, args) => {
			tmuxKills.push({ bin, args });
			return { stdout: "", stderr: "" };
		},
	);

	// Sem PTY ativo, validateToken retorna true (compatibilidade com testes/chamadas sem PTY)
	assert.equal(manager.validateToken("sem-pty", undefined), true);

	manager.start({
		nodeId: "n-tok",
		workspaceId: "ws1",
		cwd: os.homedir(),
		cols: 80,
		rows: 24,
		remote: { kind: "tmux", host: "orq" },
	});
	const tok = manager.getToken("n-tok");
	assert.ok(tok && tok.length >= 16);
	assert.equal(spawned[0]!.opts.env.ORQUESTRA_TOKEN, tok);
	assert.equal(manager.validateToken("n-tok", tok), true);
	assert.equal(manager.validateToken("n-tok", "token-errado"), false);
	assert.equal(manager.validateToken("n-tok", undefined), false);

	// Captura real de sessionId para Claude Code e Codex (inclusive com sequências ANSI)
	assert.equal(extractSessionIdFromOutput("\x1b[32mclaude --resume 9a8b7c6d-1234\x1b[0m"), "9a8b7c6d-1234");
	assert.equal(extractSessionIdFromOutput("To continue run: codex resume sess_xyz987"), "sess_xyz987");

	spawned[0]!.pty.emitData("To resume this session run:\r\nclaude --resume abcdef-123456\r\n");
	assert.equal(sessionEvents.length, 1);
	assert.deepEqual(sessionEvents[0], { nodeId: "n-tok", sessionId: "abcdef-123456" });

	// kill() descarta disposables, limpa sessão tmux e ignora onData tardio
	const dataBeforeKill = dataEvents.length;
	manager.kill("n-tok");
	await new Promise((r) => setTimeout(r, 10));
	assert.deepEqual(disposed, ["data", "exit"]);
	assert.deepEqual(tmuxKills, [{ bin: "tmux", args: ["kill-session", "-t", "orq-n-tok"] }]);
	spawned[0]!.pty.emitData("lixo tardio");
	assert.equal(dataEvents.length, dataBeforeKill);
});

test("waitForResponse ignora eco imediato, espera processos filhos ativos, respeita AbortSignal e preserva output em onExit", async () => {
	let childBusy = true;
	const fakes: FakePty[] = [];
	const manager = new PtyManager(
		() => {
			const f = new FakePty(6000 + fakes.length);
			fakes.push(f);
			return f;
		},
		{ onData: () => {}, onStatus: () => {} },
		{ SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
		(rootPid) => {
			const base = [
				{ pid: rootPid, ppid: 1, name: "bash", command: "/bin/bash", state: "S", isRoot: true },
			];
			if (childBusy) {
				base.push({ pid: rootPid + 1, ppid: rootPid, name: "node", command: "node agent.js", state: "R", isRoot: false });
			}
			return base;
		},
	);

	// 1. Eco imediato + processo filho ativo: não encerra antes do filho terminar e produzir resposta real
	manager.start({ nodeId: "w1", workspaceId: "ws1", cwd: os.homedir(), cols: 80, rows: 24 });
	const offset1 = manager.getOffset("w1");
	fakes[0]!.emitData("me diga 42\r\n"); // apenas eco do prompt
	setTimeout(() => {
		fakes[0]!.emitData("Resposta real: 42\r\n");
		childBusy = false;
	}, 180);
	const res1 = await manager.waitForResponse("w1", offset1, {
		echoPrompt: "me diga 42",
		idleMs: 80,
		timeoutMs: 2000,
		pollMs: 25,
	});
	assert.equal(res1.timedOut, false);
	assert.match(res1.output, /Resposta real: 42/);

	// 2. AbortSignal cancela espera imediatamente (usado pelo ask-back)
	childBusy = false;
	const ac = new AbortController();
	const offset2 = manager.getOffset("w1");
	const startedAt = Date.now();
	setTimeout(() => ac.abort(), 50);
	const res2 = await manager.waitForResponse("w1", offset2, {
		idleMs: 500,
		timeoutMs: 5000,
		pollMs: 25,
		signal: ac.signal,
	});
	assert.equal(res2.timedOut, false);
	assert.ok(Date.now() - startedAt < 500);

	// 3. Processo sai logo após emitir resposta: output preservado em #lastExited
	manager.start({ nodeId: "w-exit", workspaceId: "ws1", cwd: os.homedir(), cols: 80, rows: 24 });
	const offset3 = manager.getOffset("w-exit");
	setTimeout(() => {
		fakes[1]!.emitData("SAIDA_ANTES_DE_MORRER");
		fakes[1]!.emitExit(0);
	}, 30);
	const res3 = await manager.waitForResponse("w-exit", offset3, {
		idleMs: 100,
		timeoutMs: 2000,
		pollMs: 20,
	});
	assert.equal(res3.timedOut, false);
	assert.equal(res3.exited, true);
	assert.match(res3.output, /SAIDA_ANTES_DE_MORRER/);
});
