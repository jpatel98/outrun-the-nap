// Small physics for props: a one-contact rigid body (enough for tumbling pillows and books), and verlet cloth.
import * as THREE from 'three';
import { clamp } from './items_geo.js';

const R = new THREE.Matrix4(), v3 = new THREE.Vector3(), dq = new THREE.Quaternion();
/** Rounded box tumbling over the ground. Positions are in the item's local frame, y up. */
export class Body {
  constructor(hx, hy, hz) { this.h = [hx, hy, hz]; this.p = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.w = new THREE.Vector3(); this.bounce = 0.3; this.mu = 0.6; this.impact = 0; this.rest = false; }
  set(x, y, z, rx = 0, ry = 0, rz = 0) { this.p.set(x, y, z); this.q.setFromEuler(EUL.set(rx, ry, rz, 'YXZ')); this.v.set(0, 0, 0); this.w.set(0, 0, 0); this.impact = 0; this.rest = false; return this; }
  kick(vx, vy, vz, wx, wy, wz) { this.v.set(vx, vy, vz); this.w.set(wx, wy, wz); this.rest = false; }
  step(dt, ground) {
    if (this.rest) return; const { p, v, w, q, h } = this;
    v.y -= 14 * dt; p.addScaledVector(v, dt); w.multiplyScalar(1 - 0.35 * dt);
    const a = w.length(); if (a > 1e-5) { dq.setFromAxisAngle(v3.copy(w).multiplyScalar(1 / a), a * dt); q.premultiply(dq).normalize(); }
    const e = R.makeRotationFromQuaternion(q).elements; let rx = 0, ry = 0, rz = 0; // support point: slides to the middle of a face as it comes flat
    for (let k = 0; k < 3; k++) { const c = -clamp(e[k * 4 + 1] * 7, -1, 1) * h[k]; rx += e[k * 4] * c; ry += e[k * 4 + 1] * c; rz += e[k * 4 + 2] * c; }
    const g = ground(p.z + rz), pen = g - (p.y + ry); this.impact = 0;
    if (pen > 0) {
      p.y += pen; const I = (h[0] ** 2 + h[1] ** 2 + h[2] ** 2) * 0.36; // scalar inertia per unit mass
      const vx = v.x + w.y * rz - w.z * ry, vy = v.y + w.z * rx - w.x * rz, vz = v.z + w.x * ry - w.y * rx;
      if (vy < 0) {
        const kn = 1 + (rx * rx + rz * rz) / I, jn = (-(1 + (vy < -0.7 ? this.bounce : 0)) * vy) / kn; this.impact = -vy;
        const vt = Math.hypot(vx, vz) || 1, kt = 1 + (ry * ry) / I, jt = Math.min(this.mu * jn, vt / kt), jx = (-vx / vt) * jt, jz = (-vz / vt) * jt;
        v.x += jx; v.y += jn; v.z += jz; w.x += (ry * jz - rz * jn) / I; w.y += (rz * jx - rx * jz) / I; w.z += (rx * jn - ry * jx) / I;
        w.multiplyScalar(1 - 2.2 * dt); v.x *= 1 - 1.2 * dt; v.z *= 1 - 1.2 * dt;
      }
      // lean towards the nearest flat side so that nothing balances on an edge
      let best = 0, bk = 1; for (let k = 0; k < 3; k++) { const t = Math.abs(e[k * 4 + 1]) / Math.sqrt(h[k]); if (t > best) { best = t; bk = k; } } const s = Math.sign(e[bk * 4 + 1]) || 1, ax = e[bk * 4] * s, az = e[bk * 4 + 2] * s; w.x -= az * 9 * dt; w.z += ax * 9 * dt;
      if (v.lengthSq() < 0.02 && w.lengthSq() < 0.03 && Math.hypot(ax, az) < 0.06) this.rest = true;
    }
  }
}
const EUL = new THREE.Euler();

/** Verlet cloth hung from a line. shape(u,v) -> [x,y] rest position (metres, y up); u 0..1 across, v 0..1 down. */
export class Cloth {
  constructor(nx, ny, shape, pinCols, sub) {
    this.nx = nx; this.ny = ny; this.n = nx * ny; const n = this.n; this.rest = new Float32Array(n * 3); this.p = new Float32Array(n * 3); this.o = new Float32Array(n * 3); this.pin = new Uint8Array(n); this.pinCols = pinCols; this.held = -1; this.free = false;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = shape(i / (nx - 1), j / (ny - 1)), k = (j * nx + i) * 3; this.rest[k] = q[0]; this.rest[k + 1] = q[1]; }
    const A = [], add = (a, b, s) => { const x = this.rest[a * 3] - this.rest[b * 3], y = this.rest[a * 3 + 1] - this.rest[b * 3 + 1]; A.push(a, b, Math.hypot(x, y), s); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (j + 1 < ny) add(k, k + nx, 0.5); if (i + 1 < nx) add(k, k + 1, 0.5); if (i + 1 < nx && j + 1 < ny) { add(k, k + nx + 1, 0.22); add(k + 1, k + nx, 0.22); } if (i + 2 < nx) add(k, k + 2, 0.06); if (j + 2 < ny) add(k, k + 2 * nx, 0.08); }
    this.c = Float32Array.from(A); this.sub = sub; this.vx = (nx - 1) * sub + 1; this.vy = (ny - 1) * sub + 1; this.verts = this.vx * this.vy; this.row = new Float32Array(this.vx * ny * 3); this.phase = 0;
    this.w = []; for (let k = 0; k < sub; k++) { const t = k / sub, t2 = t * t, t3 = t2 * t; this.w.push([-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]); }
    this.out = new Float32Array(this.verts * 3); this.reset(0);
  }
  reset(phase) { this.p.set(this.rest); this.phase = phase; for (let k = 0; k < this.n; k++) { const j = (k / this.nx) | 0; this.p[k * 3 + 2] = 0.05 * Math.sin(phase + this.rest[k * 3] * 5) * (j / (this.ny - 1)); } this.o.set(this.p); this.pin.fill(0); for (const i of this.pinCols) this.pin[i] = 1; this.free = false; this.held = -1; }
  release() { this.pin.fill(0); this.free = true; }
  /** hold {x,y,z}: grip point while dragged; cap {x,z,y0,y1,r}: the runner */
  step(dt, t, gust, cap, hold, ground) {
    const { p, o, n, pin, rest } = this, damp = this.free ? 0.988 : 0.975, g = -9.8 * dt * dt, ph = this.phase, fl = this.free ? 0.4 : 1;
    for (let k = 0, a = 0; k < n; k++, a += 3) {
      if (pin[k]) { p[a] = o[a] = rest[a]; p[a + 1] = o[a + 1] = rest[a + 1]; p[a + 2] = o[a + 2] = 0; continue; }
      const x = p[a], y = p[a + 1], z = p[a + 2], wz = (Math.sin(t * 2.1 + x * 2.6 + ph) + 0.6 * Math.sin(t * 3.7 - x * 4.1 + y * 3 + ph * 2)) * 1.5 * fl + gust, wx = Math.sin(t * 1.3 + y * 4 + ph) * 0.5 * fl;
      p[a] = x + (x - o[a]) * damp + wx * dt * dt; p[a + 1] = y + (y - o[a + 1]) * damp + g; p[a + 2] = z + (z - o[a + 2]) * damp + wz * dt * dt; o[a] = x; o[a + 1] = y; o[a + 2] = z;
    }
    if (hold) { const nx = this.nx, m = (nx - 1) >> 1; for (let i = m - 1; i <= m + 1; i++) { const a = i * 3, dx = (rest[a] - rest[m * 3]) * 0.55; p[a] += (hold.x + dx - p[a]) * 0.5; p[a + 1] += (hold.y - p[a + 1]) * 0.5; p[a + 2] += (hold.z - p[a + 2]) * 0.5; } }
    const c = this.c, len = c.length; for (let it = 0; it < 4; it++) for (let q = 0; q < len; q += 4) {
      const a = c[q] * 3, b = c[q + 1] * 3, dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, L = c[q + 2], s = c[q + 3]; if (s < 0.2 && d > L) continue; // the long springs only resist folding
      const pa = pin[c[q]], pb = pin[c[q + 1]]; if (pa && pb) continue; const f = ((d - L) / d) * s * (pa || pb ? 2 : 1), x = dx * f, y = dy * f, z = dz * f; if (!pa) { p[a] += x; p[a + 1] += y; p[a + 2] += z; } if (!pb) { p[b] -= x; p[b + 1] -= y; p[b + 2] -= z; }
    }
    if (cap || this.free) for (let k = 0, a = 0; k < n; k++, a += 3) {
      if (pin[k]) continue; if (cap && p[a + 1] < cap.y1 + 0.05 && p[a + 1] > cap.y0) { const dx = p[a] - cap.x, dz = p[a + 2] - cap.z, d2 = dx * dx + dz * dz; if (d2 < cap.r * cap.r) { const d = Math.sqrt(d2) || 1e-4, f = cap.r / d; p[a] = cap.x + dx * f; p[a + 2] = cap.z + (d < 1e-3 ? -cap.r : dz * f); } }
      if (this.free) { const gy = ground(p[a + 2]) + 0.025; if (p[a + 1] < gy) { p[a + 1] = gy; o[a] = p[a] - (p[a] - o[a]) * 0.4; o[a + 2] = p[a + 2] - (p[a + 2] - o[a + 2]) * 0.4; o[a + 1] = gy; } }
    }
  }
  /** Catmull-Rom upsample into `out` (item-local) */
  smooth() {
    const { nx, ny, vx, vy, sub, w, p, row, out } = this;
    for (let j = 0; j < ny; j++) for (let i = 0; i < vx; i++) { const c = Math.min(nx - 2, (i / sub) | 0), f = i - c * sub, d = (j * vx + i) * 3, b = j * nx; if (f === sub || f === 0) { const a = (b + c + (f ? 1 : 0)) * 3; row[d] = p[a]; row[d + 1] = p[a + 1]; row[d + 2] = p[a + 2]; continue; } const W = w[f], a1 = (b + c) * 3, a2 = a1 + 3, a0 = c > 0 ? a1 - 3 : a1, a3 = c < nx - 2 ? a2 + 3 : a2; for (let q = 0; q < 3; q++) row[d + q] = p[a0 + q] * W[0] + p[a1 + q] * W[1] + p[a2 + q] * W[2] + p[a3 + q] * W[3]; }
    for (let j = 0; j < vy; j++) { const c = Math.min(ny - 2, (j / sub) | 0), f = j - c * sub, W = f === sub || f === 0 ? null : w[f]; for (let i = 0; i < vx; i++) { const d = (j * vx + i) * 3; if (!W) { const a = ((c + (f ? 1 : 0)) * vx + i) * 3; out[d] = row[a]; out[d + 1] = row[a + 1]; out[d + 2] = row[a + 2]; continue; } const a1 = (c * vx + i) * 3, a2 = a1 + vx * 3, a0 = c > 0 ? a1 - vx * 3 : a1, a3 = c < ny - 2 ? a2 + vx * 3 : a2; for (let q = 0; q < 3; q++) out[d + q] = row[a0 + q] * W[0] + row[a1 + q] * W[1] + row[a2 + q] * W[2] + row[a3 + q] * W[3]; } }
  }
}
