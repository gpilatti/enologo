# How Enólogo works

[Versão em português](COMO-FUNCIONA.md)

You take a photo of the label and pick what you want to know: when to drink it, what to pair it with, similar wines on the market, and the price range. Each question gets a short answer with a reliability gauge, plus the sources used.

There are three pieces, each with a clear role:

- **The phone** runs the app and keeps the cellar.
- **A Cloudflare Worker** holds the API key, enforces quotas and the cost cap, and records telemetry.
- **Claude, by Anthropic,** in two roles: Sonnet identifies the wine, searches the web and answers; Opus, as head sommelier, reviews the drinking window in the background and sets its reliability.

## 1. Architecture

![Enólogo architecture](img/architecture.en.png)

| Piece | What it does | What it stores |
|---|---|---|
| PWA on the phone | UI, camera, card, cellar. HTML, CSS and JS with no build step, served by GitHub Pages. | Cards and photos in IndexedDB, on the device only. |
| Service worker | Caches the app. The cellar opens offline and new versions arrive on their own. | App files. |
| `enologo-api` Worker | The only backend. Checks the group code, enforces quotas, runs each analysis end to end (in a Durable Object, independent of the phone's connection) and meters its cost. | The API key (as a secret). The photo, only while the analysis runs. The result, for 24 hours. |
| D1 (Europe) | SQLite database managed by Cloudflare. | Cost and tokens per analysis (`analyses`) and anonymous events (`events`). Never photos. |
| Claude Sonnet 5.5 (researcher) | Reads the label, classifies the ageing profile, searches only what the questions need and returns the card as JSON, with the reliability of each answer and a note on what each source says. | Nothing the app controls. See the [privacy page](../privacidade.html). |
| Claude Opus 5.5 (head sommelier) | Only when the window is asked for. Reviews it against the photo, with no web access: identification, ageing profile, whether the window fits the grape, region, vintage and oak, and whether the sources support the conclusion. Approves, corrects or states that information is missing. | Nothing the app controls. |

**Why a proxy?** An API key on a public site gets found and abused within hours. With the Worker the key never reaches the phone, and the model, prompt and limits are decided on the server. A client cannot, for example, force a more expensive model.

## 2. What happens in one analysis

![Sequence of one analysis](img/analysis.en.png)

1. The app compresses the photo (1568 px) and sends it to the Worker with the questions, the language and, if the window is asked for, the storage context.
2. The Worker checks in D1 that the device is under its monthly quota, the IP is under its daily limit and the month is under the cost cap. It accepts the analysis and replies right away.
3. The analysis runs on the server. Sonnet gets the system prompt (cached) and the web search tool, with a search limit that depends on the questions: 1 for price, similar wines or pairing, 2 for the window, 4 for everything.
4. The app asks for the status every 1.5 seconds and shows searches and the wine name as they appear. If the phone locks or the app closes, nothing is lost: on return it simply asks again.
5. The answer appears as soon as Sonnet finishes and is saved in the local cellar.
6. If the window was asked for, the head sommelier reviews it in the background with the photo, the context and the draft. The screen says the window is being checked. The decision is one of three:
   - **approve**: the window stays as is;
   - **revise**: the reviewer adjusts the profile, window, verdict or warnings;
   - **insufficient**: the card shows a clear notice with no verdict, and the window is marked as an unconfirmed estimate.
7. The window and its gauge update on screen. If the review fails, the Sonnet window stays, with reliability capped at medium.
8. The Worker records tokens, searches and cost for each call in D1. The photo is deleted when the analysis ends and the result 24 hours later.

Measured on 22 December 2026 with a single wine: 4 seconds for pairing, 9 for the window or the price, 14 for everything, with the window confirmed at 25 seconds. Cost between 0.02 and 0.12 USD. The previous version (v2.1) took 37 to 52 seconds and 0.14 to 0.29 USD.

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
| Searches per analysis | 1 to 4, depending on the questions | `SEARCHES` in `worker/src/job.js` (capped by `MAX_SEARCHES`) |
| API requests per analysis | 8 | `MAX_REQUESTS_PER_ANALYSIS` in `worker/src/index.js` |
| Reviewer model and effort | Opus 5.5, `high` | `REVIEW_MODEL` and `REVIEW_EFFORT` |
| Maximum time | 2 min per model call | `TIMEOUT_MS` in `worker/src/claude.js` |

When the cap is reached, the app shows a screen asking the user to contact Gustavo.

## Data and privacy

- The app does not ask for a name, email or phone number. Each device gets a random ID.
- The cellar and photos stay on the phone. The photo goes to Anthropic only for the analysis. Our server keeps it only while the analysis runs, and the result for 24 hours.
- Telemetry is anonymous and never includes photos or notes: usage events, errors, a hashed IP and the 👍/👎 rating with an optional comment.
- Full details on the [privacy page](../privacidade.html).

## Updating the diagrams

The diagrams are generated by `docs/diagrams/build.py`, which holds the Portuguese and English text. After editing:

```bash
python3 docs/diagrams/build.py
```

This writes the HTML files in `docs/diagrams/`. The PNGs in `docs/img/` are exported from them by capturing the `<svg>` element at 2x.
