// The whole game, drawn in Node: a bot plays the real sim through the real scene. PNGs in /tmp/stage/. node tests/stage.look.mjs [quality] [portrait]
import { mkdirSync } from 'node:fs';
import { shot } from '../tools/softshot.mjs';
import { makePath } from '../js/sim/path.js';
import { createSim } from '../js/sim/sim.js';
import { createStage } from '../js/stage.js';
mkdirSync('/tmp/stage', { recursive: true });
const q = process.argv[2] || 'high', por = process.argv[3] === 'portrait', tag = q + (por ? '_p' : ''), size = por ? { w: 432, h: 936 } : { w: 960, h: 540 };
const path = makePath(3), sim = createSim({ seed: 3, path, level: 'steady' }), st = createStage({ path, quality: q, seed: 3 });
st.film.resize(size.w, size.h);
const ctl = { state: { tracked: true, cadence: 0, crouch: 0, airborne: false }, events: [] };
let now = 0, t = 0; const only = process.argv[4]?.split(',');
const snap = (n) => { if (!only || only.includes(n)) { const r = shot(st.scene, st.film.cam, `/tmp/stage/${tag}_${n}.png`, size); console.log(n, 's', sim.runner.s.toFixed(0), sim.runner.state, 'gap', sim.nap.gap.toFixed(1), r.tris); } };
function step(run = true) { const dt = 1 / 60; now += 1000 / 60; t += dt; if (run) { sim.step(dt, now, ctl); ctl.events.length = 0; for (const e of sim.drain()) st.fx.handle(e, sim); } st.update(dt, t, sim); }
st.film.set('title', true); sim.nap.gap = 7; for (let i = 0; i < 90; i++) step(false); snap('title');
sim.nap.gap = 26; st.film.set('play', true); ctl.state.cadence = 2.8;
let duckT = 0, done = {}; const seen = new Set();
for (let i = 0; i < 60 * 75; i++) {
  const c = sim.nextCue;
  if (c && c.type === 'jump' && c.eta < 0.2 && sim.runner.ground && !seen.has(c.id) && !(now > 42000 && now < 50000)) { seen.add(c.id); ctl.events.push({ type: 'jump', t0: now, t: now, strength: 1 }); }
  if (c && c.type === 'duck' && c.eta < 0.35) duckT = 0.7; duckT -= 1 / 60; ctl.state.crouch = duckT > 0 ? 1 : 0;
  if (now > 66000) ctl.state.cadence = 0;
  step();
  if (c && c.eta < 1.2 && !done['near_' + c.kind]) { done['near_' + c.kind] = 1; snap('near_' + c.kind); }
  if (sim.runner.y > 0.6 && !done.jump) { done.jump = 1; snap('jump'); }
  if (sim.runner.crouch > 0.9 && !done.duck) { done.duck = 1; snap('duck'); }
  if (sim.runner.state === 'stumble' && !done.hit) { done.hit = 1; for (let k = 0; k < 8; k++) step(); snap('hit'); }
  if (i % 900 === 899) snap('run' + (i / 60 | 0));
  if (sim.nap.gap < 6 && !done.danger) { done.danger = 1; snap('danger'); }
  if (sim.phase === 'caught') { st.film.set('caught'); for (let k = 0; k < 200; k++) step(); snap('caught'); break; }
}
