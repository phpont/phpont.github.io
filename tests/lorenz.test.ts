import { describe, expect, it } from 'vitest';
import { derivative, rk4Step, LORENZ_DEFAULTS, sampleTrajectory, LorenzStepError, type Vec3 } from '../src/experience/math/lorenz';

// Same reference as DopeChaos crates/chaos-core/tests/lorenz_integration.rs:
// SciPy 1.17.0 solve_ivp(DOP853, rtol=3e-14, atol=1e-14, max_step=0.002) at t = 0.1 from (1, 1, 1).
const REF: Vec3 = [2.1331076186445137, 4.471420177185414, 1.1138988857786365];

const maxErr = (a: Vec3, b: Vec3) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

describe('Lorenz RK4 (port of DopeChaos chaos-core)', () => {
  it('classical derivative at (1,1,1)', () => {
    const d = derivative([1, 1, 1], LORENZ_DEFAULTS);
    expect(d[0]).toBe(0);
    expect(d[1]).toBe(26);
    expect(Math.abs(d[2] + 5 / 3)).toBeLessThan(1e-12);
  });

  it('origin is an equilibrium', () => {
    expect(rk4Step([0, 0, 0], LORENZ_DEFAULTS, 0.01)).toEqual([0, 0, 0]);
  });

  it('nonzero equilibria have negligible derivatives', () => {
    const p = LORENZ_DEFAULTS;
    const c = Math.sqrt(p.beta * (p.rho - 1));
    for (const s of [-1, 1]) {
      const d = derivative([s * c, s * c, p.rho - 1], p);
      expect(Math.max(...d.map(Math.abs))).toBeLessThan(1e-12);
    }
  });

  it('matches the independent reference at t = 0.1 and converges at fourth order', () => {
    const run = (steps: number) => {
      let s: Vec3 = [1, 1, 1];
      for (let i = 0; i < steps; i++) s = rk4Step(s, LORENZ_DEFAULTS, 0.1 / steps);
      return s;
    };
    const e1 = maxErr(run(100), REF);
    const e2 = maxErr(run(200), REF);
    expect(e1).toBeLessThan(1e-6);
    // Halving dt should cut the error by ~16x for RK4.
    expect(e1 / e2).toBeGreaterThan(12);
  });

  it('rejects invalid steps and non-finite state', () => {
    expect(() => rk4Step([1, 1, 1], LORENZ_DEFAULTS, 0)).toThrow(LorenzStepError);
    expect(() => rk4Step([NaN, 1, 1], LORENZ_DEFAULTS, 0.01)).toThrow(LorenzStepError);
  });

  it('sampled trajectory stays on the bounded attractor', () => {
    const out = new Float32Array(3000 * 3);
    sampleTrajectory(out, 3000, LORENZ_DEFAULTS);
    for (let i = 0; i < out.length; i += 3) {
      expect(Math.abs(out[i])).toBeLessThan(30);
      expect(out[i + 2]).toBeGreaterThan(0);
      expect(out[i + 2]).toBeLessThan(60);
    }
  });
});

describe('arc-length sampling', () => {
  it('fills the requested count with bounded, finite points', async () => {
    const { sampleByArcLength } = await import('../src/experience/math/lorenz');
    const out = new Float32Array(5000 * 3);
    sampleByArcLength(out, 5000, LORENZ_DEFAULTS);
    expect(out.every(Number.isFinite)).toBe(true);
    // Consecutive samples are roughly equidistant.
    const d = (i: number) => Math.hypot(out[i * 3 + 3] - out[i * 3], out[i * 3 + 4] - out[i * 3 + 1], out[i * 3 + 5] - out[i * 3 + 2]);
    const ds = Array.from({ length: 4000 }, (_, i) => d(i));
    const mean = ds.reduce((a, b) => a + b, 0) / ds.length;
    expect(Math.max(...ds)).toBeLessThan(mean * 2.5);
  });
});
