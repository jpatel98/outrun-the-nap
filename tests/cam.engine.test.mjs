// The engine: first with a stand-in for the library (every way it can go wrong), then the real library 0.10.21 with its real
// wasm and models, in a scope where eval is forbidden and there is no network. node tests/cam.engine.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEngine } from '../js/cam/poseCore.js';
import { drawFigure, figureFound, EXPECT, FIGURE_W, FIGURE_H } from '../js/cam/testFigure.js';
import { bundleWorker, realWorker, toArrayBuffer, Raster2D, rgbaCanvas, LIB, MODELS } from './cam.harness.mjs';

const loose = []; process.on('unhandledRejection', (e) => loose.push(e));
let pass = 0, bad = 0;
async function test(name, f) { try { await f(); await new Promise((r) => setTimeout(r, 5)); assert.equal(loose.length, 0, 'unhandled: ' + (loose[0] && loose[0].message)); pass++; } catch (e) { bad++; loose.length = 0; console.log('FAIL ' + name + '\n  ' + (e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }

// ---- stand-in library ----
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]).buffer;      // the smallest valid module
function standIn(o = {}) {
  const log = { made: [], ts: {}, notes: [], open: 0 };
  let T = 0;
  class Cv {
    constructor(w, h) { this.width = w; this.height = h; this.on = {}; }
    addEventListener(n, f) { this.on[n] = f; }
    getContext(t) { if (t.startsWith('webgl')) return o.noGl ? null : { RENDERER: 1, getExtension: () => null, getParameter: () => o.renderer || 'Mali' }; return o.no2d ? null : { canvas: this, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill: () => { this.person = true; }, ellipse() {} }; }
  }
  const env = { WebAssembly, performance: { now: () => T }, ImageData: class { constructor(w, h) { this.width = w; this.height = h; } }, OffscreenCanvas: Cv };
  const PoseLandmarker = { async createFromOptions(files, opt) {
    const d = opt.baseOptions.delegate, k = log.made.length; log.made.push(d); log.opt = opt;
    assert.ok(opt.canvas instanceof Cv, 'a canvas of our own'); assert.ok(opt.baseOptions.modelAssetBuffer.length);
    await new Promise((r) => env.Module.instantiateWasm({}, r)); env.Module = undefined;
    if (o.create) o.create(d, k);
    log.open++; let last = -1; const task = { n: 0, closed: false, cv: opt.canvas,
      close() { task.closed = true; log.open--; },
      detectForVideo(im, ts) {
        assert.ok(!task.closed, 'used after close'); assert.ok(ts > last, `timestamps must rise: ${last} -> ${ts}`); last = ts; task.n++;
        T += (o.ms || { GPU: 10, CPU: 30 })[d];
        const r = o.detect && o.detect(d, im, task, k); if (r !== undefined) return r;
        return { landmarks: im.person ? [fig()] : [] };
      } };
    log.task = task; return task;
  } };
  return { log, env, eng: createEngine({ PoseLandmarker, env, onNote: (t) => log.notes.push(t) }), add: (ms) => { T += ms; } };
}
const fig = () => { const a = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 })); for (const [i, x, y] of EXPECT) { a[i].x = x; a[i].y = y; } return a; };
const INIT = { glue: '/pose/wasm/x.js', wasm: WASM, model: new ArrayBuffer(8) };
const person = { person: true };

await test('good GPU stays; packed result; options', async () => {
  const s = standIn(), r = await s.eng.init(INIT); assert.equal(r.delegate, 'GPU'); assert.deepEqual(s.log.made, ['GPU']);
  const f = await s.eng.run(person, 5000); assert.ok(f.lm instanceof Float32Array && f.lm.length === 132); assert.ok(Math.abs(f.lm[1] - EXPECT[0][2]) < 1e-6); assert.equal(f.ms, 10);
  assert.equal(s.log.opt.runningMode, 'VIDEO'); assert.equal(s.log.opt.numPoses, 1); assert.equal(s.log.opt.outputSegmentationMasks, false); s.eng.close(); assert.equal(s.log.open, 0);
});
await test('times: equal, backwards and tiny steps still rise', async () => { const s = standIn(); await s.eng.init(INIT); for (const t of [10, 10, 9, 5000, 5000.0001, 4000, 6000]) assert.ok((await s.eng.run(person, t)).lm); });
await test('GPU that cannot be made -> CPU', async () => { const s = standIn({ create: (d) => { if (d === 'GPU') throw new Error('no shader'); } }); assert.equal((await s.eng.init(INIT)).delegate, 'CPU'); assert.ok(s.log.notes.some((n) => /no shader/.test(n))); });
for (const [n, detect] of [['NaN', () => ({ landmarks: [fig().map((p) => ({ ...p, x: NaN }))] })], ['nothing', () => ({ landmarks: [] })], ['wrong places', () => ({ landmarks: [fig().map((p) => ({ ...p, y: 1 - p.y }))] })], ['throws', () => { throw new Error('gl'); }]])
  await test('GPU answers with ' + n + ' -> CPU', async () => { const s = standIn({ detect: (d) => (d === 'GPU' ? detect() : undefined) }); assert.equal((await s.eng.init(INIT)).delegate, 'CPU'); assert.equal(s.log.open, 1); });
await test('software rendering is not a GPU; slow GPU is raced against the CPU', async () => {
  let s = standIn({ renderer: 'Google SwiftShader' }); await s.eng.init(INIT); assert.deepEqual(s.log.made, ['CPU']);
  s = standIn({ ms: { GPU: 90, CPU: 40 } }); assert.equal((await s.eng.init(INIT)).delegate, 'CPU'); assert.equal(s.log.open, 1);
  s = standIn({ ms: { GPU: 70, CPU: 120 } }); assert.equal((await s.eng.init(INIT)).delegate, 'GPU'); assert.equal(s.log.open, 1);
});
await test('no WebGL at all is said plainly; both broken too; bad wasm', async () => {
  await assert.rejects(standIn({ noGl: true }).eng.init(INIT), (e) => e.reason === 'no_webgl');
  await assert.rejects(standIn({ create: () => { throw new Error('x'); } }).eng.init(INIT), (e) => e.reason === 'create');
  await assert.rejects(standIn().eng.init({ ...INIT, wasm: new ArrayBuffer(9) }), (e) => e.reason === 'compile');
});
await test('no 2D canvas: warm up on a blank frame', async () => { const s = standIn({ no2d: true }); assert.equal((await s.eng.init(INIT)).delegate, 'GPU'); assert.ok(s.log.task.n >= 2); });
await test('CPU runs but does not know the figure: still used', async () => { const s = standIn({ detect: (d, im) => ({ landmarks: im.real ? [fig()] : [] }) }); assert.equal((await s.eng.init(INIT)).delegate, 'CPU'); assert.ok((await s.eng.run({ real: true }, 9000)).lm); });
await test('context lost: same GPU once, then the CPU, then gives up', async () => {
  const s = standIn(); await s.eng.init(INIT); let slow = 0;
  s.log.task.cv.on.webglcontextlost(); let r = await s.eng.run(person, 9000, () => slow++); assert.ok(r.lm); assert.equal(slow, 1); assert.equal(s.eng.delegate, 'GPU');
  s.log.task.cv.on.webglcontextlost(); r = await s.eng.run(person, 9100); assert.ok(r.lm); assert.equal(s.eng.delegate, 'CPU'); assert.equal(s.log.open, 1);
  s.log.task.cv.on.webglcontextlost(); await s.eng.run(person, 9200); s.log.task.cv.on.webglcontextlost(); await assert.rejects(s.eng.run(person, 9300), (e) => e.reason === 'broken');
});
await test('graph that breaks in play is rebuilt after two errors', async () => {
  let broken = false; const s = standIn({ detect: (d, im, t, k) => { if (broken && k === 0) throw new Error('graph has errors'); } }); await s.eng.init(INIT); broken = true;
  assert.equal((await s.eng.run(person, 9000)).lm, null); assert.equal((await s.eng.run(person, 9100)).lm, null); assert.ok((await s.eng.run(person, 9200)).lm); assert.equal(s.log.made.length, 2); assert.equal(s.log.open, 1);
});
await test('GPU goes blind -> CPU; an empty room does not', async () => {
  let blind = false, s = standIn({ detect: (d) => (blind && d === 'GPU' ? { landmarks: [] } : undefined) }); await s.eng.init(INIT); blind = true;
  for (let i = 0; i < 200 && s.eng.delegate === 'GPU'; i++) { s.add(23); await s.eng.run(person, 9000 + i * 33); } assert.equal(s.eng.delegate, 'CPU'); assert.ok((await s.eng.run(person, 99000)).lm);
  s = standIn(); await s.eng.init(INIT); for (let i = 0; i < 900; i++) { s.add(23); await s.eng.run({}, 9000 + i * 33); } assert.equal(s.eng.delegate, 'GPU'); assert.equal(s.log.made.length, 1); assert.ok(s.log.task.n < 920, 'few extra tests');
});
await test('told CPU, never GPU', async () => { const s = standIn(); await s.eng.init({ ...INIT, delegate: 'CPU' }); s.log.task.cv.on.webglcontextlost(); await s.eng.run(person, 9000); assert.deepEqual(s.log.made, ['CPU', 'CPU']); });

// ---- the real thing ----
if (!fs.existsSync(LIB) || !fs.existsSync(MODELS)) console.log('real library or models not here (npm install, then npm run build): skipped');
else {
  const built = await bundleWorker(), code = built.outputFiles[0].text, small = (await bundleWorker({ minify: true })).outputFiles[0].text;
  const load = (w, o = {}) => w.send({ type: 'init', glue: `/pose/wasm/vision_wasm_${o.simd === false ? 'nosimd_' : ''}internal.js`, wasm: toArrayBuffer(w.sb, `${LIB}wasm/vision_wasm_${o.simd === false ? 'nosimd_' : ''}internal.wasm`), model: toArrayBuffer(w.sb, `${MODELS}pose_landmarker_${o.model || 'lite'}.task`), delegate: o.delegate || 'auto' });
  const picture = (dy = 0, k = 1) => { const c = rgbaCanvas(FIGURE_W, FIGURE_H), r = new Raster2D(c); r.fillStyle = '#bdb5a9'; r.fillRect(0, 0, FIGURE_W, FIGURE_H); r.k = k; r.ox = (FIGURE_W * (1 - k)) / 2; r.oy = dy; const f = r.fillRect; if (k !== 1 || dy) r.fillRect = () => {}; drawFigure(r, FIGURE_W, FIGURE_H); r.fillRect = f; return c; };

  await test('bundle: one classic script, library 0.10.21, no address in it, no eval (type.googleapis.com is a protobuf name, never fetched)', () => {
    assert.equal(built.outputFiles.length, 1); assert.equal(JSON.parse(fs.readFileSync(LIB + 'package.json')).version, '0.10.21');
    const lib = Object.keys(built.metafile.inputs).filter((f) => /tasks-vision/.test(f)); assert.equal(lib.length, 1); assert.match(lib[0], /node_modules/);
    for (const [n, c] of [['bundle', code], ['minified', small], ['glue', fs.readFileSync(LIB + 'wasm/vision_wasm_internal.js', 'utf8')], ['nosimd glue', fs.readFileSync(LIB + 'wasm/vision_wasm_nosimd_internal.js', 'utf8')]]) {
      assert.doesNotMatch(c, /(?<!type\.)googleapis|gstatic|clearcut|sendBeacon|new WebSocket|https?:\/\/(?!www\.w3\.org)[a-z]/i, n + ' knows an address'); assert.doesNotMatch(c, /\beval\(|new Function|[^\w.]Function\(["'`]/, n + ' uses eval');
    }
  });
  await test('real GPU attempt fails here -> real CPU -> finds the figure (lite, minified)', async () => {
    const w = realWorker(small); assert.equal(w.out[0].type, 'hello'); await load(w); const r = await w.until('ready|fail'); assert.equal(r.type, 'ready', r.detail); assert.equal(r.delegate, 'CPU');
    const c = picture(); await w.send({ type: 'frame', id: 7, t: 5000, image: c }); let m = w.out.at(-1); assert.equal(m.id, 7); assert.ok(figureFound(m.lm)); for (const [i] of EXPECT) assert.ok(m.lm[i * 4 + 3] > 0.8);
    await w.send({ type: 'frame', id: 8, t: 5000, image: c }); await w.send({ type: 'frame', id: 9, t: 4000, image: c }); m = w.out.at(-1); assert.ok(figureFound(m.lm), 'repeated and older times are survived');
    const grey = rgbaCanvas(288, 384); grey.data.fill(120); for (let i = 0; i < 4; i++) await w.send({ type: 'frame', id: 10 + i, t: 6000 + i * 33, image: grey }); assert.equal(w.out.at(-1).lm, null, 'nobody there');
    assert.ok(w.loads.every((u) => u === '/pose/wasm/vision_wasm_internal.js'), 'loads only the glue: ' + w.loads);
    w.canvases.filter((k) => k.on.webglcontextlost).at(-1).on.webglcontextlost(); await w.send({ type: 'frame', id: 20, t: 7000, image: c }); assert.ok(figureFound(w.out.at(-1).lm), 'real rebuild after a lost context'); assert.ok(w.out.some((x) => x.type === 'busy'));
  });
  await test('real, full model, and the build for old iPhones without SIMD', async () => {
    for (const o of [{ model: 'full', delegate: 'CPU' }, { simd: false, delegate: 'CPU' }]) { const w = realWorker(code); await load(w, o); assert.equal((await w.until('ready|fail')).type, 'ready'); await w.send({ type: 'frame', id: 1, t: 5000, image: picture() }); assert.ok(figureFound(w.out.at(-1).lm)); }
  });
  await test('real: a 30 cm jump is seen, on time', async () => {
    const w = realWorker(code); await load(w, { delegate: 'CPU' }); const k = 0.75, pxm = (375 * k) / 1.7, v = Math.sqrt(2 * 9.81 * 0.3), top = []; let base = 0;
    for (let i = 0; i < 48; i++) { const a = (i - 24) / 30, h = Math.max(0, a > 0 ? v * a - 4.905 * a * a : 0); await w.send({ type: 'frame', id: i, t: 5000 + i * 33.33, image: picture(70 - h * pxm, k) }); const lm = w.out.at(-1).lm; assert.ok(lm, 'lost at ' + i); const y = (lm[23 * 4 + 1] + lm[24 * 4 + 1]) / 2; if (i === 23) base = y; if (i > 23) top.push([((base - y) * 384) / pxm, h]); }
    const peak = Math.max(...top.map((x) => x[0])); assert.ok(peak > 0.26 && peak < 0.33, 'peak ' + peak); const err = Math.max(...top.map(([m, h]) => Math.abs(m - h))); assert.ok(err < 0.05, 'worst error ' + err);
  });
  await test('real: two people in one picture', async () => {
    const w = realWorker(code); await w.send({ type: 'init', people: 2, delegate: 'CPU', glue: '/pose/wasm/vision_wasm_internal.js', wasm: toArrayBuffer(w.sb, `${LIB}wasm/vision_wasm_internal.wasm`), model: toArrayBuffer(w.sb, `${MODELS}pose_landmarker_lite.task`) });
    assert.equal((await w.until('ready|fail')).type, 'ready');
    const one = picture(20, 0.8), W = FIGURE_W, c = rgbaCanvas(W * 2, FIGURE_H); // the figure, twice, side by side
    for (let y = 0; y < FIGURE_H; y++) for (let x = 0; x < W * 2; x++) for (let k = 0; k < 4; k++) c.data[(y * W * 2 + x) * 4 + k] = one.data[(y * W + (x % W)) * 4 + k];
    const ms = []; for (let i = 0; i < 12; i++) { await w.send({ type: 'frame', id: i, t: 5000 + i * 33.33, image: c }); ms.push(w.out.at(-1).ms); }
    const lm = w.out.at(-1).lm; assert.equal(lm?.length, 264, 'both are found');
    const x = [lm[11 * 4], lm[132 + 11 * 4]].sort((a, b) => a - b); assert.ok(x[0] > 0.2 && x[0] < 0.35 && x[1] > 0.7 && x[1] < 0.85, 'where they stand: ' + x);
  });
  await test('no WebGL in the worker: says so', async () => { const w = realWorker(code, { gl: false }); await load(w); assert.equal((await w.until('ready|fail')).reason, 'no_webgl'); });
}
console.log(`cam.engine: ${pass} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
