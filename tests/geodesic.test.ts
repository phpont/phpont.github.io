import { describe, expect, it } from 'vitest';
import { B_CRITICAL, deflectionBinet, deflectionCartesian, traceCartesian } from '../src/experience/math/geodesic';

// Production settings mirrored from the shader (Cinematic tier); far radius as in the shader.
const PROD = { stepK: 0.05, maxSteps: 4000, far: 2500 };

describe('Schwarzschild optics, CPU mirror of the shader integrator', () => {
  it('reference: weak-field deflection tends to 2 Rs / b', () => {
    const b = 2000;
    expect(deflectionBinet(b, 1e-4) / (2 / b)).toBeCloseTo(1, 2);
  });

  it('reference: capture threshold is the critical impact parameter', () => {
    expect(deflectionBinet(B_CRITICAL * 0.99)).toBe(Infinity);
    expect(Number.isFinite(deflectionBinet(B_CRITICAL * 1.01))).toBe(true);
  });

  it('without renormalization, h and |v|² − h²/r³ stay invariant', () => {
    const r = traceCartesian([6, 0.4, -21], [0, 0.02, 1], { ...PROD });
    expect(r.outcome).toBe('escaped');
    expect(r.drift.h).toBeLessThan(1e-6);
    expect(r.drift.energy).toBeLessThan(1e-4);
  });

  it('matches the Binet reference deflection across impact parameters', () => {
    for (const b of [2.75, 3, 4, 6, 10, 20]) {
      const ref = deflectionBinet(b);
      const { deflection } = deflectionCartesian(b, PROD);
      // Tolerance: a few arcminutes, well below the hero pixel footprint (~0.4 mrad at 1080 px, 33° fov).
      expect(Math.abs(deflection - ref), `b=${b}`).toBeLessThan(2e-3);
    }
  });

  it('captures inside and escapes outside the critical impact parameter', () => {
    expect(deflectionCartesian(B_CRITICAL * 0.98, PROD).result.outcome).toBe('captured');
    expect(deflectionCartesian(B_CRITICAL * 1.02, PROD).result.outcome).toBe('escaped');
  });

  it('renormalizing the velocity every step biases the deflection', () => {
    const b = 4;
    const ref = deflectionBinet(b);
    const old = deflectionCartesian(b, { ...PROD, renormalize: true }).deflection;
    const fixed = deflectionCartesian(b, PROD).deflection;
    expect(Math.abs(fixed - ref)).toBeLessThan(Math.abs(old - ref));
  });

  it('converges when the step is refined', () => {
    const b = 3;
    const ref = deflectionBinet(b);
    const coarse = Math.abs(deflectionCartesian(b, { ...PROD, stepK: 0.1 }).deflection - ref);
    const fine = Math.abs(deflectionCartesian(b, { ...PROD, stepK: 0.025 }).deflection - ref);
    expect(fine).toBeLessThan(coarse);
  });
});
