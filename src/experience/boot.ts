/** Homepage enhancement. The page is complete without it; WebGL loads as a separate chunk. */
import type { UniverseHandle } from './runtime/universe';

const MOTION_KEY = 'monument:motion-paused';

function setupReveal(): void {
  const els = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const vh = window.innerHeight;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          (e.target as HTMLElement).dataset.reveal = 'shown';
          io.unobserve(e.target);
        }
      }
    },
    { threshold: 0, rootMargin: '0px 0px -8% 0px' },
  );
  for (const el of els) {
    if (el.getBoundingClientRect().top > vh) {
      el.dataset.reveal = 'pending';
      io.observe(el);
    }
  }
}

function readPaused(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) === '1';
  } catch {
    return false;
  }
}
function writePaused(v: boolean): void {
  try {
    localStorage.setItem(MOTION_KEY, v ? '1' : '0');
  } catch {
    // Storage unavailable: the preference lasts for this visit.
  }
}

function hasWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function captureConfig(): { time: number; approach: boolean } | null {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(location.search);
  if (!q.has('capture')) return null;
  return { time: Number(q.get('t') ?? 0), approach: q.get('approach') === '1' };
}

function wmVariant(): 'svg' | 'a' {
  const v = import.meta.env.DEV ? new URLSearchParams(location.search).get('wm') : null;
  return v === 'svg' ? 'svg' : 'a';
}

let lastLight = '';
function driveSvgLight(x: number, y: number, power: number): void {
  const svg = document.querySelector<SVGSVGElement>('.wordmark');
  const rim = svg?.querySelector('#wm-rim');
  if (!svg || !rim) return;
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  const lx = vb.x + ((x - r.left) / r.width) * vb.width;
  const ly = vb.y + ((y - scrollY - r.top) / r.height) * vb.height;
  const key = `${Math.round(lx / 40)}|${Math.round(ly / 40)}|${power.toFixed(2)}`;
  if (key === lastLight) return;
  lastLight = key;
  rim.setAttribute('x1', String(vb.x + vb.width * 0.35));
  rim.setAttribute('y1', String(vb.y + vb.height * 0.5));
  rim.setAttribute('x2', String(lx));
  rim.setAttribute('y2', String(ly));
  rim.querySelectorAll('stop')[2]?.setAttribute('stop-opacity', (0.1 + 0.3 * power).toFixed(2));
  // Light wrap toward the black hole, scaled by its brightness.
  const cx = r.left + r.width * 0.5;
  const cy = r.top + r.height * 0.5;
  const dx = x - cx;
  const dy = y - scrollY - cy;
  const len = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, 900 / len);
  svg.style.setProperty('--wrap-x', `${((dx / len) * 5 * k).toFixed(1)}px`);
  svg.style.setProperty('--wrap-y', `${((dy / len) * 5 * k).toFixed(1)}px`);
  svg.style.setProperty('--wrap', (power * (0.35 + 0.65 * k)).toFixed(2));
}

export function bootHome(): void {
  setupReveal();

  const universeEl = document.querySelector<HTMLElement>('.universe');
  const stage = document.querySelector<HTMLElement>('[data-universe]');
  const toggle = document.querySelector<HTMLButtonElement>('[data-motion-toggle]');
  const label = toggle?.querySelector<HTMLElement>('[data-motion-label]');
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
  const identity = document.querySelector<HTMLElement>('[data-hero-identity]');
  const list = document.querySelector<HTMLElement>('[data-contrib-list]');
  if (!universeEl || !stage) return;

  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const capture = captureConfig();
  if (capture) document.documentElement.dataset.capture = '';
  let paused = readPaused();
  let handle: UniverseHandle | null = null;

  const renderToggle = () => {
    if (!toggle || !label) return;
    toggle.setAttribute('aria-pressed', String(paused));
    label.textContent = paused ? 'Resume motion' : 'Pause motion';
  };

  if (!hasWebGL2()) {
    universeEl.dataset.state = 'fallback';
    return;
  }

  const load = async () => {
    try {
      const { createUniverse } = await import('./runtime/universe');
      const { CONTRIBUTION_COUNT, CONTRIBUTION_WEIGHTS } = await import('./runtime/meta');
      handle = await createUniverse({
        stage,
        sections,
        identity,
        reducedMotion: reducedQuery.matches,
        contributions: CONTRIBUTION_COUNT,
        contributionWeights: CONTRIBUTION_WEIGHTS,
        capture,
        onLive: () => {
          universeEl.dataset.state = 'live';
        },
        onFallback: (reason) => {
          universeEl.dataset.state = 'fallback';
          universeEl.dataset.reason = reason;
        },
        onSelect: (i) => syncSelection(i),
        wordmark: wmVariant(),
        onLight: wmVariant() === 'a' ? driveSvgLight : undefined,
      });
      handle.setPaused(paused);
      if (toggle) {
        toggle.hidden = false;
        renderToggle();
      }
      wireConstellation();
      if (import.meta.env.DEV) (window as unknown as { __monument: UniverseHandle }).__monument = handle;
    } catch (err) {
      universeEl.dataset.state = 'fallback';
      universeEl.dataset.reason = err instanceof Error ? err.message : 'init-failed';
      console.warn('[monument] graphics unavailable, keeping the static frame:', err);
    }
  };

  toggle?.addEventListener('click', () => {
    paused = !paused;
    writePaused(paused);
    renderToggle();
    handle?.setPaused(paused);
  });
  reducedQuery.addEventListener('change', (e) => handle?.setReducedMotion(e.matches));

  const items = list ? Array.from(list.querySelectorAll<HTMLElement>('[data-contrib]')) : [];
  // Hover or keyboard focus on an entry lights its star; clicking a star pins it.
  let pinned = -1;
  function highlight(i: number): void {
    items.forEach((el, k) => (el.dataset.active = String(k === i)));
    handle?.select(i);
  }
  function syncSelection(i: number): void {
    pinned = i;
    highlight(i);
  }
  function wireConstellation(): void {
    items.forEach((el, i) => {
      el.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') highlight(i);
      });
      el.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') highlight(pinned);
      });
      el.addEventListener('focusin', () => highlight(i));
      el.addEventListener('focusout', () => highlight(pinned));
    });
    const section = document.getElementById('open-source');
    section?.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('a, button, input, label')) return;
      const hit = handle?.pickAt(e.clientX, e.clientY) ?? -1;
      if (hit >= 0) {
        syncSelection(hit);
        items[hit]?.scrollIntoView({ block: 'nearest', behavior: reducedQuery.matches ? 'auto' : 'smooth' });
      }
    });
    section?.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const hit = handle?.pickAt(e.clientX, e.clientY) ?? -1;
      (section as HTMLElement).style.cursor = hit >= 0 ? 'pointer' : '';
    });
  }

  const kick = () => (('requestIdleCallback' in window) ? requestIdleCallback(() => void load(), { timeout: 600 }) : setTimeout(load, 120));
  if (document.readyState === 'complete') kick();
  else window.addEventListener('load', kick, { once: true });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      handle?.dispose();
      handle = null;
    });
  }
}
