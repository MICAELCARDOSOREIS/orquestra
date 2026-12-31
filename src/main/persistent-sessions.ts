/**
 * Sessões que sobrevivem ao fechamento do Orquestra, sobre um servidor tmux exclusivo do perfil.
 *
 * - O servidor usa `-L orquestra-<hash do perfil>`: nunca toca nas sessões tmux do usuário.
 * - Token e caminho do socket são estáveis entre execuções, para que hooks e CLI do agente
 *   que ficou aberto continuem valendo quando o app volta.
 * - O ambiente segue pelo cliente (`update-environment`), nunca pela linha de comando.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { missedTurnsFile } from "./missed-turns.ts";

const NODE_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;
const SESSION_PREFIX = "orq-";
const HISTORY_LINES = 5000;
// `-q` nas opções recentes: um tmux mais antigo mostraria o erro no lugar do terminal.
const TMUX_CONF = [
	"set -g status off",
	"set -g prefix None",
	"set -g prefix2 None",
	"unbind -a",
	"unbind -a -T root",
	"set -g mouse off",
	"set -sg escape-time 0",
	"set -g focus-events on",
	"set -sq extended-keys on",
	"set -gq allow-passthrough on",
	// O Antigravity avisa por ele que espera uma permissão (`terminal-status.ts`).
	'set -asq terminal-features ",*:progressbar"',
	"set -g set-clipboard on",
	`set -g history-limit ${HISTORY_LINES}`,
	'set -g default-terminal "tmux-256color"',
	// Sem tela alternativa no cliente: a rolagem continua sendo a do xterm.js.
	'set -as terminal-overrides ",*:Tc:smcup@:rmcup@"',
	"set -gq window-size latest",
	"set -g destroy-unattached off",
	"",
].join("\n");

/** Guarda o código de saída, que o cliente tmux não repassa. */
const EXIT_WRAPPER = '"$@"; c=$?; printf %s "$c" > "$ORQUESTRA_EXIT_FILE"; exit "$c"';

/**
 * O servidor tmux nasce do primeiro cliente e viveria com os descritores do Electron
 * (GPU, caches, sockets) abertos depois de o app fechar.
 */
const CLOSE_INHERITED =
	'for f in /proc/$$/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] && eval "exec $n>&-"; done 2>/dev/null; ';

/**
 * Cada terminal recebe as próprias variáveis (card, token, porta), e não as do primeiro que abriu o
 * servidor. Vão só os nomes, porque os argumentos aparecem na lista de processos; o tmux busca os
 * valores no cliente. O `*` faria o mesmo, mas só existe em versões recentes.
 */
const OPEN_SESSION =
	`${CLOSE_INHERITED}names=$(compgen -e); ` +
	'exec tmux -L "$1" -f "$2" set -g update-environment "${names//$\'\\n\'/ }" \\; "${@:3}"';

export interface PersistentBackend {
	supports(nodeId: string): boolean;
	/** Histórico anterior à tela atual, quando a sessão já existe. */
	history(nodeId: string): string;
	spawnSpec(nodeId: string, shell: string, command: string, cwd: string): { file: string; args: string[] };
	env(nodeId: string): Record<string, string>;
	kill(nodeId: string): void;
	panePid(nodeId: string): number | undefined;
	takeExitCode(nodeId: string): number | undefined;
}

type TmuxRunner = (args: string[]) => string;

export class PersistentSessions implements PersistentBackend {
	readonly server: string;
	readonly stableSocketPath: string;
	/** Pasta do perfil com os arquivos das sessões. */
	readonly dir: string;
	readonly #conf: string;
	readonly #secret: Buffer;
	readonly #run: TmuxRunner;
	#available: boolean | undefined;

	constructor(profileDir: string, runtimeDir: string, run?: TmuxRunner) {
		const id = crypto.createHash("sha256").update(path.resolve(profileDir)).digest("hex").slice(0, 12);
		this.server = `orquestra-${id}`;
		this.stableSocketPath = path.join(runtimeDir, `orquestra-${id}.sock`);
		this.dir = path.join(profileDir, "persistent");
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		this.#conf = path.join(this.dir, "tmux.conf");
		fs.writeFileSync(this.#conf, TMUX_CONF, { mode: 0o600 });
		this.#secret = readOrCreateSecret(path.join(this.dir, "secret"));
		this.#run =
			run ??
			((args) =>
				execFileSync("tmux", args, {
					encoding: "utf8",
					timeout: 3_000,
					maxBuffer: 8 * 1024 * 1024,
					stdio: ["ignore", "pipe", "ignore"],
				}));
	}

	get available(): boolean {
		if (this.#available === undefined) {
			try {
				this.#available = this.#run(["-V"]).startsWith("tmux");
			} catch {
				this.#available = false;
			}
		}
		return this.#available;
	}

	/** Aponta o caminho estável para o socket desta execução. */
	linkSocket(socketPath: string): void {
		const tmp = `${this.stableSocketPath}.${process.pid}`;
		fs.rmSync(tmp, { force: true });
		fs.symlinkSync(socketPath, tmp);
		fs.renameSync(tmp, this.stableSocketPath);
	}

	supports(nodeId: string): boolean {
		return NODE_ID_RE.test(nodeId) && this.available;
	}

	env(nodeId: string): Record<string, string> {
		return {
			ORQUESTRA_SOCKET: this.stableSocketPath,
			ORQUESTRA_TOKEN: crypto.createHmac("sha256", this.#secret).update(nodeId).digest("hex"),
			ORQUESTRA_EXIT_FILE: this.#exitFile(nodeId),
			ORQUESTRA_TURNS_FILE: missedTurnsFile(this.dir, nodeId),
		};
	}

	spawnSpec(nodeId: string, shell: string, command: string, cwd: string): { file: string; args: string[] } {
		fs.rmSync(this.#exitFile(nodeId), { force: true });
		return {
			file: "bash",
			args: [
				"-c", OPEN_SESSION, "bash", this.server, this.#conf,
				"new-session", "-A", "-s", SESSION_PREFIX + nodeId, "-c", cwd,
				"sh", "-c", EXIT_WRAPPER, "sh", shell, ...(command ? ["-lc", command] : []),
			],
		};
	}

	/** Ids dos cards com sessão viva e o processo raiz de cada um. */
	list(): Map<string, number> {
		const live = new Map<string, number>();
		if (!this.available) return live;
		const output = this.#tmux(["list-panes", "-a", "-F", "#{session_name} #{pane_pid}"]);
		for (const line of output.split("\n")) {
			const [name, pid] = line.trim().split(" ");
			if (name?.startsWith(SESSION_PREFIX) && Number(pid) > 0) {
				live.set(name.slice(SESSION_PREFIX.length), Number(pid));
			}
		}
		return live;
	}

	panePid(nodeId: string): number | undefined {
		return this.list().get(nodeId);
	}

	history(nodeId: string): string {
		if (!this.list().has(nodeId)) return "";
		const text = this.#tmux([
			"capture-pane", "-p", "-e", "-S", `-${HISTORY_LINES}`, "-E", "-1", "-t", this.#target(nodeId),
		]);
		return text ? `${text.replace(/\n/g, "\r\n")}\x1b[0m` : "";
	}

	kill(nodeId: string): void {
		this.#tmux(["kill-session", "-t", this.#target(nodeId)]);
		fs.rmSync(missedTurnsFile(this.dir, nodeId), { force: true });
		fs.rmSync(this.#exitFile(nodeId), { force: true });
	}

	takeExitCode(nodeId: string): number | undefined {
		const file = this.#exitFile(nodeId);
		try {
			const code = Number.parseInt(fs.readFileSync(file, "utf8"), 10);
			fs.rmSync(file, { force: true });
			return Number.isInteger(code) ? code : undefined;
		} catch {
			return undefined;
		}
	}

	/** `=` exige o nome exato; sem ele o tmux aceita prefixos e poderia atingir outro card. */
	#target(nodeId: string): string {
		return `=${SESSION_PREFIX}${nodeId}:`;
	}

	#exitFile(nodeId: string): string {
		return path.join(this.dir, `${nodeId}.exit`);
	}

	/** Falha comum e inofensiva: servidor ainda não iniciado ou sessão já encerrada. */
	#tmux(args: string[]): string {
		try {
			return this.#run(["-L", this.server, "-f", this.#conf, ...args]);
		} catch {
			return "";
		}
	}
}

function readOrCreateSecret(file: string): Buffer {
	try {
		const saved = fs.readFileSync(file);
		if (saved.length === 32) return saved;
	} catch {
		// primeira execução
	}
	const secret = crypto.randomBytes(32);
	fs.writeFileSync(file, secret, { mode: 0o600 });
	return secret;
}
