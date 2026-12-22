// Comunicação com o Worker: estado de quota, entrega de uma análise e consulta
// do seu estado. A análise corre no servidor; aqui só se pergunta por ela.
(function (root) {
  'use strict';

  var CFG = root.ENOLOGO_CONFIG;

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
      return ApiError(code, { status: res.status, detail: body.detail || txt.slice(0, 200) });
    });
  }

  function status() {
    return fetch(base() + '/status', { headers: headers() }).then(function (res) {
      if (!res.ok) return errorFromResponse(res).then(function (e) { throw e; });
      return res.json();
    });
  }

  function call(path, analysisId, body, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    return fetch(base() + path, {
      method: body ? 'POST' : 'GET',
      headers: headers(body ? { 'content-type': 'application/json', 'x-analysis-id': analysisId } : { 'x-analysis-id': analysisId }),
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
      .then(function (res) {
        if (!res.ok) return errorFromResponse(res).then(function (e) { throw e; });
        return res.json();
      })
      .catch(function (err) {
        throw err.code && err.info ? err : ApiError(navigator.onLine ? 'network' : 'offline', { detail: String(err.message) });
      })
      .finally(function () { clearTimeout(timer); });
  }

  // body: { image, context, questions, lang }. Repetir com o mesmo id é seguro.
  function submit(analysisId, body) { return call('/analyze', analysisId, body, 60000); }
  function analysis(analysisId) { return call('/analysis', analysisId, null, 15000); }

  root.EnologoAPI = {
    base: base,
    headers: headers,
    deviceId: deviceId,
    groupCode: groupCode,
    uuid: uuid,
    status: status,
    submit: submit,
    analysis: analysis,
  };
})(window);
