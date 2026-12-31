import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
// @ts-expect-error módulo da CLI, sem tipos
import { fromAntigravity, toAntigravity } from "../bin/orquestra-agy-hook.mjs";
import { buildInstructions } from "../src/main/agent-instructions.ts";
import { prepareLaunch } from "../src/main/agent-launch.ts";
import { withClaudeHooks } from "../src/main/agent-hooks.ts";

it("ensina o Maestro a montar a equipe e cada agente a cumprir a própria parte", () => {
	assert.equal(buildInstructions({ name: "Solo", maestro: false }), null);
	assert.match(buildInstructions({ name: "M", maestro: true })!, /orquestra delegate/);
	const member = buildInstructions({
		name: "Testes",
		maestro: false,
		leaderName: "M",
		responsibility: "Cobrir a API",
		role: { name: "QA", prompt: "Seja cético." },
	})!;
	assert.match(member, /Você é "Testes"[\s\S]*Cobrir a API[\s\S]*Quem coordena é "M"[\s\S]*Seja cético\./);
	assert.doesNotMatch(member, /orquestra delegate/);
	assert.match(member, /orquestra board antes de começar e de novo antes de terminar[^]*orquestra board add[^]*porta da variável PORT/);
	assert.match(buildInstructions({ name: "M", maestro: true })!, /antes de delegar, com orquestra board write -/);
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "orq abre'"));
after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
const launch = (command: string, team: "maestro" | "member" | null, env: Record<string, string> = {}, instructions: string | null = "# Regras") =>
	prepareLaunch(command, { dataDir, nodeId: "n/1", instructions, team, env: { HOME: dataDir, ...env } });

/** O que o programa recebe depois que o shell interpreta o comando. */
function received(command: string): string[] {
	const bin = path.join(dataDir, "bin");
	fs.mkdirSync(bin, { recursive: true });
	for (const name of ["claude", "codex", "opencode", "agy"]) {
		fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\0' "$@"\n`, { mode: 0o755 });
	}
	const out = execFileSync("/bin/sh", ["-c", command], { env: { PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
	return out.split("\0").slice(0, -1);
}

it("cada agente aprende ao abrir, pelo meio que aceita", () => {
	const claude = received(launch("claude --model opus", "maestro").command);
	assert.ok(claude.includes("Bash(orquestra delegate:*)"));
	assert.ok(!claude.some((arg) => arg.includes("orquestra ask")), "ask escreve em shells: continua pedindo permissão");
	const file = claude[claude.indexOf("--append-system-prompt-file") + 1]!;
	assert.equal(fs.readFileSync(file, "utf8"), "# Regras");
	assert.deepEqual(claude.slice(-2), ["--model", "opus"]);
	for (const team of ["maestro", "member"] as const) {
		assert.ok(received(launch("claude", team).command).includes("Bash(orquestra board:*)"));
	}
	assert.ok(!received(launch("claude", "member").command).some((arg) => arg.includes("delegate")), "só o Maestro delega");
	assert.match(withClaudeHooks(launch("claude --resume abcd", "maestro").command, "/h.json"), /^claude --settings '\/h\.json' --allowedTools .* --resume abcd$/);

	assert.deepEqual(received(launch("codex resume abcd", "maestro").command), ["-c", "developer_instructions=# Regras", "resume", "abcd"]);

	const opencode = launch("opencode --session s1", "member");
	assert.deepEqual(received(opencode.command), ["--standalone", "--session", "s1"]);
	const config = JSON.parse(opencode.env.OPENCODE_CONFIG_CONTENT!) as { instructions: string[]; plugins: string[] };
	assert.equal(fs.readFileSync(config.instructions[0]!, "utf8"), "# Regras");
	for (const name of ["index.js", "tui.js"]) assert.ok(fs.existsSync(path.join(config.plugins[0]!, name)));
	assert.ok(!launch("opencode", null).env.OPENCODE_CONFIG_CONTENT!.includes("plugins"), "a trava é só da equipe");

	const agy = received(launch("agy", "maestro").command);
	const dir = agy[agy.indexOf("--add-dir") + 1]!;
	assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), "# Regras");
	assert.ok(JSON.parse(fs.readFileSync(path.join(dir, ".agents/hooks.json"), "utf8")).orquestra.PreToolUse);
	assert.ok(agy.includes("--no-server"));
	assert.ok(JSON.parse(agy[agy.indexOf("--settings") + 1]!).permissions.allow.includes("command(orquestra delegate)"));
});

it("não toca em subcomandos nem no que o usuário já escolheu", () => {
	for (const command of ["claude mcp list", "codex exec x", "opencode run x", "agy plugin list", "", "npm test", "gemini", "claude --append-system-prompt x", "codex -c developer_instructions=x"]) {
		assert.deepEqual(launch(command, "maestro"), { command, env: {} }, command);
	}
	assert.deepEqual(launch("claude", "maestro", {}, null), { command: "claude", env: {} });
	assert.deepEqual(launch("opencode", "maestro", { OPENCODE_CONFIG_CONTENT: "{}" }).env, {});
	fs.mkdirSync(path.join(dataDir, ".codex"));
	fs.writeFileSync(path.join(dataDir, ".codex/config.toml"), 'model = "x"\ndeveloper_instructions = "minhas"\n');
	assert.equal(launch("codex", "maestro").command, "codex");
});

it("traduz os hooks do Antigravity", () => {
	const at = { conversationId: "c", rootConversationId: "c", cwd: "/p" };
	const name = (event: object) => fromAntigravity({ ...at, ...event })?.hook_event_name;
	assert.equal(name({ hookEventName: "PreInvocation", invocationNum: 0, lastUserInput: "oi" }), "UserPromptSubmit");
	assert.equal(name({ hookEventName: "PreInvocation", invocationNum: 2 }), undefined);
	assert.equal(name({ hookEventName: "Stop", conversationId: "filho" }), undefined, "subagente não encerra o turno");
	assert.equal(name({ hookEventName: "Stop", terminationReason: "USER_CANCELED" }), "Interrupt");
	assert.equal(name({ hookEventName: "Stop", terminationReason: "ERROR" }), "StopFailure");
	const edit = fromAntigravity({ ...at, hookEventName: "PreToolUse", toolCall: { name: "edit_file", args: { Path: "/p/a", Target: "x", Replacement: "y" } } })!;
	assert.deepEqual([edit.tool_name, edit.tool_input.file_path], ["Edit", "/p/a"]);
	const transcript = path.join(dataDir, "t.jsonl");
	fs.writeFileSync(transcript, ['{"type":"PLANNER_RESPONSE","content":"antes"}', '{"type":"PLANNER_RESPONSE","content":"fim"}', '{"type":"PLANNER_RESPONSE","tool_calls":[]}', '{"type":"GENERIC","content":"z"}'].join("\n"));
	assert.equal(fromAntigravity({ ...at, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", transcriptPath: transcript })!.last_assistant_message, "fim");
	assert.deepEqual(toAntigravity(null), {}, "sem recusa, valem as permissões normais dele");
	assert.deepEqual(toAntigravity({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "não" } }), { decision: "deny", reason: "não" });
});
