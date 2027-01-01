// Zip's modelled parts. All in metres; front is -Z. Rest pose heights are for a straight stand on y = 0.
import * as THREE from 'three';
import { lin, mixc, mulc, sstep, ell, cone, smin, smax, union, chain, clump, meshSDF, projector, ribbon, dome, fromThree, mirrorX, fixWinding, compact, cull } from './runner_sdf.js';
import { Soft } from './runner_soft.js';

export const PAL = {
  coral: lin(0xff6347), coralDeep: lin(0xd93c33), coralDark: lin(0xa82a2e), cream: lin(0xfff0d2), white: lin(0xfffaf0), mustard: lin(0xf5b52a), mustardDeep: lin(0xc9831a),
  teal: lin(0x14a89c), tealDeep: lin(0x0b6f72), gum: lin(0xe0904a), skin: lin(0xa9683f), skinWarm: lin(0xb9583c), skinDark: lin(0x84492c), hair: lin(0x2c1712), hairTip: lin(0x85492b), hairDark: lin(0x150a0a), gold: lin(0xffc21f), orange: lin(0xff8a1f), ink: lin(0x1b1020),
};
// Player two wears blue. Parts are coloured while they are built: wearing(look, build) swaps the jacket colours for that long.
const LOOKS = { blue: { coral: lin(0x3f8cff), coralDeep: lin(0x2763cf), coralDark: lin(0x1b4596) } };
export function wearing(look, build) {
  const was = { ...PAL };
  try { Object.assign(PAL, LOOKS[look]); return build(); } finally { Object.assign(PAL, was); }
}
const K = (q) => ({ high: 1.28, med: 1.5, low: 2.5 })[q] ?? 1.22; // grid coarseness
const TAU = Math.PI * 2, PI32 = Math.PI * 1.5, T = PAL;
export const DIM = { hipY: 0.775, hipX: 0.088, thigh: 0.34, shin: 0.335, ankle: 0.1, chestY: 1.045, flexA: 0.80, flexB: 0.94, shX: 0.165, shY: 0.072, upper: 0.225, fore: 0.205, neckY: 0.165, headUp: 0.175 };

// ---------- torso surface (jacket)
const PROF = [[0.700, 0.150, 0.122, 0.004], [0.735, 0.176, 0.143, 0.005], [0.77, 0.183, 0.149, 0.006], [0.83, 0.171, 0.137, 0.004], [0.90, 0.166, 0.130, 0], [0.98, 0.176, 0.134, 0.003], [1.06, 0.193, 0.139, 0.008], [1.11, 0.192, 0.134, 0.011], [1.155, 0.168, 0.119, 0.010], [1.19, 0.132, 0.101, 0.006], [1.22, 0.092, 0.085, 0.002], [1.25, 0.074, 0.074, 0], [1.262, 0.066, 0.068, 0]];
export function torsoAt(y) {
  let i = 0; while (i < PROF.length - 2 && y > PROF[i + 1][0]) i++;
  const p0 = PROF[Math.max(0, i - 1)], a = PROF[i], b = PROF[i + 1], p3 = PROF[Math.min(PROF.length - 1, i + 2)], h = b[0] - a[0], t = Math.max(0, Math.min(1, (y - a[0]) / h)), o = [];
  for (let k = 1; k < 4; k++) { const m0 = i ? ((b[k] - p0[k]) / (b[0] - p0[0])) * h : b[k] - a[k], m1 = i < PROF.length - 2 ? ((p3[k] - a[k]) / (p3[0] - a[0])) * h : b[k] - a[k], t2 = t * t, t3 = t2 * t; o.push((2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b[k] + (t3 - t2) * m1); }
  return o;
}
const EX = 2.35;
const backZ = (x, y) => { const [w, d, zo] = torsoAt(y); return zo + d * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) / w), EX)), 1 / EX); };
const onBack = (x, y, sgn = 1) => { const e = 0.004, z = backZ(x, y), dx = (backZ(x + e, y) - backZ(x - e, y)) / (2 * e), dy = (backZ(x, y + e) - backZ(x, y - e)) / (2 * e), l = Math.hypot(dx, dy, 1); return [x, y - DIM.chestY, z, -dx / l, -dy / l, 1 / l]; };

export function buildSoft(q) {
  const S = new Soft(), hi = q !== 'low', seg = (h, l) => (hi ? h : l), P = {};
  // --- jacket. rows: [y, colour, inner?]
  {
    const rows = [], add = (y, c, dw = 0) => rows.push({ y, c, dw }), band = (a, b, n, c, dw = 0) => { for (let i = 0; i <= n; i++) add(a + ((b - a) * i) / n, c, dw); };
    band(0.785, 0.722, 2, T.coralDark, -0.016); // inside of the hem
    band(0.710, 0.752, hi ? 4 : 2, T.coralDeep, 0.003); band(0.752, 0.846, hi ? 6 : 3, T.coral);
    band(0.846, 0.854, 1, T.mustard, 0.0025); band(0.856, 0.888, 2, T.cream, 0.0025); band(0.89, 1.095, hi ? 9 : 5, T.coral); band(1.095, 1.262, hi ? 9 : 6, T.coralDeep, 0.0015);
    const n = seg(34, 22), zc = PI32, A = [...Array.from({ length: n + 1 }, (_, j) => (j / n) * TAU).filter((a) => Math.abs(a - zc) > 0.12), zc - 0.0555, zc - 0.055, zc + 0.055, zc + 0.0555].sort((a, b) => a - b);
    P.torso = S.tube({ rows: rows.length, seg: n, angles: A, y: (i) => rows[i].y,
      pos: (i, a) => {
        const r = rows[i], [w, d, zo] = torsoAt(r.y), c = Math.cos(a), s = Math.sin(a), k = 2 / EX, low = 1 - sstep(0.76, 0.9, r.y), back = Math.max(0, s), hem = 1 - sstep(0.71, 0.8, r.y);
        const fold = 1 + (0.016 * Math.sin(a * 11 + r.y * 9) + 0.012 * Math.sin(a * 7 - 1.3)) * low * (r.dw >= 0 ? 1 : 0.5) + 0.008 * Math.sin(r.y * 62 + Math.sin(a * 2) * 2) * (1 - low) * (r.y < 1.1 ? 1 : 0) * Math.abs(c);
        return [Math.sign(c) * Math.pow(Math.abs(c), k) * (w + r.dw) * fold, -0.030 * back * back * hem, zo + Math.sign(s) * Math.pow(Math.abs(s), k) * (d + r.dw) * fold + 0.012 * back * hem];
      },
      col: (i, a) => {
        const r = rows[i], s = Math.sin(a), c = Math.cos(a), arm = Math.abs(c) ** 4 * sstep(0.98, 1.08, r.y) * (1 - sstep(1.13, 1.19, r.y)), low = 1 - sstep(0.73, 0.86, r.y);
        let k = (1 - 0.4 * arm) * (1 - 0.10 * low) * (1 + 0.06 * Math.sin(a * 11 + r.y * 9) * low); if (r.dw < -0.01) k *= 0.5;
        let col = r.c; if (Math.abs(a - zc) < 0.0552 && r.y > 0.715) col = T.cream; // zip
        return mulc(col, k);
      } });
    P.torso.y = rows.map((r) => r.y);
  }
  // --- sleeves
  const La = DIM.upper + DIM.fore;
  const armRows = []; {
    const add = (s, r, c) => armRows.push({ s, r, c }), R = (s) => { const k = [[-0.03, 0.045], [0.0, 0.0655], [0.05, 0.0705], [0.11, 0.068], [0.17, 0.063], [0.225, 0.060], [0.28, 0.0585], [0.34, 0.056], [0.385, 0.054], [0.405, 0.042]]; let i = 0; while (i < k.length - 2 && s > k[i + 1][0]) i++; const t = Math.max(0, Math.min(1, (s - k[i][0]) / (k[i + 1][0] - k[i][0]))); return k[i][1] + (k[i + 1][1] - k[i][1]) * t * t * (3 - 2 * t); };
    const run = (a, b, n, c, d = 0) => { for (let i = 0; i <= n; i++) { const s = a + ((b - a) * i) / n; add(s, R(s) + d + (d ? 0 : 0.0022 * Math.sin(s * 95) * sstep(0.12, 0.2, s)), c); } };
    add(-0.045, 0.012, T.coralDeep); run(-0.03, 0.088, hi ? 6 : 3, T.coralDeep, 0.001); run(0.090, 0.098, 1, T.mustard, 0.002); run(0.099, 0.128, 1, T.cream, 0.002); run(0.129, 0.384, hi ? 14 : 7, T.coral);
    add(0.388, 0.047, T.coralDeep); add(0.394, 0.043, T.coralDeep); add(0.424, 0.041, T.coralDeep); add(0.428, 0.036, T.coralDark); add(0.418, 0.028, T.coralDark);
  }
  const armN = seg(16, 9);
  P.arm = [0, 1].map(() => { const h = S.tube({ rows: armRows.length, seg: armN, y: (i) => -armRows[i].s, pos: (i, a) => { const r = armRows[i]; return [Math.cos(a) * r.r, 0, Math.sin(a) * r.r * 1.03]; }, col: (i, a) => mulc(armRows[i].c, 0.95 + 0.05 * Math.sin(armRows[i].s * 95)) }); h.s = armRows.map((r) => r.s); return h; });
  // --- pelvis of the shorts
  {
    const ys = hi ? [0.655, 0.66, 0.675, 0.70, 0.73, 0.77, 0.81, 0.85] : [0.655, 0.665, 0.70, 0.76, 0.85], w = (y) => (0.168 - 0.05 * sstep(0.74, 0.85, y)) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (0.76 - y) / 0.105), 2.6))) + 1e-5;
    P.pelvis = S.tube({ rows: ys.length, seg: seg(28, 16), y: (i) => ys[i], pos: (i, a) => { const r = w(ys[i]), s = Math.sin(a); return [Math.cos(a) * r * 0.97, 0, s * r * (s > 0 ? 0.77 : 0.72) + 0.006]; }, col: (i) => mulc(T.mustard, 0.62 + 0.3 * sstep(0.66, 0.76, ys[i])) });
    P.pelvis.y = ys;
  }
  // --- shorts legs: tube along the thigh with a teal side stripe
  const shortRows = (hi ? [-0.05, -0.02, 0.02, 0.06, 0.10, 0.14, 0.18, 0.212, 0.2125, 0.234, 0.238, 0.230, 0.19] : [-0.05, 0, 0.07, 0.14, 0.205, 0.2055, 0.234, 0.238, 0.19]);
  P.short = [-1, 1].map((sd) => {
    const n = seg(20, 12), A = Array.from({ length: n + 1 }, (_, j) => (j / n) * TAU), c0 = sd > 0 ? 0 : Math.PI, wd = 0.2, extra = sd > 0 ? [0.001, wd, wd + 0.001, TAU - wd - 0.001, TAU - wd, TAU - 0.001] : [c0 - wd - 0.001, c0 - wd, c0 + wd, c0 + wd + 0.001];
    const angles = [...A.filter((a) => { let d = Math.abs(a - c0); d = Math.min(d, TAU - d); return d < 0.01 || d > wd + 0.06; }), ...extra].sort((a, b) => a - b), last = shortRows.length;
    const h = S.tube({ rows: last, y: (i) => -shortRows[i], angles, pos: (i, a) => {
      const s = shortRows[i], inner = i >= last - 1, k = Math.max(0, s) / 0.238, r = (0.090 + 0.027 * k) * (s < 0 ? 0.86 + s * 2 : 1) * (inner ? 0.86 : i === last - 2 ? 0.975 : 1) * (1 + 0.018 * Math.sin(a * 6 + sd) * k);
      return [Math.cos(a) * r * 0.96 + sd * 0.006 * k, -0.006 * Math.sin(a) * k, Math.sin(a) * r * 1.04 + 0.004]; },
      col: (i, a) => { let d = Math.abs(a - c0); d = Math.min(d, TAU - d); const s = shortRows[i]; if (i >= last - 2) return mulc(T.mustardDeep, i === last - 1 ? 0.35 : 0.8); const inside = Math.max(0, -Math.cos(a) * sd); if (d <= wd + 0.0005) return mulc(T.teal, 0.95); return mulc(s >= 0.2055 ? T.mustardDeep : T.mustard, 1 - 0.38 * inside * inside * (1 - s * 2.4) + 0.04 * Math.sin(a * 6 + sd)); } });
    h.s = shortRows; return h;
  });
  // --- legs: skin, then tall socks
  const legRows = []; {
    const K = [[0.14, 0.080], [0.24, 0.075], [0.30, 0.0665], [0.34, 0.0625], [0.38, 0.0605], [0.44, 0.0635], [0.50, 0.060], [0.56, 0.0525], [0.62, 0.0455], [0.675, 0.046]], R = (s) => { let i = 0; while (i < K.length - 2 && s > K[i + 1][0]) i++; const t = Math.max(0, Math.min(1, (s - K[i][0]) / (K[i + 1][0] - K[i][0]))); return K[i][1] + (K[i + 1][1] - K[i][1]) * t * t * (3 - 2 * t); };
    const run = (a, b, n, c, d = 0) => { for (let i = 0; i <= n; i++) { const s = a + ((b - a) * i) / n; legRows.push({ s, r: R(s) + d, c, k: c === T.skin }); } };
    run(0.14, 0.462, hi ? 12 : 7, T.skin); run(0.4625, 0.466, 1, T.white, 0.004); run(0.470, 0.494, 1, T.white, 0.0075); run(0.4945, 0.508, 1, T.teal, 0.0065); run(0.5085, 0.517, 1, T.white, 0.006); run(0.5175, 0.531, 1, T.coral, 0.006); run(0.5315, 0.69, hi ? 6 : 3, T.white, 0.005);
  }
  P.leg = [-1, 1].map((sd) => { const h = S.tube({ rows: legRows.length, seg: seg(15, 9), y: (i) => -legRows[i].s,
    pos: (i, a) => { const r = legRows[i], s = Math.sin(a), calf = Math.exp(-(((r.s - 0.455) / 0.07) ** 2)) * 0.013 * Math.max(0, s), knee = Math.exp(-(((r.s - 0.335) / 0.028) ** 2)) * 0.007 * Math.max(0, -s); return [Math.cos(a) * r.r * 0.96, 0, s * (r.r + calf + knee)]; },
    col: (i, a) => { const r = legRows[i], s = Math.sin(a); let c = r.c; if (r.k) { c = mixc(c, T.skinWarm, 0.6 * Math.exp(-(((r.s - 0.335) / 0.03) ** 2)) * Math.max(0, -s)); c = mixc(c, T.skinDark, 0.55 * Math.exp(-(((r.s - 0.335) / 0.02) ** 2)) * Math.max(0, s) + 0.7 * (1 - sstep(0.2, 0.29, r.s)) + 0.35 * sstep(0.44, 0.462, r.s)); } return mulc(c, r.k ? 1 : 0.96 + 0.04 * Math.sin(a * 14)); } }); h.s = legRows.map((r) => r.s); return h; });
  // --- neck
  P.neck = S.tube({ rows: 5, seg: seg(14, 10), y: (i) => i * 0.04, pos: (i, a) => { const r = [0.062, 0.056, 0.053, 0.056, 0.064][i]; return [Math.cos(a) * r, 0, Math.sin(a) * r]; }, col: (i) => mixc(T.skinDark, T.skin, [0, 0.3, 0.5, 0.4, 0.2][i]) });
  // --- headband tails (flat straps, 2 x 8 rings)
  const TN = 8;
  const TR = [0, 1, 2, 3, 4, 5, 5.5, 5.5001, 6, 6.4, 6.4001, 7, 8]; P.tailRows = TR;
  P.tail = [0, 1].map((t) => S.tube({ rows: TR.length, seg: 8, y: (i) => -TR[i] * 0.035, pos: (i, a) => { const k = TR[i] / TN, w = TR[i] === TN ? 0.002 : 0.012 + 0.011 * Math.sin(Math.min(1, k * 1.5) * 1.57); return [Math.cos(a) * w, 0, Math.sin(a) * 0.0045]; }, col: (i) => (TR[i] > 5.5 && TR[i] <= 6.4 ? T.coral : mulc(T.white, i ? 1 : 0.8)) }));
  // --- brows (2 x 5 rings along x) and mouth (11 rings along x). Ring local: y = height, z = depth; ring y axis runs along the face
  P.brow = [0, 1].map(() => S.tube({ rows: 6, seg: 6, y: (i) => i * 0.014, pos: (i, a) => { const r = [0.002, 0.0085, 0.0105, 0.0105, 0.008, 0.002][i]; return [Math.cos(a) * r, 0, Math.sin(a) * r * 0.75]; }, col: () => mulc(T.hair, 0.9) }));
  P.mouth = S.tube({ rows: 11, seg: 12, y: (i) => i * 0.008, pos: (i, a) => [Math.cos(a), 0, Math.sin(a) * 0.004], col: (i, a) => mixc(lin(0x4a0f18), lin(0xf0707a), sstep(0.15, 0.6, -Math.cos(a))) });
  return { S, P };
}

// ---------- chest: hood, emblem, collar cords
export function buildChest(q) {
  const cell = 0.0100 * K(q), cy = DIM.chestY, parts = [];
  const bag = ell(0, 1.166 - cy, 0.112, 0.128, 0.078, 0.064), roll = (x, y, z) => { // collar roll round the neck, open at the front
    const yy = y - (1.222 - cy) + z * 0.10, r = Math.hypot(x / 1.12, z - 0.008) - 0.083, fr = Math.max(0, -z - 0.05) * 0.9; return Math.hypot(r, yy) - 0.026 + fr * 0.22; };
  const tip = ell(0, 1.112 - cy, 0.145, 0.070, 0.038, 0.028);
  const outer = (x, y, z) => smin(smin(bag(x, y, z), roll(x, y, z), 0.05), tip(x, y, z), 0.05);
  const cav = (x, y, z) => smin(ell(0, 1.232 - cy, 0.098, 0.096, 0.082, 0.046)(x, y, z), cone([0, 1.12 - cy, 0], [0, 1.4 - cy, 0], 0.055, 0.068)(x, y, z), 0.02);
  const cavF = cav, f = (x, y, z) => smax(outer(x, y, z), -cavF(x, y, z), 0.016);
  parts.push(meshSDF(f, { min: [-0.17, 0.02, -0.14], max: [0.17, 0.235, 0.205], cell, ao: 0.03, aoMin: 0.5, color: (x, y, z) => { return mulc(T.coral, 0.94 + 0.06 * Math.sin(x * 60) * sstep(0.1, 0.05, y)); } }));
  { // cream lining sits just inside the opening
    const ld = (x, y, z) => -(cavF(x, y, z) + 0.004), oc = (x, y, z) => outer(x, y, z) + 0.010, m = meshSDF((x, y, z) => Math.max(oc(x, y, z), ld(x, y, z)), { min: [-0.17, 0.02, -0.14], max: [0.17, 0.235, 0.205], cell, ao: 0.05, aoMin: 0.35, color: () => T.cream }), I = [];
    const inn = (i) => ld(m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]) > oc(m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]) - 0.004; for (let i = 0; i < m.I.length; i += 3) if (m.P[m.I[i] * 3 + 2] > 0.045) if (inn(m.I[i]) || inn(m.I[i + 1]) || inn(m.I[i + 2])) I.push(m.I[i], m.I[i + 1], m.I[i + 2]); m.I = I; parts.push(compact(m));
  }
  // a seam down the middle of the hood
  const pj = projector(outer); parts.push(ribbon([[0, 1.215 - cy, 0.182], [0, 1.16 - cy, 0.2], [0, 1.12 - cy, 0.2], [0, 1.085 - cy, 0.178]], 0.0045, 0.005, T.coralDeep, pj, { n: 7, seg: 3 }));
  // --- emblem: a big rising sun
  const ex = 0, ey = 0.948, B = (u, v) => onBack(u, v), rib = (pts, w, h, c, o) => ribbon(pts.map(([u, v]) => B(u, v)), w, h, c, (x, y) => B(x, y + cy), o), lo = q === 'low';
  parts.push(dome(B, 0.070, 0.070, 0, Math.PI, 0.014, (r, a, u, v) => mixc(T.orange, T.gold, sstep(ey, ey + 0.05, v)), { nr: lo ? 4 : 6, na: lo ? 14 : 24, cx: ex, cy: ey }));
  const rays = 9; for (let i = 0; i < rays; i++) { const a = (Math.PI * (i + 0.5)) / rays, big = i % 2 === 0, r0 = 0.085, r1 = big ? 0.140 : 0.116, c = Math.cos(a), s = Math.sin(a); parts.push(rib([[c * r0, ey + s * r0], [(c * (r0 + r1)) / 2, ey + (s * (r0 + r1)) / 2], [c * r1, ey + s * r1]], (t) => 0.0068 + 0.0062 * t, 0.009, big ? T.cream : T.gold, { n: 4, seg: lo ? 3 : 5 })); }
  [[0.138, -0.013], [0.096, -0.0335]].forEach(([w, dy], i) => parts.push(rib([-1, -0.5, 0, 0.5, 1].map((k) => [k * w, ey + dy + 0.0035 * Math.cos(k * Math.PI * 2)]), 0.0066, 0.007, i === 0 ? T.cream : i === 1 ? T.gold : T.cream, { n: lo ? 8 : 14, seg: lo ? 3 : 5 })));
  // --- shoulder piping, front cords and chest pocket
  const F = (x, y) => { const p = onBack(x, y), zo = torsoAt(y)[2]; return [p[0], p[1], 2 * zo - p[2], p[3], p[4], -p[5]]; };
  for (const s of [-1, 1]) {
    parts.push(ribbon([F(s * 0.035, 1.195), F(s * 0.043, 1.15), F(s * 0.040, 1.10), F(s * 0.044, 1.065)], 0.005, 0.009, T.cream, (x, y) => F(x, y + cy), { n: 6, seg: 4 }));
    parts.push(ribbon([F(s * 0.044, 1.07), F(s * 0.045, 1.045)], 0.0075, 0.013, T.gold, (x, y) => F(x, y + cy), { n: 3, seg: 5 }));
  }
  parts.push(ribbon([F(-0.13, 1.03), F(-0.07, 1.022)], 0.006, 0.006, T.cream, (x, y) => F(x, y + cy), { n: 4, seg: 4 }));
  return parts;
}

// ---------- head
const skull = (() => { const a = ell(0, 0.012, 0.006, 0.146, 0.156, 0.150), b = ell(0, -0.070, -0.038, 0.108, 0.090, 0.098), c1 = ell(-0.068, -0.055, -0.090, 0.05, 0.045, 0.045), c2 = ell(0.068, -0.055, -0.090, 0.05, 0.045, 0.045); return (x, y, z) => smin(smin(smin(a(x, y, z), b(x, y, z), 0.09), c1(x, y, z), 0.05), c2(x, y, z), 0.05); })();
export const faceProj = projector(skull); faceProj.f = skull;
const bandY = (z) => 0.064 - z * 0.25; // centre line of the headband: high on the forehead, low at the back
export const KNOT = [0.0, 0.064 - 0.186 * 0.25, 0.186];
export const EYE = { x: 0.057, y: -0.014, z: -0.118, rx: 0.037, ry: 0.047, rz: 0.034 };
const S0 = (x) => Math.sin(x);
function lock(az, el, len, r, { lift = 0.5, curl = 0.5, swirl = 0.3, drop = 0, bias = [0, 0, 0], tip = 0.07 } = {}) { // az: 0 = back (+z), + = right; el: height angle on the scalp
  const n = 6, pts = [], rad = [], ce = Math.cos(el), se = Math.sin(el); let p = new THREE.Vector3(Math.sin(az) * ce * 0.135, 0.014 + se * 0.140, 0.008 + Math.cos(az) * ce * 0.138);
  const out = new THREE.Vector3(Math.sin(az) * ce, se, Math.cos(az) * ce), down = new THREE.Vector3(Math.sin(az) * se, -ce, Math.cos(az) * se), side = new THREE.Vector3().crossVectors(out, down), B = new THREE.Vector3(...bias), d = new THREE.Vector3();
  for (let i = 0; i < n; i++) { const t = i / (n - 1); pts.push([p.x, p.y, p.z]); rad.push(r * (Math.pow(1 - t, 0.75) * (0.9 + 0.45 * t) + tip)); d.copy(down).multiplyScalar(1 - lift + drop * t).addScaledVector(out, lift * (1 - t) + curl * t * t).addScaledVector(side, swirl * (0.3 + t)).addScaledVector(B, 0.35 + 0.65 * t).normalize(); p = p.clone().addScaledVector(d, len / (n - 1)); }
  return chain(pts, rad);
}
const hairCol = (c0 = 0) => (x, y, z, nx, ny, nz, o) => { const r = Math.hypot(x, y - 0.02, z - 0.01), k = sstep(0.155, 0.225, r) * (0.35 + 0.65 * Math.max(0, ny * 0.6 + 0.4)); return mixc(mixc(T.hairDark, T.hair, sstep(0.1, 0.7, o)), T.hairTip, k * 0.85 + c0); };

export function buildHead(q) {
  const lo = q === 'low', cell = 0.0108 * K(q), parts = [];
  const nose = ell(0, -0.040, -0.146, 0.021, 0.018, 0.020), ear = (s) => { const c = ell(s * 0.150, -0.028, 0.018, 0.020, 0.040, 0.030), i = ell(s * 0.170, -0.026, 0.012, 0.012, 0.026, 0.018); return (x, y, z) => smax(c(x, y, z), -i(x, y, z), 0.012); }, eL = ear(-1), eR = ear(1);
  const head = (x, y, z) => { let d = smin(skull(x, y, z), nose(x, y, z), 0.022); return smin(smin(d, eL(x, y, z), 0.02), eR(x, y, z), 0.02); };
  const skin = meshSDF(head, { min: [-0.185, -0.175, -0.185], max: [0.185, 0.185, 0.175], cell, ao: 0.03, aoMin: 0.6, color: (x, y, z) => {
    let c = T.skin; const ch = Math.exp(-(((Math.abs(x) - 0.082) / 0.030) ** 2 + ((y + 0.058) / 0.024) ** 2)) * sstep(-0.05, -0.09, z); c = mixc(c, lin(0xd9604a), ch * 0.65); c = mixc(c, lin(0xc8644a), 0.5 * sstep(-0.150, -0.164, z) * (y < 0 ? 1 : 0) + 0.45 * sstep(0.148, 0.165, Math.abs(x)) * (y < 0.02 ? 1 : 0)); return mixc(c, T.skinDark, 0.55 * sstep(-0.10, -0.16, y)); } });
  // close-cropped base with a clean hairline, sideburns and nape tufts
  const cap = ell(0, 0.024, 0.014, 0.156, 0.160, 0.158), nape = ell(0, -0.062, 0.070, 0.112, 0.075, 0.075), face = ell(0, -0.045, -0.170, 0.146, 0.215, 0.158), earCut = (x, y, z) => ell(Math.sign(x) * 0.165, -0.045, 0.008, 0.045, 0.052, 0.045)(x, y, z);
  const tufts = []; for (let i = -3; i <= 3; i++) tufts.push(lock(i * 0.30, -0.42 - 0.02 * (i % 2), 0.088, 0.031, { lift: 0.32, curl: 0.55, swirl: -i * 0.10 + 0.12, drop: 0.3 }));
  const base = clump([(x, y, z) => smax(smax(smin(cap(x, y, z), nape(x, y, z), 0.05), -face(x, y, z), 0.02), -earCut(x, y, z), 0.02), ...tufts], 0.014);
  parts.push(cull(skin, (x, y, z) => base(x, y, z) < -0.004), cull(meshSDF(base, { min: [-0.18, -0.16, -0.17], max: [0.18, 0.20, 0.235], cell: 0.0118 * K(q), ao: 0.03, aoMin: 0.35, color: (x, y, z, nx, ny, nz, o) => mixc(hairCol(0.04)(x, y, z, nx, ny, nz, o), T.skinDark, 0.55 * sstep(-0.035, -0.13, y)) }), (x, y, z) => head(x, y, z) < -0.003 || (y > 0.10 && ell(0, 0.100, 0.012, 0.150, 0.104, 0.152)(x, y, z) < -0.012)));
  // headband
  const bn = lo ? 26 : 44, bs = 8, bp = { P: [], N: [], C: [], I: [] };
  for (let i = 0; i <= bn; i++) for (let j = 0; j <= bs; j++) {
    const a = (i / bn) * TAU, c = Math.cos(a), s = Math.sin(a), b = (j / bs) * Math.PI - Math.PI / 2, z = 0.012 + s * 0.172, x = c * 0.167, h = Math.sin(b), t = Math.cos(b), rr = Math.pow(t, 0.5) * 0.010, l = Math.hypot(c / 0.167, s / 0.172), nx = c / 0.167 / l, nz = s / 0.172 / l, wv = 1 + 0.05 * Math.sin(a * 5);
    bp.P.push(x + nx * (rr - 0.004), bandY(z) + h * 0.0235 * wv, z + nz * (rr - 0.004)); const m = Math.hypot(t, h * 0.6); bp.N.push((nx * t) / m, (h * 0.6) / m, (nz * t) / m); bp.C.push(...mulc(T.white, 0.75 + 0.25 * Math.pow(t, 0.4)));
  }
  for (let i = 0; i < bn; i++) for (let j = 0; j < bs; j++) { const a = i * (bs + 1) + j, b = a + bs + 1; bp.I.push(a, b, a + 1, a + 1, b, b + 1); } parts.push(fixWinding(bp));
  // coral line round the band
  const line = []; for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, z = 0.012 + Math.sin(a) * 0.178; line.push([Math.cos(a) * 0.173, bandY(z), z]); }
  parts.push(ribbon(line, 0.0045, 0.0035, T.coral, (x, y, z) => { const l = Math.hypot(x / 0.173 ** 2, (z - 0.012) / 0.178 ** 2); return [x, y, z, x / 0.173 ** 2 / l, 0, (z - 0.012) / 0.178 ** 2 / l]; }, { n: lo ? 24 : 40, seg: 3, closed: true }));
  // knot
  const [kx, ky, kz] = KNOT, loop = (s) => chain([[kx, ky, kz], [kx + s * 0.024, ky + 0.010, kz + 0.006], [kx + s * 0.040, ky + 0.004, kz + 0.002], [kx + s * 0.026, ky - 0.012, kz + 0.002]], [0.011, 0.0115, 0.0115, 0.010]);
  parts.push(meshSDF(clump([ell(kx, ky, kz + 0.004, 0.0175, 0.019, 0.0155), loop(1), loop(-1)], 0.006), { min: [-0.062, ky - 0.035, kz - 0.022], max: [0.062, ky + 0.035, kz + 0.032], cell: 0.0062 * K(q), ao: 0.012, aoMin: 0.55, color: () => T.white }));
  // sun badge on the forehead
  const by = bandY(-0.168) + 0.002, BP = (u, v) => { const c = u / 0.167, zz = 0.012 - 0.178 * Math.sqrt(1 - c * c) - 0.006; return [u, v, zz, c, 0, -Math.sqrt(1 - c * c)]; };
  parts.push(dome(BP, 0.0200, 0.0200, 0, TAU, 0.014, (r) => mixc(T.gold, T.orange, r * r * 0.7), { nr: 4, na: lo ? 14 : 20, cy: by }));
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU + Math.PI / 2, c = Math.cos(a), s = Math.sin(a); parts.push(ribbon([BP(c * 0.024, by + s * 0.024), BP(c * 0.037, by + s * 0.037)], (t) => 0.0058 * (1 - t * 0.7), 0.008, T.gold, (x, y) => BP(x, y), { n: 2, seg: 3, cap: false })); }
  // lash-coloured socket rings give the eyes a soft edge
  return parts;
}
export function buildHair(q) { // [top, back] move on their own springs
  const lo = q === 'low', cell = 0.0138 * K(q), R = (s) => { const v = S0(s * 127.1) * 43758.5; return v - Math.floor(v); };
  const W = [0.02, 0.32, 0.42]; // the hair is swept up and back by the run
  const top = [ell(0, 0.100, 0.012, 0.150, 0.104, 0.152), ell(0.02, 0.165, 0.03, 0.09, 0.06, 0.10)];
  for (let i = 0; i < 8; i++) { const az = (i / 8) * TAU + 0.2, bk = Math.cos(az); top.push(lock(az, 0.62 + 0.10 * R(i), 0.118 + 0.040 * R(i + 9), 0.056 + 0.008 * R(i + 5), { lift: 0.8, curl: 0.25, swirl: 0.35, drop: 0.25 - 0.25 * bk, bias: [W[0], W[1] + 0.25 - 0.2 * bk, W[2]] })); }
  for (let i = 0; i < 6; i++) { const az = (i / 6) * TAU + 0.55; top.push(lock(az, 1.12 + 0.1 * R(i + 3), 0.112 + 0.035 * R(i + 40), 0.054, { lift: 1.0, curl: 0.35, swirl: 0.35, drop: 0.2, bias: [0.05, 0.1, 0.55] })); }
  // swept fringe over the band
  top.push(lock(Math.PI + 0.62, 0.66, 0.140, 0.040, { lift: 0.75, curl: 0.1, swirl: -0.75, drop: 0.45 }), lock(Math.PI + 0.10, 0.92, 0.120, 0.045, { lift: 0.95, curl: 0.2, swirl: -0.8, drop: 0.2, bias: [0, 0.25, 0] }), lock(Math.PI - 0.62, 0.74, 0.125, 0.041, { lift: 0.75, curl: 0.35, swirl: 0.35, drop: 0.2, bias: [0, 0.15, 0] }));
  const back = [];
  for (let i = 0; i < 7; i++) { const k = i - 3, az = k * 0.50; back.push(lock(az, 0.64 + 0.10 * R(i + 20) - 0.07 * Math.abs(k), 0.088 + 0.028 * R(i + 70), 0.050 + 0.006 * R(i + 2), { lift: 0.42, curl: 0.75, swirl: 0.30 - k * 0.05, drop: 0.25, bias: [0, 0, 0.12] })); }
  const o = { cell, ao: 0.045, aoMin: 0.30, color: hairCol(0) };
  const core = ell(0, 0.024, 0.014, 0.156, 0.160, 0.158), skl = (x, y, z) => core(x, y, z) < -0.016;
  return [cull(meshSDF(clump(top, 0.034), { min: [-0.26, -0.02, -0.25], max: [0.26, 0.34, 0.31], ...o }), skl), cull(meshSDF(clump(back, 0.026), { min: [-0.27, -0.06, -0.10], max: [0.27, 0.25, 0.30], ...o }), (x, y, z) => skl(x, y, z) || ell(0, 0.100, 0.012, 0.150, 0.104, 0.152)(x, y, z) < -0.016)];
}
export function buildEyes(q) { // unit spheres pre-placed at +-EYE.x; [balls (about own centre), lids]
  const n = q === 'low' ? 14 : 22, th = [0, 0.17, 0.30, 0.302, 0.56, 0.60, 0.602, 0.9, 1.3, 1.7], cols = [T.ink, T.ink, T.ink, lin(0x5b2f14), lin(0x8a4c1e), lin(0x3a1c0c), T.white, T.white, mulc(T.white, 0.9), mulc(T.white, 0.6)];
  const ball = { P: [], N: [], C: [], I: [] };
  th.forEach((a, i) => { for (let j = 0; j <= n; j++) { const b = (j / n) * TAU, x = Math.sin(a) * Math.cos(b), y = Math.sin(a) * Math.sin(b), z = -Math.cos(a); ball.P.push(x, y, z); ball.N.push(x, y, z); ball.C.push(...cols[i]); } });
  for (let i = 0; i + 1 < th.length; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j, b = a + n + 1; ball.I.push(a, b, a + 1, a + 1, b, b + 1); } fixWinding(ball);
  const hl = (x, y, r) => { const f = dome((u, v) => { const z = -Math.sqrt(1 - u * u - v * v); return [u, v, z, u, v, z]; }, r, r, 0, TAU, 0.03, () => [1.6, 1.6, 1.6], { nr: 2, na: 10, cx: x, cy: y }); return f; };
  const eye = [ball, hl(-0.2, 0.26, 0.15), hl(0.2, -0.18, 0.07)];
  const lid = { P: [], N: [], C: [], I: [] }, m = q === 'low' ? 6 : 9, w = q === 'low' ? 10 : 16; // upper lid: quarter shell from the lash line up and back
  for (const s of [-1, 1]) { const v0 = lid.P.length / 3;
    for (let i = 0; i <= m; i++) for (let j = 0; j <= w; j++) { const a = -0.06 + (i / m) * 1.75, b = (j / w) * Math.PI, lash = i === 0 ? 1.13 : i === 1 ? 1.1 : 1.06, x = Math.cos(b), r = Math.sin(b), y = Math.sin(a) * r, z = -Math.cos(a) * r; lid.P.push((s * EYE.x) / EYE.rx + x * lash, y * lash, z * lash); lid.N.push(x, y, z); lid.C.push(...(i < 2 ? T.ink : mixc(T.skinDark, T.skin, 0.55 + 0.45 * (i / m)))); }
    for (let i = 0; i < m; i++) for (let j = 0; j < w; j++) { const a = v0 + i * (w + 1) + j, b = a + w + 1; lid.I.push(a, b, a + 1, a + 1, b, b + 1); } } fixWinding(lid);
  return [eye, lid];
}

// ---------- shoe (ankle joint at the origin, ground at y = -0.10), built for the right foot
export const SOLE = [[-0.098, -0.078], [-0.070, -0.1], [0.115, -0.1], [0.185, -0.086], [0.232, -0.058]]; // rocker profile [forward, y]
const rock = (f) => (f > 0.115 ? 2.95 * (f - 0.115) ** 2 : f < -0.066 ? 20 * (-0.066 - f) ** 2 : 0);
export function buildShoe(q) {
  const lo = q === 'low', cell = 0.0100 * K(q), parts = [];
  const plan = (x, z) => { const h = Math.hypot(x, z - 0.040) - 0.055, b = Math.hypot((x - 0.006) * 0.98, z + 0.150) - 0.070, m = cone([0, 0, 0.040], [0.004, 0, -0.150], 0.047, 0.060)(x, 0, z); return smin(smin(h, b, 0.05), m, 0.05); };
  const slab = (x, y, z, y0, y1, grow, rd) => { const d2 = plan(x, z) - grow + rd, yy = y - rock(-z), c = Math.max(y0 + rd - yy, yy - y1 + rd); return Math.min(Math.max(d2, c), 0) + Math.hypot(Math.max(d2, 0), Math.max(c, 0)) - rd; };
  const mid = (x, y, z) => slab(x, y, z, -0.095, -0.050 + 0.010 * sstep(0.02, 0.08, z), 0.004, 0.011);
  const sole = meshSDF(mid, { min: [-0.09, -0.11, -0.25], max: [0.095, -0.015, 0.12], cell, ao: 0.02, aoMin: 0.8, color: (x, y, z) => mulc(T.white, 0.86 + 0.14 * sstep(-0.1, -0.07, y - rock(-z))) });
  // outsole with chevron tread (the bit you see when the foot kicks up)
  const so = { P: [], N: [], C: [], I: [] }, nz = lo ? 12 : 20; for (let i = 0; i <= nz; i++) { const z = 0.100 - (i / nz) * 0.322; let w = 0, w2 = 0; for (let x = 0; x < 0.09; x += 0.002) { if (plan(x, z) < -0.004) w = x; if (plan(-x, z) < -0.004) w2 = x; } for (let j = 0; j <= 4; j++) { const k = j / 4, x = -w2 + (w + w2) * k; so.P.push(x, -0.0975 + rock(-z), z); so.N.push(0, -1, 0); so.C.push(...mulc(T.tealDeep, 0.8)); } }
  for (let i = 0; i < nz; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; so.I.push(a, b, a + 1, a + 1, b, b + 1); } parts.push(fixWinding(so));
  const bars = lo ? 6 : 8; for (let i = 0; i < bars; i++) { const z = 0.075 - (i / (bars - 1)) * 0.270; let w = 0; for (let x = 0; x < 0.09; x += 0.002) if (plan(x, z) < -0.014) w = x; const p = (x, zz) => [x, -0.0975 + rock(-zz), zz]; parts.push(ribbon([p(-w, z + 0.012), p(-w * 0.5, z + 0.004), p(0, z - 0.008), p(w * 0.5, z + 0.004), p(w, z + 0.012)], 0.0085, 0.0045, i % 2 ? T.white : T.coral, (x, y, zz) => [x, -0.0975 + rock(-zz), zz, 0, -1, 0], { n: lo ? 4 : 6, seg: 3 })); }
  // upper
  const toe = ell(0.004, -0.050, -0.142, 0.064, 0.046, 0.080), vamp = cone([0.002, -0.048, -0.095], [0, 0.004, -0.012], 0.054, 0.052), heel = ell(0, -0.028, 0.032, 0.052, 0.066, 0.056), collar = ell(0, 0.030, 0.006, 0.053, 0.030, 0.058);
  const up0 = (x, y, z) => smin(smin(smin(toe(x, y, z), vamp(x, y, z), 0.05), heel(x, y, z), 0.05), collar(x, y, z), 0.03), hole = ell(0, 0.075, 0.002, 0.043, 0.055, 0.047);
  const upper = (x, y, z) => smax(up0(x, y, z), -hole(x, y, z), 0.008), pu = projector(up0);
  parts.push(cull(sole, (x, y, z) => up0(x, y, z) < -0.004 || (y - rock(-z) < -0.0935 && plan(x, z) < -0.012)), cull(meshSDF((x, y, z) => Math.max(upper(x, y, z), -0.076 - y), { min: [-0.085, -0.088, -0.235], max: [0.085, 0.075, 0.11], cell, ao: 0.02, aoMin: 0.55, color: (x, y, z) => mixc(T.teal, T.tealDeep, 0.75 * sstep(0.028, 0.045, y) + 0.5 * sstep(-0.045, -0.065, y)) }), (x, y, z) => mid(x, y, z) < -0.003 || y < -0.0745));
  parts.push(fromThree(new THREE.SphereGeometry(1, lo ? 10 : 14, lo ? 7 : 10).scale(0.047, 0.050, 0.050).translate(0, 0.016, 0.002), T.white));
  // white toe bumper, side sunbeam stripes, heel tab, laces, tongue
  parts.push(ribbon([[-0.05, -0.045, -0.165], [-0.03, -0.040, -0.205], [0.004, -0.038, -0.225], [0.038, -0.040, -0.205], [0.056, -0.045, -0.165]], (t) => 0.004 + 0.009 * Math.sin(t * Math.PI), 0.006, T.white, pu, { n: 10, seg: 4 }));
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) parts.push(ribbon([[s * 0.07, -0.060, 0.012 - i * 0.030], [s * 0.07, -0.030, -0.004 - i * 0.031], [s * 0.05, 0.002 - i * 0.012, -0.030 - i * 0.029]], (t) => 0.0068 - 0.0025 * t, 0.0045, i === 1 ? T.mustard : T.white, pu, { n: lo ? 4 : 6, seg: 4 }));
  parts.push(ribbon([[0, -0.045, 0.10], [0, -0.01, 0.10], [0, 0.028, 0.085], [0, 0.056, 0.066]], 0.012, 0.009, T.coral, pu, { n: 6, seg: 5 }));
  for (let i = 0; i < 4; i++) { const z = -0.050 - i * 0.024, y = 0.03 - i * 0.014; parts.push(ribbon([[-0.030, y - 0.012, z], [0, y + 0.01, z - 0.004], [0.030, y - 0.012, z]], 0.0052, 0.008, T.white, pu, { n: 6, seg: 4 })); }
  for (const s of [-1, 1]) parts.push(ribbon([[0, 0.034, -0.052], [s * 0.022, 0.046, -0.062], [s * 0.034, 0.03, -0.066], [s * 0.012, 0.028, -0.06]], 0.0042, 0.006, T.white, null, { n: 7, seg: 4 }));
  return parts;
}
// ---------- hand (wrist at the origin, fingers along -Y, palm facing -X), for the right arm
export function buildHand(q) {
  const lo = q === 'low', fs = [ell(-0.016, -0.078, -0.004, 0.018, 0.030, 0.034), ell(0.002, -0.046, 0.002, 0.024, 0.044, 0.041), cone([0, 0.03, 0], [0, -0.03, 0.002], 0.027, 0.028)];
  [-0.031, -0.0105, 0.010, 0.029].forEach((z, i) => { const l = [0.94, 1.05, 1, 0.85][i]; fs.push(chain([[0.005, -0.076, z], [0.004, -0.076 - 0.030 * l, z * 1.02], [-0.022, -0.082 - 0.036 * l, z], [-0.040, -0.074 - 0.018 * l, z * 0.96]], [0.0135, 0.0132, 0.0125, 0.0108])); });
  fs.push(chain([[-0.006, -0.026, -0.034], [-0.022, -0.052, -0.047], [-0.038, -0.074, -0.036]], [0.0155, 0.0142, 0.0115]));
  return [meshSDF(clump(fs, 0.0075), { min: [-0.065, -0.135, -0.07], max: [0.04, 0.05, 0.055], cell: 0.0070 * K(q), ao: 0.014, aoMin: 0.45, color: (x, y, z) => mixc(T.skin, T.skinWarm, 0.5 * sstep(-0.085, -0.115, y) + 0.25 * sstep(0, -0.03, x)) })];
}
export function buildPillow(q) {
  const lo = q === 'low', lil = lin(0xcfc4ff), wh = lin(0xfdf6ff), f = (x, y, z) => { const u = Math.abs(x) / 0.29, v = Math.abs(z) / 0.18, th = 0.085 * Math.pow(Math.max(0, 1 - u ** 2.6), 0.55) * Math.pow(Math.max(0, 1 - v ** 2.6), 0.55), pin = 0.022 * u * u * v * v; const e = Math.max(u * (1 - pin) - 1, v - 1) * 0.18; return e > 0 ? e + 0.004 : (Math.abs(y) - th) * 0.55; };
  const parts = [meshSDF(f, { min: [-0.32, -0.12, -0.21], max: [0.32, 0.12, 0.21], cell: 0.0215 * K(q), ao: 0.03, aoMin: 0.75, color: (x) => (Math.sin(x * 62) > 0.35 ? lil : wh) })];
  return parts;
}
