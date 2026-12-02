/**
 * `traceCartesian` mirrors the GLSL integrator step for step, in double precision.
 * `deflectionBinet` is the independent reference: u'' + u = 1.5 u² in the orbital angle.
 */
export type V3 = [number, number, number];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const len = (a: V3) => Math.sqrt(dot(a, a));
const norm = (a: V3): V3 => {
  const l = len(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Critical impact parameter for photons from infinity, 3√3/2 Rs. */
export const B_CRITICAL = (3 * Math.sqrt(3)) / 2;

/** Integration limits of shaders/blackhole.ts, interpolated into the GLSL so both stay identical. */
export const SHADER_TRACE = { loopCap: 400, farScale: 1.6, farMin: 60, stepOffset: 0.85, minStep: 0.012, maxStep: 2.5 } as const;

/** The shader's options for a camera at `origin` with a tier's step count and step factor. */
export function shaderTrace(origin: V3, tier: { steps: number; stepK: number }): TraceOptions {
  return {
    stepK: tier.stepK,
    maxSteps: Math.min(tier.steps, SHADER_TRACE.loopCap),
    far: Math.max(len(origin) * SHADER_TRACE.farScale, SHADER_TRACE.farMin),
    minStep: SHADER_TRACE.minStep,
    maxStep: SHADER_TRACE.maxStep,
  };
}

export interface TraceOptions {
  stepK: number;
  maxSteps: number;
  far: number;
  /** Old behaviour (velocity renormalized each step), kept to prove it was wrong. */
  renormalize?: boolean;
  minStep?: number;
  maxStep?: number;
}

export interface TraceResult {
  outcome: 'escaped' | 'captured' | 'unresolved';
  dir: V3;
  steps: number;
  /** Radii of disk-plane (y = 0) crossings, in order. */
  crossings: number[];
  /** Max relative drift of h and of the energy-like invariant |v|² − h²/r³. */
  drift: { h: number; energy: number };
}

const accel = (p: V3, h2: number): V3 => {
  const r2 = dot(p, p);
  const r5 = r2 * r2 * Math.sqrt(r2);
  const k = (-1.5 * h2) / r5;
  return [p[0] * k, p[1] * k, p[2] * k];
};

export function traceCartesian(origin: V3, direction: V3, o: TraceOptions): TraceResult {
  let pos = origin;
  let vel = norm(direction);
  const h2 = dot(cross(pos, vel), cross(pos, vel));
  const h0 = Math.sqrt(h2);
  const e0 = dot(vel, vel) - h2 / Math.pow(len(pos), 3);
  const crossings: number[] = [];
  let dh = 0;
  let de = 0;
  const minStep = o.minStep ?? SHADER_TRACE.minStep;
  const maxStep = o.maxStep ?? SHADER_TRACE.maxStep;
  for (let i = 0; i < o.maxSteps; i++) {
    const r = len(pos);
    if (r < 1) return { outcome: 'captured', dir: norm(vel), steps: i, crossings, drift: { h: dh, energy: de } };
    if (r > o.far && dot(pos, vel) > 0) return { outcome: 'escaped', dir: norm(vel), steps: i, crossings, drift: { h: dh, energy: de } };
    const dt = Math.min(maxStep, Math.max(minStep, o.stepK * (r - SHADER_TRACE.stepOffset)));
    const k1v = accel(pos, h2);
    const k1x = vel;
    const k2v = accel(add(pos, k1x, 0.5 * dt), h2);
    const k2x = add(vel, k1v, 0.5 * dt);
    const k3v = accel(add(pos, k2x, 0.5 * dt), h2);
    const k3x = add(vel, k2v, 0.5 * dt);
    const k4v = accel(add(pos, k3x, dt), h2);
    const k4x = add(vel, k3v, dt);
    const npos = add(pos, add(add(k1x, add(k2x, k3x), 2), k4x), dt / 6);
    let nvel = add(vel, add(add(k1v, add(k2v, k3v), 2), k4v), dt / 6);
    if (pos[1] * npos[1] < 0) {
      const t = pos[1] / (pos[1] - npos[1]);
      const hit = add(pos, add(npos, pos, -1), t);
      crossings.push(Math.hypot(hit[0], hit[2]));
    }
    if (o.renormalize) nvel = norm(nvel);
    pos = npos;
    vel = nvel;
    if (!o.renormalize) {
      const hc = len(cross(pos, vel));
      dh = Math.max(dh, Math.abs(hc - h0) / h0);
      const e = dot(vel, vel) - h2 / Math.pow(len(pos), 3);
      de = Math.max(de, Math.abs(e - e0) / Math.abs(e0));
    }
  }
  return { outcome: 'unresolved', dir: norm(vel), steps: o.maxSteps, crossings, drift: { h: dh, energy: de } };
}

/** Deflection of a photon from infinity; Infinity when captured (b < 3√3/2). */
export function deflectionBinet(b: number, dphi = 2e-5): number {
  // u' at infinity: (du/dφ)² = 1/b² − u² + u³ (Rs = 1); starts at u = 0 with u' = 1/b.
  let u = 0;
  let w = 1 / b;
  let phi = 0;
  const f = (uu: number) => -uu + 1.5 * uu * uu;
  for (let i = 0; i < 4e7; i++) {
    const k1u = w;
    const k1w = f(u);
    const k2u = w + 0.5 * dphi * k1w;
    const k2w = f(u + 0.5 * dphi * k1u);
    const k3u = w + 0.5 * dphi * k2w;
    const k3w = f(u + 0.5 * dphi * k2u);
    const k4u = w + dphi * k3w;
    const k4w = f(u + dphi * k3u);
    const nu = u + (dphi / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
    const nw = w + (dphi / 6) * (k1w + 2 * k2w + 2 * k3w + k4w);
    if (nu >= 1) return Infinity;
    if (nu < 0) {
      phi += dphi * (u / (u - nu));
      return phi - Math.PI;
    }
    u = nu;
    w = nw;
    phi += dphi;
  }
  return NaN;
}

export function deflectionCartesian(b: number, o: TraceOptions, start = 2000): { deflection: number; result: TraceResult } {
  const origin: V3 = [b, 0.0, -start];
  const result = traceCartesian(origin, [0, 0, 1], o);
  const d = result.dir;
  const angle = Math.acos(Math.max(-1, Math.min(1, d[2])));
  return { deflection: angle, result };
}
