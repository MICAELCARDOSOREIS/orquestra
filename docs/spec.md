# Especificação — Orquestra (Fatia 1: MVP Espacial + Terminais PTY + Workspaces)

## Origem e Memória Prévia (`om` MCP)

Consultado o Obsidian Mind antes da especificação:
- `reference/Blueprint de Novo Projeto.md` e `brain/Regras de Engenharia.md`: português obrigatório, ADRs, fatias verticais verificáveis, TDD, branch `develop`.
- `reference/Ambiente e Ferramentas da Maquina.md` e `brain/Gotchas.md`: CachyOS Linux (Niri Wayland), Node 24, 11 GiB RAM total, `npm` 12 pode bloquear install-scripts por padrão.
- `reference/Padrão de Frontend — UX e Animação.md`: Limiar de Doherty, movimento interrompível, foco por teclado, `prefers-reduced-motion: reduce`, estados completos (vazio, carregando, encerrado, erro), confirmação antes de exclusão irreversível.
- Nada prévio registrado no cofre para o projeto `orquestra`.

## Objetivo da Fatia 1

Entregar o aplicativo desktop **Orquestra** executável no Linux (Niri Wayland) com:
1. **Sidebar esquerda de Workspaces & Spaces:**
   - Criar, filtrar, renomear, alternar e excluir (com confirmação explícita) workspaces apontando para um diretório real do disco.
   - Exibir contagem de terminais ativos por workspace e botão para descarregar (*unload*) sessões de workspaces inativos (economia de RAM).
2. **Canvas espacial infinito:**
   - Pan (botão do meio, arraste no fundo ou `Espaço + arraste`), zoom (`-` / `100%` / `+` / `Ctrl + roda do mouse`, sem limites ajustáveis: de `0.02x` a `5x`), centralizar/enquadrar (`Fit`).
   - Arraste e redimensionamento fluido de cards com snapping opcional, elevação de foco (*z-index*) e minimapa no canto inferior direito.
   - Barra de ferramentas flutuante superior para criar novos terminais (`Shell`, `Antigravity`, `Claude Code`, comando customizado).
3. **Terminais PTY reais (`node-pty` + `xterm.js`):**
   - Cada card abre um PTY real no diretório raiz do workspace, suportando redimensionamento dinâmico (`cols`/`rows`), cores 256/truecolor, cópia/cola e encerramento limpo.
   - Estados completos: inicializando, ativo, encerrado com código de saída + botão **Reiniciar**, e mensagem clara em caso de erro de diretório/comando.
   - Isolamento de foco: clique no terminal foca o PTY; clique no fundo ou botão/atalho (`Ctrl+Shift+Escape`) devolve o foco ao canvas.
4. **Persistência atômica em disco:**
   - Salvar spaces, workspaces, posições/tamanhos de cards e viewport em JSON atômico (write temp + rename) sob `app.getPath("userData")`, sem corromper em crash.

## Não-Objetivos da Fatia 1 (Reservados para Fatias 2–5)

- Notas adesivas Markdown, cabos SVG entre cards e CLI inter-agentes (Fatia 2).
- Floors com `git worktree` e composer flutuante `@menções` (Fatia 3).
- Rotinas agendadas e Portais Web `<webview>` / Android (Fatia 4).
- Partituras, visualizador de Diff Git e AppImage final (Fatia 5).

## Critérios de Aceite Verificáveis

1. `npm run test`, `npm run typecheck` e `npm run build` passam 100% verdes.
2. Testes unitários cobrem:
   - persistência atômica (criação, atualização, exclusão, corrupção segura/recuperação, sanitização de viewport e limites de cards);
   - matemática do canvas infinito (conversão tela↔mundo, zoom ancorado no cursor, clamp de zoom e cálculo de `fitView`);
   - ciclo de vida do gerenciador PTY (spawn, write, resize, kill, unload por workspace, limpeza no shutdown).
3. Execução real no Linux/Niri: app abre sem erros de console/sandbox, renderiza sidebar + canvas + terminal PTY funcional e é inspecionado visualmente via captura de tela.

## Interface de trabalho e menus do canvas

Referências do cofre — `work/active/Orquestra.md` e `reference/Padrão de Frontend — UX e Animação.md`. A comparação visual usa o Maestri instalado.

- Na primeira abertura, enquadrar o terminal pelas dimensões reais do canvas. Preservar posições e zoom personalizados.
- Oferecer ações do workspace por reticências e botão direito. Permitir fechar menus com Escape e clique externo.
- Disponibilizar os presets, o comando personalizado, notas, importação, texto livre e portais na barra central. A conexão entre cards fica nas reticências do canvas e nas ações de seleção.
- Exibir o menu de ações do terminal em tamanho legível independentemente do zoom.
- Distinguir portal web, card móvel de 390 × 844 e dispositivos Android via ADB. Informar busca, ausência de dispositivos e falha de consulta.

### Comparação interativa com o Maestri — 29/12/2026

Referências do Obsidian Mind em `work/active/Orquestra.md` e `work/active/2026-12-29-auditoria-de-paridade-do-orquestra-com-maestri-build-311.md`. A comparação usa os fluxos observados na interface local e as capturas fornecidas.

- Reticências à esquerda abrem Configurações, Rotinas e Alternar Mini Barra Lateral. A pasta ativa reabre a barra com foco no filtro. Ações adicionais ficam no botão de ajustes à direita.
- A barra de notas controla tamanho, cor, Markdown e fichário. Uma página nova compartilha posição e dimensões da anterior. As abas preservam conteúdos separados.
- O contador abre a lista junto ao botão. O cabo acompanha o ponteiro até a conexão ou o cancelamento com Esc. Remoções oferecem desfazer.
- A visão de andares mantém a sessão ativa e usa prévias dos cards nos planos vizinhos. Não cria terminais para renderizar miniaturas.
- Verificação em perfil temporário pelo script `scripts/ui-paridade.cjs`. A movimentação de arquivos vinculados foi validada na revisão seguinte.

### Revisão de notas, partituras e rotinas — 29/12/2026

Referências do Obsidian Mind em `work/active/Orquestra.md` e na verificação anterior de menus e arquivos. Conferência visual com o Maestri local a 100%, incluindo a busca de fontes e as cores do papel. As dimensões das notas existentes devem ser preservadas até que o usuário escolha Ajustar ao conteúdo. As novas começam com 560 × 420. A prévia do Markdown admite clique duplo para editar a linha apontada. A fonte é uma preferência local por nota.

As partituras são transferidas em JSON do Orquestra sem comandos, sessões, URLs de portais ou conteúdo das notas. Importar não equivale a aplicar. Rotinas registram os últimos 100 disparos por rotina, com limpeza separada dos dados de agendamento. Registros antigos podem conter apenas a última execução.

### Auditoria da v0.4.2: confiabilidade, fluidez e central de agentes — 30/12/2026

- **Gravação sem perda:** edições locais e mudanças do processo principal são mescladas em três vias (`src/shared/state-merge.ts`), e o encerramento espera a fila de gravação.
- **Hibernação segura:** liberar RAM não encerra terminais trabalhando ou à espera de resposta.
- **Câmera fora do React:** durante o gesto, pan e zoom escrevem direto no DOM (`useLiveCamera.ts`); o estado é gravado no fim.
- **Central de agentes:** estado por hooks do Claude Code, por `orquestra status` ou estimado pela saída, nessa ordem de confiança (`src/shared/agent-activity.ts`).
- **Resposta pela Central:** o hook `PermissionRequest` espera a decisão no socket (`src/main/agent-requests.ts`). A decisão entra só por IPC da interface e vale para o pedido exato exibido. Sem resposta, o hook sai em silêncio e a pergunta do agente continua no terminal. Pedidos com mais de 8.000 caracteres só podem ser negados pela Central.
- **Codex:** esconde a pergunta dele enquanto o hook roda; por isso a espera é de 10 minutos e termina assim que o card é selecionado.
- **Integrações opcionais:** `hooks.json` do Codex e plugin de terminal do OpenCode, gravados só quando o usuário ativa, sem alterar o que já existe (`src/main/agent-integrations.ts`).
- **Histórico por agente:** `agent-history.json` (0600) nos dados do app, com até 200 pedidos. Arquivos alterados por comandos não são detectados. O conteúdo alterado vem do aviso da própria ferramenta (`agent-changes.ts`), não do Git: mostra o que mudou naquele pedido, mesmo fora de repositório. Limites: 20 mil caracteres por arquivo e 2 milhões no total, descartando primeiro os pedidos antigos.
- **Repouso de agentes:** `AgentHub.sleepIdle` encerra quem está parado além do limite (padrão 60 min) e `resumeCommand` (`agent-resume.ts`) reabre com `claude --resume`, `codex resume` ou `opencode --session`. O id da sessão vem dos hooks. Na dúvida, o agente fica acordado; comandos com pedido embutido ou sessão própria nunca são retomados.
- **Retomada que falha:** se o agente sai com erro em até 20 s, o card esquece a sessão e o próximo início é do zero.
- **Planos:** `ExitPlanMode` aparece na Central com aprovar ou pedir mudanças; o texto do usuário volta ao agente como motivo da recusa.
- **Memória por PSS:** cada página compartilhada é contada uma vez; os processos dos terminais entram no total.
- **Desfazer geral:** histórico por andar que reverte só edições locais e nunca encerra terminais (`workspace-history.ts`).
- **Escala visual única:** cores, fontes e raios em `src/renderer/src/tokens.css`; vocabulário da interface: card, andar, campo de mensagem e grupo.
- **Electron 45**, em `dependencies`, porque o pacote portável instala com `--omit=dev`.

### Portal de Apps Linux embutidos, CLI e higiene modular — 29/12/2026

- **Sessão isolada:** apps gráficos Linux rodam dentro de `labwc` headless + `wayvnc` em socket Unix privado (`0700`, sem porta TCP de VNC) + ponte WebSocket RFC 6455 efêmera em `127.0.0.1` + `@novnc/novnc`. Preserva áudio do host, clipboard bidirecional, auto-maximização para apps lentos (CEF/Wayland), layout de teclado `br` quando em `pt_BR`, coleta limitada de `stderr` e encerramento automático em *unload*, *land*/*delete* de floor e `before-quit`.
- **Perfis isolados e resolução:** campo opcional `isolatedProfile` (diretório `0700` por card com proteção contra *path traversal*) para apps *singleton* (Spotify, Chrome/Chromium, Brave, Firefox, VS Code) e presets de resolução (`1280×720`, `1600×900`, `1920×1080`, `1024×640`, `390×844`) no modal e no rodapé do card.
- **CLI `orquestra app ...`:** subcomandos `check`, `list`, `status`, `start` (`--isolated`, `--`), `stop`, `maximize`, `wait`, `screenshot` (`grim`, permissão `0600`), `type`/`key` (`wtype`) e `click`/`move`/`scroll` (cliente RFB 3.8 puro sobre o socket privado do `wayvnc`).
- **Modo Foco e navegação:** tela cheia no palco com barra superior de `44px`, alternância `Ctrl+Tab`/`Ctrl+Shift+Tab`/`Alt+Setas` mesmo com foco no terminal, composer acoplado em largura total com toggle no rodapé (`Ctrl+Shift+P`).
- **Limite arquitetural de tamanho:** `scripts/check-architecture.mjs` impõe teto máximo de **1500 linhas** para todos os arquivos `.ts`, `.tsx`, `.mjs`, `.js` e `.css` em `src/` e `bin/` (executado automaticamente em `npm run check`).
- **Regressão de UI:** suíte Playwright versionada em `scripts/test-ui.cjs` (`npm run test:ui`) cobrindo inicialização limpa, Modo Foco, navegação enquanto digita, composer acoplado + toggle, Portal Linux real (`zenity`, com *skip* gracioso se faltar `labwc`/`wayvnc`) e `orquestra app check` via socket real.

### Sessões persistentes — 30/12/2026

Decisão em `docs/adr/0003-sessoes-persistentes-tmux.md`. Referência do cofre: `work/active/Orquestra.md`.

- Preferência `persist`, desligada por padrão. Sem `tmux`, o terminal comum continua sendo usado.
- Ao abrir, o app reconecta todas as sessões vivas de cards existentes; a Central volta com o estado real.
- Encerrar o card, liberar RAM e repouso encerram a sessão. Só fechar o app preserva.
- Espaços do tipo tmux local também sobrevivem ao fechamento.
- Verificação: `test/persistent-sessions.test.ts` e `scripts/ui-persistencia.cjs`.

### Revisão no canvas — 30/12/2026

- Contrato em `src/shared/git.ts`; operações em `src/main/git-actions.ts`, sempre `execFile`, caminhos literais e pasta dentro das raízes autorizadas.
- O commit usa `--only`: o que estava preparado e não foi marcado fica de fora. A atualização é só `--ff-only`.
- O PR nunca sai da própria branch de destino e envia a branch antes.
- Pedido ao agente: colagem protegida, sem caracteres de controle, e só para cards de agente. Em um shell comum o texto viraria comando.
- Enquanto há linhas escolhidas o trecho não se atualiza, para não citar a linha errada.
- Verificação: `test/git-actions.test.ts` e `scripts/ui-revisao.cjs`. O PR real em GitHub/GitLab não foi exercitado, só simulado.

### Automação dos andares e prompts salvos — 30/12/2026

- `Workspace.scripts` (`setup`, `run`, `teardown`) e `AppState.savedPrompts` ficam no estado do aplicativo. Os scripts não são lidos do repositório: clonar um projeto não pode executar código.
- `setup` roda em segundo plano (limite de 15 min) e informa o resultado no status do andar; `teardown` roda por até 1 min, só quando a remoção já é certa, e sua falha não prende o andar. Ao estourar o tempo, o grupo de processos é encerrado.
- Andares só visuais usam a pasta do Térreo e, por isso, não executam `setup` nem `teardown`.
- Valem para andares criados pela interface e pela CLI. `run` abre ou reaproveita um card de terminal.
- `$` só abre a lista no começo de uma palavra e insere o texto literalmente.
- Verificação: `test/floor-scripts.test.ts` e `scripts/ui-andares.cjs`.

### Uso das contas — 30/12/2026

- Só dados que os agentes já produzem na máquina; nenhuma credencial é lida e nada é consultado na rede.
- Claude Code: `rate_limits` chega apenas ao comando de `statusLine`. O arquivo somado por `--settings` define um que grava o JSON por conta em `agent-usage/` (permissão 600) e repassa a entrada ao `statusLine` do usuário. Um `statusLine` definido só no projeto deixa de aparecer nos cards.
- Codex: última cota válida nos registros de sessão mais recentes. É um formato interno dele, sem garantia de estabilidade; se mudar, o medidor some.
- Janelas vencidas são descartadas, para não mostrar um número velho como atual.
- Verificação: `test/agent-usage.test.ts` e `scripts/ui-uso.cjs`. O `statusLine` por `--settings` foi confirmado no Claude Code 2.1.358; a leitura de uma cota real do Claude não foi, por exigir uma resposta paga.

### Central no celular — 30/12/2026

- Decisão e limites no ADR 0004; servidor em `src/main/mobile-access.ts` e página em `src/main/mobile-page.ts`.
- `ORQUESTRA_MOBILE_LOOPBACK=1` troca o endereço por `127.0.0.1` para os testes; nenhuma variável abre para outra rede.
- Verificação: `test/mobile-access.test.ts` e `scripts/ui-celular.cjs`. Um celular físico pelo Tailscale não foi testado.

## Terminal, diagramas e editor de arquivos

- As preferências (`terminal-prefs.ts`) ficam no `localStorage` deste computador e valem para todos os cards sem recriar a sessão.
- O WebGL é opcional e só entra no card selecionado, com zoom em 100%. O Chromium limita os contextos por página, e o canvas ampliaria a imagem pronta. Se o contexto se perde, o xterm volta ao modo normal.
- O Mermaid é carregado no primeiro diagrama, com `securityLevel: "strict"`. Se a sintaxe for inválida, o texto original permanece.
- O editor lê e grava só dentro das raízes permitidas (`text-files.ts`). A gravação confere o hash lido ao abrir e recusa se o arquivo mudou. O rascunho sobrevive à troca de andar, mas não ao fechamento do app.
- A pré-condição das rotinas separa `&&` fora de aspas e roda cada passo com `execFile`, sem shell. Para no primeiro que falhar.

## Pacotes e atualização

- O AppImage e o `.deb` são gerados pelo `electron-builder`. O AppImage usa o runtime estático e dispensa a `libfuse2`.
- A CLI do app instalado roda com o Node do próprio Electron, por um lançador em `<perfil>/bin/orquestra`. O caminho é estável, embora o AppImage seja montado em uma pasta nova a cada abertura; assim as sessões persistentes continuam achando a CLI.
- `dropBundlePaths` tira as pastas do AppImage do ambiente antes de abrir qualquer terminal.
- `updates.ts` nunca baixa sozinho e instala no evento `quit`, depois da gravação do estado. `quitAndInstall` não é usado porque abriria a versão nova com a antiga ainda gravando.
- A integridade do pacote depende do HTTPS do GitHub e do SHA-512 em `latest-linux.yml`. Não há assinatura própria.
