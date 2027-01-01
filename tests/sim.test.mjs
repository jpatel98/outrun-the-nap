// node tests/sim.test.mjs [quick]
import { makePath } from '../js/sim/path.js';
import { createSim, paceSpeed } from '../js/sim/sim.js';
import { MIN_REST, COMBO_JJ, COMBO_DJ, createSharedCourse } from '../js/sim/course.js';
import { C } from '../js/config.js';
import { play, PROFILES } from '../tools/bot.mjs';

const quick = process.argv.includes('quick');
let bad = 0;
const check = (name, ok, info = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== '' ? '  ' + info : ''}`); };
const f = (x, n = 2) => Number(x).toFixed(n);
const newCtl = (cad = 0) => ({ state: { tracked: true, cadence: cad, gait: 'run', crouch: 0, rise: 0, airborne: false, handsUp: 0, quality: 1 }, events: [] });
// hand-driven rig: no course unless asked
function rig({ cad = 2.6, fps = 60, level = 'steady', bare = true, seed = 3, minutes = 0 } = {}) {
  const path = makePath(seed), sim = createSim({ seed, path, level, minutes }), ctl = newCtl(cad);
  const R = { path, sim, ctl, now: 5000, fps, all: [], put: (o) => { sim.items.push({ id: 1e6 + Math.random(), state: 'ahead', tHit: 0, seed: 0.5, ...o }); sim.items.sort((a, b) => a.s - b.s); },
    run(sec, each) { const n = Math.round(sec * R.fps); for (let i = 0; i < n; i++) { R.now += 1000 / R.fps;
      if (bare) for (let k = sim.items.length - 1; k >= 0; k--) if (sim.items[k].id < 1e6) sim.items.splice(k, 1);
      sim.step(1 / R.fps, R.now, ctl); ctl.events.length = 0; const ev = sim.drain(); R.all.push(...ev); if (each && each(sim, ev, R.now) === false) return i / R.fps; } return sec; },
    jump(delay = 150, strength = 1) { ctl.events.push({ type: 'jump', t0: R.now - delay, t: R.now, strength }); } };
  return R;
}

{ // a race: different paces, one course, and each player's own copy of it
  for (const level of ['easy', 'steady', 'hard']) {
    const shared = createSharedCourse({ seed: 42, level }), seen = [new Map(), new Map()];
    const sims = seen.map(() => createSim({ seed: 42, path: makePath(42), level, autoStart: false, shared })), ctl = [newCtl(1.3), newCtl(3.4)]; sims.forEach((s) => s.start());
    let most = 0;
    for (let n = 1; n < 150 * 60; n++) sims.forEach((s, i) => { s.nap.gap = 30; s.step(1 / 60, (n * 1000) / 60, ctl[i]); s.drain(); most = Math.max(most, s.items.length); for (const it of s.items) seen[i].set(it.id, `${it.kind} ${it.s} ${it.len}`); });
    const [a, b] = seen, same = [...a].every(([id, v]) => b.get(id) === v);
    check(`${level}: two paces run the same course`, same && a.size > 40 && b.size > a.size, `${a.size} and ${b.size} items`);
    check(`${level}: nobody's hits or coins touch the other's`, !sims[0].items.some((x) => sims[1].items.includes(x)) && most < 250, `at most ${most} live`);
  }
}
{ // forward motion
  const r = rig({ cad: 2.8 }); const top = paceSpeed(2.8); let t90 = 0;
  r.run(4, (s) => { t90 += 1 / 60; return s.runner.speed < 0.9 * top; });
  check('reaches 90% speed in 0.8-1.5 s', t90 > 0.8 && t90 < 1.5, f(t90) + ' s');
  r.run(3); check('settles at pace map speed', Math.abs(r.sim.runner.speed - top) < 0.35, `${f(r.sim.runner.speed)} vs ${f(top)}`);
  const v0 = r.sim.runner.speed; r.ctl.state.cadence = 0; let tc = 0;
  r.run(8, (s) => { tc += 1 / 60; return s.runner.speed > v0 / Math.E; });
  check('coasts with a time constant of 2.2-3.2 s', tc > 2.2 && tc < 3.2, f(tc) + ' s');
  r.run(6); check('comes to a full stop', r.sim.runner.speed < 0.05, f(r.sim.runner.speed));
}
{ // jump arc
  let lo = 9, hi = 0, tLo = 9, tHi = 0, pop = 0;
  for (const fps of [15, 30, 60, 120]) for (const str of [0.6, 0.7, 1, 1.3, 1.6]) for (const d of [0, 60, 120, 180, 250]) for (const cad of [1.2, 2.4, 3.6]) {
    const r = rig({ fps, cad, seed: 1 + d }); r.run(3); r.jump(d, str); let top = 0, air = 0, prev = 0;
    r.run(1.2, (s) => { top = Math.max(top, s.runner.y); if (!s.runner.ground) air += 1 / fps; if (fps === 120) { pop = Math.max(pop, Math.abs(s.runner.y - prev)); prev = s.runner.y; } });
    if (fps >= 60) { lo = Math.min(lo, top); hi = Math.max(hi, top); tLo = Math.min(tLo, air); tHi = Math.max(tHi, air); }
  }
  check('jump apex 0.65-1.1 m', lo >= 0.65 && hi <= 1.1, `${f(lo)}-${f(hi)} m, airborne ${f(tLo)}-${f(tHi)} s`);
  check('no pop: under 20 cm per 1/120 s', pop < 0.2, f(pop * 100, 1) + ' cm');
  const r = rig({ cad: 2.6 }); r.run(3); const v = r.sim.runner.speed; r.jump(150); r.ctl.state.cadence = 0.8; r.run(0.75);
  check('momentum kept through a jump', r.sim.runner.speed > v * 0.9, `${f(v)} -> ${f(r.sim.runner.speed)}`);
  let sq = 0; r.jump(100); r.run(1.2, (s) => { sq = Math.max(sq, s.runner.squash); }); check('landing squash 0.35-0.8', sq > 0.35 && sq < 0.8, f(sq));
  const b = rig({}); b.run(3); b.jump(100); b.run(0.4); b.jump(20); b.run(1.2);
  check('early second jump is buffered', b.all.filter((e) => e.type === 'takeoff').length === 2);
  let lift = 0; const d = rig({ cad: 4.2 }); d.run(40, (s) => { if (!s.runner.ground) lift++; }); check('sticks to the crests', lift === 0);
}
{ // judging
  const at = (r, o) => r.put({ s: r.sim.runner.s + 8, ...o });
  const lateJump = (late, delay) => { // real take-off `late` ms after touching the item, known `delay` ms later
    const r = rig({ fps: 120 }); r.run(3); at(r, { kind: 'hedge', type: 'jump', len: 0.7, h: 0.5 }); const it = r.sim.items[0]; let tc = 0;
    r.run(3, (s, e, now) => { if (s.runner.s >= it.s - 0.12) { tc = now; return false; } });
    const t0 = tc + late; r.run((late + delay) / 1000); r.ctl.events.push({ type: 'jump', t0, t: r.now, strength: 1 }); r.run(1.5); return it.state;
  };
  check('jump in time, known 200 ms after contact: clear', lateJump(-10, 210) === 'cleared');
  check('jump 60 ms before contact, 250 ms delay: clear', lateJump(-60, 250) === 'cleared');
  check('jump really made 140 ms after contact: hit', lateJump(140, 60) === 'hit');
  const r = rig({}); r.run(3); at(r, { kind: 'hedge', type: 'jump', len: 0.7, h: 0.5 }); const v = r.sim.runner.speed; r.ctl.state.cadence = 0; r.run(1.7);
  const hits = r.all.filter((e) => e.type === 'hit'); check('one hit per item, stumble and slower', hits.length === 1 && r.sim.runner.speed < v * 0.65);
  for (const cad of [1.2, 2.4, 3.6]) { // stream missed: never a dead end
    const q = rig({ cad }); q.run(3); at(q, { kind: 'stream', type: 'gap', len: 1.7, h: 0 }); const it = q.sim.items[0]; const t = q.run(8, (s) => s.runner.s < it.s + it.len + 1);
    check(`stream missed at cadence ${cad}: splash, then out again`, t < 6 && it.state === 'hit' && q.all.filter((e) => e.type === 'splash').length === 1 && q.sim.runner.wet > 0, f(t) + ' s');
  }
  const w = rig({ cad: 1.0 }); w.run(3); at(w, { kind: 'stream', type: 'gap', len: 1.7, h: 0 }); const it = w.sim.items[0];
  w.run(6, (s) => s.runner.s < it.s - 0.35); w.jump(120); w.run(1.5); check('a walker can leap the widest stream', it.state === 'cleared');
}
{ // no tunnelling: a player who does nothing hits every single thing
  let n = 0, wrong = 0, deep = 0, high = 0;
  for (const fps of [10, 20, 60]) for (const cad of [2.4, 4.4]) for (let seed = 1; seed <= 6; seed++) {
    const r = rig({ bare: false, fps, cad, seed }); let last = 0;
    r.run(90, (s, ev) => { s.nap.gap = 30; deep = Math.min(deep, s.runner.y); high = Math.max(high, s.runner.y); for (const e of ev) { if (e.type === 'clear') wrong++; if (e.type === 'hit') n++; }
      for (const it of s.items) if (it.type !== 'coin' && it.state === 'cleared' && it.id > last) { last = it.id; if (!it.ghost) wrong++; } });
  }
  check('no tunnelling at 10-60 fps, up to 9.5 m/s', wrong === 0 && n > 100, `${n} hits, ${wrong} slipped through`);
  check('never sinks through the world', deep > -0.5 && high < 1.1, `${f(deep)}..${f(high)} m`);
}
{ // the Nap
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const times = (fn) => { const a = []; for (let s = 1; s <= 9; s++) a.push(fn(s, 2 + s * 0.12)); return a; };
  const walk = times((seed, cad) => { const r = rig({ seed, cad }); r.run(60); r.ctl.state.cadence = 1.1; return r.run(40, (s) => s.nap.gap >= C.nap.danger); });
  check('steady: slowing to a walk is dangerous after 7-12 s', med(walk) > 7 && med(walk) < 12, walk.map((x) => f(x, 1)).join(' '));
  const stop = times((seed, cad) => { const r = rig({ seed, cad }); r.run(60); r.ctl.state.cadence = 0; return r.run(40, (s) => s.phase === 'running'); });
  check('steady: a full stop is caught in 9-14.5 s', stop.every((x) => x > 9 && x < 14.5), stop.map((x) => f(x, 1)).join(' '));
  const three = times((seed, cad) => { const r = rig({ seed, cad: cad * 0.75 }); r.run(45); r.sim.nap.gap = Math.min(r.sim.nap.gap, 26); r.ctl.state.cadence = 1.2;
    for (const d of [2, 14, 26]) r.put({ kind: 'clock', type: 'jump', len: 0.6, h: 0.5, s: r.sim.runner.s + d }); return r.run(30, (s) => s.phase === 'running'); });
  check('three hits while slow: caught within 14 s', three.every((x) => x < 14), three.map((x) => f(x, 1)).join(' '));
  let one = true; for (const level of ['easy', 'steady', 'hard']) for (const g of [26, 9, 4, 2.2]) { const r = rig({ level, cad: 2.6 }); r.run(40); r.sim.nap.gap = g; r.put({ kind: 'clock', type: 'jump', len: 0.6, h: 0.5, s: r.sim.runner.s + 2 }); r.run(8); if (r.sim.phase !== 'running') one = false; }
  check('one hit alone never catches a runner', one);
  const m = rig({ cad: 1.5 }); m.run(1); m.ctl.state.cadence = 0; m.run(10); check('mercy at the start', m.sim.nap.gap >= 25.9, f(m.sim.nap.gap, 1) + ' m');
}
{ // spacing as experienced by someone who changes speed all the time
  let min = 99, minC = 99, viol = 0, n = 0, first = 99, sum = { easy: [], steady: [], hard: [] };
  for (const level of ['easy', 'steady', 'hard']) for (let seed = 1; seed <= 12; seed++) {
    const sp = [(t) => 2.6, (t) => (Math.sin(t / 6) > 0 ? 4.3 : 1.7), (t) => 1.6 + Math.min(2.8, t / 30), (t) => 4.4][seed % 4];
    let prev = null, prevT = 0; const front = new Set();
    play({ seed, level, limit: 200, revive: true, bot: { ok: 1, cadenceAt: sp, delay: 100 }, onFrame(sim, ev, now) {
      for (const it of sim.items) { if (it.type === 'coin') continue; const r = sim.runner;
        if (!front.has(it.id) && r.s >= it.s) { front.add(it.id); if (prev === null) first = Math.min(first, sim.stats.time);
          else { const dt = (now - prevT) / 1000; n++; if (dt < it.rest - 0.1) viol++; if (it.rest < MIN_REST) minC = Math.min(minC, dt); else { min = Math.min(min, dt); if (seed % 4 === 0) sum[level].push(dt); } } }
        if (front.has(it.id) && prev !== it.id && r.s >= it.s + it.len && (prev === null || it.id > prev)) { prev = it.id; prevT = now; } } } });
  }
  const avg = (a) => f(a.reduce((x, y) => x + y, 0) / a.length, 1);
  check('experienced rest never under the promise', viol === 0 && min >= MIN_REST - 0.1 && minC >= COMBO_JJ - 0.1, `${n} gaps, min ${f(min)} s, combos min ${f(minC)} s, avg at cadence 2.6: easy ${avg(sum.easy)} steady ${avg(sum.steady)} hard ${avg(sum.hard)} s`);
  check('first obstacle not before ~9 s', first >= 8.7, f(first, 1) + ' s');
}
{ // course content
  let j = 0, d = 0, row = 0, mr = 0, last = '', kinds = new Set(), order = true;
  for (let seed = 1; seed <= 10; seed++) { const ids = new Set(); play({ seed, limit: 300, onFrame(sim) { let p = -1; for (const it of sim.items) { if (it.s < p) order = false; p = it.s; if (it.type === 'coin' || ids.has(it.id)) continue; ids.add(it.id); kinds.add(it.kind); const t = it.type === 'duck' ? 'd' : 'j'; t === 'j' ? j++ : d++; row = t === last ? row + 1 : 1; last = t; mr = Math.max(mr, row); } } }); last = ''; }
  check('half jumps, half squats, at most 3 in a row, all kinds, sorted', j / (j + d) > 0.42 && j / (j + d) < 0.6 && mr <= 3 && kinds.size === 9 && order, `${j}/${d}, run ${mr}, ${kinds.size} kinds`);
}
{ // cues
  let n = 0, lo = 9, hi = 0, dup = 0; const ids = new Set();
  play({ seed: 5, limit: 300, onFrame(sim, ev) { for (const e of ev) if (e.type === 'cue') { n++; lo = Math.min(lo, e.eta); hi = Math.max(hi, e.eta); if (ids.has(e.id)) dup++; ids.add(e.id); } } });
  check('one cue per obstacle at about 1.5 s', n > 30 && dup === 0 && lo > 1.25 && hi <= 1.51, `${n} cues, eta ${f(lo)}-${f(hi)} s`);
}
{ // determinism
  const run = () => { let h = 0; const { sim } = play({ seed: 9, level: 'hard', limit: 150, bot: PROFILES.decent, fps: (i, r) => 1 / (18 + 60 * r()), onFrame(s, ev) { h = (h * 31 + Math.floor(s.runner.s * 1e6) + Math.floor(s.runner.y * 1e6) + ev.length + Math.floor(s.nap.gap * 1e6)) % 4294967291; } }); return h + ':' + sim.stats.hits + ':' + sim.stats.coins; };
  const a = run(), b = run(); check('deterministic', a === b, a);
}
{ // life cycle
  const r = rig({ bare: false }); r.run(20); const d = r.sim.stats.distance; r.ctl.state.cadence = 0; r.run(40); check('caught -> asleep', r.sim.phase === 'caught' && r.sim.runner.state === 'asleep' && r.sim.nap.gap === 0 && r.sim.runner.speed < 0.1);
  r.sim.revive(r.now); r.ctl.state.cadence = 2.6; r.run(3); check('revive keeps stats', r.sim.phase === 'running' && r.sim.stats.distance > d && r.sim.nap.gap > 20 && r.sim.stats.catches === 1);
  const h = r.sim.stats.hits; r.now += 60000; r.sim.resume(r.now); r.run(3); check('resume after a long pause is safe', r.sim.phase === 'running' && r.sim.stats.hits === h && r.sim.nap.gap > 20);
  const m = play({ seed: 4, minutes: 3, limit: 400 }); check('3 minute workout finishes', m.sim.phase === 'finished' && m.sim.runner.state === 'cheer' && Math.abs(m.sim.stats.active - 180) < 2 && m.sim.stats.paceSeries.length >= 35, `active ${f(m.sim.stats.active, 1)} s, jumps ${m.sim.stats.jumps}, squats ${m.sim.stats.squats}`);
}
{ // fairness: a perfect player is never hit
  let n = 0, hits = 0, runs = 0, where = []; const goal = quick ? 1500 : 10500, t = Date.now();
  const fpsList = [15, 24, 30, 60, 120, (i, r) => (r() < 0.01 ? 0.25 : 1 / 60), (i, r) => (r() < 0.02 ? 0.25 : 1 / 30)], levels = ['easy', 'steady', 'hard'];
  for (let k = 0; n < goal; k++) {
    const cadence = 1.6 + 2 * ((k * 0.618) % 1), delay = [60, 100, 140, 180, 220][k % 5], fps = fpsList[k % 7], level = levels[k % 3]; runs++;
    play({ seed: k + 1, level, fps, limit: 240, revive: true, bot: { ok: 1, jitter: 0, cadence, delay }, onFrame(sim, ev) { for (const e of ev) { if (e.type === 'clear') n++; if (e.type === 'hit') { hits++; n++; if (where.length < 8) where.push(`${e.kind} seed ${k + 1} cad ${f(cadence)} delay ${delay} fps#${k % 7} t ${f(sim.stats.time, 1)}`); } } } });
  }
  check('perfect player: no unfair hits', hits === 0, `${hits} hits in ${n} obstacles, ${runs} runs, ${f((Date.now() - t) / 1000, 1)} s`); where.forEach((w) => console.log('     ' + w));
}
{ // difficulty
  const N = quick ? 40 : 200, surv = (level, name, limit) => { let ok = 0, h = 0, c = 0; for (let i = 1; i <= N; i++) { const p = PROFILES[name]; const { sim } = play({ seed: i, level, limit, bot: { ...p, cadence: p.cadence * (0.92 + 0.16 * ((i * 0.618) % 1)), delay: 60 + ((i * 47) % 190) } }); if (sim.phase !== 'caught') ok++; h += sim.stats.hits; c += sim.stats.cleared; } return { ok: ok / N, h: h / N, c: c / N }; };
  const S = {}; for (const level of ['easy', 'steady', 'hard']) S[level] = surv(level, 'decent', 300);
  const w = surv('steady', 'walker', 120), str = (o) => `${f(o.ok * 100, 0)}% (hits ${f(o.h, 1)}, cleared ${f(o.c, 0)})`;
  check('decent player lasts 5 min on steady in >= 85%', S.steady.ok >= 0.85, `easy ${str(S.easy)}, steady ${str(S.steady)}, hard ${str(S.hard)}`);
  check('lazy walker is caught on steady', w.ok < 0.05, str(w));
}
{ // cost
  const r = rig({ bare: false }); r.run(5); const heap = () => { if (globalThis.gc) gc(); return process.memoryUsage().heapUsed; };
  const n = 60000, t = process.hrtime.bigint(), ctl = r.ctl; let maxItems = 0;
  let now = r.now; for (let i = 0; i < n; i++) { now += 16.667; r.sim.nap.gap = 30; r.sim.step(1 / 60, now, ctl); r.sim.drain(); if (r.sim.items.length > maxItems) maxItems = r.sim.items.length; if (i === 10000) r.h0 = heap(); }
  const ms = Number(process.hrtime.bigint() - t) / 1e6 / n, grow = (heap() - r.h0) / 1e6;
  check('step under 0.05 ms, bounded', ms < 0.05 && maxItems < 140 && r.sim.events.length === 0, `${f(ms * 1000, 1)} us per 60 fps step, max ${maxItems} items${globalThis.gc ? `, heap ${f(grow, 2)} MB over 14 min` : ''}`);
}
console.log(bad ? `${bad} FAILED` : 'all sim tests passed'); process.exit(bad ? 1 : 0);
