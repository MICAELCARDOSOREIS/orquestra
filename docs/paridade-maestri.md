# Orquestra e Maestri — verificação de paridade

Referências de 28/12/2026 — Maestri Linux build 311, ajuda local da CLI, interface em execução e notas do Obsidian Mind `work/active/Orquestra.md` e `work/active/2026-12-29-auditoria-de-paridade-do-orquestra-com-maestri-build-311.md`. A implementação está em develop, sobre a tag v0.2.1. A versão exibida pelo pacote foi alinhada à tag existente.

## Entrega e diferenças conhecidas

| Área | Implementado | Limites da verificação |
|---|---|---|
| Canvas | Barra central, edição do card, conexões com contador, chat e campo de mensagem, foco por hover, arraste direito e zoom ajustável | As posições, ícones e animações ainda podem divergir. Políticas avançadas de cópia de arquivos e personalização da câmera não foram reproduzidas integralmente |
| Sidebar | Filtro, ordem por espaço, fixação, movimentação, menus, grupos e indicadores | Ordem visual local. Ações adicionais permanecem disponíveis |
| Sistema | Confirmação de saída e bandeja opcionais, retomada de sessões compatíveis | Bandeja e contador dependem do compositor Linux |
| Agentes | Presets reordenáveis, papéis, prompts copiáveis, skills locais e globais (`~/.agents/skills`, `~/.claude/skills`, `~/.gemini/config/skills`), contas e processos ativos | Mostra as cotas do Claude e do Codex que as próprias CLIs informam. A leitura real do Claude depende de uma resposta do agente e não foi exercitada |
| Atalhos | Gravar, limpar, restaurar, detectar conflitos, bloquear teclas simples sem modificador, cancelar gravação ao fechar Configurações e navegar pelo histórico | Ações cobertas pela lista de Atalhos. Não há garantia de todos os atalhos do Maestri |
| Terminal | Fonte e cursor, busca, cinco paletas, cópia ao selecionar, WebGL opcional, sessões que sobrevivem ao fechamento do app, trava de rolagem, árvore de processos do PTY, composer auto-expansível, retomada via captura real de `lastSessionId` (Claude/Codex) e ações legíveis no zoom | Processos via `/proc` no Linux |
| Notificações | Preferências para respostas e perguntas do chat, revisão e bloqueio de floors, mudanças de estado de floors com PR, toasts em Top Layer | Reage ao estado local. Não monitora o servidor Git continuamente nem infere turnos do texto bruto de um terminal |
| Ambientes | SSH, Docker, Podman, tmux (com limpeza de sessão no encerramento) e Docker efêmero (com limites de memória/CPU/PIDs) usando imagem local, sem downloads automáticos | Sem instalação remota da CLI. Container efêmero não reproduz a tecnologia Docker Sandboxes do Maestri |
| Dispositivos | Perfis SSH, verificação explícita de conexão, criação de espaço e cópia de comando | A Central abre no celular pela rede Tailscale, com aparelhos pareados (ADR 0004). Não implementa o protocolo Maestri Wire. Testado em loopback, não em um celular físico |
| Git | Detecção de `gh`/`glab`, leitura de configurações JSON locais (com suporte a worktree `.git` e ofuscação de credenciais), host e links externos de PR/MR, atualização da lista. Revisão no canvas com pedido de ajuste ao agente, commit, envio, stash e abertura de PR; automação de andares | Sem execução de plugins arbitrários. Fluxos reais com PR remoto não exercitados |
| Dados | Backups do estado, retenção, restauração com pré-backup e limpeza de PTYs/proxies órfãos, troca de pasta por cópia, gestão das partições de portais | Por padrão, verificação de mudanças a cada 30 min e retenção de 20 automáticos. A restauração não recupera processos, repositórios ou cookies. Mudança de pasta exige reinício e preserva os originais |
| Portais | Perfis web Android, iOS, Chrome Linux e desktop, rotação, User-Agent, estado de carregamento/erro, proxy com revogação e limite em HTTP 407, captura privada e consulta ADB | Os perfis usam Chromium. Não são dispositivos reais nem o motor Safari. Nenhum Android físico foi conectado |
| CLI | Token efêmero por PTY (`ORQUESTRA_TOKEN`), Maestro Guard completo, `ask-back` e detecção de processos filhos no `ask`, timeout dinâmico, cores nomeadas, ajuda por subcomando e paridade de flags (`note`, `role`, `workspace`, `floor`, `routine`, `preset`, `portal`, `recruit`, `band`, `space --tmux/--sandbox`, `say`, `recall`) | Sem paridade de todos os formatos de texto livre do Maestri; em terminais sem subcomando filho ou *ask-back*, uma pausa muito longa ainda pode encerrar a espera por silêncio |
| Distribuição | AppImage e `.deb`, com atualização pedida pelo usuário | A atualização do AppImage foi testada de ponta a ponta com um servidor local. O `.deb` foi gerado e inspecionado, mas não instalado. Nenhuma versão foi publicada com os pacotes novos |

## Fora do escopo

- **Abrir em nova janela:** cada janela grava o estado inteiro, e duas abertas descartariam edições uma da outra. Exige gravação parcial.
- **Usar computador** e **servidor 24h:** custo alto para pouco ganho no Linux com Wayland.

## Verificação local

- `npm run check` passou no controle de arquitetura, TypeScript, 79 testes e build. O Vite avisa sobre o tamanho do pacote principal.
- `npm run smoke:e2e` confirmou o socket do Electron, schema v2 e proteção do Maestro.
- `node scripts/ui-paridade.cjs` usa Playwright e perfil descartável. Se necessário, indique o módulo pelo ambiente `ORQUESTRA_PLAYWRIGHT_PATH`. A variável `ORQUESTRA_CAPTURAS` aponta para uma pasta existente para capturas opcionais.
- A automação percorreu as 14 categorias, testou a navegação por teclado e as opções de contraste e movimento, trocou o atalho de configurações, reabriu a janela, criou e restaurou um backup, consultou os processos, acionou a trava de rolagem e abriu o cadastro de workspace após a validação do tmux. Confirmou em página HTTP local as áreas úteis de 390 × 844, 844 × 390 e 393 × 852.
- Não foram executadas limpezas de dados reais, migração do perfil em uso, abertura externa de IDE, atualizações, conexão a servidores SSH reais ou operações em containers do usuário.

## Medição curta

Comando executado durante a integração em Linux com Electron 35.7.5 e quatro amostras por fase.

```bash
node scripts/benchmark.mjs --samples 4 --interval-ms 600 --output /tmp/orquestra-benchmark.json
```

| Métrica | Inicial | Com três terminais adicionais |
|---|---:|---:|
| PSS médio da árvore de processos | 356,55 MiB | 379,86 MiB |
| Intervalo p95 entre quadros | 16,8 ms | 16,7 ms |
| Latência p95 de debug via CLI | 94,83 ms | 66,39 ms |

O socket surgiu em 1,14 s. A medição inclui o custo de inicialização da CLI, não mede VRAM nem sessões longas e não compara o desempenho do Maestri sob a mesma carga.

## Revisão interativa de 29/12/2026

Referências do cofre em `work/active/Orquestra.md` e `work/active/2026-12-29-auditoria-de-paridade-do-orquestra-com-maestri-build-311.md`. Foram usados os controles do Maestri local e perfis temporários do Orquestra. Nenhuma rotina de produção foi disparada.

| Área | Verificação no Orquestra | Limite observado |
|---|---|---|
| Navegação | Mini barra, filtro, paleta, IDE, menus do terminal, zoom e minimapa | Seleção de IDE testada sem abrir projeto externo |
| Configurações | Navegação de categorias, contraste, movimento, atalhos, grade, backup e restauração | Abrir uma categoria não valida todos os provedores ou cada preferência |
| Andares | Criar camada visual, conferir dois planos e voltar ao térreo | Outros planos usam miniaturas sem sessões ao vivo |
| Notas | Markdown, tamanho, fichário, troca de abas, importar, mover e editar arquivo UTF-8 | Seletores de arquivo e pasta simulados no teste. Arquivos reais temporários. Movimento no mesmo sistema de arquivos, sem sobrescrita, dentro das raízes autorizadas |
| Conexões | Prévia e cancelamento, abertura da lista | Não foi testada cada combinação de tipos de card |
| Partituras | Salvar, procurar por nome, filtrar, visualizar layout, duplicar, atualizar com confirmação (preservando opções de comandos/texto), exportar resultados e importar em escopo workspace ou global | Transferência no formato JSON do Orquestra; compatibilidade com arquivos proprietários do Maestri e arrastar para o canvas não foram validados |
| Rotinas | Abas `Rotinas`/`Histórico` com `tablist`, quatro opções de agenda com validação inline, exibição de `nextFireAt` e `preRun`, histórico de até 100 disparos por rotina com filtro e limpeza confirmada | Disparo futuro real em background de longa duração não foi exercitado nos scripts curtos |
| Desenho | Caneta, marca-texto, linha, seta, retângulo, elipse, borracha por traço, desfazer/refazer, espessura, paleta de 12 cores + personalizada e pan com `Espaço` | Seleção e movimentação de traços individuais já desenhados continuam fora do escopo atual |
| Terminal e arquivos | Texto, processos, rolagem, explorador com `role="option"` e alto contraste, aba Git Diff e criação de espaço tmux | Sem execução de novas sessões pagas de agentes |
| Portais | Página local, rotação, perfis móveis, Chrome Linux, estado de carregamento/erro e alinhamento de fichário | Sem dispositivo Android e sem validação de serviços autenticados, SSH ou contas externas |

Passaram `npm run check` (`check:architecture` com 54 arquivos, `typecheck` com 0 erros, 101/101 testes incluindo `test/*.test.ts` e `src/renderer/src/features/**/tests/*.test.ts`, e `build` com 0 warnings no esbuild e no Vite), `npm run smoke:e2e`, `node scripts/ui-paridade.cjs` e `node scripts/ui-fluxos.cjs`. Os dois scripts de interface resolvem o Playwright automaticamente (ou via `ORQUESTRA_PLAYWRIGHT_PATH`). Para obter as capturas, defina `ORQUESTRA_CAPTURAS` com uma pasta existente.

A ação de mover depende do processo principal e do preload atualizados. Para usá-la em uma instância antiga, encerre e reabra o aplicativo depois de salvar as sessões.

### Atualização posterior à matriz de 29/12/2026

- Notas e inputs inline: título inline da nota integrado ao papel (sem borda azul sólida nem outline duplicado sobre a seleção tracejada, com `spellCheck={false}`), correção de contornos duplicados e `renameSignal` em todos os cards e na sidebar, correção das paletas de cores (`--swatch-color` em Notas e Desenho), paginação incremental de fontes (`NoteFonts`) eliminando travamento na abertura, Markdown ampliado (links, listas numeradas, `---`, `***negrito+itálico***`) e `NoteTabs` com `tablist`/`tab`.
- Partituras: busca compacta, filtros, prévia, duplicação, confirmação antes de sobrescrever em **Atualizar** (preservando `includeCommands`/`includeNoteText`), enquadramento/seleção + toast ao aplicar, exportação dos resultados e importação com escolha de escopo (`workspace` ou `global`) dentro da confirmação de importação. Compatibilidade com arquivos proprietários do Maestri e arrastar para o canvas continuam fora do escopo validado.
- Rotinas e Presets: histórico de até 100 disparos por rotina com abas ARIA (`tablist`/`tab`), validação inline para `weekly`/`once`/`maxRuns`, exibição de `nextFireAt` e `preRun` nos cards, e verificação real de alterações (dirty check) antes de exibir o aviso de descarte.
- Atalhos, Modais e Toasts: extração dos helpers puros para `shortcuts-store.ts`, bloqueio de gravação de teclas simples sem modificador (exceto `F1`–`F12` e `Delete` quando `allowInInput === false`), cancelamento automático de gravação ao fechar o `<dialog>` de Configurações, Escape em camadas nas confirmações inline de `Dados` e `Dispositivos`, correção de corrida de foco na paleta de comandos (com indicador de resultados truncados) e `ToastHost` em Top Layer via `popover="manual"`.
- Segurança, Concorrência e CLI: `ORQUESTRA_TOKEN` por PTY + `isPrivilegedAction` completo, `--proxy-password-env` resolvido apenas na CLI + revogação de proxy e limite em HTTP 407, `assertInsideAllowedRoots` fail-closed contra symlinks quebrados, `mutateState` atômico em `saveQueue` contra *lost updates*, `ask-back` + detecção de processos filhos + captura de `lastSessionId` real, e alinhamento completo das flags/assinaturas da CLI com o Maestri build 311.
- Build, testes e empacotamento local: `package.json` inclui `src/renderer/src/features/**/tests/*.test.ts` em `npm test` (101 testes no total); `vite.config.ts` separa `vendor-xterm`, `vendor-react` e `vendor-icons` via `manualChunks` (`index.js` ~277 kB, zero avisos > 500 kB); `scripts/install-desktop.mjs` alinha `StartupWMClass=orquestra` e aponta direto para `node_modules/electron/dist/electron`.
- **Verificação final integrada (29/12/2026):** `npm run check` (`54` arquivos MVVM, `0` erros TS, `101/101` testes, `0` warnings de build), `npm run smoke:e2e`, `node scripts/ui-paridade.cjs` e `node scripts/ui-fluxos.cjs` aprovados com inspeção visual das capturas.
