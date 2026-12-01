import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  LineSegments,
  Mesh,
  Points,
  ShaderMaterial,
  Vector3,
  type BufferGeometry as Geo,
  type Material,
  type Object3D,
} from 'three';
import { ANCHORS } from '../runtime/timeline';

/** mulberry32: deterministic placement across builds and captures. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Box {
  center: Vector3;
  size: Vector3;
  rotY: number;
}

/** Particle targets in a loose shell around a box, never on its visible faces. */
export function sampleBoxShell(box: Box, count: number, rand: () => number, out: Float32Array, offset: number): number {
  const { center, size, rotY } = box;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  for (let i = 0; i < count; i++) {
    const pad = 0.3 + Math.pow(rand(), 2) * 1.8;
    let x = (rand() - 0.5) * (size.x + pad * 2);
    let y = (rand() - 0.5) * (size.y + pad * 2);
    let z = (rand() - 0.5) * (size.z + pad * 2);
    const ax = Math.abs(x) / (size.x / 2);
    const ay = Math.abs(y) / (size.y / 2);
    const az = Math.abs(z) / (size.z / 2);
    if (ax < 1 && ay < 1 && az < 1) {
      if (ay >= ax && ay >= az) y = Math.sign(y || 1) * (size.y / 2 + pad);
      else if (ax >= az) x = Math.sign(x || 1) * (size.x / 2 + pad);
      else z = Math.sign(z || 1) * (size.z / 2 + pad);
    }
    z = -Math.abs(z) - size.z / 2 - pad * 0.6;
    const j = (offset + i) * 3;
    out[j] = center.x + c * x + s * z;
    out[j + 1] = center.y + y;
    out[j + 2] = center.z - s * x + c * z;
  }
  return offset + count;
}

export class FadeGroup extends Group {
  private targets: { material: ShaderMaterial; base: number }[] = [];
  private standard: { material: Material & { opacity: number; transparent: boolean }; base: number }[] = [];

  trackStandard(obj: Mesh, base = 1): void {
    const m = obj.material as Material & { opacity: number; transparent: boolean };
    this.standard.push({ material: m, base: m.opacity * base });
  }

  track(obj: Mesh | LineSegments | Points, base = 1): void {
    this.targets.push({ material: obj.material as ShaderMaterial, base });
  }

  addFaded(obj: Mesh | LineSegments | Points, base = 1): void {
    this.add(obj);
    this.track(obj, base);
  }

  setWeight(w: number): void {
    this.visible = w > 0.002;
    for (const t of this.targets) {
      t.material.uniforms.uOpacity.value = t.base * w;
      if (t.material.blending !== AdditiveBlending) t.material.transparent = w < 0.98;
    }
    for (const t of this.standard) {
      t.material.opacity = t.base * w;
      // Opaque once settled: correct depth, no sorting artefacts.
      const tr = w < 0.98;
      if (t.material.transparent !== tr) {
        t.material.transparent = tr;
        t.material.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    const geos = new Set<Geo>();
    const mats = new Set<Material>();
    this.traverse((o: Object3D) => {
      const m = o as Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) mats.add(m.material as Material);
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }
}

export interface Animated {
  group: FadeGroup;
  tick: (t: number, viewportH: number) => void;
}

/** Golden-angle layout with alternating depth; appending contributions never moves existing nodes. */
export function constellationNodes(count: number): Vector3[] {
  const o = ANCHORS[4];
  const out: Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const r = 2.6 + 1.9 * Math.sqrt(i + 0.5);
    const a = 0.9 + i * golden;
    const depth = (i % 2 ? -1 : 1) * (1.2 + 0.4 * (i % 3));
    out.push(new Vector3(o.x + Math.cos(a) * r, o.y + Math.sin(a) * r * 0.78, o.z + depth));
  }
  return out;
}

const NODE_VERT = /* glsl */ `
attribute float aIndex;
attribute float aWeight;
uniform float uSelected;
uniform float uTime;
uniform float uViewportH;
varying float vSel;
varying float vWeight;
void main() {
  vSel = 1.0 - step(0.5, abs(aIndex - uSelected));
  vWeight = aWeight;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float twinkle = 1.0 + 0.03 * sin(uTime * 0.9 + aIndex * 2.3);
  gl_PointSize = min(uViewportH * (0.55 + 0.35 * aWeight) * (1.0 + 0.2 * vSel) * twinkle / -mv.z * 4.0, 512.0);
}
`;
const NODE_FRAG = /* glsl */ `
uniform float uOpacity;
varying float vSel;
varying float vWeight;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  // Telescope star: pin-sharp core, soft glow, four thin diffraction spikes.
  float a = 0.32;
  vec2 r = vec2(cos(a) * c.x - sin(a) * c.y, sin(a) * c.x + cos(a) * c.y);
  float d2 = dot(c, c);
  float core = exp(-d2 * 420.0) * 4.0;
  float glow = exp(-d2 * 22.0) * 0.3 + exp(-d2 * 120.0) * 0.6;
  float spikes = exp(-abs(r.y) * 70.0) * exp(-abs(r.x) * 2.6) + exp(-abs(r.x) * 70.0) * exp(-abs(r.y) * 2.6);
  float gain = (0.5 + 0.5 * vWeight) * (1.0 + 0.7 * vSel);
  vec3 col = vec3(1.0, 0.99, 0.97) * core + vec3(0.62, 0.74, 1.0) * (glow + spikes * 0.55);
  gl_FragColor = vec4(col * gain * uOpacity * (1.0 - smoothstep(0.85, 1.0, sqrt(d2))), 1.0);
}
`;

export function buildConstellation(nodes: Vector3[], weights: number[]): Animated & { nodeMat: ShaderMaterial } {
  const group = new FadeGroup();
  const pos = new Float32Array(nodes.length * 3);
  const idx = new Float32Array(nodes.length);
  const wt = new Float32Array(nodes.length);
  nodes.forEach((n, i) => {
    n.toArray(pos, i * 3);
    idx[i] = i;
    wt[i] = weights[i] ?? 0.6;
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aIndex', new BufferAttribute(idx, 1));
  geo.setAttribute('aWeight', new BufferAttribute(wt, 1));
  const nodeMat = new ShaderMaterial({
    vertexShader: NODE_VERT,
    fragmentShader: NODE_FRAG,
    uniforms: { uSelected: { value: -1 }, uTime: { value: 0 }, uViewportH: { value: 1000 }, uOpacity: { value: 1 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const pts = new Points(geo, nodeMat);
  pts.frustumCulled = false;
  group.addFaded(pts);
  return {
    group,
    nodeMat,
    tick: (t, vh) => {
      nodeMat.uniforms.uTime.value = t;
      nodeMat.uniforms.uViewportH.value = vh;
    },
  };
}
