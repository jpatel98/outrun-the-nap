// Where the pose engine lives: in a worker (normal) or on the page (old Safari, or a worker that will not start).
// Both offer: start(assets, delegate) -> Promise<{ delegate, warmMs }>, send(id, t, image), close(), and call
// on.pose({ id, t, lm, ms, delegate }), on.busy(), on.note(text), on.fail(reason, detail).

export function workerPossible(env) {
  return typeof env.Worker === 'function' && typeof env.OffscreenCanvas === 'function' && typeof env.createImageBitmap === 'function';
}

export function createWorkerHost({ env, url, on, helloMs = 8000, startMs = 12000, people = 1, hidden = () => false }) {
  let w = null, dead = false, settle = null, timer = 0;
  // The clock stands still while the page is hidden: timers and workers are slowed down then.
  function arm(ms, reason) {
    env.clearTimeout(timer);
    timer = env.setTimeout(() => { if (hidden()) arm(ms, reason); else fail(reason, `no answer in ${ms} ms`); }, ms);
  }
  function fail(reason, detail) {
    if (dead) return;
    const s = settle;
    close();
    if (s) s.no(Object.assign(new Error(detail || reason), { reason })); else on.fail(reason, detail || '');
  }
  function close() {
    dead = true; settle = null;
    env.clearTimeout(timer);
    if (w) { w.onmessage = w.onerror = w.onmessageerror = null; try { w.terminate(); } catch { /* */ } w = null; }
  }
  return {
    where: 'worker',
    start(assets, delegate) {
      return new Promise((yes, no) => {
        settle = { yes, no };
        try { w = new env.Worker(url); } catch (e) { fail('worker', String((e && e.message) || e)); return; }
        w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fail('worker', (e && e.message) || 'script did not load'); };
        w.onmessageerror = () => fail('worker', 'message could not be read');
        w.onmessage = (ev) => {
          const m = ev.data;
          if (dead || !m) return;
          if (m.type === 'hello') {
            arm(startMs, 'start_timeout');
            // copied, not moved: if this worker fails the next one needs them
            w.postMessage({ type: 'init', delegate, glue: assets.glue, wasm: assets.wasm, model: assets.model, people });
          } else if (m.type === 'ready') {
            env.clearTimeout(timer);
            const s = settle; settle = null;
            if (s) s.yes({ delegate: m.delegate, warmMs: m.warmMs });
          } else if (m.type === 'pose') on.pose(m);
          else if (m.type === 'busy') on.busy();
          else if (m.type === 'note') on.note(m.text);
          else if (m.type === 'fail') fail(m.reason, m.detail);
        };
        arm(helloMs, 'worker');
      });
    },
    send(id, t, image) { if (w) w.postMessage({ type: 'frame', id, t, image }, [image]); },
    close,
  };
}

export function createMainHost({ env, url, on, people = 1 }) {
  let engine = null, dead = false;
  return {
    where: 'main',
    async start(assets, delegate) {
      if (!env.__outrunPose) await loadScript(env, url);
      if (!env.__outrunPose) throw Object.assign(new Error('engine script did not load'), { reason: 'script' });
      engine = env.__outrunPose.createEngine({ env, onNote: on.note });
      const r = await engine.init({ glue: assets.glue, wasm: assets.wasm, model: assets.model, delegate, people });
      if (dead) { engine.close(); throw Object.assign(new Error('closed'), { reason: 'closed' }); }
      return r;
    },
    async send(id, t, image) {
      try {
        const r = await engine.run(image, t, on.busy);
        if (!dead) on.pose({ id, t, lm: r.lm, ms: r.ms, delegate: engine.delegate });
      } catch (e) { if (!dead) { dead = true; engine.close(); on.fail(e.reason || 'broken', String(e.message || e)); } }
    },
    close() { dead = true; if (engine) engine.close(); engine = null; },
  };
}

function loadScript(env, url) {
  return new Promise((yes, no) => {
    const s = env.document.createElement('script');
    s.src = url; s.async = true;
    s.onload = () => yes();
    s.onerror = () => no(Object.assign(new Error('could not load ' + url), { reason: 'script' }));
    (env.document.head || env.document.body).appendChild(s);
  });
}
