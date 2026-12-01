/**
 * Lorenz system with fixed-step classical RK4.
 * Ported from DopeChaos `chaos-core` (crates/chaos-core/src/{lorenz,integrator}.rs,
 * https://github.com/phpont/DopeChaos), same author. Ported to TypeScript because
 * the site needs it in the browser without a WASM toolchain; behavior and error
 * handling mirror the Rust version.
 */
export interface LorenzParams {
  sigma: number;
  rho: number;
  beta: number;
}

export const LORENZ_DEFAULTS: LorenzParams = { sigma: 10, rho: 28, beta: 8 / 3 };

/** Parameter bounds exposed in the UI, chosen to keep trajectories bounded and cheap. */
export const LORENZ_BOUNDS = {
  sigma: [1, 20],
  rho: [1, 60],
  beta: [0.5, 6],
  dt: [0.001, 0.01],
} as const;

export type Vec3 = [number, number, number];

export function derivative(s: Vec3, p: LorenzParams): Vec3 {
  return [p.sigma * (s[1] - s[0]), s[0] * (p.rho - s[2]) - s[1], s[0] * s[1] - p.beta * s[2]];
}

const finite = (v: Vec3) => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

export class LorenzStepError extends Error {}

/** One RK4 step. Throws on invalid input, like the Rust `rk4_step` returning Err. */
export function rk4Step(s: Vec3, p: LorenzParams, dt: number): Vec3 {
  if (!Number.isFinite(dt) || dt <= 0) throw new LorenzStepError('InvalidStep');
  if (!finite(s)) throw new LorenzStepError('NonFiniteState');
  if (!Number.isFinite(p.sigma) || !Number.isFinite(p.rho) || !Number.isFinite(p.beta)) {
    throw new LorenzStepError('NonFiniteParameters');
  }
  const k1 = derivative(s, p);
  const k2 = derivative([s[0] + k1[0] * dt * 0.5, s[1] + k1[1] * dt * 0.5, s[2] + k1[2] * dt * 0.5], p);
  const k3 = derivative([s[0] + k2[0] * dt * 0.5, s[1] + k2[1] * dt * 0.5, s[2] + k2[2] * dt * 0.5], p);
  const k4 = derivative([s[0] + k3[0] * dt, s[1] + k3[1] * dt, s[2] + k3[2] * dt], p);
  const next: Vec3 = [
    s[0] + ((k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) / 6) * dt,
    s[1] + ((k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) / 6) * dt,
    s[2] + ((k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]) / 6) * dt,
  ];
  if (!finite(next)) throw new LorenzStepError('NonFiniteResult');
  return next;
}

export function clampParams(p: LorenzParams): LorenzParams {
  const c = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
  return { sigma: c(p.sigma, LORENZ_BOUNDS.sigma), rho: c(p.rho, LORENZ_BOUNDS.rho), beta: c(p.beta, LORENZ_BOUNDS.beta) };
}

/**
 * Integrates `count` samples of the trajectory, skipping `transient` steps so the
 * samples lie on the attractor. Writes xyz triples into `out`.
 */
export function sampleTrajectory(
  out: Float32Array,
  count: number,
  p: LorenzParams,
  dt = 0.005,
  stride = 2,
  transient = 2000,
  start: Vec3 = [1, 1, 1],
): Vec3 {
  let s = start;
  for (let i = 0; i < transient; i++) s = rk4Step(s, p, dt);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < stride; k++) s = rk4Step(s, p, dt);
    out[i * 3] = s[0];
    out[i * 3 + 1] = s[1];
    out[i * 3 + 2] = s[2];
  }
  return s;
}

/**
 * Samples `count` points spaced evenly along the trajectory's arc length.
 * Time-uniform samples crowd where the flow is slow and leave the outer wings
 * sparse; arc-length spacing shows the whole attractor with even density.
 * The trajectory itself is the same RK4 integration.
 */
export function sampleByArcLength(out: Float32Array, count: number, p: LorenzParams, dt = 0.004, steps = count * 6, transient = 2000): void {
  let s: Vec3 = [1, 1, 1];
  for (let i = 0; i < transient; i++) s = rk4Step(s, p, dt);
  const start = s;
  let total = 0;
  for (let i = 0; i < steps; i++) {
    const n = rk4Step(s, p, dt);
    total += Math.hypot(n[0] - s[0], n[1] - s[1], n[2] - s[2]);
    s = n;
  }
  const ds = total / count;
  s = start;
  let acc = 0;
  let k = 0;
  for (let i = 0; i < steps && k < count; i++) {
    const n = rk4Step(s, p, dt);
    acc += Math.hypot(n[0] - s[0], n[1] - s[1], n[2] - s[2]);
    s = n;
    while (acc >= ds && k < count) {
      out[k * 3] = s[0];
      out[k * 3 + 1] = s[1];
      out[k * 3 + 2] = s[2];
      k++;
      acc -= ds;
    }
  }
  for (; k < count; k++) out.copyWithin(k * 3, (k - 1) * 3, k * 3);
}
