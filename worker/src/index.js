// Enólogo API proxy (Cloudflare Worker)
//
// Porque existe: a chave Anthropic não pode estar no browser de um site
// público. Este Worker guarda a chave como secret, aplica quotas e um teto de
// custo mensal, e regista telemetria anónima numa base D1 (SQLite).
//
// Endpoints:
//   GET  /health                 -> { ok: true }
//   GET  /status                 -> quota do dispositivo e estado do orçamento
//   POST /analyze                -> entrega a análise ao servidor (ver job.js)
//   GET  /analysis               -> estado e resultado dessa análise
//   POST /events                 -> telemetria do cliente (batch)
//   GET  /admin/stats?days=N     -> agregados para o dashboard (dashboard.html)
//
// Todos (exceto /health e /admin) exigem os headers x-group-code e x-device-id.
// /admin exige o header x-admin-token igual ao secret ADMIN_TOKEN.

export { AnalysisJob } from './job.js';

// Uma análise normal faz 2 pedidos (resposta e revisão). A folga cobre as
// novas tentativas depois de uma falha.
const MAX_REQUESTS_PER_ANALYSIS = 8;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
const QUESTIONS = ['window', 'pairing', 'similar', 'price'];

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    try {
      if (url.pathname === '/health') return json({ ok: true }, 200, cors);
      if (url.pathname === '/admin/stats' && request.method === 'GET') return await adminStats(request, env, cors, url);

      const auth = checkAuth(request, env);
      if (auth.error) return json({ error: auth.error }, 401, cors);

      if (url.pathname === '/status' && request.method === 'GET') return await status(env, auth, cors);
      if (url.pathname === '/analyze' && request.method === 'POST') return await analyze(request, env, auth, cors);
      if (url.pathname === '/analysis' && request.method === 'GET') return await analysis(request, env, auth, cors);
      if (url.pathname === '/events' && request.method === 'POST') return await events(request, env, auth, cors);
      return json({ error: 'not_found' }, 404, cors);
    } catch (e) {
      console.error(e);
      return json({ error: 'internal', message: String((e && e.message) || e) }, 500, cors);
    }
  },
};

// ---------- helpers ----------

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes('*') || allowed.includes(origin);
  return {
    'access-control-allow-origin': ok ? origin || '*' : allowed[0] || '',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-group-code, x-device-id, x-analysis-id, x-app-version, x-admin-token',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

function checkAuth(request, env) {
  const code = (request.headers.get('x-group-code') || '').trim().toUpperCase();
  const device = (request.headers.get('x-device-id') || '').trim();
  const codes = (env.ACCESS_CODES || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!code || !codes.includes(code)) return { error: 'invalid_code' };
  if (!/^[a-zA-Z0-9-]{16,64}$/.test(device)) return { error: 'invalid_device' };
  const ip = request.headers.get('cf-connecting-ip') || '0.0.0.0';
  return { code, device, ip, appVersion: (request.headers.get('x-app-version') || '').slice(0, 20) };
}

function month() {
  return new Date().toISOString().slice(0, 7);
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// Dispositivos sem quota (o criador). Secret com IDs completos, separados por vírgula:
// o ID é gerado no cliente, por isso uma lista pública deixava qualquer um copiá-lo.
function unlimited(env, device) {
  return !!device && (env.UNLIMITED_DEVICES || '').split(',').map((s) => s.trim()).includes(device);
}

function limits(env, device) {
  const free = unlimited(env, device);
  return {
    deviceQuota: free ? 1000 : num(env.DEVICE_MONTHLY_QUOTA, 10),
    ipDaily: free ? Infinity : num(env.IP_DAILY_LIMIT, 20),
    budgetEur: num(env.MONTHLY_BUDGET_EUR, 45),
    usdToEur: num(env.USD_TO_EUR, 0.87),
  };
}

async function spentEur(env) {
  const row = await env.DB.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM analyses WHERE month = ?')
    .bind(month())
    .first();
  return num(row && row.usd, 0) * limits(env).usdToEur;
}

async function deviceUsed(env, device) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM analyses WHERE device = ? AND month = ?')
    .bind(device, month())
    .first();
  return num(row && row.n, 0);
}

// ---------- /status ----------

async function status(env, auth, cors) {
  const lim = limits(env, auth.device);
  const [used, eur] = await Promise.all([deviceUsed(env, auth.device), spentEur(env)]);
  return json(
    {
      ok: true,
      quota: { used, limit: lim.deviceQuota, remaining: Math.max(0, lim.deviceQuota - used) },
      budget: { exhausted: eur >= lim.budgetEur, warn: eur >= lim.budgetEur * 0.8 },
    },
    200,
    cors,
  );
}

// ---------- /analyze e /analysis ----------

const ANALYSIS_ID = /^[a-zA-Z0-9-]{8,64}$/;

// O dispositivo faz parte do nome: ninguém lê a análise de outro.
function jobFor(env, auth, analysisId) {
  return env.JOBS.get(env.JOBS.idFromName(auth.device + ':' + analysisId));
}

async function analysis(request, env, auth, cors) {
  const id = (request.headers.get('x-analysis-id') || '').trim();
  if (!ANALYSIS_ID.test(id)) return json({ error: 'invalid_analysis_id' }, 400, cors);
  const state = await jobFor(env, auth, id).getState();
  return state ? json(state, 200, { ...cors, 'cache-control': 'no-store' }) : json({ error: 'unknown_analysis' }, 404, cors);
}

async function analyze(request, env, auth, cors) {
  const analysisId = (request.headers.get('x-analysis-id') || '').trim();
  if (!ANALYSIS_ID.test(analysisId)) return json({ error: 'invalid_analysis_id' }, 400, cors);
  const length = num(request.headers.get('content-length'), 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'payload_too_large' }, 413, cors);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const job = validateJob(analysisId, body, request.cf && request.cf.country);
  if (!job) return json({ error: 'invalid_request' }, 400, cors);

  // O telemóvel repete o pedido se a ligação cair antes da resposta: uma
  // análise já em curso ou concluída não volta a passar pelos limites.
  const stub = jobFor(env, auth, analysisId);
  const current = await stub.getState();
  if (current && current.status !== 'failed') return json(current, 200, cors);

  const lim = limits(env, auth.device);
  if ((await spentEur(env)) >= lim.budgetEur) return json({ error: 'budget_exhausted' }, 402, cors);
  const existing = await env.DB.prepare('SELECT requests FROM analyses WHERE id = ? AND device = ?')
    .bind(analysisId, auth.device)
    .first();
  if (existing) {
    // Repetição de uma análise falhada: já contou na quota.
    if (existing.requests >= MAX_REQUESTS_PER_ANALYSIS) return json({ error: 'too_many_requests_for_analysis' }, 429, cors);
  } else {
    const ipHash = await sha256(auth.ip + (env.IP_SALT || 'enologo'));
    if ((await deviceUsed(env, auth.device)) >= lim.deviceQuota) return json({ error: 'quota_exceeded' }, 429, cors);
    const ipRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM analyses WHERE ip_hash = ? AND created_at > datetime('now', '-1 day')",
    )
      .bind(ipHash)
      .first();
    if (num(ipRow && ipRow.n, 0) >= lim.ipDaily) return json({ error: 'ip_limit' }, 429, cors);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO analyses (id, device, month, created_at, requests, status, lang, ip_hash, app_version)
       VALUES (?, ?, ?, datetime('now'), 0, 'started', ?, ?, ?)`,
    )
      .bind(analysisId, auth.device, month(), job.lang, ipHash, auth.appVersion)
      .run();
  }
  return json(await stub.start(job), 202, cors);
}

// O cliente só manda a foto, o contexto e as perguntas. Modelo, prompts,
// ferramentas e limites são decididos no servidor, para ninguém usar isto
// como Claude grátis.
function validateJob(id, body, ipCountry) {
  const img = body && body.image;
  if (!img || typeof img.data !== 'string' || !img.data || !/^image\/(jpeg|png|webp)$/.test(img.media_type || '')) return null;
  const asked = Array.isArray(body.questions) ? body.questions : [];
  const questions = QUESTIONS.filter((q) => asked.includes(q));
  if (!questions.length) return null;
  return {
    id,
    image: { media_type: img.media_type, data: img.data },
    context: String(body.context || '').slice(0, 2000),
    questions,
    lang: body.lang === 'en' ? 'en' : 'pt-PT',
    // Mercado dos preços: o país de onde vem o pedido. body.country permite testar o outro.
    country: (body.country || ipCountry) === 'BR' ? 'BR' : 'PT',
  };
}

// ---------- /events ----------

const EVENT_NAME = /^[a-z_]{2,40}$/;

async function events(request, env, auth, cors) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const list = Array.isArray(body && body.events) ? body.events.slice(0, 50) : [];
  const stmts = [];
  for (const e of list) {
    if (!e || !EVENT_NAME.test(e.name || '')) continue;
    const props = JSON.stringify(e.props || {}).slice(0, 2000);
    const ts = typeof e.ts === 'string' ? e.ts.slice(0, 30) : new Date().toISOString();
    stmts.push(
      env.DB.prepare('INSERT INTO events (ts, received_at, device, name, props, app_version) VALUES (?, datetime(\'now\'), ?, ?, ?, ?)').bind(
        ts,
        auth.device,
        e.name,
        props,
        auth.appVersion,
      ),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json({ ok: true, stored: stmts.length }, 200, cors);
}


// ---------- dashboard ----------

// Compara sem atalhos, para não revelar por tempo de resposta quantos
// caracteres do token estão certos.
function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Todas as agregações correm no D1 (SQL); o Worker só junta os resultados.
// Consultas aos eventos: ?1 = início do período (ISO do cliente), ?2 = 1 para
// excluir dispositivos sem pessoa, ?3 = JSON com códigos (8 caracteres) a excluir.
// Consultas às análises (custo): ?1 = início do período no formato do D1.

// Dispositivos sem pessoa: marcados como automáticos pelo app (v2.1.4+) ou que
// nunca passaram do primeiro ecrã com o browser noutra língua que não português
// (o padrão dos verificadores de links quando o URL é partilhado).
const NO_PERSON = `SELECT device FROM events WHERE name = 'app_open' AND json_extract(props, '$.bot') = 1
  UNION
  SELECT device FROM events GROUP BY device
  HAVING SUM(name NOT IN ('app_open', 'install_screen_shown', 'client_error', 'screen_view')) = 0
     AND SUM(name = 'app_open' AND json_extract(props, '$.lang') LIKE 'pt%') = 0`;
const KEEP = `(?2 = 0 OR device NOT IN (${NO_PERSON})) AND substr(device, 1, 8) NOT IN (SELECT value FROM json_each(?3))`;
const ANALYSES_QUERIES = new Set(['cost', 'cost_daily']);

const STATS_QUERIES = {
  kpis: `SELECT
      COUNT(DISTINCT device) AS devices,
      COUNT(DISTINCT CASE WHEN name = 'app_installed'
        OR (name = 'app_open' AND json_extract(props, '$.standalone') IN (1, 'true')) THEN device END) AS installed,
      COUNT(DISTINCT CASE WHEN name = 'analysis_started' THEN device END) AS analysts,
      SUM(name = 'analysis_started') AS started,
      SUM(name = 'analysis_succeeded') AS succeeded,
      SUM(name = 'analysis_failed') AS failed,
      SUM(name = 'analysis_cancelled') AS cancelled,
      COUNT(DISTINCT CASE WHEN name = 'analysis_succeeded'
        THEN lower(json_extract(props, '$.wine')) || '|' || IFNULL(json_extract(props, '$.vintage'), '') END) AS wines,
      SUM(name = 'feedback' AND json_extract(props, '$.rating') = 'up') AS thumbs_up,
      SUM(name = 'feedback' AND json_extract(props, '$.rating') = 'down') AS thumbs_down,
      SUM(name = 'client_error') AS client_errors,
      ROUND(AVG(CASE WHEN name = 'analysis_succeeded' THEN json_extract(props, '$.latency_ms') END) / 1000.0, 1) AS latency_s
    FROM events WHERE ts >= ?1 AND ${KEEP}`,
  // Funil cumulativo: cada dispositivo conta até à etapa mais avançada que
  // atingiu, e conta também em todas as anteriores (quem pediu uma análise
  // passou obrigatoriamente pelo ecrã da foto, mesmo sem esse evento).
  funnel: `WITH e AS (SELECT device, name, props FROM events WHERE ts >= ?1 AND ${KEEP}),
    s AS (SELECT device, MAX(CASE
        WHEN name = 'feedback' THEN 7
        WHEN name = 'analysis_succeeded' THEN 6
        WHEN name IN ('analysis_started', 'analysis_failed', 'analysis_cancelled') THEN 5
        WHEN name = 'photo_added' THEN 4
        WHEN name = 'screen_view' AND json_extract(props, '$.screen') IN ('nova', 'analyzing') THEN 3
        WHEN name = 'onboarding_done' THEN 2
        ELSE 1 END) AS step
      FROM e GROUP BY device)
    SELECT
      SUM(step >= 1) AS opened, SUM(step >= 2) AS onboarded, SUM(step >= 3) AS photo_screen,
      SUM(step >= 4) AS photo_added, SUM(step >= 5) AS started, SUM(step >= 6) AS succeeded,
      SUM(step >= 7) AS feedback,
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'ficha_viewed') AS viewed,
      (SELECT COUNT(*) FROM (SELECT device FROM e WHERE name = 'analysis_started'
         GROUP BY device HAVING COUNT(*) > 1)) AS repeat_users
    FROM s`,
  devices_all: `SELECT COUNT(DISTINCT device) AS n FROM events WHERE ts >= ?1`,
  install: `WITH e AS (SELECT device, name, props FROM events WHERE ts >= ?1 AND ${KEEP})
    SELECT
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'install_screen_shown') AS shown,
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'install_skipped') AS skipped,
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'install_prompt' AND json_extract(props, '$.outcome') = 'accepted') AS prompt_accepted,
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'install_prompt' AND json_extract(props, '$.outcome') = 'dismissed') AS prompt_dismissed,
      (SELECT COUNT(DISTINCT device) FROM e WHERE name = 'app_installed'
         OR (name = 'app_open' AND json_extract(props, '$.standalone') IN (1, 'true'))) AS installed`,
  install_by_variant: `SELECT json_extract(props, '$.variant') AS variant, COUNT(DISTINCT device) AS devices
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'install_screen_shown' GROUP BY variant ORDER BY devices DESC`,
  platforms: `SELECT IFNULL(json_extract(props, '$.platform'), '?') AS platform, COUNT(DISTINCT device) AS devices
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'app_open' GROUP BY platform ORDER BY devices DESC`,
  versions: `SELECT IFNULL(v, '?') AS version, COUNT(*) AS devices FROM (
      SELECT device, MAX(ts) AS last, app_version AS v FROM events WHERE name = 'app_open' AND ${KEEP} GROUP BY device)
    WHERE last >= ?1 GROUP BY version ORDER BY version DESC`,
  daily: `SELECT substr(ts, 1, 10) AS day,
      COUNT(DISTINCT device) AS active,
      SUM(name = 'analysis_started') AS started,
      SUM(name = 'analysis_succeeded') AS succeeded,
      SUM(name = 'analysis_failed') AS failed,
      SUM(name = 'client_error') AS client_errors
    FROM events WHERE ts >= ?1 AND ${KEEP} GROUP BY day ORDER BY day`,
  errors: `SELECT name,
      COALESCE(json_extract(props, '$.error_type'), '?') AS type,
      COALESCE(json_extract(props, '$.stage'), json_extract(props, '$.screen'), '') AS stage,
      COALESCE(json_extract(props, '$.http_status'), '') AS http,
      substr(COALESCE(json_extract(props, '$.detail'), json_extract(props, '$.message'), ''), 1, 120) AS detail,
      COUNT(*) AS n, COUNT(DISTINCT device) AS devices, MAX(ts) AS last
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name IN ('analysis_failed', 'client_error')
    GROUP BY 1, 2, 3, 4 ORDER BY n DESC LIMIT 30`,
  cancelled: `SELECT IFNULL(json_extract(props, '$.stage'), '?') AS stage, COUNT(*) AS n
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'analysis_cancelled' GROUP BY stage ORDER BY n DESC`,
  // Até à v2.1.5 a decisão vinha em analysis_succeeded; desde a v2.2.0 a revisão
  // termina depois da resposta e tem um evento próprio.
  review: `SELECT
      CASE WHEN json_extract(props, '$.review_decision') IS NOT NULL THEN json_extract(props, '$.review_decision')
           WHEN json_extract(props, '$.review_error') IS NOT NULL THEN 'review_failed'
           ELSE 'no_review' END AS decision,
      COUNT(*) AS n
    FROM events WHERE ts >= ?1 AND ${KEEP}
      AND (name = 'analysis_reviewed' OR (name = 'analysis_succeeded' AND json_extract(props, '$.questions') IS NULL))
    GROUP BY decision ORDER BY n DESC`,
  confidence: `SELECT IFNULL(json_extract(props, '$.confidence'), '?') AS confidence, COUNT(*) AS n
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'analysis_succeeded' GROUP BY confidence`,
  held: `SELECT IFNULL(json_extract(props, '$.held'), 'none') AS held, COUNT(*) AS n
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'analysis_started' GROUP BY held ORDER BY n DESC`,
  wines: `SELECT ts, json_extract(props, '$.wine') AS wine, json_extract(props, '$.producer') AS producer,
      json_extract(props, '$.vintage') AS vintage, json_extract(props, '$.tier') AS tier,
      json_extract(props, '$.confidence') AS confidence, COALESCE(json_extract(props, '$.review_decision'), (SELECT json_extract(r.props, '$.review_decision') FROM events r
        WHERE r.name = 'analysis_reviewed' AND r.device = events.device
          AND json_extract(r.props, '$.analysis') = json_extract(events.props, '$.analysis'))) AS decision,
      json_extract(props, '$.action') AS action,
      ROUND(json_extract(props, '$.latency_ms') / 1000.0, 0) AS seconds, json_extract(props, '$.searches') AS searches
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'analysis_succeeded' ORDER BY ts DESC LIMIT 60`,
  feedback: `SELECT ts, json_extract(props, '$.rating') AS rating, json_extract(props, '$.wine') AS wine,
      json_extract(props, '$.vintage') AS vintage, json_extract(props, '$.confidence') AS confidence,
      json_extract(props, '$.comment') AS comment
    FROM events WHERE ts >= ?1 AND ${KEEP} AND name = 'feedback' ORDER BY ts DESC LIMIT 50`,
  cost: `SELECT COUNT(*) AS analyses, ROUND(SUM(cost_usd), 3) AS usd, ROUND(AVG(cost_usd), 3) AS avg_usd,
      ROUND(MAX(cost_usd), 3) AS max_usd, SUM(reviews > 0) AS reviewed, SUM(deepened) AS deepened,
      SUM(searches) AS searches
    FROM analyses WHERE created_at >= ?1`,
  cost_month: `SELECT ROUND(IFNULL(SUM(cost_usd), 0), 3) AS usd, COUNT(*) AS analyses
    FROM analyses WHERE month = strftime('%Y-%m', 'now')`,
  cost_daily: `SELECT substr(created_at, 1, 10) AS day, ROUND(SUM(cost_usd), 3) AS usd, COUNT(*) AS analyses
    FROM analyses WHERE created_at >= ?1 GROUP BY day ORDER BY day`,
};

async function adminStats(request, env, cors, url) {
  const expected = env.ADMIN_TOKEN || '';
  if (expected.length < 24) return json({ error: 'admin_disabled' }, 503, cors);
  if (!sameToken(request.headers.get('x-admin-token') || '', expected)) return json({ error: 'forbidden' }, 403, cors);

  const days = Math.max(0, Math.min(365, parseInt(url.searchParams.get('days') || '0', 10) || 0));
  const since = days ? new Date(Date.now() - days * 864e5) : new Date(0);
  const sinceIso = since.toISOString();
  const sinceSql = sinceIso.slice(0, 19).replace('T', ' ');

  const real = url.searchParams.get('real') === '0' ? 0 : 1;
  const exclude = (url.searchParams.get('exclude') || '')
    .split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z0-9-]{8}$/.test(x)).slice(0, 20);
  const excludeJson = JSON.stringify(exclude);

  const names = Object.keys(STATS_QUERIES);
  const results = await env.DB.batch(
    names.map((k) => {
      const stmt = env.DB.prepare(STATS_QUERIES[k]);
      if (ANALYSES_QUERIES.has(k)) return stmt.bind(sinceSql);
      if (k === 'cost_month') return stmt;
      if (k === 'devices_all') return stmt.bind(sinceIso);
      return stmt.bind(sinceIso, real, excludeJson);
    }),
  );
  const out = { generated_at: new Date().toISOString(), days, real, exclude, budget_eur: Number(env.MONTHLY_BUDGET_EUR || 45), usd_to_eur: Number(env.USD_TO_EUR || 0.87) };
  names.forEach((k, i) => {
    out[k] = results[i].results || [];
  });
  return json(out, 200, { ...cors, 'cache-control': 'no-store' });
}
