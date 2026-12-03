# Como funciona o Enólogo

[English version](HOW-IT-WORKS.md)

O utilizador fotografa o rótulo e o Enólogo responde a uma pergunta: quando abrir esta garrafa. A resposta vem numa ficha com a janela de consumo, um veredicto, alertas, sugestões de serviço e as fontes consultadas.

São três peças, e cada uma tem um papel definido:

- **O telemóvel** corre o app e guarda a adega.
- **Um Cloudflare Worker** guarda a chave da API, controla quotas e custo e regista a telemetria.
- **O Claude, da Anthropic,** identifica o vinho, pesquisa na web e escreve a ficha.

## 1. Arquitetura

![Arquitetura do Enólogo](img/arquitetura.pt.png)

| Peça | O que faz | O que guarda |
|---|---|---|
| PWA no telemóvel | Interface, câmara, ficha, adega. HTML, CSS e JS sem build, servidos pelo GitHub Pages. | Fichas e fotos em IndexedDB, só no dispositivo. |
| Service worker | Guarda o app em cache. A adega abre sem rede e as versões novas chegam sozinhas. | Ficheiros do app. |
| Worker `enologo-api` | É o único backend. Valida o código de grupo, aplica quotas, chama a API e mede o custo de cada análise. | A chave API (como secret) e nada mais do lado do cliente. |
| D1 (Europa) | Base SQLite gerida pela Cloudflare. | Custo e tokens por análise (`analyses`) e eventos anónimos (`events`). Nunca fotos. |
| Claude Sonnet 5.5 | Lê o rótulo, classifica o perfil de guarda, pesquisa críticos e colheitas e devolve a ficha em JSON. | Nada que o app controle. Ver a [página de privacidade](../privacidade.html). |

**Porquê um proxy?** Uma chave API num site público é encontrada e abusada em poucas horas. Com o Worker, a chave nunca chega ao telemóvel, e o modelo, o prompt e os limites são decididos no servidor. O cliente não consegue, por exemplo, forçar um modelo mais caro.

## 2. O que acontece numa análise

![Sequência de uma análise](img/analise.pt.png)

1. O app comprime a foto (1568 px) e envia-a ao Worker com o contexto: como a garrafa está guardada e o idioma.
2. O Worker confirma em D1 que o dispositivo não passou a quota mensal, que o IP não passou o limite diário e que o mês está abaixo do teto de custo.
3. O Worker chama o Claude com o system prompt do enólogo (em cache) e a ferramenta de pesquisa web. O modelo faz até 5 pesquisas.
4. A resposta volta em streaming (SSE). O app mostra as pesquisas, as fontes e o nome do vinho à medida que chegam, antes de a ficha estar completa.
5. Se a API interromper a resposta a meio (`pause_turn`), o app retoma o pedido com o mesmo `analysis_id`, o que não gasta quota.
6. O app valida e normaliza o JSON (schema v2) e guarda a ficha na adega local.
7. Em paralelo, o Worker regista em D1 os tokens, as pesquisas e o custo da análise.

Valores de referência medidos com o modelo real: cerca de 30 segundos e 0,11 USD por análise.

## 3. Percurso do tester

![Percurso do tester](img/percurso.pt.png)

A curva de sentimento é uma hipótese, ainda não está medida. O ponto mais baixo previsto é a instalação: o browser interno do WhatsApp não instala apps, e no Android a pessoa tem de abrir o app pelo ícone depois de instalar. A última linha do diagrama mostra o evento de telemetria que mede cada etapa. É com esses eventos que se confirma ou corrige a curva (ver `worker/queries.sql`, query do funil de instalação).

## Limites do piloto

| Limite | Valor | Onde se muda |
|---|---|---|
| Análises por dispositivo | 10 por mês | `DEVICE_MONTHLY_QUOTA` em `worker/wrangler.toml` |
| Análises por IP | 20 por dia | `IP_DAILY_LIMIT` |
| Teto de custo (aviso e bloqueio) | 45 EUR por mês | `MONTHLY_BUDGET_EUR` |
| Limite duro | 50 EUR | Spend limit do workspace na consola Anthropic |
| Pesquisas por análise | 5 | `MAX_SEARCHES` |
| Tempo máximo | 3 min no total, 75 s sem dados | `js/api.js` |

Quando o teto é atingido, o app mostra um ecrã a pedir ao utilizador que contacte o Gustavo.

## Dados e privacidade

- O app não pede nome, email nem telefone. Cada dispositivo tem um ID aleatório.
- A adega e as fotos ficam no telemóvel. A foto vai para a Anthropic apenas para a análise e não é guardada pelo Worker.
- A telemetria é anónima e não inclui fotos nem notas: eventos de uso, erros, o IP em hash e a avaliação 👍/👎 com comentário opcional.
- Detalhe completo na [página de privacidade](../privacidade.html).

## Atualizar os diagramas

Os diagramas são gerados por `docs/diagrams/build.py`, que tem os textos em português e em inglês. Depois de editar:

```bash
python3 docs/diagrams/build.py
```

Isto gera os HTML em `docs/diagrams/`. Os PNG em `docs/img/` exportam-se a partir deles com qualquer captura do elemento `<svg>` a 2x.
