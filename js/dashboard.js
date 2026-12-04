// Dashboard do piloto: lê /admin/stats do Worker e desenha tudo em HTML/SVG
// simples. O token de administração fica só no localStorage deste browser.
(function () {
  'use strict';

  var CFG = window.ENOLOGO_CONFIG;
  var TOKEN_KEY = 'enologo_admin_token';
  var DAYS_KEY = 'enologo_admin_days';
  var REAL_KEY = 'enologo_admin_real';
  var EXCL_KEY = 'enologo_admin_exclude';
  var $ = function (id) { return document.getElementById(id); };

  var LABELS = {
    decision: { approve: 'Aprovada', revise: 'Corrigida', deepen: 'Aprofundada', insufficient: 'Informação insuficiente', review_failed: 'Revisão falhou', no_review: 'Sem revisão (v < 2.1)' },
    confidence: { high: 'Alta', medium: 'Média', low: 'Baixa' },
    held: { days: 'Dias', lt6m: '< 6 meses', '6to12m': '6-12 meses', '1to3y': '1-3 anos', gt3y: '+3 anos', none: 'Sem resposta' },
    platform: { ios: 'iPhone', android: 'Android', inapp: 'Browser do WhatsApp', desktop: 'Computador', installed: 'App instalado' },
    stage: { identify: 'Ler o rótulo', search: 'Pesquisa', write: 'Rascunho', review: 'Revisão' },
    tier: { everyday: 'Diário', premium: 'Premium', long_aging: 'Guarda' },
    action: { drink_now: 'Beber já', drink_soon: 'Beber em breve', wait: 'Esperar', past_peak: 'Passou o pico' },
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(n) { return (Number(n) || 0).toLocaleString('pt-PT'); }
  function pct(a, b) { return b ? Math.round((100 * a) / b) + '%' : '–'; }
  function label(group, key) { return (LABELS[group] && LABELS[group][key]) || key || '?'; }
  function when(ts) {
    if (!ts) return '';
    var d = new Date(ts.indexOf('T') > 0 ? ts : ts.replace(' ', 'T') + 'Z');
    return d.toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function real() { try { return localStorage.getItem(REAL_KEY) !== '0'; } catch (e) { return true; } }
  function excluded() { try { return localStorage.getItem(EXCL_KEY) || ''; } catch (e) { return ''; } }
  function days() { try { var v = localStorage.getItem(DAYS_KEY); return v == null ? 0 : Number(v); } catch (e) { return 0; } }

  // ---------- dados ----------

  function load() {
    $('updated').textContent = 'A carregar…';
    var qs = '?days=' + days() + '&real=' + (real() ? 1 : 0) + '&exclude=' + encodeURIComponent(excluded());
    return fetch(CFG.API_BASE + '/admin/stats' + qs, { headers: { 'x-admin-token': token() }, cache: 'no-store' })
      .then(function (r) {
        if (r.status === 403) throw new Error('forbidden');
        if (r.status === 503) throw new Error('admin_disabled');
        if (!r.ok) throw new Error('http_' + r.status);
        return r.json();
      })
      .then(render)
      .catch(function (e) {
        if (e.message === 'forbidden' || e.message === 'admin_disabled') {
          showLogin(e.message === 'forbidden' ? 'Token inválido.' : 'O dashboard ainda não está ativo no Worker (falta o secret ADMIN_TOKEN).');
        } else {
          $('updated').textContent = 'Erro ao carregar (' + e.message + '). Tenta atualizar.';
        }
      });
  }

  // ---------- componentes ----------

  function kpi(k, v, n) {
    return '<div class="card kpi"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div>' + (n ? '<div class="n">' + esc(n) + '</div>' : '') + '</div>';
  }

  function hbars(el, rows, group, keyField) {
    var max = rows.reduce(function (m, r) { return Math.max(m, r.n != null ? r.n : r.devices); }, 0);
    if (!rows.length) { $(el).innerHTML = '<div class="empty">Sem dados no período.</div>'; return; }
    $(el).innerHTML = rows.map(function (r) {
      var v = r.n != null ? r.n : r.devices;
      var w = max ? Math.max(2, (100 * v) / max) : 0;
      return '<div class="hb" title="' + esc(label(group, r[keyField])) + ': ' + num(v) + '"><span>' + esc(label(group, r[keyField])) + '</span>' +
        '<span class="bar"><i style="width:' + w.toFixed(1) + '%"></i></span><span class="num">' + num(v) + '</span></div>';
    }).join('');
  }

  function table(el, cols, rows, empty) {
    if (!rows.length) { $(el).innerHTML = '<div class="empty">' + esc(empty || 'Sem dados no período.') + '</div>'; return; }
    var h = '<table><thead><tr>' + cols.map(function (c) { return '<th' + (c.r ? ' class="r"' : '') + '>' + esc(c.t) + '</th>'; }).join('') + '</tr></thead><tbody>';
    h += rows.map(function (row) {
      return '<tr>' + cols.map(function (c) { return '<td' + (c.r ? ' class="r"' : '') + '>' + c.f(row) + '</td>'; }).join('') + '</tr>';
    }).join('');
    $(el).innerHTML = h + '</tbody></table>';
  }

  function pill(cls, text) { return text ? '<span class="pill ' + esc(cls) + '">' + esc(text) + '</span>' : ''; }

  // ---------- secções ----------

  function renderFunnel(f) {
    var steps = [
      ['Abriu o app', f.opened],
      ['Concluiu o onboarding', f.onboarded],
      ['Chegou ao ecrã da foto', f.photo_screen],
      ['Tirou ou escolheu a foto', f.photo_added],
      ['Pediu a análise', f.started],
      ['Recebeu a ficha', f.succeeded],
      ['Deu feedback 👍/👎', f.feedback],
    ];
    var top = steps[0][1] || 0;
    var dropLabels = {
      1: 'não concluíram o onboarding',
      2: 'concluíram o onboarding mas não chegaram ao ecrã da foto',
      3: 'chegaram ao ecrã da foto mas não tiraram foto',
      4: 'tiraram foto mas não pediram a análise',
      5: 'pediram a análise mas nunca receberam uma ficha',
      6: 'receberam a ficha mas não deram feedback',
    };
    var html = steps.map(function (s, i) {
      var v = s[1] || 0;
      var prev = i ? steps[i - 1][1] || 0 : 0;
      var w = top ? Math.max(v ? 1.5 : 0, Math.min(100, (100 * v) / top)) : 0;
      // Dados antigos não têm todas as etapas: uma etapa maior do que a anterior
      // não é uma conversão real, por isso não mostramos a percentagem.
      var vsPrev = i ? (v <= prev ? ' · ' + pct(v, prev) + ' da anterior' : '') : '';
      var drop = dropLabels[i] && prev > v ? '<div class="drop">' + num(prev - v) + ' ' + dropLabels[i] + '</div>' : '';
      return '<div class="step" title="' + esc(s[0]) + ': ' + num(v) + ' dispositivos (' + pct(v, top) + ' de quem abriu)">' +
        '<span class="lbl">' + esc(s[0]) + '</span><span class="bar"><i style="width:' + w.toFixed(1) + '%"></i></span>' +
        '<span class="num">' + num(v) + '<small>' + pct(v, top) + vsPrev + '</small></span>' + drop + '</div>';
    }).join('');
    html += '<p class="note" style="margin:10px 0 0">Fizeram mais de uma análise: <b>' + num(f.repeat_users) + '</b> dispositivos. Voltaram a abrir uma ficha na adega: <b>' + num(f.viewed) + '</b>.</p>';
    $('funnel').innerHTML = html;
  }

  function renderInstall(ins, variants) {
    var rows = [
      { k: 'Viram o ecrã de instalação', n: ins.shown },
      { k: 'Instalaram', n: ins.installed },
      { k: 'Aceitaram o pedido (Android)', n: ins.prompt_accepted },
      { k: 'Recusaram o pedido (Android)', n: ins.prompt_dismissed },
      { k: 'Continuaram no browser', n: ins.skipped },
    ];
    hbars('install', rows.map(function (r) { return { key: r.k, n: r.n || 0 }; }), null, 'key');
    if (variants.length) {
      $('install').innerHTML += '<p class="note" style="margin:10px 0 0">Ecrã visto por variante: ' +
        variants.map(function (v) { return esc(label('platform', v.variant)) + ' ' + num(v.devices); }).join(' · ') + '</p>';
    }
  }

  function renderCost(d) {
    var c = d.cost[0] || {};
    var m = d.cost_month[0] || {};
    var monthEur = (m.usd || 0) * d.usd_to_eur;
    var share = d.budget_eur ? Math.min(100, (100 * monthEur) / d.budget_eur) : 0;
    $('cost').innerHTML =
      '<div class="kpi"><div class="k">Este mês</div><div class="v">' + monthEur.toFixed(2).replace('.', ',') + ' €</div>' +
      '<div class="n">' + num(m.analyses) + ' análises · teto de ' + num(d.budget_eur) + ' €</div></div>' +
      '<div class="budget' + (share > 80 ? ' warn' : '') + '" title="' + share.toFixed(0) + '% do teto mensal"><i style="width:' + share.toFixed(1) + '%"></i></div>' +
      '<p class="note">' + share.toFixed(0) + '% do teto mensal usado.</p>' +
      '<table><tbody>' +
      '<tr><td>Análises no período</td><td class="r">' + num(c.analyses) + '</td></tr>' +
      '<tr><td>Custo no período</td><td class="r">' + ((c.usd || 0) * d.usd_to_eur).toFixed(2).replace('.', ',') + ' €</td></tr>' +
      '<tr><td>Custo médio por análise</td><td class="r">' + ((c.avg_usd || 0) * d.usd_to_eur).toFixed(3).replace('.', ',') + ' €</td></tr>' +
      '<tr><td>Análise mais cara</td><td class="r">' + ((c.max_usd || 0) * d.usd_to_eur).toFixed(3).replace('.', ',') + ' €</td></tr>' +
      '<tr><td>Revistas / aprofundadas</td><td class="r">' + num(c.reviewed) + ' / ' + num(c.deepened) + '</td></tr>' +
      '<tr><td>Pesquisas web</td><td class="r">' + num(c.searches) + '</td></tr>' +
      '</tbody></table>';
  }

  function renderDaily(d) {
    var rows = d.daily;
    var costByDay = {};
    d.cost_daily.forEach(function (c) { costByDay[c.day] = c.usd * d.usd_to_eur; });
    var el = $('daily');
    if (!rows.length) { el.innerHTML = '<div class="empty">Sem dados no período.</div>'; return; }
    var W = 1000, H = 180, padB = 1, padT = 18, axis = '';
    var max = Math.max(1, rows.reduce(function (m, r) { return Math.max(m, r.succeeded || 0); }, 0));
    var slot = W / rows.length;
    var bw = Math.max(2, Math.min(36, slot - 4));
    var scale = (H - padB - padT) / max;
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Análises concluídas por dia">';
    [0.5, 1].forEach(function (f) {
      var y = H - padB - f * max * scale;
      svg += '<line x1="0" x2="' + W + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="#26262B" stroke-width="1"/>';
    });
    svg += '<line x1="0" x2="' + W + '" y1="' + (H - padB) + '" y2="' + (H - padB) + '" stroke="#2E2E33" stroke-width="1"/>';
    var every = Math.ceil(rows.length / (el.clientWidth < 560 ? 5 : 10));
    rows.forEach(function (r, i) {
      var x = i * slot + (slot - bw) / 2;
      var h = (r.succeeded || 0) * scale;
      var y = H - padB - h;
      if (h > 0) {
        var rad = Math.min(4, bw / 2, h);
        svg += '<path d="M' + x.toFixed(1) + ',' + (H - padB) + ' V' + (y + rad).toFixed(1) + ' Q' + x.toFixed(1) + ',' + y.toFixed(1) + ' ' + (x + rad).toFixed(1) + ',' + y.toFixed(1) +
          ' H' + (x + bw - rad).toFixed(1) + ' Q' + (x + bw).toFixed(1) + ',' + y.toFixed(1) + ' ' + (x + bw).toFixed(1) + ',' + (y + rad).toFixed(1) + ' V' + (H - padB) + ' Z" fill="#D4A857"/>';
      }
      svg += '<rect class="hit" data-i="' + i + '" x="' + (i * slot).toFixed(1) + '" y="0" width="' + slot.toFixed(1) + '" height="' + H + '" fill="transparent"/>';
      // Rótulos em HTML: dentro do SVG esticado (preserveAspectRatio none) ficavam deformados no telemóvel.
      if (i % every === 0) axis += '<span style="left:' + ((i + 0.5) * 100 / rows.length).toFixed(2) + '%">' + esc(r.day.slice(8, 10) + '/' + r.day.slice(5, 7)) + '</span>';
    });
    svg += '</svg>';
    el.innerHTML = '<span class="ymax">' + max + '</span>' + svg + '<div class="axis">' + axis + '</div><div class="tip" hidden></div>';
    var tip = el.querySelector('.tip');
    function show(evt) {
      var t = evt.target;
      if (!t.classList || !t.classList.contains('hit')) { tip.hidden = true; return; }
      var r = rows[Number(t.getAttribute('data-i'))];
      var box = el.getBoundingClientRect();
      var rb = t.getBoundingClientRect();
      var c = costByDay[r.day];
      tip.innerHTML = '<b>' + esc(r.day.split('-').reverse().join('/')) + '</b>' +
        num(r.succeeded) + ' concluídas · ' + num(r.started) + ' iniciadas<br>' +
        num(r.failed) + ' falhadas · ' + num(r.client_errors) + ' erros no telemóvel<br>' +
        num(r.active) + ' dispositivos ativos' + (c != null ? ' · ' + c.toFixed(2).replace('.', ',') + ' €' : '');
      tip.style.left = Math.min(box.width - 110, Math.max(110, rb.left - box.left + rb.width / 2)) + 'px';
      tip.hidden = false;
    }
    el.addEventListener('mousemove', show);
    el.addEventListener('touchstart', show, { passive: true });
    el.addEventListener('mouseleave', function () { tip.hidden = true; });
  }

  function render(d) {
    var k = d.kpis[0] || {};
    var f = d.funnel[0] || {};
    $('kpis').innerHTML =
      kpi('Dispositivos', num(k.devices), num(k.installed) + ' com o app instalado') +
      kpi('Fizeram análises', num(k.analysts), pct(k.analysts, k.devices) + ' dos dispositivos') +
      kpi('Fichas geradas', num(k.succeeded), num(k.started) + ' pedidas · ' + num(k.cancelled) + ' canceladas') +
      kpi('Taxa de sucesso', pct(k.succeeded, k.started), num(k.failed) + ' falhadas') +
      kpi('Vinhos diferentes', num(k.wines), 'tempo médio ' + (k.latency_s != null ? String(k.latency_s).replace('.', ',') + ' s' : '–')) +
      kpi('Feedback positivo', pct(k.thumbs_up, (k.thumbs_up || 0) + (k.thumbs_down || 0)), num(k.thumbs_up) + ' 👍 · ' + num(k.thumbs_down) + ' 👎 · ' + num(k.client_errors) + ' erros no telemóvel');
    renderFunnel(f);
    renderInstall(d.install[0] || {}, d.install_by_variant);
    renderCost(d);
    renderDaily(d);
    hbars('review', d.review, 'decision', 'decision');
    hbars('confidence', d.confidence, 'confidence', 'confidence');
    hbars('held', d.held, 'held', 'held');
    hbars('platforms', d.platforms, 'platform', 'platform');
    hbars('versions', d.versions.map(function (v) { return { version: 'v' + v.version, devices: v.devices }; }), null, 'version');
    table('errors', [
      { t: 'Tipo', f: function (r) { return esc(r.type) + (r.name === 'client_error' ? ' <span class="pill">telemóvel</span>' : ''); } },
      { t: 'Etapa/ecrã', f: function (r) { return esc(label('stage', r.stage)); } },
      { t: 'HTTP', f: function (r) { return esc(r.http); } },
      { t: 'Detalhe', f: function (r) { return esc(r.detail); } },
      { t: 'Ocorrências', r: 1, f: function (r) { return num(r.n); } },
      { t: 'Dispositivos', r: 1, f: function (r) { return num(r.devices); } },
      { t: 'Última', f: function (r) { return esc(when(r.last)); } },
    ], d.errors, 'Sem erros no período.');
    if (d.cancelled.length) {
      hbars('cancelled', d.cancelled.map(function (c) { return { stage: 'Cancelada em: ' + label('stage', c.stage), n: c.n }; }), null, 'stage');
    } else {
      $('cancelled').innerHTML = '';
    }
    table('wines', [
      { t: 'Quando', f: function (r) { return esc(when(r.ts)); } },
      { t: 'Vinho', f: function (r) { return '<b>' + esc(r.wine) + '</b><br><span style="color:var(--text-faint)">' + esc(r.producer) + '</span>'; } },
      { t: 'Colheita', f: function (r) { return esc(r.vintage); } },
      { t: 'Perfil', f: function (r) { return esc(label('tier', r.tier)); } },
      { t: 'Veredicto', f: function (r) { return esc(label('action', r.action)); } },
      { t: 'Credibilidade', f: function (r) { return pill(r.confidence, label('confidence', r.confidence)); } },
      { t: 'Revisão', f: function (r) { return pill(r.decision || '', r.decision ? label('decision', r.decision) : ''); } },
      { t: 'Segundos', r: 1, f: function (r) { return esc(r.seconds); } },
    ], d.wines);
    table('feedback', [
      { t: 'Quando', f: function (r) { return esc(when(r.ts)); } },
      { t: 'Nota', f: function (r) { return pill(r.rating, r.rating === 'up' ? '👍' : r.rating === 'down' ? '👎' : r.rating); } },
      { t: 'Vinho', f: function (r) { return esc(r.wine) + (r.vintage ? ' ' + esc(r.vintage) : ''); } },
      { t: 'Credibilidade', f: function (r) { return pill(r.confidence, label('confidence', r.confidence)); } },
      { t: 'Comentário', f: function (r) { return esc(r.comment); } },
    ], d.feedback, 'Ainda sem feedback no período.');
    var all = (d.devices_all[0] || {}).n || 0;
    var hidden = all - (k.devices || 0);
    $('filterNote').textContent = hidden > 0 ? hidden + ' de ' + all + ' dispositivos excluídos (robôs e dispositivos excluídos por ti).' : 'Nenhum dispositivo excluído.';
    $('updated').textContent = 'Atualizado às ' + new Date(d.generated_at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) +
      ' · ' + (d.days ? 'últimos ' + (d.days === 1 ? '24 h' : d.days + ' dias') : 'desde o início');
  }

  // ---------- ecrãs ----------

  function showLogin(msg) {
    $('dash').hidden = true;
    $('login').hidden = false;
    $('loginErr').hidden = !msg;
    $('loginErr').textContent = msg || '';
  }

  function showDash() {
    $('login').hidden = true;
    $('dash').hidden = false;
    $('realToggle').checked = real();
    $('excludeInput').value = excluded();
    markPeriod();
    load();
  }

  function markPeriod() {
    var cur = String(days());
    document.querySelectorAll('#period button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-days') === cur ? 'true' : 'false');
    });
  }

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('tokenInput').value.trim();
    if (!v) return;
    try { localStorage.setItem(TOKEN_KEY, v); } catch (err) {}
    $('tokenInput').value = '';
    showDash();
  });
  $('period').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    try { localStorage.setItem(DAYS_KEY, b.getAttribute('data-days')); } catch (err) {}
    markPeriod();
    load();
  });
  $('refresh').addEventListener('click', load);
  $('realToggle').addEventListener('change', function () {
    try { localStorage.setItem(REAL_KEY, this.checked ? '1' : '0'); } catch (err) {}
    load();
  });
  $('excludeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('excludeInput').value.toLowerCase().split(/[\s,;]+/).filter(function (x) { return /^[a-z0-9-]{8}$/.test(x); }).join(',');
    $('excludeInput').value = v;
    try { localStorage.setItem(EXCL_KEY, v); } catch (err) {}
    load();
  });
  $('logout').addEventListener('click', function () {
    try { localStorage.removeItem(TOKEN_KEY); } catch (err) {}
    showLogin();
  });

  if (token()) showDash(); else showLogin();
})();
