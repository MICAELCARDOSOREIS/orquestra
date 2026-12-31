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
- `node scripts/ui-todos.mjs [filtro]` — as suítes de interface em telas virtuais; `retomada` confere portas, fim com o app fechado e zoom
- `npm run package` — gera AppImage e `.deb` em `release/` (`electron-builder.yml`). O renderer e o main já saem empacotados: só módulos nativos vão em `dependencies`

## Estado do Agente (`orquestra status`)

- `orquestra status <working|waiting|done|idle>` — informa à Central de agentes o estado do próprio terminal.
- O Claude Code informa sozinho, por hooks; na equipe, o Antigravity e o OpenCode também. Codex, e OpenCode fora da equipe, só se o usuário ativar a integração em Configurações → Agentes. Os demais usam estimativa pela saída, ou este comando.
- O Antigravity avisa pelo próprio terminal que espera uma permissão ou resposta (`src/main/terminal-status.ts`): OSC 7501 ou, no tmux, OSC 9;4. Esse estado prevalece sobre os hooks até ele avisar outra coisa.
- `orquestra hook <agente>` é de uso interno dos hooks. A aprovação de pedidos existe só na interface (`agents:decide`) e em aparelhos pareados (`src/main/mobile-access.ts`, ADR 0004); nunca a exponha no socket ou na CLI.

## Pedidos entre Agentes (`orquestra ask`)

- `src/main/agent-tasks.ts` controla fila, entrega, fim e devolução. O fim vem dos hooks; silêncio na saída só vale para shell e agentes sem integração.
- Nunca escreva em um terminal com estado `waiting`: o Enter aprovaria o pedido de permissão. Vale também para `--raw`.
- `orquestra delegate <nome> <pedido> --as <responsabilidade>` cria o agente e entrega o trabalho (só Maestro). As instruções do Maestro e da equipe ficam em `src/main/agent-instructions.ts` e chegam a cada agente por `src/main/agent-launch.ts`, só na sessão do card; ao mudá-las, teste com agentes reais.
- `src/main/team-guard.ts` evita conflitos na equipe (hook `PreToolUse`): reserva de arquivos e áreas (`--files`), um comando pesado por vez e Git só depois dos pedidos. `src/main/restore-points.ts` guarda o estado anterior em `refs/orquestra/pontos/`. Só atua em cards com `ORQUESTRA_TEAM`; não é barreira de segurança.
- `orquestra ask <alvo> <pedido> [--no-wait]`, `orquestra task <list|show|wait|resume|cancel>` e `orquestra reply <pedido> <resultado>`.
- `src/main/agent-tasks-file.ts` guarda os pedidos em `agent-tasks.json`. Ao reabrir, os que estavam em aberto ficam em pausa e **nada é enviado a um agente sozinho**: só `orquestra task resume` (quem pediu) ou a Central os devolvem à fila (`src/main/ipc/task-resume.ts`).
- Com terminais persistentes, o agente pode terminar com o app fechado: o hook grava o fim do turno em `persistent/<card>.turns` e `src/main/missed-turns.ts` o lê na abertura.
- `src/main/team-view.ts` monta os dados da aba Equipe (canais `agents:team*`). `src/main/team-memory.ts` recusa um agente novo sem memória livre. `src/main/team-ports.ts` dá uma `PORT` a cada agente da equipe.
- `orquestra board [show]`, `board write -` (só Maestro) e `board add "<texto>"` usam a nota "Mural da equipe" (`src/main/ipc/handlers-board.ts`).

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
