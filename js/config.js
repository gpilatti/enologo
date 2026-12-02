// Configuração do app. Único ficheiro a mexer para apontar para outro Worker
// ou rodar o código de grupo.
window.ENOLOGO_CONFIG = {
  APP_VERSION: '2.0.0',
  // URL do Cloudflare Worker (sem barra final). Ver docs/DEPLOY.md.
  API_BASE: 'https://enologo-api.REPLACE_WITH_SUBDOMAIN.workers.dev',
  // Código de grupo por omissão. O link partilhado pode trazer outro (?c=XXXX),
  // que tem prioridade. Não é um segredo: é um interruptor para cortar acesso.
  GROUP_CODE: 'VINHO26',
  // URL público do app, usado no QR code e no botão "copiar link".
  PUBLIC_URL: 'https://gpilatti.github.io/enologo/',
  // Contacto mostrado quando a quota ou o orçamento acabam. Vazio = só grupo.
  CONTACT_EMAIL: '',
  CONTACT_NAME: 'Gustavo',
};

// Permite testar localmente contra um Worker em `wrangler dev` sem editar o
// ficheiro: abrir com ?api=http://localhost:8787
(function () {
  try {
    var p = new URLSearchParams(location.search);
    var api = p.get('api');
    if (api && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(api)) {
      localStorage.setItem('enologo_api_override', api);
    }
    var o = localStorage.getItem('enologo_api_override');
    if (o) window.ENOLOGO_CONFIG.API_BASE = o;
  } catch (e) {}
})();
