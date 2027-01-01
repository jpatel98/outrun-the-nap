// The whole page in Node: fake DOM, fake WebGL2 (records every shader), a virtual clock, and a simulated body in front of the detector.
// node tools/e2e.mjs [low|high] [demo|keys|duo|duokeys]  ->  plays setup, a 3-minute run, the end card, and collects shaders into /tmp/e2e/shaders.json
import { build } from 'esbuild';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const [gfx = 'low', what = 'demo'] = process.argv.slice(2), duo = what.startsWith('duo'), kind = what === 'duo' ? 'demo' : what === 'duokeys' ? 'keys' : what; mkdirSync('/tmp/e2e', { recursive: true });
const outfile = `/tmp/e2e/game_${gfx}_${what}.mjs`;
await build({ entryPoints: [fileURLToPath(new URL('../js/main.js', import.meta.url))], bundle: true, format: 'esm', outfile, logLevel: 'error' });
const GLN = {}, GLR = {}; let glc = 0x1000; const gc = (k) => (GLN[k] ??= (GLR[++glc] = k, glc)); const shaders = [];
let draws = 0, tris = 0;
function mockGL(canvas) {
  const P = { VERSION: 'WebGL 2.0 (OpenGL ES 3.0)', SHADING_LANGUAGE_VERSION: 'WebGL GLSL ES 3.00', VENDOR: 'm', RENDERER: 'm', VIEWPORT: new Int32Array([0, 0, 1280, 720]), SCISSOR_BOX: new Int32Array([0, 0, 1280, 720]), MAX_TEXTURE_SIZE: 8192, MAX_CUBE_MAP_TEXTURE_SIZE: 8192, MAX_RENDERBUFFER_SIZE: 8192, MAX_VIEWPORT_DIMS: new Int32Array([8192, 8192]), ALIASED_LINE_WIDTH_RANGE: new Float32Array([1, 1]), ALIASED_POINT_SIZE_RANGE: new Float32Array([1, 64]), MAX_SAMPLES: 4, MAX_VERTEX_UNIFORM_VECTORS: 1024, MAX_FRAGMENT_UNIFORM_VECTORS: 1024, MAX_VARYING_VECTORS: 30, MAX_TEXTURE_IMAGE_UNITS: 16, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 16, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 32, MAX_VERTEX_ATTRIBS: 16, MAX_3D_TEXTURE_SIZE: 2048, MAX_ARRAY_TEXTURE_LAYERS: 2048, MAX_DRAW_BUFFERS: 8, MAX_COLOR_ATTACHMENTS: 8, MAX_UNIFORM_BUFFER_BINDINGS: 24 };
  const attribsOf = (p) => { const vs = p.sh?.find((s) => s.t === 'VERTEX_SHADER'); return [...(vs?.src || '').matchAll(/^\s*(?:in|attribute)\s+\w+\s+(\w+)\s*;/gm)].map((m) => m[1]); };
  const F = { getParameter: (p) => { const n = GLR[p]; return n in P ? P[n] : n && n.startsWith('MAX_') ? 16 : 0; }, getExtension: () => new Proxy({}, { get: (t, k) => typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? gc(k) : () => {} }), getSupportedExtensions: () => [], getContextAttributes: () => ({ alpha: true, antialias: true, depth: true }), getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createShader: (t) => ({ t: GLR[t] }), shaderSource: (s, src) => { s.src = src; shaders.push({ type: s.t, src }); }, createProgram: () => ({ sh: [] }), attachShader: (p, s) => p.sh.push(s), getShaderParameter: () => true, getProgramParameter: (p, k) => GLR[k] === 'ACTIVE_ATTRIBUTES' ? attribsOf(p).length : GLR[k] === 'ACTIVE_UNIFORMS' ? 0 : true, getActiveAttrib: (p, i) => ({ name: attribsOf(p)[i], type: gc('FLOAT_VEC4'), size: 1 }), getAttribLocation: (p, n) => attribsOf(p).indexOf(n),
    getShaderInfoLog: () => '', getProgramInfoLog: () => '', getShaderSource: () => '', checkFramebufferStatus: () => gc('FRAMEBUFFER_COMPLETE'), isContextLost: () => false, getError: () => 0, getUniformLocation: () => ({}), getUniformBlockIndex: () => 0, getActiveUniform: () => null, fenceSync: () => ({}), clientWaitSync: () => gc('ALREADY_SIGNALED'), getSyncParameter: () => gc('SIGNALED'),
    drawElements: (m, n) => { draws++; tris += n / 3; }, drawArrays: (m, a, n) => { draws++; tris += n / 3; }, drawElementsInstanced: (m, n, t, o, i) => { draws++; tris += n * i / 3; }, drawArraysInstanced: (m, a, n, i) => { draws++; tris += n * i / 3; } };
  return new Proxy({ canvas, drawingBufferWidth: 1280, drawingBufferHeight: 720 }, { get(t, k) { if (k in t) return t[k]; if (k in F) return F[k]; if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) return gc(k); if (typeof k === 'string' && k.startsWith('create')) return () => ({}); return () => {}; } });
}
const L = {}, els = {}, html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function mk(id, tag = 'div') {
  const l = {}, cls = new Set(); const e = { id, tag, hidden: false, textContent: '', value: '', checked: false, dataset: {}, children: [], style: {}, attrs: {}, clientWidth: 400, clientHeight: 300, offsetWidth: 1, width: 0, height: 0,
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, v) => { (v ?? !cls.has(c)) ? cls.add(c) : cls.delete(c); } }, set className(v) { cls.clear(); v.split(' ').forEach((x) => cls.add(x)); }, get className() { return [...cls].join(' '); }, set innerHTML(v) {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, append(...c) { this.children.push(...c); c.forEach((x) => { x.parentElement = this; }); }, replaceChildren(...c) { this.children = c; }, addEventListener(t, f) { (l[t] ??= []).push(f); }, removeEventListener() {}, setPointerCapture() {}, fire(t, ev = {}) { (l[t] || []).forEach((f) => f({ target: this, preventDefault() {}, ...ev })); }, click() { this.fire('click'); }, closest() { return null; },
    getContext(t) { if (String(t).startsWith('webgl')) return (this._g ??= mockGL(this)); return new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? () => ({ width: 9 }) : /create.*Gradient/.test(String(k)) ? () => ({ addColorStop() {} }) : () => {}, set: (o, k, v) => { o[k] = v; return true; } }); } };
  e.parentElement = { hidden: false }; return e;
}
for (const m of html.matchAll(/id="([\w]+)"/g)) els[m[1]] = mk(m[1]);
for (let i = 0; i < 5; i++) els.dots.children.push(mk('i'));
globalThis.document = { hidden: false, getElementById: (i) => { if (!els[i]) throw new Error('missing #' + i); return els[i]; }, addEventListener(t, f) { (L['d' + t] ??= []).push(f); }, removeEventListener() {}, createElement: (t) => mk('', t), createElementNS: (n, t) => mk('', t), documentElement: mk('h'), body: mk('b') };
let vt = 1000, raf = [], timers = []; performance.now = () => vt;
Object.assign(globalThis, { window: globalThis, innerWidth: 1280, innerHeight: 720, devicePixelRatio: 2, location: { search: `?gfx=${gfx}${kind === 'demo' ? `&demo=${duo ? 2 : 1}` : ''}`, reload() {} }, addEventListener(t, f) { (L[t] ??= []).push(f); }, removeEventListener() {}, matchMedia: () => ({ matches: false }), requestAnimationFrame: (f) => raf.push(f), localStorage: { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } } });
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8 }, configurable: true });
const realST = globalThis.setTimeout; globalThis.setTimeout = (f, ms = 0) => { timers.push({ f, at: vt + ms }); return timers.length; };
const bad = []; console.error = (...a) => { bad.push(a.join(' ').slice(0, 300)); };
await import(outfile); const G = globalThis.__otn;
let cost = 0, n = 0, worst = 0, dMax = 0, tMax = 0; const say = (...a) => console.log(((vt - 1000) / 1000).toFixed(1).padStart(6), ...a);
function step(ms) { vt += ms; for (const x of timers.filter((q) => q.at <= vt)) { timers.splice(timers.indexOf(x), 1); x.f(); } const r = raf; raf = []; draws = tris = 0; const c = process.hrtime.bigint(); for (const f of r) f(vt); const d = Number(process.hrtime.bigint() - c) / 1e6; cost += d; n++; if (n > 200) worst = Math.max(worst, d); dMax = Math.max(dMax, draws); tMax = Math.max(tMax, tris); }
const until = (f, s, what) => { const end = vt + s * 1000; while (!f() && vt < end) step(16 + (n % 5 === 0 ? 9 : 0)); if (!f()) { say('TIMEOUT', what, 'mode', G.mode, JSON.stringify(G.det.calib)); process.exit(1); } say(what); };
if (duo) els.segPlayers.fire('click', { target: { closest: () => ({ dataset: { v: '2' } }) } });
els.segMin.fire('click', { target: { closest: () => ({ dataset: { v: '3' } }) } });
if (kind === 'demo') { let last = ''; until(() => { const s = G.det.calib.stage; if (s !== last) { last = s; say('  setup:', s, '|', els.sayMain.textContent); } return G.mode === 'count'; }, 60, 'setup done, counting down'); }
else { els.btnKeys.click(); until(() => G.mode === 'count', 5, 'counting down'); }
until(() => G.mode === 'play', 6, 'playing');
if (duo && (!G.duo || els.hud2.hidden || els.tz2.hidden)) { say('not a two-player game'); process.exit(1); }
if (duo && kind === 'keys') { // player one plays well, player two sprints and never jumps
  const press = (code, down) => (L[down ? 'keydown' : 'keyup'] || []).forEach((f) => f({ code, preventDefault() {} })); let up = 0, seen = new Set(), k = ''; press('ArrowRight', true);
  const o = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = (f) => { const c = G.sim.nextCue; if (G.mode === 'play' && c && !seen.has(c.id) && c.eta < 0.25) { seen.add(c.id); k = c.type === 'jump' ? 'KeyW' : 'KeyS'; press(k, true); up = vt + 500; } if (up && vt > up) { press(k, false); up = 0; } return o(f); };
} else if (kind === 'keys') { const press = (code, down) => (L[down ? 'keydown' : 'keyup'] || []).forEach((f) => f({ code, preventDefault() {} })); let up = 0, seen = new Set(); const o = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = (f) => { const c = G.sim.nextCue; if (G.mode === 'play' && c && !seen.has(c.id) && c.eta < 0.25) { seen.add(c.id); const k = c.type === 'jump' ? 'Space' : 'ArrowDown'; press(k, true); up = vt + 500; globalThis.__k = k; } if (up && vt > up) { press(globalThis.__k, false); up = 0; } return o(f); }; }
until(() => G.sim.stats.time > 30, 60, 'thirty seconds in');
if (duo) {
  const [a, b] = G.players.map((p) => p.sim); say('  player 1', JSON.stringify([a.stats.distance | 0, a.stats.jumps, a.stats.squats, a.stats.hits]), 'player 2', JSON.stringify([b.stats.distance | 0, b.stats.jumps, b.stats.squats, b.stats.hits]), '|', els.lead.textContent, '|', els.lead2.textContent);
  if (!(a.stats.distance > 50 && b.stats.distance > 50 && a.stats.jumps && (kind === 'keys' ? !b.stats.jumps : b.stats.jumps))) { say('players mixed up'); process.exit(1); }
  const key = (it) => `${it.kind} ${it.s}`, B = new Map(b.items.map((it) => [it.id, key(it)])), both = a.items.filter((it) => B.has(it.id)); say('  shared items in view', both.length);
  if (both.length < 5 || both.some((it) => B.get(it.id) !== key(it))) { say('not the same course'); process.exit(1); }
}
if (kind === 'demo') { // walk out of the picture and come back
  const D = G.players[duo ? 1 : 0].det, f0 = D.push; const hold = vt + 2500; D.push = (f) => f0({ ...f, lm: vt < hold ? null : f.lm }); until(() => G.mode === 'paused', 5, 'left the picture'); say('  ', els.pauseMain.textContent); until(() => G.mode === 'play', 12, 'came back, playing again'); D.push = f0;
}
until(() => G.mode === 'end', 260, 'end card'); if (duo) say('  ', els.endSub.textContent, '|', els.versus.children.map((c) => c.textContent).join(' ')); say(els.endMain.textContent, '|', els.stats.children.map((c) => c.children.map((x) => x.textContent).join(' ')).join(', '), '| hits', G.sim.stats.hits);
els.btnMore.click(); until(() => G.mode === 'play', 8, 'carried on'); for (let i = 0; i < 300; i++) step(16);
if (kind === 'demo') { G.demo = null; until(() => G.mode === 'paused', 5, 'camera went quiet: paused'); els.btnQuit.click(); until(() => G.mode === 'end', 3, 'ended early'); els.btnHome.click(); until(() => G.mode === 'title', 3, 'home'); }
for (let i = 0; i < 60; i++) step(16);
writeFileSync(`/tmp/e2e/shaders_${gfx}.json`, JSON.stringify(shaders));
console.log(`${gfx}/${what}: frame cost avg ${(cost / n).toFixed(2)} ms, worst ${worst.toFixed(1)} ms, draw calls max ${dMax}, triangles max ${Math.round(tMax)}, shaders ${new Set(shaders.map((s) => s.src)).size}, console errors ${bad.length}`); for (const b of new Set(bad)) console.log('  !', b);
process.exit(bad.length ? 1 : 0);
