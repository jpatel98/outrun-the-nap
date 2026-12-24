// Sound engine: strict mock run, 10 minutes without leaks, offline-rendered levels and cue analysis.   node tests/audio.test.mjs [--wav]
import fs from 'node:fs';
import { MockContext, render, wav } from './audio_mock.mjs';
import { createAudio } from '../js/audio.js';
let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } }, db = (x) => (20 * Math.log10(x + 1e-9)).toFixed(1);
const save = process.argv.includes('--wav'); if (save) fs.mkdirSync('/tmp/audio', { recursive: true });
const kinds = ['pillows', 'clock', 'books', 'hedge', 'stream', 'laundry', 'branch', 'banner', 'toast', 'mystery', undefined];
const types = ['step', 'takeoff', 'land', 'hit', 'clear', 'coin', 'splash', 'danger', 'safe', 'caught', 'finish', 'milestone', 'cue', 'nonsense'];
const uis = ['tap', 'back', 'start', 'tick', 'success', 'fail', 'count', 'go', 'pause', 'resume', 'lost', 'found', 'calib', 'constructor', undefined];
// 1. no AudioContext at all
{ const a = createAudio({ strict: true }); ok(a.unlock() === false, 'unlock without AudioContext'); types.forEach((type) => a.handle({ type }, {})); a.update(0.016, {}); a.cue('jump'); a.ui('tap'); a.setMuted(true); a.setVolume(0.4); a.suspend(); a.resume(); a.pump(); }
globalThis.AudioContext = MockContext;
const mkSim = () => ({ phase: 'running', runner: { speed: 6, cadence: 2.7, wet: 0 }, nap: { danger: 0 }, nextCue: null });
function rig() { const a = createAudio({ strict: true }); a.unlock(); const ctx = a.context; clearInterval(0); return { a, ctx, sim: mkSim(), go(sec, each) { for (let i = 0; i < sec * 60; i++) { ctx.advance(1 / 60); each?.(i / 60, i); this.a.update(1 / 60, this.sim); this.a.pump(); } } }; }
const F = (x, sr, t0, t1) => { let p = 0, s = 0, n = 0; for (let i = t0 * sr | 0; i < Math.min(x.length, t1 * sr); i++) { p = Math.max(p, Math.abs(x[i])); s += x[i] * x[i]; n++; } return { peak: p, rms: Math.sqrt(s / n) }; };
const dom = (x, sr, t0, dur, lo = 80, hi = 2600) => { let best = 0, bf = 0; const n = dur * sr | 0, o = t0 * sr | 0; for (let f = lo; f < hi; f *= 1.012) { let re = 0, im = 0; const w = 2 * Math.PI * f / sr; for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n), v = x[o + i] * h; re += v * Math.cos(w * i); im += v * Math.sin(w * i); } const m = Math.hypot(re, im); if (m > best) { best = m; bf = f; } } return bf; };
const centroid = (x, sr, t0, dur) => { let a = 0, b = 0; const n = dur * sr | 0, o = t0 * sr | 0; for (let f = 90; f < 9000; f *= 1.06) { let re = 0, im = 0; const w = 2 * Math.PI * f / sr; for (let i = 0; i < n; i++) { re += x[o + i] * Math.cos(w * i); im += x[o + i] * Math.sin(w * i); } const m = re * re + im * im; a += m * Math.log2(f) * f; b += m * f; } return Math.pow(2, a / b); };
// 2. sloppy events, every sound once
{ const r = rig(); for (const type of types) { r.a.handle({ type }); r.a.handle({ type, s: NaN, impact: NaN, streak: NaN }, {}); r.go(0.3); } for (const kind of kinds) { r.a.handle({ type: 'hit', kind, item: { kind } }, r.sim); r.go(0.5); } for (const u of uis) { r.a.ui(u); r.go(0.2); } r.a.handle(null); r.a.cue('banana'); r.a.setVolume(NaN); r.a.update(NaN, null); r.a.suspend(); r.a.handle({ type: 'coin' }); r.go(0.2); r.a.resume(); r.go(0.3); ok(true, ''); }
// 3. ten minutes of play: voices capped, nodes released, tempo follows
{
  const r = rig(), base = r.ctx.liveNodes.size; let maxLive = 0, maxV = 0; const t0 = Date.now();
  r.go(600, (t, i) => { const s = r.sim; s.runner.cadence = 2.6 + 0.6 * Math.sin(t / 40); s.nap.danger = Math.max(0, Math.sin(t / 30) - 0.2); if (i % 22 === 0) r.a.handle({ type: 'step', foot: i % 44 ? 'L' : 'R' }, s); if (i % 160 === 0) s.nextCue = { type: i % 320 ? 'jump' : 'duck', eta: 1.3, id: i }; if (i % 160 === 80) { r.a.handle({ type: 'takeoff' }, s); r.a.handle({ type: i % 800 === 80 ? 'hit' : 'clear', kind: kinds[(i / 160 | 0) % kinds.length] }, s); } if (i % 160 === 115) r.a.handle({ type: 'land', impact: 5 }, s); if (i % 45 === 0) r.a.handle({ type: 'coin' }, s); if (i % 3000 === 900) r.a.handle({ type: 'danger' }, s); maxLive = Math.max(maxLive, r.ctx.liveNodes.size); maxV = Math.max(maxV, r.a.info().voices); });
  const drop = r.a.info().dropped; r.a.setMusic(false); r.sim.nap.danger = 0; r.sim.nextCue = null; r.go(6); ok(r.ctx.liveNodes.size <= base + 14, `leak: ${base} -> ${r.ctx.liveNodes.size}`); ok(maxV <= 60, `voices ${maxV}`); ok(r.a.info().voices === 0, `voices left ${r.a.info().voices}`);
  console.log(`10 min: max voices ${maxV}, max nodes ${maxLive}, skipped ${drop}, idle nodes ${r.ctx.liveNodes.size}, ${Date.now() - t0} ms cpu`);
}
// 4. tempo lock + stall
{ const r = rig(); for (const [cad, want] of [[2.7, 162], [3.3, 198], [2.0, 120], [1.5, 110], [5, 210]]) { r.sim.runner.cadence = cad; r.go(14); const b = r.a.info().bpm; ok(Math.abs(b - (cad === 5 ? 150 : want)) < 3, `cadence ${cad} -> ${b.toFixed(1)} bpm`); } r.ctx.currentTime += 3; const n = r.ctx.nodes.length; r.a.pump(); ok(r.ctx.nodes.length - n < 120, `burst after stall ${r.ctx.nodes.length - n}`); }
{ // the beat leans to the feet: steps at 160/min with an arbitrary offset
  const r = rig(); r.sim.runner.cadence = 160 / 60; const P = 60 / 160; let nx = 0.21; const errs = []; const kicks = () => r.ctx.nodes.filter((n) => n.ntype === 'osc' && n.frequency.ev[0]?.v === 165).map((n) => n.t0);
  r.go(40, (t) => { if (r.ctx.currentTime >= nx) { r.a.handle({ type: 'step', foot: 'L' }, r.sim); nx += P; } }); for (const k of kicks().slice(-12)) { const x = (k - 0.21 + 0.05) / P; errs.push(Math.abs(x - Math.round(x)) * P); } const m = Math.max(...errs); ok(m < 0.04, `beat vs feet ${m}`); console.log(`beat to footfall error ≤ ${(m * 1000).toFixed(0)} ms after 40 s`);
}
// 5. offline levels
const cues = {};
for (const type of ['jump', 'duck']) { const r = rig(); r.a.setMusic(false); r.go(0.5); r.a.cue(type); r.go(1.5); const { out, sr } = render(r.ctx, 2); if (save) wav(`/tmp/audio/cue_${type}.wav`, out, sr, fs); const o = 0.5, a = dom(out, sr, o + 0.02, 0.1), b = type === 'jump' ? dom(out, sr, o + 0.17, 0.2) : dom(out, sr, o + 0.3, 0.22); cues[type] = { a, b, c: centroid(out, sr, o, 0.6), ...F(out, sr, o, o + 0.7) }; }
console.log(`JUMP ${cues.jump.a.toFixed(0)} -> ${cues.jump.b.toFixed(0)} Hz, SQUAT ${cues.duck.a.toFixed(0)} -> ${cues.duck.b.toFixed(0)} Hz; brightness ${cues.jump.c.toFixed(0)} vs ${cues.duck.c.toFixed(0)} Hz; peaks ${db(cues.jump.peak)} / ${db(cues.duck.peak)} dB, rms ${db(cues.jump.rms)} / ${db(cues.duck.rms)}`);
ok(cues.jump.b > cues.jump.a * 1.3, 'jump cue rises'); ok(cues.duck.b < cues.duck.a * 0.8, 'squat cue falls'); ok(Math.min(cues.jump.a, cues.jump.b) > 2.2 * Math.max(cues.duck.a, cues.duck.b), 'registers apart'); ok(cues.jump.c > 1.8 * cues.duck.c, 'brightness apart');
{
  const r = rig(), marks = []; r.a.handle({ type: 'clear', streak: 9 }, r.sim);
  r.go(30, (t, i) => { const s = r.sim; if (i % 22 === 0) r.a.handle({ type: 'step', foot: i % 44 ? 'L' : 'R' }, s); if (i % 240 === 200) { const ty = i % 480 === 200 ? 'jump' : 'duck'; s.nextCue = { type: ty, eta: 1.3, id: i }; marks.push([ty, r.ctx.currentTime]); } if (i % 240 === 38 && i > 240) { r.a.handle({ type: 'takeoff' }, s); r.a.handle({ type: 'clear' }, s); } if (i % 240 === 70) r.a.handle({ type: 'land', impact: 5 }, s); if (i % 50 === 10) r.a.handle({ type: 'coin' }, s); if (t > 20) s.nap.danger = Math.min(1, (t - 20) / 6); if (Math.abs(t - 22) < 0.001) r.a.handle({ type: 'danger' }, s); });
  r.a.handle({ type: 'finish' }, r.sim); r.a.handle({ type: 'hit', kind: 'clock' }, r.sim); r.sim.phase = 'finished'; r.go(3.5); r.sim.phase = 'ready'; r.go(0.2); r.sim.phase = 'caught'; r.go(9);
  const { out, sr } = render(r.ctx, 42.5); if (save) wav('/tmp/audio/game.wav', out, sr, fs); const all = F(out, sr, 0, 43), mus = F(out, sr, 9, 10.2), end = F(out, sr, 30, 33.5), sleep = F(out, sr, 34, 42);
  let click = 0; for (let i = 1; i < out.length; i++) click = Math.max(click, Math.abs(out[i] - out[i - 1]));
  console.log(`mix: peak ${db(all.peak)} dBFS, groove rms ${db(mus.rms)}, finish rms ${db(end.rms)}, lullaby rms ${db(sleep.rms)}`); ok(all.peak < 0.93, 'clipping'); ok(mus.rms > 0.03, 'groove too quiet'); ok(sleep.rms > 0.01, 'lullaby missing');
  // the same through a phone speaker (nothing below ~400 Hz)
  const ph = Float32Array.from(out); for (let k = 0; k < 3; k++) { let y = 0, px = 0; const a = 1 / (1 + 2 * Math.PI * 400 / sr); for (let i = 0; i < ph.length; i++) { const x = ph[i]; y = a * (y + x - px); px = x; ph[i] = y; } }
  for (const [ty, t] of marks.slice(1, 5)) { const p = F(ph, sr, t, t + 0.45).rms / F(ph, sr, t - 0.5, t - 0.02).rms; ok(p > 1.25, `${ty} cue on a phone speaker only x${p.toFixed(2)}`); console.log(`  ${ty} on a phone speaker: +${db(p)} dB over the music`); const q = F(out, sr, t, t + 0.45), before = F(out, sr, t - 0.5, t - 0.02); console.log(`  ${ty} cue in the mix ${db(q.rms)} vs ${db(before.rms)} dB just before`); ok(q.rms > before.rms * 1.1, `${ty} cue does not stand out`); }
}
console.log(bad ? `audio: ${bad} FAILED` : 'audio: ok'); process.exit(bad ? 1 : 0);
