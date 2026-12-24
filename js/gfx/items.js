// Everything the runner jumps over, squats under, splashes through or collects.
// Immediate mode: each frame the live items push their parts into a handful of instanced pools.
import * as THREE from 'three';
import { C } from '../config.js';
import { clamp, lerp, sstep, rng, lin, tris } from './items_geo.js';
import * as K from './items_props.js';
import { Body } from './items_phys.js';
import { createClothMesh, fabricTexture, PEGS } from './items_cloth.js';
import { glowMaterial, blobMaterial, waterMaterial } from './items_mats.js';

const MAXREC = 64, DUCK = { laundry: 1, branch: 1, banner: 1, toast: 1 }, TAU = Math.PI * 2;
const PILLOWS = [[-1.17, 0.196, -0.32, 0.6, 0.022], [-0.42, 0.188, -0.37, 0.5, -0.04], [0.4, 0.198, -0.32, 0.6, 0.035], [1.16, 0.188, -0.37, 0.5, -0.025]]; // propped up side by side, facing the runner
const BOOKS = [[-0.86, 0, 1.0], [0.87, 0, 1.0], [-0.83, 1, 0.97], [0.85, 1, 1.02], [-0.88, 2, 0.93], [0.9, 2, 0.95]];
const col = (h, k = 1) => { const c = lin(h, k); return new THREE.Color(c[0], c[1], c[2]); };
const SETS = [[0, 1, 2, 4], [4, 5, 0, 1], [2, 0, 1, 0], [1, 4, 5, 0]];
const WARM = [col(0xff5b3d, 1.12), col(0xffa02e, 1.12), col(0xff7a88, 1.1), col(0xffd15a, 1.1), col(0xf0452f, 1.1), col(0xfff0d8, 1.02)];
const COVERS = [col(0xee4a34, 1.1), col(0xff9a2f, 1.1), col(0xd93a5c, 1.1), col(0xffc23c, 1.08), col(0xff6a4a, 1.1), col(0xb8325a, 1.1)];
const LIFT = new THREE.Color(1.14, 1.12, 1.12);
const back = (k) => { const c = 1.9, t = k - 1; return 1 + (c + 1) * t * t * t + c * t * t; }; // ease-out with a little overshoot

export function createItems(scene, { path, quality = 'high', clothSub } = {}) {
  const root = new THREE.Group(); root.name = 'items'; scene.add(root); const low = quality === 'low', APPEAR = low ? 46 : 60;
  const std = (o) => (low ? new THREE.MeshLambertMaterial({ color: LIFT, ...o }) : new THREE.MeshStandardMaterial({ color: LIFT, roughness: 0.62, metalness: 0, ...o }));
  const solid = std({ vertexColors: true }), leafy = std({ vertexColors: true, side: THREE.DoubleSide }), metal = low ? solid : std({ vertexColors: true, roughness: 0.28 }), flat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const fabric = std({ color: new THREE.Color(1.36, 1.34, 1.34), map: fabricTexture(), side: THREE.DoubleSide });
  const glowM = glowMaterial(), blobM = blobMaterial(), waterM = waterMaterial();

  /* ---- pools ---- */
  const pools = {}, list = [];
  const pool = (name, geo, mat, cap, { colors = false, shadow = true, receive = true } = {}) => {
    const m = new THREE.InstancedMesh(geo, mat, cap); m.name = name; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = shadow; m.receiveShadow = receive; m.count = 0; m.visible = false; m.userData.tris = tris(geo);
    if (colors) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
    root.add(m); list.push(m); return (pools[name] = m);
  };
  const pil = K.pillow(); pool('pillow', pil.body, solid, 30, { colors: true }); pool('pillowTrim', pil.trim, solid, 30); pool('clock', K.clockBody(), solid, 6); pool('bell', K.clockBell(), metal, 12); pool('bookCover', K.bookCover(), solid, 36, { colors: true }); pool('bookPages', K.bookPages(), solid, 36); pool('hedge', K.hedge(quality), leafy, 6);
  pool('banks', K.streamBanks(quality), leafy, 6); pool('laundry', K.laundryFrame(PEGS), solid, 4); pool('banner', K.bannerFrame(), solid, 4); pool('wood', K.branchWood(), leafy, 4); pool('bunch', K.blossomBunch(quality), leafy, 4 * K.BUNCHES.length); pool('toast', K.toast(), solid, 4); pool('jar', K.jar(), solid, 8);
  pool('coin', K.sunCoin(), low ? new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x7a3a00 }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, emissive: 0x7a3a00 }), 72); pool('bollard', K.bollard(), solid, 24); pool('arrowUp', K.arrow(true), flat, 24, { shadow: false, receive: false }); pool('arrowDown', K.arrow(false), flat, 24, { shadow: false, receive: false }); pool('chevron', K.chevron(), flat, 84, { colors: true, shadow: false, receive: false });
  const waterG = new THREE.PlaneGeometry(2 * K.STREAM_HALF, 1, 32, 6); { const P = waterG.attributes.position, len = K.REST.stream[1]; for (let i = 0; i < P.count; i++) { const x = P.getX(i), w = K.streamNarrow(x); P.setXYZ(i, x, 0, -len / 2 - P.getY(i) * len * w); } waterG.computeBoundingSphere(); }
  waterG.setAttribute('aHit', new THREE.InstancedBufferAttribute(new Float32Array(6 * 4), 4)); const aHit = waterG.attributes.aHit;
  const water = pool('water', waterG, waterM, 6, { shadow: false }); water.renderOrder = 1; const eye = new THREE.Vector3(0, 2.7, 6); water.userData.soft = softWater(eye);
  const disc = new THREE.CircleGeometry(1, 12), glow = pool('glow', disc, glowM, 96, { colors: true, shadow: false, receive: false }); glow.renderOrder = 6;
  const quad = new THREE.PlaneGeometry(2, 2); quad.rotateX(-Math.PI / 2); const blob = pool('blob', quad, blobM, 40, { colors: true, shadow: false, receive: false }); blob.renderOrder = 2;
  const cloth = createClothMesh(root, { quality, material: fabric, ...(clothSub ? { sub: clothSub } : {}) });

  /* ---- scratch ---- */
  const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ'), p1 = new THREE.Vector3(), s1 = new THREE.Vector3(), c1 = new THREE.Color(), P = { x: 0, y: 0, z: 0 };
  let ox = 0, oz = 0; // rebased origin, keeps the numbers on the GPU small on long runs
  const push = (m, F, x, y, z, rx, ry, rz, sx, sy, sz, color) => { if (m.count >= m.instanceMatrix.count) return; q1.setFromEuler(e1.set(rx, ry, rz, 'YXZ')); m1.compose(p1.set(x, y, z), q1, s1.set(sx, sy, sz)); if (F) m1.premultiply(F); m.setMatrixAt(m.count, m1); if (color) m.setColorAt(m.count, color); m.count++; };
  const pushQ = (m, F, p, q, sx, sy, sz, color) => { if (m.count >= m.instanceMatrix.count) return; m1.compose(p, q, s1.set(sx, sy, sz)).premultiply(F); m.setMatrixAt(m.count, m1); if (color) m.setColorAt(m.count, color); m.count++; };
  const frame = (out, s, sx, sy, sz) => { path.at(s, 0, 0, P); q1.setFromEuler(e1.set(path.pitch(s), path.yaw(s), 0, 'YXZ')); return out.compose(p1.set(P.x - ox, P.y, P.z - oz), q1, s1.set(sx, sy, sz)); };
  const glowAt = (F, x, y, z, size, c, k) => { if (glow.count >= 96) return; p1.set(x, y, z).applyMatrix4(F); m1.makeScale(size, size, size).setPosition(p1); glow.setMatrixAt(glow.count, m1); glow.setColorAt(glow.count, c1.copy(c).multiplyScalar(k)); glow.count++; };
  const blobAt = (F, x, z, w, d, k) => push(blob, F, x, 0.012, z, 0, 0, 0, w, 1, d, c1.setRGB(k, k, k));

  /* ---- records ---- */
  const free = [], live = [], byId = new Map(); let sc = null, now = 0;
  class Rec {
    constructor() { this.F = new THREE.Matrix4(); this.bodies = Array.from({ length: 6 }, () => new Body(1, 1, 1)); this.sq = new Float32Array(12); this.sv = new Float32Array(12); this.r = new Float32Array(16); this.bax = new Float32Array(K.BUNCHES.length * 4); this.holds = [null, null, null, null, null]; this.hv = [0, 1, 2].map(() => new THREE.Vector3()); this.ground = (z) => { const s = this.s - z; return path.at(s, 0, 0, P).y - this.y0 - this.slope * (s - this.s); }; }
    init(it) {
      this.it = it; this.id = it.id; this.kind = it.kind; this.s = it.s; this.len = it.len; this.h = it.h; this.state = 'ahead'; this.age = 0; this.tr = 0; this.gone = false; this.cloth = null; this.duck = !!DUCK[it.kind]; this.coin = it.kind === 'sun';
      const R = rng(((it.seed ?? it.id ?? 1) * 7919 + 13) | 0 || 1); for (let i = 0; i < 16; i++) this.r[i] = R(); this.sq.fill(0); this.sv.fill(0); this.bax.fill(0); this.lean = this.leanV = 0; this.flip = this.flipV = 0; this.tip = this.tipV = 0; this.hop = this.hopV = 0;
      const [h0, l0] = K.REST[it.kind] ?? [1, 1]; this.sy = it.kind === 'stream' ? 1 : it.h / h0; this.sz = this.coin ? 1 : it.len / l0; this.y0 = path.at(it.s, 0, 0, P).y; this.slope = path.dy(it.s); this.flipSide = this.r[0] < 0.5; if (it.kind === 'laundry' || it.kind === 'banner') this.cloth = cloth.acquire(it.kind, (R() * 3) | 0, R() * 6); return this;
    }
    spring(i, k, d, dt, target = 0) { this.sv[i] += (-(this.sq[i] - target) * k - this.sv[i] * d) * dt; this.sq[i] += this.sv[i] * dt; return this.sq[i]; }
  }
  const drop = (i) => { const r = live[i]; if (r.cloth) cloth.release(r.cloth); r.cloth = null; if (byId.get(r.id) === r) byId.delete(r.id); r.it = null; free.push(r); live[i] = live[live.length - 1]; live.pop(); };

  /* ---- what each kind does when touched ---- */
  function onHit(r, sim) {
    const v = Math.min(8, sim.runner?.speed ?? 5), R = r.r, f = 0.55 * v + 1;
    r.leanV -= 4.2; r.tipV += 3 * (R[1] < 0.5 ? 1 : -1);
    if (r.kind === 'pillows') r.bodies.forEach((b, i) => { if (i > 3) return; const mid = 1 - Math.min(1, Math.abs(b.p.x) / 1.3), sd = Math.sign(b.p.x + (R[i + 2] - 0.5) * 0.5) || 1; b.kick(sd * (0.7 + 1.5 * R[i + 4]), 1.6 + 2.2 * mid + 1.5 * R[i + 5], -f * (0.55 + 0.6 * mid), -3 - 5 * R[i + 1], (R[i] - 0.5) * 5, -sd * (2 + 3 * R[i + 3])); r.sv[i] = 7 + 4 * mid; });
    else if (r.kind === 'clock') { r.bodies[0].kick((R[2] - 0.5) * 1.6, 2.4, -f * 1.6, -9.5, (R[3] - 0.5) * 2.2, (R[4] - 0.5) * 2.4); r.sv[0] = 3; }
    else if (r.kind === 'books') r.bodies.forEach((b, i) => { const lay = BOOKS[i][1], sd = Math.sign(b.p.x); b.kick(sd * (0.5 + 1.3 * R[i]), 0.9 + lay * 1.1 + R[i + 3], -f * (0.45 + 0.28 * lay), -2.5 - 3.5 * R[i + 5], sd * (1 + 3 * R[i + 2]), -sd * 2.2 * R[i + 1]); });
    else if (r.kind === 'hedge') { r.sv[0] = 6; r.leanV -= 3; }
    else if (r.kind === 'stream') { r.hitX = 0; r.hitZ = clamp(r.s - (sim.runner?.s ?? r.s), -r.len, 0) || -0.5; }
    else if (r.kind === 'branch') { for (let i = 0; i < K.BUNCHES.length; i++) { const k = Math.exp(-((K.BUNCHES[i][0]) ** 2) / 1.1); r.bax[i * 4 + 1] -= 9 * k + 2; r.bax[i * 4 + 3] += (K.BUNCHES[i][0] < 0 ? -1 : 1) * 4 * k; } r.leanV -= 2; }
    else if (r.kind === 'toast') { r.flipV = 3.7; r.leanV = 0; r.sv[1] = 3; r.sv[2] = -3; }
    else if (r.cloth) { r.grab = 1.05; const cs = r.cloth.c; cs.forEach((c, i) => { r.holds[i] = null; if (r.kind === 'banner' || Math.abs(c.rest[(c.nx >> 1) * 3]) < 0.85) { c.release(); r.holds[i] = r.hv[Math.min(i, 2)]; } }); }
  }
  function onClear(r) {
    r.hopV = 2.2; r.tipV += 1.5 * (r.r[1] < 0.5 ? 1 : -1);
    if (r.kind === 'pillows') for (let i = 0; i < 5; i++) r.sv[i] = 1.6 + r.r[i] * 1.4; else if (r.kind === 'hedge') r.sv[0] = 2.6; else if (r.kind === 'clock') r.ding = 0.7; else if (r.kind === 'books') for (let i = 0; i < 6; i++) r.sv[i] = 1.2 + BOOKS[i][1] * 0.8;
  }

  /* ---- place and draw one item ---- */
  const TEAL = col(0x35c9ff), CORAL = col(0xff5a2c), GOLD = col(0xffb02e);
  function draw(r, dt, t, sim, rs) {
    const { F, kind, r: R } = r, ahead = r.s - rs, hit = r.state === 'hit';
    const pop = back(clamp(r.age / 0.75)); let sink = 1;
    if (r.duck) sink = 1 - sstep(r.cloth && hit ? 1.6 : 0.85, r.cloth && hit ? 3.2 : 2.5, rs - (r.s + r.len)); // gets out of the camera's way once passed
    const far = sstep(10, 24, ahead), sy = r.sy * pop * sink * (1 + (r.duck ? 0.12 : 0.45) * far); /* a little taller while far away, so it reads early */ frame(F, r.s, 1, Math.max(sy, 0.001), r.sz); if (r.cloth) r.cloth.F = F; if (sy < 0.015) return;
    const near = clamp(1 - Math.abs(ahead) / 14);
    r.leanV += (-r.lean * 90 - r.leanV * 7) * dt; r.lean += r.leanV * dt; r.tipV += (-r.tip * 120 - r.tipV * 5) * dt; r.tip += r.tipV * dt; r.hopV -= 13 * dt; r.hop += r.hopV * dt; if (r.hop < 0) { r.hop = 0; r.hopV = r.hopV < -1 ? -r.hopV * 0.35 : 0; }
    const D = r.len / r.sz; // rest length
    const ground = r.ground;
    if (kind === 'pillows') {
      const step = hit ? Math.max(1, Math.ceil(dt * 90)) : 0;
      for (let i = 0; i < 4; i++) {
        const b = r.bodies[i], L = PILLOWS[i]; if (!hit) b.set(L[0] + (R[i] - 0.5) * 0.05, L[1], L[2], L[3], (R[i + 3] - 0.5) * 0.1, L[4]); else for (let k = 0; k < step; k++) { b.step(dt / step, ground); if (b.impact > 1.2) r.sv[i] += Math.min(6, b.impact * 1.5); }
        const q = clamp(r.spring(i, 260, 11, dt), -0.35, 0.5), w = 1 + q * 0.35; pushQ(pools.pillow, F, hit ? b.p : p1.copy(b.p).setY(b.p.y * (1 - q * 0.8)), b.q, w, 1 - q, w, WARM[SETS[(R[7] * 4) | 0][i]]); if (pools.pillowTrim.count < 30) pools.pillowTrim.setMatrixAt(pools.pillowTrim.count++, m1);
      }
      blobAt(F, 0, -0.35, 1.95, 0.62, 0.5);
    } else if (kind === 'clock') {
      const b = r.bodies[0]; if (!hit) b.set(0, K.CLOCK.cy, -0.3); else { b.h[0] = 1.5; b.h[1] = 0.25; b.h[2] = 0.25; b.bounce = 0.35; const n = Math.max(1, Math.ceil(dt * 90)); for (let k = 0; k < n; k++) { b.step(dt / n, ground); if (b.impact > 1) r.ding = 0.5; } }
      r.ding = Math.max(0, (r.ding || 0) - dt); const beat = Math.max(0, Math.sin(t * 5.2 + R[0] * 6)) > 0.25 ? 1 : 0, ring = Math.max(near * beat * (hit ? 0 : 1), Math.min(1, r.ding * 3), hit && r.tr < 1.6 ? 0.8 : 0);
      const j = Math.sin(t * 71) * ring, j2 = Math.sin(t * 83 + 1) * ring; q1.setFromEuler(e1.set(j2 * 0.012, j * 0.006, j * 0.012, 'YXZ')); m2.compose(p1.copy(b.p).setY(b.p.y + Math.abs(j2) * 0.012 * ring + r.hop * 0.25), hit ? b.q : q1, s1.set(1, 1, 1)).premultiply(F);
      if (pools.clock.count < 6) pools.clock.setMatrixAt(pools.clock.count++, m2);
      for (const sd of [1, -1]) push(pools.bell, m2, sd * K.CLOCK.bellX, 0, 0, 0, sd > 0 ? 0 : Math.PI, 0.09 * Math.sin(t * 95 + sd) * ring, 1 + 0.05 * j, 1, 1);
      if (ring > 0.1) for (const sd of [1, -1]) glowAt(F, b.p.x + sd * 1.45, b.p.y, b.p.z + 0.1, 0.55 + 0.12 * j, GOLD, 0.35 * ring * (hit ? 0.4 : 1)); blobAt(F, 0, -0.3, 1.8, 0.5, 0.55);
    } else if (kind === 'books') {
      const n = Math.max(1, Math.ceil(dt * 90));
      for (let i = 0; i < 6; i++) {
        const b = r.bodies[i], L = BOOKS[i]; let lift = 0; if (!hit) { b.set(L[0], 0.075 + L[1] * 0.15, -0.4 + (R[i + 8] - 0.5) * 0.03, 0, (R[i + 2] - 0.5) * 0.045 + (R[i] < 0.3 && L[1] === 1 ? Math.PI : 0), 0); r.sv[i] -= 12 * dt; r.sq[i] += r.sv[i] * dt; if (r.sq[i] < 0) { r.sq[i] = 0; r.sv[i] = r.sv[i] < -0.8 ? -r.sv[i] * 0.3 : 0; } lift = r.sq[i]; } else { b.h[0] = 0.78; b.h[1] = 0.075; b.h[2] = 0.36; b.bounce = 0.22; for (let k = 0; k < n; k++) b.step(dt / n, ground); }
        p1.copy(b.p); p1.y += lift; m2.compose(p1, b.q, s1.set(L[2], 1, 1)).premultiply(F); if (pools.bookCover.count < 36) { pools.bookCover.setMatrixAt(pools.bookCover.count, m2); pools.bookCover.setColorAt(pools.bookCover.count++, COVERS[(i + ((R[9] * 6) | 0)) % 6]); pools.bookPages.setMatrixAt(pools.bookPages.count++, m2); }
      }
      blobAt(F, 0, -0.4, 1.95, 0.62, 0.55);
    } else if (kind === 'hedge') {
      const q = clamp(r.spring(0, 150, 7, dt), -0.4, 0.55); push(pools.hedge, F, 0, 0, 0, r.lean * 0.9, 0, Math.sin(t * 1.7 + R[0] * 6) * 0.004, 1 + q * 0.06, 1 - q, 1 + q * 0.25); blobAt(F, 0, -0.35, 1.95, 0.6, 0.55);
    } else if (kind === 'stream') {
      if (water.count < 6) { const i = water.count; push(pools.banks, F, 0, 0, 0, 0, 0, 0, 1, 1, 1); push(water, F, 0, 0.02, 0, 0, 0, 0, 1, 1, 1); aHit.setXYZW(i, r.hitX ?? 0, (r.hitZ ?? -0.7) / r.sz, r.tr, hit ? 1 : 0); path.at(r.s, 0, 0, P); water.userData.s = r.s; }
    } else if (kind === 'laundry' || kind === 'banner') {
      push(pools[kind], F, 0, 0, 0, r.lean * 0.22, 0, 0, 1, 1, 1); 
      if (r.cloth) {
        const ru = sim.runner, cap = CAP; let on = null; if (ahead < 1.2 && ahead > -6) { cap.x = 0; cap.z = ahead; cap.y0 = (ru?.y ?? 0); cap.y1 = cap.y0 + lerp(C.phys.standH, C.phys.crouchH, ru?.crouch ?? 0) + 0.1; on = cap; }
        if (hit && r.grab > 0) { r.grab -= dt; const top = (ru?.y ?? 0) + 1.42; r.hv[0].set(-0.22, top, ahead + 0.12); r.hv[1].set(0, top + 0.12, ahead + 0.16); r.hv[2].set(0.22, top - 0.05, ahead + 0.1); }
        r.cloth.F = F; cloth.step(r.cloth, dt, t, on, hit && r.grab > 0 ? r.holds : null, ground, 0.25 + 0.5 * Math.sin(t * 0.7 + R[3] * 6) - (r.state === 'cleared' ? 5 * Math.max(0, 0.5 - r.tr) : 0));
      }
      for (const s of [-1, 1]) { const y = kind === 'laundry' ? 2.5 : 2.55, x = s * (kind === 'laundry' ? 2.19 : 2.12); glowAt(F, x, y, 0, 0.42, TEAL, 0.55); blobAt(F, x, 0, 0.3, 0.3, 0.5); } blobAt(F, 0, -0.05, 1.7, 0.35, 0.28);
    } else if (kind === 'branch') {
      const mir = r.flipSide ? Math.PI : 0, z0 = -0.35; push(pools.wood, F, 0, 0, z0, r.lean * 0.18, mir, 0, 1, 1, 1); const cr = sim.runner?.crouch ?? 0;
      for (let i = 0; i < K.BUNCHES.length; i++) {
        const B = K.BUNCHES[i], a = i * 4, X = r.bax, c = mir ? -1 : 1, bx = B[0] * c; const w = 0.055 * Math.sin(t * 1.6 + B[0] * 1.4 + R[0] * 6), w2 = 0.04 * Math.sin(t * 1.15 + B[0] * 2.1);
        if (ahead < 0.7 && ahead > -0.9 && Math.abs(bx) < 0.75) X[a + 1] -= (28 * (1 - Math.abs(bx) / 0.75) * (1.2 - cr * 0.6)) * dt; // brushed by the runner
        X[a + 1] += (-(X[a] - w) * 46 - X[a + 1] * 2.6) * dt; X[a] = clamp(X[a] + X[a + 1] * dt, -1.6, 1.6); X[a + 3] += (-(X[a + 2] - w2) * 40 - X[a + 3] * 2.4) * dt; X[a + 2] = clamp(X[a + 2] + X[a + 3] * dt, -1.2, 1.2);
        push(pools.bunch, F, bx, B[1] + r.lean * 0.1, z0 + B[2] * c, -X[a], 0, X[a + 2], 1, B[3], 1);
        if (!mir) { /* same bunches, mirrored by hand so that they stay on the branch */ }
      }
      blobAt(F, (mir ? 1 : -1) * 2.42, z0, 0.55, 0.5, 0.6); blobAt(F, 0, z0, 1.9, 0.45, 0.35);
    } else if (kind === 'toast') {
      const wob = (i) => r.spring(i, 170, 6, dt); const a1 = wob(1), a2 = wob(2);
      if (r.flip > 0 || r.flipV > 0) { r.flipV -= 11 * Math.cos(r.flip) * dt; r.flip += r.flipV * dt; if (r.flip < 0) { r.flip = 0; r.sv[1] += r.flipV * 0.5; r.sv[2] -= r.flipV * 0.5; r.flipV = r.flipV < -0.9 ? -r.flipV * 0.32 : 0; } }
      const c = Math.cos(r.flip), s = Math.sin(r.flip), hy = K.REST.toast[0], hz = 0.45, y = 0.17; // hinge on the far lower edge
      push(pools.toast, F, 0, hy + y * c + hz * s + 0.004 * Math.sin(t * 1.3), -0.9 + hz * c - y * s, r.flip, 0, 0, 1, 1, 1);
      for (const sd of [-1, 1]) { push(pools.jar, F, sd * K.JAR_X, 0, -0.45, 0, 0, sd > 0 ? a1 * 0.05 : a2 * 0.05, 1, 1, 1); blobAt(F, sd * K.JAR_X, -0.45, 0.52, 0.52, 0.6); } blobAt(F, 0, -0.45, 1.75, 0.55, 0.34);
    }
    // the shared language: coral skittles beside what you jump, and chevrons on the path before both kinds
    if (!r.duck) { const zb = kind === 'stream' ? 0.42 : -D / 2; for (const sd of [-1, 1]) { const x = sd * (kind === 'stream' ? 1.98 : 2.02), y = r.hop * 0.6; push(pools.bollard, F, x, y, zb, r.lean * 0.5, 0, r.tip * 0.35 * sd, 1, 1, 1); glowAt(F, x, y + 0.55, zb, 0.36, CORAL, 0.6); blobAt(F, x, zb, 0.24, 0.24, 0.55); } }
    const ak = clamp((r.age - 0.5) / 0.3) * clamp((ahead - 0.2) / 1.6) * (r.state === 'ahead' ? 1 : 0); if (ak > 0.01) { const b = Math.pow(0.5 + 0.5 * Math.sin(t * 6.2), 2), sc2 = ak * (1 + 0.55 * far), A = r.duck ? pools.arrowDown : pools.arrowUp; frame(m2, r.s, 1, 1, 1); for (const sd of [-1, 1]) { const x = sd * (2.5 + 0.35 * far + (r.duck ? 0.35 : 0)), y = r.duck ? 1.55 + 0.2 * far - 0.22 * b : 1.32 + 0.3 * far + 0.26 * b; push(A, m2, x, y, 0.35, 0, -sd * 0.12, 0, sc2, sc2 * (1 + 0.08 * b), sc2); glowAt(m2, x, y, 0.3, 1.05 * sc2, r.duck ? TEAL : CORAL, 0.28); } }
    if (r.state === 'ahead' || r.tr < 0.3) for (let i = 0; i < 6; i++) {
      const sd = 1.0 + i * 1.3 + (kind === 'stream' ? 0.35 : 0), cs = r.s - sd, gone = clamp((cs - rs + 0.7) / 0.9) * clamp((r.age - 0.35 - 0.08 * (5 - i)) / 0.25); if (gone <= 0.01) continue; const wave = Math.pow(0.5 + 0.5 * Math.cos(t * 6.2 + i * 1.05), 3), k = (0.95 + 0.75 * wave) * (1 + 0.25 * near);
      frame(m2, cs, 1, 1, 1); c1.copy(r.duck ? CHEV_D : CHEV_J).multiplyScalar(k); push(pools.chevron, m2, 0, 0.02 + 0.03 * wave, 0, 0, r.duck ? Math.PI : 0, 0, (0.9 + 0.08 * wave) * gone, 1, gone, c1);
    }
  }
  const CAP = { x: 0, z: 0, y0: 0, y1: 1.7, r: 0.3 }, CHEV_J = col(0xff4a22, 1.05), CHEV_D = col(0x08a9e8, 1.0);
  function drawCoin(r, dt, t, sim, rs) {
    const taken = r.state === 'taken'; let s = r.s, y = r.h, k = back(clamp(r.age / 0.5)), spin = t * 2.6 - r.s * 0.55, x = 0, g = 0.5;
    if (taken) { const u = clamp(r.tr / 0.42); if (u >= 1) { r.gone = true; return; } s = lerp(r.s, rs + 0.9 + 0.8 * u, Math.min(1, u * 3 + 0.4)); y = r.h + 1.5 * u * (1.5 - 0.5 * u); spin += u * 16; x = -1.5 * u * u; k = 0.95 * (1 - u * u); g = 1.0 * (1 - u); } else y += 0.06 * Math.sin(t * 2.4 - r.s * 0.8);
    if (k < 0.01) return; path.at(s, x, 0, P); m2.makeRotationY(path.yaw(s)); m2.setPosition(P.x - ox, P.y, P.z - oz); push(pools.coin, m2, 0, y, 0, 0, spin, 0, k, k, k); glowAt(m2, 0, y, 0, 0.62 * k * (1 + 0.08 * Math.sin(t * 5 + r.s)), GOLD, g); if (!taken) blobAt(m2, 0, 0, 0.26, 0.26, 0.28);
  }

  const api = {
    root, pools, live, cloth, stats: { drawCalls: 0, tris: 0 },
    update(dt, t, sim, view) {
      dt = Math.min(dt, 0.05); now = t; sc = sim; const rs = view?.s ?? sim.runner.s, items = sim.items, camZ = view?.camPos ? -view.camPos.z : rs - 5.2, camS = Math.min(rs, camZ);
      path.at(rs, 0, 0, P); ox = Math.round(P.x / 64) * 64; oz = Math.round(P.z / 64) * 64; root.position.set(ox, 0, oz);
      for (let i = 0; i < live.length; i++) live[i].seen = false;
      for (let i = 0; i < items.length; i++) { const it = items[i]; if (it.s - rs > APPEAR || it.s + it.len < camS - 1.5 || !K.REST[it.kind]) continue; let r = byId.get(it.id); if (r && r.it !== it) { drop(live.indexOf(r)); r = null; } if (!r) { if (live.length >= MAXREC || (it.kind === 'sun' && it.state === 'taken')) continue; r = (free.pop() ?? new Rec()).init(it); byId.set(it.id, r); live.push(r); } r.seen = true; if (r.state !== it.state) { r.state = it.state; r.tr = 0; if (it.state === 'hit') onHit(r, sim); else if (it.state === 'cleared') onClear(r); } }
      for (const m of list) m.count = 0; waterM.uniforms.uT.value = t % 600; if (view?.camPos) eye.copy(view.camPos);
      for (let i = live.length - 1; i >= 0; i--) { const r = live[i]; if (r.gone || r.s + r.len < camS - 1.5 || (!r.seen && r.s > rs + 2) || (!r.seen && r.coin && r.state !== 'taken')) { r.gone = false; drop(i); continue; } if (r.coin) drawCoin(r, dt, t, sim, rs); else draw(r, dt, t, sim, rs); r.age += dt; if (r.state !== 'ahead') r.tr += dt; }
      let dc = 0, tr = 0; for (const m of list) { m.visible = m.count > 0; if (m.visible) { dc++; tr += m.count * m.userData.tris; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } } if (water.count) { aHit.needsUpdate = true; water.userData.soft.place(water, eye, ox, oz); }
      cloth.flush(); if (cloth.mesh.visible) { dc++; tr += cloth.mesh.geometry.drawRange.count / 3; } api.stats.drawCalls = dc; api.stats.tris = tr;
    },
    reset(p) { if (p) path = p; for (let i = live.length - 1; i >= 0; i--) drop(i); byId.clear(); cloth.clear(); for (const m of list) { m.count = 0; m.visible = false; } },
  };
  void now; void sc; void TAU; return api;
}

/** Stand-in for the water shader in the software renderer: the same parallax idea, per vertex. */
function softWater(eye) {
  const inv = new THREE.Matrix4(), E = new THREE.Vector3(), m = new THREE.Matrix4(); let ready = false; const LEN = 1.5, DEP = 0.15;
  const f = (p) => { // called with local positions of the last placed stream
    if (!ready) return [0.1, 0.45, 0.6]; const dx = p.x - E.x, dy = p.y - E.y, dz = p.z - E.z, k = DEP / Math.max(0.02, -dy), x = p.x + dx * k, z = p.z + dz * k; if (z < -LEN + 0.02) { const u = clamp(1 - (-LEN - p.z) / (dz || -1e-4) * dy / -DEP); return [lerp(0.13, 0.42, u), lerp(0.055, 0.21, u), lerp(0.03, 0.1, u)]; }
    const w = 0.5 + 0.5 * Math.sin(x * 5 + Math.sin(z * 9) * 1.5), fr = 0.35, fo = sstep(0.16, 0.02, Math.min(z + LEN, -z)) * 0.7; const c = [lerp(0.05, 0.13, w), lerp(0.36, 0.6, w), lerp(0.5, 0.74, w)]; return [lerp(lerp(c[0], 0.5, fr * 0.4), 0.92, fo), lerp(lerp(c[1], 0.75, fr * 0.4), 0.98, fo), lerp(lerp(c[2], 1, fr * 0.4), 1, fo)]; };
  f.place = (mesh, ey, ox, oz) => { mesh.getMatrixAt(mesh.count - 1, m); inv.copy(m).invert(); E.set(ey.x - ox, ey.y, ey.z - oz).applyMatrix4(inv); ready = true; }; return f;
}
