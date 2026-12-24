// The prop geometries. Local frame: x = across the path, y = up, +z = towards the runner, z 0 = front face (s), -len = back face.
import * as THREE from 'three';
import { Mesher, mat, rbox, lathe, tube, ball, cut, plate, roundPoly, chip, flat, lin, mix, lerp, clamp, sstep, noise, rng } from './items_geo.js';

/** Rest sizes the course uses: [height or clearance, length] */
export const REST = { pillows: [0.42, 0.7], clock: [0.5, 0.6], books: [0.45, 0.8], hedge: [0.5, 0.7], stream: [0, 1.5], laundry: [1.18, 0.5], branch: [1.15, 0.7], banner: [1.15, 0.5], toast: [1.18, 0.9], sun: [1, 0.3] };
export const PAL = { coral: 0xff6b4a, red: 0xe8412f, orange: 0xff9636, gold: 0xffc53a, cream: 0xfff0d8, pink: 0xff7d92, teal: 0x2ec4e6, deep: 0x0a86ad, aqua: 0x9fe9f7, cobalt: 0x2f6fe0, white: 0xf6fbff, wood: 0xb9753f, wood2: 0x8a4f29, leaf: 0x3fae5a, leafD: 0x1f7a49 };
const L = Object.fromEntries(Object.entries(PAL).map(([k, v]) => [k, lin(v)]));
const TAU = Math.PI * 2;

/* ---------- pillow: 1.24 x 0.24 x 0.7, centred ---------- */
export const PILLOW = [1.24, 0.3, 0.7];
export function pillow() {
  const M = new Mesher(), [W, T, D] = PILLOW, tufts = [-0.46, 0, 0.46];
  const outline = (u, v) => [u * (W / 2) * (1 - 0.075 * (1 - v * v) * Math.abs(u) ** 3), v * (D / 2) * (1 - 0.13 * (1 - u ** 4) * Math.abs(v) ** 3)];
  const dimple = (u, v) => { let k = 0; for (const t of tufts) { const dx = (u - t) * W / 2, dz = v * D / 2, r2 = dx * dx + dz * dz, a = Math.atan2(dz, dx); k += Math.exp(-r2 / 0.0045) * 0.55 + Math.exp(-r2 / 0.02) * (0.24 + 0.06 * Math.cos(a * 6)); } return Math.min(0.8, k); };
  const H = (u, v) => (T / 2) * Math.pow(Math.max(0, (1 - Math.abs(u) ** 3.4) * (1 - Math.abs(v) ** 2.5)), 0.56) * (1 - dimple(u, v) * 0.7);
  const side = (nx, nz, s) => {
    const g = new THREE.PlaneGeometry(2, 2, nx, nz), P = g.attributes.position; // plane xy -> x,z
    for (let i = 0; i < P.count; i++) { let u = P.getX(i), v = P.getY(i); u = Math.sin((u * Math.PI) / 2) * 0.45 + u * 0.55; v = Math.sin((v * Math.PI) / 2) * 0.6 + v * 0.4; const o = outline(u, v); P.setXYZ(i, o[0], s * H(u, v), -s * o[1]); g.attributes.uv.setXY(i, u, v); }
    g.computeVertexNormals(); return g;
  };
  const paint = (p) => { const u = p.x / (W / 2), v = p.z / (D / 2), k = dimple(u, v), e = Math.max(Math.abs(u) ** 5, Math.abs(v) ** 4); const band = Math.abs(Math.abs(u) - 0.79) < 0.055 ? 1.28 : 1, s = (1.04 - 0.42 * k - 0.3 * e) * band; return [s, s * (1 - 0.12 * k), s * (1 - 0.1 * k)]; };
  M.add(side(16, 11, 1), null, paint); M.add(side(12, 6, -1), null, (p) => paint(p).map((c) => c * 0.86));
  const Tr = new Mesher(), loop = []; for (const [a, b, c, d] of [[-1, 1, 1, 1], [1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1]]) for (const k of [0.03, 0.25, 0.5, 0.75, 0.97]) { const o = outline(lerp(a, c, k), lerp(b, d, k)); loop.push([o[0], 0, o[1]]); }
  Tr.add(tube(loop, 0.02, 32, 4, true), null, lin(0xfff0d6, 1.12));
  for (const t of tufts) Tr.add(cut(ball(1), (x, y) => y > -0.3), mat(t * W / 2, H(t, 0) + 0.006, 0, 0, 0, 0, 0.04, 0.02, 0.04), lin(0xfff0d6, 1.12));
  return { body: M.build(), trim: Tr.build() };
}

/* ---------- alarm clock ---------- */
export const CLOCK = { half: [1.62, 0.25, 0.26], cy: 0.27, bellX: 1.28 };
export function clockBody() { // origin at the centre of the body, body centre is CLOCK.cy above the ground
  const M = new Mesher(), red = L.red, z = 0.235;
  M.add(rbox(2.36, 0.45, 0.47, 0.17, 3, 4, 1, 1), null, (p, n) => mix(mix(red, L.orange, sstep(-0.1, 0.24, p.y) * 0.45), [0.35, 0.03, 0.05], sstep(0.05, -0.24, p.y) * 0.55));
  // gold bands near the ends
  for (const s of [-1, 1]) M.add(plate(roundPoly([[-0.256, -0.24], [0.256, -0.24], [0.256, 0.24], [-0.256, 0.24]], 0.17, 6), 0.085, 0.016, 1, 60), mat(s * 0.95, 0, 0, 0, Math.PI / 2), lin(PAL.gold, 1.1));
  const stad = (w, h, n = 7) => { const r = h / 2, o = []; for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (Math.PI * i) / n; o.push([w / 2 - r + Math.cos(a) * r, Math.sin(a) * r]); } for (let i = 0; i <= n; i++) { const a = Math.PI / 2 + (Math.PI * i) / n; o.push([-w / 2 + r + Math.cos(a) * r, Math.sin(a) * r]); } return o; };
  M.add(plate(stad(1.72, 0.415), 0.07, 0.025), mat(0, 0, z), lin(PAL.gold, 1.05));
  M.add(plate(stad(1.6, 0.33), 0.07, 0.012, 1), mat(0, 0, z + 0.012), (p, n) => (n.z > 0.6 ? lin(PAL.cream, 1.18) : L.orange));
  const ink = lin(0x3b1f4d), zf = z + 0.05;
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, c = Math.cos(a), s = Math.sin(a), k = Math.min(0.66 / Math.max(1e-6, Math.abs(c)), 0.115 / Math.max(1e-6, Math.abs(s))), big = i % 3 === 0; const x = Math.abs(s) * 0.66 > Math.abs(c) * 0.115 && i % 6 ? c * 0.72 : c * k, y = i % 6 ? Math.sign(s) * 0.108 : 0; M.add(chip(big ? 0.05 : 0.035, big && i % 6 ? 0.075 : 0.05, 0.02), mat(x, y, zf), big ? L.red : ink); }
  M.add(chip(0.42, 0.05, 0.026), mat(0.17, 0.035, zf + 0.012, 0, 0, 0.2), ink); M.add(chip(0.26, 0.06, 0.026), mat(-0.1, 0.045, zf + 0.012, 0, 0, -0.42), ink);
  M.add(ball(1), mat(0, 0, zf + 0.02, 0, 0, 0, 0.042, 0.042, 0.024), L.gold);
  for (const sx of [-0.8, 0.8]) for (const sz of [-0.12, 0.12]) M.add(ball(1), mat(sx, -0.215, sz, 0, 0, 0, 0.09, 0.055, 0.075), lin(PAL.gold, 0.8));
  for (const s of [-1, 1]) { M.add(tube([[s * 1.1, 0, 0], [s * 1.3, 0, 0]], 0.06, 1, 8), null, lin(PAL.gold, 0.6)); M.add(tube([[s * 1.02, 0.12, 0.12], [s * 1.1, 0.2, 0.2], [s * 1.2, 0.15, 0.25]], 0.016, 6, 5), null, L.wood2); M.add(ball(1), mat(s * 1.22, 0.14, 0.255, 0, 0, 0, 0.045), ink); }
  for (const s of [-0.45, 0.45]) M.add(rbox(0.16, 0.06, 0.1, 0.028, 1), mat(s, 0, -0.25), L.gold); // winding keys at the back
  M.shade((x, y) => 1 - 0.3 * sstep(-0.02, -0.25, y)); return M.build();
}
export function clockBell() { // dome along +x, base at 0
  const M = new Mesher(), R = 0.232, pts = []; pts.push([0.001, 0.05], [R * 0.8, 0.04], [R * 0.93, 0], [R * 0.93, 0], [R + 0.012, 0.012], [R + 0.012, 0.04], [R * 0.96, 0.06]); for (let i = 1; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; pts.push([Math.cos(a) * R * 0.96 + 1e-4, 0.06 + Math.sin(a) * 0.24]); }
  M.add(lathe(pts, 16), mat(0, 0, 0, 0, 0, -Math.PI / 2), (p, n) => { const k = sstep(0, 0.28, p.x), band = Math.abs(p.x - 0.12) < 0.03 ? 0.85 : 1; return mix(lin(0xe88a1c), lin(0xffd45c, 1.1), k).map((c) => c * band); });
  M.add(ball(1), mat(0.315, 0, 0, 0, 0, 0, 0.045), L.red); return M.build();
}

/* ---------- books: unit cover 1 x 1 x 1 scaled per instance (spine towards +z) ---------- */
export const BOOK = [1.6, 0.15, 0.74];
export function bookCover() {
  const M = new Mesher(), [W, T, D] = BOOK, t = 0.026;
  const p = (q, n) => { const g = 0.92 + 0.1 * noise(q.x * 9, q.y * 9, q.z * 9); const e = Math.abs(q.x) > W / 2 - 0.05 ? 0.86 : 1; return [g * e, g * e, g * e]; };
  for (const s of [-1, 1]) M.add(rbox(W, t, D - 0.05, 0.011, 1), mat(0, s * (T / 2 - t / 2), -0.025), p);
  M.add(cut(rbox(W - 0.004, T, 0.13, 0.062, 2), (x, y, z) => z > -0.02), mat(0, 0, D / 2 - 0.065), (q) => p(q).map((c) => c * (1.0 + 0.1 * (q.y / T))));
  return M.build();
}
export function bookPages() {
  const M = new Mesher(), [W, T, D] = BOOK, t = 0.026, gold = lin(0xffc94a, 1.1);
  M.add(new THREE.BoxGeometry(W - 0.06, T - 2 * t + 0.004, D - 0.13, 1, 6, 1), mat(0, 0, -0.012), (q, n) => { const k = Math.abs(n.y) > 0.7 ? 1 : (Math.round((q.y / T) * 14) & 1 ? 0.84 : 1.04); return lin(0xfff0cf, k); });
  for (const x of [-0.66, -0.56, 0.56, 0.66]) M.add(plate(roundPoly([[-0.066, -T / 2 - 0.007], [0.07, -T / 2 - 0.007], [0.07, T / 2 + 0.007], [-0.066, T / 2 + 0.007]], [0, 0.07, 0.07, 0], 3), 0.034, 0.004, 1, 60), mat(x, 0, D / 2 - 0.065, 0, -Math.PI / 2), gold);
  // a small sunrise badge on the spine
  const o = []; for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, r = i & 1 ? 0.034 : 0.05; o.push([Math.cos(a) * r, Math.sin(a) * r]); } M.add(flat(o), mat(0, 0, D / 2 + 0.006), gold);
  for (const x of [-0.2, 0.2]) M.add(chip(0.2, 0.022, 0.012), mat(x, 0, D / 2 + 0.001), gold);
  // ribbon bookmark curling out of the side
  M.add(tube([[W / 2 - 0.1, 0, 0.1], [W / 2 + 0.03, 0.0, 0.12], [W / 2 + 0.12, -0.03, 0.17], [W / 2 + 0.16, -0.055, 0.24]], 0.02, 6, 3), mat(0, 0, 0, 0, 0, 0, 1, 0.45, 1), lin(0xff4f6d, 1.15));
  return M.build();
}

/* ---------- hedge ---------- */
export function hedge(quality) {
  const M = new Mesher(), W = 3.36, H = 0.46, D = 0.62, R = rng(5), hi = quality !== 'low';
  const lump = (x, y, z) => { let best = 0; const s = 5.2, X = Math.floor(x * s), Y = Math.floor(y * s), Z = Math.floor(z * s); let d1 = 9; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const a = X + i, b = Y + j, c = Z + k, rx = a + 0.5 + 0.4 * Math.sin(a * 12.9 + b * 78.2 + c * 37.7), ry = b + 0.5 + 0.4 * Math.sin(a * 39.3 + b * 11.1 + c * 83.1), rz = c + 0.5 + 0.4 * Math.sin(a * 73.1 + b * 52.2 + c * 9.7); d1 = Math.min(d1, Math.hypot(x * s - rx, y * s - ry, z * s - rz)); } best = 1 - clamp(d1 / 0.95); return best; };
  const g = rbox(W, H, D, 0.2, hi ? 3 : 2, hi ? 20 : 14, 2, 3), P = g.attributes.position, N = g.attributes.normal, lk = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = lump(x, y, z), a = (k - 0.4) * 0.09; lk.push(k); P.setXYZ(i, x + N.getX(i) * a * 0.5, y + N.getY(i) * a, z + N.getZ(i) * a); }
  { // smooth normals over the seams
    const map = new Map(), idx = g.index.array, key = (i) => `${Math.round(P.getX(i) * 1e3)},${Math.round(P.getY(i) * 1e3)},${Math.round(P.getZ(i) * 1e3)}`; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); for (let k = 0; k < idx.length; k += 3) { a.fromBufferAttribute(P, idx[k]); b.fromBufferAttribute(P, idx[k + 1]).sub(a); c.fromBufferAttribute(P, idx[k + 2]).sub(a); b.cross(c); for (let q = 0; q < 3; q++) { const y = key(idx[k + q]); if (!map.has(y)) map.set(y, new THREE.Vector3()); map.get(y).add(b); } }
    for (let i = 0; i < P.count; i++) { const n = map.get(key(i)).clone().normalize(); N.setXYZ(i, n.x, n.y, n.z); } }
  let vi = 0; M.add(g, mat(0, H / 2 + 0.02, -D / 2 - 0.035), (p) => { const k = lk[vi++], h = clamp(p.y / 0.5); return mix(mix(lin(0x0f5a3c), lin(0x2f9e4f), k), lin(0x9bdc57), sstep(0.35, 1, h) * k * 0.85).map((c) => c * (0.55 + 0.5 * h)); });
  const surf = (u, v) => { // u across, v 0 front-bottom .. 1 back-top
    const x = lerp(-W / 2 + 0.08, W / 2 - 0.08, u); let y, z, ny, nz; if (v < 0.5) { const a = v / 0.5; y = lerp(0.08, H - 0.05, a); z = -0.012 - 0.12 * a * a; ny = 0.3 + 0.7 * a * a; nz = 1 - 0.5 * a; } else { const a = (v - 0.5) / 0.5; y = H + 0.012; z = lerp(-0.16, -D + 0.12, a); ny = 1; nz = 0.35 - 0.6 * a; } return [x, y, z, ny, nz]; };
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), m = new THREE.Matrix4();
  const leaf = () => { const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.5, 0.18, 0.5, 0, 0.05, 1.15, -0.5, 0.18, 0.5, 0, 0, 0.55], 3)); g2.setIndex([0, 4, 1, 1, 4, 2, 0, 3, 4, 3, 2, 4]); g2.computeVertexNormals(); return g2; }, lf = leaf();
  const place = (s, roll, sc) => { q.setFromUnitVectors(up, new THREE.Vector3(0, s[3], s[4]).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(up, roll)); return m.compose(new THREE.Vector3(s[0], s[1], s[2]), q, new THREE.Vector3(sc, sc, sc)); };
  for (let i = 0; i < (hi ? 90 : 40); i++) { const s = surf(R(), R()), c = mix(lin(0x3fb653), lin(0xb7e45f), R()); M.add(lf, place(s, R() * TAU, 0.055 + R() * 0.05), c.map((t) => t * (0.7 + s[1] * 0.7))); }
  const petal = new THREE.BufferGeometry(); { const p = [0, 0.1, 0], idx = []; for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU, b = 0.36; const base = p.length / 3; for (const [da, r, y] of [[-b, 0.72, 0.14], [-0.3 * b, 1, 0.02], [0.3 * b, 1, 0.02], [b, 0.72, 0.14]]) p.push(Math.cos(a + da * 1.5) * r, y, Math.sin(a + da * 1.5) * r); idx.push(0, base + 1, base, 0, base + 2, base + 1, 0, base + 3, base + 2); } petal.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); petal.setIndex(idx); petal.computeVertexNormals(); }
  const fl = [lin(PAL.coral, 1.25), lin(0xff4b3a, 1.2), lin(0xff8a3c, 1.25), lin(0xfff2e2, 1.15), lin(PAL.pink, 1.2)], core = ball(0);
  for (let i = 0; i < (hi ? 34 : 20); i++) { const s = surf((i + 0.2 + R() * 0.6) / (hi ? 34 : 20), [0.18, 0.42, 0.62, 0.3, 0.52, 0.85][i % 6] + R() * 0.08), c = fl[(i * 7 + (R() * 2 | 0)) % 5], sz = 0.082 + R() * 0.036; s[1] += 0.012; s[2] += s[4] * 0.015; const W2 = place(s, R() * TAU, sz).clone(); M.add(petal, W2, (p, n, l) => c.map((t) => t * (l.x * l.x + l.z * l.z < 0.1 ? 0.7 : 1))); M.add(core, W2.clone().multiply(mat(0, 0.12, 0, 0, 0, 0, 0.3, 0.2, 0.3)), lin(PAL.gold, 1.2)); }
  return M.fitTop(REST.hedge[0]).build();
}

/* ---------- stream banks, reeds, lilies; origin at the near bank centre line, z -len..0 with len 1.5 ---------- */
export const STREAM_HALF = 3.5;
export const streamNarrow = (x) => { const a = clamp((Math.abs(x) - 2.35) / (STREAM_HALF - 2.35)); return Math.sqrt(Math.max(0, 1 - a * a * a)); };
export function streamBanks(quality) {
  const M = new Mesher(), R = rng(11), len = REST.stream[1], hi = quality !== 'low';
  const half = cut(ball(hi ? 2 : 1), (x, y) => y > -0.2), halfL = cut(ball(1), (x, y) => y > -0.45), tones = [0xfff0d8, 0xf6cfa6, 0xe9a987, 0xe6dcd6, 0xffe9c8, 0xf2b79a];
  const stone = (x, z, r, h, yaw) => { const c = lin(tones[(R() * 6) | 0]), k = 0.85 + R() * 0.2; M.add(z > -0.2 && Math.abs(x) < 2.6 ? half : halfL, mat(x, 0.0, z, 0, yaw, (R() - 0.5) * 0.12, r * (0.95 + R() * 0.35), h, r * (0.75 + R() * 0.25)), (p) => c.map((t, i) => t * lerp([0.42, 0.45, 0.55][i], 1, sstep(0.0, h * 0.75, p.y)) * k)); };
  const n = 12; for (let s = 0; s < 2; s++) for (let i = 0; i < n; i++) { const x = lerp(-3.2, 3.2, (i + 0.5 + (R() - 0.5) * 0.3) / n), w = streamNarrow(x) * len / 2, r = 0.2 + R() * 0.075, z = -len / 2 + (s ? -1 : 1) * (w + r * 0.45); stone(x, z, r, (Math.abs(x) < 1.8 ? 0.075 : 0.13) + R() * 0.03, R() * 3); }
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) stone(s * (3.42 + R() * 0.2), -len / 2 + (i - 2) * 0.26, 0.2 + R() * 0.12, 0.2 + R() * 0.12, R() * 3);
  // reeds and cattails
  const blade = (x, z, h, a, bend, c) => { const g = new THREE.PlaneGeometry(1, 1, 1, 4), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const t = P.getY(i) + 0.5, u = P.getX(i), w = 0.05 * (1 - t ** 2.4) + 0.002; P.setXYZ(i, u * w * 2, t * h * (1 - bend * 0.25 * t), bend * h * t * t * 0.6 ); } g.computeVertexNormals(); M.add(g, mat(x, 0, z, 0, a, 0), (p) => mix(lin(0x1c7a52), lin(c), clamp(p.y / h))); };
  for (const s of [-1, 1]) for (let i = 0; i < (hi ? 13 : 8); i++) { const x = s * (2.55 + R() * 0.95), z = -len / 2 + (R() < 0.6 ? -1 : 0.7) * len * (0.3 + R() * 0.2); blade(x, z, 0.5 + R() * 0.55, R() * TAU, 0.2 + R() * 0.8, R() < 0.5 ? 0x9bdc57 : 0x56c46a); if (i % 5 === 0) { const h = 0.85 + R() * 0.3; M.add(tube([[x, 0, z], [x + 0.03, h * 0.6, z], [x + 0.06, h, z]], 0.011, 4, 4), null, lin(0x4f9a4a)); M.add(tube([[x + 0.05, h - 0.18, z], [x + 0.06, h, z]], 0.035, 3, 7), null, lin(0x8a4a25)); } }
  // lily pads with coral flowers
  for (const [x, z, r, f] of [[-2.05, -0.5, 0.2, 1], [2.15, -0.95, 0.22, 1], [-1.62, -1.1, 0.13, 0], [1.75, -0.4, 0.14, 0], [2.5, -0.5, 0.15, 0], [-2.55, -0.95, 0.16, 0]]) {
    const o = [[0, 0]]; for (let i = 0; i <= 10; i++) { const a = 0.25 + (i / 10) * (TAU - 0.5); o.push([Math.cos(a) * r, Math.sin(a) * r]); } M.add(flat(o), mat(x, 0.052, z, -Math.PI / 2, R() * 6), (p) => mix(lin(0x2f9e5a), lin(0x8fdc62), clamp(Math.hypot(p.x - x, p.z - z) / r)));
    if (f) for (let ring = 0; ring < 2; ring++) for (let k = 0; k < 6; k++) { const a = (k + ring * 0.5) / 6 * TAU, t = ring ? 0.75 : 1; M.add(ball(0), new THREE.Matrix4().multiplyMatrices(mat(x, 0.075, z, 0, a), mat(0, 0.03 + ring * 0.03, 0.055 * t, -0.75 - ring * 0.35, 0, 0, 0.032, 0.012, 0.075 * t)), ring ? lin(0xffd9c4, 1.1) : lin(PAL.coral, 1.2)); }
  }
  return M.build();
}

/* ---------- striped marker posts ---------- */
const ballOn = (M, x, y, r, c, d = 2) => M.add(ball(d), mat(x, y, 0, 0, 0, 0, r), (p, n) => c.map((t) => t * (0.85 + 0.3 * clamp(n.y * 0.5 + 0.5))));
/** short coral skittle that flanks everything you jump over */
export function bollard() {
  const M = new Mesher(), col = (p) => (Math.sin((p.y - 0.05) * 38) > 0 ? lin(PAL.coral, 1.25) : lin(PAL.cream, 1.1));
  const pts = [[0.001, 0], [0.13, 0], [0.13, 0], [0.145, 0.03], [0.13, 0.07], [0.095, 0.09]]; for (let i = 0; i <= 10; i++) { const y = 0.09 + i * 0.0355; pts.push([0.092 - 0.02 * Math.sin((i / 10) * Math.PI) , y]); }
  // crisp stripes: duplicate rings at each colour change
  const body = []; const cuts = [0.09, 0.18, 0.27, 0.36, 0.45]; for (let k = 0; k < 4; k++) for (let j = 0; j <= 2; j++) { const y = lerp(cuts[k], cuts[k + 1], j / 2), t = (y - 0.09) / 0.36; body.push([0.094 - 0.026 * Math.sin(t * Math.PI), y, k]); }
  M.add(lathe([pts[1], pts[3], pts[4], pts[5]], 10), null, lin(PAL.red)); for (let k = 0; k < 4; k++) M.add(lathe(body.filter((b) => b[2] === k).map((b) => [b[0], b[1]]), 10), null, k & 1 ? lin(PAL.cream, 1.1) : lin(PAL.coral, 1.2));
  void col; ballOn(M, 0, 0.545, 0.115, lin(0xff5a36, 1.5)); return M.build();
}
function stripedPole(M, x, h, r, { a = lin(PAL.teal, 1.15), b = lin(PAL.white, 1.05), pitch = 0.24, base = true, seg = 12 } = {}) { // barber-pole stripes with real edges
  const n = Math.round(h / pitch); for (let k = 0; k < n; k++) { const y0 = (k / n) * h, y1 = ((k + 1) / n) * h; const g = lathe([[r, y0], [r * 1.0, (y0 + y1) / 2], [r, y1]], seg), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const ang = Math.atan2(P.getZ(i), P.getX(i)); void ang; } M.add(g, mat(x, 0, 0), k & 1 ? b : a); }
  if (base) { M.add(lathe([[0.001, 0.13], [r * 1.5, 0.125], [r * 2.5, 0.08], [r * 3, 0]].reverse(), seg), mat(x, 0, 0), (p) => mix(lin(0x7a5238), lin(0xe0b487), clamp(p.y / 0.13))); }
}
const finial = (M, x, y, r = 0.13) => { M.add(lathe([[0.06, -0.12], [0.11, -0.1], [0.12, -0.07], [0.07, -0.04]], 12), mat(x, y - r * 0.6, 0), lin(PAL.gold, 1.05)); ballOn(M, x, y, r, lin(0x18b4e8, 1.45)); };

/* ---------- laundry frame: two T posts, sagging rope, pegs. Rope height function shared with the cloth ---------- */
export const ROPE = { half: 2.12, y: 2.28, sag: 0.075 };
export const ropeY = (x) => ROPE.y - ROPE.sag * (1 - (x / ROPE.half) ** 2);
export function laundryFrame(pegs) {
  const M = new Mesher(); for (const s of [-1, 1]) { const x = s * (ROPE.half + 0.07);
    M.add(lathe([[0.085, 0], [0.078, 1.2], [0.07, 2.36]], 12), mat(x, 0, 0), (p) => mix(lin(0x8a4f2b), lin(0xd99a5c), clamp(p.y / 2)).map((c) => c * (0.86 + 0.22 * noise(p.x * 40, p.y * 3, p.z * 40))));
    for (const y of [0.55, 0.95, 1.35, 1.75]) M.add(lathe([[0.084, -0.09], [0.094, -0.08], [0.094, 0.08], [0.084, 0.09]], 12), mat(x, y, 0), y === 0.95 || y === 1.75 ? lin(PAL.white, 1.05) : lin(PAL.teal, 1.15));
    M.add(rbox(0.13, 0.11, 0.56, 0.045, 2), mat(x, 2.29, 0), lin(0xc98550)); M.add(tube([[x, 1.95, 0], [x, 2.24, 0.22]], 0.03, 2, 6), null, lin(0xa9683a)); M.add(tube([[x, 1.95, 0], [x, 2.24, -0.22]], 0.03, 2, 6), null, lin(0xa9683a));
    finial(M, x, 2.5, 0.12);
    M.add(lathe([[0.001, 0.13], [0.13, 0.12], [0.22, 0.07], [0.26, 0]].reverse(), 12), mat(x, 0, 0), (p) => mix(lin(0x2f8f4d), lin(0x9bdc57), clamp(p.y / 0.13)));
  }
  const pts = []; for (let i = 0; i <= 12; i++) { const x = lerp(-ROPE.half, ROPE.half, i / 12); pts.push([x, ropeY(x), 0]); } M.add(tube(pts, 0.017, 16, 4), null, lin(0xfff4dc, 1.1));
  const pc = [lin(PAL.gold, 1.15), lin(PAL.coral, 1.1), lin(PAL.gold, 1.15)]; pegs.forEach((x, i) => { const y = ropeY(x); M.add(chip(0.035, 0.13, 0.05), mat(x, y - 0.012, 0, 0, 0, (i % 3 - 1) * 0.12), pc[i % 3]); });
  return M.build();
}

/* ---------- banner frame: striped poles, bar, pennants ---------- */
export const BAR_Y = 2.2;
export function bannerFrame() {
  const M = new Mesher(); for (const s of [-1, 1]) { stripedPole(M, s * 2.12, 2.42, 0.075); finial(M, s * 2.12, 2.55, 0.135); }
  M.add(tube([[-2.1, BAR_Y, 0], [2.1, BAR_Y, 0]], 0.036, 4, 8), null, lin(PAL.gold, 1.1)); for (let i = 0; i < 9; i++) M.add(lathe([[0.05, -0.03], [0.058, 0], [0.05, 0.03]], 8), mat(lerp(-1.84, 1.84, i / 8), BAR_Y - 0.0, 0, 0, 0, Math.PI / 2), lin(PAL.white, 1.05));
  // small pennant string above the bar
  const cols = [lin(PAL.teal, 1.2), lin(PAL.white, 1.05), lin(PAL.cobalt, 1.2), lin(PAL.gold, 1.15)], sag = (x) => 2.52 - 0.17 * (1 - (x / 2.1) ** 2), pts = []; for (let i = 0; i <= 8; i++) { const x = lerp(-2.08, 2.08, i / 8); pts.push([x, sag(x), 0]); } M.add(tube(pts, 0.012, 16, 4), null, L.cream);
  const tri = plate(roundPoly([[-0.13, 0], [0, -0.24], [0.13, 0]], 0.04, 1), 0.022, 0.004, 1); for (let i = 0; i < 12; i++) { const x = lerp(-1.9, 1.9, i / 11); M.add(tri, mat(x, sag(x), 0, (i & 1 ? 0.25 : -0.2), 0.1, 0), cols[i % 4]); }
  return M.build();
}

/* ---------- blossom branch ---------- */
export const BRANCH = [[-2.42, 0, 0.0], [-2.5, 0.7, 0.04], [-2.36, 1.35, 0.02], [-1.9, 1.83, -0.03], [-1.0, 1.98, 0.03], [0, 1.97, -0.03], [1.0, 1.95, 0.04], [1.8, 1.86, 0], [2.3, 1.78, -0.03], [2.62, 1.9, 0.02]];
const branchCurve = new THREE.CatmullRomCurve3(BRANCH.map((p) => new THREE.Vector3(...p)));
export function branchWood() {
  const M = new Mesher(), bark = (p) => { const k = noise(p.x * 9, p.y * 4, p.z * 14), moss = sstep(0.55, 0.9, noise(p.x * 3 + 7, p.y * 3, p.z * 3)) * sstep(1.4, 0, p.y); return mix(mix(lin(0x5b3327), lin(0xb0764c), k), lin(0x62b355), moss * 0.7); };
  M.add(tube(BRANCH, (t) => lerp(0.2, 0.055, Math.pow(t, 0.62)) * (1 + 0.09 * Math.sin(t * 60)), 32, 9), null, bark);
  for (const [a, r] of [[0.4, 0.2], [2.3, 0.18], [4.2, 0.2], [5.3, 0.15]]) M.add(tube([[-2.42, 0.22, 0], [-2.42 + Math.cos(a) * 0.24, 0.08, Math.sin(a) * 0.24], [-2.42 + Math.cos(a) * 0.45, -0.02, Math.sin(a) * 0.45]], (t) => lerp(0.11, 0.03, t) * (r / 0.18), 4, 6), null, bark);
  for (const [t, dx, dy, dz] of [[0.46, 0.3, 0.46, 0.12], [0.74, 0.36, 0.42, 0.1]]) { const p = branchCurve.getPointAt(t); M.add(tube([[p.x, p.y, p.z], [p.x + dx * 0.5, p.y + dy * 0.62, p.z + dz * 0.4], [p.x + dx, p.y + dy, p.z + dz]], (k) => lerp(0.045, 0.014, k), 6, 6), null, bark); }
  const R0 = rng(8), puffF = blossomFlower(), up0 = new THREE.Vector3(0, 1, 0), q0 = new THREE.Quaternion(); [[0.33, 0.27, 0.0, 0.12], [0.43, 0.3, 0.1, 0.17], [0.53, 0.25, -0.08, 0.12], [0.62, 0.31, 0.06, 0.18], [0.72, 0.26, -0.05, 0.13], [0.8, 0.29, 0.07, 0.15], [0.89, 0.22, 0, 0.1]].forEach(([t, r, z, dy], k) => {
    const p = branchCurve.getPointAt(t), y = p.y + dy; M.add(cut(ball(2, (a, b, c) => 1 + 0.12 * Math.sin(a * 9 + k) * Math.sin(b * 8) * Math.sin(c * 9)), (a, b) => b > -0.6), mat(p.x, y, p.z + z, 0, k, 0, r * 1.25, r * 0.82, r), (v) => mix(k & 1 ? lin(0x2b8fd8) : lin(0x1f8f7d), k & 1 ? lin(0x8fdcff) : lin(0x6fdc9a), clamp((v.y - y) / r * 0.6 + 0.4)));
    for (let i = 0; i < 7; i++) { const a = i * 2.2 + k, e = 0.1 + 0.8 * R0(), n = new THREE.Vector3(Math.cos(a) * Math.sqrt(1 - e * e), e, Math.sin(a) * Math.sqrt(1 - e * e)); q0.setFromUnitVectors(up0, n); const s = 0.1 + R0() * 0.035; M.add(puffF, new THREE.Matrix4().compose(new THREE.Vector3(p.x + n.x * r * 1.26, y + n.y * r * 0.84, p.z + z + n.z * r * 1.02), q0, new THREE.Vector3(s, s, s)), flowerPaint([lin(0xffffff, 1.1), lin(0xc4ecff, 1.12), lin(0xffd3e6, 1.08)][i % 3])); } });
  // the forked prop on the far side: striped like every duck marker
  stripedPole(M, 2.14, 1.56, 0.07); M.add(tube([[2.14, 1.52, 0], [2.02, 1.72, 0], [1.98, 1.9, 0]], 0.045, 4, 7), null, lin(PAL.teal, 1.1)); M.add(tube([[2.14, 1.52, 0], [2.26, 1.72, 0], [2.3, 1.88, 0]], 0.045, 4, 7), null, lin(PAL.teal, 1.1));
  return M.build();
}
function blossomFlower() { const p = [0, 0.12, 0], idx = []; for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU, base = p.length / 3; for (const [da, r, y] of [[-0.55, 0.7, 0.2], [-0.2, 1, 0.12], [0.2, 1, 0.12], [0.55, 0.7, 0.2]]) p.push(Math.cos(a + da) * r, y, Math.sin(a + da) * r); idx.push(0, base + 1, base, 0, base + 2, base + 1, 0, base + 3, base + 2); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; }
const flowerPaint = (c) => (p, n, l) => (l.x * l.x + l.z * l.z < 0.05 ? lin(0xffd04a, 1.1) : c);
/** a hanging bunch, origin at its stem, reaching down to y = -BUNCH */
export const BUNCH = 0.72;
export function blossomBunch(quality) {
  const M = new Mesher(), R = rng(21), hi = quality !== 'low', prof = (t) => 0.235 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.84)), 0.6) * (1 - 0.35 * t) + 0.015;
  const pts = []; for (let i = 0; i <= 7; i++) { const t = i / 7; pts.push([i === 7 ? 0.001 : prof(t), -0.06 - t * (BUNCH - 0.075)]); } const g = lathe(pts.reverse(), hi ? 10 : 8), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const k = 1 + 0.22 * Math.sin(P.getX(i) * 31 + P.getY(i) * 22) * Math.sin(P.getZ(i) * 29 - P.getY(i) * 19); P.setX(i, P.getX(i) * k); P.setZ(i, P.getZ(i) * k); } g.computeVertexNormals();
  M.add(g, null, (p) => mix(lin(0xa4dcff, 1.05), lin(0x4b95ec, 1.08), clamp(-p.y / BUNCH)).map((c) => c * (0.8 + 0.25 * noise(p.x * 20, p.y * 20, p.z * 20))));
  M.add(tube([[0, 0.03, 0], [0, -0.1, 0]], 0.022, 1, 4), null, lin(0x4b8f4a));
  const f = blossomFlower(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), cols = [lin(0xffffff, 1.45), lin(0xc4ecff, 1.4), lin(0x7fd2ff, 1.3), lin(0xe2f6ff, 1.4), lin(0xa9c8ff, 1.3)], n = hi ? 15 : 9;
  for (let i = 0; i < n; i++) { const t = 0.04 + 0.9 * (i / n), a = i * 2.39996, r = prof(t) * 0.99, y = -0.06 - t * (BUNCH - 0.12); const nrm = new THREE.Vector3(Math.cos(a), -0.05 + 0.5 * (0.35 - t), Math.sin(a)).normalize(); q.setFromUnitVectors(up, nrm).multiply(new THREE.Quaternion().setFromAxisAngle(up, R() * 6)); const s = lerp(0.14, 0.09, t) * (0.9 + R() * 0.25); M.add(f, new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), q, new THREE.Vector3(s, s, s)), flowerPaint(cols[i % 5])); }
  for (let i = 0; i < 3; i++) { const g2 = new THREE.PlaneGeometry(1, 1, 2, 3), Q = g2.attributes.position; for (let k = 0; k < Q.count; k++) { const t = Q.getY(k) + 0.5, u = Q.getX(k); Q.setXYZ(k, u * 0.16 * Math.sin(Math.PI * (0.12 + 0.86 * t)), 0.05 * Math.sin(t * 2.6) - 0.05 * t + Math.abs(u) * 0.04, t * 0.32); } g2.computeVertexNormals(); M.add(g2, mat(0, 0, 0, 0, (i / 3) * TAU + 0.5, 0), (p) => mix(lin(0x18877a), lin(0x7fdc8f), clamp(Math.hypot(p.x, p.z) / 0.3))); }
  // land exactly on BUNCH
  const b = M.bounds().min.y; for (let i = 1; i < M.p.length; i += 3) if (M.p[i] < 0) M.p[i] *= BUNCH / -b; return M.build();
}
/** where the bunches hang: [x, y of stem, z, scaleY so that the tip is at the clearance] */
export const BUNCHES = (() => { const a = [], n = 11; for (let i = 0; i < n; i++) { const x = lerp(-1.86, 1.72, i / (n - 1)); let best = null; for (let t = 0.3; t < 0.98; t += 0.004) { const p = branchCurve.getPointAt(t); if (!best || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p; } const z = best.z + (i & 1 ? 0.14 : -0.12); a.push([x, best.y - 0.03, z, (best.y - 0.03 - REST.branch[0]) / BUNCH * (i % 3 === 1 ? 0.93 : 1)]); } return a; })();

/* ---------- toast bridge ---------- */
export const TOAST = { half: [2.3, 0.17, 0.44] };
export function toast() { // origin at the slice centre
  const M = new Mesher(), W = 4.6, T = 0.34, D = 0.88, R = rng(9);
  const g = rbox(W, T, D, 0.09, 2, 18, 2, 4), P = g.attributes.position, zOut = (x, s) => { const u = x / (W / 2); return s > 0 ? 1 - 0.05 * u * u : 1 - 0.16 * Math.exp(-((u) ** 2) / 0.02) - 0.12 * u ** 6; };
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), z = P.getZ(i), y = P.getY(i), side = 1 - Math.pow(Math.abs(y) / (T / 2), 4); P.setZ(i, z * zOut(x, Math.sign(z)) + Math.sign(z) * 0.012 * side); P.setY(i, y + (Math.abs(y) > T / 2 - 0.02 && y > 0 ? (noise(x * 7, 1, z * 7) - 0.6) * 0.02 : 0)); }
  M.add(g, null, (p) => { const e = Math.max(Math.abs(p.x) / (W / 2), Math.abs(p.z) / (D / 2)), top = sstep(T / 2 - 0.055, T / 2 - 0.005, Math.abs(p.y)); const crumb = mix(lin(0xffdf9a, 1.05), lin(0xf0ad55), noise(p.x * 6, 2, p.z * 6)); const face = mix(crumb, lin(0xc9732a), sstep(0.72, 0.97, e)); const rim = sstep(0.62, 0.9, Math.abs(p.y) / (T / 2)), end = sstep(0.93, 0.98, Math.abs(p.x) / (W / 2)); const side = mix(lin(0xffdc9a, 1.16), lin(0xc06a24), Math.max(rim * 0.95, end)); return mix(side, face, top); });
  for (let i = 0; i < 26; i++) { const a = 0.018 + R() * 0.02; M.add(cut(ball(0), (x, y, z) => z > -0.1), mat(lerp(-2.1, 2.1, (i + R()) / 26), (R() - 0.5) * 0.17, D / 2 + 0.0, 0, 0, R() * 3, a * 1.5, a, 0.007), lin(0xd98f3c)); }
  // blueberry jam, spread wide and dripping over the front
  const jam = (p) => mix(lin(0x3a35c8, 1.15), lin(0x6a5cff, 1.2), clamp((p.y - 0.14) * 8)); const jg = cut(ball(3), (x, y) => y > -0.05), J = jg.attributes.position; for (let i = 0; i < J.count; i++) { const a = Math.atan2(J.getZ(i), J.getX(i)), k = 1 + 0.07 * Math.sin(a * 7) + 0.05 * Math.sin(a * 11 + 1), y = Math.max(0, J.getY(i)); J.setXYZ(i, J.getX(i) * k * 1.72, Math.pow(y, 0.45) * 0.055 + 0.004 * Math.sin(J.getX(i) * 20), J.getZ(i) * k * 0.37); } jg.computeVertexNormals(); M.add(jg, mat(0, T / 2 - 0.012, 0.03), jam);
  for (const [x, l, r] of [[-1.35, 0.2, 0.075], [-0.98, 0.24, 0.09], [-0.5, 0.16, 0.07], [-0.1, 0.26, 0.085], [0.42, 0.24, 0.1], [0.86, 0.18, 0.07], [1.3, 0.24, 0.085]]) M.add(tube([[x, T / 2 + 0.012, 0.28], [x, T / 2 + 0.018, 0.4], [x, T / 2 - 0.05, 0.462], [x, T / 2 - l, 0.468]], (t) => r * (0.72 + 0.28 * Math.sin(t * 2.6)), 7, 6), mat(0, 0, 0, 0, 0, 0, 1, 1, 1), jam);
  // butter
  M.add(rbox(0.56, 0.15, 0.4, 0.05, 1), mat(0.1, T / 2 + 0.1, -0.02, 0.05, 0.35, -0.03), (p) => mix(lin(0xffcf3a), lin(0xfff3a0, 1.12), clamp((p.y - T / 2) / 0.17))); { const m = cut(ball(2), (x, y) => y > -0.1); M.add(m, mat(0.1, T / 2 + 0.03, 0, 0, 0.3, 0, 0.46, 0.035, 0.33), lin(0xffe36a, 1.08)); }
  const berry = (x, z, r) => { M.add(ball(2), mat(x, T / 2 + 0.04 + r * 0.8, z, 0, 0, 0, r, r * 0.92, r), (p, n) => mix(lin(0x243a9e), lin(0x8fa8ff, 1.05), clamp(n.y * 0.6 + 0.35))); const o = []; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, q = i & 1 ? 0.2 : 0.42; o.push([Math.cos(a) * r * q, Math.sin(a) * r * q]); } M.add(flat(o), mat(x, T / 2 + 0.046 + r * 1.72, z, -Math.PI / 2), lin(0x182868)); };
  berry(-0.85, -0.05, 0.13); berry(-0.62, 0.12, 0.115); berry(-0.66, -0.17, 0.105); berry(0.98, 0.06, 0.13); berry(1.2, -0.12, 0.12); berry(-1.5, -0.1, 0.1);
  return M.build();
}
export const JAR_X = 2.14;
export function jar() { // one jam jar, lid top at the clearance
  const M = new Mesher(), H = REST.toast[0], hy = H - 0.2; const wall = [[0.001, 0], [0.27, 0], [0.335, 0.03], [0.355, 0.09], [0.355, hy - 0.2], [0.335, hy - 0.1], [0.27, hy - 0.03], [0.26, hy + 0.02]];
  M.add(lathe(wall, 18), null, (p, n) => { const jamTop = hy - 0.24, k = sstep(jamTop + 0.02, jamTop - 0.02, p.y); const glint = sstep(0.75, 0.95, Math.sin(Math.atan2(p.z, p.x) * 1 + 0.3)) * 0.0; return mix(lin(0xbdf2fb, 1.05), mix(lin(0x2a2fae), lin(0x5b57ee), clamp(p.y / jamTop)), k).map((c) => c + glint); });
  // gingham lid: each check is its own patch so that the edges stay crisp
  const R1 = 0.31, seg = 20, y0 = hy, y1 = H; const A = lin(PAL.teal, 1.15), B = lin(PAL.white, 1.08), AB = mix(A, B, 0.5); for (let r = 0; r < 3; r++) for (let j = 0; j < seg; j++) { const a0 = (j / seg) * TAU, a1 = ((j + 1) / seg) * TAU, c = (r & 1) + (j & 1), ya = lerp(y0, y1 - 0.03, r / 3), yb = lerp(y0, y1 - 0.03, (r + 1) / 3), fl = (y) => R1 + 0.035 * (1 - (y - y0) / (y1 - y0)); const g = new THREE.BufferGeometry(), p = [], n = []; for (const [a, y] of [[a0, ya], [a1, ya], [a0, yb], [a1, yb]]) { p.push(Math.cos(a) * fl(y), y, Math.sin(a) * fl(y)); n.push(Math.cos(a), 0.1, Math.sin(a)); } g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex([0, 2, 1, 1, 2, 3]); M.add(g, null, c === 0 ? A : c === 1 ? AB : B); }
  M.add(lathe([[R1, y1 - 0.03], [R1 - 0.008, y1 - 0.008], [R1 - 0.03, y1], [0.001, y1]], seg), null, lin(PAL.teal, 1.2)); M.add(tube(Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * TAU) * 0.3, hy + 0.0, Math.sin((i / 12) * TAU) * 0.3]), 0.022, 18, 4, true), null, lin(PAL.gold, 1.1));
  // label, curved round the front
  const g = new THREE.PlaneGeometry(1, 1, 8, 1), P = g.attributes.position, N = g.attributes.normal; for (let i = 0; i < P.count; i++) { const a = P.getX(i) * 1.35, y = 0.42 + P.getY(i) * 0.36; P.setXYZ(i, Math.sin(a) * 0.361, y, Math.cos(a) * 0.361); N.setXYZ(i, Math.sin(a), 0, Math.cos(a)); } M.add(g, null, lin(0xfff6e2, 1.08));
  const o = []; for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU, r = i & 1 ? 0.075 : 0.115; o.push([Math.cos(a) * r, Math.sin(a) * r]); } M.add(flat(o), mat(0, 0.42, 0.372), lin(PAL.teal, 1.15));
  M.shade((x, y) => 0.7 + 0.3 * sstep(0, 0.25, y)); return M.build();
}

/* ---------- sun coin, radius 0.3, facing +z ---------- */
export function sunCoin() {
  const M = new Mesher(), raw = [], rad = [], n = 8; for (let i = 0; i < n; i++) { const a = (i / n) * TAU + Math.PI / 2, w = Math.PI / n; raw.push([Math.cos(a - w) * 0.172, Math.sin(a - w) * 0.172], [Math.cos(a - w * 0.42) * 0.3, Math.sin(a - w * 0.42) * 0.3], [Math.cos(a + w * 0.42) * 0.3, Math.sin(a + w * 0.42) * 0.3]); rad.push(0, 0.06, 0.06); }
  const o = roundPoly(raw, rad, 1);
  M.add(plate(o, 0.075, 0.024, 1, 75), null, (p) => mix(lin(0xffc21f, 1.25), lin(0xff8a1c, 1.3), sstep(0.17, 0.3, Math.hypot(p.x, p.y))));
  for (const s of [1, -1]) M.add(lathe([[0.176, 0.034], [0.158, 0.064], [0.138, 0.054], [0.085, 0.082], [0.001, 0.094]], 12), mat(0, 0, 0, s * Math.PI / 2), (p) => { const r = Math.hypot(p.x, p.y); return r > 0.148 ? lin(0xffa51f, 1.3) : mix(lin(0xfff2a0, 1.35), lin(0xffd23f, 1.35), r / 0.14); });
  return M.build();
}

/* ---------- path chevron, tip towards -z (forward) ---------- */
export function chevron() {
  const w = 1.25, a = 0.72, t = 0.46, o = roundPoly([[-w, 0], [0, a], [w, 0], [w, -t], [0, a - t], [-w, -t]], [0.12, 0.1, 0.12, 0.12, 0.06, 0.12], 2);
  const M = new Mesher(), big = roundPoly([[-w - 0.09, 0.02], [0, a + 0.1], [w + 0.09, 0.02], [w + 0.09, -t - 0.09], [0, a - t - 0.085], [-w - 0.09, -t - 0.09]], [0.18, 0.12, 0.18, 0.16, 0.06, 0.16], 2); M.add(flat(big), mat(0, 0.012, 0, -Math.PI / 2), [1.55, 2.6, 3.2]); M.add(flat(o), mat(0, 0.03, 0, -Math.PI / 2), [1, 1, 1]); return M.build();
}

/* ---------- floating arrow: up = jump (coral), down = squat (teal). About 1.1 m tall, centred ---------- */
export function arrow(up) {
  const M = new Mesher(), k = up ? 1 : -1, sh = (g) => { const p = [[0, 0.56], [0.52, 0.04], [0.22, 0.04], [0.22, -0.5], [-0.22, -0.5], [-0.22, 0.04], [-0.52, 0.04]].map(([x, y]) => [x, y * k]), c = g; const cx = p.map(([x, y]) => [x * (1 + c * 0.24), y * (1 + c * 0.2) - c * 0.03 * k]); return roundPoly(k > 0 ? cx.reverse() : cx, [0.1, 0.1, 0, 0.08, 0.08, 0, 0.1], 2); };
  const A = up ? lin(0xff4a1f, 1.12) : lin(0x05a6ee, 1.05), B = up ? lin(0xff9a3c, 1.1) : lin(0x4fe0ff, 1.05), rim = up ? lin(0xfff3df, 1.05) : lin(0xf4fdff, 1.05);
  M.add(plate(sh(1), 0.12, 0.03, 1, 50), null, (p, n) => (Math.abs(n.z) > 0.7 ? rim : rim.map((c, i) => c * (up ? [0.95, 0.7, 0.55] : [0.6, 0.85, 0.95])[i])));
  M.add(plate(sh(0), 0.2, 0.03, 1, 50), null, (p, n) => mix(A, B, clamp(0.5 + p.y * k * 0.9)).map((c) => c * (0.82 + 0.18 * Math.abs(n.z))));
  return M.build();
}
