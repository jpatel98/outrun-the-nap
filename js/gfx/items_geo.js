// Geometry kit for props and the Nap: rounded primitives, painting with vertex colours, merging.
// Everything here runs once at start-up and only makes plain BufferGeometry.
import * as THREE from 'three';

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, k) => a + (b - a) * k;
export const sstep = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
export const lin = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };
export const mix = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
export function rng(seed) { let a = (seed * 2654435761) >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const h3 = (x, y, z) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y, z) { // value noise 0..1
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z);
  const e = (dz) => lerp(lerp(h3(X, Y, Z + dz), h3(X + 1, Y, Z + dz), u), lerp(h3(X, Y + 1, Z + dz), h3(X + 1, Y + 1, Z + dz), u), v);
  return lerp(e(0), e(1), w);
}
export const mat = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));

/** Collects painted pieces and merges them into one indexed geometry. */
export class Mesher {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  /** paint: hex, [r,g,b] linear, or (pos, nor, localPos) => [r,g,b]. */
  add(geo, m, paint = 0xffffff) {
    const P = geo.attributes.position, N = geo.attributes.normal, base = this.p.length / 3, v = new THREE.Vector3(), l = new THREE.Vector3(), n = new THREE.Vector3();
    const nm = m ? new THREE.Matrix3().getNormalMatrix(m) : null, flat = typeof paint === 'function' ? null : Array.isArray(paint) ? paint : lin(paint);
    for (let i = 0; i < P.count; i++) {
      l.fromBufferAttribute(P, i); v.copy(l); n.fromBufferAttribute(N, i); if (m) { v.applyMatrix4(m); n.applyMatrix3(nm).normalize(); }
      const c = flat ?? paint(v, n, l); this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z); this.c.push(c[0], c[1], c[2]);
    }
    const flip = m && m.determinant() < 0, I = geo.index, cnt = I ? I.count : P.count;
    for (let k = 0; k < cnt; k += 3) { const a = I ? I.getX(k) : k, b = I ? I.getX(k + 1) : k + 1, c = I ? I.getX(k + 2) : k + 2; if (flip) this.i.push(base + a, base + c, base + b); else this.i.push(base + a, base + b, base + c); }
    return this;
  }
  /** multiply colours by fn(x,y,z,nx,ny,nz) for baked occlusion */
  shade(fn) { const { p, n, c } = this; for (let i = 0; i < p.length; i += 3) { const k = fn(p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2]); c[i] *= k; c[i + 1] *= k; c[i + 2] *= k; } return this; }
  bounds() { const b = new THREE.Box3(), v = new THREE.Vector3(); for (let i = 0; i < this.p.length; i += 3) b.expandByPoint(v.set(this.p[i], this.p[i + 1], this.p[i + 2])); return b; }
  /** scale y so that the top (or the bottom, for hanging things) lands exactly on `y` */
  fitTop(y) { const b = this.bounds(), k = y / b.max.y; for (let i = 1; i < this.p.length; i += 3) this.p[i] *= k; return this; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}

/** Box with really round edges. k = arc steps per 45 degrees, ex/ey/ez = extra subdivisions of the flat part. */
export function rbox(w, h, d, r, k = 2, ex = 1, ey = 1, ez = 1) {
  r = Math.min(r, w / 2, h / 2, d / 2);
  const lines = (L, e) => { const H = L / 2, a = []; for (let i = 0; i <= k; i++) a.push(-(H - r) - r * Math.tan((Math.PI / 4) * (1 - i / k))); const f = H - r; if (f > 1e-6) { for (let i = 1; i < e; i++) a.push(-f + (2 * f * i) / e); for (let i = k; i >= 0; i--) a.push(f + r * Math.tan((Math.PI / 4) * (1 - i / k))); } else for (let i = k - 1; i >= 0; i--) a.push(r * Math.tan((Math.PI / 4) * (1 - i / k))); return a; };
  const X = lines(w, ex), Y = lines(h, ey), Z = lines(d, ez), p = [], n = [], idx = [], q = new THREE.Vector3(), H = [w / 2 - r, h / 2 - r, d / 2 - r];
  const face = (A, B, f) => {
    const base = p.length / 3; for (const b of B) for (const a of A) { const v = f(a, b), c = v.map((t, i) => clamp(t, -H[i], H[i])); q.set(v[0] - c[0], v[1] - c[1], v[2] - c[2]).normalize(); p.push(c[0] + q.x * r, c[1] + q.y * r, c[2] + q.z * r); n.push(q.x, q.y, q.z); }
    const m = A.length; for (let j = 0; j < B.length - 1; j++) for (let i = 0; i < m - 1; i++) { const a = base + j * m + i; idx.push(a, a + 1, a + m, a + 1, a + m + 1, a + m); }
  };
  const nX = [...X].reverse(), nY = [...Y].reverse(), nZ = [...Z].reverse();
  face(X, Y, (a, b) => [a, b, d / 2]); face(nX, Y, (a, b) => [a, b, -d / 2]); face(nZ, Y, (a, b) => [w / 2, b, a]); face(Z, Y, (a, b) => [-w / 2, b, a]); face(X, nZ, (a, b) => [a, h / 2, b]); face(X, Z, (a, b) => [a, -h / 2, b]);
  void nY; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(idx); return g;
}

/** Revolve [r,y] points round Y, smooth except where a point is repeated (a crease). */
export function lathe(pts, seg = 20) {
  const g = new THREE.BufferGeometry(), p = [], n = [], idx = [], m = pts.length, ns = [];
  for (let i = 0; i < m; i++) { const same = (a, b) => a && b && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 1e-7; const A = same(pts[i - 1], pts[i]) ? pts[i] : pts[i - 1] ?? pts[i], B = same(pts[i + 1], pts[i]) ? pts[i] : pts[i + 1] ?? pts[i]; const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1; ns.push([dy / l, -dx / l]); }
  for (let i = 0; i < m; i++) for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); p.push(pts[i][0] * c, pts[i][1], pts[i][0] * s); n.push(ns[i][0] * c, ns[i][1], ns[i][0] * s); }
  for (let i = 0; i < m - 1; i++) { if (Math.abs(pts[i][0] - pts[i + 1][0]) + Math.abs(pts[i][1] - pts[i + 1][1]) < 1e-7) continue; for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; if (pts[i][0] > 1e-6) idx.push(a, b, a + 1); if (pts[i + 1][0] > 1e-6) idx.push(a + 1, b, b + 1); } }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(idx); return g;
}

/** Tube through points with radius function r(t), rounded ends. */
export function tube(points, r, seg = 24, sides = 8, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q)), closed), fr = curve.computeFrenetFrames(seg, closed), p = [], n = [], idx = [], P = new THREE.Vector3(), rad = typeof r === 'function' ? r : () => r;
  const ring = (c, N, B, R, tilt, T) => { for (let j = 0; j <= sides; j++) { const a = (j / sides) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a); const ox = N.x * x + B.x * y, oy = N.y * x + B.y * y, oz = N.z * x + B.z * y, k = Math.sqrt(1 - tilt * tilt); p.push(c.x + ox * R, c.y + oy * R, c.z + oz * R); n.push(ox * k + T.x * tilt, oy * k + T.y * tilt, oz * k + T.z * tilt); } };
  const rings = []; if (!closed) { const R = rad(0), T = fr.tangents[0]; for (const a of [89, 45]) rings.push([0, -Math.sin((a * Math.PI) / 180) * R, Math.cos((a * Math.PI) / 180), -Math.sin((a * Math.PI) / 180), T]); }
  for (let i = 0; i <= seg; i++) rings.push([i / seg, 0, 1, 0, fr.tangents[i]]);
  if (!closed) { const R = rad(1), T = fr.tangents[seg]; for (const a of [45, 89]) rings.push([1, Math.sin((a * Math.PI) / 180) * R, Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180), T]); }
  for (const [t, off, k, tilt, T] of rings) { const i = Math.round(t * seg); curve.getPointAt(t, P).addScaledVector(T, off); ring(P, fr.normals[i], fr.binormals[i], rad(t) * k, tilt, T); }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(idx); return g;
}

/** Welded icosphere, optionally displaced along the normal by f(x,y,z) -> radius. */
export function ball(detail = 3, f = null) {
  const s = new THREE.IcosahedronGeometry(1, detail), P = s.attributes.position, map = new Map(), p = [], idx = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`; let k = map.get(key); if (k === undefined) { k = p.length / 3; map.set(key, k); const r = f ? f(x, y, z) : 1; p.push(x * r, y * r, z * r); } idx.push(k); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); if (f) g.computeVertexNormals(); else g.setAttribute('normal', new THREE.Float32BufferAttribute(p, 3)); return g;
}
/** drop triangles for which test(centroid) is false */
export function cut(g, test) { const P = g.attributes.position, I = g.index, out = []; for (let k = 0; k < I.count; k += 3) { const a = I.getX(k), b = I.getX(k + 1), c = I.getX(k + 2); if (test((P.getX(a) + P.getX(b) + P.getX(c)) / 3, (P.getY(a) + P.getY(b) + P.getY(c)) / 3, (P.getZ(a) + P.getZ(b) + P.getZ(c)) / 3)) out.push(a, b, c); } const used = new Map(), p = [], n = [], N = g.attributes.normal, idx = out.map((i) => { let k = used.get(i); if (k === undefined) { k = used.size; used.set(i, k); p.push(P.getX(i), P.getY(i), P.getZ(i)); n.push(N.getX(i), N.getY(i), N.getZ(i)); } return k; }); const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); r.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); r.setIndex(idx); return r; }

/** Smooth normals across edges flatter than `deg`, keep sharper ones. */
export function crease(geo, deg = 50) {
  const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, cnt = P.count, fn = [], map = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cosT = Math.cos((deg * Math.PI) / 180);
  for (let i = 0; i < cnt; i += 3) { a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, i + 1).sub(a); c.fromBufferAttribute(P, i + 2).sub(a); const n = b.clone().cross(c); fn.push(n); }
  const key = (i) => `${Math.round(P.getX(i) * 5e3)},${Math.round(P.getY(i) * 5e3)},${Math.round(P.getZ(i) * 5e3)}`;
  for (let i = 0; i < cnt; i++) { const k = key(i); let l = map.get(k); if (!l) map.set(k, (l = [])); l.push((i / 3) | 0); }
  const N = new Float32Array(cnt * 3), u = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < cnt; i++) { const f = fn[(i / 3) | 0]; u.copy(f).normalize(); w.set(0, 0, 0); for (const j of map.get(key(i))) { const q = fn[j], l = q.length(); if (l > 1e-12 && q.dot(u) / l > cosT) w.add(q); } if (w.lengthSq() < 1e-20) w.copy(u); w.normalize(); N[i * 3] = w.x; N[i * 3 + 1] = w.y; N[i * 3 + 2] = w.z; }
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  // weld again to save vertices
  const seen = new Map(), p = [], n = [], idx = []; for (let i = 0; i < cnt; i++) { const k = key(i) + '|' + Math.round(N[i * 3] * 50) + ',' + Math.round(N[i * 3 + 1] * 50) + ',' + Math.round(N[i * 3 + 2] * 50); let q = seen.get(k); if (q === undefined) { q = p.length / 3; seen.set(k, q); p.push(P.getX(i), P.getY(i), P.getZ(i)); n.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); } idx.push(q); }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); o.setIndex(idx); return o;
}
/** Extruded 2D outline with soft bevels, centred in depth; outline in XY, thickness in Z. */
export function plate(pts, depth, bevel, bseg = 2, deg = 50) {
  const s = new THREE.Shape(pts.map((q) => new THREE.Vector2(q[0], q[1]))), g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, depth - 2 * bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: bseg, curveSegments: 1, steps: 1 });
  g.translate(0, 0, -(depth - 2 * bevel) / 2); return crease(g, deg);
}
/** Round every corner of a polygon. radii: number or per-corner array. */
export function roundPoly(pts, radii, seg = 4) {
  const out = [], n = pts.length; for (let i = 0; i < n; i++) { const A = pts[(i + n - 1) % n], B = pts[i], C = pts[(i + 1) % n], r = Array.isArray(radii) ? radii[i] : radii; const u = [A[0] - B[0], A[1] - B[1]], v = [C[0] - B[0], C[1] - B[1]], lu = Math.hypot(...u), lv = Math.hypot(...v), d = Math.min(r, lu * 0.48, lv * 0.48); if (d < 1e-5) { out.push(B); continue; } const p = [B[0] + (u[0] / lu) * d, B[1] + (u[1] / lu) * d], q = [B[0] + (v[0] / lv) * d, B[1] + (v[1] / lv) * d]; for (let k = 0; k <= seg; k++) { const t = k / seg, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t; out.push([p[0] * a + B[0] * b + q[0] * c, p[1] * a + B[1] * b + q[1] * c]); } } return out;
}
export const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

/** Tiny plain box (12 triangles) for details too small to need a bevel. */
export const chip = (w, h, d) => new THREE.BoxGeometry(w, h, d);
/** Flat polygon in XY facing +z. */
export function flat(pts) { const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map((q) => new THREE.Vector2(q[0], q[1]))), 1); return g; }
