import { HalfFloatType, ShaderMaterial, Vector2 as V2, Vector4, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { Vector2, type Texture } from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Restores the shadow's darkness after bloom, from the optic pass's alpha (4-tap rotated grid). */
export function createShadowPass(optic: Texture): ShaderPass {
  const pass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, tOptic: { value: null }, uStrength: { value: 0.9 }, uTexel: { value: new Vector2(1, 1) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tOptic; uniform float uStrength; uniform vec2 uTexel; varying vec2 vUv;
      void main(){ vec4 c = texture2D(tDiffuse, vUv); vec4 o = texture2D(tOptic, vUv);
        float a = texture2D(tOptic, vUv + uTexel * vec2(0.4, 0.9)).a + texture2D(tOptic, vUv + uTexel * vec2(-0.9, 0.4)).a
                + texture2D(tOptic, vUv + uTexel * vec2(-0.4, -0.9)).a + texture2D(tOptic, vUv + uTexel * vec2(0.9, -0.4)).a;
        float k = smoothstep(0.05, 0.95, a * 0.25) * uStrength;
        gl_FragColor = vec4(mix(c.rgb, c.rgb * 0.06 + o.rgb, k), c.a); }`,
  });
  // ShaderPass clones uniforms, which drops render-target textures.
  pass.uniforms.tOptic.value = optic;
  return pass;
}


export const MAX_QUIET = 12;

/**
 * Last pass, drawn to the screen: anamorphic streak (highlights above a threshold smeared
 * horizontally at quarter resolution), quiet zones behind text, ACES tone mapping and sRGB.
 */
export class FinishPass {
  private rt = new WebGLRenderTarget(2, 2, { type: HalfFloatType, depthBuffer: false });
  private extract: ShaderMaterial;
  private composite: ShaderMaterial;
  private quad = new FullScreenQuad();
  readonly quietRects = Array.from({ length: MAX_QUIET }, () => new Vector4());
  readonly quietStrength = new Float32Array(MAX_QUIET);
  quietCount = 0;
  aspect = 1;
  strength = 0.35;
  threshold = 1.4;

  constructor() {
    this.extract = new ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uTexel: { value: new V2() }, uThreshold: { value: 1.4 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uThreshold; varying vec2 vUv;
        void main(){
          vec3 acc = vec3(0.0); float wsum = 0.0;
          for (int i = -40; i <= 40; i++) {
            float fi = float(i);
            float w = exp(-abs(fi) / 14.0);
            vec3 c = texture2D(tDiffuse, vUv + vec2(fi * uTexel.x * 2.5, 0.0)).rgb;
            acc += max(c - uThreshold, 0.0) * w; wsum += w;
          }
          gl_FragColor = vec4(acc / wsum, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.composite = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tStreak: { value: this.rt.texture },
        uStrength: { value: 0.35 },
        uRects: { value: this.quietRects },
        uQuiet: { value: this.quietStrength },
        uCount: { value: 0 },
        uAspect: { value: 1 },
        uFeather: { value: 0.2 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tStreak; uniform float uStrength;
        uniform vec4 uRects[${MAX_QUIET}]; uniform float uQuiet[${MAX_QUIET}]; uniform int uCount; uniform float uAspect; uniform float uFeather;
        varying vec2 vUv;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          c.rgb += texture2D(tStreak, vUv).rgb * vec3(0.75, 0.85, 1.0) * uStrength;
          // Quiet zones: compress scene luminance behind visible text blocks.
          float k = 0.0;
          for (int i = 0; i < ${MAX_QUIET}; i++) {
            if (i >= uCount) break;
            vec4 r = uRects[i];
            vec2 q = clamp(vUv, r.xy, r.zw);
            float d = length((vUv - q) * vec2(uAspect, 1.0));
            float f = 1.0 - smoothstep(0.0, uFeather, d);
            k = max(k, uQuiet[i] * f * f * (3.0 - 2.0 * f));
          }
          float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
          // Knee → ~0.06 linear at full strength, → ∞ outside the zone.
          float knee = (0.06 + (1.0 - k) * 0.6) / max(k, 1e-4);
          c.rgb *= knee / (knee + lum) * (1.0 - 0.2 * k);
          float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          c.rgb += n / 512.0;
          gl_FragColor = c;
          // Drawn to the screen, so the renderer's tone mapping (ACES) and sRGB output apply here.
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(w: number, h: number): void {
    this.rt.setSize(Math.max(2, Math.round(w / 4)), Math.max(2, Math.round(h / 4)));
    (this.extract.uniforms.uTexel.value as V2).set(1 / w, 1 / h);
  }

  /** Extract into the quarter-resolution streak buffer. */
  renderStreak(renderer: WebGLRenderer, input: WebGLRenderTarget): void {
    this.extract.uniforms.tDiffuse.value = input.texture;
    this.extract.uniforms.uThreshold.value = this.threshold;
    this.quad.material = this.extract;
    renderer.setRenderTarget(this.rt);
    this.quad.render(renderer);
  }

  /** Composite to the screen. */
  render(renderer: WebGLRenderer, input: WebGLRenderTarget): void {
    const u = this.composite.uniforms;
    u.tDiffuse.value = input.texture;
    u.uStrength.value = this.strength;
    u.uCount.value = this.quietCount;
    u.uAspect.value = this.aspect;
    this.quad.material = this.composite;
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.rt.dispose();
    this.extract.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
