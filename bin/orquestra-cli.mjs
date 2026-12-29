#!/usr/bin/env node
/**
 * CLI oficial do Orquestra (Node 24, zero dependências externas).
 * Comunica-se com o processo principal via Unix Domain Socket (NDJSON)
 * usando ORQUESTRA_SOCKET, ORQUESTRA_NODE_ID e ORQUESTRA_TOKEN.
 */

import net from "node:net";
import process from "node:process";

const HELP_TEXT = `Orquestra CLI — Controle do canvas espacial, agentes, bands, chat, floors, rotinas, portais e partituras.

Variáveis de ambiente:
  ORQUESTRA_SOCKET    Caminho do Unix Domain Socket do Orquestra (obrigatório)
  ORQUESTRA_NODE_ID   Identificador do card/terminal chamador (opcional)
  ORQUESTRA_TOKEN     Token efêmero do PTY chamador (injetado automaticamente)

Opções globais:
  --socket <caminho>  Sobrescreve ORQUESTRA_SOCKET
  --node <id>         Sobrescreve ORQUESTRA_NODE_ID
  --token <segredo>   Sobrescreve ORQUESTRA_TOKEN
  --workspace <ref>   Workspace alvo (id ou nome)
  --json              Exibe a resposta bruta em JSON
  -h, --help          Exibe esta ajuda (ou use \`orquestra <comando> --help\`)

Comandos disponíveis:
  list [--floor <id>]
      Lista você, cards conectados (incluindo membros de band), árvore de notas e conexões.

  ask <alvo> <prompt> [--raw] [--no-wait] [--timeout <ms>] [--batch '<json>']
      Envia um prompt síncrono (ou paralelo com --batch) para terminais alvo.
      Suporta endereçamento cross-workspace ("Nome @ Workspace") e cross-space ("Nome @ Space > Workspace").

  check <alvo> [--lines <n>]
      Lê as últimas linhas do buffer de saída de um terminal alvo.

  say [mensagem] [--thread <cor>] [--progress] [--attach <arquivo>] [--file [caminho]]
                 [--question <texto> --option <label> [--detail <texto>] [--recommended] --option <label>]
      Envia mensagem estruturada no chat (também aceita texto via stdin pipe).

  recall [cor | list | attachment <idOuNome>] [--target <alvo>] [--thread <cor>] [--turns <n>]
         [--last <day|week|month|N>] [--from <DATA>] [--to <DATA>] [--all] [--json]
      Consulta mensagens anteriores (padrão: 10 turnos) ou lista as 7 threads do chat.

  notify <mensagem> [--title <titulo>]
      Envia uma notificação ao usuário (limite de 500 caracteres).

  recruit [nome] [--preset <id>] [--command <cmd>] [--role <id>] [--account <conta>]
                 [--dir <caminho>] [--band <nome>] [--space <id|nome>] [--workspace <ref>]
                 [--floor <id>] [--replace <antigo>] [--icon <icone>] [--color <cor>] [--accent <hex>]
                 [--maestro] [--no-connect]
      Cria (ou substitui in-place com --replace) um card de terminal no canvas.

  dismiss <alvo>
      Encerra e remove um card do canvas.

  connect [de] <para> [--band <nome>] [--disconnect]
      Conecta (ou desconecta com --disconnect) dois cards no canvas.

  band list
  band create <nome> [membros...] [--without-me] [--floor <id>] [--icon <icone>] [--color <cor>]
  band add <band> <membro>
  band remove <band> <membro>
  band dissolve <band>
      Gerencia grupos colaborativos (bands) entre cards.

  arrange [alvo] [--map] [--connector] [--agent|--note|--portal|--files|--text]
                 [--name <novo>] [--x <n>] [--y <n>] [--at <x,y>] [--width <n>] [--height <n>]
                 [--size <LxA|Lx|xA|default>] [--right-of <ref>] [--left-of <ref>]
                 [--above <ref>] [--below <ref>] [--icon <icone>] [--color <cor>]
                 [--accent <hex>] [--stack <nome>] [--floor <id>]
      Exibe mapa ASCII (--map) ou reposiciona/redimensiona/estiliza um card.

  note create [conteudo] [--name <nome>] [--stack [fichario]] [--color <cor>] [--accent <hex>] [--locked] [--no-connect]
  note read <alvo> [linhaInicial] [qtdLinhas]
  note write <alvo> <conteudo>
  note edit <alvo> <textoAntigo> <textoNovo> [--all]
  note stack <alvo> <fichario>
  note unstack <alvo>
  note import <arquivo> [--copy] [--name <nome>] [--no-connect]
  note delete <alvo> [--stack]
      Gerencia notas Markdown e fichários no canvas.

  portal devices
  portal create [url] [nome] [--simulator <id>] [--name <nome>] [--size <LxA>] [--stack [fichario]]
                [--color <cor>] [--accent <hex>] [--partition <p>] [--proxy <url>] [--proxy-bypass <a,b>]
                [--proxy-only <a,b>] [--proxy-allow-direct] [--proxy-password-stdin | --proxy-password-env <VAR>]
                [--ua <ua>] [--no-connect]
  portal navigate <alvo> <url>
  portal duplicate <alvo> [nome] [--name <nome>] [--stack [fichario]]
  portal unload (<alvo> | --stack <fichario>) | load (<alvo> | --stack <fichario>)
  portal stack <alvo> <fichario> | unstack <alvo>
  portal edit <alvo> [--url <url>] [--proxy <url> | --no-proxy] [--proxy-bypass <a,b>] [--proxy-only <a,b>]
              [--proxy-allow-direct | --no-proxy-allow-direct]
              [--proxy-password-stdin | --proxy-password-env <VAR> | --no-proxy-password]
              [--ua <ua>] [--simulator <id>] [--name <nome>]
  portal close (<alvo> | --stack <fichario>)
  portal <snapshot|a11y|tap|swipe|button|home|lock|launch|terminate|rotate|shutdown|
          click|fill|type|key|focus|clear|hover|scroll|scrollintoview|select|selectall|drag|upload|
          check|uncheck|text|html|evaluate|wait|screenshot|back|forward|reload|info|resize|ua|logs-start|logs> <alvo> [args...]
      Gerencia portais web, emuladores Android (adb) e automação integrada via browser.

  app check | list | status <alvo>
  app start [--name <nome>] [--width <n>] [--height <n>] [--] <comando...>
  app stop <alvo> | maximize <alvo>
  app screenshot <alvo> [--out <arquivo.png>]
  app type <alvo> [--] <texto> | key <alvo> <tecla>
      Lança e controla apps Linux embutidos (Wayland/Xwayland isolado via labwc/wayvnc/grim/wtype).

  space list | test <alvo>
  space create <nome> [--color <cor>] [--icon <icone>]
               [--ssh <host> [--port <n>] [--key <arq>] | --docker <cont> | --podman <cont> | --tmux <pref> | --sandbox <img:tag>] [--dir <caminho>]
  space edit <alvo> [--name <novo>] [--color <cor|none>] [--icon <icone>]
             [--ssh <host> | --docker <cont> | --podman <cont> | --tmux <pref> | --sandbox <img:tag> | --local] [--dir <caminho>]
  space move <alvo> (<indice> | --to <indice> | --left | --right)
  space delete <alvo>
      Gerencia spaces locais e remotos na barra lateral.

  workspace list
  workspace create <nome> --dir <caminho> [--from <origem>] [--group <g>] [--folder <f>] [--space <id>] [--color <cor>] [--activate]
  workspace rename <alvo> <novoNome>
  workspace move <alvo> [--group <g>] [--folder <f>] [--root] [--space <sp>] [--pin] [--unpin]
  workspace delete <alvo>
  workspace unload [alvo]
      Gerencia workspaces e descarga de PTYs inativos.

  floor list [--all]
  floor create [nome] [--branch <branch>] [--existing-branch] [--pr|--pull-request <N|URL>] [--partitura <nome>]
               [--copy-ground] [--from <floor|caminho>] [--no-git] [--copy|--copy-mode] [--dir <caminho>] [--activate]
  floor checks [alvo]
  floor status [texto] [--floor <alvo>] [--state <idle|working|blocked|review|done>] [--text <texto>] [--progress <p>] [--clear] [--activate]
  floor load <alvo> [--activate] | unload <alvo> [--keep-unloaded]
  floor set-dir <alvo> <caminho>
  floor land <alvo> [--into <branch>] [--delete-branch] [--keep-floor]
  floor delete <alvo> [--keep-branch] [--keep-folder] [--force]
      Gerencia floors (git worktree, PR via gh, cópia isolada ou pastas locais).

  routine list | show <alvo>
  routine create <nome> (--command <cmd> | <cmd>) (--every <duracao> | --daily <HH:MM> | --weekly <dias@HH:MM> | --once <iso>)
                 [--terminal <alvo>] [--target <nodeId>] [--count <n>] [--max-runs <n>] [--until <iso>]
                 [--pre-run <cmd>] [--reminder] [--no-notify] [--no-skip-if-busy] [--disabled]
  routine edit <alvo> [--name <n>] [--command <c>] [<agenda>] [--terminal <alvo>] [--count <n>] [--until <iso>] [--pre-run <cmd>] [--no-notify]
  routine enable <alvo> | disable <alvo> | run <alvo> | delete <alvo>
      Gerencia rotinas agendadas (ex.: --every 30m, --weekly mon,fri@09:00; mínimo 10s).

  partitura list [--scope <global|workspace|current>]
  partitura create <nome> [--description <texto>] [--scope <global|workspace|current>] [--floor <id>]
                   [--without-me] [--commands <on|off>] [--note-text <on|off>] [--chat-history <on|off>] [--icon <icone>] [--color <cor>]
  partitura update <alvo> [--name <n>] [--description <texto>] [--scope <global|workspace|current>] [--snapshot] [--without-me] [--icon <icone>] [--color <cor>]
  partitura insert <alvo> [--floor <id>] [--offset-x <n>] [--offset-y <n>]
  partitura delete <alvo>
      Gerencia partituras (templates reutilizáveis de cards e conexões).

  preset list | show <alvo> | delete <alvo>
  preset create <nome> [--label <rotulo>] [--command <cmd>] [--color <cor>] [--accent <hex>] [--description <texto>]
                [--maestro <on|off>] [--chat <on|off>] [--quick-start <on|off>] [--account <c>]
  preset set <alvo> [--name <novo>] [--label <rotulo>] [--command <cmd>] [--color <cor>] [--accent <hex>] [--description <texto>]
             [--maestro <on|off>] [--chat <on|off>] [--quick-start <on|off>] [--account <c>]
      Gerencia presets de terminais/agentes.

  role list | show <alvo>
  role create <nome> <prompt> [--scope <current|workspace|global>] [--id <id>]
  role write <alvo> <prompt>
  role edit <alvo> <textoAntigo> <textoNovo> [--scope <current|workspace|global>]
  role assign <terminal|me> (<papel> | --none)
  role delete <alvo> [--force]
      Gerencia papéis (roles) e sincronização de AGENTS.md.

  debug
      Exibe diagnóstico de conexão do socket IPC e variáveis de ambiente.

  help [comando]
      Exibe esta ajuda geral ou os detalhes de um comando específico.
`;

const COMMAND_HELP = {
	list: `Uso: orquestra list [--floor <id>] [--workspace <ref>] [--json]\nLista você, cards conectados (incluindo membros de band), árvore de notas e conexões.`,
	app: `Uso:\n  orquestra app check | list | status <alvo>\n  orquestra app start [--name <nome>] [--width <n>] [--height <n>] [--] <comando...>\n  orquestra app stop <alvo> | maximize <alvo>\n  orquestra app screenshot <alvo> [--out <arquivo.png>]\n  orquestra app type <alvo> [--] <texto>\n  orquestra app key <alvo> <tecla>\nUse \`--\` antes do comando quando ele tiver flags próprias (ex.: \`orquestra app start --name ok -- zenity --info --text="OK"\`).`,
	ask: `Uso:\n  orquestra ask <alvo> <prompt> [--raw] [--no-wait] [--timeout <ms>]\n  orquestra ask --batch '{"A": "prompt", "B": "prompt"}' [--timeout <ms>]\nEnvia prompt a terminais conectados (suporta "Nome @ Workspace" e "Nome @ Space > Workspace").\nO timeout do socket acompanha automaticamente --timeout + margem.`,
	check: `Uso: orquestra check <alvo> [--lines <n>] [--json]\nLê a saída atual do terminal alvo sem enviar entrada.`,
	say: `Uso:\n  orquestra say [mensagem] [--thread <cor>] [--progress] [--file [caminho]] [--attach <arquivo>...]\n  orquestra say --question <texto> --option <A> [--detail <nota>] [--recommended] --option <B>\n  cat resposta.md | orquestra say\nEnvia mensagem no chat do terminal. --file limitado a 256 KB; --question exige ao menos 2 --option.`,
	recall: `Uso:\n  orquestra recall [blue|purple|pink|red|orange|yellow|green] [--turns <1-500> | --last <day|week|month|N> | --from <DATA> [--to <DATA>] | --all] [--json]\n  orquestra recall list\n  orquestra recall attachment <idOuNome>\nPadrão: últimos 10 turnos da thread ativa, omitindo atualizações --progress.`,
	notify: `Uso: orquestra notify <mensagem> [--title <titulo>]\nEnvia notificação do sistema (máximo de 500 caracteres).`,
	recruit: `Uso:\n  orquestra recruit [nome] [--preset <p>] [--role <r>] [--dir <caminho>] [--floor <f>] [--workspace <w>] [--space <s>] [--band <b>] [--command <c>] [--account <a>] [--icon <i>] [--color <cor>]\n  orquestra recruit [novoNome] --replace <antigo> [--preset <p>] [--account <a>]\nCria ou substitui um agente in-place preservando conexões e reiniciando o PTY.`,
	dismiss: `Uso: orquestra dismiss <alvo>\nEncerra o PTY e remove o card e suas conexões.`,
	connect: `Uso: orquestra connect [de] <para> [--band <nome>] [--disconnect]\nConecta ou desconecta dois cards no canvas (Maestro only).`,
	band: `Uso:\n  orquestra band list\n  orquestra band create <nome> [membros...] [--without-me] [--floor <f>] [--icon <i>] [--color <cor>]\n  orquestra band add <band> <membro>\n  orquestra band remove <band> <membro>\n  orquestra band dissolve <band>\nSem membros explícitos, band create reúne todos os agentes conectados no floor fora de outras bands.`,
	arrange: `Uso:\n  orquestra arrange <alvo|me> [--name <n>] [--icon <i>] [--color <cor>] [--at <x,y>] [--size <WxH|Wx|xH|default>] [--right-of|--left-of|--above|--below <alvo|me>] [--connector]\n  orquestra arrange --map [--floor <id>]\nReposiciona, redimensiona ou renomeia cards no canvas.`,
	note: `Uso:\n  orquestra note create [conteudo] [--name <nome>] [--stack [fichario]] [--color <cor>] [--locked] [--no-connect]\n  orquestra note import <arquivo.md|.txt> [--copy] [--name <nome>]\n  orquestra note read <alvo> [inicio] [qtd] | write <alvo> <conteudo> | edit <alvo> <antigo> <novo> [--all]\n  orquestra note stack <alvo> <fichario> | unstack <alvo> | delete <alvo> [--stack]`,
	portal: `Uso:\n  orquestra portal devices\n  orquestra portal create [url] [nome] [--simulator <id>] [--name <nome>] [--size <WxH>] [--stack [fichario]] [--proxy <url>] [--proxy-bypass <a,b>] [--proxy-only <a,b>] [--proxy-allow-direct] [--proxy-password-stdin | --proxy-password-env <VAR>]\n  orquestra portal duplicate <alvo> [nome] [--stack [fichario]]\n  orquestra portal edit <alvo> [--url <url>] [--proxy <url> | --no-proxy] [--proxy-bypass <a,b>] [--proxy-only <a,b>] [--proxy-allow-direct | --no-proxy-allow-direct] [--proxy-password-stdin | --proxy-password-env <VAR> | --no-proxy-password]\n  orquestra portal unload|load|close (<alvo> | --stack <fichario>)\n  orquestra portal <snapshot|a11y|click|fill|type|key|focus|clear|hover|scroll|scrollintoview|select|selectall|drag|upload|check|uncheck|text|html|evaluate|wait|screenshot|back|forward|reload|info|resize|ua|logs-start|logs|tap|swipe|button|home|lock|launch|terminate|rotate|shutdown> <alvo> [args...]`,
	space: `Uso:\n  orquestra space list | test <alvo>\n  orquestra space create <nome> [--icon <i>] [--color <cor>] [--ssh <host> | --docker <c> | --podman <c> | --tmux <pref> | --sandbox <img>] [--dir <caminho>]\n  orquestra space edit <alvo> [--name <n>] [--icon <i>] [--color <cor|none>] [--ssh|--docker|--podman|--tmux|--sandbox|--local]\n  orquestra space move <alvo> (--to <n> | --left | --right)\n  orquestra space delete <alvo>\nO space padrão permanece sempre na primeira posição e não pode ser removido.`,
	workspace: `Uso:\n  orquestra workspace list\n  orquestra workspace create <nome> --dir <caminho> [--from <workspace|partitura>] [--group <g>] [--folder <f>] [--space <s>] [--color <cor>] [--activate]\n  orquestra workspace rename <atual> <novo>\n  orquestra workspace move <nome> [--group <g>] [--folder <f>] [--root] [--space <s>] [--pin|--unpin]\n  orquestra workspace unload [nome] | delete <nome>`,
	floor: `Uso:\n  orquestra floor list [--all]\n  orquestra floor create [nome] [--from <floor|caminho>] [--dir <caminho>] [--branch <b>] [--existing-branch] [--copy] [--no-git] [--copy-ground] [--pull-request <N|URL>] [--partitura <p>]\n  orquestra floor status [texto] [--floor <nome>] [--state <working|blocked|review|done|idle>] [--progress <2/5>] [--clear]\n  orquestra floor load <nome> | unload <nome> [--keep-unloaded] | set-dir <nome> <caminho> | checks [nome]\n  orquestra floor land <nome> [--into <branch>] [--delete-branch] [--keep-floor]\n  orquestra floor delete <nome> [--keep-branch] [--keep-folder] [--force]`,
	routine: `Uso:\n  orquestra routine list | show <nome>\n  orquestra routine create <nome> --command <cmd> (--every <30m> | --daily <09:00> | --weekly <mon,fri@09:00> | --once <iso>) [--terminal <nome>] [--count <n>] [--until <data>] [--pre-run <cmd>] [--reminder] [--no-notify] [--disabled]\n  orquestra routine edit <nome> [flags]\n  orquestra routine enable|disable|run|delete <nome>`,
	partitura: `Uso:\n  orquestra partitura list [--scope <current|workspace|global>]\n  orquestra partitura create <nome> [--without-me] [--commands <on|off>] [--note-text <on|off>] [--chat-history <on|off>] [--description <d>] [--icon <i>] [--color <cor>] [--scope <current|workspace|global>]\n  orquestra partitura update <nome> [--name <n>] [--description <d>] [--scope <current|workspace|global>] [--snapshot] [--without-me]\n  orquestra partitura insert <nome> [--floor <f>] [--offset-x <n>] [--offset-y <n>]\n  orquestra partitura delete <nome>`,
	preset: `Uso:\n  orquestra preset list | show <nome> | delete <nome>\n  orquestra preset create <nome> [--command <c>] [--account <a>] [--maestro <on|off>] [--chat <on|off>] [--quick-start <on|off>] [--color <cor>]\n  orquestra preset set <nome> [--name <novo>] [--command <c>] [--account <a>] [--maestro <on|off>] [--chat <on|off>] [--quick-start <on|off>]`,
	role: `Uso:\n  orquestra role list | show <nome>\n  orquestra role create <nome> <prompt> [--scope <current|workspace|global>]\n  orquestra role write <nome> <prompt>\n  orquestra role edit <nome> <antigo> <novo> [--scope <current|workspace|global>]\n  orquestra role assign <terminal|me> (<papel> | --none)\n  orquestra role delete <nome> [--force]`,
	debug: `Uso: orquestra debug [--json]\nExibe o transporte, ID do terminal e diagnóstico de conexão com o Orquestra.`,
};

const THREAD_NAMES = new Set(["blue", "purple", "pink", "red", "orange", "yellow", "green"]);

const VALUE_FLAGS = new Set([
	"--socket",
	"--node",
	"--token",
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
	"--at",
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
	"--terminal",
	"--pre-run",
	"--max-runs",
	"--count",
	"--description",
	"--scope",
	"--offset-x",
	"--offset-y",
	"--thread",
	"--attach",
	"--question",
	"--detail",
	"--turns",
	"--last",
	"--to",
	"--timeout",
	"--batch",
	"--replace",
	"--url",
	"--proxy",
	"--proxy-bypass",
	"--proxy-only",
	"--proxy-user",
	"--proxy-username",
	"--proxy-password-env",
	"--ssh",
	"--docker",
	"--podman",
	"--tmux",
	"--sandbox",
	"--port",
	"--key",
	"--simulator",
	"--pr",
	"--pull-request",
	"--partitura",
	"--ua",
	"--partition",
	"--selector",
	"--value",
	"--ms",
	"--script",
	"--commands",
	"--note-text",
	"--chat-history",
	"--out",
]);

const OPTIONAL_TOGGLE_FLAGS = new Set(["--maestro", "--chat", "--quick-start"]);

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
		if (arg === "--") {
			positionals.push(...argv.slice(i + 1));
			break;
		}
		if (arg === "--weekly") {
			const next = argv[++i] ?? "";
			const atIdx = next.indexOf("@");
			if (atIdx !== -1) {
				weeklyDays = next.slice(0, atIdx);
				weeklyTime = next.slice(atIdx + 1);
			} else {
				weeklyDays = next;
				if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
					weeklyTime = argv[++i];
				}
			}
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
		if (arg === "--file") {
			if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
				flags.file = argv[++i];
			} else {
				flags.file = true;
			}
			continue;
		}
		if (arg === "--stack" && (!argv[i + 1] || argv[i + 1].startsWith("--"))) {
			flags.stack = true;
			continue;
		}
		if (arg === "--progress") {
			if (positionals[0] === "say" || !argv[i + 1] || argv[i + 1].startsWith("--")) {
				flags.progress = true;
			} else {
				flags.progress = argv[++i];
			}
			continue;
		}
		if (OPTIONAL_TOGGLE_FLAGS.has(arg)) {
			const next = argv[i + 1];
			if (next && /^(on|off|true|false)$/i.test(next)) {
				flags[arg.slice(2)] = argv[++i];
			} else {
				flags[arg.slice(2)] = true;
			}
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
			const positionalThread =
				!recallSub && typeof sub === "string" && THREAD_NAMES.has(sub.toLowerCase())
					? sub.toLowerCase()
					: undefined;
			const thread = typeof flags.thread === "string" ? flags.thread : positionalThread;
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
					...(thread ? { thread } : {}),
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
					...(sub ? { name: sub } : {}),
					...(typeof flags.preset === "string" ? { preset: flags.preset } : {}),
					...(typeof flags.command === "string" ? { command: flags.command } : {}),
					...(typeof flags.role === "string" ? { roleId: flags.role } : {}),
					...(typeof flags.account === "string" ? { account: flags.account } : {}),
					...(typeof flags.dir === "string" ? { dir: flags.dir } : {}),
					...(typeof flags.band === "string" ? { band: flags.band } : {}),
					...(typeof flags.space === "string" ? { space: flags.space } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
					...(typeof flags.replace === "string" ? { replace: flags.replace } : {}),
					...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
					...(typeof flags.color === "string" ? { color: flags.color } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(flags.maestro !== undefined ? { maestro: flags.maestro } : {}),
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
					...(typeof flags.at === "string" ? { at: flags.at } : {}),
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
				// Padrão Maestri: `note create [content] [--name "Name"] [--stack [Fichário]] [--color C]`
				const content = rest.join(" ");
				return {
					action: "note",
					subaction: "create",
					params: {
						...baseParams,
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						content,
						locked: Boolean(flags.locked),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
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

		case "app": {
			if (sub === "check" || sub === "list") {
				return { action: "app", subaction: sub, params: baseParams };
			}
			if (sub === "start") {
				const command = rest.join(" ").trim();
				return {
					action: "app",
					subaction: "start",
					params: {
						...baseParams,
						...(command ? { command } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.target === "string" ? { target: flags.target } : {}),
						...(toNum(flags.width) !== undefined ? { width: toNum(flags.width) } : {}),
						...(toNum(flags.height) !== undefined ? { height: toNum(flags.height) } : {}),
					},
				};
			}
			if (sub === "screenshot") {
				return {
					action: "app",
					subaction: "screenshot",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.out === "string" ? { out: flags.out } : {}),
					},
				};
			}
			if (sub === "type") {
				return {
					action: "app",
					subaction: "type",
					params: {
						...baseParams,
						target: rest[0],
						text: rest.slice(1).join(" "),
					},
				};
			}
			if (sub === "key") {
				return {
					action: "app",
					subaction: "key",
					params: {
						...baseParams,
						target: rest[0],
						key: rest[1],
					},
				};
			}
			return {
				action: "app",
				subaction: sub ?? "list",
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "portal": {
			if (sub === "devices") {
				return { action: "portal", subaction: "devices", params: {} };
			}
			if (sub === "create") {
				const isSimulator = typeof flags.simulator === "string";
				const url = isSimulator
					? (typeof flags.url === "string" ? flags.url : undefined)
					: rest[0];
				const positionalName = isSimulator ? rest[0] : rest[1];
				const resolvedName = typeof flags.name === "string" ? flags.name : positionalName;
				return {
					action: "portal",
					subaction: "create",
					params: {
						...baseParams,
						...(url ? { url } : {}),
						...(isSimulator ? { simulator: flags.simulator } : {}),
						...(resolvedName ? { name: resolvedName } : {}),
						...(typeof flags.size === "string" ? { size: flags.size } : {}),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.partition === "string" ? { partition: flags.partition } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(typeof flags["proxy-only"] === "string" ? { proxyOnly: flags["proxy-only"] } : {}),
						...(flags["proxy-allow-direct"] ? { proxyAllowDirect: true } : {}),
						...(typeof flags["proxy-user"] === "string"
							? { proxyUser: flags["proxy-user"] }
							: typeof flags["proxy-username"] === "string"
								? { proxyUser: flags["proxy-username"] }
								: {}),
						...(typeof flags["proxy-password-env"] === "string"
							? { proxyPasswordEnv: flags["proxy-password-env"] }
							: {}),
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
				const resolvedName = typeof flags.name === "string" ? flags.name : rest[1];
				return {
					action: "portal",
					subaction: "duplicate",
					params: {
						...baseParams,
						target: rest[0],
						...(resolvedName ? { name: resolvedName } : {}),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
					},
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
						...(flags["no-proxy"] ? { noProxy: true } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(typeof flags["proxy-only"] === "string" ? { proxyOnly: flags["proxy-only"] } : {}),
						...(flags["no-proxy-allow-direct"]
							? { noProxyAllowDirect: true }
							: flags["proxy-allow-direct"]
								? { proxyAllowDirect: true }
								: {}),
						...(typeof flags["proxy-user"] === "string"
							? { proxyUser: flags["proxy-user"] }
							: typeof flags["proxy-username"] === "string"
								? { proxyUser: flags["proxy-username"] }
								: {}),
						...(flags["no-proxy-password"] ? { noProxyPassword: true } : {}),
						...(typeof flags["proxy-password-env"] === "string"
							? { proxyPasswordEnv: flags["proxy-password-env"] }
							: {}),
						...(flags["proxy-password-stdin"] ? { proxyPasswordStdin: true } : {}),
						...(typeof flags.simulator === "string" ? { simulator: flags.simulator } : {}),
						...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
					},
				};
			}
			if (sub === "check" && rest.length <= 1 && typeof flags.selector !== "string") {
				return {
					action: "portal",
					subaction: "screenshot",
					params: {
						...baseParams,
						target: rest[0],
						saveCapture: true,
					},
				};
			}
			return {
				action: "portal",
				subaction: sub,
				params: {
					...baseParams,
					...(rest[0] ? { target: rest[0] } : {}),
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
				if (typeof flags.tmux === "string") {
					return {
						kind: "tmux",
						host: flags.tmux,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (typeof flags.sandbox === "string") {
					return {
						kind: "sandbox",
						host: flags.sandbox,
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
				const toIndex = toNum(flags.to) ?? toNum(rest[1]);
				return {
					action: "space",
					subaction: "move",
					params: {
						target: rest[0],
						...(toIndex !== undefined ? { index: toIndex } : {}),
						...(flags.left ? { direction: "left" } : {}),
						...(flags.right ? { direction: "right" } : {}),
					},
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
						rootDir: typeof flags.dir === "string" ? flags.dir : rest[1],
						...(typeof flags.space === "string" ? { spaceId: flags.space } : {}),
						...(typeof flags.color === "string" ? { folderColor: flags.color } : {}),
						...(typeof flags.from === "string" ? { from: flags.from } : {}),
						...(typeof flags.group === "string" ? { group: flags.group } : {}),
						...(typeof flags.folder === "string" ? { folder: flags.folder } : {}),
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
				const prRef =
					typeof flags.pr === "string"
						? flags.pr
						: typeof flags["pull-request"] === "string"
							? flags["pull-request"]
							: undefined;
				return {
					action: "floor",
					subaction: "create",
					params: {
						...baseParams,
						...(rest[0] ? { name: rest[0] } : {}),
						...(typeof flags.branch === "string" ? { branch: flags.branch } : {}),
						...(prRef ? { pr: prRef } : {}),
						...(typeof flags.partitura === "string" ? { partitura: flags.partitura } : {}),
						existingBranch: Boolean(flags["existing-branch"]),
						noGit: Boolean(flags["no-git"]),
						copyMode: Boolean(flags["copy-mode"] || flags.copy),
						...(flags["copy-ground"] ? { copyGround: true } : {}),
						...(typeof flags.from === "string" ? { from: flags.from } : {}),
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
				// Padrão Maestri: `floor status "Text" [--floor "Name"] [--state ...] [--progress ...]`
				const explicitText = typeof flags.text === "string" ? flags.text : undefined;
				const statusText = explicitText ?? (rest.length > 0 ? rest.join(" ") : undefined);
				const targetFloor =
					typeof flags.floor === "string"
						? flags.floor
						: explicitText !== undefined && rest[0]
							? rest[0]
							: undefined;
				return {
					action: "floor",
					subaction: "status",
					params: {
						...baseParams,
						...(targetFloor ? { floor: targetFloor } : {}),
						...(typeof flags.state === "string" ? { statusState: flags.state } : {}),
						...(statusText !== undefined ? { statusText } : {}),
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
						force: Boolean(flags.force),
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
				const maxRuns = toNum(flags.count) ?? toNum(flags["max-runs"]);
				const targetTerminal =
					typeof flags.terminal === "string"
						? flags.terminal
						: typeof flags.target === "string"
							? flags.target
							: undefined;
				return {
					action: "routine",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						command: typeof flags.command === "string" ? flags.command : rest[1],
						schedule: buildSchedule(flags),
						...(typeof flags.id === "string" ? { id: flags.id } : {}),
						...(targetTerminal ? { terminal: targetTerminal } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						reminder: Boolean(flags.reminder),
						...(flags["no-notify"] ? { noNotify: true } : flags.notify ? { notify: true } : {}),
						skipIfBusy: !flags["no-skip-if-busy"],
						enabled: !flags.disabled,
						...(maxRuns !== undefined ? { count: maxRuns } : {}),
					},
				};
			}
			if (sub === "edit") {
				const sched = buildSchedule(flags);
				const maxRuns = toNum(flags.count) ?? toNum(flags["max-runs"]);
				const targetTerminal =
					typeof flags.terminal === "string"
						? flags.terminal
						: typeof flags.target === "string"
							? flags.target
							: undefined;
				return {
					action: "routine",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(sched ? { schedule: sched } : {}),
						...(targetTerminal ? { terminal: targetTerminal } : {}),
						...(maxRuns !== undefined ? { count: maxRuns } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						...(flags["no-notify"] ? { noNotify: true } : flags.notify ? { notify: true } : {}),
						...(flags.reminder ? { reminder: true } : {}),
						...(flags["no-skip-if-busy"] ? { skipIfBusy: false } : {}),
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
						...(typeof flags.commands === "string"
							? { commands: flags.commands }
							: flags["no-commands"]
								? { commands: false }
								: {}),
						...(typeof flags["note-text"] === "string"
							? { noteText: flags["note-text"] }
							: flags["no-note-text"]
								? { noteText: false }
								: {}),
						...(typeof flags["chat-history"] === "string" ? { chatHistory: flags["chat-history"] } : {}),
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
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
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
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.label === "string" ? { label: flags.label } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(flags.maestro !== undefined ? { maestro: flags.maestro } : {}),
						...(flags.chat !== undefined ? { chat: flags.chat } : {}),
						...(flags["quick-start"] !== undefined ? { quickStart: flags["quick-start"] } : {}),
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
				return {
					action: "role",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(rest[1] !== undefined ? { oldText: rest[1] } : {}),
						...(rest[2] !== undefined ? { newText: rest[2] } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
					},
				};
			}
			if (sub === "assign") {
				// Padrão Maestri: `role assign <targetNode|me> <role | --none>`
				return {
					action: "role",
					subaction: "assign",
					params: {
						...baseParams,
						targetNode: rest[0] ?? "me",
						...(flags.none ? { none: true } : { role: rest[1] }),
					},
				};
			}
			if (sub === "delete") {
				return {
					action: "role",
					subaction: "delete",
					params: {
						target: rest[0],
						force: Boolean(flags.force),
					},
				};
			}
			return { action: "role", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
		}

		default:
			return { action: action ?? "", subaction: sub, params: baseParams };
	}
}

async function readStdinUtf8() {
	const chunks = [];
	for await (const chunk of process.stdin) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function resolveSocketTimeoutMs(req) {
	const requested = toNum(req?.params?.timeoutMs);
	if (requested !== undefined && requested > 0) {
		return Math.max(65_000, Math.round(requested) + 15_000);
	}
	if (req?.action === "ask" && !req?.params?.noWait) {
		return 75_000;
	}
	return 65_000;
}

function sendRequest(socketPath, payload) {
	const timeoutMs = resolveSocketTimeoutMs(payload);
	return new Promise((resolve, reject) => {
		const socket = net.createConnection(socketPath);
		let buffer = "";
		socket.setEncoding("utf8");

		const timer = setTimeout(() => {
			socket.destroy();
			reject(new Error("Tempo esgotado aguardando resposta do Orquestra."));
		}, timeoutMs);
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
		const topic =
			positionals[0] === "help"
				? positionals[1]?.toLowerCase()
				: positionals[0]?.toLowerCase();
		if (topic && Object.hasOwn(COMMAND_HELP, topic)) {
			process.stdout.write(`${COMMAND_HELP[topic]}\n`);
		} else {
			process.stdout.write(HELP_TEXT);
		}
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
	const callerToken =
		(typeof flags.token === "string" ? flags.token : undefined) ?? process.env.ORQUESTRA_TOKEN;

	let req;
	try {
		req = buildRequest(positionals, flags);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Erro ao montar requisição: ${msg}\n`);
		process.exit(1);
	}
	if (callerNodeId) req.callerNodeId = callerNodeId;
	if (callerToken) req.token = callerToken;

	// Resolve --proxy-password-env no processo da CLI (nunca ler process.env no Electron).
	if (typeof req.params?.proxyPasswordEnv === "string") {
		const varName = req.params.proxyPasswordEnv;
		delete req.params.proxyPasswordEnv;
		if (!/^[A-Z_][A-Z0-9_]*$/i.test(varName)) {
			process.stderr.write(`Erro: nome de variável '--proxy-password-env' inválido: '${varName}'.\n`);
			process.exit(1);
		}
		const secret = process.env[varName];
		if (!secret) {
			process.stderr.write(`Erro: variável de ambiente '${varName}' não está definida.\n`);
			process.exit(1);
		}
		req.params.proxyPassword = secret;
	}

	if (req.params?.proxyPasswordStdin) {
		delete req.params.proxyPasswordStdin;
		const secret = (await readStdinUtf8()).replace(/\r?\n$/, "");
		if (secret) req.params.proxyPassword = secret;
	}

	// Suporte a pipe em `cat resposta.md | orquestra say`
	if (
		req.action === "say" &&
		!req.params?.message &&
		!req.params?.file &&
		!req.params?.question &&
		!process.stdin.isTTY
	) {
		const piped = (await readStdinUtf8()).trimEnd();
		if (piped) {
			req.params.message = piped;
		}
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
