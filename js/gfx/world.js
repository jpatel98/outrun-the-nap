// The endless scenery. createWorld(scene,{path,quality,seed}) -> { update(dt,t,view), reset(path), biomeAt(s), stats, dispose() }
// Ground and paving come in 20 m chunks from a fixed pool; props are instances in fixed-size lists, so nothing is ever created after start.
import * as THREE from 'three';
import { Builder, rng, noise, smooth, clamp, lerp, hash, col } from './world_geo.js';
import { buildProps } from './world_props.js';
import { Terrain, GroundChunk, dabs, ground, waterLevel, weights, flank, CHUNK, BIOME, NAMES } from './world_terrain.js';

const REACH = [92, 124, 140], BEHIND = 8, NEARS = [13, 24, 32], PI = Math.PI; // metres drawn ahead (low, med, high) / behind / in full detail
// most instances ever alive of each prop at full density: [close, distant]; distant 0 = only shown close up
const CAPS = {
  treeA: [13, 34], treeB: [13, 34], treeFar: [90, 0], cypress: [14, 40], bush: [20, 48], blooms: [18, 0], grass: [560, 0], flowerA: [200, 0], flowerB: [180, 0], rock: [22, 0], pillow: [14, 36], quilt: [7, 20], mushroom: [8, 22], fence: [36, 84], dandelion: [11, 0], mill: [4, 0], sails: [4, 0],
  balloon: [5, 0], flutter: [24, 0], bird: [14, 0], kite: [14, 0], steam: [38, 0], houseA: [7, 28], houseB: [6, 26], houseC: [5, 22], houseFar: [230, 0], tower: [3, 0], rail: [56, 116], potA: [10, 40], potB: [10, 40], lights: [16, 0], bulbs: [16, 0], washing: [12, 0], boat: [16, 0],
  teapot: [4, 14], mug: [6, 28], pancakes: [4, 24], egg: [8, 0], orange: [8, 0], sugar: [5, 14], spoon: [2, 0], strawbush: [6, 40], berry: [5, 14], croissant: [5, 16], eggcup: [5, 14], bowl: [3, 12], wafer: [26, 84], honey: [5, 0], gingham: [4, 14], fork: [9, 0], blob: [100, 0],
};
const SHOW_FAR = new Set(['treeFar', 'mill', 'sails', 'balloon', 'flutter', 'bird', 'kite', 'steam', 'houseFar', 'tower', 'lights', 'bulbs', 'washing', 'boat', 'egg', 'orange', 'spoon', 'honey', 'fork', 'rock']); // one list, always drawn
const THROUGH = new Set(['lights', 'bulbs', 'spoon']); // allowed over the path (they clear it by more than 4.5 m)
const THIN = new Set(['pancakes', 'strawbush', 'treeFar', 'houseFar', 'quilt', 'bowl', 'cypress', 'gingham', 'orange', 'fork']); // on low, fewer of these far from the path
const GREENS = [0x6cc46a, 0x57b56e, 0x8fd25e, 0x46a878, 0xa8d86a], BLOSSOM = [0xffaed0, 0xffc4d8, 0xffdce8], PETALS = [0xff7fa8, 0xffffff, 0xffd34f, 0xb58cff, 0xff9a62, 0x7fb4ff], PILLOW = [0xffb3c4, 0xa9d8f5, 0xffe19a, 0xc9b6f7, 0xb5e8c4, 0xffc7a1];
const WALLS = [0xffc4b4, 0xffdf9f, 0xbfe6d4, 0xf7b3c6, 0xcfd2fa, 0xffe9d0, 0xffb98f, 0xb4dcf0], ROOFS = [0xffffff, 0xffe2d0, 0xffc9bd, 0xf0d0d8], CHINA = [0xff9fb0, 0x8fd3e0, 0xfff1dc, 0xb7a4f0, 0x9fdcb4, 0xffc070];

export function createWorld(scene, { path, quality = 'high', seed = 1 } = {}) {
  const Q = quality === 'high' ? 2 : quality === 'med' ? 1 : 0, AHEAD = REACH[Q], NEAR = NEARS[Q], dens = [0.45, 0.75, 1][Q], root = new THREE.Group(); root.name = 'world'; scene.add(root);
  const uTime = { value: 0 }, tex = dabs(), std = (o) => (Q ? new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, ...o }) : new THREE.MeshLambertMaterial({ vertexColors: true, side: o.side ?? THREE.FrontSide }));
  const groundMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex });
  const sway = (m) => { m.onBeforeCompile = (sh) => { sh.uniforms.uTime = uTime; sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  float swK = min(position.y * position.y * 0.05, 0.6); float swP = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.5;
  transformed.x += (sin(uTime * 1.5 + swP) * 0.16 + sin(uTime * 3.7 + swP * 2.3 + position.y * 2.0) * 0.05) * swK;
  transformed.z += cos(uTime * 1.2 + swP) * 0.1 * swK;
#endif`); }; m.customProgramCacheKey = () => 'world-sway'; return m; };
  const mats = {
    soft: new THREE.MeshLambertMaterial({ vertexColors: true }), soft2: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    sway: sway(new THREE.MeshLambertMaterial({ vertexColors: true })), sway2: sway(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })),
    gloss: std({ roughness: 0.34 }), gloss2: std({ roughness: 0.34, side: THREE.DoubleSide }), glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    clear: new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: 0x2a1c20 }), steam: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false }), blob: new THREE.MeshBasicMaterial({ color: 0x2a2358, vertexColors: true, transparent: true, opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  mats.steam.emissive = new THREE.Color(0x554a4a);

  /* ---- instance lists ---- */
  const nearShelf = buildProps(Q ? 2 : 1), farShelf = buildProps(0), kinds = {}, allLists = [], X4 = new THREE.Matrix4();
  function makeList(def, cap, far) {
    const L = { n: 0, cap, own: new Int32Array(cap), aux: new Float32Array(cap * 8), mat: new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16), c1: null, c2: null, meshes: [], dirty: false, anim: def.anim ?? null };
    L.mat.setUsage(THREE.DynamicDrawUsage);
    if (def.parts) for (const p of def.parts) {
      const m = new THREE.InstancedMesh(p.geo, mats[p.mat + (def.double && mats[p.mat + '2'] ? '2' : '')], 1); m.instanceMatrix = L.mat; m.count = 0; m.visible = false; m.frustumCulled = false; m.matrixAutoUpdate = false;
      if (p.tint) { const k = p.tint === 2 ? 'c2' : 'c1'; L[k] ??= new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor = L[k]; }
      m.castShadow = !far && !!def.cast && Q > 0; m.receiveShadow = !far && p.mat !== 'blob' && p.mat !== 'glow' && p.mat !== 'steam'; if (p.mat === 'blob') m.renderOrder = 1; root.add(m); L.meshes.push(m);
    }
    else { L.c1 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); L.c2 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); }
    if (far && L.c1 && !L.c2) L.c2 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    allLists.push(L); return L;
  }
  for (const name in CAPS) {
    const d = nearShelf[name], cap = CAPS[name], b = new THREE.Box3(); for (const p of d.parts) b.union(p.geo.boundingBox); const f = (v) => Math.max(1, Math.ceil(v * [cap[1] === 0 ? 0.46 : 0.36, 0.8, 1][Q]));
    const fuse = (ps) => { if (ps.length < 2) return ps; const q = new Builder(); for (const p of ps) { const g = p.geo.attributes; q.add({ p: g.position.array, n: g.normal.array, c: g.color.array, i: p.geo.index.array }); p.geo.dispose(); } return [{ geo: q.build(), mat: ps[0].mat, tint: 1 }]; };
    const K = { name, box: b, near: makeList(d, f(cap[0], cap[1] > 0), false), far: null, r: Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z) }; if (!SHOW_FAR.has(name)) K.far = cap[1] ? makeList({ ...d, parts: fuse(farShelf[name].parts) }, f(cap[1]), true) : makeList({ anim: null }, f(cap[0] * 1.9), true); kinds[name] = K;
  }
  for (const n in farShelf) if (!CAPS[n] || SHOW_FAR.has(n) || !CAPS[n][1]) for (const p of farShelf[n].parts) p.geo.dispose();
  for (const n of ['flutter', 'bird']) { const L = kinds[n].near; L.n = L.cap; L.own.fill(1 << 30); }

  const copy = (A, i, B, j) => { for (let k = 0; k < 16; k++) B.mat.array[j * 16 + k] = A.mat.array[i * 16 + k]; for (let k = 0; k < 8; k++) B.aux[j * 8 + k] = A.aux[i * 8 + k]; for (const c of ['c1', 'c2']) if (B[c]) for (let k = 0; k < 3; k++) B[c].array[j * 3 + k] = A[c] ? A[c].array[i * 3 + k] : 1; B.own[j] = A.own[i]; };
  const drop = (L, i) => { L.n--; if (i !== L.n) copy(L, L.n, L, i); L.dirty = true; };
  function flush() { for (const L of allLists) if (L.dirty) { L.dirty = false; const n = Math.max(1, L.n); if (L.meshes.length) { for (const a of [L.mat, L.c1, L.c2]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } for (const m of L.meshes) { m.count = L.n; m.visible = L.n > 0; } } } }
  function release(c) { for (const L of allLists) for (let i = L.n - 1; i >= 0; i--) if (L.own[i] === c) drop(L, i); }
  function promote(c) { for (const k in kinds) { const { near, far } = kinds[k]; if (!far) continue; for (let i = far.n - 1; i >= 0; i--) if (far.own[i] === c) { if (near.n < near.cap) { copy(far, i, near, near.n++); near.dirty = true; drop(far, i); } else if (!far.meshes.length) drop(far, i); else far.own[i] = c; } } }

  /* ---- placing ---- */
  const P = new THREE.Vector3(), R = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler(0, 0, 0, 'YXZ'), at = { x: 0, y: 0, z: 0 }, stats = { dropped: 0, chunks: 0, lists: allLists };
  let route = path, cc = 0, isNear = false, r = rng(1);
  const gh = (s, lat) => ground(s, lat, seed);
  // put a prop at (s,lat); y0 = height above the path surface; returns its slot or -1. Keeps the running corridor clear by itself.
  function put(name, s, lat, y0, yaw, sx, sy, sz, t1 = 0, t2 = 0, pitch = 0) {
    const K = kinds[name]; if (Q === 0 && Math.abs(lat) > 19 && THIN.has(name) && r() < 0.42) return -1; if (!THROUGH.has(name)) { const b = K.box, c = Math.abs(Math.cos(yaw)), q = Math.abs(Math.sin(yaw)), hx = Math.max(-b.min.x, b.max.x) * sx, hz = Math.max(-b.min.z, b.max.z) * sz, e = Math.min(c * hx + q * hz, Math.hypot(hx, hz)) + 2.24; if (Math.abs(lat) < e) lat = lat < 0 ? -e : e; }
    let L = isNear || !K.far ? K.near : K.far; if (L.n >= L.cap) { if (L === K.near && K.far?.meshes.length && K.far.n < K.far.cap) L = K.far; else { stats.dropped++; return -1; } }
    const i = L.n++; route.at(s, lat, y0, at); P.set(at.x, at.y, at.z); R.setFromEuler(E.set(pitch, route.yaw(s) + yaw, 0)); X4.compose(P, R, S.set(sx, sy, sz)).toArray(L.mat.array, i * 16); L.own[i] = cc; L.dirty = true;
    const a = L.aux, k = i * 8; a[k] = at.x; a[k + 1] = at.y; a[k + 2] = at.z; a[k + 3] = route.yaw(s) + yaw; a[k + 4] = sx; a[k + 5] = r() * 6.283; a[k + 6] = r(); a[k + 7] = lat;
    if (L.c1 && t1) L.c1.array.set(col(t1), i * 3); else if (L.c1) L.c1.array.fill(1, i * 3, i * 3 + 3); if (L.c2 && t2) L.c2.array.set(col(t2), i * 3); else if (L.c2) L.c2.array.fill(1, i * 3, i * 3 + 3); return i;
  }
  const seat = (s, lat, rad) => { const h = gh(s, lat), q = Math.min(gh(s + rad, lat), gh(s - rad, lat), gh(s, lat + rad), gh(s, lat - rad)); return Math.min(h, q * 0.6 + h * 0.4); };
  function shade(s, lat, rad) { if (Math.abs(lat) > 26 || Math.abs(lat) - rad < 2.05) { if (Math.abs(lat) > 26) return; rad = Math.abs(lat) - 2.05; } const i = put('blob', s, lat, 0, 0, 0.01, 1, 0.01); if (i < 0) return; const L = isNear ? kinds.blob.near : kinds.blob.far, e = 0.6, gx = (gh(s, lat + e) - gh(s, lat - e)) / (2 * e), gz = (gh(s + e, lat) - gh(s - e, lat)) / (2 * e) + route.dy(s); route.at(s, lat, gh(s, lat) + 0.05, at); P.set(at.x, at.y, at.z); R.setFromEuler(E.set(Math.atan(gz), route.yaw(s), Math.atan(gx))); X4.compose(P, R, S.set(rad, 1, rad)).toArray(L.mat.array, i * 16); }
  // occupied circles, kept for this chunk and the one before
  const occ = [new Float32Array(192), new Float32Array(192)], on = [0, 0]; let cur = 0;
  function free(s, lat, rad, take = true) { for (let b = 0; b < 2; b++) { const o = occ[b]; for (let i = 0; i < on[b]; i++) { const ds = o[i * 3] - s, dl = o[i * 3 + 1] - lat, q = o[i * 3 + 2] + rad; if (ds * ds + dl * dl < q * q) return false; } } if (take && on[cur] < 64) { const i = on[cur]++ * 3; occ[cur][i] = s; occ[cur][i + 1] = lat; occ[cur][i + 2] = rad; } return true; }
  const pick = (a) => a[Math.floor(r() * a.length)], span = (a, b) => a + (b - a) * r();
  function tree(kind, s, lat, k, tint) { if (Math.abs(lat) > 15) { put('treeFar', s, lat, seat(s, lat, 0.6) - 0.1, r() * 6.28, k * span(0.9, 1.15), k * (kind === 'treeB' ? 1.3 : 1), k * span(0.9, 1.15), tint); return; } put(kind, s, lat, seat(s, lat, 0.4) - 0.05, r() * 6.28, k, k * span(0.92, 1.12), k, tint); shade(s, lat, 1.7 * k); }
  function thing(name, s, lat, k, yaw, tint, rad, sink = 0.05) { const y = seat(s, lat, rad * 0.7) - sink * k, i = put(name, s, lat, y, yaw, k, k, k, tint); if (i >= 0) shade(s, lat, rad * 1.25); return y; }
  function puffs(s, lat, y, k, n) { if (!Q) n = Math.max(2, n - 1); for (let j = 0; j < n; j++) { const i = put('steam', s, lat, y, 0, k, k, k); if (i >= 0) kinds.steam.near.aux[i * 8 + 5] = j / n; } }

  /* ---- the three places ---- */
  function meadowSide(c, side, w) {
    const s0 = c * CHUNK, theme = Math.floor(hash(Math.floor(c / 2.5) + 7, side * 5 + seed) * 4), v = flank(s0 + 10, side, seed), wet = v < 0.36;
    if (r() < w && Math.abs(c % 6) === (side > 0 ? 2 : 5)) { const s = s0 + span(6, 14), lat = side * span(27, 36); if (free(s, lat, 6)) { const k = span(1.15, 1.5), y = seat(s, lat, 2.5), yaw = -side * 0.35; put('mill', s, lat, y, yaw, k, k, k); const i = put('sails', s, lat, y + 10.1 * k, yaw, k, k, k); if (i >= 0) kinds.sails.near.aux[i * 8 + 7] = 2.4 * k; } }
    // middle distance: blankets and cushions on the slopes, groves behind
    for (let k = 0; k < 1; k++) if (r() < w * 0.75) { const s = s0 + span(3, 17), lat = side * span(11.5, 17); if (free(s, lat, 5.6) && gh(s, lat) > -2) put('quilt', s, lat, seat(s, lat, 3) - 0.2, span(-0.5, 0.5), 1, span(0.9, 1.25), 1); }
    if (r() < w * 0.6 * dens) { const s = s0 + span(2, 18), lat = side * span(28, 55), k = span(1.6, 2.4); if (free(s, lat, 8)) put('quilt', s, lat, seat(s, lat, 5) - 0.3, r() * 6, k, k, k); }
    for (let k = 0; k < 2; k++) if (r() < w * 0.55) { const s = s0 + span(0, 20), lat = side * span(10, 24), q = span(1.2, 2.2); if (gh(s, lat) > -2.4 && free(s, lat, 1.9 * q)) { const y = seat(s, lat, 1.4 * q); put('pillow', s, lat, y + 0.45 * q, r() * 6.28, q, q, q, pick(PILLOW), 0, span(-0.12, 0.12)); shade(s, lat, 2.1 * q); if (r() < 0.45) put('pillow', s + span(-0.3, 0.3), lat, y + 1.55 * q, r() * 6.28, q * 0.78, q * 0.8, q * 0.78, pick(PILLOW), 0, span(-0.15, 0.15)); } }
    for (let k = 0, n = Math.round(8 * dens); k < n; k++) if (r() < w) { const s = s0 + r() * 20, lat = side * (15 + 62 * r() * r()), q = span(1.0, 1.9); if (noise(s / 24 + 3, lat / 17 + 40) > 0.4 && gh(s, lat) > waterLevel(s) + 0.6 && free(s, lat, 1.1 * q)) tree(r() < 0.3 ? 'treeB' : 'treeA', s, lat, q, r() < 0.1 ? pick(BLOSSOM) : pick(GREENS)); }
    if (wet) for (let k = 0; k < 4; k++) if (r() < w) { const s = s0 + r() * 20, lat = side * span(11, 15), q = span(0.7, 1.6); put('rock', s, lat, gh(s, lat) - 0.1, r() * 6, q, q, q, pick([0xffffff, 0xe8dcf0, 0xffe6d8])); }
    // close by: something every few metres, by theme
    for (let k = 0; k < 4; k++) { if (r() > w) continue; const s = s0 + (k + 0.2 + r() * 0.6) * 5, near = side * span(4.4, 7.6), q = r();
      if (theme === 0) { if (q < 0.42) { if (free(s, near, 1.8)) { const z = span(0.85, 1.15), y = seat(s, near, 1); put('pillow', s, near, y + 0.5 * z, span(-0.6, 0.6) + PI / 2, z, z, z, pick(PILLOW), 0, span(-0.1, 0.1)); shade(s, near, 2); if (r() < 0.5) put('pillow', s, near + side * 0.2, y + 1.42 * z, r() * 6, z * 0.72, z * 0.75, z * 0.72, pick(PILLOW)); } } else if (q < 0.75) { if (free(s, near, 1.3)) tree('treeB', s, near, span(0.85, 1.1), pick(GREENS)); } else bushAt(s, near, side); }
      else if (theme === 1) { if (q < 0.62) { const lat = side * span(4.4, 8.5); if (free(s, lat, 1.5)) tree(q < 0.4 ? 'treeA' : 'treeB', s, lat, span(0.95, 1.4), r() < 0.22 ? pick(BLOSSOM) : pick(GREENS)); } else if (q < 0.76) { if (free(s, near, 1.2)) thing('mushroom', s, near, span(0.7, 1.1), r() * 6, 0, 1.3); } else bushAt(s, near, side); }
      else if (theme === 2) { if (q < 0.4) { if (free(s, near, 1)) thing('dandelion', s, near, span(0.7, 1.2), r() * 6, 0, 0.5); } else if (q < 0.62) { const lat = side * span(6, 9); if (free(s, lat, 1.6)) tree('treeA', s, lat, span(1.0, 1.35), pick(r() < 0.5 ? BLOSSOM : GREENS)); } else bushAt(s, near, side); }
      else { if (q < 0.4) { if (free(s, near, 1.4)) thing('mushroom', s, near, span(0.9, 1.7), r() * 6, 0, 1.4); } else if (q < 0.65) { if (free(s, near, 0.8)) thing('dandelion', s, near, span(0.8, 1.35), r() * 6, 0, 0.5); } else if (q < 0.85) { const lat = side * span(5, 8); if (free(s, lat, 1.4)) tree('treeB', s, lat, span(0.8, 1.2), pick(GREENS)); } else bushAt(s, near, side); }
    }
    if ((theme === 0 || theme === 2) && w > 0.6) for (let k = 0; k < 7; k++) { const s = s0 + (k + 0.5) * (20 / 7); put('fence', s, side * 2.95, gh(s, side * 2.95) + 0.05, 0, 1, 1, 1.01, theme ? 0xffffff : 0xfff0e2, 0, route.pitch(s)); }
  }
  function bushAt(s, lat, side) { if (!free(s, lat, 0.9)) return; const k = span(0.9, 1.6), y = seat(s, lat, 0.4) - 0.08, yaw = r() * 6.28; put('bush', s, lat, y, yaw, k, k, k, pick(GREENS)); if (r() < 0.6) put('blooms', s, lat, y, yaw, k, k, k, pick(PETALS)); shade(s, lat, 1.15 * k); }
  function carpet(c, side, w0, w2) { // grass and flowers in drifts, close to the path only
    const s0 = c * CHUNK, w = w0 + w2 * 0.6; if (w < 0.05) return; const tint = (i) => PETALS[Math.floor(hash(c * 3 + i, side * 7 + seed) * PETALS.length)];
    for (let k = 0, n = Math.round(84 * dens * w); k < n; k++) { const a = r(), lat = side * (2.24 + 7 * a * a * a), s = s0 + r() * 20, q = span(0.75, 1.4); put('grass', s, lat, gh(s, lat) - 0.02, span(-0.6, 0.6), q, q, q, w2 > w0 ? pick([0x8fe0c0, 0x66c8ae, 0xb8f0d0]) : pick(GREENS)); }
    for (let d = 0; d < 3; d++) { const cs = s0 + r() * 20, cl = span(2.6, 6.8), t = tint(d), kind = hash(c + d, side + 3) < 0.55 ? 'flowerA' : 'flowerB', n = Math.round(span(6, 15) * dens * w); for (let k = 0; k < n; k++) { const e = r() * 6.28, q = Math.sqrt(r()), s = cs + Math.cos(e) * q * 3.2, lat = side * Math.max(2.3, cl + Math.sin(e) * q * 1.5), z = span(0.8, 1.35); put(kind, s, lat, gh(s, lat) - 0.03, span(-0.8, 0.8), z, z, z, r() < 0.16 ? 0xffffff : t); } }
  }
  function townSide(c, side, w) {
    const s0 = c * CHUNK, v = flank(s0 + 10, side, seed), sea = v < 0.36, base = -7.25;
    for (let k = 0; k < 8; k++) if (r() < w * 1.6 - 0.2) { const s = s0 + (k + 0.5) * 2.5; put('rail', s, side * 3.36, -0.07, 0, 1, 1, 1, 0xffffff, 0, route.pitch(s)); }
    for (let k = 0; k < 4; k++) if (r() < w * 0.55) { const s = s0 + (k + 0.15 + 0.7 * r()) * 5; put(pick(['potA', 'potB']), s, side * 2.72, -0.07, side > 0 ? -PI / 2 : PI / 2, 0.62, span(0.68, 0.85), 0.62); }
    // front row: shoulder to shoulder, their top floors level with the terrace
    for (let s = s0 + 3.33, k = 0; k < 3; k++) { const q = r(), gap = sea ? 0.62 : 0.2; if (r() < w) { if (q < gap) { const lat = side * 6.4; if (q < gap * 0.55) put('washing', s, side * 6.0, span(-0.6, 0.6), side * PI / 2 + span(-0.12, 0.12), 0.72, 0.9, 0.9); else for (let j = 0; j < 2; j++) { const k = span(1.0, 1.25); put('cypress', s + j * 2.2 - 1.1, lat - side * 0.6 + side * j * 1.4, base, r() * 6, k * 0.95, k * span(1.05, 1.3), k * 0.95, pick([0x5fae72, 0x6fc07c, 0x52a578])); } }
      else { const kind = q < 0.52 ? 'houseA' : q < 0.76 ? 'houseB' : 'houseC', up = kind === 'houseB' ? span(-1.6, 0.6) : kind === 'houseA' ? span(0.9, 2.7) : span(-0.8, 1.6), lat = side * (kind === 'houseC' ? 6.95 : kind === 'houseB' ? 6.2 : 6.65); const wd = kind === 'houseC' ? 1.08 : kind === 'houseB' ? 1.42 : 1.22; put(kind, s, lat, base + up, side > 0 ? -PI / 2 : 0, side > 0 ? wd : 1, 1, side > 0 ? 1 : wd, pick(WALLS), pick(ROOFS)); } } s += 6.667; }
    // rows climbing the hill behind, or boats on the water
    if (sea) { for (let k = 0; k < 2; k++) if (r() < w * 0.8) { const s = s0 + r() * 20, lat = side * span(19, 52), q = span(0.9, 1.5); put('boat', s, lat, waterLevel(s) - 0.12, r() * 6.28, q, q, q, pick([0xffffff, 0xffe0d0, 0xd8f0ff, 0xffd0dc])); } for (let k = 0; k < 4; k++) if (r() < w) { const s = s0 + r() * 20, lat = side * span(84, 104); put('houseFar', s, lat, seat(s, lat, 2) - 0.8, side > 0 ? -PI / 2 : 0, 1.2, span(0.9, 1.4), 1.2, pick(WALLS)); } }
    else { const rows = [12.5, 18.2, 25, 33, 43, 56, 72]; if (r() < w && Math.abs(c % 5) === (side > 0 ? 1 : 3)) { const s = s0 + span(6, 14), lat = side * span(19, 24); if (free(s, lat, 4)) put('tower', s, lat, seat(s, lat, 2) - 0.5, side > 0 ? -PI / 2 : 0, 1.05, 1.05, 1.05); }
      for (let q = 0; q < rows.length; q++) for (let k = 0; k < 3; k++) { if (r() > w * (0.94 - q * 0.05) * (0.35 + 0.65 * dens)) continue; const s = s0 + (k + 0.5) * 6.67 + span(-0.9, 0.9), lat = side * (rows[q] + span(-1, 1)), z = 1 + q * 0.06; if (!free(s, lat, 2.3)) continue; if (r() < 0.2) { if (r() < 0.4) put('cypress', s, lat, seat(s, lat, 1) - 0.4, r() * 6, 1.1, span(0.8, 1.2), 1.1, 0x5fae72); else put('treeFar', s, lat, seat(s, lat, 1) - 0.2, r() * 6, 1.4, span(1.2, 1.6), 1.4, pick([0x5fb072, 0x7cc47c, 0x9ad07a])); continue; } put('houseFar', s, lat, seat(s, lat, 2) - 0.8, side > 0 ? -PI / 2 : 0, z, span(0.85, 1.35), z, pick(WALLS)); } }
    if (r() < w * 0.5) put('kite', s0 + r() * 20, side * span(9, 24), span(9, 15), span(-0.4, 0.4), 1.2, 1.2, 1.2, pick([0xff7fa0, 0x5fc4d8, 0xffc34d, 0xa98af0]));
  }
  function breakfastSide(c, side, w) {
    const s0 = c * CHUNK, v = flank(s0 + 10, side, seed), sel = Math.floor(hash(c, side * 3 + seed) * 5);
    // far giants
    if (r() < w * 0.8) { const s = s0 + span(4, 16), lat = side * span(30, 58), k = span(2.6, 4.2); if (free(s, lat, 2.4 * k)) { const y = seat(s, lat, 4) - 0.4; if (sel < 2) { const yaw = side > 0 ? PI + span(-0.4, 0.4) : span(-0.4, 0.4); put('teapot', s, lat, y, yaw, k, k, k, pick(CHINA)); puffs(s, lat, y + 4.4 * k, k * 0.75, 3); } else if (sel < 4) put('pancakes', s, lat, y, r() * 6, k, k * 1.25, k); else put('bowl', s, lat, y, 0, k, k, k, pick(CHINA)); } }
    for (let k = 0; k < 3; k++) if (r() < w * dens * 0.9) { const s = s0 + r() * 20, lat = side * span(22, 70), q = span(1.6, 3); if (gh(s, lat) > -2 && free(s, lat, 1.4 * q)) put('strawbush', s, lat, seat(s, lat, q * 0.5) - 0.2, r() * 6, q, q, q); }
    for (let k = 0, n = Math.round(5 * dens); k < n; k++) if (r() < w) { const s = s0 + r() * 20, lat = side * span(20, 84), q = span(1.1, 2); if (gh(s, lat) > -2 && free(s, lat, 1.2 * q)) put('treeFar', s, lat, seat(s, lat, q * 0.5) - 0.2, r() * 6, q, q, q, pick([0xffaed0, 0xffc8dc, 0x86dcb4, 0xb8ecc0])); }
    // middle: one big set piece each side, with a cloth or a fried-egg pond
    { const s = s0 + span(5, 15), lat = side * span(12, 17), q = r(); if (r() < w * 0.95 && gh(s, lat) > -2.2 && free(s, lat, 3.6)) { const k = span(1.25, 1.7); if (q < 0.26) { const y = thing('teapot', s, lat, k, side > 0 ? PI - 0.3 : 0.3, pick(CHINA), 2.5 * k); puffs(s, lat + side * 0, y + 4.4 * k, k * 0.7, 4); } else if (q < 0.48) { const y = thing('mug', s, lat, k * 1.15, r() * 6, pick(CHINA), 1.5 * k); if (r() < 0.6) { put('mug', s, lat, y + 2.72 * k * 1.15, r() * 6, k * 0.95, k * 0.95, k * 0.95, pick(CHINA)); puffs(s, lat, y + 5.7 * k, k * 0.6, 3); } else puffs(s, lat, y + 3.3 * k, k * 0.6, 3); } else if (q < 0.68) thing('pancakes', s, lat, k * 1.2, r() * 6, 0, 2 * k * 1.2); else if (q < 0.84) thing('honey', s, lat, k, r() < 0.5 ? 0 : 0.6, 0, 1.6 * k); else thing('bowl', s, lat, k, 0, pick(CHINA), 1.8 * k); } }
    if (r() < w * 0.55) { const s = s0 + r() * 20, lat = side * span(10.5, 24); if (free(s, lat, 5.5) && gh(s, lat) > -2) { const k = span(0.85, 1.2); put('gingham', s, lat, seat(s, lat, 3) - 0.25, span(-0.4, 0.4), k, k, k); } }
    if (r() < w * 0.55) { const s = s0 + r() * 20, lat = side * span(9.5, 22), k = span(1, 1.6); if (free(s, lat, 2.3 * k)) put('orange', s, lat, seat(s, lat, 1) + 1.0 * k, -side * span(0.25, 0.8), k, k, k); }
    if (r() < w * 0.5) for (let j = 0; j < 2; j++) { const s = s0 + r() * 20, lat = side * span(9, 20), k = span(0.8, 1.1); if (gh(s, lat) > -2 && free(s, lat, 0.6)) put('fork', s, lat, seat(s, lat, 0.3), span(-0.5, 0.5), k, k, k); }
    // close: a parade of treats
    for (let k = 0; k < 4; k++) { if (r() > w) continue; const s = s0 + (k + 0.2 + 0.6 * r()) * 5, lat = side * span(4.6, 7.4), q = r(), z = span(0.75, 1.05);
      if (q < 0.15) { if (free(s, lat, 1.3)) { const y = thing('mug', s, lat, z * 0.85, side > 0 ? PI / 2 : -PI / 2 + 0.4, pick(CHINA), 1.4 * z); puffs(s, lat, y + 2.6 * z, 0.42, 3); } } else if (q < 0.29) { if (free(s, lat, 1.5)) thing('croissant', s, lat, z * 0.95, r() * 6, 0, 1.7 * z); } else if (q < 0.41) { if (free(s, lat, 1.6)) thing('sugar', s, lat, z * 0.9, span(-0.5, 0.5), 0, 1.5 * z); }
      else if (q < 0.55) { if (free(s, lat, 1.2)) thing('berry', s, lat, z * 0.85, r() * 6, 0, 1.0 * z); } else if (q < 0.67) { if (free(s, lat, 1)) thing('eggcup', s, lat, z * 0.75, 0, 0, 0.9 * z); } else if (q < 0.79) { if (free(s, lat, 1.7)) thing('pancakes', s, lat, z * 0.75, r() * 6, 0, 1.5 * z); } else if (q < 0.87) { const l2 = side * span(5.4, 7.5); if (free(s, l2, 2.2)) { put('egg', s, l2, gh(s, l2) + 0.02, r() * 6, z * 0.95, 1, z * 0.95, 0, 0, Math.atan((gh(s + 1, l2) - gh(s - 1, l2)) / 2)); } } else if (free(s, lat, 1)) thing('strawbush', s, lat, z * 1.15, r() * 6, 0, 1.1 * z); }
    if (hash(Math.floor(c / 2), side + 9 + seed) < 0.42 && w > 0.6) for (let k = 0; k < 8; k++) { const s = s0 + (k + 0.5) * 2.5; put('wafer', s, side * 2.95, gh(s, side * 2.95), 0, 1, 1, 0.98, 0, 0, route.pitch(s)); }
  }
  const W = [0, 0, 0];
  function across(c) { // things that belong to the chunk as a whole
    const s0 = c * CHUNK; weights(s0 + 10, W);
    if (W[1] > 0.5) for (const o of Q ? [4, 14] : [9]) { const i = put('lights', s0 + o, 0, -0.07, 0, 1, 1, 1); if (i >= 0) put('bulbs', s0 + o, 0, -0.07, 0, 1, 1, 1, 0xffffff); }
    if (W[2] > 0.8 && Math.abs(c) % 5 === 1) { const s = s0 + 9, flip = r() < 0.5, sd = flip ? -1 : 1, k = 1.78; if (put('spoon', s, 0, 0, flip ? PI : 0, 1, 1, 1) >= 0) { on[cur] = Math.min(on[cur], 60); free(s, sd * 5.9, 3); free(s, -sd * 5.9, 3.4); thing('mug', s, sd * 5.5, k, sd > 0 ? 0 : PI, pick(CHINA), 2.6, 0); puffs(s, sd * 5.5, 5.4, 0.8, 3); put('pancakes', s, -sd * 5.95, 5.12 - 2.95 * 1.72, r() * 6, 1.72, 1.72, 1.72); shade(s, -sd * 5.95, 3.8); } }
    if (hash(c, 77 + seed) < 0.3) { const sd = r() < 0.5 ? -1 : 1, k = span(1.1, 1.7); put('balloon', s0 + 10, sd * span(20, 60), span(15, 30), r() * 6, k, k, k, pick([0xff9fb4, 0xffd07a, 0x9fd4f2, 0xc4b0f6, 0xffb08c])); }
  }

  /* ---- building, a slice per frame ---- */
  const terrain = new Terrain(quality, seed), pool = []; for (let i = 0; i < 10; i++) { const g = new GroundChunk(groundMat, terrain.L); pool.push(g); root.add(g.mesh); }
  stats.pool = pool; const STEPS = 14; let job = null, step = 0, first = 0, next = 0, eye = 0; const live = new Int32Array(32).fill(-1e9), nearSet = new Int32Array(32).fill(-1e9); // ring by chunk number
  function doStep() {
    const c = job.c, half = step & 1; cc = c; const st = step++; stats.last = st;
    if (st === 0) { terrain.start(job, route, c); terrain.heights(job, route, c, 0); } else if (st === 1) terrain.heights(job, route, c, 1); else if (st < 4) terrain.land(job, route, c, st - 2); else if (st === 4) terrain.water(job, route, c); else if (st === 5) terrain.kerbs(job, route, c); else if (st < 8) { terrain.L.stonesDone = 0; terrain.stones(job, route, c, st === 6 ? 0 : 50, st === 6 ? 50 : 100); }
    else {
      isNear = c * CHUNK < eye + NEAR; if (st === 8) { cur ^= 1; on[cur] = 0; } r = rng(c * 7919 + seed * 104729 + st * 31); weights(c * CHUNK + 10, W); const a = W[0], b = W[1], d = W[2], sd = half ? 1 : -1;
      if (st === 8) across(c); else if (st < 11) { const q = st === 9 ? -1 : 1; if (b > 0.02) townSide(c, q, b); if (d > 0.02) breakfastSide(c, q, d); } else if (st < 13) { const q = st === 11 ? -1 : 1; if (a > 0.02) meadowSide(c, q, a); } else { carpet(c, -1, a, d); carpet(c, 1, a, d); job.setNear(isNear); job.done(); if (isNear) nearSet[c & 31] = c; job = null; } void sd;
    }
  }
  function begin(c) { let g = null; for (const q of pool) if (q.c === -1e9) { g = q; break; } if (!g) { let lo = pool[0]; for (const q of pool) if (q.c < lo.c) lo = q; free1(lo); g = lo; } g.c = c; g.mesh.visible = false; job = g; step = 0; live[c & 31] = c; }
  function free1(g) { release(g.c); live[g.c & 31] = -1e9; nearSet[g.c & 31] = -1e9; g.c = -1e9; g.mesh.visible = false; }
  function clear() { job = null; for (const g of pool) if (g.c !== -1e9) free1(g); live.fill(-1e9); nearSet.fill(-1e9); on[0] = on[1] = 0; for (const n in kinds) for (const L of [kinds[n].near, kinds[n].far]) if (L && n !== 'flutter' && n !== 'bird') { L.n = 0; L.dirty = true; } }
  function fill(s) { clear(); eye = s; first = Math.floor((s - BEHIND) / CHUNK); next = first; const last = Math.floor((s + AHEAD) / CHUNK); while (next <= last) { begin(next++); while (job) doStep(); } flush(); }

  /* ---- small lives ---- */
  const V = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), R2 = new THREE.Quaternion(), wing = kinds.flutter.near, birds = kinds.bird.near, bugs = wing.cap >> 1; let time = 0;
  { const q = rng(3), t = [0xffb84f, 0xff8fb0, 0x8fc4ff, 0xfff0a0, 0xc9a0ff]; for (let i = 0; i < wing.cap; i++) wing.c1.array.set(col(t[(i >> 1) % t.length]), i * 3); for (let i = 0; i < birds.cap; i++) { birds.c1.array.set(col(i % 5 ? 0xffffff : 0xffe0d0), i * 3); birds.aux[i * 8] = q(); } wing.dirty = birds.dirty = true; }
  function animate(view) {
    const t = time; uTime.value = t % 1000;
    let L = kinds.sails.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux; R.setFromEuler(E.set(0, a[k + 3], 0)).multiply(R2.setFromAxisAngle(Z, t * 0.55 + a[k + 5])); V.set(Math.sin(a[k + 3]) * a[k + 7], 0, Math.cos(a[k + 3]) * a[k + 7]); P.set(a[k] + V.x, a[k + 1], a[k + 2] + V.z); X4.compose(P, R, S.setScalar(a[k + 4])).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.orange.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux; R.setFromEuler(E.set(-0.12, a[k + 3], 0)).multiply(R2.setFromAxisAngle(Z, t * (0.18 + a[k + 6] * 0.2) + a[k + 5])); P.set(a[k], a[k + 1], a[k + 2]); X4.compose(P, R, S.setScalar(a[k + 4])).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.balloon.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux; R.setFromEuler(E.set(0, a[k + 3] + t * 0.05, 0.05 * Math.sin(t * 0.5 + a[k + 5]))); P.set(a[k] + 1.5 * Math.sin(t * 0.13 + a[k + 5]), a[k + 1] + 0.9 * Math.sin(t * 0.4 + a[k + 5]), a[k + 2]); X4.compose(P, R, S.setScalar(a[k + 4] * smooth(150, 112, view.z - a[k + 2]))).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.kite.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux, f = a[k + 5]; R.setFromEuler(E.set(-0.35 + 0.12 * Math.sin(t * 1.3 + f), a[k + 3] + 0.3 * Math.sin(t * 0.6 + f), 0.4 * Math.sin(t * 0.9 + f))); P.set(a[k] + 1.4 * Math.sin(t * 0.7 + f), a[k + 1] + 0.8 * Math.sin(t * 1.1 + f * 2), a[k + 2]); X4.compose(P, R, S.setScalar(a[k + 4])).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.boat.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux, f = a[k + 5]; R.setFromEuler(E.set(0.03 * Math.sin(t * 0.8 + f), a[k + 3], 0.06 * Math.sin(t * 0.9 + f * 2))); P.set(a[k], a[k + 1] + 0.07 * Math.sin(t * 1.1 + f), a[k + 2]); X4.compose(P, R, S.setScalar(a[k + 4])).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.steam.near; for (let i = 0; i < L.n; i++) { const k = i * 8, a = L.aux, q = (t * 0.16 + a[k + 5]) % 1, z = a[k + 4], g = z * (0.5 + 1.35 * Math.sin(Math.min(1, q * 1.05) * PI) * (0.5 + 0.7 * q)); R.setFromEuler(E.set(0, a[k + 6] * 6 + t * 0.2, 0)); P.set(a[k] + z * (0.5 * Math.sin(q * 5 + a[k + 6] * 6) * q + 0.5 * q), a[k + 1] + z * 4.4 * q, a[k + 2]); X4.compose(P, R, S.setScalar(Math.max(0.001, g * smooth(1, 0.82, q)))).toArray(L.mat.array, i * 16); } if (L.n) L.mat.needsUpdate = true;
    L = kinds.bulbs.near; if (L.n) { for (let i = 0; i < L.n; i++) { const w = 0.86 + 0.14 * Math.sin(t * 2.6 + L.aux[i * 8 + 5]); L.c1.array[i * 3] = w; L.c1.array[i * 3 + 1] = w * 0.96; L.c1.array[i * 3 + 2] = w * 0.86; } L.c1.needsUpdate = true; }
    // butterflies keep the runner company beside the path
    weights(view.s + 10, W); const show = 1 - W[1]; for (let i = 0; i < bugs; i++) { const sp = 21, o = ((i * 7.3 - view.s * 0.86) % sp + sp) % sp, s = view.s + 1.5 + o, sd = i & 1 ? 1 : -1, lat = sd * (3.6 + 1.5 * Math.sin(t * 0.7 + i * 2.1) + (i % 3) * 0.5), h = 1.1 + 0.55 * Math.sin(t * 1.3 + i) + 0.25 * Math.sin(t * 3.1 + i * 3), k = (0.24 + (i % 3) * 0.05) * show * smooth(0, 2, o) * smooth(sp, sp - 4, o); route.at(s, lat, Math.max(h, gh(s, lat) + 0.6), at); const yaw = 0.9 * Math.sin(t * 0.8 + i * 1.7), fl = 0.25 + 1.05 * Math.abs(Math.sin(t * 9 + i * 2)); for (let j = 0; j < 2; j++) { R.setFromEuler(E.set(0.35, yaw, j ? fl : -fl + 0)); P.set(at.x, at.y, at.z); X4.compose(P, R, S.set(j ? k : -k, k, k)).toArray(wing.mat.array, (i * 2 + j) * 16); } } wing.mat.needsUpdate = true;
    // a loose flock crossing the sunrise
    const span1 = 150, fx = ((t * 5) % span1) - span1 / 2; for (let i = 0; i < birds.cap; i++) { const g = i % 7, sd = g & 1 ? 1 : -1, row = (g + 1) >> 1, far = i > 6 ? 1 : 0, x = (far ? -0.7 : 1) * fx - row * 2.4 * (far ? -0.7 : 1) + birds.aux[i * 8], y = 15 + far * 8 + 1.2 * Math.sin(t * 0.7 + far) + sd * 0.35 * row; P.set(view.x + x, view.y + y, view.z - 78 - far * 25 + sd * row * 1.9); R.setFromEuler(E.set(0, far ? PI / 2 : -PI / 2, 0)); const k = 0.95 + far * 0.3, f = 0.35 + 0.95 * Math.sin(t * 5.2 + i * 1.3); X4.compose(P, R, S.set(k, k * f, k)).toArray(birds.mat.array, i * 16); } birds.mat.needsUpdate = true;
  }
  const info = { index: 0, name: NAMES[0], next: NAMES[1], blend: 0, weights: [0, 0, 0] };
  const world = {
    group: root, stats, kinds,
    // the strongest biome at s: { index, name, next, blend 0..1 towards the next, weights } (one shared object; copy it to keep it)
    biomeAt(s) { info.index = weights(s, info.weights); info.name = NAMES[info.index]; info.next = NAMES[(info.index + 1) % 3]; info.blend = info.weights[(info.index + 1) % 3]; return info; },
    update(dt, t, view) {
      time += Math.min(dt || 0, 0.1); eye = view.s; const lo = Math.floor((eye - BEHIND) / CHUNK), hi = Math.floor((eye + AHEAD) / CHUNK);
      if (lo > next + 1 || hi < next - 3 || (first < lo - 3)) fill(eye); // jumped: rebuild at once
      while (first < lo) { for (const g of pool) if (g.c === first && g !== job) { free1(g); break; } first++; }
      if (!job && next <= hi) begin(next++); if (job) { doStep(); if (job && (next <= hi || job.c * CHUNK < eye + AHEAD - 26)) doStep(); }
      else { const e = Math.floor((eye + NEAR) / CHUNK); for (let k = first; k <= e; k++) if (live[k & 31] === k && nearSet[k & 31] !== k) { nearSet[k & 31] = k; promote(k); for (const g of pool) if (g.c === k) g.setNear(true); break; } }
      flush(); animate(view);
    },
    reset(p) { if (p) route = p; time = 0; fill(0); },
    dispose() { scene.remove(root); for (const L of allLists) for (const m of L.meshes) { m.geometry.dispose(); m.dispose(); } for (const g of pool) g.geo.dispose(); for (const k in mats) mats[k].dispose(); groundMat.dispose(); tex.dispose(); },
  };
  fill(0); return world;
}
