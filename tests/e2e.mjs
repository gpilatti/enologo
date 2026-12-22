// Teste end-to-end com Playwright contra servidor estático + wrangler dev + mock.
// Pré-requisitos (ver CLAUDE.md, secção Testes):
//   MOCK_REVIEW=revise MOCK_REVIEW_DELAY=6000 node tests/mock-anthropic.mjs 9999
//   (cd worker && npx wrangler dev --port 8787)
//   python3 -m http.server 8080
// Uso: node tests/e2e.mjs [pasta-de-screenshots] [caminho-foto]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const out = process.argv[2] || '.';
const photo = process.argv[3];
const BASE = 'http://127.0.0.1:8080/?api=http://127.0.0.1:8787';
const log = (...a) => console.log('[e2e]', ...a);
const errors = [];
const variantOf = async (p) => {
  await p.waitForFunction(() => document.querySelectorAll('.install-variant:not([hidden])').length === 1);
  return p.locator('.install-variant:not([hidden])').getAttribute('data-variant');
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-PT' });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('dialog', (d) => d.accept());

process.on('unhandledRejection', (e) => { console.log('[e2e] FAIL', e.message.split('\n')[0]); console.log('[e2e] errors:', errors); process.exit(1); });

await page.goto(BASE);
await page.waitForSelector('#install.active');
log('install variant visible:', await variantOf(page));
await page.screenshot({ path: `${out}/01-install-ios.png` });

await page.click('#continueBrowserBtn');
await page.waitForSelector('#onboarding.active');
await page.screenshot({ path: `${out}/02-onboarding.png`, fullPage: true });
await page.click('#startBtn');
await page.waitForSelector('#adega.active');
await page.waitForSelector('#quotaPill:not([hidden])');
log('quota:', await page.textContent('#quotaPill'));
await page.screenshot({ path: `${out}/03-adega-vazia.png` });

await page.click('.fab');
await page.waitForSelector('#nova.active');
await page.setInputFiles('#photoInput', photo);
await page.waitForSelector('#photoPreview:not([hidden])');
await page.click('#storageChips .chip[data-value="cellar"]');
await page.click('#storageChips .chip[data-value="cellar"]'); // desseleciona
log('chip deselect ok:', (await page.locator('#storageChips .chip.selected').count()) === 0);
await page.click('#storageChips .chip[data-value="cellar"]');
await page.click('#heldChips .chip[data-value="gt3y"]');
log('years input shown for 3+:', await page.isVisible('#heldYearsRow'));
await page.click('#heldChips .chip[data-value="days"]');
log('years input hidden for days:', !(await page.isVisible('#heldYearsRow')));
await page.click('#questionChips [data-value="window"]');
assert.ok(await page.isDisabled('#analyzeBtn'), 'sem perguntas não há análise');
assert.ok(!(await page.isVisible('#windowInputs')), 'a guarda só aparece com a pergunta da janela');
for (const q of ['window', 'pairing', 'similar', 'price']) await page.click(`#questionChips [data-value="${q}"]`);
await page.screenshot({ path: `${out}/04-nova-preview.png`, fullPage: true });

await page.click('#analyzeBtn');
await page.waitForSelector('#analyzing.active');
await page.waitForSelector('#anQueries li');
await page.screenshot({ path: `${out}/05-analisar.png` });

// Fechar o app a meio (o pior caso de um telemóvel bloqueado): a análise
// continua no servidor e é retomada quando o app volta a abrir.
await page.goto('about:blank');
await page.waitForTimeout(2000);
await page.goto(BASE);
await page.waitForSelector('.bottle-card:not(.failed)', { timeout: 30000 });
log('resumed after reload:', await page.textContent('.bottle-card .name'));
await page.click('.bottle-card');
await page.waitForSelector('#ficha.active');
assert.equal(await page.locator('.thermo').count(), 4, 'um termómetro por resposta');
const checking = await page.getByText('está a confirmar a janela').isVisible();
log('review pending shown:', checking);
await page.screenshot({ path: `${out}/06-ficha.png`, fullPage: true });

// O comentário a meio sobrevive à chegada da revisão.
await page.click('[data-fb="down"]');
await page.fill('#fbComment', 'Janela parece longa');
await page.waitForFunction(() => !document.body.innerText.includes('está a confirmar a janela'), null, { timeout: 30000 });
assert.equal(await page.inputValue('#fbComment'), 'Janela parece longa');
log('after review:', await page.textContent('.wv-peak'), '|', await page.textContent('.thermo'));
await page.screenshot({ path: `${out}/06b-ficha-revista.png`, fullPage: true });
await page.click('#fbSend');
await page.waitForSelector('#feedbackBox .hint');

await page.click('#ficha .back-btn');
await page.waitForSelector('#adega.active');
await page.screenshot({ path: `${out}/07-adega.png` });

// Só preço, com a rede a cair durante a espera: não pode dar erro.
await page.click('.fab');
await page.setInputFiles('#photoInput', photo);
await page.waitForSelector('#photoPreview:not([hidden])');
await page.click('#questionChips [data-value="price"]');
await page.click('#questionChips [data-value="window"]');
await page.click('#analyzeBtn');
await page.waitForSelector('#anQueries li');
await page.route('**/analysis', (r) => r.abort());
await page.waitForTimeout(3000);
await page.unroute('**/analysis');
await page.waitForSelector('#ficha.active', { timeout: 30000 });
assert.equal(await page.locator('.thermo').count(), 1);
assert.equal(await page.locator('.window-viz').count(), 0);
log('price only:', await page.textContent('.price'));
await page.screenshot({ path: `${out}/06c-so-preco.png`, fullPage: true });
await page.click('#ficha .back-btn');
await page.waitForSelector('#adega.active');
await page.screenshot({ path: `${out}/07b-adega-2.png` });

// Inglês
await page.click('[data-go="settings"]');
await page.click('#settings [data-lang="en"]');
await page.screenshot({ path: `${out}/08-settings-en.png` });
await page.click('#settings .back-btn');
log('tab EN:', (await page.textContent('[data-tab="in_cellar"]')).trim());
await page.click('[data-tab="in_cellar"]');

// Offline: recarregar sem rede e a adega tem de aparecer
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();
await page.waitForSelector('#adega.active, #install.active');
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector('#install.active, #adega.active', { timeout: 10000 });
if (await page.isVisible('#continueBrowserBtn')) await page.click('#continueBrowserBtn');
await page.waitForSelector('#adega.active');
log('offline banner visible:', await page.isVisible('#offlineBanner'), 'cards:', await page.locator('.bottle-card').count());
await page.screenshot({ path: `${out}/09-offline.png` });
await ctx.setOffline(false);

// Telemetria chegou? Força flush e lê a fila local.
await page.evaluate(() => Telemetry.flush());
await page.waitForTimeout(800);
log('telemetry queue left:', await page.evaluate(() => JSON.parse(localStorage.getItem('enologo_telemetry_queue') || '[]').length));

// Desktop e Android
const desk = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await desk.goto(BASE);
await desk.waitForSelector('#install.active');
log('desktop variant:', await variantOf(desk));
await desk.screenshot({ path: `${out}/10-desktop-qr.png` });
const and = await browser.newContext({ ...devices['Pixel 7'] });
const ap = await and.newPage();
await ap.goto(BASE);
await ap.waitForSelector('#install.active');
log('android variant:', await variantOf(ap));
await ap.screenshot({ path: `${out}/11-android.png` });
const wa = await browser.newContext({ ...devices['iPhone 13'], userAgent: devices['iPhone 13'].userAgent + ' WhatsApp/24.1' });
const wp = await wa.newPage();
await wp.goto(BASE);
await wp.waitForSelector('#install.active');
log('whatsapp variant:', await variantOf(wp));
await wp.screenshot({ path: `${out}/12-inapp.png` });

log('errors:', errors.length ? errors : 'none');
await browser.close();
