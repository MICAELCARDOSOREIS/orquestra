/** Retomada de conversas: qual agente um comando abre e como reabri-lo na mesma sessão. */

import type { AgentKind } from "../shared/agent-activity.ts";

const SAFE_SESSION_ID_RE = /^[a-zA-Z0-9._:-]{4,128}$/;
const AGENT_COMMAND_RE = /^\s*(?:\w+=\S*\s+)*(?:\S*\/)?(claude|codex|opencode|agy)(?=\s|$)(.*)$/s;
/** O comando já escolhe uma conversa: retomar outra mudaria o que ele pede. */
const OWN_SESSION_RE =
	/(^|\s)(--resume|-r|--continue|-c|--session|-s|--session-id|--from-pr|--fork-session|--teleport|--conversation)(?=[\s=]|$)/;

export const isSafeSessionId = (value: unknown): value is string =>
	typeof value === "string" && SAFE_SESSION_ID_RE.test(value);

export function agentOfCommand(command: string): AgentKind | null {
	const program = AGENT_COMMAND_RE.exec(command)?.[1];
	return program === "agy" ? "antigravity" : ((program as AgentKind | undefined) ?? null);
}

/** Outros agentes de terminal conhecidos, sem integração por hooks. */
const OTHER_AGENTS_RE = /^\s*(?:\w+=\S*\s+)*(?:\S*\/)?(gemini|qwen|kimi|kiro-cli|copilot|cursor-agent|aider|goose|amp|crush|hermes)(?=\s|$)/;

/** O comando abre um agente, e não um shell ou programa qualquer. */
export const isAgentCommand = (command: string): boolean =>
	agentOfCommand(command) !== null || OTHER_AGENTS_RE.test(command);

/**
 * Comando que reabre a conversa, ou `null` se isso não for seguro. Um pedido escrito no próprio
 * comando (`claude "faça x"`) seria enviado de novo, então só passam opções.
 */
export function resumeCommand(command: string, sessionId: string | undefined): string | null {
	const match = AGENT_COMMAND_RE.exec(command);
	if (!match || !isSafeSessionId(sessionId)) return null;
	const [, agent, rest = ""] = match;
	if (OWN_SESSION_RE.test(rest) && !(agent === "codex" && !/\s--(last|session)/.test(rest))) return null;
	if (/["'`$;&|<>()\n]/.test(rest)) return null;
	const words = rest.trim().split(/\s+/).filter(Boolean);
	const onlyOptions = words.every(
		(word, i) => word.startsWith("-") || (i > 0 && /^-[^=]*$/.test(words[i - 1]!)),
	);
	if (!onlyOptions) return null;
	const flag = { claude: "--resume", codex: "resume", opencode: "--session", agy: "--conversation" }[agent!];
	return `${command.trim()} ${flag} ${sessionId}`;
}
