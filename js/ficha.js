// Renderização da ficha e dos cartões da adega.
// Todo o texto vindo do modelo passa por esc() antes de entrar no HTML.
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function plural(n) { return t(Math.abs(n) === 1 ? 'year' : 'years'); }

  // Texto relativo ao momento atual, ex.: "daqui a 3 anos".
  function relativeText(dw, now) {
    if (now < dw.peak_start_year) {
      var n = dw.peak_start_year - now;
      return t('rel_in', { n: n, unit: plural(n) });
    }
    if (now === dw.peak_start_year && dw.peak_end_year > now) return t('rel_now_until', { y: dw.peak_end_year });
    if (now <= dw.peak_end_year) return t('rel_now_until', { y: dw.peak_end_year });
    var a = now - dw.peak_end_year;
    return t('rel_ago', { n: a, unit: plural(a) });
  }

  function yearsLabel(a, b) { return a === b ? String(a) : a + '-' + b; }

  // Barra da janela de consumo. Tolera: janela de 1 ano, marcos iguais,
  // "hoje" antes ou depois da janela (marcador fica na ponta com seta).
  function windowViz(dw, now) {
    var lo = Math.min(dw.start_year, now);
    var hi = Math.max(dw.end_year, now);
    // Margem para os extremos não colarem às bordas e janelas curtas terem largura.
    var span = Math.max(hi - lo, 4);
    var pad = span * 0.08;
    var min = lo - pad, max = lo + span + pad;
    var pct = function (y) { return ((y - min) / (max - min)) * 100; };
    // Um ano ocupa de y a y+1: o fim da janela inclui o próprio ano.
    var winL = pct(dw.start_year), winR = pct(dw.end_year + 1);
    var pkL = pct(dw.peak_start_year), pkR = pct(dw.peak_end_year + 1);
    var nowPos = pct(now + 0.5);

    var nowClass = now < dw.start_year ? 'before' : now > dw.end_year ? 'after' : 'inside';
    var arrow = nowClass === 'before' ? ' →' : nowClass === 'after' ? ' ←' : '';
    var labelAlign = nowPos < 15 ? 'left' : nowPos > 85 ? 'right' : 'center';

    return (
      '<div class="window-viz">' +
        '<div class="wv-head">' +
          '<div class="wv-peak"><span class="k">' + esc(t('peak')) + '</span> ' + esc(yearsLabel(dw.peak_start_year, dw.peak_end_year)) + '</div>' +
          '<div class="wv-rel">' + esc(relativeText(dw, now)) + '</div>' +
        '</div>' +
        '<div class="wv-bar" role="img" aria-label="' + esc(t('window') + ' ' + dw.start_year + '-' + dw.end_year) + '">' +
          '<div class="wv-track"></div>' +
          '<div class="wv-window" style="left:' + winL.toFixed(2) + '%;width:' + (winR - winL).toFixed(2) + '%"></div>' +
          '<div class="wv-peakbar" style="left:' + pkL.toFixed(2) + '%;width:' + Math.max(pkR - pkL, 1.5).toFixed(2) + '%"></div>' +
          '<div class="wv-now ' + nowClass + '" style="left:' + nowPos.toFixed(2) + '%">' +
            '<span class="wv-now-label ' + labelAlign + '">' + esc(t('today')) + ' ' + now + arrow + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="wv-legend">' +
          '<div><span class="k">' + esc(t('opens')) + '</span>' + dw.start_year + '</div>' +
          '<div class="pk"><span class="k">' + esc(t('peak')) + '</span>' + esc(yearsLabel(dw.peak_start_year, dw.peak_end_year)) + '</div>' +
          '<div><span class="k">' + esc(t('until')) + '</span>' + dw.end_year + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function actionBadge(action) {
    return '<span class="badge ' + esc(action) + '">' + esc(t('act_' + action)) + '</span>';
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; }
  }

  function wineMeta(w) {
    var parts = [];
    if (w.producer) parts.push(w.producer);
    var place = [w.region, w.country].filter(Boolean).join(', ');
    if (place) parts.push(place);
    parts.push(w.vintage ? String(w.vintage) : t('no_vintage'));
    return parts.join(' · ');
  }

  function bottleCard(b, nowYear) {
    var f = b.ficha;
    var thumb = b.thumb ? '<img src="' + esc(b.thumb) + '" alt="">' : '<div class="thumb-ph">🍷</div>';
    if (!f || b.status === 'failed' || b.status === 'pending') {
      return (
        '<button class="bottle-card failed" data-open="' + esc(b.id) + '">' + thumb +
          '<div class="info"><div class="name">' + esc(b.status === 'pending' ? t('pending_card') : t('failed_card')) + '</div>' +
          '<div class="meta">' + esc(I18N.dateFmt(b.created_at)) + '</div></div>' +
        '</button>'
      );
    }
    var dw = f.drinking_window;
    var sub = b.status === 'drunk' && b.drunk_at
      ? esc(t('drunk_on', { d: I18N.dateFmt(b.drunk_at) }))
      : esc(t('peak')) + ' ' + esc(yearsLabel(dw.peak_start_year, dw.peak_end_year));
    return (
      '<button class="bottle-card" data-open="' + esc(b.id) + '">' + thumb +
        '<div class="info">' +
          '<div class="name">' + esc(f.wine.name) + '</div>' +
          '<div class="meta">' + esc([f.wine.producer, f.wine.vintage || t('no_vintage')].filter(Boolean).join(' · ')) + '</div>' +
          '<div class="row">' + (b.status === 'drunk' ? '' : actionBadge(f.verdict.action)) + '<span class="sub">' + sub + '</span></div>' +
        '</div>' +
      '</button>'
    );
  }

  function confLabel(c) { return t('conf_' + c); }

  // Cartão com o parecer do enólogo-chefe. Fichas antigas (sem revisão) não o mostram.
  function reviewSection(rv, insufficient) {
    if (!rv) return '';
    if (rv.status === 'unavailable') {
      return '<div class="section"><h3>' + esc(t('review_title')) + '</h3><div class="content dim"><p>' + esc(t('review_unavailable')) + '</p></div></div>';
    }
    var hasIssues = rv.issues && rv.issues.length;
    // No caso insuficiente o resumo já está no aviso do topo.
    if (insufficient && !hasIssues && !(rv.rounds > 1)) return '';
    var html = '<div class="section review-card ' + esc(rv.decision) + '"><h3>' + esc(t('review_title')) +
      ' <span class="h3-note">' + esc(t('dec_' + rv.decision)) + '</span></h3><div class="content">';
    if (rv.summary && !insufficient) html += '<p>' + esc(rv.summary) + '</p>';
    if (rv.issues && rv.issues.length) {
      html += '<ul class="plain-list">' + rv.issues.map(function (i) {
        return '<li class="' + esc(i.severity) + '">' + esc(i.problem) + '</li>';
      }).join('') + '</ul>';
    }
    if (rv.rounds > 1) html += '<p class="hint">' + esc(t('review_deepened')) + '</p>';
    return html + '</div></div>';
  }

  function renderFicha(b, nowYear, photoUrl) {
    var f = b.ficha;
    var w = f.wine;
    var dw = f.drinking_window;
    var html = '';

    html += '<div class="hero">';
    if (photoUrl || b.thumb) html += '<img class="hero-img" src="' + esc(photoUrl || b.thumb) + '" alt="">';
    html += '<h2>' + esc(w.name) + '</h2>';
    html += '<div class="wine-meta">' + esc(wineMeta(w)) + '</div>';
    if (w.grapes && w.grapes.length) html += '<div class="grapes">' + esc(w.grapes.join(', ')) + '</div>';
    html += '<div class="tags">';
    var rv = f.review;
    var reviewed = rv && rv.status === 'done';
    html += '<span class="confidence-badge ' + esc(f.confidence) + '">' + esc(t('credibility')) + ' ' + esc(confLabel(f.confidence)) + '</span>';
    if (reviewed) html += '<span class="reviewed-tag">✓ ' + esc(t('reviewed_tag')) + '</span>';
    if (f.tier) html += '<span class="tier-badge">' + esc(t('tier_' + f.tier)) + '</span>';
    html += '</div></div>';

    var insufficient = reviewed && rv.decision === 'insufficient';
    if (insufficient) {
      html += '<div class="insufficient-card"><div class="label">' + esc(t('insufficient_title')) + '</div>' +
        '<div class="text">' + esc(rv.summary || t('insufficient_body')) + '</div></div>';
    }

    // Com informação insuficiente, o aviso substitui o veredicto: não damos uma
    // recomendação firme que o enólogo-chefe não sustenta.
    if (!insufficient) {
      html += '<div class="verdict-card ' + esc(f.verdict.action) + '">';
      html += '<div class="label">' + esc(t('verdict')) + ' · ' + esc(t('act_' + f.verdict.action)) + '</div>';
      html += '<div class="text">' + esc(f.verdict.short) + '</div></div>';
    }

    html += '<div class="section"><h3>' + esc(t('window')) + (insufficient ? ' <span class="h3-note">' + esc(t('window_unconfirmed')) + '</span>' : '') + '</h3>' + windowViz(dw, nowYear) + '</div>';

    html += reviewSection(rv, insufficient);

    if (f.justification) {
      html += '<div class="section"><h3>' + esc(t('justification')) + '</h3><div class="content">' +
        f.justification.split(/\n+/).filter(function (p) { return p.trim(); }).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') +
        '</div></div>';
    }

    if (f.alerts && f.alerts.length) {
      html += '<div class="section"><h3>' + esc(t('alerts')) + '</h3><div class="content">';
      f.alerts.forEach(function (a) {
        html += '<div class="alert ' + esc(a.severity) + '"><div class="alert-icon">' + (a.severity === 'warning' ? '!' : 'i') + '</div>' +
          '<div class="alert-text"><div class="alert-title">' + esc(a.title) + '</div><div class="alert-desc">' + esc(a.description) + '</div></div></div>';
      });
      html += '</div></div>';
    }

    var s = f.serving;
    html += '<div class="section"><h3>' + esc(t('serving')) + '</h3><div class="serving-grid">';
    html += '<div class="serving-item"><div class="k">' + esc(t('temperature')) + '</div><div class="v">' + (s.temperature_celsius != null ? s.temperature_celsius + ' °C' : '?') + '</div></div>';
    html += '<div class="serving-item"><div class="k">' + esc(t('decant')) + '</div><div class="v">' + (s.decant_minutes > 0 ? s.decant_minutes + ' min' : esc(t('no_decant'))) + '</div></div>';
    if (s.glass_type) html += '<div class="serving-item wide"><div class="k">' + esc(t('glass')) + '</div><div class="v">' + esc(s.glass_type) + '</div></div>';
    html += '</div>';
    if (s.food_pairings && s.food_pairings.length) {
      html += '<div class="pairings-wrap"><div class="k">' + esc(t('pairings')) + '</div><div class="pairings">' +
        s.food_pairings.map(function (p) { return '<span class="pairing-tag">' + esc(p) + '</span>'; }).join('') + '</div></div>';
    }
    html += '</div>';

    if (f.confidence_notes || (f.research_gaps && f.research_gaps.length)) {
      html += '<div class="section"><h3>' + esc(t('confidence_note')) + '</h3><div class="content dim">';
      if (f.confidence_notes) html += '<p>' + esc(f.confidence_notes) + '</p>';
      if (f.research_gaps && f.research_gaps.length) {
        html += '<p class="k">' + esc(t('gaps_title')) + '</p><ul class="plain-list">' +
          f.research_gaps.map(function (g) { return '<li>' + esc(g) + '</li>'; }).join('') + '</ul>';
      }
      html += '</div></div>';
    }

    if (f.sources && f.sources.length) {
      html += '<div class="section"><h3>' + esc(t('sources')) + '</h3><div class="content sources">' +
        f.sources.map(function (x) {
          return '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer"><span class="src-host">' + esc(hostOf(x.url)) + '</span>' +
            (x.title ? '<span class="src-title">' + esc(x.title) + '</span>' : '') +
            (x.note ? '<span class="src-note">' + esc(x.note) + '</span>' : '') + '</a>';
        }).join('') + '</div></div>';
    }

    if (b.warnings && b.warnings.length) html += '<p class="hint">' + esc(t('partial_warning')) + '</p>';

    // Feedback
    html += '<div class="section feedback" id="feedbackBox">';
    if (b.feedback) {
      html += '<p class="hint">' + esc(t('feedback_thanks')) + '</p>';
    } else {
      html += '<h3>' + esc(t('feedback_q')) + '</h3>' +
        '<div class="fb-buttons"><button class="chip" data-fb="up">👍 ' + esc(t('feedback_up')) + '</button>' +
        '<button class="chip" data-fb="down">👎 ' + esc(t('feedback_down')) + '</button></div>' +
        '<div class="fb-comment" hidden><textarea id="fbComment" rows="2" maxlength="300" placeholder="' + esc(t('feedback_comment_ph')) + '"></textarea>' +
        '<button class="primary" id="fbSend">' + esc(t('feedback_send')) + '</button></div>';
    }
    html += '</div>';

    // Ações
    html += '<div class="ficha-actions">';
    if (b.status === 'drunk') {
      html += '<p class="hint center">' + esc(t('drunk_on', { d: I18N.dateFmt(b.drunk_at) })) + '</p>';
      html += '<button class="secondary" data-action="undo_drunk">' + esc(t('undo_drunk')) + '</button>';
    } else {
      html += '<button class="primary" data-action="drunk">' + esc(t('mark_drunk')) + '</button>';
    }
    html += '<div class="row2"><button class="secondary" data-action="redo">' + esc(t('redo')) + '</button>' +
      '<button class="secondary danger" data-action="delete">' + esc(t('delete_bottle')) + '</button></div>';
    html += '</div>';

    return html;
  }

  function renderFailed(b, photoUrl, message) {
    var html = '<div class="hero">';
    if (photoUrl || b.thumb) html += '<img class="hero-img" src="' + esc(photoUrl || b.thumb) + '" alt="">';
    html += '<h2>' + esc(t('failed_title')) + '</h2>';
    if (message) html += '<p class="error-text">' + esc(message) + '</p>';
    html += '</div><div class="ficha-actions">' +
      '<button class="primary" data-action="retry">' + esc(t('try_again')) + '</button>' +
      '<button class="secondary danger" data-action="delete">' + esc(t('delete_bottle')) + '</button></div>';
    return html;
  }

  root.Ficha = {
    esc: esc,
    windowViz: windowViz,
    relativeText: relativeText,
    bottleCard: bottleCard,
    renderFicha: renderFicha,
    renderFailed: renderFailed,
    hostOf: hostOf,
  };
})(window);
