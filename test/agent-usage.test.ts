import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { writeClaudeHookSettings } from "../src/main/agent-hooks.ts";
import { parseCodexUsage, readAgentUsage } from "../src/main/agent-usage.ts";

const NOW = 1_800_000_000_000;
const later = NOW / 1000 + 3_600;
const codexLine = (primary: number, resets = later) =>
	JSON.stringify({
		payload: {
			type: "token_count",
			rate_limits: {
				primary: { used_percent: primary, window_minutes: 300, resets_at: resets },
				secondary: { used_percent: 47, window_minutes: 10_080, resets_at: later },
			},
		},
	});

test("o statusLine guarda as cotas por conta e preserva o do usuário", async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-uso d'água-"));
	try {
		const claudeDir = path.join(tmp, "claude");
		fs.mkdirSync(claudeDir);
		fs.writeFileSync(
			path.join(claudeDir, "settings.json"),
			JSON.stringify({ statusLine: { type: "command", command: "printf 'meu: '; wc -c | tr -d ' '", padding: 2 } }),
		);
		const file = writeClaudeHookSettings(tmp, claudeDir);
		const { statusLine } = JSON.parse(fs.readFileSync(file, "utf8"));
		assert.equal(statusLine.padding, 2);
		const run = (input: string, account?: string) =>
			execFileSync("sh", ["-c", statusLine.command], {
				input,
				encoding: "utf8",
				env: { PATH: process.env.PATH, ...(account ? { ORQUESTRA_ACCOUNT: account } : {}) },
			});
		const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.5, resets_at: later }, seven_day: { used_percentage: 41, resets_at: 1 } } });
		assert.equal(run(input), `meu: ${input.length}\n`);
		run(input, "../Trabalho X");
		// Antes da primeira resposta não há cotas: a leitura anterior continua valendo.
		run('{"model":{}}');
		const usage = await readAgentUsage({ usageDir: path.join(tmp, "agent-usage"), codexDir: tmp, accountsDir: path.join(tmp, "nada"), now: NOW });
		assert.deepEqual(usage.map((u) => [u.agent, u.account]), [["claude", "Default"], ["claude", "___Trabalho_X"]].sort());
		assert.deepEqual(usage[0]!.windows, [{ minutes: 300, usedPercent: 23.5, resetsAt: later * 1000 }]);
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("Codex: usa a última cota válida e ignora sessões que não a trazem", async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-uso-"));
	try {
		const day = path.join(tmp, "sessions", "2027", "01", "15");
		fs.mkdirSync(day, { recursive: true });
		fs.writeFileSync(path.join(day, "a.jsonl"), `${codexLine(10)}\n${codexLine(62)}\n{"payload":{"rate_limits":{"primary":null}}}\n`);
		fs.writeFileSync(path.join(day, "b.jsonl"), '{"payload":{"rate_limits":{"primary":null}}}\n');
		const [usage, ...rest] = await readAgentUsage({ usageDir: path.join(tmp, "x"), codexDir: tmp, accountsDir: path.join(tmp, "y"), now: NOW });
		assert.equal(rest.length, 0);
		assert.deepEqual(usage!.windows.map((w) => [w.minutes, w.usedPercent]), [[300, 62], [10_080, 47]]);
		assert.deepEqual(parseCodexUsage(codexLine(100, 5), NOW)!.map((w) => w.minutes), [10_080]);
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});
