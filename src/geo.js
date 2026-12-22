import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './shared.js';

const tmp = new THREE.Vector3();
const nrm = new THREE.Vector3();

/** Push coincident vertices around together so facets stay closed. */
export function jitter(geo, amount, seed = 1) {
  const p = geo.attributes.position;
  const cache = new Map();
  const rng = makeRng(seed);
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let o = cache.get(key);
    if (!o) {
      o = [(rng() - 0.5) * 2 * amount, (rng() - 0.5) * 2 * amount, (rng() - 0.5) * 2 * amount];
      cache.set(key, o);
    }
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  return geo;
}

/**
 * Normalise any geometry to {position, normal, color, sway}.
 * Indexed geometry keeps smooth normals; loose triangles stay crisp.
 * color: hex | (point, normal, rng) => THREE.Color
 * sway: number | (vertex) => number
 */
export function finish(geo, color, sway = 0, seed = 3) {
  geo.computeVertexNormals();
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const col = new Float32Array(p.count * 3);
  const sw = new Float32Array(p.count);
  const rng = makeRng(seed);
  const fixed = typeof color === 'function' ? null : new THREE.Color(color);
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    tmp.fromBufferAttribute(p, i);
    nrm.fromBufferAttribute(n, i);
    // shared corners must agree on colour or smooth surfaces would sparkle
    const key = `${tmp.x.toFixed(3)},${tmp.y.toFixed(3)},${tmp.z.toFixed(3)}|${nrm.y.toFixed(1)}`;
    let c = seen.get(key);
    if (!c) {
      c = fixed ? fixed.clone().multiplyScalar(0.94 + rng() * 0.12) : color(tmp, nrm, rng).clone();
      seen.set(key, c);
    }
    col.set([c.r, c.g, c.b], i * 3);
    sw[i] = typeof sway === 'function' ? sway(tmp) : sway;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('sway', new THREE.BufferAttribute(sw, 1));
  return g;
}

/** Point normals mostly upwards so thin plants take the same light as the ground. */
export function soften(g, up = 0.8) {
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) {
    nrm.fromBufferAttribute(n, i).multiplyScalar(1 - up);
    nrm.y = Math.abs(nrm.y) + up;
    nrm.normalize();
    n.setXYZ(i, nrm.x, nrm.y, nrm.z);
  }
  return g;
}

export const merge = (list) => mergeGeometries(list, false);

export const place = (geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) => {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s),
  );
  return geo.applyMatrix4(m);
};

/** Tapered limb between two points. */
export function limb(a, b, r0, r1, sides = 6) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const d = vb.clone().sub(va);
  const g = new THREE.CylinderGeometry(r1, r0, d.length(), sides, 1, false);
  g.translate(0, d.length() / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(va.x, va.y, va.z);
  return g;
}

/** Smooth gnarled limb following a list of points, with one radius per point. */
export function tube(points, radii, { sides = 10, gnarl = 0.1, flare = 0, seed = 1, rings = 0 } = {}) {
  const r = makeRng(seed);
  const ph = [r() * 6, r() * 6, r() * 6];
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const n = rings || points.length * 3;
  const pos = [];
  const idx = [];
  const side = new THREE.Vector3();
  const other = new THREE.Vector3();
  const ref = new THREE.Vector3(0.31, 0.05, 0.95);
  for (let j = 0; j <= n; j++) {
    const t = j / n;
    const c = curve.getPoint(t);
    const d = curve.getTangent(t);
    side.crossVectors(d, ref).normalize();
    other.crossVectors(d, side).normalize();
    const f = t * (radii.length - 1);
    const k = Math.min(Math.floor(f), radii.length - 2);
    const rad = THREE.MathUtils.lerp(radii[k], radii[k + 1], f - k);
    const root = flare * Math.max(0, 1 - t * 4.2) ** 2;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const lump = 1 + gnarl * (Math.sin(a * 3 + ph[0] + t * 5) + 0.6 * Math.sin(a * 5 + ph[1] - t * 7) + 0.7 * Math.sin(t * 13 + a * 2 + ph[2])) + root * (1 + 0.85 * Math.sin(a * 5 + ph[1]));
      tmp.copy(c).addScaledVector(side, Math.cos(a) * rad * lump).addScaledVector(other, Math.sin(a) * rad * lump);
      pos.push(tmp.x, tmp.y, tmp.z);
      if (j < n) {
        const p = j * sides + i;
        const q = j * sides + ((i + 1) % sides);
        idx.push(p, q, p + sides, q, q + sides, p + sides);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** Weathered boulder: a soft lump with a few faces worn flat. */
export function boulder(seed, detail = 3) {
  const r = makeRng(seed);
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-3);
  const planes = Array.from({ length: 8 }, () => [new THREE.Vector3(r() - 0.5, r() - 0.35, r() - 0.5).normalize(), 0.62 + r() * 0.24]);
  const p = g.attributes.position;
  const ph = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) {
    tmp.fromBufferAttribute(p, i);
    tmp.multiplyScalar(1 + 0.12 * Math.sin(tmp.x * 3 + ph[0]) * Math.cos(tmp.z * 2.6 + ph[1]) + 0.07 * Math.sin(tmp.y * 5 + ph[2]));
    for (const [n, d] of planes) {
      const over = tmp.dot(n) - d;
      if (over > 0) tmp.addScaledVector(n, -over * 0.86);
    }
    p.setXYZ(i, tmp.x, tmp.y, tmp.z);
  }
  return g;
}
