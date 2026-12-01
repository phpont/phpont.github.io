/**
 * Critical, non-graphical client code for the homepage. Everything here is
 * progressive enhancement: the page is complete HTML without it. The WebGL
 * runtime is a separate chunk loaded only when WebGL2 is available.
 */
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
    // Only content below the first viewport gets the settle; nothing is ever hidden.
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
    /* storage unavailable: preference lasts for this page view only */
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

export function bootHome(): void {
  setupReveal();

  const universeEl = document.querySelector<HTMLElement>('.universe');
  const stage = document.querySelector<HTMLElement>('[data-universe]');
  const toggle = document.querySelector<HTMLButtonElement>('[data-motion-toggle]');
  const label = toggle?.querySelector<HTMLElement>('[data-motion-label]');
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
  const identity = document.querySelector<HTMLElement>('[data-hero-identity]');
  const list = document.querySelector<HTMLElement>('[data-contrib-list]');
  const labControls = document.querySelector<HTMLElement>('[data-lab-controls]');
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
      const { CONTRIBUTION_COUNT } = await import('./runtime/meta');
      handle = await createUniverse({
        stage,
        sections,
        identity,
        reducedMotion: reducedQuery.matches,
        contributions: CONTRIBUTION_COUNT,
        capture,
        onLive: () => {
          universeEl.dataset.state = 'live';
        },
        onFallback: (reason) => {
          universeEl.dataset.state = 'fallback';
          universeEl.dataset.reason = reason;
        },
        onSelect: (i) => syncSelection(i),
      });
      handle.setPaused(paused);
      if (toggle) {
        toggle.hidden = false;
        renderToggle();
      }
      wireConstellation();
      wireLab();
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

  // ---------- Constellation selection: list, keyboard, pointer and touch ----------
  const items = list ? Array.from(list.querySelectorAll<HTMLElement>('[data-contrib]')) : [];
  let selected = -1;
  function syncSelection(i: number): void {
    selected = i;
    items.forEach((el, k) => {
      el.dataset.active = String(k === i);
      el.querySelector('[data-focus-node]')?.setAttribute('aria-pressed', String(k === i));
    });
    handle?.select(i);
  }
  function wireConstellation(): void {
    items.forEach((el, i) => {
      const btn = el.querySelector<HTMLButtonElement>('[data-focus-node]');
      if (btn) {
        btn.hidden = false;
        btn.addEventListener('click', () => syncSelection(selected === i ? -1 : i));
      }
      el.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') syncSelection(i);
      });
      el.addEventListener('focusin', () => syncSelection(i));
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

  function wireLab(): void {
    if (!labControls) return;
    labControls.hidden = false;
    const outs = (name: string) => labControls.querySelector<HTMLOutputElement>(`[data-out="${name}"]`);
    const inputs = Array.from(labControls.querySelectorAll<HTMLInputElement>('input[type="range"]'));
    let pending = false;
    const apply = () => {
      pending = false;
      const v = Object.fromEntries(inputs.map((i) => [i.name, Number(i.value)]));
      handle?.setLorenz({ sigma: v.sigma, rho: v.rho, beta: v.beta });
      handle?.setPower(v.power);
    };
    for (const input of inputs) {
      input.addEventListener('input', () => {
        const o = outs(input.name);
        if (o) o.textContent = Number(input.value).toFixed(input.name === 'beta' ? 2 : 1);
        if (!pending) {
          pending = true;
          requestAnimationFrame(apply);
        }
      });
    }
    labControls.querySelector('[data-lab-reset]')?.addEventListener('click', () => {
      const defaults: Record<string, number> = { sigma: 10, rho: 28, beta: 2.6667, power: 8 };
      for (const i of inputs) {
        i.value = String(defaults[i.name]);
        i.dispatchEvent(new Event('input'));
      }
      handle?.resetLorenz();
    });
  }

  // Start the graphics after the first paint; the poster already shows the hero.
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
