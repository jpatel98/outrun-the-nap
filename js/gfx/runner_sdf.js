// Small modelling kit for the runner: signed-distance shapes -> smooth meshes (surface nets), ribbons, merging.
import * as THREE from 'three';

export const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
export const mixc = (a, b, k) => { k = k < 0 ? 0 : k > 1 ? 1 : k; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; };
export const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const sstep = (a, b, x) => { x = (x - a) / (b - a); x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };

// ---- distance functions
export const ell = (cx, cy, cz, rx, ry, rz) => (x, y, z) => {
  x = (x - cx) / rx; y = (y - cy) / ry; z = (z - cz) / rz;
  const k0 = Math.sqrt(x * x + y * y + z * z), a = x / rx, b = y / ry, c = z / rz, k1 = Math.sqrt(a * a + b * b + c * c);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};
export const cone = (a, b, r1, r2) => { // tapered capsule
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], l2 = bx * bx + by * by + bz * bz, rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  return (px, py, pz) => {
    px -= a[0]; py -= a[1]; pz -= a[2];
    const y = px * bx + py * by + pz * bz, z = y - l2, qx = px * l2 - bx * y, qy = py * l2 - by * y, qz = pz * l2 - bz * y;
    const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2, k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
  };
};
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export const union = (fs, k) => (x, y, z) => { let d = fs[0](x, y, z); for (let i = 1; i < fs.length; i++) d = smin(d, fs[i](x, y, z), k); return d; };
// chain of tapered capsules with a bounding sphere, for hair locks and fingers
export function chain(pts, rad) {
  const cs = []; let cx = 0, cy = 0, cz = 0;
  for (const p of pts) { cx += p[0] / pts.length; cy += p[1] / pts.length; cz += p[2] / pts.length; }
  let R = 0; pts.forEach((p, i) => { R = Math.max(R, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) + rad[i]); });
  for (let i = 0; i + 1 < pts.length; i++) cs.push(cone(pts[i], pts[i + 1], rad[i], rad[i + 1]));
  const f = (x, y, z) => { let d = cs[0](x, y, z); for (let i = 1; i < cs.length; i++) d = Math.min(d, cs[i](x, y, z)); return d; };
  f.b = [cx, cy, cz, R]; return f;
}
export const clump = (fs, k) => (x, y, z) => {
  let d = 1e3;
  for (const f of fs) {
    if (f.b) { const lb = Math.hypot(x - f.b[0], y - f.b[1], z - f.b[2]) - f.b[3]; if (lb > d + k) continue; }
    d = d > 1e2 ? f(x, y, z) : smin(d, f(x, y, z), k);
  }
  return d;
};

// ---- surface nets. color(x,y,z,nx,ny,nz,ao) -> [r,g,b] linear
export function meshSDF(f, { min, max, cell, color, ao = 0.03, aoMin = 0.45 }) {
  min = min.map((v) => v - cell * 1.5); max = max.map((v) => v + cell * 1.5);
  const n = [0, 1, 2].map((i) => Math.ceil((max[i] - min[i]) / cell) + 1), [nx, ny, nz] = n, val = new Float32Array(nx * ny * nz), B = 4;
  const X = (i) => min[0] + i * cell, Y = (i) => min[1] + i * cell, Z = (i) => min[2] + i * cell;
  for (let bz = 0; bz < nz; bz += B) for (let by = 0; by < ny; by += B) for (let bx = 0; bx < nx; bx += B) {
    const h = (B - 1) / 2, dc = f(X(bx + h), Y(by + h), Z(bz + h)), skip = Math.abs(dc) > cell * (h + 1) * 1.7320508 * 1.35;
    for (let k = bz; k < Math.min(nz, bz + B); k++) for (let j = by; j < Math.min(ny, by + B); j++) for (let i = bx; i < Math.min(nx, bx + B); i++) val[(k * ny + j) * nx + i] = skip ? dc : f(X(i), Y(j), Z(k));
  }
  const map = new Int32Array(nx * ny * nz).fill(-1), P = [], N = [], C = [], I = [], e = cell * 0.3;
  const at = (i, j, k) => (k * ny + j) * nx + i, cv = new Float32Array(8);
  const grad = (x, y, z, o) => {
    const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d = f(x + e, y + e, z + e);
    o[0] = a - b - c + d; o[1] = -a - b + c + d; o[2] = -a + b - c + d; const l = Math.hypot(o[0], o[1], o[2]) || 1; o[0] /= l; o[1] /= l; o[2] /= l; return (a + b + c + d) / 4;
  };
  const g = [0, 0, 0], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k + 1 < nz; k++) for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    let m = 0; for (let c = 0; c < 8; c++) { const v = val[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]; cv[c] = v; if (v < 0) m |= 1 << c; }
    if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, q = 0;
    for (const [a, b] of E) if ((cv[a] < 0) !== (cv[b] < 0)) { const t = cv[a] / (cv[a] - cv[b]); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; q++; }
    let x = X(i + sx / q), y = Y(j + sy / q), z = Z(k + sz / q);
    for (let it = 0; it < 2; it++) { const d = Math.max(-cell * 0.4, Math.min(cell * 0.4, grad(x, y, z, g))); x -= g[0] * d; y -= g[1] * d; z -= g[2] * d; }
    grad(x, y, z, g); map[at(i, j, k)] = P.length / 3;
    let o = 0; for (let s = 1; s <= 2; s++) { const h = (ao * s) / 2; o += Math.max(0, Math.min(1, f(x + g[0] * h, y + g[1] * h, z + g[2] * h) / h)) / 2; }
    const oc = aoMin + (1 - aoMin) * o, c = color(x, y, z, g[0], g[1], g[2], o);
    P.push(x, y, z); N.push(g[0], g[1], g[2]); C.push(c[0] * oc, c[1] * oc, c[2] * oc);
  }
  const quad = (a, b, c, d, fl) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (fl) I.push(a, c, b, a, d, c); else I.push(a, b, c, a, c, d); };
  for (let k = 1; k + 1 < nz; k++) for (let j = 1; j + 1 < ny; j++) for (let i = 1; i + 1 < nx; i++) {
    const s = val[at(i, j, k)] < 0;
    if (s !== val[at(i + 1, j, k)] < 0) quad(map[at(i, j - 1, k - 1)], map[at(i, j, k - 1)], map[at(i, j, k)], map[at(i, j - 1, k)], !s);
    if (s !== val[at(i, j + 1, k)] < 0) quad(map[at(i - 1, j, k - 1)], map[at(i - 1, j, k)], map[at(i, j, k)], map[at(i, j, k - 1)], !s);
    if (s !== val[at(i, j, k + 1)] < 0) quad(map[at(i - 1, j - 1, k)], map[at(i, j - 1, k)], map[at(i, j, k)], map[at(i - 1, j, k)], !s);
  }
  return { P, N, C, I };
}

// project a point onto a surface: returns fn(x,y,z)->[px,py,pz,nx,ny,nz]
export const projector = (f, e = 0.003) => (x, y, z) => {
  let gx = 0, gy = 0, gz = 1;
  for (let i = 0; i < 6; i++) {
    const d = f(x, y, z); gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l; x -= gx * d; y -= gy * d; z -= gz * d;
  }
  return [x, y, z, gx, gy, gz];
};
// A raised, rounded strip that hugs a surface. pts: [[x,y,z]...]; w(t) half-width, h height; proj = projector
export function ribbon(pts, w, h, col, proj, { n = 10, seg = 5, closed = false, cap = true } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), out = { P: [], N: [], C: [], I: [] };
  const c = [], v = new THREE.Vector3(), T = new THREE.Vector3(), Nn = new THREE.Vector3(), S = new THREE.Vector3();
  const m = closed ? n : n + 1;
  for (let i = 0; i < m; i++) { curve.getPoint(i / n, v); c.push(proj ? proj(v.x, v.y, v.z) : [v.x, v.y, v.z, 0, 0, 1]); }
  for (let i = 0; i < m; i++) {
    const a = c[closed ? (i + m - 1) % m : Math.max(0, i - 1)], b = c[closed ? (i + 1) % m : Math.min(m - 1, i + 1)], p = c[i], t = i / n;
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(); Nn.set(p[3], p[4], p[5]); S.crossVectors(T, Nn).normalize(); Nn.crossVectors(S, T);
    let ww = typeof w === 'function' ? w(t) : w, hh = h; if (cap && !closed && (i === 0 || i === m - 1)) { ww *= 0.35; hh *= 0.3; }
    const cc = typeof col === 'function' ? col(t) : col;
    for (let j = 0; j <= seg; j++) {
      const q = (j / seg) * Math.PI, cs = Math.cos(q), sn = Math.sin(q), x = cs * ww, y = Math.pow(sn, 0.7) * hh - h * 0.35;
      out.P.push(p[0] + S.x * x + Nn.x * y, p[1] + S.y * x + Nn.y * y, p[2] + S.z * x + Nn.z * y);
      const nx = cs * hh, ny = sn * ww + 1e-4, l = Math.hypot(nx, ny); out.N.push((S.x * nx + Nn.x * ny) / l, (S.y * nx + Nn.y * ny) / l, (S.z * nx + Nn.z * ny) / l);
      const k = 0.82 + 0.18 * sn; out.C.push(cc[0] * k, cc[1] * k, cc[2] * k);
    }
  }
  const q = seg + 1; for (let i = 0; i < (closed ? m : m - 1); i++) for (let j = 0; j < seg; j++) { const a = i * q + j, b = ((i + 1) % m) * q + j; out.I.push(a, b, a + 1, a + 1, b, b + 1); }
  return out;
}
// Parametric dome patch over a surface: shape(r,a)->[u,v] in a 2D plane, place(u,v)->[x,y,z,nx,ny,nz]
export function dome(place, rx, ry, a0, a1, h, col, { nr = 5, na = 20, cx = 0, cy = 0 } = {}) {
  const out = { P: [], N: [], C: [], I: [] };
  for (let i = 0; i <= nr; i++) for (let j = 0; j <= na; j++) {
    const r = i / nr, a = a0 + ((a1 - a0) * j) / na, u = cx + Math.cos(a) * rx * r, v = cy + Math.sin(a) * ry * r, p = place(u, v), k = h * Math.sqrt(Math.max(0, 1 - r ** 4)) - h * 0.2;
    const tilt = r ** 4 * 0.9, q = place(u + Math.cos(a) * 0.01, v + Math.sin(a) * 0.01); let ox = q[0] - p[0], oy = q[1] - p[1], oz = q[2] - p[2]; const ol = Math.hypot(ox, oy, oz) || 1;
    const nx = p[3] + (ox / ol) * tilt, ny = p[4] + (oy / ol) * tilt, nz = p[5] + (oz / ol) * tilt, l = Math.hypot(nx, ny, nz), c = col(r, a, u, v);
    out.P.push(p[0] + p[3] * k, p[1] + p[4] * k, p[2] + p[5] * k); out.N.push(nx / l, ny / l, nz / l); out.C.push(...c);
  }
  const q = na + 1; for (let i = 0; i < nr; i++) for (let j = 0; j < na; j++) { const a = i * q + j, b = a + q; out.I.push(a, b, a + 1, a + 1, b, b + 1); }
  return fixWinding(out);
}
// make triangle winding agree with vertex normals
export function fixWinding(g) {
  const { P, N, I } = g;
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * (N[a] + N[b] + N[c]) + ny * (N[a + 1] + N[b + 1] + N[c + 1]) + nz * (N[a + 2] + N[b + 2] + N[c + 2]) < 0) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
  }
  return g;
}
export function cull(g, hidden) { // drop triangles whose three corners are all buried in another part
  const h = []; for (let i = 0; i < g.P.length; i += 3) h.push(hidden(g.P[i], g.P[i + 1], g.P[i + 2])); const I = []; for (let i = 0; i < g.I.length; i += 3) if (!(h[g.I[i]] && h[g.I[i + 1]] && h[g.I[i + 2]])) I.push(g.I[i], g.I[i + 1], g.I[i + 2]); g.I = I; return compact(g);
}
export function compact(g) { // drop vertices no triangle uses
  const map = new Map(), o = { P: [], N: [], C: [], I: [] };
  for (const i of g.I) { let k = map.get(i); if (k === undefined) { k = map.size; map.set(i, k); for (const f of ['P', 'N', 'C']) o[f].push(g[f][i * 3], g[f][i * 3 + 1], g[f][i * 3 + 2]); } o.I.push(k); }
  return o;
}
export function fromThree(geo, col) { // three geometry -> part with a colour (array or fn(x,y,z))
  const p = geo.attributes.position, n = geo.attributes.normal, out = { P: Array.from(p.array), N: Array.from(n.array), C: [], I: geo.index ? Array.from(geo.index.array) : [...Array(p.count).keys()] };
  for (let i = 0; i < p.count; i++) out.C.push(...(typeof col === 'function' ? col(p.getX(i), p.getY(i), p.getZ(i)) : col));
  return out;
}
export const mirrorX = (g) => { const o = { P: g.P.slice(), N: g.N.slice(), C: g.C, I: g.I.slice() }; for (let i = 0; i < o.P.length; i += 3) { o.P[i] *= -1; o.N[i] *= -1; } for (let i = 0; i < o.I.length; i += 3) { const t = o.I[i]; o.I[i] = o.I[i + 1]; o.I[i + 1] = t; } return o; };
export function toGeometry(...parts) {
  let nv = 0, ni = 0; for (const p of parts) { nv += p.P.length; ni += p.I.length; }
  const P = new Float32Array(nv), N = new Float32Array(nv), C = new Float32Array(nv), I = nv / 3 > 65535 ? new Uint32Array(ni) : new Uint16Array(ni); let a = 0, b = 0;
  for (const p of parts) { P.set(p.P, a); N.set(p.N, a); C.set(p.C, a); const o = a / 3; for (let i = 0; i < p.I.length; i++) I[b + i] = p.I[i] + o; a += p.P.length; b += p.I.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeBoundingSphere(); return g;
}
