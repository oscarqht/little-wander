import { clamp } from './shared.js';

/** Keyboard, mouse (pointer lock or drag), touch and gamepad, folded into one. */
export function createInput(canvas) {
  const keys = new Set();
  const state = { x: 0, y: 0, run: false, jump: false, lookX: 0, lookY: 0, zoom: 0, enabled: false };
  const listeners = {};
  const MOVE = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };

  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!e.repeat) listeners[e.code]?.(e);
    if (!state.enabled) return;
    if (MOVE[e.code] || e.code === 'Space') e.preventDefault();
    if (e.code === 'Space' && !e.repeat) state.jump = true;
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  let drag = null;
  let stick = null;
  let pinch = 0;
  const touches = new Map();
  const knob = document.querySelector('#stick');

  state.lock = () => {
    try {
      const r = canvas.requestPointerLock?.();
      r?.catch?.(() => {});
    } catch {
      /* drag-to-look still works */
    }
  };
  /** Let go of everything held, including the mouse. */
  state.release = () => {
    keys.clear();
    touches.clear();
    drag = stick = null;
    pinch = 0;
    knob.style.display = 'none';
    state.lookX = state.lookY = state.zoom = 0;
    state.jump = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  };
  document.addEventListener('pointerlockchange', () => {
    // a capture granted late, after the walk was paused
    if (!state.enabled && document.pointerLockElement === canvas) document.exitPointerLock();
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.enabled) return;
    if (e.pointerType === 'mouse') {
      if (document.pointerLockElement !== canvas) {
        drag = { x: e.clientX, y: e.clientY };
        state.lock();
      }
      return;
    }
    if (!stick && e.clientX < innerWidth * 0.45) {
      stick = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
      knob.style.cssText = `display:block;left:${e.clientX}px;top:${e.clientY}px;--x:0px;--y:0px`;
    } else {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 });
    }
  });
  addEventListener('pointermove', (e) => {
    if (!state.enabled) return;
    if (e.pointerType === 'mouse') {
      if (document.pointerLockElement === canvas) {
        state.lookX += clamp(e.movementX, -160, 160) * 0.0023;
        state.lookY += clamp(e.movementY, -160, 160) * 0.0019;
      } else if (drag) {
        state.lookX += (e.clientX - drag.x) * 0.0048;
        state.lookY += (e.clientY - drag.y) * 0.0036;
        drag = { x: e.clientX, y: e.clientY };
      }
      return;
    }
    if (stick?.id === e.pointerId) {
      const dx = e.clientX - stick.x;
      const dy = e.clientY - stick.y;
      const l = Math.hypot(dx, dy) || 1;
      const m = Math.min(l, 52);
      stick.dx = ((dx / l) * m) / 52;
      stick.dy = ((dy / l) * m) / 52;
      knob.style.setProperty('--x', `${stick.dx * 34}px`);
      knob.style.setProperty('--y', `${stick.dy * 34}px`);
      return;
    }
    const p = touches.get(e.pointerId);
    if (!p) return;
    if (touches.size === 1) {
      state.lookX += (e.clientX - p.x) * 0.0062;
      state.lookY += (e.clientY - p.y) * 0.0048;
    }
    p.moved += Math.hypot(e.clientX - p.x, e.clientY - p.y);
    p.x = e.clientX;
    p.y = e.clientY;
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) state.zoom += (pinch - d) * 0.012;
      pinch = d;
    }
  });
  const up = (e) => {
    if (e.pointerType === 'mouse') drag = null;
    if (stick?.id === e.pointerId) {
      stick = null;
      knob.style.display = 'none';
    }
    const p = touches.get(e.pointerId);
    if (p && e.type === 'pointerup' && p.moved < 10 && performance.now() - p.t < 260) state.jump = true;
    touches.delete(e.pointerId);
    pinch = 0;
  };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (state.enabled) state.zoom += clamp(e.deltaY, -60, 60) * 0.008;
    },
    { passive: false },
  );

  state.on = (code, fn) => (listeners[code] = fn);
  state.poll = (dt) => {
    let x = 0;
    let y = 0;
    for (const k of keys) {
      if (MOVE[k]) {
        x += MOVE[k][0];
        y += MOVE[k][1];
      }
    }
    state.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (stick) {
      x += stick.dx;
      y -= stick.dy;
      if (Math.hypot(stick.dx, stick.dy) > 0.96) state.run = true;
    }
    const pad = navigator.getGamepads?.().find?.((g) => g?.connected && g.mapping === 'standard');
    if (pad && state.enabled) {
      const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
      x += dz(pad.axes[0]);
      y -= dz(pad.axes[1]);
      state.lookX += dz(pad.axes[2]) * dt * 2.4;
      state.lookY += dz(pad.axes[3]) * dt * 1.6;
      if (pad.buttons[7]?.pressed || pad.buttons[1]?.pressed) state.run = true;
      const a = pad.buttons[0]?.pressed;
      if (a && !state.padA) state.jump = true;
      state.padA = a;
    }
    const l = Math.hypot(x, y);
    state.x = l > 1 ? x / l : x;
    state.y = l > 1 ? y / l : y;
  };
  return state;
}
