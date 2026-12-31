import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { missedTurnsFile, takeMissedTurns } from "../src/main/missed-turns.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-turnos-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const hook = (nodeId: string, event: object, env: Record<string, string> = {}) => {
	const res = spawnSync(process.execPath, [path.resolve("bin/orquestra-cli.mjs"), "hook", "claude"], {
		input: JSON.stringify(event),
		encoding: "utf8",
		env: {
			PATH: process.env.PATH,
			ORQUESTRA_SOCKET: path.join(dir, "fechado.sock"),
			ORQUESTRA_NODE_ID: nodeId,
			ORQUESTRA_TOKEN: "t",
			...env,
		},
	});
	assert.deepEqual([res.status, res.stdout, res.stderr], [0, "", ""], "o agente não percebe nada");
};

test("com o app fechado, o hook guarda só os avisos de turno e a abertura os consome uma vez", () => {
	const env = { ORQUESTRA_TURNS_FILE: missedTurnsFile(dir, "api") };
	hook("api", { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "segredo" } }, env);
	assert.equal(fs.existsSync(env.ORQUESTRA_TURNS_FILE), false);
	hook("api", { hook_event_name: "Stop", prompt_id: "t1", last_assistant_message: "pronto", cwd: "/x", background_tasks: [{ command: "npm run dev" }] }, env);
	hook("api", { hook_event_name: "UserPromptSubmit", prompt_id: "t2", prompt: "texto do usuário" }, env);
	assert.equal(fs.statSync(env.ORQUESTRA_TURNS_FILE).mode & 0o777, 0o600);
	assert.doesNotMatch(fs.readFileSync(env.ORQUESTRA_TURNS_FILE, "utf8"), /texto do usuário|npm run dev/);
	const missed = takeMissedTurns(dir);
	assert.deepEqual(missed.map((m) => [m.nodeId, m.agent, m.event.hook_event_name, m.event.prompt_id]), [
		["api", "claude", "Stop", "t1"],
		["api", "claude", "UserPromptSubmit", "t2"],
	]);
	assert.equal(missed[0]!.event.last_assistant_message, "pronto");
	assert.deepEqual(takeMissedTurns(dir), []);
});

test("fora de uma sessão persistente nada é gravado", () => {
	hook("api", { hook_event_name: "Stop" });
	assert.deepEqual(fs.readdirSync(dir), []);
});

test("linhas inválidas, nomes estranhos e atalhos são ignorados", () => {
	const good = JSON.stringify({ at: 5, agent: "codex", event: { hook_event_name: "Stop" } });
	fs.writeFileSync(missedTurnsFile(dir, "b"), `{quebrado\nnull\n{"at":"x"}\n{"at":1,"agent":"outro","event":{}}\n${good}\n`);
	fs.writeFileSync(path.join(dir, "a b.turns"), `${good}\n`);
	fs.writeFileSync(path.join(dir, "alheio"), `${good}\n`);
	fs.symlinkSync(path.join(dir, "alheio"), missedTurnsFile(dir, "c"));
	assert.deepEqual(takeMissedTurns(dir).map((m) => [m.nodeId, m.at]), [["b", 5]]);
	assert.deepEqual(fs.readdirSync(dir), ["alheio"], "o arquivo apontado pelo atalho fica");
	assert.deepEqual(takeMissedTurns(path.join(dir, "nao-existe")), []);
});
