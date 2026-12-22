import * as THREE from 'three';
import { ATMOSPHERE_GLSL, U, makeRng } from './shared.js';
import { GROUND_GLSL, groundUniforms, LAKE, WATER_Y } from './terrain.js';
import { puffTexture } from './textures.js';

// ------------------------------------------------------------------------ sky
/** One heaped cumulus: puffs piled over a flat base, wider than tall. */
function cumulus(seed, puffs = 74) {
  const r = makeRng(seed);
  const out = { position: [], normal: [], uv: [], corner: [] };
  const idx = [];
  const domes = Array.from({ length: 4 }, () => [(r() - 0.5) * 1.3, 0.35 + r() * 0.65, 0.3 + r() * 0.3]);
  const crest = (x) => Math.max(0.1, ...domes.map(([cx, h, w]) => h * Math.sqrt(Math.max(0, 1 - ((x - cx) / w) ** 2)))) * Math.sqrt(Math.max(0, 1 - x * x * 0.8));
  const n = new THREE.Vector3();
  for (let i = 0; i < puffs; i++) {
    const x = (r() - 0.5) * 2;
    const top = crest(x);
    const k = Math.sqrt(r());
    const y = top * k * 0.82;
    const z = (r() - 0.35) * 0.4 * (1.1 - k * 0.6);
    const half = (0.2 + r() * 0.13) * (1.12 - k * 0.45);
    n.set(x * 0.5 + (r() - 0.5) * 0.5, y * 1.3 - 0.35 + r() * 0.3, 0.55 + z).normalize();
    const a = r() * 6.283;
    const c = Math.cos(a) * half;
    const q = Math.sin(a) * half;
    const o = out.uv.length / 2;
    for (const [u, v, cx, cy] of [[0, 0, -c + q, -q - c], [1, 0, c + q, q - c], [1, 1, c - q, q + c], [0, 1, -c - q, -q + c]]) {
      out.position.push(x, y, z);
      out.normal.push(n.x, n.y, n.z);
      out.uv.push(u, v);
      out.corner.push(cx, cy);
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  for (const [k, size] of [['position', 3], ['normal', 3], ['uv', 2], ['corner', 2]]) g.setAttribute(k, new THREE.Float32BufferAttribute(out[k], size));
  g.setIndex(idx);
  return g;
}

export function createSky(scene) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(400, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uBrush: U.uBrush },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir; uniform sampler2D uBrush;
        ${ATMOSPHERE_GLSL}
        float hills(float a, float f, float p) { return sin(a * f + p) * 0.5 + sin(a * f * 2.3 + p * 1.7) * 0.28 + sin(a * f * 5.1 + p * 2.9) * 0.1; }
        void main() {
          vec3 d = normalize(vDir);
          float s = max(dot(d, SUN_DIR), 0.0);
          vec3 haze = hazeColor(d);
          float h = max(d.y, 0.0);
          // broad washes of paint, streaked by the brush
          float wash = (texture2D(uBrush, vec2(d.x, d.z) / (0.55 + h) * 0.32).r - 0.5) * 0.16 * smoothstep(0.02, 0.3, h);
          float t = clamp(h + wash, 0.0, 1.0);
          vec3 col = mix(vec3(1.0, 0.74, 0.58), vec3(0.62, 0.74, 0.94), smoothstep(0.0, 0.11, t));
          col = mix(col, vec3(0.20, 0.47, 0.88), smoothstep(0.06, 0.36, t));
          col = mix(col, vec3(0.07, 0.24, 0.66), smoothstep(0.34, 0.95, t));
          col = mix(col, haze, smoothstep(0.1, 0.0, h) * 0.6);
          col += vec3(1.0, 0.72, 0.4) * (0.22 * pow(s, 5.0) + 0.45 * pow(s, 40.0));
          col += vec3(1.0, 0.9, 0.7) * smoothstep(0.9975, 0.9988, s) * 4.0;
          float a = atan(d.z, d.x);
          float r1 = 0.085 + 0.045 * hills(a, 5.0, 1.0);
          float r2 = 0.05 + 0.035 * hills(a, 8.0, 4.2);
          col = mix(col, mix(haze, vec3(0.42, 0.50, 0.80), 0.42), smoothstep(0.003, -0.003, d.y - r1));
          col = mix(col, mix(haze, vec3(0.33, 0.55, 0.52), 0.45), smoothstep(0.003, -0.003, d.y - r2));
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  const clouds = new THREE.Group();
  const cloudMat = new THREE.ShaderMaterial({
    alphaToCoverage: true,
    uniforms: { uPuff: { value: puffTexture() } },
    vertexShader: /* glsl */ `
      attribute vec2 corner; varying vec2 vUv; varying vec3 vN; varying vec3 vRay; varying float vUp;
      void main() {
        vUv = uv; vUp = position.y;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vRay = w.xyz - cameraPosition;
        vec4 mv = viewMatrix * w;
        mv.xy += corner * length(modelMatrix[0].xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vRay; varying float vUp; uniform sampler2D uPuff;
      ${ATMOSPHERE_GLSL}
      void main() {
        vec4 p = texture2D(uPuff, vUv);
        float soft = max(fwidth(p.a) * 0.8, 0.01);
        float cover = smoothstep(0.5 - soft, 0.5 + soft, p.a);
        if (cover < 0.02) discard;
        vec3 n = normalize(vN + vec3(0.0, (vUv.y - 0.5) * 0.0 + (p.r - 0.55) * 0.9, 0.0));
        float l = dot(n, SUN_DIR) * 0.62 + vUp * 0.5 + 0.2;
        vec3 col = mix(vec3(0.50, 0.52, 0.86), vec3(0.95, 0.74, 0.76), smoothstep(-0.05, 0.42, l));
        col = mix(col, vec3(1.12, 1.02, 0.90), smoothstep(0.3, 0.72, l));
        vec3 d = normalize(vRay);
        col = mix(col, hazeColor(d), 0.06 + 0.5 * smoothstep(0.12, 0.02, d.y));
        gl_FragColor = vec4(col, cover);
      }`,
  });
  const shapes = [31, 32, 33].map((k) => cumulus(k));
  // [compass angle from north, distance, height, size]
  const layout = [
    [0.42, 330, 20, 105], [0.86, 345, 26, 135], [1.32, 325, 18, 95], [-0.12, 340, 34, 80], [-0.75, 330, 22, 120], [-1.5, 335, 18, 100],
    [-2.3, 330, 24, 125], [3.05, 335, 20, 100], [2.35, 330, 24, 130], [1.85, 340, 40, 70], [0.62, 300, 128, 34], [-0.4, 290, 140, 42], [1.6, 300, 135, 38], [-1.9, 290, 130, 40], [2.8, 300, 140, 36],
  ];
  layout.forEach(([a, d, y, size], i) => {
    const m = new THREE.Mesh(shapes[i % 3], cloudMat);
    m.position.set(Math.sin(a) * d, y, -Math.cos(a) * d);
    m.rotation.y = -a;
    m.scale.setScalar(size * 0.74);
    m.frustumCulled = false;
    clouds.add(m);
  });
  scene.add(clouds);
  return {
    update(camPos, dt) {
      sky.position.copy(camPos);
      clouds.position.set(camPos.x, 0, camPos.z);
      clouds.rotation.y += dt * 0.0011;
    },
  };
}

// ---------------------------------------------------------------------- water
export function createWater(scene, renderer) {
  const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  const texMatrix = new THREE.Matrix4();
  const ripples = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0));
  const uniforms = {
    ...groundUniforms,
    uTime: U.uTime,
    uWind: U.uWind,
    uReflect: { value: target.texture },
    uTexMatrix: { value: texMatrix },
    uRipples: { value: ripples },
    uFogDensity: { value: 0.0031 },
  };
  const geo = new THREE.PlaneGeometry(116, 116, 52, 52).rotateX(-Math.PI / 2).toNonIndexed();
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uWind; uniform mat4 uTexMatrix;
      varying vec3 vWorld; varying vec4 vProj;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vProj = uTexMatrix * w;
        float amp = 0.028 + uWind * 0.03;
        w.y += (sin(w.x * 0.8 + uTime * 0.9) + sin(w.z * 1.1 - uTime * 0.7 + w.x * 0.4) + sin((w.x + w.z) * 1.7 + uTime * 1.3) * 0.5) * amp;
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uFogDensity; uniform sampler2D uReflect; uniform vec4 uRipples[8];
      varying vec3 vWorld; varying vec4 vProj;
      ${GROUND_GLSL}
      ${ATMOSPHERE_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
      void main() {
        vec3 ray = vWorld - cameraPosition;
        float dist = length(ray);
        vec3 v = -ray / dist;
        // long, lazy ripples painted as horizontal dabs
        vec2 q = vWorld.xz;
        float e1 = vnoise(q * vec2(0.55, 1.5) + vec2(uTime * 0.16, uTime * 0.34));
        float e2 = vnoise(q * vec2(1.3, 3.4) - vec2(uTime * 0.22, uTime * 0.3));
        vec3 n = normalize(vec3((e2 - 0.5) * 0.10, 1.0, (e1 - 0.5) * 0.17 + (e2 - 0.5) * 0.09));
        float depth = -groundAt(vWorld.xz);
        float ring = 0.0; vec2 push = vec2(0.0);
        for (int i = 0; i < 8; i++) {
          float age = uTime - uRipples[i].z;
          if (age < 0.0 || age > 3.2) continue;
          vec2 d = vWorld.xz - uRipples[i].xy; float l = length(d);
          float r = 0.45 + age * 1.15;
          float w = smoothstep(0.17, 0.0, abs(l - r)) * (1.0 - age / 3.2) * uRipples[i].w;
          ring += w; push += d / max(l, 0.01) * w;
        }
        vec2 uv = vProj.xy / vProj.w;
        vec2 wob = n.xz * 0.35 + push * 0.03 + (vec2(vnoise(vWorld.xz * 1.6 + uTime * 0.5), vnoise(vWorld.zx * 1.6 - uTime * 0.4)) - 0.5) * 0.022;
        vec3 refl = texture2D(uReflect, uv + wob * vec2(0.35, 1.0)).rgb;
        vec3 shallow = vec3(0.22, 0.56, 0.62);
        vec3 deep = vec3(0.045, 0.19, 0.42);
        vec3 bed = groundInfo(vWorld.xz).rgb;
        vec3 base = mix(shallow, deep, smoothstep(0.2, 3.4, depth));
        base = mix(bed * vec3(0.9, 1.12, 1.05), base, smoothstep(0.0, 1.1, depth));
        float facet = smoothstep(0.3, 0.75, e1);
        base *= 0.8 + facet * 0.3 + smoothstep(0.62, 0.8, e2) * 0.16;
        float fres = 0.08 + 0.56 * pow(1.0 - max(dot(v, normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.7))), 0.0), 2.6);
        vec3 col = mix(base, refl * vec3(0.82, 0.94, 1.12), fres * smoothstep(-0.05, 0.5, depth));
        vec3 r = reflect(-v, normalize(n + vec3(wob.x, 0.0, wob.y) * 1.6));
        col += vec3(1.0, 0.86, 0.6) * pow(max(dot(r, SUN_DIR), 0.0), 220.0) * 5.0;
        float shoreN = vnoise(vWorld.xz * 1.3 + uTime * 0.12) * 0.22;
        float edge = 1.0 - smoothstep(0.03, 0.10, depth - shoreN * 0.6);
        float wave = depth * 5.0 - uTime * 0.0 + shoreN * 5.0 + sin(uTime * 0.6) * 0.5;
        float band = smoothstep(0.82, 0.93, sin(wave * 2.4)) * smoothstep(0.75, 0.15, depth);
        col = mix(col, vec3(0.93, 1.0, 0.98), clamp(edge * 0.8 + band * 0.42 + ring * 0.6, 0.0, 0.9));
        float fd = dist * uFogDensity * 1.45;
        col = mix(col, hazeColor(ray), (1.0 - exp(-fd * fd)) * 0.95);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const water = new THREE.Mesh(geo, mat);
  water.position.set(LAKE.x, WATER_Y, LAKE.z);
  scene.add(water);

  const cam = new THREE.PerspectiveCamera();
  cam.matrixAutoUpdate = false;
  cam.matrixWorldAutoUpdate = false;
  const flip = new THREE.Matrix4().makeScale(1, -1, 1);
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const plane = new THREE.Plane();
  const clip = new THREE.Vector4();
  const q = new THREE.Vector4();
  let ripIdx = 0;

  return {
    mesh: water,
    ripple(x, z, strength = 1) {
      ripples[ripIdx].set(x, z, U.uTime.value, strength);
      ripIdx = (ripIdx + 1) % ripples.length;
    },
    setSize(w, h) {
      target.setSize(Math.max(2, Math.round(w * 0.5)), Math.max(2, Math.round(h * 0.5)));
    },
    /** Mirror the scene in the lake. Skipped when the lake is out of sight. */
    renderReflection(camera, hidden) {
      const near = Math.hypot(camera.position.x - LAKE.x, camera.position.z - LAKE.z);
      if (near > 120) return false;
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (!frustum.intersectsSphere(new THREE.Sphere(water.position, 50))) return false;
      cam.matrixWorld.copy(flip).multiply(camera.matrixWorld).multiply(flip);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      cam.projectionMatrix.copy(camera.projectionMatrix);
      // The virtual image is vertically mirrored in clip space; undo it when sampling.
      texMatrix.copy(bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      // Oblique near plane keeps the lake bed out of the mirror.
      plane.set(new THREE.Vector3(0, 1, 0), -(WATER_Y - 0.05)).applyMatrix4(cam.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = cam.projectionMatrix.elements;
      q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      e[2] = clip.x;
      e[6] = clip.y;
      e[10] = clip.z + 1;
      e[14] = clip.w;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

      const was = hidden.map((o) => o.visible);
      hidden.forEach((o) => (o.visible = false));
      water.visible = false;
      U.uFade.value = 0;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      U.uFade.value = 1;
      water.visible = true;
      hidden.forEach((o, i) => (o.visible = was[i]));
      return true;
    },
  };
}
