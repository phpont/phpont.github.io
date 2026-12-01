/** Shared GLSL chunks. All noise here is original value noise (no third-party code). */

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Camera ray from the actual three.js camera (view offset included). */
export const CAMERA_RAY = /* glsl */ `
uniform vec3 uCamPos;
uniform mat4 uCamWorld;
uniform mat4 uProjInv;
vec3 cameraRay(vec2 uv) {
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  return normalize(mat3(uCamWorld) * (p.xyz / p.w));
}
`;

export const NOISE = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash13(i);
  float b = hash13(i + vec3(1, 0, 0));
  float c = hash13(i + vec3(0, 1, 0));
  float d = hash13(i + vec3(1, 1, 0));
  float e = hash13(i + vec3(0, 0, 1));
  float f1 = hash13(i + vec3(1, 0, 1));
  float g = hash13(i + vec3(0, 1, 1));
  float h = hash13(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}
const mat3 ROT3 = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float fbm(vec3 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * vnoise(p);
    p = ROT3 * p * 2.03;
    a *= 0.5;
  }
  return s;
}
`;

/** Procedural starfield sampled by direction, so lensing bends it coherently. */
export const STARS = /* glsl */ `
vec3 starLayer(vec3 dir, float scale, float density, float size) {
  vec3 p = dir * scale;
  vec3 cell = floor(p);
  vec3 col = vec3(0.0);
  vec3 r = hash33(cell);
  if (r.x < density) {
    vec3 starPos = cell + 0.15 + 0.7 * hash33(cell + 17.0);
    float d = length(cross(dir, normalize(starPos))) * scale;
    float b = smoothstep(size, 0.0, d);
    float temp = r.y;
    vec3 tint = mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.97, 0.92), temp);
    col = tint * b * (0.25 + 2.5 * pow(r.z, 6.0));
  }
  return col;
}
vec3 starfield(vec3 dir, float density) {
  vec3 c = starLayer(dir, 90.0, 0.08 * density, 0.06);
  c += starLayer(dir, 220.0, 0.10 * density, 0.08) * 0.55;
  c += starLayer(dir, 480.0, 0.12 * density, 0.10) * 0.3;
  // Faint galactic band along a tilted great circle; makes lensing of the sky legible.
  vec3 bandN = normalize(vec3(0.25, 0.92, -0.3));
  float band = exp(-pow(dot(dir, bandN) / 0.16, 2.0));
  float dust = fbm(dir * 7.0, 4);
  c += vec3(0.10, 0.13, 0.20) * band * smoothstep(0.35, 0.8, dust) * 0.35;
  return c;
}
`;
