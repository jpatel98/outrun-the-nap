// Benchmark library for the movement detector: random players x cameras x sensors x movement scripts, scored against ground truth.
import { createBody, makeRng } from '../js/motion/simbody.js';
import { createDetector } from '../js/motion/detector.js';

export function makePlayer(r, kind) {
  const p = { height: r.range(1.45, 1.95), jump: r.range(0.2, 0.4), squat: r.range(0.26, 0.45), bob: r.range(0.035, 0.075), hop: r.range(0.04, 0.09), knee: r.range(0.35, 0.8), lift: r.range(0.1, 0.26), cad: r.range(2.2, 3.0) };
  if (kind === 'weak') { p.jump = r.range(0.15, 0.18); p.squat = r.range(0.2, 0.27); p.bob = r.range(0.03, 0.05); p.hop = r.range(0.035, 0.055); }
  if (kind === 'strong') { p.jump = r.range(0.4, 0.5); p.squat = r.range(0.42, 0.55); }
  if (kind === 'heavy') { p.jump = r.range(0.2, 0.32); p.bob = r.range(0.09, 0.105); p.hop = r.range(0.08, 0.1); }
  return p;
}
export function makeCamera(r, kind) {
  const c = { distance: r.range(1.9, 3.3), aspect: 16 / 9, fov: r.range(44, 56), camHeight: r.range(0.7, 1.1), camTilt: 'auto' };
  const mode = kind || r.pick(['desk', 'desk', 'floor', 'shelf', 'portrait']);
  if (mode === 'floor') { c.camHeight = r.range(0.05, 0.2); c.aspect = r.pick([9 / 16, 16 / 9]); c.fov = c.aspect < 1 ? r.range(62, 72) : r.range(46, 56); }
  if (mode === 'shelf') { c.camHeight = r.range(1.35, 1.75); }
  if (mode === 'portrait') { c.aspect = 9 / 16; c.fov = r.range(62, 72); c.distance = r.range(1.6, 2.8); c.camHeight = r.range(0.4, 1.1); }
  if (mode === 'close') { c.distance = r.range(1.45, 1.75); c.fov = r.range(42, 48); }
  if (mode === 'far') { c.distance = r.range(3.2, 3.6); }
  return c;
}

const J = (p, x = {}) => ({ do: 'jump', h: p.jump, ...x }), Sq = (p, x = {}) => ({ do: 'squat', depth: p.squat, ...x });
const Run = (p, d, x = {}) => ({ do: 'run', cadence: p.cad, bob: p.bob, knee: p.knee, lift: p.lift, d, ...x });
const Hop = (p, r, d, x = {}) => ({ do: 'hop', rate: r.range(1.8, 2.8), h: p.hop, d, ...x });
const stand = (r) => ({ do: 'stand', d: r.range(0.6, 1.6) });
const rep = (n, f) => Array.from({ length: n }, f).flat();

export const scripts = {
  'run steady': (p, r) => [stand(r), Run(p, 9, { cadence: r.range(1.8, 3.4) }), stand(r), Run(p, 7, { cadence: r.range(1.8, 3.4) }), stand(r)],
  'high knees': (p, r) => [stand(r), Run(p, 12, { knee: 0.95, lift: r.range(0.25, 0.42), cadence: r.range(2, 3.2) }), stand(r)],
  'hop steady': (p, r) => [stand(r), Hop(p, r, 8), stand(r), Hop(p, r, 6), stand(r)],
  'jump from standing': (p, r) => rep(6, () => [stand(r), J(p)]),
  'jump from running': (p, r) => [stand(r), ...rep(6, () => [Run(p, r.range(1.8, 4), { cadence: r.range(2, 3.3) }), J(p, { h: p.jump * 0.88, dip: r.range(0.08, 0.18), td: r.range(0.14, 0.24) })]), Run(p, 2), stand(r)],
  'jump from hopping': (p, r) => [stand(r), ...rep(5, () => [Hop(p, r, r.range(2, 4), { h: Math.min(p.hop, p.jump * 0.42) }), J(p, { dip: r.range(0.1, 0.2), td: r.range(0.14, 0.24) })]), Hop(p, r, 2), stand(r)],
  'squats': (p, r) => rep(6, () => [stand(r), Sq(p)]),
  'squat from running': (p, r) => [stand(r), ...rep(5, () => [Run(p, r.range(1.8, 3.5)), Sq(p)]), Run(p, 2), stand(r)],
  'jump then squat': (p, r) => [stand(r), ...rep(5, () => [Run(p, r.range(1.5, 2.5)), J(p), Sq(p, { hold: r.range(0.1, 0.5) })]), stand(r)],
  'squat then jump': (p, r) => [stand(r), ...rep(5, () => [Run(p, r.range(1.5, 2.5)), Sq(p), J(p)]), stand(r)],
  'jump squats': (p, r) => rep(6, () => [stand(r), { do: 'jumpsquat', depth: p.squat, h: p.jump * 0.85, hold: r.range(0, 0.35) }]),
  'fast stand-ups': (p, r) => rep(7, () => [{ do: 'stand', d: r.range(0.3, 0.8) }, Sq(p, { up: 0.2, down: 0.4, hold: r.range(0, 0.3), over: 0.03 })]),
  'game mix': (p, r) => [stand(r), ...rep(7, () => [Run(p, r.range(2, 4.5), { cadence: p.cad * r.range(0.8, 1.2) }), r.pick([J(p, { h: p.jump * 0.92 }), J(p), Sq(p), Sq(p, { hold: 0.6 })])]), Run(p, 2), stand(r)],
  'walk about': (p, r) => { const a = r.range(0.4, 0.9), b = r.range(-0.4, 0.4); return [stand(r), { do: 'walk', dx: b, dz: a, d: r.range(1.2, 2.5) }, stand(r), { do: 'walk', dx: -b, dz: -a, d: r.range(1.2, 2.5) }, stand(r), { do: 'walk', dx: 0, dz: a, d: r.range(1.2, 2) }, Run(p, 3), J(p), Sq(p), stand(r), { do: 'walk', dx: 0, dz: -a, d: r.range(1.2, 2) }, stand(r)]; },
  'lean and wave': (p, r) => [stand(r), { do: 'lean', ang: r.range(15, 35), d: 4 }, { do: 'wave', d: 4, both: r() < 0.5, rate: r.range(1, 2.4) }, { do: 'lean', ang: r.range(12, 25), d: 3, side: true }, { do: 'handsup', d: 1.6 }, stand(r), J(p), stand(r), Sq(p), stand(r)],
};

// Moves outside the main set. Two constants (longest step period, landing dwell) were adjusted after looking at these.
export const oddScripts = {
  'chair and floor': (p, r) => [stand(r), { do: 'squat', depth: 0.45, hold: 3, lean: 42 }, stand(r), { do: 'lean', ang: 72, d: 3.2 }, stand(r), { do: 'tiptoe', d: 0.6 }, stand(r), { do: 'tiptoe', d: 0.8, reach: true }, stand(r), J(p), stand(r)],
  'run and drift': (p, r) => { const z = r.range(0.4, 0.8), x = r.range(-0.4, 0.4); return [stand(r), Run(p, 4, { dz: z, dx: x }), J(p), Run(p, 5, { dz: -z, dx: -x }), J(p), Run(p, 3, { dz: z }), Sq(p), Run(p, 4, { dz: -z }), stand(r)]; },
  'lazy jumps in a run': (p, r) => [stand(r), ...rep(6, () => [Run(p, r.range(2, 4)), J(p, { h: Math.max(0.13, p.jump * 0.68), dip: 0.09, td: 0.13 })]), Run(p, 2), stand(r)],
  'jumping jacks': (p, r) => [stand(r), { do: 'hop', rate: r.range(1.1, 1.5), h: 0.07, d: 8 }, stand(r), J(p), stand(r)],
  'sprint bursts': (p, r) => [stand(r), ...rep(4, () => [Run(p, 3, { cadence: r.range(3.1, 3.5), bob: 0.08, knee: 0.9 }), Run(p, 2.5, { cadence: 1.9 })]), J(p), Run(p, 2), stand(r)],
  'back to back jumps': (p, r) => [stand(r), ...rep(3, () => [J(p), J(p), J(p), stand(r)])],
};

export function score(body, det, opt = {}) {
  const ev = [], trace = [];
  let cost = 0, n = 0;
  for (const f of body.frames()) {
    const a = opt.time ? performance.now() : 0; det.push(f); if (opt.time) { cost += performance.now() - a; } n++;
    for (const e of det.drain()) ev.push({ ...e, at: f.t });
    trace.push([f.t, det.state.cadence, det.state.airborne, det.state.crouch, det.state.gait]);
    if (opt.onFrame) opt.onFrame(f, det);
  }
  const T = body.truth, R = { jumps: 0, hit: 0, fj: 0, lat: [], t0err: [], squats: 0, sq: 0, fs: 0, sqLat: [], steps: 0, stepsGot: 0, cadErr: [], start: [], stop: [], min: body.endTime / 60000, fjAt: [], missAt: [], fsAt: [], sqMissAt: [], cost, n, lost: 0, holdBad: 0, holdN: 0, runMin: 0, hands: 0, idleMin: 0, idleSteps: 0 };
  const je = ev.filter((e) => e.type === 'jump'), used = new Set();
  for (const j of T.jumps) {
    if (opt.after && j.t0 * 1000 < opt.after) continue;
    R.jumps++;
    const e = je.find((q) => !used.has(q) && q.t > j.t0 * 1000 - 130 && q.t < j.t1 * 1000);
    if (e) { used.add(e); R.hit++; R.lat.push(e.t - j.t0 * 1000); R.t0err.push(e.t0 - j.t0 * 1000); } else R.missAt.push(j.t0);
  }
  for (const e of je) if (!used.has(e) && !(opt.after && e.t < opt.after)) { R.fj++; R.fjAt.push(e.t / 1000); }
  const se = ev.filter((e) => e.type === 'squat'), us = new Set();
  for (const q of T.squats) {
    if (opt.after && q.t0 * 1000 < opt.after) continue;
    const e = se.find((s) => !us.has(s) && s.t > q.t0 * 1000 && s.t < q.t1 * 1000 + 350);
    if (q.kind === 'jumpsquat') { if (e) us.add(e); continue; }
    R.squats++;
    if (e) { us.add(e); R.sq++; R.sqLat.push(e.t - q.t0 * 1000); } else R.sqMissAt.push(q.t0);
  }
  for (const e of se) if (!us.has(e) && !(opt.after && e.t < opt.after)) { R.fs++; R.fsAt.push(e.t / 1000); }
  const steps = ev.filter((e) => e.type === 'step');
  for (const a of T.actions) if (a.do === 'run' || a.do === 'hop') {
    const s0 = a.t0 * 1000, s1 = (a.t1 ?? body.endTime / 1000) * 1000;
    if (opt.after && s0 < opt.after) continue;
    R.runMin += (s1 - s0) / 60000;
    const tr = T.steps.filter((s) => s.t * 1000 >= s0 - 1 && s.t * 1000 < s1 - 1 && s.kind === a.do && !T.jumps.some((j) => s.t > j.t0 && s.t < j.t1 + 0.3));   // the landing of a jump is not a step
    R.steps += tr.length; R.stepsGot += steps.filter((e) => e.t >= s0 && e.t < s1 + 120 && !T.jumps.some((j) => e.t > j.t0 * 1000 && e.t < j.t1 * 1000 + 300)).length;
    if (tr.length > 5) {
      const mul = a.do === 'hop' ? 1.4 : 1, cad = (tr.length - 1) / (tr[tr.length - 1].t - tr[0].t) * mul;
      for (const q of trace) if (q[0] > s0 + 1600 && q[0] < s1) R.cadErr.push(Math.abs(q[1] - cad) / cad);
      const i = T.actions.indexOf(a), prev = T.actions[i - 1], next = T.actions[i + 1];
      if (!prev || prev.do === 'stand') { const q = trace.find((x) => x[0] > s0 && x[1] > 0.6 * cad); R.start.push(q ? q[0] - s0 : 3000); }
      if (next && next.do === 'stand') { const q = trace.find((x) => x[0] > s1 && x[1] === 0); if (q && q[0] < s1 + 3000) R.stop.push(q[0] - s1); }
      if (next && ['jump', 'squat'].includes(next.do) && s1 - s0 > 1500) { const e1 = Math.min(next.t1, T.actions[i + 2]?.t0 ?? 1e9) * 1000; R.holdN++; if (trace.some((x) => x[0] > s1 && x[0] < e1 + 500 && x[1] < cad * 0.5)) R.holdBad++; }
    }
  }
  for (const a of T.actions) if (['stand', 'lean', 'wave', 'handsup', 'squat', 'jump', 'jumpsquat'].includes(a.do) && !(opt.after && a.t0 * 1000 < opt.after)) {
    const p = T.actions[T.actions.indexOf(a) - 1]; if (p && ['run', 'hop', 'walk'].includes(p.do) && a.t1 - a.t0 < 1.2) continue;
    const s0 = a.t0 * 1000 + (p ? 1000 : 0), s1 = (a.t1 ?? 0) * 1000; if (p && p.idleNo) continue;
    if (p && ['run', 'hop', 'walk'].includes(p.do) && a.do !== 'stand') { a.idleNo = true; continue; }
    R.idleMin += Math.max(0, s1 - s0) / 60000; R.idleSteps += steps.filter((e) => e.t > s0 && e.t < s1).length;
  }
  R.lost = ev.filter((e) => e.type === 'lost').length; R.hands = ev.filter((e) => e.type === 'handsup').length;
  R.ev = ev;
  return R;
}

export const add = (a, b) => { for (const k in b) if (k !== 'ev') a[k] = Array.isArray(b[k]) ? (a[k] || []).concat(b[k]) : (a[k] || 0) + b[k]; return a; };
export const pct = (l, q) => { if (!l || !l.length) return NaN; const s = [...l].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (l) => (l && l.length ? l.reduce((x, y) => x + y, 0) / l.length : NaN);
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-');
export const head = 'condition'.padEnd(26) + ['jumps', 'recall%', 'FJ/min', 'lat50', 'lat95', 't0err', 'squats', 'recall%', 'FS/min', 'steps%', 'cadErr%', 'start', 'stop', 'holdBad', 'idleSt/m'].map((s) => s.padStart(8)).join('');
export const row = (name, a) => name.padEnd(26) + [a.jumps, f(100 * a.hit / a.jumps), f(a.fj / a.min, 2), f(pct(a.lat, 0.5), 0), f(pct(a.lat, 0.95), 0), f(mean(a.t0err), 0), a.squats, f(100 * a.sq / a.squats), f(a.fs / a.min, 2), f(100 * (a.stepsGot / a.steps - 1)), f(100 * mean(a.cadErr)), f(pct(a.start, 0.5), 0), f(pct(a.stop, 0.5), 0), a.holdBad + '/' + a.holdN, f(a.idleSteps / a.idleMin, 1)].map((s) => String(s).padStart(8)).join('');

/** One random trial. cond: overrides { player, camera, body, script, profile:'none'|'ideal'|'calibrated' } */
export function trial(seed, cond = {}, opt = {}) {
  const r = makeRng(seed);
  const p = makePlayer(r, cond.player), cam = makeCamera(r, cond.camera);
  const book = cond.odd ? oddScripts : scripts, names = cond.scripts || Object.keys(book), name = names[seed % names.length];
  const body = createBody({ height: p.height, ...cam, fps: r.pick([20, 30, 30, 30, 60]), fpsJitter: 0.35, noise: 'med', seed, wander: 0.08, lagMs: r.range(10, 45), dropRate: 0.004, swapRate: 0.004, ...(cond.body || {}) });
  const det = createDetector(opt.det);
  const script = book[name](p, r);
  if (cond.profile === 'ideal') det.setProfile({ calibrated: true, jump: p.jump + 0.04, squat: p.squat, runBob: p.bob * 0.7 });
  if (cond.profile === 'calibrated') {             // a real guided calibration first, by the same person in front of the same camera
    const c = calibrate(p, { ...body.opts, seed: seed + 5e6 }, opt.det);
    det.setProfile(c.profile); if (!c.done) R0.uncal++;
  }
  body.play(script);
  if (cond.glitch) cond.glitch(body, r);
  const R = score(body, det, opt);
  R.name = name; R.seed = seed; R.player = p; R.body = body;
  return R;
}
export const R0 = { uncal: 0 };
/** A person who follows the on-screen prompts of the guided calibration, with a human delay. */
export function calibrate(p, bodyOpts, detOpts, moves) {
  const body = createBody({ fpsJitter: 0, ...bodyOpts }), det = createDetector(detOpts), r = makeRng(bodyOpts.seed + 3), at = {};
  const act = moves || { run: () => Run(p, 60), jump: () => [J(p), { do: 'stand', d: r.range(0.6, 1.2) }], squat: () => [Sq(p), { do: 'stand', d: r.range(0.5, 1) }], done: () => ({ do: 'stand', d: 1 }) };
  body.play({ do: 'stand', d: 60 }); det.startCalibration();
  let stage = 'frame', due = -1, events = [];
  for (let t = 0; t < 60000; t += 1000 / body.opts.fps * r.range(0.7, 1.3)) {
    det.push(body.frame(t)); events.push(...det.drain());
    const s = det.calib.stage;
    if (s !== stage) { at[s] = t; stage = s; due = t + r.range(500, 1000); }
    if (s === 'done') return { profile: det.getProfile(), done: true, t, at, det, body, events };
    if (due > 0 && t > due && act[s]) { due = -1; body.interrupt({ do: 'stand', d: 0.05 }).play(act[s]()); }
    else if (due < 0 && body.idle && (s === 'jump' || s === 'squat')) body.interrupt([]).play(act[s]());
  }
  return { profile: det.getProfile(), done: false, at, det, body, events };
}
export function sweep(label, cond, n, seed0, opt = {}) {
  const tot = {}, by = {};
  for (let i = 0; i < n; i++) { const R = trial(seed0 + i, cond, opt); add(tot, R); add(by[R.name] ||= {}, R); if (opt.log && (R.fj || R.missAt.length || R.fs || R.sqMissAt.length)) opt.log(R); }
  return { label, tot, by };
}
