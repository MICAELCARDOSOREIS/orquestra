# ADR 0002 — Arquitetura MVVM Sofisticado por Features no Orquestra

- **Data:** 2026-12-28
- **Status:** Aceita

## Contexto

Com a expansão do **Orquestra** para paridade completa com o Maestri (Workspaces, Canvas Espacial, Terminais PTY, Notas, Portais Web, Árvore de Arquivos/Diff, Floors com `git worktree`, Rotinas, Partituras e Presets/Roles), manter lógica de negócio e chamadas IPC misturadas nos componentes React degradaria manutenibilidade e testabilidade.

## Decisão

Adotar **MVVM Sofisticado organizado por features** (`src/renderer/src/features/<feature>/`), seguindo `skill_mvvm_simplificado` e `reference/Guia de Stacks e Arquiteturas.md`:

- `model/` — entidades, validadores puros e interfaces de datasource (`IXxxDataSource`). Zero React, zero Electron, zero `infra/`.
- `infra/` — implementações concretas dos datasources (ex.: `ElectronFloorDataSource` via `window.orquestra`, `Memory*DataSource` para testes).
- `usecase/` — contratos (`IXxxUseCases`) e regras de negócio/orquestração (`XxxUseCases`) usando erros de domínio (`DomainError`, `ValidationError`, `InfrastructureError`). Zero React, zero `infra/`.
- `viewmodel/` — Custom Hooks (`useXxxViewModel`) que gerenciam estado de aplicação (`loading`, `error`, dados) e recebem UseCases por parâmetro padrão do container DI. Zero JSX, zero `infra/`.
- `view/` — componentes React apresentacionais que apenas renderizam estado e disparam ações da ViewModel. Zero `window.orquestra` direto para regras de negócio e zero `infra/`.
- `src/renderer/src/di/container.ts` — Composition Root único conectando `infra/` → `usecase/`.
- `scripts/check-architecture.mjs` (`npm run check:architecture`) — gate automatizado verificando todas as fronteiras MVVM a cada build/check.

## Consequências

- **Positivas:** cada feature é isolada, testável em milissegundos via `node:test` com DataSources em memória, sem conflito entre múltiplos agentes trabalhando em paralelo.
- **Trade-offs:** exige disciplina nas fronteiras — protegida automaticamente por `npm run check:architecture`.
