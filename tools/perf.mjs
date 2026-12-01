// Frame-time sampling on real GPU (headless Chrome + ANGLE/GL). node tools/perf.mjs <url> <w,h> [seconds]
import { chromium } from 'playwright-core';
const [url, size = '1920,1080', secs = '6'] = process.argv.slice(2);
const [w, h] = size.split(',').map(Number);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 20000 });
await page.waitForTimeout(1500);
const sample = (label, scrollFn) => page.evaluate(async ({ label, secs, scrollFn }) => {
  const f = scrollFn ? new Function('t', scrollFn) : null;
  const d = []; let last = performance.now(); const t0 = last;
  await new Promise((res) => { const loop = (now) => { d.push(now - last); last = now; if (f) f((now - t0) / 1000); if (now - t0 < secs * 1000) requestAnimationFrame(loop); else res(); }; requestAnimationFrame(loop); });
  d.shift(); d.sort((a, b) => a - b);
  const q = (p) => d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(2);
  return { label, frames: d.length, fps: (d.length / secs).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99), tier: window.__monument?.info().tier };
}, { label, secs: Number(secs), scrollFn });
const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
const results = [];
results.push(await sample('hero idle'));
results.push(await sample('full scroll journey', `scrollTo(0, ${H} * Math.min(1, t / ${secs}))`));
await page.evaluate(() => scrollTo(0, document.querySelector('#lab').getBoundingClientRect().top + scrollY + 50)); await page.waitForTimeout(800);
results.push(await sample('lab idle'));
console.table(results);
console.log(JSON.stringify(await page.evaluate(() => window.__monument.info())));
await browser.close();
