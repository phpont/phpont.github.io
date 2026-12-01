// GPU time per frame (timer queries) per chapter. node tools/gpu-perf.mjs <url> <w,h> [dpr]
import { chromium } from 'playwright-core';
const [url, size = '1920,1080', dpr = '1'] = process.argv.slice(2);
const [w, h] = size.split(',').map(Number);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(dpr) });
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 20000 });
const ids = ['top', 'about', 'experience', 'work', 'open-source', 'lab', 'contact'];
const rows = [];
for (const id of ids) {
  await page.evaluate((id) => scrollTo(0, id === 'top' ? 0 : document.getElementById(id).getBoundingClientRect().top + scrollY + 40), id);
  await page.waitForTimeout(700);
  await page.evaluate(() => window.__monument.info().resetGpu);
  await page.waitForTimeout(3000);
  const i = await page.evaluate(() => window.__monument.info());
  rows.push({ chapter: id, tier: i.tier, ...i.gpuMs });
}
console.table(rows);
await browser.close();
