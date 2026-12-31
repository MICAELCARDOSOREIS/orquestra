/**
 * Como cada agente aprende o que precisa ao abrir. Tudo vale só para a sessão do card: nem o projeto
 * nem a configuração do usuário são alterados.
 *
 * - Claude Code: `--append-system-prompt-file`.
 * - Codex: `developer_instructions`.
 * - OpenCode: configuração por variável de ambiente, com a trava da equipe em um plugin.
 * - Antigravity: uma pasta extra de trabalho, com as instruções e os hooks.
 */

import fs from "node:fs";
import path from "node:path";
import type { AgentKind } from "../shared/agent-activity.ts";
import { ANTIGRAVITY_HOOKS } from "./agent-hooks.ts";
import { agentOfCommand } from "./agent-resume.ts";
import { OPENCODE_TEAM_FILES } from "./opencode-plugin.ts";

export type TeamPart = "maestro" | "member";

/** Só o que cada um usa para trabalhar em equipe; `ask` escreve em shells e continua pedindo permissão. */
const TOOLS: Record<TeamPart, readonly string[]> = {
	maestro: ["delegate", "task", "list", "files", "board"],
	member: ["files", "reply", "board"],
};

export interface AgentLaunch {
	command: string;
	env: Record<string, string>;
}

export interface LaunchOptions {
	/** Pasta do Orquestra para arquivos dos agentes. */
	dataDir: string;
	nodeId: string;
	instructions: string | null;
	team: TeamPart | null;
	/** Ambiente em que o agente vai abrir. */
	env: Record<string, string | undefined>;
}

const quote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

/** Separa o programa das opções; `null` em subcomandos, que não abrem uma conversa. */
function splitInteractive(command: string): { kind: AgentKind; bin: string; rest: string } | null {
	const kind = agentOfCommand(command);
	const match = /^\s*((?:\w+=\S*\s+)*(?:\S*\/)?(?:claude|codex|opencode|agy))(?=$|\s+(?:-|["']|resume\b))/.exec(command);
	return kind && match ? { kind, bin: match[1]!, rest: command.slice(match[0].length) } : null;
}

/** O agente recebe as instruções ao abrir. O Codex fica de fora: a configuração do usuário pode prevalecer. */
export const learnsAtLaunch = (command: string): boolean => {
	const kind = splitInteractive(command)?.kind;
	return kind !== undefined && kind !== "codex";
};

function write(dir: string, files: Record<string, string>): void {
	for (const [name, content] of Object.entries(files)) {
		const file = path.join(dir, name);
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.writeFileSync(file, content, { mode: 0o600 });
	}
}

/** O que o usuário já escolheu no comando ou no ambiente prevalece. */
export function prepareLaunch(command: string, options: LaunchOptions): AgentLaunch {
	const { dataDir, nodeId, instructions, team, env } = options;
	const unchanged = { command, env: {} };
	const parts = splitInteractive(command);
	if (!instructions || !parts) return unchanged;
	const { kind, bin, rest } = parts;
	const dir = path.join(dataDir, "agent-hooks", "instructions", nodeId.replace(/[^\w-]/g, "_"));
	const file = path.join(dir, "AGENTS.md");

	switch (kind) {
		case "claude": {
			if (/\s--(append-)?system-prompt\b/.test(rest)) return unchanged;
			write(dir, { "AGENTS.md": instructions });
			// `--allowedTools` aceita vários valores: precisa vir antes de outra opção, nunca do pedido.
			const tools =
				team && !/\s--allowed-?tools\b/i.test(rest)
					? ` --allowedTools ${TOOLS[team].map((action) => quote(`Bash(orquestra ${action}:*)`)).join(" ")}`
					: "";
			return { command: `${bin}${tools} --append-system-prompt-file ${quote(file)}${rest}`, env: {} };
		}
		case "codex": {
			if (/developer_instructions/.test(rest) || setsCodexInstructions(env)) return unchanged;
			write(dir, { "AGENTS.md": instructions });
			return { command: `${bin} -c "developer_instructions=$(cat ${quote(file)})"${rest}`, env: {} };
		}
		case "opencode": {
			if (env.OPENCODE_CONFIG_CONTENT) return unchanged;
			const plugin = path.join(dataDir, "agent-hooks", "opencode-equipe");
			write(dir, { "AGENTS.md": instructions });
			if (team) write(plugin, OPENCODE_TEAM_FILES);
			// O servidor comum a todas as janelas não sabe de qual card veio cada ação.
			const standalone = /\s--(standalone|server)\b/.test(rest) ? "" : " --standalone";
			return {
				command: `${bin}${standalone}${rest}`,
				env: {
					OPENCODE_CONFIG_CONTENT: JSON.stringify({
						instructions: [file],
						...(team ? { plugins: [plugin] } : {}),
					}),
				},
			};
		}
		case "antigravity": {
			write(dir, {
				"AGENTS.md": instructions,
				".agents/hooks.json": JSON.stringify(ANTIGRAVITY_HOOKS, null, "\t"),
			});
			// Pelo mesmo motivo do OpenCode.
			const own = /\s--(no-server|server|remote-agent)\b/.test(rest) ? "" : " --no-server";
			const settings =
				team && !/\s--settings\b/.test(rest)
					? ` --settings ${quote(JSON.stringify({ permissions: { allow: TOOLS[team].map((action) => `command(orquestra ${action})`) } }))}`
					: "";
			return { command: `${bin}${own}${settings} --add-dir ${quote(dir)}${rest}`, env: {} };
		}
	}
}

/** Passar a opção substituiria as instruções que o usuário escreveu na configuração do Codex. */
function setsCodexInstructions(env: LaunchOptions["env"]): boolean {
	const home = env.CODEX_HOME || path.join(env.HOME ?? "", ".codex");
	try {
		return /^\s*developer_instructions\s*=/m.test(fs.readFileSync(path.join(home, "config.toml"), "utf8"));
	} catch {
		return false;
	}
}
