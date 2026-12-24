// Zip's animation checks. node tests/runner.test.mjs
import * as THREE from 'three';
import { createRunner } from '../js/gfx/runner.js';
import { SOLE } from '../js/gfx/runner_parts.js';
import { C } from '../js/config.js';
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + m); };
const base = { speed: 0, y: 0, vy: 0, ground: true, crouch: 0, stride: 0, cadence: 0, squash: 0, lean: 0, stumble: 0, wet: 0, state: 'run' };
const cadOf = (v) => { const P = C.pace; for (let i = 1; i < P.length; i++) if (v <= P[i][1]) return P[i - 1][0] + ((v - P[i - 1][1]) / (P[i][1] - P[i - 1][1])) * (P[i][0] - P[i - 1][0]); return 4.2; };
const v3 = new THREE.Vector3();
const soles = (R) => [0, 1].map((i) => { const m = R._.meshes.find((o) => o.name === (i ? 'zip-shoe-r' : 'zip-shoe-l')).matrix; return SOLE.map(([f, y]) => new THREE.Vector3(0, y, -f).applyMatrix4(m)); });
const flat = (R) => Object.entries(R._.J).flatMap(([k, v]) => (Array.isArray(v) ? v.map((p, i) => [k + i, p]) : [[k, v]]));
const top = (R) => { let y = -9; for (const m of R._.meshes) if (m.visible) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v3.fromBufferAttribute(p, i); if (m.matrixAutoUpdate === false) v3.applyMatrix4(m.matrix); y = Math.max(y, v3.y); } } return y; };

// 1. planted feet neither slide nor sink, over speeds, crouch and frame rates
const acc = [0, 0]; let worst = 0, sink = 0, wAt = '', contacts = 0, gapMax = 0;
for (const fps of [60, 30, 23]) for (const v of [0.8, 1.6, 2.4, 3, 4.2, 5, 6, 7.2, 8.5, 9.5]) for (const crouch of [0, 0.5, 1]) {
  const R = createRunner({ quality: 'low' }), dt = 1 / fps, cad = cadOf(v); let stride = 0, prev = null; const modes = [1, 1], run = [0, 0];
  for (let i = 0; i < fps * 6; i++) { const t = i * dt; stride += cad * dt; R.update(dt, t, { ...base, speed: v, cadence: cad, stride, crouch }); const s = soles(R); if (t > 3) for (let f = 0; f < 2; f++) for (const p of s[f]) sink = Math.max(sink, -p.y);
    if (t > 3 && prev) for (let f = 0; f < 2; f++) { let down = false; const mode = R._.foot[f].mode, held = mode === 0 && modes[f] === 0; modes[f] = mode; if (!held) { acc[f] = 0; continue; } for (let k = 0; k < SOLE.length; k++) { const a = prev[f][k], b = s[f][k]; if (a.y < 0.002 && b.y < 0.002) { const slip = Math.abs(b.z - a.z - v * dt); run[f] = down ? Math.min(run[f], slip) : slip; down = true; } } if (down) { contacts++; acc[f] = (acc[f] ?? 0) + run[f]; if (acc[f] > worst) { worst = acc[f]; wAt = `v=${v} crouch=${crouch} fps=${fps}`; } } else acc[f] = 0; }
    prev = s; }
  acc[0] = acc[1] = 0;
}
ok(worst < 0.03, `foot slip per contact ${(worst * 100).toFixed(2)} cm (${wAt}), ${contacts} contact frames`); ok(sink < 0.015, `foot sinks at most ${(sink * 1000).toFixed(1)} mm`);
// 2. left foot lands on even strides
{ const R = createRunner({ quality: 'low' }); let stride = 0, n = 0, err = 0, was = [1, 1]; for (let i = 0; i < 600; i++) { stride += 2.8 / 60; R.update(1 / 60, i / 60, { ...base, speed: 7.2, cadence: 2.8, stride }); R._.foot.forEach((f, k) => { if (was[k] === 1 && f.mode === 0 && i > 240) { let e = stride - k; e -= Math.round(e / 2) * 2; err = Math.max(err, Math.abs(e)); n++; } was[k] = f.mode; }); } ok(n > 10 && err < 0.12, `foot plants on its own integer stride (worst ${err.toFixed(3)} step, ${n} plants)`); }
// 3. height: stand ~1.62, full crouch <= 0.95 at any speed and phase
{ const R = createRunner({ quality: 'high' }); for (let i = 0; i < 60; i++) R.update(1 / 60, i / 60, { ...base, state: 'idle' }); const h = top(R); ok(h > 1.56 && h < 1.70, `standing height ${h.toFixed(3)} m`);
  let m = 0, at = 0; const prof = [0.25, 0.5, 0.75].map((c) => { const Q = createRunner({ quality: 'low' }); let s = 0, k = 0; for (let i = 0; i < 140; i++) { s += 2.3 / 60; Q.update(1 / 60, i / 60, { ...base, speed: 6, stride: s, crouch: c }); if (i > 90) k = Math.max(k, top(Q)); } return k; });
  for (const v of [0, 3, 6, 9.5]) { const Q = createRunner({ quality: 'high' }); let s = 0; for (let i = 0; i < 200; i++) { s += cadOf(v) / 60; Q.update(1 / 60, i / 60, { ...base, speed: v, stride: s, crouch: 1, state: 'duck' }); if (i > 70 && i % 3 === 0) { const y = top(Q); if (y > m) { m = y; at = v; } } } } ok(m <= 0.95, `crouch height ${m.toFixed(3)} m (worst at ${at} m/s); at .25/.5/.75: ${prof.map((x) => x.toFixed(2)).join(' ')}`); }
// 4. random state sequences: finite, continuous, nothing under the ground
{ let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); let fin = true, vmax = 0, who = '', under = 0, uw = '';
  for (let run = 0; run < 12; run++) { const R = createRunner({ quality: 'low' }), r = { ...base }, dts = [1 / 60, 1 / 120, 1 / 30, 1 / 24]; let tgt = 5, crT = 0, st = 'run', prev = null, jumpIn = 1, sq = 0, sv = 0, sleep = 0;
    for (let i = 0, t = 0; t < 40; i++) { const x = rnd(), dt = x < 0.01 ? 0 : x < 0.02 ? 0.1 : dts[run % 4] * (0.8 + 0.4 * rnd()); t += dt;
      if (rnd() < 0.01) tgt = rnd() < 0.2 ? 0 : rnd() * 9.5; if (rnd() < 0.015) crT = rnd() < 0.5 ? 0 : rnd(); if (rnd() < 0.004) r.stumble = 1; if (rnd() < 0.002) sleep = 3; if (rnd() < 0.002) R.setMood(['happy', 'scared', 'auto', 'cheer'][i % 4]); if (rnd() < 0.003) R.setDanger(rnd());
      sleep -= dt; r.speed += (tgt * (sleep > 0 ? 0 : 1) - r.speed) * (1 - Math.exp(-3 * dt)); r.crouch += (crT - r.crouch) * (1 - Math.exp(-12 * dt)); r.stumble = Math.max(0, r.stumble - dt); r.lean = Math.sin(t); r.stride += cadOf(r.speed) * dt * (r.speed > 0.2 ? 1 : 0);
      jumpIn -= dt; if (jumpIn < 0 && r.ground && sleep < 0) { r.ground = false; r.vy = C.phys.jumpVMin + rnd() * (C.phys.jumpVMax - C.phys.jumpVMin); jumpIn = 1 + 2 * rnd(); }
      if (!r.ground) { r.vy -= C.phys.g * dt; r.y += r.vy * dt; if (r.y <= 0) { r.y = 0; r.vy = 0; r.ground = true; sv = 9; } } sv += (-260 * sq - 22 * sv) * Math.min(dt, 0.03); sq += sv * Math.min(dt, 0.03); r.squash = sq * 2;
      r.state = sleep > 0 ? 'asleep' : !r.ground ? 'jump' : r.stumble > 0.1 ? 'stumble' : r.speed < 0.3 ? (run % 3 ? 'idle' : 'cheer') : 'run'; R.update(dt, t, r);
      const J = flat(R).map(([k, p]) => [k, p.clone()]); for (const [, p] of J) if (!Number.isFinite(p.x + p.y + p.z)) fin = false; for (const m of R._.meshes) if (m.matrix.elements.some((e) => !Number.isFinite(e))) fin = false; const pp = R._.soft.pos; for (let k = 0; k < pp.length; k += 37) if (!Number.isFinite(pp[k])) fin = false;
      if (prev && dt > 0.004) J.forEach(([k, p], j) => { const s = p.distanceTo(prev[j][1]) / dt; if (s > vmax) { vmax = s; who = `${k} ${r.state} v=${r.speed.toFixed(1)} t=${t.toFixed(2)} run${run} dt=${dt.toFixed(3)}`; } });
      for (const s of soles(R)) for (const p of s) if (-r.y - p.y > under) { under = -r.y - p.y; uw = r.state + ' t=' + t.toFixed(2) + ' run' + run; } prev = J; } }
  ok(fin, 'all transforms finite over 480 s of random play'); ok(vmax < 24, `fastest joint ${vmax.toFixed(1)} m/s in the body frame (${who})`); ok(under < 0.015, `soles never more than ${(under * 1000).toFixed(1)} mm under the ground (${uw})`); }
// 5. garbage in, no garbage out
{ const R = createRunner({ quality: 'low' }); R.update(NaN, 0, {}); R.update(0.1, 0, { speed: NaN, stride: undefined, y: Infinity, crouch: 9, state: 'nope' }); R.update(0.016, 0, { ...base, stride: -500 }); R.update(0.016, 0); ok(flat(R).every(([, p]) => Number.isFinite(p.x + p.y + p.z)), 'survives bad input'); }
// 6. budgets and speed
for (const [q, lim] of [['high', 40000], ['med', 40000], ['low', 15000]]) { const R = createRunner({ quality: q }); let s = 0; for (let i = 0; i < 400; i++) { s += 2.7 / 60; R.update(1 / 60, i / 60, { ...base, speed: 7, stride: s }); } const t0 = performance.now(); for (let i = 0; i < 4000; i++) { s += 2.7 / 60; R.update(1 / 60, i / 60, { ...base, speed: 7, stride: s }); } const ms = (performance.now() - t0) / 4000; ok(R.stats.draws <= 28 && R.stats.tris <= lim && ms < 0.25, `${q}: ${R.stats.draws} draws, ${R.stats.tris} tris, update ${ms.toFixed(3)} ms`); }
console.log(bad ? `${bad} FAILED` : 'runner: all good'); process.exit(bad ? 1 : 0);
