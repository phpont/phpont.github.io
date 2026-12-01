import { CAMERA_RAY, NOISE, STARS } from './common';

/**
 * Schwarzschild black hole, units of the Schwarzschild radius (Rs = 1, M = 1/2).
 *
 * Each pixel integrates a null geodesic with RK4 using the Cartesian form of the
 * photon equation of motion, x'' = -(3/2) h^2 x / r^5, where h = |x × x'| is the
 * conserved specific angular momentum. This is exact for Schwarzschild up to the
 * integration error of the adaptive step; it is not a Kerr (rotating) model.
 *
 * The disk is a geometrically thin, procedurally textured plane (y = 0) between
 * uDiskIn (default 3 Rs, the ISCO) and uDiskOut. Every crossing of the plane is
 * shaded, which produces the lensed images above and below the shadow and the
 * thin photon ring. Doppler beaming and gravitational redshift are approximated
 * and mixed in by uBeaming (artistic control, documented in docs/monument).
 */
export const BLACKHOLE_FRAG = /* glsl */ `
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
uniform vec4 uTextRect;   // uv-space rect (x0, y0, x1, y1) of the identity block
uniform float uTextMask;  // 0..1 local exposure reduction behind text
uniform vec2 uAspect;     // (aspect, 1) for mask rounding
${CAMERA_RAY}
${NOISE}
${STARS}

vec3 accel(vec3 p, float h2) {
  float r2 = dot(p, p);
  float r5 = r2 * r2 * sqrt(r2);
  return -1.5 * h2 * p / r5;
}

// Cold incandescent ramp: deep signal blue -> titanium -> white.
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

// Disk texture sampled in a co-rotating frame. Two phases offset by half a
// period are cross-faded so differential rotation never shears to infinity.
float diskTexture(float r, float phi) {
  float omega = 1.15 * pow(r, -1.5);
  float period = 24.0;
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
    // Domain-warped turbulence, stretched along the orbit.
    vec3 q = vec3(cs * 1.7, lr * 5.0 + off);
    vec3 warp = vec3(fbm(q * 1.3 + 1.7, 3), fbm(q * 1.3 + 9.2, 3), fbm(q * 1.1 + 4.1, 3)) - 0.5;
    float clumps = fbm(q * 1.6 + warp * 1.8, int(uDetail));
    // Fine filaments sheared by the differential rotation.
    float fil = fbm(vec3(cs * 2.6, lr * 34.0 + off) + warp * 0.6, 3);
    // Slowly varying ring density (gaps and lanes).
    float rings = 0.55 + 0.45 * sin(lr * 23.0 + fbm(vec3(lr * 3.0, off, 0.0), 2) * 6.0);
    float v = pow(clumps, 1.6) * 1.9 * (0.6 + 0.4 * rings) + pow(fil, 2.0) * 0.55;
    d += (k == 0 ? (1.0 - w) : w) * v;
  }
  return d;
}

vec4 shadeDisk(vec3 hit, vec3 dir) {
  float r = length(hit.xz);
  float phi = atan(hit.z, hit.x);
  float x = (r - uDiskIn) / (uDiskOut - uDiskIn);
  // Flux of a thin disk, ~ r^-3 (1 - sqrt(rin/r)), normalized and softened.
  float rr = uDiskIn / r;
  float flux = pow(rr, 2.2) * (1.0 - 0.88 * sqrt(rr));
  flux /= 0.22;
  float tex = diskTexture(r, phi);
  float lanes = smoothstep(0.25, 0.85, tex);
  float edgeIn = smoothstep(0.0, 0.035, x);
  float edgeOut = 1.0 - smoothstep(0.55, 1.0, x);
  // Orbital motion (counter-clockwise seen from +y) for beaming.
  vec3 vdir = normalize(vec3(-hit.z, 0.0, hit.x));
  float beta = clamp(sqrt(0.5 / max(r - 1.0, 0.2)), 0.0, 0.7);
  float gamma = inversesqrt(1.0 - beta * beta);
  float cosT = dot(vdir, -dir);
  float dop = 1.0 / (gamma * (1.0 - beta * cosT));
  float grav = sqrt(max(1.0 - 1.0 / r, 0.0));
  float g = dop * grav;
  float boost = mix(1.0, pow(g, 3.0), uBeaming);
  float temp = clamp(flux * 0.55 * mix(1.0, g, uBeaming) + lanes * 0.35, 0.0, 1.2);
  vec3 col = diskRamp(temp) * (0.35 + 1.6 * lanes) * flux * boost;
  // Incandescent inner rim.
  col += vec3(1.0, 0.99, 0.97) * exp(-x * 26.0) * 2.2 * boost;
  float alpha = clamp((0.35 + 0.75 * lanes) * edgeIn * edgeOut, 0.0, 1.0);
  return vec4(col * edgeIn * edgeOut * 3.2, alpha);
}

void main() {
  vec3 ro = uCamPos;
  vec3 rd = cameraRay(vUv);
  vec3 pos = ro;
  vec3 vel = rd;
  vec3 hv = cross(pos, vel);
  float h2 = dot(hv, hv);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  bool captured = false;
  bool escaped = false;
  float far = max(length(ro) * 1.6, 60.0);

  for (int i = 0; i < 400; i++) {
    if (i >= uSteps) break;
    float r = length(pos);
    if (r < 1.0) { captured = true; break; }
    if (r > far && dot(pos, vel) > 0.0) { escaped = true; break; }
    float dt = clamp(uStepK * (r - 0.85), 0.012, 2.5);
    // RK4 on (pos, vel)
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

    // Thin disk crossing.
    if (pos.y * npos.y < 0.0) {
      float t = pos.y / (pos.y - npos.y);
      vec3 hit = mix(pos, npos, t);
      float rh = length(hit.xz);
      if (rh > uDiskIn * 0.97 && rh < uDiskOut) {
        vec4 d = shadeDisk(hit, normalize(mix(vel, nvel, t)));
        col += trans * d.rgb * d.a;
        trans *= 1.0 - d.a;
      }
    }
    // Faint volumetric corona hugging the disk.
    float rc = length(npos.xz);
    float hgt = 0.06 + 0.025 * rc;
    float dens = exp(-pow(npos.y / hgt, 2.0)) * smoothstep(uDiskIn * 0.9, uDiskIn * 1.6, rc) * exp(-rc / 5.5);
    col += trans * vec3(0.45, 0.58, 0.95) * dens * dt * uCorona;

    pos = npos;
    vel = normalize(nvel);
    if (trans < 0.01) break;
  }

  // Rays that neither escape nor fall in within the step budget are orbiting
  // near the photon sphere; treat them as dark instead of sampling a bogus sky.
  if (escaped) {
    col += trans * starfield(normalize(vel), uStarDensity);
  }

  col *= uExposure;
  // Soft highlight shoulder before bloom so the halo stays local to the ring.
  float peak = max(col.r, max(col.g, col.b));
  col *= (1.0 + peak / 9.0) / (1.0 + peak / 2.2);
  // Local exposure reduction behind the identity block (readability mask).
  vec2 q = vUv;
  vec2 c = clamp(q, uTextRect.xy, uTextRect.zw);
  float dm = length((q - c) * uAspect);
  float m = 1.0 - uTextMask * (1.0 - smoothstep(0.0, 0.22, dm));
  col *= m;

  // Alpha carries the shadow mask: how much of this pixel is unobstructed darkness.
  float shadow = escaped ? 0.0 : trans;
  gl_FragColor = vec4(col * uWeight, shadow * uWeight);
}
`;
