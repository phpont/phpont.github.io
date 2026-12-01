import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PMREMGenerator,
  LineSegments,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Vector3,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ANCHORS } from '../runtime/timeline';
import { FadeGroup, type Animated, type Box } from './structures';

/**
 * One PMREM environment, generated once: a cold luminous band (the disk seen from afar)
 * as key, a dim overhead fill and a narrow rim panel. Every product shot shares it.
 */
export function createEnvironment(renderer: WebGLRenderer): { env: Texture; dispose: () => void } {
  const scene = new Scene();
  const room = new Mesh(new SphereGeometry(50, 32, 16), new MeshBasicMaterial({ color: new Color(0.004, 0.005, 0.008), side: BackSide }));
  scene.add(room);
  const band = new Mesh(new TorusGeometry(30, 3.2, 8, 96, Math.PI * 0.55), new MeshBasicMaterial({ color: new Color(8, 9, 12) }));
  band.rotation.set(Math.PI / 2 - 0.12, 0, Math.PI * 0.62);
  scene.add(band);
  const core = new Mesh(new SphereGeometry(3.4, 16, 8), new MeshBasicMaterial({ color: new Color(40, 42, 46) }));
  core.position.set(-34, 6, 18);
  scene.add(core);
  const fill = new Mesh(new PlaneGeometry(60, 60), new MeshBasicMaterial({ color: new Color(0.35, 0.38, 0.45), side: DoubleSide }));
  fill.position.set(0, 40, 0);
  fill.rotation.x = Math.PI / 2;
  scene.add(fill);
  const rim = new Mesh(new PlaneGeometry(6, 40), new MeshBasicMaterial({ color: new Color(4, 4.6, 6), side: DoubleSide }));
  rim.position.set(30, 4, -28);
  rim.lookAt(0, 0, 0);
  scene.add(rim);
  const pmrem = new PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  scene.traverse((o) => {
    const m = o as Mesh;
    m.geometry?.dispose();
    (m.material as MeshBasicMaterial | undefined)?.dispose();
  });
  return { env: rt.texture, dispose: () => rt.dispose() };
}

export interface MaterialLibrary {
  obsidian: () => MeshPhysicalMaterial;
  titanium: () => MeshPhysicalMaterial;
  anodized: () => MeshPhysicalMaterial;
  glass: () => MeshPhysicalMaterial;
}

export function materialLibrary(env: Texture): MaterialLibrary {
  const base = { envMap: env, transparent: true };
  return {
    obsidian: () => new MeshPhysicalMaterial({ ...base, color: 0x121318, metalness: 0.1, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.1, envMapIntensity: 1.2 }),
    titanium: () => new MeshPhysicalMaterial({ ...base, color: 0xc4c8d0, metalness: 1, roughness: 0.3, envMapIntensity: 1.25 }),
    anodized: () => new MeshPhysicalMaterial({ ...base, color: 0x2b2e36, metalness: 0.6, roughness: 0.42, envMapIntensity: 1.0 }),
    glass: () => new MeshPhysicalMaterial({ ...base, color: 0x040509, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.8 }),
  };
}

function rbox(w: number, h: number, d: number, r: number, seg = 4): RoundedBoxGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.05, h / 2.05, d / 2.05));
}

function add(fade: FadeGroup, parent: Object3D, geo: BufferGeometry | RoundedBoxGeometry, mat: MeshPhysicalMaterial | MeshBasicMaterial, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Mesh {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  fade.trackStandard(m);
  return m;
}

export function keyLight(): Group {
  const g = new Group();
  const key = new DirectionalLight(new Color(0.85, 0.9, 1.0), 3.0);
  key.position.set(-0.75, 0.45, 0.5);
  const rim = new DirectionalLight(new Color(0.55, 0.7, 1.0), 5.5);
  rim.position.set(0.7, 0.35, -0.8);
  g.add(key, rim, key.target, rim.target);
  return g;
}

const PHONE = { w: 1.0, h: 2.08, d: 0.11 };
const MON = { w: 4.9, h: 2.85, d: 0.07 };

function exhibitionLayout() {
  const o = ANCHORS[3];
  return {
    phone: { pos: new Vector3(o.x - 4.6, o.y - 0.1, o.z + 0.8), rotY: Math.PI - 0.25 },
    monitor: { pos: new Vector3(o.x + 2.4, o.y + 0.55, o.z - 1.4), rotY: -0.3 },
    cards: new Vector3(o.x + 16.2, o.y - 0.4, o.z - 0.6),
  };
}

export function exhibitionBoxes(): { cam: Box[]; cards: Box[] } {
  const L = exhibitionLayout();
  const cards: Box[] = [];
  for (let i = 0; i < 5; i++) cards.push({ center: L.cards.clone().add(new Vector3(0.6 + i * 0.5, -0.2 + i * 0.25, -1.2 - i * 0.9)), size: new Vector3(3.2, 2.0, 0.04), rotY: -0.45 + i * 0.1 });
  return {
    cam: [
      { center: L.phone.pos.clone(), size: new Vector3(PHONE.w, PHONE.h, PHONE.d), rotY: L.phone.rotY },
      { center: L.monitor.pos.clone(), size: new Vector3(MON.w, MON.h, 0.3), rotY: L.monitor.rotY },
    ],
    cards,
  };
}

function lensWorld(): Vector3 {
  const L = exhibitionLayout();
  return new Vector3(PHONE.w / 2 - 0.28, PHONE.h / 2 - 0.3, -PHONE.d / 2 - 0.04).applyAxisAngle(new Vector3(0, 1, 0), L.phone.rotY).add(L.phone.pos);
}

function streamCurve(): CatmullRomCurve3 {
  const L = exhibitionLayout();
  const lens = lensWorld();
  const screen = new Vector3(-1.6, 0.1, MON.d / 2 + 0.05).applyAxisAngle(new Vector3(0, 1, 0), L.monitor.rotY).add(L.monitor.pos);
  return new CatmullRomCurve3([lens, lens.clone().lerp(screen, 0.3).add(new Vector3(0, 1.2, 1.4)), lens.clone().lerp(screen, 0.7).add(new Vector3(0, 0.9, 1.2)), screen]);
}

const DEMO_CARDS: [string, string][] = [
  ['What does RK4 stand for?', 'Fourth-order Runge–Kutta'],
  ['What does the Rust borrow checker enforce?', 'Aliasing XOR mutability'],
  ['Time complexity of binary search?', 'O(log n)'],
  ['HTTP status for “Not Found”?', '404'],
  ['What does OPFS stand for?', 'Origin Private File System'],
];

function cardTexture(title: string, body: string, side: 'Question' | 'Answer'): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 1024, 640);
  grad.addColorStop(0, '#0d0f14');
  grad.addColorStop(1, '#07080b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 640);
  g.strokeStyle = 'rgba(244,244,239,0.18)';
  g.lineWidth = 3;
  g.strokeRect(28, 28, 968, 584);
  g.fillStyle = '#9aa0aa';
  g.font = '600 26px "Martian Grotesk", "Inter", sans-serif';
  g.fillText(side.toUpperCase(), 72, 104);
  g.textAlign = 'right';
  g.fillText('DEMONSTRATION CARD', 952, 104);
  g.textAlign = 'left';
  g.fillStyle = side === 'Question' ? '#f4f4ef' : '#cfe0ff';
  g.font = `700 ${side === 'Question' ? 58 : 64}px "Martian Grotesk", "Inter", sans-serif`;
  const words = (side === 'Question' ? title : body).split(' ');
  let line = '';
  let y = 260;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > 860 && line) {
      g.fillText(line, 72, y);
      line = w;
      y += 76;
    } else line = test;
  }
  g.fillText(line, 72, y);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function buildExhibition(lib: MaterialLibrary): Animated & { cards: Group } {
  const group = new FadeGroup();
  const L = exhibitionLayout();
  const anod = lib.anodized();
  const titanium = lib.titanium();
  const glass = lib.glass();
  const obsidian = lib.obsidian();

  const phone = new Group();
  phone.position.copy(L.phone.pos);
  phone.rotation.set(0.04, L.phone.rotY, -0.05);
  group.add(phone);
  add(group, phone, rbox(PHONE.w, PHONE.h, PHONE.d, 0.15, 6), titanium, 0, 0, 0);
  add(group, phone, rbox(PHONE.w - 0.03, PHONE.h - 0.03, PHONE.d + 0.004, 0.14, 6), anod, 0, 0, 0);
  add(group, phone, rbox(PHONE.w - 0.06, PHONE.h - 0.06, 0.01, 0.12, 4), glass, 0, 0, PHONE.d / 2 + 0.002);
  const mod = new Group();
  mod.position.set(PHONE.w / 2 - 0.3, PHONE.h / 2 - 0.36, -PHONE.d / 2 - 0.02);
  phone.add(mod);
  add(group, mod, rbox(0.46, 0.62, 0.05, 0.1, 4), glass, 0, 0, 0);
  for (const [lx, ly] of [[0.0, 0.14], [0.0, -0.14]]) {
    add(group, mod, new CylinderGeometry(0.11, 0.11, 0.05, 48), titanium, lx, ly, -0.03, Math.PI / 2);
    add(group, mod, new CylinderGeometry(0.085, 0.085, 0.056, 48), obsidian, lx, ly, -0.032, Math.PI / 2);
    add(group, mod, new CylinderGeometry(0.04, 0.04, 0.06, 32), glass, lx, ly, -0.034, Math.PI / 2);
  }

  // The display shows this site's own hero frame (illustration, not the app's UI).
  const mon = new Group();
  mon.position.copy(L.monitor.pos);
  mon.rotation.y = L.monitor.rotY;
  group.add(mon);
  add(group, mon, rbox(MON.w + 0.06, MON.h + 0.06, MON.d, 0.05, 4), anod, 0, 0, -0.01);
  add(group, mon, rbox(MON.w * 0.96, MON.h * 0.94, 0.02, 0.04, 3), titanium, 0, 0, -MON.d / 2 - 0.02);
  add(group, mon, rbox(MON.w, MON.h, MON.d + 0.01, 0.04, 4), anod, 0, 0, 0);
  add(group, mon, rbox(MON.w * 0.55, MON.h * 0.6, 0.22, 0.08, 4), anod, 0, -0.1, -0.15);
  const screenTex = new TextureLoader().load('/posters/hero-desktop.webp');
  screenTex.colorSpace = SRGBColorSpace;
  const screenMat = new MeshPhysicalMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenTex, emissiveIntensity: 2.3, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, envMap: glass.envMap, envMapIntensity: 0.6, transparent: true });
  add(group, mon, new PlaneGeometry(MON.w - 0.18, MON.h - 0.18), screenMat, 0, 0, MON.d / 2 + 0.008);
  add(group, mon, rbox(0.42, 1.5, 0.12, 0.05, 4), anod, 0, -1.95, -0.3, -0.12);
  add(group, mon, rbox(1.9, 0.06, 1.1, 0.03, 3), anod, 0, -2.66, -0.45);
  add(group, mon, rbox(1.92, 0.012, 1.12, 0.006, 2), titanium, 0, -2.625, -0.45);

  const base = streamCurve();
  const lanes = 6;
  const SAMPLES = 160;
  const lpos = new Float32Array(lanes * SAMPLES * 3);
  const lt = new Float32Array(lanes * SAMPLES);
  const lane = new Float32Array(lanes * SAMPLES);
  const idx: number[] = [];
  for (let k = 0; k < lanes; k++) {
    const off = new Vector3(Math.cos(k * 2.1), Math.sin(k * 1.7) * 0.8, Math.cos(k * 0.9)).multiplyScalar(0.08);
    for (let i = 0; i < SAMPLES; i++) {
      const u = i / (SAMPLES - 1);
      const p = base.getPointAt(u).addScaledVector(off, Math.sin(u * Math.PI) * (0.6 + 0.4 * Math.sin(k + u * 6)));
      const j = k * SAMPLES + i;
      p.toArray(lpos, j * 3);
      lt[j] = u;
      lane[j] = k;
      if (i > 0) idx.push(j - 1, j);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(lpos, 3));
  geo.setAttribute('aT', new BufferAttribute(lt, 1));
  geo.setAttribute('aLane', new BufferAttribute(lane, 1));
  geo.setIndex(idx);
  const stream = new ShaderMaterial({
    vertexShader: 'attribute float aT; attribute float aLane; varying float vT; varying float vLane; void main(){ vT = aT; vLane = aLane; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uTime; uniform float uOpacity; varying float vT; varying float vLane;
      void main(){
        float env = sin(vT * 3.14159) * (1.0 - smoothstep(0.92, 1.0, vT));
        float pulse = pow(0.5 + 0.5 * sin((vT * 9.0 - uTime * 1.6 - vLane * 1.3) * 3.14159), 6.0);
        gl_FragColor = vec4(vec3(0.62, 0.78, 1.0) * env * (0.18 + 1.4 * pulse) * uOpacity, 1.0);
      }`,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const lines = new LineSegments(geo, stream);
  lines.frustumCulled = false;
  group.addFaded(lines);

  // DopeFlashCards: demonstration cards; the front one turns between question and answer.
  const cardG = new Group();
  cardG.position.copy(L.cards);
  group.add(cardG);
  const boxes = exhibitionBoxes().cards;
  let main: Group | null = null;
  DEMO_CARDS.forEach(([q, a], i) => {
    const c = new Group();
    const b = boxes[i];
    c.position.copy(b.center).sub(L.cards);
    c.rotation.y = b.rotY;
    cardG.add(c);
    add(group, c, rbox(3.2, 2.0, 0.04, 0.09, 4), anod, 0, 0, 0);
    const front = new MeshPhysicalMaterial({ map: cardTexture(q, a, 'Question'), roughness: 0.35, clearcoat: 0.6, envMap: glass.envMap, envMapIntensity: 0.5, emissive: 0xffffff, emissiveIntensity: 0.28, transparent: true });
    front.emissiveMap = front.map;
    const back = new MeshPhysicalMaterial({ map: cardTexture(q, a, 'Answer'), roughness: 0.35, clearcoat: 0.6, envMap: glass.envMap, envMapIntensity: 0.5, emissive: 0xffffff, emissiveIntensity: 0.28, transparent: true });
    back.emissiveMap = back.map;
    add(group, c, new PlaneGeometry(3.12, 1.92), front, 0, 0, 0.022);
    add(group, c, new PlaneGeometry(3.12, 1.92), back, 0, 0, -0.022, 0, Math.PI, 0);
    if (i === 0) main = c;
  });

  return {
    group,
    cards: cardG,
    tick: (t, vh) => {
      stream.uniforms.uTime.value = t;
      void vh;
      if (main) main.rotation.y = boxes[0].rotY + Math.PI * (0.5 - 0.5 * Math.cos((t / 24) * Math.PI * 2));
    },
  };
}

