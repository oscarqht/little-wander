import * as THREE from 'three';
import { smoothstep } from './shared.js';

// Every body is about 1.5 m tall, stands on y = 0 and shares the same thickness.
export const DEPTH = 0.31;

// ------------------------------------------------------------------ outlines
/** Convex hull of circles [x, y, r]: polygons with soft corners. */
function hull(...circles) {
  return Array.from({ length: 1440 }, (_, i) => {
    const a = (i / 1440) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const [x, y, r] = circles.reduce((m, o) => (o[0] * c + o[1] * s + o[2] > m[0] * c + m[1] * s + m[2] ? o : m));
    return [x + c * r, y + s * r];
  });
}
const polygon = (sides, size, r, turn = Math.PI / 2) =>
  hull(...Array.from({ length: sides }, (_, i) => [Math.cos(turn + (i / sides) * Math.PI * 2) * size, Math.sin(turn + (i / sides) * Math.PI * 2) * size, r]));
/** Closed curve pulled towards its control points, by repeated corner cutting. */
function curve(points) {
  for (let k = 0; k < 6; k++) {
    points = points.flatMap(([x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      return [[x * 0.75 + u * 0.25, y * 0.75 + v * 0.25], [x * 0.25 + u * 0.75, y * 0.25 + v * 0.75]];
    });
  }
  return points;
}
/** Circles melted together, traced outwards from [cx, cy]. */
function blobs(cx, cy, melt, circles) {
  return Array.from({ length: 720 }, (_, i) => {
    const a = (i / 720) * Math.PI * 2;
    let lo = 0;
    let hi = 2;
    for (let k = 0; k < 24; k++) {
      const m = (lo + hi) / 2;
      const x = cx + Math.cos(a) * m;
      const y = cy + Math.sin(a) * m;
      const inside = circles.reduce((sum, [u, v, r]) => sum + Math.exp((r - Math.hypot(x - u, y - v)) / melt), 0) > 1;
      if (inside) lo = m;
      else hi = m;
    }
    return [cx + Math.cos(a) * lo, cy + Math.sin(a) * lo];
  });
}
const ring = (n, fn) => Array.from({ length: n }, (_, i) => fn((i / n) * Math.PI * 2 + Math.PI / 2, i));

/** face: height of the face centre, and its scale. puff: how far the edge rounds in. */
export const SHAPES = [
  { id: 'triangle', name: 'Triangle', outline: () => hull([0.488, 0.328, 0.328], [0, 1.172, 0.328], [-0.488, 0.328, 0.328]) },
  { id: 'square', name: 'Square', face: [0.76, 1], outline: () => polygon(4, 0.6, 0.29, Math.PI / 4) },
  { id: 'rectangle', name: 'Rectangle', face: [1.02, 0.94], outline: () => hull([0.32, 0.3, 0.29], [0.32, 1.36, 0.29], [-0.32, 1.36, 0.29], [-0.32, 0.3, 0.29]) },
  { id: 'circle', name: 'Circle', face: [0.8, 1], outline: () => hull([0, 0, 0.77]) },
  { id: 'oval', name: 'Oval', face: [0.67, 1], outline: () => ring(720, (a) => [Math.cos(a) * 0.92, Math.sin(a) * 0.64]) },
  { id: 'diamond', name: 'Diamond', face: [0.86, 0.95], outline: () => hull([0.6, 0, 0.26], [0, 0.62, 0.26], [-0.6, 0, 0.26], [0, -0.62, 0.26]) },
  { id: 'pentagon', name: 'Pentagon', face: [0.76, 1], outline: () => polygon(5, 0.58, 0.28) },
  { id: 'hexagon', name: 'Hexagon', face: [0.76, 1], outline: () => polygon(6, 0.56, 0.28, 0) },
  { id: 'star', name: 'Star', face: [0.82, 0.9], puff: 0.3, outline: () => curve(ring(10, (a, i) => [Math.cos(a) * (i % 2 ? 0.54 : 1.1), Math.sin(a) * (i % 2 ? 0.54 : 1.1)])) },
  { id: 'heart', name: 'Heart', face: [0.88, 0.95], outline: () => curve([[0, 0], [0.64, 0.5], [1, 1.04], [0.86, 1.64], [0.34, 1.68], [0, 1.26], [-0.34, 1.68], [-0.86, 1.64], [-1, 1.04], [-0.64, 0.5]]) },
  { id: 'flower', name: 'Flower', face: [0.8, 0.95], puff: 0.3, outline: () => blobs(0, 0, 0.05, [[0, 0, 0.45], ...ring(6, (a) => [Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.27])]) },
  { id: 'droplet', name: 'Droplet', face: [0.66, 0.96], outline: () => hull([0, 0, 0.66], [0, 0.98, 0.09]) },
  { id: 'cloud', name: 'Cloud', face: [0.66, 1], outline: () => blobs(0, 0.6, 0.05, [[-0.52, 0.36, 0.34], [0.54, 0.34, 0.32], [0, 0.42, 0.4], [-0.2, 0.9, 0.38], [0.3, 0.8, 0.34]]) },
];

// Chosen to sit well among the greens, and light enough for the dark smile.
export const COLORS = [
  { id: 'violet', name: 'Violet', hex: '#9180e6' },
  { id: 'lilac', name: 'Lilac', hex: '#c084e0' },
  { id: 'rose', name: 'Rose', hex: '#e573a4' },
  { id: 'coral', name: 'Coral', hex: '#ea5f55' },
  { id: 'apricot', name: 'Apricot', hex: '#e8762f' },
  { id: 'honey', name: 'Honey', hex: '#d2b43a' },
  { id: 'moss', name: 'Moss', hex: '#7fb04d' },
  { id: 'mint', name: 'Mint', hex: '#4bb896' },
  { id: 'sky', name: 'Sky', hex: '#4f9fe0' },
  { id: 'cocoa', name: 'Cocoa', hex: '#8c6350' },
];
export const shapeOf = (id) => SHAPES.find((s) => s.id === id);
export const colorOf = (id) => COLORS.find((c) => c.id === id);

const outlines = new Map();
/** Evenly spaced, counter-clockwise points with the lowest one on the ground. */
export function outlineOf(id) {
  if (outlines.has(id)) return outlines.get(id);
  const raw = shapeOf(id).outline();
  const base = Math.min(...raw.map((p) => p[1]));
  const sides = raw.map(([x, y], i) => {
    const [u, v] = raw[(i + 1) % raw.length];
    return Math.hypot(u - x, v - y);
  });
  const step = sides.reduce((a, b) => a + b) / 216;
  const points = [];
  let along = 0;
  raw.forEach(([x, y], i) => {
    const [u, v] = raw[(i + 1) % raw.length];
    for (; along < sides[i] && points.length < 216; along += step) {
      const t = along / sides[i];
      points.push([x + (u - x) * t, y + (v - y) * t - base]);
    }
    along -= sides[i];
  });
  outlines.set(id, points);
  return points;
}

// ---------------------------------------------------------------------- body
/**
 * Distance to the outline, smoothed so that narrow parts puff up without a
 * crease (an L6 distance field; the exact distance takes over at the very edge).
 */
function insetAt(x, y, outline) {
  let sum = 0;
  let near = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i];
    const q = outline[(i + 1) % outline.length];
    const ax = p[0] - x;
    const ay = p[1] - y;
    const bx = q[0] - x;
    const by = q[1] - y;
    const ex = bx - ax;
    const ey = by - ay;
    const t = Math.min(1, Math.max(0, -(ax * ex + ay * ey) / (ex * ex + ey * ey)));
    near = Math.min(near, Math.hypot(ax + ex * t, ay + ey * t));
    const m = ((ax + bx) ** 2 + (ay + by) ** 2) / 4;
    sum += Math.atan2(ax * by - ay * bx, ax * bx + ay * by) / m ** 3;
  }
  const w = smoothstep(0.03, 0.1, near);
  return w ? near + (((16 / (5 * Math.PI)) * sum) ** (-1 / 6) - near) * w : near;
}

/** Any outline inflated into the same soft pillow as the original triangle. */
export function pillowGeometry(id) {
  const { puff = 0.33 } = shapeOf(id);
  const outline = outlineOf(id);
  const n = outline.length;
  const rows = 22;
  const cy = (Math.min(...outline.map((p) => p[1])) + Math.max(...outline.map((p) => p[1]))) / 2;
  const height = (x, y) => {
    const t = Math.max(0, 1 - insetAt(x, y, outline) / puff);
    return DEPTH * Math.sqrt(1 - t * t);
  };
  const front = [];
  for (let j = 1; j < rows; j++) {
    const s = Math.sin((j / rows) * (Math.PI / 2));
    for (const [x, y] of outline) front.push([x * s, cy + (y - cy) * s, 0]);
  }
  for (const p of front) p[2] = height(p[0], p[1]);
  const peak = height(0, cy);
  const pos = [0, cy, peak, ...front.flat(), ...outline.flatMap(([x, y]) => [x, y, 0])];
  for (let j = rows - 2; j >= 0; j--) for (const [x, y, z] of front.slice(j * n, (j + 1) * n)) pos.push(x, y, -z);
  pos.push(0, cy, -peak);
  const last = pos.length / 3 - 1;
  const idx = [];
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    idx.push(0, 1 + i, 1 + k, last, last - n + k, last - n + i);
    for (let a = 1; a + 2 * n <= last; a += n) idx.push(a + i, a + n + i, a + n + k, a + i, a + n + k, a + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------- storage
const KEY = 'little-wander:character';
const DEFAULT = { shape: 'triangle', color: 'violet' };

export function loadLook() {
  try {
    const { shape, color } = JSON.parse(localStorage.getItem(KEY));
    if (shapeOf(shape) && colorOf(color)) return { shape, color };
  } catch {
    /* nothing saved, damaged, or storage is blocked */
  }
  return { ...DEFAULT };
}
export function saveLook({ shape, color }) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ shape, color }));
  } catch {
    /* the choice still lasts for this visit */
  }
}
