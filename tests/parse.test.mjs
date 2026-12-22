// Testes do parser da ficha. Correr com: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../js/parse.js');

const good = {
  schema_version: 2,
  wine: { name: 'Cartuxa Évora Tinto', producer: 'Fundação Eugénio de Almeida', region: 'Alentejo', country: 'Portugal', vintage: 2021, type: 'red', grapes: ['Aragonez', 'Trincadeira'] },
  tier: 'premium',
  drinking_window: { start_year: 2024, peak_start_year: 2026, peak_end_year: 2029, end_year: 2032 },
  verdict: { short: 'Em janela, beber nos próximos 3 a 5 anos.', action: 'drink_soon' },
  justification: 'P1\n\nP2',
  alerts: [{ title: 'Sedimento', description: 'Pouco provável', severity: 'info' }],
  serving: { temperature_celsius: 16, decant_minutes: 30, glass_type: 'Bordéus', food_pairings: ['Borrego'] },
  confidence: 'high',
  confidence_notes: 'ok',
  sources: [{ title: 'Revista de Vinhos', url: 'https://www.revistadevinhos.pt/x' }],
};

test('JSON limpo', () => {
  const raw = P.extractJson(JSON.stringify(good));
  const { ficha, warnings } = P.normalizeFicha(raw, 2026);
  assert.equal(ficha.wine.name, 'Cartuxa Évora Tinto');
  assert.equal(ficha.tier, 'premium');
  assert.deepEqual(warnings, []);
});

test('fences markdown e texto antes/depois', () => {
  const text = 'Aqui está a ficha:\n```json\n' + JSON.stringify(good, null, 2) + '\n```\nEspero que ajude {isto não é json}.';
  const raw = P.extractJson(text);
  assert.equal(raw.wine.vintage, 2021);
});

test('escolhe o objeto que parece ficha entre vários', () => {
  const text = 'Pesquisa {"query":"x"} e depois ' + JSON.stringify(good) + ' fim {"a":1}';
  assert.equal(P.extractJson(text).wine.producer, 'Fundação Eugénio de Almeida');
});

test('chavetas dentro de strings não confundem', () => {
  const g = structuredClone(good);
  g.justification = 'Notas {fruta} e "aspas" \\ escape }';
  const raw = P.extractJson('xx ' + JSON.stringify(g) + ' yy');
  assert.equal(raw.justification, g.justification);
});

test('vírgula final é reparada', () => {
  const s = JSON.stringify(good).replace(/}$/, ',}');
  assert.ok(P.extractJson(s));
});

test('números como string, enums em PT, anos fora de ordem', () => {
  const raw = structuredClone(good);
  raw.wine.vintage = '2019';
  raw.wine.type = 'Tinto';
  raw.confidence = 'Alta';
  raw.verdict.action = 'beber agora';
  raw.drinking_window = { start_year: '2033', peak_start_year: 2026, peak_end_year: '2030', end_year: 2023 };
  raw.serving.temperature_celsius = '16-18 °C';
  const { ficha } = P.normalizeFicha(raw, 2026);
  assert.equal(ficha.wine.vintage, 2019);
  assert.equal(ficha.wine.type, 'red');
  assert.equal(ficha.confidences.window.level, 'high');
  assert.equal(ficha.verdict.action, 'drink_now');
  assert.deepEqual(ficha.drinking_window, { start_year: 2023, peak_start_year: 2026, peak_end_year: 2030, end_year: 2033 });
  assert.equal(ficha.serving.temperature_celsius, 16);
});

test('campos em falta e null em obrigatórios', () => {
  const raw = { wine: { name: 'X', vintage: null }, drinking_window: { start_year: 2024, end_year: 2030 }, verdict: null, serving: null, alerts: null };
  const { ficha, warnings } = P.normalizeFicha(raw, 2026);
  assert.equal(ficha.wine.vintage, null);
  assert.ok(ficha.drinking_window.peak_start_year >= 2024);
  assert.ok(ficha.drinking_window.peak_end_year <= 2030);
  assert.ok(['wait', 'drink_soon', 'drink_now', 'past_peak'].includes(ficha.verdict.action));
  assert.ok(warnings.includes('verdict.action'));
  assert.deepEqual(ficha.alerts, []);
  assert.equal(ficha.serving.decant_minutes, 0);
});

test('janela em falta: estima a partir da colheita e avisa', () => {
  const { ficha, warnings } = P.normalizeFicha({ wine: { name: 'Y', vintage: 2020 } }, 2026);
  assert.ok(warnings.includes('drinking_window'));
  assert.equal(ficha.drinking_window.start_year, 2021);
});

test('sem nome nem janela: erro', () => {
  assert.throws(() => P.normalizeFicha({ foo: 1 }, 2026));
  assert.throws(() => P.normalizeFicha(null, 2026));
});

test('campos extra são ignorados e URLs inválidas removidas', () => {
  const raw = structuredClone(good);
  raw.extra = 'x';
  raw.sources = [{ url: 'javascript:alert(1)' }, 'https://ok.pt/a', { title: 't', url: 'https://jancisrobinson.com/x' }];
  const { ficha } = P.normalizeFicha(raw, 2026);
  assert.equal(ficha.extra, undefined);
  assert.equal(ficha.sources.length, 2);
});

test('sem JSON nenhum devolve null', () => {
  assert.equal(P.extractJson('Não consegui identificar o vinho.'), null);
  assert.equal(P.extractJson(''), null);
});

test('upgrade de ficha V1 (PT, sem schema_version)', () => {
  const v1 = structuredClone(good);
  delete v1.schema_version;
  delete v1.tier;
  delete v1.sources;
  v1.wine.type = 'branco';
  const f = P.upgradeFicha(v1, 2025);
  assert.equal(f.schema_version, 4);
  assert.deepEqual(f.questions, ['window', 'pairing']);
  assert.equal(f.confidences.pairing, undefined); // nunca foi avaliada: não se inventa
  assert.equal(f.wine.type, 'white');
  assert.deepEqual(f.sources, []);
});

test('actionFromWindow', () => {
  const dw = { start_year: 2024, peak_start_year: 2026, peak_end_year: 2030, end_year: 2034 };
  assert.equal(P.actionFromWindow(dw, 2025), 'wait');
  assert.equal(P.actionFromWindow(dw, 2027), 'drink_soon');
  assert.equal(P.actionFromWindow(dw, 2030), 'drink_now');
  assert.equal(P.actionFromWindow(dw, 2035), 'past_peak');
});

test('peekPartial lê campos de JSON incompleto', () => {
  const p = P.peekPartial('{"schema_version":2,"wine":{"name":"Número Primo Reserva","producer":"Três Primos","region":"Douro","country":"Portugal","vintage":2020,"ty');
  assert.equal(p.name, 'Número Primo Reserva');
  assert.equal(p.vintage, 2020);
  assert.equal(p.verdict, null);
});

// ---------- revisão do enólogo-chefe ----------

const baseFicha = () => P.normalizeFicha(good, 2026).ficha;
const noCorr = { tier: null, drinking_window: null, verdict: null, add_alerts: [] };

test('approve: credibilidade do revisor substitui a do investigador', () => {
  const f = P.applyReview(baseFicha(), { decision: 'approve', credibility: 'high', summary: 'Confirmo.', issues: [], corrections: noCorr }, 2026);
  assert.equal(f.confidences.window.level, 'high');
  assert.equal(f.review.decision, 'approve');
  assert.deepEqual(f.drinking_window, baseFicha().drinking_window);
});

test('revise: aplica janela corrigida e recalcula a ação se não vier', () => {
  const r = {
    decision: 'revise', credibility: 'medium', summary: 'Janela longa demais.', issues: [{ field: 'window', problem: 'Longa demais', severity: 'major' }],
    corrections: { tier: 'everyday', drinking_window: { start_year: 2023, peak_start_year: 2024, peak_end_year: 2025, end_year: 2027 }, verdict: null, add_alerts: [] },
  };
  const f = P.applyReview(baseFicha(), r, 2026);
  assert.equal(f.tier, 'everyday');
  assert.equal(f.drinking_window.end_year, 2027);
  assert.equal(f.verdict.action, 'drink_now');
  assert.equal(f.review.issues[0].severity, 'major');
});

test('approve ignora correções enviadas por engano', () => {
  const r = { decision: 'approve', credibility: 'high', summary: '', issues: [], corrections: { ...noCorr, tier: 'everyday' } };
  assert.equal(P.applyReview(baseFicha(), r, 2026).tier, baseFicha().tier);
});

test('insufficient força confiança baixa', () => {
  const r = { decision: 'insufficient', credibility: 'medium', summary: 'Não há fontes.', issues: [], corrections: noCorr };
  const f = P.applyReview(baseFicha(), r, 2026);
  assert.equal(f.confidences.window.level, 'low');
  assert.equal(f.review.decision, 'insufficient');
});

test('revisão inválida não altera a ficha', () => {
  const f = P.applyReview(baseFicha(), { decision: 'talvez' }, 2026);
  assert.equal(f.review, null);
});

test('sem revisão (falha técnica): confiança no máximo média', () => {
  assert.equal(baseFicha().confidences.window.level, 'high');
  const f = P.markUnreviewed(baseFicha());
  assert.equal(f.confidences.window.level, 'medium');
  assert.equal(f.review.status, 'unavailable');
});

test('revisão sobrevive a um upgrade da ficha guardada', () => {
  const r = { decision: 'approve', credibility: 'high', summary: 'Ok', issues: [], corrections: noCorr };
  const f = P.applyReview(baseFicha(), r, 2026);
  const again = P.normalizeFicha(f, 2026).ficha;
  assert.equal(again.review.credibility, 'high');
  assert.equal(again.sources.length, f.sources.length);
});

// ---------- perguntas (schema v4) ----------

const v4 = {
  ...good, schema_version: 4, confidence_notes: undefined,
  similar: [{ name: 'Outro Tinto', producer: 'Casa B', reason: 'mesma casta', price_eur: '14,50' }, { producer: 'sem nome' }],
  price: { min_eur: 18, max_eur: 12, note: '75 cl' },
  confidence: { window: { level: 'high', why: 'w' }, pairing: { level: 'medium', why: 'p' }, similar: { level: 'medium', why: 's' }, price: { level: 'high', why: 'e' } },
};

test('só ficam as respostas às perguntas feitas, mesmo que o modelo mande mais', () => {
  const { ficha, warnings } = P.normalizeFicha(v4, 2026, ['price']);
  assert.deepEqual([ficha.drinking_window, ficha.verdict, ficha.serving, ficha.similar], [null, null, null, null]);
  assert.deepEqual(ficha.price, { min_eur: 12, max_eur: 18, note: '75 cl' });
  assert.deepEqual(ficha.confidences, { price: { level: 'high', why: 'e' } });
  assert.deepEqual(warnings, []);
});

test('preço não encontrado: null e fiabilidade baixa', () => {
  const { ficha } = P.normalizeFicha({ ...v4, price: null }, 2026, ['price']);
  assert.equal(ficha.price, null);
  assert.equal(ficha.confidences.price.level, 'low');
});

test('resposta sem fiabilidade declarada fica baixa', () => {
  const { ficha } = P.normalizeFicha({ ...v4, confidence: 'high' }, 2026, ['window', 'similar']);
  assert.equal(ficha.confidences.similar.level, 'low');
  assert.deepEqual(ficha.similar, [{ name: 'Outro Tinto', producer: 'Casa B', reason: 'mesma casta', price_eur: 14.5 }]);
});

test('ficha v4 guardada volta a normalizar sem perdas', () => {
  const { ficha } = P.normalizeFicha(v4, 2026, ['window', 'pairing', 'similar', 'price']);
  assert.deepEqual(P.normalizeFicha(ficha, 2026).ficha, ficha);
});

test('a revisão só mexe na janela, exceto se o vinho estiver mal identificado', () => {
  const all = P.normalizeFicha(v4, 2026, ['window', 'price']).ficha;
  const r = { decision: 'revise', credibility: 'medium', why: 'porque sim', issues: [], corrections: { ...noCorr, drinking_window: { start_year: 2024, peak_start_year: 2025, peak_end_year: 2026, end_year: 2028 } } };
  const f = P.applyReview(all, r, 2026);
  assert.deepEqual(f.confidences, { window: { level: 'medium', why: 'porque sim' }, price: { level: 'high', why: 'e' } });
  assert.equal(f.justification, '');
  const wrong = P.applyReview(all, { ...r, decision: 'insufficient', issues: [{ field: 'identification', problem: 'outro vinho', severity: 'major' }] }, 2026);
  assert.equal(wrong.confidences.price.level, 'low');
});
