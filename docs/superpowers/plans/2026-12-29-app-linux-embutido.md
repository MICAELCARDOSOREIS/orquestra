# Portal de App Linux Embutido — Plano de Implementação

> **Para execução:** Tarefas sequenciais e independentes com TDD/verificação real em cada camada.

**Goal:** Abrir apps Linux (Spotify, navegadores, Blender, Godot ou comando personalizado) em sessão Wayland/Xwayland isolada (`labwc` + `wayvnc`) sem abrir janela externa no Niri, exibindo e controlando via `@novnc/novnc` dentro de um card `PortalNode` no Orquestra.

**Architecture:** Um gerenciador no processo principal (`src/main/linux-app-portal.ts`) sobe `labwc` (`WLR_BACKENDS=headless`) + `wayvnc` (loopback `127.0.0.1:0` com senha aleatória) + ponte WebSocket RFC 6455 mínima nativa em Node (`node:http` + `node:net`, zero dep extra no `main`, autenticada por token efêmero) + app alvo (`spawn` sem `shell: true`, preservando PipeWire/áudio do usuário). O renderer exibe o canvas interativo em `LinuxAppView.tsx` usando `@novnc/novnc` dentro do `PortalCard`.

**Tech Stack:** Electron 35, React 19, TypeScript, `@novnc/novnc`, `labwc`, `wayvnc`, `node:test`.

**Spec:** [2026-12-29-app-linux-embutido-design.md](../specs/2026-12-29-app-linux-embutido-design.md)

## Restrições Globais

- Idioma português em UI, mensagens de erro, docs, testes e commits.
- Segurança Electron: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; zero `shell: true`; portas estritamente em `127.0.0.1`; validar `senderFrame` em todos os IPCs.
- RAM (11 GiB): encerrar árvore de processos (`app` + `wayvnc` + `labwc` + ponte WS) ao parar/fechar/sair; desconectar RFB quando pausado ou inativo.
- Nunca commitar direto em `main`; commits apenas em `develop` sem `Co-Authored-By`.

---

### Task 1: Tipos e contrato compartilhado (`src/shared/types.ts`)
- Adicionar `LinuxAppConfig` (`command`, `args?`, `preset?`, `width?`, `height?`) em `PortalNode.linuxApp?`.
- Adicionar `LinuxAppDependencyStatus`, `LinuxAppSessionInfo`, `LinuxAppPreset`.
- Atualizar `src/main/store.ts` (`sanitizeState`) para preservar `linuxApp` com segurança (sanitizando string/args/dimensões).

### Task 2: Gerenciador `src/main/linux-app-portal.ts` + ponte WS→TCP nativa RFC 6455
- Implementar `checkLinuxAppDependencies()` (`labwc`, `wayvnc`, presets instalados no `PATH`: `spotify`, `blender`, `godot`, `firefox`, `chromium`, `google-chrome-stable`).
- Implementar validação pura `parseLinuxAppCommand(raw)` / `buildHeadlessEnv(...)` / `createSessionAuth()` (testáveis sem GUI).
- Implementar ponte WebSocket local (`127.0.0.1:0`, token efêmero na query `?token=...`, verificação em tempo constante `crypto.timingSafeEqual`, proxy binário bidirecional para `127.0.0.1:<vncPort>`).
- Implementar `LinuxAppPortalManager`:
  - `start(nodeId, config)` → cria runtime dir isolado `0700`, sobe `labwc` headless com `WLR_BACKENDS=headless`, `WLR_HEADLESS_OUTPUTS=1`, descobre `WAYLAND_DISPLAY` criado no runtime dir, sobe `wayvnc` em `127.0.0.1:<vncPort>` com config temporária (`enable_auth=true`, senha aleatória, `0600`), sobe ponte WS, lança app alvo com `WAYLAND_DISPLAY` e `DISPLAY` isolados (mantendo `PULSE_SERVER` / `XDG_RUNTIME_DIR` áudio do usuário via socket PipeWire!).
  - `stop(nodeId)` / `stopAll()` / `list()` / `getStatus(nodeId)`.
  - Encerramento gracioso (`SIGTERM` → timeout curto → `SIGKILL`) + remoção do runtime dir temporário.
- Testes unitários em `test/linux-app-portal.test.ts`: validação de comando, detecção de deps com mock, ponte WS→TCP real em loopback (handshake RFC 6455, rejeição de token inválido, relay binário).

### Task 3: IPC, `preload`, tipos globais e cleanup no `main/index.ts`
- Expor `linuxAppCheck`, `linuxAppStart`, `linuxAppStop`, `linuxAppStatus`, `linuxAppList` no `preload/index.ts` e `global.d.ts`.
- Registrar handlers `linux-app:*` em `src/main/index.ts` com validação de `senderFrame`.
- Chamar `linuxAppManager.stopAll()` em `before-quit`/`will-quit`.
- Chamar `linuxAppManager.stop(nodeId)` em `handleCloseNode` / exclusão de workspace no renderer.

### Task 4: Componente `LinuxAppView.tsx` + integração em `PortalCard.tsx` e `Canvas.tsx`
- Instalar `@novnc/novnc` no `package.json` (com declaração de tipos mínima se não houver `@types/novnc__novnc`).
- Criar `src/renderer/src/components/LinuxAppView.tsx` + `LinuxAppView.css` com:
  - Conexão RFB (`scaleViewport`, `resizeSession`, senha efêmera via `credentials`, fallback visual limpo).
  - Controles: **Iniciar**, **Pausar/Retomar** (desconecta/reconecta stream mantendo app vivo), **Reiniciar**, **Ampliar (foco)** e **Encerrar**.
  - Estados completos: carregando, executando, pausado, encerrado, erro e dependências ausentes (mostrando comando `sudo pacman -S labwc wayvnc` com botão **Copiar**).
  - Suporte a `prefers-reduced-motion: reduce` e foco acessível por teclado.
- Renderizar `LinuxAppView` dentro de `PortalCard.tsx` quando `node.linuxApp` estiver definido.
- Adicionar opção **"App Linux embutido…"** no menu de Portal em `Canvas.tsx` com diálogo enxuto listando apps detectados (`Spotify`, `Blender`, `Godot`, navegadores) + campo de comando personalizado.

### Task 5: Verificação integrada e teste real (quando `labwc` + `wayvnc` estiverem instalados)
- Rodar `npm run check` (`check:architecture` + `typecheck` + `test` + `build`).
- Testar abertura real de app em `labwc` + `wayvnc` headless se os pacotes já estiverem instalados, confirmando ausência de janela no Niri, imagem ao vivo e cleanup de processos.
