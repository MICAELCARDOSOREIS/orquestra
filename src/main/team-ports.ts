/** Uma porta de desenvolvimento para cada agente da equipe, a mesma enquanto o card existir. */

import fs from "node:fs";
import path from "node:path";

export const FIRST_PORT = 3100;
export const LAST_PORT = 3999;

/** Portas com alguém escutando, do conteúdo de `/proc/net/tcp` e `tcp6`. */
export function parseListening(raw: string): number[] {
	const ports: number[] = [];
	for (const line of raw.split("\n")) {
		const [, local, , state] = line.trim().split(/\s+/);
		// 0A: LISTEN.
		if (state === "0A" && local) ports.push(Number.parseInt(local.split(":")[1] ?? "", 16));
	}
	return ports.filter(Number.isInteger);
}

function readListening(): Set<number> {
	const ports = new Set<number>();
	for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
		try {
			for (const port of parseListening(fs.readFileSync(file, "utf8"))) ports.add(port);
		} catch {
			// Sem essa leitura, resta não repetir entre os cards.
		}
	}
	return ports;
}

export class TeamPorts {
	readonly #file: string;
	readonly #listening: () => Set<number>;
	#ports = new Map<string, number>();

	constructor(file: string, listening: () => Set<number> = readListening) {
		this.#file = file;
		this.#listening = listening;
		try {
			const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
			for (const [nodeId, port] of Object.entries(parsed)) {
				const valid = Number.isInteger(port) && port >= FIRST_PORT && port <= LAST_PORT;
				if (valid && ![...this.#ports.values()].includes(port)) this.#ports.set(nodeId, port);
			}
		} catch {
			// Primeira vez ou arquivo ilegível.
		}
	}

	/** `cards` são os que ainda existem: as portas dos demais voltam a ficar livres. */
	portFor(nodeId: string, cards: Iterable<string>): number | null {
		const known = this.#ports.get(nodeId);
		if (known) return known;
		const alive = new Set(cards);
		for (const id of this.#ports.keys()) if (!alive.has(id)) this.#ports.delete(id);
		const taken = new Set([...this.#ports.values(), ...this.#listening()]);
		for (let port = FIRST_PORT; port <= LAST_PORT; port++) {
			if (taken.has(port)) continue;
			this.#ports.set(nodeId, port);
			this.#save();
			return port;
		}
		return null;
	}

	#save(): void {
		try {
			const tmp = `${this.#file}.tmp`;
			fs.mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
			fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.#ports)), { mode: 0o600 });
			fs.renameSync(tmp, this.#file);
		} catch (err) {
			console.error("[agentes] não foi possível gravar as portas da equipe:", err);
		}
	}
}

/** A porta escolhida pelo usuário no card, por ambiente ou no próprio comando, prevalece. */
export function portEnv(
	command: string,
	env: Record<string, string | undefined>,
	assign: () => number | null,
): Record<string, string> {
	const own = env.PORT || /^\s*(?:\w+=\S*\s+)*?PORT=["']?(\d+)/.exec(command)?.[1];
	if (own) return { ORQUESTRA_PORT: own };
	const port = assign();
	return port ? { PORT: String(port), ORQUESTRA_PORT: String(port) } : {};
}
