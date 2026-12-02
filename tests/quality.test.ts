import { describe, expect, it } from 'vitest';
import { QualityController, type TierName } from '../src/experience/runtime/quality';

type Costs = Record<TierName, number>;

/** Frame interval of a vsync-locked device: the GPU cost rounded up to whole display intervals. */
function device(costs: Costs | ((t: number) => Costs), displayMs: number | ((t: number) => number), jitter = 0) {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  return (tier: TierName, t: number) => {
    const c = typeof costs === 'function' ? costs(t) : costs;
    const d = typeof displayMs === 'function' ? displayMs(t) : displayMs;
    return Math.max(1, Math.ceil(c[tier] / d - 1e-9) * d + rand() * jitter);
  };
}

function run(q: QualityController, dev: (tier: TierName, t: number) => number, seconds: number, changes: TierName[] = []) {
  let t = 0;
  const seen: TierName[] = [q.current];
  while (t < seconds) {
    const ms = dev(q.current, t);
    const before = q.current;
    q.sample(ms);
    if (q.current !== before) {
      changes.push(q.current);
      seen.push(q.current);
    }
    t += ms / 1000;
  }
  return seen;
}

const LIGHT: Costs = { efficient: 2, balanced: 3, cinematic: 4 };

describe('QualityController: saturation (reference unknown to the controller)', () => {
  it('Q1: a steady 30 FPS on a 60 Hz display is pressure, never headroom', () => {
    const q = new QualityController('efficient', 'cinematic');
    const seen = run(q, device({ efficient: 25, balanced: 31, cinematic: 45 }, 1000 / 60), 120);
    expect(seen).toEqual(['efficient']);
  });

  it('Q1: steady 20 FPS at the top tier downgrades', () => {
    const q = new QualityController('cinematic', 'cinematic');
    run(q, device({ efficient: 40, balanced: 45, cinematic: 50 }, 1000 / 60), 30);
    expect(q.current).toBe('efficient');
  });

  it('saturated at the lowest tier: stays there without probing upwards', () => {
    const changes: TierName[] = [];
    const q = new QualityController('efficient', 'cinematic');
    run(q, device({ efficient: 40, balanced: 60, cinematic: 80 }, 1000 / 60), 300, changes);
    expect(changes).toEqual([]);
  });

  it('a downgrade that relieves pressure is kept', () => {
    const q = new QualityController('cinematic', 'cinematic');
    run(q, device({ efficient: 9, balanced: 14, cinematic: 24 }, 1000 / 60), 60);
    expect(q.current).toBe('balanced');
  });
});

describe('QualityController: healthy displays', () => {
  for (const hz of [60, 90, 120, 144, 180]) {
    it(`upgrades with headroom and settles at ${hz} Hz`, () => {
      const changes: TierName[] = [];
      const q = new QualityController('efficient', 'cinematic');
      run(q, device(LIGHT, 1000 / hz, 0.3), 120, changes);
      expect(q.current).toBe('cinematic');
      expect(changes).toEqual(['balanced', 'cinematic']);
    });
  }

  it('never exceeds the cap', () => {
    const q = new QualityController('efficient', 'balanced');
    run(q, device(LIGHT, 1000 / 60), 120);
    expect(q.current).toBe('balanced');
  });

  it('does not oscillate under steady, healthy 144 Hz frames', () => {
    const changes: TierName[] = [];
    const q = new QualityController('cinematic', 'cinematic');
    run(q, device(LIGHT, 1000 / 144, 0.4), 60, changes);
    expect(changes).toEqual([]);
  });

  it('downgrades when frames are missed intermittently, on 60 Hz and on 144 Hz', () => {
    for (const [base, slow] of [[16.7, 33.4], [6.94, 13.9]]) {
      const q = new QualityController('cinematic', 'cinematic');
      const seq = [base, slow, base, slow, base];
      let i = 0;
      run(q, () => seq[i++ % seq.length], 10);
      expect(q.current).not.toBe('cinematic');
    }
  });
});

describe('QualityController: probes', () => {
  it('rolls back a failed upgrade and backs off exponentially', () => {
    const changes: TierName[] = [];
    const q = new QualityController('efficient', 'cinematic');
    // 120 Hz: balanced fits in one interval, cinematic does not.
    run(q, device({ efficient: 5, balanced: 7, cinematic: 10 }, 1000 / 120), 600, changes);
    expect(q.current).toBe('balanced');
    const probes = changes.filter((c) => c === 'cinematic').length;
    expect(probes).toBeGreaterThanOrEqual(1);
    expect(probes).toBeLessThanOrEqual(6);
  });

  it('chapters with different costs do not cause frequent tier changes', () => {
    const changes: TierName[] = [];
    const q = new QualityController('balanced', 'cinematic');
    const heavy: Costs = { efficient: 12, balanced: 15, cinematic: 22 };
    const light: Costs = { efficient: 3, balanced: 4, cinematic: 6 };
    run(q, device((t) => (Math.floor(t / 20) % 2 ? light : heavy), 1000 / 60), 600, changes);
    expect(changes.length).toBeLessThanOrEqual(14);
  });
});

describe('QualityController: lifecycle and refresh changes', () => {
  it('a hidden-tab gap or a single long stall does not change the tier', () => {
    const changes: TierName[] = [];
    const q = new QualityController('cinematic', 'cinematic');
    let n = 0;
    run(q, () => (++n === 900 ? 2000 : n === 1500 ? 200 : 1000 / 60), 40, changes);
    expect(changes).toEqual([]);
  });

  it('tolerates realistic jitter at 60 Hz', () => {
    const changes: TierName[] = [];
    const q = new QualityController('cinematic', 'cinematic');
    run(q, device(LIGHT, 1000 / 60, 3), 120, changes);
    expect(changes).toEqual([]);
  });

  it('recovers after a genuine refresh drop (120 → 60 Hz) when the device has headroom', () => {
    const q = new QualityController('cinematic', 'cinematic');
    run(q, device(LIGHT, (t) => (t < 30 ? 1000 / 120 : 1000 / 60)), 400);
    expect(q.current).toBe('cinematic');
  });

  it('reference unknown at 30 Hz: no upgrade without evidence', () => {
    const q = new QualityController('efficient', 'cinematic');
    const seen = run(q, device(LIGHT, 1000 / 30), 120);
    expect(seen).toEqual(['efficient']);
  });

  it('a probe interrupted by a gap is rolled back', () => {
    const changes: TierName[] = [];
    const q = new QualityController('balanced', 'cinematic');
    let probing = false;
    run(q, (tier) => {
      if (tier === 'cinematic' && !probing) {
        probing = true;
        return 1000 / 60;
      }
      return probing && tier === 'cinematic' ? 900 : 1000 / 60;
    }, 30, changes);
    expect(changes.slice(0, 2)).toEqual(['cinematic', 'balanced']);
  });

  it('a sustained burst of severe stutter is pressure', () => {
    const q = new QualityController('cinematic', 'cinematic');
    run(q, (_tier, t) => (t > 10 && t < 16 ? 150 : 1000 / 60), 20);
    expect(q.current).not.toBe('cinematic');
  });

  it('learns a faster display (60 → 120 Hz) and keeps upgrading', () => {
    const q = new QualityController('efficient', 'cinematic');
    run(q, device(LIGHT, (t) => (t < 20 ? 1000 / 60 : 1000 / 120)), 120);
    expect(q.refreshMs).toBeCloseTo(1000 / 120, 1);
    expect(q.current).toBe('cinematic');
  });
});

describe('QualityController: saturation at other cadences', () => {
  for (const [label, display, costs] of [
    ['15 FPS on 60 Hz', 1000 / 60, { efficient: 55, balanced: 62, cinematic: 70 }],
    ['30 FPS on 120 Hz', 1000 / 120, { efficient: 30, balanced: 33, cinematic: 40 }],
  ] as const) {
    it(`${label}: moves down and never probes up`, () => {
      const changes: TierName[] = [];
      const q = new QualityController('balanced', 'cinematic');
      run(q, device(costs, display), 240, changes);
      expect(changes).toEqual(['efficient']);
    });
  }

  it('a plainly failing probe is rolled back within a second', () => {
    const q = new QualityController('efficient', 'cinematic');
    const costs = { efficient: 12, balanced: 24, cinematic: 40 };
    let t = 0;
    let probeAt: number | null = null;
    let backAt: number | null = null;
    while (t < 120 && backAt === null) {
      const ms = Math.ceil(costs[q.current] / (1000 / 60) - 1e-9) * (1000 / 60);
      const before = q.current;
      q.sample(ms);
      t += ms / 1000;
      if (before === 'efficient' && q.current === 'balanced') probeAt = t;
      if (before === 'balanced' && q.current === 'efficient') backAt = t;
    }
    expect(probeAt).not.toBeNull();
    expect(backAt! - probeAt!).toBeLessThan(1.2);
  });
});

