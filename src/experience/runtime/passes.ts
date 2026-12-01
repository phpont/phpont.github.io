import { Vector2, type Texture } from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Restores the black hole's shadow after bloom. The optic pass writes how much of
 * each pixel is unobstructed darkness to alpha; a rotated-grid 4-tap read smooths
 * the low-resolution edge without moving it.
 */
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
  // ShaderPass clones uniforms; render-target textures must be assigned afterwards.
  pass.uniforms.tOptic.value = optic;
  return pass;
}
