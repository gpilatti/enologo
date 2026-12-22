// Extração e validação da ficha devolvida pelo modelo.
//
// O modelo é instruído a devolver só JSON, mas na prática pode aparecer:
// fences markdown, texto antes/depois, várias chaves {...} no texto, números
// como strings, enums em português, anos fora de ordem, campos em falta.
// Este módulo tolera tudo isso e devolve sempre uma ficha com o schema
// completo, ou lança um erro claro se não houver o mínimo para mostrar.
(function (root) {
  'use strict';

  var SCHEMA_VERSION = 4;

  // Devolve todos os objetos JSON de topo encontrados no texto, por ordem.
  // Faz matching de chavetas respeitando strings e escapes.
  function findJsonObjects(text) {
    var out = [];
    var depth = 0, start = -1, inStr = false, esc = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { if (depth > 0) inStr = true; continue; }
      if (ch === '{') { if (depth === 0) start = i; depth++; }
      else if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
      }
    }
    return out;
  }

  function tryParse(s) {
    try { return JSON.parse(s); } catch (e) {}
    // Reparações baratas: vírgulas finais e aspas tipográficas.
    try {
      var fixed = s.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"');
      return JSON.parse(fixed);
    } catch (e) {}
    return null;
  }

  function extractJson(text) {
    if (!text || typeof text !== 'string') return null;
    var cleaned = text.replace(/```(?:json)?/gi, '').trim();
    var direct = tryParse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
    var candidates = findJsonObjects(cleaned);
    // Preferir o maior objeto que tenha cara de ficha (wine ou drinking_window).
    var best = null, bestLen = -1;
    for (var i = 0; i < candidates.length; i++) {
      var obj = tryParse(candidates[i]);
      if (!obj || typeof obj !== 'object') continue;
      var looks = obj.wine || obj.drinking_window || obj.verdict;
      if (looks && candidates[i].length > bestLen) { best = obj; bestLen = candidates[i].length; }
    }
    return best;
  }

  // ---------- normalização ----------

  function str(v, fallback) {
    if (v == null) return fallback;
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return fallback;
  }

  function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string') {
      var m = v.replace(',', '.').match(/-?\d+(\.\d+)?/);
      if (m) return Number(m[0]);
    }
    return null;
  }

  function year(v) {
    var n = num(v);
    if (n == null) return null;
    n = Math.round(n);
    return n >= 1800 && n <= 2200 ? n : null;
  }

  function arr(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string' && v.trim()) return v.split(/[,;]\s*/);
    return [];
  }

  function pickEnum(v, map, fallback) {
    var k = str(v, '').toLowerCase().replace(/[\s-]+/g, '_');
    return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : fallback;
  }

  var TYPE_MAP = {
    red: 'red', tinto: 'red', white: 'white', branco: 'white', rose: 'rose', 'rosé': 'rose', rosado: 'rose',
    sparkling: 'sparkling', espumante: 'sparkling', champagne: 'sparkling', fortified: 'fortified',
    fortificado: 'fortified', generoso: 'fortified', sweet: 'sweet', doce: 'sweet', colheita_tardia: 'sweet',
  };
  var ACTION_MAP = {
    drink_now: 'drink_now', beber_agora: 'drink_now', drink_soon: 'drink_soon', em_janela: 'drink_soon',
    wait: 'wait', esperar: 'wait', guardar: 'wait', past_peak: 'past_peak', passou_do_pico: 'past_peak',
  };
  var CONF_MAP = { high: 'high', alta: 'high', medium: 'medium', media: 'medium', 'média': 'medium', low: 'low', baixa: 'low' };
  var TIER_MAP = {
    everyday: 'everyday', consumo_diario: 'everyday', premium: 'premium', long_aging: 'long_aging',
    guarda_longa: 'long_aging', long_ageing: 'long_aging',
  };

  function normalizeWindow(dw, vintage, nowYear) {
    dw = dw || {};
    var ys = [year(dw.start_year), year(dw.peak_start_year), year(dw.peak_end_year), year(dw.end_year)];
    var known = ys.filter(function (y) { return y != null; });
    if (known.length === 0) return null;
    // Preencher buracos com o que houver.
    var s = ys[0], ps = ys[1], pe = ys[2], e = ys[3];
    if (s == null) s = Math.min.apply(null, known);
    if (e == null) e = Math.max.apply(null, known);
    if (ps == null) ps = pe != null ? Math.min(pe, Math.max(s, pe - 2)) : s;
    if (pe == null) pe = Math.max(ps, Math.min(e, ps + 2));
    var sorted = [s, ps, pe, e].sort(function (a, b) { return a - b; });
    return { start_year: sorted[0], peak_start_year: sorted[1], peak_end_year: sorted[2], end_year: sorted[3] };
  }

  function actionFromWindow(dw, nowYear) {
    if (nowYear < dw.peak_start_year) return 'wait';
    if (nowYear > dw.end_year || nowYear > dw.peak_end_year + Math.max(1, Math.round((dw.end_year - dw.peak_end_year) / 2))) return 'past_peak';
    if (nowYear >= dw.peak_end_year - 1) return 'drink_now';
    return 'drink_soon';
  }

  function cleanUrl(u) {
    u = str(u, '');
    return /^https?:\/\/[^\s"<>]+$/i.test(u) ? u : '';
  }

  var QUESTIONS = ['window', 'pairing', 'similar', 'price'];

  // Fiabilidade por resposta: { window: { level, why }, ... }. Uma resposta sem
  // nível declarado fica "low": não se promete o que o modelo não afirmou.
  function normalizeConfidences(raw, questions) {
    var out = {};
    // Até ao schema v3 havia uma só confiança, sobre a janela.
    if (typeof raw.confidence === 'string' && !(raw.schema_version >= 4)) {
      if (questions.indexOf('window') >= 0) out.window = { level: pickEnum(raw.confidence, CONF_MAP, 'medium'), why: str(raw.confidence_notes, '') };
      return out;
    }
    var c = raw.confidences || raw.confidence || {};
    questions.forEach(function (q) {
      var x = c[q] || {};
      if (raw.confidences && !c[q]) return; // ficha antiga já convertida
      out[q] = { level: pickEnum(x.level, CONF_MAP, 'low'), why: str(x.why, '') };
    });
    return out;
  }

  function normalizePrice(p) {
    if (!p || typeof p !== 'object') return null;
    var a = num(p.min_eur), b = num(p.max_eur);
    if (a == null) a = b;
    if (b == null) b = a;
    if (a == null || a <= 0 || b <= 0) return null;
    return { min_eur: Math.min(a, b), max_eur: Math.max(a, b), note: str(p.note, '') };
  }

  // Devolve { ficha, warnings }. Lança Error se não houver o mínimo.
  // questions: o que o utilizador perguntou; só essas respostas ficam na ficha.
  // Fichas até ao schema v3 respondiam sempre a janela e harmonização.
  function normalizeFicha(raw, nowYear, questions) {
    nowYear = nowYear || new Date().getFullYear();
    var warnings = [];
    if (!raw || typeof raw !== 'object') throw new Error('ficha_missing');
    questions = questions || (raw.questions ? QUESTIONS.filter(function (q) { return raw.questions.indexOf(q) >= 0; }) : ['window', 'pairing']);
    var asked = function (q) { return questions.indexOf(q) >= 0; };
    var confidences = normalizeConfidences(raw, questions);

    var w = raw.wine || {};
    var wine = {
      name: str(w.name, '') || str(raw.name, ''),
      producer: str(w.producer, ''),
      region: str(w.region, ''),
      country: str(w.country, ''),
      vintage: year(w.vintage),
      type: pickEnum(w.type, TYPE_MAP, 'red'),
      grapes: arr(w.grapes).map(function (g) { return str(g, ''); }).filter(Boolean).slice(0, 12),
    };
    if (!wine.name) { wine.name = wine.producer || ''; warnings.push('wine.name'); }

    var dw = asked('window') ? normalizeWindow(raw.drinking_window, wine.vintage, nowYear) : null;
    if (!wine.name && !dw) throw new Error('ficha_incomplete');
    if (asked('window') && !dw) {
      confidences.window = { level: 'low', why: '' };
      warnings.push('drinking_window');
      var base = wine.vintage || nowYear;
      dw = { start_year: base + 1, peak_start_year: base + 2, peak_end_year: base + 4, end_year: base + 6 };
    }

    var v = raw.verdict || {};
    var action = pickEnum(v.action, ACTION_MAP, null);
    if (dw && !action) { action = actionFromWindow(dw, nowYear); warnings.push('verdict.action'); }

    var s = raw.serving || {};
    var temp = num(s.temperature_celsius);
    var decant = num(s.decant_minutes);

    var price = asked('price') ? normalizePrice(raw.price) : null;
    if (asked('price') && !price) confidences.price = { level: 'low', why: (confidences.price && confidences.price.why) || '' };

    var ficha = {
      schema_version: SCHEMA_VERSION,
      questions: questions,
      wine: wine,
      tier: pickEnum(raw.tier, TIER_MAP, null),
      drinking_window: dw,
      verdict: dw ? { short: str(v.short, '') || str(raw.verdict, '') || '', action: action } : null,
      justification: str(raw.justification, ''),
      alerts: arr(raw.alerts)
        .map(function (a) {
          if (typeof a === 'string') return { title: a, description: '', severity: 'info' };
          if (!a || typeof a !== 'object') return null;
          return {
            title: str(a.title, ''),
            description: str(a.description, ''),
            severity: str(a.severity, '').toLowerCase() === 'warning' ? 'warning' : 'info',
          };
        })
        .filter(function (a) { return a && (a.title || a.description); })
        .slice(0, 8),
      serving: !asked('pairing') ? null : {
        temperature_celsius: temp != null && temp > -5 && temp < 30 ? Math.round(temp) : null,
        decant_minutes: decant != null && decant >= 0 && decant < 600 ? Math.round(decant) : 0,
        glass_type: str(s.glass_type, ''),
        food_pairings: arr(s.food_pairings).map(function (p) { return str(p, ''); }).filter(Boolean).slice(0, 8),
      },
      similar: !asked('similar') ? null : arr(raw.similar).map(function (x) {
        if (!x || typeof x !== 'object' || !str(x.name, '')) return null;
        var eur = num(x.price_eur);
        return { name: str(x.name, ''), producer: str(x.producer, ''), reason: str(x.reason, ''), price_eur: eur > 0 ? eur : null };
      }).filter(Boolean).slice(0, 5),
      price: price,
      confidences: confidences,
      sources: arr(raw.sources)
        .map(function (x) {
          if (typeof x === 'string') return cleanUrl(x) ? { title: '', url: cleanUrl(x) } : null;
          if (!x || typeof x !== 'object') return null;
          var url = cleanUrl(x.url);
          return url ? { title: str(x.title, ''), url: url, note: str(x.note, '') } : null;
        })
        .filter(Boolean)
        .slice(0, 8),
      research_gaps: arr(raw.research_gaps).map(function (g) { return str(g, ''); }).filter(Boolean).slice(0, 6),
      review: normalizeReview(raw.review),
    };
    if (dw && !ficha.verdict.short) warnings.push('verdict.short');
    return { ficha: ficha, warnings: warnings };
  }

  // ---------- revisão do enólogo-chefe ----------

  var DECISIONS = { approve: 1, revise: 1, deepen: 1, insufficient: 1 }; // deepen: só em fichas da v2.1
  var FIELDS = { identification: 1, tier: 1, window: 1, verdict: 1, storage: 1, serving: 1, sources: 1, other: 1 };

  // Aceita tanto a resposta crua do revisor como uma revisão já guardada.
  // Devolve null se não houver revisão utilizável.
  function normalizeReview(r) {
    if (!r || typeof r !== 'object') return null;
    var decision = str(r.decision, '');
    if (!DECISIONS[decision]) return null;
    var c = r.corrections && typeof r.corrections === 'object' ? r.corrections : {};
    return {
      decision: decision,
      credibility: pickEnum(r.credibility, CONF_MAP, 'medium'),
      why: str(r.why, ''),
      summary: str(r.summary, ''),
      issues: arr(r.issues)
        .map(function (i) {
          if (!i || typeof i !== 'object') return null;
          var problem = str(i.problem, '');
          if (!problem) return null;
          return {
            field: FIELDS[str(i.field, '')] ? i.field : 'other',
            problem: problem,
            severity: str(i.severity, '') === 'major' ? 'major' : 'minor',
          };
        })
        .filter(Boolean)
        .slice(0, 8),
      corrections: {
        tier: c.tier ? pickEnum(c.tier, TIER_MAP, null) : null,
        drinking_window: c.drinking_window ? normalizeWindow(c.drinking_window) : null,
        verdict: c.verdict && typeof c.verdict === 'object'
          ? { short: str(c.verdict.short, ''), action: pickEnum(c.verdict.action, ACTION_MAP, null) }
          : null,
        add_alerts: arr(c.add_alerts).filter(function (a) { return a && typeof a === 'object' && (a.title || a.description); }).slice(0, 4),
      },
      status: r.status === 'unavailable' ? 'unavailable' : 'done',
    };
  }

  // Aplica a revisão à janela do investigador. A fiabilidade da janela passa a
  // ser a do revisor. Com "insufficient" fica marcada e baixa.
  function applyReview(ficha, review, nowYear) {
    nowYear = nowYear || new Date().getFullYear();
    var f = JSON.parse(JSON.stringify(ficha));
    var r = normalizeReview(review);
    if (!r) return f;
    var c = r.corrections;
    if (r.decision === 'revise' || r.decision === 'insufficient') {
      if (c.tier) f.tier = c.tier;
      if (c.drinking_window) {
        f.drinking_window = c.drinking_window;
        f.justification = ''; // explicava a janela antiga
      }
      if (c.verdict && c.verdict.short) f.verdict.short = c.verdict.short;
      if (c.verdict && c.verdict.action) f.verdict.action = c.verdict.action;
      else if (c.drinking_window) f.verdict.action = actionFromWindow(f.drinking_window, nowYear);
    }
    c.add_alerts.forEach(function (a) {
      f.alerts.push({
        title: str(a.title, ''),
        description: str(a.description, ''),
        severity: str(a.severity, '') === 'warning' ? 'warning' : 'info',
      });
    });
    f.alerts = f.alerts.slice(0, 10);
    f.confidences.window = { level: r.decision === 'insufficient' ? 'low' : r.credibility, why: r.why };
    // Vinho mal identificado: nenhuma das outras respostas é de fiar.
    var wrongWine = r.issues.some(function (i) { return i.field === 'identification' && i.severity === 'major'; });
    if (wrongWine) Object.keys(f.confidences).forEach(function (q) { f.confidences[q] = { level: 'low', why: r.why }; });
    f.review = r;
    return f;
  }

  // Revisão que não chegou a acontecer (erro de rede ou da API): a ficha
  // mostra-se, com a fiabilidade da janela no máximo média.
  function markUnreviewed(ficha) {
    var f = JSON.parse(JSON.stringify(ficha));
    if (f.confidences.window.level === 'high') f.confidences.window.level = 'medium';
    f.review = {
      decision: 'approve', credibility: f.confidences.window.level, why: '', summary: '', issues: [],
      corrections: { tier: null, drinking_window: null, verdict: null, add_alerts: [] },
      status: 'unavailable',
    };
    return f;
  }

  // Migra fichas guardadas por versões antigas (v1, sem versão, até v3).
  function upgradeFicha(f, createdYear) {
    if (f && f.schema_version === SCHEMA_VERSION) return f;
    try { return normalizeFicha(f, createdYear).ficha; } catch (e) { return f; }
  }

  // Extrai campos parciais do JSON ainda incompleto, para mostrar durante o
  // streaming (ex.: nome do vinho antes de a ficha estar completa).
  function peekPartial(text) {
    var out = {};
    var grab = function (key) {
      var m = text.match(new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"'));
      if (!m) return null;
      try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1]; }
    };
    out.name = grab('name');
    out.producer = grab('producer');
    var vm = text.match(/"vintage"\s*:\s*(\d{4})/);
    out.vintage = vm ? Number(vm[1]) : null;
    out.verdict = grab('short');
    return out;
  }

  var api = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    extractJson: extractJson,
    findJsonObjects: findJsonObjects,
    normalizeFicha: normalizeFicha,
    normalizeReview: normalizeReview,
    applyReview: applyReview,
    markUnreviewed: markUnreviewed,
    upgradeFicha: upgradeFicha,
    actionFromWindow: actionFromWindow,
    peekPartial: peekPartial,
  };
  root.EnologoParse = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
