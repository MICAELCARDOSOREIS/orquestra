# ADR 0004 — Central de agentes no celular pela rede Tailscale

- **Data:** 30/12/2026
- **Estado:** aceito

## Contexto

Agentes param à espera de uma resposta enquanto o usuário está longe do computador. A regra anterior era aprovar pedidos só na interface do aplicativo.

## Decisão

Um servidor HTTP dentro do processo principal, **desligado por padrão**, com uma página única.

- **Rede:** escuta só no IPv4 da interface `tailscale*` (100.64.0.0/10). O Tailscale cifra o tráfego e autentica as máquinas; por isso não há TLS próprio. Sem Tailscale, não abre.
- **Pareamento:** código de 8 caracteres mostrado na interface, válido por 5 minutos, para um aparelho, anulado após 5 erros. O QR leva o código no fragmento da URL, que não é enviado ao servidor.
- **Sessão:** token aleatório de 256 bits em cookie `HttpOnly` e `SameSite=Strict`, válido por 90 dias e revogável. Em disco fica só o hash, com permissão 600.
- **Navegador:** `Host` e `Origin` exatos, CSP com nonce e texto dos agentes inserido só por `textContent`.
- **Alcance:** ver estados, decidir pedidos e escrever a agentes parados. Não há terminal, arquivos nem configuração.

A regra passa a ser: decisões entram pela interface ou por um aparelho pareado; continuam fora do socket e da CLI.

## Alternativas

- **Servidor próprio na nuvem:** funcionaria sem Tailscale, mas exigiria hospedar e proteger um intermediário com poder de aprovar comandos.
- **`tailscale serve`:** daria HTTPS, mas altera a configuração do Tailscale do usuário e pede permissões extras.
- **Notificações push:** dependem de HTTPS e de serviço externo. Ficam para depois.

## Consequências

- Um aparelho pareado pode aprovar comandos: perdê-lo exige desconectá-lo em Configurações → Agentes.
- Um processo malicioso com a mesma conta de usuário pode alterar os arquivos do aplicativo; isso já valia antes e não é coberto aqui.
- O acesso é pelo endereço IP; nomes do MagicDNS são recusados.
