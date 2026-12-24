// Particles. Two draw calls in total:
//   points: camera-facing sprites (dust, feathers, petals, drops, confetti, motes, z's...), CPU physics, premultiplied shader
//   quads : flat rings / ripples lying on the path, and speed streaks
// Nothing is allocated after createFx(). Slots [0, nAmb) are ever-living ambient motes that wrap around the camera, then
// [.., nPer) night mist + night stars (faded by sim.nap.danger), the rest is a free-list pool for bursts.
import * as THREE from 'three';
import { SH, POINT_VERT, POINT_FRAG, QUAD_VERT, QUAD_FRAG } from './fx_shader.js';

const TAU = Math.PI * 2, G = 9.8;
const CAPS = {
  low: { total: 500, quads: 28, amb: 64, mist: 16, stars: 34, q: 0.42, streaks: 10 },
  med: { total: 1200, quads: 52, amb: 150, mist: 28, stars: 80, q: 0.7, streaks: 22 },
  high: { total: 2500, quads: 92, amb: 300, mist: 46, stars: 150, q: 1, streaks: 40 },
};
let seed = 90210;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rr = (a, b) => a + rnd() * (b - a);
const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function pal(...hex) { const a = new Float32Array(hex.length * 3), c = new THREE.Color(); hex.forEach((h, i) => { c.set(h); a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }); return a; }

const P = {
  dust: [pal('#f6e2bb', '#e6c48e', '#fff3d8', '#edd0a0'), pal('#d8b8a8', '#c39a8c', '#ecd6c8'), pal('#fff4de', '#f2d9b0', '#ffffff')],
  grit: [pal('#a9713c', '#c08a4e', '#7da24a', '#5f9a48'), pal('#9a6a5c', '#b98272', '#7d5a58'), pal('#c98d45', '#e0ac62', '#fff3d6')],
  ring: pal('#fff6df'), feather: pal('#ffffff', '#fff4ea', '#ffe3ea', '#e6efff'), pillow: pal('#fff7f0', '#ffe6ec'),
  leaf: pal('#4fae46', '#76c94f', '#379342', '#a9d957', '#e0c34a'), paper: pal('#fffaf0', '#f6e7c9', '#ffffff', '#ffd9a0'),
  book: pal('#e4574c', '#2f8fb5', '#f2b134'), gold: pal('#ffc928', '#ffe27a', '#ffb01f', '#fff3b8'), bell: pal('#ffb627', '#ffe07a', '#ff8a5c'),
  toast: pal('#c47f35', '#e0a454', '#8f5524', '#f0c37d'), petal: pal('#ffb3cf', '#ffd3e2', '#ff8fb8', '#fff0f5'), lint: pal('#ffffff', '#e8f3ff', '#ffe9d8'),
  water: pal('#6fd0f5', '#b5ecff', '#3fb2e6', '#f2fcff'), foam: pal('#f2fcff', '#d6f4ff'), sun: pal('#ffd23f', '#fff0a8', '#ffab2e'),
  confetti: pal('#ff5d5d', '#ffc233', '#27c7a6', '#4db8ff', '#ff8cc0', '#a98bff', '#fff3d0'), sunrise: pal('#ff6f59', '#ffb347', '#ffd84d', '#ff94a8', '#fff1c9', '#ff8a3d'),
  mist: pal('#4a37a0', '#5c46b8', '#3a2a86', '#7561d0'), night: pal('#fff6d8', '#d7ccff', '#ffffff', '#b9a6ff'), zed: pal('#6a55c8', '#8a6fe0', '#4d3fae'), pollen: pal('#ffe48a', '#fff4bd', '#ffd45e'),
  steam: pal('#ffffff', '#fff3e6'), flour: pal('#ffffff', '#ffeccb', '#ffd9a0'), streak: pal('#ffffff', '#fff1d0', '#ffe0b0'), sweat: pal('#bfeeff', '#ffffff'),
};

export function createFx(scene, { quality = 'high', path } = {}) {
  const cap = CAPS[quality] ?? CAPS.high, N = cap.total - cap.quads, NA = cap.amb, NM = NA + cap.mist, NS = NM + cap.stars, NQ = cap.quads, Q = cap.q;
  const f32 = (n) => new Float32Array(n);
  // ---- point pool: attributes double as state. One spare slot at the end takes spawns that do not fit.
  const T = N + 1;
  const pos = f32(T * 3), size = f32(T), col = f32(T * 4), dat = f32(T * 4), sd = f32(T);
  const vx = f32(T), vy = f32(T), vz = f32(T), age = f32(T), life = f32(T), s0 = f32(T), s1 = f32(T), alp = f32(T), fadeIn = f32(T), hold = f32(T);
  const grav = f32(T), drag = f32(T), spin = f32(T), ph = f32(T), rate = f32(T), sway = f32(T), rest = f32(T), follow = f32(T), flip = f32(T), flipR = f32(T), wait = f32(T);
  const mode = new Uint8Array(T), free = new Int32Array(T);            // mode bits: 1 bounce, 2 die on the ground, 4 settle, 8 point along velocity, 16 twinkle
  let nFree = 0, live = 0, dropped = 0;
  const geo = new THREE.BufferGeometry();
  const attr = (name, arr, n, g = geo) => { const a = new THREE.BufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
  const aPos = attr('position', pos, 3), aSize = attr('size', size, 1), aCol = attr('color', col, 4), aDat = attr('aData', dat, 4), aSd = attr('aSeed', sd, 1);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPx: { value: 540 }, uTint: { value: new THREE.Color(1, 1, 1) } }]);
  const mk = (vertexShader, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, fog: true, premultipliedAlpha: true, blending: THREE.NormalBlending, side: THREE.DoubleSide });
  const mat = mk(POINT_VERT, POINT_FRAG); mat.opacity = 0.75;           // opacity is only read by softshot
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.renderOrder = 20; points.name = 'fx-points'; points.userData.softColor = 0xffffff;
  let aspect = 16 / 9; const dbs = new THREE.Vector2();
  points.onBeforeRender = (renderer, _s, camera) => {
    const rt = renderer.getRenderTarget?.(); uniforms.uPx.value = (rt ? rt.height : renderer.getDrawingBufferSize(dbs).y) * 0.5;
    if (camera.aspect) aspect = camera.aspect;
  };
  // ---- quads
  const qPos = f32(NQ * 12), qUv = f32(NQ * 8), qCol = f32(NQ * 16), qDat = f32(NQ * 16), qIdx = new Uint16Array(NQ * 6);
  const NK = cap.streaks, NR = NQ - NK;                                 // [0,NR) rings, [NR,NQ) streaks
  const rg = { x: f32(NR), y: f32(NR), z: f32(NR), tx: f32(NR), ty: f32(NR), tz: f32(NR), rx: f32(NR), rz: f32(NR), a: f32(NR), l: f32(NR), r0: f32(NR), r1: f32(NR), al: f32(NR), c: f32(NR * 3), w: f32(NR), add: f32(NR), sh: f32(NR), sd: f32(NR) };
  const sk = { d: f32(NK), lat: f32(NK), h: f32(NK), len: f32(NK), on: f32(NK), c: new Uint8Array(NK) };
  for (let i = 0; i < NQ; i++) { qUv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8); const v = i * 4; qIdx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6); }
  const qGeo = new THREE.BufferGeometry(); const qp = attr('position', qPos, 3, qGeo), qc = attr('color', qCol, 4, qGeo), qd = attr('aData', qDat, 4, qGeo);
  qGeo.setAttribute('uv', new THREE.BufferAttribute(qUv, 2)); qGeo.setIndex(new THREE.BufferAttribute(qIdx, 1));
  const qMat = mk(QUAD_VERT, QUAD_FRAG); qMat.polygonOffset = true; qMat.polygonOffsetFactor = -2; qMat.polygonOffsetUnits = -2;
  const quads = new THREE.Mesh(qGeo, qMat); quads.frustumCulled = false; quads.renderOrder = 19; quads.name = 'fx-quads';
  scene.add(quads, points);

  // ---- course helpers (path heights are read from a small table instead of calling sin per particle)
  const HN = 80; const hTab = f32(HN); let hBase = 0;
  const pathY = (s) => (path ? path.y(s) : 0);
  const at = (s, lat, h, out) => { if (path) return path.at(s, lat, h, out); out.x = lat; out.y = h; out.z = -s; return out; };
  function groundAt(z) { const f = clamp(-z - hBase, 0, HN - 1.001), i = f | 0; return hTab[i] + (hTab[i + 1] - hTab[i]) * (f - i); }
  const o = { x: 0, y: 0, z: 0 }, o2 = { x: 0, y: 0, z: 0 };
  // runner motion and camera basis, refreshed every update; the bursts read them
  let rs = 0, rx = 0, ry = 0, rz = 0, rh = 0, rvx = 0, rvz = 0, rvy = 0, speed = 0, danger = 0, prevS = NaN, dx = 0, dy = 0, dz = 0;
  let crx = 1, cry = 0, crz = 0, cux = 0, cuy = 1, cuz = 0, camX = 0, camY = 2.7, camZ = 5.2;
  let clock = 0, foot = 0, streak = 0, drip = 0, zTimer = 0, asleep = false, rain = 0, rainAcc = 0, primed = false, trail = 0, gust = 0;
  const feet = { L: { x: 0, y: 0, z: 0, ok: false }, R: { x: 0, y: 0, z: 0, ok: false } };
  const biome = (s) => { const b = Math.floor(s / 260) % 3; return b < 0 ? b + 3 : b; };
  const n = (c) => Math.max(1, Math.round(c * Q));

  // spawn returns the slot; callers then overwrite only what differs from the defaults
  function spawn(sh, x, y, z, ax, ay, az, a0, a1, lf, p, al = 1) {
    let i = N; if (nFree > 0) { i = free[--nFree]; live++; } else dropped++;
    const k = i * 3, c = i * 4, d = ((rnd() * p.length / 3) | 0) * 3;
    pos[k] = x; pos[k + 1] = y; pos[k + 2] = z; vx[i] = ax; vy[i] = ay; vz[i] = az; s0[i] = a0; s1[i] = a1; life[i] = lf; age[i] = 0; alp[i] = al;
    col[c] = p[d]; col[c + 1] = p[d + 1]; col[c + 2] = p[d + 2]; col[c + 3] = 0; dat[c] = sh; dat[c + 1] = rnd() * TAU; dat[c + 2] = sh === SH.STREAK ? 0.25 : 1; dat[c + 3] = 0; sd[i] = rnd();
    size[i] = 0; fadeIn[i] = 0.06; hold[i] = 0.35; grav[i] = 0; drag[i] = 0.6; spin[i] = 0; ph[i] = rnd() * TAU; rate[i] = 0; sway[i] = 0; rest[i] = 0; follow[i] = 0; flip[i] = rnd() * TAU; flipR[i] = 0; wait[i] = 0; mode[i] = 0;
    return i;
  }
  function ring(sh, x, y, z, r0, r1, lf, p, al, w = 0, add = 0) {
    let b = 0, best = -1; for (let i = 0; i < NR; i++) { if (rg.l[i] <= 0) { b = i; break; } const u = rg.a[i] / rg.l[i]; if (u > best) { best = u; b = i; } }
    const s = -z, d = path ? path.dx(s) : 0, e = path ? path.dy(s) : 0, l = Math.hypot(1, d, e), m = Math.hypot(1, d);
    rg.x[b] = x; rg.y[b] = y; rg.z[b] = z; rg.tx[b] = d / l; rg.ty[b] = e / l; rg.tz[b] = -1 / l; rg.rx[b] = 1 / m; rg.rz[b] = d / m;
    rg.a[b] = 0; rg.l[b] = lf; rg.r0[b] = r0; rg.r1[b] = r1; rg.al[b] = al; rg.w[b] = w; rg.add[b] = add; rg.sh[b] = sh; rg.sd[b] = rnd(); rg.c[b * 3] = p[0]; rg.c[b * 3 + 1] = p[1]; rg.c[b * 3 + 2] = p[2];
  }

  // ---- building blocks
  function puffs(c, x, y, z, spread, up, a0, a1, lf, p, al, inh = 0.2, out = 1) {
    for (let j = n(c); j > 0; j--) {
      const an = rnd() * TAU, r = Math.sqrt(rnd());
      const i = spawn(SH.PUFF, x + Math.cos(an) * spread * r * 0.5, y + rnd() * 0.06, z + Math.sin(an) * spread * r * 0.5, Math.cos(an) * out * rr(0.5, 1.1) + rvx * inh, up * rr(0.4, 1.2), Math.sin(an) * out * rr(0.5, 1.1) + rvz * inh, a0 * rr(0.8, 1.2), a1 * rr(0.75, 1.25), lf * rr(0.75, 1.25), p, al);
      drag[i] = 3.2; grav[i] = -0.03; spin[i] = rr(-0.8, 0.8); hold[i] = 0.1; fadeIn[i] = 0.1;
    }
  }
  // solid bits thrown out of a volume (w wide, h high) around x,y,z
  function bits(sh, c, x, y, z, w, h, out, up, sz, lf, p, inh, set) {
    for (let j = n(c); j > 0; j--) {
      const an = rnd() * TAU, r = rr(0.35, 1), sz1 = sz * rr(0.65, 1.35);
      const i = spawn(sh, x + rr(-0.5, 0.5) * w, y + rr(-0.5, 0.5) * h, z + rr(-0.2, 0.2), Math.cos(an) * out * r + rvx * inh, up * rr(0.25, 1.1), Math.sin(an) * out * r + rvz * inh, sz1, sz1, lf * rr(0.7, 1.2), p, 1);
      spin[i] = rr(-7, 7); hold[i] = 0.7; set(i);
    }
  }
  const setFeather = (i) => { grav[i] = 0.24; drag[i] = 3.4; sway[i] = rr(2.5, 5); rate[i] = rr(2.2, 4); spin[i] = rr(-0.8, 0.8); flipR[i] = rr(0.5, 1.8); mode[i] = 4; dat[i * 4 + 1] = rr(-0.7, 0.7) + (rnd() < 0.5 ? Math.PI : 0); };
  const setLeaf = (i) => { grav[i] = 0.5; drag[i] = 2.2; sway[i] = rr(3, 7); rate[i] = rr(3, 6); spin[i] = rr(-4, 4); flipR[i] = rr(3, 8); mode[i] = 4; };
  const setPaper = (i) => { grav[i] = 0.42; drag[i] = 2.4; sway[i] = rr(3, 7); rate[i] = rr(3, 5); spin[i] = rr(-4, 4); flipR[i] = rr(4, 10); mode[i] = 4; };
  const setPlain = (i) => { setPaper(i); sd[i] *= 0.49; };
  const setPetal = (i) => { grav[i] = 0.2; drag[i] = 2.6; sway[i] = rr(2.5, 5); rate[i] = rr(2, 4); spin[i] = rr(-2.5, 2.5); flipR[i] = rr(2, 6); mode[i] = 4; };
  const setCrumb = (i) => { grav[i] = 1.1; drag[i] = 0.25; rest[i] = 0.38; mode[i] = 1; };
  const setSpark = (i) => { grav[i] = 0.9; drag[i] = 1.2; rest[i] = 0.5; mode[i] = 9; dat[i * 4 + 3] = 0.35; hold[i] = 0.4; };
  const setDrop = (i) => { grav[i] = 1.15; drag[i] = 0.25; mode[i] = 10; hold[i] = 0.8; };
  const setLint = (i) => { dat[i * 4 + 2] = 0.25; grav[i] = 0.07; drag[i] = 2; sway[i] = rr(1, 3); rate[i] = rr(1.5, 3); spin[i] = rr(-1.5, 1.5); };
  function glints(c, x, y, z, rad, sp, sz, lf, p, inh, add = 0.35) {
    for (let j = n(c); j > 0; j--) {
      const an = rnd() * TAU, u = rr(-1, 1), k = Math.sqrt(1 - u * u);
      const i = spawn(SH.GLINT, x + Math.cos(an) * k * rad, y + u * rad, z + Math.sin(an) * k * rad, Math.cos(an) * k * sp, u * sp + 0.3, Math.sin(an) * k * sp, sz * rr(0.6, 1.4), sz * 0.2, lf * rr(0.6, 1.3), p);
      dat[i * 4 + 1] = rr(-0.3, 0.3); dat[i * 4 + 3] = add; drag[i] = 2.2; follow[i] = inh; mode[i] = 16; rate[i] = rr(14, 24); spin[i] = rr(-1.5, 1.5); hold[i] = 0.5;
    }
  }
  function confetti(c, s, lat, h, out, up, p, sz, inh = 0.6) {
    at(s, lat, h, o2);
    for (let j = n(c); j > 0; j--) {
      const t = rnd(), sh = t < 0.62 ? SH.PAPER : t < 0.8 ? SH.STAR : SH.PETAL, z = sz * rr(0.7, 1.3);
      const i = spawn(sh, o2.x + rr(-0.15, 0.15), o2.y + rr(0, 0.3), o2.z + rr(-0.3, 0.3), -Math.sign(lat || rr(-1, 1)) * out * rr(0.05, 1) + rvx * inh, up * rr(0.55, 1.1), rr(-1.2, 1.2) + rvz * inh, z, z, rr(1.7, 3), p);
      setPlain(i); drag[i] = 1.5; hold[i] = 0.75; fadeIn[i] = 0.02;
    }
  }

  const FX = {
    step(ev) {
      const sp = clamp(speed / 9, 0.15, 1.15), side = ev.foot === 'L' ? 0 : ev.foot === 'R' ? 1 : (foot ^= 1), b = biome(rs);
      const f = side ? feet.R : feet.L; let x, z;
      if (f.ok) { x = f.x; z = f.z; } else { at(rs, side ? 0.13 : -0.13, 0, o2); x = o2.x; z = o2.z; }
      const y = groundAt(z) + 0.04;
      for (let j = n(4 + 7 * sp); j > 0; j--) {
        const i = spawn(SH.PUFF, x + rr(-0.08, 0.08), y + 0.03, z + rr(0, 0.2), rr(-0.7, 0.7) + rvx * 0.4, rr(0.2, 0.9) * (0.6 + sp), rr(0.2, 1.3) * sp + rvz * 0.4, rr(0.16, 0.26), rr(0.42, 0.8) * (0.6 + 0.5 * sp), rr(0.45, 0.9), P.dust[b], 0.8);
        drag[i] = 3; grav[i] = -0.02; hold[i] = 0.08; spin[i] = rr(-1, 1);
      }
      bits(SH.CRUMB, 5 * sp + 1, x, y, z, 0.12, 0.02, 0.9, 2.3 * sp + 0.6, 0.05, 0.6, P.grit[b], 0.35, setCrumb);
      if (wet > 0.15) { bits(SH.DROP, 7 * wet, x, y, z, 0.15, 0.02, 1.4, 2, 0.06, 0.5, P.water, 0.15, setDrop); ring(SH.RIPPLE, x, y - 0.015, z, 0.05, 0.24, 0.5, P.foam, 0.7 * wet); }
    },
    takeoff(ev) {
      const b = biome(rs), y = groundAt(rz) + 0.05, k = clamp(fin(ev.strength, 1), 0.6, 1.4);
      puffs(12 * k, rx, y, rz + 0.1, 0.4, 0.5, 0.22, 0.75, 0.65, P.dust[b], 0.85, 0.3, 1.8);
      bits(SH.CRUMB, 9, rx, y, rz, 0.35, 0.02, 1.3, 2.8, 0.05, 0.7, P.grit[b], 0.2, setCrumb);
      ring(SH.RING, rx, y - 0.01, rz, 0.15, 0.85, 0.34, P.ring, 0.9);
      for (let j = n(7); j > 0; j--) {                                  // little up-draught lines along the body
        const an = rnd() * TAU, i = spawn(SH.STREAK, rx + Math.cos(an) * 0.42, ry + rr(0.1, 0.9), rz + Math.sin(an) * 0.42, 0, rr(2.6, 3.8), 0, 0.34, 0.2, 0.32, P.streak, 0.85);
        follow[i] = 1; mode[i] = 8; drag[i] = 2; wait[i] = rnd() * 0.06;
      }
    },
    land(ev) {
      const im = impact(ev), b = biome(rs), y = groundAt(rz) + 0.04;
      ring(SH.RING, rx, y, rz - 0.05, 0.2, 0.75 + 0.75 * im, 0.42, P.ring, 0.85);
      if (im > 0.55) ring(SH.RING, rx, y, rz - 0.05, 0.12, 0.5 + 0.55 * im, 0.5, P.ring, 0.5, 0.07);
      const c = n(10 + 18 * im);
      for (let j = 0; j < c; j++) {                                     // dust rolls outwards along the ground like a doughnut
        const an = (j / c) * TAU + rr(-0.15, 0.15), v = rr(1.8, 3) * (0.5 + 0.7 * im);
        const i = spawn(SH.PUFF, rx + Math.cos(an) * 0.22, y + 0.04, rz + Math.sin(an) * 0.22, Math.cos(an) * v + rvx * 0.25, rr(0.2, 0.6), Math.sin(an) * v + rvz * 0.25, rr(0.16, 0.24), rr(0.5, 0.85) * (0.6 + 0.5 * im), rr(0.5, 0.85), P.dust[b], 0.88);
        drag[i] = 3.6; hold[i] = 0.08; spin[i] = rr(-1, 1); grav[i] = -0.015;
      }
      bits(SH.CRUMB, 8 + 12 * im, rx, y, rz, 0.4, 0.02, 1.8, 2.8 * im + 0.8, 0.055, 0.75, P.grit[b], 0.25, setCrumb);
    },
    hit(ev) {
      const it = ev.item ?? ev, kind = ev.kind ?? it.kind, s = fin(it.s, fin(ev.s, rs)); at(s, 0, 0, o);
      const x = o.x, z = o.z, g = o.y, inh = 0.42; streak = 0;
      const top = it.type === 'duck' ? fin(it.h, 1.2) : fin(it.h, 0.45);
      switch (kind) {
        case 'pillows':
          puffs(9, x, g + 0.4, z, 0.9, 1.2, 0.3, 0.85, 0.7, P.pillow, 0.75, inh, 1.6);
          bits(SH.FEATHER, 62, x, g + 0.4, z, 1.1, 0.4, 3.6, 5.4, 0.28, 2.7, P.feather, inh, setFeather);
          bits(SH.LINT, 16, x, g + 0.4, z, 1.1, 0.4, 2.4, 3, 0.17, 2, P.lint, inh, setLint); break;
        case 'clock':
          for (let j = 0; j < 3; j++) { const i = spawn(SH.RING, x, g + 0.62, z, 0, 0, 0, 0.4, 2.1, 0.55, P.bell, 0.95); wait[i] = j * 0.13; follow[i] = 0.35; dat[i * 4 + 3] = 0.15; fadeIn[i] = 0.02; hold[i] = 0.15; }
          for (let j = 0; j < 4; j++) { const e = j & 1 ? 1 : -1, i = spawn(SH.ARC, x + e * 0.85, g + 0.75 + (j >> 1) * 0.1, z, e * 0.9, 0.4, 0, 0.5, 0.95, 0.42, P.bell); wait[i] = (j >> 1) * 0.24; dat[i * 4 + 1] = e > 0 ? 0.35 : Math.PI - 0.35; follow[i] = 0.4; drag[i] = 2; }
          bits(SH.STREAK, 34, x, g + 0.5, z, 0.9, 0.3, 4.2, 5, 0.24, 0.7, P.gold, inh, setSpark);
          bits(SH.STAR, 9, x, g + 0.7, z, 0.8, 0.2, 2.2, 4.4, 0.2, 1.1, P.bell, inh, setCrumb);
          glints(14, x, g + 0.6, z, 0.6, 1.6, 0.4, 0.5, P.gold, 0.4); break;
        case 'books':
          bits(SH.PAPER, 38, x, g + 0.45, z, 1.1, 0.3, 3, 5.2, 0.25, 2.2, P.paper, inh, setPaper);
          bits(SH.PAPER, 8, x, g + 0.45, z, 1, 0.3, 2.4, 4, 0.14, 1.6, P.book, inh, setPlain);
          puffs(9, x, g + 0.2, z, 1, 0.8, 0.22, 0.7, 0.75, P.dust[0], 0.65, inh, 1.4); break;
        case 'hedge':
          bits(SH.LEAF, 58, x, g + 0.4, z, 1.3, 0.35, 3.2, 5, 0.17, 1.9, P.leaf, inh, setLeaf);
          bits(SH.CRUMB, 12, x, g + 0.4, z, 1, 0.3, 2.2, 3, 0.05, 0.9, P.grit[0], inh, setCrumb); break;
        case 'stream': FX.splash(ev); break;
        case 'laundry': case 'banner':
          bits(SH.LINT, 30, x, g + top + 0.2, z, 1.7, 0.4, 1.8, 1.6, 0.2, 2.1, P.lint, inh, setLint);
          puffs(6, x, g + top + 0.15, z, 1.2, 0.3, 0.25, 0.75, 0.6, P.steam, 0.5, inh, 1.2);
          bits(SH.PAPER, 10, x, g + top + 0.2, z, 1.4, 0.2, 2, 2, 0.11, 1.7, P.confetti, inh, setPlain); break;
        case 'branch':
          bits(SH.PETAL, 66, x, g + top + 0.25, z, 1.9, 0.5, 2.4, 2.6, 0.16, 2.6, P.petal, inh, setPetal);
          bits(SH.LEAF, 12, x, g + top + 0.2, z, 1.6, 0.3, 2, 2, 0.13, 1.7, P.leaf, inh, setLeaf); break;
        case 'toast':
          bits(SH.CRUMB, 54, x, g + top + 0.1, z, 1.5, 0.3, 2.6, 2.9, 0.095, 1.4, P.toast, inh, setCrumb);
          puffs(8, x, g + top, z, 1.1, 0.3, 0.2, 0.65, 0.65, P.dust[2], 0.6, inh, 1.2); break;
        default: puffs(12, x, g + 0.5, z, 0.8, 1, 0.25, 0.8, 0.7, P.dust[0], 0.7, inh, 1.6);
      }
      // dizzy stars around the head: "that one counted"
      for (let j = 0; j < 5; j++) { const i = spawn(SH.STAR, rx + rr(-0.35, 0.35), ry + 1.75 + rr(-0.1, 0.25), rz + rr(-0.2, 0.2), rr(-0.8, 0.8), rr(0.7, 1.5), 0, 0.3, 0.18, rr(0.7, 1), P.gold); follow[i] = 1; grav[i] = 0.12; spin[i] = rr(-4, 4); }
    },
    clear(ev) {
      streak = fin(ev.streak, streak + 1);
      const it = ev.item ?? ev, duck = it.type === 'duck', h = duck ? 1.6 : 0.5;
      glints(18, rx, ry + h, rz, 0.55, 1.5, 0.4, 0.55, P.sun, 0.9, 0.2);
      const kind = ev.kind ?? it.kind;                                   // the obstacle answers with a wisp of its own stuff
      if (kind) { at(fin(it.s, rs), 0, 0, o); const x = o.x, z = o.z, g = o.y, t = duck ? fin(it.h, 1.2) + 0.15 : fin(it.h, 0.45);
        if (kind === 'pillows') bits(SH.FEATHER, 4, x, g + t, z, 1, 0.1, 0.8, 1.6, 0.22, 2, P.feather, 0.3, setFeather);
        else if (kind === 'hedge') bits(SH.LEAF, 6, x, g + t, z, 1.2, 0.1, 0.9, 1.8, 0.13, 1.5, P.leaf, 0.3, setLeaf);
        else if (kind === 'branch') bits(SH.PETAL, 14, x, g + t, z, 1.8, 0.2, 0.7, 0.8, 0.14, 2.4, P.petal, 0.3, setPetal);
        else if (kind === 'toast') bits(SH.CRUMB, 6, x, g + t, z, 1.2, 0.1, 0.6, 0.4, 0.06, 1, P.toast, 0.3, setCrumb); }
      if (streak > 0 && streak % 5 === 0) FX.combo(Math.min(1.6, 0.8 + streak / 25));
    },
    combo(k) {
      confetti(26 * k, rs + 3.2, -1.9, 0.2, 2.2, 7, P.confetti, 0.21); confetti(26 * k, rs + 3.2, 1.9, 0.2, 2.2, 7, P.confetti, 0.21);
      ring(SH.RING, rx, groundAt(rz) + 0.04, rz, 0.3, 1.6, 0.6, P.sun, 0.8);
    },
    milestone() {
      FX.combo(1.5); confetti(24, rs + 7, -2.3, 0.4, 2, 9, P.sunrise, 0.2, 0.3); confetti(24, rs + 7, 2.3, 0.4, 2, 9, P.sunrise, 0.2, 0.3);
      glints(16, rx, ry + 1.1, rz, 0.9, 1.6, 0.38, 0.8, P.sun, 0.95);
    },
    coin(ev) {
      const it = ev.item ?? ev; at(fin(it.s, fin(ev.s, rs)), 0, fin(it.h, fin(ev.y, 1)), o);
      const i = spawn(SH.RING, o.x, o.y, o.z, 0, 0, 0, 0.3, 1.15, 0.32, P.sun, 0.9); follow[i] = 0.8; hold[i] = 0.1;
      glints(13, o.x, o.y, o.z, 0.2, 2.1, 0.34, 0.6, P.sun, 0.8); trail = 0.55;
      for (let j = n(7); j > 0; j--) { const q = spawn(SH.STAR, o.x, o.y, o.z, rr(-1.6, 1.6), rr(0.6, 2.6), rr(-0.5, 0.5), 0.17, 0.07, rr(0.5, 0.85), P.gold); follow[q] = 0.85; grav[q] = 0.5; drag[q] = 1; spin[q] = rr(-6, 6); }
    },
    splash(ev) {
      if (clock - lastSplash < 0.3) return; lastSplash = clock;         // a missed stream sends both 'hit' and 'splash'
      const it = ev.item; let s = fin(it?.s, fin(ev.s, rs)); if (Math.abs(s - rs) < 2) s = rs; at(s, 0, 0.03, o);
      const x = o.x, y = o.y, z = o.z, c = n(96);
      for (let j = 0; j < c; j++) {                                     // crown: steep sheet first, wide low skirt after
        const an = rnd() * TAU, high = j < c * 0.6, out = high ? rr(0.7, 1.7) : rr(1.8, 3.4), up = high ? rr(3.2, 6) : rr(1.4, 3);
        const i = spawn(SH.DROP, x + Math.cos(an) * 0.25, y, z + Math.sin(an) * 0.25, Math.cos(an) * out + rvx * 0.35, up, Math.sin(an) * out + rvz * 0.35, rr(0.13, 0.34), 0.1, rr(0.8, 1.3), P.water);
        setDrop(i); wait[i] = rnd() * 0.05;
      }
      puffs(14, x, y + 0.15, z, 0.8, 2.6, 0.35, 1.15, 0.65, P.foam, 0.75, 0.35, 1.7);
      for (let j = 0; j < 4; j++) ring(SH.RIPPLE, x + rr(-0.1, 0.1), y, z + rr(-0.15, 0.15), 0.15, 0.9 + j * 0.28, 0.95, P.foam, 0.95 - j * 0.12, j * 0.14);
    },
    safe() { glints(20, rx, ry + 0.9, rz, 0.8, 2.4, 0.36, 0.8, P.sun, 0.95); ring(SH.RING, rx, groundAt(rz) + 0.04, rz, 0.3, 2, 0.7, P.sun, 0.75); },
    danger() {
      for (let j = n(16); j > 0; j--) { const e = rnd() < 0.5 ? -1 : 1; at(rs - rr(0, 2.5), e * rr(1.1, 2.6), rr(0.1, 1.1), o2);
        const i = spawn(SH.PUFF, o2.x, o2.y, o2.z, -e * 0.5, 0.3, -1.2, 0.5, 1.6, rr(0.9, 1.5), P.mist, 0.6); dat[i * 4 + 2] = 0.25; follow[i] = 1; hold[i] = 0.2; fadeIn[i] = 0.3; spin[i] = rr(-0.5, 0.5); }
    },
    caught() {
      asleep = true; zTimer = 0;
      puffs(26, rx, ry + 0.3, rz, 1.6, 0.8, 0.6, 1.7, 1.8, P.mist, 0.5, 0, 1.4);
      for (let j = n(26); j > 0; j--) { const an = rnd() * TAU, i = spawn(rnd() < 0.5 ? SH.STAR : SH.GLINT, rx + Math.cos(an) * 0.4, ry + rr(0.3, 1.2), rz + Math.sin(an) * 0.4, Math.cos(an) * rr(0.6, 1.8), rr(0.6, 2.2), Math.sin(an) * rr(0.6, 1.2), 0.2, 0.08, rr(1.2, 2.4), P.night); drag[i] = 1.4; mode[i] = 16; rate[i] = rr(5, 10); spin[i] = rr(-1.5, 1.5); }
    },
    finish() {
      for (let e = -1; e <= 1; e += 2) { confetti(60, rs + 2.6, e * 2, 0.2, 2.6, 8.5, P.sunrise, 0.2, 0.2); confetti(40, rs + 5.5, e * 2.6, 0.3, 2.6, 10, P.sunrise, 0.22, 0.2); }
      for (let j = 0; j < 3; j++) ring(SH.RING, rx, groundAt(rz) + 0.04, rz, 0.3, 2 + j * 0.8, 0.9, P.sun, 0.8, j * 0.16);
      glints(30, rx, ry + 1.2, rz, 1.1, 2, 0.45, 1.1, P.sun, 1); rain = 6;
    },
  };
  let wet = 0, lastSplash = -9;
  // landing speed may come as m/s or as 0..1
  function impact(ev) { const v = Math.abs(fin(ev.impact, fin(ev.vy, 4.5))); return clamp(v > 1.6 ? v / 5.5 : v, 0.15, 1.35); }

  function handle(ev, sim) {
    if (!ev || !primed) { if (!ev) return; if (sim?.runner) sync(sim, null, null, 0); }
    const f = FX[ev.type]; if (f && ev.type !== 'combo') f(ev, sim);
  }

  // ---- persistent motes
  function placeAmbient(i, far) {
    const k = i * 3, c = i * 4, rel = far ? rr(25, 31) : rr(-5, 31), s = rs + rel, b = biome(s), t = rnd(), e = rnd() < 0.5 ? -1 : 1;
    let lat = e * (1.5 + 10 * rnd() * rnd()), h = 0.25 + 4 * rnd() * rnd(), p, sh, sz, add = 0; if (rnd() < 0.18) { lat = rr(-1.6, 1.6); h = rr(2.1, 4.4); }
    alp[i] = 0.95; flipR[i] = 0; sway[i] = rr(0.15, 0.4); vx[i] = rr(-0.3, 0.1); vy[i] = rr(-0.1, 0.1); mode[i] = 0; spin[i] = rr(-0.6, 0.6); drag[i] = 1;
    if (b === 0) {
      if (t < 0.45) { sh = SH.PETAL; p = P.petal; sz = rr(0.1, 0.17); vy[i] = rr(-0.45, -0.15); flipR[i] = rr(1.5, 4); spin[i] = rr(-2, 2); sway[i] = 0.6; }
      else if (t < 0.86) { sh = SH.GLOW; p = P.pollen; sz = rr(0.09, 0.17); add = 0.35; mode[i] = 16; vy[i] = rr(-0.05, 0.15); }
      else { sh = SH.LINT; p = P.lint; sz = rr(0.16, 0.27); vy[i] = rr(-0.1, 0.12); }
    } else if (b === 1) {
      if (t < 0.12) { sh = SH.PUFF; p = P.steam; sz = rr(0.5, 1.1); alp[i] = 0.2; vy[i] = rr(0.25, 0.6); lat = e * rr(3.2, 9); h = rr(0.3, 4); }
      else if (t < 0.42) { sh = SH.LINT; p = P.lint; sz = rr(0.15, 0.25); }
      else if (t < 0.6) { sh = SH.FEATHER; p = P.feather; sz = rr(0.16, 0.24); vy[i] = rr(-0.3, -0.12); sway[i] = 0.7; flipR[i] = 1; }
      else { sh = SH.GLOW; p = P.sunrise; sz = rr(0.09, 0.16); add = 0.35; mode[i] = 16; }
    } else if (t < 0.2) { sh = SH.PUFF; p = P.steam; sz = rr(0.45, 1); alp[i] = 0.24; vy[i] = rr(0.4, 0.9); lat = e * rr(2.8, 8); h = rr(0.3, 3.5); }
    else if (t < 0.55) { sh = SH.GLOW; p = P.flour; sz = rr(0.08, 0.15); mode[i] = 16; vy[i] = rr(-0.15, 0.05); }
    else if (t < 0.8) { sh = SH.GLINT; p = P.gold; sz = rr(0.12, 0.2); add = 0.3; mode[i] = 16; spin[i] = 0; }
    else { sh = SH.CRUMB; p = P.toast; sz = rr(0.04, 0.075); vy[i] = -0.1; }
    at(s, lat, h, o2); pos[k] = o2.x; pos[k + 1] = o2.y; pos[k + 2] = o2.z; ry0[i] = o2.y;
    const d = ((rnd() * p.length / 3) | 0) * 3; col[c] = p[d]; col[c + 1] = p[d + 1]; col[c + 2] = p[d + 2];
    dat[c] = sh; dat[c + 1] = sh === SH.GLINT ? 0 : rnd() * TAU; dat[c + 2] = sh === SH.PUFF || (b && sh === SH.LINT) ? 0.25 : 1; dat[c + 3] = add; s0[i] = sz; sd[i] = rnd(); ph[i] = rnd() * TAU; rate[i] = rr(0.8, 2);
  }
  const ry0 = f32(NS + 1), ds = f32(NS + 1), lt = f32(NS + 1), ht = f32(NS + 1);
  function placeNight(i, first) {
    const c = i * 4, mist = i < NM, p = mist ? P.mist : P.night, d = ((rnd() * p.length / 3) | 0) * 3, e = i & 1 ? 1 : -1;
    ds[i] = mist ? rr(-1.2, 9) : first ? rr(-3, 14) : rr(12, 14); lt[i] = e * (mist ? rr(2.1, 4.3) : 1.3 + 5.5 * rnd()); ht[i] = mist ? rr(0, 1.1) : 0.4 + 4.6 * rnd();
    s0[i] = mist ? rr(1.3, 2.5) : rr(0.12, 0.3); if (mist) { ht[i] = s0[i] * rr(0.4, 0.62); lt[i] = e * (1.55 + s0[i] * 0.5 + 1.4 * rnd()); } col[c] = p[d]; col[c + 1] = p[d + 1]; col[c + 2] = p[d + 2]; const g = rnd();
    dat[c] = mist ? SH.PUFF : g < 0.4 ? SH.GLINT : g < 0.6 ? SH.STAR : SH.GLOW; dat[c + 1] = mist ? rnd() * TAU : rr(-0.3, 0.3); dat[c + 2] = mist ? 0.25 : 1; dat[c + 3] = mist ? 0 : 0.25; sd[i] = rnd(); ph[i] = rnd() * TAU; rate[i] = mist ? rr(0.3, 0.7) : rr(2, 6);
  }

  function sync(sim, view, runner, dt) {
    const r = sim?.runner ?? {}; rs = fin(view?.s, fin(r.s, 0)); speed = fin(r.speed, fin(view?.speed, 0)); rh = fin(r.y, 0); wet = clamp(fin(r.wet, 0), 0, 1);
    danger = clamp(Math.max(fin(sim?.nap?.danger, 0), fin(view?.danger, 0)), 0, 1);
    if (Math.abs(rs - prevS) > 30) primed = false;                       // teleport / new game
    prevS = rs; const ox = rx, oy = ry, oz = rz; at(rs, 0, rh, o2); rx = o2.x; ry = o2.y; rz = o2.z; rvy = fin(r.vy, 0);
    dx = rx - ox; dy = groundAt(rz) - groundAt(oz); dz = rz - oz; if (!primed) dx = dy = dz = 0;
    const px = path ? path.dx(rs) : 0, l = Math.hypot(1, px); rvx = speed * px / l; rvz = -speed / l;
    const base = Math.floor(rs) - 14; hBase = base; for (let i = 0; i < HN; i++) hTab[i] = pathY(base + i);
    const cp = view?.camPos; at(rs + 7, 0, 1.1, o2);
    if (cp && Number.isFinite(cp.x)) { camX = cp.x; camY = cp.y; camZ = cp.z; } else { at(rs - 5.2, 0, 2.7, o); camX = o.x; camY = o.y; camZ = o.z; }
    let fx = o2.x - camX, fy = o2.y - camY, fz = o2.z - camZ; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    const hl = Math.hypot(fx, fz) || 1; crx = -fz / hl; cry = 0; crz = fx / hl; cux = -crz * fy; cuy = crz * fx - crx * fz; cuz = crx * fy;
    for (const q of ['L', 'R']) {                                       // feet may be given in world space or in the runner group's space
      const v = runner?.feet?.[q], f = feet[q]; f.ok = false; if (!v || !Number.isFinite(v.x + v.y + v.z)) continue;
      f.x = v.x; f.y = v.y; f.z = v.z;
      if (Math.abs(f.x - rx) + Math.abs(f.z - rz) > 3 && runner.group) { const e = runner.group.matrixWorld.elements; f.x = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12]; f.y = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13]; f.z = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14]; }
      f.ok = Math.abs(f.x - rx) + Math.abs(f.z - rz) < 3;
    }
    if (!primed) { primed = true; for (let i = 0; i < NA; i++) placeAmbient(i, false); for (let i = NA; i < NS; i++) placeNight(i, true); for (let i = 0; i < NK; i++) { sk.d[i] = rr(-4, 16); sk.on[i] = 0; } }
  }

  function update(dt, t, sim, view, runner) {
    dt = clamp(fin(dt, 0.016), 0, 0.05); clock += dt; sync(sim, view, runner, dt);
    const phase = sim?.phase; gust = 0.35 * Math.sin(clock * 0.5) + 0.2 * Math.sin(clock * 1.3);
    uniforms.uTint.value.setRGB(1 - 0.34 * danger, 1 - 0.4 * danger, 1 - 0.1 * danger);
    if (phase === 'ready') { asleep = false; rain = 0; } if (phase === 'caught' && !asleep) asleep = true; if (phase === 'running') asleep = false;

    // --- emitters that run by themselves
    if (wet > 0.05) for (drip += dt * 34 * wet * Q; drip > 1; drip--) {
      const i = spawn(SH.DROP, rx + rr(-0.26, 0.26), ry + rr(0.35, 1.35), rz + rr(-0.15, 0.2), rvx * 0.75 + rr(-0.4, 0.4), rr(-0.2, 0.6), rvz * 0.75 + rr(0, 0.5), rr(0.09, 0.16), 0.08, 0.7, P.water); setDrop(i);
    }
    if (trail > 0) { trail -= dt; const an = clock * 17; for (let e = 0; e < 2; e++) if (rnd() < 60 * dt * (0.5 + 0.5 * Q)) { const a = an + e * Math.PI, i = spawn(e ? SH.GLINT : SH.GLOW, rx + Math.cos(a) * 0.45, ry + 0.3 + (0.55 - trail) * 2.6, rz + Math.sin(a) * 0.45, 0, 0.5, 0, 0.26, 0.05, 0.5, P.sun); follow[i] = 0.6; dat[i * 4 + 3] = 0.3; dat[i * 4 + 1] = 0; } }
    if (asleep) for (zTimer -= dt; zTimer <= 0; zTimer += 0.62) {
      const i = spawn(SH.ZED, rx + 0.18, ry + 0.75, rz + 0.1, rr(0.3, 0.5), rr(0.62, 0.8), 0.1, 0.17, 0.58, 2.7, P.zed); drag[i] = 0; dat[i * 4 + 1] = rr(-0.25, 0.1); sway[i] = 0.8; rate[i] = 2.4; fadeIn[i] = 0.12; hold[i] = 0.6;
    }
    if (rain > 0) { rain -= dt; for (rainAcc += dt * 75 * Q * Math.min(1, rain); rainAcc > 1; rainAcc--) { at(rs + rr(-1.5, 8), rr(-4.5, 4.5), rr(4.2, 6), o2); const u = rnd(), i = spawn(u < 0.65 ? SH.PAPER : u < 0.8 ? SH.STAR : SH.PETAL, o2.x, o2.y, o2.z, 0, -1, rvz * 0.4, 0.18, 0.18, rr(2.6, 3.6), P.sunrise); setPlain(i); drag[i] = 2.6; hold[i] = 0.8; } }

    // --- ambient motes: fixed number, wrapping past the camera
    const calm = 1 - 0.55 * danger;
    for (let i = 0; i < NA; i++) {
      const k = i * 3, c = i * 4; let rel = -pos[k + 2] - rs; if (rel < -6 || rel > 33) { placeAmbient(i, true); rel = -pos[k + 2] - rs; }
      ph[i] += rate[i] * dt; const sn = Math.sin(ph[i]);
      pos[k] += (vx[i] + gust + sn * sway[i]) * dt; pos[k + 1] += (vy[i] + 0.3 * sn * sway[i]) * dt; pos[k + 2] += 0.25 * gust * dt;
      const g = groundAt(pos[k + 2]) + 0.1; if (pos[k + 1] < g) { pos[k + 1] = g; }
      if (flipR[i]) { flip[i] += flipR[i] * dt; dat[c + 2] = Math.cos(flip[i]); } dat[c + 1] += spin[i] * dt;
      let a = alp[i] * calm * clamp((30 - rel) / 14, 0, 1); if (dat[c] === SH.PUFF) a *= clamp(1 - (pos[k + 1] - ry0[i]) / 2.6, 0, 1); if (mode[i] & 16) a *= 0.6 + 0.4 * Math.sin(ph[i] * 3.1);
      col[c + 3] = a; size[i] = s0[i];
    }
    // --- night: mist creeps along both sides, small stars twinkle around the runner
    const nm = sstep(0.12, 0.9, danger), ns = sstep(0.25, 1, danger);
    for (let i = NA; i < NS; i++) {
      const k = i * 3, c = i * 4, mist = i < NM, vis = mist ? nm : ns; if (vis <= 0.001) { size[i] = 0; col[c + 3] = 0; continue; }
      ph[i] += rate[i] * dt; ds[i] -= speed * (mist ? 0.1 : 0.32) * dt; if (ds[i] < (mist ? -1.6 : -3.4)) { if (mist) { ds[i] += 10.6; } else placeNight(i, false); }
      const sn = Math.sin(ph[i]); let a, lat = lt[i], h = ht[i];
      if (mist) { const reach = -1.5 + 11 * vis; a = 0.72 * vis * clamp((reach - ds[i]) / 2.5, 0, 1) * clamp((ds[i] + 1.6) / 1.2, 0, 1); lat -= Math.sign(lat) * 0.35 * vis * (1 + 0.4 * sn); h += 0.12 * sn; dat[c + 1] += 0.12 * (i & 1 ? 1 : -1) * dt; }
      else { a = vis * (0.55 + 0.45 * sn) * clamp((14 - ds[i]) / 3, 0, 1) * clamp((ds[i] + 3.4), 0, 1); h += 0.15 * Math.sin(ph[i] * 0.3); }
      at(rs + ds[i], lat, h, o2); pos[k] = o2.x; pos[k + 1] = o2.y; pos[k + 2] = o2.z; col[c + 3] = a; size[i] = s0[i] * (mist ? 1 + 0.08 * sn : 0.75 + 0.25 * sn);
    }
    // --- bursts
    let hi = NS;
    if (live) for (let i = NS; i < N; i++) {
      if (life[i] <= 0) continue;
      hi = i + 1; if (wait[i] > 0) { wait[i] -= dt; if (follow[i]) { const k = i * 3; pos[k] += dx * follow[i]; pos[k + 1] += dy * follow[i]; pos[k + 2] += dz * follow[i]; } continue; }
      const u = (age[i] += dt) / life[i], k = i * 3, c = i * 4, m = mode[i];
      if (u >= 1) { life[i] = 0; size[i] = 0; col[c + 3] = 0; free[nFree++] = i; live--; continue; }
      const dk = drag[i] * dt, q = dk / (1 + dk), w = grav[i] < 0.6 && grav[i] > 0.05 ? gust * 1.4 : 0;
      let sn = 0; if (rate[i]) { ph[i] += rate[i] * dt; sn = Math.sin(ph[i]); }
      vy[i] -= G * grav[i] * dt; if (sway[i]) { vx[i] += sway[i] * sn * dt; vy[i] += sway[i] * 0.35 * (0.5 - sn * sn) * dt; }
      vx[i] += (w - vx[i]) * q; vy[i] -= vy[i] * q; vz[i] -= vz[i] * q;
      const f = follow[i]; pos[k] += vx[i] * dt + dx * f; pos[k + 1] += vy[i] * dt + dy * f; pos[k + 2] += vz[i] * dt + dz * f;
      if (m & 7) {
        const g = groundAt(pos[k + 2]) + 0.015 + size[i] * 0.18;
        if (pos[k + 1] < g) {
          if (m & 2) { age[i] = life[i]; size[i] = 0; col[c + 3] = 0; pos[k + 1] = g; continue; }
          pos[k + 1] = g; if (m & 1) { vy[i] = vy[i] < -0.5 ? -vy[i] * rest[i] : 0; vx[i] *= 0.62; vz[i] *= 0.62; spin[i] *= 0.6; } else { vx[i] *= 0.8; vy[i] = 0; vz[i] *= 0.8; spin[i] *= 0.7; sway[i] *= 0.7; flipR[i] *= 0.8; }
        }
      }
      if (m & 8) { const a = vx[i] * crx + vz[i] * crz, b = vx[i] * cux + vy[i] * cuy + vz[i] * cuz; dat[c + 1] = Math.atan2(b, a); } else dat[c + 1] += spin[i] * dt;
      if (flipR[i]) { flip[i] += flipR[i] * dt; dat[c + 2] = Math.cos(flip[i]); }
      const e = 1 - (1 - u) * (1 - u); size[i] = s0[i] + (s1[i] - s0[i]) * e;
      let a = alp[i]; if (u < fadeIn[i]) a *= u / fadeIn[i]; if (u > hold[i]) { const v = (1 - u) / (1 - hold[i]); a *= v * (2 - v) * (0.3 + 0.7 * v); } if (m & 16) a *= 0.65 + 0.35 * sn;
      col[c + 3] = a;
    }
    geo.setDrawRange(0, hi);
    for (const a of attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, hi * a.itemSize); a.needsUpdate = true; }

    // --- rings on the ground
    for (let i = 0; i < NR; i++) {
      const c = i * 16, v = i * 12; if (rg.l[i] <= 0) continue;
      if (rg.w[i] > 0) { rg.w[i] -= dt; continue; }
      const u = (rg.a[i] += dt) / rg.l[i]; if (u >= 1) { rg.l[i] = 0; for (let j = 0; j < 12; j++) qPos[v + j] = 0; for (let j = 3; j < 16; j += 4) qCol[c + j] = 0; continue; }
      const e = 1 - (1 - u) * (1 - u) * (1 - u), R = rg.r0[i] + (rg.r1[i] - rg.r0[i]) * e, a = rg.al[i] * (1 - u) * Math.min(1, u * 12);
      const tx = rg.tx[i] * R, ty = rg.ty[i] * R, tz = rg.tz[i] * R, px = rg.rx[i] * R, pz = rg.rz[i] * R;
      for (let j = 0; j < 4; j++) { const A = j === 1 || j === 2 ? 1 : -1, B = j > 1 ? 1 : -1; qPos[v + j * 3] = rg.x[i] + px * A + tx * B; qPos[v + j * 3 + 1] = rg.y[i] + ty * B; qPos[v + j * 3 + 2] = rg.z[i] + pz * A + tz * B;
        const h = c + j * 4; qCol[h] = rg.c[i * 3]; qCol[h + 1] = rg.c[i * 3 + 1]; qCol[h + 2] = rg.c[i * 3 + 2]; qCol[h + 3] = a; qDat[h] = rg.sh[i]; qDat[h + 1] = 1; qDat[h + 2] = rg.add[i]; qDat[h + 3] = rg.sd[i]; }
    }
    // --- speed streaks: thin world-space lines rushing past, only near the edges of the picture
    const rush = sstep(6.4, 9.2, speed) * (phase === undefined || phase === 'running' ? 1 : 0), wide = clamp(aspect / 1.78, 0.42, 1.1);
    for (let i = 0; i < NK; i++) {
      const c = (NR + i) * 16, v = (NR + i) * 12; sk.d[i] -= speed * 1.9 * dt;
      if (sk.d[i] < -5 || sk.d[i] > 18) { const an = rr(-0.5, Math.PI + 0.5), k = rr(0.85, 1.25); sk.d[i] = sk.d[i] > 18 ? rr(-4, 14) : rr(9, 15); sk.lat[i] = Math.cos(an) * 4.6 * wide * k; sk.h[i] = Math.max(0.25, 1.9 + Math.sin(an) * 2.7 * k); sk.len[i] = rr(1.1, 2.3); sk.on[i] = rnd() < rush ? 1 : 0; sk.c[i] = (rnd() * 3) | 0; }
      const u = (sk.d[i] + 5) / 20, a = sk.on[i] * rush * 0.85 * Math.min(1, u * 7) * Math.min(1, (1 - u) * 3.5); if (a < 0.004) { if (qCol[c + 3] !== 0) for (let j = 3; j < 16; j += 4) qCol[c + j] = 0; for (let j = 0; j < 12; j++) qPos[v + j] = 0; continue; }
      at(rs + sk.d[i], sk.lat[i], sk.h[i], o); at(rs + sk.d[i] - sk.len[i], sk.lat[i], sk.h[i], o2);   // o = far end, o2 = near end
      let ax = o.x - o2.x, ay = o.y - o2.y, az = o.z - o2.z, bx = o.x - camX, by = o.y - camY, bz = o.z - camZ, wx = ay * bz - az * by, wy = az * bx - ax * bz, wz = ax * by - ay * bx; const l = 0.04 / (Math.hypot(wx, wy, wz) || 1); wx *= l; wy *= l; wz *= l;
      for (let j = 0; j < 4; j++) { const E = j === 1 || j === 2 ? o2 : o, B = j > 1 ? 1 : -1, h = c + j * 4, d = sk.c[i] * 3; qPos[v + j * 3] = E.x + wx * B; qPos[v + j * 3 + 1] = E.y + wy * B; qPos[v + j * 3 + 2] = E.z + wz * B;
        qCol[h] = P.streak[d]; qCol[h + 1] = P.streak[d + 1]; qCol[h + 2] = P.streak[d + 2]; qCol[h + 3] = a; qDat[h] = SH.STREAK; qDat[h + 1] = 1; qDat[h + 2] = 0.25; qDat[h + 3] = 0; }
    }
    qp.needsUpdate = qc.needsUpdate = qd.needsUpdate = true;
  }
  const attrs = [aPos, aSize, aCol, aDat, aSd];

  function reset(p) {
    if (p && p.at) path = p;
    nFree = 0; live = 0; dropped = 0; for (let i = N - 1; i >= NS; i--) { life[i] = 0; free[nFree++] = i; } size.fill(0); for (let i = 3; i < col.length; i += 4) col[i] = 0;
    rg.l.fill(0); qPos.fill(0); qCol.fill(0); primed = false; prevS = NaN; streak = 0; asleep = false; rain = 0; trail = 0; drip = 0; wet = 0; uniforms.uTint.value.setRGB(1, 1, 1);
  }
  reset();
  return {
    handle, update, reset, points, quads,
    stats: () => ({ cap: cap.total, points: N, quads: NQ, live, bursts: N - NS, persistent: NS, dropped }),
    dispose() { scene.remove(points, quads); geo.dispose(); qGeo.dispose(); mat.dispose(); qMat.dispose(); },
  };
}
