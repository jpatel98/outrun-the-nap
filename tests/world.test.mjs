// Scenery soak test: 3 km at uneven speed per quality. Finite matrices, clear corridor, fixed pools, draw-call / triangle / build-time budgets.
import * as THREE from 'three';
import { makePath } from '../js/sim/path.js';
import { createEnv } from '../js/gfx/env.js';
import { createWorld } from '../js/gfx/world.js';
let bad = 0; const fail = (m) => { bad++; if (bad < 25) console.log('  FAIL', m); };
const LIMIT = { high: [70, 170000], med: [70, 150000], low: [70, 60000] }, V = new THREE.Vector3(), M = new THREE.Matrix4(), I = new THREE.Matrix4();
function toPath(path, p) { let s = -p.z, lat = 0; for (let i = 0; i < 4; i++) { const d = path.dx(s), l = Math.sqrt(1 + d * d); lat = ((p.x - path.x(s)) + d * (p.z + s)) / l; s = -p.z + (lat * d) / l; } return [s, lat, p.y - path.y(s)]; }
for (const quality of ['high', 'med', 'low']) {
  const seed = 3, path = makePath(seed), scene = new THREE.Scene(), env = createEnv(scene, { quality }), world = createWorld(scene, { path, quality, seed });
  const count = () => { const g = new Set(), m = new Set(); let o = 0; scene.traverse((x) => { o++; if (x.geometry) g.add(x.geometry); if (x.material) m.add(x.material); }); return `${o}/${g.size}/${m.size}`; };
  const p = path.at(0), view = { s: 0, x: p.x, y: p.y, z: p.z, speed: 0, napGap: 20, danger: 0, camPos: new THREE.Vector3() }, start = count(), times = []; let calls = 0, tris = 0, shadow = 0, avg = 0, n = 0, checked = 0, over = 9, frame = 0, trisAt = 0;
  const check = () => {
    for (const name in world.kinds) for (const L of [world.kinds[name].near, world.kinds[name].far]) if (L) {
      if (L.n > L.cap) fail(`${name} over capacity`); for (let i = 0; i < L.n * 16; i++) if (!Number.isFinite(L.mat.array[i])) { fail(`${name} matrix not finite`); break; }
      if (name === 'blob' || name === 'flutter') continue;
      for (let i = 0; i < L.n; i++) { if (Math.abs(L.aux[i * 8 + 7]) > 14 && name !== 'spoon') continue; I.fromArray(L.mat.array, i * 16); for (const m of L.meshes) { const q = m.geometry.attributes.position; for (let k = 0; k < q.count; k++) { V.fromBufferAttribute(q, k).applyMatrix4(I); if (Math.abs(V.x - view.x) > 200) continue; const [s, lat, h] = toPath(path, V); checked++; if (Math.abs(lat) < 2.2) { if (h < 4.5 && h > -0.5) { fail(`${quality} ${name} in the corridor at s ${s.toFixed(1)} lat ${lat.toFixed(2)} h ${h.toFixed(2)}`); k = 1e9; } else over = Math.min(over, h < 0 ? 9 : h); } } } }
    }
    for (const g of world.stats.pool) if (g.mesh.visible) { for (const a of [g.P, g.N, g.K]) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { fail('ground not finite'); break; } const P = g.P, o = g.L.oC; for (let c = 0; c < g.L.cells; c++) { const k = (o + c * g.L.cn * 2) * 3; V.set(P[k] + g.mesh.position.x, P[k + 1], P[k + 2] + g.mesh.position.z); const [, lat, h] = toPath(path, V); if (Math.abs(h) > 0.004 || Math.abs(lat) > 1.72) { fail(`paving off the path: lat ${lat} h ${h}`); break; } } }
  };
  let t = 0; while (view.s < 3000) {
    const dt = 1 / 60, sp = 5 + 4.5 * Math.sin(frame * 0.004); view.s += Math.max(0.2, sp) * dt * (frame % 50 === 0 ? 4 : 1); path.at(view.s, 0, 0, p); view.x = p.x; view.y = p.y; view.z = p.z; view.speed = sp; view.danger = 0.5 + 0.5 * Math.sin(frame * 0.002); view.camPos.set(p.x, p.y + 2.7, p.z + 5.2); t += dt * 1000;
    const a = performance.now(); world.update(dt, t, view); env.update(dt, t, view); times.push(performance.now() - a);
    if (frame % 20 === 0) { let c = 0, k = 0, sh = 0; scene.traverseVisible((o) => { if (!o.isMesh && !o.isPoints) return; c++; const g = o.geometry, i = g.index ? g.index.count : 0; k += (Math.min(i, g.drawRange.count) / 3) * (o.isInstancedMesh ? o.count : 1); if (o.castShadow) sh++; }); calls = Math.max(calls, c); if (k > tris) { tris = k; trisAt = view.s; } shadow = Math.max(shadow, sh); avg += k; n++; }
    if (frame % 1500 === 0) check();
    if (frame % 600 === 0 && world.biomeAt(view.s).index !== [0, 1, 2][Math.floor(Math.max(0, view.s) / 260) % 3] && Math.abs((view.s % 260) - 130) < 105) fail('biomeAt'); frame++;
  }
  check(); if (count() !== start) fail(`objects/geometries/materials changed: ${start} -> ${count()}`); const [mc, mt] = LIMIT[quality]; if (calls > mc) fail(`${quality}: ${calls} draw calls`); if (tris > mt) fail(`${quality}: ${Math.round(tris)} triangles at ${trisAt}`);
  const rest = times.slice(600).sort((a, b) => a - b), q = (k) => rest[Math.floor(k * (rest.length - 1))].toFixed(2); if (+q(0.995) > 4) fail(`${quality}: slow frames ${q(0.995)} ms`); // beyond that the machine's own hiccups show
  const r0 = performance.now(); world.reset(makePath(9)); console.log(`${quality}: draws ${calls} (+${shadow} shadow casters), triangles max ${Math.round(tris)} at s=${Math.round(trisAt)}, mean ${Math.round(avg / n)}; frame ms p50 ${q(0.5)} p99 ${q(0.99)} p99.5 ${q(0.995)} max ${q(1)}; reset ${(performance.now() - r0).toFixed(0)} ms; ${start} objects; lowest thing overhead ${over.toFixed(2)} m; vertices checked ${checked}; skipped ${world.stats.dropped}`);
  if (count() !== start) fail('reset leaks');
}
console.log(bad ? `world: ${bad} failures` : 'world: ok'); process.exit(bad ? 1 : 0);
