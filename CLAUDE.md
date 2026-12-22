# CLAUDE.md: contexto do projeto Enólogo

Lê isto antes de mexer no código. Resume as decisões tomadas e porquê.

## O que é

PWA que responde a até quatro perguntas sobre uma garrafa: *quando a beber, com que harmonizar, que vinhos semelhantes existem e quanto custa*. O utilizador fotografa o rótulo, escolhe as perguntas e, se quiser a janela, indica como guarda a garrafa. Recebe respostas curtas, cada uma com um termómetro de fiabilidade; justificação e fontes ficam recolhidas. Está num piloto com um grupo de WhatsApp de apreciadores de vinho, entre 10 e 30 pessoas.

Criador: Gustavo Pilatti. Background sénior em dados, não é engenheiro frontend. Prefere código legível e pragmático a arquiteturas sofisticadas.

## Arquitetura

```
Telemóvel (PWA, GitHub Pages)  ──HTTPS──▶  Cloudflare Worker  ──▶  Anthropic Messages API
  IndexedDB: adega + fotos                  - chave API (secret)       (Sonnet + web_search;
  Service worker: offline                   - quotas e teto de custo    Opus como enólogo-chefe)
  Pergunta pelo estado (polling)            - AnalysisJob (Durable Object): a análise
                                            - D1: analyses + events
```

- **Frontend sem build**: HTML, CSS e JS vanilla, com scripts clássicos (sem ES modules, para abrir via `file://` e sem bundler). Cada ficheiro em `js/` expõe um objeto global (`I18N`, `EnologoParse`, `Store`, `EnologoAPI`, `Telemetry`, `Install`, `Ficha`).
- **Worker** (`worker/`): o único backend. Guarda a chave e decide o modelo, o system prompt, as ferramentas e os limites. O cliente só envia a imagem, o texto do contexto, as perguntas e o idioma.
- **Hosting**: GitHub Pages a partir de `main`, em `https://gpilatti.github.io/enologo/`.

## Decisões (sessão de 2 dez. 2026)

| Tema | Decisão | Razão |
|---|---|---|
| Chave API | Proxy em Cloudflare Worker, sem BYOK | Uma chave num site público é raspada em horas e revogada pela Anthropic. O BYOK afastava os testers. |
| Acesso | Código de grupo (`?c=` ou o default em `config.js`) + ID anónimo por dispositivo | Não se gerem convites individuais num grupo de WhatsApp. O código é um interruptor rotativo, não um segredo. |
| Quotas | 10 análises por dispositivo por mês, 20 por IP por dia, aviso e bloqueio aos 45 EUR, limite duro de 50 EUR na consola Anthropic. Dispositivos no secret `UNLIMITED_DEVICES` (IDs completos) ficam sem quota nem limite por IP, mas não fogem ao teto. | Num piloto, o teto global protege mais do que a quota individual. |
| Retry | Repetir uma análise falhada reutiliza o `analysis_id` (até 3 pedidos) e não gasta quota. "Refazer" com a mesma foto gasta. | Uma falha técnica não deve penalizar o tester. |
| Modelo | Definido no Worker (`MODEL`, hoje `claude-sonnet-5-5`, effort `low` desde a v2.2) | Ninguém no grupo quer escolher modelo, e se o cliente escolhesse alguém podia forçar o Opus. |
| Nativo vs PWA | Só PWA | App Store e Play custam tempo e dinheiro antes de haver validação. O Capacitor fica como passo posterior. |
| Ficheiro único | Partido em módulos pequenos, sem build | Já tinha passado o ponto em que um ficheiro de 40 KB era legível. O tester continua a ter um único link. |
| Armazenamento | IndexedDB: miniatura de 240 px no registo, foto de 1568 px em Blob à parte | O localStorage tem 5 MB no iOS. A migração da V1 corre sozinha no primeiro arranque. |
| Janela de consumo | 4 marcos nos dados, pico em destaque na apresentação, texto relativo ("daqui a 2 anos") | É o modelo mental de um enólogo, e a apresentação simplifica para o utilizador. |
| Schema | v4: `questions[]`, `confidences{pergunta: {level, why}}`, `similar[]`, `price`; `drinking_window`, `verdict`, `serving` e `similar` são `null` quando não foram pedidos; enums sempre em inglês | O tier obriga a separar vinho de guarda de vinho de consumo diário antes de estimar. As notas das fontes são o que o revisor lê. |
| Idioma | pt-PT e en, automático pelo dispositivo, com seletor | A ficha é gerada no idioma ativo e não é traduzida depois. |
| Telemetria | Remota, no D1, anónima, com 👍/👎 e comentário por ficha | O criador precisa de dados para iterar. Sem fotos nem notas. |
| Prompt caching | `cache_control` no system prompt | O prompt é fixo, e o caching corta o custo das iterações de pesquisa. |
| Revisão (3 dez., revista a 22 dez. 2026) | Um enólogo-chefe (Opus 5.5, effort `high`, sem ferramentas, JSON com schema) revê só a janela, em fundo e já com a resposta no ecrã. Decide `approve`, `revise` ou `insufficient` e fixa a fiabilidade da janela. O `deepen` e a 2.a revisão saíram. | O criador quer a janela julgada por quem conhece o vinho, mas ninguém espera por isso. O `deepen` só tinha sido escolhido uma vez, e falhou com um 400. |
| Análise no servidor (22 dez. 2026) | Cada análise é um Durable Object (`AnalysisJob`) que corre num alarme; o app entrega e depois pergunta pelo estado. Foto apagada no fim, resultado 24 h depois | As 4 falhas `network` do piloto (40 a 108 s, no ecrã de progresso) eram a ligação de streaming cortada, muito provavelmente porque o telemóvel suspendeu a página, e o trabalho perdia-se. |
| Perguntas (22 dez. 2026) | Chips no ecrã da foto, `window` pré-selecionado, pelo menos um. O número de pesquisas depende das perguntas (`SEARCHES` em `job.js`) | Quem quer só o preço não deve esperar pela janela. |
| Mercado dos preços (22 dez. 2026) | Brasil se o pedido vier de lá (`request.cf.country`), Portugal nos restantes casos | Sem localização, a pesquisa devolvia lojas dos EUA. A ferramenta só aceita um país por pedido. |
| Pesquisa direta | `web_search_20260209` com `allowed_callers: ['direct']` | Sem filtragem por código: menos passos e sem contentor para reenviar em `pause_turn`. |
| Falha da revisão | A ficha do Sonnet é entregue com fiabilidade da janela no máximo média | Uma falha do revisor não deve deitar fora uma análise paga. |
| Parecer no ecrã (4 dez. 2026) | O texto do revisor não aparece na ficha. O utilizador vê só o termómetro, com uma frase curta (`why`), e as correções aplicadas; com `insufficient`, um aviso fixo substitui o veredicto | O texto do revisor confundia o utilizador e não acrescentava nada. O parecer fica guardado em `ficha.review` para telemetria e depuração. |
| Tempo com o utilizador | Chips: dias, < 6 meses, 6-12 meses, 1-3 anos, +3 anos (só este abre um campo de anos) | A maioria compra e pesquisa logo. Cinco chips não poluem o ecrã como dois campos numéricos. |
| Dashboard (4 dez. 2026) | Página estática no GitHub Pages + `GET /admin/stats` no Worker, protegido pelo secret `ADMIN_TOKEN`; as agregações correm em SQL no D1 | Dados sempre atuais sem ferramenta externa. O token separa o acesso de administração do código de grupo, que é público. |
| Contagem de pessoas | O dashboard exclui por omissão dispositivos sem pessoa: `bot=1` no `app_open` (v2.1.4+, `navigator.webdriver` ou user agent de robô) ou que nunca passaram do primeiro ecrã com o browser fora de português. Exclusão manual pelo código de 8 caracteres mostrado nas Definições. O funil é cumulativo (etapa mais avançada por dispositivo). | Ao partilhar o link, verificadores de links abriram o app em browsers automáticos e inflacionaram os dispositivos de 8 para 29. |
| Fora do MVP | Partilha nativa, modo claro, multi-garrafa, sync, pairing, freemium | Ficam para a fase 2. |

## Mapa de ficheiros

| Ficheiro | Papel |
|---|---|
| `index.html` | Todos os ecrãs (`section.screen`), CSP em meta tag |
| `styles.css` | Design system (tokens em `:root`) |
| `js/config.js` | URL do Worker, código de grupo, contacto, versão |
| `js/i18n.js` | Textos pt-PT/en, `t(key, vars)` |
| `js/parse.js` | Extração tolerante de JSON, normalização para o schema v4, `applyReview` e `markUnreviewed` (usado também pelo Worker e pelos testes) |
| `js/store.js` | IndexedDB e migração da V1 |
| `js/api.js` | `/status`, entrega em `/analyze` e estado em `/analysis` |
| `js/telemetry.js` | Fila local de eventos, envio em lote para `/events` |
| `js/install.js` | Deteção de plataforma (ios/android/inapp/desktop/installed) |
| `js/ficha.js` | Renderização da ficha, dos cartões e da barra da janela (tudo escapado com `esc()`) |
| `js/app.js` | Controlador: navegação, entrega e acompanhamento da análise (`runAnalysis`, `follow`, `deliver`, `finish`), ações |
| `sw.js` | Cache do app shell (stale-while-revalidate) |
| `privacidade.html` | Página RGPD pt/en |
| `worker/src/index.js` | Rotas, quotas, telemetria, estatísticas |
| `worker/src/job.js` | `AnalysisJob`: a análise do princípio ao fim |
| `worker/src/claude.js` | Chamada à API em streaming, preços e registo do custo |
| `worker/src/prompt.js` | System prompt do investigador (Sonnet) |
| `worker/src/review_prompt.js` | System prompt e schema JSON do enólogo-chefe (revisor) |
| `worker/migrations/` | Migrações D1 para bases já criadas (`npm run db:migrate`) |
| `worker/schema.sql`, `worker/queries.sql` | Tabelas D1 e queries de acompanhamento |
| `dashboard.html`, `js/dashboard.js` | Dashboard do piloto (funil, instalação, custo, erros, vinhos, feedback). Lê `GET /admin/stats` com o token de administração. Fora do `APP_SHELL`. |
| `docs/DEPLOY.md` | Passo a passo de publicação e operação |

## Eventos de telemetria

`app_open` (standalone, platform, lang, bottles, bot) · `screen_view` (screen, from) · `photo_added` (kb, retake) · `install_screen_shown` (variant) · `install_skipped` · `install_prompt` (outcome) · `app_installed` · `onboarding_done` · `analysis_started` (retry, lang, questions, has_context, held) · `analysis_succeeded` (analysis, latency_ms no servidor, wait_ms até ao ecrã, questions, searches, wine, producer, vintage, tier, confidence, action, warnings, retry, model) · `analysis_reviewed` (analysis, review_decision, review_error, draft_confidence, confidence, window_changed) · `analysis_failed` (error_type, stage, http_status, detail, elapsed_ms, retry) · `analysis_cancelled` (stage) · `analysis_redo` · `analysis_retry` · `ficha_viewed` · `feedback` (rating, comment, questions, wine, vintage, confidence, window) · `bottle_drunk` · `bottle_deleted` · `quota_hit` · `budget_hit` · `lang_changed` · `export` · `delete_all` · `link_copied` · `storage_migrated` · `client_error` (error_type, message, screen).

O custo e os tokens de cada análise ficam na tabela `analyses`, escrita pelo Worker, com `reviews` para a revisão (`deepened` só tem valores da v2.1).

## Fluxo de uma análise (v2.2)

1. `POST /analyze`: quotas e teto, depois `AnalysisJob.start`. Responde 202. Repetir com o mesmo id é seguro e não gasta quota.
2. O alarme do Durable Object chama o Sonnet (com pesquisa), normaliza a ficha e passa a `answered`. Sem pergunta da janela passa logo a `done`.
3. O app pergunta em `GET /analysis` a cada 1,5 s, e de imediato ao voltar ao primeiro plano. Falhas de rede aqui não são falhas da análise. `bottle.job` fica no IndexedDB, por isso a espera é retomada mesmo depois de fechar o app.
4. Com `answered`, a ficha aparece com "a confirmar a janela" e o Opus revê em fundo. `applyReview` (ou `markUnreviewed`) e passa a `done`.
5. A foto e o contexto são apagados no fim; o resultado, 24 h depois.

Limite de 8 pedidos à API por `analysis_id`. Medido a 22 dez. 2026 com um só vinho (Cartuxa Évora Tinto 2021, rótulo desenhado): resposta em 4 s (harmonização), 9 s (janela ou preço) e 14 s (tudo), janela confirmada aos 25 s; 0,02 a 0,12 USD. Na v2.1 eram 37 a 52 s sem interrupções e 0,14 a 0,29 USD.

## Convenções

- Textos ao utilizador em português europeu, com a versão inglesa em `i18n.js`. Nunca usar travessões (—) em textos nem em ficheiros.
- Todo o texto vindo do modelo passa por `Ficha.esc()` antes de entrar em `innerHTML`. Não usar handlers inline (a CSP bloqueia-os): usar `data-*` e a delegação em `app.js`.
- Ao mudar ficheiros do app: subir `CACHE_VERSION` em `sw.js` e `APP_VERSION` em `config.js`. Ao acrescentar ficheiros: juntá-los a `APP_SHELL`.
- Ao mudar o schema da ficha: subir `SCHEMA_VERSION` em `parse.js` e o número no schema de `prompt.js`, e garantir que `upgradeFicha` converte as fichas antigas.
- O system prompt não pode ter nada variável (datas, IDs), senão o cache deixa de funcionar. O ano atual, o idioma e as perguntas vão na mensagem do utilizador.

## Testes

```bash
node --test tests/*.test.mjs          # parser (sem rede)
```

End-to-end local, sem gastar tokens (num terminal cada):

```bash
MOCK_REVIEW=revise MOCK_REVIEW_DELAY=9000 node tests/mock-anthropic.mjs 9999
```

`MOCK_REVIEW` escolhe a decisão do revisor: `approve`, `revise`, `insufficient` ou `fail`. A demora dá tempo ao e2e para verificar que a revisão não apaga um comentário a meio.

```bash
cd worker && printf 'ANTHROPIC_API_KEY=x\nANTHROPIC_API_URL=http://127.0.0.1:9999/v1/messages\n' > .dev.vars && npm run db:init:local && npx wrangler dev --port 8787
```

```bash
python3 -m http.server 8080
```

```bash
node tests/e2e.mjs /tmp/shots caminho/para/rotulo.jpg
```

Para usar o app local contra o Worker local, abre `http://127.0.0.1:8080/?api=http://127.0.0.1:8787` (o override fica guardado no localStorage; limpa-o com `localStorage.removeItem('enologo_api_override')`).

Casos de referência para validar a qualidade com o modelo real: D. Graça Grande Reserva Vinhas Antigas 2019 (janela 2023-2033, pico 2026-2030), Cartuxa Évora Tinto 2021 (2024-2032, pico 2026-2029), Número Primo Reserva 2020 (2024-2035, pico 2028-2031).

## Em aberto

- Correr os 3 casos de referência com fotos reais dos rótulos. O Cartuxa, com rótulo desenhado, deu 2024-2033, pico 2026-2030.
- Preço em Portugal: no teste de 22 dez. 2026 (Cartuxa 2021) a pesquisa não encontrou lojas portuguesas, só uma oferta em euros no Vivino. No Brasil encontrou três lojas. Experimentar "garrafeira Portugal" na pesquisa.
- Preço no Brasil: a ficha mostra euros, com os reais na nota. Rever se houver muitos testers no Brasil.
- Calibrar o perfil do enólogo-chefe com o criador (`review_prompt.js`).
- Testar o código de grupo no iOS com o app instalado: o armazenamento é separado do Safari, mas o default em `config.js` cobre o caso.
- Confirmar se o plano grátis do Workers chega para os Durable Objects do piloto.
- Fase 2: partilha nativa da ficha (Web Share + canvas), modo claro, multi-garrafa, notificações de entrada no pico.
