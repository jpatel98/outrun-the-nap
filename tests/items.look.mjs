// Renders the props and the Nap to /tmp/items/*.png. node tests/items.look.mjs [name filter]
import * as THREE from 'three';
import { mkdirSync } from 'node:fs';
import { shot } from '../tools/softshot.mjs';
import { makePath } from '../js/sim/path.js';
import { C } from '../js/config.js';
import { createItems } from '../js/gfx/items.js';
import { REST } from '../js/gfx/items_props.js';
import { noise } from '../js/gfx/items_geo.js';

mkdirSync('/tmp/items', { recursive: true });
export const path = makePath(3);
const LAND = { w: 960, h: 540, fov: 62 }, PORT = { w: 432, h: 936, fov: 74 };
export function stage({ night = 0 } = {}) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xffd2a0).lerp(new THREE.Color(0x3a2a70), night); scene.fog = new THREE.Fog(scene.background.clone(), 30, 90);
  scene.add(new THREE.HemisphereLight(0xdfeeff, 0xc89a6a, 2.3)); const sun = new THREE.DirectionalLight(0xffe0b0, 2.4); sun.position.set(-6, 9, -7); scene.add(sun); scene.add(sun.target);
  const geo = (la, lb, nx, y, colf, s0 = -40, s1 = 160, ds = 0.5) => { const p = [], c = [], idx = [], n = Math.round((s1 - s0) / ds), q = {}; for (let j = 0; j <= n; j++) for (let i = 0; i <= nx; i++) { const s = s0 + j * ds, l = la + ((lb - la) * i) / nx; path.at(s, l, y(l, s), q); p.push(q.x, q.y, q.z); const k = colf(l, s); c.push(k.r, k.g, k.b); } for (let j = 0; j < n; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true }), k = new THREE.Color();
  scene.add(new THREE.Mesh(geo(-1.7, 1.7, 12, () => 0, (l, s) => k.set(Math.abs(l) > 1.5 ? C.colors.pathEdge : C.colors.path).multiplyScalar(0.92 + 0.12 * noise(l * 3, s * 3, 1))), mat));
  scene.add(new THREE.Mesh(geo(-40, 40, 50, (l, s) => (Math.abs(l) < 1.8 ? -0.3 : -0.06 + Math.max(0, Math.abs(l) - 5) * 0.12 * (0.5 + noise(l * 0.2, s * 0.1, 3))), (l, s) => k.set(C.colors.grass).multiplyScalar(0.7 + 0.5 * noise(l * 0.8, s * 0.8, 1)), -40, 160, 1), mat));
  // busy background: bright round bushes and trees
  const bush = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshLambertMaterial(), 90), m = new THREE.Matrix4(), q = {}, cols = [0x4fbf6b, 0xff9ec4, 0xffc95a, 0x2f9e62, 0x8fdc6a, 0xff8a5a]; for (let i = 0; i < 90; i++) { const sd = i & 1 ? 1 : -1, s = -20 + i * 1.7, l = sd * (4.6 + 9 * noise(i, 1, 2)), r = 0.6 + 1.6 * noise(i, 5, 1); path.at(s, l, r * 0.5, q); m.makeScale(r, r * 0.9, r).setPosition(q.x, q.y, q.z); bush.setMatrixAt(i, m); bush.setColorAt(i, k.set(cols[i % 6])); } scene.add(bush);
  return scene;
}
export function runnerDummy(scene) { const g = new THREE.Group(), a = new THREE.MeshLambertMaterial({ color: 0xff6b4a }), b = new THREE.MeshLambertMaterial({ color: 0xd9a01f }); const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 6, 14), a); t.position.y = 1.08; const h = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), new THREE.MeshLambertMaterial({ color: 0xe0a078 })); h.position.y = 1.55; g.add(t, h); for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.6, 4, 10), b); l.position.set(s * 0.11, 0.42, 0); g.add(l); } scene.add(g); return g; }
export function camAt(rs, L, back = 5.2, up = 2.7) { const cam = new THREE.PerspectiveCamera(L.fov, L.w / L.h, 0.1, 400), a = path.at(rs - back, 0, up), b = path.at(rs + 7, 0, 1.1); cam.position.set(a.x, a.y, a.z); cam.lookAt(b.x, b.y, b.z); return cam; }
const want = process.argv[2] ?? '', ok = (n) => !want || new RegExp(want).test(n), save = (scene, cam, name, L, o = {}) => { if (!ok(name)) return; const r = shot(scene, cam, `/tmp/items/${name}.png`, { w: L.w, h: L.h, ss: 2, ...o }); console.log(name, r.tris); };
export { LAND, PORT, save, ok };

const S0 = 75, mk = (kind, s, id = 1, extra = {}) => ({ id, kind, type: 'jump', s, len: kind === 'stream' ? 1.5 : REST[kind][1], h: kind === 'stream' ? 0 : REST[kind][0], state: 'ahead', tHit: 0, seed: id * 3 + 1, ...extra });
export const mkSim = (items, rs) => ({ items, runner: { s: rs, y: 0, crouch: 0, speed: 6 }, nap: { gap: 26, danger: 0 }, phase: 'running' });
const viewOf = (sim, cam) => ({ s: sim.runner.s, speed: 6, napGap: 26, danger: 0, camPos: cam.position });
export function settle(items, sim, cam, sec = 1.6, t0 = 3) { let t = t0; for (let i = 0; i < sec * 60; i++) { t += 1 / 60; items.update(1 / 60, t, sim, viewOf(sim, cam)); } return t; }
const main = process.argv[1]?.endsWith('items.look.mjs');
if (main) {
  const kinds = Object.keys(REST);
  for (const kind of kinds) for (const [ln, L] of [['land', LAND], ['port', PORT]]) for (const d of [25, 12, 5]) {
    const name = `${kind}_${ln}_${d}`; if (!ok(name)) continue; const scene = stage(), items = createItems(scene, { path, quality: 'high', clothSub: 4 }), rs = S0 - d, cam = camAt(rs, L), du = runnerDummy(scene), a = path.at(rs); du.position.set(a.x, a.y, a.z);
    const its = kind === 'sun' ? [0, 1, 2, 3, 4].map((i) => mk('sun', S0 + i * 1.6, i + 1, { h: 1 + 0.35 * Math.sin((i / 4) * Math.PI) })) : [mk(kind, S0)]; settle(items, mkSim(its, rs), cam); save(scene, cam, name, L);
  }
  // close-ups
  for (const kind of kinds) { const name = `close_${kind}`; if (!ok(name)) continue; const scene = stage(), items = createItems(scene, { path, quality: 'high', clothSub: 6 }), cam = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 300), hi = REST[kind][0] > 1, a = path.at(S0 - (hi ? 6.2 : 3.6), hi ? 2.2 : 1.5, hi ? 2.1 : 1.5), b = path.at(S0 + 0.3, 0, hi ? 1.45 : 0.25); if (kind === 'sun') { const q = path.at(S0 - 1.6, 0.3, 1.3); Object.assign(a, q); b.y += 0.75; } cam.position.set(a.x, a.y, a.z); cam.lookAt(b.x, b.y, b.z); settle(items, mkSim([mk(kind, S0)], S0 - 13), cam); save(scene, cam, name, { w: 1200, h: 675 }); }
}
/* hit and clear sequences: the camera follows a runner at 6 m/s (slowed to 3.5 after a hit) */
if (main) for (const [kind, res] of [['pillows', 'hit'], ['clock', 'hit'], ['books', 'hit'], ['hedge', 'hit'], ['stream', 'hit'], ['laundry', 'hit'], ['banner', 'hit'], ['branch', 'hit'], ['toast', 'hit'], ['laundry', 'cleared'], ['branch', 'cleared'], ['sun', 'taken']]) {
  const tag = `seq_${kind}_${res}`; if (!ok(tag)) continue; const scene = stage(), items = createItems(scene, { path, quality: 'high', clothSub: 3 }), du = runnerDummy(scene), it = mk(kind, S0), sim = mkSim([it], S0 - 10), duck = REST[kind][0] > 1 && kind !== 'sun'; let t = settle(items, sim, camAt(sim.runner.s, LAND), 1.5), n = 0, tc = null;
  for (let f = 0; f < 200; f++) { const r = sim.runner, v = it.state === 'hit' ? 3.5 : 6; r.s += v / 60; r.speed = v; t += 1 / 60; const d = S0 - r.s; r.crouch = duck && res === 'cleared' ? Math.min(1, Math.max(0, 1 - Math.abs(d) / 3) * 2) : 0; if (!duck && res === 'cleared') r.y = Math.max(0, 0.8 - d * d * 0.3); if (tc === null && d < (res === 'cleared' ? -it.len - 0.2 : 0.15)) { it.state = res; it.tHit = t * 1000; tc = f; }
    const cam = camAt(r.s, LAND); items.update(1 / 60, t, sim, viewOf(sim, cam)); const a = path.at(r.s, 0, r.y); du.position.set(a.x, a.y, a.z); du.scale.y = 1 - 0.43 * r.crouch; if (tc === null ? Math.abs(d - 1) < 0.051 : [6, 16, 30, 48, 80].includes(f - tc)) save(scene, cam, `${tag}_${n++}`, { w: 640, h: 360 }, { ss: 1 }); }
}
