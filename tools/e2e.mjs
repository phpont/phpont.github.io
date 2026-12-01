// End-to-end checks against the static build served by `astro preview` (default http://127.0.0.1:4322).
import { chromium } from 'playwright-core';
const base = process.argv[2] ?? 'http://127.0.0.1:4322';
const launch = (args = []) => chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist', ...args] });
const results = [];
const check = (name, ok, detail = '') => results.push({ check: name, ok: ok ? 'PASS' : 'FAIL', detail: String(detail).slice(0, 90) });
const routes = ['/', '/work/dopecam/', '/work/dopeflashcards/', '/open-source/rust-analyzer/', '/open-source/rust-compiler/', '/open-source/vector/', '/lab/black-hole/', '/lab/lorenz-attractor/', '/lab/mandelbulb/'];

let b = await launch();
let ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
let page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && !page.url().includes('/nope/') && consoleErrors.push(`${page.url()} ${m.text()}`));
page.on('pageerror', (e) => consoleErrors.push(`${page.url()} ${e.message}`));
const failedReq = [];
page.on('requestfailed', (r) => failedReq.push(r.url()));
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/nope')) failedReq.push(`${r.status()} ${r.url()}`); });
for (const r of routes) {
  const res = await page.goto(base + r, { waitUntil: 'networkidle' });
  check(`deep link ${r}`, res.status() === 200, res.status());
}
const external = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((u) => !u.startsWith(location.origin)));
const r404 = await page.goto(base + '/nope/', { waitUntil: 'domcontentloaded' });
check('unknown route returns 404', r404.status() === 404, r404.status());
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 15000 }).then(() => check('WebGL universe goes live', true), () => check('WebGL universe goes live', false));
check('no horizontal scroll 1920', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await page.keyboard.press('Tab');
check('skip link first in tab order and visible on focus', await page.evaluate(() => document.activeElement?.classList.contains('skip-link') && document.activeElement.getBoundingClientRect().top >= 0));
await page.click('.hero-cta');
await page.waitForTimeout(1200);
check('"Explore my work" anchor reaches #work', await page.evaluate(() => Math.abs(document.getElementById('work').getBoundingClientRect().top) < 40 && location.hash === '#work'));
await page.goBack();
await page.waitForTimeout(400);
check('history back returns to top', await page.evaluate(() => location.hash === '' ));
// constellation keyboard selection
await page.evaluate(() => document.getElementById('open-source').scrollIntoView());
await page.waitForTimeout(800);
await page.focus('[data-focus-node="1"]');
await page.keyboard.press('Enter');
check('constellation selection via keyboard', await page.evaluate(() => document.querySelector('[data-contrib="1"]').dataset.active === 'true' && document.querySelector('[data-focus-node="1"]').getAttribute('aria-pressed') === 'true'));
// pause control
await page.click('[data-motion-toggle]');
check('pause control toggles', (await page.getAttribute('[data-motion-toggle]', 'aria-pressed')) === 'true');
await page.click('[data-motion-toggle]');
// mobile
await ctx.close();
for (const [w, h] of [[320, 568], [360, 800], [390, 844], [768, 1024], [1366, 768], [3440, 1440]]) {
  ctx = await b.newContext({ viewport: { width: w, height: h } });
  page = await ctx.newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  const m = await page.evaluate(() => {
    const wm = document.querySelector('.wordmark').getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth > innerWidth, wmRight: wm.right, vw: innerWidth, wmLeft: wm.left };
  });
  check(`${w}x${h}: no horizontal scroll, wordmark inside viewport`, !m.overflow && m.wmRight <= m.vw && m.wmLeft >= 0, JSON.stringify(m));
  await ctx.close();
}
await b.close();

// JavaScript disabled: content and links still there.
b = await launch();
ctx = await b.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
page = await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'load' });
const nojs = await page.evaluate(() => ({
  h1: document.querySelector('h1')?.innerText.replace(/\s+/g, ' ').trim(),
  h1Text: document.querySelector('h1')?.textContent.replace(/\s+/g, ' ').trim(),
  sections: [...document.querySelectorAll('h2')].map((h) => h.textContent.trim()),
  links: document.querySelectorAll('main a[href]').length,
  poster: document.querySelector('.universe-poster img')?.complete,
}));
check('no-JS: h1 text is the full name', nojs.h1Text === 'Paulo Pontarolo', nojs.h1Text);
check('no-JS: all sections present', nojs.sections.length === 6, nojs.sections.join(' | '));
check('no-JS: links present', nojs.links > 25, nojs.links);
check('no-JS: poster visible', nojs.poster);
await b.close();

// WebGL unavailable: poster stays, no errors, content intact.
b = await launch(['--disable-webgl', '--disable-webgl2']);
page = await b.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
check('WebGL disabled: fallback state, no page errors', (await page.evaluate(() => document.querySelector('.universe').dataset.state)) === 'fallback' && errs.length === 0, errs.join(';'));
await b.close();

// Reduced motion: renders, sheen hidden, no continuous animation required.
b = await launch();
ctx = await b.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
page = await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 15000 }).catch(() => {});
check('reduced motion: sheen hidden', await page.evaluate(() => getComputedStyle(document.querySelector('.wm-sheen')).display === 'none'));
check('reduced motion: content not hidden by reveal', await page.evaluate(() => [...document.querySelectorAll('[data-reveal]')].every((e) => e.dataset.reveal !== 'pending')));
await b.close();

check('no console/page errors on routes', consoleErrors.length === 0, consoleErrors.join(' ; '));
check('no failed/4xx requests', failedReq.length === 0, failedReq.join(' ; '));
check('no third-party requests', external.length === 0, external.join(' ; '));
console.table(results);
process.exit(results.some((r) => r.ok === 'FAIL') ? 1 : 0);
