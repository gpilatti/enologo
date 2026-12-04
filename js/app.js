// Controlador do app: navegação entre ecrãs, estado e fluxo de análise.
(function (root) {
  'use strict';

  var CFG = root.ENOLOGO_CONFIG;
  var $ = function (id) { return document.getElementById(id); };
  var esc = Ficha.esc;

  var state = {
    bottles: [],
    tab: 'in_cellar',
    query: '',
    currentId: null,
    photo: null, // { dataUrl, base64, thumb }
    storage: null,
    held: null,
    quota: null,
    budget: null,
    running: null, // { id, controller }
    photoUrls: {},
  };

  // Tipos de guarda -> texto enviado ao modelo (sempre em PT, o prompt é PT).
  var STORAGE_TEXT = {
    cellar: 'Adega / cave sem climatização',
    climate: 'Adega climatizada',
    shelf: 'Prateleira em sala',
    cabinet: 'Armário escuro',
    fridge: 'Frigorífico de vinhos',
    kitchen: 'Cozinha',
  };

  function nowYear() { return new Date().getFullYear(); }

  // ---------- navegação ----------

  function goTo(screen) {
    // Para o funil: cada mudança de ecrã (não repete o mesmo ecrã seguido).
    if (root.currentScreen !== screen) Telemetry.track('screen_view', { screen: screen, from: root.currentScreen || null });
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
    $(screen).classList.add('active');
    root.currentScreen = screen;
    window.scrollTo(0, 0);
    if (screen === 'adega') renderAdega();
    if (screen === 'settings') renderSettings();
    if (screen === 'nova') updateAnalyzeButton();
  }

  function toast(msg, isError) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = 'toast'; }, 4000);
  }

  // ---------- arranque ----------

  function init() {
    I18N.apply();
    $('appVersion').textContent = CFG.APP_VERSION;
    markLangChips();
    bindEvents();
    updateOnline();

    Store.persist();
    Store.migrateFromLocalStorage(makeThumb, dataUrlToBlob)
      .then(function (n) { if (n) Telemetry.track('storage_migrated', { bottles: n }); })
      .catch(function (e) { Telemetry.track('client_error', { error_type: 'migration_failed', message: String(e && e.message) }); })
      .then(loadBottles)
      .then(function () {
        var variant = Install.variant();
        Telemetry.track('app_open', {
          standalone: Install.isStandalone() ? 1 : 0,
          platform: Install.platform(),
          lang: I18N.lang,
          bottles: state.bottles.length,
          // Verificadores de links e testes automáticos abrem o app num browser
          // sem pessoa: o dashboard exclui estes dispositivos.
          bot: isAutomated() ? 1 : 0,
        });
        var onboarded = false;
        try { onboarded = localStorage.getItem('enologo_onboarded') === '1'; } catch (e) {}
        var skipInstall = false;
        try { skipInstall = sessionStorage.getItem('enologo_skip_install') === '1'; } catch (e) {}

        if (variant !== 'installed' && !skipInstall) showInstall(variant);
        else if (!onboarded) goTo('onboarding');
        else goTo('adega');

        refreshStatus();
        Telemetry.flush();
      });

    registerSW();
  }

  function loadBottles() {
    return Store.allBottles().then(function (list) {
      state.bottles = list.map(function (b) {
        if (b.ficha) b.ficha = EnologoParse.upgradeFicha(b.ficha, new Date(b.created_at).getFullYear());
        // Uma análise "pending" de uma sessão anterior nunca vai terminar.
        if (b.status === 'pending') { b.status = 'failed'; b.error = b.error || 'network'; }
        return b;
      });
    });
  }

  function refreshStatus() {
    if (!navigator.onLine) return Promise.resolve();
    return EnologoAPI.status()
      .then(function (s) {
        state.quota = s.quota;
        state.budget = s.budget;
        renderQuota();
      })
      .catch(function (e) {
        if (e && e.code === 'invalid_code') toast(t('err_invalid_code'), true);
      });
  }

  function renderQuota() {
    var pill = $('quotaPill');
    if (state.quota) {
      pill.hidden = false;
      pill.textContent = t('quota_left', { n: state.quota.remaining, max: state.quota.limit });
      pill.classList.toggle('low', state.quota.remaining <= 2);
    }
    $('budgetBanner').hidden = !(state.budget && state.budget.warn && !state.budget.exhausted);
  }

  // ---------- instalação ----------

  function showInstall(variant, silent) {
    document.querySelectorAll('.install-variant').forEach(function (el) {
      el.hidden = el.getAttribute('data-variant') !== variant;
    });
    if (variant === 'android') {
      var update = function () {
        var done = Install.wasInstalled() && !Install.canPrompt();
        $('androidInstallBtn').hidden = done || !Install.canPrompt();
        $('androidManual').hidden = done || Install.canPrompt();
        $('androidDone').hidden = !done;
        setInstallHeading(done);
      };
      update();
      window.addEventListener('enologo:installable', update);
      window.addEventListener('enologo:installed', update);
    } else {
      setInstallHeading(false);
    }
    if (variant === 'inapp') {
      var ios = Install.isIOS();
      $('inappBody').textContent = t('inapp_body', { browser: ios ? 'Safari' : 'Chrome' });
      $('inappHow').innerHTML = t(ios ? 'inapp_how_ios' : 'inapp_how_android');
    }
    if (!silent) Telemetry.track('install_screen_shown', { variant: variant });
    goTo('install');
  }

  function setInstallHeading(installed) {
    $('installTitle').setAttribute('data-i18n', installed ? 'installed_title' : 'install_title');
    $('installSub').setAttribute('data-i18n', installed ? 'installed_sub' : 'install_sub');
    $('installTitle').innerHTML = t($('installTitle').getAttribute('data-i18n'));
    $('installSub').innerHTML = t($('installSub').getAttribute('data-i18n'));
  }

  function afterInstallScreen() {
    try { sessionStorage.setItem('enologo_skip_install', '1'); } catch (e) {}
    var onboarded = false;
    try { onboarded = localStorage.getItem('enologo_onboarded') === '1'; } catch (e) {}
    goTo(onboarded ? 'adega' : 'onboarding');
  }

  // ---------- adega ----------

  var ORDER = { drink_now: 0, past_peak: 1, drink_soon: 2, wait: 3 };

  function renderAdega() {
    var cellar = state.bottles.filter(function (b) { return b.status !== 'drunk'; });
    var drunk = state.bottles.filter(function (b) { return b.status === 'drunk'; });
    $('countCellar').textContent = cellar.length ? cellar.length : '';
    $('countDrunk').textContent = drunk.length ? drunk.length : '';
    document.querySelectorAll('.tab').forEach(function (el) {
      el.classList.toggle('active', el.getAttribute('data-tab') === state.tab);
    });

    var list = state.tab === 'drunk' ? drunk : cellar;
    $('searchInput').hidden = list.length < 6 && !state.query;

    var q = state.query.trim().toLowerCase();
    if (q) {
      list = list.filter(function (b) {
        var f = b.ficha;
        if (!f) return false;
        var hay = [f.wine.name, f.wine.producer, f.wine.region, f.wine.country, f.wine.vintage, (f.wine.grapes || []).join(' ')].join(' ').toLowerCase();
        return hay.indexOf(q) >= 0;
      });
    }

    if (state.tab === 'drunk') {
      list.sort(function (a, b) { return String(b.drunk_at).localeCompare(String(a.drunk_at)); });
    } else {
      list.sort(function (a, b) {
        var fa = a.ficha, fb = b.ficha;
        if (!fa || !fb) return fa ? 1 : fb ? -1 : 0; // falhadas no topo
        var d = (ORDER[fa.verdict.action] ?? 9) - (ORDER[fb.verdict.action] ?? 9);
        if (d) return d;
        return fa.drinking_window.peak_end_year - fb.drinking_window.peak_end_year;
      });
    }

    var html = list.map(function (b) { return Ficha.bottleCard(b, nowYear()); }).join('');
    $('bottlesList').innerHTML = html;
    var empty = list.length === 0;
    $('bottlesList').hidden = empty;
    $('emptyAdega').hidden = !empty;
    $('emptyText').innerHTML = q ? esc(t('empty_search')) : state.tab === 'drunk' ? esc(t('empty_drunk')) : t('empty_cellar');
    $('emptyCta').hidden = !!q || state.tab === 'drunk';
  }

  // ---------- foto ----------

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('image_load')); };
      img.src = src;
    });
  }

  function resize(img, maxDim, quality) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var scale = Math.min(1, maxDim / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }

  function makeThumb(dataUrl) {
    return loadImage(dataUrl).then(function (img) { return resize(img, 240, 0.7); });
  }

  function dataUrlToBlob(dataUrl) {
    var parts = dataUrl.split(',');
    var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }

  function handlePhoto(file) {
    if (!file) return;
    $('photoBusy').hidden = false;
    $('photoPlaceholder').hidden = true;
    var url = URL.createObjectURL(file);
    // 1568 px é o lado máximo que a API usa sem redimensionar; acima disso
    // só gastamos bytes. JPEG 0.85 dá ~300-600 KB.
    loadImage(url)
      .then(function (img) {
        var full = resize(img, 1568, 0.85);
        URL.revokeObjectURL(url);
        return makeThumb(full).then(function (thumb) {
          var base64 = full.split(',')[1];
          if (base64.length > 4.8 * 1024 * 1024) throw new Error('photo_big');
          state.photo = { dataUrl: full, base64: base64, thumb: thumb };
          Telemetry.track('photo_added', { kb: Math.round(base64.length * 0.75 / 1024), retake: $('photoArea').classList.contains('has-photo') ? 1 : 0 });
          $('photoPreview').src = full;
          $('photoPreview').hidden = false;
          $('photoActions').hidden = false;
          $('photoArea').classList.add('has-photo');
        });
      })
      .catch(function (e) {
        var code = e && e.message === 'photo_big' ? 'err_photo_big' : 'err_photo';
        toast(t(code), true);
        Telemetry.track('client_error', { error_type: code, screen: 'nova' });
        resetPhoto();
      })
      .then(function () {
        $('photoBusy').hidden = true;
        $('photoInput').value = '';
        updateAnalyzeButton();
      });
  }

  function resetPhoto() {
    state.photo = null;
    $('photoPreview').hidden = true;
    $('photoPreview').removeAttribute('src');
    $('photoPlaceholder').hidden = false;
    $('photoActions').hidden = true;
    $('photoArea').classList.remove('has-photo');
  }

  function resetForm() {
    resetPhoto();
    state.storage = null;
    state.held = null;
    document.querySelectorAll('#storageChips .chip, #heldChips .chip').forEach(function (c) { c.classList.remove('selected'); });
    $('durationInput').value = '';
    $('heldYearsRow').hidden = true;
    $('notesInput').value = '';
  }

  function updateAnalyzeButton() {
    var btn = $('analyzeBtn');
    btn.disabled = !navigator.onLine || !state.photo;
    btn.textContent = navigator.onLine ? t('analyze') : t('analyze_offline');
  }

  // ---------- análise ----------

  function buildUserText(ctx, lang) {
    var lines = ['Analisa esta garrafa.', 'Ano atual: ' + nowYear() + '.', 'Idioma da ficha: ' + lang + '.'];
    if (ctx && ctx.storage && STORAGE_TEXT[ctx.storage]) lines.push('Guarda: ' + STORAGE_TEXT[ctx.storage]);
    var held = heldText(ctx);
    if (held) lines.push('Tempo com o utilizador: ' + held);
    if (ctx && ctx.notes) lines.push('Notas do utilizador: ' + ctx.notes);
    if (!ctx || (!ctx.storage && !held && !ctx.notes)) lines.push('Sem dados adicionais sobre a guarda.');
    return lines.join('\n');
  }

  // ctx.held vem dos chips; ctx.duration (anos) é o campo antigo e o de "+3 anos".
  var HELD_TEXT = {
    days: 'comprada há poucos dias; a guarda do utilizador ainda não teve efeito.',
    lt6m: 'menos de 6 meses.',
    '6to12m': '6 a 12 meses.',
    '1to3y': '1 a 3 anos.',
    gt3y: 'mais de 3 anos.',
  };
  function heldText(ctx) {
    if (!ctx) return '';
    var yrs = Number(ctx.duration);
    if (ctx.held === 'gt3y' && yrs >= 3) return 'cerca de ' + yrs + ' anos.';
    if (ctx.held && HELD_TEXT[ctx.held]) return HELD_TEXT[ctx.held];
    if (yrs > 0) return yrs + ' anos.';
    return '';
  }

  function startNewAnalysis() {
    if (!state.photo) { toast(t('err_need_photo'), true); return; }
    if (!navigator.onLine) { toast(t('err_offline'), true); return; }
    if (state.quota && state.quota.remaining <= 0) { showLimit('quota'); return; }
    if (state.budget && state.budget.exhausted) { showLimit('budget'); return; }

    var ctx = {
      storage: state.storage || null,
      held: state.held || null,
      duration: state.held === 'gt3y' ? $('durationInput').value || null : null,
      notes: $('notesInput').value.trim() || null,
    };
    var id = EnologoAPI.uuid();
    var bottle = {
      id: id,
      status: 'pending',
      created_at: new Date().toISOString(),
      thumb: state.photo.thumb,
      ficha: null,
      context: ctx,
      lang: I18N.lang,
    };
    var dataUrl = state.photo.dataUrl;
    Store.putBottle(bottle)
      .then(function () { return Store.putPhoto(id, dataUrlToBlob(dataUrl)); })
      .then(function () {
        state.bottles.push(bottle);
        resetForm();
        runAnalysis(bottle, dataUrl.split(',')[1], dataUrl, false);
      })
      .catch(function (e) {
        toast(t('err_storage'), true);
        Telemetry.track('client_error', { error_type: 'storage_write', message: String(e && e.message), screen: 'nova' });
      });
  }

  // Corre (ou repete) a análise de uma garrafa já guardada.
  // reuseId=true reutiliza o mesmo analysis id (retry de uma falha: não gasta quota).
  function runAnalysis(bottle, base64, dataUrl, isRetry) {
    var analysisId = isRetry && bottle.analysis_id && bottle.status === 'failed' ? bottle.analysis_id : EnologoAPI.uuid();
    bottle.analysis_id = analysisId;
    bottle.status = bottle.ficha ? bottle.status : 'pending';
    Store.putBottle(bottle);

    var controller = new AbortController();
    state.running = { id: bottle.id, controller: controller };
    var started = Date.now();
    var lang = I18N.lang;

    // UI do ecrã de progresso
    $('anPhoto').src = dataUrl || bottle.thumb || '';
    $('anQueries').innerHTML = '';
    $('anSources').hidden = true;
    $('anSources').innerHTML = '';
    $('anPeek').hidden = true;
    ['stIdentify', 'stSearch', 'stWrite', 'stReview'].forEach(function (s) { $(s).className = 'stage'; });
    $('anReviewNote').textContent = '';
    $('anDeepenQueries').innerHTML = '';
    $('anDeepenQueries').hidden = true;
    $('stIdentify').className = 'stage active';
    $('anElapsed').textContent = t('elapsed', { s: 0 });
    var timer = setInterval(function () {
      $('anElapsed').textContent = t('elapsed', { s: Math.round((Date.now() - started) / 1000) });
    }, 1000);
    goTo('analyzing');

    var seenHosts = {};
    var stage = 'identify';
    var ORDER = ['identify', 'search', 'write', 'review'];
    var IDS = { identify: 'stIdentify', search: 'stSearch', write: 'stWrite', review: 'stReview' };
    function setStage(st) {
      if (ORDER.indexOf(st) <= ORDER.indexOf(stage)) return;
      stage = st;
      ORDER.forEach(function (k, i) {
        var idx = ORDER.indexOf(st);
        $(IDS[k]).className = 'stage' + (i < idx ? ' done' : i === idx ? ' active' : '');
      });
    }
    function reviewNote(text) { $('anReviewNote').textContent = text; }

    Telemetry.track('analysis_started', { retry: isRetry ? 1 : 0, lang: lang, has_context: bottle.context && (bottle.context.storage || bottle.context.held || bottle.context.duration) ? 1 : 0, held: (bottle.context && bottle.context.held) || null });

    var userText = buildUserText(bottle.context, lang);
    var searchCb = {
      onStage: function (st) { if (st === 'search') setStage('search'); },
      onSearch: function (q) {
        setStage('search');
        var li = document.createElement('li');
        li.textContent = q;
        $('anQueries').appendChild(li);
      },
      onSources: function (list) {
        var added = 0;
        list.forEach(function (r) {
          var h = Ficha.hostOf(r.url);
          if (seenHosts[h]) return;
          seenHosts[h] = 1;
          added++;
        });
        if (added) {
          $('anSources').hidden = false;
          $('anSources').innerHTML = '<span class="k">' + esc(t('sources_seen')) + '</span> ' +
            Object.keys(seenHosts).slice(0, 12).map(function (h) { return '<span class="src-chip">' + esc(h) + '</span>'; }).join('');
        }
      },
      onText: function (text) {
        if (text.indexOf('{') < 0) return;
        setStage('write');
        var p = EnologoParse.peekPartial(text);
        if (p.name) {
          $('anPeek').hidden = false;
          $('peekName').textContent = p.name;
          $('peekMeta').textContent = [p.producer, p.vintage].filter(Boolean).join(' · ');
          $('peekVerdict').textContent = p.verdict || '';
        }
      },
    };

    // Durante o aprofundamento as pesquisas aparecem dentro da etapa da revisão.
    var deepenCb = {
      onSearch: function (q) {
        $('anDeepenQueries').hidden = false;
        var li = document.createElement('li');
        li.textContent = q;
        $('anDeepenQueries').appendChild(li);
      },
      onSources: searchCb.onSources,
    };

    var metrics = { searches: 0, model: null, draftConfidence: null, rounds: 0, decision: null, reviewError: null };

    function parseDraft(r) {
      if (r.stopReason === 'refusal') throw Object.assign(new Error('refusal'), { code: 'refusal' });
      var raw = EnologoParse.extractJson(r.text) || EnologoParse.extractJson(r.lastText);
      if (!raw) throw Object.assign(new Error('parse'), { code: 'parse', info: { detail: (r.text || '').slice(0, 200) } });
      return EnologoParse.normalizeFicha(raw, nowYear());
    }

    function askReview(draft, round) {
      setStage('review');
      reviewNote(round === 1 ? t('review_checking') : t('review_second'));
      return EnologoAPI.review({
        analysisId: analysisId, imageBase64: base64, context: userText, draft: draft, lang: lang, signal: controller.signal,
      }).then(function (rv) {
        if (rv.stopReason === 'refusal') throw Object.assign(new Error('refusal'), { code: 'review_refusal' });
        var raw = EnologoParse.extractJson(rv.text);
        var review = EnologoParse.normalizeReview(raw);
        if (!review) throw Object.assign(new Error('review_parse'), { code: 'review_parse' });
        review.rounds = round;
        metrics.rounds = round;
        metrics.decision = review.decision;
        return review;
      });
    }

    // research -> revisão -> (aprofundar -> revisão final) -> ficha
    var research;
    EnologoAPI.analyze({ analysisId: analysisId, imageBase64: base64, userText: userText, lang: lang, signal: controller.signal }, searchCb)
      .then(function (r) {
        research = r;
        metrics.searches = r.searches;
        metrics.model = r.model;
        var draft = parseDraft(r);
        metrics.draftConfidence = draft.ficha.confidence;
        return askReview(draft.ficha, 1)
          .then(function (review) {
            if (review.decision !== 'deepen' || !review.research_requests.length) {
              return { res: draft, ficha: EnologoParse.applyReview(draft.ficha, review, nowYear()) };
            }
            // O enólogo-chefe pediu mais evidência: uma ronda de pesquisa dirigida.
            reviewNote(t('review_deepen'));
            return EnologoAPI.analyze({
              analysisId: analysisId, imageBase64: base64, userText: userText, lang: lang, signal: controller.signal,
              phase: 'deepen', priorBlocks: research.blocks, requests: review.research_requests,
              issues: review.issues.map(function (i) { return i.problem; }),
            }, deepenCb)
              .then(function (r2) {
                metrics.searches += r2.searches;
                var draft2 = parseDraft(r2);
                return askReview(draft2.ficha, 2).then(function (review2) {
                  // Na ronda final "deepen" já não é opção: trata-se como falta de informação.
                  if (review2.decision === 'deepen') review2.decision = 'insufficient';
                  return { res: draft2, ficha: EnologoParse.applyReview(draft2.ficha, review2, nowYear()) };
                });
              }, function (e) {
                // Se o aprofundamento falhar, fica a primeira versão com o aviso do revisor.
                if (e && e.code === 'aborted') throw e;
                metrics.reviewError = (e && e.code) || 'deepen_failed';
                review.decision = 'insufficient';
                return { res: draft, ficha: EnologoParse.applyReview(draft.ficha, review, nowYear()) };
              });
          }, function (e) {
            // Sem revisão (erro técnico): mostra-se o rascunho, marcado como não revisto.
            if (e && e.code === 'aborted') throw e;
            metrics.reviewError = (e && e.code) || 'review_failed';
            return { res: draft, ficha: EnologoParse.markUnreviewed(draft.ficha) };
          });
      })
      .then(function (out) {
        state.running = null;
        var ficha = out.ficha;
        bottle.ficha = ficha;
        bottle.warnings = out.res.warnings;
        bottle.status = bottle.status === 'drunk' ? 'drunk' : 'in_cellar';
        bottle.error = null;
        bottle.analyzed_at = new Date().toISOString();
        bottle.lang = lang;
        bottle.feedback = null;
        return Store.putBottle(bottle).then(function () {
          Telemetry.track('analysis_succeeded', {
            latency_ms: Date.now() - started,
            searches: metrics.searches,
            wine: ficha.wine.name,
            producer: ficha.wine.producer,
            vintage: ficha.wine.vintage,
            tier: ficha.tier,
            confidence: ficha.confidence,
            draft_confidence: metrics.draftConfidence,
            review_decision: metrics.decision,
            review_rounds: metrics.rounds,
            review_error: metrics.reviewError,
            action: ficha.verdict.action,
            warnings: out.res.warnings.join(',') || null,
            retry: isRetry ? 1 : 0,
            model: metrics.model,
          });
          if (state.quota && !isRetry) state.quota.remaining = Math.max(0, state.quota.remaining - 1);
          if (root.currentScreen === 'analyzing') openFicha(bottle.id);
          else toast('✓ ' + ficha.wine.name);
        });
      })
      .catch(function (e) {
        state.running = null;
        var code = (e && e.code) || 'generic';
        if (code === 'aborted') {
          // Cancelado pelo utilizador: fica como falhada para poder repetir.
          bottle.status = bottle.ficha ? bottle.status : 'failed';
          bottle.error = 'aborted';
          Store.putBottle(bottle);
          Telemetry.track('analysis_cancelled', { elapsed_ms: Date.now() - started, stage: stage });
          return;
        }
        if (!bottle.ficha) bottle.status = 'failed';
        bottle.error = code;
        Store.putBottle(bottle);
        Telemetry.track('analysis_failed', {
          error_type: code,
          stage: stage,
          http_status: e && e.info && e.info.status,
          detail: e && e.info && e.info.detail,
          elapsed_ms: Date.now() - started,
          retry: isRetry ? 1 : 0,
        });
        if (code === 'quota_exceeded') return showLimit('quota');
        if (code === 'budget_exhausted') return showLimit('budget');
        toast(errorMessage(code, e), true);
        if (root.currentScreen === 'analyzing') openFicha(bottle.id);
      })
      .then(function () {
        clearInterval(timer);
        state.running = null;
        refreshStatus();
        Telemetry.flush();
      });
  }

  function errorMessage(code, e) {
    var map = {
      offline: 'err_offline', network: 'err_network', timeout: 'err_timeout', overloaded: 'err_overloaded',
      invalid_code: 'err_invalid_code', ip_limit: 'err_ip_limit', refusal: 'err_refusal', parse: 'err_parse',
      stream_error: 'err_server', internal: 'err_server', ficha_incomplete: 'err_parse', ficha_missing: 'err_parse',
    };
    if (map[code]) return t(map[code]);
    if (/^upstream_5|^http_5/.test(code)) return t('err_server');
    return t('err_generic', { msg: code });
  }

  function showLimit(kind) {
    var max = (state.quota && state.quota.limit) || 10;
    $('limitTitle').textContent = t(kind === 'budget' ? 'limit_title_budget' : 'limit_title_quota');
    $('limitBody').textContent = t(kind === 'budget' ? 'limit_body_budget' : 'limit_body_quota', { max: max });
    $('limitContact').textContent = t('limit_contact', { name: CFG.CONTACT_NAME });
    if (CFG.CONTACT_EMAIL) {
      $('limitEmail').innerHTML = esc(t('limit_email')) + ' <a href="mailto:' + esc(CFG.CONTACT_EMAIL) + '">' + esc(CFG.CONTACT_EMAIL) + '</a>';
      $('limitEmail').hidden = false;
    } else {
      $('limitEmail').hidden = true;
    }
    Telemetry.track(kind === 'budget' ? 'budget_hit' : 'quota_hit', {});
    goTo('limit');
  }

  // ---------- ficha ----------

  function photoUrlFor(id) {
    if (state.photoUrls[id]) return Promise.resolve(state.photoUrls[id]);
    return Store.getPhoto(id).then(function (blob) {
      if (!blob) return null;
      state.photoUrls[id] = URL.createObjectURL(blob);
      return state.photoUrls[id];
    }).catch(function () { return null; });
  }

  function openFicha(id) {
    var b = state.bottles.find(function (x) { return x.id === id; });
    if (!b) return;
    state.currentId = id;
    var running = state.running && state.running.id === id;
    if (running) { goTo('analyzing'); return; }
    photoUrlFor(id).then(function (url) {
      var html = b.ficha ? Ficha.renderFicha(b, nowYear(), url) : Ficha.renderFailed(b, url, b.error ? errorMessage(b.error) : '');
      $('fichaContent').innerHTML = html;
      goTo('ficha');
      Telemetry.track('ficha_viewed', { failed: b.ficha ? 0 : 1 });
    });
  }

  function currentBottle() {
    return state.bottles.find(function (x) { return x.id === state.currentId; });
  }

  function fichaAction(action) {
    var b = currentBottle();
    if (!b) return;
    if (action === 'drunk') {
      if (!confirm(t('confirm_drunk'))) return;
      b.status = 'drunk';
      b.drunk_at = new Date().toISOString();
      Store.putBottle(b).then(function () {
        Telemetry.track('bottle_drunk', { action: b.ficha && b.ficha.verdict.action, age_days: Math.round((Date.now() - new Date(b.created_at)) / 864e5) });
        toast(t('cheers'));
        state.tab = 'drunk';
        goTo('adega');
      });
    } else if (action === 'undo_drunk') {
      b.status = 'in_cellar';
      b.drunk_at = null;
      Store.putBottle(b).then(function () { state.tab = 'in_cellar'; goTo('adega'); });
    } else if (action === 'delete') {
      if (!confirm(t('confirm_delete'))) return;
      Store.deleteBottle(b.id).then(function () {
        state.bottles = state.bottles.filter(function (x) { return x.id !== b.id; });
        Telemetry.track('bottle_deleted', { had_ficha: b.ficha ? 1 : 0 });
        goTo('adega');
      });
    } else if (action === 'redo' || action === 'retry') {
      if (action === 'redo' && !confirm(t('confirm_redo'))) return;
      if (!navigator.onLine) { toast(t('err_offline'), true); return; }
      Store.getPhoto(b.id).then(function (blob) {
        if (!blob) { toast(t('err_photo'), true); return; }
        return blobToDataUrl(blob).then(function (dataUrl) {
          Telemetry.track(action === 'redo' ? 'analysis_redo' : 'analysis_retry', {});
          runAnalysis(b, dataUrl.split(',')[1], dataUrl, action === 'retry');
        });
      });
    }
  }

  function sendFeedback(rating, comment) {
    var b = currentBottle();
    if (!b || !b.ficha) return;
    b.feedback = { rating: rating, comment: comment || null, at: new Date().toISOString() };
    Store.putBottle(b);
    Telemetry.track('feedback', {
      rating: rating,
      comment: comment || null,
      wine: b.ficha.wine.name,
      producer: b.ficha.wine.producer,
      vintage: b.ficha.wine.vintage,
      confidence: b.ficha.confidence,
      action: b.ficha.verdict.action,
      window: [b.ficha.drinking_window.start_year, b.ficha.drinking_window.peak_start_year, b.ficha.drinking_window.peak_end_year, b.ficha.drinking_window.end_year].join('-'),
    });
    Telemetry.flush();
    $('feedbackBox').innerHTML = '<p class="hint">' + esc(t('feedback_thanks')) + '</p>';
  }

  // ---------- definições ----------

  function isAutomated() {
    var ua = navigator.userAgent || '';
    return !!(navigator.webdriver || /HeadlessChrome|Lighthouse|bot\b|crawler|spider|preview/i.test(ua));
  }

  function renderSettings() {
    markLangChips();
    $('deviceCode').textContent = EnologoAPI.deviceId().slice(0, 8);
    $('settingsBottles').textContent = t('bottles_saved', { n: state.bottles.length });
    $('settingsQuota').textContent = state.quota ? t('quota_left', { n: state.quota.remaining, max: state.quota.limit }) : '';
    $('installFromSettings').hidden = Install.isStandalone();
    Store.estimate().then(function (est) {
      $('settingsStorage').textContent = est && est.usage != null ? t('storage_used', { mb: (est.usage / 1048576).toFixed(1) }) : '';
    });
  }

  function markLangChips() {
    document.querySelectorAll('[data-lang]').forEach(function (c) {
      c.classList.toggle('selected', c.getAttribute('data-lang') === I18N.lang);
    });
  }

  function exportData() {
    var data = state.bottles.map(function (b) {
      var c = Object.assign({}, b);
      delete c.thumb;
      return c;
    });
    var blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), app_version: CFG.APP_VERSION, device_id: EnologoAPI.deviceId(), bottles: data }, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'enologo-adega-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    Telemetry.track('export', { bottles: data.length });
  }

  // ---------- rede e service worker ----------

  function updateOnline() {
    $('offlineBanner').hidden = navigator.onLine;
    if (root.currentScreen === 'nova') updateAnalyzeButton();
  }

  // Atualizações: aplicam-se sozinhas quando é seguro (sem análise a correr e
  // fora do formulário e do ecrã de análise). Caso contrário aparece a barra.
  var SAFE_TO_RELOAD = { adega: 1, ficha: 1, settings: 1, install: 1, onboarding: 1, limit: 1 };

  function offerUpdate(reg) {
    if (!reg || !reg.waiting || !navigator.serviceWorker.controller) return;
    if (!state.running && (!root.currentScreen || SAFE_TO_RELOAD[root.currentScreen])) {
      reg.waiting.postMessage('skipWaiting');
    } else {
      $('updateBar').hidden = false;
    }
  }

  function registerSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      // Uma versão nova pode ter sido instalada com o app em segundo plano:
      // nesse caso já está à espera quando o app abre.
      offerUpdate(reg);
      // Procurar atualizações sempre que o app volta ao primeiro plano: resolve
      // o problema do Safari continuar a servir a versão antiga.
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible') return;
        reg.update().catch(function () {}).then(function () { offerUpdate(reg); });
      });
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed') offerUpdate(reg);
        });
      });
    }).catch(function (e) {
      Telemetry.track('client_error', { error_type: 'sw_register', message: String(e && e.message) });
    });
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }

  function applyUpdate() {
    navigator.serviceWorker.getRegistration().then(function (reg) {
      if (reg && reg.waiting) reg.waiting.postMessage('skipWaiting');
      else location.reload();
    });
  }

  // ---------- eventos ----------

  function bindEvents() {
    document.addEventListener('click', function (e) {
      var el = e.target.closest('[data-go]');
      if (el) { e.preventDefault(); goTo(el.getAttribute('data-go')); return; }

      el = e.target.closest('[data-open]');
      if (el) { openFicha(el.getAttribute('data-open')); return; }

      el = e.target.closest('[data-lang]');
      if (el) {
        I18N.setLang(el.getAttribute('data-lang'));
        markLangChips();
        renderQuota();
        updateAnalyzeButton();
        Telemetry.track('lang_changed', { lang: I18N.lang });
        if (root.currentScreen === 'adega') renderAdega();
        if (root.currentScreen === 'settings') renderSettings();
        if (root.currentScreen === 'ficha') openFicha(state.currentId);
        return;
      }

      el = e.target.closest('[data-tab]');
      if (el) { state.tab = el.getAttribute('data-tab'); renderAdega(); return; }

      el = e.target.closest('[data-action]');
      if (el) { fichaAction(el.getAttribute('data-action')); return; }

      el = e.target.closest('[data-fb]');
      if (el) {
        var rating = el.getAttribute('data-fb');
        document.querySelectorAll('[data-fb]').forEach(function (c) { c.classList.toggle('selected', c === el); });
        var box = document.querySelector('.fb-comment');
        box.hidden = false;
        box.setAttribute('data-rating', rating);
        $('fbComment').focus();
        return;
      }
      if (e.target.id === 'fbSend') {
        var bx = document.querySelector('.fb-comment');
        sendFeedback(bx.getAttribute('data-rating'), $('fbComment').value.trim());
        return;
      }

      el = e.target.closest('#storageChips .chip');
      if (el) {
        var v = el.getAttribute('data-value');
        var already = el.classList.contains('selected');
        document.querySelectorAll('#storageChips .chip').forEach(function (c) { c.classList.remove('selected'); });
        // Tocar de novo no chip selecionado desseleciona.
        if (!already) el.classList.add('selected');
        state.storage = already ? null : v || null;
      }

      el = e.target.closest('#heldChips .chip');
      if (el) {
        var hv = el.getAttribute('data-value');
        var was = el.classList.contains('selected');
        document.querySelectorAll('#heldChips .chip').forEach(function (c) { c.classList.remove('selected'); });
        if (!was) el.classList.add('selected');
        state.held = was ? null : hv;
        $('heldYearsRow').hidden = state.held !== 'gt3y';
        if (state.held === 'gt3y') $('durationInput').focus();
      }
    });

    $('photoInput').addEventListener('change', function (e) { handlePhoto(e.target.files && e.target.files[0]); });
    // Feedback imediato ao tocar: o iOS pode demorar a abrir a câmara.
    $('photoArea').addEventListener('click', function () { $('photoArea').classList.add('pressed'); setTimeout(function () { $('photoArea').classList.remove('pressed'); }, 600); });
    $('analyzeBtn').addEventListener('click', startNewAnalysis);
    $('cancelAnalysisBtn').addEventListener('click', function () {
      if (state.running) state.running.controller.abort();
      goTo('adega');
    });
    $('startBtn').addEventListener('click', function () {
      try { localStorage.setItem('enologo_onboarded', '1'); } catch (e) {}
      Telemetry.track('onboarding_done', { lang: I18N.lang });
      goTo('adega');
    });
    $('continueBrowserBtn').addEventListener('click', function () {
      Telemetry.track('install_skipped', { variant: Install.variant() });
      afterInstallScreen();
    });
    $('androidInstallBtn').addEventListener('click', function () {
      Install.promptInstall().then(function (outcome) {
        Telemetry.track('install_prompt', { outcome: outcome });
        // Não seguimos para o onboarding no browser: o utilizador deve abrir o app.
        if (outcome === 'accepted') showInstall('android', true);
      });
    });
    $('copyLinkBtn').addEventListener('click', function () {
      var link = CFG.PUBLIC_URL + (EnologoAPI.groupCode() !== CFG.GROUP_CODE ? '?c=' + encodeURIComponent(EnologoAPI.groupCode()) : '');
      var done = function () { toast(t('link_copied')); Telemetry.track('link_copied', {}); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { prompt('', link); });
      else prompt('', link);
    });
    $('installFromSettings').addEventListener('click', function () { showInstall(Install.variant() === 'installed' ? 'ios' : Install.variant()); });
    $('searchInput').addEventListener('input', function (e) { state.query = e.target.value; renderAdega(); });
    $('exportBtn').addEventListener('click', exportData);
    $('deleteAllBtn').addEventListener('click', function () {
      if (!confirm(t('confirm_delete_all'))) return;
      Store.clearAll().then(function () {
        state.bottles = [];
        Telemetry.track('delete_all', {});
        toast(t('deleted_all'));
        goTo('adega');
      });
    });
    $('reloadBtn').addEventListener('click', applyUpdate);
    window.addEventListener('online', function () { updateOnline(); refreshStatus(); });
    window.addEventListener('offline', updateOnline);
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
