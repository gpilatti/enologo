// Enólogo API proxy (Cloudflare Worker)
//
// Porque existe: a chave Anthropic não pode estar no browser de um site
// público. Este Worker guarda a chave como secret, aplica quotas e um teto de
// custo mensal, e regista telemetria anónima numa base D1 (SQLite).
//
// Endpoints:
//   GET  /health                 -> { ok: true }
//   GET  /status                 -> quota do dispositivo e estado do orçamento
//   POST /analyze                -> stream SSE da Messages API (pass-through)
//                                   phase "research" (omissão) ou "deepen"
//   POST /review                 -> revisão do enólogo-chefe (stream SSE)
//   POST /events                 -> telemetria do cliente (batch)
//
// Todos (exceto /health) exigem os headers x-group-code e x-device-id.

import { SYSTEM_PROMPT } from './prompt.js';
import { REVIEW_SYSTEM_PROMPT, REVIEW_SCHEMA } from './review_prompt.js';

const API_URL_DEFAULT = 'https://api.anthropic.com/v1/messages';

// Preços em USD por 1M tokens. Fonte: tabela de preços Anthropic (nov. 2026).
// Um modelo desconhecido usa o preço mais alto para não subestimar o custo.
const PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};
const FALLBACK_PRICE = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
const WEB_SEARCH_USD = 0.01; // 10 USD por 1000 pesquisas

// Uma análise completa pode ter: pesquisa (+ continuações pause_turn),
// revisão, aprofundamento (+ continuações) e segunda revisão.
const MAX_REQUESTS_PER_ANALYSIS = 8;
const MAX_REVIEWS = 2;
const MAX_DRAFT_CHARS = 40000;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
const RETRYABLE = new Set([429, 500, 502, 503, 529]);

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    try {
      if (url.pathname === '/health') return json({ ok: true }, 200, cors);

      const auth = checkAuth(request, env);
      if (auth.error) return json({ error: auth.error }, 401, cors);

      if (url.pathname === '/status' && request.method === 'GET') return await status(env, auth, cors);
      if (url.pathname === '/analyze' && request.method === 'POST') return await analyze(request, env, ctx, auth, cors);
      if (url.pathname === '/review' && request.method === 'POST') return await review(request, env, ctx, auth, cors);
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
    'access-control-allow-headers': 'content-type, x-group-code, x-device-id, x-analysis-id, x-app-version',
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

function limits(env) {
  return {
    deviceQuota: num(env.DEVICE_MONTHLY_QUOTA, 10),
    ipDaily: num(env.IP_DAILY_LIMIT, 20),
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
  const lim = limits(env);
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

// ---------- /analyze ----------

async function analyze(request, env, ctx, auth, cors) {
  const lim = limits(env);
  const analysisId = (request.headers.get('x-analysis-id') || '').trim();
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(analysisId)) return json({ error: 'invalid_analysis_id' }, 400, cors);

  const length = num(request.headers.get('content-length'), 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'payload_too_large' }, 413, cors);

  if ((await spentEur(env)) >= lim.budgetEur) return json({ error: 'budget_exhausted' }, 402, cors);

  const existing = await env.DB.prepare('SELECT requests, reviews, deepened FROM analyses WHERE id = ? AND device = ?')
    .bind(analysisId, auth.device)
    .first();

  const ipHash = await sha256(auth.ip + (env.IP_SALT || 'enologo'));

  if (existing) {
    // Continuação de uma análise já contada (pause_turn ou retry da mesma foto).
    if (existing.requests >= MAX_REQUESTS_PER_ANALYSIS) return json({ error: 'too_many_requests_for_analysis' }, 429, cors);
  } else {
    if ((await deviceUsed(env, auth.device)) >= lim.deviceQuota) return json({ error: 'quota_exceeded' }, 429, cors);
    const ipRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM analyses WHERE ip_hash = ? AND created_at > datetime('now', '-1 day')",
    )
      .bind(ipHash)
      .first();
    if (num(ipRow && ipRow.n, 0) >= lim.ipDaily) return json({ error: 'ip_limit' }, 429, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const phase = body && body.phase === 'deepen' ? 'deepen' : 'research';
  let messages = validateMessages(body && body.messages);
  if (!messages) return json({ error: 'invalid_messages' }, 400, cors);
  const lang = body.lang === 'en' ? 'en' : 'pt-PT';

  // Aprofundamento: só depois da primeira revisão, uma única vez. A mensagem
  // com o pedido do enólogo-chefe é montada aqui, a partir de uma lista curta
  // de pedidos, para o cliente não poder injetar instruções arbitrárias.
  if (phase === 'deepen') {
    if (!existing || existing.reviews !== 1) return json({ error: 'deepen_not_allowed' }, 409, cors);
    if (messages.length !== 2) return json({ error: 'invalid_messages' }, 400, cors);
    const requests = cleanList(body.requests, 3, 240);
    const issues = cleanList(body.issues, 5, 300);
    if (!requests.length) return json({ error: 'invalid_requests' }, 400, cors);
    messages = [messages[0], messages[1], { role: 'user', content: deepenText(requests, issues, lang) }];
    const cont = body.continuation;
    if (cont != null) {
      if (!Array.isArray(cont) || !cont.length) return json({ error: 'invalid_messages' }, 400, cors);
      messages.push({ role: 'assistant', content: cont });
    }
    if (!existing.deepened) {
      await env.DB.prepare('UPDATE analyses SET deepened = 1 WHERE id = ?').bind(analysisId).run();
    }
  }

  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO analyses (id, device, month, created_at, requests, status, lang, ip_hash, app_version)
       VALUES (?, ?, ?, datetime('now'), 0, 'started', ?, ?, ?)`,
    )
      .bind(analysisId, auth.device, month(), lang, ipHash, auth.appVersion)
      .run();
  }

  const model = env.MODEL || 'claude-sonnet-5-5';
  const payload = {
    model,
    max_tokens: 32000,
    stream: true,
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: phase === 'deepen' ? 3 : num(env.MAX_SEARCHES, 5) }],
    output_config: { effort: env.EFFORT || 'medium' },
    fallbacks: 'default',
    messages,
  };

  return await streamUpstream(env, ctx, cors, payload, analysisId, model);
}

async function streamUpstream(env, ctx, cors, payload, analysisId, model, onFail) {
  const upstream = await callAnthropic(env, payload);
  if (!upstream.ok) {
    if (onFail) await onFail();
    let detail = '';
    try {
      detail = (await upstream.text()).slice(0, 500);
    } catch {}
    await env.DB.prepare('UPDATE analyses SET requests = requests + 1, status = ?, stop_reason = ? WHERE id = ?')
      .bind('upstream_error', 'http_' + upstream.status, analysisId)
      .run();
    const clientStatus = upstream.status === 529 ? 503 : upstream.status >= 500 ? 502 : upstream.status;
    return json({ error: 'upstream', status: upstream.status, detail }, clientStatus, cors);
  }

  const [toClient, toMeter] = upstream.body.tee();
  ctx.waitUntil(meter(toMeter, env, analysisId, model));

  return new Response(toClient, {
    status: 200,
    headers: {
      ...cors,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
    },
  });
}

function cleanList(list, max, maxLen) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => typeof x === 'string' && x.trim())
    .slice(0, max)
    .map((x) => x.trim().slice(0, maxLen));
}

function deepenText(requests, issues, lang) {
  const lines = ['Revisão do enólogo-chefe ao teu rascunho.'];
  if (issues.length) lines.push('', 'Problemas apontados:', ...issues.map((x) => '- ' + x));
  lines.push('', 'Pedidos de pesquisa:', ...requests.map((x) => '- ' + x));
  lines.push('', 'Faz estas pesquisas e devolve a ficha completa revista, no mesmo schema JSON e no idioma ' + lang + '.');
  return lines.join('\n');
}

// ---------- /review ----------

async function review(request, env, ctx, auth, cors) {
  const analysisId = (request.headers.get('x-analysis-id') || '').trim();
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(analysisId)) return json({ error: 'invalid_analysis_id' }, 400, cors);
  const length = num(request.headers.get('content-length'), 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'payload_too_large' }, 413, cors);
  if ((await spentEur(env)) >= limits(env).budgetEur) return json({ error: 'budget_exhausted' }, 402, cors);

  // A revisão pertence a uma análise já contada na quota.
  const row = await env.DB.prepare('SELECT requests, reviews, deepened FROM analyses WHERE id = ? AND device = ?')
    .bind(analysisId, auth.device)
    .first();
  if (!row) return json({ error: 'unknown_analysis' }, 404, cors);
  if (row.requests >= MAX_REQUESTS_PER_ANALYSIS) return json({ error: 'too_many_requests_for_analysis' }, 429, cors);
  if (row.reviews >= MAX_REVIEWS || (row.reviews === 1 && !row.deepened)) return json({ error: 'review_not_allowed' }, 409, cors);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const img = body && body.image;
  if (!img || typeof img.data !== 'string' || !/^image\/(jpeg|png|webp)$/.test(img.media_type || '')) {
    return json({ error: 'invalid_image' }, 400, cors);
  }
  const context = String((body && body.context) || '').slice(0, 2000);
  let draft;
  try {
    draft = JSON.stringify(body.draft);
  } catch {
    draft = '';
  }
  if (!draft || draft === 'null' || draft.length > MAX_DRAFT_CHARS) return json({ error: 'invalid_draft' }, 400, cors);
  const lang = body.lang === 'en' ? 'en' : 'pt-PT';

  const round = row.reviews + 1;
  const final = round >= MAX_REVIEWS;
  const text = [
    'Idioma: ' + lang + '.',
    'Ano atual: ' + new Date().getUTCFullYear() + '.',
    'Ronda de revisão: ' + round + ' de ' + MAX_REVIEWS + '.',
    final
      ? 'Esta é a ronda final, depois de o investigador ter feito as pesquisas que pediste: não podes escolher "deepen". Se a evidência continua fraca, escolhe "insufficient".'
      : 'Podes escolher "deepen" se uma pesquisa dirigida puder resolver a dúvida.',
    '',
    'Contexto dado pelo utilizador:',
    context || '(sem contexto)',
    '',
    'Rascunho do investigador (JSON):',
    draft,
  ].join('\n');

  // Conta a revisão já, para impedir pedidos em paralelo. Se a API falhar
  // antes de responder, devolve-se a revisão ao contador.
  await env.DB.prepare('UPDATE analyses SET reviews = reviews + 1 WHERE id = ?').bind(analysisId).run();

  const model = env.REVIEW_MODEL || 'claude-opus-5-5';
  const payload = {
    model,
    max_tokens: 16000,
    stream: true,
    system: [{ type: 'text', text: REVIEW_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    output_config: {
      effort: env.REVIEW_EFFORT || 'high',
      format: { type: 'json_schema', schema: REVIEW_SCHEMA },
    },
    fallbacks: 'default',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } },
          { type: 'text', text },
        ],
      },
    ],
  };
  return await streamUpstream(env, ctx, cors, payload, analysisId, model, () =>
    env.DB.prepare('UPDATE analyses SET reviews = reviews - 1 WHERE id = ?').bind(analysisId).run(),
  );
}

// O cliente só controla as mensagens. Modelo, system prompt, ferramentas e
// limites são definidos aqui, para ninguém usar o proxy como Claude grátis.
function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 2) return null;
  if (messages[0].role !== 'user' || !Array.isArray(messages[0].content)) return null;
  const images = messages[0].content.filter((b) => b && b.type === 'image');
  const texts = messages[0].content.filter((b) => b && b.type === 'text');
  if (images.length !== 1 || texts.length !== 1 || messages[0].content.length !== 2) return null;
  if (String(texts[0].text || '').length > 2000) return null;
  const src = images[0].source || {};
  if (src.type !== 'base64' || !/^image\/(jpeg|png|webp)$/.test(src.media_type || '')) return null;
  if (messages.length === 2 && (messages[1].role !== 'assistant' || !Array.isArray(messages[1].content))) return null;
  return messages;
}

async function callAnthropic(env, payload) {
  const delays = [0, 1500, 4000];
  let res;
  for (const delay of delays) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    res = await fetch(env.ANTHROPIC_API_URL || API_URL_DEFAULT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
      },
      body: JSON.stringify(payload),
    });
    if (!RETRYABLE.has(res.status)) return res;
  }
  return res;
}

// Lê uma cópia do stream SSE só para extrair usage e stop_reason, e grava o
// custo estimado. Corre depois de a resposta já estar a ir para o cliente.
async function meter(stream, env, analysisId, requestedModel) {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };
  let model = requestedModel;
  let stopReason = null;
  let errorType = null;
  try {
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        // Só interessam 3 tipos de evento. Filtrar por texto antes do
        // JSON.parse poupa CPU (os resultados de pesquisa são grandes e o
        // plano grátis do Workers tem 10 ms de CPU por pedido).
        if (!/"type":"(message_start|message_delta|error)"/.test(chunk.slice(0, 200))) continue;
        const dataLine = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!dataLine) continue;
        let ev;
        try {
          ev = JSON.parse(dataLine.slice(5).trim());
        } catch {
          continue;
        }
        if (ev.type === 'message_start' && ev.message) {
          model = ev.message.model || model;
          const u = ev.message.usage || {};
          usage.input = u.input_tokens || 0;
          usage.cacheRead = u.cache_read_input_tokens || 0;
          usage.cacheWrite = u.cache_creation_input_tokens || 0;
        } else if (ev.type === 'message_delta') {
          const u = ev.usage || {};
          if (u.output_tokens != null) usage.output = u.output_tokens;
          if (u.input_tokens != null) usage.input = u.input_tokens;
          if (u.cache_read_input_tokens != null) usage.cacheRead = u.cache_read_input_tokens;
          if (u.cache_creation_input_tokens != null) usage.cacheWrite = u.cache_creation_input_tokens;
          if (u.server_tool_use && u.server_tool_use.web_search_requests != null)
            usage.searches = u.server_tool_use.web_search_requests;
          if (ev.delta && ev.delta.stop_reason) stopReason = ev.delta.stop_reason;
        } else if (ev.type === 'error') {
          errorType = (ev.error && ev.error.type) || 'stream_error';
        }
      }
    }
  } catch (e) {
    errorType = errorType || 'meter_read_error';
  }

  const p = PRICES[model] || FALLBACK_PRICE;
  const cost =
    (usage.input * p.input + usage.output * p.output + usage.cacheRead * p.cacheRead + usage.cacheWrite * p.cacheWrite) /
      1e6 +
    usage.searches * WEB_SEARCH_USD;

  const status = errorType ? 'stream_error' : stopReason === 'end_turn' ? 'completed' : stopReason || 'incomplete';
  await env.DB.prepare(
    `UPDATE analyses SET requests = requests + 1, model = ?, status = ?, stop_reason = ?,
       input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
       cache_read_tokens = cache_read_tokens + ?, cache_write_tokens = cache_write_tokens + ?,
       searches = searches + ?, cost_usd = cost_usd + ?
     WHERE id = ?`,
  )
    .bind(model, status, errorType || stopReason, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usage.searches, cost, analysisId)
    .run();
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
