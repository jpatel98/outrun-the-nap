// Outrun the Nap: ties the camera, the movement reading, the physics, the picture and the page together.
import * as THREE from 'three';
import { createStage } from './stage.js';
import { makePath } from './sim/path.js';
import { createSim } from './sim/sim.js';
import { createSharedCourse } from './sim/course.js';
import { createDetector } from './motion/detector.js';
import { createBody } from './motion/simbody.js';
import { createTracker } from './cam/tracker.js';
import { createOverlay } from './cam/overlay.js';
import { createPair } from './cam/pair.js';
import { createAudio } from './audio.js';
import { createKeys } from './keys.js';
import { C } from './config.js';

const $ = (id) => document.getElementById(id), show = (el, v) => { el.hidden = !v; };
const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem('otn.' + k)); return v ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('otn.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const params = new URLSearchParams(location.search), DEMO = params.has('demo'); // ?demo=2 is two pretend players
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, touch = matchMedia('(pointer: coarse)').matches;
const set = { level: 'steady', minutes: 5, gfx: 'auto', model: 'lite', players: 1, music: true, sound: true, ...store.get('set', {}) };
const save = () => store.set('set', set);
const quality = params.get('gfx') || (set.gfx !== 'auto' ? set.gfx : touch ? 'low' : (navigator.hardwareConcurrency || 8) <= 4 ? 'med' : 'high');

// ---- picture ------------------------------------------------------------------------------------------------
// Everything that one player has. Alone, only the first is used. Two race over the same course on a split screen, each with their own Nap.
let renderer, seed = 3, duo = false, splitOn = false; // duo: two are playing. splitOn: and the picture is split, from the first countdown until the title
const audio = createAudio();
const player = (i) => ({ i, name: `Player ${i + 1}`, tint: [[255, 138, 92], [110, 178, 255]][i], det: createDetector(), keys: createKeys(window), ctl: null, path: null, sim: null, stage: null, ui: null, lm: null, lost: false, pip: createOverlay($('pip')), mirror: createOverlay($('mirror')) });
const players = [player(0), player(1)], [one, two] = players, { det, keys } = one, pair = createPair();
const active = () => (duo ? players : [one]);
const split = () => splitOn;
function setDuo(v) {
  duo = v; document.body.classList.toggle('duo', v);
  keys.bind(v ? 'left' : 'all'); two.keys.bind('right');
  if (v && !two.stage) { two.path = makePath(seed); two.stage = createStage({ path: two.path, quality, seed: 3, look: 'blue' }); }
}
const maxDpr = quality === 'low' ? 1.5 : quality === 'med' ? 1.5 : 2;
let dpr = Math.min(window.devicePixelRatio || 1, maxDpr), fitted = '';
function fit() {
  const w = innerWidth, h = innerHeight, key = `${w}x${h}@${dpr.toFixed(2)}${split() ? '/2' : ''}`;
  if (key === fitted) return; fitted = key;
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); overlays();
  for (const p of active()) { const [, , pw, ph] = pane(p); p.stage.film.resize(pw, ph); }
}
// where a player's picture goes: [x, y from the bottom, width, height]. Side by side, or one above the other on an upright screen.
function pane(p) {
  const w = innerWidth, h = innerHeight; if (!split()) return [0, 0, w, h];
  return w > h ? [p.i ? w / 2 : 0, 0, w / 2, h] : [0, p.i ? 0 : h / 2, w, h / 2];
}
function render() {
  renderer.setScissorTest(split());
  for (const p of split() ? players : [one]) { const r = pane(p); renderer.setViewport(...r); renderer.setScissor(...r); renderer.render(p.stage.scene, p.stage.film.cam); }
}
function overlays() { for (const p of players) { p.pip.resize(); p.mirror.resize(); } }
// ---- state --------------------------------------------------------------------------------------------------
let mode = 'title';          // title | setup | count | play | paused | end
let usingCam = false, tracker = null, camReady = false, status = {}, lastT = 0, pausedBy = '', countFor = null, countT = 0, countN = 0;
let demo = null;

function newRun() {
  seed = 1 + Math.floor(Math.random() * 9999); endAt = 0; splitOn = duo; const shared = duo ? createSharedCourse({ seed, level: set.level }) : null;
  for (const p of active()) {
    p.path = makePath(seed); p.sim = createSim({ seed, path: p.path, level: set.level, minutes: set.minutes, autoStart: false, shared });
    p.stage.reset(p.path); p.ui.reset();
  }
}
const fade = (fn) => { $('fade').classList.remove('off'); setTimeout(() => { fn(); requestAnimationFrame(() => requestAnimationFrame(() => $('fade').classList.add('off'))); }, 460); };

function go(m) {
  mode = m;
  show($('title'), m === 'title'); show($('setup'), m === 'setup'); show($('pause'), m === 'paused'); show($('end'), m === 'end'); show($('error'), false);
  const playing = m === 'play' || m === 'count' || m === 'paused';
  show($('hud'), playing); show($('hud2'), playing && duo); show($('split'), playing && duo); show($('btns'), playing); show($('tz2'), duo); show($('pip'), usingCam && playing); show($('tapzones'), m === 'play' && !usingCam && touch); show($('count'), m === 'count');
  for (const p of active()) p.keys.enable(!usingCam && (m === 'play' || m === 'count'));
  if (m === 'title') { one.stage.film.set('title'); $('best').textContent = bestLine(); }
  if (m === 'play' || m === 'count') for (const p of active()) p.stage.film.set('play');
  if (playing || m === 'end' || m === 'setup') overlays();
  if (m === 'paused') setTimeout(() => { if (mode === 'paused') audio.suspend(); }, 420); else audio.resume();
  wake(playing || m === 'setup');
}
let lock = null;
async function wake(on) {
  try { if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) { const l = lock; lock = null; await l.release(); } } catch { lock = null; }
}

// ---- camera ---------------------------------------------------------------------------------------------------
const TROUBLE = {
  denied: ['The camera is blocked', touch ? 'Allow the camera for this site in your browser settings, then try again.' : 'Click the camera icon by the address bar, allow it for this site, then try again.'],
  no_camera: ['No camera found', 'Plug one in or open this page on your phone. You can also play without one.'],
  in_use: ['The camera is busy', 'Another app seems to be using it. Close video calls and other camera apps, then try again.'],
  insecure: ['This link can’t use the camera', 'Open the page with https at the start of the address.'],
  unsupported: ['This browser can’t use the camera here', 'Open the page in Safari or Chrome instead of inside another app.'],
  ended: ['The camera stopped', 'It was unplugged or taken by another app. Try again to turn it back on.'],
  download: ['The body tracker didn’t download', 'Check your connection and try again. It is about 15 MB the first time.'],
  engine: ['Body tracking won’t run on this device', 'Try another browser or device. You can still play without the camera.'],
};
function trouble(code) {
  if (mode === 'play' || mode === 'count') { one.sim && (pausedBy = 'camera'); go('paused'); }
  const [a, b] = TROUBLE[code] || ['The camera didn’t start', 'Try again, or play without it.'];
  show($('setup'), false); show($('pause'), false); show($('error'), true); $('errMain').textContent = a; $('errSub').textContent = b; audio.ui('fail');
}
let trackerFor = 1;
function makeTracker() {
  tracker?.destroy();
  tracker = createTracker({
    model: set.model, people: duo ? 2 : 1,
    onFrame(f) { take({ ...f, mirrored: tracker?.mirrored !== false }); },
    onStatus(s) { status = s; if (s.phase === 'error' && usingCam) trouble(s.code); },
  });
}
// one picture from the tracker: to the only player, or split between the two
function take(f) {
  lastT = performance.now();
  if (!duo) { one.lm = f.lm; det.push(f); return; }
  pair.split(f).forEach((h, i) => { players[i].lm = h.raw; players[i].det.push(h); });
}
async function startCamera() {
  const n = set.players; audio.unlock(); usingCam = true; camReady = false; pair.reset();
  if (tracker && trackerFor !== n) { tracker.destroy(); tracker = null; }
  trackerFor = n; setDuo(n === 2);
  for (const p of players) { p.ctl = p.det; p.det.reset(); p.det.drain(); p.lm = null; }
  go('setup'); setup.begin();
  if (DEMO) { startDemo(); camReady = true; return; }
  if (!tracker) makeTracker();
  camReady = await tracker.start();
}
function stopCamera() { usingCam = false; for (const p of players) p.ctl = p.keys; camReady = false; tracker?.stop(); demo = null; }

// A pretend player, for looking at the game with no camera: ?demo=1. The real detector reads it.
function startDemo() {
  const aspect = (innerWidth > innerHeight ? 4 / 3 : 3 / 4) / (duo ? 2 : 1);
  demo = active().map((p) => ({ p, body: createBody({ height: p.i ? 1.62 : 1.72, distance: 3.2, camHeight: 1.0, aspect, fps: 30, noise: 0.005, seed: 5 + p.i }), cad: p.i ? 2.5 : 2.8, next: 0, act: 0, seen: new Set() }));
}
function runDemo(now) {
  for (const d of demo) act(d, now);
  if (now < demo[0].next) return; demo[0].next = now + 33;
  if (!duo) { take(demo[0].body.frame(now)); return; }
  // both in one picture, as a (mirrored) camera would see them: player one stands in its right half
  const f = demo.map((d) => d.body.frame(now)), all = f.map((q, i) => q.lm && q.lm.map((m) => ({ ...m, x: (m.x + (i ? 0 : 1)) / 2 }))).filter(Boolean);
  take({ t: Math.max(f[0].t, f[1].t), all, lm: all[0] || null, aspect: f[0].aspect * 2, mirrored: true });
}
function act(demo, now) {
  const { body, cad, p: { det, sim } } = demo, busy = now < demo.act;
  const run = (d = 60) => body.interrupt([{ do: 'run', cadence: cad, d }]);
  if (mode === 'setup' && !busy) {
    const s = det.calib.stage;
    if (s === 'run') { run(5); demo.act = now + 4500; } else if (s === 'jump') { body.interrupt([{ do: 'jump', h: 0.3 }, { do: 'stand', d: 0.6 }]); demo.act = now + 1700; } else if (s === 'squat') { body.interrupt([{ do: 'squat', depth: 0.36, hold: 0.4 }, { do: 'stand', d: 0.6 }]); demo.act = now + 2300; } else if (s === 'still' || s === 'frame') { if (!body.idle) body.interrupt([{ do: 'stand', d: 1 }]); demo.act = now + 300; }
  } else if (mode === 'play' && !busy) {
    const c = sim.nextCue;
    if (c && !demo.seen.has(c.id) && c.eta < (c.type === 'jump' ? 1.25 : 0.95)) { demo.seen.add(c.id); body.interrupt([c.type === 'jump' ? { do: 'jump', h: 0.3 } : { do: 'squat', depth: 0.38, hold: 0.35 }, { do: 'run', cadence: cad, d: 60 }]); demo.act = now + 1400; demo.running = true; }
    else if (!demo.running || body.idle) { run(); demo.running = true; }
  } else if (mode === 'count' && !busy) { run(); demo.act = now + 9000; demo.running = true; }
}

// ---- setup: is the body in the picture, and what do this person's moves look like -------------------------------
const setup = (() => {
  const STEPS = ['frame', 'still', 'run', 'jump', 'squat'];
  const SAY = { frame: ['Step back', 'Fit your whole body in the picture, head to feet.'], still: ['Stand still', 'Just for a second, so I can measure you.'], run: ['Run on the spot', 'Or hop. Find a pace you could keep up.'], jump: ['Jump!', 'Two good jumps, as high as is comfy.'], squat: ['Squat!', 'Two squats, as low as is comfy, then back up.'], done: ['You’re set', 'Orange arrows mean jump. Blue arrows mean squat.'] };
  const PROBLEM = { no_body: ['Where are you?', 'Stand in front of the camera, two or three big steps away.'], too_close: ['Step back', 'Or tilt the camera. Head to feet should fit in the picture.'], too_far: ['Come closer', 'You look tiny from here.'], off_left: ['Move to the middle', ''], off_right: ['Move to the middle', ''], legs_hidden: ['I can’t see your legs', 'Tilt the camera down or step back. It works without them, just less well.'], low_light: ['It’s hard to see you', 'Turn on a light, or face the window.'] };
  const PAIR = { frame: ['Stand side by side', 'One of you on each side of the line, three or four big steps back.'], done: ['You’re set', 'Orange arrows mean jump. Blue arrows mean squat. Keep to your own side!'] };
  const PAIR_PROBLEM = { ...PROBLEM, no_body: ['where are you?', 'Stand on your side of the line, three or four big steps back.'], too_close: ['step back', 'Head to feet should fit in the picture.'], too_far: ['come closer', 'You look tiny from here.'], off_left: ['move over a bit', 'Stand in the middle of your own side.'], off_right: ['move over a bit', 'Stand in the middle of your own side.'] };
  let quick = false, okT = 0, doneT = 0, last = '', lastCount = 0;
  const text = (a, b) => { const m = $('sayMain'), s = $('saySub'); if (m.textContent !== a) m.textContent = a; if (s.textContent !== b) s.textContent = b; };
  return {
    begin() {
      const p = DEMO || duo ? null : store.get('profile', null); quick = duo || !!p; okT = doneT = 0; last = ''; lastCount = 0; det.cancelCalibration();
      // two players skip the practice moves: whoever is standing there, each detector learns as they go
      if (duo) for (const q of players) { q.det.cancelCalibration(); q.det.setProfile(null); } else if (p) det.setProfile(p); else det.startCalibration();
      show($('btnSkip'), false); show($('btnFlip'), false); show($('dots'), !quick); show($('load'), true); show($('ring'), false);
    },
    skip() { audio.ui('tap'); if (quick) okT = 2; else if (det.calib.stage !== 'idle') det.skipStage(); },
    update(dt) {
      if (!camReady) {
        const p = status.phase; $('loadBar').style.width = Math.round((status.progress || 0) * 100) + '%';
        if (p === 'model') text('Loading', 'Getting the body tracker ready. It’s about 15 MB the first time.'); else text('Camera, please', 'Say yes when your browser asks. The picture stays on this device.');
        return;
      }
      show($('load'), false); show($('btnFlip'), touch && !DEMO);
      const c = det.calib; let stage = c.stage, prog = c.progress, problem = det.framing.problem;
      if (quick) { okT = active().every((q) => q.det.framing.ok) ? okT + dt : Math.max(0, okT - dt * 2); stage = okT >= 1.4 ? 'done' : 'frame'; prog = Math.min(1, okT / 1.4); }
      if (stage !== last) { if (last && last !== 'frame' || stage === 'done') audio.ui('success'); last = stage; lastCount = 0; }
      if (c.count > lastCount) { lastCount = c.count; audio.ui('tick'); }
      STEPS.forEach((s, i) => { const at = stage === 'done' ? 9 : STEPS.indexOf(stage), e = $('dots').children[i]; e.className = i < at ? 'ok' : i === at ? 'on' : ''; });
      let say = SAY[stage] || SAY.frame;
      if (duo) {
        const off = players.filter((q) => !q.det.framing.ok), q = off[0];
        say = PAIR[stage] || PAIR.frame;
        if (stage !== 'done' && status.dark) say = PROBLEM.low_light;
        else if (stage !== 'done' && q && (off.length === 1 || q.det.framing.problem !== 'no_body')) { const [a, b] = PAIR_PROBLEM[q.det.framing.problem] || PAIR.frame; say = q.det.framing.problem === 'low_light' ? [a, b] : [`${q.name}, ${a}`, b]; }
      } else if (stage !== 'done' && problem && !(problem === 'legs_hidden' && stage !== 'frame') && !det.state.airborne && det.state.crouch < 0.3) say = PROBLEM[problem] || say;
      else if (status.dark && stage === 'frame') say = PROBLEM.low_light;
      text(say[0], say[1]);
      const need = c.need && !quick && stage !== 'done'; show($('ring'), stage !== 'done');
      $('ringFill').style.strokeDashoffset = 327 * (1 - prog); $('ringText').textContent = need ? `${c.count}/${c.need}` : '';
      show($('btnSkip'), stage !== 'done' && (quick ? active().every((q) => q.det.state.tracked) : c.since > (stage === 'frame' ? 6000 : 11000)));
      if (stage === 'done') { doneT += dt; if (!quick && doneT === dt && !DEMO) store.set('profile', det.getProfile()); if (doneT > (quick ? 1.1 : 2.2)) fade(beginRun); if (doneT > (quick ? 1.1 : 2.2)) mode = 'wait'; }
    },
  };
})();

function beginRun() { newRun(); for (const p of active()) p.ctl.drain(); countdown(() => { for (const p of active()) p.sim.start(); }); }
function countdown(then) { countFor = then; countN = 3; countT = 0; go('count'); tickCount(); }
function tickCount() { const e = $('count'); e.textContent = countN || 'GO'; e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); audio.ui(countN ? 'count' : 'go'); }
function pause(why, a, b) {
  if (mode !== 'play' && mode !== 'count') return;
  pausedBy = why; audio.ui(why === 'lost' ? 'lost' : 'pause'); go('paused');
  $('pauseMain').textContent = a || 'Paused'; $('pauseSub').textContent = b || (usingCam ? 'Catch your breath. Raise both hands above your head to carry on.' : 'Catch your breath.');
}
function resume() { if (mode !== 'paused') return; audio.unlock(); pausedBy = ''; const started = one.sim.phase !== 'ready'; countdown(() => { for (const p of active()) if (started) p.sim.resume(performance.now()); else p.sim.start(); }); audio.ui('resume'); }
function quit() { if (one.sim.stats.time > 5) endRun(true); else home(); }
function home() { stopCamera(); fade(() => { setDuo(false); idleSim(); go('title'); }); }
function idleSim() { const p = one; splitOn = false; p.path = makePath(3); p.sim = createSim({ seed: 3, path: p.path, level: set.level, autoStart: false }); p.sim.nap.gap = 7; p.stage.reset(p.path); p.stage.film.set('title', true); }

// ---- the end card -------------------------------------------------------------------------------------------------
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function bestLine() { const b = store.get('best', null); return b ? `Your best: ${b.distance.toLocaleString()} m in ${mmss(b.active)}` : ''; }
// Who won: the one still awake; if both are, or neither is, the one who got further.
function winner() {
  const [a, b] = players.map((p) => p.sim), da = Math.round(a.stats.distance), db = Math.round(b.stats.distance), ca = a.phase === 'caught', cb = b.phase === 'caught';
  return ca !== cb ? (ca ? two : one) : da === db ? null : da > db ? one : two;
}
function endRace(early) {
  const w = winner(), other = w === one ? two : one, sums = players.map((p) => p.sim.summary()), gap = Math.abs(sums[0].distance - sums[1].distance), caught = w && other.sim.phase === 'caught' && w.sim.phase !== 'caught';
  $('endMain').textContent = !w ? 'It’s a tie!' : early ? `${w.name} was ahead` : `${w.name} wins!`;
  $('endSub').textContent = caught ? `The Nap got ${other.name}.` : !w ? 'You both got exactly as far.' : `${gap.toLocaleString()} m further than ${other.name}.`;
  const cell = (s, c) => { const d = document.createElement('div'); d.textContent = s; d.className = c; return d; };
  const rows = [['', ...players.map((p) => p.name)], ...[['Run', (s) => s.distance.toLocaleString() + ' m'], ['Steps', (s) => s.steps.toLocaleString()], ['Jumps', (s) => s.jumps], ['Squats', (s) => s.squats], ['Cleared', (s) => Math.round(s.clearRate * 100) + '%']].map(([n, f]) => [n, f(sums[0]), f(sums[1])])];
  $('stats').replaceChildren(); $('versus').replaceChildren(...rows.flatMap((r, i) => r.map((v, j) => cell(v, j ? `${i ? 'num' : 'who'} p${j}` : 'what'))));
  $('btnMore').textContent = 'Race again'; $('btnMore').dataset.act = 'new'; show($('btnNew'), false); show($('endHands'), usingCam); show($('chartBox'), false);
  handsArm = performance.now() + 1500;
  for (const p of players) if (p.sim.phase === 'running' || p.sim.phase === 'ready') { p.sim.phase = 'finished'; p.stage.film.set('finish'); }
  go('end');
}
function endRun(early) {
  if (duo) { endRace(early); return; }
  const { sim, stage } = one; $('versus').replaceChildren();
  const s = sim.summary(), caught = sim.phase === 'caught', best = store.get('best', null), rec = s.distance > 50 && (!best || s.distance > best.distance);
  if (rec && !DEMO) store.set('best', { distance: s.distance, active: s.active });
  if (usingCam && !DEMO) store.set('profile', det.getProfile());
  $('endMain').textContent = caught ? 'The Nap got you' : early ? 'Good effort' : 'Good morning!';
  $('endSub').textContent = rec && best ? `New best, ${s.distance - best.distance} m further than before.` : caught ? 'Shake it off. You can wake up and carry on from here.' : early ? 'Here’s what you did.' : 'You outran the Nap all the way to sunrise.';
  const cells = [[mmss(s.active), 'moving'], [s.distance.toLocaleString() + ' m', 'run'], [s.steps.toLocaleString(), 'steps'], [s.jumps, s.jumps === 1 ? 'jump' : 'jumps'], [s.squats, s.squats === 1 ? 'squat' : 'squats'], [Math.round(s.clearRate * 100) + '%', 'cleared']];
  $('stats').replaceChildren(...cells.map(([a, b]) => { const d = document.createElement('div'), x = document.createElement('b'), y = document.createElement('span'); x.textContent = a; y.textContent = b; d.append(x, y); return d; }));
  chart(s.paceSeries);
  $('btnMore').textContent = caught ? 'Wake up and keep going' : early ? 'Run again' : 'Keep running'; $('btnMore').dataset.act = caught || !early ? 'revive' : 'new';
  show($('btnNew'), $('btnMore').dataset.act === 'revive'); show($('endHands'), usingCam);
  handsArm = performance.now() + 1500; if (sim.phase === 'running' || sim.phase === 'ready') { sim.phase = 'finished'; stage.film.set('finish'); } go('end');
}
function chart(list) {
  const svg = $('chart'), NS = 'http://www.w3.org/2000/svg'; svg.replaceChildren();
  const v = list.map((p) => p.cadence * 60); show($('chartBox'), v.length > 2); if (v.length < 3) return;
  const hi = Math.max(120, ...v) * 1.08, X = (i) => (i / (v.length - 1)) * 300, Y = (y) => 68 - (y / hi) * 64;
  const line = v.map((y, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(y).toFixed(1)}`).join('');
  const add = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); };
  add('path', { d: `${line}L300 70L0 70Z`, fill: '#ffd9a0' }); add('path', { d: line, fill: 'none', stroke: '#ff6b4a', 'stroke-width': 3, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' });
}

// ---- heads-up display -----------------------------------------------------------------------------------------------
const hud = (p, n) => { // n: the ending of this player's element ids
  const $ = (id) => document.getElementById(id + n), t = {}; let cueOff = 0, soonId = -1;
  const put = (id, v) => { if (t[id] !== v) { t[id] = v; $(id).textContent = v; } };
  const cue = $('cue');
  return {
    reset() { cueOff = 0; cue.className = 'cue'; t.w = -1; },
    toast(s) { const e = $('toast'); e.textContent = s; e.classList.remove('go'); void e.offsetWidth; e.classList.add('go'); },
    cue(type, now, soon) { const w = type === 'jump' ? 'JUMP' : 'SQUAT'; $('cueText').textContent = soon ? (type === 'jump' ? 'Jump soon' : 'Squat soon') : w; cue.className = `cue on ${type}${soon ? ' soon' : ''}`; cueOff = now + (soon ? 1200 : 1650); },
    cueDone(now) { cueOff = Math.min(cueOff, now + 90); },
    update(now) {
      const { sim } = p, s = sim.stats, st = p.ctl.state, spm = Math.round(st.cadence * 60);
      put('dist', Math.floor(s.distance).toLocaleString()); put('time', sim.minutes ? mmss(Math.ceil(Math.min(...active().map((q) => q.sim.timeLeft)))) + ' left' : mmss(s.time)); put('coins', s.coins); put('spm', spm);
      $('spmBar').style.width = Math.min(100, (st.cadence / 3.6) * 100) + '%';
      put('streak', s.streak >= 3 ? `${s.streak} in a row` : '');
      if (duo) { const d = Math.round(s.distance - players[1 - p.i].sim.stats.distance); put('lead', Math.abs(d) < 2 ? 'Neck and neck' : d > 0 ? `${d} m ahead` : `${-d} m behind`); }
      const g = Math.max(0, Math.min(1, 1 - sim.nap.gap / C.nap.max)); const w = Math.round((0.05 + g * 0.88) * 100); if (w !== t.w) { t.w = w; $('napFill').style.width = w + '%'; $('napDot').style.left = w + '%'; }
      put('chaseText', sim.nap.gap < C.nap.danger ? 'It’s right behind you, speed up!' : sim.nap.gap < 18 ? 'The Nap is closing in' : 'The Nap is far behind');
      $('hud').classList.toggle('danger', sim.nap.gap < C.nap.danger);
      if (cueOff && now > cueOff) { cueOff = 0; cue.classList.remove('on'); }
    },
  };
};
one.ui = hud(one, ''); two.ui = hud(two, '2');
let handsArm = 0;
function gesture(now) { // both hands up for a second
  if (now < handsArm) return; handsArm = now + 1500;
  if (mode === 'play') pause('hands'); else if (mode === 'paused' && pausedBy !== 'camera') resume(); else if (mode === 'end') $('btnMore').click();
}

// ---- every frame --------------------------------------------------------------------------------------------------------
let backT = 0, prev = 0, t = 0, slow = 0, ema = 16, endAt = 0, checkAt = 0, frames = 0;
function frame(ts) {
  requestAnimationFrame(frame); tick(ts);
}
function tick(ts) {
  const now = performance.now(), raw = prev ? ts - prev : 16; prev = ts; const dt = Math.min(0.1, Math.max(0.001, raw / 1000)); t += dt; frames++;
  if (document.hidden) return;
  fit();
  if (demo) runDemo(now);
  for (const p of active()) p.keys.update(dt, now, mode === 'play');
  if (mode === 'setup') setup.update(dt);
  else if (mode === 'count') { countT += dt; if (countT > 0.9) { countT = 0; countN--; if (countN >= 0) tickCount(); if (countN === 0) { const f = countFor; countFor = null; for (const p of active()) p.ctl.drain(); go('play'); show($('count'), true); f && f(); setTimeout(() => { if (mode === 'play') show($('count'), false); }, 850); } } }
  let lost = false, who = null;
  for (const p of active()) for (const e of [...p.ctl.events]) { if (e.type === 'handsup') gesture(now); else if (e.type === 'lost') { lost = true; who = p; } }
  // no body, or no pictures at all: stop the chase; carry on once the player has stood in the picture for a moment
  if (usingCam && mode === 'play' && now - lastT > 1600) lost = true;
  if (mode === 'paused' && pausedBy === 'lost') { backT = active().every((p) => p.det.state.tracked && p.det.framing.ok) && now - lastT < 400 ? backT + dt : 0; if (backT > 0.8) { backT = 0; audio.resume(); audio.ui('found'); resume(); } }
  if (lost && (mode === 'play' || mode === 'count')) pause('lost', duo && who ? `I lost ${who.name}` : 'I lost you', 'Step back in front of the camera and we’ll carry on by ourselves.');
  if (mode === 'play' || mode === 'end') {
    for (const p of active()) p.sim.step(dt, now, p.ctl);
    for (const p of active()) for (const e of p.sim.drain()) {
      const { sim, stage, ui } = p;
      if (duo && (e.type === 'caught' || e.type === 'finish')) players[1 - p.i].sim.finish(); // one race, one end
      stage.fx.handle(e, sim); audio.handle(duo ? { ...e, id: `${p.i}:${e.id}` } : e, sim); // both count their obstacles from 1, and a cue with the last cue's id is not played
      if (e.type === 'hit') { if (!calm) stage.film.shake(0.35 + (e.strength || 0.5) * 0.6); if (navigator.vibrate && touch) navigator.vibrate(60); ui.cueDone(now); }
      else if (e.type === 'land' && !calm) stage.film.shake(Math.min(0.22, (e.impact || 4) * 0.03));
      else if (e.type === 'cue') ui.cue(e.cue, now); else if (e.type === 'soon') ui.cue(e.cue, now, true);
      else if (e.type === 'clear') { ui.cueDone(now); if (e.streak && e.streak % 10 === 0) ui.toast(`${e.streak} in a row!`); }
      else if (e.type === 'milestone') ui.toast(`${e.metres} m!`);
      else if (e.type === 'caught') { stage.film.set('caught'); endAt = now + 2600; } else if (e.type === 'finish') { stage.film.set('finish'); endAt = now + 3200; }
    }
    if (mode === 'play' && endAt && now > endAt) { endAt = 0; endRun(false); }
  }
  for (const p of active()) { p.ctl.drain(); if (split() || p === one) p.stage.update(dt, t, p.sim); if (mode === 'play') p.ui.update(now); }
  audio.update(dt, splitOn ? both() : one.sim);
  render();
  if (usingCam && mode !== 'title') {
    const o = OV, ok = active().every((p) => p.det.framing.ok); let hands = 0; o.mirrored = tracker ? tracker.mirrored !== false : true;
    const v = tracker?.video || null;
    for (const p of active()) {
      const fr = now - lastT < 500 ? p.lm : null, st = p.det.state; hands = Math.max(hands, st.handsUp);
      o.ok = ok; o.problem = camReady ? p.det.framing.problem : null; o.crouch = st.crouch; o.airborne = st.airborne; o.handsUp = st.handsUp;
      o.layer = p.i > 0; o.tint = duo ? p.tint : null; o.spots = duo ? SPOTS : null;
      if (mode === 'setup') { o.big = true; p.mirror.draw(v, fr, o); } else if (frames & 1) { o.big = false; p.pip.draw(v, fr, o); }
    }
    const hu = mode === 'setup' || now < handsArm ? 0 : hands; show($('hands'), hu > 0.12); if (hu > 0.12) $('handsFill').style.strokeDashoffset = 327 * (1 - hu);
  }
  // keep it smooth: fewer pixels when the device struggles, more again when it does not
  if (raw < 200) ema += (raw - ema) * 0.04;
  if (now > checkAt) { checkAt = now + 1500; if (ema > 22 && dpr > 0.7) { dpr = Math.max(0.7, dpr * 0.86); slow = now; } else if (ema < 13.5 && dpr < Math.min(devicePixelRatio, maxDpr) && now - slow > 15000) dpr = Math.min(devicePixelRatio, maxDpr, dpr * 1.1); }
}
const OV = { mirrored: true, ok: false, problem: null, crouch: 0, airborne: false, handsUp: 0, big: false, layer: false, tint: null, spots: null }, SPOTS = [0.25, 0.75];
// What the music follows when two play: the faster feet, and the Nap that is closest. Cues come as events, from both.
const BOTH = { phase: 'ready', runner: null, nap: null, nextCue: null };
function both() {
  const [a, b] = players.map((p) => p.sim), k = a.phase === 'caught' ? b : a;
  BOTH.phase = k.phase; BOTH.runner = a.runner.cadence >= b.runner.cadence ? a.runner : b.runner; BOTH.nap = a.nap.danger >= b.nap.danger ? a.nap : b.nap; return BOTH;
}

// ---- buttons ----------------------------------------------------------------------------------------------------------------
function wire() {
  const seg = (id, key, conv, then) => { const box = $(id); const paint = () => { for (const b of box.children) { const on = b.dataset.v === String(set[key]); b.classList.toggle('on', on); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', on); } }; box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; set[key] = conv(b.dataset.v); save(); paint(); then?.(); audio.unlock(); audio.ui('tap'); }); paint(); };
  seg('segLevel', 'level', String); seg('segMin', 'minutes', Number);
  const note = () => { show($('duoNote'), set.players === 2); show($('pitch'), set.players !== 2); }; seg('segPlayers', 'players', Number, note); note();
  const on = (id, f) => $(id).addEventListener('click', () => { audio.unlock(); f(); });
  on('btnCam', () => { audio.ui('start'); startCamera(); });
  const noCam = () => { stopCamera(); audio.ui('start'); fade(() => { setDuo(set.players === 2); beginRun(); }); };
  on('btnKeys', noCam); on('btnErrKeys', noCam);
  on('btnRetry', () => { if (mode === 'paused') { usingCam = true; for (const p of players) p.ctl = p.det; show($('error'), false); show($('pause'), true); tracker.start().then((ok) => { camReady = ok; if (ok) { pausedBy = 'lost'; $('pauseMain').textContent = 'Camera’s back'; $('pauseSub').textContent = 'Step into the picture and we’ll carry on.'; } }); } else startCamera(); });
  on('btnErrBack', home); on('btnSetupBack', home); on('btnSkip', () => setup.skip()); on('btnFlip', () => tracker?.switchCamera());
  on('btnPause', () => pause('tap')); on('btnResume', resume); on('btnQuit', quit); on('btnHome', home);
  on('btnMore', () => { audio.ui('go'); if ($('btnMore').dataset.act === 'revive') { const { sim, stage } = one; sim.revive(performance.now()); fade(() => { stage.film.set('play', true); countdown(() => sim.resume(performance.now())); }); mode = 'wait'; show($('end'), false); } else { mode = 'wait'; show($('end'), false); fade(beginRun); } });
  on('btnNew', () => { mode = 'wait'; show($('end'), false); fade(beginRun); });
  const snd = () => { $('btnSound').innerHTML = `<svg viewBox="0 0 24 24"><path stroke="none" d="M4 9v6h4l5 4V5L8 9z"/>${set.sound ? '<path fill="none" stroke-width="2" stroke-linecap="round" d="M16 9q2 3 0 6M18.5 6.5q4 5.500 0 11"/>' : '<path fill="none" stroke-width="2.200" stroke-linecap="round" d="m16.500 9.500 5 5m0-5-5 5"/>'}</svg>`; audio.setMuted(!set.sound); };
  on('btnSound', () => { set.sound = !set.sound; save(); snd(); }); snd();
  audio.setMusic?.(set.music); $('setMusic').checked = set.music; $('setMusic').addEventListener('change', (e) => { set.music = e.target.checked; save(); audio.setMusic?.(set.music); });
  $('setGfx').value = set.gfx; $('setGfx').addEventListener('change', (e) => { set.gfx = e.target.value; save(); location.reload(); });
  $('setModel').value = set.model; $('setModel').addEventListener('change', (e) => { set.model = e.target.value; save(); tracker?.destroy(); tracker = null; });
  on('btnRecal', () => { store.set('profile', null); $('btnRecal').textContent = 'Forgotten. You’ll set up again next time.'; });
  for (const [{ keys }, n] of [[one, ''], [two, '2']]) {
    $('tzJump' + n).addEventListener('pointerdown', () => keys.tapJump());
    const dz = $('tzDuck' + n); dz.addEventListener('pointerdown', (e) => { dz.setPointerCapture?.(e.pointerId); keys.tapDuck(true); }); for (const t of ['pointerup', 'pointercancel']) dz.addEventListener(t, () => keys.tapDuck(false));
  }
  addEventListener('keydown', (e) => { if (e.code === 'Escape' || e.code === 'KeyP') { if (mode === 'play') pause('key'); else if (mode === 'paused') resume(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause('hidden'); else { prev = 0; if (mode === 'play' || mode === 'count' || mode === 'setup') { lock = null; wake(true); } } });
  addEventListener('contextmenu', (e) => { if (e.target.closest('#tapzones,#gl')) e.preventDefault(); });
}

function boot() {
  try {
    if (params.has('nogl')) { document.body.style.background = 'linear-gradient(#8fd3ff,#ffb56b 60%,#6fcf73)'; $('gl').style.opacity = 0; renderer = { shadowMap: {}, setPixelRatio() {}, setSize() {}, setViewport() {}, setScissor() {}, setScissorTest() {}, render() {} }; } // page layout checks on machines without 3D
    else renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: quality !== 'low' || devicePixelRatio < 2, powerPreference: 'high-performance' });
  } catch { $('fade').classList.add('off'); show($('error'), true); $('errMain').textContent = 'No 3D graphics here'; $('errSub').textContent = 'This browser can’t show 3D (WebGL is off). Try Chrome or Safari, or turn on hardware acceleration.'; for (const b of ['btnRetry', 'btnErrKeys', 'btnErrBack']) show($(b), false); return; }
  renderer.shadowMap.enabled = quality !== 'low'; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.NoToneMapping;
  for (const p of players) p.ctl = p.keys;
  one.path = makePath(3); one.stage = createStage({ path: one.path, quality, seed: 3 }); idleSim();
  $('gl').addEventListener('webglcontextlost', (e) => { e.preventDefault(); pause('gl'); }); $('gl').addEventListener('webglcontextrestored', () => { fitted = ''; });
  wire(); go('title'); requestAnimationFrame(frame); requestAnimationFrame(() => setTimeout(() => $('fade').classList.add('off'), 60));
  if (DEMO) setTimeout(() => { set.players = params.get('demo') === '2' ? 2 : 1; startCamera(); }, 900);
}
boot();
window.__otn = { get sim() { return one.sim; }, players, get duo() { return duo; }, get mode() { return mode; }, get stage() { return one.stage; }, get status() { return status; }, get dpr() { return dpr; }, get ema() { return ema; }, det, tick, keys, get demo() { return demo; }, set demo(v) { demo = v; }, get lost() { return $('error').hidden === false; } };
