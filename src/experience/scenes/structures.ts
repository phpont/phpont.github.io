import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LineSegments,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector3,
  type BufferGeometry as Geo,
  type Material,
  type Object3D,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SURFACE_FRAG, SURFACE_VERT } from '../shaders/materials';
import { ANCHORS } from '../runtime/timeline';

/** Deterministic PRNG (mulberry32) so every build and capture places things identically. */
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

/**
 * Particle targets around a box: a loose shell outside the surface, so particles
 * gather as stardust around solids instead of tracing their edges.
 */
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
    // Keep dust behind or above the solid: never scattered over the faces the camera sees.
    z = -Math.abs(z) - size.z / 2 - pad * 0.6;
    const j = (offset + i) * 3;
    out[j] = center.x + c * x + s * z;
    out[j + 1] = center.y + y;
    out[j + 2] = center.z - s * x + c * z;
  }
  return offset + count;
}

export interface SurfaceOptions {
  metal?: number;
  base?: [number, number, number];
  inlay?: number;
  size?: Vector3;
}

/** Obsidian (metal ≈ 0) and Lunar Titanium (metal ≈ 1) share one shader. */
export function surface(keyDir: Vector3, o: SurfaceOptions = {}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: SURFACE_VERT,
    fragmentShader: SURFACE_FRAG,
    uniforms: {
      uKeyDir: { value: keyDir },
      uOpacity: { value: 1 },
      uMetal: { value: o.metal ?? 0 },
      uBase: { value: new Vector3(...(o.base ?? [0.02, 0.022, 0.028])) },
      uSize: { value: o.size ?? new Vector3(1, 1, 1) },
      uInlay: { value: o.inlay ?? 0 },
      uFogNear: { value: 16 },
      uFogFar: { value: 48 },
    },
    transparent: true,
  });
}

/** A group whose materials fade together with the chapter weight. */
export class FadeGroup extends Group {
  private targets: { material: ShaderMaterial; base: number }[] = [];

  /** Registers an object's material for fading without changing its parent. */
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
      // Solids render opaque once settled, for correct occlusion and no sorting artifacts.
      if (t.material.blending !== AdditiveBlending) t.material.transparent = w < 0.98;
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

function rounded(size: Vector3, radius: number, segments = 4): RoundedBoxGeometry {
  return new RoundedBoxGeometry(size.x, size.y, size.z, segments, Math.min(radius, size.y / 2.05, size.x / 2.05, size.z / 2.05));
}

function mesh(fade: FadeGroup, parent: Object3D, geo: Geo, mat: ShaderMaterial, pos: Vector3, rotY = 0, rotX = 0): Mesh {
  const m = new Mesh(geo, mat);
  m.position.copy(pos);
  m.rotation.set(rotX, rotY, 0);
  parent.add(m);
  fade.track(m);
  return m;
}

const PULSE_VERT = /* glsl */ `
attribute vec3 aA;
attribute vec3 aB;
attribute vec2 aSeed;
uniform float uTime;
uniform float uViewportH;
varying float vA;
void main() {
  float u = fract(aSeed.x + uTime * (0.16 + aSeed.y * 0.1));
  vec3 p = mix(aA, aB, u);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uViewportH * 0.01 / -mv.z * 4.0, 1.5, 8.0);
  vA = sin(u * 3.14159);
}
`;
const PULSE_FRAG = /* glsl */ `
uniform float uOpacity;
varying float vA;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(c, c) * 6.0);
  gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * a * vA * uOpacity * 1.5, 1.0);
}
`;

/** Light pulses traveling along segments: data moving between layers. */
function pulses(segments: [Vector3, Vector3][], perSegment: number, seed: number): { points: Points; mat: ShaderMaterial } {
  const n = segments.length * perSegment;
  const a = new Float32Array(n * 3);
  const b = new Float32Array(n * 3);
  const sd = new Float32Array(n * 2);
  const r = rng(seed);
  segments.forEach(([s, e], i) => {
    for (let k = 0; k < perSegment; k++) {
      const j = i * perSegment + k;
      s.toArray(a, j * 3);
      e.toArray(b, j * 3);
      sd[j * 2] = r();
      sd[j * 2 + 1] = r();
    }
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute('aA', new BufferAttribute(a, 3));
  geo.setAttribute('aB', new BufferAttribute(b, 3));
  geo.setAttribute('aSeed', new BufferAttribute(sd, 2));
  const mat = new ShaderMaterial({
    vertexShader: PULSE_VERT,
    fragmentShader: PULSE_FRAG,
    uniforms: { uTime: { value: 0 }, uViewportH: { value: 1000 }, uOpacity: { value: 1 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const points = new Points(geo, mat);
  points.frustumCulled = false;
  return { points, mat };
}

export interface Animated {
  group: FadeGroup;
  tick: (t: number, viewportH: number) => void;
}

/** Chapter 03: abstract layered architecture. Conceptual, not a real topology. */
export function systemsBoxes(): Box[] {
  const o = ANCHORS[2];
  const layers: [number, number[], number, number][] = [
    // y, widths, height, depth
    [3.5, [1.9, 1.9, 1.9, 1.9], 0.38, 1.4],
    [0.8, [2.9, 3.5, 2.9], 0.62, 2.1],
    [-2.4, [5.0, 5.0], 1.05, 2.9],
  ];
  const boxes: Box[] = [];
  layers.forEach(([y, widths, h, d], li) => {
    const gap = 0.6;
    const total = widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);
    let x = -total / 2;
    for (const w of widths) {
      boxes.push({ center: new Vector3(o.x + x + w / 2, o.y + y, o.z + (li - 1) * 0.6), size: new Vector3(w, h, d), rotY: 0 });
      x += w + gap;
    }
  });
  return boxes;
}

export function buildSystems(keyDir: Vector3): Animated {
  const group = new FadeGroup();
  const boxes = systemsBoxes();
  for (const b of boxes) {
    mesh(group, group, rounded(b.size, 0.08), surface(keyDir, { metal: 0.3, base: [0.022, 0.024, 0.032], inlay: 1.1, size: b.size }), b.center, b.rotY);
  }
  // Titanium decks under each tier give the layers a floor and a silhouette.
  const tiers = [boxes.slice(0, 4), boxes.slice(4, 7), boxes.slice(7)];
  for (const tier of tiers) {
    const minX = Math.min(...tier.map((b) => b.center.x - b.size.x / 2)) - 0.45;
    const maxX = Math.max(...tier.map((b) => b.center.x + b.size.x / 2)) + 0.45;
    const t0 = tier[0];
    const size = new Vector3(maxX - minX, 0.07, t0.size.z + 0.9);
    const center = new Vector3((minX + maxX) / 2, t0.center.y - t0.size.y / 2 - 0.1, t0.center.z);
    mesh(group, group, rounded(size, 0.03, 3), surface(keyDir, { metal: 0.95, base: [0.03, 0.032, 0.038], size }), center);
  }
  // Vertical titanium connectors between tiers, with traveling pulses.
  const segs: [Vector3, Vector3][] = [];
  const link = (a: Box, b: Box, dx = 0) => {
    segs.push([
      new Vector3(a.center.x + dx, a.center.y - a.size.y / 2 - 0.14, a.center.z),
      new Vector3(b.center.x + dx * 0.5, b.center.y + b.size.y / 2, b.center.z),
    ]);
  };
  const [top, mid, low] = tiers;
  top.forEach((t, i) => link(t, mid[Math.min(mid.length - 1, Math.floor((i * mid.length) / top.length))]));
  mid.forEach((m, i) => link(m, low[i < 2 ? 0 : 1], i === 1 ? 0.6 : 0));
  link(mid[1], low[1], -0.6);
  for (const [s, e] of segs) {
    const len = s.distanceTo(e);
    const rod = mesh(group, group, new CylinderGeometry(0.024, 0.024, len, 12), surface(keyDir, { metal: 1, base: [0.08, 0.085, 0.095] }), s.clone().add(e).multiplyScalar(0.5));
    rod.lookAt(e);
    rod.rotateX(Math.PI / 2);
  }
  const p = pulses(segs, 3, 21);
  group.addFaded(p.points);
  return {
    group,
    tick: (t, vh) => {
      p.mat.uniforms.uTime.value = t;
      p.mat.uniforms.uViewportH.value = vh;
    },
  };
}

export function exhibitionBoxes(): { cam: Box[]; cards: Box[] } {
  const o = ANCHORS[3];
  const phone: Box = { center: new Vector3(o.x - 5.2, o.y - 0.2, o.z + 0.6), size: new Vector3(1.0, 2.05, 0.11), rotY: 0.42 };
  const monitor: Box = { center: new Vector3(o.x + 2.4, o.y + 0.5, o.z - 1.4), size: new Vector3(4.8, 2.8, 0.14), rotY: -0.28 };
  const cards: Box[] = [];
  for (let i = 0; i < 5; i++) {
    cards.push({
      center: new Vector3(o.x + 16 + i * 0.55, o.y - 1 + i * 0.32, o.z - i * 0.9),
      size: new Vector3(2.9, 1.8, 0.04),
      rotY: -0.5 + i * 0.12,
    });
  }
  return { cam: [phone, monitor], cards };
}

/** Curve of the video stream from the phone's lens to the monitor (DopeCam). */
export function streamCurve(): CatmullRomCurve3 {
  const { cam } = exhibitionBoxes();
  const [phone, monitor] = cam;
  const lens = new Vector3(0.22, 0.78, 0.1).applyAxisAngle(new Vector3(0, 1, 0), phone.rotY).add(phone.center);
  return new CatmullRomCurve3([
    lens,
    phone.center.clone().add(new Vector3(2.2, 1.6, 0.9)),
    monitor.center.clone().add(new Vector3(-3.6, 0.6, 1.4)),
    monitor.center.clone().add(new Vector3(-1.5, 0.2, 0.4)),
  ]);
}

const STREAM_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCurve[48];
uniform float uTime;
uniform float uViewportH;
varying float vA;
void main() {
  float u = fract(aSeed.x + uTime * (0.10 + aSeed.y * 0.06));
  float f = u * 47.0;
  int i = int(floor(f));
  vec3 p = mix(uCurve[i], uCurve[min(i + 1, 47)], fract(f));
  float spread = sin(u * 3.14159) * 0.14;
  p += (aSeed.yzw - 0.5) * spread;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((1.0 + aSeed.w * 1.5) * uViewportH * 0.0016 / -mv.z * 4.0, 1.0, 6.0);
  vA = sin(u * 3.14159) * smoothstep(0.0, 0.04, u);
}
`;
const STREAM_FRAG = /* glsl */ `
uniform float uOpacity;
varying float vA;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(c, c) * 3.5);
  gl_FragColor = vec4(vec3(0.70, 0.82, 1.0) * a * vA * uOpacity * 1.3, 1.0);
}
`;

const SCREEN_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
void main() {
  // Dark glass receiving the stream's light at its left edge. Deliberately no interface.
  vec2 p = (vUv - vec2(0.12, 0.56)) * vec2(1.5, 2.6);
  float arrive = exp(-dot(p, p) * 5.0);
  float vig = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x) * smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
  float sheen = smoothstep(0.3, 0.0, abs(vUv.x - vUv.y * 0.55 - 0.5)) * 0.035;
  vec3 col = vec3(0.004, 0.005, 0.009) + vec3(0.25, 0.36, 0.8) * arrive * 0.45 + vec3(0.6, 0.7, 0.9) * sheen;
  gl_FragColor = vec4(col * vig, uOpacity);
}
`;

export function buildExhibition(keyDir: Vector3): Animated & { cards: Group } {
  const group = new FadeGroup();
  const { cam, cards } = exhibitionBoxes();
  const [phone, monitor] = cam;

  // Phone: anodized body, black glass face, titanium lens ring.
  const phoneG = new Group();
  phoneG.position.copy(phone.center);
  phoneG.rotation.y = phone.rotY;
  group.add(phoneG);
  const z = phone.size.z / 2;
  mesh(group, phoneG, rounded(phone.size, 0.14, 6), surface(keyDir, { metal: 0.65, base: [0.05, 0.053, 0.062] }), new Vector3());
  mesh(group, phoneG, rounded(new Vector3(phone.size.x - 0.07, phone.size.y - 0.07, 0.014), 0.11, 4), surface(keyDir, { metal: 0, base: [0.003, 0.004, 0.006] }), new Vector3(0, 0, z));
  mesh(group, phoneG, new CylinderGeometry(0.12, 0.12, 0.04, 40), surface(keyDir, { metal: 1, base: [0.12, 0.12, 0.13] }), new Vector3(0.22, 0.78, z + 0.012), 0, Math.PI / 2);
  mesh(group, phoneG, new CylinderGeometry(0.075, 0.075, 0.05, 40), surface(keyDir, { metal: 0, base: [0, 0, 0.002] }), new Vector3(0.22, 0.78, z + 0.02), 0, Math.PI / 2);

  // Monitor: titanium bezel, inset dark glass, neck and base.
  const monG = new Group();
  monG.position.copy(monitor.center);
  monG.rotation.y = monitor.rotY;
  group.add(monG);
  const titanium = (): ShaderMaterial => surface(keyDir, { metal: 0.9, base: [0.06, 0.062, 0.07] });
  mesh(group, monG, rounded(monitor.size, 0.08, 4), surface(keyDir, { metal: 0.85, base: [0.045, 0.048, 0.055] }), new Vector3());
  const screenMat = new ShaderMaterial({
    uniforms: { uOpacity: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: SCREEN_FRAG,
    transparent: true,
  });
  mesh(group, monG, new PlaneGeometry(monitor.size.x - 0.2, monitor.size.y - 0.2), screenMat, new Vector3(0, 0, monitor.size.z / 2 + 0.003));
  mesh(group, monG, rounded(new Vector3(0.34, 1.25, 0.18), 0.05), titanium(), new Vector3(0, -1.9, -0.2));
  mesh(group, monG, rounded(new Vector3(1.9, 0.07, 1.0), 0.03), titanium(), new Vector3(0, -2.52, -0.2));

  // DopeFlashCards: titanium-frost cards fanned in space.
  const cardG = new Group();
  group.add(cardG);
  for (const c of cards) {
    mesh(group, cardG, rounded(c.size, 0.09, 3), surface(keyDir, { metal: 0.75, base: [0.09, 0.095, 0.11], inlay: 0.35, size: c.size }), c.center, c.rotY);
  }

  const curve = streamCurve().getSpacedPoints(47);
  const count = 1400;
  const seeds = new Float32Array(count * 4);
  const r = rng(77);
  for (let i = 0; i < count * 4; i++) seeds[i] = r();
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  const stream = new ShaderMaterial({
    vertexShader: STREAM_VERT,
    fragmentShader: STREAM_FRAG,
    uniforms: { uCurve: { value: curve }, uTime: { value: 0 }, uViewportH: { value: 1000 }, uOpacity: { value: 1 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const pts = new Points(geo, stream);
  pts.frustumCulled = false;
  group.addFaded(pts);

  return {
    group,
    cards: cardG,
    tick: (t, vh) => {
      stream.uniforms.uTime.value = t;
      stream.uniforms.uViewportH.value = vh;
      cardG.rotation.y = Math.sin(t * 0.15) * 0.04;
    },
  };
}

/** Constellation node positions: one node per verified contribution. */
export function constellationNodes(count: number): Vector3[] {
  const o = ANCHORS[4];
  const layout = [new Vector3(-3.4, 2.4, 0.5), new Vector3(3.2, 3.4, -2.2), new Vector3(1.2, -3.2, 1.6), new Vector3(-2.5, -2, -3)];
  return Array.from({ length: count }, (_, i) => o.clone().add(layout[i % layout.length]));
}

const NODE_VERT = /* glsl */ `
attribute float aIndex;
uniform float uSelected;
uniform float uTime;
uniform float uViewportH;
varying float vSel;
void main() {
  vSel = 1.0 - step(0.5, abs(aIndex - uSelected));
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float pulse = 1.0 + 0.04 * sin(uTime * 1.1 + aIndex * 2.0);
  gl_PointSize = uViewportH * (0.06 + 0.035 * vSel) * pulse / -mv.z * 4.0;
}
`;
const NODE_FRAG = /* glsl */ `
uniform float uOpacity;
varying float vSel;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = length(c);
  float core = exp(-d * d * 300.0) * 3.2;
  float halo = exp(-d * 10.0) * (0.16 + 0.22 * vSel);
  float ring = smoothstep(0.022, 0.0, abs(d - 0.5)) * (0.22 + 0.7 * vSel);
  float ring2 = smoothstep(0.012, 0.0, abs(d - 0.78)) * 0.3 * vSel;
  vec3 col = vec3(1.0, 0.99, 0.97) * core + vec3(0.48, 0.64, 0.97) * (halo + ring + ring2);
  gl_FragColor = vec4(col * uOpacity, 1.0);
}
`;

const EDGE_VERT = /* glsl */ `
attribute float aT;
varying float vT;
void main() { vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const EDGE_FRAG = /* glsl */ `
uniform float uOpacity;
varying float vT;
void main() {
  // Fade near both nodes so lines read as relations rather than wires welded to the stars.
  float a = smoothstep(0.04, 0.2, vT) * smoothstep(0.96, 0.8, vT);
  gl_FragColor = vec4(vec3(0.55, 0.68, 0.98) * a * 0.45 * uOpacity, 1.0);
}
`;

export function buildConstellation(nodes: Vector3[]): Animated & { nodeMat: ShaderMaterial } {
  const group = new FadeGroup();
  const pos = new Float32Array(nodes.length * 3);
  const idx = new Float32Array(nodes.length);
  nodes.forEach((n, i) => {
    n.toArray(pos, i * 3);
    idx[i] = i;
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aIndex', new BufferAttribute(idx, 1));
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
  // Edges: every pair shares the same author; that is the only relation drawn.
  const lines: number[] = [];
  const ts: number[] = [];
  const SEG = 24;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      for (let k = 0; k < SEG; k++) {
        lines.push(...nodes[i].clone().lerp(nodes[j], k / SEG).toArray(), ...nodes[i].clone().lerp(nodes[j], (k + 1) / SEG).toArray());
        ts.push(k / SEG, (k + 1) / SEG);
      }
    }
  }
  const lgeo = new BufferGeometry();
  lgeo.setAttribute('position', new BufferAttribute(new Float32Array(lines), 3));
  lgeo.setAttribute('aT', new BufferAttribute(new Float32Array(ts), 1));
  const edgeMat = new ShaderMaterial({
    vertexShader: EDGE_VERT,
    fragmentShader: EDGE_FRAG,
    uniforms: { uOpacity: { value: 1 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  group.addFaded(new LineSegments(lgeo, edgeMat));
  return {
    group,
    nodeMat,
    tick: (t, vh) => {
      nodeMat.uniforms.uTime.value = t;
      nodeMat.uniforms.uViewportH.value = vh;
    },
  };
}
