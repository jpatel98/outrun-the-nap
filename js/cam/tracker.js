// Camera in, body landmarks out. Nothing here ever sends a picture anywhere: frames go to our own worker and are dropped.
//
//   const tr = createTracker({ onFrame, onStatus, model: 'lite' });
//   button.onclick = () => tr.start();       // inside the tap: iPhones want that. Resolves to true (ready) or false. Never rejects.
//   createTracker({ ..., people: 2 }) follows two bodies. Frames then carry `all`, every body found (0 to 2, in no particular order).
//   tr.stop();                               // camera light off; the engine stays warm for the next start()
//   tr.destroy();                            // and that goes too
//
// onFrame({ t, lm, aspect, inferMs, latencyMs }): t = when the picture was taken, performance.now() clock, strictly rising;
//   lm = null or 33 fresh { x, y, z, visibility }, as the camera sees it (NOT mirrored; mirror only when drawing).
// onStatus(status): { phase, progress, code, detail, fps, inferMs, delegate, where, dark, interrupted }.
//   phase 'idle' | 'camera' | 'model' | 'ready' | 'error'. A copy, sent on change and about once a second when running.
//   code: those of camera.js, or 'download' (model files did not arrive), or 'engine' (no way to run it on this device).
import { createCamera } from './camera.js';
import { createClock, createGrabber } from './frames.js';
import { assetUrls, fetchBytes, hasSimd, SIZES } from './download.js';
import { createWorkerHost, createMainHost, workerPossible } from './hosts.js';

const STUCK_MS = 3000, STUCK_BUSY_MS = 20000;   // a frame unanswered for this long means the engine hangs
const STALL_MS = 2500;                          // no new picture for this long although the camera is "live"

export function createTracker({
  onFrame = () => {}, onStatus = () => {}, model = 'lite', people = 1, base = '/', facing = 'user',
  longSide = 384, maxFps = 0, highFps = true, forceMain = false,
  workerUrl = `${base}js/pose-worker.js`, env = globalThis, startMs = 12000,
} = {}) {
  const now = () => env.performance.now();
  const hidden = () => !!(env.document && env.document.hidden);
  const status = {
    phase: 'idle', progress: 0, code: '', detail: '', fps: 0, inferMs: 0, delegate: '', where: '', dark: false, interrupted: false,
  };
  const stats = { fps: 0, inferMs: 0, latencyMs: 0, cameraFps: 0, frames: 0, skipped: 0 };

  let running = false, destroyed = false, gen = 0, starting = null;
  let assets = null, assetsP = null, abort = null;
  let host = null, hostP = null, plan = 0, gpuSuspect = false;
  let paused = false;
  // the frame loop
  let looping = false, loopId = 0, rvfc = 0, raf = 0, useRaf = false, rvfcBroken = false, lastTime = -1, lastAspect = 4 / 3;
  let fresh = 0;                                // capture time of the newest picture not yet sent (0 = none)
  let flying = null;                            // the one frame in the air: { id, t, sentAt, stage, limit }
  let frameId = 0, lastOut = 0, lastPic = 0, nextAt = 0, kick = 0, tick = 0, boosted = false;
  let fpsMark = 0, fpsCount = 0, picCount = 0;

  const clock = createClock();
  const grabber = createGrabber(env, longSide);
  const cam = createCamera({ env, facing, onEvent: onCamera });

  function say(patch) {
    Object.assign(status, patch);
    status.fps = stats.fps; status.inferMs = stats.inferMs; status.dark = cam.dark;
    try { onStatus({ ...status }); } catch (e) { env.console?.error?.(e); }
  }
  const note = (text) => { env.console?.info?.('[pose]', text); };

  // ---- the model ----------------------------------------------------------------------------------------------

  let lastPct = -1;
  function progress(got, want) {
    const p = want ? Math.min(0.99, got / want) : 0, pct = Math.floor(p * 100);
    if (pct === lastPct) return;
    lastPct = pct; status.progress = p;
    if (status.phase === 'camera' || status.phase === 'model') say({});
  }
  function loadAssets() {
    if (assetsP) return assetsP;
    const urls = assetUrls(base, model, hasSimd(env));
    const got = [0, 0], want = [SIZES[urls.wasm.split('/').pop()] || 0, SIZES[urls.model.split('/').pop()] || 0];
    const on = (i) => (n, total) => { got[i] = n; want[i] = total || want[i]; progress(got[0] + got[1], want[0] + want[1]); };
    abort = typeof env.AbortController === 'function' ? new env.AbortController() : null;
    const signal = abort ? abort.signal : undefined;
    const p = Promise.all([
      fetchBytes(urls.wasm, { env, onProgress: on(0), signal }),
      fetchBytes(urls.model, { env, onProgress: on(1), signal }),
    ]).then(([wasm, m]) => { assets = { glue: urls.glue, wasm, model: m }; return assets; });
    assetsP = p;
    p.catch(() => { if (assetsP === p) assetsP = null; if (abort) abort.abort(); });
    return p;
  }

  // worker, GPU if it is any good -> worker, CPU only -> the page itself
  function plans() {
    const w = !forceMain && workerPossible(env);
    return [...(w ? [['worker', 'auto'], ['worker', 'CPU']] : []), ['main', gpuSuspect ? 'CPU' : 'auto']];
  }
  function loadHost() {
    if (hostP) return hostP;
    const p = (async () => {
      let why = '';
      for (;;) {
        if (destroyed) throw Object.assign(new Error('destroyed'), { reason: 'closed' });
        const list = plans();
        if (plan >= list.length) throw Object.assign(new Error(why || 'no engine'), { reason: 'engine' });
        const [where, delegate] = list[plan];
        const a = await loadAssets().catch((e) => { throw Object.assign(new Error(String((e && e.message) || e)), { reason: 'download' }); });
        let h;
        const on = {
          pose: (m) => { if (host === h) result(m); },
          busy: () => { if (host === h && flying) flying.limit = STUCK_BUSY_MS; },
          note,
          fail: (reason, detail) => { if (host === h) hostFailed(reason, detail); },
        };
        h = where === 'worker' ? createWorkerHost({ env, url: workerUrl, on, hidden, startMs, people }) : createMainHost({ env, url: workerUrl, on, people });
        try {
          const r = await h.start(a, delegate);
          if (destroyed) { h.close(); throw Object.assign(new Error('destroyed'), { reason: 'closed' }); }
          host = h;
          status.where = where; status.delegate = r.delegate;
          assets = null; assetsP = null;        // 15 MB; the browser's cache has them if we ever need them again
          return h;
        } catch (e) {
          h.close();
          if (destroyed) throw e;
          why = `${where}/${delegate}: ${e.reason || ''} ${e.message || e}`;
          note(why);
          // no WebGL in the worker, or no worker script: another try there would end the same way
          if (where === 'worker' && (e.reason === 'no_webgl' || e.reason === 'worker')) plan = list.length - 1;
          else { if (where === 'worker') gpuSuspect = true; plan++; }
        }
      }
    })();
    hostP = p;
    p.catch((e) => { if (hostP === p) hostP = null; if (e.reason === 'engine') { plan = 0; gpuSuspect = false; } });   // "try again" starts over
    return p;
  }
  function hostFailed(reason, detail) {
    note(`engine lost: ${reason} ${detail}`);
    if (host) host.close();
    host = null; hostP = null; flying = null;
    gpuSuspect = true; plan++;
    if (!running) return;
    const my = gen;
    stopLoop(); nobody();
    say({ phase: 'model', progress: status.progress, detail: 'restarting' });
    loadHost().then(() => { if (my === gen && running) becomeReady(); }, (e) => { if (my === gen) giveUp(e); });
  }
  function giveUp(e) {
    const code = e.reason === 'download' ? 'download' : 'engine';
    halt();
    say({ phase: 'error', code, detail: String(e.message || e) });
  }

  // ---- start and stop -----------------------------------------------------------------------------------------

  function start(opts) {
    if (destroyed) return Promise.resolve(false);
    if (running) return starting || Promise.resolve(status.phase === 'ready');
    running = true;
    const my = ++gen;
    lastPct = -1; paused = hidden();
    say({ phase: 'camera', code: '', detail: '', progress: 0, interrupted: false });
    const camP = cam.start(opts);               // first, and in the same tick as the tap
    const hostReady = loadHost().then(() => null, (e) => e);
    const p = (async () => {
      const c = await camP;
      if (my !== gen) return false;
      if (!c.ok) { halt(); say({ phase: 'error', code: c.code, detail: c.detail }); return false; }
      if (!host) say({ phase: 'model' });
      const err = await hostReady;
      if (my !== gen) return false;
      if (err) { giveUp(err); return false; }
      becomeReady();
      return true;
    })().catch((e) => { if (my === gen) { halt(); say({ phase: 'error', code: 'unknown', detail: String((e && e.message) || e) }); } return false; });
    starting = p;
    p.then(() => { if (starting === p) starting = null; });
    return p;
  }

  function becomeReady() {
    if (!running || !cam.video) return;
    clock.reset();
    say({ phase: 'ready', progress: 1, code: '', detail: '', where: host ? host.where : '' });
    startLoop();
  }
  // everything off except the engine
  function halt() {
    running = false; gen++; starting = null;
    stopLoop(); cam.stop();
    flying = null; boosted = false;
    stats.fps = stats.inferMs = stats.latencyMs = stats.cameraFps = 0;
  }
  function stop() { halt(); say({ phase: 'idle', code: '', detail: '', interrupted: false }); }
  function destroy() {
    destroyed = true;
    halt();
    if (abort) abort.abort();
    if (host) host.close();
    host = null; hostP = null; assets = null; assetsP = null;
    say({ phase: 'idle', code: '', detail: '' });
  }
  async function switchCamera() {
    if (!running) { await cam.switchCamera(); return true; }
    stopLoop(); boosted = false;
    const my = gen, r = await cam.switchCamera();
    if (my !== gen) return false;
    clock.reset();
    if (cam.live && host && status.phase === 'ready') startLoop();
    return r.ok;
  }

  function onCamera(e) {
    if (!running) return;
    switch (e.type) {
      case 'pause': stopLoop(); nobody(); paused = true; break;
      case 'resume': paused = false; clock.reset(); if (host && status.phase === 'ready') startLoop(); break;
      case 'interrupted': nobody(); say({ interrupted: true, detail: e.detail }); break;
      case 'resumed': say({ interrupted: false, detail: '' }); break;
      case 'live':
        clock.reset(); lastTime = -1; lastPic = now();
        if (status.interrupted) say({ interrupted: false, detail: '' });
        if (host && status.phase === 'ready') { stopLoop(); startLoop(); }     // callbacks may have died with the old stream
        break;
      case 'light': say({}); break;
      case 'error': if (status.phase !== 'camera') { halt(); say({ phase: 'error', code: e.code, detail: e.detail }); } break;
      default:
    }
  }

  // ---- frames -------------------------------------------------------------------------------------------------
  // Pictures arrive, and only the time of the newest is remembered. When the engine is free it gets whatever the
  // video shows at that moment. There is no queue, so there is nothing to fall behind on.

  function startLoop() {
    if (looping || !running || paused || hidden()) return;
    looping = true; loopId++;
    fresh = 0; lastTime = -1; lastPic = fpsMark = now(); fpsCount = picCount = 0;
    useRaf = rvfcBroken || typeof cam.video.requestVideoFrameCallback !== 'function';
    if (flying) flying.sentAt = now();          // the time asleep does not count
    listen();
    env.clearInterval(tick);
    tick = env.setInterval(watch, 500);
  }
  function stopLoop() {
    looping = false; loopId++;
    if (rvfc && cam.video.cancelVideoFrameCallback) cam.video.cancelVideoFrameCallback(rvfc);
    if (raf) env.cancelAnimationFrame(raf);
    rvfc = raf = 0;
    env.clearInterval(tick); tick = 0;
    env.clearTimeout(kick); kick = 0;
  }
  function listen() {
    const my = loopId, v = cam.video;
    if (useRaf) {
      const f = () => {
        if (my !== loopId) return;
        raf = env.requestAnimationFrame(f);
        if (v.readyState >= 2 && v.currentTime !== lastTime) { lastTime = v.currentTime; picture(now(), { mediaTime: v.currentTime }); }
      };
      raf = env.requestAnimationFrame(f);
    } else {
      const f = (t, meta) => {
        if (my !== loopId) return;
        rvfc = v.requestVideoFrameCallback(f);
        picture(now(), meta);
      };
      rvfc = v.requestVideoFrameCallback(f);
    }
  }
  function picture(at, meta) {
    const t = clock.stamp(at, meta);
    if (t < 0) return;
    lastPic = at; picCount++;
    if (fresh) stats.skipped++;
    fresh = t;
    pump();
  }

  function pump() {
    if (!looping || !fresh || flying || !host || !cam.live) return;
    const v = cam.video;
    if (!v.videoWidth) return;
    const wait = nextAt - now();
    if (wait > 1) { if (!kick) kick = env.setTimeout(() => { kick = 0; pump(); }, wait); return; }
    const f = { id: ++frameId, t: fresh, sentAt: now(), stage: 'grab', limit: STUCK_MS, aspect: v.videoWidth / v.videoHeight, h: host };
    fresh = 0; flying = f;
    if (maxFps) nextAt = f.sentAt + 1000 / maxFps - 2;
    if (host.where === 'main') {
      let c;
      try { c = grabber.canvas(v); } catch (e) { grabFailed(f, e); return; }
      f.stage = 'infer';
      host.send(f.id, f.t, c);
      return;
    }
    grabber.bitmap(v).then((b) => {
      if (flying !== f || !host || host !== f.h) { if (b.close) b.close(); return; }
      f.stage = 'infer';
      try { host.send(f.id, f.t, b); } catch (e) { if (b.close) b.close(); grabFailed(f, e); }
    }, (e) => grabFailed(f, e));
  }
  // Pictures stop coming for a while: tell the listener once that nobody is visible, instead of leaving the last pose standing.
  function nobody() {
    const t = now();
    if (!running || paused || !lastOut || t <= lastOut) return;
    lastOut = t;
    try { onFrame({ t, lm: null, all: [], aspect: lastAspect, inferMs: 0, latencyMs: 0 }); } catch (e) { env.console?.error?.(e); }
  }

  let badGrabs = 0;
  function grabFailed(f, e) {
    if (flying !== f) return;
    flying = null;                              // the next picture tries again
    if (++badGrabs % 5 === 0) { note('frame copy failed: ' + ((e && e.message) || e)); grabber.downgrade(); }
    if (badGrabs === 30 && host && host.where === 'worker') { plan = plans().length - 2; hostFailed('grab', 'pictures cannot be handed to a worker'); }
  }

  function result(m) {
    const f = flying;
    if (!f || m.id !== f.id) return;            // an answer that we no longer wait for
    flying = null; badGrabs = 0;
    const at = now();
    const inferMs = m.ms, latencyMs = at - f.t;
    stats.frames++; fpsCount++;
    stats.inferMs = ema(stats.inferMs, inferMs); stats.latencyMs = ema(stats.latencyMs, latencyMs);
    if (m.delegate) status.delegate = m.delegate;
    // On the page itself inference blocks the game: leave it at least as much time as we took.
    if (host && host.where === 'main') nextAt = at + Math.max(4, m.ms);
    if (running && !paused && f.t > lastOut) {
      lastOut = f.t; lastAspect = f.aspect;
      const all = [];
      for (let k = 0; m.lm && k + 132 <= m.lm.length;) {
        const b = new Array(33);
        for (let i = 0; i < 33; i++, k += 4) b[i] = { x: m.lm[k], y: m.lm[k + 1], z: m.lm[k + 2], visibility: m.lm[k + 3] };
        all.push(b);
      }
      try { onFrame({ t: f.t, lm: all[0] || null, all, aspect: f.aspect, inferMs, latencyMs }); } catch (e) { env.console?.error?.(e); }
    }
    pump();
  }

  // twice a second: is anything stuck?
  function watch() {
    if (!looping || hidden()) return;
    const at = now();
    if (flying && at - flying.sentAt > flying.limit) {
      if (flying.stage === 'grab') { note('frame copy hangs'); flying = null; grabber.downgrade(); }
      else { hostFailed('hang', 'no answer for a frame'); return; }
    }
    if (cam.live && at - lastPic > STALL_MS) {
      lastPic = at;
      if (!useRaf) {                            // some WebKit builds stop calling back: look for ourselves
        note('no frame callbacks, polling'); useRaf = rvfcBroken = true; loopId++; rvfc = 0; listen();
        Promise.resolve(cam.video.play && cam.video.play()).catch(() => {});
      } else cam.restart('no_pictures');
    }
    if (at - fpsMark >= 1000) {
      stats.fps = (fpsCount * 1000) / (at - fpsMark); stats.cameraFps = (picCount * 1000) / (at - fpsMark);
      fpsMark = at; fpsCount = picCount = 0;
      if (highFps && !boosted && stats.frames > 60 && host && host.where === 'worker') {
        boosted = true;                         // only where the engine can keep up, and never in the dark (shorter exposure)
        if (stats.inferMs < 13 && !cam.dark && !isPhone(env)) cam.boostFps();
      }
      if (status.phase === 'ready') say({});
    }
    pump();
  }

  return {
    start, stop, destroy, switchCamera,
    // fetch the model and start the engine early, before the camera is asked for. Resolves to true/false.
    preload: () => (destroyed ? Promise.resolve(false) : loadHost().then(() => true, () => false)),
    get video() { return cam.video; },
    get mirrored() { return cam.mirrored; },
    get status() { return status; },
    stats, camera: cam,
  };
}

function ema(a, b) { return a ? a + (b - a) * 0.1 : b; }
function isPhone(env) {
  const n = env.navigator || {};
  return /Android|iPhone|iPad|iPod|Mobile/i.test(n.userAgent || '') || (n.maxTouchPoints > 1 && /Mac/.test(n.platform || ''));
}
