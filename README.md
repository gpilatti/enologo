# Enólogo

O teu enólogo de bolso. Fotografa o rótulo de uma garrafa e o Enólogo diz-te quando a abrir: janela de consumo, veredicto, alertas e sugestão de serviço, com base no produtor, na colheita e na forma como a garrafa está guardada.

**App:** https://gpilatti.github.io/enologo/ (piloto fechado)

## Como funciona

1. A foto do rótulo é comprimida no telemóvel e enviada para um pequeno proxy (Cloudflare Worker).
2. O proxy chama o Claude (Anthropic) com pesquisa web: o modelo identifica o vinho, classifica o perfil de guarda, pesquisa críticos e relatórios de colheita e cruza tudo com as condições de guarda.
3. Um segundo modelo, no papel de enólogo-chefe, revê o rascunho: aprova, corrige, pede pesquisas dirigidas ou diz com franqueza que falta informação. É ele que define a credibilidade.
4. A análise aparece em tempo real (pesquisas, fontes, revisão) e a ficha fica guardada só no telemóvel.

Funciona offline para consultar a adega e instala-se no ecrã principal, no iPhone e no Android.

![Arquitetura do Enólogo](docs/img/arquitetura.pt.png)

Explicação completa, com a sequência de uma análise e o percurso do tester: [Como funciona](docs/COMO-FUNCIONA.md) · [How it works](docs/HOW-IT-WORKS.md)

## Estrutura

- Frontend: HTML, CSS e JavaScript vanilla, sem build. Abre-se direto no browser.
- Backend: um Cloudflare Worker (`worker/`) com a chave da API, quotas, teto de custo e telemetria anónima em D1.
- Detalhes de arquitetura e decisões em [`CLAUDE.md`](CLAUDE.md). Publicação em [`docs/DEPLOY.md`](docs/DEPLOY.md). Dados e privacidade em [`privacidade.html`](privacidade.html).

## Feito com Claude Code

Este projeto é também um caso de estudo de um app construído de ponta a ponta com o Claude Code: da validação da persona num chat até ao PWA com proxy, streaming, armazenamento offline e telemetria.
