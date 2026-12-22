import * as THREE from 'three';
import { makeRng } from './shared.js';

const canvas = (w, h = w) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true });
};

function toTexture(size, pixel, { repeat = false } = {}) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set(pixel(i), i * 4);
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
const gray = (v) => `rgb(${v | 0},${v | 0},${v | 0})`;

/** Tileable field of overlapping brush strokes. R and G are two independent layers. */
export function brushTexture(size = 512) {
  const layers = [21, 57].map((seed) => {
    const g = canvas(size);
    const r = makeRng(seed);
    g.fillStyle = gray(128);
    g.fillRect(0, 0, size, size);
    g.lineCap = 'round';
    for (let i = 0; i < 2600; i++) {
      const big = i < 700;
      const x = r() * size;
      const y = r() * size;
      const a = (r() - 0.5) * 1.1;
      const l = (big ? 60 : 26) * (0.6 + r());
      const w = (big ? 20 : 8) * (0.6 + r() * 0.8);
      const v = 128 + (r() - 0.5) * 190;
      g.globalAlpha = 0.28 + r() * 0.3;
      g.strokeStyle = gray(v);
      g.lineWidth = w;
      const bend = (r() - 0.5) * l * 0.5;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (x + ox < -90 || x + ox > size + 90 || y + oy < -90 || y + oy > size + 90) continue;
          g.beginPath();
          g.moveTo(x + ox - Math.cos(a) * l * 0.5, y + oy - Math.sin(a) * l * 0.5);
          g.quadraticCurveTo(x + ox - Math.sin(a) * bend, y + oy + Math.cos(a) * bend, x + ox + Math.cos(a) * l * 0.5, y + oy + Math.sin(a) * l * 0.5);
          g.stroke();
        }
      }
    }
    return g.getImageData(0, 0, size, size).data;
  });
  return toTexture(size, (i) => [layers[0][i * 4], layers[1][i * 4], 128, 255], { repeat: true });
}

/** A dab of painted leaves. R = light and dark within the clump, A = silhouette. */
export function leafTexture(size = 256) {
  const lum = canvas(size);
  const mask = canvas(size);
  const r = makeRng(91);
  const mid = size / 2;
  lum.fillStyle = gray(120);
  lum.fillRect(0, 0, size, size);
  mask.fillStyle = '#000';
  mask.fillRect(0, 0, size, size);
  mask.fillStyle = '#fff';
  mask.beginPath();
  mask.arc(mid, mid, size * 0.27, 0, 7);
  mask.fill();
  const n = 74;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const a = i * 2.39996 + r() * 0.5;
    const d = Math.sqrt(1 - t) * size * 0.35; // outer leaves first, inner ones overlap them
    const x = mid + Math.cos(a) * d;
    const y = mid + Math.sin(a) * d;
    const turn = a + (r() - 0.5) * 1.5;
    const l = size * (0.13 + r() * 0.07);
    const w = l * (0.42 + r() * 0.16);
    const shape = (g) => {
      g.save();
      g.translate(x, y);
      g.rotate(turn);
      g.beginPath();
      g.moveTo(-l * 0.6, 0);
      g.quadraticCurveTo(-l * 0.1, -w, l * 0.8, 0);
      g.quadraticCurveTo(-l * 0.1, w, -l * 0.6, 0);
      g.fill();
      g.restore();
    };
    shape(mask);
    lum.fillStyle = gray(105 + r() * 105 + t * 40);
    shape(lum);
  }
  const L = lum.getImageData(0, 0, size, size).data;
  const M = mask.getImageData(0, 0, size, size).data;
  return toTexture(size, (i) => [L[i * 4], L[i * 4], L[i * 4], M[i * 4]]);
}

/** Lumpy, brush-edged cloud puff. */
export function puffTexture(size = 256) {
  const lum = canvas(size);
  const mask = canvas(size);
  const r = makeRng(12);
  const mid = size / 2;
  lum.fillStyle = gray(150);
  lum.fillRect(0, 0, size, size);
  mask.fillStyle = '#000';
  mask.fillRect(0, 0, size, size);
  mask.fillStyle = '#fff';
  mask.beginPath();
  mask.arc(mid, mid, size * 0.33, 0, 7);
  mask.fill();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 6.283 + r() * 0.2;
    const rad = size * (0.07 + r() * 0.065);
    const d = size * 0.33 + r() * size * 0.03;
    mask.beginPath();
    mask.arc(mid + Math.cos(a) * d, mid + Math.sin(a) * d, rad, 0, 7);
    mask.fill();
  }
  for (let i = 0; i < 90; i++) {
    const a = r() * 6.283;
    const d = r() * size * 0.42;
    lum.globalAlpha = 0.22;
    lum.fillStyle = gray(70 + r() * 185);
    lum.beginPath();
    lum.ellipse(mid + Math.cos(a) * d, mid + Math.sin(a) * d, size * (0.05 + r() * 0.1), size * (0.03 + r() * 0.05), r() * 3, 0, 7);
    lum.fill();
  }
  const L = lum.getImageData(0, 0, size, size).data;
  const M = mask.getImageData(0, 0, size, size).data;
  return toTexture(size, (i) => [L[i * 4], L[i * 4], L[i * 4], M[i * 4]]);
}
