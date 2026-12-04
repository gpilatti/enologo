# How Enólogo works

[Versão em português](COMO-FUNCIONA.md)

You take a photo of the label and Enólogo answers one question: when should I open this bottle? The answer is a card with the drinking window, a verdict, warnings, serving suggestions and the sources it used.

There are three pieces, each with a clear role:

- **The phone** runs the app and keeps the cellar.
- **A Cloudflare Worker** holds the API key, enforces quotas and the cost cap, and records telemetry.
- **Claude, by Anthropic,** in two roles: Sonnet identifies the wine, searches the web and writes a draft; Opus, as head sommelier, reviews the draft and sets the credibility.

## 1. Architecture

![Enólogo architecture](img/architecture.en.png)

| Piece | What it does | What it stores |
|---|---|---|
| PWA on the phone | UI, camera, card, cellar. HTML, CSS and JS with no build step, served by GitHub Pages. | Cards and photos in IndexedDB, on the device only. |
| Service worker | Caches the app. The cellar opens offline and new versions arrive on their own. | App files. |
| `enologo-api` Worker | The only backend. Checks the group code, enforces quotas, calls the API and meters the cost of each analysis. | The API key (as a secret). Nothing on the client side. |
| D1 (Europe) | SQLite database managed by Cloudflare. | Cost and tokens per analysis (`analyses`) and anonymous events (`events`). Never photos. |
| Claude Sonnet 5.5 (researcher) | Reads the label, classifies the ageing profile, searches critics and vintage reports and returns a draft card as JSON, with a note on what each source says. | Nothing the app controls. See the [privacy page](../privacidade.html). |
| Claude Opus 5.5 (head sommelier) | Reviews the draft against the photo, with no web access: identification, ageing profile, whether the window fits the grape, region, vintage and oak, and whether the sources support the conclusion. Approves, corrects, asks for targeted searches or states that information is missing. | Nothing the app controls. |

**Why a proxy?** An API key on a public site gets found and abused within hours. With the Worker the key never reaches the phone, and the model, prompt and limits are decided on the server. A client cannot, for example, force a more expensive model.

## 2. What happens in one analysis

![Sequence of one analysis](img/analysis.en.png)

1. The app compresses the photo (1568 px) and sends it to the Worker with the context: how the bottle is stored and the language.
2. The Worker checks in D1 that the device is under its monthly quota, the IP is under its daily limit and the month is under the cost cap.
3. The Worker calls Claude with the sommelier system prompt (cached) and the web search tool. The model runs up to 5 searches.
4. The answer streams back (SSE). The app shows searches, sources and the wine name as they arrive, before the card is complete.
5. If the API pauses the answer midway (`pause_turn`), the app resumes the call with the same `analysis_id`, which does not use quota.
6. The app sends the draft to the Worker for review. The Worker calls the head sommelier with the photo, the context and the draft, and gets back a JSON review with one of four decisions:
   - **approve**: the card goes out as is;
   - **revise**: the reviewer adjusts the profile, window, verdict or warnings;
   - **deepen**: Sonnet runs up to 3 searches driven by the reviewer's requests, followed by a second and final review;
   - **insufficient**: the card shows a clear notice with no verdict, and the window is marked as an unconfirmed estimate.
7. The head sommelier's opinion is not shown on screen: the user only sees its outcome, the credibility it assigned and the corrections already applied. If the review fails, the Sonnet card is delivered with credibility capped at medium.
8. The app validates and normalises the JSON (schema v3) and saves the card in the local cellar. In parallel, the Worker records tokens, searches and cost for each call in D1.

Estimate at list prices: about 0.20 USD and 1 to 2 minutes per analysis, up to 0.45 USD and 3 minutes with deepening. Not yet measured with the real model.

## 3. Tester journey

![Tester journey](img/journey.en.png)

The sentiment curve is a hypothesis and has not been measured yet. The expected low point is installation: the WhatsApp in-app browser cannot install apps, and on Android people have to open the app from its icon after installing. The bottom row shows the telemetry event that measures each stage. Those events are how the curve gets confirmed or corrected (see `worker/queries.sql`, install funnel query).

## Pilot limits

| Limit | Value | Where to change it |
|---|---|---|
| Analyses per device | 10 per month | `DEVICE_MONTHLY_QUOTA` in `worker/wrangler.toml` |
| Analyses per IP | 20 per day | `IP_DAILY_LIMIT` |
| Cost cap (warning and block) | 45 EUR per month | `MONTHLY_BUDGET_EUR` |
| Hard limit | 50 EUR | Workspace spend limit in the Anthropic console |
| Searches per analysis | 5, plus 3 when deepening | `MAX_SEARCHES` |
| API requests per analysis | 8 | `MAX_REQUESTS_PER_ANALYSIS` in `worker/src/index.js` |
| Reviewer model and effort | Opus 5.5, `high` | `REVIEW_MODEL` and `REVIEW_EFFORT` |
| Maximum time | 3 min per search phase, 2.5 min per review, 75 s without data | `js/api.js` |

When the cap is reached, the app shows a screen asking the user to contact Gustavo.

## Data and privacy

- The app does not ask for a name, email or phone number. Each device gets a random ID.
- The cellar and photos stay on the phone. The photo goes to Anthropic only for the analysis and is not stored by the Worker.
- Telemetry is anonymous and never includes photos or notes: usage events, errors, a hashed IP and the 👍/👎 rating with an optional comment.
- Full details on the [privacy page](../privacidade.html).

## Updating the diagrams

The diagrams are generated by `docs/diagrams/build.py`, which holds the Portuguese and English text. After editing:

```bash
python3 docs/diagrams/build.py
```

This writes the HTML files in `docs/diagrams/`. The PNGs in `docs/img/` are exported from them by capturing the `<svg>` element at 2x.
