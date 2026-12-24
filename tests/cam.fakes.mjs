// A pretend browser on a pretend clock, for the camera and tracker tests.
export const flush = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

class Target {
  constructor() { this.l = {}; }
  addEventListener(n, f) { (this.l[n] ??= new Set()).add(f); }
  removeEventListener(n, f) { this.l[n]?.delete(f); }
  fire(n, e = {}) { for (const f of [...(this.l[n] || [])]) f({ type: n, ...e }); }
  count(n) { return this.l[n] ? this.l[n].size : 0; }
}

export class FakeTrack extends Target {
  constructor(o) { super(); this.readyState = 'live'; this.muted = false; this.o = o; this.applied = []; }
  stop() { this.readyState = 'ended'; }                              // like the real one: no 'ended' event for our own stop
  die() { this.readyState = 'ended'; this.fire('ended'); }
  getSettings() { return { ...this.o.settings }; }
  getCapabilities() { return this.o.capabilities || {}; }
  async applyConstraints(c) { this.applied.push(c); if (this.o.apply) this.o.settings = this.o.apply(c, this.o.settings); }
}
class FakeStream { constructor(t) { this.t = t; } getTracks() { return [this.t]; } getVideoTracks() { return [this.t]; } }

export const domErr = (name, message = '') => Object.assign(new Error(message), { name });

// opts: w, h, camFps, settings, capabilities, rvfc, meta(now,frame), captureTime, resizeWorks, bitmapVideo, ...
export function fakeBrowser(opts = {}) {
  const o = { w: 640, h: 480, camFps: 30, rvfc: true, resizeWorks: true, luma: 128, bitmapMs: 2, ...opts };
  let T = 1000, seq = 0;
  const timers = new Map();
  const add = (f, ms, every) => { const id = ++seq; timers.set(id, { f, at: T + Math.max(0, ms || 0), every: every ? Math.max(1, ms) : 0, id }); return id; };
  const log = { gum: [], bitmaps: 0, openBitmaps: 0, fetches: [], workers: [], scripts: [], errors: [], tracks: [], raf: 0 };

  class Video extends Target {
    constructor() { super(); this.attrs = {}; this.style = {}; this.readyState = 0; this.videoWidth = 0; this.videoHeight = 0; this.currentTime = 0; this._src = null; this.cb = new Map(); this.playing = false; this.plays = 0; }
    setAttribute(k, v) { this.attrs[k] = v; }
    set srcObject(s) { this._src = s; if (!s) { this.readyState = 0; this.videoWidth = this.videoHeight = 0; this.playing = false; } }
    get srcObject() { return this._src; }
    async play() { this.plays++; if (o.playError) { const e = o.playError; if (!o.playAlways) o.playError = null; throw e; } this.playing = true; }
    pause() { this.playing = false; }
  }
  if (o.rvfc) {
    Video.prototype.requestVideoFrameCallback = function (f) { const id = ++seq; this.cb.set(id, f); return id; };
    Video.prototype.cancelVideoFrameCallback = function (id) { this.cb.delete(id); };
  }
  const video = new Video();
  const doc = new Target();
  const canvas = () => ({ width: 0, height: 0, getContext: (t) => (t === '2d' ? {
    drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(o.luma) }),
  } : null) });
  Object.assign(doc, {
    hidden: false,
    createElement(tag) {
      if (tag === 'video') return video;
      if (tag === 'canvas') return canvas();
      return { tag, setAttribute() {}, style: {} };
    },
    body: { kids: [], appendChild(n) { this.kids.push(n); n.parentNode = this; }, removeChild(n) { this.kids.splice(this.kids.indexOf(n), 1); n.parentNode = null; } },
    head: { appendChild(s) { log.scripts.push(s.src); add(() => { if (o.scriptFails) s.onerror(); else { env.__outrunPose = o.mainEngine; s.onload(); } }, 5); } },
  });

  const env = {
    console: { info() {}, error: (e) => log.errors.push(e) },
    document: doc, isSecureContext: true, performance: { now: () => T },
    setTimeout: (f, ms) => add(f, ms), clearTimeout: (id) => timers.delete(id),
    setInterval: (f, ms) => add(f, ms, true), clearInterval: (id) => timers.delete(id),
    requestAnimationFrame: (f) => { log.raf++; return add(() => { if (!doc.hidden) f(T); }, 16); }, cancelAnimationFrame: (id) => timers.delete(id),
    AbortController, WebAssembly,
    navigator: {
      userAgent: o.ua || 'Mozilla/5.0 (Macintosh)', platform: o.platform || 'MacIntel', maxTouchPoints: 0,
      permissions: { query: async () => { if (!o.permission) throw new TypeError('no'); return { state: o.permission }; } },
      mediaDevices: {
        enumerateDevices: async () => (o.devices || ['a']).map((id) => ({ kind: 'videoinput', deviceId: id })),
        getUserMedia: async (c) => {
          log.gum.push(c);
          const e = o.gum && o.gum(c, log.gum.length);
          if (e && e.wait) await new Promise((r) => add(r, e.wait));
          if (e && e.error) throw e.error;
          const v = c.video === true ? {} : c.video;
          const t = new FakeTrack({ settings: { width: o.w, height: o.h, frameRate: o.camFps, deviceId: v.deviceId?.exact || 'a', ...(o.facing === false ? {} : { facingMode: v.facingMode?.ideal || 'user' }), ...o.settings }, capabilities: o.capabilities, apply: o.apply });
          log.tracks.push(t);
          return new FakeStream(t);
        },
      },
    },
    createImageBitmap: async (src, a) => {
      log.bitmaps++;
      if (o.bitmap) await o.bitmap(src, a);
      await new Promise((r) => add(r, o.bitmapMs));
      log.openBitmaps++;
      const opt = a && o.resizeWorks;
      return { width: opt ? a.resizeWidth : src.videoWidth || src.width, height: opt ? a.resizeHeight : src.videoHeight || src.height, close() { log.openBitmaps--; } };
    },
    fetch: async (url) => { log.fetches.push(url); return (o.fetch || goodFetch)(url, log.fetches.length); },
    ...o.env,
  };
  if (o.offscreen !== false) env.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return { drawImage() {} }; } transferToImageBitmap() { log.bitmaps++; log.openBitmaps++; return { width: this.width, height: this.height, close() { log.openBitmaps--; } }; } };
  if (o.worker !== false) env.Worker = class {
    constructor(url) { this.url = url; this.got = []; this.alive = true; log.workers.push(this); if (o.workerThrows) throw new Error('blocked by CSP'); (o.worker || goodWorker())(this, log.workers.length, env); }
    postMessage(m) { if (!this.alive) return; this.got.push(m); this.onfake?.(m); }
    say(m, ms = 0) { add(() => { if (this.alive && this.onmessage) this.onmessage({ data: m }); }, ms); }
    terminate() { this.alive = false; }
  };

  // the camera: a new picture every 1000/fps ms while the track is live, unmuted, playing and the page visible
  let frame = 0, next = T;
  function camera() {
    const t = video._src && video._src.t;
    if (!t || t.readyState !== 'live' || t.muted || !video.playing || doc.hidden || o.frozen) return;
    frame++; video.readyState = 4; video.videoWidth = o.w; video.videoHeight = o.h; video.currentTime = Math.round(T * 1000) / 1e6;
    if (o.rvfcDead) return;
    const cbs = [...video.cb.values()]; video.cb.clear();
    const meta = o.meta ? o.meta(T, frame) : { presentationTime: T, expectedDisplayTime: T + 16, mediaTime: video.currentTime, captureTime: T - 30 };
    for (const f of cbs) f(T, meta);
  }
  async function advance(ms) {
    const end = T + ms;
    await flush(1);
    for (;;) {
      let due = null;
      for (const t of timers.values()) if (!due || t.at < due.at || (t.at === due.at && t.id < due.id)) due = t;
      const at = Math.min(due ? due.at : Infinity, next);
      if (at > end) break;
      T = Math.max(T, at);
      if (next <= T) { next += 1000 / (o.camFps || 30); camera(); }
      if (due && due.at <= T) { if (due.every) due.at = T + due.every; else timers.delete(due.id); due.f(); }
      await flush(1);
    }
    T = end;
    await flush(1);
  }
  const hide = (h) => { doc.hidden = h; doc.fire('visibilitychange'); };
  return { env, video, doc, log, o, advance, hide, timers, now: () => T };
}

const SIZE = { wasm: 9574032, task: 5777746 };
export function response(bytes, { status = 200, type = 'application/octet-stream', encoding = '', length = true, chunk = 1 << 20 } = {}) {
  let at = 0;
  const h = { 'content-type': type, 'content-encoding': encoding, 'content-length': length ? String(bytes) : null };
  return {
    ok: status < 400, status, headers: { get: (k) => h[k] || null },
    body: { getReader: () => ({ read: async () => { if (at >= bytes) return { done: true }; const n = Math.min(chunk, bytes - at); at += n; return { done: false, value: new Uint8Array(n) }; } }) },
    arrayBuffer: async () => new ArrayBuffer(bytes),
  };
}
export const goodFetch = (url) => response(url.endsWith('.wasm') ? SIZE.wasm : SIZE.task);

export function pose(x = 0.5) { const f = new Float32Array(132); for (let i = 0; i < 33; i++) { f[i * 4] = x; f[i * 4 + 1] = i / 33; f[i * 4 + 3] = 0.9; } return f; }

// a worker that behaves; opts: ms per frame, delegate, readyAfter
export const goodWorker = ({ ms = 20, delegate = 'GPU', readyAfter = 300 } = {}) => (w, n, env) => {
  w.say({ type: 'hello' }, 10);
  w.onfake = (m) => {
    if (m.type === 'init') w.say({ type: 'ready', delegate: m.delegate === 'CPU' ? 'CPU' : delegate, warmMs: ms }, readyAfter);
    if (m.type === 'frame') { m.image.close(); w.say({ type: 'pose', id: m.id, t: m.t, lm: pose(), ms, delegate }, ms); }
  };
};
