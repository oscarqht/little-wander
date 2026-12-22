import * as THREE from 'three';
import { makeRng, worldMaterial, damp, clamp } from './shared.js';
import { finish, merge, limb } from './geo.js';
import { pathPoints, groundAt, pathDistance, lakeDistance, slopeAt, MEADOW, ISLAND, START } from './terrain.js';

const rng = makeRng(314);

// D major pentatonic: any two plants ringing together stay consonant.
const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86];
const HUES = ['#8f8bff', '#7ea4ff', '#6fc6f5', '#74e0cf', '#a4e58e', '#ffe07a', '#ffc070', '#ff9f87', '#ff93b4', '#ef95e0', '#c79bff'];
const MELODIES = [[0, 2, 3, 4, 5], [5, 4, 3, 1, 0], [3, 5, 4, 6, 7], [7, 6, 5, 3, 4], [2, 4, 5, 7, 8], [8, 5, 6, 3, 5]];
export const REACH = 3.1;

// ---------------------------------------------------------------------- layout
/** Plants line the paths about one stride apart, so walking plays a phrase. */
export const floraSpots = (() => {
  const spots = [];
  // Bellflowers greet you beside the trail in the opening view.
  const f = [Math.sin(START.heading), -Math.cos(START.heading)];
  for (const [a, b, note] of [[-0.6, -3.1, 3], [1.3, -4.4, 5], [2.6, -2.7, 7], [6.4, 4.6, 4], [8.6, 5.9, 6]]) {
    spots.push({ x: START.x + f[0] * a - f[1] * b, z: START.z + f[1] * a + f[0] * b, note, kind: 0 });
  }
  for (const [dx, dz, note] of [[-3, 1.5, 4], [-0.5, 3.4, 6], [3.4, 2, 8]]) spots.push({ x: ISLAND.x + dx, z: ISLAND.z + dz, note, kind: 1 });
  let phrase = 0;
  for (const pts of pathPoints) {
    const step = pts[0].distanceTo(pts[1]);
    const every = Math.round(22 / step);
    for (let start = Math.round(9 / step); start + 10 < pts.length; start += every) {
      const side = rng() < 0.5 ? 1 : -1;
      const melody = MELODIES[phrase % MELODIES.length];
      const kind = [0, 1, 0, 2, 0, 3][phrase % 6];
      phrase++;
      melody.forEach((note, n) => {
        const i = start + Math.round((n * 2.5) / step);
        const p = pts[i];
        const q = pts[Math.min(i + 1, pts.length - 1)];
        if (!q || p === q) return;
        const tx = q.x - p.x;
        const tz = q.z - p.z;
        const l = Math.hypot(tx, tz);
        const d = 2.35 + rng() * 0.45;
        const x = p.x + (-tz / l) * d * side;
        const z = p.z + (tx / l) * d * side;
        if (groundAt(x, z) < 1 || pathDistance(x, z) < 1.7 || spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1.5)) return;
        if (lakeDistance(x, z) < 6 || slopeAt(x, z) > 0.7) return;
        spots.push({ x, z, note, kind });
      });
    }
  }
  // A slow scale curling around the old tree in the meadow.
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    spots.push({ x: MEADOW.x + Math.cos(a) * (6.6 + (i % 2) * 0.9), z: MEADOW.z - 2 + Math.sin(a) * (6.6 + (i % 2) * 0.9), note: i, kind: i % 4 });
  }
  return spots;
})();

// ------------------------------------------------------------------- sculpting
const GREEN = '#7dab48';
const swayUp = (v) => Math.max(v.y, 0) * 0.03;
const shade = (lo, hi, y0, y1) => (c, n, q) => {
  const v = lo + (hi - lo) * clamp((c.y - y0) / (y1 - y0), 0, 1);
  return new THREE.Color(v, v, v).multiplyScalar(0.94 + q() * 0.12);
};

function leafBlade(a, len, width, lift) {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0, 0, len * 0.5, lift, width, len, lift * 0.7, 0, 0, 0, 0, len, lift * 0.7, 0, len * 0.5, lift, -width],
      3,
    ),
  );
  return finish(g.rotateY(a), GREEN, swayUp, 7);
}
const leaves = (n, len, w, lift) => Array.from({ length: n }, (_, i) => leafBlade((i / n) * Math.PI * 2 + 0.3, len, w, lift));

function bellflower() {
  const stem = [];
  const bloom = [];
  const pts = [[0, 0, 0], [0.05, 0.6, 0], [0.2, 1.15, 0], [0.5, 1.5, 0], [0.86, 1.5, 0]];
  for (let i = 0; i < pts.length - 1; i++) stem.push(finish(limb(pts[i], pts[i + 1], 0.05 - i * 0.008, 0.045 - i * 0.008, 5), GREEN, swayUp));
  const profile = [[0.02, 0], [0.1, -0.025], [0.16, -0.09], [0.185, -0.18], [0.195, -0.27], [0.225, -0.35], [0.3, -0.42]].map(([x, y]) => new THREE.Vector2(x, y));
  [[0.86, 1.48, 1], [0.52, 1.46, 0.85], [0.24, 1.18, 0.68]].forEach(([x, y, s], i) => {
    const bell = new THREE.LatheGeometry(profile, 16).scale(s, s, s).translate(x + (i === 2 ? 0.12 : 0), y - 0.03, i === 1 ? 0.1 : 0);
    bloom.push(finish(bell, shade(1.05, 0.72, y - 0.45, y), swayUp, i));
    bloom.push(finish(new THREE.SphereGeometry(0.075 * s, 10, 7).translate(x + (i === 2 ? 0.12 : 0), y - 0.42 * s, i === 1 ? 0.1 : 0), '#ffffff', swayUp));
  });
  return { stem: merge([...stem, ...leaves(5, 0.62, 0.11, 0.24)]), bloom: merge(bloom), top: 1.3 };
}

function lotus() {
  const bloom = [];
  for (let ring = 0; ring < 2; ring++) {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = ((i + ring * 0.5) / n) * Math.PI * 2;
      const out = ring ? 0.2 : 0.42;
      const h = ring ? 0.52 : 0.4;
      const g = new THREE.BufferGeometry();
      const w = ring ? 0.12 : 0.17;
      g.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [0.03, 0, 0, out * 0.8, h * 0.45, w, out, h, 0, 0.03, 0, 0, out, h, 0, out * 0.8, h * 0.45, -w],
          3,
        ),
      );
      bloom.push(finish(g.rotateY(a).translate(0, 0.82, 0), shade(0.72, 1.08, 0.8, 1.3), swayUp, i));
    }
  }
  bloom.push(finish(new THREE.SphereGeometry(0.11, 12, 8).translate(0, 0.98, 0), '#fff7d6', swayUp));
  return { stem: merge([finish(limb([0, 0, 0], [0, 0.85, 0], 0.06, 0.045, 6), GREEN, swayUp), ...leaves(6, 0.7, 0.15, 0.22)]), bloom: merge(bloom), top: 1.05 };
}

function fiddlehead() {
  const pts = [];
  for (let i = 0; i <= 5; i++) pts.push([Math.sin(i * 0.25) * 0.12, i * 0.2, 0]);
  const cx = 0.36;
  const cy = 1.12;
  for (let i = 0; i <= 13; i++) {
    const a = Math.PI - i * 0.55;
    const r = 0.27 * (1 - i / 17);
    pts.push([cx + Math.cos(a) * r - 0.0, cy + Math.sin(a) * r, 0]);
  }
  const stem = [];
  for (let i = 0; i < pts.length - 1; i++) stem.push(finish(limb(pts[i], pts[i + 1], 0.06 - i * 0.002, 0.058 - i * 0.002, 5), GREEN, swayUp));
  const bloom = [finish(new THREE.SphereGeometry(0.15, 14, 10).translate(cx, cy, 0), '#ffffff', swayUp)];
  for (let i = 0; i < 7; i++) {
    const a = Math.PI - i * 0.62;
    bloom.push(finish(new THREE.SphereGeometry(0.05, 8, 6).translate(cx + Math.cos(a) * 0.38, cy + Math.sin(a) * 0.38, 0), '#ffffff', swayUp));
  }
  return { stem: merge([...stem, ...leaves(5, 0.5, 0.09, 0.2)]), bloom: merge(bloom), top: 1.12 };
}

function chimecaps() {
  const stem = [];
  const bloom = [];
  [[0, 0, 1.0, 0.36], [0.42, 0.18, 0.66, 0.25], [-0.32, 0.26, 0.5, 0.21], [0.08, -0.36, 0.38, 0.17]].forEach(([x, z, h, r], i) => {
    stem.push(finish(limb([x, 0, z], [x * 1.1, h, z * 1.1], r * 0.26, r * 0.18, 6), '#f3e6dc', swayUp));
    const cap = new THREE.SphereGeometry(r, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.95, 1).translate(x * 1.1, h - 0.03, z * 1.1);
    bloom.push(finish(cap, shade(0.7, 1.08, h, h + r), swayUp, i));
    bloom.push(finish(new THREE.CircleGeometry(r, 16).rotateX(Math.PI / 2).translate(x * 1.1, h - 0.03, z * 1.1), '#ffffff', swayUp, i));
  });
  return { stem: merge([...stem, ...leaves(4, 0.45, 0.1, 0.12)]), bloom: merge(bloom), top: 1.1 };
}

// ------------------------------------------------------------------- particles
function noteTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = g.strokeStyle = '#fff';
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath();
  g.ellipse(88, 48, 10, 7.5, -0.35, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(96, 46);
  g.lineTo(96, 12);
  g.quadraticCurveTo(100, 24, 111, 27);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  return t;
}

class Sparks {
  constructor(scene, max = 260) {
    this.max = max;
    this.i = 0;
    this.items = Array.from({ length: max }, () => ({ age: 9, life: 1, v: new THREE.Vector3(), seed: 0 }));
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.dat = new THREE.BufferAttribute(new Float32Array(max * 3), 3); // size, alpha, glyph
    g.setAttribute('position', this.pos);
    g.setAttribute('aCol', this.col);
    g.setAttribute('aDat', this.dat);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uMap: { value: noteTexture() }, uScale: { value: 800 } },
      vertexShader: `attribute vec3 aCol; attribute vec3 aDat; uniform float uScale; varying vec3 vC; varying vec2 vD;
        void main(){ vC = aCol; vD = aDat.yz; vec4 mv = viewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = uScale * aDat.x / max(-mv.z, 0.4); }`,
      fragmentShader: `uniform sampler2D uMap; varying vec3 vC; varying vec2 vD;
        void main(){ float a = texture2D(uMap, vec2((gl_PointCoord.x + vD.y) * 0.5, gl_PointCoord.y)).a * vD.x; gl_FragColor = vec4(vC * a * 1.7, 1.0); }`,
    });
    const pts = new THREE.Points(g, this.mat);
    pts.frustumCulled = false;
    scene.add(pts);
    this.points = pts;
  }
  emit(x, y, z, color, n) {
    for (let k = 0; k < n; k++) {
      const i = this.i;
      this.i = (this.i + 1) % this.max;
      const it = this.items[i];
      const a = Math.random() * 6.283;
      const glyph = k < Math.max(1, n * 0.2);
      it.age = 0;
      it.life = glyph ? 2.3 : 1.2 + Math.random() * 1.4;
      it.size = glyph ? 0.34 : 0.07 + Math.random() * 0.12;
      it.seed = Math.random() * 10;
      const s = glyph ? 0.16 : 0.25 + Math.random() * 0.5;
      it.v.set(Math.cos(a) * s, glyph ? 0.75 : 0.35 + Math.random() * 0.8, Math.sin(a) * s);
      this.pos.setXYZ(i, x + Math.cos(a) * 0.15, y, z + Math.sin(a) * 0.15);
      this.col.setXYZ(i, color.r, color.g, color.b);
      this.dat.setZ(i, glyph ? 1 : 0);
    }
    this.col.needsUpdate = true;
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      it.age += dt;
      const t = it.age / it.life;
      if (t >= 1) {
        this.dat.setXY(i, 0, 0);
        continue;
      }
      it.v.multiplyScalar(1 - dt * 0.9);
      this.pos.setXYZ(
        i,
        this.pos.getX(i) + (it.v.x + Math.sin(it.age * 3 + it.seed) * 0.16) * dt,
        this.pos.getY(i) + (it.v.y + 0.12) * dt,
        this.pos.getZ(i) + (it.v.z + Math.cos(it.age * 2.6 + it.seed) * 0.16) * dt,
      );
      this.dat.setXY(i, it.size * Math.min(1, t * 8), Math.min(1, t * 10) * (1 - t) ** 1.3);
    }
    this.pos.needsUpdate = this.dat.needsUpdate = true;
  }
}

// ----------------------------------------------------------------- behaviour
export function createFlora(scene) {
  const kinds = [bellflower(), lotus(), fiddlehead(), chimecaps()];
  const stemMat = worldMaterial({ sway: true, leaf: 0.3, paint: 0.3, side: THREE.DoubleSide });
  const sparks = new Sparks(scene);
  const plants = floraSpots.map((s, i) => {
    const kind = kinds[s.kind];
    // pitch sets the hue, all warmed as if lit by a small lamp inside
    const color = new THREE.Color(HUES[s.note]).lerp(new THREE.Color('#ffd98a'), 0.42);
    const mat = worldMaterial({ sway: true, leaf: 0.25, paint: 0.2, side: THREE.DoubleSide, color, emissive: color, emissiveIntensity: 0.25 });
    const group = new THREE.Group();
    const stem = new THREE.Mesh(kind.stem, stemMat);
    const bloom = new THREE.Mesh(kind.bloom, mat);
    stem.castShadow = bloom.castShadow = true;
    stem.receiveShadow = true;
    group.add(stem, bloom);
    const size = 0.95 + rng() * 0.3;
    group.position.set(s.x, groundAt(s.x, s.z) - 0.03, s.z);
    group.rotation.y = rng() * 6.283;
    group.scale.setScalar(size);
    scene.add(group);
    return { ...s, group, mat, color, size, top: kind.top * size, glow: 0, squash: 0, vel: 0, inside: false, next: 0, pulse: i * 1.3 };
  });
  const lights = [0, 1].map(() => {
    const l = new THREE.PointLight('#ffffff', 0, 7, 1.6);
    scene.add(l);
    return l;
  });
  let li = 0;

  return {
    plants,
    sparks,
    update(t, dt, player, onNote) {
      let nearest = null;
      let nd = 7;
      for (const p of plants) {
        const dx = p.x - player.x;
        const dz = p.z - player.z;
        const d = Math.hypot(dx, dz);
        p.group.visible = d < 78;
        if (!p.group.visible) continue;
        if (d < nd) {
          nd = d;
          nearest = p;
        }
        const wasInside = p.inside;
        p.inside = d < (p.inside ? REACH + 0.5 : REACH);
        // Sing on arrival, then hum again now and then while the player lingers.
        if (onNote && p.inside && t > p.next && (!wasInside || p.next > 0)) {
          const first = !wasInside;
          if (first || Math.random() < 0.6) {
            onNote(SCALE[p.note], p.kind, p, first ? 1 : 0.5);
            p.glow = first ? 1 : 0.65;
            p.vel += first ? 3.4 : 1.7;
            sparks.emit(p.x, p.group.position.y + p.top, p.z, p.color, first ? 14 : 5);
            const l = lights[li++ % 2];
            l.position.set(p.x, p.group.position.y + p.top + 0.25, p.z);
            l.color.copy(p.color);
            l.intensity = first ? 4 : 2;
          }
          p.next = t + (first ? 2.6 : 2.2) + Math.random() * 2.4;
        }
        if (!p.inside && wasInside) p.next = t + 0.5;
        p.glow *= Math.exp(-dt * 0.95);
        const reach = clamp(1 - (d - REACH) / 6, 0, 1);
        p.mat.emissiveIntensity = 0.42 + 0.06 * Math.sin(t * 1.4 + p.pulse) + reach * 0.16 + p.glow * 1.25;
        // damped spring
        p.vel += (-p.squash * 90 - p.vel * 5.5) * dt;
        p.squash += p.vel * dt;
        const s = clamp(p.squash, -0.35, 0.35);
        p.group.scale.set(p.size * (1 - s * 0.45), p.size * (1 + s), p.size * (1 - s * 0.45));
        const lean = p.inside ? 0.12 : 0;
        p.group.rotation.x += ((dz / (d || 1)) * -lean - p.group.rotation.x) * damp(3, dt);
        p.group.rotation.z += ((dx / (d || 1)) * lean - p.group.rotation.z) * damp(3, dt);
      }
      for (const l of lights) l.intensity *= Math.exp(-dt * 1.7);
      sparks.update(dt);
      return nearest;
    },
  };
}
