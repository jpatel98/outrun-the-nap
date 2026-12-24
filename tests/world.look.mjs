// Pictures of the scenery: node tests/world.look.mjs [quality] [s,s,...] [outdir]
import * as THREE from 'three';
import { mkdirSync } from 'node:fs';
import { makePath } from '../js/sim/path.js';
import { createEnv } from '../js/gfx/env.js';
import { createWorld } from '../js/gfx/world.js';
import { shot } from '../tools/softshot.mjs';
const quality = process.argv[2] ?? 'high', list = (process.argv[3] ?? '8,60,120,185,250,300,380,460,520,560,640,720,790').split(',').map(Number), dir = process.argv[4] ?? '/tmp/world'; mkdirSync(dir, { recursive: true });
const danger = +(process.argv[5] ?? 0), only = process.argv[6], path = makePath(+(process.env.SEED ?? 3)), scene = new THREE.Scene(), env = createEnv(scene, { quality }), world = createWorld(scene, { path, quality, seed: +(process.env.SEED ?? 3) });
// a stand-in for the runner, so scale can be judged
const man = new THREE.Group(), part = (g, c, y) => { const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: c })); m.position.y = y; man.add(m); }; part(new THREE.CapsuleGeometry(0.21, 0.42, 6, 12), 0xff6b4a, 1.0); part(new THREE.SphereGeometry(0.17, 16, 12), 0xffc9a0, 1.5); part(new THREE.CapsuleGeometry(0.15, 0.4, 4, 10), 0xe0a030, 0.42); scene.add(man);
const p = { x: 0, y: 0, z: 0 }, q = { x: 0, y: 0, z: 0 }, view = { s: 0, x: 0, y: 0, z: 0, speed: 6, napGap: 20, danger, camPos: new THREE.Vector3() };
for (const s of list) {
  path.at(s, 0, 0, p); Object.assign(view, { s, x: p.x, y: p.y, z: p.z });
  for (const [n, w, h, fov] of [['land', 960, 540, 62], ['port', 432, 936, 74]]) {
    if (only && only !== n) continue; const cam = new THREE.PerspectiveCamera(fov, w / h, 0.1, 700); path.at(s - 5.2, 0, 2.7, q); cam.position.set(q.x, q.y, q.z); path.at(s + 7, 0, 1.1, q); cam.lookAt(q.x, q.y, q.z); view.camPos.copy(cam.position);
    for (let k = 0; k < 40; k++) world.update(0.05, 0, view); env.update(0, 4000, view); path.at(s, 0, 0, q); man.position.set(q.x, q.y, q.z); let calls = 0, tris = 0; scene.traverseVisible((o) => { if (o.isMesh || o.isPoints) { calls++; const g = o.geometry; tris += ((g.drawRange.count === Infinity ? (g.index ?? g.attributes.position).count : Math.min(g.drawRange.count, g.index.count)) / 3) * (o.isInstancedMesh ? o.count : 1); } });
    const f = `${dir}/${quality}_${s}_${n}.png`; shot(scene, cam, f, { w, h }); console.log(f, world.biomeAt(s).name, 'calls', calls, 'tris', Math.round(tris), 'dropped', world.stats.dropped);
  }
}
