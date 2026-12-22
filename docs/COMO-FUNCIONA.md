# Como funciona o Enólogo

[English version](HOW-IT-WORKS.md)

O utilizador fotografa o rótulo e escolhe o que quer saber: quando beber, com que harmonizar, que vinhos semelhantes existem e a faixa de preço. Recebe uma resposta curta a cada pergunta, com um termómetro de fiabilidade e as fontes consultadas.

São três peças, e cada uma tem um papel definido:

- **O telemóvel** corre o app e guarda a adega.
- **Um Cloudflare Worker** guarda a chave da API, controla quotas e custo e regista a telemetria.
- **O Claude, da Anthropic,** em dois papéis: o Sonnet identifica o vinho, pesquisa na web e responde; o Opus, no papel de enólogo-chefe, revê a janela de consumo em fundo e fixa a sua fiabilidade.

## 1. Arquitetura

![Arquitetura do Enólogo](img/arquitetura.pt.png)

| Peça | O que faz | O que guarda |
|---|---|---|
| PWA no telemóvel | Interface, câmara, ficha, adega. HTML, CSS e JS sem build, servidos pelo GitHub Pages. | Fichas e fotos em IndexedDB, só no dispositivo. |
| Service worker | Guarda o app em cache. A adega abre sem rede e as versões novas chegam sozinhas. | Ficheiros do app. |
| Worker `enologo-api` | É o único backend. Valida o código de grupo, aplica quotas, corre cada análise do princípio ao fim (num Durable Object, sem depender da ligação do telemóvel) e mede o custo. | A chave API (como secret). A foto, só enquanto a análise corre. O resultado, 24 horas. |
| D1 (Europa) | Base SQLite gerida pela Cloudflare. | Custo e tokens por análise (`analyses`) e eventos anónimos (`events`). Nunca fotos. |
| Claude Sonnet 5.5 (investigador) | Lê o rótulo, classifica o perfil de guarda, pesquisa o necessário para as perguntas feitas e devolve a ficha em JSON, com a fiabilidade de cada resposta e uma nota sobre o que cada fonte diz. | Nada que o app controle. Ver a [página de privacidade](../privacidade.html). |
| Claude Opus 5.5 (enólogo-chefe) | Só quando a pergunta é a janela. Revê-a com a foto, sem acesso à web: identificação, perfil de guarda, plausibilidade da janela para a casta, região, colheita e madeira, e se as fontes sustentam a conclusão. Aprova, corrige ou declara que falta informação. | Nada que o app controle. |

**Porquê um proxy?** Uma chave API num site público é encontrada e abusada em poucas horas. Com o Worker, a chave nunca chega ao telemóvel, e o modelo, o prompt e os limites são decididos no servidor. O cliente não consegue, por exemplo, forçar um modelo mais caro.

## 2. O que acontece numa análise

![Sequência de uma análise](img/analise.pt.png)

1. O app comprime a foto (1568 px) e envia-a ao Worker com as perguntas, o idioma e, se a pergunta for a janela, o contexto de guarda.
2. O Worker confirma em D1 que o dispositivo não passou a quota mensal, que o IP não passou o limite diário e que o mês está abaixo do teto de custo. Aceita a análise e responde logo.
3. A análise corre no servidor. O Sonnet recebe o system prompt (em cache) e a ferramenta de pesquisa web, com um limite de pesquisas que depende das perguntas: 1 para preço, vinhos semelhantes ou harmonização, 2 para a janela, 4 para tudo.
4. O app pergunta pelo estado a cada 1,5 segundos e mostra as pesquisas e o nome do vinho à medida que aparecem. Se o telemóvel bloquear ou o app fechar, nada se perde: ao voltar, pergunta de novo.
5. A resposta aparece assim que o Sonnet acaba e fica guardada na adega local.
6. Se a pergunta incluía a janela, o enólogo-chefe revê-a em fundo, com a foto, o contexto e o rascunho. O ecrã diz que a janela está a ser confirmada. A decisão é uma de três:
   - **aprovar**: a janela fica como está;
   - **corrigir**: o revisor ajusta perfil, janela, veredicto ou alertas;
   - **informação insuficiente**: a ficha mostra um aviso claro, sem veredicto, e a janela aparece como estimativa não confirmada.
7. A janela e o seu termómetro atualizam-se no ecrã. Se a revisão falhar, fica a janela do Sonnet com fiabilidade no máximo média.
8. O Worker regista em D1 os tokens, as pesquisas e o custo de cada chamada. A foto é apagada quando a análise acaba e o resultado 24 horas depois.

Medição de 22 de dezembro de 2026, com um só vinho: 4 segundos para a harmonização, 9 para a janela ou o preço, 14 para tudo, e a janela confirmada aos 25 segundos. Custo entre 0,02 e 0,12 USD. Na versão anterior (v2.1): 37 a 52 segundos e 0,14 a 0,29 USD.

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
| Pesquisas por análise | 1 a 4, conforme as perguntas | `SEARCHES` em `worker/src/job.js` (teto em `MAX_SEARCHES`) |
| Pedidos à API por análise | 8 | `MAX_REQUESTS_PER_ANALYSIS` em `worker/src/index.js` |
| Modelo e esforço do revisor | Opus 5.5, `high` | `REVIEW_MODEL` e `REVIEW_EFFORT` |
| Tempo máximo | 2 min por chamada ao modelo | `TIMEOUT_MS` em `worker/src/claude.js` |

Quando o teto é atingido, o app mostra um ecrã a pedir ao utilizador que contacte o Gustavo.

## Dados e privacidade

- O app não pede nome, email nem telefone. Cada dispositivo tem um ID aleatório.
- A adega e as fotos ficam no telemóvel. A foto vai para a Anthropic apenas para a análise. O nosso servidor guarda-a só enquanto a análise corre, e o resultado durante 24 horas.
- A telemetria é anónima e não inclui fotos nem notas: eventos de uso, erros, o IP em hash e a avaliação 👍/👎 com comentário opcional.
- Detalhe completo na [página de privacidade](../privacidade.html).

## Atualizar os diagramas

Os diagramas são gerados por `docs/diagrams/build.py`, que tem os textos em português e em inglês. Depois de editar:

```bash
python3 docs/diagrams/build.py
```

Isto gera os HTML em `docs/diagrams/`. Os PNG em `docs/img/` exportam-se a partir deles com qualquer captura do elemento `<svg>` a 2x.
