import {
  ACESFilmicToneMapping,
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
  type MeshPhysicalMaterial,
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
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FinishPass, MAX_QUIET, createShadowPass } from './passes';
import { DIAG, Diagnostics } from './diag';
import { seedX } from '../math/seeds';
import { BLACKHOLE_FRAG } from '../shaders/blackhole';
import { FULLSCREEN_VERT } from '../shaders/common';
import { HORIZON_FRAG, MANDELBULB_FRAG } from '../shaders/mandelbulb';
import { PARTICLES_FRAG, PARTICLES_VERT } from '../shaders/particles';
import { LORENZ_DEFAULTS, sampleByArcLength, type LorenzParams, rk4Step, type Vec3 } from '../math/lorenz';
import { ANCHORS, ChapterTrack, chapterPose, damp, fitSubject, lerpPose, newPose, posesFor, type Pose, type ScrollState } from './timeline';
import { QualityController, TIERS, initialTier, qualityCap, type TierName } from './quality';
import {
  buildConstellation,
  constellationNodes,
  rng,
  sampleBoxShell,
} from '../scenes/structures';
import { buildExhibition, createEnvironment, exhibitionBoxes, keyLight, materialLibrary } from '../scenes/products';

export interface UniverseOptions {
  stage: HTMLElement;
  sections: HTMLElement[];
  identity: HTMLElement | null;
  reducedMotion: boolean;
  contributions: number;
  /** 1 for merged contributions, lower for open ones. */
  contributionWeights: number[];
  /** Dev capture (posters): frozen time, optional approach. */
  capture?: { time: number; approach: boolean } | null;
  onLive: () => void;
  onFallback: (reason: string) => void;
  onSelect: (index: number) => void;
  /** 'a': SVG lit by the scene via onLight; 'svg': static. */
  wordmark?: 'svg' | 'a';
  /** Black hole position (document px) and brightness. */
  onLight?: (x: number, y: number, power: number) => void;
}

export interface UniverseHandle {
  setPaused(paused: boolean): void;
  setReducedMotion(reduced: boolean): void;
  select(index: number): void;
  pickAt(clientX: number, clientY: number, radiusPx?: number): number;
  info(): Record<string, unknown>;
  setTier(t: TierName): void;
  resetGpuStats(): number;
  /** Instrumentation; null outside dev and bench builds. */
  diagnostics: Diagnostics | null;
  freeze(time: number | null): void;
  renderOnce(): void;
  dispose(): void;
}

const MANDEL_CENTER = ANCHORS[5].clone().add(new Vector3(5.0, 0.3, -2.5));
const MANDEL_SCALE = 3.3;
const LORENZ_CENTER = ANCHORS[5].clone().add(new Vector3(-0.6, 0.1, 1.0));
const LORENZ_SCALE = 0.145;
// Seen obliquely, the wings (near the x = y plane) collapse into lines; face them head-on.
const LORENZ_YAW = 0;
const LY_C = Math.cos(LORENZ_YAW);
const LY_S = Math.sin(LORENZ_YAW);
const PLANET_RADIUS = 70;
const EXPOSURE = 0.62;
const BLOOM = 0.7;
const PLANET_CENTER = ANCHORS[6].clone().add(new Vector3(0, -PLANET_RADIUS - 3, -44));

function fullscreenMaterial(frag: string, uniforms: Record<string, { value: unknown }>, additive = false): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    // Additive colour only: alpha carries the black hole's shadow mask.
    blending: additive ? CustomBlending : NoBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    transparent: additive,
  });
}

const smoothstepJS = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(new Color(0x020202), 1);
  const halfFloat = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const rtType = halfFloat ? HalfFloatType : UnsignedByteType;

  const startTier: TierName = initialTier(gl);
  let tier = TIERS[startTier];
  // Sized for the tier cap so an upgrade never reallocates (~3.3 MB at Cinematic).
  const capTier: TierName = qualityCap(gl);
  const maxParticles = TIERS[capTier].particles;

  const camera = new PerspectiveCamera(30, 1, 0.1, 2000);
  const viewport = new Vector2(1, 1);
  let poses = posesFor(1.7);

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
    uSkyOnly: { value: 0 },
    uPixelAngle: { value: 0.0005 },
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


  const rand = rng(1337);
  const N = maxParticles;
  const seeds = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seeds[i * 4] = seedX(i);
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = rand();
    seeds[i * 4 + 3] = rand();
  }
  const aExhibit = new Float32Array(N * 3);
  const aConst = new Float32Array(N * 3);
  const aLorenz = new Float32Array(N * 3);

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
    // Behind the contribution stars: a thin, tilted galactic band and sparse deep field.
    const o = ANCHORS[4];
    const tilt = new Vector3(0.18, 1, -0.32).normalize();
    const u = new Vector3(1, 0, 0).cross(tilt).normalize();
    const v = tilt.clone().cross(u);
    for (let i = 0; i < N; i++) {
      let p: Vector3;
      if (rand() < 0.4) {
        const r = 10 + Math.pow(rand(), 0.7) * 46;
        const a = rand() * Math.PI * 2;
        const h = (rand() + rand() + rand() - 1.5) * (0.5 + r * 0.03);
        p = o.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r * 0.55).addScaledVector(tilt, h).add(new Vector3(0, 0, -14));
      } else {
        const dir = new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
        p = o.clone().addScaledVector(dir, 18 + rand() * 40);
      }
      p.toArray(aConst, i * 3);
    }
  }
  const lorenzParams: LorenzParams = { ...LORENZ_DEFAULTS };
  const lorenzRaw = new Float32Array(N * 3);
  const fillLorenz = () => {
    sampleByArcLength(lorenzRaw, N, lorenzParams, 0.004, Math.min(240000, N * 5));
    lorenzToWorld(lorenzRaw, aLorenz, N, rng(9));
  };
  fillLorenz();

  const pGeo = new BufferGeometry();
  pGeo.setAttribute('position', new BufferAttribute(new Float32Array(N * 3), 3));
  pGeo.setAttribute('aSeed', new BufferAttribute(seeds, 4));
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

  const environment = createEnvironment(renderer);
  const lib = materialLibrary(environment.env);
  scene.add(keyLight());
  const exhibition = buildExhibition(lib);
  const constellation = buildConstellation(nodes, opts.contributionWeights);
  scene.add(exhibition.group, constellation.group);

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
    // Collapse the unfilled tail onto the head so it draws nothing.
    for (let i = trailFilled; i < TRAIL; i++) {
      trailPos[i * 3] = trailPos[(trailFilled - 1) * 3];
      trailPos[i * 3 + 1] = trailPos[(trailFilled - 1) * 3 + 1];
      trailPos[i * 3 + 2] = trailPos[(trailFilled - 1) * 3 + 2];
    }
    trailAttr.needsUpdate = true;
  };
  stepTrail(1);

  // Only the scene needs multisampling and depth; post-processing runs on single-sample colour.
  const sceneRT = new WebGLRenderTarget(2, 2, { type: rtType, samples: 4 });
  sceneRT.resolveDepthBuffer = false;
  const postRT = new WebGLRenderTarget(2, 2, { type: rtType, depthBuffer: false });
  const bloom = new UnrealBloomPass(new Vector2(256, 256), BLOOM, 0.6, 0.8);
  const shadowPass = createShadowPass(opticRT.texture);
  shadowPass.uniforms.uStrength.value = 0.82;
  const finish = new FinishPass();
  // Quiet-zone rects in document coordinates; per frame they only move with the scroll.
  const quiet = Array.from(document.querySelectorAll<HTMLElement>('[data-quiet]'), (el) => ({
    el,
    rect: new Vector4(),
    strength: Number(el.dataset.quiet || 1),
  }));
  const quietMoving = new Set<Element>();
  let quietDirty = true;

  const wmMode = opts.wordmark ?? 'a';
  const lightScreen = new Vector2();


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
  let firstLight = (opts.capture && !opts.capture.approach) || reduced ? 1 : 0;
  let needsRender = true;
  let lastScrollKey = '';
  const pointer = new Vector2(0, 0);
  const pointerSmooth = new Vector2(0, 0);
  const finePointer = matchMedia('(pointer: fine)').matches;
  let lastWeights = [1, 0, 0, 0, 0, 0, 0];
  const tmpV = new Vector3();
  const tmpV2 = new Vector3();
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

  const diag = DIAG ? new Diagnostics(gl) : null;
  const tierName = () => tier.name;

  const quality = new QualityController(startTier, capTier, (t) => applyTier(t));

  function applyTier(name: TierName): void {
    tier = TIERS[name];
    diag?.tier(name, diag.tierLocked ? 'set' : 'auto');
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

  let sizedFor = '';
  /** Drawing buffers follow the stage (large viewport), so browser chrome does not reallocate them. */
  function resize(): void {
    diag?.count('resize');
    track.measure();
    measureIdentity();
    quietDirty = true;
    needsRender = true;
    const w = Math.max(1, opts.stage.clientWidth);
    const h = Math.max(1, opts.stage.clientHeight);
    const pr = pixelRatio();
    const key = `${w}x${h}@${pr}|${tier.opticScale}`;
    if (key === sizedFor) return;
    sizedFor = key;
    diag?.count('realloc');
    viewport.set(w, h);
    poses = posesFor(w / h);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    sceneRT.setSize(w * pr, h * pr);
    postRT.setSize(w * pr, h * pr);
    bloom.setSize(w * pr, h * pr);
    finish.setSize(w * pr, h * pr);
    const os = tier.opticScale * pr;
    opticRT.setSize(Math.max(2, Math.round(w * os)), Math.max(2, Math.round(h * os)));
    shadowPass.uniforms.uTexel.value.set(1 / opticRT.width, 1 / opticRT.height);
    pMat.uniforms.uPixelRatio.value = pr;
    pMat.uniforms.uViewportH.value = h;
    finish.aspect = w / h;
    bhMat.uniforms.uAspect.value.set(w / h, 1);
  }

  function measureIdentity(): void {
    const el = opts.identity;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const sy = window.scrollY;
    identityDoc.set(r.left, r.top + sy, r.right, r.bottom + sy);
  }
  const identityDoc = new Vector4();

  function applyCamera(): void {
    camera.fov = camFov;
    camera.aspect = viewport.x / viewport.y;
    camera.position.copy(camPos);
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

    const sy0 = window.scrollY;
    chapterPose(poses, from, from === to ? track.subShot(from, sy0, s.intra) : 1, poseA);
    chapterPose(poses, to, from === to ? track.subShot(to, sy0, s.intra) : 0, poseB);
    lerpPose(poseA, poseB, mixUsed, pose);
    fitSubject(pose, viewport.x / viewport.y);
    if (from !== to) pose.pos.y += Math.sin(mixUsed * Math.PI) * 3.0;
    // The hero scene scrolls with the page so the name never crosses the disk band.
    if (from === 0) pose.shift[1] -= Math.min(window.scrollY, viewport.y) / viewport.y;

    const w = weights({ ...s, from, mix: mixUsed });
    lastWeights = w;
    if (selected >= 0 && w[4] > 0) pose.target.lerp(nodes[selected], 0.22 * w[4]);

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

    const t = simTime;
    camUniforms.uCamPos.value.copy(camera.position);
    // Sky only when the lensing region cannot reach the frustum.
    {
      const toBH = tmpV.copy(camera.position).negate();
      const dist = toBH.length();
      const fwd = camera.getWorldDirection(tmpV2);
      const angle = Math.acos(Math.min(1, Math.max(-1, toBH.dot(fwd) / dist)));
      const halfV = (camera.fov * Math.PI) / 360;
      const halfDiag = Math.atan(Math.tan(halfV) * Math.hypot(1, camera.aspect)) + Math.abs(camShift.x - 0.5) + Math.abs(camShift.y - 0.5);
      const influence = Math.asin(Math.min(1, 24 / dist));
      bhMat.uniforms.uSkyOnly.value = angle > halfDiag + influence + 0.05 ? 1 : 0;
    }
    bhMat.uniforms.uTime.value = t;
    bhMat.uniforms.uPixelAngle.value = (camera.fov * Math.PI) / 180 / opticRT.height;
    bhMat.uniforms.uExposure.value = EXPOSURE * (0.72 + 0.28 * firstLight);
    const sy = window.scrollY;
    const vw = viewport.x;
    const vh = viewport.y;
    textRect.set(identityDoc.x / vw, 1 - (identityDoc.w - sy) / vh, identityDoc.z / vw, 1 - (identityDoc.y - sy) / vh);
    bhMat.uniforms.uTextMask.value = wmMode === 'svg' ? 0.72 * w[0] : 0;
    mandelMat.uniforms.uTime.value = t;
    // Lab: Lorenz, then Mandelbulb, never both at full presence.
    const labShot = from === 5 && to === 5 ? smoothstepJS(0.25, 0.75, track.subShot(5, window.scrollY, s.intra)) : from === 6 ? 1 : 0;
    const lorenzVis = w[5] * (1 - labShot);
    const mandelVis = w[5] * labShot;
    mandelMat.uniforms.uWeight.value = mandelVis;
    horizonMat.uniforms.uTime.value = t;
    horizonMat.uniforms.uWeight.value = w[6];
    mandelQuad.visible = mandelVis > 0.002;
    horizonQuad.visible = w[6] > 0.002;

    pMat.uniforms.uTime.value = t;
    pMat.uniforms.uFrom.value = from;
    pMat.uniforms.uTo.value = to;
    pMat.uniforms.uMix.value = from === to ? 0 : mixUsed;
    pMat.uniforms.uOpacity.value = 1 - 0.85 * mandelVis;
    pMat.uniforms.uDim.value = 1 - 0.6 * w[0];
    finish.strength = 0.12 + 0.23 * w[0];
    pMat.uniforms.uGain.value = 1 + 0.5 * w[5] + 0.5 * w[1] - 0.15 * w[2] - 0.55 * w[3] - 0.7 * w[4];

    const vhPx = viewport.y * pixelRatio();
    exhibition.group.setWeight(w[3]);
    exhibition.tick(t, vhPx);
    constellation.group.setWeight(w[4]);
    constellation.tick(t, vhPx);
    constellation.nodeMat.uniforms.uSelected.value = selected;
    if (diag) diag.time('quietMs', updateQuiet);
    else updateQuiet();
    trailMat.uniforms.uOpacity.value = lorenzVis;
    trail.visible = lorenzVis > 0.002;
    if (trail.visible && !reduced && frozenTime === null) stepTrail(Math.max(1, Math.round(dt * 600)));
  }

  function renderWordmark(): void {
    if (!opts.onLight) return;
    const v = tmpV.set(0, 0, 0).project(camera);
    lightScreen.set((v.x * 0.5 + 0.5) * viewport.x, (-v.y * 0.5 + 0.5) * viewport.y);
    opts.onLight(lightScreen.x, lightScreen.y + window.scrollY, lastWeights[0] * (0.72 + 0.28 * firstLight));
  }

  function measureQuiet(q: (typeof quiet)[number], sy: number): void {
    const r = q.el.getBoundingClientRect();
    q.rect.set(r.left, r.top + sy, r.width === 0 ? r.left : r.right, r.bottom + sy);
  }

  function updateQuiet(): void {
    const sy = window.scrollY;
    if (quietDirty) {
      for (const q of quiet) measureQuiet(q, sy);
      quietDirty = false;
    } else if (quietMoving.size) {
      for (const q of quiet) if (quietMoving.has(q.el)) measureQuiet(q, sy);
    }
    let n = 0;
    const vw = viewport.x;
    const vh = viewport.y;
    const rects = finish.quietRects;
    const str = finish.quietStrength;
    for (const q of quiet) {
      if (n >= MAX_QUIET) break;
      const top = q.rect.y - sy;
      const bottom = q.rect.w - sy;
      if (bottom < -40 || top > vh + 40 || q.rect.z === q.rect.x) continue;
      rects[n].set(q.rect.x / vw, 1 - bottom / vh, q.rect.z / vw, 1 - top / vh);
      str[n] = q.strength;
      n++;
    }
    finish.quietCount = n;
  }

  // Reveal transitions move quiet elements; follow them live only while they run.
  const onTransition = (e: TransitionEvent) => {
    if (!(e.target instanceof HTMLElement) || !('quiet' in e.target.dataset)) return;
    if (e.type === 'transitionrun') quietMoving.add(e.target);
    else {
      quietMoving.delete(e.target);
      quietDirty = true;
    }
  };

  function render(): void {
    diag?.gpuBegin(tier.name);
    renderOnly();
    diag?.gpuEnd();
  }

  function renderOptic(): void {
    renderer.setRenderTarget(opticRT);
    renderer.render(opticScene, fsCam);
    renderer.setRenderTarget(null);
  }

  function renderScene(): void {
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);
  }
  const renderBloom = () => bloom.render(renderer, postRT, sceneRT, 0, false);
  const renderShadow = () => shadowPass.render(renderer, postRT, sceneRT, 0, false);
  const renderStreak = () => finish.renderStreak(renderer, postRT);
  const renderFinish = () => finish.render(renderer, postRT);

  function renderOnly(): void {
    if (diag) {
      diag.stage('optic', tierName, renderOptic);
      diag.stage('scene', tierName, renderScene);
      diag.stage('bloom', tierName, renderBloom);
      diag.stage('shadow', tierName, renderShadow);
      diag.stage('streak', tierName, renderStreak);
      diag.stage('finish', tierName, renderFinish);
    } else {
      renderOptic();
      renderScene();
      renderBloom();
      renderShadow();
      renderStreak();
      renderFinish();
    }
    if (diag) diag.time('lightMs', renderWordmark);
    else renderWordmark();
  }

  let frameCount = 0;
  let liveAt = Infinity;
  function frame(now: number): void {
    if (!running || disposed) return;
    raf = requestAnimationFrame(frame);
    const dtRaw = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(dtRaw, 0.1);
    if (resizePending) {
      resizePending = false;
      resize();
    }
    const animating = !reduced && !paused;
    const scrollKey = `${window.scrollY}|${viewport.x}|${viewport.y}|${selected}`;
    const scrollChanged = scrollKey !== lastScrollKey;
    lastScrollKey = scrollKey;
    if (!animating && !scrollChanged && !needsRender) {
      diag?.frame(now, 0, 0, false);
      return;
    }
    if (animating && frozenTime === null) simTime += dt;
    if (frozenTime !== null) simTime = frozenTime;
    const t0 = DIAG ? performance.now() : 0;
    update(dt);
    const t1 = DIAG ? performance.now() : 0;
    render();
    if (diag) diag.frame(now, t1 - t0, performance.now() - t1, true);
    needsRender = false;
    frameCount++;
    if (frameCount === 2) {
      liveAt = now;
      opts.onLive();
    }
    // Ignore warm-up: shader compilation and layout settling are not sustained load.
    if (animating && now - liveAt > 2500 && !opts.capture && !diag?.tierLocked) quality.sample(dtRaw * 1000);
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

  let resizePending = false;
  const onResize = () => {
    resizePending = true;
    needsRender = true;
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    pointer.set((e.clientX / viewport.x) * 2 - 1, -((e.clientY / viewport.y) * 2 - 1));
  };
  const onVisibility = () => {
    quality.restart();
    if (document.hidden) stop();
    else start();
  };
  let losses = 0;
  const onLost = (e: Event) => {
    e.preventDefault();
    stop();
    losses++;
    opts.onFallback('context-lost');
  };
  const onRestored = () => {
    if (losses > 2 || disposed) return;
    sizedFor = '';
    resize();
    needsRender = true;
    start();
    frameCount = 0;
  };
  const ro = new ResizeObserver(() => {
    diag?.count('observedResize');
    onResize();
  });
  ro.observe(document.body);
  ro.observe(opts.stage);
  window.addEventListener('resize', onResize);
  for (const type of ['transitionrun', 'transitionend', 'transitioncancel'] as const) document.addEventListener(type, onTransition);
  const onFonts = () => (quietDirty = true);
  document.fonts.addEventListener('loadingdone', onFonts);
  window.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  opts.stage.appendChild(canvas);
  resize();
  update(0);
  await renderer.compileAsync(opticScene, fsCam);
  mandelQuad.visible = horizonQuad.visible = true;
  await renderer.compileAsync(opticScene, fsCam);
  exhibition.group.visible = constellation.group.visible = trail.visible = true;
  await renderer.compileAsync(scene, camera);
  // Upload product textures now, behind the poster, not on the first frame of Selected work.
  exhibition.group.traverse((o) => {
    const m = (o as Mesh).material as MeshPhysicalMaterial | undefined;
    for (const t of [m?.map, m?.emissiveMap]) if (t?.image) renderer.initTexture(t);
  });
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
    for (const type of ['transitionrun', 'transitionend', 'transitioncancel'] as const) document.removeEventListener(type, onTransition);
    document.fonts.removeEventListener('loadingdone', onFonts);
    window.removeEventListener('pointermove', onPointer);
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    environment.dispose();
    exhibition.group.dispose();
    constellation.group.dispose();
    for (const m of [bhMat, mandelMat, horizonMat, backdropMat, pMat, trailMat]) m.dispose();
    pGeo.dispose();
    trailGeo.dispose();
    quadGeo.dispose();
    opticRT.dispose();
    sceneRT.dispose();
    postRT.dispose();
    bloom.dispose();
    shadowPass.dispose();
    finish.dispose();
    renderer.dispose();
    canvas.remove();
  }

  return {
    setPaused(p) {
      paused = p;
      quality.restart();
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
        skyOnly: bhMat.uniforms.uSkyOnly.value,
        simTime,
        gpu: diag?.timer?.stats() ?? null,
        refreshMs: quality.refreshMs,
        buffers: { css: [viewport.x, viewport.y], pixelRatio: renderer.getPixelRatio(), main: [sceneRT.width, sceneRT.height], optic: [opticRT.width, opticRT.height], msaa: sceneRT.samples },
        renderer: (() => {
          const e = gl.getExtension('WEBGL_debug_renderer_info');
          return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a';
        })(),
      };
    },
    setTier(t) {
      quality.set(t);
    },
    resetGpuStats() {
      return diag?.timer?.reset() ?? -1;
    },
    diagnostics: diag,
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
