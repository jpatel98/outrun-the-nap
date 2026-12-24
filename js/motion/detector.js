// Turns MediaPipe pose landmarks into game controls: run / hop / jump / squat / hands-up.
//
// Idea in one paragraph: hips, shoulders and nose are fused into one vertical body signal in metres (torso = 0.5 m), relative to
// a slowly adapting standing level. A constant-acceleration Kalman filter on the real timestamps gives height y and speed v.
// The jump decision uses the *ballistic energy height* E = y + v^2/2g: at take-off it already equals the height the hips are
// about to reach, so a real jump can be told from a running bob long before the apex, and a quick stand-up from a squat
// (fast, but still low) never qualifies. The threshold on E sits between this player's bobs/hops and this player's jumps.

const G = 9.81;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

const TUNE = {
  jerk: 95,            // process noise of the filter (m/s^3 per sqrt Hz)
  rMin: 0.004, rMax: 0.03,
  kSigma: 1.3, kDrop: 0.4,         // confidence margin on E, in sigmas
  thrBase: 0.14,       // E needed for a jump when nothing is known about the player (m)
  jFrac: 0.43, thrMin: 0.105, thrMax: 0.155,   // ... and when it is: a share of their own jump
  envMul: 1.4, envAdd: 0.035,
  vMin: 1.15,          // the push-off must have reached this speed (m/s)
  yGate: 0.0,          // hips must have reached this height (m)
  gLo: 0.03, gHi: 0.07, ga: 5,
  leapV: 3.6,
  leap: 4.6,           // faster than this is not a person (m/s)
  bob0: 0.022, bobStrong: 0.042, leg0: 0.04, legStrong: 0.075, strongR: 4, solidR: 2.6, strongL: 3.5,
  huber: 2,
  legSig: 2.2, vNoise: 14, ampNoise: 1.6, legCap: 0.1, srcLo: 0.6, srcHi: 0.85, lock: 0.3, lagHi: 27, landDwell: 320, coast: 1.2, footStill: 0.026, stillK: 2.6, halfLag: 0.55, hopBob: 0.115, recover: 250,
  dwell: 230,          // ms below the squat line before it counts
};
const DEFAULT_PROFILE = { v: 1, calibrated: false, jump: 0.3, squat: 0.34, seen: 0, runBob: 0.035, runCadence: 2.6, torsoPerShoulder: 1.36 };

export function createDetector(opts = {}) {
  const T = { ...TUNE, ...(opts.tune || {}) };
  const state = { tracked: false, cadence: 0, gait: 'idle', crouch: 0, rise: 0, airborne: false, handsUp: 0, quality: 0 };
  const events = [];
  const framing = { ok: false, problem: 'no_body', box: { x0: 0, y0: 0, x1: 0, y1: 0 }, legs: false };
  const calib = { stage: 'idle', progress: 0, message: 'idle', count: 0, need: 0, problem: null, since: 0 };
  let profile = { ...DEFAULT_PROFILE, ...(opts.profile || {}) };

  // ---- working state -------------------------------------------------------------------------------------------
  let S;                                          // everything that reset() clears
  function fresh() {
    return {
      t: -1, sum: NaN, tGood: -1, tBack: -1, tReject: -1, gap0: 0,
      torso: 0, shW: 0, ratio: profile.torsoPerShoulder, zoom: 0, torsoF: 0, shF: 0,
      parts: [{ b: 0, on: false, w: 0, y: 0 }, { b: 0, on: false, w: 0, y: 0 }, { b: 0, on: false, w: 0, y: 0 }],
      settle: 0, inhibit: 0, mem: null, tStable: -1, x: 0, side: 1, raw: 0,
      k: [0, 0, 0], P: [1, 0, 0, 1, 0, 1], r: 0.008,
      // legs
      alt: false, arms: false, altWas: 0, dl: 0, d1: 0, d2: 0, dn: 2e-4, dlAmp: 0, legUp: 0, legs: false, footRef: 0, footOn: false, footRise: 0, footAmp: 0, still: false,
      // bob steps
      vAmp: 0, vDir: 0, yLo: 0, yHi: 0, bob: 0, env: profile.runBob, envT: -1e9, 
      cad: 0, holdUntil: -1, legAlt: 0, phase: 0, lastEv: -1e9, runT: 0, lastFoot: 'R', lastStep: -1e9, conf: 0,
      bufN: 0, bufI: 0, bufT: 0, preT: 0, preY: 0, preD: 0, A: [], B: [], src: 0, hopness: 0,
      // jump
      jump: null, landT: -1e9, vPeak: 0, vPeakT: -1e9, yMin: 0, yMinA: 0, yMinB: 0, yMinT: -1e9, odd: false, leap: 0, leapT: -1e9, leapV: 0, jt: [], lastApex: 0,
      // squat
      belowT: -1, squat: null, dipMax: 0, late: null, highT: -1, lowT: -1,
      hands: 0, handsLatched: false, dbg: {},
    };
  }
  S = fresh();
  const emit = (e) => { events.push(e); if (events.length > 200) events.shift(); return e; };

  // ---- filter ----------------------------------------------------------------------------------------------------
  function predict(dt) {
    const [y, v, a] = S.k, P = S.P, d2 = dt * dt / 2;
    S.k[0] = y + v * dt + a * d2; S.k[1] = v + a * dt;
    // P = F P F' + Q, P = [yy, yv, ya, vv, va, aa]
    const [yy, yv, ya, vv, va, aa] = P;
    const a0 = yy + dt * yv + d2 * ya, a1 = yv + dt * vv + d2 * va, a2 = ya + dt * va + d2 * aa;
    const b1 = vv + dt * va, b2 = va + dt * aa, q = T.jerk * T.jerk, t2 = dt * dt, t3 = t2 * dt;
    P[0] = a0 + dt * a1 + d2 * a2 + q * t3 * t2 / 20; P[1] = a1 + dt * a2 + q * t2 * t2 / 8; P[2] = a2 + q * t3 / 6;
    P[3] = b1 + dt * b2 + q * t3 / 3; P[4] = b2 + q * t2 / 2; P[5] = aa + q * dt;
  }
  function correct(z, r) {
    const P = S.P, e = z - S.k[0], s0 = P[0] + r * r, h = Math.abs(e) / (T.huber * Math.sqrt(s0));
    S.odd = h > 1;
    const s = h > 1 ? s0 * h * h : s0, k0 = P[0] / s, k1 = P[1] / s, k2 = P[2] / s;
    S.k[0] += k0 * e; S.k[1] += k1 * e; S.k[2] = clamp(S.k[2] + k2 * e, -40, 40);
    const [yy, yv, ya, vv, va, aa] = P;
    P[0] = yy - k0 * yy; P[1] = yv - k0 * yv; P[2] = ya - k0 * ya; P[3] = vv - k1 * yv; P[4] = va - k1 * ya; P[5] = aa - k2 * ya;
    return e;
  }
  // In the air the only acceleration is gravity: tell the filter so, it makes the speed estimate much sharper.
  function gravity(ra) {
    const P = S.P, s = P[5] + ra * ra, e = -G - S.k[2], k0 = P[2] / s, k1 = P[4] / s, k2 = P[5] / s;
    S.k[0] += k0 * e; S.k[1] += k1 * e; S.k[2] += k2 * e;
    const ya = P[2], va = P[4], aa = P[5];
    P[0] -= k0 * ya; P[1] -= k0 * va; P[2] -= k0 * aa; P[3] -= k1 * va; P[4] -= k1 * aa; P[5] -= k2 * aa;
  }
  function resetFilter(y) { S.k = [y, 0, 0]; S.P = [4e-4, 0, 0, 0.09, 0, 4]; }

  // ---- landmarks -> metric signals -----------------------------------------------------------------------------
  const vis = (p) => (p ? (p.visibility === undefined ? 1 : p.visibility) : 0);
  const wv = (a) => clamp((a - 0.35) / 0.35, 0, 1);
  const M = { ok: false };
  function measure(lm, aspect) {
    const L = lm[11], R = lm[12], hl = lm[23], hr = lm[24], n = lm[0];
    const vs = Math.min(vis(L), vis(R)), vh = Math.min(vis(hl), vis(hr)), vn = vis(n);
    M.shx = (L.x + R.x) / 2 * aspect; M.shy = (L.y + R.y) / 2; M.shw = Math.hypot((L.x - R.x) * aspect, L.y - R.y);
    M.sgn = Math.sign(L.x - R.x);
    M.hx = (hl.x + hr.x) / 2 * aspect; M.hy = (hl.y + hr.y) / 2; M.ny = n.y; M.nx = n.x * aspect;
    M.torso = Math.hypot(M.hx - M.shx, M.hy - M.shy);
    M.ws = wv(vs); M.wh = wv(vh); M.wn = wv(vn);
    M.ok = M.ws > 0.25 && (M.wh > 0.2 || M.wn > 0.2) && isFinite(M.shy + M.hy + M.ny) && M.shw > 0.01;
    M.q = clamp((vs * 2 + vh * 1.2 + vn * 0.8) / 4, 0, 1);
    return M.ok;
  }

  // ---- main entry ------------------------------------------------------------------------------------------------
  function push(frame) {
    const t = frame.t;
    if (!(t > S.t)) return;
    const lm = frame.lm;
    if (lm && lm.length > 24) {                    // the same picture delivered twice carries no news
      const sum = lm[0].x + lm[0].y + lm[11].y + lm[12].y + lm[23].y + lm[24].y;
      if (sum === S.sum && t - S.t < 150) return;
      S.sum = sum;
    }
    const dtMs = S.t < 0 ? 33 : t - S.t;
    S.t = t;
    const ok = !!lm && lm.length >= 29 && measure(lm, frame.aspect || 1);
    if (!ok) return noBody(t, dtMs);
    frameInfo(lm);

    const dt = Math.min(dtMs, 1000) / 1000;
    const gap = S.tGood < 0 ? 1e9 : t - S.tGood;
    if (S.tGood < 0 || gap > 900) acquire(t);
    else if (!plausible(S.tReject < 0 ? gap / 1000 : S.gap0 + 0.3 * (t - S.tReject) / 1000)) {
      if (S.tReject < 0) { S.tReject = t; S.gap0 = gap / 1000; }
      if (t - S.tReject < 260) { quality(dt, 0.2); if (t - S.tGood > 150) tidyAfterLoss(t); housekeeping(t, dt); return; }
      acquire(t);                                 // it has stayed over there: take it as the new body, quietly
    }
    S.tReject = -1; S.tGood = t;
    if (!state.tracked) {
      if (S.tBack < 0) S.tBack = t;
      if (t - S.tBack >= 280) { state.tracked = true; emit({ type: 'found', t }); }
    }
    if (S.tStable < 0) S.tStable = t;
    const gdt = clamp(gap / 1000, 0.001, 0.9);
    scale(gdt);
    const z = fuse(gdt);
    if (S.settle > 0) { resetFilter(z); } else { predict(gdt); }
    const e = S.settle > 0 ? 0 : correct(z, S.r * Math.sqrt(clamp(0.033 / gdt, 1, 2)));   // noise of neighbouring frames is not independent
    if (S.settle <= 0) { const n = clamp(e * e - S.P[0], 0, 1e-3); S.r = clamp(Math.sqrt(S.r * S.r + (n * 0.8 - S.r * S.r) * ease(gdt, 1.2)), T.rMin, T.rMax); }
    const inc = z - S.raw; S.raw = z;             // biggest single-frame leap of the last quarter second
    if (inc > S.leap || t - S.leapT > 250) { S.leap = inc; S.leapT = t; S.leapV = inc / gdt; }
    if (S.settle <= 0) { const y = S.k[0], v = S.k[1]; if (y > T.gLo && (v > 0.8 || (S.jump && v > -2 && y > 0.09))) gravity(y > T.gHi ? T.ga : T.ga * 2.5); }
    legs(lm, frame.aspect || 1, gdt, t);
    baseline(t, gdt);
    jumpLogic(t, gdt);
    squatLogic(t, gdt);
    stepLogic(t, gdt);
    hands(lm, t, gdt);
    quality(gdt, 1);
    housekeeping(t, dt);
  }

  function quality(dt, on) { const q = on === 1 ? M.q * clamp(1.15 - S.r * 14, 0.35, 1) : 0; state.quality += (q - state.quality) * ease(dt, 0.25); }

  function noBody(t, dtMs) {
    if (S.tGood >= 0 && t - S.tGood > 150) tidyAfterLoss(t);
    S.tBack = -1;
    quality(dtMs / 1000, 0);
    if (S.tGood < 0 || t - S.tGood > 400) { framing.ok = false; framing.problem = 'no_body'; framing.legs = false; }
    housekeeping(t, Math.min(dtMs, 1000) / 1000);
  }
  function tidyAfterLoss(t) {
    if (state.tracked && t - S.tGood > 700) {
      state.tracked = false; S.tBack = -1; emit({ type: 'lost', t });
      if (S.jump) land(t); if (S.squat) { S.squat = null; emit({ type: 'stand', t }); }
      S.belowT = -1; state.crouch = 0; state.rise = 0; S.cad = 0; state.gait = 'idle'; state.handsUp = 0; S.hands = 0;
    }
  }
  function acquire(t) {
    const first = S.tGood < 0, old = S.mem;
    if (S.tStable >= 0 && S.tGood - S.tStable > 900) S.mem = { t: S.tGood, torso: S.torso, shW: S.shW, x: S.x, b: S.parts.map((p) => (p.on ? p.b : null)), ratio: S.ratio };
    S.tStable = -1;
    // Back where the player stood a moment ago (someone walked through the picture): take the old standing level again.
    for (const m of [old, S.mem]) if (m && t - m.t < 8000 && Math.abs(Math.log(M.shw / m.shW)) < 0.2 && Math.abs(M.shx - m.x) * 0.5 / m.torso < 0.45
      && (M.wh < 0.5 || Math.abs(Math.log(M.torso / m.torso)) < 0.25)) {
      const y = [M.hy, M.shy, M.ny], w = [M.wh, M.ws, M.wn];
      S.torso = S.torsoF = m.torso; S.shW = S.shF = m.shW; S.ratio = m.ratio; S.x = M.shx; S.footOn = false; S.belowT = -1; S.vPeak = 0; S.settle = 0; S.inhibit = t + 260;
      S.parts.forEach((p, i) => { p.y = y[i]; p.w = w[i]; p.on = m.b[i] !== null && w[i] > 0.1; if (p.on) p.b = m.b[i]; });
      if (S.parts.some((p) => p.on)) { S.tStable = t; resetFilter(level(0.5 / S.torso)); if (S.jump) land(t); S.bufN = 0; S.tGood = t; return; }
    }
    S.torso = 0; S.shW = 0; S.settle = first ? 0.3 : 0.25; S.inhibit = t + (first ? 350 : 450);
    for (const p of S.parts) p.on = false;
    S.footOn = false; S.x = M.shx; S.k = [0, 0, 0]; S.belowT = -1; S.vPeak = 0;
    if (S.jump) land(t);
    if (S.squat) { S.squat = null; emit({ type: 'stand', t }); }
    S.tGood = t;
  }

  function plausible(dt) {
    if (!S.torso || S.settle > 0) return true;
    const m = 0.5 / S.torso, tol = 0.05 + 3 * S.r, lim = T.leap * dt + tol;
    const zoom = Math.abs(Math.log(M.shw / S.shF)), zoomT = M.wh > 0.5 ? Math.abs(Math.log(M.torso / S.torsoF)) : zoom;
    if (Math.min(zoom, zoomT) > 0.3 + dt) return false;
    if (Math.abs(M.shx - S.x) * m > 3.2 * dt + tol + 0.03) return false;
    let num = 0, den = 0;
    const y = [M.hy, M.shy, M.ny], w = [M.wh, M.ws, M.wn * 0.45];
    for (let i = 0; i < 3; i++) if (S.parts[i].on && w[i] > 0.1) { num += w[i] * (S.parts[i].y - y[i]) * m; den += w[i]; }
    return den === 0 || Math.abs(num / den) < lim;
  }

  function scale(dt) {
    const hipsOk = M.wh > 0.6;
    if (hipsOk && S.torso) S.ratio += (clamp(M.torso / M.shw, 0.9, 2.2) - S.ratio) * ease(dt, 4) * (Math.abs(S.k[0]) < 0.08 ? 1 : 0);
    const tp = hipsOk ? M.torso : M.shw * S.ratio;
    if (!S.torso) { S.torso = S.torsoF = tp; S.shW = S.shF = M.shw; if (hipsOk) S.ratio = clamp(M.torso / M.shw, 0.9, 2.2) * 0.5 + S.ratio * 0.5; return; }
    S.torsoF += (tp - S.torsoF) * ease(dt, 0.12); S.shF += (M.shw - S.shF) * ease(dt, 0.12);
    // Moving towards or away from the camera scales everything alike; bending, turning or squatting does not.
    const a = Math.log(S.torsoF / S.torso), b = Math.log(S.shF / S.shW);
    S.zoom = a * b > 0 ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0;
    const up = S.jump || S.squat || S.k[0] < -0.1 ? 0 : 1;
    const drift = Math.abs(S.zoom) > 0.06;
    const tau = S.settle > 0 ? 0.1 : drift ? 0.45 : tp > S.torso ? 1.2 : 2.2;
    if (up || drift) { S.torso += (tp - S.torso) * ease(dt, tau); S.shW += (M.shw - S.shW) * ease(dt, S.settle > 0 ? 0.1 : drift ? 0.45 : 1.6); }
    S.x = M.shx; S.side = clamp(S.side + M.sgn * ease(dt, 0.4), -1, 1);
  }

  // Weighted height of the body above its standing level, metres.
  function fuse(dt) {
    const m = 0.5 / S.torso, ys = [M.hy, M.shy, M.ny], ws = [M.wh, M.ws, M.wn * 0.45], P = S.parts;
    for (let i = 0; i < 3; i++) {
      const p = P[i], w = ws[i];
      p.w += (w - p.w) * ease(dt, 0.1); p.y = ys[i];
      if (w < 0.1) { p.on = false; continue; }
      if (!p.on) { p.on = true; p.b = p.y + (S.settle > 0 ? 0 : S.k[0] / m); }
      if (S.settle > 0) p.b += (p.y - p.b) * ease(dt, 0.12);
    }
    if (S.settle > 0) S.settle -= dt;
    return level(m);
  }
  function level(m) {
    let num = 0, den = 0;
    for (const p of S.parts) if (p.on) { const w = Math.max(p.w, 0.02); num += w * (p.b - p.y) * m; den += w; }
    return den ? num / den : S.k[0];
  }
  const partRise = (i) => (S.parts[i].on && S.parts[i].w > 0.4 ? (S.parts[i].b - S.parts[i].y) * 0.5 / S.torso : null);

  // The standing level follows slow drift and freezes while the body is really somewhere else.
  function baseline(t, dt) {
    if (S.settle > 0) return;
    const [y, v] = S.k, drift = Math.abs(S.zoom) > 0.06, running = S.cad > 0;
    let tau = Infinity;
    if (S.jump || t - S.landT < 200) tau = Infinity;
    else if (drift && !S.squat && Math.abs(v) < 1) tau = 0.3;
    else if (y > 0.07 && Math.abs(v) < 0.6) { if (S.highT < 0) S.highT = t; tau = t - S.highT > 250 ? 0.25 : 1; }
    else if (y > -0.09) tau = running ? 0.9 : 0.8;
    else { if (S.lowT < 0) S.lowT = t; if (t - S.lowT > 9000) tau = 2; }
    if (!(y > 0.07)) S.highT = -1;
    if (y > -0.09) S.lowT = -1;
    if (tau === Infinity) return;
    const k = ease(dt, tau), m = 0.5 / S.torso, before = level(m);
    for (const p of S.parts) if (p.on) p.b += (p.y - p.b) * k;
    S.k[0] += level(m) - before;
  }

  // Leg signals: which foot is up, and whether both feet have left the ground.
  function legs(lm, aspect, dt, t) {
    const m = 0.5 / S.torso, s = S.side >= 0 ? 1 : -1;
    const pair = (i, j) => {
      const a = lm[i], b = lm[j], w = Math.min(wv(vis(a)), wv(vis(b)));
      const flip = (a.x - b.x) * aspect * m * s < -0.03;             // labels swapped: trust left/right order in the picture
      return flip ? [w, b.y, a.y] : [w, a.y, b.y];
    };
    const an = pair(27, 28), kn = pair(25, 26);
    const w = an[0] + kn[0] * 0.8;
    S.legs = w > 0.5; S.arms = false; S.legAlt = 0;
    let d, floor = S.cad > 0 ? 0.03 : T.leg0;
    if (S.legs) d = ((an[2] - an[1]) * an[0] + (kn[2] - kn[1]) * kn[0] * 0.8) / w * m;   // + = left foot higher
    else {                                         // legs out of the picture: the arms of a runner swing against the legs
      const wr = pair(15, 16), el = pair(13, 14), wa = wr[0] + el[0] * 0.7;
      S.arms = wa > 0.6 && S.hands === 0;
      if (S.arms) { d = ((wr[1] - wr[2]) * wr[0] + (el[1] - el[2]) * el[0] * 0.7) / wa * m; floor = 0.045; }
    }
    S.alt = S.legs || S.arms;
    if (S.altWas !== (S.legs ? 1 : S.arms ? 2 : 0)) { S.altWas = S.legs ? 1 : S.arms ? 2 : 0; S.dl = S.d1 = S.d2 = d || 0; S.legUp = 0; S.dlAmp = 0; S.A.length = 0; }
    if (!S.alt) { S.dl = 0; S.footOn = false; S.legUp = 0; S.footRise = 0; S.dlAmp = 0; S.still = false; return; }
    const jit = d - 2 * S.d1 + S.d2; S.d2 = S.d1; S.d1 = d;           // frame-to-frame jitter of the legs, mostly noise
    S.dn += (Math.min(jit * jit / 6, 0.01) - S.dn) * ease(dt, 0.8);
    const sd = Math.sqrt(S.dn);
    S.dl += (d - S.dl) * ease(dt, clamp(sd * 1.6, 0.012, 0.05));
    S.dlAmp = Math.max(Math.abs(S.dl), S.dlAmp * Math.exp(-dt / 0.9));
    const thr = Math.max(floor, 0.3 * S.dlAmp, Math.min(T.legCap, (S.cad > 0 ? (S.hopness > 0.5 ? T.legSig + 0.4 : T.legSig - 0.6) : T.legSig) * sd));
    if (S.dl > thr && S.legUp !== 1) { S.legAlt = 'R'; S.legUp = 1; }        // left rises: weight has gone to the right foot
    else if (S.dl < -thr && S.legUp !== -1) { S.legAlt = 'L'; S.legUp = -1; }
    if (!S.legs) { S.footOn = false; S.footRise = 0; S.footAmp = 1; S.still = false; return; }
    if (an[0] > 0.5) {
      const low = Math.max(an[1], an[2]);
      if (!S.footOn) { S.footRef = low; S.footOn = true; }
      S.footRise = (S.footRef - low) * m; S.footAmp = Math.max(S.footRise, S.footAmp * Math.exp(-dt / 0.8));
      if (!S.jump) S.footRef += (low - S.footRef) * ease(dt, low > S.footRef ? 0.15 : 0.6);
    } else { S.footOn = false; S.footRise = 0; S.footAmp = 1; }
    S.still = S.footAmp < Math.max(T.footStill, T.stillK * sd) && S.dlAmp < Math.max(0.045, T.stillK * sd);   // both feet planted
  }

  // ---- jump ------------------------------------------------------------------------------------------------------
  function threshold() {
    const J = profile.jump;
    if (cal.on && calib.stage === 'jump') return clamp(Math.max(0.1, S.env * 1.3 + 0.025), 0.1, 0.17);
    let th = profile.calibrated || profile.seen >= 3 ? clamp(J * T.jFrac, T.thrMin, T.thrMax) : T.thrBase;
    th = Math.max(th, Math.min(S.env * T.envMul + T.envAdd, Math.max(J * 0.85, S.env + 0.05)));
    return th;
  }
  function jumpLogic(t, dt) {
    const [y, v] = S.k, P = S.P;
    const vp = Math.max(0, v), E = y + vp * vp / (2 * G);
    const g = vp / G, sE = Math.sqrt(Math.max(1e-8, P[0] + 2 * g * P[1] + g * g * P[3]));
    if (v > S.vPeak || t - S.vPeakT > 260) { S.vPeak = Math.max(v, 0); S.vPeakT = t; }
    S.dbg.E = E; S.dbg.sE = sE;
    if (S.jump) {
      const j = S.jump;
      j.apex = Math.max(j.apex, y);
      const fl = Math.sqrt(8 * Math.max(0.05, j.E)) / Math.sqrt(G) * 1000;
      if ((v < 0 && y < 0.05 && t - j.t0 > 140) || t - j.t0 > fl + 350) land(t);
      return;
    }
    const th = threshold(); S.dbg.th = th;
    if (t < S.inhibit || S.settle > 0 || !state.tracked) return;
    if (t - S.yMinT > 220) { S.yMinT = t; S.yMinA = S.yMinB; S.yMinB = y; }
    S.yMinB = Math.min(S.yMinB, y); S.yMin = Math.min(S.yMinA, S.yMinB);   // lowest point of the last quarter to half second
    const kS = T.kSigma - T.kDrop * clamp(y / 0.12, 0, 1);            // the higher the hips already are, the less is left to guess
    if (E - kS * sE < th || y < T.yGate || S.odd) return;
    if (S.vPeak < T.vMin && !(S.vPeak > 0.8 && y - S.yMin > 0.13)) return;
    if (S.leapV > T.leapV && S.leap > 0.55 * (y - S.yMin)) return;      // went up in one bound between two frames: a tracking slip
    // every visible body part has to be going up, not just a head or a pair of shoulders
    const h = partRise(0), s = partRise(1);
    if (h !== null && h < y * 0.35) return;
    if (s !== null && s < y * 0.35) return;
    const h0 = 0.04, v0 = Math.sqrt(2 * G * Math.max(0.05, E - h0)), since = clamp((v0 - v) / G * 1000, 0, 300);
    S.jump = { t0: t - since, t, E, apex: y };
    state.airborne = true;
    const st = clamp(Math.sqrt(Math.max(0.05, E) / profile.jump), 0.7, 1.3);
    emit({ type: 'jump', t0: S.jump.t0, t, strength: st });
    onJump(t, E);
  }
  function onJump(t, E) {
    S.belowT = -1; S.late = null;
    if (S.squat) { S.squat = null; emit({ type: 'stand', t }); }
    hold(t + 1000);
  }
  function land(t) {
    const j = S.jump; S.jump = null; S.landT = t; state.airborne = false; S.lastApex = j.apex;
    emit({ type: 'land', t });
    hold(t + T.recover);
    S.vDir = 0; S.jt.push({ t: j.t0, a: j.apex }); if (S.jt.length > 5) S.jt.shift();
    // A steady rhythm of small "jumps" is hopping: raise the bar instead of firing on every hop.
    const q = S.jt; if (q.length >= 4) {
      let ok = true, m = 0;
      for (let i = q.length - 3; i < q.length; i++) { if (q[i].t - q[i - 1].t > 780) ok = false; m += q[i].a / 3; }
      if (ok && m < 0.8 * profile.jump) { S.env = Math.max(S.env, m); S.envT = t; q.length = 0; }
    }
    learnJump(j);
  }

  // ---- squat -----------------------------------------------------------------------------------------------------
  const squatLine = () => (cal.on && calib.stage === 'squat' ? 0.1 : profile.calibrated ? clamp(profile.squat * 0.45, 0.1, 0.19) : 0.135);
  function squatLogic(t, dt) {
    const [y, v] = S.k;
    const off = S.cad > 0 || t < S.holdUntil ? clamp(0.01 + 0.5 * S.bob, 0, 0.07) : 0;   // while running the body sits lower than standing
    const hip = partRise(0);
    const depth = -y + off * 0.7;
    const line = squatLine(), D = Math.max(0.16, profile.squat * 0.92);
    const c = S.jump || S.settle > 0 ? 0 : clamp((depth - 0.065) / (D - 0.065), 0, 1);
    state.crouch += (c - state.crouch) * ease(dt, 0.015);
    state.rise = y;
    if (S.jump || S.settle > 0 || !state.tracked) return;
    const hipOk = hip === null || -hip > line * 0.6;
    if (S.squat) {
      S.squat.depth = Math.max(S.squat.depth, depth);
      if (depth < line * 0.5) { const q = S.squat; S.squat = null; emit({ type: 'stand', t }); hold(t + T.recover); learnSquat(q.depth); S.belowT = -1; }
      else hold(t + T.recover);
      return;
    }
    if (depth > line && hipOk) {
      if (S.belowT < 0) { S.belowT = t; S.dipMax = 0; }
      S.dipMax = Math.max(S.dipMax, depth);
      const landing = t - S.landT < 550 && S.belowT - S.landT < 300;
      const need = landing ? T.dwell + T.landDwell : T.dwell;
      if (t - S.belowT > 220) hold(t + 400);
      if (t - S.belowT >= need && v < 0.35 && Math.abs(S.zoom) < 0.12) startSquat(t);
      else if (t - S.belowT >= need + 60 && Math.abs(S.zoom) < 0.12) S.late = { t, t0: S.belowT, until: t + 260 };
    } else if (depth < line * 0.75) {
      S.belowT = -1;
      if (S.late) {                                // a quick squat that was already on its way up: count it once we know it was no jump
        if (t > S.late.until || (v < 0.3 && depth < 0.05)) { startSquat(t, S.late.t0); }
      }
    }
  }
  function startSquat(t, t0 = S.belowT) {
    S.squat = { t0: t0 - 120, depth: S.dipMax }; S.late = null;
    emit({ type: 'squat', t0: S.squat.t0, t, depth: clamp(S.dipMax / profile.squat, 0, 1.5) });
    hold(t + T.recover);
  }

  // ---- steps and cadence -------------------------------------------------------------------------------------------
  // Start: a rhythm of steps from either counter (feet alternating, or the bob of the body).
  // While running: the pace comes from the autocorrelation of both signals, and an oscillator locked to the detected
  // steps gives them out one by one, so a missed or doubled detection neither loses nor adds a step.
  function hold(until) {
    if (S.cad > 0) S.holdUntil = Math.max(S.holdUntil, until);
    S.A.length = S.B.length = 0; S.bufN = 0;
  }
  function emitStep(t, foot) {
    let f = foot;
    if (S.hopness > 0.5) f = 'both';
    else if (f === 'both') f = S.lastFoot === 'L' ? 'R' : 'L';
    if (f !== 'both') S.lastFoot = f;
    S.lastStep = t; emit({ type: 'step', t, foot: f });
  }
  function rhythm(Q) {                            // two clear steps, or three small ones at an even pace, or four
    const n = Q.length; if (n < 2) return 0;
    const a = Q[n - 1].t - Q[n - 2].t, b = n > 2 ? Q[n - 2].t - Q[n - 3].t : 0, c = n > 3 ? Q[n - 3].t - Q[n - 4].t : 0;
    if (a > 900 || a < 190) return 0;
    const even = (x, y) => y > 0 && x / y < 1.6 && y / x < 1.6;
    if (Q[n - 1].strong && Q[n - 2].strong) return 2;
    if (even(a, b) && (Q[n - 1].strong || Q[n - 2].strong)) return 3;
    if (even(a, b) && even(b, c) && Q[n - 1].solid && Q[n - 2].solid && Q[n - 3].solid) return 4;
    return 0;
  }

  const BN = 64, BDT = 1000 / 30;                 // resampled history, 30 Hz, ~2 s
  const bufY = new Float64Array(BN), bufD = new Float64Array(BN), yy = new Float64Array(BN), dd = new Float64Array(BN), sc = new Float64Array(32);
  function record(t, y, d) {
    if (S.bufN === 0) { S.bufT = t; S.bufN = 1; S.bufI = 0; bufY[0] = y; bufD[0] = d; }
    else while (S.bufT + BDT <= t) {
      const k = clamp((S.bufT + BDT - S.preT) / Math.max(1, t - S.preT), 0, 1);
      S.bufT += BDT; S.bufI = (S.bufI + 1) % BN; S.bufN = Math.min(BN, S.bufN + 1);
      bufY[S.bufI] = S.preY + (y - S.preY) * k; bufD[S.bufI] = S.preD + (d - S.preD) * k;
    }
    S.preT = t; S.preY = y; S.preD = d;
  }
  /** Step period in ms from the last ~1.5 s, or 0 when there is no clear rhythm. */
  function period() {
    const N = Math.min(S.bufN, 50); if (N < 22) return 0;
    let my = 0, md = 0; for (let i = 0; i < N; i++) { yy[i] = bufY[(S.bufI - i + BN) % BN]; dd[i] = bufD[(S.bufI - i + BN) % BN]; my += yy[i]; md += dd[i]; }
    my /= N; md /= N; let vy = 0, vd = 0; for (let i = 0; i < N; i++) { yy[i] -= my; dd[i] -= md; vy += yy[i] * yy[i]; vd += dd[i] * dd[i]; }
    vy /= N; vd /= N;
    const wy = vy / (vy + 1.5e-4), wd = S.alt ? 1.3 * vd / (vd + 4 * S.dn + 4e-4) : 0;
    let best = -9, bi = 0; const lo = 7, hi = Math.min(T.lagHi, N - 14);
    if (wy + wd < 0.25) return 0;
    for (let l = lo; l <= hi; l++) {
      let cy = 0, cd = 0, ey = 0, ed = 0; const M2 = N - l;
      for (let i = 0; i < M2; i++) { cy += yy[i] * yy[i + l]; cd += dd[i] * dd[i + l]; ey += yy[i] * yy[i] + yy[i + l] * yy[i + l]; ed += dd[i] * dd[i] + dd[i + l] * dd[i + l]; }
      const ry = 2 * cy / (ey + 1e-6), rd = 2 * cd / (ed + 1e-6);
      sc[l] = (wy * ry - wd * rd * (S.hopness > 0.5 ? 0 : 1)) / (wy + wd * (S.hopness > 0.5 ? 0 : 1)) - 0.006 * l;
      if (sc[l] > best) { best = sc[l]; bi = l; }
    }
    // An uneven left/right step makes two steps look like one: take half the lag when it explains nearly as much.
    const half = Math.round(bi / 2), Q = S.src ? S.A : S.B, n = Q.length, seen = n > 2 ? (n - 1) / (Q[n - 1].t - Q[0].t) * bi * BDT : 1;   // detected steps per lag
    if (half >= lo) { let k = half; if (half > lo && sc[half - 1] > sc[k]) k = half - 1; if (sc[half + 1] > sc[k]) k = half + 1; if (sc[k] > (seen > 1.5 ? 0.12 : T.halfLag) * best) { bi = k; best = sc[k]; } }
    S.conf = best;
    if (best < 0.3 || bi === lo && sc[lo] > sc[lo + 1] && best < 0.5) return 0;
    let x = bi; if (bi > lo && bi < hi) { const a = sc[bi - 1], b = sc[bi], c = sc[bi + 1], q = a - 2 * b + c; if (q < 0) x += clamp(0.5 * (a - c) / q, -0.5, 0.5); }
    return x * BDT;
  }

  function stepLogic(t, dt) {
    const y = S.k[0], v = S.k[1];
    const busy = !!S.jump || !!S.squat || (S.belowT >= 0 && t - S.belowT > 220) || S.settle > 0, landed = t - S.landT < 300;
    S.vAmp = Math.max(Math.abs(v), S.vAmp * Math.exp(-dt / 0.8));
    const vth = Math.max(0.11, 0.3 * Math.min(S.vAmp, 1.6), T.vNoise * S.r);
    let bobStep = false, amp = S.yHi - S.yLo;
    if (!busy) {
      if (v > vth && S.vDir !== 1) {               // push-off
        if (S.vDir === -1 && amp > Math.max(S.cad > 0 ? 0.016 : T.bob0, T.ampNoise * S.r)) bobStep = true;
        S.vDir = 1; S.yHi = y;
      } else if (v < -vth && S.vDir !== -1) {      // top of a bob: remember how high this player's steps go
        if (S.vDir === 1) {
          const e = Math.max(0, S.yHi), h = clamp(S.yHi - S.yLo, 0, 0.4);
          S.bob += (h - S.bob) * 0.35;
          if (t - S.landT > 350 && S.cad > 0) { S.env += (e - S.env) * (e > S.env ? 0.45 : 0.15); S.envT = t; }
        }
        S.vDir = -1; S.yLo = y;
      }
      if (S.vDir === 1) S.yHi = Math.max(S.yHi, y); else S.yLo = Math.min(S.yLo, y);
      record(t, y, S.alt ? S.d1 : 0);
    } else { S.vDir = v < 0 ? -1 : 0; S.bufN = 0; }
    if (t - S.envT > 2500) S.env += (profile.runBob - S.env) * ease(dt, 1.5);

    const A = S.A, B = S.B;
    while (A.length && t - A[0].t > 1700) A.shift();
    while (B.length && t - B[0].t > 1700) B.shift();
    const holding = t < S.holdUntil;
    let ev = null;
    if (!busy) {
      if (S.legAlt) A.push({ t, foot: S.legAlt, strong: S.dlAmp > Math.max(T.legStrong, T.strongL * Math.sqrt(S.dn)), solid: true });
      if (bobStep && !landed) B.push({ t, foot: 'both', strong: amp > Math.max(T.bobStrong, T.strongR * S.r), solid: amp > T.solidR * S.r });
      S.src = S.alt && A.length >= 2 && A.length >= (S.src ? T.srcLo : T.srcHi) * B.length ? 1 : 0;
      if (S.src ? S.legAlt : bobStep) ev = S.src ? S.legAlt : 'both';
      if (S.legAlt || (bobStep && !landed)) S.lastEv = t;
      const inPhase = S.alt ? (B.length >= 2 && A.length <= 0.4 * B.length && S.dlAmp < Math.max(0.09, 2.8 * Math.sqrt(S.dn)) && (S.legs || S.bob > 0.075)) : S.bob > T.hopBob;
      if (B.length + A.length) S.hopness += ((inPhase ? 1 : 0) - S.hopness) * ease(dt, 0.3);
    }

    if (S.cad === 0) {
      S.holdUntil = -1;
      if (!busy) for (const Q of [A, B]) {
        const n = rhythm(Q); if (!n || (Q === B && S.still) || (Q === A && S.arms && !B.length) || t < S.inhibit + 400 || !(Q === A ? S.legAlt : bobStep)) continue;
        S.cad = clamp(1000 * (n - 1) / (Q[Q.length - 1].t - Q[Q.length - n].t), 1, 4.5);
        for (let i = Q.length - n; i < Q.length; i++) emitStep(Q[i].t, Q[i].foot);
        S.phase = 0; S.runT = t; S.lastEv = t; break;
      }
    } else if (ev && holding && !busy && !landed) { S.holdUntil = -1; S.lastEv = t; S.phase = 0; emitStep(t, ev); }   // already stepping again
    else if (holding || busy) S.lastEv = t;
    else {
      const p = period();
      if (p > 0) S.cad += (1000 / p - S.cad) * ease(dt, t - S.runT < 1200 ? 0.1 : 0.22);
      else {
        const Q = S.src ? A : B, n = Q.length;
        if (n >= 4) S.cad += (clamp(1000 * (n - 1) / (Q[n - 1].t - Q[0].t), 1, 4.5) - S.cad) * ease(dt, 0.5);
      }
      if (S.belowT >= 0 || y < -0.09) S.lastEv = Math.max(S.lastEv, t - 180);     // going down: maybe a squat, do not call it stopping
      const since = (t - S.lastEv) / 1000, per = 1 / S.cad;
      if (since < T.coast * per && (S.belowT < 0 || t - S.belowT < 120)) S.phase += dt * S.cad;
      if (ev) { let e = S.phase - Math.round(S.phase); S.phase -= e * T.lock; }
      if (S.phase >= 1) { S.phase -= 1; const last = A.length ? A[A.length - 1].foot : 'both'; emitStep(t, S.src ? last : 'both'); }
      if (since > clamp(1.6 * per, 0.5, 0.8)) { S.cad = 0; S.phase = 0; A.length = B.length = 0; S.bufN = 0; }
    }
    if (S.cad > 0) { if (state.gait === 'idle') state.gait = S.hopness > 0.5 ? 'hop' : 'run'; else if (S.hopness > 0.65) state.gait = 'hop'; else if (S.hopness < 0.35) state.gait = 'run'; }
    else state.gait = 'idle';
    const since = holding ? 0 : (t - S.lastEv) / 1000, shown = since > 1.3 / Math.max(S.cad, 0.1) ? Math.min(S.cad, 1 / since) : S.cad;
    state.cadence = clamp(shown * (state.gait === 'hop' ? 1.4 : 1), 0, 6);
  }

  // ---- both hands up ------------------------------------------------------------------------------------------------
  function hands(lm, t, dt) {
    const n = lm[0], a = lm[15], b = lm[16], can = vis(a) > 0.3 && vis(b) > 0.3 || (a.y < 0 && b.y < 0);
    const up = can && a.y < n.y - 0.02 && b.y < n.y - 0.02 && !S.jump && Math.abs(S.k[1]) < 1.2;
    if (up) { S.hands += dt; } else S.hands = Math.max(0, S.hands - dt * 4);
    if (S.hands === 0) S.handsLatched = false;
    state.handsUp = S.handsLatched ? (up ? 1 : 0) : clamp(S.hands, 0, 1);
    if (S.hands >= 1 && !S.handsLatched) { S.handsLatched = true; emit({ type: 'handsup', t }); }
    S.hands = Math.min(S.hands, 1.05);
  }

  // ---- framing --------------------------------------------------------------------------------------------------------
  const KEY = [0, 11, 12, 15, 16, 23, 24, 25, 26, 27, 28];
  function frameInfo(lm) {
    let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
    for (const i of KEY) { const p = lm[i]; if (vis(p) < 0.4) continue; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    const b = framing.box, k = 0.35; b.x0 += (x0 - b.x0) * k; b.x1 += (x1 - b.x1) * k; b.y0 += (y0 - b.y0) * k; b.y1 += (y1 - b.y1) * k;
    const cx = (lm[11].x + lm[12].x) / 2, legsIn = Math.min(vis(lm[25]), vis(lm[26])) > 0.5 && Math.min(vis(lm[27]), vis(lm[28])) > 0.4;
    framing.legs = legsIn;
    const size = Math.max(M.shw * S.ratio, M.wh > 0.5 ? M.torso : 0), top = lm[0].y;
    let p = null;
    if (cx < 0.17) p = 'off_left'; else if (cx > 0.83) p = 'off_right';
    else if (top < 0.03 || size > 0.55) p = 'too_close';
    else if (size < 0.095) p = 'too_far';
    else if (M.q < 0.55) p = 'low_light';
    else if (!legsIn) p = 'legs_hidden';
    framing.problem = p; framing.ok = p === null || p === 'legs_hidden';
  }

  // ---- learning the player -----------------------------------------------------------------------------------------------
  // Guided part. Every stage can be skipped; a stage only writes to the profile once it has enough believable samples.
  const STAGES = ['frame', 'still', 'run', 'jump', 'squat', 'done'];
  const cal = { on: false, t0: 0, acc: 0, list: [], cads: [] };
  function enter(stage, t) {
    calib.stage = stage; calib.message = stage; calib.progress = stage === 'done' ? 1 : 0; calib.count = 0; calib.since = 0;
    calib.need = stage === 'jump' || stage === 'squat' ? 2 : 0;
    cal.t0 = t; cal.acc = 0; cal.list = []; cal.cads = [];
    if (stage === 'done') { cal.on = false; profile.calibrated = true; }
  }
  const next = (t) => enter(STAGES[STAGES.indexOf(calib.stage) + 1], t);
  const quant = (l, q) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
  function learnJump(j) {
    const a = j.apex;
    if (cal.on) {
      if (calib.stage !== 'jump' || a < 0.09 || S.hopness > 0.6 && S.cad > 0) return;
      cal.list.push(a); calib.count = Math.min(2, cal.list.length); calib.progress = calib.count / 2;
      if (cal.list.length >= 2) { const hi = Math.max(...cal.list), lo = Math.min(...cal.list); profile.jump = clamp(hi * 0.6 + Math.max(lo, hi * 0.6) * 0.4, 0.13, 0.55); profile.seen = 3; next(S.t); }
      return;
    }
    if (a > 0.5 * profile.jump && a < 1.7 * profile.jump) { profile.seen = Math.min(1000, profile.seen + 1); profile.jump = clamp(profile.jump + (a - profile.jump) * (profile.calibrated ? 0.06 : Math.max(0.06, 0.6 / profile.seen)), 0.13, 0.55); }
  }
  function learnSquat(d) {
    if (cal.on) {
      if (calib.stage !== 'squat' || d < 0.1) return;
      cal.list.push(d); calib.count = Math.min(2, cal.list.length); calib.progress = calib.count / 2;
      if (cal.list.length >= 2) { const hi = Math.max(...cal.list), lo = Math.min(...cal.list); profile.squat = clamp(hi * 0.5 + Math.max(lo, hi * 0.6) * 0.5, 0.15, 0.6); next(S.t); }
      return;
    }
    if (d > 0.55 * profile.squat && d < 1.6 * profile.squat) profile.squat = clamp(profile.squat + (d - profile.squat) * (profile.calibrated ? 0.05 : 0.2), 0.15, 0.6);
  }
  function housekeeping(t, dt) {
    if (!cal.on) return;
    if (cal.t0 < 0) cal.t0 = t;
    calib.problem = framing.problem; calib.since = t - cal.t0;
    const seen = state.tracked && t - S.tGood < 200;
    if (calib.stage === 'frame') {
      cal.acc = seen && framing.ok ? cal.acc + dt * (framing.legs || calib.since > 4000 ? 1 : 0.35) : Math.max(0, cal.acc - dt * 2);
      calib.progress = clamp(cal.acc, 0, 1);
      if (cal.acc >= 1) next(t);
    } else if (calib.stage === 'still') {
      if (seen) { const quiet = Math.abs(S.k[1]) < 0.3 + S.r * 8 && S.cad === 0; cal.acc = quiet ? cal.acc + dt : Math.max(0, cal.acc - dt * 0.5); }
      calib.progress = clamp(cal.acc / 1.5, 0, 1);
      if (cal.acc >= 1.5 || (calib.since > 9000 && seen)) { profile.torsoPerShoulder = clamp(S.ratio, 1, 2); next(t); }
    } else if (calib.stage === 'run') {
      if (seen && state.cadence > 0 && !S.jump && !S.squat) {
        cal.acc += dt; cal.cads.push(S.cad);
        if (S.envT === t) cal.list.push(Math.max(0, S.yHi));
      }
      calib.progress = clamp(cal.acc / 4, 0, 1);
      if (cal.acc >= 4) {
        if (cal.list.length >= 4) { S.env = profile.runBob = clamp(quant(cal.list, 0.8), 0.02, 0.14); }
        profile.runCadence = clamp(quant(cal.cads, 0.5), 1.2, 4); next(t);
      }
    }
  }

  const api = {
    state, events, calib, framing, push,
    drain() { return events.splice(0, events.length); },
    reset() { S = fresh(); events.length = 0; Object.assign(state, { tracked: false, cadence: 0, gait: 'idle', crouch: 0, rise: 0, airborne: false, handsUp: 0, quality: 0 }); },
    /** Guided calibration: frame -> still -> run -> jump -> squat -> done. Watch `calib`. */
    startCalibration() { cal.on = true; profile = { ...DEFAULT_PROFILE, torsoPerShoulder: profile.torsoPerShoulder }; calib.problem = framing.problem; enter('frame', S.t); },
    /** Leave the current stage; its part of the profile keeps the default (or the one good sample already seen). */
    skipStage() {
      if (!cal.on) return;
      if (cal.list.length === 1) { if (calib.stage === 'jump') profile.jump = clamp(cal.list[0], 0.13, 0.55); if (calib.stage === 'squat') profile.squat = clamp(cal.list[0], 0.15, 0.6); }
      next(S.t);
    },
    cancelCalibration() { cal.on = false; calib.stage = 'idle'; calib.message = 'idle'; calib.progress = 0; },
    getProfile() { return { ...profile }; },
    setProfile(p) { profile = { ...DEFAULT_PROFILE, ...(p || {}) }; S.ratio = profile.torsoPerShoulder; S.env = profile.runBob; },
    get debug() { return { ...S.dbg, y: S.k[0], v: S.k[1], a: S.k[2], raw: S.raw, r: S.r, env: S.env, bob: S.bob, zoom: S.zoom, torso: S.torso, dl: S.dl, dn: S.dn, foot: S.footRise, legs: S.legs }; },
  };
  return api;
}
