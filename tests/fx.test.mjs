// Particle engine: caps, finite numbers, no growth, frame cost, shader text hygiene.   node tests/fx.test.mjs
import * as THREE from 'three';
import { makePath } from '../js/sim/path.js';
import { createFx } from '../js/gfx/fx.js';
import { POINT_VERT, POINT_FRAG, QUAD_VERT, QUAD_FRAG, SPRITE_GLSL } from '../js/gfx/fx_shader.js';
let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } };
const kinds = ['pillows', 'clock', 'books', 'hedge', 'stream', 'laundry', 'branch', 'banner', 'toast', 'mystery', undefined], CAP = { low: 500, med: 1200, high: 2500 };
for (const quality of ['low', 'med', 'high']) {
  const scene = new THREE.Scene(), path = makePath(7), fx = createFx(scene, { quality, path });
  ok(scene.children.length === 2, 'two draw calls'); const st = fx.stats(); ok(st.points + st.quads <= CAP[quality], `${quality} cap ${st.points + st.quads}`);
  const r = { s: 0, y: 0, vy: 0, speed: 7, wet: 0 }, sim = { phase: 'running', runner: r, nap: { danger: 0 } }, view = { s: 0, speed: 7, danger: 0, camPos: { x: 0, y: 2.7, z: 5.2 } }, runner = { feet: { L: new THREE.Vector3(), R: new THREE.Vector3() } };
  let peak = 0, sum = 0, worst = 0, n = 0, drops = 0; const arrs = [...Object.values(fx.points.geometry.attributes), ...Object.values(fx.quads.geometry.attributes)];
  const bufs = arrs.map((a) => a.array);
  for (let f = 0; f < 60 * 90; f++) {
    const t = f / 60; r.speed = 7 + 2.5 * Math.sin(t * 0.3); r.s += r.speed / 60; r.wet = Math.max(0, Math.sin(t * 0.7)); sim.nap.danger = Math.max(0, Math.sin(t * 0.21)); view.s = r.s; path.at(r.s - 5.2, 0, 2.7, view.camPos); path.at(r.s, 0.1, 0, runner.feet.L); path.at(r.s, -0.1, 0, runner.feet.R);
    const s = r.s, y = 0; if (f % 20 === 0) fx.handle({ type: 'step', s, y, foot: f % 40 ? 'L' : 'R' }, sim);
    if (f % 90 === 10) fx.handle({ type: 'takeoff', s, y }, sim); if (f % 90 === 47) fx.handle({ type: 'land', s, y, impact: 5 }, sim); if (f % 30 === 4) fx.handle({ type: 'coin', s, y: 1 }, sim);
    if (f % 180 === 50) { const kind = kinds[(f / 180 | 0) % kinds.length]; fx.handle({ type: 'hit', s, y, kind, item: kind && { kind, type: 'jump', s, h: 0.5, len: 0.7 } }, sim); }
    if (f % 180 === 140) fx.handle({ type: 'clear', s, y }, sim); if (f % 900 === 500) fx.handle({ type: 'milestone', s, y }, sim); if (f % 700 === 300) { fx.handle({ type: 'splash', s, y }, sim); fx.handle({ type: 'danger', s, y }, sim); fx.handle({ type: 'safe', s, y }, sim); }
    const a = performance.now(); fx.update(1 / 60, t * 1000, sim, view, runner); const d = performance.now() - a; if (f > 300) { sum += d; n++; worst = Math.max(worst, d); }
    const q = fx.stats(); peak = Math.max(peak, q.live + q.persistent); drops = q.dropped;
    if (f % 97 === 0) for (const A of arrs) for (let i = 0; i < A.array.length; i++) if (!Number.isFinite(A.array[i])) { ok(false, `${quality} not finite, frame ${f}`); i = 1e9; }
  }
  ok(arrs.every((a, i) => a.array === bufs[i]), 'buffers replaced'); ok(sum / n < 0.5, `${quality} avg ${(sum / n).toFixed(3)} ms`); ok(drops === 0 || quality === 'low', `${quality} dropped ${drops}`);
  console.log(`${quality.padEnd(5)} peak ${peak}/${CAP[quality]}  avg ${(sum / n).toFixed(3)} ms  worst ${worst.toFixed(2)} ms  dropped ${drops}`);
  // sloppy input must not throw; then a stress flood stays inside the pool; reset empties it
  for (const type of ['step', 'takeoff', 'land', 'hit', 'clear', 'coin', 'splash', 'danger', 'safe', 'caught', 'finish', 'milestone', 'cue', 'combo', 'toString', 'nonsense']) { fx.handle({ type }, sim); fx.handle({ type }); fx.handle({ type, s: NaN, y: undefined, impact: NaN, item: {} }, {}); }
  fx.handle(null); fx.handle({}); fx.update(1 / 60, 0, undefined, undefined, undefined); fx.update(NaN, 0, sim, { s: r.s }, {}); for (let i = 0; i < 40; i++) fx.handle({ type: 'finish' }, sim); fx.update(1 / 60, 0, sim, view, runner); ok(fx.stats().live <= fx.stats().bursts, 'pool overflow');
  sim.phase = 'caught'; for (let i = 0; i < 1200; i++) fx.update(1 / 60, i, sim, view, runner); ok(fx.stats().live > 0 && fx.stats().live < 40, `asleep settles: ${fx.stats().live}`);
  fx.reset(makePath(3)); ok(fx.stats().live === 0, 'reset'); fx.update(1 / 60, 0, sim, view, runner); fx.dispose(); ok(scene.children.length === 0, 'dispose');
}
for (const [n, src] of Object.entries({ POINT_VERT, POINT_FRAG, QUAD_VERT, QUAD_FRAG })) {
  const s = src.replace(/\/\/.*$/gm, '').replace(/#.*$/gm, ''), cnt = (c) => s.split(c).length - 1;
  ok(cnt('{') === cnt('}') && cnt('(') === cnt(')'), `${n} brackets`); const ints = s.match(/(?<![\w.])\d+(?![\w.])/g)?.filter((x, i, a) => a.length) ?? [];
  ok(ints.every((x) => ['1'].includes(x) && /\[1\]/.test(s)), `${n} bare integers ${ints}`); ok(/^[\x00-\x7f]*$/.test(src), `${n} not ASCII`);
  ok(!/\b(half|input|output|sampler|filter|active|common|partition|noise|flat)\b\s*[=;,)]/.test(s), `${n} reserved word`);
}
ok(!/\.(x[xyzw]|y[xyzw]|rgb|xy)/.test(SPRITE_GLSL), 'sprite swizzle');
console.log(bad ? `fx: ${bad} FAILED` : 'fx: ok'); process.exit(bad ? 1 : 0);
