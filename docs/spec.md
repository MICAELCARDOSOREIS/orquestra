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
   - Pan (botão do meio, arraste no fundo ou `Espaço + arraste`), zoom (`-` / `100%` / `+` / `Ctrl + roda do mouse`, limites `0.25x`–`2.0x`), centralizar/enquadrar (`Fit`).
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
