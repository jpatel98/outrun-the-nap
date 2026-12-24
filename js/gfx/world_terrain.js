// The lie of the land: biome weights, ground height and colour, and the chunk mesh (ground + water + paved path + kerb in one draw).
import * as THREE from 'three';
import { noise, smooth, clamp, lerp, hash, col, mix } from './world_geo.js';

export const BIOME = 260, CHUNK = 20, NAMES = ['meadow', 'rooftops', 'breakfast'];
const BLEND = 20;
// weights of the three biomes at s, written to w; returns the strongest
export function weights(s, w) {
  w[0] = w[1] = w[2] = 0; if (s < BIOME / 2) { const t = smooth(BIOME - BLEND, BIOME + BLEND, s); w[0] = 1 - t; w[1] = t; return 0; }
  const k = Math.floor(s / BIOME), u = s - k * BIOME; let a = k % 3, b, t;
  if (u < BLEND) { b = a; a = (a + 2) % 3; t = smooth(-BLEND, BLEND, u); } else { b = (a + 1) % 3; t = smooth(BIOME - BLEND, BIOME + BLEND, u); }
  w[a] = 1 - t; w[b] = t; return t > 0.5 ? b : a;
}
export const WATER = [-3.0, -8.6, -2.7];
const W = [0, 0, 0];
// what each side is doing along the way: 0 = falls away to water, 1 = climbs into a hillside
export const flank = (s, side, seed) => noise(s / 88 + 31 + seed * 1.37, side * 17.3 + seed * 3.1 + 40);
// ground height relative to the path surface at the same s
export function ground(s, lat, seed) {
  const side = lat < 0 ? -1 : 1, a = Math.max(0, Math.abs(lat) - 2.0); weights(s, W); const v = flank(s, side, seed); let h = 0;
  const up = smooth(0.46, 0.72, v), dn = smooth(0.46, 0.24, v);
  if (W[0] > 0) { const n = noise(s / 21 + 5, lat / 15 + 60) - 0.5, n2 = noise(s / 8.5, lat / 7 + 90) - 0.5; h += W[0] * (-0.12 - 0.16 * smooth(0, 1.4, a) + n * 3.0 * smooth(1, 11, a) + n2 * 0.7 * smooth(1, 5, a) + up * (smooth(1.5, 26, a) * 6.5 + smooth(22, 80, a) * 10) + dn * (-5.4 * smooth(2, 15, a) + 8.5 * smooth(27, 58, a) + smooth(55, 100, a) * 6) + (1 - up - dn) * smooth(24, 90, a) * 7); }
  if (W[1] > 0) { const n = noise(s / 30 + 9, lat / 24 + 30) - 0.5; h += W[1] * (a < 1.45 ? -0.07 : lerp(-0.07, -7.2, smooth(1.45, 2.5, a)) + n * 1.5 * smooth(8, 24, a) + (1 - dn) * (smooth(11, 60, a) * (17 + 7 * up) + smooth(60, 100, a) * 7) - dn * 5 * smooth(9.5, 15, a) + dn * 14 * smooth(62, 95, a)); }
  if (W[2] > 0) { const n = noise(s / 15 + 3, lat / 12 + 20), n2 = noise(s / 40 + 7, lat / 26 + 71) - 0.5; h += W[2] * (-0.12 - 0.12 * smooth(0, 1.2, a) + (n * n * 3.4 - 0.75) * smooth(1, 9, a) + n2 * 4 * smooth(8, 30, a) + up * (smooth(2, 24, a) * 5 + smooth(26, 85, a) * 11) + dn * (-5.2 * smooth(2.5, 13, a) + 8 * smooth(26, 50, a) + smooth(55, 100, a) * 6) + (1 - up - dn) * smooth(24, 90, a) * 6); }
  return h;
}
export function waterLevel(s) { weights(s, W); return W[0] * WATER[0] + W[1] * WATER[1] + W[2] * WATER[2]; }

const C = {
  m0: col(0x2f8a55), m1: col(0x57b862), m2: col(0xa6d864), m3: col(0x1f7560), mf: col(0xd9e07a), sand: col(0xe9d3a0),
  r0: col(0xb9a0b8), r1: col(0x7d74a8), r2: col(0x6fa680), r3: col(0xd9b0a8), r4: col(0x4f8a72),
  b0: col(0x54bfa6), b1: col(0xb4ecc8), b2: col(0x2f968f), b3: col(0xf0f2c4),
  wm0: col(0x2f94ac), wm1: col(0x9fe2dc), wr0: col(0x2f7fb4), wr1: col(0x9ad8e8), wb0: col(0xa8480c), wb1: col(0xf0a030),
};
function groundColor(s, lat, h, slope, seed, out) {
  const a = Math.abs(lat) - 2, n = noise(s / 6.5 + 11, lat / 5.5 + 50), n2 = noise(s / 23 + 71, lat / 19 + 13), n3 = noise(s / 2.6 + 5, lat / 2.6 + 25); weights(s, W); out[0] = out[1] = out[2] = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    if (W[0] > 0) { c = lerp(C.m0[i], C.m1[i], clamp(n * 1.3 - 0.1)); c = lerp(c, C.m2[i], smooth(0.42, 0.9, n2) * 0.75); c = lerp(c, C.m3[i], smooth(-0.4, -3, h) * 0.55); c = lerp(c, C.mf[i], smooth(0.74, 0.9, noise(s / 9 + 3, lat / 7 + 88)) * 0.55 * smooth(5, 9, a)); c *= 0.84 + 0.26 * n3; c = lerp(c, C.sand[i], smooth(-2.2, -2.95, h)); out[i] += c * W[0]; }
    if (W[1] > 0) { c = a < 1.5 ? lerp(C.r0[i], C.r3[i], n3 * 0.6) * 0.92 : lerp(C.r1[i], C.r4[i], smooth(9, 17, a) * smooth(-7.4, -5.6, h)); c = lerp(c, C.r2[i], smooth(16, 34, a) * smooth(0.3, 0.8, n) * smooth(-7, -5, h)); if (h < -7.9) c = lerp(c, C.sand[i], 0.7); c *= 0.86 + 0.22 * n3; out[i] += c * W[1]; }
    if (W[2] > 0) { c = lerp(C.b0[i], C.b1[i], clamp(n * 0.9 - 0.15 + smooth(-0.6, 1.8, h) * 0.45)); c = lerp(c, C.b2[i], smooth(-0.3, -2.6, h) * 0.6); c = lerp(c, C.b3[i], smooth(0.55, 0.8, n2) * 0.7 * smooth(3, 8, a)); c *= 0.88 + 0.2 * n3; c = lerp(c, C.b3[i], smooth(-2.0, -2.65, h) * 0.8); out[i] += c * W[2]; }
  }
  const k = lerp(0.66, 1, smooth(-0.1, 1.5, a)) * (1 - 0.3 * smooth(0.35, 1.1, slope)); out[0] *= k; out[1] *= k; out[2] *= k;
}
// paint for the paving: [light, dark, joint, kerb A, kerb B] per biome
const PAVE = [
  [0xffeac0, 0xf6d49c, 0xc0905c, 0xf0ad66, 0xdf8f4e],
  [0xfdd9a6, 0xedb97e, 0xa06a48, 0xffe9cc, 0xf0ae88],
  [0xfff0c4, 0xfadb98, 0xcf9450, 0xd9924c, 0xf6cb86],
].map((r) => r.map(col));

// a small painterly texture shared by the ground and the path (soft dabs, mostly white)
export function dabs() {
  const n = 128, d = new Uint8Array(n * n * 4), f = new Float32Array(n * n).fill(0); let q = 7; const r = () => { q = (Math.imul(q, 1103515245) + 12345) & 0x7fffffff; return q / 0x7fffffff; };
  for (let k = 0; k < 520; k++) { const x = r() * n, y = r() * n, a = r() * 3.14, l = 3 + r() * 7, w = 1.2 + r() * 2, v = (r() - 0.5) * 0.5, c = Math.cos(a), s = Math.sin(a), R = Math.ceil(l * 2); for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const u = (i * c + j * s) / l, t = (-i * s + j * c) / w, e = Math.exp(-(u * u + t * t) * 1.6); if (e > 0.02) f[((y + j + n * 4) & (n - 1)) * n + ((x + i + n * 4) & (n - 1))] += v * e; } }
  for (let i = 0; i < n * n; i++) { const v = clamp(0.9 + f[i] * 0.26, 0.7, 1); d[i * 4] = Math.round(255 * v); d[i * 4 + 1] = Math.round(255 * v); d[i * 4 + 2] = Math.round(255 * Math.min(1, v * 0.99 + 0.01)); d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

const LAT_HI = [2.0, 2.35, 2.8, 3.35, 3.95, 4.7, 5.8, 7.2, 9, 11, 13.4, 16.2, 19.5, 23.5, 28.5, 35, 43, 54, 70, 92, 120], LAT_LO = [2.0, 2.7, 3.4, 4.5, 6.2, 8.6, 11.8, 16, 21.5, 29, 40, 58, 85, 120];
const LAT_W = [5, 10, 16, 23, 32, 45, 66, 120];
const KERB = [[1.7, -0.03], [1.705, 0.05], [1.765, 0.095], [1.9, 0.095], [1.98, 0.045], [2.03, -0.3]], KN = [[-1, 0.1], [-0.85, 0.5], [-0.3, 0.95], [0.35, 0.93], [0.9, 0.42], [1, 0.05]];

export class GroundChunk {
  constructor(material, layout) {
    this.L = layout; const n = layout.nv, g = (this.geo = new THREE.BufferGeometry()); this.c = -1e9; this.near = null;
    this.P = new Float32Array(n * 3); this.N = new Float32Array(n * 3); this.K = new Float32Array(n * 3); this.U = new Float32Array(n * 2);
    g.setAttribute('position', new THREE.BufferAttribute(this.P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(this.N, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.K, 3)); g.setAttribute('uv', new THREE.BufferAttribute(this.U, 2)); g.setIndex(layout.index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -CHUNK / 2), 135); this.mesh = new THREE.Mesh(g, material); this.mesh.receiveShadow = true; this.mesh.visible = false; this.mesh.matrixAutoUpdate = false;
  }
  setNear(b) { if (b !== this.near) { this.near = b; this.geo.setDrawRange(0, b ? this.L.count : this.L.far); } }
  done() { for (const k of ['position', 'normal', 'color', 'uv']) this.geo.attributes[k].needsUpdate = true; this.mesh.visible = true; }
}
export function makeLayout(quality) {
  const hi = quality !== 'low', lats = hi ? LAT_HI : LAT_LO, nl = lats.length, rows = hi ? 11 : 7, wr = 4, kb = hi ? 13 : 8, cells = 100, cn = hi ? 8 : 4, idx = [];
  const L = { hi, lats, nl, rows, wr, kb, cells, cn }; let o = 0; const grid = (nc, nr, flip) => { for (let j = 0; j < nr; j++) for (let i = 0; i < nc - 1; i++) { const a = o + j * nc + i, b = a + 1, c = a + nc, d = c + 1; if (flip) idx.push(a, d, b, a, c, d); else idx.push(a, b, d, a, d, c); } o += nc * (nr + 1); };
  L.oG = o; grid(nl, rows, true); grid(nl, rows, false); L.oW = o; grid(LAT_W.length, wr, true); grid(LAT_W.length, wr, false); L.oB = o; grid(2, rows, false);
  L.oK = o; const kn = KERB.length, ends = []; for (let s = 0; s < 2; s++) for (let k = 0; k < kb; k++) { for (let j = 0; j < 3; j++) for (let i = 0; i < kn - 1; i++) { const a = o + j * kn + i, b = a + 1, c = a + kn, d = c + 1, to = j === 1 && i < 4 ? idx : ends; if (s === 0) to.push(a, d, b, a, c, d); else to.push(a, b, d, a, d, c); } o += kn * 4; }
  L.oC = o; for (let k = 0; k < cells; k++) { const a = o + k * cn * 2; for (let i = 1; i < cn - 1; i++) idx.push(a, a + i, a + i + 1); } L.far = idx.length; for (const v of ends) idx.push(v);
  for (let k = 0; k < cells; k++) { const a = o + k * cn * 2; for (let i = 0; i < cn; i++) { const j = (i + 1) % cn; idx.push(a + i, a + cn + i, a + cn + j, a + i, a + cn + j, a + j); } } o += cells * cn * 2; L.nv = o; L.count = idx.length;
  L.index = new THREE.BufferAttribute(o > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1); L.H = new Float32Array((rows + 3) * nl * 2); return L;
}
const Fr = { x: 0, y: 0, l: 1, d: 0, dy: 0 }, out = [0, 0, 0];
export class Terrain {
  constructor(quality, seed) { this.L = makeLayout(quality); this.seed = seed; }
  frame(path, s) { Fr.d = path.dx(s); Fr.l = Math.sqrt(1 + Fr.d * Fr.d); Fr.x = path.x(s) - this.ox; Fr.y = path.y(s); Fr.dy = path.dy(s); Fr.z = -(s - this.s0); return Fr; }
  put(ch, i, lat, h, nl, nu, nf, r, g, b, u, v) { // nl, nu, nf = normal along lateral / up / forward
    const P = ch.P, N = ch.N, K = ch.K, k = i * 3; P[k] = Fr.x + lat / Fr.l; P[k + 1] = Fr.y + h; P[k + 2] = Fr.z + (lat * Fr.d) / Fr.l;
    // lateral axis (1,0,d)/l, forward axis (d,dy,-1)
    let x = nl / Fr.l + (nf * Fr.d) / Fr.l, y = nu - nf * 0, z = (nl * Fr.d) / Fr.l - nf / Fr.l; const m = 1 / Math.sqrt(x * x + y * y + z * z); N[k] = x * m; N[k + 1] = y * m; N[k + 2] = z * m; K[k] = r; K[k + 1] = g; K[k + 2] = b; ch.U[i * 2] = u; ch.U[i * 2 + 1] = v;
  }
  start(ch, path, c) { ch.c = c; this.s0 = c * CHUNK; this.ox = path.x(this.s0); ch.mesh.position.set(this.ox, 0, -this.s0); ch.mesh.updateMatrix(); ch.mesh.updateMatrixWorld(true); }
  heights(ch, path, c, half) { // half 0/1: left/right side heights
    const { lats, nl, rows, H } = this.L, s0 = c * CHUNK, ds = CHUNK / rows, side = half ? 1 : -1; for (let j = -1; j <= rows + 1; j++) for (let i = 0; i < nl; i++) H[((j + 1) * 2 + half) * nl + i] = ground(s0 + j * ds, side * lats[i], this.seed);
  }
  land(ch, path, c, half) {
    const { lats, nl, rows, H, oG } = this.L, s0 = c * CHUNK, ds = CHUNK / rows, side = half ? 1 : -1, base = oG + half * nl * (rows + 1); this.s0 = s0; this.ox = path.x(s0);
    for (let j = 0; j <= rows; j++) {
      const s = s0 + j * ds; this.frame(path, s);
      for (let i = 0; i < nl; i++) {
        const at = ((j + 1) * 2 + half) * nl + i, h = H[at], i0 = Math.max(0, i - 1), i1 = Math.min(nl - 1, i + 1), dl = (H[at - i + i1] - H[at - i + i0]) / (lats[i1] - lats[i0]) * side, df = (H[at + 2 * nl] - H[at - 2 * nl]) / (2 * ds) + Fr.dy;
        groundColor(s, side * lats[i], h, Math.abs(dl) + Math.abs(df) * 0.6, this.seed, out); this.put(ch, base + j * nl + i, side * lats[i], h, -dl, 1, -df, out[0], out[1], out[2], (side * lats[i]) / 5, (j * ds) / 5);
      }
    }
  }
  water(ch, path, c) {
    const { wr, oW } = this.L, s0 = c * CHUNK, n = LAT_W.length; this.s0 = s0; this.ox = path.x(s0);
    for (let q = 0; q < 2; q++) for (let j = 0; j <= wr; j++) { const s = s0 + (j * CHUNK) / wr; this.frame(path, s); const lv = waterLevel(s); weights(s, W); const w0 = W[0], w1 = W[1], w2 = W[2];
      for (let i = 0; i < n; i++) { const lat = (q ? 1 : -1) * LAT_W[i], dep = clamp((lv - ground(s, lat, this.seed)) / 2.2), k = smooth(0.1, 0.9, dep) * (0.75 + 0.35 * noise(s / 5, lat / 6)); const m = (a, b, z) => lerp(a[z], b[z], k); this.put(ch, oW + q * n * (wr + 1) + j * n + i, lat, lv, 0, 1, 0, w0 * m(C.wm1, C.wm0, 0) + w1 * m(C.wr1, C.wr0, 0) + w2 * m(C.wb1, C.wb0, 0), w0 * m(C.wm1, C.wm0, 1) + w1 * m(C.wr1, C.wr0, 1) + w2 * m(C.wb1, C.wb0, 1), w0 * m(C.wm1, C.wm0, 2) + w1 * m(C.wr1, C.wr0, 2) + w2 * m(C.wb1, C.wb0, 2), lat / 9, (j * CHUNK) / wr / 10); } }
  }
  tone(i, k) { return W[0] * PAVE[0][i][k] + W[1] * PAVE[1][i][k] + W[2] * PAVE[2][i][k]; }
  kerbs(ch, path, c) {
    const { rows, oB, oK, kb } = this.L, s0 = c * CHUNK; this.s0 = s0; this.ox = path.x(s0);
    for (let j = 0; j <= rows; j++) { const s = s0 + (j * CHUNK) / rows; this.frame(path, s); weights(s, W); for (let i = 0; i < 2; i++) this.put(ch, oB + j * 2 + i, i ? 1.72 : -1.72, -0.022, 0, 1, -Fr.dy, this.tone(2, 0), this.tone(2, 1), this.tone(2, 2), 0.1, 0.1); }
    const kn = KERB.length, len = CHUNK / kb;
    for (let q = 0; q < 2; q++) for (let k = 0; k < kb; k++) { const a = s0 + k * len, sd = q ? 1 : -1, id = c * kb + k, pick = 3 + (id & 1), t = 0.92 + 0.14 * hash(id, q + 5);
      for (let j = 0; j < 4; j++) { const s = a + [0.012, 0.07, len - 0.07, len - 0.012][j], end = j === 0 || j === 3, e = end ? 0.05 : 0, tilt = end ? (j ? 0.55 : -0.55) : 0; this.frame(path, s); weights(s, W);
        for (let i = 0; i < kn; i++) { const sh = (i === 0 ? 0.55 : i === 5 ? 0.42 : i === 1 || i === 4 ? 0.85 : 1.04) * t * (end ? 0.78 : 1); this.put(ch, oK + (q * kb + k) * kn * 4 + j * kn + i, sd * KERB[i][0], KERB[i][1] - (i > 0 && i < 5 ? e : 0), sd * KN[i][0], KN[i][1], tilt - Fr.dy, this.tone(pick, 0) * sh, this.tone(pick, 1) * sh, this.tone(pick, 2) * sh, 0.3 + i * 0.05, (k * len) / 2.5); } } }
  }
  stones(ch, path, c, from, to) {
    const { cn, oC } = this.L, s0 = c * CHUNK; this.s0 = s0; this.ox = path.x(s0); const kind = weights(s0 + CHUNK / 2, W), X = 1.69;
    for (let k = from; k < to; k++) {
      let a0, a1, b0, b1, gap, bev, cut, tone; const id = c * 100 + k;
      if (kind === 1) { const row = k >> 1, half = k & 1, j = (hash(c * 50 + row, 3) - 0.5) * 1.7; a0 = row * 0.4; a1 = a0 + 0.4; b0 = half ? j : -X; b1 = half ? X : j; gap = 0.018; bev = 0.03; cut = 0.04; tone = hash(id, 9) * 0.9; }
      else { const row = (k >> 2), i = k & 3, off = kind === 0 ? 0.36 : 0, jt = kind === 0 ? 0.3 : 0, e = (q) => (q === 0 ? -X : q === 4 ? X : -X + (q * X) / 2 + (row & 1 ? off : -off) * 0.55 + (hash(c * 25 + row, q + 20) - 0.5) * jt); a0 = row * 0.8; a1 = a0 + 0.8; b0 = e(i); b1 = e(i + 1); gap = kind === 0 ? 0.028 : 0.03; bev = kind === 0 ? 0.045 : 0.055; cut = kind === 0 ? 0.12 : 0.13; tone = kind === 0 ? hash(id, 9) : ((row + i) & 1) * 0.55 + hash(id, 9) * 0.3; }
      const o = oC + k * cn * 2, v = 0.95 + 0.09 * hash(id, 4);
      for (let r = 0; r < 2; r++) { const g = r ? gap : gap + bev, y0 = a0 + g, y1 = a1 - g, x0 = b0 + g, x1 = b1 - g, q = Math.max(0.01, cut - (r ? 0 : bev * 0.5));
        for (let i = 0; i < cn; i++) { let lat, s, nl, nf;
          if (cn === 8) { const e = i >> 1, f = i & 1; if (e === 0) { lat = f ? x1 - q : x0 + q; s = y0; nl = f ? 0.4 : -0.4; nf = -0.9; } else if (e === 1) { lat = x1; s = f ? y1 - q : y0 + q; nl = 0.9; nf = f ? 0.4 : -0.4; } else if (e === 2) { lat = f ? x0 + q : x1 - q; s = y1; nl = f ? -0.4 : 0.4; nf = 0.9; } else { lat = x0; s = f ? y0 + q : y1 - q; nl = -0.9; nf = f ? -0.4 : 0.4; } }
          else { lat = i === 1 || i === 2 ? x1 : x0; s = i > 1 ? y1 : y0; nl = lat === x1 ? 0.7 : -0.7; nf = i > 1 ? 0.7 : -0.7; }
          this.frame(path, s0 + s); weights(s0 + s, W); const m = r ? 0.8 : v; let R = lerp(this.tone(0, 0), this.tone(1, 0), tone), G = lerp(this.tone(0, 1), this.tone(1, 1), tone), B = lerp(this.tone(0, 2), this.tone(1, 2), tone); if (r) { R = lerp(R, this.tone(2, 0), 0.4); G = lerp(G, this.tone(2, 1), 0.45); B = lerp(B, this.tone(2, 2), 0.5); }
          const ed = r ? 0.9 : 0.12; this.put(ch, o + r * cn + i, lat, r ? -0.02 : 0, nl * ed, 1, nf * ed - Fr.dy, R * m, G * m, B * m, (kind === 1 ? lat / 5 : lat / 2.5) + hash(id, 2) * 0.7, s / 2.5); } }
    }
  }
}
