// Movement detector: unit checks + benchmark table.
//   node tests/motion.test.mjs                 quick (about a minute)
//   node tests/motion.test.mjs --full          every condition, more trials, with and without calibration
//   node tests/motion.test.mjs --full --holdout   seeds that are never used for tuning
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import { createBody, makeRng } from '../js/motion/simbody.js';
import { createDetector } from '../js/motion/detector.js';
import { sweep, head, row, add, pct, calibrate, makePlayer, makeCamera } from './motion.bench.mjs';

// Another person or a confused model takes over the skeleton now and then.
const teleports = (body, r) => { const e = body.finish() / 1000; for (let t = 2; t < e; t += r.range(4, 9)) body.glitch({ t, d: r.pick([0.04, 0.1, 0.3, 0.8]), dx: r.range(-0.35, 0.35), dy: r.range(-0.2, 0.1), s: r.range(0.6, 1.3) }); };
const CONDS = {
  'baseline (20-60 fps, med)': {}, 'noise low': { body: { noise: 'low' } }, 'noise high': { body: { noise: 'high' } },
  'fps 12': { body: { fps: 12 } }, 'fps 20': { body: { fps: 20 } }, 'fps 30': { body: { fps: 30 } }, 'fps 60': { body: { fps: 60 } },
  'camera desk': { camera: 'desk' }, 'camera floor': { camera: 'floor' }, 'camera shelf': { camera: 'shelf' }, 'phone portrait': { camera: 'portrait' },
  'close 1.5 m': { camera: 'close' }, 'far 3.4 m': { camera: 'far' }, 'height 1.45': { body: { height: 1.45 } }, 'height 1.95': { body: { height: 1.95 } },
  'weak jumper 15-18 cm': { player: 'weak' }, 'strong jumper': { player: 'strong' }, 'heavy, 10 cm bob': { player: 'heavy' },
  'legs hidden': { body: { hideLegs: true } }, 'hips + legs hidden': { body: { hideHips: true } },
  'dropouts 6%': { body: { dropRate: 0.06 } }, 'L/R swaps 5%': { body: { swapRate: 0.05 } }, 'slow model 80 ms': { body: { lagMs: 80 } },
  'teleports': { glitch: teleports }, 'odd moves': { odd: true },
};

if (!isMainThread) {
  parentPort.on('message', ({ name, n, seed, profile }) => {
    const s = sweep(name, { profile, ...CONDS[name] }, n, seed);
    for (const o of [s.tot, ...Object.values(s.by)]) for (const k of ['name', 'body', 'player', 'seed']) delete o[k];
    parentPort.postMessage({ name, profile, tot: s.tot, by: s.by });
  });
} else {
  let failed = 0;
  const ok = (cond, name, info = '') => { if (!cond) failed++; console.log((cond ? '  ok   ' : '  FAIL ') + name + (info !== '' ? '  (' + info + ')' : '')); };
  const go = (script, o = {}, profile) => { const b = createBody({ seed: 5, ...o }), d = createDetector(); if (profile) d.setProfile(profile); b.play(script); const ev = [], tr = []; for (const f of b.frames()) { d.push(f); ev.push(...d.drain()); tr.push([f.t, { ...d.state }]); } return { b, d, ev, tr, n: (type) => ev.filter((e) => e.type === type).length }; };
  const over = (seeds, f) => { let s = 0; for (let i = 1; i <= seeds; i++) s += f(i); return s; };

  console.log('unit checks');
  const st = (d) => ({ do: 'stand', d });
  ok(over(20, (seed) => go([st(1), { do: 'handsup', d: 1.7 }, st(1.5)], { seed }).n('handsup')) === 20, 'hands up for 1 s fires once');
  ok(over(20, (seed) => go([st(1), { do: 'handsup', d: 0.5 }, st(1), { do: 'jump', h: 0.3, armUp: 170 }, st(1)], { seed }).n('handsup')) === 0, 'short reach or arms in a jump is no hands-up');
  const hu = over(20, (seed) => { const r = go([st(1), { do: 'handsup', d: 2 }, st(1), { do: 'handsup', d: 2 }, st(1)], { seed }); return r.n('jump') + r.n('squat') + r.n('step'); });
  ok(hu <= 1, 'raising the hands makes no jump, squat or step', hu);

  { // body leaves and comes back
    const b = createBody({ seed: 9 }), d = createDetector(), ev = []; b.play([st(8)]);
    for (const f of b.frames()) { if (f.t > 3000 && f.t < 5000) f.lm = null; d.push(f); ev.push(...d.drain()); }
    const lost = ev.find((e) => e.type === 'lost'), found = ev.filter((e) => e.type === 'found')[1];
    ok(lost && lost.t > 3600 && lost.t < 3900, 'lost after ~700 ms', lost && Math.round(lost.t - 3000));
    ok(found && found.t > 5200 && found.t < 5500, 'found after ~300 ms', found && Math.round(found.t - 5000));
    ok(!ev.some((e) => e.type === 'jump' || e.type === 'squat'), 'no jump from leaving the picture');
  }
  { // 400 ms holes while running
    let j = 0, l = 0; for (let seed = 1; seed <= 20; seed++) { const b = createBody({ seed }), d = createDetector(); b.play([st(1), { do: 'run', cadence: 2.7, d: 9 }]); for (const f of b.frames()) { if (f.t % 2000 < 400) f.lm = null; d.push(f); for (const e of d.drain()) { if (e.type === 'jump') j++; if (e.type === 'lost') l++; } } }
    ok(j <= 1 && l === 0, 'blackouts of 0.4 s while running', `${j} jumps, ${l} lost`);
  }
  { // crouch follows the body, stays near zero while running
    const lag = [], leak = []; let deep = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const r = go([st(1), { do: 'squat', depth: 0.36, exact: 1, hold: 0.8, over: 0 }, st(1), { do: 'run', d: 4, cadence: 2.8, bob: 0.06 }, st(0.5)], { seed }), q = r.b.truth.squats[0], run = r.b.truth.actions.find((a) => a.do === 'run');
      const half = r.tr.find((x) => x[1].crouch > 0.5); if (half) { let t = q.t0; while (r.b.pose(t).hipRise > -0.19) t += 0.005; lag.push(half[0] - t * 1000); }
      deep += r.tr.some((x) => x[1].crouch > 0.9) ? 1 : 0; for (const x of r.tr) if (x[0] > run.t0 * 1000 + 300 && x[0] < run.t1 * 1000) leak.push(x[1].crouch);
    }
    ok(pct(lag, 0.5) < 80 && deep >= 14, 'crouch follows the squat', `half depth ${Math.round(pct(lag, 0.5))} ms late, full depth ${deep}/15`);
    ok(pct(leak, 0.95) < 0.12, 'crouch stays down while running', `p95 ${pct(leak, 0.95).toFixed(2)}`);
  }
  { // strength
    const s = (h) => { const l = []; for (let seed = 1; seed <= 25; seed++) for (const e of go([st(1), { do: 'jump', h, exact: 1 }, st(1)], { seed }, { calibrated: true, jump: 0.32, squat: 0.35 }).ev) if (e.type === 'jump') l.push(e.strength); return pct(l, 0.5); };
    const a = s(0.17), b = s(0.27), c = s(0.42); ok(a < b && b < c && a > 0.6 && c <= 1.3, 'strength grows with the jump', [a, b, c].map((x) => x.toFixed(2)).join(' < '));
  }
  { // calibration with all sorts of people, and people who do the wrong thing
    let done = 0, sane = 0, time = []; const N = 40;
    for (let s = 0; s < N; s++) { const r = makeRng(s + 501), p = makePlayer(r, ['', 'weak', 'strong', 'heavy'][s % 4]), c = calibrate(p, { height: p.height, ...makeCamera(r), fps: r.pick([15, 30, 60]), noise: r.pick(['low', 'med', 'high']), hideLegs: s % 5 === 0, seed: s + 1 }); if (c.done) { done++; time.push(c.t); const q = c.profile.jump / (p.jump + 0.05); if (q > 0.7 && q < 1.6) sane++; } }
    ok(done === N && sane >= N * 0.95, 'guided calibration completes', `${done}/${N}, median ${(pct(time, 0.5) / 1000).toFixed(0)} s, believable ${sane}`);
    const r = makeRng(3), p = makePlayer(r), hopper = calibrate(p, { seed: 3 }, undefined, { run: () => ({ do: 'hop', rate: 2.2, h: 0.07, d: 60 }), jump: () => [{ do: 'hop', rate: 2.2, h: 0.06, d: 3 }, { do: 'jump', h: 0.3 }, { do: 'stand', d: 1 }, { do: 'jump', h: 0.3 }, { do: 'stand', d: 1 }], squat: () => [{ do: 'squat', depth: 0.3 }, { do: 'stand', d: 0.8 }] });
    ok(hopper.done && hopper.profile.jump > 0.2, 'hopping on during the jump stage does not spoil the profile', hopper.profile.jump.toFixed(2));
    const d = createDetector(), b = createBody({ seed: 4 }); d.startCalibration(); let skips = 0; for (let t = 0; t < 20000; t += 33) { d.push(b.frame(t)); if (d.calib.since > 2500 && d.calib.stage !== 'done') { d.skipStage(); skips++; } }
    const q = JSON.parse(JSON.stringify(d.getProfile())); ok(d.calib.stage === 'done' && q.jump === 0.3 && q.squat === 0.34, 'every stage can be skipped, defaults stay', `${skips} skips`);
  }
  { // framing advice
    const f = (o) => { const r = go([st(1.5)], o); return r.d.framing.problem; };
    ok(f({ distance: 6, fov: 60 }) === 'too_far', 'framing: too far'); ok(['too_close', 'legs_hidden'].includes(f({ distance: 0.9, fov: 45 })), 'framing: too close', f({ distance: 0.9, fov: 45 }));
    ok(f({ distance: 3, fov: 50 }) === null, 'framing: fine'); ok(f({ hideLegs: true }) === 'legs_hidden', 'framing: legs hidden');
    const b = createBody({ seed: 2 }), d = createDetector(); b.glitch({ t: 0, d: 9, dx: -0.36 }); for (let t = 0; t < 1500; t += 33) d.push(b.frame(t)); ok(d.framing.problem === 'off_left', 'framing: off to the side');
  }
  { // live use: interrupt a run with a jump, as the demo mode does
    const b = createBody({ seed: 8, latencyMs: 80 }), d = createDetector(); b.play({ do: 'run', cadence: 2.7, d: 1e9 }); let j = 0, s = 0, q = 0;
    for (let t = 0; t < 60000; t += 16.7) { if (Math.floor(t / 4000) !== Math.floor((t - 16.7) / 4000) && t > 1000) b.interrupt([q++ % 2 ? { do: 'squat', depth: 0.35 } : { do: 'jump', h: 0.3 }, { do: 'run', cadence: 2.7, d: 1e9 }]); d.push(b.frame(t + 5e5)); for (const e of d.drain()) { if (e.type === 'jump') j++; if (e.type === 'squat') s++; } }
    ok(j === 7 && s === 7, 'live demo body', `${j} jumps, ${s} squats of 7 + 7`);
  }
  { // speed
    const b = createBody({ seed: 6, fps: 30 }); b.play([st(1), { do: 'run', d: 40 }, { do: 'jump' }, { do: 'squat' }]); const fr = [...b.frames()], d = createDetector();
    for (const f of fr) d.push(f); d.reset(); const t0 = performance.now(); for (const f of fr) d.push(f); const ms = (performance.now() - t0) / fr.length;
    ok(ms < 0.1, 'push() is cheap', `${(ms * 1000).toFixed(0)} us per frame`);
  }

  const full = process.argv.includes('--full'), hold = process.argv.includes('--holdout');
  const n = full ? 240 : 45, seed = hold ? 9000001 : 1000, jobs = [];
  const quick = ['baseline (20-60 fps, med)', 'noise high', 'fps 12', 'camera floor', 'weak jumper 15-18 cm', 'heavy, 10 cm bob', 'legs hidden', 'dropouts 6%', 'odd moves'];
  for (const profile of ['none', 'calibrated']) for (const name of full ? Object.keys(CONDS) : quick) jobs.push({ name, profile, n: name.startsWith('base') ? n * 3 : n, seed });
  const res = {}; let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, os.cpus().length) }, () => new Promise((done, bad) => {
    const w = new Worker(new URL(import.meta.url)); const give = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else { w.terminate(); done(); } };
    w.on('message', (m) => { res[m.profile + m.name] = m; give(); }); w.on('error', bad); give();
  })));
  for (const profile of ['none', 'calibrated']) {
    console.log(`\n${profile === 'none' ? 'WITHOUT calibration' : 'WITH guided calibration'}${hold ? ' (held-out seeds)' : ''}\n${head}`);
    for (const j of jobs) if (j.profile === profile) console.log(row(j.name, res[profile + j.name].tot));
    const b = res[profile + 'baseline (20-60 fps, med)']; console.log('  baseline by script'); for (const k in b.by) console.log(row('  ' + k, b.by[k]));
    const a = b.tot, all = {}; add(all, a);
    const still = add(add(add({}, b.by['run steady']), b.by['high knees']), b.by['hop steady']);
    console.log(`\ntargets, ${profile}`);
    ok(a.hit / a.jumps >= 0.97, 'jump recall >= 97%', (100 * a.hit / a.jumps).toFixed(1) + '%');
    ok(still.fj / still.runMin <= 0.3, 'false jumps <= 0.3 per minute of running or hopping', (still.fj / still.runMin).toFixed(2));
    ok(a.fj / a.min <= 0.2, 'false jumps <= 0.2 per minute overall', (a.fj / a.min).toFixed(2));
    ok(a.sq / a.squats >= 0.97, 'squat recall >= 97%', (100 * a.sq / a.squats).toFixed(1) + '%');
    ok(pct(a.lat, 0.5) <= 130 && pct(a.lat, 0.95) <= 200, 'jump latency p50 <= 130 ms', `p50 ${pct(a.lat, 0.5).toFixed(0)}, p95 ${pct(a.lat, 0.95).toFixed(0)}`);
    ok(Math.abs(a.stepsGot / a.steps - 1) <= 0.08, 'steps within 8%', (100 * (a.stepsGot / a.steps - 1)).toFixed(1) + '%');
    ok(pct(a.start, 0.5) <= 1000 && pct(a.stop, 0.5) <= 900, 'pace appears within 1 s, gone within 0.9 s', `${pct(a.start, 0.5).toFixed(0)} / ${pct(a.stop, 0.5).toFixed(0)} ms, p90 ${pct(a.start, 0.9).toFixed(0)} / ${pct(a.stop, 0.9).toFixed(0)}`);
    ok(a.holdBad / a.holdN <= 0.03, 'pace held through jumps and squats', `${a.holdBad} drops in ${a.holdN}`);
  }
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
}
