// A parametric human in front of a camera. Emits MediaPipe-like landmark frames with known ground truth.
// Used by the motion benchmark and by the ?demo=1 mode. Pure JS, no DOM.
//
// World: metres, X = camera right, Y up, Z towards the camera; the person stands near the origin facing +Z.
// Motion is built from segments whose pelvis path is either ballistic (feet off the ground) or a quintic that
// matches position, speed and acceleration at both ends, so take-off speed, flight time and height always agree.

const G = 9.81;
const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const rad = (d) => (d * Math.PI) / 180;

export function makeRng(seed = 1) {
  let a = (seed >>> 0) || 1;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.gauss = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * r()); };
  r.pick = (list) => list[Math.floor(r() * list.length)];
  return r;
}

// Quintic from (y0,v0,a0) to (y1,v1,a1) in T seconds.
function quintic(y0, v0, a0, y1, v1, a1, T) {
  const T2 = T * T, h = y1 - y0;
  const c2 = a0 / 2;
  const c3 = (20 * h - (8 * v1 + 12 * v0) * T - (3 * a0 - a1) * T2) / (2 * T2 * T);
  const c4 = (-30 * h + (14 * v1 + 16 * v0) * T + (3 * a0 - 2 * a1) * T2) / (2 * T2 * T2);
  const c5 = (12 * h - 6 * (v1 + v0) * T - (a0 - a1) * T2) / (2 * T2 * T2 * T);
  return (t) => y0 + t * (v0 + t * (c2 + t * (c3 + t * (c4 + t * c5))));
}

/**
 * opts: height (m), distance (m), camHeight (m), camTilt (deg, + = looking up, 'auto' = aim at the body), fov (vertical, deg),
 * aspect (w/h), fps, fpsJitter (0..1), noise (landmark sigma as a fraction of frame height, or 'low'|'med'|'high'),
 * latencyMs, dropRate (0..1 of frames), swapRate (0..1 of frames), hideLegs, hideHips, seed, fitness (0..1), vary (0..1), wander (m), lagMs (model smoothing),
 * tJitterMs (error of the capture time), quirks (0..1: how much the pose model misbehaves: scale wobble, limb-coupled errors, spikes, repeated frames)
 */
export function createBody(opts = {}) {
  const o = { height: 1.7, distance: 2.5, camHeight: 0.9, camTilt: 'auto', fov: 50, aspect: 16 / 9, fps: 30, fpsJitter: 0.25,
    noise: 'med', latencyMs: 0, dropRate: 0, swapRate: 0, hideLegs: false, hideHips: false, seed: 1, fitness: 0.5, vary: 1, wander: 0.08, lagMs: 18, tJitterMs: 4, quirks: 1, ...opts };
  const sigma = typeof o.noise === 'number' ? o.noise : { none: 0, low: 0.003, med: 0.006, high: 0.01 }[o.noise];
  const rng = makeRng(o.seed);        // motion
  const nrng = makeRng(o.seed * 7919 + 13); // sensor
  const H = o.height;
  const build = { thigh: 0.245 * H, shank: 0.246 * H, ankle: 0.039 * H, torso: 0.288 * H * rng.range(0.95, 1.05), hipW: 0.05 * H, shW: 0.108 * H * rng.range(0.94, 1.08),
    upper: 0.18 * H, fore: 0.15 * H, neck: 0.115 * H, nose: 0.055 * H };
  const hipH = build.thigh + build.shank + build.ankle;
  const vary = (x, k = 0.25) => x * (1 + (rng() * 2 - 1) * k * o.vary);

  // ---- timeline ------------------------------------------------------------------------------------------------
  const queue = [];
  let segs = [];
  const truth = { jumps: [], steps: [], squats: [], actions: [] };
  let end = 0;                                   // compiled up to here (s)
  let st = { y: 0, v: 0, a: 0 };                 // pelvis state at `end` (y relative to straight-leg standing)
  let cur = null;                                // action in progress
  let nextFoot = rng() < 0.5 ? 'L' : 'R';
  const feet = { L: [], R: [] };                 // swings {t0,t1,lift,back,knee}
  let base = { x: 0, z: 0 };                     // where the person stands
  const wanderPh = [rng() * TAU, rng() * TAU, rng() * TAU, rng() * TAU];
  const asym = 1 + (rng() * 2 - 1) * 0.12 * o.vary;

  const push = (T, y, extra = {}) => {
    const s = { t0: end, t1: end + T, y, ...extra };
    segs.push(s);
    end = s.t1;
    if (segs.length > 60 && live) segs.splice(0, segs.length - 40);
    return s;
  };
  let live = false;
  const quint = (T, y1, v1, a1, extra) => { const q = quintic(st.y, st.v, st.a, y1, v1, a1, T); const s = push(T, q, extra); st = { y: y1, v: v1, a: a1 }; return s; };
  const fly = (v0, y1, extra) => {               // ballistic from st.y until pelvis is back at y1
    const y0 = st.y, T = (v0 + Math.sqrt(Math.max(0, v0 * v0 - 2 * G * (y1 - y0)))) / G;
    const s = push(T, (t) => y0 + v0 * t - 0.5 * G * t * t, { air: true, ...extra });
    st = { y: y1, v: v0 - G * T, a: -G };
    return s;
  };
  const endSwings = (t) => {
    if (live) for (const f of ['L', 'R']) if (feet[f].length > 30) feet[f].splice(0, 20);
    for (const f of ['L', 'R']) { const sw = feet[f][feet[f].length - 1]; if (sw && sw.t1 > t + 0.14) sw.t1 = Math.max(t + 0.14, sw.t0 + 0.12); } };

  // Flight fraction of a running/hopping cycle that gives a wanted peak-to-peak bob.
  const liftOffAcc = (T, bob, tf) => -Math.min(G, 0.65 * bob * (TAU / T) ** 2 + (G * tf) / 0.12);
  function flightForBob(T, bob) {
    let lo = 0, hi = 0.66;
    for (let i = 0; i < 18; i++) { const f = (lo + hi) / 2, tf = f * T, v = G * tf / 2, tc = T - tf, a = liftOffAcc(T, bob, tf), b = G * tf * tf / 8 - quintic(0, -v, a, 0, v, a, tc)(tc / 2); if (b < bob) lo = f; else hi = f; }
    return (lo + hi) / 2 * T;
  }

  const arms = {
    hang: () => ({ l: 8, r: 8, el: 15, er: 15, ab: 8 }),
    run: (phase, amp = 30) => ({ l: 12 + amp * Math.sin(phase), r: 12 - amp * Math.sin(phase), el: 85, er: 85, ab: 10 }),
    up: (a) => ({ l: a, r: a, el: 20, er: 20, ab: 12 }),
  };

  // Each action is started with begin(a) and asked for one more chunk of motion at a time.
  const actions = {
    stand: (a) => { if (Math.abs(st.v) > 0.01 || Math.abs(st.y) > 0.001) { const T = clamp(0.2 + Math.abs(st.y) * 1.2, 0.2, 0.6); quint(T, 0, 0, 0, { arms: arms.hang }); a.left -= T; if (a.left <= 0) return true; }
      const T = Math.min(a.left, 0.5); if (T > 0) { const y = st.y; push(T, () => y, { arms: arms.hang, lean: 2, sway: 1 }); } a.left -= 0.5; return a.left <= 0; },

    run: (a) => {
      const T = vary(1 / a.cadence, 0.07) * (nextFoot === 'L' ? asym : 2 - asym);
      const bob = vary(a.bob, 0.22), tf = Math.max(0.012, flightForBob(T, bob)), v = G * tf / 2, tc = T - tf;
      const f = nextFoot, g = f === 'L' ? 'R' : 'L', t0 = end;
      if (a.n === 0 && st.v >= 0) { endSwings(t0); }
      const sw = feet[f][feet[f].length - 1]; if (sw && sw.t1 > t0) sw.t1 = t0 + 0.01;
      const lift = vary(a.lift, 0.25), knee = a.knee, ph0 = f === 'L' ? 0 : Math.PI, amp = a.arms;
      const armFn = (k) => arms.run(ph0 + k * Math.PI, amp);
      let move;                                    // running while drifting over the floor: dx, dz spread over the whole run
      if (a.dx || a.dz) { const x0 = base.x, z0 = base.z, vx = (a.dx || 0) / a.d, vz = (a.dz || 0) / a.d; move = (at) => (t) => [x0 + vx * (at + t), z0 + vz * (at + t)]; base = { x: x0 + vx * T, z: z0 + vz * T }; }
      truth.steps.push({ t: t0, foot: f, kind: 'run' });
      quint(tc, -a.drop, v, liftOffAcc(T, bob, tf), { arms: (k) => armFn(k * tc / T), lean: a.lean, roll: f === 'L' ? 1.5 : -1.5, move: move && move(0) });
      feet[f].push({ t0: end - 0.01, t1: end + tf + T + 0.0, lift, knee });
      fly(v, -a.drop, { arms: (k) => armFn((tc + k * tf) / T), lean: a.lean, move: move && move(tc) }); st.a = liftOffAcc(T, bob, tf);
      nextFoot = g; a.n++; a.left -= T;
      return a.left <= 0;
    },

    hop: (a) => {
      const T = vary(1 / a.rate, 0.07);
      const h = vary(a.h, 0.22), tf = Math.min(Math.sqrt(8 * h / G), 0.68 * T), v = G * tf / 2;
      let tc = T - tf;
      endSwings(end);
      truth.steps.push({ t: end, foot: 'both', kind: 'hop' });
      if (tc > 0.36) { const rest = tc - 0.34; tc = 0.34; quint(rest, 0, 0, 0, { arms: arms.hang }); }
      const plant = 0.03;
      quint(tc, plant, v, -G, { arms: () => arms.up(20), lean: 3, plantEnd: plant + 0.01 });
      fly(v, plant * 0.7, { arms: () => arms.up(25), lean: 3, hopAir: true, fold: 0.01 + rng() * 0.04, plant });
      a.left -= T;
      return a.left <= 0;
    },

    jump: (a) => {
      const h = a.h, plant = a.plant, v = Math.sqrt(2 * G * h);
      endSwings(end);
      const fromMotion = st.v < -0.15;
      const dip = a.dip, td = fromMotion ? a.td * 0.8 : a.td;
      const up = a.armUp;
      quint(td, -dip, 0, clamp(v * v / (2 * (dip + plant)), 4, 22), { arms: () => ({ l: -35, r: -35, el: 20, er: 20, ab: 10 }), lean: 8 + dip * 70 });
      if (a.hold) { const y = st.y; push(a.hold, () => y, { arms: () => arms.up(-20), lean: 8 + dip * 70 }); }
      const tu = a.rush * 1.75 * (dip + plant) / v;
      quint(tu, plant, v, -G, { arms: (k) => arms.up(lerp(-35, up, smooth(k))), lean: 3, plantEnd: plant + 0.02 });
      const t0 = end;
      const tl = fly(v, plant * 0.6, { arms: (k) => arms.up(lerp(up, up * 0.45, smooth(k))), lean: 3, fold: a.fold, plant, hopAir: true });
      truth.jumps.push({ t0, t1: tl.t1, h, kind: a.kind || (fromMotion ? 'moving' : 'still') });
      // Landing: absorb, then rise unless something else follows straight away.
      const next = queue[0], ld = a.land;
      const T = clamp(2.2 * (ld + plant) / v, 0.12, 0.32);
      quint(T, -ld, 0, 6, { arms: () => arms.up(20), lean: 6 + ld * 60 });
      if (!next || !['run', 'hop', 'jump', 'squat'].includes(next.do)) quint(a.rec, 0, 0, 0, { arms: arms.hang });
      return true;
    },

    squat: (a) => {
      endSwings(end);
      const t0 = end, D = a.depth, lean = a.lean;
      const armF = a.armsFwd ? () => arms.up(75) : () => arms.up(20);
      quint(a.down, -D, 0, 0, { arms: armF, lean, sq: 1 });
      const t1 = end;
      if (a.hold > 0) push(a.hold, () => -D, { arms: armF, lean, sq: 1 });
      const t2 = end;
      quint(a.up, a.over, 0, 0, { arms: arms.hang, lean: 3 });
      if (a.over > 0) quint(0.18, 0, 0, 0, { arms: arms.hang, plantEnd: 0 });
      truth.squats.push({ t0, tDown: t1, tUp: t2, t1: end, depth: D, kind: 'squat' });
      return true;
    },

    jumpsquat: (a) => {
      endSwings(end);
      const t0 = end;
      quint(a.down, -a.depth, 0, 0, { arms: () => arms.up(20), lean: a.lean });
      if (a.hold > 0) push(a.hold, () => -a.depth, { arms: () => arms.up(0), lean: a.lean });
      const tUp = end;
      truth.squats.push({ t0, tDown: t0 + a.down, tUp, t1: end + 0.25, depth: a.depth, kind: 'jumpsquat' });
      Object.assign(a, { do: 'jump', dip: a.depth, td: 0.05, hold: 0, kind: 'jumpsquat' });
      return actions.jump(a);
    },

    walk: (a) => {
      const n = Math.max(2, Math.round(a.d * 1.8)), T = a.d / n, x0 = base.x, z0 = base.z, t0 = end, tt = n * T;
      for (let i = 0; i < n; i++) {
        const f = nextFoot; nextFoot = f === 'L' ? 'R' : 'L';
        feet[f].push({ t0: end, t1: end + T * 0.9, lift: 0.07, knee: 0.3 });
        truth.steps.push({ t: end, foot: f, kind: 'walk' });
        const s0 = end;
        push(T, (t) => -0.015 + 0.015 * Math.cos(TAU * t / T), { arms: (k) => arms.run((f === 'L' ? 0 : Math.PI) + k * Math.PI, 18), lean: 3,
          move: (t) => { const k = smooth((s0 + t - t0) / tt); return [x0 + a.dx * k, z0 + a.dz * k]; } });
      }
      base = { x: x0 + a.dx, z: z0 + a.dz };
      st = { y: 0, v: 0, a: 0 };
      return true;
    },

    tiptoe: (a) => { settle(); const h = a.h || 0.07; quint(0.3, h, 0, 0, { arms: () => arms.up(a.reach ? 170 : 20), plantEnd: h + 0.01 }); push(a.d, () => h, { arms: () => arms.up(a.reach ? 170 : 20), hopAir: true, plant: h, fold: 0 }); quint(0.3, 0, 0, 0, { arms: arms.hang }); return true; },
    handsup: (a) => { settle(); push(a.d, () => 0, { arms: () => arms.up(172), lean: 0, sway: 1 }); push(0.35, () => 0, { arms: arms.hang }); return true; },
    wave: (a) => { settle(); const f = a.rate || 1.6, both = a.both, t0 = end; push(a.d, () => 0, { arms: (k, t) => { const w = 90 + 80 * Math.sin(TAU * f * (t - t0)); return { l: w, r: both ? w : 8, el: 30, er: 20, ab: 20 }; }, lean: 1, sway: 1 }); return true; },
    lean: (a) => { settle(); const n = Math.max(1, Math.round(a.d / 1.6)), T = a.d / n; for (let i = 0; i < n; i++) { const s = rng() < 0.5 ? 1 : -1, ang = vary(a.ang); push(T, () => 0, { arms: arms.hang, lean: (k) => (a.side ? 2 : ang * Math.sin(Math.PI * k) ** 2), roll: (k) => (a.side ? s * ang * Math.sin(Math.PI * k) ** 2 : 0) }); } return true; },
  };
  function settle() { endSwings(end); if (Math.abs(st.v) > 0.01 || Math.abs(st.y) > 0.001) quint(0.35, 0, 0, 0, { arms: arms.hang }); }

  const fit = clamp(o.fitness, 0, 1);
  function begin(raw) {                         // fill in random detail once per action
    const a = { ...raw, n: 0 };
    a.left = a.d === undefined ? 1 : a.d;
    if (a.do === 'run') {
      a.cadence = a.cadence || 2.6; a.bob = a.bob ?? clamp(vary(0.055, 0.25), 0.03, 0.1);
      a.drop = a.drop ?? rng.range(0.012, 0.04); a.lift = a.lift ?? rng.range(0.1, 0.26); a.knee = a.knee ?? rng.range(0.35, 0.75);
      a.lean = a.lean ?? rng.range(1, 9); a.arms = a.arms ?? rng.range(12, 40);
    }
    if (a.do === 'hop') { a.rate = a.rate || 2.2; a.h = a.h ?? 0.07; }
    if (a.do === 'jump' || a.do === 'jumpsquat') {
      a.h = a.exact ? a.h ?? 0.28 : vary(a.h ?? lerp(0.18, 0.4, fit), 0.12);
      a.plant = a.plant ?? rng.range(0.03, 0.075); a.dip = a.dip ?? clamp(vary(0.1 + a.h * 0.32, 0.3), 0.07, 0.3); a.td = a.td ?? rng.range(0.18, 0.36);
      a.rush = a.rush ?? rng.range(0.92, 1.18); a.fold = a.fold ?? rng.range(0, 0.16); a.land = a.land ?? rng.range(0.07, 0.22); a.rec = a.rec ?? rng.range(0.22, 0.45);
      a.armUp = a.armUp ?? rng.pick([25, 60, 90, 130, 165]);
    }
    if (a.do === 'squat' || a.do === 'jumpsquat') {
      a.depth = a.exact ? a.depth ?? 0.35 : vary(a.depth ?? lerp(0.25, 0.42, fit), 0.12); a.hold = a.hold ?? rng.range(0, 0.5);
      a.down = a.down ?? Math.max(rng.range(0.38, 0.8), a.depth * 1.15); a.up = Math.max(a.up ?? rng.range(0.32, 0.75), Math.sqrt(5.77 * a.depth / 8.8));   // cannot brake harder than gravity with the feet down
      a.down = Math.max(a.down, Math.sqrt(5.77 * a.depth / 8.8));
      a.lean = a.lean ?? rng.range(10, 24) + a.depth * 55; a.over = a.over ?? (rng() < 0.3 ? rng.range(0.005, 0.03) : 0); a.armsFwd = a.armsFwd ?? rng() < 0.6;
    }
    truth.actions.push({ do: a.do, t0: end });
    return a;
  }
  function compile(t) {
    while (end <= t) {
      if (!cur) cur = begin(queue.shift() || { do: 'stand', d: 0.4 });
      if (!actions[cur.do]) throw new Error('simbody: unknown action ' + cur.do);
      if (actions[cur.do](cur)) { truth.actions[truth.actions.length - 1].t1 = end; cur = null; }
    }
  }

  // ---- pose ----------------------------------------------------------------------------------------------------
  let hint = 0;
  function segAt(t) {
    if (hint >= segs.length || segs[hint].t0 > t) hint = 0;
    while (hint < segs.length - 1 && segs[hint].t1 <= t) hint++;
    return segs[hint];
  }
  const val = (f, k, t, d) => (f === undefined ? d : typeof f === 'function' ? f(k, t) : f);
  function soft(s, i, t) {                       // arm and lean targets, eased across the segment border
    const k = clamp((t - s.t0) / (s.t1 - s.t0), 0, 1);
    const A = s.arms ? s.arms(k, t) : arms.hang(), L = val(s.lean, k, t, 3), R = val(s.roll, k, t, 0);
    return { ...A, lean: L, roll: R };
  }
  const EASE = 0.14;
  function softAt(t) {
    const s = segAt(t), i = hint, a = soft(s, i, t);
    if (t - s.t0 < EASE && i > 0) { const p = segs[i - 1], b = soft(p, i - 1, p.t1 - 1e-6), w = smooth((t - s.t0) / EASE); for (const k in a) a[k] = lerp(b[k], a[k], w); }
    return a;
  }
  function leanSm(t) { let L = 0, R = 0; for (let i = 0; i < 5; i++) { const q = softAt(Math.max(segs[0].t0, t - 0.04 * i)); L += q.lean; R += q.roll; } return [L / 5, R / 5]; }

  const P = []; for (let i = 0; i < 33; i++) P.push([0, 0, 0]);
  const set = (i, x, y, z) => { P[i][0] = x; P[i][1] = y; P[i][2] = z; };

  /** 3D landmark positions (m) at time t seconds; returns the shared array. */
  function pose(t) {
    t = Math.max(0, t);
    compile(t + 0.02);
    const s = segAt(t), k = clamp((t - s.t0) / (s.t1 - s.t0), 0, 1), dy = s.y(clamp(t - s.t0, 0, s.t1 - s.t0));
    const A = softAt(t), [leanD, rollD] = leanSm(t);
    const mv = s.move ? s.move(t - s.t0) : posAt(s);
    const w = o.wander;
    const px = mv[0] + w * (Math.sin(t * 0.41 + wanderPh[0]) * 0.6 + Math.sin(t * 0.17 + wanderPh[1]) * 0.8) + (s.air ? 0 : 0.004 * Math.sin(t * 1.3));
    const pz0 = mv[1] + w * (Math.sin(t * 0.31 + wanderPh[2]) + Math.sin(t * 0.13 + wanderPh[3]));
    const sink = Math.max(0, -dy);
    const pz = pz0 - 0.32 * sink, py = hipH + dy + 0.003 * Math.sin(t * 1.7);
    const phi = rad(leanD), rho = rad(rollD);
    // legs
    const ankle = {};
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      let lift = 0, back = 0;
      const list = feet[side];
      let a0 = 0, a1 = list.length;               // last swing that started before t
      while (a0 < a1) { const c = (a0 + a1) >> 1; if (list[c].t0 < t) a0 = c + 1; else a1 = c; }
      for (let i = a0 - 1; i >= 0 && i >= a0 - 2; i--) {
        const q = list[i]; if (t <= q.t0 || t >= q.t1) continue;
        const u = (t - q.t0) / (q.t1 - q.t0), b = Math.sin(Math.PI * Math.pow(u, 0.85));
        lift = q.lift * b * b * 0.6 + q.lift * b * 0.4; back = lerp(-0.7, 0.55, q.knee) * lift; break;
      }
      if (s.plantEnd) lift = Math.max(lift, s.plantEnd * smooth((k - 0.7) / 0.3));
      if (s.hopAir) lift = Math.max(0, dy - lerp(0, s.plant * 0.4, k)) + s.plant * (1 - k * 0.4) * 0.8 + (s.fold || 0) * Math.sin(Math.PI * k);
      else if (s.air) lift = Math.max(lift, (dy - s.y(0)) * 1.0);
      const hx = px + sx * build.hipW * Math.cos(rho), hy = py + sx * build.hipW * Math.sin(rho), hz = pz;
      const ax = px + sx * build.hipW * 1.35; let ay = build.ankle + lift, az = pz0 + back;
      const Lm = (build.thigh + build.shank) * 0.9995;
      let ddx = ax - hx, ddy = ay - hy, ddz = az - hz, D = Math.hypot(ddx, ddy, ddz);
      if (D > Lm) { const need = Math.sqrt(Math.max(0, Lm * Lm - ddx * ddx - ddz * ddz)); ay = hy - need; ddy = ay - hy; D = Math.hypot(ddx, ddy, ddz); }
      const aa = (build.thigh ** 2 - build.shank ** 2 + D * D) / (2 * D), hh = Math.sqrt(Math.max(0, build.thigh ** 2 - aa * aa));
      // knee bends towards the camera, perpendicular to the hip-ankle line
      const ux = ddx / D, uy = ddy / D, uz = ddz / D; let nx = sx * 0.18, ny = 0, nz = 1; const d = nx * ux + ny * uy + nz * uz; nx -= d * ux; ny -= d * uy; nz -= d * uz; const nl = Math.hypot(nx, ny, nz);
      const kx = hx + ux * aa + (nx / nl) * hh, ky = hy + uy * aa + (ny / nl) * hh, kz = hz + uz * aa + (nz / nl) * hh;
      const q = side === 'L' ? 0 : 1;
      set(23 + q, hx, hy, hz); set(25 + q, kx, ky, kz); set(27 + q, ax, ay, az);
      const pf = clamp(lift / 0.1, 0, 1) * 0.04;
      set(29 + q, ax, ay - 0.035 + pf * 0.3, az - 0.045); set(31 + q, ax + sx * 0.02, ay - 0.04 - pf, az + 0.13);
      ankle[side] = ay;
    }
    // torso, head, arms
    const tx = Math.sin(rho) * -build.torso, ty = Math.cos(phi) * Math.cos(rho) * build.torso, tz = Math.sin(phi) * build.torso;
    const cx = px + tx, cy = py + ty, cz = pz + tz, hphi = phi * 0.55;
    set(0, cx + Math.sin(rho) * -build.neck, cy + Math.cos(hphi) * build.neck - Math.sin(hphi) * 0.03, cz + build.nose + Math.sin(hphi) * build.neck);
    for (let i = 1; i <= 10; i++) { const sx = [1, 1, 1, -1, -1, -1, 1, -1, 1, -1][i - 1], m = i <= 6; set(i, P[0][0] + sx * (m ? 0.03 : i <= 8 ? 0.075 : 0.025), P[0][1] + (m ? 0.035 : i <= 8 ? 0.02 : -0.03), P[0][2] - (i === 7 || i === 8 ? 0.1 : 0.02)); }
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1, q = side === 'L' ? 0 : 1, al = rad(side === 'L' ? A.l : A.r), el = rad(side === 'L' ? A.el : A.er), ab = Math.sin(rad(A.ab));
      const shrug = 0.035 * clamp((al - Math.PI / 2) / (Math.PI / 2), 0, 1);
      const sX = cx + sx * build.shW * Math.cos(rho), sY = cy + shrug + sx * build.shW * Math.sin(rho), sZ = cz;
      const a1 = al, a2 = al + el * (al > 1.5 ? 0.3 : 1);
      const eX = sX + sx * ab * build.upper, eY = sY - Math.cos(a1) * build.upper, eZ = sZ + Math.sin(a1) * build.upper;
      const wX = eX + sx * ab * 0.4 * build.fore, wY = eY - Math.cos(a2) * build.fore, wZ = eZ + Math.sin(a2) * build.fore;
      set(11 + q, sX, sY, sZ); set(13 + q, eX, eY, eZ); set(15 + q, wX, wY, wZ);
      for (const j of [17, 19, 21]) set(j + q, wX + sx * 0.01, wY - Math.cos(a2) * 0.07, wZ + Math.sin(a2) * 0.07);
    }
    P.hipRise = dy;
    return P;
  }
  function posAt(s) { if (s.pos) return s.pos; return (s.pos = [lastMove(s)[0], lastMove(s)[1]]); }
  function lastMove(s) { for (let i = segs.indexOf(s) - 1; i >= 0; i--) { if (segs[i].move) return segs[i].move(segs[i].t1 - segs[i].t0); if (segs[i].pos) return segs[i].pos; } return [0, 0]; }

  // ---- camera --------------------------------------------------------------------------------------------------
  const tanV = Math.tan(rad(o.fov) / 2);
  let tilt = o.camTilt;
  if (tilt === 'auto') {                        // like a person propping a phone: get head and as much of the body as fits
    const top = Math.atan2(H * 1.12 - o.camHeight, o.distance), bottom = Math.atan2(0 - o.camHeight, o.distance), half = rad(o.fov) / 2;
    tilt = top - bottom <= 2 * half ? (top + bottom) / 2 : top - half;
    tilt = (tilt * 180) / Math.PI;
  }
  const ct = Math.cos(rad(tilt)), sn = Math.sin(rad(tilt));
  function project(p, out) {
    const X = p[0], Y = p[1] - o.camHeight, Z = Math.max(0.1, o.distance - p[2]);
    const depth = Math.max(0.15, Z * ct + Y * sn), up = Y * ct - Z * sn;
    out.y = 0.5 - up / (depth * 2 * tanV); out.x = 0.5 + X / (depth * 2 * tanV * o.aspect); out.z = (depth - o.distance) / (2 * tanV * o.distance);
    return out;
  }

  // ---- sensor --------------------------------------------------------------------------------------------------
  const nState = []; for (let i = 0; i < 33; i++) nState.push({ x: 0, y: 0, fx: null, fy: null, vis: 1 });
  const W = Array.from({ length: 33 }, (_, i) => (i === 0 ? 0.7 : i <= 10 ? 0.7 : i <= 12 ? 0.75 : i <= 14 ? 1.1 : i <= 22 ? 1.5 : i <= 24 ? 0.85 : i <= 26 ? 1.15 : 1.5));
  const wob = [nrng() * TAU, nrng() * TAU, nrng.range(0.4, 1.7), nrng.range(0.3, 1.1)]; let lastLm = null;
  let lastT = null, common = [0, 0], swapLeft = 0, swapWhole = false, dropLeft = 0;
  const glitches = [];

  /** Landmark frame as the camera pipeline would deliver it at tMs. */
  function sample(tMs) {
    const t = (tMs - o.latencyMs) / 1000;
    if (t < 0) return { t: tMs - o.latencyMs, lm: null, aspect: o.aspect };
    const p3 = pose(t), dt = lastT === null ? 0.033 : clamp(t - lastT, 0.001, 0.3);
    lastT = t;
    if (dropLeft > 0) dropLeft--;
    else if (o.dropRate && nrng() < o.dropRate) dropLeft = nrng() < 0.25 ? Math.ceil(nrng() * 0.25 * o.fps) : 1;
    const g = glitches.find((q) => t >= q.t && t < q.t + q.d);
    const lm = [], rho = Math.exp(-dt / 0.09), kf = 1 - Math.exp(-dt / Math.max(0.001, o.lagMs / 1000)), q = Math.sqrt(1 - rho * rho);
    for (let c = 0; c < 2; c++) common[c] = common[c] * rho + nrng.gauss() * sigma * 0.35 * q;
    // the model's own habits: hips follow a lifted knee a little, shoulders follow the arms, the whole figure breathes in scale
    const Qk = o.quirks, midY = (p3[11][1] + p3[23][1]) / 2, scaleW = 1 + Qk * (0.009 * Math.sin(TAU * wob[2] * t + wob[0]) + 0.007 * Math.sin(TAU * wob[3] * t + wob[1]));
    const kneeL = Math.max(0, p3[25][1] - p3[23][1] + build.thigh), kneeR = Math.max(0, p3[26][1] - p3[24][1] + build.thigh);
    const armL = Math.max(0, p3[13][1] - p3[11][1] + build.upper), armR = Math.max(0, p3[14][1] - p3[12][1] + build.upper);
    const spike = Qk && nrng() < 0.004 * Qk ? nrng.gauss() * 0.02 : 0, spikeSet = Math.floor(nrng() * 3);
    for (let i = 0; i < 33; i++) {
      const s = nState[i], q3 = [p3[i][0] * scaleW, midY + (p3[i][1] - midY) * scaleW, p3[i][2]];
      if (i === 23) q3[1] += 0.09 * kneeL * Qk; if (i === 24) q3[1] += 0.09 * kneeR * Qk;
      if (i === 11) q3[1] += 0.05 * armL * Qk; if (i === 12) q3[1] += 0.05 * armR * Qk;
      const m = project(q3, { x: 0, y: 0, z: 0, visibility: 1 });
      if (spike && (spikeSet === 0 || (spikeSet === 1 ? i < 13 : i >= 23))) m.y += spike;
      const vx = s.fx === null ? 0 : (m.x - s.fx) / dt, vy = s.fy === null ? 0 : (m.y - s.fy) / dt;
      const speed = Math.hypot(vx * o.aspect, vy);
      s.fx = s.fx === null ? m.x : s.fx + (m.x - s.fx) * kf; s.fy = s.fy === null ? m.y : s.fy + (m.y - s.fy) * kf;
      let out = Math.max(0, -m.y, m.y - 1, -m.x, m.x - 1);
      if (o.hideLegs && i >= 25) out = Math.max(out, 0.2);
      if (o.hideHips && i >= 23) out = Math.max(out, 0.2);
      const hidden = out > 0.02, sg = (sigma * W[i] + (i >= 13 ? 0.0035 * Math.min(speed, 3) * (sigma / 0.006) : 0.002 * Math.min(speed, 2) * (sigma / 0.006))) * (hidden ? 3.5 : 1);
      s.x = s.x * rho + nrng.gauss() * sg * 0.7 * q; s.y = s.y * rho + nrng.gauss() * sg * 0.7 * q;
      let x = s.fx + (s.x + nrng.gauss() * sg * 0.7 + common[0]) / o.aspect, y = s.fy + s.y + nrng.gauss() * sg * 0.7 + common[1];
      if (hidden && i >= 23 && (o.hideLegs || o.hideHips || m.y > 1)) y = lerp(y, 1.02 + (i - 23) * 0.012, 0.6);   // the model guesses near the frame edge
      const vt = hidden ? clamp(0.32 - out * 1.2, 0.02, 0.4) : 0.93; s.vis += (vt - s.vis) * (1 - Math.exp(-dt / 0.08));
      if (g) { x = 0.5 + (x - 0.5) * (g.s || 1) + (g.dx || 0); y = 0.5 + (y - 0.5) * (g.s || 1) + (g.dy || 0); }
      m.x = x; m.y = y; m.visibility = clamp(s.vis + nrng.gauss() * 0.03, 0, 1);
      lm.push(m);
    }
    if (swapLeft > 0) swapLeft--; else if (o.swapRate && nrng() < o.swapRate) { swapLeft = Math.floor(nrng() * 3) + 1; swapWhole = nrng() < 0.5; }
    if (swapLeft > 0) for (let i = swapWhole ? 11 : 25; i < 33; i += 2) { const a = lm[i]; lm[i] = lm[i + 1]; lm[i + 1] = a; }
    const tOut = tMs - o.latencyMs + clamp(nrng.gauss(), -2.5, 2.5) * o.tJitterMs;
    if (Qk && lastLm && nrng() < 0.01 * Qk) return { t: tOut, lm: lastLm, aspect: o.aspect };   // the same video frame delivered twice
    lastLm = lm;
    return { t: tOut, lm: dropLeft > 0 ? null : lm, aspect: o.aspect };
  }

  let origin = null;
  const body = {
    opts: o, truth, pose, project,
    /** Append scripted actions. */
    play(list) { for (const a of Array.isArray(list) ? list : [list]) queue.push(a); return body; },
    /** Stop the current run/hop/stand at its next step and do these instead (live demo). Pending actions are dropped. */
    interrupt(list) { queue.length = 0; if (cur) cur.left = 0; return body.play(list); },
    /** Nothing left to do but stand. */
    get idle() { return !queue.length && (!cur || cur.do === 'stand'); },
    get endTime() { return end * 1000; },
    /** Compile everything queued so far; returns the end time in ms. */
    finish() { while (queue.length || cur) compile(end); return end * 1000; },
    /** Another skeleton takes over for d seconds: {t, d, dx, dy, s}. */
    glitch(g) { glitches.push(g); return body; },
    /** Live use: frame at a performance.now() time. The first call sets time zero. */
    frame(tMs) { if (origin === null) { origin = tMs; live = true; } const f = sample(tMs - origin); f.t += origin; return f; },
    /** Offline use: all frames of the script, at uneven camera times. */
    *frames(untilMs = body.finish()) {
      let t = 1000 * nrng() / o.fps;
      while (t < untilMs) { yield sample(t + o.latencyMs); let d = 1000 / o.fps * (1 + (nrng() * 2 - 1) * o.fpsJitter); if (nrng() < 0.015) d *= 1 + nrng() * 1.5; t += d; }
    },
  };
  return body;
}
