# Orquestra

Workspace espacial de desenvolvimento em canvas infinito para orquestrar agentes de IA, terminais PTY reais, notas e portais — construído com **Electron + Node 24 + React 19 + TypeScript + Vite + xterm.js + node-pty**.

Abra **Configurações** em `Ctrl+,` ou pelas reticências do canvas. Em **Acessibilidade**, ajuste o contraste e reduza o movimento. As 14 categorias incluem atalhos graváveis (com proteção contra teclas simples sem modificador), agentes, ambientes, dispositivos SSH e dados. Em **Dados**, os backups são locais e automáticos por padrão. Confira o [relatório de funcionalidades e testes](docs/paridade-maestri.md).

## Área de trabalho

- **Canvas infinito:** pan (`Espaço + arraste` ou botão do meio), zoom (`-` / `100%` / `+` / `Ctrl + scroll`), grade espacial opcional, seleção múltipla, arraste, redimensionamento de cards, desenho livre e minimapa interativo.
- **Terminais PTY reais:** sessões reais via `node-pty` + `xterm.js` (scrollback limitado a 5.000 linhas) com presets rápidos (`Antigravity`, `Claude Code`, `Codex`, `OpenCode`, `Terminal`), indicador de status (ativo/encerrado), trava de rolagem, árvore de processos do PTY e reinício imediato.
- **Sidebar de Workspaces & Spaces:** criar, renomear, filtrar, fixar, reordenar, excluir (com confirmação) e alternar workspaces locais ou remotos (SSH, Docker, Podman, tmux local e Docker efêmero), salvando layout e viewport automaticamente.
- **Notas, Partituras, Rotinas e Portais:** notas Markdown com fichários, busca de fontes e vínculo bidirecional com arquivos `.md`/`.txt`; partituras salváveis, duplicáveis e transferíveis em JSON; rotinas e lembretes com histórico de até 100 disparos; portais web/móveis, consulta ADB e **apps Linux embutidos** em sessão Wayland/Xwayland isolada (`labwc` + `wayvnc` em socket Unix privado `0700` + `noVNC`).
- **Portal de Apps Linux embutidos:** abre apps como Spotify, Firefox, Chrome, Godot ou Blender dentro do canvas sem criar janela externa no Niri, com áudio do sistema preservado, clipboard bidirecional, **perfil isolado opcional** (evita conflito de *singleton* com instâncias abertas fora do Orquestra), presets de resolução (`1280×720`, `1600×900`, `1920×1080`, `1024×640`, `390×844`) e encerramento automático em *unload*, *land*/*delete* de floor e saída do app.
- **Modo Foco e composer acoplado:** o foco preenche toda a área útil (barra superior compacta de `44px`, seletor `< 1/N >` e navegação por `Ctrl+Tab`/`Ctrl+Shift+Tab` ou `Alt+Setas` mesmo enquanto digita no terminal). O composer de mensagem fica acoplado abaixo do `xterm.js` em largura total, com toggle rápido no rodapé (`Ctrl+Shift+P`).
- **CLI para agentes (`orquestra app ...`):** permite lançar, aguardar, capturar tela (`grim`), digitar/enviar teclas (`wtype`) e controlar o mouse (`click`, `move`, `scroll` via RFB 3.8 pixel-exato) em apps Linux embutidos direto do terminal.
- **UX e acessibilidade:** foco claro entre canvas e terminal (`Ctrl+Shift+Esc` devolve foco ao canvas), modais `<dialog>` com Escape em camadas, toasts em Top Layer, respeito a `prefers-reduced-motion: reduce`, contraste >= 4,5:1 e controle de memória (*unload* de workspaces/floors inativos).

### Organização do canvas

Abra **Organizar canvas** no canto superior direito ou em **Configurações → Canvas**. As preferências visuais são locais. O zoom não tem limites para ajustar: vai de 2% a 500%, e os nomes dos cards continuam legíveis de longe.

| Modo | Uso |
| --- | --- |
| Assistido | Encaixa cartões ao soltar. Permite desligar o magnetismo, as guias e a divisão por borda. |
| Livre | Permite mover, redimensionar e sobrepor cartões sem encaixe. |
| Grade | Distribui os cartões em linhas e colunas e respeita posições bloqueadas. Volte ao Assistido ou Livre para editar manualmente. |
| Foco | Amplia um cartão temporariamente. Clique duas vezes no cabeçalho do terminal ou pressione Esc para voltar. |

- No modo Assistido, arraste o cabeçalho do terminal até a borda esquerda, direita, superior ou inferior. A divisão usa o outro terminal desbloqueado mais à frente quando há espaço.
- Selecione um cartão e abra **Organizar canvas** para bloquear sua posição. Para terminais, ajuste também a fonte ou revise uma cópia das configurações antes de criar uma nova sessão.
- Selecione vários cartões por arraste para agrupá-los por projeto. Use **Salvar ou aplicar layout** para abrir Partituras.
- Arraste as alças pontilhadas para mover as barras. Use **Repor posição das barras** se precisar recuperá-las. O minimapa permite ir diretamente a um cartão pelo nome.
- A atividade é estimada pela saída da sessão nos últimos 2,5 segundos. Uma pausa na saída não garante que o agente terminou. O indicador de conclusão depende do encerramento da sessão.

## Pré-requisitos

- Linux (Wayland/Niri ou X11), Node.js 24+, `npm`, toolchain C++ (`make`, `g++`, `python3`) para o módulo nativo `node-pty`.
- **Opcional — Portal de Apps Linux embutidos:** `labwc` e `wayvnc` (no Arch/CachyOS: `sudo pacman -S labwc wayvnc`), além de `grim` (screenshots) e `wtype` (digitação/teclas via CLI). O controle de mouse (`click`, `move`, `scroll`) usa RFB 3.8 nativo em Node sem exigir `ydotool` ou root.

## Central de agentes, busca e desfazer

- **Central de agentes:** o botão no rodapé da barra lateral mostra quem precisa de você, quem terminou e quem trabalha. `Ctrl+Shift+A` leva ao próximo que pede atenção.
- **Responder pela Central:** permita ou negue um pedido, responda a uma pergunta ou envie a próxima instrução sem ir até o card. O pedido aparece inteiro, e só a interface aprova: nenhum agente aprova outro.
- **Planos do Claude Code:** leia o plano na Central e aprove, ou escreva o que mudar. Aprovado por ali, ele ainda pede permissão para cada edição.
- **Histórico:** o que cada agente recebeu, quanto tempo levou, quantos comandos rodou e quais arquivos alterou com ferramentas de edição. Fica só neste computador, com os 200 pedidos mais recentes. Clique em um arquivo para ver o que o agente mudou nele naquele pedido; alterações feitas por comandos, como `sed`, podem não aparecer.
- **Repouso:** um agente parado há 60 minutos é encerrado para liberar RAM e retoma a conversa quando você abre o card. Ajuste ou desligue em "Organizar canvas" → Memória. Não entram em repouso agentes trabalhando, à espera de você, com texto não enviado, com processos próprios abertos ou sem estado confirmado pelos hooks.
- **Estado real:** o Claude Code avisa sozinho. O Antigravity avisa quando espera uma permissão ou resposta sua. Codex e OpenCode são ativados em Configurações, Agentes; no Codex, também é preciso confiar nos hooks com `/hooks`. Nos demais, o estado é estimado pela saída do terminal ou informado com `orquestra status <working|waiting|done|idle>`.
- **Terminais persistentes:** ligue em Configurações, Sistema, "Manter terminais abertos ao fechar o Orquestra" (requer `tmux`). Os agentes continuam trabalhando com o app fechado e voltam com o histórico. Fechar o card encerra de verdade. Nesse modo, programas de tela cheia não recebem a roda do mouse.
- **Central no celular:** em Configurações → Agentes, ative o acesso, leia o QR e responda aos agentes pelo navegador do celular. Exige o Tailscale nos dois aparelhos e vem desligada.
- **Uso das contas:** a Central mostra quanto das cotas do Claude e do Codex já foi usado e quando renovam, por conta, sem enviar nada para fora. O Claude só informa depois da primeira resposta em um card do Orquestra.
- **Automação dos andares:** em Andares → Automação, defina o que roda ao criar um andar, um comando Executar (abre em um card) e o que roda antes de remover. Um andar também pode ser concluído com a abertura de um PR.
- **Prompts salvos:** guarde mensagens pelo menu de anexos e insira digitando `$` no campo de mensagem.
- **Revisão no canvas:** no card de Arquivos, a aba Revisão mostra o que mudou e acompanha os agentes. Escolha linhas do trecho (Shift amplia), escreva o pedido e envie ao agente. Dali também saem commit só dos arquivos marcados, envio, atualização, PR (`gh` ou `glab`) e histórico.
- **Memória:** o monitor mostra o uso real, inclui os agentes e permite encerrar os que estão parados.
- **Busca no conteúdo:** em `Ctrl+K`, a partir de três letras, a busca inclui o texto de notas e terminais de todos os workspaces.
- **Desfazer:** `Ctrl+Z` e `Ctrl+Shift+Z` valem para mover, editar, conectar, desenhar e fechar cards. O histórico é separado por andar e nunca encerra terminais.

## Equipe do Maestro (`orquestra delegate`)

Ative **Maestro** em um card do Claude Code e diga o objetivo. Ele divide o trabalho, cria um terminal para cada agente abaixo do próprio card, com nome e responsabilidade, entrega os pedidos e recebe os resultados na conversa.

```bash
orquestra delegate Testes "cubra a rota /sync" --as "Escrever os testes da API" [--preset codex]
```

- A responsabilidade aparece no cabeçalho do card e na Central, e vale para a sessão inteira do Claude Code. O papel (Role) escolhido no card também passa a valer.
- São até 6 agentes por Maestro. Repetir o nome reaproveita o agente. Só o Maestro cria agentes.
- O Maestro delega sem pedir confirmação. Cada agente continua pedindo as próprias permissões, que você responde na Central.
- As instruções entram quando a sessão abre: ao ativar o Maestro em um card já aberto, reinicie o terminal dele.
- **Memória:** antes de criar um agente, o Orquestra confere se há memória livre para ele (450 MB para o OpenCode, 350 MB para os demais) e mais 600 MB para o sistema. Se faltar, o Maestro é orientado a reaproveitar alguém da equipe. Reaproveitar nunca é barrado.
- **Porta própria:** cada agente da equipe abre com `PORT` e `ORQUESTRA_PORT`, entre 3100 e 3999, sempre a mesma enquanto o card existir. Uma `PORT` definida por você no comando do card prevalece.
- O Maestro automático depende do Claude Code. Os outros agentes podem fazer parte da equipe ou usar o comando se você pedir.

### Sem conflitos na equipe

Os agentes de uma equipe dividem a mesma pasta. O Orquestra confere cada edição e comando antes de acontecer:

- **Arquivo com dono:** quem edita um arquivo o reserva até o fim do turno. Com `--files "server/**,package.json"`, o Maestro reserva áreas inteiras até o fim do pedido, sem sobreposição.
- **Um comando pesado por vez:** instalações, builds e migrações esperam a vez, por até 9 minutos.
- **Git no final:** enquanto há pedidos em aberto, `commit`, `stash`, troca de branch e afins são barrados. Consultas continuam liberadas.
- **Ponto de retorno:** antes de a equipe começar, os arquivos são guardados no Git local, sem mexer em branch, índice ou `stash`. Ficam os 10 mais recentes.
- **Conferência:** quando o último pedido termina, o Maestro é orientado a rodar os testes e devolver cada erro ao responsável.

```bash
orquestra files list | wait <arquivo>
orquestra restore list | diff <ponto> | apply <ponto>
```

**Limites:** é proteção contra acidentes: um script pode alterar arquivos por fora, e o Maestro só é avisado quando o Claude Code informa a alteração. Arquivos ignorados pelo Git, como `.env`, não entram no ponto de retorno.

### Mural da equipe

Rotas, formatos e nomes combinados ficam em uma Nota comum, "Mural da equipe", ligada ao Maestro e criada na primeira escrita. Você pode editá-la ou bloqueá-la: bloqueada, os agentes só leem. O limite é de 20 mil caracteres. Se a nota for renomeada ou desligada do Maestro, a próxima escrita cria outra.

```bash
orquestra board                     # mostra
orquestra board write - < mural.md  # substitui (só Maestro)
orquestra board add "<texto>"       # acrescenta uma linha com o nome de quem escreveu
```

### Quando o app fecha

Os pedidos ficam guardados neste computador (`agent-tasks.json`, acesso só do seu usuário). Ao reabrir, os que estavam na fila ou em andamento aparecem **em pausa**, e nada é enviado a um agente sem você mandar. Retome pela Central ou, no terminal de quem fez o pedido, com `orquestra task resume <pedido>`: o agente é aberto se preciso, as áreas voltam a ser reservadas e, se o trabalho já tinha começado, ele é avisado para conferir o que já está feito. Resultados que não chegaram a ser entregues continuam em `orquestra task show <pedido>`.

### Quais agentes funcionam

| Agente | Maestro e equipe | Conflito barrado | Avisa o fim |
|---|---|---|---|
| Claude Code | sim | sim | sim |
| Antigravity (`agy`) | sim | sim | sim |
| OpenCode | sim | sim | sim |
| Codex | sim, com a integração | com a integração | com a integração; sem ela, por `orquestra reply` |
| Outros (Gemini, Aider…) | só equipe | não, só recebem as regras | por `orquestra reply` |

As instruções valem só para a sessão do card, sem alterar o projeto nem a configuração do agente (`src/main/agent-launch.ts`). Se o `config.toml` do Codex já define `developer_instructions`, ele prevalece. Na equipe, o OpenCode e o Antigravity abrem com um servidor próprio, o que usa mais memória (cerca de 400 MB por OpenCode).

## Pedidos entre agentes (`orquestra ask`)

```bash
orquestra ask Beta "crie os testes da rota /sync"      # espera o resultado
orquestra ask Beta "construa a tela de login" --no-wait # segue trabalhando; o resultado chega depois
orquestra ask Beta - < pedido.md                        # pedido longo
orquestra task list | show <pedido> | wait <pedido> | resume <pedido> | cancel <pedido>
orquestra reply <pedido> "<resultado>"                  # agentes sem integração
```

- **Fila:** o pedido é entregue quando o agente fica livre, um por vez. Nada é escrito enquanto ele trabalha, espera uma permissão ou tem texto não enviado.
- **Resultado:** com o Claude Code, o Codex e o OpenCode integrados, quem pediu recebe a mensagem final e os arquivos alterados, na própria conversa. Se a espera acabar antes (60 s por padrão), o pedido continua valendo.
- **Delegação em cadeia:** um agente que delegou só conclui o próprio pedido depois de receber o que pediu.
- **Falhas:** interrupção, erro, reinício ou encerramento do terminal também são informados a quem pediu.
- **Limites:** sem integração, o fim é estimado por silêncio na saída. Em um shell, o resultado não é escrito no terminal: use `orquestra task`. Um pedido em aberto quando o app fecha fica em pausa até alguém retomá-lo. Com **terminais persistentes**, o agente continua trabalhando: se ele terminar com o app fechado, o pedido aparece concluído na próxima abertura, com o resultado em `orquestra task show`.

## CLI para agentes de IA (`orquestra app`)

```bash
orquestra app check | list | status <alvo>
orquestra app start [--name <nome>] [--width <n>] [--height <n>] [--isolated] [--] <comando...>
orquestra app wait <alvo> [--state <running|stopped>] [--timeout <ms>]
orquestra app screenshot <alvo> [--out <arquivo.png>]
orquestra app type <alvo> [--] <texto>
orquestra app key <alvo> <tecla>                  # ex.: enter, esc, ctrl+l
orquestra app click <alvo> <x> <y> [--right|--middle|--double]
orquestra app move <alvo> <x> <y>
orquestra app scroll <alvo> <dy> [--x <x>] [--y <y>]
orquestra app maximize <alvo> | stop <alvo>
```

Use `--` antes de comandos com flags próprias (ex.: `orquestra app start --name ok -- zenity --info --text="OK"`).

## Terminal, chat e arquivos

- **Buscar no terminal:** menu ⋯ do card. `Enter` avança, `Shift+Enter` volta e `Esc` fecha.
- **Aparência e cópia:** em Configurações, Terminal, escolha as cores (Orquestra, Dracula, Nord, Gruvbox ou Claro) e ligue "Copiar ao selecionar".
- **GPU:** opcional, na mesma página. Vale para o terminal selecionado com zoom em 100%; fora disso o texto ficaria borrado.
- **Diagramas:** um bloco `mermaid` enviado por um agente aparece desenhado no chat.
- **Editor:** no card de Arquivos, abra um arquivo e clique em "Editar" (`Ctrl+S` salva; UTF-8, até 1 MiB). Se um agente mudar o arquivo enquanto você edita, nada é sobrescrito sem você escolher.
- **Rotinas:** a pré-condição aceita vários comandos com `&&`. Pipes e redirecionamentos continuam sem efeito, porque nada passa pelo shell.

## Execução, Testes e Instalação Local

```bash
npm install
npm run check:architecture   # valida fronteiras MVVM em features/ e limite de 1500 linhas em src/ e bin/
npm run test                 # testes unitários (test/*.test.ts + src/renderer/src/features/**/tests/*.test.ts)
npm run typecheck            # checagem TypeScript (renderer, main, preload, shared)
npm run build                # build de produção (main + preload + renderer com code-splitting)
npm run check                # executa arquitetura + typecheck + testes + build
npm run dev                  # abre o app Electron em desenvolvimento (Wayland automático no Niri)
npm run smoke:e2e            # smoke test E2E real do Electron compilado e da CLI via socket Unix
npm run test:ui:todos        # todas as suítes de interface em paralelo, cada uma em um labwc virtual
npm run test:ui              # suíte Playwright de regressão (Modo Foco, navegação, composer, Portal Linux e CLI)
node scripts/install-desktop.mjs  # instala launcher ~/Applications/Orquestra/orquestra e atalho .desktop
```

### Pacotes e atualização

`npm run package` gera o AppImage e o `.deb` em `release/`. Nenhum dos dois exige Node no computador, nem para a CLI.

Em Configurações, Atualizações, o app instalado procura, baixa e instala a versão nova quando você pede. A troca acontece ao fechar, depois de salvar tudo; no `.deb`, o sistema pede a senha de administrador.

Para publicar, aumente a versão no `package.json` e envie a tag `v<versão>`. O workflow `release.yml` testa, gera os pacotes e cria um rascunho no GitHub. As pessoas só recebem a versão quando você publica o rascunho.

Scripts interativos opcionais (usam Playwright local, resolvido automaticamente via `ORQUESTRA_PLAYWRIGHT_PATH`, `playwright` ou `~/Projetos/diario/node_modules/playwright`):

```bash
node scripts/ui-paridade.cjs
node scripts/ui-fluxos.cjs
node scripts/benchmark.mjs --help
```

## Licença

[MIT](LICENSE).
