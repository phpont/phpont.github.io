// Renders the hero posters and OG image from the live renderer (dev server must be running).
// node tools/posters.mjs [baseUrl]
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const base = process.argv[2] ?? 'http://127.0.0.1:4321/';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist'] });
async function frame(w, h, dpr, out, { withText = false, quality = 0.84 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto(`${base}?capture&t=0&approach=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live', null, { timeout: 20000 });
  await page.evaluate(() => window.__monument.freeze(0));
  await page.waitForTimeout(600);
  if (withText) {
    await page.addStyleTag({ content: '.motion-toggle{display:none!important} .wm-sheen{display:none}' });
    await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
  } else {
    const url = await page.evaluate((q) => { window.__monument.renderOnce(); return document.querySelector('[data-universe] canvas').toDataURL('image/webp', q); }, quality);
    writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  }
  await ctx.close();
}
await frame(1920, 1080, 1, 'public/posters/hero-desktop.webp');
await frame(390, 844, 2, 'public/posters/hero-mobile.webp', { quality: 0.8 });
await frame(1200, 630, 1, 'public/og/home.jpg', { withText: true });
await browser.close();
