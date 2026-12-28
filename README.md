# Orquestra

Workspace espacial de desenvolvimento em canvas infinito para orquestrar agentes de IA, terminais PTY reais, notas e portais — construído com **Electron + Node 24 + React 19 + TypeScript + Vite + xterm.js + node-pty**.

## Fatia 1 (MVP atual)

- **Canvas infinito:** pan (Espaço + arraste ou botão do meio), zoom (`-` / `100%` / `+` / `Ctrl + scroll`), grade espacial, seleção, arraste, redimensionamento de cards e minimapa interativo.
- **Terminais PTY reais:** sessões reais via `node-pty` + `xterm.js` com presets rápidos (`Shell`, `Antigravity`, `Claude Code`), indicador de status (ativo/encerrado) e botão de reinício imediato.
- **Sidebar de Workspaces & Spaces:** criar, renomear, filtrar, excluir (com confirmação) e alternar workspaces enraizados em pastas reais do disco, salvando layout e viewport automaticamente.
- **UX e acessibilidade:** foco claro entre canvas e terminal (`Esc` duplo / clique no fundo devolve foco ao canvas), respeito a `prefers-reduced-motion: reduce`, contraste >= 4,5:1 e controle de memória (scrollback limitado e *unload* de workspaces inativos).

## Pré-requisitos

- Linux (Wayland/Niri ou X11), Node.js 24+, `npm`, toolchain C++ (`make`, `g++`, `python3`) para o módulo nativo `node-pty`.

## Execução e Testes

```bash
npm install
npm run test       # testes unitários (store, geometria de canvas, validação PTY)
npm run typecheck  # checagem TypeScript (main, preload, renderer)
npm run build      # build de produção (main + preload + renderer)
npm run dev        # abre o app Electron em desenvolvimento (Wayland automático no Niri)
```
