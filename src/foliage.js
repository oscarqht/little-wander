import * as THREE from 'three';
import { U, SUN_DIR, SWAY_PARS, SWAY_BODY, fadeGlsl, leafGlow, makeRng, clamp } from './shared.js';

const tmp = new THREE.Vector3();

/**
 * Fluffy volume built from camera-facing dabs of leaves around soft spheres.
 * Dabs borrow the sphere's normal, so the canopy shades as one rounded form.
 *   clusters: [[x, y, z, radius], ...]
 */
export function leafVolume(clusters, { seed = 1, dab = 0.85, density = 10, sway = 0.05, core = 1, squash = 0.86, y0, y1 } = {}) {
  const r = makeRng(seed);
  y0 ??= Math.min(...clusters.map((c) => c[1] - c[3]));
  y1 ??= Math.max(...clusters.map((c) => c[1] + c[3]));
  const mid = new THREE.Vector3();
  let sum = 0;
  for (const [x, y, z, rad] of clusters) {
    mid.addScaledVector(tmp.set(x, y, z), rad);
    sum += rad;
  }
  mid.divideScalar(sum);
  const out = { position: [], normal: [], color: [], sway: [], uv: [], corner: [], index: [] };
  const vert = (p, n, c, sw, u, v, cx, cy) => {
    out.position.push(p.x, p.y, p.z);
    out.normal.push(n.x, n.y, n.z);
    out.color.push(...c);
    out.sway.push(sw);
    out.uv.push(u, v);
    out.corner.push(cx, cy);
  };
  const shade = (y, up, k) => {
    // cool and deep underneath, warm and bright on top
    const t = clamp((y - y0) / (y1 - y0), 0, 1) * 0.6 + (up * 0.5 + 0.5) * 0.4;
    return [(0.54 + t * 0.6) * k, (0.62 + t * 0.47) * k, (0.92 - t * 0.12) * k];
  };
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  clusters.forEach(([cx, cy, cz, rad], ci) => {
    const count = Math.max(7, Math.round(density * rad * rad));
    for (let i = 0; i < count; i++) {
      const h = 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.39996 + r() * 0.5;
      const s = Math.sqrt(1 - h * h);
      n.set(Math.cos(a) * s, h, Math.sin(a) * s);
      p.set(cx, cy, cz).addScaledVector(tmp.set(n.x, n.y * squash, n.z), rad * (0.8 + r() * 0.24));
      if (clusters.some((c, k) => k !== ci && tmp.set(c[0], c[1], c[2]).distanceTo(p) < c[3] * 0.74)) continue;
      tmp.copy(p).sub(mid).normalize();
      n.lerp(tmp, 0.4).normalize();
      const c = shade(p.y, n.y, 0.7 + r() * 0.5);
      const half = dab * (0.75 + r() * 0.5) * Math.min(1, 0.55 + rad * 0.25);
      const rot = r() * 6.283;
      const co = Math.cos(rot) * half;
      const si = Math.sin(rot) * half;
      const o = out.sway.length;
      vert(p, n, c, sway, 0, 0, -co + si, -si - co);
      vert(p, n, c, sway, 1, 0, co + si, si - co);
      vert(p, n, c, sway, 1, 1, co - si, si + co);
      vert(p, n, c, sway, 0, 1, -co - si, -si + co);
      out.index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    // opaque heart so no sky shows through the middle
    const ico = new THREE.IcosahedronGeometry(rad * 0.8, core);
    const ip = ico.attributes.position;
    for (let i = 0; i < ip.count; i++) {
      p.fromBufferAttribute(ip, i);
      n.copy(p).normalize();
      p.y *= squash;
      p.x += cx;
      p.y += cy;
      p.z += cz;
      out.index.push(out.sway.length);
      vert(p, n, shade(p.y, n.y, 0.66), sway, 0.5, 0.5, 0, 0);
    }
  });
  const g = new THREE.BufferGeometry();
  for (const [k, size] of [['position', 3], ['normal', 3], ['color', 3], ['sway', 1], ['uv', 2], ['corner', 2]]) g.setAttribute(k, new THREE.Float32BufferAttribute(out[k], size));
  g.setIndex(out.index);
  g.computeBoundingSphere();
  g.boundingSphere.radius += dab * 1.5;
  return g;
}

const VERT_PARS = `${SWAY_PARS}
  attribute vec2 corner;
  varying vec2 vLeafUv;
`;
const VERT_PROJECT = /* glsl */ `
  #include <project_vertex>
  vLeafUv = uv;
  #ifdef USE_INSTANCING
    float dabScale = length(instanceMatrix[0].xyz);
  #else
    float dabScale = length(modelMatrix[0].xyz);
  #endif
  float flutter = sin(uTime * 2.3 + position.x * 3.1 + position.y * 2.3 + position.z * 1.7) * (0.03 + uWind * 0.07);
  mvPosition.xy += mat2(cos(flutter), sin(flutter), -sin(flutter), cos(flutter)) * corner * dabScale;
  gl_Position = projectionMatrix * mvPosition;
`;
const patchVertex = (src) => VERT_PARS + src.replace('#include <begin_vertex>', SWAY_BODY).replace('#include <project_vertex>', VERT_PROJECT);

export function foliageMaterial({ glow = 0.42, fade = true } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, alphaToCoverage: true });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    const S = SUN_DIR;
    sh.vertexShader = patchVertex(sh.vertexShader).replace(
      '#include <worldpos_vertex>',
      // sample shade slightly outside the canopy so dabs don't blot out their neighbours
      `#include <worldpos_vertex>
       #ifdef USE_SHADOWMAP
         worldPosition.xyz += vec3(${S.x.toFixed(4)}, ${S.y.toFixed(4)}, ${S.z.toFixed(4)}) * 1.1 * dabScale;
       #endif`,
    );
    sh.fragmentShader =
      'uniform vec3 uPlayer; uniform float uFade; uniform sampler2D uLeaf; varying vec2 vLeafUv;\n' +
      sh.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          vec4 dabTex = texture2D(uLeaf, vLeafUv);
          vec2 tx = dFdx(vLeafUv) * 256.0, ty = dFdy(vLeafUv) * 256.0;
          float lod = max(0.0, 0.5 * log2(max(dot(tx, tx), dot(ty, ty)) + 1e-8));
          float cover = dabTex.a * (1.0 + lod * 0.3);
          float soft = max(fwidth(cover) * 0.7, 0.002);
          cover = smoothstep(0.5 - soft, 0.5 + soft, cover);
          if (cover < 0.02) discard;
          diffuseColor.a = cover;
          diffuseColor.rgb *= 0.26 + dabTex.r * 1.28;`,
        )
        .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(0.12, 0.13, 0.07);\n' + leafGlow(glow) + (fade ? fadeGlsl(2, 2.3) : '') + '\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => `foliage-${glow}-${fade}`;
  return mat;
}

/** Shadow pass twin: dappled light with real leafy edges that move in the wind. */
export function foliageDepthMaterial() {
  const mat = new THREE.MeshDepthMaterial();
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = patchVertex(sh.vertexShader);
    sh.fragmentShader =
      'uniform sampler2D uLeaf; varying vec2 vLeafUv;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nif (texture2D(uLeaf, vLeafUv).a < 0.5) discard;');
  };
  mat.customProgramCacheKey = () => 'foliage-depth';
  return mat;
}
