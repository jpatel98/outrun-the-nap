// Human-like players for the simulation. Usage: node tools/bot.mjs [level] [runs] [minutes] [profile]
import { makePath } from '../js/sim/path.js';
import { createSim } from '../js/sim/sim.js';
import { rng } from '../js/sim/course.js';
import { fileURLToPath } from 'node:url';

export const PROFILES = {
  perfect: { ok: 1, jitter: 0, cadence: 2.6, wobble: 0.05 },
  decent:  { ok: 0.95, jitter: 0.07, cadence: 2.4, wobble: 0.2, tire: 0.12 },
  tired:   { ok: 0.85, jitter: 0.1, cadence: 2.1, wobble: 0.3, tire: 0.35 },
  walker:  { ok: 0.95, jitter: 0.07, cadence: 1.15, wobble: 0.1 },
  clumsy:  { ok: 0.6, jitter: 0.13, cadence: 2.2, wobble: 0.2 },
  statue:  { ok: 0, jitter: 0, cadence: 0, wobble: 0 },
};

// A body: runs at a cadence, sees the course, decides, moves; the "camera" reports everything `delay` ms late.
export function makeBot(sim, o = {}) {
  const p = { ok: 1, jitter: 0, cadence: 2.6, wobble: 0.1, tire: 0, delay: 140, delayJitter: 20, dip: 0.45, squatHold: 0.35, seed: 1, cadenceAt: null, foresight: 0.3, ...o };
  const rnd = rng(p.seed * 13.7 + 5), gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
  const ctl = { state: { tracked: true, cadence: 0, gait: 'idle', crouch: 0, rise: 0, airborne: false, handsUp: 0, quality: 1 }, events: [], drain() { return this.events.splice(0); } };
  const later = [], hist = [];
  let last = null, stepPhase = 0, sm = 0, free = 0, jumpAt = -1, jumpEnd = -1, sqA = -1, sqB = -1, planId = 0, sqCount = 0;
  const log = { planned: new Map(), missed: new Set() };
  const depth = (t) => { // 0.22 s down, hold, 0.28 s up
    if (sqA < 0 || t < sqA || t > sqB + 280) return 0;
    const e = (x) => x * x * (3 - 2 * x);
    return t < sqA + 220 ? e((t - sqA) / 220) : t < sqB ? 1 : 1 - e((t - sqB) / 280);
  };
  function send(e) { e.at = e.t; later.push(e); }
  // body moves from `last` to `now`, in 5 ms ticks so the frame rate of the screen changes nothing
  function live(now, r) {
    for (let t = last === null ? now : last; t < now; t += 5) {
      const inAir = jumpAt >= 0 && t >= jumpAt && t < jumpEnd, d = depth(t), T = t / 1000;
      const base = p.cadenceAt ? p.cadenceAt(T) : p.cadence * (1 + p.wobble * 0.5 * Math.sin(T / 7 + p.seed)) * (1 - p.tire * Math.min(1, sim.stats.time / 300));
      const want = inAir || d > 0.15 ? base * p.dip : base;
      sm += (want - sm) * (want > sm ? 0.014 : 0.012); // ~0.4 s smoothing, like the detector
      if (!inAir && d < 0.2 && base > 0.2) { stepPhase += base * 0.005; if (stepPhase >= 1) { stepPhase -= 1; send({ type: 'step', t: t + p.delay, foot: 'L' }); } }
      hist.push(t + p.delay, sm < 0.05 ? 0 : sm, d, inAir ? 1 : 0);
      if (jumpAt >= 0 && t >= jumpAt && !ctl.jumped) { ctl.jumped = true; send({ type: 'jump', t0: jumpAt, t: jumpAt + p.delay + (rnd() - 0.5) * p.delayJitter, strength: clampS(1 + gauss() * 0.15) }); }
      if (sqA >= 0 && t >= sqA + 180 && sqCount) { sqCount = 0; send({ type: 'squat', t0: sqA, t: t + p.delay, depth: 1 }); }
      if (jumpEnd > 0 && t >= jumpEnd) { jumpAt = jumpEnd = -1; ctl.jumped = false; }
      if (sqB > 0 && t > sqB + 280) sqA = sqB = -1;
    }
    last = now;
  }
  const clampS = (x) => Math.max(0.7, Math.min(1.3, x));
  function decide(now) {
    const r = sim.runner;
    for (const it of sim.items) {
      if (it.type === 'coin' || it.state !== 'ahead' || it.id <= planId) continue;
      if (it.s < r.s) { planId = it.id; continue; }
      const v = Math.max(r.speed, 0.6), front = (it.s - r.s) / v, pass = it.len / v;
      const duck = it.type === 'duck';
      // jump so that the top of the real jump is over the middle; be down fully just before the bar
      const lead = duck ? 0.32 + 0.28 / v : 0.31 - pass / 2;
      if (front > lead + p.foresight || now < free) break;
      planId = it.id; log.planned.set(it.id, now);
      if (rnd() > p.ok) { // misses: does nothing, or moves far too late / too early
        log.missed.add(it.id);
        if (rnd() < 0.5) break;
      }
      const err = log.missed.has(it.id) ? 450 : gauss() * p.jitter * 1000;
      const t0 = Math.max(now, now + (front - lead) * 1000 + err);
      if (duck) { sqA = t0; sqB = t0 + 220 + Math.max(p.squatHold * 1000, (pass + 0.56 / v) * 1000 * 0.8 + 100); free = sqB + 120; sqCount = 1; }
      else { jumpAt = t0; jumpEnd = t0 + 480; ctl.jumped = false; free = jumpEnd + 60; }
      break;
    }
  }
  let hi = 0;
  return {
    ctl, log, p,
    look: decide, // after the frame has been drawn: react to what is on the screen now
    frame(now) {
      live(now);
      const S = ctl.state;
      while (hi + 4 < hist.length && hist[hi + 4] <= now) hi += 4;
      if (hist.length && hist[hi] <= now) { S.cadence = hist[hi + 1]; S.crouch = hist[hi + 2]; S.airborne = !!hist[hi + 3]; S.gait = S.cadence > 0.3 ? 'run' : 'idle'; }
      if (hi > 4000) { hist.splice(0, hi); hi = 0; }
      for (let i = 0; i < later.length;) if (later[i].at <= now) ctl.events.push(later.splice(i, 1)[0]); else i++;
    },
  };
}

// Plays one game without a screen. fps may be a number or a function (frame index, rnd) -> seconds.
export function play({ seed = 1, level = 'steady', minutes = 0, limit = 300, fps = 60, onFrame, bot = {}, revive = false } = {}) {
  const path = makePath(seed), sim = createSim({ seed, path, level, minutes }), b = makeBot(sim, { seed, ...bot }), r = rng(seed + 0.5);
  let now = 1000, i = 0, tDone = 0;
  while (sim.stats.time < limit) {
    const dt = typeof fps === 'function' ? fps(i++, r) : 1 / fps;
    now += dt * 1000;
    b.frame(now);
    sim.step(dt, now, b.ctl);
    b.ctl.drain();
    b.look(now);
    const ev = sim.drain();
    if (onFrame) onFrame(sim, ev, now, b, dt);
    if (sim.phase === 'caught' && revive) { sim.revive(now); continue; }
    if (sim.phase === 'caught' || sim.phase === 'finished') { if ((tDone += dt) > 1) break; }
    if (now > (limit + 120) * 1000) break;
  }
  return { sim, bot: b, now };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , level = 'steady', runs = '200', minutes = '5', who] = process.argv;
  for (const name of who ? [who] : Object.keys(PROFILES).filter((k) => k !== 'statue')) {
    const n = +runs, out = [];
    for (let i = 1; i <= n; i++) {
      const pr = PROFILES[name];
      const { sim } = play({ seed: i, level, limit: +minutes * 60, bot: { ...pr, cadence: pr.cadence * (0.92 + 0.16 * ((i * 0.618) % 1)), delay: 60 + ((i * 47) % 190) } });
      out.push({ t: sim.stats.time, ok: sim.phase !== 'caught', h: sim.stats.hits, c: sim.stats.cleared, d: sim.stats.distance, g: sim.nap.gap });
    }
    out.sort((a, b) => a.t - b.t);
    const avg = (k) => out.reduce((a, o) => a + o[k], 0) / n;
    console.log(`${level.padEnd(7)}${name.padEnd(8)} survive ${((100 * out.filter((o) => o.ok).length) / n).toFixed(0).padStart(3)}%  median ${out[n >> 1].t.toFixed(0)} s  hits ${avg('h').toFixed(1)}  cleared ${avg('c').toFixed(1)}  ${(avg('d') / (avg('t') || 1)).toFixed(1)} m/s  gap ${avg('g').toFixed(1)}`);
  }
}
