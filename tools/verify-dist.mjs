// Static checks over dist/: headings, canonicals, OG, JSON-LD, internal links, sitemap, robots, no navbar.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const DIST = 'dist';
const ORIGIN = 'https://phpont.github.io';
const pages = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (!p.includes('epic-research')) walk(p); } else if (f.endsWith('.html')) pages.push(p); } };
walk(DIST);
const errors = [];
const err = (p, m) => errors.push(`${p}: ${m}`);
const resolve = (href) => { const u = href.split('#')[0].split('?')[0]; if (!u) return true; const p = join(DIST, u); return existsSync(p) && statSync(p).isFile() ? true : existsSync(join(p, 'index.html')); };
for (const p of pages) {
  const html = readFileSync(p, 'utf8');
  const route = '/' + p.slice(DIST.length + 1).replace(/index\.html$/, '').replace(/\.html$/, '/');
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) err(route, `expected 1 h1, found ${h1}`);
  if (/<nav[\s>]|role="navigation"|hamburger|navbar/i.test(html)) err(route, 'navigation element found');
  if (!html.includes('<html lang="en"')) err(route, 'missing lang=en');
  const canon = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (!p.endsWith('404.html')) {
    if (canon !== ORIGIN + route) err(route, `canonical ${canon}`);
    if (/name="robots" content="noindex"/.test(html)) err(route, 'unexpected noindex');
  }
  for (const k of ['og:title', 'og:description', 'og:image', 'twitter:card']) if (!html.includes(`"${k}"`)) err(route, `missing ${k}`);
  const og = html.match(/property="og:image" content="([^"]+)"/)?.[1];
  if (og && !resolve(og.replace(ORIGIN, ''))) err(route, `og image missing ${og}`);
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]); } catch { err(route, 'invalid JSON-LD'); } }
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const h = m[1];
    if (/^(https?:|mailto:|data:|#)/.test(h)) continue;
    if (!resolve(h)) err(route, `broken internal link ${h}`);
    else if (h.startsWith('/') && !h.includes('.') && !h.endsWith('/')) err(route, `no trailing slash ${h}`);
  }
  const titles = html.match(/<title>([^<]+)<\/title>/)?.[1];
  if (!titles) err(route, 'missing title');
}
const sm = readFileSync(join(DIST, 'sitemap-0.xml'), 'utf8');
for (const loc of sm.matchAll(/<loc>([^<]+)<\/loc>/g)) if (!resolve(loc[1].replace(ORIGIN, ''))) err('sitemap', `dead ${loc[1]}`);
if (/404|epic-research|\/dev\//.test(sm)) err('sitemap', 'non-public route listed');
if (!readFileSync(join(DIST, 'robots.txt'), 'utf8').includes(`Sitemap: ${ORIGIN}/sitemap-index.xml`)) err('robots', 'sitemap line');
const titles = pages.map((p) => readFileSync(p, 'utf8').match(/<title>([^<]+)/)?.[1]);
if (new Set(titles).size !== titles.length) err('titles', 'duplicate titles');
console.log(`pages: ${pages.length}, errors: ${errors.length}`);
errors.forEach((e) => console.log(' -', e));
process.exit(errors.length ? 1 : 0);
