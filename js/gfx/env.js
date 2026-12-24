// Sky, sun, stars, clouds, far ridges, light and fog. Everything follows the view, so the world has no edge.
// createEnv(scene,{quality}) -> { sun, hemi, sunDir, update(dt,t,view), dispose() }.  Needs camera.far >= 600.
import * as THREE from 'three';
import { Builder, rng, noise, smooth, clamp, lerp, mix, col } from './world_geo.js';

const R_SKY = 480;
const AZ = 0.075, EL = 0.165; // the sun: a touch right of dead ahead, low
const SUN = [Math.sin(AZ) * Math.cos(EL), Math.sin(EL), -Math.cos(AZ) * Math.cos(EL)];
// key light comes from the sun's side but swung round and up, so that what faces the player is lit, not a silhouette
export const KEY_DIR = new THREE.Vector3(0.6, 0.68, 0.42).normalize();
const K = {
  h0: col(0xffc981), h1: col(0xffb48e), h2: col(0xf8b2bd), h3: col(0xb3cdf4), h4: col(0x67b3f3), h5: col(0x3d86dc),
  s0: col(0xf0bfc4), n0: col(0x7a55b4), n1: col(0x35217a), n2: col(0x150e44), glow: col(0xffd58a),
};
const E1 = 0.07, E2 = 0.17, E3 = 0.33, E4 = 0.6;

// the same function twice: here for tests and fog, below in GLSL for the screen
export function skyColor(x, y, z, danger, out = [0, 0, 0]) {
  const e = Math.max(y, 0), hl = Math.hypot(x, z) || 1, f = 0.5 + 0.5 * clamp((x * SUN[0] + z * SUN[2]) / hl / Math.cos(EL), -1, 1), w = smooth(0.15, 1, f);
  const d = clamp(x * SUN[0] + y * SUN[1] + z * SUN[2], -1, 1), q = Math.acos(d) / Math.PI, n = smooth(lerp(0.56, 0.02, danger), lerp(0.92, 0.21, danger), q);
  const g1 = Math.pow(Math.max(d, 0), 90) * 0.3, g2 = Math.pow(Math.max(d, 0), 9) * 0.2;
  const a1 = smooth(0, E1, e), a2 = smooth(E1 * 0.6, E2, e), a3 = smooth(E2 * 0.7, E3, e), a4 = smooth(E3 * 0.8, E4, e), a5 = smooth(E4 * 0.8, 1, e), b1 = smooth(0, 0.35, e), b2 = smooth(0.2, 0.9, e);
  for (let i = 0; i < 3; i++) {
    let c = lerp(K.s0[i], lerp(K.h0[i], K.h1[i], a1), w); c = lerp(c, K.h2[i], a2); c = lerp(c, K.h3[i], a3); c = lerp(c, K.h4[i], a4); c = lerp(c, K.h5[i], a5);
    c += K.glow[i] * (g1 + g2 * (1 - e)); const m = lerp(lerp(K.n0[i], K.n1[i], b1), K.n2[i], b2); out[i] = c + (m - c) * n;
  }
  return out;
}
const V3 = (c) => `vec3(${c.map((v) => v.toFixed(5)).join(',')})`, F = (v) => v.toFixed(5);
const SKY_FRAG = /* glsl */`
uniform float danger; uniform float time; varying vec3 vDir;
void main(){
  vec3 dir = normalize(vDir); vec3 sun = ${V3(SUN)};
  float e = max(dir.y, 0.0); float hl = max(length(dir.xz), 0.0001);
  float f = 0.5 + 0.5 * clamp(dot(dir.xz, sun.xz) / hl / ${F(Math.cos(EL))}, -1.0, 1.0); float w = smoothstep(0.15, 1.0, f);
  float d = clamp(dot(dir, sun), -1.0, 1.0); float q = acos(d) / 3.14159265;
  float n = smoothstep(mix(0.56, 0.02, danger), mix(0.92, 0.21, danger), q);
  float dp = max(d, 0.0001);
  vec3 c = mix(${V3(K.s0)}, mix(${V3(K.h0)}, ${V3(K.h1)}, smoothstep(0.0, ${F(E1)}, e)), w);
  c = mix(c, ${V3(K.h2)}, smoothstep(${F(E1 * 0.6)}, ${F(E2)}, e));
  c = mix(c, ${V3(K.h3)}, smoothstep(${F(E2 * 0.7)}, ${F(E3)}, e));
  c = mix(c, ${V3(K.h4)}, smoothstep(${F(E3 * 0.8)}, ${F(E4)}, e));
  c = mix(c, ${V3(K.h5)}, smoothstep(${F(E4 * 0.8)}, 1.0, e));
  c += ${V3(K.glow)} * (pow(dp, 90.0) * 0.3 + pow(dp, 9.0) * 0.2 * (1.0 - e));
  vec3 m = mix(mix(${V3(K.n0)}, ${V3(K.n1)}, smoothstep(0.0, 0.35, e)), ${V3(K.n2)}, smoothstep(0.2, 0.9, e));
  c = mix(c, m, n);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

function ridgeGeometry(high) {
  // three ridges: mist at the foot of each one melts into the horizon
  const p = [], c = [], idx = [], out = [0, 0, 0], n = high ? 110 : 64, rows = [0, 0.3, 0.62, 1];
  const L = [ // radius, base height, amplitude, frequency, colour, haze
    [430, 27, 40, 5.5, 0xa79be0, 0.42], [345, 14, 27, 7, 0x8f9fd6, 0.3], [262, 3, 17, 9, 0x6fae9f, 0.2],
  ];
  L.forEach(([R, h0, amp, fq, hex, haze], l) => {
    const base = p.length / 3;
    for (let i = 0; i <= n; i++) {
      const a = lerp(-1.95, 1.95, i / n), sx = Math.sin(a), cz = -Math.cos(a); let r = noise(a * fq + 20 * l + 3.3, l * 7.1), r2 = noise(a * fq * 2.7 + 9, l * 3.7);
      if (l === 0) { r = 1 - Math.abs(r * 2 - 1); r = r * r * (0.75 + 0.5 * r2); } else r = r * 0.75 + r2 * 0.3;
      const dip = 1 - 0.55 * Math.exp(-((a - AZ) ** 2) / 0.05), top = (h0 + amp * r) * dip; // a saddle where the sun comes up
      skyColor(sx, 0.02, cz, 0, out);
      for (const v of rows) {
        p.push(sx * R, lerp(-46, top, v), cz * R); const y = lerp(-46, top, v), k = clamp(smooth(-14 + l * -4, top, y) * (1 - haze)), sunny = Math.exp(-((a - AZ) ** 2) / 0.22), w = mix(hex, [1, 0.62, 0.42], sunny * 0.35);
        let q = mix(out, w, k); if (l === 0) q = mix(q, 0xfff0ea, smooth(0.72, 1, v) * smooth(34, 62, top) * 0.75); c.push(q[0], q[1], q[2]);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const a = base + i * 4 + j, b = a + 4; idx.push(a, b, b + 1, a, b + 1, a + 1); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(idx); return g;
}
function cloudGeometry(seed, detail, count) {
  const r = rng(seed), list = []; // a row of puffs on a flat bottom, biggest in the middle
  for (let i = 0; i < count; i++) { const u = (i / (count - 1)) * 2 - 1, m = 1 - u * u * 0.72, R = (0.2 + 0.2 * m) * (0.85 + r() * 0.35); list.push([u * 0.98 + (r() - 0.5) * 0.08, R * 0.5 + (r() - 0.2) * 0.2 * m, (r() - 0.5) * 0.26, R, 0.92]); }
  list.push([(r() - 0.5) * 0.4, 0.44, -0.02, 0.27, 0.92]);
  const b = new Builder().lobes(list, detail, (x, y, z, nx, ny, nz) => { const up = smooth(-0.55, 0.75, ny + nx * 0.25 + 0.1), low = smooth(-0.02, 0.4, y); return mix(mix(0xd9a9d0, 0xffd9cc, low), 0xfffaf0, up * (0.45 + 0.55 * low)); }, { crease: 0.93, soft: 0.45, centre: [0, -0.1, 0] });
  for (let i = 1; i < b.p.length; i += 3) if (b.p[i] < 0) b.p[i] *= 0.3;
  return b.build();
}

export function createEnv(scene, { quality = 'high' } = {}) {
  const high = quality !== 'low', root = new THREE.Group(); root.name = 'env'; scene.add(root);
  const u = { danger: { value: 0 }, time: { value: 0 } }; let danger = 0;
  // sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(R_SKY, high ? 48 : 24, high ? 32 : 14), new THREE.ShaderMaterial({ uniforms: u, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: SKY_FRAG }));
  sky.renderOrder = -100; sky.frustumCulled = false; sky.userData.soft = (p) => { const l = Math.hypot(p.x, p.y, p.z); return skyColor(p.x / l, p.y / l, p.z / l, danger); }; root.add(sky);
  // sun: painted discs, brightest in the middle, added over the sky
  const sunMat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
  {
    const rings = [0, 0.1, 0.125, 0.15, 0.2, 0.28, 0.4, 0.56, 0.76, 1], val = [1, 1, 0.92, 0.42, 0.3, 0.2, 0.115, 0.055, 0.018, 0], seg = high ? 56 : 28, p = [], c = [], idx = [];
    rings.forEach((r, k) => { for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; p.push(Math.cos(a) * r, Math.sin(a) * r, 0); const w = mix(0xff9a4e, 0xfff0c4, clamp(val[k] * 1.6 - 0.2)); c.push(w[0] * val[k], w[1] * val[k], w[2] * val[k]); } });
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < seg; i++) { const a = k * (seg + 1) + i, b = a + seg + 1; idx.push(a, b, b + 1, a, b + 1, a + 1); }
    // soft rays: long thin wedges, fading outwards
    const r = rng(5), n = 13; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + r() * 0.3, w = 0.035 + r() * 0.055, R = 1.25 + r() * 1.15, v = 0.05 + r() * 0.05, o = p.length / 3; for (const [q, x, k] of [[0.13, -w * 0.6, 0], [0.13, 0, 1], [0.13, w * 0.6, 0], [R * 0.45, -w, 0], [R * 0.45, 0, 0.75], [R * 0.45, w, 0], [R, -w * 1.5, 0], [R, 0, 0], [R, w * 1.5, 0]]) { p.push(Math.cos(a + x) * q, Math.sin(a + x) * q, -0.01); c.push(v * k, v * k * 0.78, v * k * 0.48); } for (const j of [0, 1, 3, 4]) idx.push(o + j, o + j + 3, o + j + 4, o + j, o + j + 4, o + j + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(idx); sunMat.side = THREE.DoubleSide;
    var disc = new THREE.Mesh(g, sunMat); disc.scale.setScalar(150); disc.position.set(SUN[0] * 455, SUN[1] * 455, SUN[2] * 455); disc.lookAt(0, 0, 0); disc.frustumCulled = false; disc.renderOrder = -90; root.add(disc);
  }
  // stars
  const stars = (() => {
    const r = rng(11), n = high ? 420 : 200, p = [], s = [], ph = []; for (let i = 0; i < n; i++) { const a = r() * Math.PI * 2, y = 0.1 + r() * 0.88, q = Math.sqrt(1 - y * y); p.push(Math.sin(a) * q * 470, y * 470, Math.cos(a) * q * 470); s.push(1.6 + Math.pow(r(), 5) * 4.6); ph.push(r() * 6.28); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(s, 1)); g.setAttribute('phase', new THREE.Float32BufferAttribute(ph, 1));
    const m = new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `attribute float size; attribute float phase; uniform float danger; uniform float time; varying float vA;
void main(){ vec3 dir = normalize(position); float q = acos(clamp(dot(dir, ${V3(SUN)}), -1.0, 1.0)) / 3.14159265; float n = smoothstep(mix(0.56, 0.02, danger), mix(0.92, 0.21, danger), q);
vA = n * n * (0.65 + 0.35 * sin(time * 1.7 + phase)); vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(size * 1.5, 1.5, 9.0); }`,
      fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, d); gl_FragColor = vec4(vec3(1.0, 0.95, 0.85) * a * vA, 1.0); }' });
    const o = new THREE.Points(g, m); o.userData.softColor = 0xfff2dd; o.frustumCulled = false; o.renderOrder = -95; root.add(o); return o;
  })();
  // ridges
  const ridges = new THREE.Mesh(ridgeGeometry(high), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide })); ridges.frustumCulled = false; ridges.renderOrder = -20; root.add(ridges);
  // clouds
  const cloudMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), decks = [], mtx = new THREE.Matrix4(), quat = new THREE.Quaternion(), eul = new THREE.Euler(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), tint = new THREE.Color();
  for (let k = 0; k < 2; k++) {
    const n = high ? 8 : 5, m = new THREE.InstancedMesh(cloudGeometry(31 + k * 17, high ? 2 : 1, high ? 8 : 6), cloudMat, n), r = rng(70 + k);
    for (let i = 0; i < n; i++) {
      const a = lerp(-1.35, 1.35, (i + 0.5 + (r() - 0.5) * 0.7) / n) + (k ? 0.09 : 0), el = k ? 0.3 + r() * 0.3 : 0.13 + r() * 0.16, R = k ? 300 : 350, s = (k ? 40 : 30) * (0.7 + r() * 0.75);
      pos.set(Math.sin(a) * Math.cos(el) * R, Math.sin(el) * R, -Math.cos(a) * Math.cos(el) * R); quat.setFromEuler(eul.set(0, -a, (r() - 0.5) * 0.06)); mtx.compose(pos, quat, sc.set(s * (r() < 0.5 ? -1 : 1) * 1 > 0 ? s : s, s * (0.8 + r() * 0.25), s * 0.8)); m.setMatrixAt(i, mtx);
      const c = mix(0xffffff, 0xffd2ba, smooth(0.34, 0.1, el) * 0.55); m.setColorAt(i, tint.setRGB(...c));
    }
    m.frustumCulled = false; m.renderOrder = -10; root.add(m); decks.push(m);
  }
  // light
  const hemi = new THREE.HemisphereLight(0xd8e8ff, 0xdaa892, 2.15); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe0b0, 2.65); scene.add(sun, sun.target);
  if (quality !== 'low') {
    sun.castShadow = true; const z = quality === 'high' ? 2048 : 1024; sun.shadow.mapSize.set(z, z); const c = sun.shadow.camera; c.left = -13; c.right = 13; c.top = 9; c.bottom = -9; c.near = 1; c.far = 60; c.updateProjectionMatrix();
    sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035; sun.shadow.radius = 3; sun.shadow.intensity = 0.78;
  }
  const ax = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), KEY_DIR).normalize(), ay = new THREE.Vector3().crossVectors(KEY_DIR, ax).normalize(), texel = 26 / (sun.shadow.mapSize.x || 1024), texelY = 18 / (sun.shadow.mapSize.y || 1024);
  // fog
  const fogDay = new THREE.Color(...skyColor(0.25, 0.03, -0.97, 0)), fogNight = new THREE.Color(0x8d62b4); scene.fog = new THREE.FogExp2(fogDay.getHex(), quality === 'low' ? 0.0148 : quality === 'med' ? 0.0114 : 0.0103); scene.fog.color.copy(fogDay); scene.background = null;
  const sunDay = new THREE.Color(0xffe0b0), sunNight = new THREE.Color(0xe8a8d8), hemiDay = new THREE.Color(0xd8e8ff), hemiNight = new THREE.Color(0xa99cf0), white = new THREE.Color(1, 1, 1), dusk = new THREE.Color(0.62, 0.45, 0.8), T = new THREE.Vector3();
  const env = {
    sun, hemi, sunDir: new THREE.Vector3(...SUN), group: root,
    update(dt, t, view) {
      const target = clamp(view.danger ?? 0); danger += (target - danger) * Math.min(1, (dt || 0) * 1.6); if (dt === 0) danger = target;
      const time = (t % 1e7) / 1000; u.danger.value = danger; u.time.value = time; stars.material.opacity = smooth(0.02, 0.4, danger); stars.visible = true;
      const cx = view.camPos?.x ?? view.x, cy = view.camPos?.y ?? view.y + 2.7, cz = view.camPos?.z ?? view.z + 5; root.position.set(cx, cy, cz);
      ridges.rotation.y = clamp(-cx * 0.0006, -0.05, 0.05); ridges.position.y = clamp(-cy * 0.5, -6, 6);
      decks[0].rotation.y = 0.22 * Math.sin(time * 0.011); decks[1].rotation.y = 0.3 * Math.sin(time * 0.017 + 1); disc.scale.setScalar(150 * (1 + 0.012 * Math.sin(time * 0.6)));
      const k = smooth(0.1, 1, danger) * 0.8; scene.fog.color.copy(fogDay).lerp(fogNight, k * 0.8); cloudMat.color.copy(white).lerp(dusk, k); ridges.material.color.copy(white).lerp(dusk, k * 0.85);
      sun.color.copy(sunDay).lerp(sunNight, k); sun.intensity = 2.65 - 0.8 * k; hemi.color.copy(hemiDay).lerp(hemiNight, k); hemi.intensity = 2.15 - 0.22 * k;
      // shadow box: 26 m along the path, 18 m across, moved in whole texels
      T.set(view.x, view.y, view.z - 6.5); const a = Math.round(T.dot(ax) / texel) * texel, b = Math.round(T.dot(ay) / texelY) * texelY, d = T.dot(KEY_DIR);
      sun.target.position.set(0, 0, 0).addScaledVector(ax, a).addScaledVector(ay, b).addScaledVector(KEY_DIR, d); sun.position.copy(sun.target.position).addScaledVector(KEY_DIR, 30);
    },
    dispose() { scene.remove(root, hemi, sun, sun.target); root.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); sun.dispose(); },
  };
  env.update(0, 0, { x: 0, y: 0, z: 0, danger: 0 });
  return env;
}
