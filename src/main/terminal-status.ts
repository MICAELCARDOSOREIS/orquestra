/**
 * Estado que o próprio agente informa pelo terminal (OSC 7501). O Antigravity o usa para dizer que
 * espera uma permissão ou resposta, o que os hooks dele não avisam. O tmux descarta esse aviso, mas
 * repassa o indicador de progresso (OSC 9;4), que diz o mesmo com menos detalhes.
 */

import { agentOfCommand } from "./agent-resume.ts";

const PREFIXES = ["\x1b]7501;", "\x1b]9;4;"];
const STATUS_RE = /\x1b\](7501|9;4);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
/** Um aviso leva título e mensagem; além disso, o começo de um aviso cortado não interessa. */
const MAX_PARTIAL_CHARS = 4_096;

export class TerminalStatusReader {
	readonly #progress: boolean;
	#partial = "";

	/** `progress`: lê também o indicador de progresso. Em outros programas, ele não fala de permissão. */
	constructor(progress = false) {
		this.#progress = progress;
	}

	/** O agente espera o usuário? `null` se este trecho da saída não diz nada. */
	read(data: string): boolean | null {
		if (!this.#partial && !data.includes("\x1b")) return null;
		const text = this.#partial + data;
		let blocked: boolean | null = null;
		let end = 0;
		for (const match of text.matchAll(STATUS_RE)) {
			end = match.index + match[0].length;
			const fields = match[2] ?? "";
			if (match[1] === "7501") {
				const state = /(?:^|:)state=(\w+)/.exec(fields)?.[1];
				if (state) blocked = state === "blocked";
			} else if (this.#progress && /^[0-4]/.test(fields)) {
				// 4 é o alerta: precisa de atenção.
				blocked = fields.startsWith("4");
			}
		}
		// O aviso pode chegar dividido entre dois trechos.
		const rest = text.slice(end);
		const open = Math.max(...PREFIXES.map((prefix) => rest.lastIndexOf(prefix)));
		const from = open >= 0 ? open : rest.lastIndexOf("\x1b");
		const tail = from >= 0 ? rest.slice(from) : "";
		const unfinished = open >= 0 || PREFIXES.some((prefix) => prefix.startsWith(tail));
		this.#partial = tail && unfinished && tail.length <= MAX_PARTIAL_CHARS ? tail : "";
		return blocked;
	}
}

/** O Antigravity só informa o estado a terminais que reconhece; o que o usuário definiu prevalece. */
export function statusEnv(command: string, env: Record<string, string | undefined>): Record<string, string> {
	if (!usesProgress(command)) return {};
	return Object.fromEntries(
		["AGY_CLI_OSC7501", "AGY_CLI_OSC94"].filter((name) => !env[name]).map((name) => [name, "on"]),
	);
}

export const usesProgress = (command: string): boolean => agentOfCommand(command) === "antigravity";
