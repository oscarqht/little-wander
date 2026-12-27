import * as THREE from 'three';
import { clamp, damp, wrapAngle, lerp, U } from './shared.js';
import { WATER_Y, WORLD_RADIUS, START, groundAt } from './terrain.js';
import { surfaceAt } from './scatter.js';
import { DEPTH, pillowGeometry, shapeOf, colorOf } from './character.js';

// The character is traced from the reference art: pixel coordinates in, metres out.
const S = 1.5 / 1033;
const px = (x) => (x - 626) * S;
const py = (y) => (1143 - y) * S;
const CORNERS = [[962, 917], [626, 336], [290, 917]].map(([x, y]) => [px(x), py(y)]);
const R = 226 * S;
const FACE_Y = 0.83;

/** Rounded triangle inflated into a soft pillow with flat front and back. */
function bodyGeometry() {
  const arc = 12;
  const rows = 16;
  const outline = [];
  CORNERS.forEach(([x, y], c) => {
    for (let i = 0; i <= arc; i++) {
      const a = -Math.PI / 2 + (c * 2 * Math.PI) / 3 + (i / arc) * ((2 * Math.PI) / 3);
      outline.push([x, y, Math.cos(a), Math.sin(a)]);
    }
  });
  const n = outline.length;
  const pos = [];
  const nor = [];
  const idx = [];
  const v = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) {
    const p = -Math.PI / 2 + (j / rows) * Math.PI;
    const c = Math.cos(p);
    const s = Math.sin(p);
    for (const [x, y, dx, dy] of outline) {
      pos.push(x + dx * R * c, y + dy * R * c, DEPTH * s);
      v.set((dx * c) / R, (dy * c) / R, s / DEPTH).normalize();
      nor.push(v.x, v.y, v.z);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const b = j * n + ((i + 1) % n);
      idx.push(a, b, b + n, a, b + n, a + n);
    }
  }
  const last = rows * n;
  const k = arc + 1;
  idx.push(last, last + k, last + 2 * k, 0, 2 * k, k);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function soft(color, { glow = 0.1, rim = 0 } = {}) {
  const m = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow });
  if (rim) {
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying float vH;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y;');
      sh.fragmentShader =
        'varying float vH;\n' +
        sh.fragmentShader.replace(
          '#include <opaque_fragment>',
          `float fr = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.4);
           vec3 sunV = normalize((viewMatrix * vec4(SUN_DIR, 0.0)).xyz);
           outgoingLight *= mix(0.86, 1.08, smoothstep(0.0, 1.3, vH));
           outgoingLight += vec3(1.0, 0.82, 0.78) * fr * (0.12 + 0.75 * max(dot(normal, sunV) * 0.6 + 0.4, 0.0)) * ${rim.toFixed(2)};
           #include <opaque_fragment>`,
        );
    };
    m.customProgramCacheKey = () => 'soft-rim';
  }
  return m;
}

export function createPlayer(scene, look) {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  root.add(pivot);
  const bodies = { triangle: bodyGeometry() };
  const body = new THREE.Mesh(bodies.triangle, soft(colorOf('violet').hex, { glow: 0.16, rim: 0.75 }));
  body.castShadow = true;
  body.receiveShadow = true;
  pivot.add(body);

  const face = new THREE.Group();
  face.position.z = DEPTH;
  pivot.add(face);
  const white = soft('#ffffff', { glow: 0.8 });
  const black = new THREE.MeshBasicMaterial({ color: '#0b0910' });
  const shine = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 1.25, 1.25) });
  const disc = (x, y, r, z, flat, mat, parent) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r * S, 32, 16), mat);
    m.scale.z = flat;
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const eyes = [
    { c: [467, 544], pupil: [489, 544], glint: [535, 513] },
    { c: [781, 546], pupil: [758, 545], glint: [799, 513] },
  ].map((e) => {
    const g = new THREE.Group();
    g.position.set(px(e.c[0]), py(e.c[1]), 0);
    face.add(g);
    const rel = (p) => [(p[0] - e.c[0]) * S, -(p[1] - e.c[1]) * S];
    disc(0, 0, 135, 0, 0.12, white, g);
    const pupil = new THREE.Group();
    g.add(pupil);
    disc(...rel(e.pupil), 101, 0.02, 0.12, black, pupil);
    disc(...rel(e.glint), 19, 0.034, 0.3, shine, pupil);
    return { g, pupil };
  });
  {
    const c = [px(623), py(647)];
    const rad = 87.6 * S;
    const a0 = 3.82;
    const a1 = 5.605;
    const pts = Array.from({ length: 15 }, (_, i) => {
      const a = lerp(a0, a1, i / 14);
      return new THREE.Vector3(c[0] + Math.cos(a) * rad, c[1] + Math.sin(a) * rad, 0);
    });
    const smile = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 20 * S, 10), black);
    smile.scale.z = 0.35;
    smile.position.z = 0.006;
    face.add(smile);
    for (const p of [pts[0], pts[14]]) disc(p.x, p.y, 20, 0.006, 0.35, black, face);
  }

  // Soft contact shadow keeps the feet planted in shade.
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 1.7).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      uniforms: { uA: { value: 0.5 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform float uA; void main(){ float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.03, 0.05, 0.14, uA * pow(max(1.0 - d, 0.0), 1.4)); }',
    }),
  );
  scene.add(root, contact);

  const pos = new THREE.Vector3(START.x, 0, START.z);
  pos.y = surfaceAt(pos.x, pos.z);
  const vel = new THREE.Vector2();
  const nA = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const tiltQ = new THREE.Quaternion();
  const yawQ = new THREE.Quaternion();
  let yaw = -START.heading;
  let vy = 0;
  let air = false;
  let phase = 0;
  let gait = 0;
  let idle = 0;
  let blink = 2;
  let land = 0;
  let wake = 0;
  let float = 0;
  const gaze = new THREE.Vector2();

  const setLook = ({ shape, color }) => {
    body.geometry = bodies[shape] ??= pillowGeometry(shape);
    body.material.color.set(colorOf(color).hex);
    body.material.emissive.set(colorOf(color).hex);
    // The face is drawn for the triangle; other shapes move and scale it to fit.
    const [y, size] = shapeOf(shape).face ?? [FACE_Y, 1];
    face.position.y = y - FACE_Y * size;
    face.scale.set(size, size, 1);
  };
  setLook(look);

  const api = {
    root,
    pos,
    body,
    speed: 0,
    /** Purely cosmetic: movement and collision never depend on it. */
    setLook(next) {
      setLook(next);
      land = -0.12; // a small squash to greet the new look
    },
    get yaw() {
      return yaw;
    },
    get inWater() {
      return float > 0.5;
    },
    teleport(x, z, y = yaw) {
      pos.set(x, surfaceAt(x, z), z);
      vel.set(0, 0);
      yaw = y;
    },
    /**
     * move: desired direction in world space (length 0..1)
     * events: { step(strength, inWater), ripple(x, z, s), land() }
     */
    update(dt, t, { move, run, jump, camYaw, attention, title }, resolve, events) {
      const swim = float > 0.5;
      const top = swim ? 2.6 : run ? 7.2 : 4.1;
      const k = damp(move.lengthSq() > 0.001 ? 5.5 : 7, dt);
      vel.x += (move.x * top - vel.x) * k;
      vel.y += (move.y * top - vel.y) * k;
      const speed = vel.length();
      api.speed = speed;

      const prev = { x: pos.x, z: pos.z };
      pos.x += vel.x * dt;
      pos.z += vel.y * dt;
      resolve(pos, 0.55);
      // Cliffs are for looking at: slide along anything too steep to stroll up.
      const dist = Math.hypot(pos.x - prev.x, pos.z - prev.z);
      if (dist > 1e-5 && groundAt(pos.x, pos.z) > pos.y + dist * 1.15 + 0.02 && surfaceAt(pos.x, pos.z, pos.y) <= groundAt(pos.x, pos.z)) {
        const gx = groundAt(prev.x + 0.6, prev.z) - groundAt(prev.x - 0.6, prev.z);
        const gz = groundAt(prev.x, prev.z + 0.6) - groundAt(prev.x, prev.z - 0.6);
        const gl = Math.hypot(gx, gz) || 1;
        const upHill = Math.max(0, ((pos.x - prev.x) * gx + (pos.z - prev.z) * gz) / gl);
        pos.x -= (gx / gl) * upHill;
        pos.z -= (gz / gl) * upHill;
        if (groundAt(pos.x, pos.z) > pos.y + dist * 1.15 + 0.02) {
          pos.x = prev.x;
          pos.z = prev.z;
        }
      }
      const rad = Math.hypot(pos.x, pos.z);
      if (rad > WORLD_RADIUS) {
        pos.x *= WORLD_RADIUS / rad;
        pos.z *= WORLD_RADIUS / rad;
      }

      const ground = surfaceAt(pos.x, pos.z, pos.y);
      const surface = WATER_Y - 0.44 + Math.sin(t * 1.6) * 0.045;
      const target = Math.max(ground, surface);
      const wasSwim = swim;
      float += ((ground < surface - 0.02 ? 1 : 0) - float) * damp(9, dt);
      if (jump && !air && !swim) {
        vy = 5.4;
        air = true;
        land = 0.16;
      }
      if (air) {
        vy -= 13.5 * dt;
        pos.y += vy * dt;
        if (pos.y <= target && vy < 0) {
          pos.y = target;
          air = false;
          land = -0.24;
          events.step(1.5, ground < surface);
          if (ground < surface) events.ripple(pos.x, pos.z, 1.3);
        }
      } else {
        pos.y += (target - pos.y) * damp(16, dt);
        if (target - pos.y > 0.7) pos.y = target - 0.7;
      }
      if (!wasSwim && float > 0.5) {
        events.ripple(pos.x, pos.z, 1.2);
        events.step(1.2, true);
      }

      // Facing: follow travel; after a quiet moment, peek back at the camera.
      const moving = speed > 0.35;
      idle = moving || air ? 0 : idle + dt;
      let want = yaw;
      let turn = 9;
      if (moving) want = Math.atan2(vel.x, vel.y);
      else if (title || idle > 3.5) {
        want = camYaw + (title ? 0.12 : Math.sin(t * 0.25) * 0.35);
        turn = title ? 4 : 1.8;
      }
      const dy = wrapAngle(want - yaw);
      yaw += dy * damp(turn, dt);

      // Hop-waddle gait
      gait += (clamp(speed / 4.1, 0, 1.35) - gait) * damp(8, dt);
      const travelled = Math.hypot(pos.x - prev.x, pos.z - prev.z);
      const before = Math.floor(phase / Math.PI);
      phase += Math.min(travelled, 0.6) * (run ? 1.85 : 2.35);
      if (Math.floor(phase / Math.PI) !== before && !air && gait > 0.25) {
        if (float < 0.5) events.step(run ? 1 : 0.65, ground < WATER_Y);
        if (ground < WATER_Y) events.ripple(pos.x, pos.z, 0.8);
      }
      if (float > 0.5) {
        wake += dt;
        if (wake > (gait > 0.2 ? 0.42 : 1.7)) {
          wake = 0;
          events.ripple(pos.x, pos.z, gait > 0.2 ? 0.8 : 0.4);
        }
      }
      const dry = 1 - float;
      const hop = Math.abs(Math.sin(phase)) * 0.2 * gait * dry * (air ? 0 : 1);
      const breathe = Math.sin(t * 1.9) * 0.014;
      land *= Math.exp(-dt * 9);
      const stretch = (Math.abs(Math.sin(phase)) - 0.55) * 0.15 * gait * dry + breathe + land + (air ? clamp(vy * 0.018, -0.08, 0.12) : 0);
      pivot.scale.set(1 - stretch * 0.55, 1 + stretch, 1 - stretch * 0.55);
      pivot.position.y = hop;
      pivot.rotation.z = Math.sin(phase) * 0.1 * gait * dry + Math.sin(t * 1.1) * 0.05 * float;
      pivot.rotation.x = gait * (0.1 + (run ? 0.07 : 0)) * dry + Math.sin(t * 1.35) * 0.04 * float;

      // Lean gently with the slope
      const e = 0.6;
      const h = (x, z) => surfaceAt(x, z, pos.y);
      nA.set(h(pos.x - e, pos.z) - h(pos.x + e, pos.z), 2 * e, h(pos.x, pos.z - e) - h(pos.x, pos.z + e)).normalize();
      nA.lerp(up, air || float > 0.5 ? 1 : 0.45).normalize();
      tiltQ.slerp(new THREE.Quaternion().setFromUnitVectors(up, nA), damp(8, dt));
      yawQ.setFromAxisAngle(up, yaw);
      root.quaternion.copy(tiltQ).multiply(yawQ);
      root.position.copy(pos);

      contact.position.set(pos.x, Math.max(ground, float > 0.5 ? WATER_Y - 9 : -9) + 0.04, pos.z);
      contact.quaternion.copy(root.quaternion);
      const lift = pos.y - ground + hop;
      contact.material.uniforms.uA.value = 0.62 * clamp(1 - lift * 0.55, 0, 1);

      // Eyes: blink, and wander towards whatever is singing nearby
      blink -= dt;
      if (blink < -0.15) blink = 1.8 + Math.random() * 3.8;
      const lid = blink < 0 ? Math.max(0.07, Math.abs(blink + 0.075) / 0.075) : 1;
      let gx = Math.sin(t * 0.43) * 0.25;
      let gy = Math.sin(t * 0.31 + 2) * 0.2;
      if (attention) {
        const a = wrapAngle(Math.atan2(attention.x - pos.x, attention.z - pos.z) - yaw);
        gx = clamp(Math.sin(a) * 1.2, -1, 1);
        gy = -0.1;
      }
      gaze.x += (gx - gaze.x) * damp(5, dt);
      gaze.y += (gy - gaze.y) * damp(5, dt);
      eyes.forEach((eye, i) => {
        eye.g.scale.y = lid;
        const inner = i === 0 ? [0.02, 0.012] : [0.012, 0.02];
        eye.pupil.position.set(gaze.x * (gaze.x > 0 ? inner[0] : inner[1]) * 1.4, gaze.y * 0.032, 0);
      });
      U.uPlayer.value.set(pos.x, pos.y + 0.7, pos.z);
      return idle;
    },
  };
  return api;
}

// --------------------------------------------------------------------- camera
export function createCameraRig(camera) {
  const target = new THREE.Vector3();
  const want = new THREE.Vector3();
  const rig = {
    yaw: -START.heading,
    pitch: 0.16,
    dist: 6.4,
    zoom: 6.4,
    quiet: 0,
    blend: 0, // 0 = title framing, 1 = play
    look(dx, dy) {
      rig.yaw = wrapAngle(rig.yaw - dx);
      rig.pitch = clamp(rig.pitch + dy, -0.22, 1.15);
      rig.quiet = 0;
    },
    snap(p) {
      target.set(p.x, p.y + 1.3, p.z);
      rig.quiet = 0;
    },
    update(dt, t, player, playing) {
      rig.quiet += dt;
      rig.blend += ((playing ? 1 : 0) - rig.blend) * damp(1.6, dt);
      const b = rig.blend;
      // Drift in behind the player when they walk without steering the camera.
      if (playing && player.speed > 1 && rig.quiet > 1.8) {
        const behind = wrapAngle(player.yaw + Math.PI - rig.yaw);
        // ...but let sideways strolls stay sideways.
        const pull = Math.max(0, Math.cos(behind)) * Math.min(1, (rig.quiet - 1.8) / 1.5);
        rig.yaw = wrapAngle(rig.yaw + behind * damp(0.9, dt) * pull);
      }
      rig.dist += (rig.zoom - rig.dist) * damp(6, dt);
      want.set(player.pos.x, player.pos.y + 1.3, player.pos.z);
      target.x += (want.x - target.x) * damp(9, dt);
      target.z += (want.z - target.z) * damp(9, dt);
      target.y += (want.y - target.y) * damp(5, dt);

      const yaw = rig.yaw + (1 - b) * (Math.sin(t * 0.12) * 0.16 + 0.1);
      const pitch = lerp(0.03, rig.pitch, b);
      const dist = lerp(4.7, rig.dist, b);
      const cp = Math.cos(pitch);
      camera.position.set(target.x + Math.sin(yaw) * cp * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * cp * dist);
      const floor = Math.max(groundAt(camera.position.x, camera.position.z) + 0.5, WATER_Y + 0.4);
      camera.position.y = Math.max(camera.position.y, floor);
      const portrait = camera.aspect < 0.8;
      want.copy(target);
      // Title framing: character low and to the side, so the lettering has room.
      want.y += lerp(portrait ? 0.35 : 0.3, 0.12, b);
      if (!portrait) {
        want.x -= Math.cos(yaw) * 1.45 * (1 - b);
        want.z += Math.sin(yaw) * 1.45 * (1 - b);
      }
      camera.lookAt(want);
      camera.updateMatrixWorld();
    },
  };
  return rig;
}
