// Captures every chapter and transition at 0/25/50/75/100%.
// node tools/journey.mjs <url> <outDir> <w,h> [--dpr=1] [--only=chapters|transitions] [--t=4]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const [url, out, size, ...flags] = process.argv.slice(2);
const flag = (k, d) => { const f = flags.find((x) => x.startsWith(`--${k}=`)); return f ? f.split('=')[1] : d; };
const [w, h] = size.split(',').map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: Number(flag('dpr', 1)) });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.text()); });
page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
await page.goto(`${url}${url.includes('?') ? '&' : '?'}capture&t=${flag('t', 4)}`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 20000 });
const tops = await page.evaluate(() => [...document.querySelectorAll('[data-chapter]')].map((s) => s.getBoundingClientRect().top + scrollY));
const names = ['monument', 'formation', 'systems', 'exhibition', 'constellation', 'complexity', 'horizon'];
const only = flag('only', 'all');
const shot = async (y, name) => {
  await page.evaluate((y) => window.scrollTo(0, y), y);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}.png` });
};
for (let k = 0; k < tops.length; k++) {
  if (only !== 'transitions') await shot(Math.max(0, k === 0 ? 0 : tops[k] + 40), `${String(k + 1).padStart(2, '0')}-${names[k]}`);
  if (only !== 'chapters' && k > 0) {
    const start = tops[k] - 0.85 * h;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) await shot(start + f * 0.7 * h, `t${k}-${names[k - 1]}-to-${names[k]}-${f * 100}`);
  }
}
console.log(JSON.stringify(await page.evaluate(() => window.__monument?.info())));
if (logs.length) console.log(logs.join('\n'));
await browser.close();
