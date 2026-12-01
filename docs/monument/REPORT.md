# Black Signal / Monument — implementation report

Local implementation of RFC-001. Nothing was committed, staged, pushed or deployed. Date: 2026-12-01.

## Baseline (G0)

- Repository cloned into the empty workspace from `https://github.com/phpont/phpont.github.io.git`. HEAD `2835cbef295ac8aac72c8ca6ddaf7f35e672965a` ("Atualiza textos do portfólio"), clean status.
- Original stack: Vite SPA, React 18, R3F 8, Drei 9, Three 0.164; `index.html` with an empty `#root`.
- Reproduced defects: every section below the hero was invisible in a full-page capture (IntersectionObserver reveal at a 0.52 threshold, content at opacity 0 until scrolled); empty HTML without JS; hero positioned the person as "Offensive Security".
- `public/epic-research/**` and `public/.well-known/discord` are live static endpoints. They are kept byte-identical (sha256 verified after build) and are not in the sitemap.

## Architecture (G1)

- Astro 7 static output, `trailingSlash: 'always'`, `@astrojs/sitemap`. Ten HTML pages, real 404.
- React, R3F and Drei were removed. The experience is one imperative render loop on one canvas; a reconciler added no value and cost ~45 KiB gz. Controls are plain HTML.
- `boot.ts` (2.7 KiB gz) runs on the homepage: reveal, pause control, constellation/lab wiring, and a lazy `import()` of the runtime only when WebGL 2 exists, after first paint. Lab pages load their own small viewer.
- Workflow updated locally only: Node 26, `npm test` and `npm run test:dist` before upload. Not executed remotely.

## Optics (G2) — decision and limits

- Chosen: per-pixel RK4 integration of the Schwarzschild null geodesic in Cartesian form (`x″ = −1.5 h² x / r⁵`, Rs = 1), adaptive step ∝ r, thin disk shaded at every plane crossing, procedural starfield sampled by final direction.
- Bruneton (BSD-3) was studied, not adopted: its strength is LUT-based starfield filtering with large star textures; this site uses a procedural sky, so direct integration was simpler to control and needs no external assets. **Partial gate:** a frame-equivalent bench comparing three implementations was not built; the decision rests on the reasoning above and on measured cost of the chosen method only.
- Approximations, stated honestly: no Kerr spin; Doppler beaming and gravitational redshift mixed in at 32 % for the palette; disk brightness is a thin-disk falloff, not radiative transfer.

## Visual pipeline (after the polish round)

1. Optic pass (black hole, Mandelbulb, horizon) into a half-float target at 0.45–0.7 of the main resolution; alpha carries the shadow mask.
2. Main scene (particles, solids, connectors) composed in linear HDR into a **4× MSAA** half-float target.
3. **Threshold bloom** (UnrealBloom, threshold 0.85, radius 0.12) on a soft-shouldered HDR signal.
4. **Shadow restore**: the shadow mask darkens the frame again after bloom, so the halo never fills the event-horizon shadow (bloom had made it read as a lit sphere).
5. **Editorial quiet zones**: every visible text block sends its rectangle; luminance behind it is compressed with a zone-strength knee (`c *= knee / (knee + L)`), with a soft falloff and ordered dither. No panels or boxes.
6. **ACES** tone mapping and sRGB conversion once (OutputPass). AgX was compared on the same frame and rejected: lifted blacks, greyer disk (`tonemapping-aces-vs-agx.jpg`).

SSAO/GTAO was not added: the scene is mostly emissive or additive against a void, and contact between solids is carried by the titanium decks and the key light; the cost would buy little. Fog toward the void separates planes in the surface shader.

## Materials and objects

- One surface shader for Obsidian (metal ≈ 0) and Lunar Titanium (metal ≈ 1): Schlick Fresnel, a procedural environment with one key light in the direction of the black hole's glow, an overhead softbox and a cool fill, so reflections agree across chapters.
- Experience: bevelled obsidian slabs (RoundedBox) on titanium decks, titanium connector rods with traveling light pulses, a single strip-light seam per slab instead of wireframes.
- Selected work: phone with glass face and titanium lens ring; monitor with titanium bezel, neck, base and dark glass receiving the stream; titanium-frost cards for DopeFlashCards. The particle stream runs from the lens to the screen. Labelled as conceptual in the case studies; no interface is simulated.
- Particles now gather as dust behind solids (never over their faces) and dim where solids carry the chapter.
- Constellation: smaller cores, thin rings, lines that fade near nodes.

## Legibility evidence

`tools/contrast-audit.mjs` renders each chapter twice (with text, then with text transparent and borders hidden), takes the 95th-percentile background luminance under every text element and computes the WCAG ratio against its color. Text shadows are excluded, so the result is conservative.

| Viewport | Elements | Failures | Worst ratio |
| --- | --- | --- | --- |
| 360 × 800 | 84 | 0 | 4.71 |
| 390 × 844 | 89 | 0 | 5.15 |
| 1366 × 768 | 131 | 0 | 5.64 |
| 1920 × 1080 | 169 | 0 | 4.08 (large heading, needs 3.0) |
| 2560 × 1440 | 193 | 0 | 5.32 |

Not covered: the SVG wordmark itself (white on a locally darkened field), transient frames mid-transition.

## Performance (GTX 1070, Chrome 158 headless, ANGLE/GL, 1920 × 1080, DPR 1, Cinematic tier)

GPU time per frame via `EXT_disjoint_timer_query_webgl2` (dev builds only), ~180 frames per chapter:

| Chapter | p50 ms | p95 ms | p99 ms | 390 × 844 @2x p50 / p99 |
| --- | --- | --- | --- | --- |
| Monument | 10.60 | 11.13 | 11.37 | 4.09 / 5.42 |
| Formation | 3.88 | 4.71 | 9.56 | 1.98 / 7.15 |
| Systems | 3.81 | 4.60 | 5.61 | 2.00 / 4.17 |
| Exhibition | 5.51 | 6.37 | 6.71 | 2.17 / 3.94 |
| Constellation | 7.07 | 8.23 | 11.29 | 2.54 / 4.38 |
| Lab | 7.63 | 8.39 | 9.03 | 3.16 / 4.51 |
| Horizon | 8.73 | 9.82 | 10.51 | 3.28 / 5.23 |

Final pipeline (MSAA, shadow restore, quiet zones included). The 390 × 844 column is the same desktop GPU at a phone viewport, not a phone.

Transfer (gzip): HTML+CSS+critical fonts ≈ 85 KiB; critical non-graphical JS 2.7 KiB; desktop poster 78 KiB; mobile poster 42 KiB; Three.js chunk 141 KiB; universe chunk 15 KiB (both lazy).

## Verification

- `npm test`: 7/7 (Lorenz derivative, equilibria, SciPy reference, 4th-order convergence, error handling, bounded attractor, arc-length sampling).
- `astro check`: 0 errors, 0 warnings.
- `npm run test:dist`: 10 pages, 0 errors.
- `npm run test:e2e` against `astro preview`: 33/33 (deep links, 404 status, live WebGL, skip link, anchor + history, keyboard constellation selection, pause, no horizontal overflow at 320–3440 px, no-JS content, WebGL disabled fallback, reduced motion, no console errors, no 4xx, no third-party requests).

## Status against the RFC

Satisfied locally: Astro static-first; no navbar; no audio; native scroll; monumental hero with real lensing and a black shadow; Ascension mobile composition (two framings compared, "name below" chosen); seven connected chapters with reversible transitions; real Lorenz (RK4, tested) and Mandelbulb (ported DE); constellation bound to the verified inventory with HTML-first selection; SEO files; fallbacks; editorial legibility.

Partial: G2 comparison bench (see above); quality tiers exist with hysteresis but tier changes were only exercised on this desktop; HMR disposal implemented but no long multi-cycle leak test was run; Firefox and WebKit were not tested.

Pending owner decisions: naming MECK and NanoCare (shown anonymously); résumé (no approved material, no CTA added); keeping the HackerOne link; final glow intensity and framings; publication and Pages validation; Search Console.

## Reproduce

`npm ci && npm run dev`, then `tools/journey.mjs`, `tools/contrast-audit.mjs`, `tools/gpu-perf.mjs` and `tools/posters.mjs` against the dev server (they use the dev-only `?capture` mode). The wordmark: `python tools/wordmark.py <MartianGrotesk-VFVF.ttf> src/assets/wordmark/pontarolo.svg 820 87` reproduces the committed SVG byte for byte.
