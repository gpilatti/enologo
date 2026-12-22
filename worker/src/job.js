// Uma análise = um Durable Object. O trabalho corre num alarme, sem depender
// da ligação do telemóvel: se o ecrã bloquear, a análise continua e o app vem
// buscar o resultado quando voltar.
//
// Estados: running -> answered (ficha pronta, revisão a decorrer) -> done
//          running -> failed
// Só há revisão quando o utilizador pergunta pela janela de consumo.
import { DurableObject } from 'cloudflare:workers';
import EnologoParse from '../../js/parse.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { REVIEW_SYSTEM_PROMPT, REVIEW_SCHEMA } from './review_prompt.js';
import { callClaude, meter } from './claude.js';

const KEEP_MS = 24 * 3600 * 1000; // resultado disponível 24 h, depois apaga-se tudo
const CHUNK = 1024 * 1024; // um valor guardado não pode passar de 2 MB
const MAX_RUNS = 2; // o alarme repete-se se o servidor reiniciar a meio
const SEARCHES = { window: 2, pairing: 0, similar: 1, price: 1 };

export function searchBudget(questions, cap) {
  const n = questions.reduce((sum, q) => sum + SEARCHES[q], 0);
  return Math.min(cap, Math.max(1, n));
}

export class AnalysisJob extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get('state')) || null;
    });
  }

  getState() {
    return this.state;
  }

  // Idempotente: repetir o pedido de uma análise em curso ou concluída devolve
  // o estado atual. Só uma análise falhada recomeça.
  async start(job) {
    if (this.state && this.state.status !== 'failed') return this.state;
    this.state = { status: 'running', stage: 'identify', queries: [], hosts: [], peek: null };
    const { image, ...rest } = job;
    const entries = { job: { ...rest, mediaType: image.media_type }, state: this.state, runs: 0 };
    for (let i = 0; i * CHUNK < image.data.length; i++) entries['img' + i] = image.data.slice(i * CHUNK, (i + 1) * CHUNK);
    await this.ctx.storage.put(entries);
    await this.ctx.storage.setAlarm(Date.now());
    return this.state;
  }

  async alarm() {
    if (!this.state || this.state.status === 'done' || this.state.status === 'failed') {
      this.state = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    const runs = ((await this.ctx.storage.get('runs')) || 0) + 1;
    await this.ctx.storage.put('runs', runs);
    try {
      if (runs > MAX_RUNS) throw Object.assign(new Error('internal'), { code: 'internal' });
      const job = await this.ctx.storage.get('job');
      const chunks = await this.ctx.storage.list({ prefix: 'img' });
      const image = {
        type: 'image',
        source: { type: 'base64', media_type: job.mediaType, data: [...chunks.values()].join('') },
      };
      if (this.state.status === 'running') await this.answer(job, image);
      if (this.state.status === 'answered') await this.review(job, image);
    } catch (e) {
      // Uma falha depois da resposta não deita fora uma ficha já entregue.
      if (this.state.ficha) await this.save({ status: 'done', ficha: EnologoParse.markUnreviewed(this.state.ficha), review_error: e.code || 'internal' });
      else await this.save({ status: 'failed', error: e.code || 'internal', detail: String(e.detail || e.message || '').slice(0, 300) });
    }
    // A foto e o contexto deixam de ser precisos assim que o trabalho acaba.
    const photo = await this.ctx.storage.list({ prefix: 'img' });
    await this.ctx.storage.delete([...photo.keys(), 'job']);
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }

  async save(patch) {
    this.state = { ...this.state, ...patch };
    await this.ctx.storage.put('state', this.state);
  }

  async answer(job, image) {
    const started = Date.now();
    const year = new Date().getUTCFullYear();
    const model = this.env.MODEL || 'claude-sonnet-5-5';
    const payload = {
      model,
      max_tokens: 16000,
      stream: true,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      // "direct": resultados entram logo no contexto, sem o modelo escrever e
      // correr código para os filtrar. Mais rápido, e sem contentor para gerir.
      tools: [{
        type: 'web_search_20260209', name: 'web_search', allowed_callers: ['direct'],
        user_location: { type: 'approximate', country: job.country }, // a ferramenta só aceita um país
        max_uses: searchBudget(job.questions, Number(this.env.MAX_SEARCHES) || 5),
      }],
      output_config: { effort: this.env.EFFORT || 'low' },
      fallbacks: 'default',
    };
    const user = {
      role: 'user',
      content: [
        image,
        { type: 'text', text: ['Perguntas: ' + job.questions.join(', ') + '.', 'Ano atual: ' + year + '.', 'Idioma: ' + job.lang + '.', 'Mercado: ' + (job.country === 'BR' ? 'Brasil' : 'Portugal') + '.', job.context].filter(Boolean).join('\n') },
      ],
    };
    const progress = {
      onSearch: (q) => { this.state.stage = 'search'; this.state.queries.push(q); },
      onSources: (urls) => {
        for (const u of urls) {
          const host = URL.canParse(u) ? new URL(u).hostname.replace(/^www\./, '') : '';
          if (host && !this.state.hosts.includes(host)) this.state.hosts.push(host);
        }
      },
      onText: (text) => {
        if (!text.includes('{')) return;
        this.state.stage = 'write';
        this.state.peek = EnologoParse.peekPartial(text);
      },
    };

    for (let attempt = 0; ; attempt++) {
      try {
        let blocks = [];
        let r;
        for (let i = 0; i < 3; i++) {
          const messages = blocks.length ? [user, { role: 'assistant', content: blocks }] : [user];
          r = await callClaude(this.env, { ...payload, messages }, progress, (u) => meter(this.env, job.id, u));
          blocks = blocks.concat(r.blocks);
          if (r.stopReason !== 'pause_turn') break;
        }
        if (r.stopReason === 'refusal') throw Object.assign(new Error('refusal'), { code: 'refusal' });
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text || '').join('');
        const raw = EnologoParse.extractJson(text);
        if (!raw) throw Object.assign(new Error('parse'), { code: 'parse', detail: text.slice(0, 200) });
        const { ficha, warnings } = EnologoParse.normalizeFicha(raw, year, job.questions);
        const reviewing = job.questions.includes('window');
        await this.save({
          status: reviewing ? 'answered' : 'done', ficha, warnings, model: r.model,
          searches: this.state.queries.length, answer_ms: Date.now() - started,
        });
        return;
      } catch (e) {
        if (attempt >= 1 || !['stream_error', 'overloaded', 'network'].includes(e.code)) throw e;
        this.state = { ...this.state, stage: 'identify', queries: [], hosts: [], peek: null };
      }
    }
  }

  async review(job, image) {
    const year = new Date().getUTCFullYear();
    const text = [
      'Idioma: ' + job.lang + '.', 'Ano atual: ' + year + '.', '',
      'Contexto dado pelo utilizador:', job.context || '(sem contexto)', '',
      'Rascunho do investigador (JSON):', JSON.stringify(this.state.ficha),
    ].join('\n');
    const r = await callClaude(this.env, {
      model: this.env.REVIEW_MODEL || 'claude-opus-5-5',
      max_tokens: 16000,
      stream: true,
      system: [{ type: 'text', text: REVIEW_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      output_config: { effort: this.env.REVIEW_EFFORT || 'high', format: { type: 'json_schema', schema: REVIEW_SCHEMA } },
      fallbacks: 'default',
      messages: [{ role: 'user', content: [image, { type: 'text', text }] }],
    }, {}, (u) => meter(this.env, job.id, u, true));
    const out = r.blocks.filter((b) => b.type === 'text').map((b) => b.text || '').join('');
    const review = r.stopReason === 'end_turn' ? EnologoParse.normalizeReview(EnologoParse.extractJson(out)) : null;
    if (!review) throw Object.assign(new Error('review_parse'), { code: 'review_parse' });
    await this.save({ status: 'done', ficha: EnologoParse.applyReview(this.state.ficha, review, year) });
  }
}
