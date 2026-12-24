// node tests/items.test.mjs : props and Nap stay finite, bounded, on budget, and the right size.
import * as THREE from 'three';
import { makePath } from '../js/sim/path.js';
import { createItems } from '../js/gfx/items.js';
import { createNap } from '../js/gfx/nap.js';
import { REST } from '../js/gfx/items_props.js';

let bad = 0; const check = (ok, msg) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
const path = makePath(3), kinds = ['pillows', 'clock', 'books', 'hedge', 'stream', 'laundry', 'branch', 'banner', 'toast'], duck = new Set(['laundry', 'branch', 'banner', 'toast']);
const camAt = (rs) => { const a = path.at(rs - 5.2, 0, 2.7); return new THREE.Vector3(a.x, a.y, a.z); };

/* ---- sizes at rest ---- */
const SKIP = new Set(['bollard', 'chevron', 'arrowUp', 'arrowDown', 'glow', 'blob', 'water', 'coin']);
function bounds(items, s) { // course-local box of the solid parts within the path
  const F = new THREE.Matrix4(), p = path.at(s), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(path.pitch(s), path.yaw(s), 0, 'YXZ')); F.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1)).invert(); const v = new THREE.Vector3(), m = new THREE.Matrix4(), all = new THREE.Box3(), mid = new THREE.Box3(); items.root.updateMatrixWorld(true);
  const eat = (P, M, n = P.count) => { for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M).applyMatrix4(F); all.expandByPoint(v); if (Math.abs(v.x) < 1.7) mid.expandByPoint(v); } };
  for (const [name, o] of Object.entries(items.pools)) { if (SKIP.has(name)) continue; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); eat(o.geometry.attributes.position, m); } }
  const c = items.cloth.mesh; if (c.visible) { let n = 0; for (const s2 of items.cloth.all) if (s2.on) for (const k of s2.c) n += k.verts; eat(c.geometry.attributes.position, c.matrixWorld, n); } return { all, mid };
}
for (const kind of kinds) {
  if (kind === 'stream') continue; const [h, len] = REST[kind], items = createItems(new THREE.Scene(), { path, quality: 'high' }), s = 90, sim = { items: [{ id: 1, kind, s, len, h, state: 'ahead', seed: 5 }], runner: { s: s - 8.5, y: 0, crouch: 0, speed: 0 } }; let lo = 9, hi = -9, z0 = 9, z1 = -9, t = 0;
  for (let i = 0; i < 480; i++) { t += 1 / 60; items.update(1 / 60, t, sim, { s: s - 8.5, camPos: camAt(s - 8.5) }); if (i > 120 && i % 12 === 0) { const b = bounds(items, s); lo = Math.min(lo, b.mid.min.y); hi = Math.max(hi, b.all.max.y); z0 = Math.min(z0, -b.mid.max.z); z1 = Math.max(z1, -b.mid.min.z); } }
  if (duck.has(kind)) check(Math.abs(lo - h) < 0.045, `${kind}: lowest point over the path ${lo.toFixed(3)} (clearance ${h})`); else { check(Math.abs(hi - h) < 0.04, `${kind}: top ${hi.toFixed(3)} (h ${h})`); check(z0 > -0.04 && z1 < len + 0.04, `${kind}: depth ${z0.toFixed(3)}..${z1.toFixed(3)} (len ${len})`); }
}

/* ---- five minutes of running ---- */
for (const quality of ['high', 'low']) {
  const scene = new THREE.Scene(), items = createItems(scene, { path, quality }), nap = createNap(scene, { quality }), rnd = (() => { let a = 7; return () => ((a = (a * 16807) % 2147483647) / 2147483647); })();
  const list = [], sim = { items: list, runner: { s: 0, y: 0, crouch: 0, speed: 6 }, nap: { gap: 26 } }; let next = 20, id = 0, t = 0, mxD = 0, mxT = 0, nD = 0, nT = 0, tI = 0, tN = 0, frames = 0, worst = 0, spikes = 0, finite = true, mxLive = 0, kids = 0; const cam = new THREE.Vector3(), count = () => { let n = 0; scene.traverse(() => n++); return n; }; kids = count();
  for (let f = 0; f < 300 * 60; f++) {
    const r = sim.runner, dt = 1 / 60; t += dt; r.speed = 4 + 4 * (0.5 + 0.5 * Math.sin(t * 0.1)); r.s += r.speed * dt; while (next < r.s + 85) { const k = kinds[(rnd() * kinds.length) | 0]; list.push({ id: ++id, kind: k, s: next, len: k === 'stream' ? 1.3 + 0.4 * rnd() : REST[k][1], h: REST[k][0], state: 'ahead', seed: id }); for (let c = 0; c < 4; c++) list.push({ id: ++id, kind: 'sun', type: 'coin', s: next + 4 + c * 1.5, len: 0.3, h: 1, state: 'ahead', seed: id }); next += 13 + rnd() * 8; }
    r.crouch = 0; for (const it of list) { const d = it.s - r.s; if (duck.has(it.kind) && Math.abs(d) < 1.5) r.crouch = 1; if (it.state === 'ahead' && d < 0.1) it.state = it.kind === 'sun' ? 'taken' : it.seed % 3 === 0 ? 'hit' : 'cleared'; } while (list.length && list[0].s < r.s - 8) list.shift(); r.y = 0;
    sim.nap.gap = Math.max(0, 14 + 15 * Math.sin(t * 0.21)); const c = path.at(r.s - 5.2, 0, 2.7); cam.set(c.x, c.y, c.z); const view = { s: r.s, speed: r.speed, camPos: cam, aspect: 1.78, lookBack: t % 60 > 52 };
    const a = performance.now(); items.update(dt, t, sim, view); const b = performance.now(); nap.update(dt, t, sim.nap, view, path); const e = performance.now(); if (f > 300) { tI += b - a; tN += e - b; frames++; worst = Math.max(worst, e - a); if (e - a > 3) spikes++; }
    mxD = Math.max(mxD, items.stats.drawCalls); mxT = Math.max(mxT, items.stats.tris); nD = Math.max(nD, nap.stats.drawCalls); nT = Math.max(nT, nap.stats.tris); mxLive = Math.max(mxLive, items.live.length);
    if (f % 30 === 0) scene.traverse((o) => { if (o.isInstancedMesh) { for (let i = 0; i < o.count * 16; i++) if (!Number.isFinite(o.instanceMatrix.array[i])) finite = false; } else if (o.isMesh && o.visible) { const P = o.geometry.attributes.position.array; for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i])) finite = false; } });
  }
  check(finite, `${quality}: every transform finite over 5 min (${Math.round(sim.runner.s)} m, ${id} items)`); check(mxLive < 64 && count() === kids, `${quality}: pools bounded (max live ${mxLive}, no objects added)`);
  check(mxD <= 26 && mxT <= (quality === 'high' ? 45000 : 35000), `${quality}: items max ${mxD} draw calls, ${mxT} tris`); check(nD <= 14 && nT <= (quality === 'high' ? 30000 : 16500), `${quality}: nap max ${nD} draw calls, ${nT} tris`);
  check(tI / frames < 0.6 && tN / frames < 0.6, `${quality}: update avg items ${(tI / frames).toFixed(3)} ms, nap ${(tN / frames).toFixed(3)} ms, worst ${worst.toFixed(1)} ms, ${spikes} of ${frames} frames over 3 ms`);
  items.reset(path); check(items.live.length === 0, `${quality}: reset clears`);
}
console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
