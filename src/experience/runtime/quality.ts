export type TierName = 'cinematic' | 'balanced' | 'efficient';

export interface Tier {
  name: TierName;
  /** Main render scale relative to CSS pixels (before DPR cap). */
  mainScale: number;
  /** Optical (black hole) pass scale relative to the main buffer. */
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
  cinematic: { name: 'cinematic', mainScale: 1, opticScale: 0.7, steps: 300, stepK: 0.05, detail: 5, particles: 52000, bloom: 1, mandelSteps: 128, mandelIter: 9 },
  balanced: { name: 'balanced', mainScale: 0.85, opticScale: 0.55, steps: 220, stepK: 0.07, detail: 4, particles: 30000, bloom: 0.9, mandelSteps: 96, mandelIter: 8 },
  efficient: { name: 'efficient', mainScale: 0.7, opticScale: 0.45, steps: 150, stepK: 0.1, detail: 3, particles: 14000, bloom: 0.8, mandelSteps: 64, mandelIter: 6 },
};

const ORDER: TierName[] = ['efficient', 'balanced', 'cinematic'];

/** Picks a starting tier from measured capability hints; frame times decide after that. */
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

/**
 * Hysteresis controller: downgrade when the p90 frame time over a window stays
 * above budget; upgrade only after a longer calm period, never above the cap.
 */
export class QualityController {
  private samples: number[] = [];
  private calm = 0;
  private cooldown = 0;
  current: TierName;

  constructor(start: TierName, private readonly cap: TierName, private readonly budgetMs = 16.7, private readonly onChange: (t: TierName) => void = () => {}) {
    this.current = start;
  }

  sample(frameMs: number, dt: number): void {
    if (frameMs > 250) return; // tab switches, breakpoints, long tasks unrelated to rendering
    this.samples.push(frameMs);
    if (this.samples.length > 90) this.samples.shift();
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.samples.length < 60 || this.cooldown > 0) return;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    const idx = ORDER.indexOf(this.current);
    if (p90 > this.budgetMs * 1.3 && idx > 0) {
      this.set(ORDER[idx - 1]);
    } else if (p90 < this.budgetMs * 0.75) {
      this.calm += dt;
      if (this.calm > 6 && idx < ORDER.indexOf(this.cap)) this.set(ORDER[idx + 1]);
    } else {
      this.calm = 0;
    }
  }

  set(t: TierName): void {
    if (t === this.current) return;
    this.current = t;
    this.samples.length = 0;
    this.calm = 0;
    this.cooldown = 2.5;
    this.onChange(t);
  }
}
