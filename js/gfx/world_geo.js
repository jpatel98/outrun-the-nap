// Small geometry kit for the scenery: rounded primitives, a merging builder with painted vertex colours, noise, random numbers.
import * as THREE from 'three';

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export function rng(seed) {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const h2 = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
export const hash = h2;
// smooth value noise, 0..1
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * u * (u * (u * 6 - 15) + 10); v = v * v * v * (v * (v * 6 - 15) + 10);
  const a = h2(i, j), b = h2(i + 1, j), c = h2(i, j + 1), d = h2(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const cc = new Map();
export function col(hex) { let c = cc.get(hex); if (!c) { const k = new THREE.Color(hex); c = [k.r, k.g, k.b]; cc.set(hex, c); } return c; }
export const mix = (a, b, t) => { const A = typeof a === 'number' ? col(a) : a, B = typeof b === 'number' ? col(b) : b; return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]; };
export const mul = (a, k) => { const A = typeof a === 'number' ? col(a) : a; return [A[0] * k, A[1] * k, A[2] * k]; };

const icoCache = new Map();
function ico(detail) { // indexed unit icosphere {p:Float32Array, i:Uint16Array}
  let r = icoCache.get(detail); if (r) return r;
  const g = new THREE.IcosahedronGeometry(1, detail), q = g.attributes.position, map = new Map(), p = [], idx = [];
  for (let k = 0; k < q.count; k++) { const x = q.getX(k), y = q.getY(k), z = q.getZ(k), key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`; let n = map.get(key); if (n === undefined) { n = p.length / 3; map.set(key, n); p.push(x, y, z); } idx.push(n); }
  g.dispose(); r = { p, i: idx }; icoCache.set(detail, r); return r;
}

const M = new THREE.Matrix4(), N = new THREE.Matrix3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3(), V = new THREE.Vector3();
export class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  // geo: raw {p,n,i}; c: hex | [r,g,b] | fn(x,y,z,nx,ny,nz) in final space (or local with local:true)
  add(geo, { p = [0, 0, 0], r = [0, 0, 0], s = 1, c = 0xffffff, local = false, order = 'XYZ' } = {}) {
    if (geo.isBufferGeometry) geo = raw(geo);
    M.compose(P.set(...p), Q.setFromEuler(E.set(r[0], r[1], r[2], order)), typeof s === 'number' ? S.set(s, s, s) : S.set(...s)); N.getNormalMatrix(M);
    const b = this.p.length / 3, n = geo.p.length / 3, fn = typeof c === 'function' ? c : null, k = fn ? null : typeof c === 'number' ? col(c) : c;
    for (let j = 0; j < n; j++) {
      const lx = geo.p[j * 3], ly = geo.p[j * 3 + 1], lz = geo.p[j * 3 + 2];
      V.set(lx, ly, lz).applyMatrix4(M); this.p.push(V.x, V.y, V.z); const x = V.x, y = V.y, z = V.z;
      V.set(geo.n[j * 3], geo.n[j * 3 + 1], geo.n[j * 3 + 2]).applyMatrix3(N).normalize(); this.n.push(V.x, V.y, V.z);
      const w = geo.c ? [geo.c[j * 3], geo.c[j * 3 + 1], geo.c[j * 3 + 2]] : fn ? (local ? fn(lx, ly, lz, V.x, V.y, V.z) : fn(x, y, z, V.x, V.y, V.z)) : k; this.c.push(w[0], w[1], w[2]);
    }
    const flip = M.determinant() < 0; for (let j = 0; j < geo.i.length; j += 3) { this.i.push(b + geo.i[j], b + geo.i[j + (flip ? 2 : 1)], b + geo.i[j + (flip ? 1 : 2)]); }
    return this;
  }
  // union of spheres [x,y,z,r,(squashY)]: hidden triangles dropped, creases darkened, normals softened outwards
  lobes(list, detail, c, { crease = 0.55, soft = 0.35, centre = null, bump = 0 } = {}) {
    const g = ico(detail), nv = g.p.length / 3; let cx = 0, cy = 0, cz = 0; for (const q of list) { cx += q[0]; cy += q[1]; cz += q[2]; } cx /= list.length; cy /= list.length; cz /= list.length; if (centre) [cx, cy, cz] = centre;
    const inside = new Uint8Array(nv), map = new Int32Array(nv);
    for (const q of list) {
      const [x0, y0, z0, R, sq = 1] = q, pv = [], nn = [], cv = [];
      for (let j = 0; j < nv; j++) {
        const ux = g.p[j * 3], uy = g.p[j * 3 + 1], uz = g.p[j * 3 + 2], k = R * (1 + bump * (noise(ux * 3 + x0 * 7 + 50, uy * 3 + uz * 2.3 + 50) - 0.5)), x = x0 + ux * k, y = y0 + uy * k * sq, z = z0 + uz * k;
        let sd = 9; for (const o of list) { if (o === q) continue; const d = Math.hypot(x - o[0], (y - o[1]) / (o[4] ?? 1), z - o[2]) - o[3]; if (d < sd) sd = d; }
        inside[j] = sd < -0.06 * R ? 1 : 0; let nx = ux, ny = uy / sq, nz = uz, l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
        let ox = x - cx, oy = y - cy, oz = z - cz; l = Math.hypot(ox, oy, oz) || 1; nx = nx * (1 - soft) + ox / l * soft; ny = ny * (1 - soft) + oy / l * soft; nz = nz * (1 - soft) + oz / l * soft; l = Math.hypot(nx, ny, nz) || 1;
        pv.push(x, y, z); nn.push(nx / l, ny / l, nz / l); const w = c(x, y, z, nx / l, ny / l, nz / l), a = lerp(crease, 1, smooth(-0.08 * R, 0.32 * R, sd)); cv.push(w[0] * a, w[1] * a, w[2] * a);
      }
      map.fill(-1); const base = this;
      const use = (j) => { if (map[j] < 0) { map[j] = base.p.length / 3; base.p.push(pv[j * 3], pv[j * 3 + 1], pv[j * 3 + 2]); base.n.push(nn[j * 3], nn[j * 3 + 1], nn[j * 3 + 2]); base.c.push(cv[j * 3], cv[j * 3 + 1], cv[j * 3 + 2]); } return map[j]; };
      for (let k = 0; k < g.i.length; k += 3) { const a = g.i[k], b = g.i[k + 1], d = g.i[k + 2]; if (inside[a] && inside[b] && inside[d]) continue; this.i.push(use(a), use(b), use(d)); }
    }
    return this;
  }
  paint(fn) { for (let j = 0; j < this.p.length; j += 3) { const w = fn(this.p[j], this.p[j + 1], this.p[j + 2], [this.c[j], this.c[j + 1], this.c[j + 2]], this.n[j], this.n[j + 1], this.n[j + 2]); this.c[j] = w[0]; this.c[j + 1] = w[1]; this.c[j + 2] = w[2]; } return this; }
  // darken towards the base so things sit on the ground
  ao(y0, y1, k = 0.5) { return this.paint((x, y, z, c) => { const a = lerp(k, 1, smooth(y0, y1, y)); return [c[0] * a, c[1] * a, c[2] * a]; }); }
  build() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}
export function raw(g) { const p = Array.from(g.attributes.position.array), n = Array.from(g.attributes.normal.array); const i = g.index ? Array.from(g.index.array) : p.length ? Array.from({ length: p.length / 3 }, (_, k) => k) : []; g.dispose(); return { p, n, i }; }
export const sph = (r = 1, w = 12, h = 8, y0 = 0, y1 = Math.PI) => raw(new THREE.SphereGeometry(r, w, h, 0, Math.PI * 2, y0, y1 - y0));
export const ball = (d = 1) => { const g = ico(d); return { p: g.p, n: g.p, i: g.i }; };
export const cyl = (a, b, h, seg = 10, open = false) => raw(new THREE.CylinderGeometry(a, b, h, seg, 1, open));
export const torus = (R, r, a = 6, b = 16, arc = Math.PI * 2) => raw(new THREE.TorusGeometry(R, r, a, b, arc));
export const lathe = (pts, seg = 14) => raw(new THREE.LatheGeometry(pts.map((q) => new THREE.Vector2(q[0], q[1])), seg));
export const box = (w, h, d) => raw(new THREE.BoxGeometry(w, h, d));
// rounded box: seg arc steps per edge (1 = soft bevel, 2 = round)
export function rbox(w, h, d, r = 0.1, seg = 1) {
  const p = [], n = [], idx = [], X = w / 2, Y = h / 2, Z = d / 2; r = Math.min(r, X, Y, Z);
  const ts = []; for (let k = 0; k <= seg; k++) ts.push([-1, Math.tan((-Math.PI / 4) * (1 - k / seg))]); for (let k = 0; k <= seg; k++) ts.push([1, Math.tan((Math.PI / 4) * (k / seg))]);
  const faces = [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1]], half = [X, Y, Z], m = ts.length;
  for (const [a, b, c, sg] of faces) {
    const o = p.length / 3;
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const v = [0, 0, 0], u = [0, 0, 0]; v[a] = ts[i][1]; v[b] = ts[j][1]; v[c] = sg; const l = Math.hypot(v[0], v[1], v[2]); v[0] /= l; v[1] /= l; v[2] /= l;
      u[a] = ts[i][0] * (half[a] - r); u[b] = ts[j][0] * (half[b] - r); u[c] = sg * (half[c] - r); p.push(u[0] + v[0] * r, u[1] + v[1] * r, u[2] + v[2] * r); n.push(v[0], v[1], v[2]);
    }
    for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) { const q = o + j * m + i, t = q + m; if (sg > 0) idx.push(q, q + 1, t + 1, q, t + 1, t); else idx.push(q, t + 1, q + 1, q, t, t + 1); }
  }
  return { p, n, i: idx };
}
// tube through points with radius r(t) (number or fn); capped by shrinking when the radius goes to 0
export function tube(pts, r = 0.1, seg = 6, n = 10, closed = false) {
  const curve = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), closed), p = [], nn = [], idx = [], T = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), up = new THREE.Vector3(0.12, 0.2, 1).normalize(), C = new THREE.Vector3();
  for (let k = 0; k <= n; k++) {
    const t = k / n; curve.getPoint(t, C); curve.getTangent(t, T); A.crossVectors(T, up).normalize(); B.crossVectors(A, T).normalize(); const R = typeof r === 'function' ? r(t) : r;
    for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), nx = A.x * x + B.x * y, ny = A.y * x + B.y * y, nz = A.z * x + B.z * y; p.push(C.x + nx * R, C.y + ny * R, C.z + nz * R); nn.push(nx, ny, nz); }
  }
  for (let k = 0; k < n; k++) for (let j = 0; j < seg; j++) { const a = k * seg + j, b = k * seg + ((j + 1) % seg), c = a + seg, d = b + seg; idx.push(a, d, b, a, c, d); }
  return { p, n: nn, i: idx };
}
// a surface from fn(u,v) -> [x,y,z], normals by differences
export function surf(fn, nu, nv, { flip = false, c = null } = {}) {
  const p = [], n = [], idx = [], cs = c ? [] : null, e = 1e-3;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, a = fn(u, v), du = fn(u + e, v), du2 = fn(u - e, v), dv = fn(u, v + e), dv2 = fn(u, v - e); p.push(...a);
    const ax = du[0] - du2[0], ay = du[1] - du2[1], az = du[2] - du2[2], bx = dv[0] - dv2[0], by = dv[1] - dv2[1], bz = dv[2] - dv2[2]; let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = (Math.hypot(x, y, z) || 1) * (flip ? -1 : 1); n.push(x / l, y / l, z / l);
    if (c) cs.push(...c(u, v));
  }
  const w = nu + 1; for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * w + i, b = a + 1, d = a + w, f = d + 1; if (flip) idx.push(a, f, b, a, d, f); else idx.push(a, b, f, a, f, d); }
  return cs ? { p, n, i: idx, c: cs } : { p, n, i: idx };
}
// winding check used by tests: share of triangles whose face normal agrees with vertex normals
export function agree(g) {
  const p = g.attributes.position, n = g.attributes.normal, I = g.index; let ok = 0, all = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Vector3(), w = new THREE.Vector3();
  for (let k = 0; k < I.count; k += 3) { a.fromBufferAttribute(p, I.getX(k)); b.fromBufferAttribute(p, I.getX(k + 1)).sub(a); c.fromBufferAttribute(p, I.getX(k + 2)).sub(a); b.cross(c); if (b.lengthSq() < 1e-14) continue; w.set(0, 0, 0); for (let j = 0; j < 3; j++) w.add(m.fromBufferAttribute(n, I.getX(k + j))); all++; if (b.dot(w) > 0) ok++; }
  return ok / all;
}
