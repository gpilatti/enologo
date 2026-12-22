// Telemetria anónima. Eventos vão para uma fila local e são enviados em lote
// para o Worker (POST /events). Nunca enviamos fotos, notas de guarda nem
// texto da ficha; só nomes de eventos e propriedades pequenas.
// Lista de eventos e propriedades: ver CLAUDE.md.
(function (root) {
  'use strict';

  var QUEUE_KEY = 'enologo_telemetry_queue';
  var MAX_QUEUE = 200;
  var flushing = false;

  function load() {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (e) { return []; }
  }
  function save(q) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch (e) {}
  }

  function clip(v) {
    if (typeof v === 'string') return v.slice(0, 300);
    return v;
  }

  function track(name, props) {
    var clean = {};
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined) return;
      clean[k] = clip(v);
    });
    var q = load();
    q.push({ name: name, ts: new Date().toISOString(), props: clean });
    save(q);
    if (q.length >= 10) flush();
  }

  function flush(useBeacon) {
    if (flushing || !navigator.onLine) return Promise.resolve();
    var q = load();
    if (!q.length) return Promise.resolve();
    var batch = q.slice(0, 50);
    var api = root.EnologoAPI;
    if (!api) return Promise.resolve();

    if (useBeacon && navigator.sendBeacon) {
      // sendBeacon não permite headers, por isso usamos fetch keepalive.
      try {
        fetch(api.base() + '/events', {
          method: 'POST', keepalive: true,
          headers: api.headers({ 'content-type': 'application/json' }),
          body: JSON.stringify({ events: batch }),
        }).catch(function () { save(batch.concat(load())); }); // não chegou: volta à fila
        save(q.slice(batch.length));
      } catch (e) {}
      return Promise.resolve();
    }

    flushing = true;
    return fetch(api.base() + '/events', {
      method: 'POST',
      headers: api.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ events: batch }),
    })
      .then(function (r) {
        if (r.ok) save(load().slice(batch.length));
      })
      .catch(function () {})
      .then(function () { flushing = false; });
  }

  // Erros JS não apanhados também contam como "erros que o utilizador enfrentou".
  root.addEventListener('error', function (e) {
    track('client_error', {
      error_type: 'js_error',
      message: String((e && e.message) || 'error'),
      source: String((e && e.filename) || '').split('/').pop() + ':' + ((e && e.lineno) || 0),
      screen: root.currentScreen || null,
    });
  });
  root.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    track('client_error', {
      error_type: 'unhandled_rejection',
      message: String((r && r.message) || r || 'rejection'),
      screen: root.currentScreen || null,
    });
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush(true);
  });
  root.addEventListener('online', function () { flush(); });

  root.Telemetry = { track: track, flush: flush };
})(window);
