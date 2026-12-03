# CLAUDE.md: contexto do projeto Enólogo

Lê isto antes de mexer no código. Resume as decisões tomadas e porquê.

## O que é

PWA que responde a uma pergunta: *quando devo abrir esta garrafa?* O utilizador fotografa o rótulo e indica como guarda a garrafa. Recebe uma ficha com a janela de consumo (4 marcos), um veredicto, alertas, sugestões de serviço, fontes e o nível de confiança. Está num piloto com um grupo de WhatsApp de apreciadores de vinho, entre 10 e 30 pessoas.

Criador: Gustavo Pilatti. Background sénior em dados, não é engenheiro frontend. Prefere código legível e pragmático a arquiteturas sofisticadas.

## Arquitetura

```
Telemóvel (PWA, GitHub Pages)  ──HTTPS──▶  Cloudflare Worker  ──▶  Anthropic Messages API
  IndexedDB: adega + fotos                  - chave API (secret)       (Sonnet + web_search, SSE)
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
| Quotas | 10 análises por dispositivo por mês, 20 por IP por dia, aviso e bloqueio aos 45 EUR, limite duro de 50 EUR na consola Anthropic | Num piloto, o teto global protege mais do que a quota individual. |
| Retry | Repetir uma análise falhada reutiliza o `analysis_id` (até 3 pedidos) e não gasta quota. "Refazer" com a mesma foto gasta. | Uma falha técnica não deve penalizar o tester. |
| Modelo | Definido no Worker (`MODEL`, hoje `claude-sonnet-5-5`, effort `medium`) | Ninguém no grupo quer escolher modelo, e se o cliente escolhesse alguém podia forçar o Opus. |
| Nativo vs PWA | Só PWA | App Store e Play custam tempo e dinheiro antes de haver validação. O Capacitor fica como passo posterior. |
| Ficheiro único | Partido em módulos pequenos, sem build | Já tinha passado o ponto em que um ficheiro de 40 KB era legível. O tester continua a ter um único link. |
| Armazenamento | IndexedDB: miniatura de 240 px no registo, foto de 1568 px em Blob à parte | O localStorage tem 5 MB no iOS. A migração da V1 corre sozinha no primeiro arranque. |
| Janela de consumo | 4 marcos nos dados, pico em destaque na apresentação, texto relativo ("daqui a 2 anos") | É o modelo mental de um enólogo, e a apresentação simplifica para o utilizador. |
| Schema | v2: `schema_version`, `tier` (everyday/premium/long_aging), `sources[]`; enums sempre em inglês | O tier obriga a separar vinho de guarda de vinho de consumo diário antes de estimar. As fontes dão confiança. |
| Idioma | pt-PT e en, automático pelo dispositivo, com seletor | A ficha é gerada no idioma ativo e não é traduzida depois. |
| Telemetria | Remota, no D1, anónima, com 👍/👎 e comentário por ficha | O criador precisa de dados para iterar. Sem fotos nem notas. |
| Prompt caching | `cache_control` no system prompt | O prompt é fixo, e o caching corta o custo das iterações de pesquisa. |
| Fora do MVP | Partilha nativa, modo claro, multi-garrafa, sync, pairing, freemium | Ficam para a fase 2. |

## Mapa de ficheiros

| Ficheiro | Papel |
|---|---|
| `index.html` | Todos os ecrãs (`section.screen`), CSP em meta tag |
| `styles.css` | Design system (tokens em `:root`) |
| `js/config.js` | URL do Worker, código de grupo, contacto, versão |
| `js/i18n.js` | Textos pt-PT/en, `t(key, vars)` |
| `js/parse.js` | Extração tolerante de JSON + normalização para o schema v2 (corre também em Node) |
| `js/store.js` | IndexedDB e migração da V1 |
| `js/api.js` | `/status`, `/analyze` em SSE, reconstrução de blocos, continuação de `pause_turn`, timeouts |
| `js/telemetry.js` | Fila local de eventos, envio em lote para `/events` |
| `js/install.js` | Deteção de plataforma (ios/android/inapp/desktop/installed) |
| `js/ficha.js` | Renderização da ficha, dos cartões e da barra da janela (tudo escapado com `esc()`) |
| `js/app.js` | Controlador: navegação, fluxo de análise, ações |
| `sw.js` | Cache do app shell (stale-while-revalidate) |
| `privacidade.html` | Página RGPD pt/en |
| `worker/src/index.js` | Proxy, quotas, medição de custo, telemetria |
| `worker/src/prompt.js` | System prompt do enólogo |
| `worker/schema.sql`, `worker/queries.sql` | Tabelas D1 e queries de acompanhamento |
| `docs/DEPLOY.md` | Passo a passo de publicação e operação |

## Eventos de telemetria

`app_open` (standalone, platform, lang, bottles) · `install_screen_shown` (variant) · `install_skipped` · `install_prompt` (outcome) · `app_installed` · `onboarding_done` · `analysis_started` (retry, lang, has_context) · `analysis_succeeded` (latency_ms, searches, wine, producer, vintage, tier, confidence, action, warnings, model) · `analysis_failed` (error_type, stage, http_status, detail, elapsed_ms) · `analysis_cancelled` · `analysis_redo` · `analysis_retry` · `ficha_viewed` · `feedback` (rating, comment, wine, vintage, confidence, window) · `bottle_drunk` · `bottle_deleted` · `quota_hit` · `budget_hit` · `lang_changed` · `export` · `delete_all` · `link_copied` · `storage_migrated` · `client_error` (error_type, message, screen).

O custo e os tokens de cada análise ficam na tabela `analyses`, escrita pelo Worker.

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
node tests/mock-anthropic.mjs 9999
```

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

- Correr os 3 casos de referência com o modelo real (faltam as fotos dos rótulos).
- Testar o código de grupo no iOS com o app instalado: o armazenamento é separado do Safari, mas o default em `config.js` cobre o caso.
- Confirmar se o plano grátis do Workers chega (10 ms de CPU por pedido) ou se é preciso o pago.
- Fase 2: partilha nativa da ficha (Web Share + canvas), modo claro, multi-garrafa, notificações de entrada no pico.
