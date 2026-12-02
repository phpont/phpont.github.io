export type TierName = 'cinematic' | 'balanced' | 'efficient';

export interface Tier {
  name: TierName;
  /** Main render scale relative to CSS pixels (before DPR cap). */
  mainScale: number;
  /** Optic buffer scale; with stepK, escape directions stay sub-pixel outside ±0.5 % of b_crit (tests/geodesic.test.ts). */
  opticScale: number;
  steps: number;
  stepK: number;
  detail: number;
  particles: number;
  bloom: number;
  mandelSteps: number;
  mandelIter: number;
}

export const TIERS: Record<TierName, Tier> = {
  cinematic: { name: 'cinematic', mainScale: 1, opticScale: 1, steps: 300, stepK: 0.12, detail: 5, particles: 52000, bloom: 1, mandelSteps: 128, mandelIter: 9 },
  balanced: { name: 'balanced', mainScale: 0.85, opticScale: 0.9, steps: 240, stepK: 0.14, detail: 4, particles: 30000, bloom: 0.9, mandelSteps: 96, mandelIter: 8 },
  efficient: { name: 'efficient', mainScale: 0.7, opticScale: 0.8, steps: 200, stepK: 0.16, detail: 3, particles: 14000, bloom: 0.8, mandelSteps: 64, mandelIter: 6 },
};

const ORDER: TierName[] = ['efficient', 'balanced', 'cinematic'];

/** Starting guess only; sustained frame times decide after that. */
export function initialTier(gl: WebGL2RenderingContext): TierName {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) return 'efficient';
  const coarse = matchMedia('(pointer: coarse)').matches;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (coarse || mem <= 4) return 'efficient';
  if (/nvidia|radeon|rx \d|geforce|apple m\d|arc/i.test(renderer)) return 'cinematic';
  return 'balanced';
}

/** Software rasterizers are capped; everything else is decided by measured frames. */
export function qualityCap(gl: WebGL2RenderingContext): TierName {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  return /swiftshader|llvmpipe|software|basic render/i.test(renderer) ? 'efficient' : 'cinematic';
}

const MAX_GAP_MS = 250; // longer intervals are hidden tabs, breakpoints or stalls, not load
const SLOWEST_DISPLAY_MS = 20; // a reference slower than 50 Hz is not trusted as a display rate
const EVAL_S = 0.25;
const WINDOW_S = 2;
const SETTLE_S = 1; // ignored after a tier change: pipeline refill and shader warm-up
const PROBE_S = 3;
const PROBE_QUICK_S = 0.5; // a probe that is plainly failing is rolled back after this window
const PROBE_QUICK_MISS = 0.25;
const CALM_S = 8;
const MISS = 1.5; // an interval of 1.5 reference intervals or more is a missed frame
const PRESSURE = 0.08;
const BACKOFF_S = 30;
const BACKOFF_MAX_S = 320;
const STUCK_S = 6;

interface Window {
  median: number;
  miss: number;
}

/**
 * Tier selection from rAF cadence. The reference interval is the fastest sustained cadence seen
 * (the median of a 1 s window can never beat the display), so a device that renders 30 FPS on a
 * 60 Hz screen from the start has no trusted reference: it may only move down. Upgrades are
 * probes: kept if the cadence holds, rolled back otherwise, with exponential backoff per tier.
 */
export class QualityController {
  private readonly times = new Float64Array(2048);
  private readonly intervals = new Float64Array(2048);
  private readonly scratch = new Float64Array(2048);
  private head = 0;
  private size = 0;
  private clock = 0;
  private nextEval = 0;
  private changedAt = 0;
  private calmSince: number | null = null;
  private pressureAtMinSince: number | null = null;
  private ref: number | null = null;
  private probe: { from: TierName; base: Window; until: number } | null = null;
  private readonly backoff = new Map<TierName, number>();
  private readonly retryAt = new Map<TierName, number>();
  current: TierName;

  constructor(start: TierName, private readonly cap: TierName, private readonly onChange: (t: TierName) => void = () => {}) {
    this.current = start;
  }

  /** Reference display interval in ms, or null while it is not established. */
  get refreshMs(): number | null {
    return this.ref !== null && this.ref <= SLOWEST_DISPLAY_MS ? this.ref : null;
  }

  sample(frameMs: number): void {
    if (frameMs > MAX_GAP_MS) {
      this.restart();
      return;
    }
    this.clock += frameMs / 1000;
    this.times[this.head] = this.clock;
    this.intervals[this.head] = frameMs;
    this.head = (this.head + 1) % this.times.length;
    this.size = Math.min(this.size + 1, this.times.length);
    if (this.clock < this.nextEval) return;
    this.nextEval = this.clock + EVAL_S;
    this.evaluate();
  }

  /** Observation restarts after gaps (hidden tab, pause) without forgetting the reference. */
  restart(): void {
    this.size = 0;
    this.changedAt = this.clock;
    this.calmSince = null;
    this.pressureAtMinSince = null;
    if (this.probe) this.set(this.probe.from);
    this.probe = null;
  }

  set(t: TierName): void {
    if (t === this.current) return;
    this.current = t;
    this.size = 0;
    this.changedAt = this.clock;
    this.calmSince = null;
    this.onChange(t);
  }

  private window(seconds: number): Window | null {
    let n = 0;
    for (let i = 1; i <= this.size; i++) {
      const k = (this.head - i + this.times.length) % this.times.length;
      if (this.clock - this.times[k] > seconds) break;
      this.scratch[n++] = this.intervals[k];
    }
    if (n < 8) return null;
    const v = this.scratch.subarray(0, n).sort();
    const ref = this.ref ?? v[0];
    let missed = 0;
    for (let i = 0; i < n; i++) if (v[i] >= ref * MISS) missed++;
    return { median: v[n >> 1], miss: missed / n };
  }

  private evaluate(): void {
    const since = this.clock - this.changedAt;
    if (this.probe && since >= PROBE_QUICK_S * 1.5) {
      const quick = this.window(PROBE_QUICK_S);
      if (quick && quick.miss > this.probe.base.miss + PROBE_QUICK_MISS) {
        this.rollBack();
        return;
      }
    }
    if (since < SETTLE_S) return;
    const second = this.window(1);
    if (second && (this.ref === null || second.median < this.ref)) this.ref = second.median;
    if (this.clock - this.changedAt < SETTLE_S + WINDOW_S) return;
    const w = this.window(WINDOW_S);
    if (!w) return;
    const idx = ORDER.indexOf(this.current);
    const pressure = w.miss > PRESSURE || this.refreshMs === null;

    if (this.probe) {
      const failed = w.miss > this.probe.base.miss + 0.02 || w.median > this.probe.base.median * 1.08;
      if (failed) this.rollBack();
      else if (this.clock >= this.probe.until) {
        this.probe = null;
      }
      return;
    }

    if (pressure) {
      this.calmSince = null;
      if (idx > 0) {
        this.backOff(this.current);
        this.set(ORDER[idx - 1]);
        return;
      }
      // Lowest tier and still under pressure: either the device cannot do better or the
      // display slowed down (e.g. 120 → 60 Hz). Relearn the reference from what is sustained now.
      this.pressureAtMinSince ??= this.clock;
      if (this.clock - this.pressureAtMinSince > STUCK_S) {
        this.ref = w.median;
        this.pressureAtMinSince = null;
      }
      return;
    }
    this.pressureAtMinSince = null;

    if (w.miss >= 0.01) {
      this.calmSince = null;
      return;
    }
    this.calmSince ??= this.clock;
    const next = ORDER[idx + 1];
    if (!next || idx >= ORDER.indexOf(this.cap)) return;
    if (this.clock - this.calmSince < CALM_S || this.clock < (this.retryAt.get(next) ?? 0)) return;
    const from = this.current;
    this.set(next);
    this.probe = { from, base: w, until: this.clock + SETTLE_S + WINDOW_S + PROBE_S };
  }

  private rollBack(): void {
    if (!this.probe) return;
    const tier = this.current;
    this.set(this.probe.from);
    this.probe = null;
    this.backOff(tier);
  }

  private backOff(tier: TierName): void {
    const wait = this.backoff.get(tier) ?? BACKOFF_S;
    this.retryAt.set(tier, this.clock + wait);
    this.backoff.set(tier, Math.min(BACKOFF_MAX_S, wait * 2));
  }
}
