// Mock da Messages API (SSE) para testar Worker e frontend sem gastar tokens.
// Primeiro pedido: uma pesquisa e stop_reason "pause_turn".
// Pedido de continuação (2 mensagens): outra pesquisa e a ficha em JSON.
// Revisão (output_config.format): JSON do enólogo-chefe. MOCK_REVIEW escolhe
// a decisão (approve | revise | insufficient | fail) e MOCK_REVIEW_DELAY a demora em ms.
// A ficha traz sempre as quatro respostas; o Worker fica só com as pedidas.
// Uso: node tests/mock-anthropic.mjs [porta]
import http from 'node:http';

const port = Number(process.argv[2] || 9999);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ficha = {
  schema_version: 4,
  wine: { name: 'Número Primo Reserva', producer: 'Três Primos', region: 'Douro', country: 'Portugal', vintage: 2020, type: 'red', grapes: ['Touriga Nacional', 'Touriga Franca', 'Tinta Roriz'] },
  tier: 'premium',
  drinking_window: { start_year: 2024, peak_start_year: 2028, peak_end_year: 2031, end_year: 2035 },
  verdict: { short: 'Em janela com margem: vale a pena segurar até 2028-2030.', action: 'wait' },
  justification: 'Edição limitada do Cima Corgo, com estrutura para guarda.\n\nA colheita de 2020 foi quente e concentrada.\n\nGuarda em cave, deitada e sem luz: condições boas.',
  alerts: [{ title: 'Depósito', description: 'Pode ter algum sedimento a partir de 2028.', severity: 'info' }],
  serving: { temperature_celsius: 17, decant_minutes: 45, glass_type: 'Bordéus', food_pairings: ['Cabrito assado', 'Queijo da Serra'] },
  similar: [
    { name: 'Vallado Reserva', producer: 'Quinta do Vallado', reason: 'Mesmo lote do Cima Corgo', price_eur: 32 },
    { name: 'Crasto Vinhas Velhas', producer: 'Quinta do Crasto', reason: 'Estrutura e madeira próximas', price_eur: null },
  ],
  price: { min_eur: 28, max_eur: 36, note: 'Garrafeiras portuguesas, colheita 2020, 75 cl' },
  confidence: {
    window: { level: 'high', why: 'Produtor e colheita bem documentados.' },
    pairing: { level: 'high', why: 'Castas e estilo confirmados.' },
    similar: { level: 'medium', why: 'Comparação por estilo, não por prova.' },
    price: { level: 'medium', why: 'Só duas lojas com preço.' },
  },
  sources: [
    { title: 'Revista de Vinhos', url: 'https://www.revistadevinhos.pt/numero-primo', note: '17,5 valores; beber 2026-2035.' },
    { title: 'IVDP', url: 'https://www.ivdp.pt/colheita-2020', note: 'Colheita 2020 quente, vinhos concentrados.' },
  ],
};

const noCorr = { tier: null, drinking_window: null, verdict: null, add_alerts: [] };
const REVIEWS = {
  approve: { decision: 'approve', credibility: 'high', why: 'Duas críticas a esta colheita coincidem.', summary: 'Identificação e janela confirmadas pelas fontes.', issues: [], corrections: noCorr },
  revise: {
    decision: 'revise', credibility: 'medium', why: 'Colheita quente, com menos críticas publicadas.', summary: 'Encurtei o fim da janela: a colheita quente pede menos guarda.',
    issues: [{ field: 'window', problem: 'Fim da janela otimista para uma colheita quente.', severity: 'major' }],
    corrections: { ...noCorr, drinking_window: { start_year: 2024, peak_start_year: 2027, peak_end_year: 2030, end_year: 2033 } },
  },
  insufficient: { decision: 'insufficient', credibility: 'low', why: 'Sem fontes sobre esta colheita.', summary: 'Não encontrei base para confirmar a colheita.', issues: [], corrections: noCorr },
};

function send(res, ev) {
  res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
}

http
  .createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const payload = JSON.parse(body || '{}');
    const n = (payload.messages || []).length;
    const isReview = !!(payload.output_config && payload.output_config.format);
    const cont = n >= 2;
    console.log('[mock]', isReview ? 'review' : cont ? 'continuation' : 'first', 'model=', payload.model, 'stream=', payload.stream, 'key=', req.headers['x-api-key']);

    if (isReview) {
      const kind = process.env.MOCK_REVIEW || 'approve';
      if (kind === 'fail') {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'boom' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      send(res, { type: 'message_start', message: { id: 'msg_r', model: payload.model, usage: { input_tokens: 5000, cache_read_input_tokens: 0, cache_creation_input_tokens: 1500, output_tokens: 1 } } });
      send(res, { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
      await sleep(Number(process.env.MOCK_REVIEW_DELAY || 300));
      send(res, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } });
      send(res, { type: 'content_block_stop', index: 0 });
      const rtext = JSON.stringify(REVIEWS[kind]);
      send(res, { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
      for (let i = 0; i < rtext.length; i += 80) send(res, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: rtext.slice(i, i + 80) } });
      send(res, { type: 'content_block_stop', index: 1 });
      send(res, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2200 } });
      send(res, { type: 'message_stop' });
      res.end();
      return;
    }

    if (process.env.MOCK_FAIL === '529') {
      res.writeHead(529, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
      return;
    }

    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const delay = Number(process.env.MOCK_DELAY || 150);
    send(res, { type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 2500, cache_read_input_tokens: cont ? 1800 : 0, cache_creation_input_tokens: cont ? 0 : 1800, output_tokens: 1 } } });
    await sleep(delay);

    const q = cont ? 'Número Primo Reserva 2020 drinking window' : 'Número Primo Reserva Douro produtor';
    send(res, { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_' + (cont ? 2 : 1), name: 'web_search', input: {} } });
    const qj = JSON.stringify({ query: q });
    send(res, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: qj.slice(0, 10) } });
    send(res, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: qj.slice(10) } });
    send(res, { type: 'content_block_stop', index: 0 });
    await sleep(delay * 3);
    send(res, {
      type: 'content_block_start', index: 1,
      content_block: {
        type: 'web_search_tool_result', tool_use_id: 'srvtoolu_' + (cont ? 2 : 1),
        content: cont
          ? [{ type: 'web_search_result', url: 'https://www.ivdp.pt/colheita-2020', title: 'IVDP 2020', encrypted_content: 'x'.repeat(2000) }]
          : [{ type: 'web_search_result', url: 'https://www.revistadevinhos.pt/numero-primo', title: 'RV', encrypted_content: 'y'.repeat(2000) },
             { type: 'web_search_result', url: 'https://www.vivino.com/np', title: 'Vivino', encrypted_content: 'z'.repeat(2000) }],
      },
    });
    send(res, { type: 'content_block_stop', index: 1 });
    await sleep(delay * 3);

    if (!cont) {
      send(res, { type: 'message_delta', delta: { stop_reason: 'pause_turn' }, usage: { output_tokens: 120, server_tool_use: { web_search_requests: 1 } } });
      send(res, { type: 'message_stop' });
      res.end();
      return;
    }

    const text = (process.env.MOCK_FENCES ? 'Aqui vai:\n```json\n' : '') + JSON.stringify(ficha, null, 1) + (process.env.MOCK_FENCES ? '\n```' : '');
    send(res, { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < text.length; i += 60) {
      send(res, { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: text.slice(i, i + 60) } });
      await sleep(delay / 5);
    }
    send(res, { type: 'content_block_stop', index: 2 });
    send(res, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1400, server_tool_use: { web_search_requests: 1 } } });
    send(res, { type: 'message_stop' });
    res.end();
  })
  .listen(port, () => console.log('[mock] listening on', port));
