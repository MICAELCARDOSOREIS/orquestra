/**
 * Textos de ajuda e parser de argumentos do CLI oficial do Orquestra.
 */

export const HELP_TEXT = `Orquestra CLI — Controle do canvas espacial, agentes, bands, chat, floors, rotinas, portais e partituras.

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

  ask <alvo> <prompt> [--no-wait] [--silent] [--timeout <ms>] [--raw] [--batch '<json>']
      Faz um pedido a outro terminal e espera o resultado (vários em paralelo com --batch).
      Agentes ocupados recebem o pedido quando ficarem livres. Se a espera acabar, ou com
      --no-wait, o resultado chega sozinho na conversa do agente que pediu.
      Suporta endereçamento cross-workspace ("Nome @ Workspace") e cross-space ("Nome @ Space > Workspace").

  delegate <nome> <pedido> --as <responsabilidade> [--files <a/**,b>] [--preset <id>]
      Entrega trabalho a um agente da equipe e cria o terminal dele se não existir (só Maestro).
      Não espera: o resultado chega na conversa do Maestro.

  task [list [--all] | show <pedido> | wait <pedido> [--timeout <ms>] | resume <pedido> | cancel <pedido>]
      Acompanha os pedidos feitos e recebidos por este terminal e retoma os que ficaram em pausa.

  files [list | wait <arquivo> [--timeout <ms>]]
      Mostra os arquivos reservados na equipe ou espera um ser liberado.

  board [show | write - | add <texto>]
      Mural da equipe: rotas, formatos e nomes combinados (só o Maestro reescreve).

  restore [list | diff <ponto> | apply <ponto>]
      Pontos de retorno criados antes de a equipe começar (só Maestro).

  reply <pedido> <resultado>
      Responde a um pedido recebido (agentes integrados respondem sozinhos ao terminar).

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

  status <working|waiting|done|idle>
      Informa o estado deste agente à Central de agentes (o Claude Code faz isso sozinho).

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
  app start [--name <nome>] [--width <n>] [--height <n>] [--isolated] [--] <comando...>
  app stop <alvo> | maximize <alvo> | resize <alvo> <largura> <altura> | wait <alvo> [--state <running|stopped>] [--timeout <ms>]
  app screenshot <alvo> [--out <arquivo.png>]
  app type <alvo> [--] <texto> | key <alvo> <tecla>
  app click <alvo> <x> <y> [--right|--middle|--double]
  app move <alvo> <x> <y> | drag <alvo> <x1> <y1> <x2> <y2> [--steps <n>] | scroll <alvo> <dy> [--x <x>] [--y <y>]
      Lança e controla apps Linux embutidos (Wayland/Xwayland isolado via labwc/wayvnc/RFB/grim/wtype).

  niri windows | focus <id|app|titulo> | toggle-orquestra
      Lista e foca janelas nativas no compositor Wayland Niri via \`niri msg --json\`.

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

export const COMMAND_HELP = {
	list: `Uso: orquestra list [--floor <id>] [--workspace <ref>] [--json]\nLista você, cards conectados (incluindo membros de band), árvore de notas e conexões.`,
	app: `Uso:\n  orquestra app check | list | status <alvo>\n  orquestra app start [--name <nome>] [--width <n>] [--height <n>] [--isolated] [--] <comando...>\n  orquestra app stop <alvo> | maximize <alvo> | resize <alvo> <largura> <altura> | wait <alvo> [--state <running|stopped>] [--timeout <ms>]\n  orquestra app screenshot <alvo> [--out <arquivo.png>]\n  orquestra app type <alvo> [--] <texto>\n  orquestra app key <alvo> <tecla>\n  orquestra app click <alvo> <x> <y> [--right|--middle|--double]\n  orquestra app move <alvo> <x> <y>\n  orquestra app drag <alvo> <x1> <y1> <x2> <y2> [--right|--middle] [--steps <n>]\n  orquestra app scroll <alvo> <dy> [--x <x>] [--y <y>]\nUse \`--\` antes do comando quando ele tiver flags próprias (ex.: \`orquestra app start --name ok -- zenity --info --text="OK"\`).`,
	niri: `Uso:\n  orquestra niri windows\n  orquestra niri focus <id|app_id|titulo>\n  orquestra niri toggle-orquestra\nIntegra o Orquestra com janelas nativas do compositor Wayland Niri.`,
	ask: `Uso:\n  orquestra ask <alvo> <prompt> [--no-wait] [--silent] [--timeout <ms>] [--raw]\n  orquestra ask <alvo> - < pedido.md\n  orquestra ask --batch '{"A": "prompt", "B": "prompt"}' [--timeout <ms>]\nEnvia prompt a terminais conectados (suporta "Nome @ Workspace" e "Nome @ Space > Workspace").\n\nO pedido entra na fila do agente e é entregue quando ele estiver livre. A resposta traz \`taskId\`, \`state\`, \`output\` e \`files\`.\n  --no-wait   Não espera: o resultado chega na conversa de quem pediu quando o trabalho terminar.\n  --silent    Não envia o resultado depois; consulte com \`orquestra task show <pedido>\`.\n  --timeout   Tempo de espera (padrão: 60000). Se acabar, o pedido continua valendo.\n  --raw       Envia teclas sem fila nem acompanhamento.`,
	delegate: `Uso:\n  orquestra delegate <nome> <pedido> --as <responsabilidade> [--files <áreas>] [--preset <id>]\n  orquestra delegate <nome> - --as <responsabilidade> < pedido.md\nCria o agente abaixo do Maestro, ligado a ele, e entrega o pedido. Se o nome já existir, reaproveita o agente e \`--as\` é opcional. Sem \`--preset\`, usa o mesmo agente do Maestro.\n  --files  Pastas e arquivos só dele até o pedido terminar, separados por vírgula (ex.: "server/**,package.json").`,
	files: `Uso:\n  orquestra files [list]\n  orquestra files wait <arquivo> [--timeout <ms>]\nUm arquivo fica reservado a quem o edita até o fim do turno; uma área, até o fim do pedido.`,
	board: `Uso:\n  orquestra board\n  orquestra board write - < mural.md\n  orquestra board add "<texto>"\nO mural é a Nota "Mural da equipe", ligada ao Maestro e criada na primeira escrita. \`write\` substitui tudo (só Maestro); \`add\` acrescenta uma linha com o nome de quem escreveu. Limite: 20000 caracteres.`,
	restore: `Uso:\n  orquestra restore [list]\n  orquestra restore diff <ponto>\n  orquestra restore apply <ponto>\nVolta os arquivos do projeto ao ponto e apaga os criados depois dele. O estado atual é guardado antes e pode ser recuperado. Não altera commits nem arquivos ignorados pelo Git.`,
	task: `Uso:\n  orquestra task [list] [--all]\n  orquestra task show <pedido>\n  orquestra task wait <pedido> [--timeout <ms>]\n  orquestra task resume <pedido>\n  orquestra task cancel <pedido>\nEstados: queued, running, paused, done, failed, interrupted, cancelled. Cancelar não interrompe um agente que já começou.\nUm pedido fica em pausa (paused) quando o app fecha antes do fim; só quem o fez pode retomá-lo.`,
	reply: `Uso:\n  orquestra reply <pedido> <resultado>\n  orquestra reply <pedido> - < resultado.md\nEnvia o resultado de um pedido recebido a quem o fez.`,
	check: `Uso: orquestra check <alvo> [--lines <n>] [--json]\nLê a saída atual do terminal alvo sem enviar entrada.`,
	say: `Uso:\n  orquestra say [mensagem] [--thread <cor>] [--progress] [--file [caminho]] [--attach <arquivo>...]\n  orquestra say --question <texto> --option <A> [--detail <nota>] [--recommended] --option <B>\n  cat resposta.md | orquestra say\nEnvia mensagem no chat do terminal. --file limitado a 256 KB; --question exige ao menos 2 --option.`,
	recall: `Uso:\n  orquestra recall [blue|purple|pink|red|orange|yellow|green] [--turns <1-500> | --last <day|week|month|N> | --from <DATA> [--to <DATA>] | --all] [--json]\n  orquestra recall list\n  orquestra recall attachment <idOuNome>\nPadrão: últimos 10 turnos da thread ativa, omitindo atualizações --progress.`,
	notify: `Uso: orquestra notify <mensagem> [--title <titulo>]\nEnvia notificação do sistema (máximo de 500 caracteres).`,
	status: `Uso: orquestra status <working|waiting|done|idle>\nInforma o estado do agente deste terminal: trabalhando, à espera de você, terminou ou parado.`,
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

export const VALUE_FLAGS = new Set([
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
	"--as",
	"--files",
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
	"--steps",
]);

export const OPTIONAL_TOGGLE_FLAGS = new Set(["--maestro", "--chat", "--quick-start"]);

export function parseArgv(argv) {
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
