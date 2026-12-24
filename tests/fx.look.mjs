// Looks: node tests/fx.look.mjs [filter]  -> /tmp/fx/*.png   (game camera, stand-in ground, runner and obstacle)
import * as THREE from 'three';
import { makePath } from '../js/sim/path.js';
import { createFx } from '../js/gfx/fx.js';
import { SH } from '../js/gfx/fx_shader.js';
import { shotFx, hasGpp, sample, png } from './fx_shot.mjs';
if (!hasGpp) { console.log('fx.look: g++ not found, skipped'); process.exit(0); }
const only = process.argv[2];
// contact sheet of every shape
if (!only || only === 'shapes') {
  const n = Object.keys(SH).length, S = 120, cols = 8, rows = Math.ceil(n / cols) * 2, rgb = Buffer.alloc(cols * S * rows * S * 3), base = [[0.95, 0.62, 0.35], [0.45, 0.7, 0.95]];
  for (let y = 0; y < rows * S; y++) for (let x = 0; x < cols * S; x++) {
    const r = (y / S) | 0, i = (r >> 1) * cols + ((x / S) | 0), bg = [0.36, 0.5, 0.42], o = (y * cols * S + x) * 3; let c = bg;
    if (i < n) { const q = sample(i, r & 1 ? -0.6 : 1, r & 1 ? 0.8 : 0.2, (x % S) / S * 2 - 1, 1 - (y % S) / S * 2), b = base[r & 1]; c = bg.map((v, j) => v + ((b[j] * q[0] + (1 - b[j] * q[0]) * q[1]) - v) * q[2]); }
    for (let j = 0; j < 3; j++) rgb[o + j] = Math.max(0, Math.min(255, c[j] * 255));
  }
  png('/tmp/fx/shapes.png', cols * S, rows * S, rgb);
}
const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
function stage(s0, { danger = 0, item = null } = {}) {
  const path = makePath(4), scene = new THREE.Scene(), day = new THREE.Color(0x9fd8ff), night = new THREE.Color(0x3a2a78);
  scene.background = day.clone().lerp(night, danger * 0.8); scene.fog = new THREE.Fog(scene.background, 25, 90);
  scene.add(new THREE.HemisphereLight(0xdff1ff, 0xc9a06a, 2.2 - 1.1 * danger)); const sun = new THREE.DirectionalLight(0xffe2b8, 2.4 - 1.6 * danger); sun.position.set(6, 9, -10); scene.add(sun);
  const strip = (hw, y, c) => { const g = new THREE.BufferGeometry(), v = [], ix = []; for (let i = 0; i <= 90; i++) { const s = s0 - 10 + i, a = path.at(s, -hw, y), b = path.at(s, hw, y); v.push(a.x, a.y, a.z, b.x, b.y, b.z); if (i) { const k = i * 2; ix.push(k - 2, k - 1, k, k - 1, k + 1, k); } } g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals(); scene.add(new THREE.Mesh(g, mat(c))); };
  strip(40, -0.05, 0x6fcf73); strip(1.95, -0.02, 0xe8a15c); strip(1.7, 0, 0xf4d9a8);
  for (let i = 0; i < 16; i++) { const e = i & 1 ? 1 : -1, p = path.at(s0 + i * 4, e * (4 + (i * 7 % 5))), m = new THREE.Mesh(new THREE.SphereGeometry(0.9 + (i % 3) * 0.4, 14, 10), mat(0x58b85f)); m.position.set(p.x, p.y + 0.5, p.z); scene.add(m); }
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.55, 6, 14), mat(0xff6f59)), head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), mat(0xffcfa3)); body.position.y = 0.95; head.position.y = 1.5; g.add(body, head);
  for (const e of [-1, 1]) { const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.5, 4, 8), mat(0x1fa79c)); l.position.set(e * 0.13, 0.35, 0); g.add(l); } scene.add(g);
  if (item) { const o = new THREE.Mesh(item.type === 'duck' ? new THREE.BoxGeometry(3.6, 0.35, 0.4) : new THREE.CapsuleGeometry(0.21, 2, 6, 14).rotateZ(Math.PI / 2), mat(item.c ?? 0xb7a4f0)); const p = path.at(item.s, 0, item.type === 'duck' ? item.h + 0.2 : 0.21); o.position.set(p.x, p.y, p.z); if (item.kind !== 'stream') scene.add(o); }
  return { path, scene, g };
}
function run(name, { s = 40, speed = 6, danger = 0, wet = 0, phase = 'running', item = null, ev = [], at = 0.25, y = () => 0, lead = 0.6, quality = 'high', w = 960, h = 540, stop = false } = {}) {
  if (only && !name.includes(only)) return;
  if (item) item = { state: 'hit', len: 0.7, ...item, s };
  const { path, scene, g } = stage(s, { danger, item }), fx = createFx(scene, { quality, path }), cam = new THREE.PerspectiveCamera(62, w / h, 0.1, 400), dt = 1 / 60;
  const r = { s: s - speed * lead, y: 0, vy: 0, speed, wet, cadence: 2.6 }, sim = { phase, runner: r, nap: { gap: 20, danger }, stats: {} }, view = { s: 0, speed, danger, camPos: new THREE.Vector3() }, runner = { group: g, feet: { L: new THREE.Vector3(), R: new THREE.Vector3() } };
  let t = -lead, nextStep = -lead, side = 0, fired = 0;
  while (t < at) {
    const v = stop && t >= 0 ? 0 : speed; r.speed = v; r.s += v * dt; r.y = y(t); view.s = r.s; const p = path.at(r.s, 0, r.y); g.position.set(p.x, p.y, p.z); g.rotation.set(path.pitch(r.s), path.yaw(r.s), 0, 'YXZ'); g.updateMatrixWorld(true);
    runner.feet.L.set(-0.13, 0.02, 0.1).applyMatrix4(g.matrixWorld); runner.feet.R.set(0.13, 0.02, 0.1).applyMatrix4(g.matrixWorld);
    path.at(r.s - 5.2, 0, 2.7, view.camPos); cam.position.copy(view.camPos); const l = path.at(r.s + 7, 0, 1.0); cam.lookAt(l.x, l.y, l.z);
    if (v > 0 && t >= nextStep && r.y < 0.02) { fx.handle({ type: 'step', s: r.s, y: 0, foot: (side ^= 1) ? 'R' : 'L' }, sim); nextStep += 0.36; }
    for (; fired < ev.length && t >= (ev[fired].t ?? 0); fired++) fx.handle({ s: r.s, y: r.y, item, kind: item?.kind, ...ev[fired] }, sim);
    fx.update(dt, t * 1000, sim, view, runner); t += dt;
  }
  shotFx(scene, cam, `/tmp/fx/${name}.png`, { w, h, ss: 1 }); console.log(name.padEnd(14), JSON.stringify(fx.stats()));
}
const jump = (t) => (t < 0 ? 0 : Math.max(0, 5.1 * t - 8 * t * t)), J = (kind, h, c) => ({ kind, type: 'jump', h, c }), D = (kind, h, c) => ({ kind, type: 'duck', h, c });
run('run', { at: 0.4 }); run('run_fast', { speed: 9.3, at: 0.5 });
run('takeoff', { ev: [{ type: 'takeoff' }], y: jump, at: 0.12 });
run('land', { ev: [{ type: 'land', impact: 5.2 }], at: 0.16 });
run('pillows', { item: J('pillows', 0.42, 0xffd9e2), ev: [{ type: 'hit' }], at: 0.4, speed: 4 });
run('hedge', { item: J('hedge', 0.5, 0x3f9b46), ev: [{ type: 'hit' }], at: 0.35, speed: 4 });
run('books', { item: J('books', 0.45, 0x2f8fb5), ev: [{ type: 'hit' }], at: 0.35, speed: 4 });
run('clock', { item: J('clock', 0.5, 0xff8a5c), ev: [{ type: 'hit' }], at: 0.28, speed: 4 });
run('toast', { item: D('toast', 1.18, 0xd9924a), ev: [{ type: 'hit' }], at: 0.3, speed: 4 });
run('branch', { item: D('branch', 1.15, 0x8a5a3a), ev: [{ type: 'hit' }], at: 0.45, speed: 4 });
run('laundry', { item: D('laundry', 1.18, 0xf3f7ff), ev: [{ type: 'hit' }], at: 0.4, speed: 4 });
run('splash', { item: { kind: 'stream', type: 'gap', h: 0 }, ev: [{ type: 'splash' }], at: 0.3, speed: 4, wet: 1 });
run('drips', { wet: 0.8, at: 0.8 });
run('coin', { ev: [{ type: 'coin', y: 1 }], at: 0.2 }); run('clear', { ev: [{ type: 'clear' }], at: 0.15 });
run('milestone', { ev: [{ type: 'milestone' }], at: 0.55 });
run('meadow', { s: 100 }); run('rooftops', { s: 400 }); run('breakfast', { s: 640 });
run('danger', { danger: 0.55, s: 100, at: 0.8, ev: [{ type: 'danger' }] }); run('danger_max', { danger: 1, s: 100, at: 0.8 });
run('caught', { danger: 1, phase: 'caught', stop: true, ev: [{ type: 'caught' }], at: 2.4 });
run('finish', { ev: [{ type: 'finish' }], at: 1.1, speed: 2.5, phase: 'finished' });
run('phone', { ev: [{ type: 'land', impact: 5 }], at: 0.18, quality: 'low', w: 390, h: 700, speed: 8.5 });
