// Zip: the early riser. createRunner({quality}) -> { group, update(dt, t, r), setMood(name), setDanger(x), feet:{L,R}, headWorld, stats }
// The group's origin is the point on (or, in a jump, above) the ground between the feet, facing -Z; the integrator places the group.
// r = sim.runner: speed m/s, y height above ground (the group already includes it), vy, ground, crouch 0..1, stride (steps; left foot lands on
// even integers), squash (+ = compressed), lean (+ = forward), stumble 0..1, wet, state.
import * as THREE from 'three';
import { C as CFG } from '../config.js';
import { toGeometry, mirrorX } from './runner_sdf.js';
import { wearing, buildSoft, buildChest, buildHead, buildHair, buildEyes, buildShoe, buildHand, buildPillow, faceProj, DIM, EYE, KNOT, SOLE } from './runner_parts.js';

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), PI = Math.PI;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), mix = (a, b, k) => a + (b - a) * k;
const ss = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const num = (x, d = 0) => (Number.isFinite(x) ? x : d);
// critically damped spring, exact for any dt
class Sp { constructor(w, x = 0) { this.w = w; this.x = x; this.v = 0; } to(g, dt) { const w = this.w, e = Math.exp(-w * dt), d = this.x - g, k = this.v + w * d; this.x = g + (d + k * dt) * e; this.v = (this.v - w * k * dt) * e; return this.x; } set(x) { this.x = x; this.v = 0; } }
// under-damped spring for bouncy bits, sub-stepped
class Bounce { constructor(w, z) { this.w = w; this.z = z; this.x = 0; this.v = 0; } to(g, h) { this.v += (this.w * this.w * (g - this.x) - 2 * this.z * this.w * this.v) * h; this.x += this.v * h; return this.x; } }
const table = (T) => (x) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) return mix(T[i - 1][1], T[i][1], (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0])); return T[T.length - 1][1]; };
const natural = table([[0, 1.1], [0.3, 1.3], [1, 1.75], [1.5, 2.0], [2.4, 2.75], [4.2, 3.15], [5.8, 3.35], [7.2, 3.6], [9.5, 4.0]]); // steps/s a real runner would pick

// --- rolling contact of the shoe: ball planted at forward position fb (forward = +), pitch a (+ = heel up) -> ankle forward/height
const EDGE = SOLE.map((p, i) => (i ? Math.hypot(p[0] - SOLE[i - 1][0], p[1] - SOLE[i - 1][1]) : 0)), EANG = SOLE.map((p, i) => (i ? Math.atan2(p[1] - SOLE[i - 1][1], p[0] - SOLE[i - 1][0]) : 0));
function roll(fb, a, out) { // pivots: 2 = ball, then 3 toe, 4 tip; or 1 heel, 0 heel back
  let i = 2, f = fb;
  if (a >= 0) { while (i < 4 && a > EANG[i + 1]) { i++; f += EDGE[i]; } } else { i = 1; f -= EDGE[2]; if (-a > -EANG[1]) { i = 0; f -= EDGE[1]; } }
  const p = SOLE[i], c = Math.cos(a), s = Math.sin(a); // rotate heel-up: forward f' = f c + y s... toe goes down
  out.f = f - (p[0] * c + p[1] * s); out.y = -(-p[0] * s + p[1] * c); return out;
}
const lowest = (a) => { const c = Math.cos(a), s = Math.sin(a); let m = 1; for (const p of SOLE) m = Math.min(m, -p[0] * s + p[1] * c); return -m; }; // ankle height that just touches

const MOODS = { // brow height, brow slant (+ = angry), lid 0 open..1 shut, smile, mouth open, mouth width
  happy: [0.2, 0, 0.08, 1, 0.45, 1], determined: [-0.25, 0.65, 0.22, 0.35, 0.05, 0.85], scared: [0.75, -0.75, -0.12, -0.55, 0.6, 0.75], ouch: [-0.1, -0.5, 0.6, -0.9, 0.7, 0.95],
  sleepy: [0.35, -0.3, 0.62, 0.05, 0.1, 0.6], asleep: [0.1, -0.25, 1, 0.35, 0.18, 0.4], cheer: [0.6, -0.1, 0.0, 1.2, 1.0, 1.15], neutral: [0, 0, 0.1, 0.45, 0.02, 0.8], puff: [0.2, 0.15, 0.15, 0.3, 0.45, 0.6],
};

export function createRunner({ quality = 'high', look } = {}) { return look ? wearing(look, () => makeRunner({ quality })) : makeRunner({ quality }); }
function makeRunner({ quality }) {
  const hi = quality === 'high', q = quality === 'low' ? 'low' : quality === 'med' ? 'med' : 'high', group = new THREE.Group(); group.name = 'zip';
  // ------------------------------------------------------------------ meshes
  const Mat = quality === 'low' ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
  const rim = (m, s) => { // a soft warm edge light so the figure separates from the path
    m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `float rimK = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );\noutgoingLight += vec3( 1.0, 0.72, 0.45 ) * diffuseColor.rgb * rimK * ${s.toFixed(2)};\n#include <opaque_fragment>`); }; m.customProgramCacheKey = () => 'zip' + s; return m; };
  const mk = (o) => rim(new Mat(quality === 'low' ? { vertexColors: true } : { vertexColors: true, metalness: 0, ...o }), 0.55);
  const cloth = mk({ roughness: 0.82 }), hairM = mk({ roughness: 0.55 }), eyeM = quality === 'low' ? cloth : mk({ roughness: 0.22 });
  const { S, P } = buildSoft(q), soft = S.build(cloth), meshes = [];
  const add = (name, parts, mat, shadow = true) => { const m = new THREE.Mesh(toGeometry(...parts), mat); m.name = name; m.castShadow = shadow; m.matrixAutoUpdate = false; group.add(m); meshes.push(m); return m; };
  soft.name = 'zip-soft'; soft.castShadow = true; group.add(soft); meshes.push(soft);
  const chestM = add('zip-chest', buildChest(q), cloth), headM = add('zip-head', buildHead(q), cloth), [ht, hb] = buildHair(q), hairT = add('zip-hair-top', [ht], hairM), hairB = add('zip-hair-back', [hb], hairM);
  const [eg, lg] = buildEyes(q), eyeL = add('zip-eye-l', eg, eyeM, false), eyeR = new THREE.Mesh(eyeL.geometry, eyeM), lids = add('zip-lids', [lg], cloth, false); eyeR.name = 'zip-eye-r'; eyeR.matrixAutoUpdate = false; group.add(eyeR); meshes.push(eyeR);
  const sh = buildShoe(q), ha = buildHand(q), shoeR = add('zip-shoe-r', sh, cloth), shoeL = add('zip-shoe-l', sh.map(mirrorX), cloth), handR = add('zip-hand-r', ha, cloth), handL = add('zip-hand-l', ha.map(mirrorX), cloth);
  const pillow = add('zip-pillow', buildPillow(q), cloth); pillow.visible = false;
  const shoes = [shoeL, shoeR], hands = [handL, handR];

  // ------------------------------------------------------------------ rig state (index 0 = left, 1 = right)
  const J = { pelvis: V(), chest: V(), neck: V(), head: V(), hip: [V(), V()], knee: [V(), V()], ankle: [V(), V()], shoulder: [V(), V()], elbow: [V(), V()], wrist: [V(), V()] };
  const qP = Q(), qC = Q(), qH = Q(), qF = [Q(), Q()], qA = [Q(), Q()], qFore = [Q(), Q()];
  const w = { v: new Sp(14), crouch: new Sp(34), air: new Sp(30), stumble: new Sp(16), sleep: new Sp(3.2), cheer: new Sp(9), squash: new Sp(60), lean: new Sp(12), acc: new Sp(7), danger: new Sp(5), move: new Sp(10), rate: new Sp(14), vy: new Sp(40), look: new Sp(6), nod: new Sp(6), D: new Sp(16), legx: new Sp(14), glance: new Sp(7) };
  const foot = [0, 1].map((i) => ({ i, sd: i ? 1 : -1, mode: 0 /*0 planted 1 swing 2 air*/, zb: -0.115, x: i ? 0.1 : -0.1, a: 0, p: 0, lx: 0, lz: 0, ly: 0, la: 0, hold: 0, stance: 0.3, off: new THREE.Vector3(), pos: new THREE.Vector3(i ? 0.1 : -0.1, 0.1, 0), prev: V(), vel: V(), bend: V().set(0, 0, -1), air: [new Sp(22), new Sp(26), new Sp(24), new Sp(24)], yaw: 0, heel: 0 }));
  let phase = 0.5, lastStride = null, sRate = 0, k3 = false, hipDrop = new Sp(38), bobY = 0, wasGround = true, wind = 0, cheerT = 0, sleepT = 0, inited = false, blinkT = 2, blink = 0, time = 0, leadLeg = 0;
  const inp = { v: 0, y: 0, vy: 0, crouch: 0, squash: 0, lean: 0, stumble: 0, stride: 0 }, prevIn = { ...inp }, cur = { ...inp };
  const hairA = [new Bounce(17, 0.28), new Bounce(17, 0.28), new Bounce(20, 0.26)], hairBk = [new Bounce(14, 0.25), new Bounce(14, 0.25)], flap = [new Bounce(15, 0.3), new Bounce(19, 0.26)], hoodB = new Bounce(18, 0.3);
  const lastHead = V(), headVel = V(), headAcc = V(), lastHeadVel = V();
  const TN = 8, SEG = 0.036, tails = [0, 1].map((i) => ({ p: Array.from({ length: TN + 1 }, (_, j) => V().set(i ? 0.02 : -0.02, 1.38 - j * SEG, 0.2)), o: Array.from({ length: TN + 1 }, (_, j) => V().set(i ? 0.02 : -0.02, 1.38 - j * SEG, 0.2)) }));
  const face = { cur: MOODS.neutral.map((x) => new Sp(12, x)), mood: 'auto' }; let dangerIn = 0;
  const feet = { L: V(), R: V() }, headWorld = V();
  const a1 = V(), a2 = V(), a3 = V(), a4 = V(), a5 = V(), q1 = Q(), q2 = Q(), q3 = Q(), X = V(), Y = V(), Z = V(), m4 = new THREE.Matrix4(), one = V().set(1, 1, 1), sc = V(), rl = { f: 0, y: 0 }, AX = V().set(1, 0, 0), AY = V().set(0, 1, 0), AZ = V().set(0, 0, 1);
  const euler = (out, yaw, pitchFwd, rollZ) => { out.setFromAxisAngle(AY, yaw); out.multiply(q3.setFromAxisAngle(AX, -pitchFwd)); return out.multiply(q3.setFromAxisAngle(AZ, rollZ)); };
  const arms = [0, 1].map(() => ({ sh: 0, ab: 0.12, tw: 0.2, el: 0.3 }));
  let chestPitch = 0, mot = { bounce: 0, breath: 0, wind: 0 };

  // ------------------------------------------------------------------ one small time step of the body
  function step(h, r, state) {
    time += h; const g0 = -cur.y; // local height of the ground
    const v = Math.max(0, w.v.to(cur.v, h)); w.acc.to(clamp((cur.v - w.v.x) * 14, -14, 14), h);
    const asleep = state === 'asleep', cheer = state === 'cheer', grounded = r.ground !== false && cur.y < 0.06;
    let cr = clamp(w.crouch.to(cur.crouch, h), 0, 1.05); const air = w.air.to(grounded ? 0 : 1, h), st = w.stumble.to(ss(0, 0.65, clamp(cur.stumble, 0, 1)), h), sl = w.sleep.to(asleep ? 1 : 0, h), chr = w.cheer.to(cheer ? 1 : 0, h), sq = w.squash.to(clamp(cur.squash, -1, 1), h), lean = w.lean.to(clamp(cur.lean, -1.5, 1.5), h), dan = w.danger.to(dangerIn, h);
    cr = Math.max(cr, 0.95 * ss(0.0, 0.30, sl)); const slF = ss(0.06, 0.6, sl), slB = ss(0.14, 1, sl); // falling asleep: sink first, then topple
    const mv = w.move.to(ss(0.12, 0.9, cur.v), h), run = ss(1.3, 3, v), spr = ss(3.5, 9, v), up = clamp(w.vy.to(cur.vy, h) / CFG.phys.jumpV, -1.3, 1.3), on = 1 - sl;

    // ---- phase: follow the simulated stride; at slow player cadence take three quick steps per counted step (same foot parity)
    const nat = natural(v); { const e = Math.abs(Math.log(Math.max(0.05, sRate * (k3 ? 3 : 1)) / nat)), o = Math.abs(Math.log(Math.max(0.05, sRate * (k3 ? 1 : 3)) / nat)); if (o + 0.12 < e) k3 = !k3; }
    const kk = k3 ? 3 : 1, tgt = kk * sRate, locked = v > 0.7 && sRate > 0.3 && tgt > nat * 0.4 && tgt < nat * 2.2 && !asleep;
    let rate = nat; if (locked) { let e = kk * cur.stride - phase; e -= Math.round(e / 2) * 2; rate = tgt * (1 + clamp(e * 1.6, -0.45, 0.45)); }
    const home = foot[0].mode === 0 && foot[1].mode === 0 && Math.abs(foot[0].zb + 0.115) < 0.05 && Math.abs(foot[1].zb + 0.115) < 0.05; if (cur.v < 0.1 && v < 0.25 && home) rate = 0;
    const ra = Math.max(0.01, w.rate.to(rate, h)); if (rate === 0) phase += 0; else phase += rate * h;
    // contact length and duty (fraction of a step on the ground; >1 = walking with double support)
    const Dmax = mix(0.66, 0.70, spr) * (1 - 0.16 * cr) * (1 - 0.25 * st), duty = clamp(Math.min((Dmax * Math.max(ra, 0.8)) / Math.max(v, 0.25), 1.2), 0.17, 1.2), D = Math.min(Dmax, (duty * v) / Math.max(ra, 0.8));
    const z0 = -0.45 * D - 0.115 * (1 - Math.min(1, D / 0.5)), hw = mix(mix(mix(0.1, 0.085, mv), 0.062, spr), 0.125, cr) + 0.05 * st + 0.03 * chr;

    // ---- airborne and landing switches
    if (!grounded && wasGround) { leadLeg = ((phase % 2) + 2) % 2 < 1 ? 1 : 0; for (const f of foot) { f.mode = 2; const A = f.air; A[0].x = f.pos.x; A[1].x = f.pos.y; A[2].x = f.pos.z; A[3].x = f.a; A[0].v = clamp(f.vel.x, -3, 3); A[1].v = clamp(f.vel.y, -4, 4); A[2].v = clamp(f.vel.z, -7, 7); A[3].v = 0; } }
    if (grounded && !wasGround) for (const f of foot) { f.mode = 0; f.hold = 0.07; const zt = f.pos.z - 0.115; f.zb = clamp(zt, -0.42, 0.3); f.a = f.a; f.stance = 0; f.x = f.pos.x; f.skip = (((phase + f.i) % 2) + 2) % 2 > 1.35; roll(-f.zb, clamp(f.a, -0.3, 0.5), rl); f.off.set(0, f.pos.y - rl.y, f.pos.z + rl.f); f.la = f.a; }
    wasGround = grounded;

    // ---- pelvis
    const u = ((phase % 1) + 1) % 1, uu = duty < 1 ? (u < duty ? (u / duty) * PI : PI + ((u - duty) / (1 - duty)) * PI) : u * 2 * PI + 0.6, phL = ((phase % 2) + 2) % 2;
    const bobA = mix(-0.012, mix(0.034, 0.045, spr), run) * mv * (1 - 0.55 * cr), bob = -Math.sin(uu) * bobA;
    const idle = (1 - mv) * on * (1 - air) * (1 - cr) * (1 - chr) * (1 - st), breath = Math.sin(time * 2.1), toe = idle * Math.pow(Math.max(0, Math.sin(time * 1.7 * PI)), 1.5) * ss(0.2, 0.9, Math.sin(time * 0.55 + 0.6) + 0.35);
    cheerT = chr > 0.02 ? cheerT + h : 0; const cy = 0.78, cu = (cheerT % cy) / cy, hopU = clamp((cu - 0.28) / 0.6, 0, 1), hop = chr * 0.30 * 4 * hopU * (1 - hopU), load = chr * (cu < 0.28 ? Math.sin((cu / 0.28) * PI) : cu > 0.88 ? 0.5 * Math.sin(((cu - 0.88) / 0.12) * PI) : 0);
    let hipY = mix(mix(0.758, 0.735, run), 0.355, clamp(cr, 0, 1)) - 0.10 * Math.max(0, sq) * (1 - 0.6 * cr) + 0.04 * Math.max(0, -sq) + bob + 0.018 * toe + 0.003 * breath * idle - 0.09 * st - 0.08 * load + hop;
    hipY = mix(hipY, mix(0.74, 0.62, cr) + 0.02 * up, air * (1 - 0.0 * cr)) + (1 - air) * 0;
    // keep planted feet within reach of the hips (soft limit)
    let lim = 9; for (const f of foot) if (f.mode === 0) { const dz = f.pos.z, dx = f.pos.x - f.sd * DIM.hipX, L = 0.664, m = L * L - dz * dz * 0.92 - dx * dx; lim = Math.min(lim, f.pos.y + Math.sqrt(Math.max(0.05, m))); }
    { const s = 0.03, d = hipY - lim; hipY = d > s ? lim : d > -s ? hipY - (d + s) ** 2 / (4 * s) : hipY; }
    const wob = Math.sin(time * 13) * st, sway = mv * (1 - air) * Math.cos(PI * (phL - duty / 2));
    const pYaw = -Math.cos(PI * (phL - 0.12)) * mix(0.10, 0.20, spr) * mv * (1 - air) * (1 - 0.35 * cr), pRoll = -sway * mix(0.045, 0.075, run) * (1 - 0.5 * cr) + 0.10 * wob + idle * 0.03 * Math.sin(time * 0.8);
    const push = clamp(w.acc.x * 0.035, -0.16, 0.22), leanF = lean * 0.2;
    let pPitch = mix(mix(0.03, 0.10, run), 0.24, spr) * mv + push * 0.6 + leanF * 0.5 + 0.16 * Math.max(0, sq) + 0.25 * st + 0.12 * load; pPitch = mix(pPitch, 0.62 + 0.05 * spr, cr); pPitch += air * (0.10 * Math.max(0, up) - 0.05 * Math.max(0, -up) + 0.18 * (1 - Math.min(1, Math.abs(up))) * (1 - cr));
    let cPitch = mix(mix(0.05, 0.15, run), 0.40, spr) * mv + push + leanF + 0.30 * Math.max(0, sq) + 0.55 * st + 0.18 * load + 0.012 * breath * idle - 0.06 * chr * (1 - load); cPitch = mix(cPitch, 1.30, cr); cPitch += air * (0.10 * (1 - Math.min(1, Math.abs(up))) * (1 - cr) + 0.12 * Math.max(0, -up) * (1 - cr)) + mv * 0.02 * Math.sin(uu);
    J.pelvis.set(-sway * 0.018 * (1 + cr) + 0.03 * wob + idle * 0.012 * Math.sin(time * 0.8), hipY, 0.02 * spr + 0.05 * cr - 0.02 * st);
    euler(qP, pYaw, pPitch, pRoll);
    const cYaw = Math.cos(PI * (phL - 0.12)) * mix(0.12, 0.26, spr) * mv * (1 - air) * (1 - 0.4 * cr) + 0.35 * wob + idle * 0.05 * Math.sin(time * 0.5), cRoll = sway * 0.045 * (1 - 0.6 * cr) - 0.22 * wob + 0.10 * chr * Math.sin(cheerT * 4.0);
    euler(qC, cYaw, cPitch, cRoll); chestPitch = cPitch;

    // ---- sleep: roll on to the left side, back to the camera, knees drawn up
    sleepT += h * sl; const br = Math.sin(sleepT * 1.25);
    if (sl > 1e-4) { q1.setFromAxisAngle(AZ, PI / 2 * 0.97); q2.setFromAxisAngle(AX, -0.10); qP.slerp(q1.multiply(q2), slB); J.pelvis.lerp(a1.set(0.26, 0.180, 0.10), slB);
      q1.setFromAxisAngle(AZ, PI / 2 * 0.95); q2.setFromAxisAngle(AX, -0.72 - 0.025 * br); q1.multiply(q2); qC.slerp(q1, slB); }

    // ---- spine
    const A = a1.set(0, DIM.flexA - DIM.hipY, 0).applyQuaternion(qP).add(J.pelvis); X.set(0, 1, 0).applyQuaternion(qP); Y.set(0, 1, 0).applyQuaternion(qC);
    a2.copy(X).add(Y).normalize(); J.chest.copy(A).addScaledVector(a2, (DIM.flexB - DIM.flexA) * (0.94 + 0.06 * X.dot(Y))).addScaledVector(Y, DIM.chestY - DIM.flexB);
    J.neck.set(0, DIM.neckY, 0).applyQuaternion(qC).add(J.chest);

    // ---- head: eyes on the horizon, looks about when idle, checks over the shoulder when the Nap is close
    const gl = w.glance.to(dan * on * (1 - air) * (1 - cr) * ss(0.35, 0.75, Math.sin(time * 1.55)) , h), lookY = idle * (0.45 * ss(0.3, 0.9, Math.sin(time * 0.7)) - 0.45 * ss(0.3, 0.9, Math.sin(time * 0.7 + 2.6))) + 1.05 * gl, lk = w.look.to(lookY, h);
    const hPitch = 0.05 + 0.16 * cPitch * (1 - 0.6 * cr) + 0.14 * Math.max(0, sq) + 0.12 * st - 0.12 * Math.max(0, up) * air + 0.16 * Math.max(0, -up) * air - 0.18 * chr + mv * 0.025 * Math.sin(uu - 0.6);
    euler(qH, lk + pYaw * 0.15 + 0.2 * wob, hPitch, -0.10 * lk + cRoll * 0.4 + 0.12 * wob);
    if (sl > 1e-4) { q1.setFromAxisAngle(AZ, PI / 2 * 0.86); q2.setFromAxisAngle(AX, -0.62); q1.multiply(q2); qH.slerp(q1, slB); }
    X.set(0, 1, 0).applyQuaternion(qH); Y.set(0, 1, 0).applyQuaternion(qC); Z.set(0, 0, -1).applyQuaternion(qC); a2.copy(X).addScaledVector(Y, 0.9 + 1.1 * cr).addScaledVector(Z, 0.0).normalize();
    J.head.copy(J.neck).addScaledVector(a2, DIM.headUp).addScaledVector(Z.set(0, 0, -1).applyQuaternion(qH), 0.012);

    // ---- feet
    for (const f of foot) {
      const ph = (((phase + f.i) % 2) + 2) % 2; f.prev.copy(f.pos); const s = f.sd; f.hold = Math.max(0, f.hold - h);
      if (f.mode === 2) {
        // jump: lead knee drives up, trail leg pushes off; both tuck at the top, then reach for the ground
        const lead = f.i === leadLeg, U = ss(0.25, 0.95, up), W = ss(0.10, 0.72, -up), T = (1 - U) * (1 - W), ty = lead ? -0.40 * U - 0.33 * T : -0.60 * U - 0.35 * T, tz = lead ? -0.20 * U - 0.16 * T - 0.17 * W : 0.27 * U + 0.20 * T - 0.02 * W, ta = lead ? 0.15 * U + 0.35 * T - 0.08 * W : 1.15 * U + 0.95 * T + 0.02 * W;
        const reach = g0 + lowest(ta), y = hipY + ty - (1 - U - T) * 0.655 + 0.10 * cr * (1 - W), tx = s * mix(hw, 0.105, T);
        f.pos.set(f.air[0].to(tx, h), f.air[1].to(Math.max(y, mix(-9, reach, 1)), h), f.air[2].to(tz, h)); f.a = f.air[3].to(ta, h);
        f.pos.y = Math.max(f.pos.y, g0 + lowest(f.a)); f.stance = 0;
      } else if (f.mode === 0) {
        f.zb += cur.v * h; f.stance += h;
        // lift when the phase says so, or when the leg cannot trail any further
        if (f.skip && ph < 1) f.skip = false; const moving = rate > 0, off = moving && f.hold <= 0 && ((ph >= duty && ph < 1.96 && !f.skip) || f.zb > 0.45);
        const q01 = clamp(ph / duty, 0, 1), want = ss(0.36, 1.05, clamp((f.zb - z0) / Math.max(D, 0.2), 0, 1.1)) * mix(0.75, 1.12, spr) * ss(0.02, 0.45, D) * (1 - 0.25 * cr) + 0.30 * toe, land = f.la * Math.max(0, 1 - f.stance / 0.07);
        f.a += ((want + (Math.abs(land) > 0.001 ? land * (1 - ss(0, 1, q01)) : 0)) - f.a) * (1 - Math.exp(-45 * h));
        roll(-f.zb, f.a, rl); const dk = Math.exp(-38 * h); f.off.multiplyScalar(dk); f.pos.set(f.x + f.off.x, rl.y + g0 + f.off.y, -rl.f + f.off.z);
        if (f.off.y < 0 && f.pos.y < g0 + lowest(f.a)) f.pos.y = g0 + lowest(f.a);
        if (hop > 0) f.pos.y += hop;
        if (off) { f.mode = 1; f.p = 0; f.lx = f.pos.x; f.lz = f.pos.z; f.ly = f.pos.y - g0; f.la = f.a; f.ph0 = ph; f.late = false; }
      }
      if (f.mode === 1) {
        // progress is tied to the phase, but a leg never whips through faster than a person could
        if (ph < f.ph0 - 0.5) f.late = true; f.ph0 = ph; const left = Math.max(1e-3, 2 - ph), dpMax = h / Math.max(0.13, 0.62 * (2 - duty) / Math.max(ra, 0.8)) * (1 + 0.6 * f.p); f.p = Math.min(1, f.p + (f.late ? dpMax : Math.min(dpMax, ((1 - f.p) * rate * h) / (left + rate * h)))); if (1 - f.p < 1e-6) f.p = 1;
        const p = f.p, Ts = (2 - duty) / Math.max(ra, 0.8), m = Math.min(v * Ts, 0.95), lA = mix(-0.20, -0.04, spr) * mv * (1 - 0.7 * cr); roll(-z0, lA, rl);
        const p2 = p * p, p3 = p2 * p, z = (2 * p3 - 3 * p2 + 1) * f.lz + (p3 - 2 * p2 + p) * m + (3 * p2 - 2 * p3) * -rl.f + (p3 - p2) * m * 0.8;
        const H = mix(mix(0.10, 0.25, run), 0.42, spr) * mix(1, 0.30, cr) * ss(-0.1, 0.8, v + 0.2), b = Math.pow(Math.sin(PI * Math.pow(p, 0.80)), 1.25), y = mix(f.ly, rl.y, ss(0, 1, p)) + H * b;
        const a = f.pos; a.set(mix(f.lx, s * hw, ss(0, 0.8, p)) , y + g0, z);
        // shoe follows the shin through the kick, toes up before landing
        const sx = J.pelvis.z - z, shin = Math.atan2(sx * -0.5 + 0.55 * b * 0.6 + 0.05, 0.62), kick = shin + 1.25 * b * (1 - p) * mix(0.6, 1.15, run) * (1 - 0.5 * cr) + 0.1; f.a = mix(mix(f.la, kick, ss(0, 0.22, p)), lA, ss(0.55, 1, p));
        a.y = Math.max(a.y, g0 + lowest(f.a) + 0.03 * ss(0, 0.14, p) * ss(1, 0.88, p));
        if (f.p >= 1) { f.mode = 0; f.zb = z0; f.x = f.pos.x; f.la = lA; f.a = lA; f.stance = 0; f.off.set(0, 0, 0); }
      }
      if (h > 0) f.vel.copy(f.pos).sub(f.prev).divideScalar(h);
      f.yaw = -s * (mix(0.16, 0.05, mv) + 0.12 * cr);
    }
    // hips and legs
    for (const f of foot) {
      const i = f.i, s = f.sd, H = J.hip[i].set(s * DIM.hipX, 0, 0).applyQuaternion(qP).add(J.pelvis), an = J.ankle[i].copy(f.pos);
      q1.setFromAxisAngle(AY, f.yaw).multiply(q2.setFromAxisAngle(AX, -f.a)); qF[i].copy(q1);
      if (sl > 1e-4) { a3.set(s * 0.075, -0.17 - 0.05 * s, i ? -0.13 : -0.22).applyQuaternion(qP).add(J.pelvis); a3.y = Math.max(a3.y, 0.075); an.lerp(a3, slF); q2.copy(qP).multiply(q3.setFromAxisAngle(AX, -0.9)); qF[i].slerp(q2, slF); let low = 9; for (const p of SOLE) for (let e = -1; e <= 1; e += 2) low = Math.min(low, a4.set(e * 0.06, p[1], -p[0]).applyQuaternion(qF[i]).y); an.y = Math.max(an.y, g0 - low); }
      const La = DIM.thigh, Lb = DIM.shin; a3.copy(an).sub(H); let d = a3.length(); const dm = La + Lb - 0.002; if (d > dm) { an.copy(H).addScaledVector(a3, dm / d); a3.copy(an).sub(H); d = dm; } d = Math.max(d, 0.12);
      a3.divideScalar(d); const ca = clamp((La * La + d * d - Lb * Lb) / (2 * La * d), -1, 1), hh = La * Math.sqrt(1 - ca * ca);
      a5.set(1, 0, s * (0.10 + 0.34 * cr + 0.12 * air)).applyQuaternion(q1.setFromAxisAngle(AY, pYaw * 0.6)); if (sl > 1e-4) a5.lerp(a4.set(1, 0, 0).applyQuaternion(qP), ss(0, 0.12, sl)); a4.crossVectors(a5, a3).normalize(); if (sl > 1e-4) { a4.lerp(f.bend, Math.exp(-16 * h)); a4.addScaledVector(a3, -a4.dot(a3)).normalize(); } f.bend.copy(a4); // knee hinge: always bends forward, no flips
      J.knee[i].copy(H).addScaledVector(a3, La * ca).addScaledVector(a4, hh); { const kn = J.knee[i], fl = g0 + 0.085, e = 0.03; if (kn.y < fl + e) { const u = (fl + e - kn.y) / e; kn.y = fl + e * Math.exp(-u); } }
    }

    // ---- arms
    const wm = st * (1 - sl); windA += h * (9 + 5 * st) * (st > 0.02 ? 1 : 0);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, ph = (((phase + i) % 2) + 2) % 2, sw = -Math.cos(PI * (ph - 0.10)), A = arms[i]; // + = arm forward, opposite its own leg
      const Amp = mix(mix(0.38, 0.62, run), 0.98, spr) * mv * (1 - 0.45 * cr);
      let shp = mix(0.04, mix(-0.10, -0.12, spr), mv * run) + Amp * sw, ab = mix(0.17, mix(0.24, 0.30, spr), run * mv), tw = mix(0.15, 0.42, run * mv) + 0.18 * Math.max(0, sw) * run, el = mix(mix(0.38, 0.45, mv), 1.52, run * mv) + run * mv * (0.26 * sw * (1 + 0.4 * spr));
      shp += idle * (0.05 * breath + 0.25 * toe); el += idle * (0.45 * toe + 0.06 * breath); ab += idle * 0.05 * toe;
      // duck: arms low, forward and out like a skater, still swinging
      shp = mix(shp, 0.72 + 0.62 * sw * mv, cr); ab = mix(ab, 0.52, cr); el = mix(el, 1.05 + 0.15 * sw * mv, cr); tw = mix(tw, 0.15, cr);
      // air: throw up, spread, settle
      const U = ss(0.2, 1, up), W = ss(0.15, 1, -up), T = (1 - U) * (1 - W), aw = air * (1 - 0.6 * cr); const lead = i !== leadLeg;
      shp = mix(shp, U * (lead ? 2.75 : 2.1) + T * (lead ? 2.2 : 1.35) + W * 0.55, aw); ab = mix(ab, 0.45 * U + 0.80 * T + 1.05 * W, aw); el = mix(el, 0.5 * U + 0.45 * T + 0.7 * W, aw); tw = mix(tw, 0.1, aw);
      // landing drives the arms down and back
      shp -= 0.55 * Math.max(0, sq) * (1 - cr) * (1 - air); ab += 0.22 * Math.max(0, sq) * (1 - cr);
      // stumble: windmills
      const wa = windA + (i ? 0 : 2.1); shp = mix(shp, 1.75 + 1.35 * Math.sin(wa), wm); ab = mix(ab, 0.75 + 0.45 * Math.cos(wa), wm); el = mix(el, 0.35 + 0.25 * Math.sin(wa + 1), wm); tw = mix(tw, 0, wm);
      // cheer
      const pump = Math.sin(cheerT * (2 * PI / cy) - 0.9); shp = mix(shp, 2.62 + 0.22 * pump, chr); ab = mix(ab, 0.62 + 0.10 * pump, chr); el = mix(el, 0.62 - 0.45 * pump, chr); tw = mix(tw, 0.0, chr);
      // hugging the pillow
      if (sl > 1e-4) { shp = mix(shp, i ? 1.95 : 1.5, sl); ab = mix(ab, i ? -0.36 : 0.0, sl); el = mix(el, i ? 0.35 : 0.75, sl); tw = mix(tw, i ? 0.5 : 0.2, sl); }
      A.sh = shp; A.ab = ab; A.tw = tw; A.el = Math.max(0.06, el);
      const So = J.shoulder[i].set(s * DIM.shX, DIM.shY + 0.018 * Math.max(0, shp - 1.2), -0.012 * shp * 0.5).applyQuaternion(qC).add(J.chest);
      q1.copy(qC).multiply(q2.setFromAxisAngle(AX, shp)).multiply(q2.setFromAxisAngle(AZ, s * ab)).multiply(q2.setFromAxisAngle(AY, s * tw)); qA[i].copy(q1);
      J.elbow[i].set(0, -DIM.upper, 0).applyQuaternion(q1).add(So); qFore[i].copy(q1).multiply(q2.setFromAxisAngle(AX, A.el)); J.wrist[i].set(0, -DIM.fore, 0).applyQuaternion(qFore[i]).add(J.elbow[i]);
    }

    // ---- secondary motion: accelerations of the head in the world drive hair, hood, jacket and tails
    if (h > 0) {
      headVel.copy(J.head).sub(lastHead).divideScalar(h); headVel.y += cur.vy * (grounded ? 0 : 1); lastHead.copy(J.head); if (!inited) headVel.set(0, 0, 0);
      headAcc.copy(headVel).sub(lastHeadVel).divideScalar(h); headAcc.clampLength(0, 60); lastHeadVel.copy(headVel);
      const n = Math.max(1, Math.ceil(h / 0.006)), hh = h / n, vw = v * on;
      for (let k = 0; k < n; k++) {
        const tt = time + k * hh;
        hairA[0].to(-headAcc.y * 0.0026, hh); hairA[1].to(clamp(0.010 * vw + headAcc.z * 0.0035, -0.3, 0.3), hh); hairA[2].to(clamp(headAcc.x * 0.005, -0.25, 0.25), hh);
        hairBk[0].to(clamp(-headAcc.y * 0.0045 + 0.010 * vw, -0.25, 0.35), hh); hairBk[1].to(clamp(headAcc.x * 0.006, -0.25, 0.25), hh);
        const air2 = clamp(-cur.vy * 0.10, -0.25, 0.6) * (grounded ? 0 : 1);
        flap[0].to(clamp(0.003 * vw * vw + 0.02 * vw - headVel.y * 0.05 + air2 * 0.5, -0.1, 0.5), hh); flap[1].to(clamp(headVel.y * -0.06 + 0.16 * vw / 9 * (Math.sin(tt * 21) + 0.5 * Math.sin(tt * 33.7)) + air2 * 0.5, -0.35, 0.5), hh); hoodB.to(clamp(-headAcc.y * 0.0030, -0.18, 0.18), hh);
        tailStep(hh, tt, vw, sl, g0);
      }
    }
    mot.sl = sl; mot.st = st; mot.dan = dan; mot.cr = cr; mot.air = air; mot.chr = chr; mot.v = v; mot.breath = mix(breath * (1 - 0.5 * mv) + mv * Math.sin(time * 5) * 0.5, br * 1.6, sl); mot.gl = gl; mot.pant = mv * spr * (0.5 + 0.5 * Math.sin(phase * PI)); mot.up = up; inited = true;
  }
  let windA = 0;

  const root = V(), tmp = V();
  function tailStep(h, tt, v, sl, g0) {
    for (let i = 0; i < 2; i++) {
      const T = tails[i], s = i ? 1 : -1; root.set(KNOT[0] + s * 0.016, KNOT[1] - 0.008, KNOT[2] + 0.012).applyQuaternion(qH).add(J.head);
      const drag = Math.exp(-3.2 * h), gust = 1 + 0.35 * Math.sin(tt * 5.1 + i * 2) + 0.2 * Math.sin(tt * 11.7 + i);
      if (T.p[0].distanceToSquared(root) > 0.25) for (let j = 0; j <= TN; j++) { tmp.copy(root).sub(T.p[0]); if (j === 0) continue; T.p[j].add(tmp); T.o[j].add(tmp); }
      T.p[0].copy(root); T.o[0].copy(root);
      for (let j = 1; j <= TN; j++) {
        const p = T.p[j], o = T.o[j], k = j / TN; let vx = (p.x - o.x) * drag, vy = (p.y - o.y) * drag, vz = (p.z - o.z) * drag; o.copy(p);
        const wz = 3.4 * v * gust * (0.6 + 0.4 * k), fl = (2.0 + 2.6 * v) * k;
        p.x += vx + (fl * Math.sin(tt * (9 + v * 1.1) - j * 1.05 + i * 1.7) + s * (1.2 + v * 0.35)) * h * h; p.y += vy + (-11 - cur.vy * 2.2 * (cur.y > 0.02 ? 1 : 0) + fl * 0.8 * Math.cos(tt * (7.3 + v) - j * 0.9 + i * 2.6)) * h * h; p.z += vz + (wz + 0.5) * h * h;
      }
      for (let it = 0; it < 4; it++) for (let j = 1; j <= TN; j++) {
        const a = T.p[j - 1], b = T.p[j]; tmp.copy(b).sub(a); const l = tmp.length() || 1e-5, e = (l - SEG) / l; if (j === 1) b.addScaledVector(tmp, -e); else { a.addScaledVector(tmp, e * 0.5); b.addScaledVector(tmp, -e * 0.5); }
        // stay out of the head and off the back
        tmp.copy(b).sub(J.head); const hd = tmp.length(); if (hd < 0.192) b.addScaledVector(tmp, (0.192 - hd) / (hd || 1)); tmp.copy(b).sub(J.neck); const nd = tmp.length(); if (nd < 0.15) b.addScaledVector(tmp, (0.15 - nd) / (nd || 1)); if (b.y < g0 + 0.012) b.y = g0 + 0.012;
      }
    }
  }

  // ------------------------------------------------------------------ write the soft mesh
  const bA = V(), bB = V(), bC = V(), bD = V(), sideV = V(), cent = V();
  function limb(h, A, B, Cc, La, side, c, sAt) { // rings of tube h along A->B->C with a rounded corner of half-length c; side = ring x axis
    bA.copy(B).sub(A).divideScalar(La); bB.copy(Cc).sub(B); const Lb = bB.length(); bB.divideScalar(Lb);
    const bend = Math.sqrt(Math.max(0, (1 - bA.dot(bB)) / 2)); // 0 straight .. 1 folded
    for (let i = 0; i < h.rows; i++) {
      const s = h.s[i], t = (s - La + c) / (2 * c); let fat = 1;
      if (t <= 0) { cent.copy(A).addScaledVector(bA, s); bC.copy(bA); } else if (t >= 1) { cent.copy(B).addScaledVector(bB, s - La); bC.copy(bB); } else {
        const k = t * t * c, l = (1 - t) * (1 - t) * c; cent.copy(B).addScaledVector(bA, -l).addScaledVector(bB, k); bC.copy(bA).multiplyScalar(1 - t).addScaledVector(bB, t).normalize(); fat = 1 + 0.10 * bend * 4 * t * (1 - t);
      }
      Y.copy(bC).negate(); Z.crossVectors(side, Y).normalize(); S.set(h.b0 + i, side, Y, Z, cent, 1 + (fat - 1) * 0.4, fat);
    }
  }
  function writeSoft() {
    // jacket: pelvis rings, flexing waist, chest rings
    const h = P.torso, breathe = 1 + 0.012 * mot.breath, sqz = 1; X.set(0, 1, 0).applyQuaternion(qP); bB.set(0, 1, 0).applyQuaternion(qC); bA.set(0, DIM.flexA - DIM.hipY, 0).applyQuaternion(qP).add(J.pelvis); bD.set(0, DIM.flexB - DIM.chestY, 0).applyQuaternion(qC).add(J.chest); const Lf = DIM.flexB - DIM.flexA;
    const f0 = flap[0].x, f1 = flap[1].x;
    for (let i = 0; i < h.rows; i++) {
      const y = h.y[i], t = clamp((y - DIM.flexA) / Lf, 0, 1);
      if (y <= DIM.flexA) { cent.set(0, y - DIM.hipY, 0).applyQuaternion(qP).add(J.pelvis); q1.copy(qP); } else if (y >= DIM.flexB) { cent.set(0, y - DIM.chestY, 0).applyQuaternion(qC).add(J.chest); q1.copy(qC); } else {
        const t2 = t * t, t3 = t2 * t; cent.copy(bA).multiplyScalar(2 * t3 - 3 * t2 + 1).addScaledVector(X, (t3 - 2 * t2 + t) * Lf).addScaledVector(bD, 3 * t2 - 2 * t3).addScaledVector(bB, (t3 - t2) * Lf); q1.copy(qP).slerp(qC, t * t * (3 - 2 * t)); }
      let fz = 0; const hem = ss(0.9, 0.72, y); // the hem swings out and lifts on the wind
      if (hem > 0) { fz = hem * Math.max(-0.02, 0.42 * f0 + 0.30 * f1 * hem); q2.setFromAxisAngle(AX, -(0.42 * Math.max(0, f0) + 0.40 * f1 * hem) * hem); q1.multiply(q2); a1.set(0, 0.03 * Math.max(0, f0) * hem, fz * 0.14).applyQuaternion(q1); cent.add(a1); }
      bC.set(1, 0, 0).applyQuaternion(q1); Y.set(0, 1, 0).applyQuaternion(q1); Z.set(0, 0, 1).applyQuaternion(q1);
      const b = y > 0.9 && y < 1.15 ? breathe : 1; S.set(h.b0 + i, bC, Y, Z, cent, b * (1 + 0.05 * hem * Math.max(0, f0)), b * (1 + fz));
    }
    bC.set(1, 0, 0).applyQuaternion(qP); Y.set(0, 1, 0).applyQuaternion(qP); Z.set(0, 0, 1).applyQuaternion(qP);
    for (let i = 0; i < P.pelvis.rows; i++) { cent.copy(J.pelvis).addScaledVector(Y, P.pelvis.y[i] - DIM.hipY); S.set(P.pelvis.b0 + i, bC, Y, Z, cent); }
    for (let i = 0; i < 2; i++) {
      // leg plane normal -> side axis
      bA.copy(J.knee[i]).sub(J.hip[i]); bB.copy(J.ankle[i]).sub(J.knee[i]); sideV.crossVectors(bB, bA); a3.set(1, 0, 0).applyQuaternion(qP); if (sideV.lengthSq() < 1e-8) sideV.copy(a3); sideV.normalize(); if (sideV.dot(a3) < 0) sideV.negate();
      limb(P.leg[i], J.hip[i], J.knee[i], J.ankle[i], DIM.thigh, sideV, 0.075);
      limb(P.short[i], J.hip[i], J.knee[i], J.ankle[i], DIM.thigh, sideV, 0.05);
      sideV.set(1, 0, 0).applyQuaternion(qA[i]); limb(P.arm[i], J.shoulder[i], J.elbow[i], J.wrist[i], DIM.upper, sideV, 0.06);
      // tails
      const T = tails[i], tb = P.tail[i].b0; a3.set(1, 0, 0).applyQuaternion(qH);
for (let r = 0; r < P.tailRows.length; r++) { const j = P.tailRows[r], j0 = Math.min(TN - 1, Math.floor(j)), k = j - j0; bA.copy(T.p[Math.max(0, j0 - 1)]).sub(T.p[j0 + 1]).normalize(); bB.copy(T.p[j0]).sub(T.p[Math.min(TN, j0 + 2)]).normalize(); bA.lerp(bB, k).normalize(); cent.copy(T.p[j0]).lerp(T.p[j0 + 1], k); Z.crossVectors(a3, bA); if (Z.lengthSq() < 1e-4) Z.set(0, 1, 0); Z.normalize(); bC.crossVectors(bA, Z).normalize(); const tw = 0.7 * Math.sin(time * 8 - j * 0.8 + i * 2) * (j / TN) * Math.min(1, mot.v * 0.3); bB.copy(bC).multiplyScalar(Math.cos(tw)).addScaledVector(Z, Math.sin(tw)); Z.crossVectors(bB, bA); S.set(tb + r, bB, bA, Z, cent); }
    }
    // neck
    bA.set(0, DIM.neckY - 0.03, 0).applyQuaternion(qC).add(J.chest); bB.set(0, -0.09, 0.022).applyQuaternion(qH).add(J.head); X.set(0, 1, 0).applyQuaternion(qC); a3.set(0, 1, 0).applyQuaternion(qH); const nl = bA.distanceTo(bB);
    for (let i = 0; i < 5; i++) { const t = i / 4, t2 = t * t, t3 = t2 * t; cent.copy(bA).multiplyScalar(2 * t3 - 3 * t2 + 1).addScaledVector(X, (t3 - 2 * t2 + t) * nl).addScaledVector(bB, 3 * t2 - 2 * t3).addScaledVector(a3, (t3 - t2) * nl); q1.copy(qC).slerp(qH, t); bC.set(1, 0, 0).applyQuaternion(q1); Y.set(0, 1, 0).applyQuaternion(q1); Z.set(0, 0, 1).applyQuaternion(q1); S.set(P.neck.b0 + i, bC, Y, Z, cent); }
    // face: brows and mouth ride on the head surface
    const F = face.cur;
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, b = P.brow[i]; for (let j = 0; j < b.rows; j++) { const t = j / (b.rows - 1), x = s * (0.024 + 0.066 * t), y = 0.049 + 0.011 * F[0].x + 0.009 * Math.sin(t * PI) + (t - 0.45) * 0.026 * F[1].x - 0.004 * t; facePt(x, y, 0.007, cent, Z); bA.set(s, (0.031 * Math.cos(t * PI) + 0.026 * F[1].x) / 0.066 * s * s, 0.25).normalize().applyQuaternion(qH); bB.crossVectors(Z, bA).normalize(); bA.crossVectors(bB, Z); S.set(b.b0 + j, bB, bA, Z, cent, -1, 1); } }
    const mw = 0.040 * F[5].x, op = Math.max(0, F[4].x) + 0.25 * mot.pant * (face.mood === 'auto' ? 1 : 0.4);
    for (let j = 0; j < P.mouth.rows; j++) { const t = (j / (P.mouth.rows - 1)) * 2 - 1, e = Math.sqrt(Math.max(0, 1 - t * t * 0.999)), hgt = 0.0028 + 0.021 * op * e, x = t * mw, y = -0.0865 + 0.016 * F[3].x * t * t - 0.004 * op; facePt(x, y, -0.001, cent, Z); bA.set(1, (0.032 * F[3].x * t) / 0.04, 0).normalize().applyQuaternion(qH); bB.crossVectors(Z, bA).normalize().negate(); bA.crossVectors(bB, Z).normalize(); S.set(P.mouth.b0 + j, bB, bA, Z, cent, hgt, 1); }
    S.skin();
  }
  const faceCache = new Map(); // quantised lookups on the face surface: no per-frame marching
  function facePt(x, y, lift, out, nrm) {
    const g = 0.004, ix = Math.floor(x / g), iy = Math.floor(y / g), fx = x / g - ix, fy = y / g - iy, A = fp(ix, iy), B = fp(ix + 1, iy), Cc = fp(ix, iy + 1), D = fp(ix + 1, iy + 1), k = (i) => (A[i] * (1 - fx) + B[i] * fx) * (1 - fy) + (Cc[i] * (1 - fx) + D[i] * fx) * fy;
    nrm.set(k(1), k(2), k(3)).normalize(); out.set(x, y, k(0)).addScaledVector(nrm, lift).applyQuaternion(qH).add(J.head); nrm.applyQuaternion(qH);
  }
  function fp(ix, iy) { const key = (ix + 500) * 1000 + iy + 500; let c = faceCache.get(key); if (!c) { let z = -0.2; const x = ix * 0.004, y = iy * 0.004; for (let i = 0; i < 24; i++) z += clamp(faceSdf(x, y, z), -0.02, 0.02); const p = faceProj(x, y, z); c = [z, p[3], p[4], p[5]]; faceCache.set(key, c); } return c; }
  const faceSdf = faceProj.f;

  function writeRigid() {
    const put = (m, p, qq, s = one) => { m.matrix.compose(p, qq, s); m.matrixWorldNeedsUpdate = true; };
    const hb1 = 1 + 0.010 * mot.breath; put(chestM, J.chest, qC, sc.set(hb1, 1, hb1)); put(headM, J.head, qH);
    // hair: volume bounces up and trails behind
    const p0 = a1.set(0, 0.02, 0.01).applyQuaternion(qH).add(J.head), sy = clamp(1 + hairA[0].x, 0.82, 1.22); q1.copy(qH).multiply(q2.setFromAxisAngle(AX, clamp(hairA[1].x, -0.22, 0.22))).multiply(q2.setFromAxisAngle(AZ, clamp(hairA[2].x, -0.2, 0.2)));
    m4.compose(p0, q1, sc.set(1 - (sy - 1) * 0.4, sy, 1 - (sy - 1) * 0.3)); hairT.matrix.copy(m4).multiply(mOff); hairT.matrixWorldNeedsUpdate = true;
    q1.copy(qH).multiply(q2.setFromAxisAngle(AX, clamp(hairBk[0].x, -0.18, 0.22) * -0.8)).multiply(q2.setFromAxisAngle(AY, clamp(hairBk[1].x, -0.2, 0.2) * 0.5)); const bs = 1 + clamp(hairBk[0].x, -0.2, 0.3) * 0.25; m4.compose(p0, q1, sc.set(bs, 1 + clamp(hairBk[0].x, -0.2, 0.3) * 0.2, bs)); hairB.matrix.copy(m4).multiply(mOff); hairB.matrixWorldNeedsUpdate = true;
    // eyes
    const gx = clamp(w.look.v * 0.12 + (mot.gl > 0.05 ? 0.35 * mot.gl : 0) + 0.12 * Math.sin(time * 0.9) * (1 - ss(0, 1, mot.v)), -0.5, 0.5), lid = clamp(Math.max(face.cur[2].x, blink), -0.15, 1);
    for (let i = 0; i < 2; i++) { a2.set((i ? 1 : -1) * EYE.x, EYE.y, EYE.z); m4.makeRotationFromQuaternion(q1.setFromAxisAngle(AY, gx + (i ? 1 : -1) * 0.10)); eyeMat[i].makeScale(EYE.rx, EYE.ry, EYE.rz).setPosition(a2).multiply(m4); m4.compose(J.head, qH, one).multiply(eyeMat[i]); (i ? eyeR : eyeL).matrix.copy(m4); (i ? eyeR : eyeL).matrixWorldNeedsUpdate = true; }
    m4.makeScale(EYE.rx, EYE.ry, EYE.rz).setPosition(0, EYE.y, EYE.z); lidMat.makeRotationX(mix(0.95, -0.62, lid)); lids.matrix.compose(J.head, qH, one).multiply(m4).multiply(lidMat); lids.matrixWorldNeedsUpdate = true;
    for (let i = 0; i < 2; i++) { put(shoes[i], J.ankle[i], qF[i]); put(hands[i], J.wrist[i], qFore[i], sc.set(1.16, 1.16, 1.16)); }
    const s = ss(0.45, 0.95, mot.sl); pillow.visible = s > 0.002; if (pillow.visible) { a1.set(-0.27, 0.088, -0.26); q1.setFromAxisAngle(AY, 0.30).multiply(q2.setFromAxisAngle(AZ, 0.05)); put(pillow, a1, q1, sc.set(1.18 * s, 1.05 * s * (1 + 0.01 * mot.breath), 1.3 * s)); }
  }
  const mOff = new THREE.Matrix4().makeTranslation(0, -0.02, -0.01), eyeMat = [new THREE.Matrix4(), new THREE.Matrix4()], lidMat = new THREE.Matrix4();

  function faceStep(dt, state) {
    let m = face.mood; if (m === 'auto' || !MOODS[m]) m = state === 'asleep' ? 'asleep' : state === 'cheer' ? 'cheer' : mot.st > 0.25 ? 'ouch' : mot.dan > 0.5 ? 'scared' : mot.v > 6 ? 'determined' : mot.v > 1.5 ? 'puff' : 'happy'; if (state === 'asleep') m = 'asleep';
    const T = MOODS[m]; for (let i = 0; i < 6; i++) face.cur[i].to(T[i], dt); blinkT -= dt; if (blinkT < -0.16) blinkT = 1.6 + 2.6 * (0.5 + 0.5 * Math.sin(time * 7.13)); blink = blinkT < 0 ? Math.sin((clamp(-blinkT, 0, 0.16) / 0.16) * PI) : 0;
  }

  function update(dt, t, r = {}) {
    dt = clamp(num(dt), 0, 0.1); const state = r.state ?? 'idle';
    inp.v = clamp(num(r.speed), 0, 14); inp.y = clamp(num(r.y), 0, 4); inp.vy = clamp(num(r.vy), -14, 14); inp.crouch = clamp(num(r.crouch), 0, 1); inp.squash = num(r.squash); inp.lean = num(r.lean); inp.stumble = num(r.stumble); inp.stride = num(r.stride); if (r.danger !== undefined) dangerIn = clamp(num(r.danger), 0, 1);
    if (lastStride === null) { Object.assign(prevIn, inp); lastStride = inp.stride; phase = inp.stride + 0.5; }
    const ds = inp.stride - lastStride; lastStride = inp.stride; const jump = ds < -0.01 || ds > 1.2; if (jump) prevIn.stride = inp.stride; else if (dt > 1e-4) { const k = 1 - Math.exp(-dt * 12); sRate += (clamp(ds / dt, 0, 7) - sRate) * k; }
    const n = Math.max(1, Math.ceil(dt / 0.0168 - 1e-6)), h = dt / n;
    for (let i = 1; i <= n; i++) { const k = i / n; for (const key in inp) cur[key] = prevIn[key] + (inp[key] - prevIn[key]) * k; if (i === n && r.ground !== false) cur.y = inp.y; step(h, r, state); }
    Object.assign(prevIn, inp); faceStep(dt, state); writeSoft(); writeRigid();
    group.updateWorldMatrix(true, false); for (let i = 0; i < 2; i++) { const o = i ? feet.R : feet.L; o.copy(J.ankle[i]); o.addScaledVector(a1.set(0, -0.1, -0.06).applyQuaternion(qF[i]), 1).applyMatrix4(group.matrixWorld); } headWorld.copy(J.head).applyMatrix4(group.matrixWorld);
  }
  update(0, 0, {});
  let tris = 0; for (const m of meshes) tris += m.geometry.index.count / 3;
  return { group, update, setMood: (n) => { face.mood = n && MOODS[n] ? n : 'auto'; }, setDanger: (x) => { dangerIn = clamp(num(x), 0, 1); }, feet, headWorld, stats: { draws: meshes.length, tris }, _: { J, foot, meshes, soft: S, get phase() { return phase; }, get duty() { return 0; } } };
}
