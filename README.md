# phpont.github.io

Personal portfolio of Paulo Pontarolo, published at <https://phpont.github.io/>.

A static Astro site with a single persistent WebGL 2 renderer (Three.js) behind the editorial HTML. Every page is complete,
indexable HTML; the 3D layer is progressive enhancement and the site works without JavaScript or WebGL.

## Commands

Requires Node ≥ 22.23.4 (Astro 7); CI uses Node 26.

| Command | What it does |
| --- | --- |
| `npm ci` | Install from the lockfile |
| `npm run dev` | Dev server (`npm run dev -- --host 127.0.0.1 --port 4321`) |
| `npm run check` | `astro check` + TypeScript |
| `npm test` | Unit tests: Lorenz RK4 and black hole optics against independent references, quality controller, layout, GLSL portability |
| `npm run build` | Static build into `dist/` |
| `npm run test:dist` | Static checks on `dist/`: one h1 per page, canonicals, OG, JSON-LD, internal links, sitemap, robots, no navigation bar |
| `npm run preview` | Serve `dist/` locally |
| `npm run test:e2e` | Browser checks against a running preview (deep links, 404, no-JS, WebGL off, reduced motion, keyboard, overflow 320–3440 px). Uses `playwright-core` with a local Chrome |

`node tools/posters.mjs` regenerates the hero posters and the OG image from the running dev server, so the static
frame always matches the renderer.

## Structure

```text
src/
  pages/            index, work/*, open-source/[slug], lab/*, 404
  content/          evidence.ts — the single inventory of public claims (verified date included)
  layouts/          Base (SEO, JSON-LD), Article
  components/       Wordmark (SVG from Martian Grotesk outlines), Footer, LabPage
  styles/           global tokens and type, home, article
  experience/
    boot.ts         critical, non-graphical client code; lazy-loads the runtime only when WebGL 2 exists
    runtime/        universe (renderer, pipeline, lifecycle), timeline (scroll → shots), quality tiers, passes
    scenes/         product models and environment (products), constellation and shared helpers (structures)
    shaders/        black hole optics, Mandelbulb, horizon, particles
    math/           Lorenz RK4 (ported from DopeChaos), geodesic reference used by the tests
    lab/            standalone viewers for /lab/ pages
public/             posters, OG image, favicons, robots.txt, and pre-existing static endpoints (kept byte-identical)
tools/              dist checks, browser checks, posters, wordmark generation
```

## Credits and licenses

- Martian Grotesk — The Martian Grotesk Project Authors, SIL OFL 1.1 (no Reserved Font Name). Subset and axis-limited for the web; the wordmark path is derived from its outlines (`tools/wordmark.py`).
- Inter — The Inter Project Authors, SIL OFL 1.1 (unmodified Latin file from Fontsource).
- Three.js — MIT.
- Lorenz integrator ported from [DopeChaos](https://github.com/phpont/DopeChaos); Mandelbulb distance estimator ported from [3d_fractal_rust](https://github.com/phpont/3d_fractal_rust) (same author).
- The black hole shader, noise and starfield are original to this repository.
