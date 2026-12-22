import * as THREE from 'three';
import { ATMOSPHERE_GLSL, U, makeRng } from './shared.js';
import { FALL, WATER_Y, groundAt } from './terrain.js';

const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
`;
const HAZE = /* glsl */ `float fd = length(vRay) * 0.004; col = mix(col, hazeColor(vRay), (1.0 - exp(-fd * fd)) * 0.95);`;

/** Stream across the plateau, falling curtain, and drifting spray at its foot. */
export function createWaterfall(scene) {
  const group = new THREE.Group();
  const pos = [];
  const uv = [];
  const idx = [];
  const cols = 10;
  const row = (x, y, z, half, v) => {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const bulge = Math.sin(u * Math.PI) * 0.35;
      pos.push(x + (u - 0.5) * 2 * half, y + bulge * 0.25, z + bulge);
      uv.push(u, v);
    }
  };
  let rows = 0;
  let v = 0;
  // stream, following its meander from a spring among the rocks
  for (let z = -114; z < FALL.lipZ; z += 1.5) {
    const m = THREE.MathUtils.smoothstep(-z, 86, 96);
    const x = FALL.x + Math.sin((z + 84) * 0.16) * 2.2 * m;
    row(x, groundAt(x, z) + 0.42, z, 2.1, v);
    v += 0.11;
    rows++;
  }
  // curtain
  const reach = Math.max(3.2, FALL.footZ - FALL.lipZ + 1.2);
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    row(FALL.x, THREE.MathUtils.lerp(FALL.top, WATER_Y - 0.15, t * t), FALL.lipZ + reach * t, 2.35 + t * 0.55, v + t * 1.5);
    rows++;
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const curtain = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uTime: U.uTime, uTop: { value: FALL.top } },
      vertexShader: 'varying vec2 vUv; varying vec3 vRay; varying float vY; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vY = w.y; vRay = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vRay; varying float vY; uniform float uTime; uniform float uTop;
        ${ATMOSPHERE_GLSL} ${NOISE}
        void main() {
          float fall = 1.0 - smoothstep(uTop - 1.4, uTop - 0.1, vY);
          float flow = vUv.y * mix(3.0, 2.2, fall) - uTime * mix(0.32, 1.15, fall);
          float strands = vnoise(vec2(vUv.x * 15.0, flow)) * 0.6 + vnoise(vec2(vUv.x * 34.0 + 4.0, flow * 1.7)) * 0.4;
          float edge = min(vUv.x, 1.0 - vUv.x);
          if (edge < 0.05 + 0.07 * vnoise(vec2(vUv.x * 3.0 + 9.0, flow * 1.3))) discard;
          vec3 col = mix(vec3(0.17, 0.46, 0.72), vec3(0.50, 0.78, 0.93), smoothstep(0.25, 0.6, strands));
          col = mix(col, vec3(1.0, 0.97, 0.93), smoothstep(0.5, 0.74, strands + fall * 0.12));
          col = mix(col, vec3(1.0, 0.98, 0.95), smoothstep(1.8, 0.2, vY) * fall * 0.75);
          col *= mix(0.86, 1.08, smoothstep(0.0, uTop, vY));
          ${HAZE}
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  curtain.frustumCulled = false;
  group.add(curtain);

  const r = makeRng(6);
  const n = 46;
  const sp = new Float32Array(n * 3);
  const sr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    sp.set([FALL.x + (r() - 0.5) * 6.5, WATER_Y + 0.2, FALL.lipZ + reach + (r() - 0.25) * 2.4], i * 3);
    sr.set([r(), r(), r()], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  sg.setAttribute('aRnd', new THREE.BufferAttribute(sr, 3));
  const spray = new THREE.Points(
    sg,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: U.uTime, uScale: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute vec3 aRnd; uniform float uTime; uniform float uScale; varying float vA; varying vec3 vRay;
        void main() {
          float t = fract(uTime * (0.14 + aRnd.x * 0.12) + aRnd.y);
          vec3 p = position + vec3((aRnd.x - 0.5) * 3.0 * t, sin(t * 2.4) * (1.1 + aRnd.z * 2.2), t * (1.0 + aRnd.y * 3.0));
          vA = smoothstep(0.0, 0.15, t) * (1.0 - t) * (0.2 + aRnd.z * 0.28);
          vec4 mv = viewMatrix * vec4(p, 1.0); vRay = p - cameraPosition;
          gl_PointSize = uScale * (1.0 + t * 2.6) / max(-mv.z, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `varying float vA; varying vec3 vRay; ${ATMOSPHERE_GLSL}
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; vec3 col = vec3(1.0, 0.97, 0.95); ${HAZE} gl_FragColor = vec4(col, vA * smoothstep(1.0, 0.1, d)); }`,
    }),
  );
  spray.frustumCulled = false;
  group.add(spray);
  scene.add(group);
  return { spray, foot: new THREE.Vector3(FALL.x, 0, FALL.lipZ + reach) };
}
