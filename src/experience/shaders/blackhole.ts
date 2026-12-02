import { SHADER_TRACE as T } from '../math/geodesic';
import { CAMERA_RAY, NOISE, STARS } from './common';

const f = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const OPTICS_HEAD = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform int uSteps;
uniform float uStepK;
uniform float uDiskIn;
uniform float uDiskOut;
uniform float uExposure;
uniform float uBeaming;
uniform float uStarDensity;
uniform float uWeight;
uniform float uDetail;
uniform float uCorona;
uniform float uSkyOnly;
uniform vec4 uTextRect;   // uv-space rect (x0, y0, x1, y1) of the identity block
uniform float uTextMask;  // 0..1 local exposure reduction behind text
uniform vec2 uAspect;     // (aspect, 1) for mask rounding
${CAMERA_RAY}
${NOISE}
${STARS}

`;

const DISK_CHUNK = /* glsl */ `
vec3 diskRamp(float t) {
  vec3 c0 = vec3(0.020, 0.040, 0.110);
  vec3 c1 = vec3(0.180, 0.270, 0.560);
  vec3 c2 = vec3(0.620, 0.700, 0.860);
  vec3 c3 = vec3(1.000, 0.985, 0.960);
  t = clamp(t, 0.0, 1.0);
  if (t < 0.35) return mix(c0, c1, t / 0.35);
  if (t < 0.7) return mix(c1, c2, (t - 0.35) / 0.35);
  return mix(c2, c3, (t - 0.7) / 0.3);
}

float diskTexture(float r, float phi) {
  // Co-rotating frame (Ω ∝ r^-3/2); two phases half a period apart are cross-faded
  // so differential rotation never shears the texture without bound.
  float omega = 1.15 * pow(r, -1.5);
  float period = 30.0;
  float t0 = mod(uTime, period);
  float t1 = mod(uTime + period * 0.5, period);
  float w = abs(t0 / period * 2.0 - 1.0);
  float lr = log(r);
  float d = 0.0;
  for (int k = 0; k < 2; k++) {
    float tt = k == 0 ? t0 : t1;
    float a = phi - omega * tt;
    vec2 cs = vec2(cos(a), sin(a));
    float off = float(k) * 5.3;
    vec3 q = vec3(cs * 1.6, lr * 4.2 + off);
    vec2 warp = vec2(fbm(q * 1.1 + 1.7, 2), fbm(q * 1.1 + 9.2, 2)) - 0.5;
    vec3 qw = q + vec3(warp * 1.5, warp.x * 0.8);
    float clumps = fbm(qw * 1.7, int(uDetail));
    float fil = fbm(vec3(cs * 3.6, lr * 20.0 + off) + vec3(warp, 0.0) * 0.7, 3);
    float v = smoothstep(0.30, 0.80, clumps) * 1.2 + pow(fil, 2.4) * 0.7 * (0.35 + clumps);
    d += (k == 0 ? (1.0 - w) : w) * v;
  }
  return d;
}

float diskMacro(float r, float phi) {
  float lr = log(r);
  float lanes = fbm(vec3(lr * 7.0, 3.1, 0.4), 3);
  float gaps = smoothstep(0.28, 0.5, lanes);
  return (0.35 + 0.65 * gaps) * (0.82 + 0.18 * cos(phi - 0.7 + lr * 1.5));
}



// Each crossing is shaded as a slab of finite optical depth: τ = τ0 / |cos θ|, I = S(1 − e^−τ).
vec4 shadeDiskSlab(vec3 hit, vec3 dir) {
  float r = length(hit.xz);
  float phi = atan(hit.z, hit.x);
  float x = (r - uDiskIn) / (uDiskOut - uDiskIn);
  float rr = uDiskIn / r;
  float flux = pow(rr, 1.9) * (1.0 - 0.82 * sqrt(rr)) / 0.22;
  float edgeIn = smoothstep(-0.02, 0.05, x);
  float edgeOut = 1.0 - smoothstep(0.35, 1.0, x);
  float tex = diskTexture(r, phi);
  float macro = diskMacro(r, phi);
  vec3 vdir = normalize(vec3(-hit.z, 0.0, hit.x));
  float beta = clamp(sqrt(0.5 / max(r - 1.0, 0.2)), 0.0, 0.7);
  float gamma = inversesqrt(1.0 - beta * beta);
  float g = sqrt(max(1.0 - 1.0 / r, 0.0)) / (gamma * (1.0 - beta * dot(vdir, -dir)));
  float boost = mix(1.0, pow(g, 3.0), uBeaming);
  float lum = clamp(0.6 + 0.75 * (tex - 0.45) + 0.25 * (macro - 0.6), 0.2, 1.3);
  float mu = max(abs(dir.y), 0.07);
  float tau = (0.9 + 0.6 * tex) * edgeIn * edgeOut / mu;
  float alpha = 1.0 - exp(-tau);
  float temp = clamp(flux * 0.62 * mix(1.0, g, uBeaming) + 0.12, 0.0, 1.0);
  vec3 S = diskRamp(temp) * lum * flux * boost * 2.7;
  S += vec3(1.0, 0.99, 0.97) * exp(-max(x, 0.0) * 22.0) * boost * 1.5 * lum;
  return vec4(S * edgeIn * edgeOut * alpha, alpha);
}
`;

/**
 * Schwarzschild black hole (Rs = 1). Each pixel integrates x'' = -(3/2) h² x / r⁵ with
 * RK4. |v| is not invariant in this parametrization (|v|² − h²/r³ is), so the velocity
 * is never renormalized; math/geodesic.ts mirrors this integrator for the tests.
 */
export const BLACKHOLE_FRAG = /* glsl */ `
${OPTICS_HEAD}
vec3 accel(vec3 p, float h2) {
  float r2 = dot(p, p);
  float r5 = r2 * r2 * sqrt(r2);
  return -1.5 * h2 * p / r5;
}

${DISK_CHUNK}
vec4 traceRay(vec3 ro, vec3 rd, out float outTrans) {
  vec3 pos = ro;
  vec3 vel = rd;
  vec3 hv = cross(pos, vel);
  float h2 = dot(hv, hv);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  bool captured = false;
  bool escaped = false;
  int crossings = 0;
  float orderWeight = smoothstep(0.03, 0.065, abs(sqrt(h2) - 2.598));
  float far = max(length(ro) * ${f(T.farScale)}, ${f(T.farMin)});

  for (int i = 0; i < ${T.loopCap}; i++) {
    if (i >= uSteps) break;
    float r = length(pos);
    if (r < 1.0) { captured = true; break; }
    if (r > far && dot(pos, vel) > 0.0) { escaped = true; break; }
    float dt = clamp(uStepK * (r - ${f(T.stepOffset)}), ${f(T.minStep)}, ${f(T.maxStep)});
    vec3 k1v = accel(pos, h2);
    vec3 k1x = vel;
    vec3 k2v = accel(pos + 0.5 * dt * k1x, h2);
    vec3 k2x = vel + 0.5 * dt * k1v;
    vec3 k3v = accel(pos + 0.5 * dt * k2x, h2);
    vec3 k3x = vel + 0.5 * dt * k2v;
    vec3 k4v = accel(pos + dt * k3x, h2);
    vec3 k4x = vel + dt * k3v;
    vec3 npos = pos + dt / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
    vec3 nvel = vel + dt / 6.0 * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);

    if (pos.y * npos.y < 0.0) {
      float tc = pos.y / (pos.y - npos.y);
      vec3 hit = mix(pos, npos, tc);
      float rh = length(hit.xz);
      // Order ≥ 3 images (and order 2 near critical) are sub-pixel: the analytic ring replaces them.
      float w = crossings < 1 ? 1.0 : (crossings < 2 ? orderWeight : 0.0);
      if (w > 0.0 && rh > uDiskIn * 0.95 && rh < uDiskOut) {
        vec4 d = shadeDiskSlab(hit, normalize(mix(vel, nvel, tc)));
        col += trans * d.rgb * w;
        trans *= 1.0 - d.a * w;
      }
      crossings++;
    }
    pos = npos;
    vel = nvel; // |v| is not invariant for this parametrization; h² stays fixed (see math/geodesic.ts)
    if (trans < 0.01) break;
  }

  vec3 sky = escaped ? starfield(normalize(vel), uStarDensity) : vec3(0.0);
  outTrans = trans;
  return vec4(col + trans * sky, escaped ? 0.0 : trans);
}

void main() {
  vec3 ro = uCamPos;
  vec3 rd = cameraRay(vUv);
  // Derivatives before any divergent branch.
  vec2 px = vec2(dFdx(vUv.x), dFdy(vUv.y));
  if (uSkyOnly > 0.5) {
    gl_FragColor = vec4(starfield(rd, uStarDensity) * uExposure * uWeight, 0.0);
    return;
  }
  float rayTrans;
  vec4 res = traceRay(ro, rd, rayTrans);
  // Photon ring as a footprint-wide Gaussian in h, energy-conserving.
  float h = length(cross(ro, rd));
  float sigma = max(length(ro) * uPixelAngle * 0.75, 0.0025);
  float dh = (h - 2.598) / sigma;
  float ring = exp(-0.5 * dh * dh) * (0.006 / sigma);
  vec3 ringCol = vec3(0.78, 0.86, 1.0) * ring * 1.6;
  res.rgb += ringCol * rayTrans * rayTrans; // recedes behind plasma that lies in front of it
  vec3 col = res.rgb * uExposure;
  float peak = max(col.r, max(col.g, col.b));
  col *= (1.0 + peak / 24.0) / (1.0 + peak / 6.0);
  vec2 q = vUv;
  vec2 c = clamp(q, uTextRect.xy, uTextRect.zw);
  float dm = length((q - c) * uAspect);
  float m = 1.0 - uTextMask * (1.0 - smoothstep(0.0, 0.22, dm));
  col *= m;
  gl_FragColor = vec4(col * uWeight, res.a * uWeight);
}
`;
