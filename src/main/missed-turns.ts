/**
 * Avisos de turno que o agente de uma sessão persistente deu com o Orquestra fechado.
 * Quem os grava é o próprio hook (`bin/orquestra-cli.mjs` e o plugin do OpenCode), quando o socket não responde.
 */

import fs from "node:fs";
import path from "node:path";
import { AGENT_KINDS, type AgentKind } from "../shared/agent-activity.ts";

const SUFFIX = ".turns";
const NODE_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;
/** Maior que o limite de quem grava: além disso, o arquivo não é nosso. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

export interface MissedTurn {
	nodeId: string;
	at: number;
	agent: AgentKind;
	event: Record<string, unknown>;
}

export const missedTurnsFile = (dir: string, nodeId: string): string => path.join(dir, `${nodeId}${SUFFIX}`);

function parseLine(nodeId: string, line: string): MissedTurn | null {
	try {
		const { at, agent: kind, event } = JSON.parse(line) as Record<string, unknown>;
		const agent = AGENT_KINDS.find((item) => item === kind);
		if (typeof at !== "number" || !agent || !event || typeof event !== "object" || Array.isArray(event)) return null;
		return { nodeId, at, agent, event: event as Record<string, unknown> };
	} catch {
		return null;
	}
}

/** Lê e apaga os avisos guardados, do mais antigo ao mais novo. */
export function takeMissedTurns(dir: string): MissedTurn[] {
	const found: MissedTurn[] = [];
	let names: string[] = [];
	try {
		names = fs.readdirSync(dir).filter((name) => name.endsWith(SUFFIX));
	} catch {
		return found;
	}
	for (const name of names) {
		const nodeId = name.slice(0, -SUFFIX.length);
		const file = path.join(dir, name);
		try {
			const stat = fs.lstatSync(file);
			if (NODE_ID_RE.test(nodeId) && stat.isFile() && stat.size <= MAX_FILE_BYTES) {
				for (const line of fs.readFileSync(file, "utf8").split("\n")) {
					const missed = line ? parseLine(nodeId, line) : null;
					if (missed) found.push(missed);
				}
			}
			fs.rmSync(file, { force: true });
		} catch (err) {
			console.error("[agentes] aviso guardado ilegível:", err);
		}
	}
	return found.sort((a, b) => a.at - b.at);
}
