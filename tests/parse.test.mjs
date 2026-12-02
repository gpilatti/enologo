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
  assert.equal(ficha.confidence, 'high');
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
  assert.equal(f.schema_version, 2);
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
