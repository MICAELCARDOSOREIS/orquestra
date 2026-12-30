# Portal de App Linux Embutido — Design

**Data:** 2026-12-29
**Projeto:** Orquestra (`develop`)
**Status:** Aguardando aprovação

## Intenção e Porquê

Permitir abrir **qualquer aplicativo Linux** (Spotify, navegadores, Blender, Godot e utilitários de desktop) **em segundo plano**, **sem abrir janela externa no Niri**, exibindo e controlando a tela (mouse, scroll e teclado) diretamente dentro de um card no canvas do Orquestra.

## Objetivos

- Abrir apps gráficos em uma sessão Wayland/Xwayland isolada e invisível no Niri.
- Exibir a imagem ao vivo dentro de um card do Orquestra com mouse, scroll, teclado (incluindo atalhos e acentos) e modo foco.
- Funcionar com apps Wayland nativos e X11/Xwayland (ex.: Spotify, navegadores, Blender, Godot, incluindo popups e diálogos).
- Respeitar o limite de **11 GiB RAM**: pausar/desconectar renderização quando inativo e encerrar toda a árvore de processos ao fechar o card ou o Orquestra.
- Manter a segurança do Electron (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, ponte IPC tipada no `preload`, sem `shell: true`).

## Não-Objetivos (fora do MVP)

- Streaming 3D de 60 fps com WebRTC/H.264 para jogos pesados (fica como evolução futura via `gamescope`/Sunshine).
- Acesso remoto pela rede (o servidor VNC e a ponte WebSocket ficam estritamente em `127.0.0.1` / socket Unix com token efêmero).
- Controle por agentes de IA via CLI (`orquestra app ...`) — previsto para a fase 2, após o MVP interativo estar estável.

## Abordagens Consideradas

1. **Wayland isolado com `labwc` + `wayvnc` + ponte WebSocket local + `@novnc/novnc` no card (ESCOLHIDA)**
   - *Por quê:* compositor `wlroots` headless (`WLR_BACKENDS=headless`) leve, com suporte real a janelas múltiplas/popups (Blender, Godot), `Xwayland` (Spotify e apps X11), redimensionamento dinâmico e boa qualidade de imagem.
   - *Troca:* requer instalar `labwc` e `wayvnc` (`cachyos-extra-v3`) e adicionar o cliente VNC (`@novnc/novnc`).
2. **`cage` + `wayvnc`**
   - *Descartada:* modo kiosk de janela única quebra facilmente com menus, diálogos e painéis secundários de Blender/Godot.
3. **`Xvfb` + `x11vnc`**
   - *Descartada:* apenas X11 legado, sem suporte nativo a Wayland nem aceleração GPU real.
4. **`gamescope` + WebRTC/H.264**
   - *Descartada no MVP:* mais pesado nos 11 GiB de RAM e complexidade bem maior; melhor reservar para um futuro "Modo Jogo".

## Arquitetura do MVP

```text
[Card Portal Linux (React + @novnc/novnc)]
        ↕ WebSocket local (127.0.0.1 + token efêmero)
[Ponte WS/TCP em src/main/linux-app-portal.ts]
        ↕ RFB em 127.0.0.1 (porta efêmera + senha aleatória)
[wayvnc]  ↔  [labwc (WLR_BACKENDS=headless, Xwayland ativo)]
                  ↕ WAYLAND_DISPLAY / DISPLAY isolados
             [App alvo: spotify / blender / godot / ...]
```

### Componentes

1. **Gerenciador no `main` (`src/main/linux-app-portal.ts`)**:
   - Detecta disponibilidade de `labwc` e `wayvnc` e devolve instrução clara (`sudo pacman -S labwc wayvnc`) se ausentes.
   - Valida comando/argumentos contra execução via shell (`spawn`/`execFile` direto, sem `shell: true`).
   - Aloca `WAYLAND_DISPLAY` único, diretório runtime isolado (`0700`), porta TCP loopback efêmera (`127.0.0.1:0`) para `wayvnc` e senha/token aleatório por sessão.
   - Mantém o `PipeWire`/`PULSE_SERVER` do usuário para que o áudio (ex.: Spotify) continue saindo normalmente.
   - Encerra de forma limpa o app, `wayvnc`, `labwc` e a ponte WebSocket ao fechar o card, descarregar workspace ou sair do Orquestra (`before-quit`).
2. **Modelo e Preload (`src/shared/types.ts`, `src/preload/index.ts`, `src/main/index.ts`)**:
   - Estender `PortalNode` com campo opcional `linuxApp?: { command: string; args?: string[]; preset?: string; width?: number; height?: number; }` (reaproveitando foco, z-index, arraste, redimensionamento e persistência de portais).
   - Novos canais IPC tipados: `linux-app:check`, `linux-app:start`, `linux-app:stop`, `linux-app:status`, `linux-app:resize`.
3. **UI no Renderer (`src/renderer/src/components/PortalCard.tsx` + componente dedicado `LinuxAppView.tsx`)**:
   - Diálogo rápido **"Novo App Linux"** com atalhos detectados (`Spotify`, `Blender`, `Godot`, `Firefox`/`Chromium` ou comando personalizado).
   - Barra de controle enxuta: iniciar/parar, pausar/retomar vídeo, redimensionar resolução, modo foco e botão de descarregar para economizar RAM.
   - Estados completos: carregando, executando, pausado, encerrado, erro e dependências ausentes.
   - Respeita `prefers-reduced-motion` e navegação por teclado.

## Riscos e Decisões em Aberto

- **Aceleração de GPU para Blender/Godot:** validar no ambiente local se `WLR_RENDERER=gles2` + `/dev/dri` funciona no `labwc` headless; ter fallback para software (`pixman`/`llvmpipe`) com aviso claro no card.
- **Pacotes do sistema:** `labwc` e `wayvnc` precisam ser instalados via `pacman` (ambos disponíveis em `cachyos-extra-v3`); o `npm` adiciona `@novnc/novnc` (e `ws` se necessário no `main` para a ponte WS→TCP, ou implementação mínima RFC 6455 sem dependência extra).
- **Segurança:** nunca expor portas fora de `127.0.0.1`; validar `senderFrame` em todos os handlers IPC.
