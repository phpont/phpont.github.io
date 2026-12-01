import { HalfFloatType, ShaderMaterial, Vector2 as V2, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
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


/** Anamorphic streak: highlights above a threshold smeared horizontally at quarter resolution. */
export class AnamorphicPass extends Pass {
  private rt: WebGLRenderTarget;
  private extract: ShaderMaterial;
  private composite: ShaderMaterial;
  private quad = new FullScreenQuad();
  strength = 0.35;
  threshold = 1.4;

  constructor() {
    super();
    this.rt = new WebGLRenderTarget(2, 2, { type: HalfFloatType });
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
      uniforms: { tDiffuse: { value: null }, tStreak: { value: null }, uStrength: { value: 0.35 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tStreak; uniform float uStrength; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          vec3 s = texture2D(tStreak, vUv).rgb;
          c.rgb += s * vec3(0.75, 0.85, 1.0) * uStrength;
          gl_FragColor = c;
        }`,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(w: number, h: number): void {
    this.rt.setSize(Math.max(2, Math.round(w / 4)), Math.max(2, Math.round(h / 4)));
    (this.extract.uniforms.uTexel.value as V2).set(1 / w, 1 / h);
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.extract.uniforms.tDiffuse.value = readBuffer.texture;
    this.extract.uniforms.uThreshold.value = this.threshold;
    this.quad.material = this.extract;
    renderer.setRenderTarget(this.rt);
    this.quad.render(renderer);
    this.composite.uniforms.tDiffuse.value = readBuffer.texture;
    this.composite.uniforms.tStreak.value = this.rt.texture;
    this.composite.uniforms.uStrength.value = this.strength;
    this.quad.material = this.composite;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.rt.dispose();
    this.extract.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
