// Measures WCAG contrast of every visible text element against the rendered 3D background.
// Background = same frame with text made transparent (shadows included as rendered protection is
// intentionally removed, so the result is conservative). node tools/contrast-audit.mjs <url> <w,h>
import { chromium } from 'playwright-core';
import { PNG } from './png-lite.mjs';
const [url, size = '1920,1080'] = process.argv.slice(2);
const [w, h] = size.split(',').map(Number);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=gl', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
await page.goto(`${url}?capture&t=4`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('.universe')?.dataset.state === 'live');
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ids = ['top', 'about', 'experience', 'work', 'open-source', 'lab', 'contact'];
const fails = []; let checked = 0; let worst = 99;
for (const id of ids) {
  for (const off of [40, 600]) {
    await page.evaluate(({ id, off }) => scrollTo(0, id === 'top' ? 0 : document.getElementById(id).getBoundingClientRect().top + scrollY + off), { id, off });
    await page.waitForTimeout(900);
    const items = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('main p, main h1 .hero-first, main h2, main h3, main a, main li, main legend, main label, .motion-toggle, main output')) {
        if (el.children.length && !['A', 'P', 'LABEL'].includes(el.tagName)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.bottom < 0 || r.top > innerHeight || r.height > innerHeight) continue;
        const cs = getComputedStyle(el);
        const m = cs.color.match(/\d+(\.\d+)?/g).map(Number);
        const px = parseFloat(cs.fontSize); const wt = Number(cs.fontWeight);
        const large = px >= 24 || (px >= 18.66 && wt >= 700);
        out.push({ text: el.textContent.trim().slice(0, 40), x: r.left, y: r.top, w: r.width, h: r.height, color: m.slice(0, 3), large });
      }
      return out;
    });
    await page.addStyleTag({ content: 'main *, .motion-toggle, .motion-toggle *{color:transparent!important;text-shadow:none!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important} .wordmark{opacity:0} .text-link{background:none!important} main input{opacity:0} main *{border-color:transparent!important;background-image:none!important}' }).then((h) => h.evaluate((n) => n.setAttribute('data-audit', '')));
    await page.evaluate(() => window.__monument.renderOnce());
    await page.waitForTimeout(150);
    const png = PNG.read(await page.screenshot());
    await page.evaluate(() => document.querySelectorAll('style[data-audit]').forEach((s) => s.remove()));
    for (const it of items) {
      const lums = [];
      for (let y = Math.max(0, Math.floor(it.y)); y < Math.min(png.height, it.y + it.h); y += 2)
        for (let x = Math.max(0, Math.floor(it.x)); x < Math.min(png.width, it.x + it.w); x += 2) { const i = (y * png.width + x) * 4; lums.push(L(png.data[i], png.data[i + 1], png.data[i + 2])); }
      if (!lums.length) continue;
      lums.sort((a, b) => a - b);
      const bg = lums[Math.floor(lums.length * 0.95)];
      const fg = L(...it.color);
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      const need = it.large ? 3 : 4.5;
      checked++; worst = Math.min(worst, ratio);
      if (ratio < need) fails.push({ id, off, text: it.text, ratio: +ratio.toFixed(2), need });
    }
  }
}
console.log(JSON.stringify({ viewport: size, checked, worst: +worst.toFixed(2), failures: fails.length }));
if (fails.length) console.table(fails.slice(0, 40));
await browser.close();
