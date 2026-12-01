/**
 * Standalone viewers for the /lab/ pages. Each page loads only its own viewer;
 * the homepage universe runtime is never imported here.
 */
import {
  ACESFilmicToneMapping,
  BufferAttribute,
  BufferGeometry,
  Camera,
  HalfFloatType,
  Line,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
  AdditiveBlending,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FULLSCREEN_VERT } from '../shaders/common';
import { createShadowPass } from '../runtime/passes';
import { BLACKHOLE_FRAG } from '../shaders/blackhole';
import { MANDELBULB_FRAG } from '../shaders/mandelbulb';
import { clampParams, rk4Step, type LorenzParams, type Vec3 } from '../math/lorenz';

type Mode = 'black-hole' | 'lorenz-attractor' | 'mandelbulb';

interface Ctx {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  values: Record<string, number>;
  stats: HTMLElement | null;
}

interface Experiment {
  frame(dt: number, t: number): void;
  resize(w: number, h: number): void;
  onInput(name: string): void;
  reset?(): void;
  dispose(): void;
  continuous: boolean;
}

function fullscreen(frag: string, uniforms: Record<string, { value: unknown }>, camera: PerspectiveCamera): { scene: Scene; mat: ShaderMaterial } {
  const mat = new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms: { ...uniforms, uCamPos: { value: camera.position }, uCamWorld: { value: camera.matrixWorld }, uProjInv: { value: camera.projectionMatrixInverse } },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh(new PlaneGeometry(2, 2), mat);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  return { scene, mat };
}

function blackHole({ renderer, camera, values }: Ctx): Experiment {
  const { scene, mat } = fullscreen(
    BLACKHOLE_FRAG,
    {
      uTime: { value: 0 }, uSteps: { value: 300 }, uStepK: { value: 0.05 }, uDiskIn: { value: 3 }, uDiskOut: { value: 15 },
      uExposure: { value: 0.62 }, uBeaming: { value: 0.32 }, uStarDensity: { value: 1 }, uWeight: { value: 1 }, uDetail: { value: 5 },
      uCorona: { value: 0 }, uTextRect: { value: new Vector4() }, uTextMask: { value: 0 }, uAspect: { value: new Vector2(1, 1) },
    },
    camera,
  );
  // Optics render once into a half-float target; the composer blooms a copy and the
  // shadow pass restores the darkness from the optic alpha (same pipeline as the homepage).
  const optic = new WebGLRenderTarget(2, 2, { type: HalfFloatType });
  const rt = new WebGLRenderTarget(2, 2, { type: HalfFloatType });
  const composer = new EffectComposer(renderer, rt);
  const fsCam = new Camera();
  const copy = new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: 'uniform sampler2D uTex; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0); }',
    uniforms: { uTex: { value: optic.texture } },
    depthTest: false,
  });
  const copyScene = new Scene();
  const copyMesh = new Mesh(new PlaneGeometry(2, 2), copy);
  copyMesh.frustumCulled = false;
  copyScene.add(copyMesh);
  composer.addPass(new RenderPass(copyScene, fsCam));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.55, 0.12, 0.85);
  composer.addPass(bloom);
  const shadow = createShadowPass(optic.texture);
  composer.addPass(shadow);
  composer.addPass(new OutputPass());
  const place = () => {
    const el = (values.inclination * Math.PI) / 180;
    camera.position.set(0, Math.sin(el) * values.distance, Math.cos(el) * values.distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    mat.uniforms.uBeaming.value = values.beaming;
  };
  place();
  return {
    continuous: true,
    frame(_dt, t) {
      mat.uniforms.uTime.value = t;
      renderer.setRenderTarget(optic);
      renderer.render(scene, fsCam);
      renderer.setRenderTarget(null);
      composer.render();
    },
    resize(w, h) {
      const pr = renderer.getPixelRatio() * 0.75;
      optic.setSize(Math.round(w * pr), Math.round(h * pr));
      shadow.uniforms.uTexel.value.set(1 / optic.width, 1 / optic.height);
      composer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    onInput: place,
    dispose() {
      composer.dispose();
      rt.dispose();
      optic.dispose();
      mat.dispose();
      copy.dispose();
    },
  };
}

function mandelbulb(ctx: Ctx): Experiment {
  const { renderer, camera, values, stats } = ctx;
  const { scene, mat } = fullscreen(
    MANDELBULB_FRAG,
    {
      uTime: { value: 0 }, uPower: { value: 8 }, uMaxIter: { value: 8 }, uMaxSteps: { value: 128 }, uEps: { value: 0.0008 },
      uCenter: { value: new Vector3() }, uScale: { value: 1 }, uWeight: { value: 1 }, uLightDir: { value: new Vector3(-0.6, 0.55, 0.6).normalize() },
    },
    camera,
  );
  const fsCam = new Camera();
  camera.position.set(0, 0.2, 3.1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  let scale = 1;
  let acc = 0;
  let frames = 0;
  let w = 1;
  let h = 1;
  const apply = () => {
    mat.uniforms.uPower.value = values.power;
    mat.uniforms.uMaxIter.value = Math.round(values.iterations);
    mat.uniforms.uMaxSteps.value = Math.round(values.steps);
  };
  apply();
  return {
    continuous: true,
    frame(dt) {
      mat.uniforms.uTime.value += dt;
      renderer.render(scene, fsCam);
      // Adaptive resolution: hold ~16 ms by scaling the internal buffer between 0.4x and 1x.
      acc += dt;
      frames++;
      if (acc > 1) {
        const ms = (acc / frames) * 1000;
        const next = Math.min(1, Math.max(0.4, scale * (ms > 20 ? 0.85 : ms < 14 ? 1.08 : 1)));
        if (Math.abs(next - scale) > 0.02) {
          scale = next;
          renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * scale);
          renderer.setSize(w, h, false);
        }
        if (stats) stats.textContent = `${ms.toFixed(1)} ms/frame · resolution ${(scale * 100).toFixed(0)}%`;
        acc = 0;
        frames = 0;
      }
    },
    resize(nw, nh) {
      w = nw;
      h = nh;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    onInput: apply,
    dispose() {
      mat.dispose();
    },
  };
}

function lorenz({ renderer, camera, values, stats }: Ctx): Experiment {
  const N = 6000;
  const pos = new Float32Array(N * 3);
  const age = new Float32Array(N);
  for (let i = 0; i < N; i++) age[i] = i / N;
  const geo = new BufferGeometry();
  const attr = new BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  geo.setAttribute('aT', new BufferAttribute(age, 1));
  const mat = new ShaderMaterial({
    vertexShader: 'attribute float aT; varying float vT; void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying float vT; void main(){ gl_FragColor = vec4(mix(vec3(0.25,0.38,0.85), vec3(1.6,1.62,1.7), vT*vT) * (0.35 + vT), 1.0); }',
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const line = new Line(geo, mat);
  line.frustumCulled = false;
  const scene = new Scene();
  scene.add(line);
  const rt = new WebGLRenderTarget(2, 2, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.45, 0.2, 0.8));
  composer.addPass(new OutputPass());
  let state: Vec3 = [1, 1, 1];
  let filled = 0;
  let steps = 0;
  const params = (): LorenzParams => clampParams({ sigma: values.sigma, rho: values.rho, beta: values.beta });
  const write = (s: Vec3, j: number) => {
    // Lorenz (x, y, z) → view (x, z - 25, y), scaled.
    pos[j] = s[0] * 0.06;
    pos[j + 1] = (s[2] - 25) * 0.06;
    pos[j + 2] = s[1] * 0.06;
  };
  const advance = (n: number) => {
    const p = params();
    for (let k = 0; k < n; k++) {
      try {
        state = rk4Step(state, p, values.dt);
      } catch {
        state = [1, 1, 1];
      }
      steps++;
      if (filled < N) write(state, filled++ * 3);
      else {
        pos.copyWithin(0, 3);
        write(state, (N - 1) * 3);
      }
    }
  };
  const reset = () => {
    state = [1, 1, 1];
    filled = 0;
    steps = 0;
    // Warm start: integrate a full trail so the attractor is visible immediately.
    advance(N);
  };
  const orbit = () => {
    const a = (values.azimuth * Math.PI) / 180;
    camera.position.set(Math.sin(a) * 4.2, 0.4, Math.cos(a) * 4.2);
    camera.lookAt(0, 0, 0);
  };
  orbit();
  reset();
  return {
    continuous: true,
    frame(_dt) {
      const dt = values.dt;
      if (_dt > 0) advance(Math.round(0.02 / dt));
      for (let i = filled; i < N; i++) pos.copyWithin(i * 3, (filled - 1) * 3, filled * 3);
      attr.needsUpdate = true;
      composer.render();
      if (stats) stats.textContent = `t = ${(steps * dt).toFixed(2)} · state (${state.map((v) => v.toFixed(2)).join(', ')}) · ${steps} RK4 steps`;
    },
    resize(w, h) {
      composer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    onInput(name) {
      if (name === 'azimuth') orbit();
      else reset();
    },
    reset,
    dispose() {
      composer.dispose();
      rt.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}

export function mountLabViewer(root: HTMLElement): void {
  const mode = root.dataset.lab as Mode;
  const panel = document.querySelector<HTMLElement>('[data-lab-panel]');
  const stats = document.querySelector<HTMLElement>('[data-lab-stats]');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  let renderer: WebGLRenderer;
  try {
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2-unavailable');
    renderer = new WebGLRenderer({ canvas, context: gl });
  } catch {
    root.dataset.state = 'fallback';
    return;
  }
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  root.appendChild(canvas);
  const camera = new PerspectiveCamera(mode === 'black-hole' ? 40 : 38, 1, 0.05, 500);
  const inputs = panel ? Array.from(panel.querySelectorAll<HTMLInputElement>('input[type="range"]')) : [];
  const values: Record<string, number> = Object.fromEntries(inputs.map((i) => [i.name, Number(i.value)]));
  const ctx: Ctx = { renderer, camera, values, stats };
  const exp = mode === 'black-hole' ? blackHole(ctx) : mode === 'mandelbulb' ? mandelbulb(ctx) : lorenz(ctx);
  const defaults = { ...values };

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = true;
  let running = false;
  let raf = 0;
  let last = performance.now();
  let t = 0;
  let dirty = true;

  const resize = () => {
    const r = root.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    exp.resize(r.width, r.height);
    dirty = true;
  };
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const animate = !reduced.matches && visible && !document.hidden;
    if (!animate && !dirty) return;
    if (animate) t += dt;
    exp.frame(animate ? dt : 0, t);
    dirty = false;
    root.dataset.state = 'live';
  };
  const start = () => {
    if (running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  };
  for (const input of inputs) {
    input.addEventListener('input', () => {
      values[input.name] = Number(input.value);
      const out = panel?.querySelector(`[data-out="${input.name}"]`);
      if (out) out.textContent = input.value;
      exp.onInput(input.name);
      dirty = true;
    });
  }
  panel?.querySelector('[data-reset]')?.addEventListener('click', () => {
    for (const i of inputs) {
      i.value = String(defaults[i.name]);
      values[i.name] = defaults[i.name];
      const out = panel.querySelector(`[data-out="${i.name}"]`);
      if (out) out.textContent = i.value;
    }
    exp.onInput('reset');
    exp.reset?.();
    dirty = true;
  });
  new ResizeObserver(resize).observe(root);
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(root);
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    running = false;
    root.dataset.state = 'fallback';
  });
  resize();
  start();
  if (import.meta.hot) import.meta.hot.dispose(() => {
    cancelAnimationFrame(raf);
    exp.dispose();
    renderer.dispose();
    canvas.remove();
  });
}

