/** Decide se a memória livre comporta mais um agente. */

import { agentOfCommand, isAgentCommand } from "./agent-resume.ts";

const OPENCODE_MB = 450;
const AGENT_MB = 350;
/** Folga para o sistema e para o que os agentes rodam. */
const RESERVE_MB = 600;
/** Um agente recém-aberto ainda não ocupou a memória dele. */
const WARMUP_MS = 30_000;

export const agentMemoryMb = (command: string): number =>
	agentOfCommand(command) === "opencode" ? OPENCODE_MB : AGENT_MB;

export interface MemoryCheck {
	/** `null` quando não foi possível medir. */
	availableMb: number | null;
	command: string;
	/** Agentes abertos há pouco, com a hora de cada um. */
	opened: ReadonlyArray<{ command: string; at: number }>;
	now: number;
	/** Quem já está na equipe e pode receber o trabalho. */
	team: readonly string[];
}

/** Por que não abrir o agente agora, ou `null` se couber. */
export function memoryRefusal({ availableMb, command, opened, now, team }: MemoryCheck): string | null {
	if (availableMb === null) return null;
	const pending = opened
		.filter(({ at }) => now - at < WARMUP_MS)
		.reduce((sum, agent) => sum + agentMemoryMb(agent.command), 0);
	const agentMb = agentMemoryMb(command);
	if (availableMb - pending >= agentMb + RESERVE_MB) return null;
	const discount = pending ? `, dos quais ${pending} MB são de agentes que acabaram de abrir` : "";
	const reuse = team.length
		? `Entregue o trabalho a um agente que já existe (${team.join(", ")}) ou espere um deles terminar.`
		: "Faça essa parte você mesmo ou espere outro agente terminar.";
	return `Pouca memória para abrir mais um agente: há ${availableMb} MB livres${discount}, e ele precisa de ${agentMb} MB, mais ${RESERVE_MB} MB de reserva para o sistema. ${reuse}`;
}

export class AgentMemory {
	readonly #readAvailableMb: () => number | null;
	#opened: Array<{ command: string; at: number }> = [];

	constructor(readAvailableMb: () => number | null) {
		this.#readAvailableMb = readAvailableMb;
	}

	/** Um terminal abriu; só os de agentes contam. */
	opened(command: string, now = Date.now()): void {
		this.#opened = this.#opened.filter(({ at }) => now - at < WARMUP_MS);
		if (isAgentCommand(command)) this.#opened.push({ command, at: now });
	}

	refusal(command: string, team: readonly string[], now = Date.now()): string | null {
		return memoryRefusal({ availableMb: this.#readAvailableMb(), command, opened: this.#opened, now, team });
	}
}
