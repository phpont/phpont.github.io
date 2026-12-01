export type TierName = 'cinematic' | 'balanced' | 'efficient';

export interface Tier {
  name: TierName;
  /** Main render scale relative to CSS pixels (before DPR cap). */
  mainScale: number;
  /** Optic buffer scale; stepK keeps the escape direction within ~0.15 px (tests/geodesic.test.ts). */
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

/**
 * Driven by missed frames (≥ 1.5 display intervals), not absolute frame time: vsync caps
 * rAF, so 16.7 ms at 60 Hz says nothing about headroom. >8% missed over 2 s downgrades;
 * 8 s under 1% upgrades, up to the cap.
 */
export class QualityController {
  private window: number[] = [];
  private interval = 1000 / 60;
  private calm = 0;
  private cooldown = 0;
  current: TierName;

  constructor(start: TierName, private readonly cap: TierName, private readonly onChange: (t: TierName) => void = () => {}) {
    this.current = start;
  }

  sample(frameMs: number, dt: number): void {
    if (frameMs > 250) return; // tab switches, breakpoints, long tasks unrelated to rendering
    this.window.push(frameMs);
    if (this.window.length > 240) this.window.shift();
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.window.length < 60) return;
    const sorted = [...this.window].sort((a, b) => a - b);
    this.interval = Math.max(4, sorted[Math.floor(sorted.length * 0.1)]);
    const recent = this.window.slice(-Math.round(2000 / this.interval));
    const missed = recent.filter((f) => f >= this.interval * 1.5).length / recent.length;
    if (this.cooldown > 0) return;
    const idx = ORDER.indexOf(this.current);
    if (missed > 0.08 && idx > 0) {
      this.set(ORDER[idx - 1]);
    } else if (missed < 0.01) {
      this.calm += dt;
      if (this.calm > 8 && idx < ORDER.indexOf(this.cap)) this.set(ORDER[idx + 1]);
    } else {
      this.calm = 0;
    }
  }

  get refreshMs(): number {
    return this.interval;
  }

  set(t: TierName): void {
    if (t === this.current) return;
    this.current = t;
    this.window.length = 0;
    this.calm = 0;
    this.cooldown = 3;
    this.onChange(t);
  }
}
