# Orquestra — Instruções do Repositório

Antes de qualquer alteração relevante, consulte o cofre Obsidian Mind via MCP `om` (`search`, `expand`, `recall`) seguindo `brain/Como Usar o Obsidian Mind.md` e `brain/Fluxo Profissional de IA e ECC.md`.

## Regras deste Repositório

- **Idioma:** português obrigatório em documentação, specs, ADRs, UI e commits.
- **Git:** nunca commitar direto em `main`; desenvolver em `develop` (ou feature branch a partir de `develop`), usando apenas a identidade de Micael (`MICAEL CARDOSO REIS`), sem `Co-Authored-By` de IA.
- **Hardware (11 GiB RAM):** manter consumo enxuto no Electron — limitar scrollback de terminais (`5000` linhas), não criar processos/renderers extras sem necessidade e preservar suporte a *unload* de workspaces inativos.
- **Limite de tamanho por arquivo:** máximo de **1500 linhas** em `src/` e `bin/` (`.ts`, `.tsx`, `.mjs`, `.js`, `.css`), validado automaticamente por `npm run check:architecture`.
- **Frontend UX:** seguir `reference/Padrão de Frontend — UX e Animação.md` (Limiar de Doherty, `prefers-reduced-motion: reduce`, foco acessível por teclado, estados completos de erro/vazio/encerrado).
- **Segurança Electron:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` no renderer; toda ponte entre UI e sistema passa exclusivamente pelo `preload` tipado.

## Mapa de Pastas

- `src/shared/` — tipos compartilhados, geometria do canvas e contratos IPC
- `src/main/` — processo principal Electron, persistência de workspaces (`store.ts`) e gerenciador PTY (`pty-manager.ts`)
- `src/preload/` — ponte segura `contextBridge`
- `src/renderer/` — interface React 19 + Vite + Canvas infinito + `xterm.js`
- `docs/spec.md` e `docs/adr/` — especificação e decisões arquiteturais
- `test/` — testes automatizados (`node:test`)

## Comandos Reais

- `npm run test` — testes unitários e de integração do núcleo
- `npm run typecheck` — checagem estrita de tipos TypeScript
- `npm run build` — build completo (renderer Vite + main/preload esbuild)
- `npm run dev` — inicia Electron em modo desenvolvimento
- `npm run test:ui` — suíte Playwright E2E (Modo Foco, navegação, composer, Portal Linux e CLI `app`)
- `npm run package` — gera AppImage e `.deb` em `release/` (`electron-builder.yml`). O renderer e o main já saem empacotados: só módulos nativos vão em `dependencies`

## Estado do Agente (`orquestra status`)

- `orquestra status <working|waiting|done|idle>` — informa à Central de agentes o estado do próprio terminal.
- O Claude Code informa sozinho, por hooks. Codex e OpenCode também, se o usuário ativar a integração em Configurações → Agentes. Os demais usam estimativa pela saída, ou este comando.
- `orquestra hook <agente>` é de uso interno dos hooks. A aprovação de pedidos existe só na interface (`agents:decide`) e em aparelhos pareados (`src/main/mobile-access.ts`, ADR 0004); nunca a exponha no socket ou na CLI.

## Vocabulário e Estilo

- Na interface: **card**, **andar**, **campo de mensagem** e **grupo**. Na CLI e no código, `floor` e `band` continuam.
- Cores, fontes e raios vêm de `src/renderer/src/tokens.css`; não use valores soltos no CSS.

## CLI para Agentes (`orquestra app`)

Apps gráficos Linux embutidos podem ser operados diretamente pelo terminal usando `ORQUESTRA_SOCKET`:

- `orquestra app check | list | status <alvo>`
- `orquestra app start [--name <nome>] [--width <n>] [--height <n>] [--isolated] [--] <comando...>`
- `orquestra app wait <alvo> [--state <running|stopped>] [--timeout <ms>]`
- `orquestra app screenshot <alvo> [--out <arquivo.png>]`
- `orquestra app type <alvo> [--] <texto>` | `orquestra app key <alvo> <tecla>`
- `orquestra app click <alvo> <x> <y> [--right|--middle|--double]` | `move` | `drag` | `scroll`
- `orquestra app maximize <alvo>` | `resize <alvo> <largura> <altura>` | `stop <alvo>`
