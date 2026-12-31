import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as nodePty from "node-pty";
import { PersistentSessions } from "../src/main/persistent-sessions.ts";
import { PtyManager } from "../src/main/pty-manager.ts";

const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "orq-persist-"));
const waitFor = async (check: () => boolean, what: string) => {
	// Até 20 s, com folga para uma máquina sobrecarregada.
	for (let i = 0; i < 400; i++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.fail(`tempo esgotado: ${what}`);
};

test("token e socket são estáveis no perfil e diferentes entre cards e perfis", () => {
	const dir = tmpDir();
	const other = tmpDir();
	const first = new PersistentSessions(dir, dir);
	const again = new PersistentSessions(dir, dir);
	assert.equal(first.env("a").ORQUESTRA_TOKEN, again.env("a").ORQUESTRA_TOKEN);
	assert.notEqual(first.env("a").ORQUESTRA_TOKEN, first.env("b").ORQUESTRA_TOKEN);
	assert.notEqual(first.env("a").ORQUESTRA_TOKEN, new PersistentSessions(other, dir).env("a").ORQUESTRA_TOKEN);
	assert.equal(first.stableSocketPath, again.stableSocketPath);
	assert.equal(fs.statSync(path.join(dir, "persistent", "secret")).mode & 0o777, 0o600);
	first.linkSocket("/tmp/um.sock");
	again.linkSocket("/tmp/dois.sock");
	assert.equal(fs.readlinkSync(first.stableSocketPath), "/tmp/dois.sock");
});

test("sem tmux ou com id fora do padrão, o terminal comum continua sendo usado", () => {
	const dir = tmpDir();
	const missing = new PersistentSessions(dir, dir, () => {
		throw new Error("ENOENT");
	});
	assert.equal(missing.supports("a"), false);
	assert.equal(missing.list().size, 0);
	const ok = new PersistentSessions(dir, dir, () => "tmux 3.8a");
	assert.equal(ok.supports("a"), true);
	assert.equal(ok.supports("a:b"), false);
	assert.ok(!JSON.stringify(ok.spawnSpec("a", "/bin/sh", "x", "/")).includes(ok.env("a").ORQUESTRA_TOKEN!));
});

test("cada terminal recebe as próprias variáveis, e não as do primeiro que abriu o servidor", { skip: !hasTmux }, async () => {
	const dir = tmpDir();
	const backend = new PersistentSessions(dir, dir);
	const manager = new PtyManager(
		(file, args, options) => nodePty.spawn(file, args, options),
		{ onData: () => {}, onStatus: () => {} },
		{ ...process.env, SHELL: "/bin/sh" },
		undefined,
		undefined,
		backend,
	);
	try {
		for (const [nodeId, marca] of [["n1", "um"], ["n2", "dois"]] as const) {
			const extraEnv = { MARCA: marca, ...backend.env(nodeId) };
			manager.start({ nodeId, workspaceId: "w", cwd: dir, cols: 200, rows: 10, persistent: true, extraEnv });
			await waitFor(() => backend.list().has(nodeId), `sessão ${nodeId}`);
			manager.write(nodeId, "echo [$MARCA] [$ORQUESTRA_TOKEN]\r");
			const esperado = `[${marca}] [${backend.env(nodeId).ORQUESTRA_TOKEN}]`;
			await waitFor(() => manager.getReplay(nodeId).includes(esperado), `variáveis de ${nodeId}`);
		}
	} finally {
		manager.killAll();
		spawnSync("tmux", ["-L", backend.server, "kill-server"]);
	}
});

test("sessão sobrevive ao fechamento, volta com histórico e termina de verdade ao ser encerrada", { skip: !hasTmux }, async () => {
	const dir = tmpDir();
	const backend = new PersistentSessions(dir, dir);
	const exits: Array<number | undefined> = [];
	const create = () =>
		new PtyManager(
			(file, args, options) => nodePty.spawn(file, args, options),
			{ onData: () => {}, onStatus: (ev) => ev.status === "exited" && exits.push(ev.exitCode) },
			{ ...process.env, SHELL: "/bin/sh" },
			undefined,
			undefined,
			backend,
		);
	const req = { nodeId: "n1", workspaceId: "w", cwd: dir, cols: 80, rows: 10, persistent: true };
	try {
		const before = create();
		assert.equal(before.start({ ...req, extraEnv: { MARCA: "env-ok" } }).ok, true);
		await waitFor(() => backend.list().has("n1"), "sessão criada");
		before.write("n1", "echo $MARCA; for i in $(seq 1 40); do echo linha-$i; done\r");
		await waitFor(() => before.getReplay("n1").includes("linha-40"), "saída");
		assert.match(before.getReplay("n1"), /env-ok/);
		const shellPid = before.listProcesses("n1")[0]!.pid;
		assert.equal(before.listProcesses("n1").length, 1, "shell parado não conta como trabalho");

		before.killAll({ detach: true });
		assert.ok(backend.list().has("n1"), "continua viva");

		const after = create();
		const res = after.start(req);
		assert.match(res.replay ?? "", /linha-3\r?\n/);
		assert.equal(after.listProcesses("n1")[0]!.pid, shellPid, "mesmo processo");

		after.write("n1", "exit 7\r");
		await waitFor(() => exits.length > 0, "saída do shell");
		assert.deepEqual(exits, [7]);
		assert.equal(backend.list().has("n1"), false);

		after.start(req);
		await waitFor(() => backend.list().has("n1"), "segunda sessão");
		after.kill("n1");
		assert.equal(backend.list().has("n1"), false, "encerrar remove a sessão");

		after.start(req);
		await waitFor(() => backend.list().has("n1"), "terceira sessão");
		after.killAll();
		assert.equal(backend.list().has("n1"), false, "sem detach, sair encerra");
	} finally {
		spawnSync("tmux", ["-L", backend.server, "kill-server"]);
	}
});
