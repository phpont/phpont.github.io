import { CAMERA_RAY } from './common';

/**
 * Mandelbulb sphere tracing. Distance estimator, normal and loop structure are
 * ported from shaders/raymarch.wgsl in https://github.com/phpont/3d_fractal_rust
 * (same author) to GLSL ES 3.0. Shading was rewritten for the Black Signal
 * palette; the soft-shadow pass was replaced by cheap step-count occlusion so it
 * fits a background budget. Iterations and steps are capped by constants.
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

  // Bounding sphere r = 1.25.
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
      // Obsidian body, lunar-titanium speculars, signal-blue rim.
      vec3 body = mix(vec3(0.006, 0.007, 0.010), vec3(0.030, 0.034, 0.044), smoothstep(0.0, 0.6, trap));
      occ = occ * occ;
      col = body * (0.2 + 1.4 * diff) * occ;
      col += vec3(0.92, 0.95, 1.0) * spec * 1.1 * occ * (0.3 + diff);
      col += vec3(0.25, 0.38, 0.85) * fres * 0.35 * occ;
      col += vec3(0.80, 0.88, 1.0) * exp(-trap * 60.0) * 0.9 * occ * diff;
    }
    col += vec3(0.35, 0.48, 0.95) * glow * 0.12;
  }
  gl_FragColor = vec4(col * uWeight, 1.0);
}
`;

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
  vec3 col = vec3(0.0);
  // Closest approach of the ray to the planet center.
  float tc = max(-b, 0.0);
  float dmin = length(ro + rd * tc);
  float alt = dmin - R;
  vec3 limbN = normalize(ro + rd * tc);
  float sunFacing = smoothstep(-0.35, 0.6, dot(limbN, uSunDir));
  if (disc > 0.0 && -b - sqrt(disc) > 0.0) {
    float t = -b - sqrt(disc);
    vec3 n = normalize(ro + rd * t);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 6.0);
    float lit = smoothstep(-0.1, 0.4, dot(n, uSunDir));
    col = vec3(0.004, 0.006, 0.010) + vec3(0.12, 0.17, 0.30) * rim * (0.3 + lit) + vec3(0.02, 0.025, 0.035) * lit;
  } else {
    // Thin atmosphere: bright scattering shell just above the limb.
    float shell = exp(-max(alt, 0.0) / uAtmo);
    float line = exp(-max(alt, 0.0) / (uAtmo * 0.12));
    col += vec3(0.30, 0.45, 0.95) * shell * 0.4 * (0.25 + sunFacing);
    col += vec3(0.95, 0.97, 1.0) * line * 1.5 * sunFacing;
  }
  gl_FragColor = vec4(col * uWeight, 1.0);
}
`;
