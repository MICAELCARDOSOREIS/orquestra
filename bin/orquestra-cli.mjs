#!/usr/bin/env node
/**
 * CLI oficial do Orquestra (Node 24, zero dependências externas).
 * Comunica-se com o processo principal via Unix Domain Socket (NDJSON)
 * usando as variáveis de ambiente ORQUESTRA_SOCKET e ORQUESTRA_NODE_ID.
 */

import net from "node:net";
import process from "node:process";

const HELP_TEXT = `Orquestra CLI — Controle do canvas espacial, agentes, bands, chat, floors, rotinas, portais e partituras.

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
      Lista você, cards conectados (incluindo membros de band), árvore de notas e conexões.

  ask <alvo> <prompt> [--raw] [--no-wait] [--timeout <ms>] [--batch '<json>']
      Envia um prompt síncrono (ou paralelo com --batch) para terminais alvo.
      Suporta endereçamento cross-workspace: "Nome @ Workspace".

  check <alvo> [--lines <n>]
      Lê as últimas linhas do buffer de saída de um terminal alvo.

  say [mensagem] [--thread <cor>] [--progress] [--attach <arquivo>] [--file <caminho>]
                 [--question <texto>] [--option <label>] [--detail <texto>] [--recommended]
      Envia uma mensagem estruturada no histórico de chat do terminal.

  recall [list | attachment <idOuNome>] [--target <alvo>] [--thread <cor>] [--turns <n>]
         [--last <day|week|month|N>] [--from <ISO>] [--to <ISO>] [--all] [--json]
      Consulta mensagens anteriores, filtra por período/anexo ou lista threads do chat.

  notify <mensagem> [--title <titulo>]
      Envia uma notificação ao usuário.

  recruit <nome> [--preset <id>] [--command <cmd>] [--role <id>] [--account <conta>]
                 [--band <nome>] [--floor <id>] [--replace <antigo>] [--accent <hex>]
                 [--maestro] [--no-connect]
      Cria (ou substitui in-place com --replace) um card de terminal no canvas.

  dismiss <alvo>
      Encerra e remove um card do canvas.

  connect [de] <para> [--band <nome>] [--disconnect]
      Conecta (ou desconecta com --disconnect) dois cards no canvas.

  band list
  band create <nome> <membros...> [--without-me] [--floor <id>] [--icon <icone>] [--color <hex>]
  band add <band> <membro>
  band remove <band> <membro>
  band dissolve <band>
      Gerencia grupos colaborativos (bands) entre cards.

  arrange [alvo] [--map] [--connector] [--agent|--note|--portal|--files|--text]
                 [--name <novo>] [--x <n>] [--y <n>] [--width <n>] [--height <n>]
                 [--size <LxA|default>] [--right-of <ref>] [--left-of <ref>]
                 [--above <ref>] [--below <ref>] [--icon <icone>] [--color <hex>]
                 [--accent <hex>] [--stack <nome>] [--floor <id>]
      Exibe mapa ASCII (--map) ou reposiciona/redimensiona/estiliza um card.

  note create <nome> [conteudo] [--locked] [--stack <nome>] [--accent <hex>] [--no-connect]
  note read <alvo> [linhaInicial] [qtdLinhas]
  note write <alvo> <conteudo>
  note edit <alvo> <textoAntigo> <textoNovo> [--all]
  note stack <alvo> <fichario>
  note unstack <alvo>
  note import <arquivo> [--copy] [--name <nome>] [--no-connect]
  note delete <alvo> [--stack]
      Gerencia notas Markdown e fichários no canvas.

  portal devices
  portal create [url] [--simulator <id>] [--name <nome>] [--accent <hex>] [--partition <p>]
                [--proxy <url>] [--proxy-bypass <regras>] [--proxy-allow-direct]
                [--proxy-password-env <VAR>] [--ua <ua>] [--no-connect]
  portal navigate <alvo> <url>
  portal duplicate <alvo> [--name <nome>]
  portal unload <alvo> | load <alvo>
  portal stack <alvo> <fichario> | unstack <alvo>
  portal edit <alvo> [--url <url>] [--proxy <url>] [--proxy-bypass <regras>] [--proxy-allow-direct]
              [--proxy-password-env <VAR>] [--ua <ua>] [--simulator <id>] [--name <nome>]
  portal close <alvo> [--stack]
  portal <snapshot|a11y|tap|swipe|button|home|lock|launch|terminate|rotate|shutdown|
          click|fill|type|key|hover|scroll|scrollintoview|select|selectall|drag|upload|
          check|uncheck|text|html|evaluate|wait|screenshot|back|forward|reload|info|resize|ua|logs-start|logs> <alvo> [args...]
      Gerencia portais web, emuladores Android (adb) e automação integrada via browser.

  space list
  space create <nome> [--color <hex>] [--icon <icone>]
  space edit <alvo> [--name <novo>] [--color <hex>] [--icon <icone>]
  space move <alvo> <indice>
  space delete <alvo>
      Gerencia spaces de organização na barra lateral.

  workspace list
  workspace create <nome> <diretorio> [--space <id>] [--color <hex>] [--from <template>] [--activate]
  workspace rename <alvo> <novoNome>
  workspace move <alvo> [--group <g>] [--folder <f>] [--root] [--space <sp>] [--pin] [--unpin]
  workspace delete <alvo>
  workspace unload [alvo]
      Gerencia workspaces e descarga de PTYs inativos.

  floor list [--all]
  floor create [nome] [--branch <branch>] [--existing-branch] [--pr <N|URL>] [--partitura <nome>]
               [--no-git] [--copy-mode] [--dir <caminho>] [--activate]
  floor checks [alvo]
  floor status [alvo] [--state <idle|working|blocked|review|done>] [--text <texto>] [--progress <p>] [--clear] [--activate]
  floor load <alvo> [--activate] | unload <alvo> [--keep-unloaded]
  floor set-dir <alvo> <caminho>
  floor land <alvo> [--into <branch>] [--delete-branch] [--keep-floor]
  floor delete <alvo> [--keep-branch] [--keep-folder]
      Gerencia floors (git worktree, PR via gh, cópia isolada ou pastas locais).

  routine list
  routine show <alvo>
  routine create <nome> <comando> (--every <duracao|seg> | --daily <HH:MM> | --weekly <dias> <HH:MM> | --once <iso>)
                 [--id <id>] [--target <nodeId>] [--pre-run <cmd>] [--until <iso>]
                 [--reminder] [--notify] [--no-skip-if-busy] [--max-runs <n>] [--disabled]
  routine edit <alvo> [--name <n>] [--command <c>] [--every <d>] [--daily <HH:MM>] [--until <iso>] [--pre-run <cmd>]
  routine enable <alvo> | disable <alvo> | run <alvo> | delete <alvo>
      Gerencia rotinas agendadas (ex.: --every 45s, 30m, 1h30m).

  partitura list [--scope <global|workspace>]
  partitura create <nome> [--description <texto>] [--scope <global|workspace>] [--floor <id>]
                   [--without-me] [--no-commands] [--no-note-text] [--icon <icone>] [--color <hex>]
  partitura update <alvo> [--name <n>] [--description <texto>] [--snapshot] [--without-me] [--icon <icone>] [--color <hex>]
  partitura insert <alvo> [--floor <id>] [--offset-x <n>] [--offset-y <n>]
  partitura delete <alvo>
      Gerencia partituras (templates reutilizáveis de cards e conexões).

  preset list | show <alvo> | delete <alvo>
  preset create <id> [--label <rotulo>] [--command <cmd>] [--accent <hex>] [--description <texto>] [--maestro] [--chat] [--account <c>]
  preset set <alvo> [--label <rotulo>] [--command <cmd>] [--accent <hex>] [--description <texto>] [--maestro] [--chat] [--account <c>]
      Gerencia presets de terminais/agentes.

  role list | show <alvo> | delete <alvo>
  role create <nome> <prompt> [--scope <global|workspace>] [--id <id>]
  role write <alvo> <prompt>
  role edit <alvo> <textoAntigo> <textoNovo>
  role assign <alvo> <nodeId|me>
      Gerencia papéis (roles) e sincronização de AGENTS.md.

  debug
      Exibe diagnóstico de conexão do socket IPC e variáveis de ambiente.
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
	"--account",
	"--accent",
	"--band",
	"--name",
	"--label",
	"--id",
	"--x",
	"--y",
	"--width",
	"--height",
	"--size",
	"--right-of",
	"--left-of",
	"--above",
	"--below",
	"--icon",
	"--stack",
	"--space",
	"--group",
	"--folder",
	"--from",
	"--color",
	"--branch",
	"--dir",
	"--state",
	"--text",
	"--progress",
	"--into",
	"--every",
	"--daily",
	"--once",
	"--until",
	"--target",
	"--pre-run",
	"--max-runs",
	"--description",
	"--scope",
	"--offset-x",
	"--offset-y",
	"--thread",
	"--attach",
	"--file",
	"--question",
	"--detail",
	"--turns",
	"--last",
	"--from",
	"--to",
	"--timeout",
	"--batch",
	"--replace",
	"--url",
	"--proxy",
	"--proxy-bypass",
	"--proxy-user",
	"--proxy-password-env",
	"--ssh",
	"--docker",
	"--podman",
	"--port",
	"--key",
	"--simulator",
	"--pr",
	"--partitura",
	"--ua",
	"--partition",
	"--selector",
	"--value",
	"--ms",
	"--script",
]);

function parseArgv(argv) {
	const positionals = [];
	const flags = {};
	const options = [];
	const attachments = [];
	let currentOption = null;
	let weeklyDays;
	let weeklyTime;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--weekly") {
			weeklyDays = argv[++i];
			weeklyTime = argv[++i];
			continue;
		}
		if (arg === "--option") {
			currentOption = { label: argv[++i] ?? "" };
			options.push(currentOption);
			continue;
		}
		if (arg === "--detail" && currentOption) {
			currentOption.detail = argv[++i] ?? "";
			continue;
		}
		if (arg === "--recommended" && currentOption) {
			currentOption.recommended = true;
			continue;
		}
		if (arg === "--attach") {
			attachments.push(argv[++i] ?? "");
			continue;
		}
		if (arg === "--stack" && (!argv[i + 1] || argv[i + 1].startsWith("--"))) {
			flags.stack = true;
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
	if (options.length > 0) flags._options = options;
	if (attachments.length > 0) flags._attachments = attachments;

	return { positionals, flags };
}

function toNum(val) {
	if (val === undefined || val === true) return undefined;
	const n = Number(val);
	return Number.isFinite(n) ? n : undefined;
}

function buildSchedule(flags) {
	if (flags.every !== undefined) {
		const num = toNum(flags.every);
		return { kind: "every", ...(num !== undefined ? { intervalSeconds: num } : { every: String(flags.every) }) };
	}
	if (typeof flags.daily === "string") {
		return { kind: "daily", time: flags.daily };
	}
	if (typeof flags.weeklyDays === "string" && typeof flags.weeklyTime === "string") {
		return {
			kind: "weekly",
			days: flags.weeklyDays.split(",").map((d) => d.trim()).filter(Boolean),
			time: flags.weeklyTime,
		};
	}
	if (typeof flags.once === "string") {
		return { kind: "once", at: flags.once };
	}
	return undefined;
}

function buildRequest(positionals, flags) {
	const [action, sub, ...rest] = positionals;
	const baseParams = {};
	if (typeof flags.workspace === "string") baseParams.workspaceId = flags.workspace;

	switch (action) {
		case "debug":
			return { action: "debug", params: baseParams };

		case "list":
			return {
				action: "list",
				params: {
					...baseParams,
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};

		case "ask": {
			if (typeof flags.batch === "string") {
				const parsedBatch = JSON.parse(flags.batch);
				return {
					action: "ask",
					params: {
						...baseParams,
						batch: parsedBatch,
						raw: Boolean(flags.raw),
						noWait: Boolean(flags["no-wait"]),
						...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
					},
				};
			}
			const target = sub;
			const prompt = rest.join(" ");
			return {
				action: "ask",
				params: {
					...baseParams,
					target,
					prompt,
					raw: Boolean(flags.raw),
					noWait: Boolean(flags["no-wait"]),
					...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
				},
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

		case "say": {
			const message = [sub, ...rest].filter(Boolean).join(" ");
			return {
				action: "say",
				params: {
					...baseParams,
					message,
					...(typeof flags.target === "string" ? { target: flags.target } : {}),
					...(typeof flags.thread === "string" ? { thread: flags.thread } : {}),
					...(flags.progress ? { progress: true } : {}),
					...(typeof flags.file === "string" ? { file: flags.file } : {}),
					...(typeof flags.question === "string" ? { question: flags.question } : {}),
					...(Array.isArray(flags._options) ? { options: flags._options } : {}),
					...(Array.isArray(flags._attachments) ? { attachments: flags._attachments } : {}),
				},
			};
		}

		case "recall": {
			const recallSub = sub === "list" || sub === "attachment" ? sub : undefined;
			const lastVal =
				typeof flags.last === "string"
					? ["day", "week", "month"].includes(flags.last.toLowerCase())
						? flags.last.toLowerCase()
						: toNum(flags.last)
					: undefined;
			return {
				action: "recall",
				subaction: recallSub,
				params: {
					...baseParams,
					...(recallSub === "attachment" && rest[0] ? { attachment: rest[0] } : {}),
					...(typeof flags.target === "string" ? { target: flags.target } : {}),
					...(typeof flags.thread === "string" ? { thread: flags.thread } : {}),
					...(toNum(flags.turns) !== undefined ? { turns: toNum(flags.turns) } : {}),
					...(lastVal !== undefined ? { last: lastVal } : {}),
					...(typeof flags.from === "string" ? { from: flags.from } : {}),
					...(typeof flags.to === "string" ? { to: flags.to } : {}),
					...(flags.all ? { all: true } : {}),
				},
			};
		}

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
					...(typeof flags.account === "string" ? { account: flags.account } : {}),
					...(typeof flags.band === "string" ? { band: flags.band } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
					...(typeof flags.replace === "string" ? { replace: flags.replace } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(flags.maestro ? { maestro: true } : {}),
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

		case "band": {
			if (sub === "create") {
				return {
					action: "band",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						members: rest.slice(1),
						withoutMe: Boolean(flags["without-me"]),
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
					},
				};
			}
			if (sub === "add" || sub === "remove") {
				return {
					action: "band",
					subaction: sub,
					params: { ...baseParams, target: rest[0], member: rest[1] },
				};
			}
			return {
				action: "band",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "arrange": {
			const kindFlag = flags.agent
				? "terminal"
				: flags.note
					? "note"
					: flags.portal
						? "portal"
						: flags.files
							? "files"
							: flags.text
								? "text"
								: undefined;
			return {
				action: "arrange",
				params: {
					...baseParams,
					...(sub ? { target: sub } : {}),
					...(flags.map ? { map: true } : {}),
					...(flags.connector ? { connector: true } : {}),
					...(kindFlag ? { kind: kindFlag } : {}),
					...(typeof flags.name === "string" ? { name: flags.name } : {}),
					...(toNum(flags.x) !== undefined ? { x: toNum(flags.x) } : {}),
					...(toNum(flags.y) !== undefined ? { y: toNum(flags.y) } : {}),
					...(toNum(flags.width) !== undefined ? { width: toNum(flags.width) } : {}),
					...(toNum(flags.height) !== undefined ? { height: toNum(flags.height) } : {}),
					...(typeof flags.size === "string" ? { size: flags.size } : {}),
					...(typeof flags["right-of"] === "string" ? { rightOf: flags["right-of"] } : {}),
					...(typeof flags["left-of"] === "string" ? { leftOf: flags["left-of"] } : {}),
					...(typeof flags.above === "string" ? { above: flags.above } : {}),
					...(typeof flags.below === "string" ? { below: flags.below } : {}),
					...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
					...(typeof flags.color === "string" ? { color: flags.color } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};
		}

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
			if (sub === "import") {
				return {
					action: "note",
					subaction: "import",
					params: {
						...baseParams,
						file: rest[0],
						copy: Boolean(flags.copy),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "stack") {
				return {
					action: "note",
					subaction: "stack",
					params: { ...baseParams, target: rest[0], stackName: rest[1] },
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
			return {
				action: "note",
				subaction: sub,
				params: {
					...baseParams,
					target: rest[0],
					...(flags.stack
						? {
								stack: true,
								...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
							}
						: {}),
				},
			};
		}

		case "portal": {
			if (sub === "devices") {
				return { action: "portal", subaction: "devices", params: {} };
			}
			if (sub === "create") {
				return {
					action: "portal",
					subaction: "create",
					params: {
						...baseParams,
						...(rest[0] ? { url: rest[0] } : {}),
						...(typeof flags.simulator === "string" ? { simulator: flags.simulator } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.partition === "string" ? { partition: flags.partition } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(flags["proxy-only"] ? { proxyOnly: true } : {}),
						...(flags["proxy-allow-direct"] ? { proxyAllowDirect: true } : {}),
						...(typeof flags["proxy-user"] === "string" ? { proxyUser: flags["proxy-user"] } : {}),
						...(typeof flags["proxy-password-env"] === "string" ? { proxyPasswordEnv: flags["proxy-password-env"] } : {}),
						...(flags["proxy-password-stdin"] ? { proxyPasswordStdin: true } : {}),
						...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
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
			if (sub === "duplicate") {
				return {
					action: "portal",
					subaction: "duplicate",
					params: { ...baseParams, target: rest[0], ...(typeof flags.name === "string" ? { name: flags.name } : {}) },
				};
			}
			if (sub === "stack") {
				return {
					action: "portal",
					subaction: "stack",
					params: { ...baseParams, target: rest[0], stackName: rest[1] },
				};
			}
			if (sub === "edit") {
				return {
					action: "portal",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.url === "string" ? { url: flags.url } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(flags["proxy-only"] ? { proxyOnly: true } : {}),
						...(flags["proxy-allow-direct"] ? { proxyAllowDirect: true } : {}),
						...(typeof flags["proxy-user"] === "string" ? { proxyUser: flags["proxy-user"] } : {}),
						...(typeof flags["proxy-password-env"] === "string" ? { proxyPasswordEnv: flags["proxy-password-env"] } : {}),
						...(flags["proxy-password-stdin"] ? { proxyPasswordStdin: true } : {}),
						...(typeof flags.simulator === "string" ? { simulator: flags.simulator } : {}),
						...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
					},
				};
			}
			return {
				action: "portal",
				subaction: sub,
				params: {
					...baseParams,
					target: rest[0],
					...(rest.length > 1 ? { args: rest.slice(1) } : {}),
					...(flags.stack
						? {
								stack: true,
								...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
							}
						: {}),
					...(typeof flags.selector === "string" ? { selector: flags.selector } : {}),
					...(typeof flags.value === "string" ? { value: flags.value } : {}),
					...(typeof flags.script === "string" ? { script: flags.script } : {}),
					...(typeof flags.ms === "string" ? { ms: toNum(flags.ms) } : {}),
					...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
				},
			};
		}

		case "space": {
			const buildRemote = () => {
				if (typeof flags.ssh === "string") {
					return {
						kind: "ssh",
						host: flags.ssh,
						...(toNum(flags.port) !== undefined ? { port: toNum(flags.port) } : {}),
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
						...(typeof flags.key === "string" ? { identityFile: flags.key } : {}),
					};
				}
				if (typeof flags.docker === "string") {
					return {
						kind: "docker",
						host: flags.docker,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (typeof flags.podman === "string") {
					return {
						kind: "podman",
						host: flags.podman,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (flags.local) return null;
				return undefined;
			};

			if (sub === "create") {
				const remote = buildRemote();
				return {
					action: "space",
					subaction: "create",
					params: {
						name: rest[0],
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(remote !== undefined && remote !== null ? { remote } : {}),
					},
				};
			}
			if (sub === "edit") {
				const remote = buildRemote();
				return {
					action: "space",
					subaction: "edit",
					params: {
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(remote !== undefined ? { remote } : {}),
					},
				};
			}
			if (sub === "move") {
				return {
					action: "space",
					subaction: "move",
					params: { target: rest[0], index: toNum(rest[1]) },
				};
			}
			return { action: "space", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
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
						...(typeof flags.from === "string" ? { from: flags.from } : {}),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "rename") {
				return { action: "workspace", subaction: "rename", params: { target: rest[0], name: rest[1] } };
			}
			if (sub === "move") {
				return {
					action: "workspace",
					subaction: "move",
					params: {
						target: rest[0],
						...(typeof flags.group === "string" ? { group: flags.group } : {}),
						...(typeof flags.folder === "string" ? { folder: flags.folder } : {}),
						...(flags.root ? { root: true } : {}),
						...(typeof flags.space === "string" ? { spaceId: flags.space } : {}),
						...(flags.pin ? { pin: true } : {}),
						...(flags.unpin ? { unpin: true } : {}),
					},
				};
			}
			return {
				action: "workspace",
				subaction: sub,
				params: { ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "floor": {
			if (sub === "list") {
				return { action: "floor", subaction: "list", params: { ...baseParams, ...(flags.all ? { all: true } : {}) } };
			}
			if (sub === "create") {
				return {
					action: "floor",
					subaction: "create",
					params: {
						...baseParams,
						...(rest[0] ? { name: rest[0] } : {}),
						...(typeof flags.branch === "string" ? { branch: flags.branch } : {}),
						...(typeof flags.pr === "string" ? { pr: flags.pr } : {}),
						...(typeof flags.partitura === "string" ? { partitura: flags.partitura } : {}),
						existingBranch: Boolean(flags["existing-branch"]),
						noGit: Boolean(flags["no-git"]),
						copyMode: Boolean(flags["copy-mode"]),
						...(typeof flags.dir === "string" ? { dirPath: flags.dir } : {}),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "checks") {
				return {
					action: "floor",
					subaction: "checks",
					params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
				};
			}
			if (sub === "unload") {
				return {
					action: "floor",
					subaction: "unload",
					params: {
						...baseParams,
						...(rest[0] ? { target: rest[0] } : {}),
						...(flags["keep-unloaded"] ? { keepUnloaded: true } : {}),
					},
				};
			}
			if (sub === "set-dir") {
				return {
					action: "floor",
					subaction: "set-dir",
					params: { ...baseParams, target: rest[0], dirPath: rest[1] },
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
						...(flags.clear ? { clear: true } : {}),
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
						keepFloor: Boolean(flags["keep-floor"]),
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
						keepFolder: Boolean(flags["keep-folder"]),
					},
				};
			}
			return {
				action: "floor",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}), ...(flags.activate ? { activate: true } : {}) },
			};
		}

		case "routine": {
			if (sub === "create") {
				return {
					action: "routine",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						command: rest[1],
						schedule: buildSchedule(flags),
						...(typeof flags.id === "string" ? { id: flags.id } : {}),
						...(typeof flags.target === "string" ? { targetNodeId: flags.target } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						reminder: Boolean(flags.reminder),
						notify: Boolean(flags.notify),
						skipIfBusy: !flags["no-skip-if-busy"],
						enabled: !flags.disabled,
						...(toNum(flags["max-runs"]) !== undefined ? { maxRuns: toNum(flags["max-runs"]) } : {}),
					},
				};
			}
			if (sub === "edit") {
				const sched = buildSchedule(flags);
				return {
					action: "routine",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(sched ? { schedule: sched } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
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
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(flags["without-me"] ? { withoutMe: true } : {}),
						...(flags["no-commands"] ? { commands: false } : {}),
						...(flags["no-note-text"] ? { noteText: false } : {}),
					},
				};
			}
			if (sub === "update") {
				return {
					action: "partitura",
					subaction: "update",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(flags.snapshot ? { snapshot: true } : {}),
						...(flags["without-me"] ? { withoutMe: true } : {}),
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

		case "preset": {
			if (sub === "create" || sub === "set") {
				return {
					action: "preset",
					subaction: sub,
					params: {
						...(sub === "create" ? { id: rest[0] } : { target: rest[0] }),
						...(typeof flags.label === "string" ? { label: flags.label } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(flags.maestro ? { maestro: true } : {}),
						...(flags.chat ? { chat: true } : {}),
						...(typeof flags.account === "string" ? { account: flags.account } : {}),
					},
				};
			}
			return { action: "preset", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
		}

		case "role": {
			if (sub === "create") {
				return {
					action: "role",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						prompt: rest.slice(1).join(" "),
						...(typeof flags.id === "string" ? { id: flags.id } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
					},
				};
			}
			if (sub === "write") {
				return { action: "role", subaction: "write", params: { target: rest[0], prompt: rest.slice(1).join(" ") } };
			}
			if (sub === "edit") {
				return { action: "role", subaction: "edit", params: { target: rest[0], oldText: rest[1], newText: rest[2] } };
			}
			if (sub === "assign") {
				return { action: "role", subaction: "assign", params: { ...baseParams, target: rest[0], node: rest[1] ?? "me" } };
			}
			return { action: "role", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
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
		}, 65_000);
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

	let req;
	try {
		req = buildRequest(positionals, flags);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Erro ao montar requisição: ${msg}\n`);
		process.exit(1);
	}
	if (callerNodeId) req.callerNodeId = callerNodeId;

	if (req.params?.proxyPasswordStdin) {
		delete req.params.proxyPasswordStdin;
		const chunks = [];
		for await (const chunk of process.stdin) {
			chunks.push(chunk);
		}
		const secret = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
		if (secret) req.params.proxyPassword = secret;
	}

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
