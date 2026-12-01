/**
 * Shared surface material for every solid in the universe (Obsidian and Lunar
 * Titanium are two parameterizations of the same shader). Lighting is a small
 * procedural environment — a void with one cool key (the direction of the black
 * hole's glow) and a faint horizon band — so reflections read as the same scene
 * everywhere. Thin emissive inlays replace wireframes.
 */
export const SURFACE_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
void main() {
  vL = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const SURFACE_FRAG = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
uniform vec3 uKeyDir;
uniform float uOpacity;
uniform float uMetal;       // 0 obsidian .. 1 titanium
uniform vec3 uBase;
uniform vec3 uSize;         // local box size, for inlays
uniform float uInlay;       // emissive inlay intensity
uniform float uFogNear;
uniform float uFogFar;

vec3 envLight(vec3 r) {
  vec3 c = vec3(0.006, 0.007, 0.011);
  float k = max(dot(r, uKeyDir), 0.0);
  c += vec3(0.85, 0.90, 1.00) * pow(k, 60.0) * 5.0;   // key: the black hole's glow
  c += vec3(0.32, 0.40, 0.62) * pow(k, 4.0) * 0.5;
  c += vec3(0.50, 0.55, 0.66) * smoothstep(0.6, 0.97, r.y) * 0.16; // overhead softbox
  float f = max(dot(r, normalize(vec3(0.8, 0.15, 0.55))), 0.0);
  c += vec3(0.18, 0.26, 0.50) * pow(f, 8.0) * 0.45;    // cool fill
  c += vec3(0.35, 0.45, 0.75) * exp(-abs(r.y + 0.05) * 12.0) * 0.08;
  return c;
}

void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  float ndv = max(dot(n, v), 0.0);
  vec3 f0 = mix(vec3(0.045), vec3(0.62, 0.66, 0.72), uMetal);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
  vec3 r = reflect(-v, n);
  vec3 spec = envLight(r) * F;
  float diff = max(dot(n, uKeyDir), 0.0);
  float top = max(n.y, 0.0);
  vec3 col = uBase * (0.18 + 1.6 * diff + 0.35 * top) * (1.0 - uMetal * 0.6) + spec;

  // Inlay: a thin luminous seam inset from the edges of the top and front faces.
  vec3 h = uSize * 0.5;
  vec3 q = abs(vL);
  float seam = 0.0;
  if (uInlay > 0.0 && n.z > 0.8) {
    // One horizontal light seam near the top of the front face, like a strip light in machined metal.
    float inset = 0.06 + h.y * 0.18;
    float y = h.y - inset - vL.y;
    float line = smoothstep(0.012, 0.0, abs(y));
    float ends = smoothstep(0.0, 0.25, h.x - inset - q.x);
    seam = line * ends;
  }
  col += vec3(0.62, 0.74, 1.0) * seam * uInlay;

  // Depth fog toward the void separates planes without flattening contrast.
  float dist = length(cameraPosition - vW);
  float fog = smoothstep(uFogNear, uFogFar, dist);
  col *= 1.0 - fog * 0.85;
  gl_FragColor = vec4(col, uOpacity);
}
`;
