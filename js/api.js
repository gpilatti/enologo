// Comunicação com o Worker: estado de quota, análise em streaming (SSE) e
// continuação automática quando a API devolve stop_reason "pause_turn".
(function (root) {
  'use strict';

  var CFG = root.ENOLOGO_CONFIG;
  var ANALYSIS_TIMEOUT_MS = 180000; // 3 minutos sem terminar = timeout
  var IDLE_TIMEOUT_MS = 75000; // sem bytes durante 75 s = ligação morta
  var REVIEW_TIMEOUT_MS = 150000;

  function uuid() {
    if (root.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function deviceId() {
    var id = null;
    try { id = localStorage.getItem('enologo_device_id'); } catch (e) {}
    if (!id) {
      id = uuid();
      try { localStorage.setItem('enologo_device_id', id); } catch (e) {}
    }
    return id;
  }

  // O código de grupo vem do link (?c=XXX) e fica guardado. Se não houver,
  // usa o de config.js. No iOS o app instalado tem armazenamento separado do
  // Safari, mas como o default vive em config.js o utilizador nunca o escreve.
  function groupCode() {
    try {
      var p = new URLSearchParams(location.search).get('c');
      if (p && /^[A-Za-z0-9-]{3,32}$/.test(p)) localStorage.setItem('enologo_group_code', p.toUpperCase());
      return localStorage.getItem('enologo_group_code') || CFG.GROUP_CODE;
    } catch (e) {
      return CFG.GROUP_CODE;
    }
  }

  function base() { return CFG.API_BASE.replace(/\/$/, ''); }

  function headers(extra) {
    var h = {
      'x-group-code': groupCode(),
      'x-device-id': deviceId(),
      'x-app-version': CFG.APP_VERSION,
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function ApiError(code, info) {
    var e = new Error(code);
    e.code = code;
    e.info = info || {};
    return e;
  }

  function errorFromResponse(res) {
    return res.text().then(function (txt) {
      var body = {};
      try { body = JSON.parse(txt); } catch (e) {}
      var code = body.error || 'http_' + res.status;
      if (code === 'upstream') {
        if (res.status === 503 || body.status === 529) code = 'overloaded';
        else if (res.status === 429 || body.status === 429) code = 'overloaded';
        else code = 'upstream_' + (body.status || res.status);
      }
      return ApiError(code, { status: res.status, detail: body.detail || txt.slice(0, 200) });
    });
  }

  function status() {
    return fetch(base() + '/status', { headers: headers() }).then(function (res) {
      if (!res.ok) return errorFromResponse(res).then(function (e) { throw e; });
      return res.json();
    });
  }

  // Só considera código que chama web_search. Devolve as strings literais
  // que parecem frases de pesquisa (pelo menos duas palavras com letras).
  function queriesFromCode(code) {
    if (!/web_search/.test(code)) return [];
    var out = [];
    var re = /"((?:[^"\\\n]|\\.){6,140})"|'((?:[^'\\\n]|\\.){6,140})'/g;
    var m;
    while ((m = re.exec(code))) {
      var s = (m[1] || m[2] || '').trim();
      if (/[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ0-9]{2,}/.test(s) && !/[{}()=\[\]]|\\n|^query$/.test(s) && out.indexOf(s) < 0) out.push(s);
    }
    return out.slice(0, 8);
  }

  // ---------- SSE ----------

  // Reconstrói os content blocks a partir dos eventos, para poder (a) ler o
  // texto final e (b) reenviar a mensagem do assistente em caso de pause_turn.
  function newAccumulator() {
    return { blocks: [], partial: {}, stopReason: null, model: null };
  }

  function applyEvent(acc, ev, cb) {
    switch (ev.type) {
      case 'message_start':
        acc.model = ev.message && ev.message.model;
        break;
      case 'content_block_start': {
        var b = JSON.parse(JSON.stringify(ev.content_block));
        acc.blocks[ev.index] = b;
        if (b.type === 'server_tool_use' || b.type === 'tool_use') acc.partial[ev.index] = '';
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
          cb.onSources && cb.onSources(b.content.filter(function (r) { return r && r.url; }).map(function (r) {
            return { url: r.url, title: r.title || '' };
          }));
        }
        if (b.type === 'server_tool_use') cb.onStage && cb.onStage('search');
        if (b.type === 'text') cb.onStage && cb.onStage('write_maybe');
        break;
      }
      case 'content_block_delta': {
        var blk = acc.blocks[ev.index];
        var d = ev.delta || {};
        if (!blk) break;
        if (d.type === 'text_delta') {
          blk.text = (blk.text || '') + d.text;
          cb.onText && cb.onText(blk.text, ev.index);
        } else if (d.type === 'input_json_delta') {
          acc.partial[ev.index] = (acc.partial[ev.index] || '') + (d.partial_json || '');
        } else if (d.type === 'citations_delta') {
          blk.citations = blk.citations || [];
          blk.citations.push(d.citation);
        } else if (d.type === 'thinking_delta') {
          blk.thinking = (blk.thinking || '') + d.thinking;
        } else if (d.type === 'signature_delta') {
          blk.signature = d.signature;
        }
        break;
      }
      case 'content_block_stop': {
        var bb = acc.blocks[ev.index];
        if (bb && acc.partial[ev.index] != null) {
          try { bb.input = acc.partial[ev.index] ? JSON.parse(acc.partial[ev.index]) : {}; } catch (e) { bb.input = {}; }
          delete acc.partial[ev.index];
          // Com a pesquisa dinâmica (web_search_20260209), o modelo chama a
          // pesquisa dentro de código Python; tiramos as queries do código.
          if (bb.type === 'server_tool_use' && bb.name === 'code_execution' && bb.input && bb.input.code) {
            queriesFromCode(bb.input.code).forEach(function (q) { cb.onSearch && cb.onSearch(q); });
          }
          if (bb.type === 'server_tool_use' && bb.name === 'web_search' && bb.input && bb.input.query) {
            cb.onSearch && cb.onSearch(bb.input.query);
          }
        }
        break;
      }
      case 'message_delta':
        if (ev.delta && ev.delta.stop_reason) acc.stopReason = ev.delta.stop_reason;
        break;
      case 'error':
        throw ApiError(ev.error && ev.error.type === 'overloaded_error' ? 'overloaded' : 'stream_error', {
          detail: ev.error && ev.error.message,
        });
    }
  }

  function readStream(res, acc, cb, signal) {
    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buffer = '';
    var idleTimer;

    return new Promise(function (resolve, reject) {
      function armIdle() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(function () {
          try { reader.cancel(); } catch (e) {}
          reject(ApiError('timeout'));
        }, IDLE_TIMEOUT_MS);
      }
      if (signal) signal.addEventListener('abort', function () {
        clearTimeout(idleTimer);
        try { reader.cancel(); } catch (e) {}
        reject(ApiError('aborted'));
      });
      armIdle();

      function pump() {
        reader.read().then(function (r) {
          if (r.done) { clearTimeout(idleTimer); resolve(acc); return; }
          armIdle();
          buffer += decoder.decode(r.value, { stream: true });
          var idx;
          try {
            while ((idx = buffer.indexOf('\n\n')) >= 0) {
              var chunk = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              var line = chunk.split('\n').filter(function (l) { return l.indexOf('data:') === 0; })[0];
              if (!line) continue;
              var ev;
              try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
              applyEvent(acc, ev, cb);
            }
          } catch (e) {
            clearTimeout(idleTimer);
            try { reader.cancel(); } catch (e2) {}
            reject(e);
            return;
          }
          pump();
        }, function (err) {
          clearTimeout(idleTimer);
          reject(signal && signal.aborted ? ApiError('aborted') : ApiError('network', { detail: String(err && err.message) }));
        });
      }
      pump();
    });
  }

  function postJSON(path, analysisId, body, signal) {
    return fetch(base() + path, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/json', 'x-analysis-id': analysisId }),
      body: JSON.stringify(body),
      signal: signal,
    }).catch(function (err) {
      if (signal && signal.aborted) throw ApiError('aborted');
      throw ApiError(navigator.onLine ? 'network' : 'offline', { detail: String(err && err.message) });
    });
  }

  // Corre a pesquisa (phase "research") ou o aprofundamento pedido pelo
  // enólogo-chefe (phase "deepen", com opts.priorBlocks, opts.requests e
  // opts.issues). cb: onStage, onSearch, onSources, onText.
  // Devolve { text, lastText, blocks, stopReason, model, searches }.
  function analyze(opts, cb) {
    cb = cb || {};
    var controller = new AbortController();
    var overall = setTimeout(function () { controller.abort('timeout'); }, ANALYSIS_TIMEOUT_MS);
    if (opts.signal) opts.signal.addEventListener('abort', function () { controller.abort(); });

    var userMsg = {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: opts.imageBase64 } },
        { type: 'text', text: opts.userText },
      ],
    };
    var assistantSoFar = [];
    var searches = 0;
    var seen = {};
    var wrappedCb = Object.assign({}, cb, {
      onSearch: function (q) {
        var k = String(q).toLowerCase();
        if (seen[k]) return;
        seen[k] = true;
        searches++;
        cb.onSearch && cb.onSearch(q);
      },
    });

    var deepen = opts.phase === 'deepen';

    function attempt(retry) {
      var body;
      if (deepen) {
        body = {
          phase: 'deepen',
          lang: opts.lang,
          messages: [userMsg, { role: 'assistant', content: opts.priorBlocks }],
          requests: opts.requests,
          issues: opts.issues || [],
          continuation: assistantSoFar.length ? assistantSoFar : null,
        };
      } else {
        var messages = [userMsg];
        if (assistantSoFar.length) messages.push({ role: 'assistant', content: assistantSoFar });
        body = { messages: messages, lang: opts.lang };
      }
      return postJSON('/analyze', opts.analysisId, body, controller.signal).then(function (res) {
        if (!res.ok) {
          return errorFromResponse(res).then(function (err) {
            // Uma nova tentativa automática para sobrecarga, com espera.
            if (err.code === 'overloaded' && retry < 1) {
              cb.onStage && cb.onStage('retry');
              return new Promise(function (r) { setTimeout(r, 5000); }).then(function () { return attempt(retry + 1); });
            }
            throw err;
          });
        }
        cb.onStage && cb.onStage('identify');
        var acc = newAccumulator();
        return readStream(res, acc, wrappedCb, controller.signal).then(function () {
          var blocks = acc.blocks.filter(Boolean);
          if (acc.stopReason === 'pause_turn') {
            assistantSoFar = assistantSoFar.concat(blocks);
            return attempt(0);
          }
          var all = assistantSoFar.concat(blocks);
          var texts = all.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text || ''; });
          return {
            // O JSON pode vir partido em vários blocos de texto (citações).
            text: texts.join(''),
            lastText: texts[texts.length - 1] || '',
            blocks: all,
            stopReason: acc.stopReason,
            model: acc.model,
            searches: searches,
          };
        });
      });
    }

    return attempt(0).then(
      function (r) { clearTimeout(overall); return r; },
      function (e) {
        clearTimeout(overall);
        if (e && e.code === 'aborted' && controller.signal.reason === 'timeout') throw ApiError('timeout');
        throw e;
      },
    );
  }

  // Revisão do enólogo-chefe. A resposta vem em JSON estruturado (o Worker
  // pede output_config.format), em streaming. Devolve { text, stopReason, model }.
  function review(opts, cb) {
    cb = cb || {};
    var controller = new AbortController();
    var overall = setTimeout(function () { controller.abort('timeout'); }, REVIEW_TIMEOUT_MS);
    if (opts.signal) opts.signal.addEventListener('abort', function () { controller.abort(); });
    var body = {
      lang: opts.lang,
      image: { media_type: 'image/jpeg', data: opts.imageBase64 },
      context: opts.context,
      draft: opts.draft,
    };
    return postJSON('/review', opts.analysisId, body, controller.signal)
      .then(function (res) {
        if (!res.ok) return errorFromResponse(res).then(function (e) { throw e; });
        var acc = newAccumulator();
        // onText não é passado: o JSON da revisão não é para mostrar a meio.
        return readStream(res, acc, { onStage: cb.onStage }, controller.signal).then(function () {
          var text = acc.blocks.filter(function (b) { return b && b.type === 'text'; }).map(function (b) { return b.text || ''; }).join('');
          return { text: text, stopReason: acc.stopReason, model: acc.model };
        });
      })
      .then(
        function (r) { clearTimeout(overall); return r; },
        function (e) {
          clearTimeout(overall);
          if (e && e.code === 'aborted' && controller.signal.reason === 'timeout') throw ApiError('timeout');
          throw e;
        },
      );
  }

  root.EnologoAPI = {
    review: review,
    base: base,
    headers: headers,
    deviceId: deviceId,
    groupCode: groupCode,
    uuid: uuid,
    status: status,
    analyze: analyze,
  };
})(window);
