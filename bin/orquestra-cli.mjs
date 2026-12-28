#!/usr/bin/env node
/**
 * CLI oficial do Orquestra (Node 24, zero dependências externas).
 * Comunica-se com o processo principal via Unix Domain Socket (NDJSON)
 * usando as variáveis de ambiente ORQUESTRA_SOCKET e ORQUESTRA_NODE_ID.
 */

import net from "node:net";
import process from "node:process";

const HELP_TEXT = `Orquestra CLI — Controle do canvas espacial, agentes, floors, rotinas e partituras.

Variáveis de ambiente:
  ORQUESTRA_SOCKET    Caminho do Unix Domain Socket do Orquestra (obrigatório)
  ORQUESTRA_NODE_ID   Identificador do card/terminal chamador (opcional)

Opções globais:
  --socket <caminho>  Sobrescreve ORQUESTRA_SOCKET
  --node <id>         Sobrescreve ORQUESTRA_NODE_ID
  --workspace <ref>   Workspace alvo (id ou nome)
  --json              Exibe a resposta bruta em JSON
  -h, --help          Exibe esta ajuda em português

Comandos disponíveis:
  list [--floor <id>]
      Lista você, cards conectados, demais cards e conexões do workspace.

  ask <alvo> <prompt> [--raw]
      Envia um prompt (ou entrada bruta com --raw) para um terminal alvo.

  check <alvo> [--lines <n>]
      Lê as últimas linhas do buffer de saída de um terminal alvo.

  notify <mensagem> [--title <titulo>]
      Envia uma notificação ao usuário.

  recruit <nome> [--preset <id>] [--command <cmd>] [--role <id>] [--floor <id>]
                 [--accent <hex>] [--no-connect]
      Cria um novo card de terminal no canvas (conectado ao chamador por padrão).

  dismiss <alvo>
      Encerra e remove um card do canvas.

  connect [de] <para> [--band <nome>] [--disconnect]
      Conecta (ou desconecta com --disconnect) dois cards no canvas.

  arrange <alvo> [--name <novo>] [--x <n>] [--y <n>] [--width <n>] [--height <n>]
                 [--accent <hex>] [--stack <nome>] [--floor <id>]
      Renomeia, reposiciona, redimensiona ou estiliza um card.

  note create <nome> [conteudo] [--locked] [--stack <nome>] [--accent <hex>] [--no-connect]
  note read <alvo> [linhaInicial] [qtdLinhas]
  note write <alvo> <conteudo>
  note edit <alvo> <textoAntigo> <textoNovo> [--all]
  note delete <alvo>
      Gerencia notas Markdown no canvas.

  portal create <url> [--name <nome>] [--accent <hex>] [--no-connect]
  portal navigate <alvo> <url>
  portal close <alvo>
      Gerencia portais web no canvas.

  workspace list
  workspace create <nome> <diretorio> [--space <id>] [--color <hex>] [--activate]
  workspace rename <alvo> <novoNome>
  workspace unload [alvo]
      Gerencia workspaces e descarga de PTYs inativos.

  floor list
  floor create <nome> [--branch <branch>] [--no-git] [--activate]
  floor status [alvo] [--state <idle|working|blocked|review|done>] [--text <texto>]
               [--progress <progresso>] [--activate]
  floor land <alvo> [--into <branch>] [--delete-branch]
  floor delete <alvo> [--keep-branch]
      Gerencia floors (git worktree ou pastas locais com --no-git).

  routine list
  routine create <nome> <comando> (--every <seg> | --daily <HH:MM> | --weekly <dias> <HH:MM> | --once <iso>)
                 [--target <nodeId>] [--pre-run <cmd>] [--reminder] [--notify]
                 [--no-skip-if-busy] [--max-runs <n>] [--disabled]
  routine enable <alvo>
  routine disable <alvo>
  routine run <alvo>
  routine delete <alvo>
      Gerencia rotinas agendadas e lembretes.

  partitura list [--scope <global|workspace>]
  partitura create <nome> [--description <texto>] [--scope <global|workspace>] [--floor <id>]
  partitura insert <alvo> [--floor <id>] [--offset-x <n>] [--offset-y <n>]
  partitura delete <alvo>
      Gerencia partituras (templates reutilizáveis de cards e conexões).
`;

const VALUE_FLAGS = new Set([
	"--socket",
	"--node",
	"--workspace",
	"--floor",
	"--lines",
	"--title",
	"--preset",
	"--command",
	"--role",
	"--accent",
	"--band",
	"--name",
	"--x",
	"--y",
	"--width",
	"--height",
	"--stack",
	"--space",
	"--color",
	"--branch",
	"--state",
	"--text",
	"--progress",
	"--into",
	"--every",
	"--daily",
	"--once",
	"--target",
	"--pre-run",
	"--max-runs",
	"--description",
	"--scope",
	"--offset-x",
	"--offset-y",
]);

function parseArgv(argv) {
	const positionals = [];
	const flags = {};
	let weeklyDays;
	let weeklyTime;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--weekly") {
			weeklyDays = argv[++i];
			weeklyTime = argv[++i];
			continue;
		}
		if (VALUE_FLAGS.has(arg)) {
			flags[arg.slice(2)] = argv[++i];
			continue;
		}
		if (arg.startsWith("--")) {
			flags[arg.slice(2)] = true;
			continue;
		}
		if (arg === "-h") {
			flags.help = true;
			continue;
		}
		positionals.push(arg);
	}

	if (weeklyDays !== undefined) {
		flags.weeklyDays = weeklyDays;
		flags.weeklyTime = weeklyTime;
	}

	return { positionals, flags };
}

function toNum(val) {
	if (val === undefined || val === true) return undefined;
	const n = Number(val);
	return Number.isFinite(n) ? n : undefined;
}

function buildRequest(positionals, flags) {
	const [action, sub, ...rest] = positionals;
	const baseParams = {};
	if (typeof flags.workspace === "string") baseParams.workspaceId = flags.workspace;

	switch (action) {
		case "list":
			return {
				action: "list",
				params: {
					...baseParams,
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};

		case "ask": {
			const target = sub;
			const prompt = rest.join(" ");
			return {
				action: "ask",
				params: { ...baseParams, target, prompt, raw: Boolean(flags.raw) },
			};
		}

		case "check":
			return {
				action: "check",
				params: {
					...baseParams,
					target: sub,
					...(toNum(flags.lines) !== undefined ? { lines: toNum(flags.lines) } : {}),
				},
			};

		case "notify": {
			const message = [sub, ...rest].filter(Boolean).join(" ");
			return {
				action: "notify",
				params: {
					message,
					...(typeof flags.title === "string" ? { title: flags.title } : {}),
				},
			};
		}

		case "recruit":
			return {
				action: "recruit",
				params: {
					...baseParams,
					name: sub,
					...(typeof flags.preset === "string" ? { preset: flags.preset } : {}),
					...(typeof flags.command === "string" ? { command: flags.command } : {}),
					...(typeof flags.role === "string" ? { roleId: flags.role } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(flags["no-connect"] ? { connectToCaller: false } : {}),
				},
			};

		case "dismiss":
			return { action: "dismiss", params: { ...baseParams, target: sub } };

		case "connect": {
			const hasTwo = rest.length >= 1;
			return {
				action: "connect",
				params: {
					...baseParams,
					...(hasTwo ? { from: sub, to: rest[0] } : { to: sub }),
					...(typeof flags.band === "string" ? { bandName: flags.band } : {}),
					...(flags.disconnect ? { disconnect: true } : {}),
				},
			};
		}

		case "arrange":
			return {
				action: "arrange",
				params: {
					...baseParams,
					target: sub,
					...(typeof flags.name === "string" ? { name: flags.name } : {}),
					...(toNum(flags.x) !== undefined ? { x: toNum(flags.x) } : {}),
					...(toNum(flags.y) !== undefined ? { y: toNum(flags.y) } : {}),
					...(toNum(flags.width) !== undefined ? { width: toNum(flags.width) } : {}),
					...(toNum(flags.height) !== undefined ? { height: toNum(flags.height) } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};

		case "note": {
			if (sub === "create") {
				return {
					action: "note",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						content: rest.slice(1).join(" "),
						locked: Boolean(flags.locked),
						...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "read") {
				return {
					action: "note",
					subaction: "read",
					params: {
						...baseParams,
						target: rest[0],
						...(toNum(rest[1]) !== undefined ? { startLine: toNum(rest[1]) } : {}),
						...(toNum(rest[2]) !== undefined ? { lineCount: toNum(rest[2]) } : {}),
					},
				};
			}
			if (sub === "write") {
				return {
					action: "note",
					subaction: "write",
					params: { ...baseParams, target: rest[0], content: rest.slice(1).join(" ") },
				};
			}
			if (sub === "edit") {
				return {
					action: "note",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						oldText: rest[1],
						newText: rest[2],
						replaceAll: Boolean(flags.all),
					},
				};
			}
			return { action: "note", subaction: sub, params: { ...baseParams, target: rest[0] } };
		}

		case "portal": {
			if (sub === "create") {
				return {
					action: "portal",
					subaction: "create",
					params: {
						...baseParams,
						url: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "navigate") {
				return {
					action: "portal",
					subaction: "navigate",
					params: { ...baseParams, target: rest[0], url: rest[1] },
				};
			}
			return { action: "portal", subaction: sub, params: { ...baseParams, target: rest[0] } };
		}

		case "workspace": {
			if (sub === "create") {
				return {
					action: "workspace",
					subaction: "create",
					params: {
						name: rest[0],
						rootDir: rest[1],
						...(typeof flags.space === "string" ? { spaceId: flags.space } : {}),
						...(typeof flags.color === "string" ? { folderColor: flags.color } : {}),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "rename") {
				return {
					action: "workspace",
					subaction: "rename",
					params: { target: rest[0], name: rest[1] },
				};
			}
			return {
				action: "workspace",
				subaction: sub,
				params: { ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "floor": {
			if (sub === "create") {
				return {
					action: "floor",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						...(typeof flags.branch === "string" ? { branch: flags.branch } : {}),
						noGit: Boolean(flags["no-git"]),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "status") {
				return {
					action: "floor",
					subaction: "status",
					params: {
						...baseParams,
						...(rest[0] ? { target: rest[0] } : {}),
						...(typeof flags.state === "string" ? { statusState: flags.state } : {}),
						...(typeof flags.text === "string" ? { statusText: flags.text } : {}),
						...(typeof flags.progress === "string" ? { progress: flags.progress } : {}),
						...(flags.activate ? { activate: true } : {}),
					},
				};
			}
			if (sub === "land") {
				return {
					action: "floor",
					subaction: "land",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.into === "string" ? { intoBranch: flags.into } : {}),
						deleteBranch: Boolean(flags["delete-branch"]),
					},
				};
			}
			if (sub === "delete") {
				return {
					action: "floor",
					subaction: "delete",
					params: {
						...baseParams,
						target: rest[0],
						keepBranch: Boolean(flags["keep-branch"]),
					},
				};
			}
			return { action: "floor", subaction: sub, params: baseParams };
		}

		case "routine": {
			if (sub === "create") {
				let schedule;
				if (flags.every !== undefined) {
					schedule = { kind: "every", intervalSeconds: toNum(flags.every) };
				} else if (typeof flags.daily === "string") {
					schedule = { kind: "daily", time: flags.daily };
				} else if (typeof flags.weeklyDays === "string" && typeof flags.weeklyTime === "string") {
					schedule = {
						kind: "weekly",
						days: flags.weeklyDays.split(",").map((d) => d.trim()).filter(Boolean),
						time: flags.weeklyTime,
					};
				} else if (typeof flags.once === "string") {
					schedule = { kind: "once", at: flags.once };
				}
				return {
					action: "routine",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						command: rest[1],
						schedule,
						...(typeof flags.target === "string" ? { targetNodeId: flags.target } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						reminder: Boolean(flags.reminder),
						notify: Boolean(flags.notify),
						skipIfBusy: !flags["no-skip-if-busy"],
						enabled: !flags.disabled,
						...(toNum(flags["max-runs"]) !== undefined ? { maxRuns: toNum(flags["max-runs"]) } : {}),
					},
				};
			}
			return {
				action: "routine",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "partitura": {
			if (sub === "create") {
				return {
					action: "partitura",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
					},
				};
			}
			if (sub === "insert") {
				return {
					action: "partitura",
					subaction: "insert",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
						...(toNum(flags["offset-x"]) !== undefined ? { offsetX: toNum(flags["offset-x"]) } : {}),
						...(toNum(flags["offset-y"]) !== undefined ? { offsetY: toNum(flags["offset-y"]) } : {}),
					},
				};
			}
			return {
				action: "partitura",
				subaction: sub,
				params: {
					...baseParams,
					...(rest[0] ? { target: rest[0] } : {}),
					...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
				},
			};
		}

		default:
			return { action: action ?? "", subaction: sub, params: baseParams };
	}
}

function sendRequest(socketPath, payload) {
	return new Promise((resolve, reject) => {
		const socket = net.createConnection(socketPath);
		let buffer = "";
		socket.setEncoding("utf8");

		const timer = setTimeout(() => {
			socket.destroy();
			reject(new Error("Tempo esgotado aguardando resposta do Orquestra."));
		}, 15_000);
		timer.unref();

		socket.on("connect", () => {
			socket.write(`${JSON.stringify(payload)}\n`);
		});

		socket.on("data", (chunk) => {
			buffer += chunk;
			const nl = buffer.indexOf("\n");
			if (nl !== -1) {
				clearTimeout(timer);
				const line = buffer.slice(0, nl);
				socket.end();
				try {
					resolve(JSON.parse(line));
				} catch {
					reject(new Error("Resposta IPC inválida do servidor."));
				}
			}
		});

		socket.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
	});
}

async function main() {
	const { positionals, flags } = parseArgv(process.argv.slice(2));
	if (flags.help || positionals.length === 0 || positionals[0] === "help") {
		process.stdout.write(HELP_TEXT);
		process.exit(0);
	}

	const socketPath =
		(typeof flags.socket === "string" ? flags.socket : undefined) ?? process.env.ORQUESTRA_SOCKET;
	if (!socketPath) {
		process.stderr.write(
			"Erro: variável ORQUESTRA_SOCKET não definida (ou informe --socket <caminho>).\n",
		);
		process.exit(1);
	}

	const callerNodeId =
		(typeof flags.node === "string" ? flags.node : undefined) ?? process.env.ORQUESTRA_NODE_ID;

	const req = buildRequest(positionals, flags);
	if (callerNodeId) req.callerNodeId = callerNodeId;

	try {
		const res = await sendRequest(socketPath, req);
		if (flags.json) {
			process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
		} else if (res.ok) {
			process.stdout.write(`${JSON.stringify(res.data ?? { ok: true }, null, 2)}\n`);
		} else {
			process.stderr.write(`Erro: ${res.error ?? "falha desconhecida"}\n`);
		}
		process.exit(res.ok ? 0 : 1);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Erro de conexão com o Orquestra (${socketPath}): ${msg}\n`);
		process.exit(1);
	}
}

void main();
