// All cloth on the course in one dynamic mesh: laundry sets and banners, with one small fabric atlas.
import * as THREE from 'three';
import { Cloth } from './items_phys.js';
import { ropeY, BAR_Y, REST, PAL } from './items_props.js';
import { clamp, lerp } from './items_geo.js';

/* ---- fabric atlas: 8 x 2 tiles, painted with soft-edged functions ---- */
const TX = 6, TY = 2, TS = 96, hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const T = hex(PAL.teal), D = hex(0x0b7fb0), W = hex(0xffffff), A = hex(0xa6ecfa), B = hex(0x2f6fe0), N = hex(0x1b3f9c), Y = hex(0xffd04a);
const cov = (d, w = 0.012) => clamp(0.5 - d / (2 * w)); // distance (inside negative) -> coverage
const over = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const tri = (x) => Math.abs(x - Math.floor(x) - 0.5) * 2; // 0..1..0
const chev = (u, v, cx, cy, half, drop, th) => { const x = Math.abs(u - cx); return x > half ? Math.max(x - half, 0.02) : Math.abs(v - (cy + drop * (1 - x / half))) - th; }; // points down
const FAB = [
  (u, v) => { let c = over(W, T, cov(0.5 - tri(u * 5) , 0.05)); return over(c, D, cov(0.94 - v)); }, // wide stripes
  (u, v) => { let c = W; for (const y of [0.1, 0.38, 0.66]) c = over(c, T, cov(chev(u, v, 0.5, y, 0.36, 0.2, 0.062))); c = over(c, D, cov(0.95 - v)); return over(c, D, cov(v - 0.03)); }, // big chevrons, pointing down
  (u, v) => { const a = cov(0.5 - tri(u * 4), 0.03), b = cov(0.5 - tri(v * 4), 0.03); return over(over(W, A, a * 0.0 + 0.0), T, (a + b) * 0.42); }, // gingham
  (u, v) => { let c = B; c = over(c, W, cov(Math.abs(v - 0.47) - 0.045)); c = over(c, Y, cov(Math.abs(v - 0.57) - 0.022)); c = over(c, N, cov(Math.hypot((u - 0.5) * 1.1, (v + 0.02) * 1.6) - 0.115)); return over(c, W, cov(Math.abs(Math.hypot((u - 0.5) * 1.1, (v + 0.02) * 1.6) - 0.135) - 0.014)); }, // T-shirt with a chest stripe and neck
  (u, v) => { const c = over(W, T, cov(0.5 - tri(v * 4.5), 0.05)); return over(over(c, D, cov(v - 0.1)), D, cov(0.86 - v)); }, // sock
  (u, v) => { let c = T; for (const x of [0.115, 0.5, 0.885]) for (const y of [0.12, 0.42]) c = over(c, W, cov(chev(u * 1, v, x, y, 0.105, 0.3, 0.085), 0.02)); c = over(c, D, cov(0.93 - v)); return over(c, D, cov(v - 0.05)); }, // banner
  (u, v) => { let c = A; const x = u * 6, y = v * 6, k = Math.floor(y) & 1, dx = (x + k * 0.5) % 1 - 0.5, dy = y % 1 - 0.5; c = over(c, W, cov(Math.hypot(dx, dy) - 0.27, 0.05)); return over(c, B, cov(0.94 - v)); }, // dots
  (u, v) => { const c = over(T, W, cov(0.5 - tri(v * 4), 0.05)); return over(c, B, cov(Math.abs(u - 0.5) - 0.0)); }, // horizontal stripes
  (u, v) => { let c = D; for (const y of [0.1, 0.38, 0.66]) c = over(c, W, cov(chev(u, v, 0.5, y, 0.36, 0.2, 0.062))); return over(c, T, cov(0.95 - v)); }, // dark chevrons
  (u, v) => { let c = T; c = over(c, W, cov(Math.abs(v - 0.47) - 0.045)); c = over(c, B, cov(Math.hypot((u - 0.5) * 1.1, (v + 0.02) * 1.6) - 0.115)); return over(c, W, cov(Math.abs(Math.hypot((u - 0.5) * 1.1, (v + 0.02) * 1.6) - 0.135) - 0.014)); }, // T-shirt 2
  (u, v) => { const c = over(Y, W, cov(0.5 - tri(v * 4.5), 0.05)); return over(over(c, B, cov(v - 0.1)), B, cov(0.86 - v)); }, // sock 2
  (u, v) => { let c = W; for (const x of [0.115, 0.5, 0.885]) for (const y of [0.12, 0.42]) c = over(c, T, cov(chev(u, v, x, y, 0.105, 0.3, 0.085), 0.02)); c = over(c, D, cov(0.93 - v)); return over(c, D, cov(v - 0.05)); }, // banner 2
];
export function fabricTexture() {
  const w = TX * TS, h = TY * TS, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((x / TS) | 0) + TX * ((y / TS) | 0), u = clamp(((x % TS) - 2) / (TS - 5)), v = clamp(((y % TS) - 2) / (TS - 5)), c = FAB[i](u, v), weave = 1 - 0.035 * ((x ^ y) & 1), k = (y * w + x) * 4; data[k] = c[0] * weave; data[k + 1] = c[1] * weave; data[k + 2] = c[2] * weave; data[k + 3] = 255; }
  const t = new THREE.DataTexture(data, w, h); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
const tileUV = (tile, u, v) => { const c = tile % TX, r = (tile / TX) | 0, k = (x) => (2.5 + x * (TS - 5)) / TS; return [(c + k(u)) / TX, (r + k(v)) / TY]; };

/* ---- garments ---- */
const hang = (x0, x1, bottom, warp) => (u, v) => { const w = warp ? warp(u, v) : null, x = lerp(x0, x1, w ? w[0] : u), top = ropeY(lerp(x0, x1, u)); return [x, lerp(top, bottom, w ? w[1] : v)]; };
const shirtWarp = (u, v) => { const k = clamp((v - 0.3) / 0.1), half = lerp(0.5, 0.315, k * k * (3 - 2 * k)), t = (u - 0.5) * 2, sl = v < 0.3 ? 0.09 * Math.abs(t) ** 2 * (v / 0.3) : 0; return [0.5 + t * half, v + sl * 0 + (v < 0.32 ? 0.05 * Math.abs(t) ** 3 : 0) + (v === 0 ? 0.045 * Math.max(0, 1 - Math.abs(t) * 3) : 0)]; };
const sockWarp = (u, v) => { const k = clamp((v - 0.62) / 0.38), bend = k * k; return [u * (1 - 0.1 * k) + bend * 1.0, v - bend * (u) * 0.16 * (v)]; };
const [HEM] = REST.laundry, tiles = { laundry: [[0, 3, 1, 4, 6], [2, 9, 8, 10, 0], [6, 3, 8, 10, 2]], banner: [[5], [11], [5]] };
export const PEGS = [-1.98, -1.42, -0.88, -0.66, -0.1, 0.12, 0.62, 1.14, 1.26, 1.46, 1.6, 1.98];
function build(kind, sub) {
  if (kind === 'banner') { const h = REST.banner[0]; return [new Cloth(21, 7, (u, v) => [lerp(-1.98, 1.98, u), lerp(BAR_Y - 0.02, h + 0.012, v)], [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20], sub)]; }
  return [
    new Cloth(9, 8, hang(-1.99, -0.87, HEM + 0.012), [0, 4, 8], sub),
    new Cloth(9, 9, hang(-0.76, 0.0, HEM + 0.05, shirtWarp), [1, 7], sub),
    new Cloth(9, 8, hang(0.1, 1.16, HEM + 0.012), [0, 4, 8], sub),
    new Cloth(4, 8, hang(1.25, 1.46, HEM + 0.12, sockWarp), [0, 3], sub),
    new Cloth(5, 8, hang(1.6, 2.0, HEM + 0.03), [0, 4], sub),
  ];
}

export function createClothMesh(root, { quality, sub = quality === 'low' ? 1 : 2, cap = 3, material }) {
  const free = { laundry: [], banner: [] }, all = [], active = []; let V = 0, I = 0;
  for (const kind of ['laundry', 'banner']) for (let i = 0; i < cap; i++) { const c = build(kind, sub), s = { kind, c, F: null, on: false, shade: 1 }; free[kind].push(s); all.push(s); for (const k of c) { V += k.verts; I += (k.vx - 1) * (k.vy - 1) * 6; } }
  const geo = new THREE.BufferGeometry(), P = new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage), N = new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage), U = new THREE.BufferAttribute(new Float32Array(V * 2), 2), X = new THREE.BufferAttribute(V > 65535 ? new Uint32Array(I) : new Uint16Array(I), 1);
  geo.setAttribute('position', P); geo.setAttribute('normal', N); geo.setAttribute('uv', U); geo.setIndex(X); geo.setDrawRange(0, 0); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const mesh = new THREE.Mesh(geo, material); mesh.frustumCulled = false; mesh.visible = false; mesh.castShadow = mesh.receiveShadow = true; root.add(mesh);
  const fire = [0, 0, 0], wind = { t: 0 };
  function layout() { // topology only changes when a set comes or goes
    let v = 0, i = 0; for (const s of active) s.c.forEach((c, k) => { const tile = tiles[s.kind][s.look % 3][k]; for (let y = 0; y < c.vy; y++) for (let x = 0; x < c.vx; x++) { const q = tileUV(tile, x / (c.vx - 1), y / (c.vy - 1)); U.setXY(v + y * c.vx + x, q[0], q[1]); } for (let y = 0; y < c.vy - 1; y++) for (let x = 0; x < c.vx - 1; x++) { const a = v + y * c.vx + x, b = a + c.vx; X.array[i++] = a; X.array[i++] = b; X.array[i++] = a + 1; X.array[i++] = a + 1; X.array[i++] = b; X.array[i++] = b + 1; } v += c.verts; });
    U.needsUpdate = X.needsUpdate = true; geo.setDrawRange(0, i); mesh.visible = i > 0;
  }
  let dirty = false;
  return {
    mesh, all,
    acquire(kind, look, phase) { const s = free[kind].pop(); if (!s) return null; s.look = look; s.on = true; s.acc = 0; s.c.forEach((c, i) => c.reset(phase + i * 1.7)); active.push(s); dirty = true; return s; },
    release(s) { const i = active.indexOf(s); if (i < 0) return; active.splice(i, 1); free[s.kind].push(s); s.on = false; dirty = true; },
    /** simulate one set; F: item matrix; cap/hold in item-local metres */
    step(s, dt, t, cap2, holds, ground, gust = 0) { s.acc = Math.min(0.05, s.acc + dt); let n = 0; while (s.acc >= 1 / 60 && n < 3) { s.acc -= 1 / 60; n++; for (let i = 0; i < s.c.length; i++) s.c[i].step(1 / 60, t, gust, cap2, holds ? holds[i] : null, ground); } if (n) for (const c of s.c) c.smooth(); },
    flush() {
      if (dirty) { layout(); dirty = false; } if (!active.length) return; let v = 0; const pa = P.array, na = N.array;
      for (const s of active) { const e = s.F.elements; for (const c of s.c) {
        const o = c.out, vx = c.vx, vy = c.vy, b0 = v * 3; for (let k = 0, a = 0, b = b0; k < c.verts; k++, a += 3, b += 3) { const x = o[a], y = o[a + 1], z = o[a + 2]; pa[b] = e[0] * x + e[4] * y + e[8] * z + e[12]; pa[b + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pa[b + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]; }
        for (let j = 0; j < vy; j++) for (let i = 0; i < vx; i++) { const k = b0 + (j * vx + i) * 3, l = i ? k - 3 : k, r = i < vx - 1 ? k + 3 : k, u = j ? k - vx * 3 : k, d = j < vy - 1 ? k + vx * 3 : k; const ax = pa[r] - pa[l], ay = pa[r + 1] - pa[l + 1], az = pa[r + 2] - pa[l + 2], bx = pa[u] - pa[d], by = pa[u + 1] - pa[d + 1], bz = pa[u + 2] - pa[d + 2]; const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, q = 1 / (Math.sqrt(x * x + y * y + z * z) || 1); na[k] = x * q; na[k + 1] = y * q; na[k + 2] = z * q; }
        v += c.verts; } }
      P.needsUpdate = N.needsUpdate = true; void fire; void wind;
    },
    clear() { while (active.length) { const s = active.pop(); free[s.kind].push(s); s.on = false; } dirty = true; geo.setDrawRange(0, 0); mesh.visible = false; },
  };
}
