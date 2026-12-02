import { describe, expect, it } from 'vitest';
import { B_CRITICAL, deflectionBinet, deflectionCartesian, shaderTrace, traceCartesian, type V3 } from '../src/experience/math/geodesic';
import { TIERS } from '../src/experience/runtime/quality';

// Fine numerical settings for the Cartesian integrator itself; not what the shader runs.
const PROD = { stepK: 0.05, maxSteps: 4000, far: 2500 };
const REFERENCE = { stepK: 0.004, maxSteps: 1_000_000, far: 2000 };

describe('Schwarzschild optics, Cartesian integrator against the Binet reference', () => {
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

const unit = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const crossV = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const angle = (a: V3, b: V3) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));

// Hero poses from runtime/timeline.ts; optic height = CSS height × capped DPR (1.5).
const POSES = [
  { name: 'desktop hero', pos: [0, 1.53, 15.93] as V3, fov: 33, cssH: 1080, dpr: 1 },
  { name: 'portrait hero', pos: [0, 2.6, 20] as V3, fov: 62, cssH: 844, dpr: 1.5 },
];

/** Rays aimed at the hole with impact parameters from just inside the shadow to 1.7 b_crit. */
function rays(pos: V3, n: number): { dir: V3; b: number }[] {
  const f = unit([-pos[0], -pos[1], -pos[2]]);
  const r = unit(crossV(f, [0, 1, 0]));
  const u = crossV(r, f);
  const dist = Math.hypot(...pos);
  return Array.from({ length: n }, (_, k) => {
    const b = 0.98 + 0.72 * (k / n) ** 2;
    const az = (k * 2.399963) % (2 * Math.PI);
    const tan = Math.tan(Math.asin((b * B_CRITICAL) / dist));
    const dir = unit([f[0] + tan * (r[0] * Math.cos(az) + u[0] * Math.sin(az)), f[1] + tan * (r[1] * Math.cos(az) + u[1] * Math.sin(az)), f[2] + tan * (r[2] * Math.cos(az) + u[2] * Math.sin(az))]);
    return { dir, b: Math.hypot(...crossV(pos, dir)) / B_CRITICAL };
  });
}

describe('Production tiers: the shader integrator against a fine reference, from real poses', () => {
  for (const pose of POSES) {
    const set = rays(pose.pos, 500);
    const ref = set.map((r) => traceCartesian(pose.pos, r.dir, REFERENCE));
    for (const tier of Object.values(TIERS)) {
      it(`${pose.name}, ${tier.name}`, () => {
        expect(tier.steps).toBeLessThanOrEqual(400);
        const opticPx = (pose.fov * Math.PI) / 180 / (pose.cssH * pose.dpr * tier.mainScale * tier.opticScale);
        const errors: number[] = [];
        set.forEach((r, i) => {
          const a = traceCartesian(pose.pos, r.dir, shaderTrace(pose.pos, tier));
          expect(a.outcome, `b/b_crit=${r.b}`).not.toBe('unresolved');
          // The classification may only differ right at the critical impact parameter.
          if (Math.abs(r.b - 1) > 0.002) expect(a.outcome, `b/b_crit=${r.b}`).toBe(ref[i].outcome);
          if (a.outcome !== 'escaped' || ref[i].outcome !== 'escaped') return;
          // First disk-plane crossing (primary image) within 0.01 Rs of the reference.
          if (a.crossings.length && ref[i].crossings.length) expect(Math.abs(a.crossings[0] - ref[i].crossings[0])).toBeLessThan(0.01);
          // Within ±0.5 % of b_crit the analytic photon ring replaces the traced sky.
          if (Math.abs(r.b - 1) > 0.005) errors.push(angle(a.dir, ref[i].dir) / opticPx);
        });
        errors.sort((x, y) => x - y);
        expect(errors[Math.floor(errors.length * 0.95)]).toBeLessThan(0.35);
        expect(errors[errors.length - 1]).toBeLessThan(1);
      });
    }
  }
});

