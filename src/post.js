import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ATMOSPHERE_GLSL } from './shared.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const pass = (fragmentShader, uniforms) =>
  new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: `varying vec2 vUv;\n${fragmentShader}`, uniforms, depthTest: false, depthWrite: false, toneMapped: false }));
const rt = (opts = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...opts });

/**
 * scene -> ray-marched sunbeams (sampling the real shadow map, so light truly
 * falls through gaps in the canopy) -> bloom -> grade.
 */
export function createPost(renderer, sun) {
  const main = rt({ depthBuffer: true, samples: 4 });
  main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const beamsA = rt();
  const beamsB = rt();
  const LEVELS = 5;
  const down = Array.from({ length: LEVELS }, () => rt());
  const up = Array.from({ length: LEVELS - 1 }, () => rt());

  const beams = pass(
    /* glsl */ `
    precision highp sampler2DShadow;
    uniform sampler2D tDepth; uniform sampler2DShadow tShadow;
    uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform mat4 uShadow; uniform vec3 uCam;
    ${ATMOSPHERE_GLSL}
    void main() {
      float z = texture2D(tDepth, vUv).r;
      vec4 v = uInvProj * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0);
      vec3 world = (uCamWorld * vec4(v.xyz / v.w, 1.0)).xyz;
      vec3 ray = world - uCam;
      float len = length(ray);
      vec3 dir = ray / len;
      float reach = min(len, 46.0);
      const int N = 30;
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float acc = 0.0, total = 0.0;
      for (int i = 0; i < N; i++) {
        float f = (float(i) + jitter) / float(N);
        float t = reach * f * f;                       // denser samples up close
        float w = reach * 2.0 * f / float(N);
        vec3 p = uCam + dir * t;
        vec4 s = uShadow * vec4(p, 1.0);
        float lit = 1.0;
        if (all(greaterThan(s.xyz, vec3(0.002))) && all(lessThan(s.xyz, vec3(0.998)))) lit = texture(tShadow, vec3(s.xy, s.z - 0.0015));
        float dens = w * exp(-max(p.y - 1.0, 0.0) * 0.07) * exp(-t * 0.05) * smoothstep(3.0, 13.0, t); // keep the air around the character clear
        acc += lit * dens; total += dens;
      }
      float mu = dot(dir, SUN_DIR);
      float g = 0.45;
      float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
      // Shafts read best where light and shade mix; wide open air stays clear.
      float open = acc / max(total, 1e-4);
      float shaft = total * smoothstep(0.12, 0.8, open) * (1.0 - 0.8 * smoothstep(0.62, 1.0, open));
      if (z > 0.99999) shaft *= 0.6;
      gl_FragColor = vec4(vec3(shaft * (0.35 + phase * 0.22)), len);
    }`,
    { tDepth: { value: main.depthTexture }, tShadow: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uShadow: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() } },
  );
  const blur = pass(
    /* glsl */ `
    uniform sampler2D tMap; uniform vec2 uStep;
    void main() {
      vec4 c = texture2D(tMap, vUv);
      float sum = c.r, w = 1.0;
      for (int i = 1; i <= 4; i++) {
        for (int s = -1; s <= 1; s += 2) {
          vec4 q = texture2D(tMap, vUv + uStep * float(i * s));
          float k = exp(-float(i * i) * 0.12) * exp(-abs(q.a - c.a) / (0.6 + c.a * 0.12));
          sum += q.r * k; w += k;
        }
      }
      gl_FragColor = vec4(vec3(sum / w), c.a);
    }`,
    { tMap: { value: null }, uStep: { value: new THREE.Vector2() } },
  );
  const downPass = pass(
    /* glsl */ `
    uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
    vec3 tap(vec2 o) { vec3 c = min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(12.0));
      if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.75, 1.7, l); c /= 1.0 + l * 0.12; } return c; }
    void main() { gl_FragColor = vec4((tap(vec2(0.0)) * 4.0 + tap(vec2(-1.0)) + tap(vec2(1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0))) / 8.0, 1.0); }`,
    { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
  );
  const upPass = pass(
    /* glsl */ `
    uniform sampler2D tMap; uniform sampler2D tAdd; uniform vec2 uTexel;
    vec3 tap(vec2 o) { return texture2D(tMap, vUv + o * uTexel).rgb; }
    void main() {
      vec3 s = tap(vec2(-1.0, 0.0)) + tap(vec2(1.0, 0.0)) + tap(vec2(0.0, 1.0)) + tap(vec2(0.0, -1.0));
      s += (tap(vec2(-0.7)) + tap(vec2(0.7)) + tap(vec2(0.7, -0.7)) + tap(vec2(-0.7, 0.7))) * 2.0;
      gl_FragColor = vec4(s / 12.0 * 0.85 + texture2D(tAdd, vUv).rgb, 1.0);
    }`,
    { tMap: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() } },
  );
  const grade = pass(
    /* glsl */ `
    uniform sampler2D tMain; uniform sampler2D tBeams; uniform sampler2D tBloom; uniform vec2 uRes; uniform float uFadeIn; uniform float uBeams; uniform float uStroke; uniform float uPaint;
    vec3 squash(vec2 uv) { vec3 c = texture2D(tMain, uv).rgb; return c / (1.0 + max(c.r, max(c.g, c.b))); }
    /** Kuwahara filter: each pixel takes the calmest of its four neighbourhoods,
        which melts detail into flat dabs while keeping silhouettes crisp. */
    vec3 paint(vec2 uv) {
      vec2 px = uStroke / uRes;
      vec3 sum = vec3(0.0);
      float total = 0.0;
      for (int k = 0; k < 4; k++) {
        vec2 q = vec2(k < 2 ? 1.0 : -1.0, (k == 0 || k == 3) ? 1.0 : -1.0) * px;
        vec3 m = vec3(0.0), v = vec3(0.0), c;
        c = squash(uv + q * vec2(0.4, 0.4)); m += c; v += c * c;
        c = squash(uv + q * vec2(1.6, 0.5)); m += c; v += c * c;
        c = squash(uv + q * vec2(0.5, 1.6)); m += c; v += c * c;
        c = squash(uv + q * vec2(1.7, 1.7)); m += c; v += c * c;
        c = squash(uv + q * vec2(2.9, 1.0)); m += c; v += c * c;
        c = squash(uv + q * vec2(1.0, 2.9)); m += c; v += c * c;
        m /= 6.0;
        v = abs(v / 6.0 - m * m);
        float w = 1.0 / (2e-5 + pow(v.r + v.g + v.b, 1.6));
        sum += m * w;
        total += w;
      }
      vec3 r = mix(squash(uv), sum / total, uPaint);
      return r / max(1.0 - max(r.r, max(r.g, r.b)), 0.02);
    }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = paint(vUv);
      float b = texture2D(tBeams, vUv).r * uBeams;
      vec3 beam = vec3(1.0, 0.80, 0.50) * b;
      c = c * (1.0 - min(b * 0.03, 0.35)) + beam * 0.05;
      c += texture2D(tBloom, vUv).rgb * 0.15;
      c *= 1.18;
      // filmic shoulder that keeps hues lively
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 perCh = 1.0 - exp(-c * 1.18);
      vec3 perL = c * ((1.0 - exp(-l * 1.18)) / max(l, 1e-4));
      c = mix(perCh, min(perL, vec3(1.0)), 0.3);
      c = pow(c, vec3(1.0 / 2.2));
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
      float g = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(g), c, 1.15);
      // violet air in the shadows, honey in the lights
      c += vec3(0.018, 0.012, 0.06) * (1.0 - g) * (1.0 - g);
      c *= mix(vec3(1.0), vec3(1.035, 1.0, 0.945), smoothstep(0.45, 0.95, g));
      vec2 q = vUv - 0.5; q.x *= mix(1.0, uRes.x / uRes.y, 0.35);
      c *= 1.0 - smoothstep(0.38, 0.95, length(q)) * 0.2;
      c += (hash(gl_FragCoord.xy) - 0.5) / 160.0;
      gl_FragColor = vec4(mix(vec3(0.80, 0.86, 0.95), c, uFadeIn), 1.0);
    }`,
    { tMain: { value: main.texture }, tBeams: { value: beamsA.texture }, tBloom: { value: up[0].texture }, uRes: { value: new THREE.Vector2(1, 1) }, uFadeIn: { value: 0 }, uBeams: { value: 1 }, uStroke: { value: 1 }, uPaint: { value: 0.82 } },
  );

  const draw = (quad, target) => {
    renderer.setRenderTarget(target);
    quad.render(renderer);
  };

  return {
    grade: grade.material.uniforms,
    setSize(w, h) {
      main.setSize(w, h);
      const hw = Math.ceil(w / 2);
      const hh = Math.ceil(h / 2);
      beamsA.setSize(hw, hh);
      beamsB.setSize(hw, hh);
      down.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
      up.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
      grade.material.uniforms.uRes.value.set(w, h);
      grade.material.uniforms.uStroke.value = Math.max(0.8, h / 900);
    },
    render(scene, camera) {
      renderer.setRenderTarget(main);
      renderer.clear();
      renderer.render(scene, camera);

      const bu = beams.material.uniforms;
      if (sun.shadow.map) {
        bu.tShadow.value = sun.shadow.map.depthTexture;
        bu.uShadow.value.copy(sun.shadow.matrix);
        bu.uInvProj.value.copy(camera.projectionMatrixInverse);
        bu.uCamWorld.value.copy(camera.matrixWorld);
        bu.uCam.value.setFromMatrixPosition(camera.matrixWorld);
        draw(beams, beamsA);
        const fu = blur.material.uniforms;
        fu.tMap.value = beamsA.texture;
        fu.uStep.value.set(1 / beamsA.width, 0);
        draw(blur, beamsB);
        fu.tMap.value = beamsB.texture;
        fu.uStep.value.set(0, 1 / beamsA.height);
        draw(blur, beamsA);
      }

      const du = downPass.material.uniforms;
      let src = main;
      down.forEach((t, i) => {
        du.tMap.value = src.texture;
        du.uTexel.value.set(1 / src.width, 1 / src.height);
        du.uFirst.value = i === 0 ? 1 : 0;
        draw(downPass, t);
        src = t;
      });
      const uu = upPass.material.uniforms;
      for (let i = LEVELS - 2; i >= 0; i--) {
        uu.tMap.value = src.texture;
        uu.uTexel.value.set(1 / src.width, 1 / src.height);
        uu.tAdd.value = down[i].texture;
        draw(upPass, up[i]);
        src = up[i];
      }
      draw(grade, null);
    },
  };
}
