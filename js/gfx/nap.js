// The Nap: an enormous, drowsy night cloud that rolls after the runner.
// From the front (title, look-back, caught) it is a full character. In the chase view, where it is behind the camera,
// it leans in round the edges of the picture as nap.gap shrinks: puffs, mist, stars and two stubby hands.
import * as THREE from 'three';
import { C } from '../config.js';
import { Mesher, mat, ball, lathe, cut, tube, plate, roundPoly, clamp, lerp, sstep, lin, mix, noise, rng, tris } from './items_geo.js';
import { rimmed } from './items_mats.js';

const TAU = Math.PI * 2, FACE = { y: 2.95, z: -0.75, rx: 2.35, ry: 2.05, rz: 2.0 };
const onFace = (dx, dy) => { const dz = -Math.sqrt(Math.max(0.05, 1 - dx * dx - dy * dy)); return [dx * FACE.rx, FACE.y + dy * FACE.ry, FACE.z + dz * FACE.rz]; };
const EYES = [onFace(-0.37, 0.22), onFace(0.37, 0.22)], EYE_R = 0.56, MOUTH = onFace(0, -0.3);
const N = { low: { d: 2, body: 28, wing: 14, top: 6, stars: 10, mist: 12 }, med: { d: 3, body: 40, wing: 18, top: 8, stars: 22, mist: 20 }, high: { d: 4, body: 35, wing: 20, top: 10, stars: 20, mist: 28 } };

/* ---------- geometry ---------- */
function puffGeo(d) { // a lumpy cap that looks along +z; creases are baked into the colour, normals are softened towards the axis
  const g = cut(ball(d, (x, y, z) => 1 + 0.045 * Math.sin(x * 4.2 + 1) * Math.sin(y * 4.7) + 0.012 * Math.sin(x * 7 - y * 6 + z * 5)), (x, y, z) => z > -0.42), Q = g.attributes.normal, v = new THREE.Vector3(); for (let i = 0; i < Q.count; i++) { v.fromBufferAttribute(Q, i); v.z += 0.42; v.normalize(); Q.setXYZ(i, v.x, v.y, v.z); }
  const M = new Mesher(); M.add(g, null, (p) => { const k = sstep(-0.35, 0.72, p.z); return [lerp(0.42, 1.12, k), lerp(0.38, 1.1, k), lerp(0.6, 1.08, k)]; }); return M.build();
}
function faceGeo(d) {
  const g = cut(ball(d), (x, y, z) => z < 0.35), M = new Mesher(), base = lin(0x7f6ade, 1.1), hi = lin(0xa898ff, 1.1), lo = lin(0xbfb2ff, 1.08), pink = lin(0xff8fc0, 1.12), deep = lin(0x4d3aa6);
  M.add(g, mat(0, FACE.y, FACE.z, 0, 0, 0, FACE.rx, FACE.ry, FACE.rz), (p, n, l) => { let c = mix(mix(base, hi, sstep(0.0, 0.75, l.y) * 0.5), lo, sstep(-0.12, -0.75, l.y)); for (const s of [-1, 1]) { c = mix(c, pink, 0.85 * sstep(0.27, 0.05, Math.hypot(l.x - s * 0.6, (l.y + 0.13) * 1.25))); c = mix(c, deep, 0.5 * sstep(0.34, 0.2, Math.hypot(l.x - s * 0.37, (l.y - 0.2) * 1.05))); } return mix(c, deep, 0.75 * sstep(-0.35, 0.3, l.z)); });
  // drowsy brows
  for (const s of [-1, 1]) { const a = onFace(s * 0.55, 0.62), b = onFace(s * 0.38, 0.7), c = onFace(s * 0.2, 0.655), out = (q) => [q[0], q[1], q[2] - 0.03]; M.add(tube([out(a), out(b), out(c)], (t) => 0.085 * (0.55 + 0.45 * Math.sin(t * Math.PI)), 10, 7), null, lin(0x3a2a8c)); }
  return M.build();
}
function eyeGeo() { // ball seen from -z, with real edges between white, ring, iris and pupil
  const M = new Mesher(), D = lin(0x2a1450), W = lin(0xfffaf0, 1.14), W2 = lin(0xd9cdf5), bands = [[0, 0.25, D, D], [0.25, 0.5, lin(0xffc24a, 1.15), lin(0xff7a35, 1.05)], [0.5, 0.56, D, D], [0.56, 1.15, W, W], [1.15, 1.75, W, W2]];
  for (const [a, b, c0, c1] of bands) { const n = b > 1 ? 3 : a < 0.5 ? 2 : 1, pts = []; for (let i = 0; i <= n; i++) { const t = lerp(a, b, i / n); pts.push([Math.max(1e-4, Math.sin(t)), Math.cos(t)]); } M.add(lathe(pts.reverse(), 20), mat(0, 0, 0, -Math.PI / 2), (p) => mix(c0, c1, clamp((Math.acos(clamp(-p.z, -1, 1)) - a) / (b - a)))); }
  for (const [x, y, k] of [[0.2, 0.22, 0.13], [-0.14, -0.13, 0.06]]) M.add(ball(2), mat(x, y, -Math.sqrt(1 - x * x - y * y) + 0.01, 0, 0, 0, k, k, 0.035), [1.6, 1.6, 1.6]); return M.build();
}
function lidGeo() { // half shell with a dark lash line at its front edge; hinge along x
  const M = new Mesher(), g = cut(ball(3), (x, y, z) => y > -0.03 && z < 0.5); M.add(g, mat(0, 0, 0, 0, 0, 0, 1.09), (p) => mix(lin(0x5a45bd), lin(0x8a76ea, 1.05), clamp(p.y))); const a = []; for (let i = 0; i <= 10; i++) { const k = (i / 10) * Math.PI; a.push([Math.cos(k) * 1.09, 0, -Math.sin(k) * 1.09]); } M.add(tube(a, (t) => 0.035 + 0.045 * Math.sin(t * Math.PI), 18, 6), null, lin(0x2c1c66)); return M.build();
}
function mouthGeo() { // unit mouth: opens in y, slightly smiling, wrapped on the face
  const M = new Mesher(), wrap = (g) => { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i); P.setXYZ(i, x, y + 0.22 * x * x, P.getZ(i) + (x * x + y * y) * 0.2); } g.computeVertexNormals(); return g; };
  const o = [], n = 28; for (let i = 0; i < n; i++) { const a = (i / n) * TAU; o.push([Math.cos(a) * 0.74, Math.sin(a) * 0.66 * (Math.sin(a) < 0 ? 1.0 : 0.86)]); }
  M.add(wrap(plate(o, 0.06, 0.01, 1)), null, (p) => mix(lin(0x2a0f38), lin(0x7a2350), sstep(0.35, -0.6, p.y))); M.add(tube(o.map(([x, y]) => [x * 1.02, y * 1.03 + 0.22 * x * x, -0.03 + (x * x + y * y) * 0.2]), 0.062, 32, 6, true), null, (p) => mix(lin(0x6a55c8, 1.05), lin(0xb9aaff, 1.1), sstep(0.5, -0.6, p.y)));
  M.add(ball(2), mat(0, -0.36, 0.0, 0, 0, 0, 0.44, 0.27, 0.1), (p, q, l) => mix(lin(0xff6f91, 1.1), lin(0xd8436f), sstep(0.2, 0.0, Math.abs(l.x)) * 0.8)); return M.build();
}
function handGeo() { // stubby mitten: fingers along -z, palm down, thumb towards +x
  const M = new Mesher(), paint = (p) => mix(mix(lin(0x6d58d0), lin(0xa696fb, 1.08), sstep(-0.35, 0.45, p.y)), lin(0xcabfff, 1.08), sstep(0.1, -0.95, p.z) * 0.55);
  M.add(ball(3), mat(0, 0, 0.1, 0, 0, 0, 0.6, 0.42, 0.62), paint); for (const [x, l, r] of [[-0.4, 0.62, 0.19], [-0.02, 0.76, 0.215], [0.36, 0.64, 0.195]]) M.add(tube([[x * 0.9, 0.05, -0.15], [x * 1.05, 0.08, -0.25 - l * 0.45], [x * 1.12, -0.06, -0.3 - l * 0.85]], (t) => r * (0.95 + 0.18 * Math.sin(t * Math.PI)), 7, 9), null, paint); M.add(tube([[0.4, 0, 0.15], [0.72, 0.03, -0.05], [0.86, -0.02, -0.3]], 0.18, 6, 9), null, paint); return M.build();
}
const zGeo = () => { const M = new Mesher(), o = roundPoly([[-0.42, 0.5], [0.45, 0.5], [0.45, 0.26], [-0.08, -0.25], [0.45, -0.25], [0.45, -0.5], [-0.45, -0.5], [-0.45, -0.26], [0.08, 0.25], [-0.42, 0.25]], [0.09, 0.09, 0.05, 0.02, 0.09, 0.09, 0.09, 0.05, 0.02, 0.09], 1); M.add(plate(o, 0.24, 0.07, 1, 60), null, (p, n) => mix(lin(0x9fb4ff, 1.1), lin(0xfff6dc, 1.25), clamp(Math.abs(n.z)))); return M.build(); };
const starGeo = () => { const M = new Mesher(), p = []; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU + Math.PI / 2, r = i & 1 ? 0.5 : 1; p.push([Math.cos(a) * r, Math.sin(a) * r]); } M.add(plate(roundPoly(p, [0.2, 0.0, 0.2, 0.0, 0.2, 0.0, 0.2, 0.0, 0.2, 0.0], 1), 0.44, 0.16, 1, 70), null, (q, n) => mix(lin(0xffb02e, 1.1), lin(0xfff0a0, 1.2), Math.abs(n.z))); return M.build(); };

/* ---------- soft layers ---------- */
function mistMaterial() {
  return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uT: { value: 0 } },
    vertexShader: `attribute vec4 aM; varying vec2 vP; varying vec4 vM; void main(){ vP = position.xy; vM = aM; vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0); float s = length(instanceMatrix[0].xyz); float c = cos(aM.z), n = sin(aM.z); mv.xy += mat2(c, n, -n, c) * position.xy * vec2(s, s * 0.72); vM.w *= smoothstep(0.5, 2.2, -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uT; varying vec2 vP; varying vec4 vM;
float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){ float d = length(vP); vec2 q = vP * 2.2 + vM.y * 17.0; float n = ns(q + vec2(uT * 0.13, uT * 0.07)) * 0.62 + ns(q * 2.3 - uT * 0.11) * 0.38; float a = smoothstep(1.0, 0.15, d + (n - 0.5) * 0.75) * smoothstep(1.0, 0.82, d); vec3 c = mix(vec3(0.27, 0.20, 0.55), vec3(0.72, 0.62, 0.98), clamp(n * 0.75 + vP.y * 0.3 + vM.x * 0.3, 0.0, 1.0)); gl_FragColor = vec4(c, a * vM.w); }` });
}
function duskMaterial() { // purple light and shade on the ground
  return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, uniforms: { uA: { value: 0.6 }, uT: { value: 0 } },
    vertexShader: `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uA; uniform float uT; varying vec2 vP; void main(){ float d = length(vP) + 0.03 * sin(vP.x * 9.0 + uT) * sin(vP.y * 7.0 - uT * 0.7); float a = smoothstep(1.0, 0.25, d); vec3 c = mix(vec3(0.62, 0.45, 0.95), vec3(0.22, 0.14, 0.46), smoothstep(0.95, 0.3, d)); gl_FragColor = vec4(c, a * uA); }` });
}

/* ---------- nightcap: one skinned tube over a verlet chain ---------- */
const CAPN = 8, SEG = 16; // rest curve of the cap in the body frame: up from the crown, over, and down beside the head
const CURL = [[0.62, 4.72, -0.72], [0.86, 5.42, -0.72], [1.2, 6.02, -0.74], [1.72, 6.42, -0.8], [2.34, 6.44, -0.9], [2.86, 6.1, -1.0], [3.14, 5.52, -1.06], [3.22, 4.9, -1.1]];
const LINK = CURL.map((p, i) => (i ? Math.hypot(p[0] - CURL[i - 1][0], p[1] - CURL[i - 1][1], p[2] - CURL[i - 1][2]) : 0));
function makeCap() {
  // stations along the cap, doubled where a stripe changes so that the stripes stay crisp
  const st = [], bands = 7; for (let b = 0; b < bands; b++) for (const k of [0, 0.5, 1]) st.push([(b + k) / bands, b]); const n = st.length, g = new THREE.BufferGeometry(), P = new Float32Array(n * (SEG + 1) * 3), Q = new Float32Array(P.length), Cc = new Float32Array(P.length), idx = [], a = lin(0x2f2a8f, 1.15), b = lin(0xffd98a, 1.1);
  for (let i = 0; i < n; i++) for (let j = 0; j <= SEG; j++) { const c = st[i][1] & 1 ? b : a, k = (i * (SEG + 1) + j) * 3; Cc[k] = c[0]; Cc[k + 1] = c[1]; Cc[k + 2] = c[2]; }
  for (let i = 0; i < n - 1; i++) { if (st[i][1] !== st[i + 1][1]) continue; for (let j = 0; j < SEG; j++) { const q = i * (SEG + 1) + j, r = q + SEG + 1; idx.push(q, r, q + 1, q + 1, r, r + 1); } }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(Q, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(Cc, 3)); g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); return { g, st };
}

export function createNap(scene, { quality = 'high' } = {}) {
  const q = N[quality] ?? N.high, group = new THREE.Group(); group.name = 'nap'; scene.add(group); const low = quality === 'low', R = rng(77);
  const soft = rimmed(new THREE.MeshLambertMaterial({ vertexColors: true }), 0xb9a4ff, 0.34), skin = rimmed(new THREE.MeshLambertMaterial({ vertexColors: true }), 0xb9a4ff, 0.26), eyeM = low ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18, emissive: 0x2a2440 }), glowy = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), capM = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const nPuff = Math.max(q.body + 11, q.wing * 2 + q.top) + 7, parts = [];
  const inst = (name, geo, m, n, shadow = false) => { const o = new THREE.InstancedMesh(geo, m, n); o.name = name; o.frustumCulled = false; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.castShadow = shadow; o.count = 0; o.userData.tris = tris(geo); group.add(o); parts.push(o); return o; };
  const puffs = inst('napPuffs', puffGeo(q.d), soft, nPuff, true); puffs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(nPuff * 3).fill(1), 3); puffs.instanceColor.setUsage(THREE.DynamicDrawUsage);
  const body = new THREE.Group(); group.add(body); const face = new THREE.Mesh(faceGeo(low ? 5 : 9), skin), mouth = new THREE.Mesh(mouthGeo(), new THREE.MeshLambertMaterial({ vertexColors: true })); body.add(face, mouth);
  const eyes = inst('napEyes', eyeGeo(), eyeM, 2), lids = inst('napLids', lidGeo(), skin, 4), hands = inst('napHands', handGeo(), skin, 2, true), zs = inst('napZ', zGeo(), glowy, 5), stars = inst('napStars', starGeo(), glowy, q.stars);
  const cap = makeCap(), capMesh = new THREE.Mesh(cap.g, capM); capMesh.frustumCulled = false; group.add(capMesh); const chain = new Float32Array(CAPN * 3), old = new Float32Array(CAPN * 3); let chainOn = false;
  const quad = new THREE.PlaneGeometry(2, 2), mistM = mistMaterial(), mist = inst('napMist', quad, mistM, q.mist); const aM = new THREE.InstancedBufferAttribute(new Float32Array(q.mist * 4), 4); quad.setAttribute('aM', aM); mist.renderOrder = 8;
  const dq = new THREE.PlaneGeometry(2, 2); dq.rotateX(-Math.PI / 2); const duskM = duskMaterial(), dusk = new THREE.Mesh(dq, duskM); dusk.renderOrder = 3; dusk.frustumCulled = false; group.add(dusk);

  /* ---- the resting shape: puffs spread over a squashed ball, wide and flat-bottomed ---- */
  const seeds = []; for (let i = 0; i < q.body; i++) { const k = (i + 0.5) / q.body, x = 1 - 2 * k, a = i * 2.39996; seeds.push({ x, a, r: 0.86 + 0.5 * R() + (1 - Math.abs(x)) * 0.3, ph: R() * TAU, w: 0.6 + R() * 0.7, roll: R() * TAU, tint: R() }); }
  const wings = []; for (let i = 0; i < q.wing * 2 + q.top; i++) { const top = i >= q.wing * 2, s = top ? 0 : i & 1 ? 1 : -1, n = i >> 1, lay = n & 1, k = top ? (i - q.wing * 2 + 0.5) / q.top : (n + 0.5) / q.wing; wings.push({ s, k, top, lay: top ? i & 1 : lay, r: (lay ? 0.62 : 0.85) + 0.3 * R(), d: (lay ? 3.7 : 4.5) + 0.5 * R(), j: R() - 0.5, ph: R() * TAU, w: 0.7 + R() * 0.8, roll: R() * TAU, tint: R(), delay: top ? 0.5 + 0.15 * R() : 0.03 + 0.42 * Math.pow(k, 1.3) + 0.08 * R() }); }
  const starS = Array.from({ length: q.stars }, () => [R(), R(), R(), R() * TAU, R()]), mistS = Array.from({ length: q.mist }, () => [R(), R(), R(), R() * TAU, R()]);
  const NIGHT = lin(0x5a49c4, 1.12), MID = lin(C.colors.napBody, 1.28), BELLY = lin(C.colors.napBelly, 1.2), LILAC = lin(0xc6b8ff, 1.1), CREAM = lin(0xfff1da, 1.05);

  /* ---- scratch ---- */
  const F = new THREE.Matrix4(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), P = new THREE.Vector3(), T1 = new THREE.Vector3(), T2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ'), S1 = new THREE.Vector3(), col = new THREE.Color(), A = { x: 0, y: 0, z: 0 };
  const cR = new THREE.Vector3(), cU = new THREE.Vector3(), cF = new THREE.Vector3(), cP = new THREE.Vector3(), HP = [new THREE.Vector3(), new THREE.Vector3()], HQ = [new THREE.Quaternion(), new THREE.Quaternion()], SH = [new THREE.Vector3(), new THREE.Vector3()], preview = [];
  let ox = 0, oz = 0, roll = 0, blink = 0, nextBlink = 2, open = 0.4, wake = 0, hugged = 0;
  const putPuff = (px, py, pz, dx, dy, dz, r, spin, c, k = 1) => { // oriented so that the cap faces (dx,dy,dz)
    if (puffs.count >= nPuff || r < 0.02) return; Z.set(dx, dy, dz).normalize(); X.set(Math.cos(spin), Math.sin(spin), 0.123); X.addScaledVector(Z, -X.dot(Z)); if (X.lengthSq() < 1e-4) X.set(0, 0, 1).addScaledVector(Z, -Z.z); X.normalize(); Y.crossVectors(Z, X); m1.makeBasis(X.multiplyScalar(r), Y.multiplyScalar(r), Z.multiplyScalar(r)).setPosition(px, py, pz); puffs.setMatrixAt(puffs.count, m1); puffs.setColorAt(puffs.count++, col.setRGB(c[0] * k, c[1] * k, c[2] * k)); };
  const tintAt = (h, k) => { const c = h < 0.45 ? mixTo(BELLY, MID, h / 0.45) : mixTo(MID, NIGHT, (h - 0.45) / 0.55); const s = 0.84 + 0.36 * k; TC[0] = c[0] * s; TC[1] = c[1] * s; TC[2] = c[2] * s; return TC; }, TC = [0, 0, 0], MC = [0, 0, 0], mixTo = (a, b, k) => { k = clamp(k); MC[0] = lerp(a[0], b[0], k); MC[1] = lerp(a[1], b[1], k); MC[2] = lerp(a[2], b[2], k); return MC; };

  function update(dt, t, nap, view, path) {
    dt = Math.min(dt, 0.05); const rs = view.s, gap = Math.max(0, nap.gap ?? 30), speed = view.speed ?? 5, cam = view.camera ?? null; path.at(rs, 0, 0, A); ox = Math.round(A.x / 64) * 64; oz = Math.round(A.z / 64) * 64; group.position.set(ox, 0, oz);
    /* where is the camera, and is it chasing or looking back? */
    if (view.camPos) cP.set(view.camPos.x - ox, view.camPos.y, view.camPos.z - oz); else { path.at(rs - 5.2, 0, 2.7, A); cP.set(A.x - ox, A.y, A.z - oz); }
    if (cam) { cam.updateMatrixWorld(); const e = cam.matrixWorld.elements; cP.set(e[12] - ox, e[13], e[14] - oz); cF.set(-e[8], -e[9], -e[10]); } else { path.at(rs + 7, 0, 1.1, A); cF.set(A.x - ox - cP.x, A.y - cP.y, A.z - oz - cP.z); } cF.normalize(); const camS = -(cP.z + oz);
    const chase = view.lookBack === undefined ? (cam ? cF.z < -0.2 && camS < rs - 1 : camS < rs - 1) : !view.lookBack; if (!cam && !chase) { path.at(rs - 2, 0, 1.6, A); cF.set(A.x - ox - cP.x, A.y - cP.y, A.z - oz - cP.z).normalize(); }
    const asp = cam?.aspect ?? view.aspect ?? ((globalThis.innerWidth || 16) / (globalThis.innerHeight || 9)), tv = Math.tan((((cam?.fov ?? view.fov ?? (asp > 1 ? 62 : 74)) / 2) * Math.PI) / 180), th = tv * asp; cR.crossVectors(cF, T1.set(0, 1, 0)).normalize(); cU.crossVectors(cR, cF);

    /* body frame: the front of the face sits `gap` behind the runner, but never in front of a chasing camera */
    const hop = Math.abs(Math.sin(t * 1.5)), sq = 1 + 0.035 * Math.sin(t * 3 + 0.6); let front = rs - Math.max(gap, 0.75); if (chase) front = Math.min(front, camS - 1.4); const s0 = front - 2.75; roll += dt * (0.12 + speed * 0.05) * (gap < 0.4 ? 0.35 : 1);
    path.at(s0, 0.25 * Math.sin(t * 0.7), 0.05 + 0.16 * hop, A); q1.setFromEuler(e1.set(path.pitch(s0) - 0.03 + 0.025 * Math.sin(t * 1.5), path.yaw(s0), 0.03 * Math.sin(t * 0.75), 'YXZ')); F.compose(P.set(A.x - ox, A.y, A.z - oz), q1, S1.set(2 - sq, sq, 2 - sq)); body.matrixAutoUpdate = false; body.matrix.copy(F); body.matrixWorldNeedsUpdate = true;
    const show = !chase; // behind a chasing camera only the parts that lean in are drawn
    body.visible = capMesh.visible = show; puffs.count = 0;
    if (show) { P.set(0, 2.55, 0.5).applyMatrix4(F); T1.set(0, 0.1, -1).transformDirection(F); putPuff(P.x, P.y, P.z, T1.x, T1.y, T1.z, 2.75, 1, tintAt(0.5, 0.2), 0.8); } // the dark heart behind the face
    if (show) for (let i = 0; i < seeds.length; i++) { // rolling: every puff circles the sideways axis; near the face it ducks behind
      const S = seeds[i], a = S.a + roll, rr = Math.sqrt(1 - S.x * S.x), bill = 1 + 0.085 * Math.sin(t * S.w * 1.6 + S.ph); let dx = S.x, dy = rr * Math.cos(a), dz = -rr * Math.sin(a); const f = sstep(0.95, 0.55, Math.hypot(dx * 1.05, (dy - 0.02) * 0.92)) * sstep(-0.05, -0.45, dz); const kx = 3.85 + 0.3 * Math.sin(S.ph), y = Math.max(0.5, 2.5 + dy * (dy > 0 ? 2.5 - 0.7 * Math.abs(dx) : 2.1)), r = S.r * bill * (1 - 0.3 * f) * (dy < -0.4 ? 0.92 : 1);
      P.set(dx * kx, y, dz * 1.75 * (1 - 0.75 * f) + 0.35).applyMatrix4(F); T1.set(dx * 1.1, dy * 0.9 + 0.05, dz * 1.15).transformDirection(F); putPuff(P.x, P.y, P.z, T1.x, T1.y, T1.z, r, S.roll + t * 0.1 * (S.tint - 0.5), tintAt(clamp((y - 0.5) / 5), S.tint));
    }

    /* face: heavy lids, slow blinks, long yawns */
    const caught = gap < 0.5 ? 1 : 0; hugged += (caught - hugged) * Math.min(1, dt * 2.2); wake += (sstep(12, 1, gap) * (1 - caught) - wake) * Math.min(1, dt * 1.5);
    nextBlink -= dt; if (nextBlink < 0) { blink = 1; nextBlink = 2.6 + 2.6 * R(); } blink = Math.max(0, blink - dt / 0.75); const bl = Math.sin(Math.PI * Math.min(1, blink * 1.05)); const cyc = (t * 0.16) % 1, yawn = sstep(0.28, 0.44, cyc) * sstep(0.84, 0.66, cyc); open += (Math.max(yawn, 0.1 + 0.32 * wake) * (1 - hugged * 0.75) - open) * Math.min(1, dt * 5);
    mouth.matrixAutoUpdate = false; mouth.matrix.compose(P.set(MOUTH[0], MOUTH[1] - 0.16 * open, MOUTH[2] - 0.045), q1.setFromEuler(e1.set(-0.32, 0, 0.02 * Math.sin(t))), S1.set(0.92 - 0.14 * open + 0.12 * hugged, 0.12 + 1.02 * open, 1)); mouth.matrixWorldNeedsUpdate = true;
    eyes.count = lids.count = 0; if (show) { path.at(rs, 0, 1.2, A); T2.set(A.x - ox, A.y, A.z - oz).applyMatrix4(m2.copy(F).invert()); for (let i = 0; i < 2; i++) {
      const E = EYES[i], sd = i ? 1 : -1, gx = clamp(Math.atan2(T2.x - E[0], -(T2.z - E[2])), -0.32, 0.32), gy = clamp((T2.y - E[1]) / Math.max(1.5, E[2] - T2.z), -0.3, 0.16), shut = clamp(0.5 + 0.06 * sd * Math.sin(t * 0.4) + 0.05 * sd - 0.17 * wake + 0.22 * yawn + bl + hugged), er = EYE_R;
      m1.compose(P.set(E[0], E[1], E[2] + 0.12), q1.setFromEuler(e1.set(gy + 0.04 * Math.sin(t * 0.9), -gx - sd * 0.05, 0)), S1.set(er, er * 1.06, er)).premultiply(F); eyes.setMatrixAt(eyes.count++, m1);
      const base = -sd * 0.3; m1.compose(P, q1.setFromEuler(e1.set(lerp(1.0, -1.02, shut) , base, sd * 0.13)), S1.set(er, er * 1.06, er)).premultiply(F); lids.setMatrixAt(lids.count++, m1); m1.compose(P, q1.setFromEuler(e1.set(lerp(-1.25, -0.95, 0.5 + 0.5 * hugged), base, Math.PI + sd * 0.1)), S1.set(er * 0.99, er * 1.05, er * 0.99)).premultiply(F); lids.setMatrixAt(lids.count++, m1); } }

    /* nightcap: verlet chain from the crown, with a fluffy brim and a pompom */
    if (show) { P.set(...CURL[0]).applyMatrix4(F); T1.set(0.3, 0.95, -0.02).transformDirection(F); if (!chainOn || Math.abs(chain[0] - P.x) + Math.abs(chain[2] - P.z) > 6) { for (let i = 0; i < CAPN; i++) { T2.set(CURL[i][0], CURL[i][1], CURL[i][2]).applyMatrix4(F); chain[i * 3] = T2.x; chain[i * 3 + 1] = T2.y; chain[i * 3 + 2] = T2.z; } old.set(chain); chainOn = true; } chainStep(dt, t); skinCap(T1);
      T2.set(0, 0, 1).transformDirection(F); X.crossVectors(T1, T2).normalize(); Y.crossVectors(X, T1); const bX = X.clone ? BX.copy(X) : X, bY = BY.copy(Y); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, c = Math.cos(a), s = Math.sin(a), rr = 1.42; const dx = bX.x * c + bY.x * s, dy = bX.y * c + bY.y * s, dz = bX.z * c + bY.z * s; putPuff(P.x + dx * rr, P.y + dy * rr, P.z + dz * rr, dx + T1.x * 0.35, dy + T1.y * 0.35, dz + T1.z * 0.35, 0.5 + 0.03 * Math.sin(i * 2.1), i, CREAM); }
      const e = (CAPN - 1) * 3; putPuff(chain[e], chain[e + 1] - 0.22, chain[e + 2], cP.x - chain[e], cP.y - chain[e + 1] + 1.5, cP.z - chain[e + 2], 0.52, 1, CREAM); }

    /* hands: held low and forward when it can be seen whole; round the edge of the picture in a chase */
    const reach = sstep(11, 0.6, gap); hands.count = 0; for (let i = 0; i < 2; i++) { const sd = i ? 1 : -1, bob = Math.sin(t * 2.3 + i * 2.4);
      if (!chase) { P.set(sd * lerp(3.0, 1.55, reach), lerp(1.75, 1.25, reach) + 0.12 * bob, lerp(-2.4, -3.75, reach) - 0.12 * bob).applyMatrix4(F); q1.setFromEuler(e1.set(lerp(0.35, -0.1, reach) + 0.12 * bob, sd * lerp(-0.15, 0.55, reach), sd * -0.2)); m2.makeRotationFromQuaternion(q1).premultiply(m1.extractRotation(F)); q1.setFromRotationMatrix(m2); HP[i].copy(P); HQ[i].copy(q1); SH[i].set(sd * 2.9, 2.0, -1.0).applyMatrix4(F); }
      else { const k = sstep(8.6, 1.0, gap), d = 3.05, hx = th * d, r = Math.min(1, hx / 2.2), x = sd * (hx * lerp(1.0, 0.72, k) + lerp(1.0, -0.05, Math.pow(k, 0.6)) * r + 0.05 * bob * r), y = -tv * d * lerp(0.62, 0.4, k) + 0.09 * bob * r; P.copy(cP).addScaledVector(cF, d).addScaledVector(cR, x).addScaledVector(cU, y); HP[i].copy(P); X.copy(cR); Y.copy(cU); Z.copy(cF).negate(); m1.makeBasis(X, Y, Z); m2.makeRotationFromEuler(e1.set(0.35 + 0.18 * bob, sd * 0.75, sd * 0.35)); q1.setFromRotationMatrix(m1.multiply(m2)); HQ[i].copy(q1); if (k <= 0.001) continue; SH[i].copy(cP).addScaledVector(cF, d * 1.02).addScaledVector(cR, sd * (hx * 1.1 + 0.55)).addScaledVector(cU, y - 0.35); }
      const hs = (chase ? 0.5 * Math.min(1, th) + 0.12 : 0.92) * (1 + 0.03 * bob); m1.compose(HP[i], HQ[i], S1.set(-sd * hs, hs, hs)); hands.setMatrixAt(hands.count++, m1);
      if (show || chase) for (let j = 0; j < 3; j++) { const k = (j + 0.4) / 3.2; P.lerpVectors(SH[i], HP[i], k); T1.copy(cP).sub(P).normalize(); T1.y += 0.35; putPuff(P.x, P.y, P.z, T1.x, T1.y, T1.z, lerp(0.95, 0.5, k) * (chase ? 0.4 * Math.min(1, th) + 0.12 : 1), j * 2 + i, tintAt(0.3 + 0.1 * j, 0.6)); } }

    /* puffs that lean in round the picture */
    if (chase && gap < 12) for (const W of wings) {
      const g = sstep(10.6, 0, gap), k = clamp((g - W.delay * 0.5) / (1 - W.delay * 0.5)); if (k <= 0) continue; let d = W.d, r; const hx = th * d, vy = tv * d, br = 1 + 0.08 * Math.sin(t * W.w * 1.7 + W.ph); r = W.r * br * (0.45 + 0.095 * hx) * (0.75 + 0.45 * k + (W.lay ? 0.15 : 0.85) * k * k * k); const sw = 0.16 * Math.sin(t * W.w + W.ph) * r, close = k * k * k, inn = (k * (0.55 + 0.9 * r) + close * hx * 0.44) * (W.lay ? 1 : 0.6) + W.j * 0.35 * r; let x, y;
      if (W.top) { x = hx * (W.k * 2 - 1) * 0.95; y = vy + r * (W.lay ? 0.75 : 0.95) - k * (0.7 * r + 0.42 * vy * close + 0.1 * vy) - 0.25 * vy * k * Math.pow(Math.abs(W.k * 2 - 1), 2) + sw; } else { const v = W.k * 2 - 1; y = v * vy * 1.12 - 0.1 * vy + sw; x = W.s * (hx + r * (W.lay ? 0.8 : 0.78) - inn * (0.62 + 0.5 * v * v) + sw * 0.7); }
      const drop = 2.35 / Math.max(2.35, -(cF.y * d + cU.y * y)); d *= drop; x *= drop; y *= drop; r *= drop; // stay above the ground: same place in the picture, nearer to the lens
      P.copy(cP).addScaledVector(cF, d).addScaledVector(cR, x).addScaledVector(cU, y); T1.set(0, 0, 0).addScaledVector(cF, -1.0).addScaledVector(cR, (-x / (hx * drop)) * 0.7).addScaledVector(cU, 0.42 - (y / (vy * drop)) * 0.25); putPuff(P.x, P.y, P.z, T1.x, T1.y, T1.z, r, W.roll + t * 0.25 * W.s, tintAt((W.lay ? 0.12 : 0.34) + 0.36 * (W.top ? 0.9 : W.k), W.tint), 1.18);
    }

    /* letters, stars, mist, dusk */
    zs.count = 0; for (let i = 0; i < 5; i++) { const k = (t * 0.19 + i / 5) % 1, sc = 0.62 * Math.sin(Math.min(1, k * 2.4) * Math.PI / 2) * sstep(1, 0.78, k) * (0.6 + 0.8 * k), sw = Math.sin(k * 7 + i * 2); if (sc < 0.02) continue; if (!chase) P.set(-1.5 - 2.3 * k + 0.35 * sw, 3.6 + 3.6 * k, -3.0 - 0.3 * k).applyMatrix4(F); else { const v = sstep(9.5, 5, gap); if (v < 0.02) continue; const sd = i & 1 ? 1 : -1, d = 5.5; P.copy(cP).addScaledVector(cF, d).addScaledVector(cR, sd * th * d * (0.93 - 0.16 * k) + 0.12 * sw).addScaledVector(cU, tv * d * lerp(-0.45, 0.62, k)); m1.makeScale(1, 1, 1); q1.setFromEuler(e1.set(0, 0, 0)); }
      T1.copy(cP).sub(P); const s2 = sc * (chase ? 0.85 * Math.min(1, 0.35 + th * 0.65) * sstep(9.5, 5, gap) : 1); q1.setFromEuler(e1.set(0, Math.atan2(T1.x, T1.z) + 0.35 * sw, 0.28 * Math.sin(t * 1.3 + i * 2.2))); m1.compose(P, q1, S1.set(s2, s2, s2)); zs.setMatrixAt(zs.count++, m1); }
    stars.count = 0; for (let i = 0; i < starS.length; i++) { const S = starS[i], tw = 0.75 + 0.25 * Math.sin(t * (2 + S[4] * 3) + S[3]); let sc = (0.09 + 0.11 * S[2]) * tw; const life = (t * (0.05 + 0.05 * S[4]) + S[0]) % 1; if (!chase || gap > 12) { const a = S[0] * TAU + t * 0.12, w = 4.6 + 1.2 * S[1]; P.set(Math.cos(a) * w, 0.35 + S[2] * 6.2 + 0.2 * Math.sin(t + S[3]), 0.4 + Math.sin(a) * 2.6 + (S[4] > 0.6 ? life * 9 : 0)).applyMatrix4(F); } else { const v = sstep(11.5, 6, gap); sc *= v * 0.8; if (sc < 0.01) continue; const d = 3.4 + 2.6 * S[4], sd = i & 1 ? 1 : -1; P.copy(cP).addScaledVector(cF, d).addScaledVector(cR, sd * th * d * (1.04 - (0.1 + 0.3 * sstep(9, 1, gap)) * S[1])).addScaledVector(cU, tv * d * (life * 2 - 1)); } q1.setFromEuler(e1.set(0.4 * Math.sin(t + S[3]), t * 0.8 + S[3], 0.3)); m1.compose(P, q1, S1.set(sc, sc, sc)); stars.setMatrixAt(stars.count++, m1); }
    mist.count = 0; mistM.uniforms.uT.value = t % 900; const near = sstep(12, 2, gap); for (let i = 0; i < mistS.length; i++) { const S = mistS[i], sd = i & 1 ? 1 : -1; let sc, al; if (!chase) { P.set(sd * (0.6 + 5.4 * S[0]), 0.25 + 0.55 * S[1], lerp(-3.6, 3.2, S[2]) + 0.4 * Math.sin(t * 0.4 + S[3])).applyMatrix4(F); sc = 1.3 + 1.1 * S[4]; al = 0.5; } else { if (near < 0.02) break; const life = (t * (0.1 + 0.08 * S[4]) + S[2]) % 1, s = lerp(camS + 1.0, rs + 3.5 * near, life); path.at(s, sd * lerp(2.9, 1.15 + 1.0 * S[0], near) + 0.3 * Math.sin(t * 0.8 + S[3]), 0.2 + 0.5 * S[1] * near, A); P.set(A.x - ox, A.y, A.z - oz); sc = (0.6 + 0.8 * S[4]) * (0.6 + 0.6 * near); al = 0.62 * near * Math.sin(life * Math.PI); }
      m1.makeScale(sc, sc, sc).setPosition(P); mist.setMatrixAt(mist.count, m1); aM.setXYZW(mist.count++, S[1], S[0], 0.4 * Math.sin(S[3] + t * 0.1), al); }
    const ds = chase ? Math.max(front, lerp(front, rs - 1.5, near)) : front - 1.6; path.at(ds, 0, 0.035, A); q1.setFromEuler(e1.set(path.pitch(ds), path.yaw(ds), 0)); m1.compose(P.set(A.x - ox, A.y, A.z - oz), q1, S1.set(chase ? 4.6 : 7, 1, chase ? 5 : 7.5)); dusk.matrixAutoUpdate = false; dusk.matrix.copy(m1); dusk.matrixWorldNeedsUpdate = true; duskM.uniforms.uA.value = chase ? 0.62 * near : 0.62; duskM.uniforms.uT.value = t % 600; dusk.visible = duskM.uniforms.uA.value > 0.01;
    let dc = 0, tr = 0; for (const o of parts) { o.visible = o.count > 0; if (o.visible) { dc++; tr += o.count * o.userData.tris; o.instanceMatrix.needsUpdate = true; } } puffs.instanceColor.needsUpdate = true; aM.needsUpdate = true; if (show) { dc += 3; tr += FT; } if (dusk.visible) { dc++; tr += 2; } stats.drawCalls = dc; stats.tris = tr;
  }
  const BX = new THREE.Vector3(), BY = new THREE.Vector3(), FT = tris(face.geometry) + tris(mouth.geometry) + tris(cap.g), stats = { drawCalls: 0, tris: 0 };
  function chainStep(dt, t) { // verlet, drawn back to the rest curl; inertia makes it whip and wobble as the Nap hops along
    const n = Math.max(1, Math.ceil(dt * 60)), h = dt / n; for (let k = 0; k < n; k++) {
      for (let i = 0; i < CAPN; i++) { const a = i * 3, g = i * 0.9; T2.set(CURL[i][0], CURL[i][1], CURL[i][2]).applyMatrix4(F); if (i < 2) { chain[a] = old[a] = T2.x; chain[a + 1] = old[a + 1] = T2.y; chain[a + 2] = old[a + 2] = T2.z; continue; }
        const st = 0.085 - 0.008 * i, vx = clamp((chain[a] - old[a]) * 0.93, -0.3, 0.3), vy = clamp((chain[a + 1] - old[a + 1]) * 0.93, -0.3, 0.3), vz = clamp((chain[a + 2] - old[a + 2]) * 0.93, -0.3, 0.3); old[a] = chain[a]; old[a + 1] = chain[a + 1]; old[a + 2] = chain[a + 2];
        chain[a] += vx + (T2.x - chain[a]) * st + g * 0.7 * Math.sin(t * 1.6 + i * 0.6) * h * h; chain[a + 1] += vy + (T2.y - chain[a + 1]) * st - g * 1.2 * h * h; chain[a + 2] += vz + (T2.z - chain[a + 2]) * st + g * 0.6 * Math.sin(t * 2.1 + i * 0.8) * h * h; }
      for (let it = 0; it < 3; it++) for (let i = 2; i < CAPN; i++) { const a = (i - 1) * 3, c = i * 3, dx = chain[c] - chain[a], dy = chain[c + 1] - chain[a + 1], dz = chain[c + 2] - chain[a + 2], d = Math.hypot(dx, dy, dz) || 1e-5, f = (d - LINK[i]) / d, w = i === 2 ? 0 : 0.5; chain[a] += dx * f * w; chain[a + 1] += dy * f * w; chain[a + 2] += dz * f * w; chain[c] -= dx * f * (1 - w); chain[c + 1] -= dy * f * (1 - w); chain[c + 2] -= dz * f * (1 - w); } } }
  function skinCap(up) { // Catmull-Rom centre line, parallel-transported rings
    const Pa = cap.g.attributes.position.array, Na = cap.g.attributes.normal.array, st = cap.st; const at = (k, u, out) => { const i0 = Math.max(0, k - 1) * 3, i1 = k * 3, i2 = Math.min(CAPN - 1, k + 1) * 3, i3 = Math.min(CAPN - 1, k + 2) * 3, u2 = u * u, u3 = u2 * u, a = -0.5 * u3 + u2 - 0.5 * u, b = 1.5 * u3 - 2.5 * u2 + 1, c = -1.5 * u3 + 2 * u2 + 0.5 * u, d = 0.5 * u3 - 0.5 * u2; return out.set(chain[i0] * a + chain[i1] * b + chain[i2] * c + chain[i3] * d, chain[i0 + 1] * a + chain[i1 + 1] * b + chain[i2 + 1] * c + chain[i3 + 1] * d, chain[i0 + 2] * a + chain[i1 + 2] * b + chain[i2 + 2] * c + chain[i3 + 2] * d); };
    X.set(0, 0, 1).addScaledVector(up, -up.z).normalize(); const pt = (s, out) => { const f = clamp(s) * (CAPN - 1), k = Math.min(CAPN - 2, Math.floor(f)); return at(k, f - k, out); };
    for (let i = 0; i < st.length; i++) { const s = st[i][0]; pt(s, P2); pt(s + 0.02, T3); pt(s - 0.02, T4); T3.sub(T4).normalize(); X.addScaledVector(T3, -X.dot(T3)).normalize(); Y.crossVectors(T3, X); const R0 = 1.34 * Math.pow(1 - s, 1.45) + 0.16, tilt = 0.32; for (let j = 0; j <= SEG; j++) { const a = (j / SEG) * TAU, c = Math.cos(a), n = Math.sin(a), k = (i * (SEG + 1) + j) * 3, wr = R0 * (1 + 0.035 * Math.sin(a * 5 + s * 9)); const dx = X.x * c + Y.x * n, dy = X.y * c + Y.y * n, dz = X.z * c + Y.z * n; Pa[k] = P2.x + dx * wr; Pa[k + 1] = P2.y + dy * wr; Pa[k + 2] = P2.z + dz * wr; const nx = dx + T3.x * tilt, ny = dy + T3.y * tilt, nz = dz + T3.z * tilt, l = 1 / Math.hypot(nx, ny, nz); Na[k] = nx * l; Na[k + 1] = ny * l; Na[k + 2] = nz * l; } }
    cap.g.attributes.position.needsUpdate = cap.g.attributes.normal.needsUpdate = true; }
  const P2 = new THREE.Vector3(), T3 = new THREE.Vector3(), T4 = new THREE.Vector3();
  void preview; void LILAC; void noise; return { group, update, stats, mist, parts };
}
