# Enólogo

O teu enólogo de bolso. Fotografa o rótulo de uma garrafa e o Enólogo responde ao que perguntares: quando a abrir, com que a servir, que vinhos semelhantes existem e quanto custa. Cada resposta traz um termómetro de fiabilidade.

**App:** https://gpilatti.github.io/enologo/ (piloto fechado)

## Como funciona

1. A foto do rótulo é comprimida no telemóvel e enviada para um pequeno proxy (Cloudflare Worker).
2. O proxy fica com a análise e chama o Claude (Anthropic) com pesquisa web, só para as perguntas escolhidas. O telemóvel pode bloquear: a análise continua no servidor.
3. Se perguntares pela janela de consumo, um segundo modelo, no papel de enólogo-chefe, revê-a em fundo e fixa a sua fiabilidade.
4. A ficha fica guardada só no telemóvel.

Funciona offline para consultar a adega e instala-se no ecrã principal, no iPhone e no Android.

![Arquitetura do Enólogo](docs/img/arquitetura.pt.png)

Explicação completa, com a sequência de uma análise e o percurso do tester: [Como funciona](docs/COMO-FUNCIONA.md) · [How it works](docs/HOW-IT-WORKS.md)

## Estrutura

- Frontend: HTML, CSS e JavaScript vanilla, sem build. Abre-se direto no browser.
- Backend: um Cloudflare Worker (`worker/`) com a chave da API, quotas, teto de custo e telemetria anónima em D1.
- Detalhes de arquitetura e decisões em [`CLAUDE.md`](CLAUDE.md). Publicação em [`docs/DEPLOY.md`](docs/DEPLOY.md). Dados e privacidade em [`privacidade.html`](privacidade.html).

## Feito com Claude Code

Este projeto é também um caso de estudo de um app construído de ponta a ponta com o Claude Code: da validação da persona num chat até ao PWA com proxy, tarefas em fundo, armazenamento offline e telemetria.
