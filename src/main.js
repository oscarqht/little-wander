import * as THREE from 'three';
import '@fontsource/fredoka/latin-400.css';
import '@fontsource/fredoka/latin-600.css';
import './style.css';
import { U, SUN_DIR, clamp, damp, smoothstep } from './shared.js';
import { createTerrain, lakeDistance, meadowAmount } from './terrain.js';
import { createScatter } from './scatter.js';
import { createSky, createWater } from './atmosphere.js';
import { createWaterfall } from './waterfall.js';
import { brushTexture, leafTexture } from './textures.js';
import { createGrass, createFallingLeaves, createMotes, createCritters } from './drift.js';
import { createFlora, floraSpots } from './flora.js';
import { createPlayer, createCameraRig } from './player.js';
import { createPost } from './post.js';
import { createInput } from './input.js';
import { loadLook, saveLook } from './character.js';
import { createPicker } from './picker.js';
import { Soundscape } from './audio.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#game');
const params = new URLSearchParams(location.search);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch {
  document.body.classList.add('unsupported');
  throw new Error('WebGL 2 is not available');
}
renderer.autoClear = false;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

U.uBrush.value = brushTexture();
U.uLeaf.value = leafTexture();

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2('#b9cbec', 0.0031);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 460);

scene.add(new THREE.HemisphereLight('#a8bcff', '#86987e', 1.7));
const sun = new THREE.DirectionalLight('#ffddae', 3.9);
const SHADOW = 44;
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -SHADOW, right: SHADOW, top: SHADOW, bottom: -SHADOW, near: 1, far: 190 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
sun.shadow.radius = 2.2;
scene.add(sun, sun.target);

scene.add(createTerrain());
const world = createScatter(scene, floraSpots);
const sky = createSky(scene);
const water = createWater(scene, renderer);
const waterfall = createWaterfall(scene);
const grass = createGrass(scene);
const leaves = createFallingLeaves(scene);
const motes = createMotes(scene);
const critters = createCritters(scene);
const flora = createFlora(scene);
const look = loadLook();
const player = createPlayer(scene, look);
const rig = createCameraRig(camera);
const post = createPost(renderer, sun);
const input = createInput(canvas);
const sound = new Soundscape();
rig.snap(player.pos);

// ------------------------------------------------------------------- sizing
let quality = 1;
function resize() {
  // brushwork hides fine detail, so there is no need to render beyond 1.5x
  const ratio = Math.min(devicePixelRatio || 1, 1.5) * quality;
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight, false);
  const w = Math.round(innerWidth * ratio);
  const h = Math.round(innerHeight * ratio);
  post.setSize(w, h);
  water.setSize(w, h);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 0.8 ? 62 : 50;
  camera.updateProjectionMatrix();
  const scale = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
  motes.material.uniforms.uScale.value = scale;
  flora.sparks.mat.uniforms.uScale.value = scale;
  waterfall.spray.material.uniforms.uScale.value = scale;
}
addEventListener('resize', resize);
resize();

// --------------------------------------------------------------------- shell
let playing = false;
let hintTimer = 0;
function begin() {
  if (playing || picker.open || frame === 0) return;
  playing = true;
  sound.start();
  document.body.classList.add('playing');
  input.enabled = true;
  if (matchMedia('(pointer: fine)').matches) input.lock();
  hintTimer = 14;
  $('#begin').blur();
}
$('#begin').addEventListener('click', begin);
input.on('Enter', (e) => e.target !== $('#character') && begin());
const picker = createPicker(look, {
  onChange(next) {
    player.setLook(next);
    saveLook(next);
  },
  onToggle(open) {
    input.enabled = playing && !open;
    if (open) input.release();
    else if (playing) {
      canvas.focus({ preventScroll: true });
      if (matchMedia('(pointer: fine)').matches) input.lock();
    }
  },
});
input.on('KeyC', () => frame > 0 && picker.toggle());
input.on('Escape', () => picker.toggle(false));
const muteBtn = $('#mute');
function toggleMute() {
  sound.setMuted(!sound.muted);
  muteBtn.setAttribute('aria-pressed', String(sound.muted));
  muteBtn.setAttribute('aria-label', sound.muted ? 'Turn sound on' : 'Turn sound off');
}
muteBtn.addEventListener('click', () => {
  toggleMute();
  muteBtn.blur();
});
input.on('KeyM', toggleMute);
input.on('KeyH', () => playing && !picker.open && document.body.classList.toggle('bare'));
document.addEventListener('visibilitychange', () => {
  if (!sound.ready) return;
  document.hidden ? sound.ctx.suspend() : sound.ctx.resume();
});

// ---------------------------------------------------------------------- loop
const move = new THREE.Vector2();
const right = new THREE.Vector3();
const lightRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
const lightUp = new THREE.Vector3().crossVectors(SUN_DIR, lightRight).normalize();
const focus = new THREE.Vector3();
let time = 40;
let attention = null;
let frame = 0;
let walked = 0;

const panOf = (x, z) => {
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  const dx = x - camera.position.x;
  const dz = z - camera.position.z;
  return (dx * right.x + dz * right.z) / (Math.hypot(dx, dz) || 1);
};
/** While the picker is open, slide the picture so the character stays in the part left uncovered. */
const slide = new THREE.Vector2();
const spot = new THREE.Vector3();
function frameCharacter(dt) {
  let x = 0;
  let y = 0;
  if (picker.open) {
    const box = picker.panel.getBoundingClientRect();
    spot.set(player.pos.x, player.pos.y + 0.8, player.pos.z).project(camera);
    if (camera.aspect < 0.8) y = box.top / 2 - ((0.5 - spot.y / 2) * innerHeight - slide.y);
    else x = (box.right + innerWidth) / 2 - ((0.5 + spot.x / 2) * innerWidth - slide.x);
  }
  const k = damp(6, dt);
  slide.x += (x - slide.x) * k;
  slide.y += (y - slide.y) * k;
  if (picker.open || slide.length() > 0.5) camera.setViewOffset(innerWidth, innerHeight, -slide.x, -slide.y, innerWidth, innerHeight);
  else if (camera.view?.enabled) {
    slide.set(0, 0);
    camera.clearViewOffset();
  }
}
const events = {
  step: (s, wet) => sound.step(s, wet),
  ripple: (x, z, s) => water.ripple(x, z, s),
};

function placeSun() {
  // Snap to shadow texels so edges don't shimmer while walking.
  const texel = (SHADOW * 2) / sun.shadow.mapSize.x;
  focus.copy(player.pos);
  focus.x += (player.pos.x - camera.position.x) * 1.6;
  focus.z += (player.pos.z - camera.position.z) * 1.6;
  const a = Math.round(focus.dot(lightRight) / texel) * texel;
  const b = Math.round(focus.dot(lightUp) / texel) * texel;
  const c = focus.dot(SUN_DIR);
  sun.target.position.set(0, 0, 0).addScaledVector(lightRight, a).addScaledVector(lightUp, b).addScaledVector(SUN_DIR, c);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 95);
  sun.target.updateMatrixWorld();
  sun.updateMatrixWorld();
}

function tick(dt) {
  time += dt;
  U.uTime.value = time;
  // Slow breathing gusts shared by trees, grass, leaves and the sound of wind.
  const gust = 0.42 + 0.3 * Math.sin(time * 0.21) + 0.2 * Math.sin(time * 0.53 + 1.7) + 0.08 * Math.sin(time * 1.3);
  const wind = clamp(gust, 0.05, 1);
  U.uWind.value += (wind - U.uWind.value) * damp(1.5, dt);

  input.poll(dt);
  if (input.lookX || input.lookY) rig.look(input.lookX, input.lookY);
  rig.zoom = clamp(rig.zoom + input.zoom, 3.4, 11);
  const sin = Math.sin(rig.yaw);
  const cos = Math.cos(rig.yaw);
  move.set(input.x * cos - input.y * sin, -input.x * sin - input.y * cos);
  if (!playing) move.set(0, 0);
  player.update(dt, time, { move, run: input.run, jump: input.jump && playing, camYaw: rig.yaw, attention, title: !playing || picker.open }, world.resolve, events);
  input.lookX = input.lookY = input.zoom = 0;
  input.jump = false;
  rig.update(dt, time, player, playing);
  frameCharacter(dt);

  attention = flora.update(time, dt, player.pos, playing ? (midi, kind, p, level) => sound.flora(midi, kind, panOf(p.x, p.z), level) : null);
  critters.update(time);
  sky.update(camera.position, dt);
  if (frame % 10 === 0) world.update(player.pos);
  if (frame % 6 === 0) {
    const lake = 1 - smoothstep(-6, 24, lakeDistance(player.pos.x, player.pos.z));
    const forest = clamp(1 - meadowAmount(player.pos.x, player.pos.z) * 0.75 - lake * 0.4, 0.15, 1);
    const fall = 1 - smoothstep(4, 62, player.pos.distanceTo(waterfall.foot));
    sound.update({ wind: U.uWind.value, forest, lake, fall: fall * fall });
  }

  if (playing && !picker.open && hintTimer > 0) {
    walked += player.speed * dt;
    hintTimer -= dt * (walked > 6 ? 3 : 1);
    if (hintTimer <= 0) document.body.classList.add('quiet');
  }
}

function draw() {
  placeSun();
  grass.follow(camera.position);
  renderer.shadowMap.needsUpdate = true;
  world.mirror(true);
  water.renderReflection(camera, [grass, motes, leaves, flora.sparks.points, waterfall.spray]);
  world.mirror(false);
  post.render(scene, camera);
  // Reveal the fully graded scene only after it has been drawn to the canvas.
  if (++frame === 1) document.body.classList.add('ready');
}

let last = performance.now();
let slow = 0;
let samples = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - last) / 1000;
  last = now;
  tick(Math.min(raw, 0.05));
  draw();
  // Trade resolution for smoothness on slower GPUs.
  if (raw < 0.25 && frame > 40) {
    slow += raw;
    if (++samples === 50) {
      if (slow / samples > 0.0215 && quality > 0.5) {
        quality = Math.max(0.5, quality * 0.84);
        resize();
        grass.setDensity(quality);
      }
      slow = samples = 0;
    }
  }
}

if (params.has('debug')) {
  window.wander = { THREE, renderer, scene, camera, player, rig, flora, sound, input, water, tick, draw, begin, post, scatter: world, get quality() { return quality; }, setTime: (t) => (time = t) };
}
if (params.has('manual')) {
  tick(1 / 60);
  draw();
} else {
  requestAnimationFrame(loop);
}
