// Teste end-to-end com Playwright contra servidor estático + wrangler dev + mock.
// Pré-requisitos (ver CLAUDE.md, secção Testes):
//   node tests/mock-anthropic.mjs 9999
//   (cd worker && npx wrangler dev --port 8787)
//   python3 -m http.server 8080
// Uso: node tests/e2e.mjs [pasta-de-screenshots] [caminho-foto]
import { createRequire } from 'node:module';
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
await page.screenshot({ path: `${out}/04-nova-preview.png`, fullPage: true });

await page.click('#analyzeBtn');
await page.waitForSelector('#analyzing.active');
await page.waitForSelector('#anQueries li');
await page.waitForSelector('#anPeek:not([hidden])', { timeout: 20000 });
await page.screenshot({ path: `${out}/05-analisar-stream.png` });
// A revisão pode acabar antes de a apanharmos (mock rápido): aceita os dois estados.
await page.waitForSelector('#stReview.active, #ficha.active', { state: 'attached', timeout: 30000 });
if (await page.$('#stReview.active')) {
  log('review stage note:', await page.textContent('#anReviewNote'));
  await page.screenshot({ path: `${out}/05b-revisao.png` });
}
await page.waitForSelector('#ficha.active', { timeout: 60000 });
await page.screenshot({ path: `${out}/06-ficha.png`, fullPage: true });
log('ficha title:', await page.textContent('#fichaContent h2'));
log('window rel:', await page.textContent('.wv-rel'));
log('badge:', await page.textContent('.confidence-badge'), '| reviewed tag:', await page.isVisible('.reviewed-tag'));
log('review card:', (await page.textContent('#fichaContent .section:has(h3) >> nth=1')).slice(0, 160).replace(/\s+/g, ' '));
log('insufficient banner:', await page.isVisible('.insufficient-card'));
log('deepen queries seen:', await page.locator('#anDeepenQueries li').count());

await page.click('[data-fb="down"]');
await page.fill('#fbComment', 'Janela parece longa');
await page.click('#fbSend');
await page.waitForSelector('#feedbackBox .hint');

await page.click('#ficha .back-btn');
await page.waitForSelector('#adega.active');
await page.screenshot({ path: `${out}/07-adega.png` });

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
