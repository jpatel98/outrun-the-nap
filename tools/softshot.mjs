// A tiny software renderer: draws a three.js scene to a PNG in plain Node, so you can LOOK at your work.
// import { shot } from '../tools/softshot.mjs';  shot(scene, camera, '/tmp/a.png', { w: 960, h: 540 });
// Supports Mesh / InstancedMesh (matrix+colour) / Points / Sprite, colour + vertexColors + DataTexture map, emissive,
// Hemisphere/Ambient/Directional lights, fog, opacity, Lambert-style shading with smooth normals. No shadows, no custom shaders:
// for a ShaderMaterial set object.userData.softColor = 0xRRGGBB (flat) or object.userData.soft = (localPos /*{x,y,z}*/) => [r,g,b] linear;
// without either it is skipped. scene.background may be a Color.
import * as THREE from 'three';
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const srgb = (c) => { c = c < 0 ? 0 : c > 1 ? 1 : c; return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; };
export function png(path, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const ch = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; };
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 2;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', hd), ch('IDAT', deflateSync(raw)), ch('IEND', Buffer.alloc(0))]));
}
export function shot(scene, camera, path, { w = 960, h = 540, ss = 2, exposure = 1 } = {}) {
  const W = w * ss, H = h * ss, col = new Float32Array(W * H * 3), dep = new Float32Array(W * H).fill(Infinity);
  if (camera.isPerspectiveCamera) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
  scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
  const bg = scene.background?.isColor ? scene.background : new THREE.Color(0.35, 0.6, 0.9);
  for (let i = 0; i < W * H; i++) { col[i * 3] = bg.r; col[i * 3 + 1] = bg.g; col[i * 3 + 2] = bg.b; }
  const view = new THREE.Matrix4().copy(camera.matrixWorld).invert(), proj = camera.projectionMatrix, near = camera.near;
  const amb = [0, 0, 0], hemis = [], dirs = [], v = new THREE.Vector3(), u = new THREE.Vector3();
  scene.traverseVisible((o) => {
    if (o.isHemisphereLight) hemis.push(o); else if (o.isAmbientLight) { amb[0] += o.color.r * o.intensity; amb[1] += o.color.g * o.intensity; amb[2] += o.color.b * o.intensity; }
    else if (o.isDirectionalLight) { v.setFromMatrixPosition(o.matrixWorld); u.setFromMatrixPosition(o.target.matrixWorld); const d = v.clone().sub(u).normalize(); dirs.push([d, o.color, o.intensity]); }
  });
  const light = (nx, ny, nz, out) => {
    let r = amb[0], g = amb[1], b = amb[2];
    for (const q of hemis) { const k = ny * 0.5 + 0.5, a = q.groundColor, c = q.color; r += (a.r + (c.r - a.r) * k) * q.intensity; g += (a.g + (c.g - a.g) * k) * q.intensity; b += (a.b + (c.b - a.b) * k) * q.intensity; }
    for (const [d, c, i] of dirs) { const k = Math.max(0, nx * d.x + ny * d.y + nz * d.z) * i; r += c.r * k; g += c.g * k; b += c.b * k; }
    out[0] = r / Math.PI; out[1] = g / Math.PI; out[2] = b / Math.PI;
  };
  const fog = scene.fog, fogF = (d) => !fog ? 0 : fog.isFogExp2 ? 1 - Math.exp(-((fog.density * d) ** 2)) : Math.min(1, Math.max(0, (d - fog.near) / (fog.far - fog.near)));
  const L = [0, 0, 0];
  const put = (px, z, r, g, b, a, dw, add) => { const i = px * 3; if (add) { col[i] += r * a; col[i + 1] += g * a; col[i + 2] += b * a; } else { col[i] += (r - col[i]) * a; col[i + 1] += (g - col[i + 1]) * a; col[i + 2] += (b - col[i + 2]) * a; } if (dw) dep[px] = z; };
  function tri(A, B, Cc, a, dw, dt, add) { // vertices {X,Y,Z(view dist),iw,r,g,b}
    const area = (B.X - A.X) * (Cc.Y - A.Y) - (B.Y - A.Y) * (Cc.X - A.X); if (Math.abs(area) < 1e-9) return;
    const x0 = Math.max(0, Math.ceil(Math.min(A.X, B.X, Cc.X))), x1 = Math.min(W - 1, Math.floor(Math.max(A.X, B.X, Cc.X)));
    const y0 = Math.max(0, Math.ceil(Math.min(A.Y, B.Y, Cc.Y))), y1 = Math.min(H - 1, Math.floor(Math.max(A.Y, B.Y, Cc.Y)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const w0 = ((B.X - x) * (Cc.Y - y) - (B.Y - y) * (Cc.X - x)) / area, w1 = ((Cc.X - x) * (A.Y - y) - (Cc.Y - y) * (A.X - x)) / area, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const iw = w0 * A.iw + w1 * B.iw + w2 * Cc.iw, z = 1 / iw, px = y * W + x; if (dt && z >= dep[px]) continue;
      const p0 = w0 * A.iw * z, p1 = w1 * B.iw * z, p2 = w2 * Cc.iw * z;
      put(px, z, A.r * p0 + B.r * p1 + Cc.r * p2, A.g * p0 + B.g * p1 + Cc.g * p2, A.b * p0 + B.b * p1 + Cc.b * p2, a, dw, add);
    }
  }
  const items = [];
  scene.traverseVisible((o) => { if ((o.isMesh || o.isPoints || o.isSprite) && o.layers.test(camera.layers)) { const m = Array.isArray(o.material) ? o.material[0] : o.material; v.setFromMatrixPosition(o.matrixWorld).applyMatrix4(view); items.push({ o, t: m.transparent ? 1 : 0, r: o.renderOrder, z: -v.z }); } });
  items.sort((a, b) => a.t - b.t || a.r - b.r || (a.t ? b.z - a.z : a.z - b.z));
  const M = new THREE.Matrix4(), IM = new THREE.Matrix4(), N = new THREE.Matrix3(), P = new THREE.Vector3(), Nn = new THREE.Vector3(), IC = new THREE.Color();
  const project = (q) => { const c = proj.elements, d = -q.z; q.iw = 1 / d; q.X = ((c[0] * q.x + c[8] * q.z) / d * 0.5 + 0.5) * W; q.Y = (0.5 - (c[5] * q.y + c[9] * q.z) / d * 0.5) * H; };
  const lerp = (a, b, k) => { const r = {}; for (const f of ['x', 'y', 'z', 'r', 'g', 'b']) r[f] = a[f] + (b[f] - a[f]) * k; return r; };
  let tris = 0;
  for (const { o } of items) {
    if (o.isPoints || o.isSprite) {
      const m = o.material, add = m.blending === THREE.AdditiveBlending; const n = o.isSprite ? 1 : Math.min(o.geometry.attributes.position.count, o.geometry.drawRange.count);
      const pa = o.isSprite ? null : o.geometry.attributes.position, ca = o.isSprite ? null : o.geometry.attributes.color, base = m.color ?? new THREE.Color(o.userData.softColor ?? 0xffffff);
      for (let i = 0; i < n; i++) {
        if (pa) P.fromBufferAttribute(pa, i); else P.set(0, 0, 0); P.applyMatrix4(o.matrixWorld).applyMatrix4(view); if (-P.z < near) continue;
        const q = { x: P.x, y: P.y, z: P.z }; project(q); const sz = o.isSprite ? o.getWorldScale(u).x : (o.geometry.attributes.size?.getX(i) ?? m.size ?? 0.1);
        const R = Math.min(200, sz * 0.5 * proj.elements[5] * H * 0.5 / -P.z), r = base.r * (ca ? ca.getX(i) : 1), g = base.g * (ca ? ca.getY(i) : 1), b = base.b * (ca ? ca.getZ(i) : 1);
        for (let y = Math.max(0, Math.floor(q.Y - R)); y <= Math.min(H - 1, q.Y + R); y++) for (let x = Math.max(0, Math.floor(q.X - R)); x <= Math.min(W - 1, q.X + R); x++) { const d = Math.hypot(x - q.X, y - q.Y) / (R || 1); if (d > 1) continue; const px = y * W + x; if (-P.z < dep[px]) put(px, 0, r, g, b, (m.opacity ?? 1) * (1 - d * d), false, add); }
      }
      continue;
    }
    const geo = o.geometry, pos = geo.attributes.position, nor = geo.attributes.normal, vc = geo.attributes.color, uv = geo.attributes.uv, idx = geo.index;
    const mats = Array.isArray(o.material) ? o.material : [o.material], cnt = idx ? idx.count : pos.count;
    const groups = Array.isArray(o.material) && geo.groups.length ? geo.groups : [{ start: geo.drawRange.start, count: Math.min(cnt - geo.drawRange.start, geo.drawRange.count), materialIndex: 0 }];
    const inst = o.isInstancedMesh ? o.count : 1;
    for (let ii = 0; ii < inst; ii++) {
      M.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(ii, IM); M.multiply(IM); } if (o.isInstancedMesh && o.instanceColor) o.getColorAt(ii, IC); else IC.setRGB(1, 1, 1);
      if (Math.abs(M.determinant()) < 1e-12) continue;
      if (geo.boundingSphere === null) geo.computeBoundingSphere(); P.copy(geo.boundingSphere.center).applyMatrix4(M).applyMatrix4(view); if (P.z - geo.boundingSphere.radius * M.getMaxScaleOnAxis() > -near) continue;
      N.getNormalMatrix(M); const flip = M.determinant() < 0;
      for (const gr of groups) {
        const m = mats[gr.materialIndex] ?? mats[0]; if (!m || m.visible === false) continue;
        const custom = m.isShaderMaterial && !m.isMeshStandardMaterial; if (custom && !o.userData.soft && o.userData.softColor === undefined) continue;
        const mc = custom ? new THREE.Color(o.userData.softColor ?? 0xffffff) : m.color ?? new THREE.Color(1, 1, 1), basic = m.isMeshBasicMaterial || custom, em = m.emissive, ei = m.emissiveIntensity ?? 1, map = m.map?.image?.data ? m.map : null;
        const cache = new Map();
        const vert = (i) => {
          let c = cache.get(i); if (c) return c;
          P.fromBufferAttribute(pos, i); let r = mc.r * IC.r, g = mc.g * IC.g, b = mc.b * IC.b;
          if (o.userData.soft) [r, g, b] = o.userData.soft(P);
          if (m.vertexColors && vc) { r *= vc.getX(i); g *= vc.getY(i); b *= vc.getZ(i); }
          if (map && uv) { const im = map.image, uu = uv.getX(i) * map.repeat.x + map.offset.x, vv = uv.getY(i) * map.repeat.y + map.offset.y, X = Math.floor((uu - Math.floor(uu)) * im.width) % im.width, Y = Math.floor((vv - Math.floor(vv)) * im.height) % im.height, st = im.data.length / (im.width * im.height), k = (Y * im.width + X) * st; const f = (q) => Math.pow(q / 255, 2.2); r *= f(im.data[k]); g *= f(im.data[k + 1]); b *= f(im.data[k + 2]); }
          P.applyMatrix4(M).applyMatrix4(view);
          c = { x: P.x, y: P.y, z: P.z, r, g, b, i }; cache.set(i, c); return c;
        };
        const shade = (c, fn, back) => {
          const q = { ...c }; if (basic) { q.r = c.r; q.g = c.g; q.b = c.b; } else {
            if (fn) Nn.copy(fn); else Nn.fromBufferAttribute(nor, c.i).applyMatrix3(N).normalize(); if (back) Nn.negate();
            light(Nn.x, Nn.y, Nn.z, L); q.r = c.r * L[0]; q.g = c.g * L[1]; q.b = c.b * L[2]; if (em) { q.r += em.r * ei; q.g += em.g * ei; q.b += em.b * ei; }
          }
          if (fog && m.fog !== false) { const f = fogF(-c.z); q.r += (fog.color.r - q.r) * f; q.g += (fog.color.g - q.g) * f; q.b += (fog.color.b - q.b) * f; } return q;
        };
        const alpha = m.transparent ? m.opacity : 1, add = m.blending === THREE.AdditiveBlending;
        for (let k = gr.start; k < Math.min(gr.start + gr.count, cnt); k += 3) {
          const ia = idx ? idx.getX(k) : k, ib = idx ? idx.getX(k + 1) : k + 1, ic = idx ? idx.getX(k + 2) : k + 2; let a = vert(ia), b = vert(ib), c = vert(ic);
          if (a.z > -near && b.z > -near && c.z > -near) continue;
          const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z, bx = c.x - a.x, by = c.y - a.y, bz = c.z - a.z; let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          let front = nx * -a.x + ny * -a.y + nz * -a.z > 0; if (flip) front = !front;
          if (!front && m.side === THREE.FrontSide) continue; if (front && m.side === THREE.BackSide) continue;
          let fn = null; if (!nor || m.flatShading) { const inv = u.set(nx, ny, nz).normalize(); fn = inv.clone().transformDirection(camera.matrixWorld); if (flip) fn.negate(); }
          const back = !front;
          let poly = [shade(a, fn, back), shade(b, fn, back), shade(c, fn, back)];
          if (poly.some((q) => q.z > -near)) { const out = []; for (let i = 0; i < 3; i++) { const p = poly[i], q = poly[(i + 1) % 3], pi = p.z <= -near, qi = q.z <= -near; if (pi) out.push(p); if (pi !== qi) out.push(lerp(p, q, (-near - p.z) / (q.z - p.z))); } poly = out; }
          for (const q of poly) project(q);
          for (let i = 1; i + 1 < poly.length; i++) { tri(poly[0], poly[i], poly[i + 1], alpha, m.depthWrite !== false && alpha > 0.98 || (m.transparent && m.depthWrite !== false), m.depthTest !== false, add); tris++; }
        }
      }
    }
  }
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let t = 0; for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) t += srgb(col[((y * ss + j) * W + x * ss + i) * 3 + c] * exposure); rgb[(y * w + x) * 3 + c] = Math.round((t / (ss * ss)) * 255); }
  png(path, w, h, rgb); return { tris, items: items.length };
}
