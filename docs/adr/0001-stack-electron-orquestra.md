# ADR 0001 — Stack Electron + Node 24 + React 19 + node-pty para o Orquestra

- **Data:** 2026-12-28
- **Status:** Aceita

## Contexto

O **Orquestra** é um clone open-source do Maestri voltado para orquestração visual de agentes de IA, terminais PTY, notas e, nas próximas fatias, **Portais Web embutidos automatizáveis** (estilo `<webview>` Chromium com inspeção DOM/CDP). O projeto roda inicialmente em CachyOS Linux (Niri Wayland) com 11 GiB de RAM.

## Decisão

Adotar **Electron + Node 24 + React 19 + TypeScript + Vite + xterm.js + `node-pty`**, com:
1. **Main e Preload em TypeScript** compilados rapidamente via `esbuild` para `dist-electron/` (CJS para `preload` e ESM/CJS estável para `main`), mantendo `contextIsolation: true`, `nodeIntegration: false` e `sandbox: true` no renderer.
2. **Renderer em React 19 + Vite** com canvas infinito baseado em CSS `transform: translate3d(...) scale(...)` (GPU-composited, respeitando `prefers-reduced-motion`).
3. **Persistência atômica local** (`writeFile` temporário + `rename`) em JSON versionado (`schemaVersion: 1`) na Fatia 1, mantendo o contrato de repositório pronto para evoluir para SQLite quando entrarem rotinas e buscas em notas (Fatia 2/4).
4. **Disciplina de RAM (11 GiB):** scrollback padrão de 5.000 linhas por terminal, botão e comando de *unload* para encerrar PTYs de workspaces em segundo plano sem perder o layout, e zero frameworks pesados de estado global.

## Alternativas Rejeitadas

- **Tauri 2 + WebKitGTK:** menor consumo base de RAM, mas dificulta Portais Web Chromium embutidos com automação estilo `<webview>` na Fatia 4 (escolha explícita do usuário por Electron).
- **Canvas HTML5/WebGL monolítico para desenhar terminais:** incompatível com renderização nativa de `<webview>` e controles acessíveis de DOM; usar camada DOM com `transform` + `xterm.js` preserva acessibilidade, seleção de texto e futuro suporte direto a `<webview>`.

## Consequências

- **Positivas:** caminho direto para `<webview>`/CDP na Fatia 4, ecossistema único em TypeScript/Node 24, reconstrução simples do `node-pty` via `@electron/rebuild`.
- **Trade-offs:** consumo base de RAM maior que Tauri; desde o Electron 38 o Wayland é detectado sozinho, sem flags; exige atenção a `install-scripts` no `npm 12` ao instalar `electron` e `node-pty`.
