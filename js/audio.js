// All sound, synthesised with WebAudio: no files, no speech. Safe to call from anywhere at any time; a no-op without AudioContext.
//
//   const A = createAudio();
//   A.unlock()            call from every user gesture (cheap)        A.suspend() / A.resume()   pause, page hidden
//   A.handle(ev, sim)     sim events                                  A.update(dt, sim)          every frame
//   A.cue('jump'|'duck')  the two warning calls                       A.ui(name)                 see UI below
//   A.setMuted(b)  A.setVolume(0..1)  A.setMusic(b)                   A.info()                   for tests / debug overlay
//
// The player stands metres away and breathes hard, so: cues are the loudest thing, they duck the music, and they differ in pitch
// direction, register, rhythm and colour (JUMP = two quick bright bells going up, SQUAT = two slow deep notes sliding down + whoosh).
// Music: one beat = one step of the player. Tempo follows the cadence over a few bars and the beat leans towards the footfalls.

const LOOKAHEAD = 0.2, TICK = 25, MAX_VOICES = 44, STEP_LEAD = 0.05;
const LEVEL = { master: 0.95, music: 0.62, sfx: 0.8, cue: 1.0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// D major pentatonic; index 0 = D4
const PENTA = [0, 2, 4, 7, 9];
const pen = (i) => 62 + 12 * Math.floor(i / 5) + PENTA[((i % 5) + 5) % 5];
const CH = { D: [50, 62, 66, 69], Bm: [47, 62, 66, 71], G: [43, 62, 67, 71], A: [45, 61, 64, 69], Fm: [42, 61, 66, 69], Em: [40, 64, 67, 71] };
const PROG = [
  ['D', 'Bm', 'G', 'A', 'D', 'Fm', 'G', 'A'],
  ['G', 'A', 'D', 'Bm', 'G', 'A', 'Bm', 'A'],
  ['D', 'G', 'Bm', 'A', 'D', 'G', 'Em', 'A'],
];
const _ = null;
const MOTIF = [
  [4, _, 5, _, 7, _, 5, 4], [7, _, _, 5, 4, _, 2, _], [2, 4, 5, _, 4, _, 2, _], [5, _, 7, 8, _, 7, 5, _], [9, _, 7, _, 8, 7, 5, _], [4, _, _, 5, _, 7, _, _], [7, 7, _, 5, _, 4, 5, _],
];
const REST = [[5, _, _, _, _, _, 4, 5], [7, _, _, _, _, _, _, _], [4, _, 2, _, _, _, _, _]];
const COMP = [[1, 0, 0, 1, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1, 0, 1], [1, 0, 0, 1, 0, 1, 0, 0]];
const BASS = [[0, _, _, 0, _, 7, 12, _], [0, _, 0, _, 7, _, 12, 7], [0, _, _, 12, _, 0, 7, _]];
const LULL = [9, _, 7, 5, _, _, 8, _, 7, 4, _, _, 7, _, 5, 4, _, 2, 5, _, _, _, _, _];        // slow music box, three to a bar
const TYPE = { pillows: 'jump', clock: 'jump', books: 'jump', hedge: 'jump', stream: 'jump', gap: 'jump', jump: 'jump', laundry: 'duck', branch: 'duck', banner: 'duck', toast: 'duck', duck: 'duck', squat: 'duck' };

export function createAudio({ strict = false } = {}) {
  let ctx = null, out = null, musicBus, boxBus, duck, lp, sfx, cueBus, echo, noiseBuf = null, jingle = null, timer = null;
  let muted = false, volume = 1, musicOn = true, held = false, pendingUntil = 0, broken = false;
  let voices = 0, dropped = 0, seed = 7;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const rr = (a, b) => a + rnd() * (b - a);
  // music state
  let bpm = 116, wantBpm = 116, nextT = 0, tick = 0, level = 1, danger = 0, phase = 'ready', streak = 0, coins = 0, lastCoin = -9, mel = null, lastBeat = 0, beatDur = 0.5, lull = 0;
  const last = {}; let cueId = null, cueT = -9, cueType = '', nextSnore = 0, sawFinish = false;

  // ------------------------------------------------------------------ plumbing
  function build() {
    if (ctx || broken) return !!ctx;
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) { broken = true; return false; }
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
      const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
      // buses -> master -> compressor -> soft clip. The clip curve tops out at 0.92, so the output cannot reach 0 dBFS.
      const clip = ctx.createWaveShaper(), curve = new Float32Array(1025); for (let i = 0; i < 1025; i++) { const x = (i / 512 - 1) * 2, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.66 ? a : 0.66 + 0.26 * Math.tanh((a - 0.66) / 0.26)); } clip.curve = curve; clip.connect(ctx.destination);
      const pre = gain(0.42, clip), comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 8; comp.attack.value = 0.004; comp.release.value = 0.16; comp.connect(pre);
      out = gain(muted ? 0 : LEVEL.master * volume, comp);
      sfx = gain(LEVEL.sfx, out); cueBus = gain(LEVEL.cue, out); duck = gain(1, out);
      lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 16000; lp.Q.value = 0.5; lp.connect(duck);
      musicBus = gain(LEVEL.music, lp); boxBus = gain(0, duck);
      const dl = ctx.createDelay(1), fb = gain(0.3), wet = gain(0.32, lp); dl.delayTime.value = 0.27; echo = gain(1, dl); dl.connect(fb); fb.connect(dl); dl.connect(wet);
      const n = Math.floor(ctx.sampleRate * 1.5); noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = rnd() * 2 - 1;
      return true;
    } catch (e) { if (strict) throw e; ctx = null; broken = true; return false; }
  }
  const now = () => ctx.currentTime;
  const wall = () => (globalThis.performance ? performance.now() : Date.now());
  const live = () => !!ctx && !held && (ctx.state === 'running' || wall() < pendingUntil);
  function startTimer() { if (timer || !globalThis.setInterval) return; timer = setInterval(pump, TICK); timer?.unref?.(); }
  function stopTimer() { if (timer) clearInterval(timer); timer = null; }

  function unlock() {
    if (!build()) return false;
    try {
      if (ctx.state !== 'running' && !held) {
        pendingUntil = wall() + 1200; const p = ctx.resume?.(); p?.catch?.(() => {});
        try { if (globalThis.navigator?.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS: play even with the ringer switch off */ }
        const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); s.connect(ctx.destination); s.onended = () => s.disconnect(); s.start(0);
      }
      if (!held) startTimer();
    } catch { /* keep the game going without sound */ }
    return true;
  }
  function suspend() { held = true; stopTimer(); try { ctx?.suspend?.()?.catch?.(() => {}); } catch { /* */ } }
  function resume() { held = false; if (!ctx) return; try { pendingUntil = wall() + 1200; ctx.resume?.()?.catch?.(() => {}); nextT = 0; startTimer(); } catch { /* */ } }

  // one voice = source -> (filter) -> envelope gain -> bus. Envelope: linear attack, hold, exponential-like fall; the source stops after 6+ time constants.
  function finish(src, nodes, t, end) { voices++; let gone = false; src.onended = () => { if (gone) return; gone = true; voices--; for (const n of nodes) n.disconnect(); }; src.start(t); src.stop(end); }
  function envelope(t, g, a, h, d, bus) { const e = ctx.createGain(), p = e.gain; p.value = 0; p.setValueAtTime(0, t); p.linearRampToValueAtTime(g, t + a); if (h > 0) p.setValueAtTime(g, t + a + h); p.setTargetAtTime(0, t + a + h, d / 5); e.connect(bus); return e; }
  function room(force) { if (voices < MAX_VOICES || force) return true; dropped++; return false; }
  function tone(bus, t, f, g, { type = 'sine', a = 0.004, h = 0, d = 0.25, to = 0, glide = 0.1, det = 0, lpf = 0, lpq = 1, lpTo = 0, vib = 0, vibHz = 5, force = false } = {}) {
    if (!room(force)) return; t = Math.max(t, now()); const o = ctx.createOscillator(), end = t + a + h + d * 1.3, nodes = [o];
    o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(Math.max(to, 10), t + glide); if (det) o.detune.setValueAtTime(det, t);
    const e = envelope(t, g, a, h, d, bus); nodes.push(e);
    if (lpf) { const b = ctx.createBiquadFilter(); b.type = 'lowpass'; b.Q.value = lpq; b.frequency.setValueAtTime(lpf, t); if (lpTo) b.frequency.exponentialRampToValueAtTime(lpTo, t + a + h + d * 0.6); o.connect(b); b.connect(e); nodes.push(b); } else o.connect(e);
    if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = vibHz; lg.gain.value = vib; l.connect(lg); lg.connect(o.detune); nodes.push(l, lg); l.start(t); l.stop(end); }
    finish(o, nodes, t, end);
  }
  function noise(bus, t, g, { type = 'bandpass', f = 1000, to = 0, q = 1, a = 0.002, h = 0, d = 0.12, am = 0, amDepth = 0.5, force = false } = {}) {
    if (!room(force)) return; t = Math.max(t, now()); const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), end = t + a + h + d * 1.3; s.buffer = noiseBuf; s.loop = true;
    b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f, t); if (to) b.frequency.exponentialRampToValueAtTime(to, t + a + h + d * 0.7);
    const e = envelope(t, g, a, h, d, bus), nodes = [s, b, e]; s.connect(b);
    if (am) { const m = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain(); m.gain.value = 1 - amDepth; l.type = 'sawtooth'; l.frequency.setValueAtTime(am, t); lg.gain.value = amDepth; l.connect(lg); lg.connect(m.gain); b.connect(m); m.connect(e); nodes.push(m, l, lg); l.start(t); l.stop(end); } else b.connect(e);
    s.loopStart = 0; finish(s, nodes, t, end);
  }

  // ------------------------------------------------------------------ instruments
  function marimba(bus, t, m, g, det = 0, d = 0.42) { const f = hz(m); tone(bus, t, f, g, { d, det, a: 0.003 }); tone(bus, t, f * 3.93, g * 0.3, { d: 0.09, det, a: 0.002 }); }
  function kalimba(bus, t, m, g, det = 0) { const f = hz(m); tone(bus, t, f, g, { type: 'triangle', d: 0.36, det }); tone(bus, t, f * 5.4, g * 0.1, { d: 0.05, det, a: 0.001 }); }
  function box(bus, t, m, g, det = 0, d = 1.1) { const f = hz(m); tone(bus, t, f, g, { d, det, a: 0.002 }); tone(bus, t, f * 3.01, g * 0.22, { d: d * 0.3, det, a: 0.002 }); }
  function bell(bus, t, f, g, d = 0.5, force = true) { tone(bus, t, f, g, { d, force }); tone(bus, t, f * 2.0, g * 0.5, { d: d * 0.6, force }); tone(bus, t, f * 3.93, g * 0.28, { d: d * 0.22, force, a: 0.001 }); }
  const kick = (t, g) => { tone(musicBus, t, 165, g, { to: 50, glide: 0.09, d: 0.2, a: 0.002 }); noise(musicBus, t, g * 0.22, { f: 1400, d: 0.02 }); };
  const clap = (t, g) => { noise(musicBus, t, g * 0.6, { f: 1500, q: 0.9, d: 0.03 }); noise(musicBus, t + 0.014, g, { f: 1750, q: 0.8, d: 0.13 }); };
  const hat = (t, g, d = 0.035) => noise(musicBus, t, g, { type: 'highpass', f: 7800, q: 0.7, d });
  const shaker = (t, g) => noise(musicBus, t, g, { f: 5600, q: 1.1, a: 0.012, d: 0.045 });
  const bass = (t, m, g, det) => { const f = hz(m); tone(musicBus, t, f, g, { type: 'triangle', d: 0.26, det }); tone(musicBus, t, f, g * 0.5, { type: 'sawtooth', d: 0.2, lpf: 1100, lpTo: 220, lpq: 3, det }); };

  // ------------------------------------------------------------------ the two calls
  function duckMusic(depth = 0.3, hold = 0.45) { const p = duck.gain, t = now(); p.cancelScheduledValues(t); p.setTargetAtTime(depth, t, 0.012); p.setTargetAtTime(1, t + hold, 0.14); }
  function cue(type) {
    if (!live()) return; const k = TYPE[type]; if (!k) return; const t = now() + 0.006; cueT = t; cueType = k; duckMusic(0.18, k === 'jump' ? 0.46 : 0.62);
    if (k === 'jump') { bell(cueBus, t, hz(81), 0.42, 0.4); bell(cueBus, t + 0.125, hz(88), 0.5, 0.8); noise(cueBus, t + 0.125, 0.05, { type: 'highpass', f: 6000, d: 0.12, force: true }); }
    else {
      const low = (at, m, to, g, h) => { const f = hz(m), f2 = hz(to); tone(cueBus, at, f, g, { type: 'sawtooth', a: 0.012, h, d: 0.22, to: f2, glide: h + 0.2, lpf: 2800, lpTo: 1400, lpq: 2, force: true }); tone(cueBus, at, f * 2, g * 0.6, { type: 'triangle', a: 0.01, h, d: 0.24, to: f2 * 2, glide: h + 0.2, force: true }); tone(cueBus, at, f, g * 0.6, { type: 'triangle', a: 0.01, h, d: 0.26, to: f2, glide: h + 0.2, force: true }); };
      low(t, 64, 63.4, 0.34, 0.1); low(t + 0.21, 57, 50, 0.4, 0.2); noise(cueBus, t + 0.12, 0.26, { f: 1500, to: 260, q: 0.9, a: 0.12, h: 0.05, d: 0.32, force: true });
    }
  }
  function cueOnce(type, id) { const t = ctx ? now() : 0; if (id != null && id === cueId) return; const twin = TYPE[type] === cueType && t - cueT < 0.4; if (id != null) cueId = id; if (!twin) cue(type); }

  // ------------------------------------------------------------------ effects
  function gate(name, gap) { const t = now(); if (t - (last[name] ?? -9) < gap) return false; last[name] = t; return true; }
  function yawn(bus, t, g) { // an "aaaah-ooooh": buzzy voice through two moving formants
    if (!room(true)) return; t = Math.max(t, now()); const o = ctx.createOscillator(), end = t + 1.9, nodes = [o]; o.type = 'sawtooth'; o.frequency.setValueAtTime(150, t); o.frequency.linearRampToValueAtTime(262, t + 0.55); o.frequency.exponentialRampToValueAtTime(92, t + 1.75);
    const e = envelope(t, g, 0.3, 0.6, 0.72, bus); nodes.push(e);
    for (const [a, b, c, q, k] of [[420, 820, 330, 6, 1], [1000, 1250, 720, 8, 0.6]]) { const f = ctx.createBiquadFilter(), m = ctx.createGain(); f.type = 'bandpass'; f.Q.value = q; m.gain.value = k; f.frequency.setValueAtTime(a, t); f.frequency.linearRampToValueAtTime(b, t + 0.6); f.frequency.linearRampToValueAtTime(c, t + 1.6); o.connect(f); f.connect(m); m.connect(e); nodes.push(f, m); }
    finish(o, nodes, t, end); noise(bus, t + 0.5, g * 0.12, { f: 900, to: 400, q: 1, a: 0.3, d: 0.8 });
  }
  function snore(bus, t, g) { // rattling breath in, silly whistle out
    noise(bus, t, g, { f: 260, to: 520, q: 1.6, a: 0.35, h: 0.25, d: 0.2, am: 27, amDepth: 0.55 }); tone(bus, t, 62, g * 0.5, { type: 'sawtooth', a: 0.3, h: 0.3, d: 0.18, to: 88, glide: 0.7, lpf: 420, lpq: 2 });
    tone(bus, t + 1.05, 940, g * 0.16, { a: 0.12, h: 0.35, d: 0.4, to: 610, glide: 0.95, vib: 45, vibHz: 7 }); noise(bus, t + 1.0, g * 0.16, { f: 1900, to: 900, q: 1.2, a: 0.15, h: 0.25, d: 0.4 });
  }
  function splash(t) { noise(sfx, t, 0.5, { type: 'lowpass', f: 3800, to: 500, q: 0.6, a: 0.004, h: 0.03, d: 0.42 }); noise(sfx, t + 0.05, 0.22, { f: 4200, to: 1500, q: 0.8, a: 0.02, d: 0.5 }); for (let i = 0; i < 6; i++) { const f = rr(380, 900); tone(sfx, t + 0.09 + i * rr(0.045, 0.075), f, 0.11, { to: f * rr(1.5, 2.1), glide: 0.06, d: 0.07 }); } }
  const HIT = {
    pillows(t) { noise(sfx, t, 0.6, { type: 'lowpass', f: 1100, to: 260, a: 0.006, h: 0.02, d: 0.22 }); tone(sfx, t, 120, 0.35, { to: 62, glide: 0.1, d: 0.16 }); noise(sfx, t + 0.07, 0.12, { f: 3200, to: 1800, a: 0.06, d: 0.35 }); },
    clock(t) { for (let i = 0; i < 9; i++) { const f = i & 1 ? 2093 : 1865; tone(sfx, t + i * 0.052, f, 0.17, { d: 0.12, a: 0.001 }); tone(sfx, t + i * 0.052, f * 1.51, 0.07, { d: 0.08, a: 0.001 }); } tone(sfx, t, 1865, 0.08, { d: 1 }); noise(sfx, t, 0.3, { f: 2600, d: 0.04 }); },
    books(t) { for (const [dt, g] of [[0, 0.5], [0.085, 0.4], [0.19, 0.3]]) { tone(sfx, t + dt, rr(140, 175), g, { to: 70, glide: 0.06, d: 0.1 }); noise(sfx, t + dt, g * 0.7, { f: 700, q: 0.8, d: 0.045 }); } noise(sfx, t + 0.1, 0.16, { f: 4200, to: 2600, a: 0.02, h: 0.05, d: 0.25, am: 24, amDepth: 0.5 }); },
    hedge(t) { noise(sfx, t, 0.42, { f: 2600, to: 3600, q: 0.7, a: 0.01, h: 0.08, d: 0.24, am: 34, amDepth: 0.45 }); noise(sfx, t, 0.22, { f: 700, d: 0.06 }); for (let i = 0; i < 4; i++) noise(sfx, t + 0.03 + i * 0.045, 0.2, { f: rr(1500, 3200), q: 5, d: 0.02 }); },
    laundry(t) { for (let i = 0; i < 4; i++) noise(sfx, t + i * 0.085, 0.7 - i * 0.12, { f: 900 - i * 110, to: 380, q: 0.8, a: 0.012, d: 0.075 }); tone(sfx, t + 0.02, 260, 0.18, { to: 520, glide: 0.12, d: 0.12, type: 'triangle' }); },
    branch(t) { noise(sfx, t, 0.35, { f: 1700, q: 4, d: 0.03 }); noise(sfx, t + 0.02, 0.28, { f: 3600, to: 2200, q: 0.7, a: 0.02, h: 0.06, d: 0.35, am: 22, amDepth: 0.4 }); for (let i = 0; i < 4; i++) marimba(sfx, t + 0.05 + i * 0.05, 86 - i * 3, 0.07); },
    toast(t) { for (let i = 0; i < 9; i++) noise(sfx, t + i * rr(0.014, 0.026), rr(0.25, 0.5), { f: rr(1200, 3400), q: 2.5, d: 0.022 }); tone(sfx, t, 190, 0.25, { to: 95, glide: 0.07, d: 0.09 }); },
    stream(t) { if (gate('splash', 0.35)) splash(t); },
  };
  HIT.banner = HIT.laundry;
  const bonk = (t) => { tone(sfx, t + 0.03, 330, 0.2, { type: 'triangle', to: 165, glide: 0.18, d: 0.2 }); tone(sfx, t + 0.16, 247, 0.17, { type: 'triangle', to: 120, glide: 0.24, d: 0.26 }); };   // "uh-oh"

  function newJingle() { stopJingle(); jingle = ctx.createGain(); jingle.gain.value = 1; jingle.connect(out); return jingle; }
  function stopJingle() { if (!jingle) return; const j = jingle, t = now(); jingle = null; j.gain.setTargetAtTime(0, t, 0.06); tone(j, t, 40, 0.0001, { d: 0.5, force: true }); if (globalThis.setTimeout) setTimeout(() => { try { j.disconnect(); } catch { /* */ } }, 700)?.unref?.(); }

  function handle(ev, sim) {
    if (!ev || !live()) return;
    const t = now() + 0.004, sp = clamp(fin(sim?.runner?.speed, 5) / 9, 0, 1), k = ev.kind ?? ev.item?.kind;
    switch (ev.type) {
      case 'step': {
        if (!gate('step', 0.09)) break; const L = ev.foot === 'L' || (ev.foot !== 'R' && (last.foot = !last.foot)), g = 0.13 + 0.12 * sp;
        tone(sfx, t, L ? 118 : 132, g, { to: 62, glide: 0.05, d: 0.07 }); noise(sfx, t, g * 0.75, { f: L ? 1500 : 1850, q: 0.7, d: 0.035 });
        if (fin(sim?.runner?.wet, 0) > 0.2) noise(sfx, t, 0.09, { f: 900, to: 2200, q: 2, a: 0.01, d: 0.06 });
        lean(t); break;
      }
      case 'takeoff': noise(sfx, t, 0.4, { f: 500, to: 2600, q: 0.8, a: 0.05, h: 0.04, d: 0.22 }); tone(sfx, t, 300, 0.2, { type: 'triangle', to: 720, glide: 0.17, a: 0.01, d: 0.18 }); break;
      case 'land': { const v = Math.abs(fin(ev.impact, 4.5)), i = clamp(v > 1.6 ? v / 5.5 : v, 0.25, 1.3); tone(sfx, t, 135, 0.42 * i, { to: 48, glide: 0.09, d: 0.17 }); noise(sfx, t, 0.24 * i, { type: 'lowpass', f: 900, to: 300, d: 0.1 }); break; }
      case 'hit': streak = 0; level = Math.max(0, level - 1.5); coins = 0; if (!gate('hit', 0.2)) break; duckMusic(0.4, 0.35); (HIT[k] ?? HIT.pillows)(t); if (k !== 'stream') bonk(t + 0.1); break;
      case 'splash': if (gate('splash', 0.35)) splash(t); break;
      case 'clear': { streak = fin(ev.streak, streak + 1); const i = Math.min(streak, 9); marimba(sfx, t, pen(5 + i), 0.17); marimba(sfx, t + 0.07, pen(7 + i), 0.17); if (streak % 5 === 0) for (let j = 0; j < 4; j++) marimba(sfx, t + 0.16 + j * 0.06, pen(7 + i + j), 0.15); break; }
      case 'coin': { if (now() - lastCoin > 2.6) coins = 0; lastCoin = now(); const m = pen(5 + Math.min(coins++, 9)); tone(sfx, t, hz(m), 0.21, { d: 0.1, a: 0.002 }); tone(sfx, t + 0.055, hz(m + 7), 0.24, { d: 0.32, a: 0.002 }); tone(sfx, t + 0.055, hz(m + 7) * 2, 0.06, { d: 0.2, a: 0.002 }); break; }
      case 'danger': if (gate('yawn', 7)) yawn(sfx, t, 0.75); nextSnore = now() + 2.4; break;
      case 'safe': for (let j = 0; j < 4; j++) marimba(sfx, t + j * 0.07, pen(5 + j * 2), 0.17); break;
      case 'milestone': for (let j = 0; j < 6; j++) marimba(sfx, t + j * 0.075, pen(5 + j), 0.2); bell(sfx, t + 0.46, hz(86), 0.2, 0.8, false); bell(sfx, t + 0.46, hz(81), 0.15, 0.8, false); break;
      case 'caught': caught(); break;
      case 'finish': finishJingle(); break;
      case 'cue': cueOnce(TYPE[ev.cue] ?? TYPE[ev.item?.type] ?? TYPE[ev.kind] ?? TYPE[k], ev.id ?? ev.item?.id); break;
      default:
    }
  }
  function caught() {
    if (!gate('caught', 2)) return; phase = 'caught'; const j = newJingle(), t = now() + 0.02; yawn(j, t, 0.8); let at = t + 1.3, gap = 0.27;
    for (let i = 0; i < LULL.length; i++) { if (LULL[i] != null) box(j, at, pen(LULL[i] + 5), 0.2 * (1 - i / 60), i > 12 ? rr(-14, 6) : 0, 1.2); if (i % 6 === 0) box(j, at, pen(LULL[i] ?? 5) - 12, 0.12, 0, 1.6); at += gap; gap *= 1.022; }
    nextSnore = at + 0.3;
  }
  function finishJingle() {
    if (!gate('finish', 2)) return; sawFinish = true; const j = newJingle(), t = now() + 0.02; duckMusic(0.15, 1.9);
    const horn = (at, m, g, h) => { const f = hz(m); tone(j, at, f, g, { type: 'sawtooth', a: 0.02, h, d: 0.3, lpf: 2400, lpTo: 900, lpq: 1 }); tone(j, at, f, g * 0.6, { type: 'triangle', a: 0.015, h, d: 0.3 }); };
    [[0, 62], [0.15, 66], [0.3, 69], [0.45, 74]].forEach(([d, m]) => horn(t + d, m, 0.27, 0.07)); horn(t + 0.72, 71, 0.3, 0.08); [62, 69, 74, 78].forEach((m) => horn(t + 0.92, m, 0.165, 0.75));
    for (let i = 0; i < 9; i++) marimba(j, t + 0.95 + i * 0.065, pen(5 + i), 0.2); noise(j, t + 0.92, 0.2, { type: 'highpass', f: 5200, a: 0.004, d: 1.1 }); tone(j, t + 0.92, 150, 0.42, { to: 52, glide: 0.1, d: 0.25 });
  }
  const UI = {
    tap(t) { marimba(sfx, t, 74, 0.17); }, back(t) { marimba(sfx, t, 69, 0.15); }, start(t) { [62, 69, 74, 78].forEach((m, i) => marimba(sfx, t + i * 0.07, m, 0.2)); },
    tick(t) { tone(sfx, t, 1568, 0.16, { d: 0.05 }); noise(sfx, t, 0.08, { f: 3000, d: 0.015 }); }, success(t) { [69, 74, 78, 81].forEach((m, i) => bell(sfx, t + i * 0.09, hz(m), 0.19, 0.45, false)); },
    fail(t) { marimba(sfx, t, 62, 0.2); marimba(sfx, t + 0.14, 57, 0.2); }, count(t) { bell(cueBus, t, hz(74), 0.27, 0.22); }, go(t) { bell(cueBus, t, hz(86), 0.34, 0.8); bell(cueBus, t, hz(81), 0.2, 0.7); },
    pause(t) { marimba(sfx, t, 74, 0.18); marimba(sfx, t + 0.09, 66, 0.18); }, resume(t) { marimba(sfx, t, 66, 0.18); marimba(sfx, t + 0.09, 74, 0.18); },
    lost(t) { tone(sfx, t, 440, 0.18, { type: 'triangle', d: 0.16 }); tone(sfx, t + 0.18, 370, 0.18, { type: 'triangle', d: 0.24 }); }, found(t) { bell(sfx, t, hz(78), 0.18, 0.25, false); },
  };
  Object.assign(UI, { calib: UI.success, ok: UI.success, error: UI.fail, countdown: UI.count, beep: UI.count, '3': UI.count, '2': UI.count, '1': UI.count, '0': UI.go });
  function ui(name) { if (!live()) return; (Object.hasOwn(UI, name) ? UI[name] : UI.tap)(now() + 0.004); }

  // ------------------------------------------------------------------ music
  // Pull the beat grid a little towards where the feet really land (a step is reported slightly late, hence STEP_LEAD).
  function lean(t) {
    if (phase !== 'running' || Math.abs(bpm - wantBpm) > 14 || !lastBeat) return; const x = (t - STEP_LEAD - lastBeat) / beatDur, err = (x - Math.round(x)) * beatDur; nextT += clamp(err * 0.1, -0.014, 0.014);
  }
  function plan(cycle) {   // one 8-bar cycle: question, answer, question, breath, question, answer, lift, turn-around
    const p = () => MOTIF[(rnd() * MOTIF.length) | 0], a = p(); let b = p(), c = p(); if (b === a) b = MOTIF[(MOTIF.indexOf(a) + 1) % MOTIF.length]; if (c === b) c = MOTIF[(MOTIF.indexOf(b) + 2) % MOTIF.length];
    mel = { prog: PROG[cycle % 3 === 2 ? 1 : cycle % 3], bars: [a, b, a, REST[(rnd() * 3) | 0], a, b, c, REST[(rnd() * 3) | 0]], comp: COMP[(rnd() * 3) | 0], bass: BASS[(rnd() * 3) | 0], airy: cycle % 4 === 3 };
  }
  function playTick(t, dur) {
    const s16 = tick % 16, bar = (tick >> 4) % 8, cycle = tick >> 7, e = s16 >> 1, on8 = (s16 & 1) === 0, beat = s16 >> 2; if (tick % 128 === 0 || !mel) plan(cycle);
    if (s16 % 4 === 0) { lastBeat = t; beatDur = dur * 4; }
    const det = danger * 34 * Math.sin(t * 2.1) - danger * 22, idle = phase !== 'running', lv = idle ? 0 : level, awake = 1 - 0.55 * danger, ch = CH[mel.prog[bar]], sw = s16 & 1 ? dur * 0.12 : 0, hum = rr(0.88, 1.08); t += sw;
    // drums: left foot kick, right foot clap
    if (!idle) {
      if (s16 === 0 || s16 === 8 || (lv >= 3 && s16 % 4 === 0)) kick(t, (s16 % 8 === 0 ? 0.52 : 0.36) * awake); if (lv >= 2 && s16 === 14 && bar % 2) kick(t, 0.34 * awake);
      if (lv >= 0.8 && (s16 === 4 || s16 === 12)) clap(t, 0.24 * awake); if (lv >= 1 && s16 % 4 === 2) hat(t, 0.11 * awake * hum, bar % 4 === 3 && s16 === 14 ? 0.14 : 0.04);
      shaker(t, (s16 % 4 === 0 ? 0.1 : s16 % 2 ? 0.05 : 0.075) * hum * awake);
      if (bar === 7 && lv >= 2 && s16 >= 12) tone(musicBus, t, 260 - (s16 - 12) * 32, 0.26 * awake, { to: 100, glide: 0.1, d: 0.13 });
    } else if (on8 && phase !== 'caught') shaker(t, e % 2 ? 0.04 : 0.06);
    if (phase === 'caught') return;
    if (on8) {
      const b = mel.bass[e]; if (b !== _ && (!idle || e === 0 || e === 6)) bass(t, ch[0] + b, 0.3 * awake * (e === 0 ? 1.1 : 0.9), det);
      if (mel.comp[e]) for (let i = 1; i < 4; i++) kalimba(musicBus, t + i * 0.006, ch[i], 0.19 * hum * (idle ? 0.8 : 1), det);
      const m = mel.bars[bar][e]; if (m !== _ && (idle ? bar % 2 === 0 : lv >= 1.6 && !(mel.airy && bar < 4))) {
        let n = pen(m + (cycle % 2 && bar > 3 ? 1 : 0)); if (e === 0 && !ch.some((c, i) => i && (c - n) % 12 === 0)) n = pen(m + 1);
        marimba(musicBus, t, n, (idle ? 0.2 : 0.38) * hum, det); marimba(echo, t, n, 0.09, det); if (lv >= 4) bell(musicBus, t, hz(n + 12), 0.06, 0.3, false);
      }
    }
    if (lv >= 3 || (mel.airy && bar < 4 && lv >= 1.6)) { const n = ch[1 + ((s16 * 5 + bar) % 3)] + (s16 % 3 === 0 ? 24 : 12); if (s16 % 4 !== 0) kalimba(musicBus, t, n, 0.09 * hum, det); }
    // the Nap's music box: half speed, on top of everything when it is close
    if (danger > 0.12 && s16 % 8 === 0 && !idle) { const n = LULL[lull++ % LULL.length]; if (n !== _) box(boxBus, t, pen(n + 5), 0.26, det * 1.5, 1.3); }
  }
  function pump() {
    if (!live() || !musicBus) return;
    try {
      const t = now(); if (!musicOn || phase === 'caught' || !(nextT > 0)) { nextT = t + 0.08; if (!musicOn || phase === 'caught') return; }
      if (nextT < t - 0.02) { const d = 15 / bpm, k = Math.ceil((t + 0.03 - nextT) / d); nextT += k * d; tick += k; }   // after a stall: skip ahead on the grid, never machine-gun
      for (let n = 0; nextT < t + LOOKAHEAD && n < 12; n++) { const d = 15 / bpm; playTick(nextT, d); nextT += d; tick++; }
    } catch (e) { if (strict) throw e; /* never let sound break the game */ }
  }

  let sent = 0;
  function update(dt, sim) {
    if (!ctx) return; dt = clamp(fin(dt, 0.016), 0, 0.1); const p = sim?.phase ?? phase, r = sim?.runner;
    if (p !== phase) { if (p === 'running') { stopJingle(); if (phase !== 'running') { tick = 0; mel = null; streak = 0; coins = 0; level = 1; lull = 0; nextT = 0; cueId = null; sawFinish = false; } } else if (p === 'caught') { if (live()) caught(); } else if (p === 'finished' && live() && !sawFinish) finishJingle(); if (p === 'ready') stopJingle0(); phase = p; }
    if (!live()) return;
    danger += (clamp(fin(sim?.nap?.danger, 0), 0, 1) * (phase === 'running' ? 1 : 0) - danger) * Math.min(1, dt * 2.5);
    const cad = fin(r?.cadence, 0) * 60; if (phase === 'running') { if (cad >= 80) wantBpm = clamp(cad > 230 ? cad / 2 : cad, 110, 210); else wantBpm += (116 - wantBpm) * Math.min(1, dt * 0.25); } else wantBpm = 104;
    bpm += (wantBpm - bpm) * (1 - Math.exp(-dt * bpm / 240 / 2.2));                                       // about 2–3 bars to settle
    const goal = Math.min(4.4, 1 + streak * 0.45); level += clamp(goal - level, -dt * 0.8, dt * 0.35);
    if ((sent += dt) > 0.06) { sent = 0; const t = now(), quiet = phase === 'running' ? 1 : phase === 'caught' ? 0 : 0.6; lp.frequency.setTargetAtTime(16000 * Math.pow(480 / 16000, Math.pow(danger, 0.75)), t, 0.12); musicBus.gain.setTargetAtTime(LEVEL.music * quiet * (1 - 0.35 * danger), t, 0.12); boxBus.gain.setTargetAtTime(0.75 * clamp((danger - 0.1) * 1.6, 0, 1), t, 0.2); }
    const nc = sim?.nextCue; if (phase === 'running' && nc && nc.eta <= 1.35 && nc.eta > 0.25 && nc.id != null) cueOnce(nc.type, nc.id);
    if (((phase === 'running' && danger > 0.4) || phase === 'caught') && now() > nextSnore) { if (nextSnore) snore(phase === 'caught' && jingle ? jingle : sfx, now() + 0.02, phase === 'caught' ? 0.3 : 0.2 + 0.28 * danger); nextSnore = now() + rr(3.2, 4.6); }
    if (!timer || typeof document !== 'undefined') pump();
  }
  function stopJingle0() { if (jingle && phase === 'caught') stopJingle(); }

  const setOut = () => { if (ctx) out.gain.setTargetAtTime(muted ? 0 : LEVEL.master * volume, now(), 0.03); };
  try { globalThis.document?.addEventListener?.('visibilitychange', () => { if (!ctx || held) return; if (document.hidden) { stopTimer(); ctx.suspend?.()?.catch?.(() => {}); } else { ctx.resume?.()?.catch?.(() => {}); nextT = 0; startTimer(); } }); } catch { /* */ }
  const safe = (f) => (...a) => { try { return f(...a); } catch (e) { if (strict) throw e; return undefined; } };
  return {
    unlock, suspend, resume, handle: safe(handle), update: safe(update), cue: safe(cue), ui: safe(ui), pump,
    setMuted(b) { muted = !!b; safe(setOut)(); }, setVolume(v) { volume = clamp(fin(v, 1), 0, 1); safe(setOut)(); }, setMusic(b) { musicOn = !!b; },
    get muted() { return muted; }, get context() { return ctx; },
    info: () => ({ bpm, wantBpm, level, danger, voices, dropped, phase, streak, state: ctx?.state ?? 'none' }),
  };
}
