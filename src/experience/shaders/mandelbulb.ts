import { CAMERA_RAY } from './common';

/**
 * Distance estimator and normals ported from 3d_fractal_rust's raymarch.wgsl; shading
 * rewritten, soft shadows replaced by step-count occlusion to fit a background budget.
 */
export const MANDELBULB_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uPower;
uniform int uMaxIter;
uniform int uMaxSteps;
uniform float uEps;
uniform vec3 uCenter;
uniform float uScale;
uniform float uWeight;
uniform vec3 uLightDir;
${CAMERA_RAY}

const int MAX_ITER_CAP = 12;
const int MAX_STEPS_CAP = 160;

vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }

// Returns (distance, iterations, orbit trap).
vec3 mandelbulbDE(vec3 p) {
  vec3 z = p;
  float dr = 1.0;
  float r = 0.0;
  float trap = 1e9;
  int it = 0;
  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= uMaxIter) break;
    r = length(z);
    trap = min(trap, abs(r - 1.0));
    if (r > 2.0) break;
    float rc = max(r, 1e-6);
    float theta = acos(clamp(z.z / rc, -1.0, 1.0));
    float phi = atan(z.y, z.x);
    float zr = pow(rc, uPower);
    dr = pow(rc, uPower - 1.0) * uPower * dr + 1.0;
    float st = sin(theta * uPower);
    z = zr * vec3(st * cos(phi * uPower), st * sin(phi * uPower), cos(theta * uPower)) + p;
    it = i;
  }
  float rr = max(r, 1e-6);
  return vec3(0.5 * log(rr) * rr / max(dr, 1e-6), float(it), trap);
}

vec3 normalAt(vec3 p) {
  float e = 0.0015;
  return normalize(vec3(
    mandelbulbDE(p + vec3(e, 0, 0)).x - mandelbulbDE(p - vec3(e, 0, 0)).x,
    mandelbulbDE(p + vec3(0, e, 0)).x - mandelbulbDE(p - vec3(0, e, 0)).x,
    mandelbulbDE(p + vec3(0, 0, e)).x - mandelbulbDE(p - vec3(0, 0, e)).x));
}

void main() {
  vec3 rdW = cameraRay(vUv);
  float spin = uTime * 0.05;
  vec3 ro = rotY((uCamPos - uCenter) / uScale, spin);
  vec3 rd = rotY(rdW, spin);
  vec3 col = vec3(0.0);

  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.5625;
  float disc = b * b - c;
  if (disc > 0.0) {
    float t = max(-b - sqrt(disc), 0.0);
    float tEnd = -b + sqrt(disc);
    float glow = 0.0;
    bool hit = false;
    int steps = 0;
    vec3 info;
    for (int i = 0; i < MAX_STEPS_CAP; i++) {
      if (i >= uMaxSteps || t > tEnd) break;
      info = mandelbulbDE(ro + rd * t);
      glow += exp(-info.x * 40.0) * 0.02;
      if (info.x < uEps * t) { hit = true; steps = i; break; }
      t += info.x * 0.9;
    }
    if (hit) {
      vec3 p = ro + rd * t;
      vec3 n = normalAt(p);
      vec3 l = normalize(rotY(uLightDir, spin));
      float diff = max(dot(n, l), 0.0);
      vec3 h = normalize(l - rd);
      float spec = pow(max(dot(n, h), 0.0), 48.0);
      float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
      float occ = 1.0 - float(steps) / float(uMaxSteps);
      float trap = clamp(info.z, 0.0, 1.0);
      vec3 body = mix(vec3(0.006, 0.007, 0.010), vec3(0.030, 0.034, 0.044), smoothstep(0.0, 0.6, trap));
      occ = occ * occ;
      col = body * (0.2 + 1.4 * diff) * occ;
      col += vec3(0.92, 0.95, 1.0) * spec * 1.5 * occ * (0.3 + diff);
      col += vec3(0.25, 0.38, 0.85) * fres * 0.55 * occ;
      col += vec3(0.80, 0.88, 1.0) * exp(-trap * 60.0) * 0.9 * occ * diff;
    }
    col += vec3(0.35, 0.48, 0.95) * glow * 0.12;
  }
  gl_FragColor = vec4(col * uWeight, 1.0);
}
`;

/** Horizon with approximate single scattering: optical depth from the chord through an exponential shell. */
export const HORIZON_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmo;
uniform float uWeight;
uniform vec3 uSunDir;
${CAMERA_RAY}

void main() {
  vec3 ro = uCamPos - uPlanetCenter;
  vec3 rd = cameraRay(vUv);
  float R = uPlanetRadius;
  float b = dot(ro, rd);
  float c = dot(ro, ro) - R * R;
  float disc = b * b - c;
  float tc = max(-b, 0.0);
  vec3 pc = ro + rd * tc;
  float dmin = length(pc);
  float alt = max(dmin - R, 0.0);
  vec3 limbN = normalize(pc);
  float mu = dot(limbN, uSunDir);
  float lit = smoothstep(-0.25, 0.5, mu);
  vec3 col = vec3(0.0);
  bool hitsGround = disc > 0.0 && -b - sqrt(disc) > 0.0;
  // Chord length through the exponential shell at the closest altitude (≈ sqrt(2πRH)).
  float H = uAtmo;
  float chord = sqrt(6.2832 * R * H);
  float dens = exp(-alt / H);
  float tauR = dens * chord * 0.055;           // Rayleigh-like, cold
  float tauM = exp(-alt / (H * 0.25)) * chord * 0.03; // thin, bright, near the surface
  vec3 rayleigh = vec3(0.22, 0.38, 1.0) * (1.0 - exp(-tauR));
  vec3 mie = vec3(1.0, 0.98, 0.96) * (1.0 - exp(-tauM));
  if (hitsGround) {
    float t = -b - sqrt(disc);
    vec3 n = normalize(ro + rd * t);
    float ndl = dot(n, uSunDir);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    col = vec3(0.003, 0.004, 0.007) + vec3(0.06, 0.09, 0.18) * rim * smoothstep(-0.2, 0.5, ndl);
    col += vec3(0.02, 0.025, 0.035) * smoothstep(-0.05, 0.6, ndl);
  } else {
    col = (rayleigh * 0.9 + mie * 1.6) * (0.08 + lit * 1.2);
  }
  gl_FragColor = vec4(col * uWeight, 1.0);
}
`;
