import * as THREE from 'three';
import { makeRng, lerp, smoothstep, worldMaterial } from './shared.js';
import { finish, merge, place, limb, tube, boulder, soften } from './geo.js';
import { leafVolume, foliageMaterial, foliageDepthMaterial } from './foliage.js';
import {
  noise, groundAt, grassAt, pathDistanceFast, lakeDistance, meadowAmount, cliffAmount, slopeAt, inVista,
  LAKE, MEADOW, HILL, ISLAND, FALL, START, WATER_Y,
} from './terrain.js';

const rng = makeRng(2024);
const rand = (a, b) => a + (b - a) * rng();
const pick = (a) => a[Math.floor(rng() * a.length)];
const C = (h) => new THREE.Color(h);

const barkMat = worldMaterial({ fade: true, paint: 0.85 });
const leafMat = foliageMaterial();
const leafDepth = foliageDepthMaterial();
const plantMat = worldMaterial({ sway: true, leaf: 0.3, soft: true, paint: 0.25, side: THREE.DoubleSide });
const solidMat = worldMaterial({ paint: 0.45 });
const rockMat = worldMaterial({ paint: 0.8 });

const BARK = [C('#5b3f55'), C('#a3714f'), C('#7d9a4a')];
/** Violet in the hollows, warm on the limbs, moss creeping up the roots. */
const bark = (mossTop = 1.5) => (p, n, r) => {
  const c = BARK[0].clone().lerp(BARK[1], THREE.MathUtils.clamp(0.42 + p.y * 0.09 + n.y * 0.25 + (r() - 0.5) * 0.3, 0, 1));
  const moss = smoothstep(mossTop, 0, p.y) * smoothstep(-0.5, 0.4, Math.sin(p.x * 3.1 + p.z * 4.3) + n.y);
  return c.lerp(BARK[2], moss * 0.7);
};

// -------------------------------------------------------------- tree sculpting
const woodOf = (list, seed, moss) => merge(list.map((g, i) => finish(g, bark(moss), 0, seed + i)));

function tree(kind, seed) {
  const r = makeRng(seed);
  const R = (a, b) => a + (b - a) * r();
  const wood = [];
  const crown = [];
  let opts = { seed, dab: 0.92, density: 9, sway: 0.06 };
  if (kind === 'oak') {
    const bx = R(-0.7, 0.7);
    const bz = R(-0.5, 0.5);
    const top = [bx * 1.5, 5.8, bz * 1.5];
    wood.push(tube([[0, -0.6, 0], [bx * 0.25, 1.2, bz * 0.2], [bx * 1.1, 3.4, bz], top], [0.72, 0.54, 0.42, 0.24], { sides: 11, flare: 1.15, gnarl: 0.09, seed, rings: 13 }));
    crown.push([top[0], 7.7, top[2], 2.7], [top[0] + R(-0.7, 0.7), 9.5, top[2] + R(-0.7, 0.7), 1.85]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + R(-0.35, 0.35);
      const d = R(2.6, 3.5);
      const p = [top[0] + Math.cos(a) * d, R(5.7, 7.6), top[2] + Math.sin(a) * d, R(1.5, 2.15)];
      crown.push(p);
      if (i % 2 === 0) {
        const y = 2.7 + i * 0.25;
        wood.push(tube([[bx, y, bz], [lerp(bx, p[0], 0.45), y + 1.1, lerp(bz, p[2], 0.45)], [p[0] * 0.92, p[1] - 0.3, p[2] * 0.92]], [0.27, 0.19, 0.08], { sides: 7, gnarl: 0.08, seed: seed + i }));
      }
    }
  } else if (kind === 'round') {
    const lean = R(-0.5, 0.5);
    wood.push(tube([[0, -0.5, 0], [lean * 0.4, 2.2, 0], [lean, 4.9, 0]], [0.36, 0.25, 0.15], { sides: 9, flare: 0.9, seed }));
    crown.push([lean, 5.7, 0, 1.75], [lean + 0.9, 5.2, 0.7, 1.25], [lean - 1.0, 5.3, -0.3, 1.3], [lean + 0.1, 5.1, -1.0, 1.2], [lean + 0.2, 7.0, 0.1, 1.15]);
    opts = { ...opts, dab: 0.72, density: 12 };
  } else if (kind === 'fir') {
    wood.push(tube([[0, -0.5, 0], [0.05, 3, 0], [0, 7, 0]], [0.4, 0.27, 0.1], { sides: 8, flare: 0.8, seed }));
    for (let i = 0; i < 6; i++) {
      const rad = 2.05 - i * 0.29;
      const y = 2.9 + i * 1.35;
      crown.push([0, y, 0, rad * 0.72]);
      if (i < 4) for (let k = 0; k < 4; k++) crown.push([Math.cos(k * 1.57 + i) * rad * 0.72, y - 0.35, Math.sin(k * 1.57 + i) * rad * 0.72, rad * 0.5]);
    }
    opts = { ...opts, dab: 0.72, density: 9, squash: 0.72, sway: 0.04 };
  } else if (kind === 'birch') {
    const lean = R(-0.6, 0.6);
    wood.push(tube([[0, -0.5, 0], [lean * 0.3, 2.6, 0.1], [lean, 6.6, 0]], [0.23, 0.17, 0.07], { sides: 8, flare: 0.5, gnarl: 0.04, seed, rings: 14 }));
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4 + r();
      const d = i === 6 ? 0.1 : R(0.7, 1.15);
      const y = 4.3 + i * 0.68;
      crown.push([lean * (y / 6.6) ** 2 + Math.cos(a) * d, y, Math.sin(a) * d, R(0.85, 1.2)]);
    }
    opts = { ...opts, dab: 0.6, density: 15, sway: 0.09, squash: 1 };
  } else {
    // the giants: one coral, on the hilltop; one golden-green, in the meadow
    wood.push(tube([[0, -1.6, 0], [0.2, 2.2, 0], [-0.6, 6, 0.4], [0.3, 11, 0]], [2.1, 1.5, 1.15, 0.45], { sides: 16, flare: 1.05, gnarl: 0.12, seed, rings: 18 }));
    crown.push([0, 14.2, 0, 4.4], [2.2, 16.2, -1, 3.1], [-2.4, 15.6, 1.4, 3.1]);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + R(-0.12, 0.12);
      const d = R(6, 7.9);
      const p = [Math.cos(a) * d, R(9.6, 12.4), Math.sin(a) * d, R(2.5, 3.4)];
      crown.push(p);
      crown.push([p[0] * 0.58, p[1] + 1.9, p[2] * 0.58, 2.7]);
      const y = 4.4 + (i % 3) * 0.9;
      wood.push(tube([[-0.4, y, 0.2], [p[0] * 0.42, y + 1.5, p[2] * 0.42], [p[0] * 0.9, p[1] - 0.6, p[2] * 0.9]], [0.62, 0.42, 0.15], { sides: 8, gnarl: 0.1, seed: seed + i }));
    }
    opts = { ...opts, dab: 1.55, density: 5.2, sway: 0.1 };
  }
  return {
    wood: woodOf(wood, seed, kind === 'giant' ? 3 : kind === 'birch' ? 0.3 : 1.5),
    near: leafVolume(crown, opts),
    far: leafVolume(crown, { ...opts, dab: opts.dab * 1.55, density: opts.density * 0.4, core: 0 }),
    birch: kind === 'birch',
  };
}

// ------------------------------------------------------------- small geometry
function fern() {
  const parts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const len = 1 + (i % 3) * 0.18;
    const pos = [];
    const seg = 5;
    const spine = (t) => [t * len, Math.sin(t * 2.3) * 0.62, 0];
    for (let s = 0; s < seg; s++) {
      const t0 = s / seg;
      const t1 = (s + 1) / seg;
      const w0 = 0.2 * Math.sin((t0 * 0.85 + 0.15) * Math.PI);
      const w1 = s === seg - 1 ? 0 : 0.2 * Math.sin((t1 * 0.85 + 0.15) * Math.PI);
      const [x0, y0] = spine(t0);
      const [x1, y1] = spine(t1);
      for (const side of [1, -1]) {
        pos.push(x0, y0, 0, x1, y1, 0, x0 + 0.05, y0 - 0.05, w0 * side);
        if (w1) pos.push(x1, y1, 0, x1 + 0.05, y1 - 0.05, w1 * side, x0 + 0.05, y0 - 0.05, w0 * side);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.rotateY(a);
    parts.push(soften(finish(g, (c) => new THREE.Color(0.75, 0.88, 0.7).multiplyScalar(0.62 + c.y * 0.75), (v) => v.y * 0.07, i)));
  }
  return merge(parts);
}

const ROCK = [C('#6d6388'), C('#a08478'), C('#84a850')];
const rockColor = (mossy) => (p, n, r) => {
  const c = ROCK[0].clone().lerp(ROCK[1], THREE.MathUtils.clamp(0.4 + n.y * 0.5 + (r() - 0.5) * 0.25, 0, 1));
  return c.lerp(ROCK[2], mossy * smoothstep(0.45, 0.85, n.y + Math.sin(p.x * 4 + p.z * 3) * 0.12));
};

/** Petals arch out of a soft cup; one flower is a handful of curved strokes. */
function flower(petal, heart, petals = 6, size = 1) {
  const parts = [finish(limb([0, 0, 0], [0.03, 0.46, 0], 0.016, 0.012, 4), '#6f9f45', (v) => v.y * 0.12)];
  const base = C(petal);
  for (let i = 0; i < petals; i++) {
    const g = new THREE.BufferGeometry();
    const l = 0.2 * size;
    const w = 0.075 * size;
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, l * 0.55, 0.05, w, l * 0.6, 0.06, 0, 0, 0, 0, l * 0.6, 0.06, 0, l * 0.55, 0.05, -w, l * 0.55, 0.05, w, l, 0.03, 0, l * 0.6, 0.06, 0, l * 0.6, 0.06, 0, l, 0.03, 0, l * 0.55, 0.05, -w], 3));
    g.rotateY((i / petals) * Math.PI * 2);
    g.translate(0.03, 0.46, 0);
    parts.push(finish(g, (p) => base.clone().multiplyScalar(0.82 + Math.hypot(p.x - 0.03, p.z) * 1.3), 0.055, i));
  }
  parts.push(finish(new THREE.SphereGeometry(0.05 * size, 6, 4).translate(0.03, 0.485, 0), heart, 0.055));
  return soften(merge(parts), 0.75);
}

function mushroom() {
  const cap = new THREE.SphereGeometry(0.25, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1).translate(0, 0.24, 0);
  const under = new THREE.CircleGeometry(0.25, 14).rotateX(Math.PI / 2).translate(0, 0.24, 0);
  return merge([
    finish(limb([0, -0.1, 0], [0, 0.26, 0], 0.085, 0.06, 8), '#f8ead2'),
    finish(cap, (p, n, q) => (q() < 0.14 ? C('#fff1dc') : C('#e67a5c').multiplyScalar(0.86 + p.y * 0.5)), 0, 8),
    finish(under, '#ecc9b4'),
  ]);
}

function reeds() {
  const parts = [];
  const r = makeRng(12);
  for (let i = 0; i < 11; i++) {
    const x = (r() - 0.5) * 0.9;
    const z = (r() - 0.5) * 0.9;
    const h = 1.1 + r() * 0.9;
    const lx = x + (r() - 0.5) * 0.5;
    parts.push(finish(limb([x, -0.6, z], [lx, h, z], 0.034, 0.008, 4), (p) => C('#6f9a4a').lerp(C('#c3cf66'), p.y / 2), (v) => Math.max(v.y, 0) * 0.06));
    if (i % 3 === 0) parts.push(finish(limb([lx, h - 0.1, z], [lx, h + 0.22, z], 0.055, 0.05, 7), '#9a6348', () => h * 0.06));
  }
  return soften(merge(parts), 0.5);
}

function lilypads(lotus) {
  const parts = [];
  for (const [x, z, s, a] of [[0, 0, 0.62, 0.3], [0.95, 0.3, 0.45, 2], [-0.55, 0.85, 0.4, 4]]) {
    parts.push(finish(new THREE.CircleGeometry(s, 16, a, Math.PI * 2 - 0.55).rotateX(-Math.PI / 2).translate(x, 0, z), (p) => C('#6ba65a').lerp(C('#a9cc62'), Math.hypot(p.x - x, p.z - z) / s)));
  }
  if (lotus) {
    for (let ring = 0; ring < 3; ring++) {
      const n = 8 - ring;
      for (let i = 0; i < n; i++) {
        const l = 0.34 - ring * 0.05;
        const g = new THREE.SphereGeometry(1, 7, 5).scale(0.075, l * 0.5, 0.03).translate(0, l * 0.5, 0);
        g.rotateX(1.05 - ring * 0.36).rotateY(((i + ring * 0.5) / n) * Math.PI * 2);
        parts.push(finish(g.translate(-0.05, 0.03, 0.05), (p) => C('#ffd9e2').lerp(C('#f58aa5'), smoothstep(0.02, 0.32, p.y + Math.hypot(p.x, p.z) * 0.4)), 0, i));
      }
    }
    parts.push(finish(new THREE.SphereGeometry(0.06, 8, 6).translate(-0.05, 0.13, 0.05), '#ffd36a'));
  }
  return merge(parts);
}

function log() {
  const g = tube([[-2.1, 0, 0], [-0.6, 0.06, 0.05], [0.8, 0, -0.05], [2.1, 0.05, 0]], [0.46, 0.44, 0.42, 0.38], { sides: 12, gnarl: 0.06, seed: 9 });
  const caps = [-2.1, 2.1].map((x) => new THREE.CircleGeometry(x < 0 ? 0.45 : 0.37, 12).rotateY(x < 0 ? -Math.PI / 2 : Math.PI / 2).translate(x, x < 0 ? 0 : 0.05, 0));
  return merge([
    finish(g, (p, n) => C('#6b4a58').lerp(C('#a3714f'), 0.5 + n.y * 0.4).lerp(C('#86a84c'), smoothstep(0.35, 0.8, n.y + Math.sin(p.x * 3) * 0.2) * 0.85), 0, 6),
    ...caps.map((c) => finish(c, (p) => C('#e6bd8c').multiplyScalar(0.9 + 0.1 * Math.sin(Math.hypot(p.y, p.z) * 60)))),
  ]);
}

function blossomDots(seed, clusters) {
  const r = makeRng(seed);
  const parts = [];
  for (const [x, y, z, rad] of clusters) {
    for (let i = 0; i < 9; i++) {
      const a = r() * 6.283;
      const h = r() * 0.9;
      const s = Math.sqrt(1 - h * h);
      parts.push(finish(new THREE.SphereGeometry(0.05 + r() * 0.035, 5, 4).translate(x + Math.cos(a) * s * rad * 1.12, y + h * rad, z + Math.sin(a) * s * rad * 1.12), '#ffffff', 0.03));
    }
  }
  return soften(merge(parts), 0.6);
}

function litterLeaf() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.13, 0.02, 0, 0, 0.05, 0.07, 0.14, 0.03, 0, -0.13, 0.02, 0, 0.14, 0.03, 0, 0, 0.05, -0.07], 3));
  return soften(finish(g, '#ffffff'));
}

// ------------------------------------------------------------------- registry
const CHUNK = 48;
const types = {};
const bins = new Map();
export const colliders = [];

const define = (name, parts, range = 1e9) => (types[name] = { parts, range });
const m4 = new THREE.Matrix4();
const q4 = new THREE.Quaternion();
const e3 = new THREE.Euler();

function put(type, x, z, { y = groundAt(x, z), s = 1, sy = s, ry = rng() * 6.283, tx = 0, tz = 0, color = null } = {}) {
  const key = `${type}|${Math.floor(x / CHUNK)}|${Math.floor(z / CHUNK)}`;
  if (!bins.has(key)) bins.set(key, []);
  const m = m4.compose(new THREE.Vector3(x, y, z), q4.setFromEuler(e3.set(tx, ry, tz)), new THREE.Vector3(s, sy, s)).clone();
  bins.get(key).push({ m, color });
}

const PALETTES = {
  oak: ['#9cc750', '#8bbb52', '#b3d158', '#7fb25a', '#a5c94c'],
  deep: ['#6fa65a', '#7bb05c', '#639a60'],
  gold: ['#eec24f', '#f2cf62', '#e9ae4c'],
  coral: ['#f08e6c', '#f4a27c', '#ee7f72'],
  pink: ['#f6a6b4', '#f8b7b4'],
  fir: ['#5f9a68', '#6ba56a', '#568f70'],
  birch: ['#d8d25c', '#c3d160', '#ecca58'],
};
const tint = (hex) => C(hex).offsetHSL(rand(-0.012, 0.012), rand(-0.03, 0.03), rand(-0.02, 0.02));

// --------------------------------------------------------------------- bridge
export const BRIDGE = (() => {
  const from = new THREE.Vector2(24, -30.4);
  const dir = new THREE.Vector2(ISLAND.x - from.x, ISLAND.z - from.y).normalize();
  const p = from.clone();
  while (groundAt(p.x, p.y) > 0.75) p.addScaledVector(dir, 0.2);
  const start = p.clone().addScaledVector(dir, -0.5);
  do p.addScaledVector(dir, 0.2);
  while (groundAt(p.x, p.y) < 0.75);
  p.addScaledVector(dir, 0.5);
  return { x: start.x, z: start.y, dx: dir.x, dz: dir.y, len: p.distanceTo(start), half: 1.25, y0: groundAt(start.x, start.y), y1: groundAt(p.x, p.y) };
})();
const deckY = (u) => lerp(BRIDGE.y0, BRIDGE.y1, u) + 0.12 + Math.sin(Math.PI * u) * 1.35;

/** Walkable height. The bridge only counts when you are up on it, so you can float beneath. */
export function surfaceAt(x, z, y = 99) {
  const g = groundAt(x, z);
  const rx = x - BRIDGE.x;
  const rz = z - BRIDGE.z;
  const along = rx * BRIDGE.dx + rz * BRIDGE.dz;
  const side = Math.abs(-rx * BRIDGE.dz + rz * BRIDGE.dx);
  if (along > -0.4 && along < BRIDGE.len + 0.4 && side < BRIDGE.half) {
    const d = deckY(THREE.MathUtils.clamp(along / BRIDGE.len, 0, 1));
    if (d - y < 0.7) return Math.max(g, d);
  }
  return g;
}

function buildBridge(scene) {
  const parts = [];
  const r = makeRng(3);
  const L = BRIDGE.len;
  const n = Math.round(L / 0.5);
  const wood = (a = '#8a5a48', b = '#d09a68') => (p, m, q) => C(a).lerp(C(b), THREE.MathUtils.clamp(0.55 + m.y * 0.35 + (q() - 0.5) * 0.35, 0, 1));
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const slope = Math.atan2(deckY(u + 0.01) - deckY(u - 0.01), 0.02 * L);
    parts.push(finish(place(new THREE.BoxGeometry(L / n - 0.05, 0.14, BRIDGE.half * 2 + (r() - 0.5) * 0.2, 1, 1, 4), u * L, deckY(u) - 0.07, 0, 0, (r() - 0.5) * 0.05, slope), wood(), 0, i));
  }
  for (const side of [-1, 1]) {
    const z = side * (BRIDGE.half + 0.02);
    for (const [lift, rad] of [[1.0, 0.085], [0.55, 0.06], [-0.2, 0.15]]) {
      const pts = Array.from({ length: 9 }, (_, i) => [(i / 8) * L, deckY(i / 8) + lift, z]);
      parts.push(finish(tube(pts, [rad, rad], { sides: 7, gnarl: 0.05, seed: side + 5, rings: 20 }), wood(), 0, side + 9));
    }
    for (let i = 0; i <= 4; i++) {
      const u = i / 4;
      const end = i === 0 || i === 4;
      const h = end ? 1.32 : 1.12;
      parts.push(finish(tube([[u * L, deckY(u) - (end ? 1.4 : 0.4), z], [u * L, deckY(u) + h, z]], [end ? 0.17 : 0.11, end ? 0.15 : 0.1], { sides: 8, gnarl: 0.05, seed: i }), wood('#7d5148', '#c08a5e'), 0, i));
      if (end) parts.push(finish(new THREE.SphereGeometry(0.2, 10, 7).scale(1, 0.6, 1).translate(u * L, deckY(u) + h + 0.02, z), wood(), 0, i));
      if (end) colliders.push({ x: BRIDGE.x + BRIDGE.dx * u * L - BRIDGE.dz * z, z: BRIDGE.z + BRIDGE.dz * u * L + BRIDGE.dx * z, r: 0.1 });
    }
  }
  const mesh = new THREE.Mesh(merge(parts), solidMat);
  mesh.position.set(BRIDGE.x, 0, BRIDGE.z);
  mesh.rotation.y = -Math.atan2(BRIDGE.dz, BRIDGE.dx);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
}

export function createScatter(scene, floraSpots) {
  const defTree = (name, t) => define(name, [{ geo: t.wood, mat: barkMat, shadow: true, tint: false }, { geo: t.near, far: t.far, mat: leafMat, depth: leafDepth, shadow: true }]);
  [11, 23, 37].forEach((s, i) => defTree(`oak${i}`, tree('oak', s)));
  [14, 29].forEach((s, i) => defTree(`round${i}`, tree('round', s)));
  [41, 53].forEach((s, i) => defTree(`fir${i}`, tree('fir', s)));
  defTree('birch0', tree('birch', 61));
  defTree('giant', tree('giant', 5));
  const lump = [[0, 0.45, 0, 0.8], [0.75, 0.32, 0.25, 0.56], [-0.62, 0.3, 0.35, 0.52]];
  const bushLeaf = leafVolume(lump, { seed: 8, dab: 0.4, density: 34, sway: 0.03 });
  define('bush0', [{ geo: bushLeaf, mat: leafMat, depth: leafDepth, shadow: true }], 95);
  define('bush1', [{ geo: bushLeaf, mat: leafMat, depth: leafDepth, shadow: true }, { geo: blossomDots(4, lump), mat: worldMaterial({ paint: 0, soft: true, emissive: '#ff9d9d', emissiveIntensity: 0.12, color: '#ffc4c0' }), tint: false }], 95);
  define('fern', [{ geo: fern(), mat: plantMat, shadow: true }], 62);
  [1, 2, 3].forEach((s, i) => define(`rock${i}`, [{ geo: finish(boulder(s).scale(1.1, 0.78, 0.95), rockColor(0.9), 0, s), mat: rockMat, shadow: true }], 130));
  [7, 8].forEach((s, i) => define(`crag${i}`, [{ geo: finish(boulder(s).scale(1, 1.25, 0.85), rockColor(1), 0, s), mat: rockMat, shadow: true }]));
  define('log', [{ geo: log(), mat: rockMat, shadow: true }], 120);
  define('mushroom', [{ geo: mushroom(), mat: solidMat, shadow: true }], 55);
  define('reeds', [{ geo: reeds(), mat: plantMat }], 110);
  define('lily', [{ geo: lilypads(false), mat: worldMaterial({ side: THREE.DoubleSide, paint: 0.4, soft: true }) }], 110);
  define('lotus', [{ geo: lilypads(true), mat: worldMaterial({ side: THREE.DoubleSide, paint: 0.25, soft: true }) }], 110);
  define('litter', [{ geo: litterLeaf(), mat: worldMaterial({ side: THREE.DoubleSide, soft: true, paint: 0 }) }], 55);
  [flower('#fffaf0', '#ffc94f', 7), flower('#ff9fa8', '#ffe39a', 5, 1.25), flower('#b9b0ff', '#fff1b8', 6), flower('#ffd561', '#f0924f', 6), flower('#ff8c72', '#7a4a5a', 5, 1.2)].forEach((g, i) =>
    define(`flower${i}`, [{ geo: g, mat: plantMat }], 62),
  );

  const clearOf = (x, z, r) => floraSpots.every((f) => (f.x - x) ** 2 + (f.z - z) ** 2 > r * r);
  const giants = [
    { x: HILL.x, z: HILL.z, s: 1.4, color: '#f2906f' },
    { x: MEADOW.x, z: MEADOW.z - 2, s: 1, color: '#e6c451' },
  ];
  for (const g of giants) {
    put('giant', g.x, g.z, { y: groundAt(g.x, g.z) - 0.2, s: g.s, ry: 0.4, color: C(g.color) });
    colliders.push({ x: g.x, z: g.z, r: 1.95 * g.s });
    for (let i = 0; i < 260; i++) {
      const a = rng() * 6.283;
      const d = (2 + Math.sqrt(rng()) * 12) * g.s;
      const x = g.x + Math.cos(a) * d;
      const z = g.z + Math.sin(a) * d;
      put('litter', x, z, { y: groundAt(x, z) + grassAt(x, z) * 0.7, s: rand(0.9, 1.7), color: tint(g.s > 1 ? pick(PALETTES.coral) : pick(PALETTES.gold)) });
    }
  }
  const nearGiant = (x, z, m) => giants.some((g) => Math.hypot(x - g.x, z - g.z) < m * g.s);

  const plant = (type, pal, x, z, s, collide = true) => {
    put(type, x, z, { y: groundAt(x, z) - 0.12, s, sy: s * rand(0.94, 1.1), color: tint(pick(PALETTES[pal])) });
    const R = { o: 0.72, r: 0.36, f: 0.42, b: 0.26 }[type[0]];
    if (collide) colliders.push({ x, z, r: R * s });
  };

  // Old oaks frame the opening view like a stage curtain.
  const f = [Math.sin(START.heading), -Math.cos(START.heading)];
  const placed = [];
  for (const [a, b, s, t] of [[4.5, -7.6, 1.45, 0], [10.5, -10.5, 1.3, 1], [17, -13.5, 1.25, 2], [25, -17, 1.2, 0], [1.5, -14, 1.5, 2], [31, -23, 1.15, 1], [12, 15, 1.15, 1]]) {
    const x = START.x + f[0] * a - f[1] * b;
    const z = START.z + f[1] * a + f[0] * b;
    plant(`oak${t}`, 'oak', x, z, s);
    placed.push([x, z]);
  }
  plant('round1', 'pink', ISLAND.x + 2.6, ISLAND.z - 1.8, 1.05);

  // Groves with open glades between them, rather than an even sprinkle.
  const step = 6.4;
  for (let gx = -204; gx <= 204; gx += step) {
    for (let gz = -204; gz <= 204; gz += step) {
      const x = gx + rand(-0.42, 0.42) * step;
      const z = gz + rand(-0.42, 0.42) * step;
      const R = Math.hypot(x, z);
      if (R > 200 || inVista(x, z) || lakeDistance(x, z) < 9 || groundAt(x, z) < 1.1) continue;
      if (slopeAt(x, z) > 0.8 || nearGiant(x, z, 15)) continue;
      if (Math.abs(x - FALL.x) < 6 && z < -76 && z > -122) continue;
      if (pathDistanceFast(x, z) < 4.2 || !clearOf(x, z, 3) || placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 7)) continue;
      const m = meadowAmount(x, z);
      const onHill = 1 - smoothstep(18, 42, Math.hypot(x - HILL.x, z - HILL.z));
      const cliff = cliffAmount(x, z);
      const grove = noise(x * 0.021 + 60, z * 0.021) + 0.45 * noise(x * 0.055, z * 0.055 + 9);
      let odds = smoothstep(-0.42, 0.22, grove) * 0.84 + 0.05;
      odds = lerp(odds, 0.02, m) * (1 - onHill * 0.88) * (1 - cliff * 0.45);
      odds = Math.max(odds, smoothstep(148, 172, R) * 0.7);
      if (rng() > odds) continue;
      const zone = noise(x * 0.016 - 30, z * 0.016 + 12);
      const roll = rng();
      const col = R < 170;
      if (R > 172) plant(roll < 0.55 ? `round${i2()}` : `fir${i2()}`, roll < 0.55 ? 'deep' : 'fir', x, z, rand(1.5, 2.1), false);
      else if (zone > 0.36 ? roll < 0.6 : roll < 0.1) plant(`fir${i2()}`, 'fir', x, z, rand(0.95, 1.5), col);
      else if (zone < -0.4 ? roll > 0.45 : roll > 0.92) plant('birch0', 'birch', x, z, rand(1, 1.35), col);
      else if (roll < 0.38 || onHill > 0.2 || cliff > 0.4) {
        plant(`round${i2()}`, rng() < 0.16 ? pick(['pink', 'coral']) : 'oak', x, z, rand(1.05, 1.6), col);
      } else {
        const warm = rng();
        const pal = warm > 0.95 ? 'coral' : warm > 0.87 ? 'gold' : warm > 0.55 ? 'deep' : 'oak';
        plant(`oak${Math.floor(rng() * 3)}`, pal, x, z, rand(0.95, 1.4), col);
        if (warm > 0.87) {
          for (let i = 0; i < 18; i++) {
            const a = rng() * 6.283;
            const d = Math.sqrt(rng()) * 4.8;
            const lx = x + Math.cos(a) * d;
            const lz = z + Math.sin(a) * d;
            put('litter', lx, lz, { y: groundAt(lx, lz) + grassAt(lx, lz) * 0.7, s: rand(0.8, 1.5), color: tint(pick(PALETTES[pal])) });
          }
        }
      }
    }
  }

  // Cliff face: tall crags shoulder to shoulder, parted by the waterfall.
  for (let a = -Math.PI; a < 0; a += 0.035) {
    for (let k = 0; k < 3; k++) {
      const d = LAKE.r + 1 + k * 1.9 + rand(-0.8, 0.8);
      let x = LAKE.x + Math.cos(a) * d;
      let z = LAKE.z + Math.sin(a) * d;
      const push = lakeDistance(x, z) - (1.2 + k * 1.7);
      x -= Math.cos(a) * push;
      z -= Math.sin(a) * push;
      const c = cliffAmount(x, z);
      if (c < 0.03 || slopeAt(x, z) < 0.6 || rng() < 0.12) continue;
      if (Math.abs(x - FALL.x) < 3.7) continue;
      const s = rand(1.5, 2.7);
      put(`crag${i2()}`, x, z, { y: groundAt(x, z) - s * 0.15, s, sy: s * rand(0.95, 1.35), tx: rand(-0.14, 0.14), tz: rand(-0.14, 0.14) });
    }
  }
  // Greenery spills over the rim and roots in the ledges.
  for (let i = 0; i < 900; i++) {
    const a = -Math.PI * rng();
    const d = LAKE.r + rand(0, 13);
    const x = LAKE.x + Math.cos(a) * d;
    const z = LAKE.z + Math.sin(a) * d;
    const c = cliffAmount(x, z);
    if (c < 0.06 || Math.abs(x - FALL.x) < 4.6) continue;
    const steep = slopeAt(x, z);
    if (steep > 0.7 ? rng() > 0.4 : rng() > 0.3 || c < 0.5) continue;
    const bloom = rng() < 0.28;
    put(bloom ? 'bush1' : 'bush0', x, z, { y: groundAt(x, z) + (steep > 0.7 ? rand(0.3, 1.2) : -0.1), s: rand(1, 1.9), color: tint(pick(rng() < 0.6 ? PALETTES.oak : PALETTES.deep)) });
  }
  for (const [dx, dz, s] of [[-3.9, 0.5, 2.2], [3.9, 0.2, 2.4], [-3.6, 3, 1.7], [3.8, 3.3, 1.5], [-2.7, 5.6, 0.8], [2.4, 6.2, 0.9], [0.4, 6.6, 0.55]]) {
    const x = FALL.x + dx;
    const z = FALL.lipZ + dz;
    put('crag1', x, z, { y: Math.max(groundAt(x, z), -0.6) - s * 0.1, s, tx: rand(-0.1, 0.1) });
  }

  const sprinkle = (count, fn) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * 6.283;
      const d = Math.sqrt(rng()) * 168;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (slopeAt(x, z) > 0.85) continue;
      fn(x, z, lakeDistance(x, z), meadowAmount(x, z), pathDistanceFast(x, z), groundAt(x, z));
    }
  };
  sprinkle(1700, (x, z, lake, m, pd, y) => {
    if (lake < 7 || (m > 0.5 && rng() > 0.12) || pd < 3 || !clearOf(x, z, 1.9) || y < 1.1 || nearGiant(x, z, 4)) return;
    if (inVista(x, z) && rng() > 0.18) return;
    if (noise(x * 0.05 + 7, z * 0.05) < -0.15) return;
    const bloom = rng() < 0.3;
    put(bloom ? 'bush1' : 'bush0', x, z, { y: y - 0.1, s: rand(0.8, 1.6), color: tint(rng() < 0.08 ? pick(PALETTES.coral) : pick(rng() < 0.5 ? PALETTES.oak : PALETTES.deep)) });
  });
  sprinkle(2400, (x, z, lake, m, pd, y) => {
    if (lake < 8 || m > 0.3 || pd < 2.4 || !clearOf(x, z, 1.2) || y < 1.1 || (inVista(x, z) && rng() > 0.3)) return;
    put('fern', x, z, { s: rand(0.7, 1.35), color: tint(pick(PALETTES.oak)) });
  });
  sprinkle(420, (x, z, lake, m, pd, y) => {
    if (pd < 2.6 || !clearOf(x, z, 2) || y < -1.6 || (m > 0.4 && rng() > 0.3)) return;
    const s = rng() < 0.2 ? rand(1.2, 2.2) : rand(0.3, 0.75);
    put(`rock${Math.floor(rng() * 3)}`, x, z, { y: y + s * 0.16, s, tx: rand(-0.2, 0.2), tz: rand(-0.2, 0.2) });
    if (s > 0.6) colliders.push({ x, z, r: s * 0.95 });
  });
  sprinkle(110, (x, z, lake, m, pd, y) => {
    if (lake < 10 || pd < 4.5 || !clearOf(x, z, 4) || m > 0.7 || inVista(x, z) || slopeAt(x, z, 2) > 0.3) return;
    const ry = rng() * 6.283;
    put('log', x, z, { y: y + 0.28, ry, s: rand(0.8, 1.1) });
    for (const o of [-1.5, -0.75, 0, 0.75, 1.5]) colliders.push({ x: x + Math.cos(ry) * o, z: z - Math.sin(ry) * o, r: 0.5 });
  });
  sprinkle(360, (x, z, lake, m, pd, y) => {
    if (lake < 9 || m > 0.3 || pd < 1.8 || y < 1.1) return;
    for (let i = 0; i < 4; i++) {
      const lx = x + rand(-0.7, 0.7);
      const lz = z + rand(-0.7, 0.7);
      put('mushroom', lx, lz, { s: rand(1.1, 2), tx: rand(-0.15, 0.15), tz: rand(-0.15, 0.15) });
    }
  });
  // Flowers grow in drifts of a single colour, thickest in the meadow and by the lake.
  sprinkle(9500, (x, z, lake, m, pd, y) => {
    if (pd < 1.8 || y < 1) return;
    const drift = noise(x * 0.07 + 13, z * 0.07);
    const shore = smoothstep(22, 8, lake);
    if (rng() > Math.max(m > 0.3 ? 0.9 : 0, smoothstep(0.3, 0.75, drift) * 0.45, shore * smoothstep(-0.1, 0.5, drift) * 0.8)) return;
    const kind = Math.floor(((noise(x * 0.045 - 9, z * 0.045 + 4) + 1) / 2) * 5 + rand(-0.5, 0.5));
    for (let i = 0; i < 3; i++) {
      const lx = x + rand(-1, 1);
      const lz = z + rand(-1, 1);
      put(`flower${Math.min(4, Math.max(0, kind))}`, lx, lz, { s: rand(1.15, 1.9), tx: rand(-0.15, 0.15), tz: rand(-0.15, 0.15) });
    }
  });
  for (let i = 0; i < 1500; i++) {
    const a = rng() * 6.283;
    const d = rand(12, 46);
    const x = LAKE.x + Math.cos(a) * d;
    const z = LAKE.z + Math.sin(a) * d;
    const y = groundAt(x, z);
    const along = (x - BRIDGE.x) * BRIDGE.dx + (z - BRIDGE.z) * BRIDGE.dz;
    const side = Math.abs(-(x - BRIDGE.x) * BRIDGE.dz + (z - BRIDGE.z) * BRIDGE.dx);
    if ((along > -2 && along < BRIDGE.len + 2 && side < 2.6) || Math.hypot(x - FALL.x, z - FALL.footZ) < 9) continue;
    const clump = noise(x * 0.09, z * 0.09 + 31);
    if (y > -0.7 && y < 0.25 && clump > 0.08 && cliffAmount(x, z) < 0.05) put('reeds', x, z, { y: Math.max(y, -0.4), s: rand(0.8, 1.3) });
    else if (y < -0.6 && y > -3 && clump < -0.22) put(rng() < 0.4 ? 'lotus' : 'lily', x, z, { y: WATER_Y + 0.06, s: rand(0.9, 1.6) });
  }
  buildBridge(scene);

  // ---------------------------------------------------------- build instances
  const meshes = [];
  for (const [key, items] of bins) {
    const type = types[key.split('|')[0]];
    for (const part of type.parts) {
      const mesh = new THREE.InstancedMesh(part.geo, part.mat, items.length);
      items.forEach((it, i) => {
        mesh.setMatrixAt(i, it.m);
        if (it.color && part.tint !== false) mesh.setColorAt(i, it.color);
      });
      mesh.castShadow = !!part.shadow;
      mesh.receiveShadow = true;
      if (part.depth) mesh.customDepthMaterial = part.depth;
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      if (part.far || type.range < 1e6) meshes.push({ mesh, range: type.range, near: part.geo, far: part.far });
    }
  }
  bins.clear();

  // Spatial hash for collisions.
  const cell = 4;
  const hash = new Map();
  for (const c of colliders) {
    const k = `${Math.floor(c.x / cell)},${Math.floor(c.z / cell)}`;
    if (!hash.has(k)) hash.set(k, []);
    hash.get(k).push(c);
  }
  return {
    update(p) {
      for (const { mesh, range, near, far } of meshes) {
        const s = mesh.boundingSphere;
        const d = Math.hypot(s.center.x - p.x, s.center.z - p.z) - s.radius;
        mesh.visible = d < range;
        if (far) mesh.geometry = d > 34 ? far : near;
      }
    },
    /** The lake only needs the big shapes: swap to light versions while mirroring. */
    mirror(on) {
      for (const m of meshes) {
        if (on) {
          m.shown = m.mesh.visible;
          m.kept = m.mesh.geometry;
          if (m.far) m.mesh.geometry = m.far;
          else m.mesh.visible = false;
        } else {
          m.mesh.visible = m.shown;
          m.mesh.geometry = m.kept;
        }
      }
    },
    /** Push a circle out of nearby trunks and rocks. */
    resolve(p, r) {
      const cx = Math.floor(p.x / cell);
      const cz = Math.floor(p.z / cell);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const c of hash.get(`${cx + i},${cz + j}`) || []) {
            const dx = p.x - c.x;
            const dz = p.z - c.z;
            const d = Math.hypot(dx, dz) || 0.001;
            const min = r + c.r;
            if (d < min) {
              p.x = c.x + (dx / d) * min;
              p.z = c.z + (dz / d) * min;
            }
          }
        }
      }
    },
  };
  function i2() {
    return rng() < 0.5 ? 0 : 1;
  }
}
