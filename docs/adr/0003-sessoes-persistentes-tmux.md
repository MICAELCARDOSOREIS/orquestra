# ADR 0003 — Sessões persistentes sobre um tmux exclusivo

- **Data:** 30/12/2026
- **Estado:** aceito

## Contexto

Fechar o Orquestra encerrava todos os agentes, inclusive nos espaços tmux. O Maestri mantém sessões com tmux.

## Decisão

Cada perfil do app usa um servidor tmux próprio (`tmux -L orquestra-<hash>`), com configuração própria e sem relação com as sessões do usuário. O PTY do card passa a ser um cliente desse servidor.

- **Identidade estável:** o token é um HMAC do id do card com um segredo local (`0600`), e `ORQUESTRA_SOCKET` aponta para um link simbólico refeito a cada abertura. Assim hooks e CLI de um agente antigo continuam válidos.
- **Ambiente:** segue pelo cliente (`update-environment`), sem segredos na linha de comando. Nos espaços tmux do usuário, o token vai por `-e`; o socket `0600` impede o uso por outras contas.
- **Descritores:** o cliente fecha o que herdou do Electron antes de iniciar o servidor; sem isso, GPU e caches ficavam abertos depois de o app fechar.
- **Código de saída:** gravado por um invólucro `sh`, porque o cliente tmux não o repassa.

## Alternativas

- **Daemon próprio com `node-pty`:** mais controle, mas mais um processo Node residente e protocolo novo.
- **`dtach`/`abduco`:** não guardam histórico e raramente vêm instalados.

## Consequências

- O mouse não é repassado a programas de tela cheia dentro da sessão, para manter seleção e rolagem do xterm.js. Por isso a opção nasce desligada.
- Uma sessão cujo card não existe mais não é encerrada automaticamente.
