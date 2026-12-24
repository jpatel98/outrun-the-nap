// One dynamic mesh made of bendy tubes. Every ring of a tube is a bone (3x4 matrix); each vertex rides on its ring.
// Cheap enough to skin on the CPU, so elbows, knees, waist and cloth bend smoothly without a SkinnedMesh.
import * as THREE from 'three';
export class Soft {
  constructor() { this.L = []; this.N = []; this.C = []; this.B = []; this.I = []; this.bones = 0; }
  // rows: number of rings; y(i) rest height; pos(i,a) -> [x, dy, z]; col(i,a) -> rgb. Rings with equal y give crisp colour edges.
  tube({ rows, seg, y, pos, col, angles }) {
    const b0 = this.bones, v0 = this.L.length / 3, A = angles ?? Array.from({ length: seg + 1 }, (_, j) => (j / seg) * Math.PI * 2), m = A.length, g = [];
    for (let i = 0; i < rows; i++) for (let j = 0; j < m; j++) g.push(pos(i, A[j]));
    const G = (i, j) => { const p = g[i * m + j]; return [p[0], y(i) + p[1], p[2]]; }, flip = y(rows - 1) < y(0) ? -1 : 1, far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-5;
    for (let i = 0; i < rows; i++) for (let j = 0; j < m; j++) {
      const p = G(i, j); let ju = j, jd = j, iu = i, id = i, q;
      const wrap = (k) => (k < 0 ? k + m - 1 : k >= m ? k - m + 1 : k);
      for (let s = 1; s < 4; s++) { q = wrap(j + s); if (far(G(i, q), p)) { ju = q; break; } } for (let s = 1; s < 4; s++) { q = wrap(j - s); if (far(G(i, q), p)) { jd = q; break; } }
      while (iu + 1 < rows && !far(G(iu, j), p)) iu++; while (id > 0 && !far(G(id, j), p)) id--;
      const a = G(i, ju), b = G(i, jd), c = G(iu, j), d = G(id, j), ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
      // angle 0 = +x, pi/2 = +z; outward = v x u
      let nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux, l = Math.hypot(nx, ny, nz);
      if (l < 1e-10) { nx = 0; ny = i > rows / 2 ? 1 : -1; nz = 0; l = 1; }
      nx *= flip; ny *= flip; nz *= flip; if (l === 1 && nx === 0 && nz === 0) ny *= flip;
      this.L.push(...g[i * m + j]); this.N.push(nx / l, ny / l, nz / l); this.B.push(b0 + i); const k = col(i, A[j]); this.C.push(k[0], k[1], k[2]);
    }
    for (let i = 0; i + 1 < rows; i++) for (let j = 0; j + 1 < m; j++) { const a = v0 + i * m + j, b = a + m; if (flip > 0) this.I.push(a, b, a + 1, a + 1, b, b + 1); else this.I.push(a, a + 1, b, a + 1, b + 1, b); }
    this.bones += rows; return { b0, rows, v0, m };
  }
  build(material) {
    const n = this.L.length / 3; this.n = n; this.L = new Float32Array(this.L); this.N = new Float32Array(this.N); this.B = new Uint16Array(this.B); this.M = new Float32Array(this.bones * 12);
    const g = new THREE.BufferGeometry(); this.pos = new Float32Array(n * 3); this.nor = new Float32Array(n * 3);
    this.pa = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage); this.na = new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pa); g.setAttribute('normal', this.na); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.C), 3)); g.setIndex(this.I);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 2.2); this.C = this.I = null;
    this.mesh = new THREE.Mesh(g, material); this.mesh.frustumCulled = false; return this.mesh;
  }
  // ring frame: x axis, y axis (towards the root), z axis, origin. sx/sz scale the ring.
  set(b, x, y, z, p, sx = 1, sz = 1, sy = 1) {
    const M = this.M, o = b * 12; M[o] = x.x * sx; M[o + 1] = x.y * sx; M[o + 2] = x.z * sx; M[o + 3] = y.x * sy; M[o + 4] = y.y * sy; M[o + 5] = y.z * sy; M[o + 6] = z.x * sz; M[o + 7] = z.y * sz; M[o + 8] = z.z * sz; M[o + 9] = p.x; M[o + 10] = p.y; M[o + 11] = p.z;
  }
  skin() {
    const { L, N, B, M, pos, nor, n } = this;
    for (let v = 0, i = 0; v < n; v++, i += 3) {
      const o = B[v] * 12, x = L[i], y = L[i + 1], z = L[i + 2], a = N[i], b = N[i + 1], c = N[i + 2];
      const m0 = M[o], m1 = M[o + 1], m2 = M[o + 2], m3 = M[o + 3], m4 = M[o + 4], m5 = M[o + 5], m6 = M[o + 6], m7 = M[o + 7], m8 = M[o + 8];
      pos[i] = m0 * x + m3 * y + m6 * z + M[o + 9]; pos[i + 1] = m1 * x + m4 * y + m7 * z + M[o + 10]; pos[i + 2] = m2 * x + m5 * y + m8 * z + M[o + 11];
      nor[i] = m0 * a + m3 * b + m6 * c; nor[i + 1] = m1 * a + m4 * b + m7 * c; nor[i + 2] = m2 * a + m5 * b + m8 * c;
    }
    this.pa.needsUpdate = true; this.na.needsUpdate = true;
  }
}
