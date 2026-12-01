import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  CustomBlending,
  OneFactor,
  ZeroFactor,
  HalfFloatType,
  Line,
  LinearFilter,
  Mesh,
  NoBlending,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { createShadowPass } from './passes';
import { BLACKHOLE_FRAG } from '../shaders/blackhole';
import { FULLSCREEN_VERT } from '../shaders/common';
import { HORIZON_FRAG, MANDELBULB_FRAG } from '../shaders/mandelbulb';
import { PARTICLES_FRAG, PARTICLES_VERT } from '../shaders/particles';
import { LORENZ_DEFAULTS, clampParams, sampleByArcLength, type LorenzParams, rk4Step, type Vec3 } from '../math/lorenz';
import { ANCHORS, ChapterTrack, chapterPose, damp, lerpPose, newPose, posesFor, type Pose, type ScrollState } from './timeline';
import { QualityController, TIERS, initialTier, type TierName } from './quality';
import {
  buildConstellation,
  buildExhibition,
  buildSystems,
  constellationNodes,
  exhibitionBoxes,
  rng,
  sampleBoxShell,
  systemsBoxes,
} from '../scenes/structures';

export interface UniverseOptions {
  stage: HTMLElement;
  sections: HTMLElement[];
  identity: HTMLElement | null;
  reducedMotion: boolean;
  contributions: number;
  /** Capture mode (dev tooling): fixed time, no approach, deterministic frame. */
  capture?: { time: number; approach: boolean } | null;
  onLive: () => void;
  onFallback: (reason: string) => void;
  onSelect: (index: number) => void;
}

export interface UniverseHandle {
  setPaused(paused: boolean): void;
  setReducedMotion(reduced: boolean): void;
  select(index: number): void;
  setLorenz(p: Partial<LorenzParams>): void;
  resetLorenz(): void;
  setPower(power: number): void;
  pickAt(clientX: number, clientY: number, radiusPx?: number): number;
  info(): Record<string, unknown>;
  setTier(t: TierName): void;
  debugProject(attr: string, count?: number): number[];
  freeze(time: number | null): void;
  renderOnce(): void;
  dispose(): void;
}

const MANDEL_CENTER = ANCHORS[5].clone().add(new Vector3(5.0, 0.3, -2.5));
const MANDEL_SCALE = 3.3;
const LORENZ_CENTER = ANCHORS[5].clone().add(new Vector3(-0.6, 0.1, 1.0));
const LORENZ_SCALE = 0.145;
// Yaw the attractor toward the chapter camera: its wings lie near the x = y plane and collapse into lines when seen obliquely.
const LORENZ_YAW = Math.atan2(-LORENZ_CENTER.x + ANCHORS[5].x, 15 - (LORENZ_CENTER.z - ANCHORS[5].z));
const LY_C = Math.cos(LORENZ_YAW);
const LY_S = Math.sin(LORENZ_YAW);
const PLANET_RADIUS = 70;
const EXPOSURE = 0.62;
const BLOOM = 0.62;
const PLANET_CENTER = ANCHORS[6].clone().add(new Vector3(0, -PLANET_RADIUS - 3, -44));

function fullscreenMaterial(frag: string, uniforms: Record<string, { value: unknown }>, additive = false): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    // Additive for color only; alpha keeps the black hole's shadow mask intact.
    blending: additive ? CustomBlending : NoBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    transparent: additive,
  });
}

function lorenzLocalToWorld(x: number, y: number, z: number, out: Float32Array, j: number, jitter = 0, rand?: () => number): void {
  const lx = x * LORENZ_SCALE;
  const lz = y * LORENZ_SCALE;
  const r = rand ?? (() => 0.5);
  out[j] = LORENZ_CENTER.x + LY_C * lx + LY_S * lz + (r() - 0.5) * jitter;
  out[j + 1] = LORENZ_CENTER.y + (z - 25) * LORENZ_SCALE + (r() - 0.5) * jitter;
  out[j + 2] = LORENZ_CENTER.z - LY_S * lx + LY_C * lz + (r() - 0.5) * jitter;
}

function lorenzToWorld(src: Float32Array, dst: Float32Array, count: number, rand: () => number): void {
  for (let i = 0; i < count; i++) lorenzLocalToWorld(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], dst, i * 3, 0.04, rand);
}

export async function createUniverse(opts: UniverseOptions): Promise<UniverseHandle> {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.capture });
  if (!gl) throw new Error('webgl2-unavailable');

  const renderer = new WebGLRenderer({ canvas, context: gl });
  const tmParam = opts.capture ? new URLSearchParams(location.search).get('tm') : null;
  renderer.toneMapping = tmParam === 'agx' ? AgXToneMapping : ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(new Color(0x020202), 1);
  const halfFloat = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const rtType = halfFloat ? HalfFloatType : UnsignedByteType;

  const startTier: TierName = initialTier(gl);
  let tier = TIERS[startTier];
  const maxParticles = tier.particles;

  // ---------- Camera ----------
  const camera = new PerspectiveCamera(30, 1, 0.1, 2000);
  const viewport = new Vector2(1, 1);
  let poses = posesFor(1.7);

  // ---------- Optical (backdrop) pass ----------
  const opticRT = new WebGLRenderTarget(2, 2, { type: rtType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  const camUniforms = {
    uCamPos: { value: new Vector3() },
    uCamWorld: { value: camera.matrixWorld },
    uProjInv: { value: camera.projectionMatrixInverse },
  };
  const textRect = new Vector4(0, 0, 0, 0);
  const bhMat = fullscreenMaterial(BLACKHOLE_FRAG, {
    ...camUniforms,
    uTime: { value: 0 },
    uSteps: { value: tier.steps },
    uStepK: { value: tier.stepK },
    uDiskIn: { value: 3.0 },
    uDiskOut: { value: 15.0 },
    uExposure: { value: 1.0 },
    uBeaming: { value: 0.32 },
    uStarDensity: { value: 1.0 },
    uWeight: { value: 1.0 },
    uDetail: { value: tier.detail },
    uCorona: { value: 0.0 },
    uTextRect: { value: textRect },
    uTextMask: { value: 0.0 },
    uAspect: { value: new Vector2(1, 1) },
  });
  const mandelMat = fullscreenMaterial(
    MANDELBULB_FRAG,
    {
      ...camUniforms,
      uTime: { value: 0 },
      uPower: { value: 8 },
      uMaxIter: { value: tier.mandelIter },
      uMaxSteps: { value: tier.mandelSteps },
      uEps: { value: 0.0009 },
      uCenter: { value: MANDEL_CENTER },
      uScale: { value: MANDEL_SCALE },
      uWeight: { value: 0 },
      uLightDir: { value: new Vector3(-0.6, 0.55, 0.6).normalize() },
    },
    true,
  );
  const horizonMat = fullscreenMaterial(
    HORIZON_FRAG,
    {
      ...camUniforms,
      uTime: { value: 0 },
      uPlanetCenter: { value: PLANET_CENTER },
      uPlanetRadius: { value: PLANET_RADIUS },
      uAtmo: { value: 1.6 },
      uWeight: { value: 0 },
      uSunDir: { value: new Vector3(-0.35, 0.25, -0.9).normalize() },
    },
    true,
  );
  const quadGeo = new PlaneGeometry(2, 2);
  const opticScene = new Scene();
  const bhQuad = new Mesh(quadGeo, bhMat);
  const mandelQuad = new Mesh(quadGeo, mandelMat);
  const horizonQuad = new Mesh(quadGeo, horizonMat);
  for (const [i, q] of [bhQuad, mandelQuad, horizonQuad].entries()) {
    q.frustumCulled = false;
    q.renderOrder = i;
    opticScene.add(q);
  }
  const fsCam = new Camera();

  // ---------- Main scene ----------
  const scene = new Scene();
  const backdropMat = new ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.9999, 1.0); }',
    fragmentShader: 'uniform sampler2D uTex; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0); }',
    uniforms: { uTex: { value: opticRT.texture } },
    depthTest: false,
    depthWrite: false,
  });
  const backdrop = new Mesh(quadGeo, backdropMat);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -10;
  scene.add(backdrop);

  // Light direction shared by every structure: from each chapter toward the black hole's glow.
  const keyDir = new Vector3(-0.75, 0.45, 0.5).normalize();

  // ---------- Particle population ----------
  const rand = rng(1337);
  const N = maxParticles;
  const seeds = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seeds[i * 4] = i / N;
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = rand();
    seeds[i * 4 + 3] = rand();
  }
  const aSystems = new Float32Array(N * 3);
  const aExhibit = new Float32Array(N * 3);
  const aConst = new Float32Array(N * 3);
  const aLorenz = new Float32Array(N * 3);

  {
    // Systems: particles settle on the slab edges, a few stay as ambient dust.
    const boxes = systemsBoxes();
    const onEdges = Math.floor(N * 0.8);
    let o = 0;
    for (let b = 0; b < boxes.length; b++) {
      const n = b === boxes.length - 1 ? onEdges - o : Math.floor(onEdges / boxes.length);
      o = sampleBoxShell(boxes[b], n, rand, aSystems, o);
    }
    for (let i = o; i < N; i++) {
      aSystems[i * 3] = ANCHORS[2].x + (rand() - 0.5) * 50;
      aSystems[i * 3 + 1] = ANCHORS[2].y + (rand() - 0.5) * 26;
      aSystems[i * 3 + 2] = ANCHORS[2].z + (rand() - 0.5) * 30 - 6;
    }
  }
  {
    const { cam, cards } = exhibitionBoxes();
    const all = [...cam.slice(0, 2), ...cards];
    const onEdges = Math.floor(N * 0.55);
    let o = 0;
    for (let b = 0; b < all.length; b++) {
      const n = b === all.length - 1 ? onEdges - o : Math.floor(onEdges / all.length);
      o = sampleBoxShell(all[b], n, rand, aExhibit, o);
    }
    for (let i = o; i < N; i++) {
      aExhibit[i * 3] = ANCHORS[3].x + 8 + (rand() - 0.5) * 70;
      aExhibit[i * 3 + 1] = ANCHORS[3].y + (rand() - 0.5) * 30;
      aExhibit[i * 3 + 2] = ANCHORS[3].z - 4 + (rand() - 0.5) * 34;
    }
  }
  const nodes = constellationNodes(opts.contributions);
  {
    for (let i = 0; i < N; i++) {
      const u = rand();
      let p: Vector3;
      if (u < 0.42) {
        const n = nodes[i % nodes.length];
        const r = Math.pow(rand(), 2.2) * 1.4;
        const dir = new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
        p = n.clone().addScaledVector(dir, r);
      } else if (u < 0.52 && nodes.length > 1) {
        const a = nodes[i % nodes.length];
        const b = nodes[(i + 1) % nodes.length];
        p = a.clone().lerp(b, rand()).add(new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.12));
      } else {
        const dir = new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
        p = ANCHORS[4].clone().addScaledVector(dir, 14 + rand() * 40);
      }
      p.toArray(aConst, i * 3);
    }
  }
  let lorenzParams: LorenzParams = { ...LORENZ_DEFAULTS };
  const lorenzRaw = new Float32Array(N * 3);
  const fillLorenz = () => {
    sampleByArcLength(lorenzRaw, N, lorenzParams, 0.004, Math.min(240000, N * 5));
    lorenzToWorld(lorenzRaw, aLorenz, N, rng(9));
  };
  fillLorenz();

  const pGeo = new BufferGeometry();
  pGeo.setAttribute('position', new BufferAttribute(new Float32Array(N * 3), 3));
  pGeo.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  pGeo.setAttribute('aSystems', new BufferAttribute(aSystems, 3));
  pGeo.setAttribute('aExhibit', new BufferAttribute(aExhibit, 3));
  pGeo.setAttribute('aConstellation', new BufferAttribute(aConst, 3));
  const lorenzAttr = new BufferAttribute(aLorenz, 3);
  pGeo.setAttribute('aLorenz', lorenzAttr);
  pGeo.setDrawRange(0, tier.particles);
  const pMat = new ShaderMaterial({
    vertexShader: PARTICLES_VERT,
    fragmentShader: PARTICLES_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uFrom: { value: 0 },
      uTo: { value: 0 },
      uMix: { value: 0 },
      uPixelRatio: { value: 1 },
      uSize: { value: 1 },
      uAnchors: { value: ANCHORS },
      uViewportH: { value: 1000 },
      uOpacity: { value: 1 },
      uDim: { value: 1 },
      uGain: { value: 1 },
    },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const particles = new Points(pGeo, pMat);
  particles.frustumCulled = false;
  scene.add(particles);

  // ---------- Structures ----------
  const systems = buildSystems(keyDir);
  const exhibition = buildExhibition(keyDir);
  const constellation = buildConstellation(nodes);
  scene.add(systems.group, exhibition.group, constellation.group);

  // Live Lorenz trail: the trajectory currently being integrated, appended every frame.
  const TRAIL = 2400;
  const trailPos = new Float32Array(TRAIL * 3);
  const trailGeo = new BufferGeometry();
  const trailAttr = new BufferAttribute(trailPos, 3);
  trailGeo.setAttribute('position', trailAttr);
  const trailAlpha = new Float32Array(TRAIL);
  for (let i = 0; i < TRAIL; i++) trailAlpha[i] = i / TRAIL;
  trailGeo.setAttribute('aT', new BufferAttribute(trailAlpha, 1));
  const trailMat = new ShaderMaterial({
    vertexShader: 'attribute float aT; varying float vT; void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform float uOpacity; varying float vT; void main(){ gl_FragColor = vec4(mix(vec3(0.3,0.45,0.95), vec3(1.6,1.6,1.7), vT*vT) * vT * uOpacity, 1.0); }',
    uniforms: { uOpacity: { value: 0 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const trail = new Line(trailGeo, trailMat);
  trail.frustumCulled = false;
  scene.add(trail);
  let trailState: Vec3 = [1, 1, 1];
  let trailFilled = 0;
  const resetTrail = () => {
    trailState = [0.1 + Math.random() * 0.01, 1, 1];
    trailFilled = 0;
  };
  const toWorld = (s: Vec3, out: Float32Array, j: number) => lorenzLocalToWorld(s[0], s[1], s[2], out, j);
  const stepTrail = (steps: number) => {
    for (let k = 0; k < steps; k++) {
      try {
        trailState = rk4Step(trailState, lorenzParams, 0.004);
      } catch {
        resetTrail();
      }
      if (trailFilled < TRAIL) {
        toWorld(trailState, trailPos, trailFilled * 3);
        trailFilled++;
      } else {
        trailPos.copyWithin(0, 3);
        toWorld(trailState, trailPos, (TRAIL - 1) * 3);
      }
    }
    // Unfilled tail collapses onto the head so no stray segments render.
    for (let i = trailFilled; i < TRAIL; i++) {
      trailPos[i * 3] = trailPos[(trailFilled - 1) * 3];
      trailPos[i * 3 + 1] = trailPos[(trailFilled - 1) * 3 + 1];
      trailPos[i * 3 + 2] = trailPos[(trailFilled - 1) * 3 + 2];
    }
    trailAttr.needsUpdate = true;
  };
  stepTrail(1);

  // ---------- Post ----------
  // 4x MSAA on the scene target: geometry edges and thin connectors stay clean without a blur-based AA.
  const composerRT = new WebGLRenderTarget(2, 2, { type: rtType, samples: 4 });
  const composer = new EffectComposer(renderer, composerRT);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), BLOOM, 0.12, 0.85);
  composer.addPass(bloom);
  // Restore the shadow's darkness after bloom: the halo may not fill the event-horizon shadow.
  const shadowPass = createShadowPass(opticRT.texture);
  composer.addPass(shadowPass);

  // Editorial quiet zones: compress scene luminance (bloom included) behind visible
  // text blocks with a soft falloff, so copy keeps its contrast on any frame.
  const MAX_QUIET = 12;
  const quietPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uRects: { value: Array.from({ length: MAX_QUIET }, () => new Vector4()) },
      uStrength: { value: new Float32Array(MAX_QUIET) },
      uCount: { value: 0 },
      uAspect: { value: 1 },
      uFeather: { value: 0.09 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uRects[${MAX_QUIET}]; uniform float uStrength[${MAX_QUIET}];
      uniform int uCount; uniform float uAspect; uniform float uFeather; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        float k = 0.0;
        for (int i = 0; i < ${MAX_QUIET}; i++) {
          if (i >= uCount) break;
          vec4 r = uRects[i];
          vec2 q = clamp(vUv, r.xy, r.zw);
          float d = length((vUv - q) * vec2(uAspect, 1.0));
          k = max(k, uStrength[i] * (1.0 - smoothstep(0.0, uFeather, d)));
        }
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        // Luminance compression with a zone-dependent knee: at full strength any HDR value
        // is limited to ~0.06 linear; the knee rises toward infinity outside the zone.
        float knee = (0.06 + (1.0 - k) * 0.6) / max(k, 1e-4);
        c.rgb *= knee / (knee + lum) * (1.0 - 0.2 * k);
        // Ordered-noise dither against banding in the dark gradients.
        float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        c.rgb += n / 512.0;
        gl_FragColor = c;
      }`,
  });
  composer.addPass(quietPass);
  composer.addPass(new OutputPass());
  const quietEls = Array.from(document.querySelectorAll<HTMLElement>('[data-quiet]'));

  // ---------- State ----------
  const track = new ChapterTrack(opts.sections);
  let reduced = opts.reducedMotion;
  let paused = false;
  let frozenTime: number | null = opts.capture ? opts.capture.time : null;
  let simTime = frozenTime ?? 0;
  let selected = -1;
  let running = false;
  let disposed = false;
  let raf = 0;
  let lastNow = performance.now();
  let approach = opts.capture ? (opts.capture.approach ? 0 : 1) : reduced ? 1 : 0;
  // Capture with approach renders the exact handoff frame used for the posters.
  let firstLight = (opts.capture && !opts.capture.approach) || reduced ? 1 : 0;
  let needsRender = true;
  let lastScrollKey = '';
  const pointer = new Vector2(0, 0);
  const pointerSmooth = new Vector2(0, 0);
  const finePointer = matchMedia('(pointer: fine)').matches;
  const pose = newPose();
  const poseA = newPose();
  const poseB = newPose();
  const camPos = new Vector3();
  const camTarget = new Vector3();
  let camFov = 30;
  const camShift = new Vector2(0.5, 0.5);
  let camRoll = 0;
  let camInit = false;
  let lastState: ScrollState = { from: 0, to: 0, mix: 0, raw: 0, intra: 0 };

  const quality = new QualityController(startTier, startTier, 16.7, (t) => applyTier(t));

  function applyTier(name: TierName): void {
    tier = TIERS[name];
    bhMat.uniforms.uSteps.value = tier.steps;
    bhMat.uniforms.uStepK.value = tier.stepK;
    bhMat.uniforms.uDetail.value = tier.detail;
    mandelMat.uniforms.uMaxSteps.value = tier.mandelSteps;
    mandelMat.uniforms.uMaxIter.value = tier.mandelIter;
    pGeo.setDrawRange(0, Math.min(N, tier.particles));
    bloom.strength = BLOOM * tier.bloom;
    resize();
  }

  function pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, opts.capture ? 2 : 1.5) * tier.mainScale;
  }

  function resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    viewport.set(w, h);
    poses = posesFor(w / h);
    const pr = pixelRatio();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    const os = tier.opticScale * pr;
    opticRT.setSize(Math.max(2, Math.round(w * os)), Math.max(2, Math.round(h * os)));
    shadowPass.uniforms.uTexel.value.set(1 / opticRT.width, 1 / opticRT.height);
    pMat.uniforms.uPixelRatio.value = pr;
    pMat.uniforms.uViewportH.value = h;
    quietPass.uniforms.uAspect.value = w / h;
    bhMat.uniforms.uAspect.value.set(w / h, 1);
    track.measure();
    measureIdentity();
    needsRender = true;
  }

  function measureIdentity(): void {
    const el = opts.identity;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const sy = window.scrollY;
    // Store in document space; converted to uv each frame as the hero scrolls.
    identityDoc.set(r.left, r.top + sy, r.right, r.bottom + sy);
  }
  const identityDoc = new Vector4();

  function applyCamera(): void {
    camera.fov = camFov;
    camera.aspect = viewport.x / viewport.y;
    camera.position.copy(camPos);
    // Pointer parallax in camera space (desktop only, never rotates the scene).
    if (finePointer && !reduced) {
      camera.updateMatrixWorld();
      const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      camera.position.addScaledVector(right, pointerSmooth.x * 0.45).addScaledVector(up, pointerSmooth.y * 0.28);
    }
    camera.up.set(Math.sin(camRoll), Math.cos(camRoll), 0);
    camera.lookAt(camTarget);
    const w = viewport.x;
    const h = viewport.y;
    camera.setViewOffset(w, h, -(camShift.x - 0.5) * w, -(camShift.y - 0.5) * h, w, h);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function weights(s: ScrollState): number[] {
    const w = [0, 0, 0, 0, 0, 0, 0];
    if (s.from === s.to) w[s.to] = 1;
    else {
      w[s.from] = 1 - s.mix;
      w[s.to] = s.mix;
    }
    return w;
  }

  function update(dt: number): void {
    const s = track.state(window.scrollY);
    lastState = s;
    const mixUsed = reduced ? (s.mix < 0.5 ? 0 : 1) : s.mix;
    const from = reduced && mixUsed === 1 ? s.to : s.from;
    const to = s.to;

    // Pose: transition between chapter poses with a lifted arc mid-way.
    chapterPose(poses, from, from === to ? s.intra : 1, poseA);
    chapterPose(poses, to, from === to ? s.intra : 0, poseB);
    lerpPose(poseA, poseB, mixUsed, pose);
    if (from !== to) pose.pos.y += Math.sin(mixUsed * Math.PI) * 3.0;

    // Constellation focus: lean moderately toward the selected node.
    const w = weights({ ...s, from, mix: mixUsed });
    if (selected >= 0 && w[4] > 0) pose.target.lerp(nodes[selected], 0.22 * w[4]);

    // First approach after the graphics handoff (skipped in reduced motion).
    if (approach < 1) {
      if (!opts.capture) approach = Math.min(1, approach + dt / 1.4);
      const e = 1 - Math.pow(1 - approach, 3);
      const k = 1 + 0.07 * (1 - e) * w[0];
      pose.pos.sub(pose.target).multiplyScalar(k).add(pose.target);
    }
    if (firstLight < 1 && !opts.capture) firstLight = Math.min(1, firstLight + dt / 0.35);

    if (!camInit || reduced || opts.capture) {
      camPos.copy(pose.pos);
      camTarget.copy(pose.target);
      camFov = pose.fov;
      camShift.set(pose.shift[0], pose.shift[1]);
      camRoll = pose.roll;
      camInit = true;
    } else {
      const k = damp(7, dt);
      camPos.lerp(pose.pos, k);
      camTarget.lerp(pose.target, k);
      camFov += (pose.fov - camFov) * k;
      camShift.lerp(new Vector2(pose.shift[0], pose.shift[1]), k);
      camRoll += (pose.roll - camRoll) * k;
    }
    pointerSmooth.lerp(pointer, damp(3, dt));
    applyCamera();

    // Uniforms.
    const t = simTime;
    camUniforms.uCamPos.value.copy(camera.position);
    bhMat.uniforms.uTime.value = t;
    bhMat.uniforms.uExposure.value = EXPOSURE * (0.72 + 0.28 * firstLight);
    // Readability mask behind the identity block while the hero is on screen.
    const sy = window.scrollY;
    const vw = viewport.x;
    const vh = viewport.y;
    textRect.set(identityDoc.x / vw, 1 - (identityDoc.w - sy) / vh, identityDoc.z / vw, 1 - (identityDoc.y - sy) / vh);
    bhMat.uniforms.uTextMask.value = 0.72 * w[0];
    mandelMat.uniforms.uTime.value = t;
    mandelMat.uniforms.uWeight.value = w[5];
    horizonMat.uniforms.uTime.value = t;
    horizonMat.uniforms.uWeight.value = w[6];
    mandelQuad.visible = w[5] > 0.002;
    horizonQuad.visible = w[6] > 0.002;

    pMat.uniforms.uTime.value = t;
    pMat.uniforms.uFrom.value = from;
    pMat.uniforms.uTo.value = to;
    pMat.uniforms.uMix.value = from === to ? 0 : mixUsed;
    pMat.uniforms.uOpacity.value = 1 - 0.35 * w[5];
    pMat.uniforms.uDim.value = 1 - 0.6 * w[0];
    // Particles become quieter stardust where solids carry the chapter.
    pMat.uniforms.uGain.value = 1 + 0.5 * w[5] + 0.5 * w[1] - 0.7 * w[2] - 0.65 * w[3] - 0.35 * w[4];

    const vhPx = viewport.y * pixelRatio();
    systems.group.setWeight(w[2]);
    systems.tick(t, vhPx);
    exhibition.group.setWeight(w[3]);
    exhibition.tick(t, vhPx);
    constellation.group.setWeight(w[4]);
    constellation.tick(t, vhPx);
    constellation.nodeMat.uniforms.uSelected.value = selected;
    updateQuiet();
    trailMat.uniforms.uOpacity.value = w[5];
    trail.visible = w[5] > 0.002;
    if (trail.visible && !reduced && frozenTime === null) stepTrail(Math.max(1, Math.round(dt * 600)));
  }

  function updateQuiet(): void {
    let n = 0;
    const vw = viewport.x;
    const vh = viewport.y;
    const rects = quietPass.uniforms.uRects.value as Vector4[];
    const str = quietPass.uniforms.uStrength.value as Float32Array;
    for (const el of quietEls) {
      if (n >= MAX_QUIET) break;
      const r = el.getBoundingClientRect();
      if (r.bottom < -40 || r.top > vh + 40 || r.width === 0) continue;
      rects[n].set(r.left / vw, 1 - r.bottom / vh, r.right / vw, 1 - r.top / vh);
      str[n] = Number(el.dataset.quiet || 0.85);
      n++;
    }
    quietPass.uniforms.uCount.value = n;
  }

  // Dev-only GPU timing (EXT_disjoint_timer_query_webgl2); never active in production builds.
  const gpu: WebGL2RenderingContext = gl;
  const timerExt = import.meta.env.DEV ? gpu.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const gpuQueries: WebGLQuery[] = [];
  const gpuTimes: number[] = [];
  function pollGpu(): void {
    while (gpuQueries.length && gpu.getQueryParameter(gpuQueries[0], gpu.QUERY_RESULT_AVAILABLE)) {
      const q = gpuQueries.shift()!;
      if (!gpu.getParameter(timerExt.GPU_DISJOINT_EXT)) gpuTimes.push(gpu.getQueryParameter(q, gpu.QUERY_RESULT) / 1e6);
      gpu.deleteQuery(q);
      if (gpuTimes.length > 600) gpuTimes.shift();
    }
  }

  function render(): void {
    let q: WebGLQuery | null = null;
    if (timerExt && gpuQueries.length < 8) {
      q = gpu.createQuery();
      if (q) gpu.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
    }
    renderOnly();
    if (q) {
      gpu.endQuery(timerExt.TIME_ELAPSED_EXT);
      gpuQueries.push(q);
    }
    if (timerExt) pollGpu();
  }

  function renderOnly(): void {
    renderer.setRenderTarget(opticRT);
    renderer.render(opticScene, fsCam);
    renderer.setRenderTarget(null);
    composer.render();
  }

  let frameCount = 0;
  function frame(now: number): void {
    if (!running || disposed) return;
    raf = requestAnimationFrame(frame);
    const dtRaw = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(dtRaw, 0.1);
    const animating = !reduced && !paused;
    const scrollKey = `${window.scrollY}|${viewport.x}|${viewport.y}|${selected}`;
    const scrollChanged = scrollKey !== lastScrollKey;
    lastScrollKey = scrollKey;
    if (!animating && !scrollChanged && !needsRender) return;
    if (animating && frozenTime === null) simTime += dt;
    if (frozenTime !== null) simTime = frozenTime;
    update(dt);
    render();
    needsRender = false;
    frameCount++;
    if (frameCount === 2) opts.onLive();
    if (animating && frameCount > 30 && !opts.capture) quality.sample(dtRaw * 1000, dt);
  }

  function start(): void {
    if (running || disposed) return;
    running = true;
    lastNow = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop(): void {
    running = false;
    cancelAnimationFrame(raf);
  }

  // ---------- Listeners ----------
  const onResize = () => resize();
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    pointer.set((e.clientX / viewport.x) * 2 - 1, -((e.clientY / viewport.y) * 2 - 1));
  };
  const onVisibility = () => (document.hidden ? stop() : start());
  let losses = 0;
  const onLost = (e: Event) => {
    e.preventDefault();
    stop();
    losses++;
    opts.onFallback('context-lost');
  };
  const onRestored = () => {
    if (losses > 2 || disposed) return;
    resize();
    needsRender = true;
    start();
    frameCount = 0;
  };
  const ro = new ResizeObserver(() => {
    track.measure();
    measureIdentity();
    needsRender = true;
  });
  ro.observe(document.body);
  window.addEventListener('resize', onResize);
  window.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ---------- Init ----------
  opts.stage.appendChild(canvas);
  resize();
  update(0);
  // Compile every program off the critical path where KHR_parallel_shader_compile exists.
  await renderer.compileAsync(opticScene, fsCam);
  mandelQuad.visible = horizonQuad.visible = true;
  await renderer.compileAsync(opticScene, fsCam);
  systems.group.visible = exhibition.group.visible = constellation.group.visible = trail.visible = true;
  await renderer.compileAsync(scene, camera);
  const broken = renderer.info.programs?.some((p) => (p as unknown as { diagnostics?: { runnable: boolean } }).diagnostics?.runnable === false);
  if (broken) {
    dispose();
    throw new Error('shader-compile-failed');
  }
  update(0);
  render();
  start();

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    stop();
    ro.disconnect();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pointermove', onPointer);
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    systems.group.dispose();
    exhibition.group.dispose();
    constellation.group.dispose();
    for (const m of [bhMat, mandelMat, horizonMat, backdropMat, pMat, trailMat]) m.dispose();
    pGeo.dispose();
    trailGeo.dispose();
    quadGeo.dispose();
    opticRT.dispose();
    composerRT.dispose();
    composer.dispose();
    bloom.dispose();
    renderer.dispose();
    canvas.remove();
  }

  return {
    setPaused(p) {
      paused = p;
      needsRender = true;
      if (!document.hidden) start();
    },
    setReducedMotion(r) {
      reduced = r;
      if (r) approach = firstLight = 1;
      needsRender = true;
    },
    select(i) {
      selected = i;
      needsRender = true;
    },
    setLorenz(p) {
      lorenzParams = clampParams({ ...lorenzParams, ...p });
      fillLorenz();
      lorenzAttr.needsUpdate = true;
      resetTrail();
      needsRender = true;
    },
    resetLorenz() {
      lorenzParams = { ...LORENZ_DEFAULTS };
      fillLorenz();
      lorenzAttr.needsUpdate = true;
      resetTrail();
      needsRender = true;
    },
    setPower(power) {
      mandelMat.uniforms.uPower.value = Math.min(12, Math.max(2, power));
      needsRender = true;
    },
    pickAt(x, y, radius = 36) {
      if (constellation.group.visible === false) return -1;
      let best = -1;
      let bestD = radius;
      const v = new Vector3();
      nodes.forEach((n, i) => {
        v.copy(n).project(camera);
        const sx = (v.x * 0.5 + 0.5) * viewport.x;
        const sy = (-v.y * 0.5 + 0.5) * viewport.y;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestD && v.z < 1) {
          bestD = d;
          best = i;
        }
      });
      return best;
    },
    info() {
      const i = renderer.info;
      return {
        tier: tier.name,
        startTier,
        halfFloat,
        particles: Math.min(N, tier.particles),
        drawCalls: i.render.calls,
        triangles: i.render.triangles,
        points: i.render.points,
        geometries: i.memory.geometries,
        textures: i.memory.textures,
        programs: i.programs?.length,
        state: lastState,
        simTime,
        gpuMs: (() => {
          const d = [...gpuTimes].sort((a, b) => a - b);
          const q = (p: number) => (d.length ? +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(2) : null);
          return { samples: d.length, p50: q(0.5), p95: q(0.95), p99: q(0.99) };
        })(),
        resetGpu: (gpuTimes.length = 0),
        renderer: (() => {
          const e = gl.getExtension('WEBGL_debug_renderer_info');
          return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a';
        })(),
      };
    },
    setTier(t) {
      quality.set(t);
    },
    debugProject(attr: string, count = 4000) {
      const a = pGeo.getAttribute(attr) as BufferAttribute;
      const v = new Vector3();
      const pts: number[] = [];
      if (count < 0) return Array.from(a.array.slice(0, -count * 3));
      for (let i = 0; i < Math.min(count, a.count); i++) {
        v.fromBufferAttribute(a, i).project(camera);
        pts.push((v.x * 0.5 + 0.5) * viewport.x, (-v.y * 0.5 + 0.5) * viewport.y);
      }
      const d = camera.getWorldDirection(new Vector3());
      pts.unshift(camera.position.x, camera.position.y, camera.position.z, d.x, d.y, d.z);
      return pts;
    },
    freeze(t) {
      frozenTime = t;
      if (t !== null) simTime = t;
      needsRender = true;
    },
    renderOnce() {
      update(0);
      render();
    },
    dispose,
  };
}

export type { TierName, Pose };
