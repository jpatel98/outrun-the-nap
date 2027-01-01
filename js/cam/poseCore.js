// Runs MediaPipe's PoseLandmarker. The same code serves the worker and, where a worker cannot do it, the page itself.
//
//   const eng = createEngine({ PoseLandmarker, env });
//   await eng.init({ glue, wasm: ArrayBuffer, model: ArrayBuffer, delegate: 'auto'|'GPU'|'CPU' });   // throws { reason, message }
//   const { lm, ms } = await eng.run(image, t);     // lm: Float32Array(33*4) x,y,z,visibility | null
//   init({ ..., people: 2 }) looks for two bodies; lm then holds one or two of them, one after the other, in no particular order.
//
// Two things about library 0.10.21 that shape this file:
//  - it uploads every picture through a WebGL context, for the CPU delegate too. No WebGL (Safari 16 workers) = no go.
//  - left alone it picks its own canvas by reading the user agent, and in a worker of Chrome on iOS it would then call
//    document.createElement. We always pass a canvas.
import { drawFigure, figureFound, FIGURE_W, FIGURE_H } from './testFigure.js';

const SLOW_GPU_MS = 55;            // above this it is worth timing the CPU too
const RECHECK_MS = 3000;           // GPU sees nobody for this long: test it again with the figure
const RECHECK_MAX_MS = 60000;

const OPTIONS = {
  runningMode: 'VIDEO', numPoses: 1, outputSegmentationMasks: false,
  minPoseDetectionConfidence: 0.5,   // starting on a chair or a coat would be worse than starting a little later
  minPosePresenceConfidence: 0.4,    // a jump blurs the picture: keep following
  minTrackingConfidence: 0.4,
};

export class EngineError extends Error { constructor(reason, detail) { super(detail || reason); this.reason = reason; } }

export function createEngine({ PoseLandmarker, env = globalThis, makeCanvas, onNote = () => {} }) {
  const now = () => env.performance.now();
  const newCanvas = makeCanvas || ((w, h) => {
    if (env.document && typeof env.document.createElement === 'function') {
      const c = env.document.createElement('canvas'); c.width = w; c.height = h; return c;
    }
    return new env.OffscreenCanvas(w, h);
  });
  let wasmModule = null, modelBytes = null, glue = '';
  let cur = null;                  // { task, canvas, delegate, lost }
  let lastTs = 0, errors = 0, rebuilds = 0, rebuiltAt = -1e9, closed = false;
  let nobodySince = -1, recheckGap = RECHECK_MS, figure;
  const sick = { GPU: false };
  let people = 1;

  function glOf(canvas) { try { return canvas.getContext('webgl2') || canvas.getContext('webgl'); } catch { return null; } }

  function probe() {
    let c, gl;
    try { c = newCanvas(1, 1); gl = glOf(c); } catch { gl = null; }
    if (!gl) throw new EngineError('no_webgl', 'no WebGL here');
    let name = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    } catch { /* not told */ }
    dropGl(gl);
    // software rendering pretends to be a GPU and is far slower than the CPU path
    return { software: /swiftshader|llvmpipe|software|basic render/i.test(name), name };
  }
  function dropGl(gl) { try { gl.getExtension('WEBGL_lose_context').loseContext(); } catch { /* optional */ } }

  async function build(delegate) {
    const canvas = newCanvas(1, 1);
    const e = { task: null, canvas, delegate, lost: false };
    if (canvas.addEventListener) canvas.addEventListener('webglcontextlost', () => { e.lost = true; }, false);
    let broke;
    const broken = new Promise((_, no) => { broke = no; });
    broken.catch(() => {});
    // The library hands `self.Module` to its loader: this way the wasm that we downloaded (with progress) is used, not fetched again.
    env.Module = {
      instantiateWasm(imports, receive) {
        env.WebAssembly.instantiate(wasmModule, imports).then((inst) => receive(inst, wasmModule)).catch((x) => broke(x));
        return {};
      },
      onAbort(why) { e.lost = true; broke(new Error('aborted: ' + why)); },
      print() {}, printErr(s) { if (/^[EF]\d|error|abort/i.test(s) && !/OpenGL error checking/.test(s)) onNote(String(s).slice(0, 300)); },
    };
    try {
      e.task = await Promise.race([broken, PoseLandmarker.createFromOptions(
        { wasmLoaderPath: glue, wasmBinaryPath: glue.replace(/\.js$/, '.wasm') },
        { ...OPTIONS, numPoses: people, canvas, baseOptions: { modelAssetBuffer: modelBytes, delegate } },
      )]);
    } catch (x) { discard(e); throw new EngineError('create', msg(x)); }
    if (e.lost) { discard(e); throw new EngineError('create', 'graphics context lost'); }
    return e;
  }
  function discard(e) {
    if (!e) return;
    try { if (e.task) e.task.close(); } catch { /* a broken graph throws here */ }
    if (!e.lost) { const gl = glOf(e.canvas); if (gl) dropGl(gl); }
    e.task = null;
  }

  // One inference. Times must keep rising, for ever, per task: an equal or smaller one breaks the graph for good.
  function infer(e, image, t) {
    let ts = Math.round(t * 1000) / 1000;
    if (!(ts > lastTs)) ts = lastTs + 1;
    lastTs = ts;
    const r = e.task.detectForVideo(image, ts);
    if (e.lost) throw new Error('graphics context lost');
    const all = ((r && r.landmarks) || []).filter((p) => p && p.length >= 33).slice(0, people);
    if (r && r.close) r.close();
    if (!all.length) return null;
    const out = new Float32Array(132 * all.length);
    let k = 0;
    for (const p of all) for (let i = 0; i < 33; i++) {
      const q = p[i];
      out[k++] = q.x; out[k++] = q.y; out[k++] = q.z; out[k++] = q.visibility;
    }
    for (k = 0; k < out.length; k++) if (!(Math.abs(out[k]) < 50)) throw new Error('rubbish landmarks');    // NaN, Infinity, nonsense
    return out;
  }

  function testImages() {
    if (figure !== undefined) return figure;
    figure = null;
    try {
      const c = newCanvas(FIGURE_W, FIGURE_H), x = c.getContext('2d');
      if (x) {
        drawFigure(x, FIGURE_W, FIGURE_H);
        const b = newCanvas(FIGURE_W, FIGURE_H), y = b.getContext('2d');
        y.fillStyle = '#777777'; y.fillRect(0, 0, FIGURE_W, FIGURE_H);
        figure = { person: c, blank: b };
      }
    } catch { figure = null; }
    return figure;
  }

  // { ok, ms }: found the figure where it is, and how long that takes once warm
  function selfTest(e, rounds = 4) {
    const im = testImages();
    if (!im) {                     // no 2D canvas in this worker: a blank frame has to do
      const blank = new env.ImageData(64, 64);
      infer(e, blank, lastTs + 33); const a = now(); infer(e, blank, lastTs + 33);
      return { ok: true, ms: now() - a };
    }
    infer(e, im.blank, lastTs + 33);
    let ok = false, best = 1e9;
    for (let i = 0; i < rounds; i++) {
      const a = now();
      const lm = infer(e, im.person, lastTs + 33);
      if (i) best = Math.min(best, now() - a);
      ok = figureFound(lm);
    }
    infer(e, im.blank, lastTs + 33);   // forget the figure
    return { ok, ms: best };
  }

  async function tryBuild(delegate) {
    const e = await build(delegate);
    try {
      const t = selfTest(e);
      if (!t.ok) throw new Error('self-test: figure not found');
      e.ms = t.ms;
      return e;
    } catch (x) { discard(e); throw new EngineError('selftest', msg(x)); }
  }

  async function choose(delegate) {
    const gpu = probe();
    const wantGpu = delegate === 'GPU' || (delegate !== 'CPU' && !gpu.software && !sick.GPU);
    let g = null, why = '';
    if (wantGpu) {
      try { g = await tryBuild('GPU'); } catch (x) { why = msg(x); sick.GPU = true; onNote('GPU not used: ' + why); }
      if (g && (delegate === 'GPU' || g.ms <= SLOW_GPU_MS)) return g;
    }
    let c = null;
    try { c = await tryBuild('CPU'); } catch (x) {
      if (g && !g.lost) return g;
      // The figure is our own invention. An engine that runs but does not see it may still see people: better than nothing.
      if (x.reason === 'selftest') { try { const e = await build('CPU'); infer(e, new env.ImageData(64, 64), lastTs + 33); e.ms = 0; return e; } catch { /* no */ } }
      throw new EngineError(x.reason || 'create', msg(x) + (why ? ' | GPU: ' + why : ''));
    }
    if (g) { if (g.ms <= c.ms && !g.lost) { discard(c); return g; } discard(g); }
    return c;
  }

  async function rebuild(why) {
    const t = now();
    rebuilds = t - rebuiltAt > 60000 ? 1 : rebuilds + 1;
    rebuiltAt = t;
    if (rebuilds > 3) throw new EngineError('broken', why);
    onNote('rebuilding: ' + why);
    if (rebuilds > 1) sick.GPU = true;          // once is bad luck (iOS drops contexts in the background), twice is a pattern
    const old = cur; cur = null; discard(old);
    cur = await choose('auto');
    errors = 0; nobodySince = -1;
  }

  return {
    get delegate() { return cur ? cur.delegate : ''; },
    get warmMs() { return cur ? cur.ms : 0; },

    async init(o) {
      people = o.people || 1; glue = o.glue; modelBytes = new Uint8Array(o.model); wasmModule = null;
      try { wasmModule = o.wasm instanceof env.WebAssembly.Module ? o.wasm : await env.WebAssembly.compile(o.wasm); } catch (x) { throw new EngineError('compile', msg(x)); }
      if (o.delegate === 'CPU') sick.GPU = true;      // asked for because the GPU hung before: never go back to it
      cur = await choose(o.delegate || 'auto');
      if (closed) { discard(cur); cur = null; throw new EngineError('closed'); }
      return { delegate: cur.delegate, warmMs: cur.ms };
    },

    // onSlow is called before a repair that takes a second or two, so that the caller's watchdog can wait
    async run(image, t, onSlow = () => {}) {
      if (closed) return { lm: null, ms: 0 };
      if (!cur || cur.lost || errors >= 2) { onSlow(); await rebuild(cur && cur.lost ? 'graphics context lost' : 'inference errors'); }
      const a = now();
      let lm = null;
      try { lm = infer(cur, image, t); errors = 0; } catch (x) {
        errors++;
        onNote('inference: ' + msg(x));
        return { lm: null, ms: now() - a, error: msg(x) };
      }
      const b = now();
      if (lm) { nobodySince = -1; recheckGap = RECHECK_MS; }
      else if (cur.delegate === 'GPU') {
        if (nobodySince < 0) nobodySince = b;
        else if (b - nobodySince > recheckGap) {
          // An empty room, or a GPU that has gone blind without saying so? The figure tells.
          nobodySince = b; recheckGap = Math.min(RECHECK_MAX_MS, recheckGap * 3);
          let ok = false;
          try { ok = selfTest(cur, 2).ok; } catch { /* no */ }
          if (!ok) { sick.GPU = true; onSlow(); await rebuild('GPU stopped seeing'); }
        }
      }
      return { lm, ms: b - a };
    },

    close() { closed = true; discard(cur); cur = null; modelBytes = null; wasmModule = null; },
  };
}

function msg(x) { return String((x && x.message) || x).slice(0, 300); }
