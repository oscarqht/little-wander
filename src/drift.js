import * as THREE from 'three';
import { U, makeRng, worldMaterial } from './shared.js';
import { GROUND_GLSL, groundUniforms, LAKE, MEADOW, groundAt } from './terrain.js';

const rng = makeRng(4242);
const WRAP = /* glsl */ `
  vec2 wrapAround(vec2 p, vec2 c, float size) { return p + floor((c - p) / size + 0.5) * size; }
`;

// ---------------------------------------------------------------------- grass
const TILE = 8; // metres per grass tile
const REACH = 72; // how far blades are drawn before the ground colour takes over
const FULL = 12; // full density inside this distance from the camera
const TUFTS = 3700; // tufts of five blades per tile at full density
const THIN = 1.5; // falloff of density with distance
const LEVELS = [1, 0.62, 0.38, 0.22, 0.12, 0.066];

/** One tuft: five ribbon blades. Shape and bend are worked out in the shader. */
function tuftGeometry(rows, seed) {
  const r = makeRng(seed);
  const pos = [];
  const blade = [];
  const idx = [];
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + r() * 1.1;
    const d = 0.03 + r() * 0.13;
    const info = [Math.cos(a) * d, Math.sin(a) * d, a + (r() - 0.5) * 1.6, r()];
    const o = pos.length / 3;
    rows.forEach((t, k) => {
      const last = k === rows.length - 1;
      for (const side of last ? [0] : [-1, 1]) {
        pos.push(side, t, 0);
        blade.push(...info);
      }
      if (last) idx.push(o + k * 2 - 2, o + k * 2 - 1, o + k * 2);
      else if (k > 0) idx.push(o + k * 2 - 2, o + k * 2 - 1, o + k * 2, o + k * 2 - 1, o + k * 2 + 1, o + k * 2);
    });
  }
  return { pos, blade, idx };
}

/**
 * A continuous carpet of soft, arching grass over all dry land. Tiles follow the
 * camera; with distance blades grow fewer but wider, so cover never thins out.
 */
export function createGrass(scene) {
  const r = makeRng(8080);
  // Stratified placement avoids bald spots and clumps; shuffling lets any
  // prefix of the list still cover the tile evenly.
  const cells = Math.ceil(Math.sqrt(TUFTS));
  const spots = [];
  for (let i = 0; i < cells * cells; i++) spots.push([((i % cells) + r()) * (TILE / cells), (Math.floor(i / cells) + r()) * (TILE / cells)]);
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  const count = spots.length;
  const aOff = new THREE.InstancedBufferAttribute(new Float32Array(spots.flat()), 2);
  const aRnd = new THREE.InstancedBufferAttribute(new Float32Array(count * 4).map((_, i) => (i % 4 === 0 ? Math.floor(i / 4) / count : r())), 4);
  const fine = tuftGeometry([0, 0.36, 0.7, 1], 5);
  const coarse = tuftGeometry([0, 0.55, 1], 5);
  const levels = LEVELS.map((share, i) => {
    const src = i < 2 ? fine : coarse;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(src.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(src.pos.map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(src.blade, 4));
    g.setIndex(src.idx);
    g.setAttribute('aOff', aOff);
    g.setAttribute('aRnd', aRnd);
    g.instanceCount = Math.ceil(count * share);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(TILE / 2, 0.2, TILE / 2), TILE * 0.95);
    return g;
  });

  const uDensity = { value: 1 };
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, groundUniforms, { uDensity });
    sh.vertexShader =
      /* glsl */ `
      attribute vec2 aOff; attribute vec4 aRnd; attribute vec4 aBlade;
      uniform vec3 uPlayer; uniform float uTime; uniform float uWind; uniform float uDensity;
      varying vec3 vGrass; varying float vTip;
      ${GROUND_GLSL}` +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        float t = position.y;
        vec2 root = modelMatrix[3].xz + aOff + aBlade.xy;
        float ground = groundAt(root);
        vec4 gi = groundInfo(root);
        float dist = distance(root, cameraPosition.xz);

        // Fewer, wider blades further away. Blades shrink away rather than pop.
        float share = min(1.0, pow(${FULL.toFixed(1)} / max(dist, 0.1), ${THIN.toFixed(2)})) * uDensity;
        float keep = 1.0 - smoothstep(share * 0.82, share, aRnd.x);
        float widen = min(pow(share, -0.8), 5.0);

        float tall = gi.a * 0.43 * (0.72 + aRnd.y * 0.34 + aBlade.w * 0.3);
        tall *= smoothstep(0.05, 0.2, gi.a) * keep;
        tall *= 1.0 - smoothstep(${(REACH * 0.76).toFixed(1)}, ${(REACH * 0.97).toFixed(1)}, dist);
        tall *= smoothstep(0.5, 1.7, distance(vec3(root.x, ground + 0.3, root.y), cameraPosition));

        // Long, slow swells roll across the field; each blade adds a small sway of its own.
        vec2 windDir = vec2(0.87, 0.49);
        float along = dot(root, windDir);
        float across = dot(root, vec2(-0.49, 0.87));
        float swell = 0.5 + 0.5 * sin(along * 0.34 - uTime * 1.05 + 1.5 * sin(across * 0.16 + uTime * 0.17));
        float ripple = sin(along * 0.95 - uTime * 1.7 + across * 0.42);
        float own = sin(uTime * (1.1 + aRnd.w * 0.7) + aRnd.z * 6.2831 + aBlade.w * 5.0);
        float push = (0.14 + 0.62 * swell) * (0.35 + uWind * 0.75) + ripple * 0.07 + own * 0.09;

        float ang = aBlade.z + aRnd.z * 6.2831;
        vec2 face = vec2(cos(ang), sin(ang));
        vec2 bend = face * (0.34 + aBlade.w * 0.3) + windDir * push;

        // Part softly around the player.
        vec2 away = root - uPlayer.xz;
        float gap = length(away);
        float level = 1.0 - smoothstep(0.35, 1.1, abs(uPlayer.y - 0.7 - ground));
        float near = (1.0 - smoothstep(0.3, 1.25, gap)) * level;
        bend = mix(bend, away / max(gap, 0.05) * 1.25, near);
        float reachOut = length(bend);
        bend *= min(1.0, 1.15 / max(reachOut, 0.001));
        reachOut = min(reachOut, 1.15);

        // Arc: the tip travels sideways and dips, keeping the blade's length.
        float arc = t * t * (1.45 - 0.45 * t);
        vec3 transformed = vec3(root.x, ground - 0.02, root.y);
        transformed.xz += bend * arc * tall;
        transformed.y += tall * (t - 0.36 * reachOut * reachOut * arc);

        // Turn blades partly towards the viewer so the carpet looks full from any side.
        vec2 seen = normalize(vec2(viewMatrix[0][0], viewMatrix[2][0]) + 1e-4);
        vec2 flat2 = vec2(-face.y, face.x);
        flat2 *= dot(flat2, seen) < 0.0 ? -1.0 : 1.0;
        vec2 wide = normalize(mix(flat2, seen, 0.55));
        float taper = (0.75 + 0.9 * t) * (1.0 - t * t);
        transformed.xz += wide * position.x * taper * (0.028 + aBlade.w * 0.012) * widen * smoothstep(0.0, 0.12, tall);
        transformed -= modelMatrix[3].xyz; // three.js adds the tile position back

        vTip = t;
        float lit = mix(0.54, 1.3, smoothstep(0.0, 0.95, t));
        lit *= 0.93 + aRnd.w * 0.16;
        lit += (swell - 0.45) * 0.3 * t * (0.4 + uWind * 0.7);
        lit = mix(lit, 1.0, smoothstep(${(REACH * 0.45).toFixed(1)}, ${(REACH * 0.92).toFixed(1)}, dist));
        lit *= mix(1.0, 0.68, (1.0 - smoothstep(0.25, 1.15, gap)) * level);
        vGrass = gi.rgb * lit * mix(vec3(1.0), vec3(1.1, 1.05, 0.82), t * aBlade.w * 0.8);`,
      );
    sh.fragmentShader =
      'varying vec3 vGrass; varying float vTip;\n' +
      sh.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrass;')
        // every blade shares the ground's upward normal: no hard facets or glints
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
        .replace(
          '#include <opaque_fragment>',
          `float through = pow(max(dot(normalize(vFogRay), SUN_DIR), 0.0), 2.0);
           outgoingLight += vGrass * vec3(1.1, 1.0, 0.45) * through * vTip * vTip * 0.42;
           #include <opaque_fragment>`,
        );
  };

  const group = new THREE.Group();
  const side = Math.ceil(REACH / TILE) * 2 + 1;
  const tiles = Array.from({ length: side * side }, () => {
    const mesh = new THREE.Mesh(levels[0], mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return { mesh, x: 0, z: 0, dry: false };
  });
  scene.add(group);
  let cx = NaN;
  let cz = NaN;

  /** Lay tiles around the camera and pick how many blades each needs. */
  group.follow = (eye) => {
    const nx = Math.floor(eye.x / TILE);
    const nz = Math.floor(eye.z / TILE);
    if (nx !== cx || nz !== cz) {
      cx = nx;
      cz = nz;
      tiles.forEach((tile, i) => {
        tile.x = (nx + (i % side) - (side - 1) / 2) * TILE;
        tile.z = (nz + Math.floor(i / side) - (side - 1) / 2) * TILE;
        tile.dry = false;
        for (let k = 0; k < 25 && !tile.dry; k++) tile.dry = groundAt(tile.x + (k % 5) * (TILE / 4), tile.z + Math.floor(k / 5) * (TILE / 4)) > 0.45;
        tile.mesh.position.set(tile.x, groundAt(tile.x + TILE / 2, tile.z + TILE / 2), tile.z);
        tile.mesh.updateMatrix();
        tile.mesh.matrixWorldNeedsUpdate = true;
      });
    }
    for (const { mesh, x, z, dry } of tiles) {
      const dx = Math.max(x - eye.x, 0, eye.x - x - TILE);
      const dz = Math.max(z - eye.z, 0, eye.z - z - TILE);
      const d = Math.hypot(dx, dz);
      mesh.visible = dry && d < REACH;
      if (!mesh.visible) continue;
      const share = Math.min(1, (FULL / Math.max(d, 0.1)) ** THIN) * uDensity.value;
      let l = LEVELS.length - 1;
      while (l > 0 && LEVELS[l] < share) l--;
      mesh.geometry = levels[l];
    }
  };
  /** Thin the carpet on slower GPUs; remaining blades widen to compensate. */
  group.setDensity = (v) => (uDensity.value = Math.max(0.35, Math.min(1, v)));
  return group;
}

// ------------------------------------------------------------- falling leaves
export function createFallingLeaves(scene, count = 1000) {
  const SIZE = 50;
  const geo = new THREE.InstancedBufferGeometry();
  // a little folded leaf: two facets either side of the spine
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [-0.17, 0, 0, -0.02, 0.05, 0.1, 0.19, 0, 0, -0.17, 0, 0, 0.19, 0, 0, -0.02, 0.05, -0.1],
      3,
    ),
  );
  geo.computeVertexNormals();
  const off = new Float32Array(count * 2);
  const rnd = new Float32Array(count * 4);
  const col = new Float32Array(count * 3);
  const palette = ['#f3c25a', '#f29c6c', '#b9d25f', '#f7d778', '#9fc858', '#f4a98c'].map((c) => new THREE.Color(c));
  for (let i = 0; i < count; i++) {
    off.set([rng() * SIZE, rng() * SIZE], i * 2);
    rnd.set([rng(), rng(), rng(), rng()], i * 4);
    const c = palette[Math.floor(rng() * palette.length)];
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 2));
  geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 3));
  geo.instanceCount = count;
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, flatShading: true });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, groundUniforms);
    sh.vertexShader =
      `attribute vec2 aOff; attribute vec4 aRnd; attribute vec3 aCol; varying vec3 vLeaf;
       uniform vec3 uPlayer; uniform float uTime; ${GROUND_GLSL} ${WRAP}
       mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
       mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }` + "\n" +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        float H = 9.0 + aRnd.x * 5.0;              // release height
        float speed = 0.62 + aRnd.y * 0.45;         // m/s
        float cycle = H / speed + 7.0;              // fall, then rest a while
        float t = mod(uTime + aRnd.z * cycle * 3.0, cycle);
        float fallT = min(t, H / speed);
        float h = H - fallT * speed;
        vec2 xz = wrapAround(aOff, uPlayer.xz, ${SIZE.toFixed(1)});
        xz += vec2(0.62, 0.34) * fallT;
        xz += vec2(sin(fallT * 1.5 + aRnd.w * 6.28), cos(fallT * 1.15 + aRnd.x * 6.28)) * (0.35 + aRnd.y * 0.45);
        float settle = smoothstep(0.0, 0.9, h);
        float tumble = (fallT * (1.1 + aRnd.x) + sin(fallT * 1.9) * 0.9) * settle;
        mat3 R = rotY(aRnd.w * 6.28 + fallT * 0.7) * rotX(tumble * settle);
        float edge = 1.0 - smoothstep(18.0, 24.5, distance(xz, uPlayer.xz));
        float life = smoothstep(0.0, 1.2, t) * (1.0 - smoothstep(cycle - 1.4, cycle, t)) * edge;
        vec3 transformed = R * position * life * (1.0 + aRnd.y * 0.7);
        // come to rest on top of the grass, not underneath it
        transformed += vec3(xz.x, max(groundAt(xz), 0.02) + 0.05 + groundInfo(xz).a * 0.27 + h, xz.y);
        vLeaf = aCol;`,
      );
    sh.fragmentShader =
      'varying vec3 vLeaf;\n' +
      sh.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vLeaf;')
        .replace(
          '#include <opaque_fragment>',
          `outgoingLight += vLeaf * (0.12 + 0.7 * pow(max(dot(normalize(vFogRay), SUN_DIR), 0.0), 3.0));
           #include <opaque_fragment>`,
        );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// ------------------------------------------------------- pollen in the sunlight
export function createMotes(scene, count = 520) {
  const SIZE = 36;
  const geo = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3);
  const r = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    p.set([rng() * SIZE, 0.3 + rng() ** 1.4 * 6, rng() * SIZE], i * 3);
    r.set([rng(), rng(), rng()], i * 3);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  geo.setAttribute('aRnd', new THREE.BufferAttribute(r, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { ...groundUniforms, uTime: U.uTime, uPlayer: U.uPlayer, uScale: { value: 800 } },
    vertexShader: /* glsl */ `
      attribute vec3 aRnd; uniform float uTime; uniform vec3 uPlayer; uniform float uScale; varying float vA;
      ${GROUND_GLSL} ${WRAP}
      void main() {
        vec3 q = position;
        q.xz += vec2(uTime * 0.12, uTime * 0.07) + vec2(sin(uTime * 0.31 + aRnd.x * 40.0), cos(uTime * 0.27 + aRnd.y * 40.0)) * 0.9;
        q.xz = wrapAround(q.xz, uPlayer.xz, ${SIZE.toFixed(1)});
        q.y += max(groundAt(q.xz), 0.0) + sin(uTime * 0.4 + aRnd.z * 30.0) * 0.4;
        vec4 mv = viewMatrix * vec4(q, 1.0);
        float edge = 1.0 - smoothstep(11.0, 17.5, distance(q.xz, uPlayer.xz));
        vA = edge * (0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (0.6 + aRnd.x) + aRnd.y * 50.0), 2.0)) * smoothstep(1.0, 3.0, -mv.z);
        gl_PointSize = uScale * (0.028 + aRnd.z * 0.035) / max(-mv.z, 0.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(1.0, 0.86, 0.52) * pow(max(1.0 - d, 0.0), 2.0) * vA * 0.9, 1.0); }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}

// ----------------------------------------------------- butterflies and far birds
function wingGeometry(span, chord, body) {
  const g = new THREE.BufferGeometry();
  const p = [];
  for (const s of [1, -1]) {
    p.push(0, 0, chord, s * span, 0, chord * 0.55, 0, 0, -chord * 0.4);
    p.push(s * span, 0, chord * 0.55, s * span * 0.72, 0, -chord * 0.8, 0, 0, -chord * 0.4);
  }
  p.push(-body, 0, 0, 0, 0, chord * 1.5, body, 0, 0, -body, 0, 0, body, 0, 0, 0, 0, -chord * 1.3);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(p.length).fill(1), 3));
  g.computeVertexNormals();
  return g;
}

export function createCritters(scene) {
  const make = (geo, count, flap, amp) => {
    const mat = worldMaterial({ side: THREE.DoubleSide });
    const base = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh) => {
      base(sh);
      sh.vertexShader =
        'uniform float uTime;\n' +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float fl = sin(uTime * ${flap.toFixed(1)} + instanceMatrix[3].x * 0.4 + float(gl_InstanceID) * 2.1) * ${amp.toFixed(2)};
           transformed.y += abs(position.x) * sin(fl); transformed.x *= cos(fl);`,
        );
    };
    mat.customProgramCacheKey = () => `wing-${flap}`;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const flies = make(wingGeometry(0.2, 0.15, 0.015), 26, 13, 1.1);
  const birds = make(wingGeometry(1.0, 0.32, 0.09), 9, 5.5, 0.55);
  const cols = ['#ffb1c4', '#fff1b8', '#b5b0ff', '#ffc27a', '#aee7ee'].map((c) => new THREE.Color(c));
  const homes = [];
  for (let i = 0; i < flies.count; i++) {
    const a = rng() * 6.28;
    const inMeadow = i < 17;
    const d = Math.sqrt(rng()) * (inMeadow ? 30 : 60);
    homes.push({ x: (inMeadow ? MEADOW.x : 0) + Math.cos(a) * d, z: (inMeadow ? MEADOW.z : 6) + Math.sin(a) * d, p: rng() * 100, s: 0.8 + rng() * 0.5 });
    flies.setColorAt(i, cols[i % cols.length]);
  }
  for (let i = 0; i < birds.count; i++) birds.setColorAt(i, new THREE.Color('#5a6485'));
  const o = new THREE.Object3D();
  const next = new THREE.Vector3();
  const flyPos = (h, t, v) => {
    const s = t * 0.32 + h.p;
    const x = h.x + Math.sin(s) * 3.4 + Math.sin(s * 2.7) * 1.2;
    const z = h.z + Math.cos(s * 0.83) * 3.4 + Math.cos(s * 2.3) * 1.2;
    return v.set(x, Math.max(groundAt(x, z), 0) + 1.15 + Math.sin(s * 3.1) * 0.5 + Math.sin(s * 9) * 0.1, z);
  };
  return {
    update(t) {
      for (let i = 0; i < flies.count; i++) {
        flyPos(homes[i], t, o.position);
        o.lookAt(flyPos(homes[i], t + 0.12, next));
        o.scale.setScalar(homes[i].s);
        o.updateMatrix();
        flies.setMatrixAt(i, o.matrix);
      }
      flies.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < birds.count; i++) {
        const lane = i < 6 ? 0 : 1;
        const a = t * (lane ? 0.055 : 0.045) + lane * 2.4 - Math.abs((i % 6) - 2.5) * 0.03;
        const r = (lane ? 48 : 72) + ((i % 6) - 2.5) * 2.4;
        const at = (k, v) => v.set((lane ? LAKE.x : 0) + Math.cos(k) * r, 31 + lane * 4 + Math.sin(k * 3 + i) * 1.5, (lane ? LAKE.z : -30) + Math.sin(k) * r);
        at(a, o.position);
        o.lookAt(at(a + 0.02, next));
        o.scale.setScalar(0.95);
        o.updateMatrix();
        birds.setMatrixAt(i, o.matrix);
      }
      birds.instanceMatrix.needsUpdate = true;
    },
  };
}
