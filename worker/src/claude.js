// Chamada à Messages API em streaming e registo do custo no D1.

const API_URL_DEFAULT = 'https://api.anthropic.com/v1/messages';
const TIMEOUT_MS = 120000;
const RETRYABLE = new Set([429, 500, 502, 503, 529]);

function fail(code, detail) {
  return Object.assign(new Error(code), { code, detail });
}

async function post(env, payload, signal) {
  let res;
  for (const delay of [0, 1500, 4000]) {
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
      signal,
    });
    if (!RETRYABLE.has(res.status)) return res;
  }
  return res;
}

// cb: onSearch(query), onSources(urls), onText(texto acumulado).
// onUsage recebe o consumo mesmo que a chamada falhe a meio: foi pago.
// Devolve { blocks, stopReason, model }; os blocos servem para continuar um pause_turn.
export async function callClaude(env, payload, cb, onUsage) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const out = { blocks: [], stopReason: null, model: payload.model };
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };
  let error = null;
  try {
    const res = await post(env, payload, signal);
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw fail(res.status === 529 || res.status === 429 ? 'overloaded' : 'upstream_' + res.status, detail);
    }
    const partial = {};
    let text = '';
    let buffer = '';
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const line = buffer.slice(0, idx).split('\n').find((l) => l.startsWith('data:'));
        buffer = buffer.slice(idx + 2);
        if (line) apply(JSON.parse(line.slice(5)));
      }
    }
    if (!out.stopReason) throw fail('stream_error', 'stream sem fim');

    function apply(ev) {
      if (ev.type === 'message_start') {
        out.model = ev.message.model || out.model;
        addUsage(usage, ev.message.usage);
      } else if (ev.type === 'content_block_start') {
        const b = (out.blocks[ev.index] = ev.content_block);
        if (b.type === 'server_tool_use') partial[ev.index] = '';
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content) && cb.onSources) cb.onSources(b.content.map((r) => r.url));
      } else if (ev.type === 'content_block_delta') {
        const b = out.blocks[ev.index];
        const d = ev.delta;
        if (d.type === 'text_delta') {
          b.text += d.text;
          text += d.text;
          if (cb.onText) cb.onText(text);
        } else if (d.type === 'input_json_delta') partial[ev.index] += d.partial_json;
        else if (d.type === 'citations_delta') (b.citations ||= []).push(d.citation);
        else if (d.type === 'thinking_delta') b.thinking += d.thinking;
        else if (d.type === 'signature_delta') b.signature = d.signature;
      } else if (ev.type === 'content_block_stop') {
        const b = out.blocks[ev.index];
        if (partial[ev.index]) b.input = JSON.parse(partial[ev.index]);
        if (b.type === 'server_tool_use' && b.input.query && cb.onSearch) cb.onSearch(b.input.query);
      } else if (ev.type === 'message_delta') {
        out.stopReason = ev.delta.stop_reason || out.stopReason;
        addUsage(usage, ev.usage);
      } else if (ev.type === 'error') {
        throw fail(ev.error.type === 'overloaded_error' ? 'overloaded' : 'stream_error', ev.error.message);
      }
    }
    return out;
  } catch (e) {
    error = e.code && typeof e.code === 'string' ? e : fail(signal.aborted ? 'timeout' : 'network', String(e.message));
    throw error;
  } finally {
    await onUsage({ usage, model: out.model, stopReason: error ? error.code : out.stopReason, failed: !!error });
  }
}

function addUsage(usage, u) {
  if (!u) return;
  if (u.input_tokens != null) usage.input = u.input_tokens;
  if (u.output_tokens != null) usage.output = u.output_tokens;
  if (u.cache_read_input_tokens != null) usage.cacheRead = u.cache_read_input_tokens;
  if (u.cache_creation_input_tokens != null) usage.cacheWrite = u.cache_creation_input_tokens;
  if (u.server_tool_use && u.server_tool_use.web_search_requests != null) usage.searches = u.server_tool_use.web_search_requests;
}

// Preços em USD por 1M tokens. Fonte: tabela de preços Anthropic (nov. 2026).
// Um modelo desconhecido usa o preço mais alto para não subestimar o custo.
const PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};
const FALLBACK_PRICE = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
const WEB_SEARCH_USD = 0.01; // 10 USD por 1000 pesquisas

export function costUsd(model, u) {
  const p = PRICES[model] || FALLBACK_PRICE;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6 + u.searches * WEB_SEARCH_USD;
}

export async function meter(env, analysisId, { usage: u, model, stopReason, failed }, isReview) {
  const status = failed ? 'upstream_error' : stopReason === 'end_turn' ? 'completed' : stopReason;
  await env.DB.prepare(
    `UPDATE analyses SET requests = requests + 1, reviews = reviews + ?, model = ?, status = ?, stop_reason = ?,
       input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
       cache_read_tokens = cache_read_tokens + ?, cache_write_tokens = cache_write_tokens + ?,
       searches = searches + ?, cost_usd = cost_usd + ?
     WHERE id = ?`,
  )
    .bind(isReview && !failed ? 1 : 0, model, status, stopReason, u.input, u.output, u.cacheRead, u.cacheWrite, u.searches, costUsd(model, u), analysisId)
    .run();
}
