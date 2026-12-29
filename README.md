# Orquestra

Workspace espacial de desenvolvimento em canvas infinito para orquestrar agentes de IA, terminais PTY reais, notas e portais — construído com **Electron + Node 24 + React 19 + TypeScript + Vite + xterm.js + node-pty**.

Abra **Configurações** em `Ctrl+,` ou pelas reticências do canvas. Em **Acessibilidade**, ajuste o contraste e reduza o movimento. As 14 categorias incluem atalhos graváveis (com proteção contra teclas simples sem modificador), agentes, ambientes, dispositivos SSH e dados. Em **Dados**, os backups são locais e automáticos por padrão. Confira o [relatório de funcionalidades e testes](docs/paridade-maestri.md).

## Área de trabalho

- **Canvas infinito:** pan (`Espaço + arraste` ou botão do meio), zoom (`-` / `100%` / `+` / `Ctrl + scroll`), grade espacial opcional, seleção múltipla, arraste, redimensionamento de cards, desenho livre e minimapa interativo.
- **Terminais PTY reais:** sessões reais via `node-pty` + `xterm.js` (scrollback limitado a 5.000 linhas) com presets rápidos (`Antigravity`, `Claude Code`, `Codex`, `OpenCode`, `Terminal`), indicador de status (ativo/encerrado), trava de rolagem, árvore de processos do PTY e reinício imediato.
- **Sidebar de Workspaces & Spaces:** criar, renomear, filtrar, fixar, reordenar, excluir (com confirmação) e alternar workspaces locais ou remotos (SSH, Docker, Podman, tmux local e Docker efêmero), salvando layout e viewport automaticamente.
- **Notas, Partituras, Rotinas e Portais:** notas Markdown com fichários, busca de fontes e vínculo bidirecional com arquivos `.md`/`.txt`; partituras salváveis, duplicáveis e transferíveis em JSON; rotinas e lembretes com histórico de até 100 disparos; portais web/móveis e consulta ADB.
- **UX e acessibilidade:** foco claro entre canvas e terminal (`Ctrl+Shift+Esc` devolve foco ao canvas), modais `<dialog>` com Escape em camadas, toasts em Top Layer, respeito a `prefers-reduced-motion: reduce`, contraste >= 4,5:1 e controle de memória (*unload* de workspaces/floors inativos).

## Pré-requisitos

- Linux (Wayland/Niri ou X11), Node.js 24+, `npm`, toolchain C++ (`make`, `g++`, `python3`) para o módulo nativo `node-pty`.

## Execução, Testes e Instalação Local

```bash
npm install
npm run check:architecture   # valida fronteiras MVVM em src/renderer/src/features/
npm run test                 # testes unitários (test/*.test.ts + src/renderer/src/features/**/tests/*.test.ts)
npm run typecheck            # checagem TypeScript (renderer, main, preload, shared)
npm run build                # build de produção (main + preload + renderer com code-splitting)
npm run check                # executa arquitetura + typecheck + testes + build
npm run dev                  # abre o app Electron em desenvolvimento (Wayland automático no Niri)
npm run smoke:e2e            # smoke test E2E real do Electron compilado e da CLI via socket Unix
node scripts/install-desktop.mjs  # instala launcher ~/Applications/Orquestra/orquestra e atalho .desktop
```

Scripts interativos opcionais (usam Playwright local, resolvido automaticamente via `ORQUESTRA_PLAYWRIGHT_PATH`, `playwright` ou `~/Projetos/diario/node_modules/playwright`):

```bash
node scripts/ui-paridade.cjs
node scripts/ui-fluxos.cjs
node scripts/benchmark.mjs --help
```
