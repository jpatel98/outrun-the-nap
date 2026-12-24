// Built by esbuild as one classic script (format 'iife') to /js/pose-worker.js.
// Classic, not a module worker: library 0.10.21 loads its wasm glue with importScripts(), which module workers do not have.
//
// In:  { type:'init', glue, wasm, model, delegate } | { type:'frame', id, t, image } | { type:'close' }
// Out: hello | ready { delegate, warmMs } | pose { id, t, lm, ms, delegate } | busy | note { text } | fail { reason, detail }
//
// The same file also works as a <script> on the page: then it only offers the engine, for browsers that cannot do it in a worker.
import { PoseLandmarker } from '@mediapipe/tasks-vision';
import { createEngine } from './poseCore.js';

if (typeof importScripts === 'function') {
  const post = (m, move) => self.postMessage(m, move || []);
  const engine = createEngine({ PoseLandmarker, env: self, onNote: (text) => post({ type: 'note', text }) });
  let ready = false;
  self.onmessage = async (ev) => {
    const m = ev.data;
    if (m.type === 'init') {
      try { const r = await engine.init(m); ready = true; post({ type: 'ready', ...r }); } catch (e) { post({ type: 'fail', reason: e.reason || 'create', detail: String(e.message || e) }); }
    } else if (m.type === 'frame') {
      try {
        const r = ready ? await engine.run(m.image, m.t, () => post({ type: 'busy' })) : { lm: null, ms: 0 };
        post({ type: 'pose', id: m.id, t: m.t, lm: r.lm, ms: r.ms, delegate: engine.delegate }, r.lm ? [r.lm.buffer] : []);
      } catch (e) { ready = false; post({ type: 'fail', reason: e.reason || 'broken', detail: String(e.message || e) }); } finally { if (m.image && m.image.close) m.image.close(); }
    } else if (m.type === 'close') { engine.close(); self.close(); }
  };
  post({ type: 'hello' });
} else {
  globalThis.__outrunPose = { createEngine: (o) => createEngine({ PoseLandmarker, ...o }) };
}
