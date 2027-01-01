// The game's physics and rules. Deterministic: same seed + same step/ctl inputs = same run.
import { C } from '../config.js';
import { createCourse, KINDS, LEVELS } from './course.js';
import { createStats } from './stats.js';

const H = 1 / 120, HMS = 1000 / 120;
const { g, fallMult, jumpV, jumpVMin, jumpVMax, standH, crouchH, radius, vMax } = C.phys;

// ratio: nap speed as a share of the player's own slow average; floor: slowest it ever rolls (m/s); surge: m/s added per hit (more when hits come in a row),
// close: fastest it closes in on a slacking player (m/s)
export const NAP = {
  easy:   { ratio: 0.78, floor: 2.0, surge: 2.2, close: 2.6 },
  steady: { ratio: 0.88, floor: 3.6, surge: 3.0, close: 3.4 },
  hard:   { ratio: 0.93, floor: 4.7, surge: 3.4, close: 4.0 },
};
export const T = {
  // forward: a = drive - roll - lin*v - air*v^2 - slope
  roll: 0.35, lin: 0.2, air: 0.012, slopeG: 9.8, driveGain: 3.0, driveMax: 8.0,
  holdAct: 1.6, holdAfter: 0.95,       // s that momentum is kept during / after a jump or squat
  // jumps
  advMs: 120, advLateMs: 260, blend: 0.07, coyote: 0.09, buffer: 0.3, push: 2.4, foot: 0.12, tuck: 0.12,
  // duck
  duckGrace: 0.04, duckMemory: 0.13, crouchW: 32,
  pendDrag: 0.6, inTimeMs: 80, stumble: 0.9, immune: 1.2, wet: 6,
  cueEta: { easy: 1.65, steady: 1.5, hard: 1.35 }, soonEta: 3.2,
  mercyStart: 12, mercyResume: 4, mercyRevive: 6,
};

export function paceSpeed(cad) {
  const p = C.pace;
  if (!(cad > 0)) return 0;
  for (let i = 1; i < p.length; i++) if (cad <= p[i][0]) {
    const a = p[i - 1], b = p[i];
    return a[1] + ((b[1] - a[1]) * (cad - a[0])) / (b[0] - a[0]);
  }
  return p[p.length - 1][1];
}
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const jumpSpeed = (k) => (k < 1 ? jumpV + (jumpV - jumpVMin) * clamp((k - 1) / 0.3, -1, 0) : jumpV + (jumpVMax - jumpV) * clamp((k - 1) / 0.3, 0, 1));
const tUp = (V, h) => (V - Math.sqrt(Math.max(0, V * V - 2 * g * h))) / g;
const tDown = (V, h) => V / g + Math.sqrt(Math.max(0, (2 * ((V * V) / (2 * g) - h)) / (g * fallMult)));
const NONE = Object.freeze([]);

export function createSim({ seed = 1, path, level = 'steady', minutes = 0, autoStart = true, shared = null } = {}) {
  const lv = LEVELS[level] ? level : 'steady', N = NAP[lv];
  const items = [], events = [], stats = createStats();
  const course = shared ? shared.join(items) : createCourse({ seed, level: lv, items }); // shared: a createSharedCourse, for a race

  // physics state (the public runner is an interpolated copy of this)
  let s = 0, sPrev = 0, v = 0, Y = path.y(0), vy = 0, yRel = 0, yPrev = 0, gvy = 0, ground = true;
  let tAir = 0, warpT = 0, warpAdv = 0, groundT = 0, dip = 0, water = null, waterT = 0;
  let crouch = 0, crouchV = 0, squatHold = 0, lastLow = -1e9;
  let sq = 0, sqV = 0, lean = 0, leanV = 0, stride = 0, stumble = 0, immune = 0, wet = 0;
  let cadPeak = 0, holdT = 0, actT = 0, target = 0, accel = 0;
  let pend = null, pendT = 0, pendFrames = 0, buffered = null, bufferedAt = 0;
  let paceAvg = LEVELS[lv].pace, napV = 0, surge = 0, dangerT = 0, inDanger = false, mercy = T.mercyStart, hitAt = -1e9, prevHitAt = -1e9, inRow = 0;
  let acc = 0, clock = 0, run = 0, nextMile = 250, endT = 0;
  const seen = new WeakSet(), queue = [];
  const cue = { type: 'jump', eta: 0, id: 0, kind: '' };

  const sim = {
    level: lv, minutes, phase: 'ready',
    runner: { s: 0, y: 0, vy: 0, speed: 0, targetSpeed: 0, ground: true, crouch: 0, stride: 0, cadence: 0, squash: 0, lean: 0, stumble: 0, wet: 0, state: 'idle' },
    nap: { gap: C.nap.start, danger: 0, speed: 0 },
    items, stats, events, nextCue: null, timeLeft: minutes ? minutes * 60 : Infinity,
    drain() { return events.length ? events.splice(0) : NONE; },
    start, resume, revive, finish, step, summary: () => ({ ...stats.summary(), level: lv, minutes: sim.minutes }),
  };

  function emit(type, o) {
    const e = o || {};
    e.type = type; e.s = s; e.y = yRel; e.t = clock;
    if (events.length > 240) events.shift(); // nobody is listening; do not grow
    events.push(e);
    return e;
  }

  function start() { if (sim.phase === 'ready') { sim.phase = 'running'; mercy = T.mercyStart; } }
  // call after a pause: nothing can hurt for a moment and nothing stands right in front of a player who is still getting going
  function resume(now) {
    if (now !== undefined) clock = now;
    acc = 0; pend = null; buffered = null; queue.length = 0;
    mercy = Math.max(mercy, T.mercyResume);
    course.clearAhead(s, Math.max(9, v * 2.6), true);
  }
  // the other player's race is over, so this one is too
  function finish() {
    if (sim.phase !== 'running') return;
    sim.phase = 'finished'; endT = 0; mercy = 1; pend = null; course.clearAhead(s, 16, true); emit('finish', { minutes: sim.minutes });
  }
  // "wake up and keep going": same workout, same stats, fresh head start
  function revive(now) {
    if (sim.phase !== 'caught' && sim.phase !== 'finished') return;
    if (sim.phase === 'finished') { sim.minutes = 0; sim.timeLeft = Infinity; }
    if (now !== undefined) clock = now;
    course.clearAhead(s, 45);
    sim.phase = 'running'; sim.nap.gap = C.nap.start; sim.nap.danger = 0;
    napV = 0; surge = 0; dangerT = 0; inDanger = false; mercy = T.mercyRevive; hitAt = prevHitAt = -1e9;
    pend = null; buffered = null; water = null; dip = 0; stumble = 0; immune = 1; wet = 0; endT = 0; acc = 0; queue.length = 0;
    cadPeak = 0; holdT = actT = 0;
  }

  // ---- jumping -------------------------------------------------------------------------------------------
  function launch(t0, strength) {
    const lat = clamp((clock - t0) / 1000, 0, T.advLateMs / 1000), scale = path.scale(s);
    let V = jumpSpeed(strength), adv = Math.min(lat, T.advMs / 1000), it = null;
    for (let i = 0; i < items.length; i++) {
      const o = items[i];
      if (o.type === 'coin' || o.type === 'duck' || o.state !== 'ahead' || (s > o.s + o.len + T.foot && pend !== o)) continue;
      if ((o.s - s) * scale < v * 0.75 + 1.2) it = o;
      break;
    }
    if (it && !(pend === it && t0 > pendT + T.inTimeMs)) {
      const gap = it.type === 'gap', need = gap ? 0.02 : it.h - T.tuck + 0.02;
      const dist = (it.s - T.foot - s) * scale, tc = dist <= 0 ? 0 : dist / Math.max(v, 0.5);
      // the real player is already lat seconds into the jump: when the obstacle is here, show all of it
      adv = Math.min(lat, Math.max(adv, tUp(V, need) - tc + 0.03));
      const far = (it.s + it.len + (gap ? -0.15 : T.foot - 0.12) - s) * scale;
      let want = far / Math.max(0.12, tDown(V, need) - adv);
      if (want > v) {
        // legs give what the leap needs: a little higher first, then a push forward (a standing long jump)
        while (want > v && V < jumpVMax) { V = Math.min(jumpVMax, V + 0.1); want = far / Math.max(0.12, tDown(V, need) - adv); }
        if (want > v && want <= v + T.push) v = Math.min(want + 0.02, vMax + 0.6);
      }
      if (want <= v + 0.05) it.granted = true;
    }
    ground = false; groundT = 1; tAir = 0; warpT = 0; warpAdv = adv;
    dip = 0; vy = V + gvy;
    sqV -= 7; // stretch
    buffered = null;
    emit('takeoff', { strength, speed: v });
  }
  function onJump(e) {
    if (clock - e.t > 450 || water) return; // stale (pause, tab switch) or swimming
    if (ground || (vy <= gvy && groundT < T.coyote)) launch(e.t0 === undefined ? e.t : e.t0, e.strength || 1);
    else { buffered = e; bufferedAt = clock; }
  }

  // ---- rules ---------------------------------------------------------------------------------------------
  function hit(it) {
    const loss = KINDS[it.kind].loss, soft = it.kind === 'pillows' || it.kind === 'laundry' || it.kind === 'banner';
    it.state = 'hit'; it.tHit = clock; pend = null;
    const before = v;
    v *= 1 - loss; stumble = 1; immune = T.immune;
    if (!ground) vy = Math.min(vy, gvy + (vy - gvy) * 0.35);
    leanV += it.type === 'duck' ? -5 * loss * 2 : 5 * loss * 2; // knocked back by a bar, pitched forward by a trip
    sqV += 5 * loss;
    if (clock - hitAt > 10000) inRow = 0;
    surge += N.surge * (1 + 0.6 * Math.min(2, inRow++));
    prevHitAt = hitAt; hitAt = clock;
    stats.hit();
    emit('hit', { id: it.id, kind: it.kind, item: it, strength: loss, impact: before, soft, wet: it.type === 'gap' });
    if (it.type === 'gap') {
      water = it; waterT = 0; wet = 1; ground = true; vy = 0;
      emit('splash', { id: it.id, kind: it.kind, item: it, strength: clamp(before / 8, 0.3, 1), impact: before });
    }
  }
  function cleared(it) {
    it.state = 'cleared'; it.tHit = clock;
    if (pend === it) pend = null;
    if (it.ghost) return;
    stats.clear(it.type);
    emit('clear', { id: it.id, kind: it.kind, item: it, streak: stats.streak, late: !!it.late });
  }

  function collide() {
    const top = standH + (crouchH - standH) * crouch;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.s > s + 0.6) break;
      if (it.state !== 'ahead') continue;
      if (it.type === 'coin') {
        if (s >= it.s - 0.3 && s <= it.s + 0.45 && it.h > yRel - 0.2 && it.h < yRel + top + 0.18) {
          it.state = 'taken'; it.tHit = clock; stats.coins++;
          emit('coin', { id: it.id, kind: it.kind, item: it, h: it.h, n: stats.coins });
        }
        continue;
      }
      const duck = it.type === 'duck', gap = it.type === 'gap', r = duck ? radius : T.foot;
      if (s < it.s - r) continue;
      if (s >= it.s + it.len + r && pend !== it) { cleared(it); continue; }
      if (it.ghost || (immune > 0 && pend !== it)) { it.ghost = true; continue; }
      let ok;
      if (duck) {
        if (yRel + top <= it.h + T.duckGrace) lastLow = clock;
        ok = clock - lastLow <= T.duckMemory * 1000 || it.granted;
      } else if (gap) ok = !ground || it.granted || s < it.s + 0.15 || (pend !== it && s > it.s + it.len - C.judge.earlyGraceM);
      else ok = it.granted || (pend !== it && yRel + T.tuck >= it.h); // once touched, only a jump that was really in time saves you
      if (ok) { if (!gap || !ground) it.under = true; if (pend === it) { it.late = true; pend = null; } continue; }
      // came down or stood up a touch early: the back of the thing forgives
      if (it.under && s > it.s + it.len * 0.5 && (duck || s > it.s + it.len + r - C.judge.earlyGraceM - 0.1)) { if (pend === it) pend = null; continue; }
      if (pend !== it) { pend = it; pendT = clock; pendFrames = 0; }
      const age = clock - pendT;
      const rising = duck && crouchV > 0.5 && age < C.judge.lateMs + 90; // on the way down right now
      if ((age >= C.judge.lateMs && pendFrames > 0 && !rising) || (gap && s > it.s + it.len * 0.8 && pendFrames > 0)) hit(it);
    }
  }

  // ---- one fixed step ------------------------------------------------------------------------------------
  function sub(ctl, live) {
    const st = ctl.state, running = sim.phase === 'running';
    clock += HMS;
    const cad = live ? st.cadence || 0 : 0;

    // body events, at the moment they really happened when that lies inside this frame
    for (let i = 0; i < queue.length;) {
      const e = queue[i];
      if ((e.t0 === undefined ? e.t : e.t0) > clock && e.t > clock) { i++; continue; }
      queue.splice(i, 1);
      if (e.type === 'jump') onJump(e);
      else if (e.type === 'squat') {
        squatHold = 0.28;
        if (pend && pend.type === 'duck' && (e.t0 === undefined ? e.t : e.t0) <= pendT + T.inTimeMs) { pend.granted = true; }
      }
    }
    if (buffered) {
      if (clock - bufferedAt > T.buffer * 1000) buffered = null;
      else if (ground && !water) launch(buffered.t0 === undefined ? buffered.t : buffered.t0, buffered.strength || 1);
    }

    // crouch: critically damped spring
    squatHold = Math.max(0, squatHold - H);
    const cTar = live ? Math.max(clamp(st.crouch || 0, 0, 1), squatHold > 0 ? 0.95 : 0) : 0;
    crouchV += (T.crouchW * T.crouchW * (cTar - crouch) - 2 * T.crouchW * crouchV) * H;
    crouch = clamp(crouch + crouchV * H, 0, 1);

    // nobody can run on the spot while jumping or squatting: remember the pace and carry it through
    const acting = !ground || (live && st.airborne) || cTar > 0.22 || crouch > 0.22;
    cadPeak = Math.max(cad, cadPeak - 1.1 * H);
    if (acting) { actT += H; holdT = actT < T.holdAct ? T.holdAfter : Math.max(0, holdT - H); if (actT < T.holdAct) cadPeak = Math.max(cadPeak, cad) + 1.1 * H; }
    else { actT = Math.max(0, actT - 2 * H); if (holdT > 0) cadPeak += 0.9 * H; holdT = Math.max(0, holdT - H); }
    const hold = holdT > 0;
    target = running ? paceSpeed(hold ? Math.max(cad, cadPeak) : cad) : 0;
    if (wet > 0) target *= 1 - 0.1 * wet;

    // forward
    const dy = path.dy(s), scale = path.scale(s), v0 = v;
    let a = -T.air * v * v;
    if (ground) {
      const low = crouch > 0.3;
      const coast = hold && low ? 0.25 : 1;
      const res = coast * (T.roll + T.lin * v);
      a -= res + (dy / scale) * T.slopeG;
      if (!low) {
        const drive = T.driveGain * (target - v) + T.roll + T.lin * target + T.air * target * target;
        a += clamp(drive, 0, T.driveMax) * (1 - 0.7 * stumble);
      }
      if (!running) a -= 1.2 + v * 1.6;
      else if (target < 0.4 && v < 1.4) a -= 1.4; // heels in: do not roll down a slope while standing
    }
    v = clamp(v + a * H, 0, vMax + 0.6);
    let prog = v;
    if (water) { v = Math.min(v, 2.4); prog = v; }
    else if (pend) prog = v * T.pendDrag; // brushing against it while we wait for the camera
    accel += ((v - v0) / H - accel) * 0.08;
    sPrev = s; yPrev = yRel;
    const metres = prog * H;
    s += metres / scale;

    // up and down, against absolute ground
    const G = path.y(s);
    gvy = (dy / scale) * prog;
    if (ground) {
      groundT = 0;
      if (water) {
        waterT += H;
        dip += (-0.42 - dip) * Math.min(1, 16 * H);
        const end = water.s + water.len;
        if (s > end - 0.35) s = Math.min(s, end - 0.3);
        if (waterT > 0.5 || (waterT > 0.3 && s >= end - 0.55)) { // climbs out by itself
          water = null; ground = false; tAir = 0; warpT = 1; warpAdv = 0; vy = 4.3 + gvy;
          v = Math.max(v, ((end + 0.35 - s) * scale) / 0.42);
          emit('takeoff', { strength: 0.6, speed: v, auto: true });
        }
      } else if (pend && pend.type === 'gap') dip = Math.max(-0.42, -7 * Math.max(0, (clock - pendT) / 1000 - T.coyote) ** 2); // starting to fall in
      else dip += (0 - dip) * Math.min(1, 20 * H);
      Y = G + dip;
    } else {
      groundT += H; tAir += H;
      let dt = H;
      if (warpT < 1) { // run the arc faster for a moment to catch up with the real body
        const x0 = warpT; warpT = Math.min(1, warpT + H / T.blend);
        const w = (x) => x * x * (3 - 2 * x);
        dt += warpAdv * (w(warpT) - w(x0));
      }
      const ga = vy > gvy ? g : g * fallMult;
      Y += vy * dt - 0.5 * ga * dt * dt; vy -= ga * dt;
      if (Y <= G && vy < gvy) {
        const impact = gvy - vy;
        const over = running && overGap();
        Y = G; ground = true; vy = gvy; dip = 0; groundT = 0;
        sqV += impact * 3.9;
        if (!over) emit('land', { impact, speed: v });
      }
    }
    yRel = Y - G;

    // springs for show
    sqV += (-22 * 22 * sq - 2 * 0.42 * 22 * sqV) * H; sq = clamp(sq + sqV * H, -1, 1);
    const lt = clamp(0.012 * v + 0.022 * accel + 0.25 * (dy / scale), -0.22, 0.32) * (crouch > 0.3 ? 1.3 : 1);
    leanV += (90 * (lt - lean) - 9 * leanV) * H; lean = clamp(lean + leanV * H, -0.7, 0.8);

    // feet: +1 per step, follows the player's cadence, slows in the air and in a crouch
    let rate = cad > 0.6 ? cad : hold ? cadPeak : v / 2.4;
    if (v < 0.25) rate = cad > 0.6 ? cad * 0.8 : 0;
    if (!ground) rate = 0.5; else if (crouch > 0.4) rate = Math.min(rate, v / 3);
    if (!running && v < 0.5) rate = 0;
    const st0 = Math.floor(stride);
    stride += clamp(rate, 0, 4.4) * H;
    if (ground && Math.floor(stride) > st0 && !water && v > 0.3) emit('step', { foot: st0 & 1 ? 'L' : 'R', speed: v, wet });

    stumble = Math.max(0, stumble - H / T.stumble); immune = Math.max(0, immune - H); wet = Math.max(0, wet - H / T.wet);

    if (!running) { endT += H; return; }
    collide();
    chase(metres / H);
    run += H;
    stats.tick(H, cad, metres / H, metres);
    if (stats.distance >= nextMile) { emit('milestone', { metres: nextMile }); nextMile += 250; }
    if (sim.minutes > 0) {
      sim.timeLeft = Math.max(0, sim.minutes * 60 - stats.active);
      if (sim.timeLeft <= 0 && ground && !pend && !water) {
        sim.phase = 'finished'; endT = 0; mercy = 1; course.clearAhead(s, 16, true); emit('finish', { minutes: sim.minutes });
      }
    }
  }
  function overGap() {
    for (let i = 0; i < items.length && items[i].s < s + 1; i++) { const it = items[i]; if (it.type === 'gap' && it.state === 'ahead' && s > it.s && s < it.s + it.len) return !it.granted; }
    return false;
  }

  // ---- the Nap -------------------------------------------------------------------------------------------
  function chase(vNow) {
    const nap = sim.nap;
    // slow average of the player's own effort: hits and jumps do not count against them
    const tau = run < 10 ? 3 : target > paceAvg ? 14 : 30;
    if (run > 1) paceAvg += ((target - paceAvg) * H) / tau;
    mercy = Math.max(0, mercy - H);
    surge *= 1 - H / 1.3;
    const near = C.nap.danger;
    let k = 1 + Math.max(0, nap.gap - 27) * 0.019;                            // far: rolls a bit faster, so the gap settles near the max
    if (nap.gap < near) k = Math.max(0.55 + (0.45 * nap.gap) / near, Math.min(1, 0.55 + dangerT * 0.07)); // close: savours it, but not for ever
    let want = Math.max(N.floor, paceAvg * (N.ratio + Math.min(0.03, run * 0.0001))) * k;
    want = Math.min(want, Math.max(vNow + N.close * k, vNow)) + surge;
    if (mercy > 0) want = Math.min(want, vNow * 0.97);
    napV += (want - napV) * (H / 0.9);
    if (mercy > 0) napV = Math.min(napV, vNow);
    nap.speed = napV;
    let gap = nap.gap + (vNow - napV) * H;
    // one mistake alone never puts you to sleep
    if (gap < 2 && clock - hitAt < 2500 && clock - prevHitAt > 12000) gap = Math.max(gap, Math.min(nap.gap, 2));
    nap.gap = Math.min(C.nap.max, gap);
    nap.danger = clamp(1 - (nap.gap - 1) / (near + 4), 0, 1);
    if (nap.gap < near) dangerT += H; else dangerT = Math.max(0, dangerT - H * 0.5);
    if (!inDanger && nap.gap < near) { inDanger = true; emit('danger', { gap: nap.gap }); }
    else if (inDanger && nap.gap > near + 3) { inDanger = false; emit('safe', { gap: nap.gap }); }
    if (nap.gap <= C.nap.caught) {
      nap.gap = 0; nap.danger = 1; sim.phase = 'caught'; endT = 0; pend = null; water = null; stats.catches++;
      course.clearAhead(s, 7, true);
      emit('caught', { time: stats.time });
    }
  }

  function cues() {
    sim.nextCue = null;
    if (sim.phase !== 'running') return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.type === 'coin' || it.state !== 'ahead' || it.ghost || it === pend || s > it.s) continue;
      const type = it.type === 'duck' ? 'duck' : 'jump', r = type === 'duck' ? radius : T.foot;
      const eta = Math.min(99, (Math.max(0, it.s - r - s) * path.scale(s)) / Math.max(0.3, v));
      cue.type = type; cue.eta = eta; cue.id = it.id; cue.kind = it.kind;
      sim.nextCue = cue;
      if (it.warm && !it.soon && eta < T.soonEta) { it.soon = true; emit('soon', { cue: type, item: it, id: it.id, kind: it.kind, eta }); }
      if (!it.cued && eta <= T.cueEta[lv]) { it.cued = true; emit('cue', { cue: type, item: it, id: it.id, kind: it.kind, eta }); }
      break;
    }
  }

  function step(dt, now, ctl) {
    const st = ctl.state, live = st.tracked !== false;
    if (ctl.events) for (let i = 0; i < ctl.events.length; i++) { // read, never drained here: the caller owns the queue
      const e = ctl.events[i];
      if (seen.has(e)) continue;
      seen.add(e);
      if (sim.phase === 'ready' && autoStart && e.type === 'step') start();
      if (sim.phase !== 'running') continue;
      if (e.type === 'step') stats.steps++;
      else if (e.type === 'jump') { stats.jumps++; queue.push(e); }
      else if (e.type === 'squat') { stats.squats++; queue.push(e); }
    }
    if (sim.phase === 'ready' && autoStart && live && st.cadence > 0.8) start();
    acc += clamp(dt || 0, 0, 0.3);
    if (sim.phase === 'running') course.extend(s, paceAvg, run);
    clock = now - acc * 1000;
    if (pend) pendFrames++;
    while (acc >= H - 1e-9) { acc -= H; sub(ctl, live); }
    if (acc < 0) acc = 0;
    cues();
    // tidy up what is far behind
    let n = 0;
    while (n < items.length && items[n].s + items[n].len < s - 22) n++;
    if (n > 7) { items.copyWithin(0, n); items.length -= n; }

    const R = sim.runner, a = acc / H;
    R.s = sPrev + (s - sPrev) * a; R.y = yPrev + (yRel - yPrev) * a; R.vy = ground ? 0 : vy - gvy;
    R.speed = v; R.targetSpeed = target; R.ground = ground; R.crouch = crouch; R.stride = stride; R.cadence = live ? st.cadence || 0 : 0;
    R.squash = sq; R.lean = lean; R.stumble = stumble; R.wet = wet;
    R.state = sim.phase === 'caught' ? 'asleep' : sim.phase === 'finished' ? 'cheer'
      : stumble > 0.3 ? 'stumble' : !ground ? (vy > gvy ? 'jump' : 'fall') : crouch > 0.35 ? 'duck' : v > 0.4 ? 'run' : 'idle';
  }
  course.extend(0, paceAvg, 0); // something to look at before the start
  return sim;
}
