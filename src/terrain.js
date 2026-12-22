import * as THREE from 'three';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { makeRng, clamp, lerp, smoothstep, worldMaterial } from './shared.js';

const rng = makeRng(77);
const simplex = new SimplexNoise({ random: rng });
export const noise = (x, z) => simplex.noise(x, z);

export const GRID = 220; // cells per side
export const CELL = 2; // metres per cell
export const HALF = (GRID * CELL) / 2;
export const WATER_Y = 0;
export const WORLD_RADIUS = 158;
export const LAKE = { x: 60, z: -48, r: 35 };
export const ISLAND = { x: 47, z: -42, r: 7.5 };
export const MEADOW = { x: -58, z: -46, r: 40 };
export const HILL = { x: 98, z: -104, r: 40 };
export const FALL = { x: 52, top: 0, lipZ: 0, footZ: 0 }; // filled in once heights exist
/** Opening view: over the lake to the waterfall and the coral tree on its hill. */
export const START = { x: 6, z: -13, heading: 0.77 };
export const inVista = (x, z) => {
  const dx = x - START.x;
  const dz = z - START.z;
  const a = Math.atan2(dx, -dz);
  return Math.hypot(dx, dz) < 70 && a > 0.22 && a < 1.45;
};

// ---------------------------------------------------------------------- paths
const curves = [
  [[2, 44], [1, 26], [0, 8], [1, -4], [6, -13], [13, -17], [17, -25], [25, -31]],
  [[1, 0], [-8, -10], [-24, -20], [-38, -30], [-50, -40]],
  [[-62, -56], [-60, -78], [-40, -100], [-6, -112], [28, -117], [58, -123], [80, -119], [93, -111]],
  [[2, 44], [18, 66], [52, 74], [88, 58], [106, 22], [104, -14], [102, -42], [106, -68], [103, -91]],
  [[2, 44], [-22, 64], [-58, 62], [-92, 34], [-104, -4], [-90, -34], [-72, -44]],
].map((pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z))));

export const pathPoints = curves.map((c) => c.getSpacedPoints(Math.ceil(c.getLength() / 1.5)));
const flatPath = pathPoints.flat();

export function pathDistance(x, z) {
  let best = 1e9;
  for (const p of flatPath) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export const lakeDistance = (x, z) => {
  const dx = x - LAKE.x;
  const dz = z - LAKE.z;
  const a = Math.atan2(dz, dx);
  return Math.hypot(dx, dz) + noise(Math.cos(a) * 1.1 + 9, Math.sin(a) * 1.1) * 6 - LAKE.r;
};
export const meadowAmount = (x, z) => {
  const d = Math.hypot(x - MEADOW.x, z - MEADOW.z) + noise(x * 0.04, z * 0.04 + 40) * 5;
  return 1 - smoothstep(MEADOW.r * 0.82, MEADOW.r * 1.16, d);
};

/** 1 along the north shore where the land rises as a cliff, 0 elsewhere. */
const cliffArc = (x, z) => {
  const dx = x - LAKE.x;
  const dz = z - LAKE.z;
  return smoothstep(0.6, 0.86, (dx * -0.14 + dz * -0.99) / (Math.hypot(dx, dz) || 1));
};
export const cliffAmount = (x, z) => {
  const d = lakeDistance(x, z);
  return cliffArc(x, z) * smoothstep(0.5, 5, d) * (1 - smoothstep(34, 64, d));
};
const streamDistance = (x, z) => Math.hypot(x - FALL.x - Math.sin((z + 84) * 0.16) * 2.2 * smoothstep(-86, -96, z), Math.max(0, z + 78, -116 - z));

function rawHeight(x, z) {
  let h = 3.1 + noise(x * 0.011, z * 0.011) * 2.6 + noise(x * 0.033 + 20, z * 0.033) * 1.1;
  h += noise(x * 0.12, z * 0.12 + 7) * 0.16;
  h = Math.max(h, 0.9 + h * 0.08);
  const m = 1 - smoothstep(MEADOW.r * 0.5, MEADOW.r * 1.35, Math.hypot(x - MEADOW.x, z - MEADOW.z));
  h = lerp(h, 2.5 + noise(x * 0.03, z * 0.03 + 3) * 1.1, m);
  // a grassy knoll, so the first view looks down across the water
  h += 5.2 * smoothstep(27, 5, Math.hypot(x - START.x, z - START.z));
  const cliff = cliffAmount(x, z);
  h = lerp(h, 3, cliff * 0.8);
  h = lerp(h, -4.2, 1 - smoothstep(-15, 15, lakeDistance(x, z)));
  h += cliff * (6.6 + noise(x * 0.06, z * 0.06 + 50) * 0.9);
  const hill = Math.hypot(x - HILL.x, z - HILL.z);
  h += 12 * smoothstep(HILL.r, 5, hill) + 1.2 * smoothstep(HILL.r * 0.7, 10, hill) * noise(x * 0.05, z * 0.05);
  const isle = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  h = Math.max(h, lerp(-4.2, 1.7, smoothstep(ISLAND.r + 3.5, 2, isle)));
  if (z < -76) h -= 1.0 * smoothstep(3.6, 1.4, streamDistance(x, z)) * smoothstep(0.55, 0.95, cliff);
  const edge = smoothstep(150, 212, Math.hypot(x, z));
  return h + edge * (15 + noise(x * 0.025, z * 0.025) * 7);
}

// ----------------------------------------------------------------- height grid
const W = GRID + 1;
const heights = new Float32Array(W * W);
const pathD = new Float32Array(W * W);
for (let j = 0; j < W; j++) {
  for (let i = 0; i < W; i++) {
    const x = i * CELL - HALF;
    const z = j * CELL - HALF;
    heights[j * W + i] = rawHeight(x, z);
    pathD[j * W + i] = pathDistance(x, z);
  }
}
const H = (i, j) => heights[j * W + i];

/** Exact height of the rendered triangle at a world position. */
export function groundAt(x, z) {
  const gx = clamp((x + HALF) / CELL, 0, GRID - 0.001);
  const gz = clamp((z + HALF) / CELL, 0, GRID - 0.001);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const u = gx - i;
  const v = gz - j;
  const a = H(i, j);
  const b = H(i + 1, j);
  const c = H(i, j + 1);
  const d = H(i + 1, j + 1);
  if ((i + j) % 2 === 0) return u > v ? a + (b - a) * u + (d - b) * v : a + (d - c) * u + (c - a) * v;
  return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

/** Steepness as rise over run. */
export function slopeAt(x, z, e = 1) {
  return Math.hypot(groundAt(x + e, z) - groundAt(x - e, z), groundAt(x, z + e) - groundAt(x, z - e)) / (2 * e);
}

{
  let z = LAKE.z;
  while (groundAt(FALL.x, z) < 0.1) z -= 0.25;
  FALL.footZ = z;
  while (slopeAt(FALL.x, z) > 0.55 || groundAt(FALL.x, z) < 5) z -= 0.25;
  FALL.lipZ = z;
  FALL.top = groundAt(FALL.x, z) + 0.5;
}

/** GLSL twin of groundAt(), reading the same grid from a texture. */
export const GROUND_GLSL = /* glsl */ `
  uniform highp sampler2D uHeightTex;
  uniform highp sampler2D uGroundTex;
  float gridH(ivec2 p) { return texelFetch(uHeightTex, clamp(p, ivec2(0), ivec2(${GRID})), 0).r; }
  float groundAt(vec2 xz) {
    vec2 g = (xz + ${HALF.toFixed(1)}) / ${CELL.toFixed(1)};
    ivec2 i = ivec2(floor(g));
    vec2 f = fract(g);
    float a = gridH(i), b = gridH(i + ivec2(1, 0)), c = gridH(i + ivec2(0, 1)), d = gridH(i + ivec2(1, 1));
    if (((i.x + i.y) & 1) == 0) return f.x > f.y ? a + (b - a) * f.x + (d - b) * f.y : a + (d - c) * f.x + (c - a) * f.y;
    return f.x + f.y < 1.0 ? a + (b - a) * f.x + (c - a) * f.y : d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
  }
  vec4 groundInfo(vec2 xz) { return texture2D(uGroundTex, ((xz + ${HALF.toFixed(1)}) / ${CELL.toFixed(1)} + 0.5) / ${W.toFixed(1)}); }
`;

// --------------------------------------------------------------------- colours
const C = (h) => new THREE.Color(h);
const PAL = {
  forestA: C('#74a556'), forestB: C('#96b75e'), forestC: C('#58925f'),
  meadowA: C('#a9c561'), meadowB: C('#8bb75f'), meadowC: C('#cbd070'),
  path: C('#dcbd8a'), pathB: C('#cda57c'), sand: C('#f0d4a2'), bed: C('#58a3a0'), deep: C('#2b5f8c'),
  hill: C('#9dba62'), rock: C('#86716f'), rockB: C('#675f82'),
};

function groundColor(x, z, h, pd, out) {
  const n1 = noise(x * 0.045, z * 0.045 + 11);
  const n2 = noise(x * 0.16 + 5, z * 0.16);
  out.copy(PAL.forestA).lerp(PAL.forestB, smoothstep(-0.2, 0.8, n1)).lerp(PAL.forestC, smoothstep(0.1, 0.9, -n1) * 0.7);
  const m = meadowAmount(x, z);
  if (m > 0) {
    const mc = PAL.meadowA.clone().lerp(PAL.meadowB, smoothstep(-0.3, 0.7, n1)).lerp(PAL.meadowC, smoothstep(0.2, 0.9, n2) * 0.6);
    out.lerp(mc, m);
  }
  out.lerp(PAL.hill, smoothstep(9, 15, h) * 0.8);
  out.multiplyScalar(1 + n2 * 0.09);
  const p = 1 - smoothstep(1.0, 2.3, pd + n2 * 0.5);
  const pc = PAL.path.clone().lerp(PAL.pathB, smoothstep(-0.4, 0.6, n2));
  out.lerp(pc, p * 0.78); // trails: warm earth showing through short, trodden grass
  const lake = lakeDistance(x, z);
  if (lake < 24) {
    out.lerp(PAL.sand, 1 - smoothstep(0.25, 0.72, h + n2 * 0.12));
    out.lerp(PAL.bed, 1 - smoothstep(-1.3, -0.1, h));
    out.lerp(PAL.deep, 1 - smoothstep(-4, -1.2, h));
  }
  const steep = smoothstep(0.75, 1.25, slopeAt(x, z));
  out.lerp(PAL.rock.clone().lerp(PAL.rockB, smoothstep(-0.4, 0.5, n1 + n2 * 0.5)), steep * 0.92);
  // Grass height, 0..1: everywhere that is dry, just shorter along the trails.
  return smoothstep(0.35, 0.95, lake < 24 ? h : 3) * lerp(lerp(0.84 + n2 * 0.16, 1, m), 0.44, p) * (1 - steep);
}

const colorData = new Float32Array(W * W * 4);
{
  const c = new THREE.Color();
  for (let k = 0; k < W * W; k++) {
    const x = (k % W) * CELL - HALF;
    const z = Math.floor(k / W) * CELL - HALF;
    const g = groundColor(x, z, heights[k], pathD[k], c);
    colorData.set([c.r, c.g, c.b, g], k * 4);
  }
}

const heightTex = new THREE.DataTexture(heights, W, W, THREE.RedFormat, THREE.FloatType);
heightTex.needsUpdate = true;
const half = new Uint16Array(colorData.length);
for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(colorData[i]);
const groundTex = new THREE.DataTexture(half, W, W, THREE.RGBAFormat, THREE.HalfFloatType);
groundTex.minFilter = groundTex.magFilter = THREE.LinearFilter;
groundTex.needsUpdate = true;
export const groundUniforms = { uHeightTex: { value: heightTex }, uGroundTex: { value: groundTex } };

export function createTerrain() {
  const pos = new Float32Array(W * W * 3);
  const nor = new Float32Array(W * W * 3);
  const col = new Float32Array(W * W * 3);
  const idx = new Uint32Array(GRID * GRID * 6);
  const n = new THREE.Vector3();
  const at = (i, j) => H(clamp(i, 0, GRID), clamp(j, 0, GRID));
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      pos.set([i * CELL - HALF, H(i, j), j * CELL - HALF], k * 3);
      n.set(at(i - 1, j) - at(i + 1, j), 2 * CELL, at(i, j - 1) - at(i, j + 1)).normalize();
      nor.set([n.x, n.y, n.z], k * 3);
      col.set([colorData[k * 4], colorData[k * 4 + 1], colorData[k * 4 + 2]], k * 3);
    }
  }
  let o = 0;
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const p = j * W + i;
      const q = p + 1;
      const r = p + W;
      const s = r + 1;
      idx.set((i + j) % 2 === 0 ? [p, s, q, p, r, s] : [p, r, q, q, r, s], o);
      o += 6;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(geo, worldMaterial({ paint: 0.8 }));
  mesh.receiveShadow = true;
  return mesh;
}

// Path distance is only needed precisely near paths; the grid tells us when to skip.
function pathDistanceFast(x, z) {
  const i = clamp(Math.round((x + HALF) / CELL), 0, GRID);
  const j = clamp(Math.round((z + HALF) / CELL), 0, GRID);
  const d = pathD[j * W + i];
  return d > 6 ? d : pathDistance(x, z);
}
export { pathDistanceFast };

/** Height of the grass carpet in metres (matches the shader's average blade). */
export function grassAt(x, z) {
  const i = clamp(Math.round((x + HALF) / CELL), 0, GRID);
  const j = clamp(Math.round((z + HALF) / CELL), 0, GRID);
  return colorData[(j * W + i) * 4 + 3] * 0.43;
}
