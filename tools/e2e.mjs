// Browser checks against `astro preview` (default http://127.0.0.1:4322).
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
await page.evaluate(() => document.getElementById('open-source').scrollIntoView());
await page.waitForTimeout(800);
await page.focus('[data-contrib="1"] a');
check('constellation: keyboard focus on an entry lights its star', await page.evaluate(() => document.querySelector('[data-contrib="1"]').dataset.active === 'true'));
const lab = await page.evaluate(() => ({
  ranges: document.querySelectorAll('#lab input[type="range"], #lab fieldset, [data-lab-reset]').length,
  bh: [...document.querySelectorAll('#lab a')].some((a) => a.getAttribute('href') === '/lab/black-hole/'),
  demos: ['/lab/lorenz-attractor/', '/lab/mandelbulb/'].every((h) => document.querySelector(`#lab a[href="${h}"]`)),
  repos: ['https://github.com/phpont/DopeChaos', 'https://github.com/phpont/3d_fractal_rust'].every((h) => document.querySelector(`#lab a[href="${h}"]`)),
}));
check('lab: no sliders/reset/fieldsets on homepage', lab.ranges === 0, lab.ranges);
check('lab: no black-hole entry, demos and repos linked', !lab.bh && lab.demos && lab.repos, JSON.stringify(lab));
const lost = await page.evaluate(async () => {
  const c = document.querySelector('[data-universe] canvas');
  const ext = c.getContext('webgl2').getExtension('WEBGL_lose_context');
  ext.loseContext();
  await new Promise((r) => setTimeout(r, 300));
  const during = document.querySelector('.universe').dataset.state;
  ext.restoreContext();
  await new Promise((r) => setTimeout(r, 1500));
  return { during, after: document.querySelector('.universe').dataset.state };
});
check('context lost → fallback poster', lost.during === 'fallback', JSON.stringify(lost));
await page.click('[data-motion-toggle]');
check('pause control toggles', (await page.getAttribute('[data-motion-toggle]', 'aria-pressed')) === 'true');
await page.click('[data-motion-toggle]');
await ctx.close();
ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
page = await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 15000 });
const buffer = () => page.evaluate(() => { const c = document.querySelector('[data-universe] canvas'); return { w: c.width, h: c.height, stage: document.querySelector('.universe').getBoundingClientRect().height, vh: innerHeight }; });
const b0 = await buffer();
check('stage fills the viewport', Math.abs(b0.stage - b0.vh) < 1, JSON.stringify(b0));
await page.addStyleTag({ content: '.universe { height: 844px !important; }' });
await page.setViewportSize({ width: 390, height: 788 });
await page.waitForTimeout(400);
const b1 = await buffer();
check('browser chrome (innerHeight only) keeps the drawing buffer', b1.w === b0.w && b1.h === b0.h, JSON.stringify(b1));
await page.evaluate(() => document.head.lastElementChild?.remove());
await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(400);
const b2 = await buffer();
check('rotation resizes the drawing buffer', b2.w > b2.h, JSON.stringify(b2));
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

b = await launch();
ctx = await b.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
page = await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'load' });
const nojs = await page.evaluate(() => ({
  h1: document.querySelector('h1')?.innerText.replace(/\s+/g, ' ').trim(),
  h1Text: document.querySelector('h1')?.textContent.replace(/\s+/g, ' ').trim(),
  sections: [...document.querySelectorAll('h2')].map((h) => h.textContent.trim()),
  links: document.querySelectorAll('main a[href]').length,
  missing: ['#work', '/work/dopecam/', '/work/dopeflashcards/', '/open-source/rust-analyzer/', '/open-source/rust-compiler/', '/open-source/vector/', 'https://github.com/rust-lang/rust-analyzer/pull/23232', 'https://github.com/rust-lang/rust/pull/161793', 'https://github.com/vectordotdev/vector/pull/27244', '/lab/lorenz-attractor/', '/lab/mandelbulb/', 'mailto:paulohponta@gmail.com', 'https://github.com/phpont', 'https://www.linkedin.com/in/paulo-pontarolo/'].filter((h) => !document.querySelector(`a[href="${h}"]`)),
  poster: document.querySelector('.universe-poster img')?.complete,
}));
check('no-JS: h1 text is the full name', nojs.h1Text === 'Paulo Pontarolo', nojs.h1Text);
check('no-JS: all sections present', nojs.sections.length === 6, nojs.sections.join(' | '));
check('no-JS: every required destination is a real link', nojs.missing.length === 0, nojs.missing.join(', ') || `${nojs.links} links`);
check('no-JS: poster visible', nojs.poster);
await b.close();

b = await launch(['--disable-webgl', '--disable-webgl2']);
page = await b.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
check('WebGL disabled: fallback state, no page errors', (await page.evaluate(() => document.querySelector('.universe').dataset.state)) === 'fallback' && errs.length === 0, errs.join(';'));
await b.close();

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
