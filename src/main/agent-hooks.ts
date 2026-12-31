/**
 * Liga os hooks do Claude Code ao Orquestra sem tocar na configuração do usuário:
 * os hooks vão em um arquivo próprio, somado por `claude --settings <arquivo>`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeUsageStatusLine } from "./agent-usage.ts";
import type { AgentKind } from "../shared/agent-activity.ts";

/** Tempo que um pedido espera a resposta pela Central antes de ficar só no terminal. */
const CLAUDE_WAIT_SECONDS = 6 * 3_600;
/** O Codex esconde a pergunta dele enquanto o hook roda: a espera é curta. */
const CODEX_WAIT_SECONDS = 600;

/** Fora do Orquestra a variável não existe e o comando não faz nada. */
export const hookCommand = (agent: AgentKind): string =>
	`[ -z "$ORQUESTRA_CLI" ] || "$ORQUESTRA_CLI" hook ${agent} 2>/dev/null || true`;

/** Só nos cards de uma equipe: nos demais, a checagem não atrasa nada. */
export const teamHookCommand = (agent: AgentKind): string => `[ -z "$ORQUESTRA_TEAM" ] || ${hookCommand(agent)}`;

/** Maior que a espera por um comando pesado em `team-guard.ts`. */
const GUARD_SECONDS = 600;
const guard = (agent: AgentKind, matcher: string) => ({
	matcher,
	hooks: [{ type: "command", command: teamHookCommand(agent), timeout: GUARD_SECONDS }],
});

/** Aviso em segundo plano: o agente nunca espera por ele. */
const report = (agent: AgentKind, matcher?: string) => [
	{
		...(matcher ? { matcher } : {}),
		hooks: [{ type: "command", command: hookCommand(agent), async: true, timeout: 10 }],
	},
];

/** Pedido que aguarda a decisão do usuário. */
const ask = (agent: AgentKind, timeout: number) => [
	{ hooks: [{ type: "command", command: hookCommand(agent), timeout }] },
];

export const CLAUDE_HOOK_SETTINGS = {
	hooks: {
		SessionStart: report("claude"),
		UserPromptSubmit: report("claude"),
		PreToolUse: [
			...report("claude", "AskUserQuestion|ExitPlanMode"),
			guard("claude", "Bash|Edit|MultiEdit|Write|NotebookEdit"),
		],
		PostToolUseFailure: report("claude", "Bash"),
		PermissionRequest: ask("claude", CLAUDE_WAIT_SECONDS),
		// Leituras ficam de fora: são muitas e não interessam ao histórico.
		PostToolUse: report(
			"claude",
			"Bash|Edit|MultiEdit|Write|NotebookEdit|AskUserQuestion|ExitPlanMode|WebFetch|WebSearch|mcp__.*",
		),
		Notification: report("claude", "permission_prompt|elicitation_dialog"),
		Stop: report("claude"),
		StopFailure: report("claude"),
		Interrupt: report("claude"),
	},
};

export const CODEX_HOOKS = {
	SessionStart: report("codex"),
	UserPromptSubmit: report("codex"),
	PreToolUse: [guard("codex", "Bash|apply_patch")],
	PermissionRequest: ask("codex", CODEX_WAIT_SECONDS),
	PostToolUse: report("codex"),
	Stop: report("codex"),
	Interrupt: [{ hooks: [{ type: "command", command: hookCommand("codex"), timeout: 3 }] }],
};

const agyHook = (timeout: number) => ({
	type: "command",
	command: `if [ -n "$ORQUESTRA_CLI" ]; then "$ORQUESTRA_CLI" hook antigravity; else echo '{}'; fi`,
	timeout,
});
/** O Antigravity espera por todo hook: leituras e buscas ficam de fora. */
const AGY_TOOLS = "run_command|.*(edit|write|replace|create|delete|rename|move|patch).*";

export const ANTIGRAVITY_HOOKS = {
	orquestra: {
		SessionStart: [agyHook(10)],
		PreInvocation: [agyHook(10)],
		PreToolUse: [{ matcher: AGY_TOOLS, hooks: [agyHook(GUARD_SECONDS)] }],
		PostToolUse: [{ matcher: AGY_TOOLS, hooks: [agyHook(10)] }],
		Stop: [agyHook(10)],
	},
};

export const usageDirOf = (userDataDir: string): string => path.join(userDataDir, "agent-usage");

export function writeClaudeHookSettings(
	userDataDir: string,
	claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
): string {
	const file = path.join(userDataDir, "agent-hooks", "claude-settings.json");
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	const statusLine = writeUsageStatusLine(path.dirname(file), usageDirOf(userDataDir), claudeDir);
	fs.writeFileSync(file, JSON.stringify({ ...CLAUDE_HOOK_SETTINGS, statusLine }, null, "\t"), { mode: 0o600 });
	return file;
}

/** O comando abre um Claude Code que avisa o próprio estado. */
export const acceptsClaudeHooks = (command: string): boolean => withClaudeHooks(command, "x") !== command;

/** Acrescenta os hooks a uma sessão interativa do Claude Code; outros comandos ficam intactos. */
export function withClaudeHooks(command: string, settingsFile: string | null): string {
	if (!settingsFile || /(^|\s)--settings\b/.test(command)) return command;
	const match = /^\s*((?:\S*\/)?claude)(?=$|\s+(?:-|["']))/.exec(command);
	if (!match) return command;
	const quoted = `'${settingsFile.replace(/'/g, "'\\''")}'`;
	return `${match[1]} --settings ${quoted}${command.slice(match[0].length)}`;
}
