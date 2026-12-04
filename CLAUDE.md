# CLAUDE.md: contexto do projeto Enólogo

Lê isto antes de mexer no código. Resume as decisões tomadas e porquê.

## O que é

PWA que responde a uma pergunta: *quando devo abrir esta garrafa?* O utilizador fotografa o rótulo e indica como guarda a garrafa. Recebe uma ficha com a janela de consumo (4 marcos), um veredicto, alertas, sugestões de serviço, fontes e o nível de confiança. Está num piloto com um grupo de WhatsApp de apreciadores de vinho, entre 10 e 30 pessoas.

Criador: Gustavo Pilatti. Background sénior em dados, não é engenheiro frontend. Prefere código legível e pragmático a arquiteturas sofisticadas.

## Arquitetura

```
Telemóvel (PWA, GitHub Pages)  ──HTTPS──▶  Cloudflare Worker  ──▶  Anthropic Messages API
  IndexedDB: adega + fotos                  - chave API (secret)       (Sonnet + web_search, SSE;
                                                                        Opus como enólogo-chefe)
  Service worker: offline                   - quotas e teto de custo
                                            - D1: analyses + events
```

- **Frontend sem build**: HTML, CSS e JS vanilla, com scripts clássicos (sem ES modules, para abrir via `file://` e sem bundler). Cada ficheiro em `js/` expõe um objeto global (`I18N`, `EnologoParse`, `Store`, `EnologoAPI`, `Telemetry`, `Install`, `Ficha`).
- **Worker** (`worker/`): o único backend. Guarda a chave e decide o modelo, o system prompt, as ferramentas e os limites. O cliente só envia a imagem, o texto do contexto e, numa continuação, os blocos do assistente.
- **Hosting**: GitHub Pages a partir de `main`, em `https://gpilatti.github.io/enologo/`.

## Decisões (sessão de 2 dez. 2026)

| Tema | Decisão | Razão |
|---|---|---|
| Chave API | Proxy em Cloudflare Worker, sem BYOK | Uma chave num site público é raspada em horas e revogada pela Anthropic. O BYOK afastava os testers. |
| Acesso | Código de grupo (`?c=` ou o default em `config.js`) + ID anónimo por dispositivo | Não se gerem convites individuais num grupo de WhatsApp. O código é um interruptor rotativo, não um segredo. |
| Quotas | 10 análises por dispositivo por mês, 20 por IP por dia, aviso e bloqueio aos 45 EUR, limite duro de 50 EUR na consola Anthropic. Dispositivos no secret `UNLIMITED_DEVICES` (IDs completos) ficam sem quota nem limite por IP, mas não fogem ao teto. | Num piloto, o teto global protege mais do que a quota individual. |
| Retry | Repetir uma análise falhada reutiliza o `analysis_id` (até 3 pedidos) e não gasta quota. "Refazer" com a mesma foto gasta. | Uma falha técnica não deve penalizar o tester. |
| Modelo | Definido no Worker (`MODEL`, hoje `claude-sonnet-5-5`, effort `medium`) | Ninguém no grupo quer escolher modelo, e se o cliente escolhesse alguém podia forçar o Opus. |
| Nativo vs PWA | Só PWA | App Store e Play custam tempo e dinheiro antes de haver validação. O Capacitor fica como passo posterior. |
| Ficheiro único | Partido em módulos pequenos, sem build | Já tinha passado o ponto em que um ficheiro de 40 KB era legível. O tester continua a ter um único link. |
| Armazenamento | IndexedDB: miniatura de 240 px no registo, foto de 1568 px em Blob à parte | O localStorage tem 5 MB no iOS. A migração da V1 corre sozinha no primeiro arranque. |
| Janela de consumo | 4 marcos nos dados, pico em destaque na apresentação, texto relativo ("daqui a 2 anos") | É o modelo mental de um enólogo, e a apresentação simplifica para o utilizador. |
| Schema | v3: `schema_version`, `tier` (everyday/premium/long_aging), `sources[]` com `note`, `research_gaps[]`, `review`; enums sempre em inglês | O tier obriga a separar vinho de guarda de vinho de consumo diário antes de estimar. As notas das fontes são o que o revisor lê. |
| Idioma | pt-PT e en, automático pelo dispositivo, com seletor | A ficha é gerada no idioma ativo e não é traduzida depois. |
| Telemetria | Remota, no D1, anónima, com 👍/👎 e comentário por ficha | O criador precisa de dados para iterar. Sem fotos nem notas. |
| Prompt caching | `cache_control` no system prompt | O prompt é fixo, e o caching corta o custo das iterações de pesquisa. |
| Revisão (3 dez. 2026) | Um enólogo-chefe (Opus 5.5, effort `high`, sem ferramentas, JSON com schema) revê o rascunho do Sonnet antes de o utilizador o ver. Decide `approve`, `revise`, `deepen` ou `insufficient` e é ele que fixa a credibilidade. Com `deepen`, o Sonnet faz até 3 pesquisas dirigidas e há uma 2.a revisão, a última. | O criador quer credibilidade julgada por quem conhece o vinho, mesmo com mais custo. Preferimos admitir falta de informação a inventar uma janela. |
| Orquestração da revisão | No cliente (`app.js`), com o Worker a impor a ordem (`reviews`, `deepened` no D1) | O plano grátis do Workers tem 10 ms de CPU por pedido; esperar por 3 chamadas em série dentro do Worker não cabe. |
| Falha da revisão | A ficha do Sonnet é entregue com credibilidade no máximo média | Uma falha do revisor não deve deitar fora uma análise paga. |
| Parecer no ecrã (4 dez. 2026) | O texto do revisor não aparece na ficha. O utilizador vê só a credibilidade e as correções aplicadas; com `insufficient`, um aviso fixo substitui o veredicto | O texto do revisor confundia o utilizador e não acrescentava nada. O parecer fica guardado em `ficha.review` para telemetria e depuração. |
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
| `js/parse.js` | Extração tolerante de JSON, normalização para o schema v3, `applyReview` e `markUnreviewed` (corre também em Node) |
| `js/store.js` | IndexedDB e migração da V1 |
| `js/api.js` | `/status`, `/analyze` (pesquisa e aprofundamento) e `/review` em SSE, reconstrução de blocos, continuação de `pause_turn`, timeouts |
| `js/telemetry.js` | Fila local de eventos, envio em lote para `/events` |
| `js/install.js` | Deteção de plataforma (ios/android/inapp/desktop/installed) |
| `js/ficha.js` | Renderização da ficha, dos cartões e da barra da janela (tudo escapado com `esc()`) |
| `js/app.js` | Controlador: navegação, fluxo de análise (pesquisa, revisão, aprofundamento), ações |
| `sw.js` | Cache do app shell (stale-while-revalidate) |
| `privacidade.html` | Página RGPD pt/en |
| `worker/src/index.js` | Proxy, quotas, medição de custo, telemetria |
| `worker/src/prompt.js` | System prompt do investigador (Sonnet) |
| `worker/src/review_prompt.js` | System prompt e schema JSON do enólogo-chefe (revisor) |
| `worker/migrations/` | Migrações D1 para bases já criadas (`npm run db:migrate`) |
| `worker/schema.sql`, `worker/queries.sql` | Tabelas D1 e queries de acompanhamento |
| `dashboard.html`, `js/dashboard.js` | Dashboard do piloto (funil, instalação, custo, erros, vinhos, feedback). Lê `GET /admin/stats` com o token de administração. Fora do `APP_SHELL`. |
| `docs/DEPLOY.md` | Passo a passo de publicação e operação |

## Eventos de telemetria

`app_open` (standalone, platform, lang, bottles, bot) · `screen_view` (screen, from) · `photo_added` (kb, retake) · `install_screen_shown` (variant) · `install_skipped` · `install_prompt` (outcome) · `app_installed` · `onboarding_done` · `analysis_started` (retry, lang, has_context, held) · `analysis_succeeded` (latency_ms, searches, wine, producer, vintage, tier, confidence, draft_confidence, review_decision, review_rounds, review_error, action, warnings, model) · `analysis_failed` (error_type, stage, http_status, detail, elapsed_ms) · `analysis_cancelled` (stage) · `analysis_redo` · `analysis_retry` · `ficha_viewed` · `feedback` (rating, comment, wine, vintage, confidence, window) · `bottle_drunk` · `bottle_deleted` · `quota_hit` · `budget_hit` · `lang_changed` · `export` · `delete_all` · `link_copied` · `storage_migrated` · `client_error` (error_type, message, screen).

O custo e os tokens de cada análise ficam na tabela `analyses`, escrita pelo Worker, com `reviews` e `deepened` para o fluxo de revisão.

## Fluxo de uma análise (v2.1)

1. `/analyze` (Sonnet + pesquisa): rascunho da ficha, com notas por fonte e lacunas.
2. `/review` (Opus, ronda 1): decide e fixa a credibilidade.
3. Se `deepen`: `/analyze` com `phase: 'deepen'` (o Worker constrói a mensagem com os pedidos do revisor e aceita só depois de 1 revisão), depois `/review` ronda 2, onde `deepen` passa a `insufficient`.
4. `applyReview` aplica as correções (tier, janela, veredicto, alertas) e a credibilidade. Se o aprofundamento falhar, fica o primeiro rascunho como `insufficient`. Se a revisão falhar, `markUnreviewed`.

Custo esperado com preços de tabela: cerca de 0,20 USD por análise, até 0,45 USD com aprofundamento. Latência de 1 a 3 minutos. Limite de 8 pedidos à API por `analysis_id`.

## Convenções

- Textos ao utilizador em português europeu, com a versão inglesa em `i18n.js`. Nunca usar travessões (—) em textos nem em ficheiros.
- Todo o texto vindo do modelo passa por `Ficha.esc()` antes de entrar em `innerHTML`. Não usar handlers inline (a CSP bloqueia-os): usar `data-*` e a delegação em `app.js`.
- Ao mudar ficheiros do app: subir `CACHE_VERSION` em `sw.js` e `APP_VERSION` em `config.js`. Ao acrescentar ficheiros: juntá-los a `APP_SHELL`.
- Ao mudar o schema da ficha: subir `SCHEMA_VERSION` em `parse.js` e `prompt.js`, e garantir que `upgradeFicha` converte as fichas antigas.
- O system prompt não pode ter nada variável (datas, IDs), senão o cache deixa de funcionar. O ano atual vai na mensagem do utilizador.

## Testes

```bash
node --test tests/*.test.mjs          # parser (sem rede)
```

End-to-end local, sem gastar tokens (num terminal cada):

```bash
MOCK_REVIEW=approve node tests/mock-anthropic.mjs 9999
```

`MOCK_REVIEW` escolhe a decisão do revisor na 1.a ronda: `approve`, `revise`, `deepen`, `insufficient` ou `fail`.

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

- Correr os 3 casos de referência com o modelo real (faltam as fotos dos rótulos) e medir custo e latência reais da revisão.
- Calibrar o perfil do enólogo-chefe com o criador (`review_prompt.js`).
- Testar o código de grupo no iOS com o app instalado: o armazenamento é separado do Safari, mas o default em `config.js` cobre o caso.
- Confirmar se o plano grátis do Workers chega (10 ms de CPU por pedido) ou se é preciso o pago.
- Fase 2: partilha nativa da ficha (Web Share + canvas), modo claro, multi-garrafa, notificações de entrada no pico.
