// Local capture tool: node tools/shoot.mjs <url> <outPrefix> [w,h ...] [--full] [--wait=ms] [--scroll=y]
import { chromium } from 'playwright-core';
const [url, out, ...rest] = process.argv.slice(2);
const flags = rest.filter((a) => a.startsWith('--'));
const sizes = rest.filter((a) => !a.startsWith('--')).map((s) => s.split(',').map(Number));
const opt = (k, d) => { const f = flags.find((x) => x.startsWith(`--${k}`)); return f ? (f.split('=')[1] ?? true) : d; };
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist'] });
for (const [w, h] of sizes.length ? sizes : [[1920, 1080]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: Number(opt('dpr', 1)), reducedMotion: opt('reduced') ? 'reduce' : 'no-preference', javaScriptEnabled: !opt('nojs') });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: 'networkidle' });
  const scroll = opt('scroll');
  if (scroll) { await page.evaluate((y) => { const el = y.startsWith('#') ? document.querySelector(y) : null; window.scrollTo(0, el ? el.getBoundingClientRect().top + scrollY : Number(y)); }, String(scroll)); }
  await page.waitForTimeout(Number(opt('wait', 2500)));
  await page.screenshot({ path: `${out}-${w}x${h}.png`, fullPage: !!opt('full') });
  if (logs.length) console.log(`[${w}x${h}]`, logs.join('\n'));
  await ctx.close();
}
await browser.close();
