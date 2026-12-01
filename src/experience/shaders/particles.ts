/**
 * One particle population shared by every chapter. Each particle has a
 * deterministic seed; its position in chapter k is either procedural (disk,
 * formation, horizon) or a precomputed attribute (systems, exhibition,
 * constellation, Lorenz). Transitions interpolate between the two chapter
 * positions with a per-particle stagger and a curved path.
 */
export const PARTICLES_VERT = /* glsl */ `
attribute vec4 aSeed;        // x: id fraction, yzw: random
attribute vec3 aSystems;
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
  // Keplerian-ish orbits outside the ISCO, thin with mild flaring, plus a deep-field halo.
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
  if (s.y < 0.58) {
    // Fibonacci sphere.
    float i = s.x * 20000.0;
    float phi = acos(1.0 - 2.0 * fract(i / 20000.0 + s.z * 0.00003));
    float th = PI * (3.0 - sqrt(5.0)) * i + t * 0.05;
    float r = 5.2 + (s.w - 0.5) * 0.25;
    return o + r * vec3(sin(phi) * cos(th), cos(phi), sin(phi) * sin(th));
  }
  if (s.y < 0.92) {
    // Three tilted orbital rings.
    float k = floor(s.z * 3.0);
    float r = 7.2 + k * 1.6 + (s.w - 0.5) * 0.18;
    float a = s.x * 6283.0 + t * (0.12 - k * 0.03);
    vec3 p = vec3(cos(a) * r, (s.w - 0.5) * 0.08, sin(a) * r);
    float tilt = 0.35 + k * 0.42;
    float c = cos(tilt), sn = sin(tilt);
    p = vec3(p.x, c * p.y - sn * p.z, sn * p.y + c * p.z);
    float yaw = k * 1.1;
    return o + vec3(cos(yaw) * p.x - sin(yaw) * p.z, p.y, sin(yaw) * p.x + cos(yaw) * p.z);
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
  if (k < 2.5) return aSystems;
  if (k < 3.5) return aExhibit;
  if (k < 4.5) return aConstellation;
  if (k < 5.5) return aLorenz;
  return horizonPos(s, t);
}

void main() {
  vec4 s = aSeed;
  vec3 a = chapterPos(uFrom, s, uTime);
  vec3 b = chapterPos(uTo, s, uTime);
  // Per-particle stagger keeps the morph from reading as a single crossfade.
  float st = s.y * 0.3;
  float m = clamp((uMix - st) / 0.7, 0.0, 1.0);
  m = m * m * (3.0 - 2.0 * m);
  // Coherent stream: a shared arc with a narrow per-particle tube, so mid-transition frames stay legible.
  vec3 mid = (a + b) * 0.5 + (hash3(s.x * 97.0) - 0.5) * (1.5 + length(b - a) * 0.05) + vec3(0.0, length(b - a) * 0.06, 0.0);
  vec3 p = mix(mix(a, mid, m), mix(mid, b, m), m);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;
  // The black hole (origin) occludes particles behind its shadow and inner disk.
  vec3 toBH = -cameraPosition;
  vec3 toP = p - cameraPosition;
  float dBH = length(toBH);
  float cosA = dot(normalize(toBH), normalize(toP));
  float occl = (dot(toP, toP) > dBH * dBH) ? smoothstep(cos(asin(min(4.2 / dBH, 1.0))), cos(asin(min(3.0 / dBH, 1.0))), cosA) : 0.0;
  float base = uSize * (0.5 + s.w * 1.2);
  // Near particles grow and fade (depth-of-field look); far ones stay pin-sharp.
  float flight = 4.0 * m * (1.0 - m);
  float size = base * uViewportH * 0.0016 / max(depth, 0.1) * (1.0 + flight * 0.6);
  float near = smoothstep(9.0, 2.5, depth);
  size *= 1.0 + near * 5.0;
  gl_PointSize = clamp(size * uPixelRatio, 1.0, 64.0);
  float bright = (0.35 + 1.4 * pow(s.z, 3.0)) * uGain;
  vAlpha = bright * mix(1.0, 0.18, near) * smoothstep(0.2, 1.5, depth) * uDim * (1.0 - occl);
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

/** Obsidian / lunar titanium surface for structures and exhibition objects. */
export const OBSIDIAN_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const OBSIDIAN_FRAG = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
uniform vec3 uKeyDir;
uniform float uOpacity;
uniform float uSheen;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  float key = max(dot(n, uKeyDir), 0.0);
  vec3 h = normalize(uKeyDir + v);
  float spec = pow(max(dot(n, h), 0.0), 60.0);
  vec3 col = vec3(0.004, 0.0045, 0.006);
  col += vec3(0.020, 0.022, 0.028) * key;
  col += vec3(0.9, 0.93, 1.0) * spec * uSheen * 0.6;
  col += vec3(0.16, 0.24, 0.55) * fres * 0.22;
  gl_FragColor = vec4(col, uOpacity);
}
`;
