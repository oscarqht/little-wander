import { clamp } from './shared.js';

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);

/** Everything you hear is synthesised here; there are no audio files. */
export class Soundscape {
  constructor() {
    this.muted = false;
    this.ready = false;
    this.heard = 0;
  }

  start() {
    if (this.ready) {
      this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    ctx.resume();
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;
    comp.attack.value = 0.02;
    this.analyser = ctx.createAnalyser();
    this.master.connect(comp).connect(this.analyser).connect(ctx.destination);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, ctx.currentTime, 1.2);

    // Airy outdoor reverb: decaying noise, darker as it fades.
    const len = ctx.sampleRate * 3.6;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        lp += (Math.random() * 2 - 1 - lp) * (0.55 - 0.45 * t);
        d[i] = lp * (1 - t) ** 3.2 * Math.min(1, i / 900);
      }
    }
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.85;
    this.reverb.connect(wet).connect(this.master);

    // Gentle echo for the plants.
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 1700;
    this.echo.connect(dark).connect(fb).connect(this.echo);
    dark.connect(this.reverb);

    this.noise = this.#noise(9);
    this.wind = this.#bed('bandpass', 260, 0.5);
    this.air = this.#bed('bandpass', 720, 0.7, 0.83);
    this.leaves = this.#bed('bandpass', 4300, 0.55, 1.21);
    this.water = this.#bed('lowpass', 520, 0.4, 0.6);
    this.fall = this.#bed('bandpass', 850, 0.35, 0.92);
    this.nextBird = ctx.currentTime + 1.5;
    this.nextRustle = ctx.currentTime + 2;
    this.nextLap = 0;
    this.ready = true;
  }

  #noise(seconds) {
    const { ctx } = this;
    const n = ctx.sampleRate * seconds;
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099;
        b1 = 0.963 * b1 + w * 0.2965;
        b2 = 0.57 * b2 + w * 1.0527;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
      }
      // crossfade the seam so the loop never clicks
      const f = Math.floor(ctx.sampleRate * 0.5);
      for (let i = 0; i < f; i++) d[i] = d[i] * (i / f) + d[n - f + i] * (1 - i / f);
    }
    buf.loopEnd = seconds - 0.5;
    return buf;
  }

  #bed(type, freq, q, rate = 1) {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopEnd = this.noise.duration - 0.5;
    src.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master);
    src.start(0, Math.random() * 5);
    return { f, g };
  }

  setMuted(m) {
    this.muted = m;
    if (this.ready) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.15);
  }

  #out(pan, dry, wet, lowpass = 0) {
    const { ctx } = this;
    const input = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    let node = input;
    if (lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      node = input.connect(f);
    }
    node.connect(p);
    const d = ctx.createGain();
    d.gain.value = dry;
    p.connect(d).connect(this.master);
    const w = ctx.createGain();
    w.gain.value = wet;
    p.connect(w).connect(this.reverb);
    return input;
  }

  #tone(out, freq, t, { a = 0.01, d = 1, g = 0.1, type = 'sine', to = 0, slide = 0.1 }) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + slide);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(g, t + a);
    e.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    o.connect(e).connect(out);
    o.start(t);
    o.stop(t + a + d + 0.05);
    return o;
  }

  /** One soft plant note. Each flora species has its own voice. */
  flora(midi, kind, pan, level = 1) {
    if (!this.ready) return;
    this.heard++;
    const t = this.ctx.currentTime + 0.01;
    const f = hz(midi);
    const out = this.#out(pan * 0.75, 0.62, 0.6);
    const send = this.ctx.createGain();
    send.gain.value = 0.3;
    out.connect(send).connect(this.echo);
    const v = 0.2 * level;
    if (kind === 0) {
      // bellflower: round, glassy bell
      this.#tone(out, f, t, { a: 0.012, d: 3, g: v });
      this.#tone(out, f * 2.002, t, { a: 0.01, d: 1.7, g: v * 0.28 });
      this.#tone(out, f * 3.01, t, { a: 0.006, d: 0.7, g: v * 0.1 });
      this.#tone(out, f / 2, t, { a: 0.05, d: 2.2, g: v * 0.3 });
    } else if (kind === 1) {
      // lotus: breathy glass pad
      this.#tone(out, f, t, { a: 0.14, d: 3.6, g: v * 0.62 });
      this.#tone(out, f * 1.004, t, { a: 0.2, d: 3.4, g: v * 0.45 });
      this.#tone(out, f * 2, t, { a: 0.1, d: 1.6, g: v * 0.12 });
      this.#tone(out, f / 2, t, { a: 0.16, d: 3, g: v * 0.35 });
    } else if (kind === 2) {
      // fiddlehead: plucked harp
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3200, t);
      lp.frequency.exponentialRampToValueAtTime(500, t + 1.2);
      lp.connect(out);
      this.#tone(lp, f, t, { a: 0.006, d: 2.1, g: v * 1.05, type: 'triangle' });
      this.#tone(lp, f * 2, t, { a: 0.005, d: 1, g: v * 0.22, type: 'triangle' });
      this.#tone(out, f / 2, t, { a: 0.03, d: 2, g: v * 0.28 });
    } else {
      // chimecap: wooden kalimba
      this.#tone(out, f, t, { a: 0.005, d: 1.9, g: v * 1.05 });
      this.#tone(out, f * 2.76, t, { a: 0.003, d: 0.28, g: v * 0.2 });
      this.#tone(out, f * 5.4, t, { a: 0.002, d: 0.08, g: v * 0.12 });
      this.#tone(out, f / 2, t, { a: 0.03, d: 1.6, g: v * 0.25 });
    }
  }

  step(strength, wet, pan = 0) {
    if (!this.ready) return;
    const { ctx } = this;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = wet ? 'bandpass' : 'lowpass';
    f.frequency.setValueAtTime(wet ? 900 : rand(420, 620), t);
    if (wet) f.frequency.exponentialRampToValueAtTime(380, t + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime((wet ? 0.13 : 0.1) * strength, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (wet ? 0.3 : 0.11));
    s.connect(f).connect(g).connect(this.#out(pan, 1, 0.12));
    s.start(t, Math.random() * 7, 0.4);
  }

  #bird(open) {
    const t0 = this.ctx.currentTime + 0.05;
    const far = Math.random();
    const out = this.#out(rand(-0.9, 0.9), 0.75 - far * 0.55, 0.4 + far * 0.3, 7500 - far * 4300);
    const g = 0.055 * (1 - far * 0.45);
    const kind = Math.random();
    let t = t0;
    if (kind < 0.24) {
      // two-note whistle
      const f = rand(3300, 3900);
      const n = Math.random() < 0.4 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        this.#tone(out, f, t, { a: 0.04, d: 0.32, g, to: f * 0.985, slide: 0.3 });
        this.#tone(out, f * 0.84, t + 0.4, { a: 0.04, d: 0.42, g: g * 0.9, to: f * 0.83, slide: 0.4 });
        t += 1.25;
      }
    } else if (kind < 0.52) {
      // bubbling warble
      const n = 6 + Math.floor(Math.random() * 8);
      const base = rand(2300, 3300);
      for (let i = 0; i < n; i++) {
        const f = base * (1 + 0.32 * Math.sin(i * rand(1.4, 2.2)) + rand(0, 0.18));
        this.#tone(out, f, t, { a: 0.012, d: rand(0.05, 0.1), g: g * rand(0.5, 1), to: f * rand(0.78, 1.35), slide: 0.07 });
        t += rand(0.07, 0.14);
      }
    } else if (kind < 0.78) {
      // thrush: slow flute phrase, in key with the flora
      const notes = [86, 88, 90, 93, 95].sort(() => Math.random() - 0.5).slice(0, 3 + Math.round(Math.random()));
      for (const m of notes) {
        const o = this.#tone(out, hz(m), t, { a: 0.05, d: rand(0.25, 0.5), g: g * 0.85 });
        const v = this.ctx.createOscillator();
        const vg = this.ctx.createGain();
        v.frequency.value = 7;
        vg.gain.value = 16;
        v.connect(vg).connect(o.frequency);
        v.start(t);
        v.stop(t + 0.8);
        t += rand(0.26, 0.48);
      }
    } else if (kind < 0.9 && !open) {
      // distant cuckoo
      for (let i = 0; i < 2; i++) {
        this.#tone(out, 698, t, { a: 0.04, d: 0.24, g: g * 0.9, to: 690, slide: 0.2 });
        this.#tone(out, 554, t + 0.38, { a: 0.05, d: 0.4, g: g * 0.9, to: 548, slide: 0.3 });
        t += 1.35;
      }
    } else {
      // light trill
      const f = rand(3600, 4600);
      for (let i = 0; i < 14; i++) this.#tone(out, f * (1 - i * 0.008), t + i * 0.052, { a: 0.008, d: 0.036, g: g * 0.55 * Math.sin(((i + 1) / 15) * Math.PI), to: f * 1.12, slide: 0.04 });
    }
  }

  /** wind 0..1, forest 0..1, lake 0..1 describe where the listener is. */
  update({ wind, forest, lake, fall = 0 }) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const set = (p, v, s = 0.35) => p.setTargetAtTime(v, now, s);
    set(this.wind.g.gain, 0.12 + wind * 0.3);
    set(this.wind.f.frequency, 190 + wind * 260);
    set(this.air.g.gain, 0.015 + wind * wind * 0.13);
    set(this.air.f.frequency, 520 + wind * 620);
    set(this.leaves.g.gain, (0.012 + wind * wind * 0.17) * (0.3 + forest * 0.7));
    set(this.leaves.f.frequency, 3500 + wind * 1900);
    set(this.water.g.gain, lake * (0.2 + 0.09 * Math.sin(now * 0.9) + 0.05 * Math.sin(now * 2.3)));

    set(this.fall.g.gain, fall * 0.34);
    set(this.fall.f.frequency, 480 + fall * 620);

    if (now > this.nextRustle) {
      // short crackle of nearby leaves
      const out = this.#out(rand(-0.8, 0.8), 0.6, 0.2);
      const n = 5 + Math.floor(Math.random() * 9);
      for (let i = 0; i < n; i++) {
        const s = this.ctx.createBufferSource();
        s.buffer = this.noise;
        const f = this.ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = rand(2600, 5200);
        const g = this.ctx.createGain();
        const t = now + i * rand(0.03, 0.11);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.05 * forest * (0.4 + wind) * Math.random() + 0.0002, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + rand(0.07, 0.2));
        s.connect(f).connect(g).connect(out);
        s.start(t, Math.random() * 7, 0.3);
      }
      this.nextRustle = now + rand(1.2, 5) * (1.4 - wind * 0.7);
    }
    if (now > this.nextBird) {
      this.#bird(forest < 0.5);
      this.nextBird = now + (Math.random() < 0.28 ? rand(0.5, 1.2) : rand(2.2, 6.5));
    }
    if (lake > 0.25 && now > this.nextLap) {
      const out = this.#out(rand(-0.6, 0.6), 0.6, 0.3);
      const f = rand(420, 900);
      this.#tone(out, f, now + 0.02, { a: 0.008, d: 0.09, g: 0.022 * lake, to: f * 1.7, slide: 0.08 });
      this.nextLap = now + rand(0.5, 2.6);
    }
  }
}
