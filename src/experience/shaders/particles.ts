/** One particle population for every chapter; positions are procedural or precomputed per seed. */
export const PARTICLES_VERT = /* glsl */ `
attribute vec4 aSeed;        // x: id fraction, yzw: random
attribute vec3 aExhibit;
attribute vec3 aConstellation;
attribute vec3 aLorenz;
uniform float uTime;
uniform float uFrom;
uniform float uTo;
uniform float uMix;
uniform float uPixelRatio;
uniform float uSize;
uniform vec3 uAnchors[7];
uniform float uViewportH;
uniform float uDim;
uniform float uGain;
varying vec3 vColor;
varying float vAlpha;

const float PI = 3.14159265;

vec3 hash3(float n) { return fract(sin(vec3(n, n + 1.7, n + 3.1)) * vec3(43758.5453, 22578.1459, 19642.3490)); }

vec3 diskPos(vec4 s, float t) {
  if (s.y < 0.45) {
    float r = mix(11.0, 30.0, pow(s.z, 1.1));
    float a = s.w * 2.0 * PI + t * 1.15 * pow(r, -1.5);
    float y = (s.x - 0.5) * 0.09 * r * (0.3 + s.y);
    return vec3(cos(a) * r, y, sin(a) * r);
  }
  vec3 h = hash3(s.x * 911.0) * 2.0 - 1.0;
  return normalize(h) * mix(26.0, 70.0, s.z) + vec3(0.0, h.y * 6.0, 0.0);
}

vec3 formationPos(vec4 s, float t) {
  vec3 o = uAnchors[1];
  vec3 p;
  if (s.y < 0.16) {
    vec3 h = hash3(s.x * 311.0) * 2.0 - 1.0;
    p = h * pow(s.z, 1.6) * vec3(1.6, 0.9, 1.3);
  } else if (s.y < 0.86) {
    float arm = floor(fract(s.x * 7.13) * 3.0);
    float th = s.z * 9.0 + arm * 2.3;
    float r = 0.9 * exp(0.19 * th);
    float thick = 0.12 + 0.05 * r;
    vec3 j = (hash3(s.x * 97.0 + arm) - 0.5) * thick * (0.6 + 1.2 * pow(fract(s.w * 3.7), 3.0));
    float a = th - t * 0.035 * (1.0 + 2.0 / r);
    p = vec3(cos(a) * r, 0.0, sin(a) * r) + j;
    p.y += sin(a * 0.7 + r * 0.4) * 0.35 * r * 0.15;
    if (arm > 1.5) p *= vec3(1.0, 1.0, 0.75);
  } else {
    vec3 h = hash3(s.x * 517.0) * 2.0 - 1.0;
    p = h * vec3(22.0, 12.0, 14.0);
  }
  float c = cos(0.55), sn = sin(0.55);
  p = vec3(p.x, c * p.y - sn * p.z, sn * p.y + c * p.z);
  float cy = cos(0.4), sy = sin(0.4);
  p = vec3(cy * p.x + sy * p.z, p.y, -sy * p.x + cy * p.z);
  return o + p;
}

// Systems: three orbits with travelling packets, transfer arcs and a core (conceptual).
vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 rotY3(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 orbitPoint(float k, float a, float r) {
  vec3 p = vec3(cos(a) * r, 0.0, sin(a) * r);
  return rotY3(rotX(p, 0.35 + k * 0.62), k * 1.05);
}
vec3 systemsPos(vec4 s, float t) {
  vec3 o = uAnchors[2];
  float k = floor(fract(s.x * 5.31) * 3.0);
  float r = 2.5 + k * 1.0;
  if (s.y < 0.3) {
    float a = s.z * 6.2832 + t * (0.22 - k * 0.05) * (k == 1.0 ? -1.0 : 1.0);
    return o + orbitPoint(k, a, r) + (hash3(s.x * 29.0) - 0.5) * 0.04;
  }
  if (s.y < 0.62) {
    float lanes = 9.0 + k * 3.0;
    float base = s.z * 6.2832;
    float packet = floor(base / 6.2832 * lanes) + pow(fract(base / 6.2832 * lanes), 2.0) * 0.35;
    float a = packet / lanes * 6.2832 + t * (0.22 - k * 0.05) * (k == 1.0 ? -1.0 : 1.0);
    vec3 j = (hash3(s.x * 41.0) - 0.5) * vec3(0.12, 0.08, 0.12);
    return o + orbitPoint(k, a, r) + j;
  }
  if (s.y < 0.78) {
    float ex = floor(s.z * 4.0);
    float u = fract(s.w + t * 0.12);
    float a0 = ex * 1.57 + 0.4;
    vec3 p0 = orbitPoint(k, a0 + t * (0.22 - k * 0.05), r);
    vec3 p1 = orbitPoint(mod(k + 1.0, 3.0), a0 + 0.8 + t * 0.15, 2.5 + mod(k + 1.0, 3.0) * 1.0);
    vec3 mid = (p0 + p1) * 0.5 * 1.25;
    vec3 p = mix(mix(p0, mid, u), mix(mid, p1, u), u);
    return o + p + (hash3(s.x * 13.0) - 0.5) * 0.05;
  }
  if (s.y < 0.9) {
    vec3 h = normalize(hash3(s.x * 211.0) - 0.5);
    return o + rotY3(h * (0.6 + 0.2 * s.z), t * 0.15);
  }
  vec3 h = hash3(s.x * 517.0) * 2.0 - 1.0;
  return o + h * vec3(22.0, 12.0, 14.0);
}

vec3 horizonPos(vec4 s, float t) {
  vec3 o = uAnchors[6];
  float x = (s.z - 0.5) * 90.0 + mod(t * 0.4 + s.x * 37.0, 6.0);
  float z = -6.0 - s.w * 60.0;
  float y = -3.0 + pow(s.y, 3.0) * 16.0 + sin(t * 0.2 + s.x * 40.0) * 0.2;
  return o + vec3(x, y, z);
}

vec3 chapterPos(float k, vec4 s, float t) {
  if (k < 0.5) return diskPos(s, t);
  if (k < 1.5) return formationPos(s, t);
  if (k < 2.5) return systemsPos(s, t);
  if (k < 3.5) return aExhibit;
  if (k < 4.5) return aConstellation;
  if (k < 5.5) return aLorenz;
  return horizonPos(s, t);
}

void main() {
  vec4 s = aSeed;
  vec3 a = chapterPos(uFrom, s, uTime);
  vec3 b = chapterPos(uTo, s, uTime);
  float st = s.y * 0.3;
  float m = clamp((uMix - st) / 0.7, 0.0, 1.0);
  m = m * m * (3.0 - 2.0 * m);
  vec3 mid = (a + b) * 0.5 + (hash3(s.x * 97.0) - 0.5) * (1.5 + length(b - a) * 0.05) + vec3(0.0, length(b - a) * 0.06, 0.0);
  vec3 p = mix(mix(a, mid, m), mix(mid, b, m), m);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;
  // Hidden behind the black hole's shadow.
  vec3 toBH = -cameraPosition;
  vec3 toP = p - cameraPosition;
  float dBH = length(toBH);
  float cosA = dot(normalize(toBH), normalize(toP));
  float occl = (dot(toP, toP) > dBH * dBH) ? smoothstep(cos(asin(min(4.2 / dBH, 1.0))), cos(asin(min(3.0 / dBH, 1.0))), cosA) : 0.0;
  float base = uSize * (0.5 + s.w * 1.2);
  float flight = 4.0 * m * (1.0 - m);
  float size = base * uViewportH * 0.0016 / max(depth, 0.1) * (1.0 + flight * 0.6);
  float near = (1.0 - smoothstep(2.5, 9.0, depth));
  size *= 1.0 + near * 5.0;
  float px = size * uPixelRatio;
  float minPx = 2.2;
  // No sub-2 px sprites: widen and keep the energy of a 1 px point (×2.4 for the Gaussian peak).
  float areaGain = px < minPx ? min(1.0, max(px, 1.0) * max(px, 1.0) / (minPx * minPx) * 2.4) : 1.0;
  gl_PointSize = clamp(max(px, minPx), minPx, 64.0);
  float bright = (0.35 + 1.4 * pow(s.z, 3.0)) * uGain;
  vAlpha = bright * mix(1.0, 0.18, near) * smoothstep(0.2, 1.5, depth) * uDim * (1.0 - occl) * areaGain;
  vColor = mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.99, 0.96), s.w);
}
`;

export const PARTICLES_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
uniform float uOpacity;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float a = exp(-d * 3.5);
  gl_FragColor = vec4(vColor * a * vAlpha * uOpacity * 1.6, 1.0);
}
`;
