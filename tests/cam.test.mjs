// Camera and tracker against a pretend browser. node tests/cam.test.mjs
import assert from 'node:assert/strict';
import { createCamera } from '../js/cam/camera.js';
import { createTracker } from '../js/cam/tracker.js';
import { createClock, createGrabber, fit } from '../js/cam/frames.js';
import { fetchBytes } from '../js/cam/download.js';
import { fakeBrowser, goodWorker, goodFetch, response, domErr, pose, flush } from './cam.fakes.mjs';

const loose = []; process.on('unhandledRejection', (e) => loose.push(e));
const only = process.argv[2];
let pass = 0, bad = 0;
async function test(name, f) {
  if (only && !name.includes(only)) return;
  const n = loose.length; if (process.env.V) console.log('- ' + name);
  try { await f(); await flush(2); assert.equal(loose.length, n, 'unhandled rejection: ' + (loose[n] && loose[n].stack)); pass++; } catch (e) { bad++; console.log('FAIL ' + name + '\n  ' + (e.stack || e).split('\n').slice(0, 5).join('\n  ')); }
}
async function openCam(b, opts) {
  const ev = [], cam = createCamera({ env: b.env, onEvent: (e) => ev.push(e), ...opts });
  let r; const p = cam.start().then((x) => { r = x; });
  await b.advance(12000); await p;
  return { cam, ev, r };
}
function track(b, opts) {
  const fr = [], st = [];
  const tr = createTracker({ env: b.env, onFrame: (f) => fr.push(f), onStatus: (s) => st.push(s), ...opts });
  return { tr, fr, st, last: () => st[st.length - 1] };
}
const rising = (fr) => fr.every((f, i) => !i || f.t > fr[i - 1].t);
const live = (b) => b.log.tracks.filter((t) => t.readyState === 'live').length;

// ---- camera errors ----
for (const [label, o, code, detail] of [
  ['blocked at once', { gum: () => ({ error: domErr('NotAllowedError', 'Permission denied') }), permission: 'denied' }, 'denied', 'blocked'],
  ['dismissed by message', { gum: () => ({ error: domErr('NotAllowedError', 'Permission dismissed') }) }, 'denied', 'dismissed'],
  ['dismissed by permission state', { gum: () => ({ wait: 900, error: domErr('NotAllowedError', 'x') }), permission: 'prompt' }, 'denied', 'dismissed'],
  ['refused without a prompt', { gum: () => ({ error: domErr('NotAllowedError', 'x') }), permission: 'prompt' }, 'denied', 'blocked'],
  ['refused by the system', { gum: () => ({ error: domErr('NotAllowedError', 'Permission denied by system') }) }, 'denied', 'system'],
  ['Firefox, no permissions API', { gum: () => ({ error: domErr('NotAllowedError', 'The request is not allowed') }) }, 'denied', 'blocked'],
  ['no camera', { gum: () => ({ error: domErr('NotFoundError') }) }, 'no_camera'],
  ['in use, for good', { gum: () => ({ error: domErr('NotReadableError', 'Could not start video source') }) }, 'in_use'],
  ['impossible constraints, for good', { gum: () => ({ error: domErr('OverconstrainedError') }) }, 'overconstrained'],
  ['odd error', { gum: () => ({ error: domErr('WeirdError', 'boo') }) }, 'unknown', 'WeirdError: boo'],
  ['camera gives no picture', { frozen: true }, 'in_use', 'no_picture'],
]) await test('camera: ' + label, async () => {
  const b = fakeBrowser(o), { r, ev, cam } = await openCam(b);
  assert.equal(r.ok, false); assert.equal(r.code, code); if (detail) assert.equal(r.detail, detail);
  assert.equal(ev.at(-1).type, 'error'); assert.equal(ev.at(-1).code, code); assert.equal(cam.state, 'off'); assert.equal(live(b), 0);
});
await test('camera: insecure page, and no API', async () => {
  let b = fakeBrowser(); b.env.isSecureContext = false; assert.equal((await openCam(b)).r.code, 'insecure');
  b = fakeBrowser(); b.env.navigator.mediaDevices = undefined; assert.equal((await openCam(b)).r.code, 'unsupported');
  b = fakeBrowser({ gum: () => ({ error: domErr('NotAllowedError', 'x') }) }); b.doc.permissionsPolicy = { allowsFeature: () => false };
  assert.equal((await openCam(b)).r.detail, 'policy');
});
await test('camera: loosens constraints and retries a busy camera', async () => {
  let b = fakeBrowser({ gum: (c, n) => (n < 3 ? { error: domErr('OverconstrainedError') } : null) });
  let c = await openCam(b); assert.equal(c.r.ok, true); assert.equal(b.log.gum[2].video, true);
  b = fakeBrowser({ gum: (c2, n) => (n === 1 ? { error: domErr('NotReadableError') } : null) });
  c = await openCam(b); assert.equal(c.r.ok, true); assert.equal(b.log.gum.length, 2);
});
await test('camera: asks in the same tick, right constraints, inline muted video', async () => {
  const b = fakeBrowser(), cam = createCamera({ env: b.env });
  const p = cam.start(); assert.equal(b.log.gum.length, 1);
  const v = b.log.gum[0]; assert.equal(v.audio, false); assert.deepEqual(v.video.facingMode, { ideal: 'user' }); assert.equal(v.video.width.ideal, 640);
  await b.advance(200); await p;
  assert.ok('playsinline' in b.video.attrs && 'muted' in b.video.attrs && b.video.muted && b.video.playsInline); assert.equal(b.video.parentNode, b.doc.body);
  cam.stop(); assert.equal(live(b), 0); assert.equal(b.video.srcObject, null); assert.equal(b.doc.body.kids.length, 0); assert.equal(b.doc.count('visibilitychange'), 0);
  assert.equal(b.timers.size, 0, 'timers left running');
});
await test('camera: stop() while the prompt is open turns the late camera off', async () => {
  const b = fakeBrowser({ gum: () => ({ wait: 3000 }) }), ev = [], cam = createCamera({ env: b.env, onEvent: (e) => ev.push(e) });
  const p = cam.start(); await b.advance(500); cam.stop(); await b.advance(5000);
  assert.deepEqual([(await p).code, live(b), b.log.tracks.length, ev.length], ['stopped', 0, 1, 0]);
});
await test('camera: autoplay refused, plays at the next touch', async () => {
  const b = fakeBrowser({ playError: domErr('NotAllowedError') }), cam = createCamera({ env: b.env });
  let r; const p = cam.start().then((x) => { r = x; }); await b.advance(500); assert.equal(r, undefined);
  b.doc.fire('pointerdown'); await b.advance(200); await p; assert.equal(r.ok, true); assert.equal(b.doc.count('pointerdown'), 0); cam.stop();
});
await test('camera: unplugged and back; unplugged for good', async () => {
  let b = fakeBrowser(), c = await openCam(b); b.log.tracks[0].die(); await b.advance(1000);
  assert.equal(c.cam.state, 'live'); assert.deepEqual(c.ev.map((e) => e.type), ['live', 'interrupted', 'live']); c.cam.stop();
  b = fakeBrowser({ gum: (x, n) => (n > 1 ? { error: domErr('NotFoundError') } : null) }); c = await openCam(b);
  b.log.tracks[0].die(); await b.advance(1000); assert.equal(c.ev.at(-1).code, 'ended'); assert.match(c.ev.at(-1).detail, /no_camera/); assert.equal(c.cam.state, 'off');
});
await test('camera: phone call mutes, unmutes; long mute restarts', async () => {
  const b = fakeBrowser(), c = await openCam(b), t = b.log.tracks[0];
  t.muted = true; t.fire('mute'); await b.advance(1000); assert.equal(c.cam.state, 'interrupted');
  t.muted = false; t.fire('unmute'); await b.advance(5000); assert.equal(c.cam.state, 'live'); assert.equal(b.log.tracks.length, 1);
  t.muted = true; t.fire('mute'); await b.advance(5000); assert.equal(c.cam.state, 'live'); assert.equal(b.log.tracks.length, 2); assert.equal(live(b), 1); c.cam.stop();
});
await test('camera: background releases it after a while, and takes it again', async () => {
  const b = fakeBrowser(), c = await openCam(b);
  b.hide(true); await b.advance(5000); assert.equal(live(b), 1); await b.advance(20000); assert.equal(live(b), 0, 'light still on in background');
  b.hide(false); await b.advance(1000); assert.equal(live(b), 1); assert.equal(c.cam.state, 'live');
  // iOS: the track dies in the background
  b.hide(true); b.log.tracks.at(-1).die(); await b.advance(500); b.hide(false); await b.advance(1000); assert.equal(c.cam.state, 'live'); assert.equal(live(b), 1);
  // iOS: comes back "live" but frozen
  const n = b.log.tracks.length; b.hide(true); b.o.frozen = true; await b.advance(500); b.hide(false); await b.advance(1400); assert.equal(b.log.tracks.length, n);
  await b.advance(300); b.o.frozen = false; await b.advance(1500); assert.equal(b.log.tracks.length, n + 1); assert.equal(c.cam.state, 'live');
  // a revoked permission says denied, not ended
  b.o.gum = () => ({ error: domErr('NotAllowedError', 'Permission denied') }); b.log.tracks.at(-1).die(); await b.advance(1000); assert.equal(c.ev.at(-1).code, 'denied');
});
await test('camera: does not restart for ever', async () => {
  const b = fakeBrowser(), c = await openCam(b);
  for (let i = 0; i < 8 && c.cam.state !== 'off'; i++) { b.log.tracks.at(-1).die(); await b.advance(900); }
  assert.equal(c.cam.state, 'off'); assert.equal(c.ev.at(-1).code, 'ended'); assert.ok(b.log.tracks.length <= 6);
});
await test('camera: switch on a phone, on a desktop, and back when it fails', async () => {
  let b = fakeBrowser(), c = await openCam(b); assert.equal(c.cam.mirrored, true);
  await Promise.all([c.cam.switchCamera(), b.advance(500)]); assert.equal(c.cam.facing, 'environment'); assert.equal(c.cam.mirrored, false); assert.equal(live(b), 1);
  b.o.gum = (x) => (x.video.facingMode?.ideal === 'user' ? { error: domErr('NotFoundError') } : null);
  await Promise.all([c.cam.switchCamera(), b.advance(3000)]); assert.equal(c.cam.facing, 'environment'); assert.equal(c.cam.state, 'live'); c.cam.stop();
  b = fakeBrowser({ facing: false, devices: ['a', 'b', 'c'] }); c = await openCam(b);
  await Promise.all([c.cam.switchCamera(), b.advance(500)]); assert.equal(b.log.gum.at(-1).video.deviceId.exact, 'b'); assert.equal(c.cam.mirrored, true); c.cam.stop();
});
await test('camera: 60 fps only when the size stays', async () => {
  const cap = { frameRate: { max: 60 } };
  let b = fakeBrowser({ capabilities: cap, apply: (c, s) => ({ ...s, frameRate: c.frameRate.ideal, width: c.frameRate.ideal === 60 ? 320 : 640 }) }), c = await openCam(b);
  assert.equal(await c.cam.boostFps(), false); assert.equal(c.cam.fps, 30); assert.equal(b.log.tracks[0].applied.length, 2); c.cam.stop();
  b = fakeBrowser({ capabilities: cap, apply: (x, s) => ({ ...s, frameRate: x.frameRate.ideal }) }); c = await openCam(b); assert.equal(await c.cam.boostFps(), true); assert.equal(c.cam.fps, 60); c.cam.stop();
});
await test('camera: dark room', async () => {
  const b = fakeBrowser({ luma: 20 }), c = await openCam(b); assert.equal(c.cam.dark, true);
  b.o.luma = 48; await b.advance(4000); assert.equal(c.cam.dark, true, 'hysteresis'); b.o.luma = 90; await b.advance(3000); assert.equal(c.cam.dark, false);
  assert.deepEqual(c.ev.filter((e) => e.type === 'light').map((e) => e.dark), [true, false]); c.cam.stop();
});

// ---- small tools ----
await test('clock: captureTime, uneven callbacks, duplicates, always rising', () => {
  let c = createClock();
  assert.equal(c.stamp(1000, { captureTime: 960, mediaTime: 1 }), 960); assert.equal(c.stamp(1010, { captureTime: 960, mediaTime: 1 }), -1);
  assert.ok(c.stamp(1040, { captureTime: 955, mediaTime: 1.03 }) > 960); assert.ok(c.stamp(1050, { captureTime: 9e9, mediaTime: 1.06 }) <= 1050, 'nonsense captureTime');
  c = createClock(); let last = 0; const dt = [];                    // Safari: only mediaTime, callbacks up to 14 ms late
  for (let i = 0; i < 90; i++) { const t = c.stamp(5000 + i * 33.333 + ((i * 7) % 15), { mediaTime: 2 + i / 30 }); assert.ok(t > last); if (i > 30) dt.push(t - last); last = t; }
  assert.ok(Math.max(...dt) - Math.min(...dt) < 1.5, 'rhythm not kept: ' + Math.min(...dt) + '..' + Math.max(...dt));
  c = createClock(); last = 0; for (const n of [10, 10, 9, 12]) { const t = c.stamp(n); assert.ok(t > last); last = t; }
});
await test('grabber: sizes, and every way down', async () => {
  assert.deepEqual(fit(640, 480, 384), { w: 384, h: 288 }); assert.deepEqual(fit(480, 640, 384), { w: 288, h: 384 }); assert.deepEqual(fit(320, 240, 384), { w: 320, h: 240 });
  const vid = { videoWidth: 640, videoHeight: 480 };
  let b = fakeBrowser(), g = createGrabber(b.env); let p = g.bitmap(vid); await b.advance(20); assert.equal((await p).width, 384); assert.equal(g.mode, 'resize');
  b = fakeBrowser({ resizeWorks: false }); g = createGrabber(b.env); p = g.bitmap(vid); await b.advance(20); assert.equal((await p).width, 384); assert.equal(g.mode, 'canvas'); assert.equal(b.log.openBitmaps, 1, 'the ignored one is closed');
  b = fakeBrowser({ offscreen: false, bitmap: (s, a) => { if (a) throw new TypeError('no options'); } }); g = createGrabber(b.env); p = g.bitmap(vid); await b.advance(20); assert.equal((await p).width, 384);
});
await test('download: progress, compressed files, web page instead of a file, retry', async () => {
  const b = fakeBrowser(), run = async (f, url = '/pose/pose_landmarker_lite.task') => { b.o.fetch = f; const pr = []; const p = fetchBytes(url, { env: b.env, onProgress: (n, t) => pr.push(n / t) }).then((x) => ({ n: x.byteLength }), (e) => ({ e })); await b.advance(5000); return { ...(await p), pr }; };
  let r = await run(goodFetch); assert.equal(r.n, 5777746); assert.ok(r.pr.length > 5 && r.pr.at(-1) === 1 && r.pr.every((x, i) => !i || x >= r.pr[i - 1]));
  r = await run(() => { const x = response(5777746, { encoding: 'br' }); return x; }); assert.ok(r.pr[3] < 0.6 && r.pr[3] > 0.3);
  r = await run(() => response(3e6, { length: false }), '/other.bin'); assert.equal(r.n, 3e6);
  b.log.fetches.length = 0; r = await run(() => response(5e5, { type: 'text/html; charset=utf-8' })); assert.match(r.e.message, /web page/); assert.equal(b.log.fetches.length, 1);
  r = await run((u, n) => { if (n < 3) throw new TypeError('Failed to fetch'); return goodFetch(u); }); assert.equal(r.n, 5777746);
});

// ---- tracker ----
await test('tracker: the normal way', async () => {
  const b = fakeBrowser(), { tr, fr, st, last } = track(b), p = tr.start();
  assert.equal(b.log.gum.length, 1, 'camera asked in the tap'); assert.equal(st[0].phase, 'camera');
  await b.advance(4000); assert.equal(await p, true);
  const ph = st.map((s) => s.phase).filter((x, i, a) => x !== a[i - 1]); assert.deepEqual(ph, ['camera', 'model', 'ready']);
  const pg = st.map((s) => s.progress); assert.ok(pg.some((x) => x > 0.2 && x < 0.9)); assert.equal(pg.at(-1), 1); assert.ok(pg.every((x) => x >= 0 && x <= 1));
  assert.equal(last().where, 'worker'); assert.equal(last().delegate, 'GPU'); assert.ok(last().fps > 27 && last().fps < 32, 'fps ' + last().fps); assert.ok(Math.abs(last().inferMs - 20) < 1);
  const f = fr.at(-1); assert.equal(f.lm.length, 33); assert.ok(Math.abs(f.lm[4].visibility - 0.9) < 1e-6 && f.lm[0].x === 0.5); assert.ok(Math.abs(f.aspect - 4 / 3) < 1e-9);
  assert.ok(f.latencyMs > 45 && f.latencyMs < 75, 'latency ' + f.latencyMs); assert.ok(rising(fr)); assert.ok(b.now() - f.t < 100);
  assert.ok(b.log.fetches.every((u) => u.startsWith('/pose/'))); assert.equal(b.log.workers[0].url, '/js/pose-worker.js'); assert.match(b.log.fetches[0], /vision_wasm_internal\.wasm$/);
  tr.stop(); assert.equal(live(b), 0); assert.equal(last().phase, 'idle'); const n = fr.length; await b.advance(1000); assert.equal(fr.length, n); assert.equal(b.log.openBitmaps, 0);
  const p2 = tr.start(); await b.advance(500); assert.equal(await p2, true); assert.equal(b.log.workers.length, 1, 'engine kept'); assert.ok(fr.length > n && rising(fr));
  tr.destroy(); assert.equal(b.log.workers[0].alive, false); assert.equal(live(b), 0); await b.advance(50); assert.equal(b.timers.size, 0); assert.equal(await tr.start(), false);
});
await test('tracker: slow engine: one in flight, newest picture, no queue', async () => {
  let air = 0, most = 0; const sent = [];
  const b = fakeBrowser({ worker: (w, n, env) => { w.say({ type: 'hello' }); w.onfake = (m) => {
    if (m.type === 'init') w.say({ type: 'ready', delegate: 'CPU' }, 10);
    if (m.type === 'frame') { air++; most = Math.max(most, air); sent.push(env.performance.now() - m.t); m.image.close(); env.setTimeout(() => { air--; w.say({ type: 'pose', id: m.id, t: m.t, lm: null, ms: 110 }); }, 110); }
  }; } });
  const { tr, fr } = track(b), p = tr.start(); await b.advance(5000); await p;
  assert.equal(most, 1); assert.ok(fr.length > 25); assert.ok(sent.every((x) => x < 70), 'stale pictures sent: ' + Math.max(...sent)); assert.ok(rising(fr)); assert.ok(tr.stats.skipped > 50); assert.equal(b.log.openBitmaps, 0); assert.equal(fr.at(-1).lm, null); tr.destroy();
});
await test('tracker: camera errors reach the status, and start() can be pressed again', async () => {
  const b = fakeBrowser({ gum: (c, n) => (n === 1 ? { error: domErr('NotAllowedError', 'Permission dismissed') } : null) }), { tr, last } = track(b);
  let p = tr.start(); await b.advance(3000); assert.equal(await p, false); assert.deepEqual([last().phase, last().code, last().detail], ['error', 'denied', 'dismissed']);
  p = tr.start(); await b.advance(1000); assert.equal(await p, true); assert.equal(last().phase, 'ready'); assert.equal(last().code, ''); tr.destroy();
});
await test('tracker: GPU worker hangs at start -> CPU worker', async () => {
  const b = fakeBrowser({ worker: (w, n, env) => (n === 1 ? w.say({ type: 'hello' }) : goodWorker()(w, n, env)) }), { tr, last } = track(b);
  const p = tr.start(); await b.advance(11000); assert.equal(last().phase, 'model'); await b.advance(4000); assert.equal(await p, true);
  assert.equal(b.log.workers[0].alive, false); assert.equal(b.log.workers[1].got[0].delegate, 'CPU'); assert.equal(last().where, 'worker'); assert.equal(b.log.fetches.length, 2, 'files fetched once'); tr.destroy();
});
const mainEngine = (o = {}) => ({ createEngine: ({ env }) => { const e = { inits: [], runs: 0, delegate: 'CPU', init: async (a) => { o.inits?.push(a.delegate); if (o.initFails) throw Object.assign(new Error('nope'), { reason: 'create' }); assertBuffers(a); return { delegate: 'CPU', warmMs: 30 }; }, run: async (im, t) => { e.runs++; if (o.runFails && e.runs > o.runFails) throw Object.assign(new Error('dead'), { reason: 'broken' }); o.seen?.push([env.performance.now(), t, im.width]); return { lm: pose(), ms: 40 }; }, close() {} }; return e; } });
function assertBuffers(a) { assert.equal(a.wasm.byteLength, 9574032); assert.equal(a.model.byteLength, 5777746); }
for (const [label, o, workers] of [
  ['both workers hang', { worker: (w) => w.say({ type: 'hello' }) }, 2],
  ['no WebGL in the worker (Safari 16)', { worker: (w) => { w.say({ type: 'hello' }); w.onfake = (m) => { if (m.type === 'init') w.say({ type: 'fail', reason: 'no_webgl', detail: '' }); }; } }, 1],
  ['worker script does not load', { worker: (w, n, env) => env.setTimeout(() => w.onerror({ preventDefault() {}, message: 'load' }), 20) }, 1],
  ['new Worker() throws', { workerThrows: true }, 1],
  ['no Worker at all', { worker: false }, 0],
  ['no OffscreenCanvas (iOS 15)', { offscreen: false }, 0],
]) await test('tracker: on the page itself when ' + label, async () => {
  const seen = [], b = fakeBrowser({ ...o, mainEngine: mainEngine({ seen }) }), { tr, fr, last } = track(b);
  const p = tr.start(); await b.advance(30000); assert.equal(await p, true); assert.equal(last().where, 'main'); assert.equal(b.log.workers.length, workers);
  assert.deepEqual(b.log.scripts, ['/js/pose-worker.js']); assert.ok(fr.length > 20 && rising(fr)); assert.equal(seen[0][2], 384);
  const gaps = seen.slice(1).map((s, i) => s[0] - seen[i][0]); assert.ok(Math.min(...gaps) >= 38, 'leaves the game time to draw: ' + Math.min(...gaps)); tr.destroy();
});
await test('tracker: nothing works -> engine error, then try again', async () => {
  const b = fakeBrowser({ worker: false, mainEngine: mainEngine({ initFails: true }) }), { tr, last } = track(b);
  let p = tr.start(); await b.advance(3000); assert.equal(await p, false); assert.deepEqual([last().phase, last().code], ['error', 'engine']); assert.match(last().detail, /nope/); assert.equal(live(b), 0);
  b.env.__outrunPose = mainEngine(); p = tr.start(); await b.advance(3000); assert.equal(await p, true); tr.destroy();
});
await test('tracker: files missing -> download error; retry works', async () => {
  const b = fakeBrowser({ fetch: () => response(9, { status: 404 }) }), { tr, last } = track(b);
  let p = tr.start(); await b.advance(6000); assert.equal(await p, false); assert.equal(last().code, 'download'); assert.equal(live(b), 0);
  b.o.fetch = goodFetch; p = tr.start(); await b.advance(3000); assert.equal(await p, true); tr.destroy();
});
await test('tracker: worker hangs or dies in play', async () => {
  for (const how of ['hang', 'fail', 'crash']) {
    const b = fakeBrowser({ worker: (w, n, env) => { goodWorker()(w, n, env); if (n > 1) return; const f = w.onfake; let k = 0; w.onfake = (m) => { if (m.type === 'frame' && ++k > 30) { m.image.close(); if (how === 'fail') w.say({ type: 'fail', reason: 'broken', detail: 'x' }); if (how === 'crash') env.setTimeout(() => w.onerror?.({ message: 'oom' }), 1); return; } f(m); }; } });
    const { tr, fr, st, last } = track(b), p = tr.start(); await b.advance(9000); await p;
    assert.equal(last().phase, 'ready', how); assert.equal(b.log.workers.length, 2); assert.equal(b.log.workers[0].alive, false); assert.equal(last().delegate === '', false);
    assert.ok(st.some((s) => s.detail === 'restarting')); assert.ok(fr.some((f) => f.lm === null), 'says nobody is there meanwhile'); assert.ok(b.now() - fr.at(-1).t < 200); assert.ok(rising(fr)); tr.destroy();
  }
});
await test('tracker: a busy engine gets time for its repair', async () => {
  const b = fakeBrowser({ worker: (w, n, env) => { goodWorker()(w, n, env); const f = w.onfake; let k = 0; w.onfake = (m) => { if (m.type === 'frame' && ++k === 20) { m.image.close(); w.say({ type: 'busy' }); w.say({ type: 'pose', id: m.id, t: m.t, lm: null, ms: 5 }, 7000); return; } f(m); }; } });
  const { tr, fr } = track(b), p = tr.start(); await b.advance(12000); await p; assert.equal(b.log.workers.length, 1); assert.ok(fr.at(-1).lm); tr.destroy();
});
await test('tracker: hidden page pauses, a frame in the air is no hang, resume goes on', async () => {
  const b = fakeBrowser({ worker: goodWorker({ ms: 25 }) }), { tr, fr, last } = track(b), p = tr.start(); await b.advance(3000); await p;
  while (b.log.workers[0].got.length - 1 <= fr.length) await b.advance(1);   // one is at the engine right now
  const n = fr.length; b.hide(true); await b.advance(10000); assert.ok(fr.length <= n + 1); assert.equal(fr.at(-1).lm, null);
  b.hide(false); await b.advance(1500); assert.equal(b.log.workers.length, 1); assert.ok(fr.length > n + 20); assert.ok(rising(fr)); assert.equal(last().phase, 'ready');
  b.hide(true); await b.advance(40000); assert.equal(live(b), 0); b.hide(false); await b.advance(2000); assert.ok(b.now() - fr.at(-1).t < 200); assert.equal(live(b), 1); tr.destroy();
});
await test('tracker: hidden while the engine loads', async () => {
  const b = fakeBrowser({ worker: goodWorker({ readyAfter: 15000 }) }), { tr, last } = track(b), p = tr.start(); await b.advance(1000); b.hide(true); await b.advance(16000);
  b.hide(false); await b.advance(2000); assert.equal(await p, true); assert.equal(b.log.workers.length, 1, 'no false alarm'); assert.equal(last().phase, 'ready'); tr.destroy();
});
await test('tracker: polls when there is no requestVideoFrameCallback, or a dead one', async () => {
  let b = fakeBrowser({ rvfc: false }), x = track(b), p = x.tr.start(); await b.advance(4000); await p; assert.ok(x.last().fps > 25, x.last().fps); assert.ok(rising(x.fr)); x.tr.destroy(); await b.advance(50); assert.equal(b.timers.size, 0);
  b = fakeBrowser({ rvfcDead: true }); x = track(b); p = x.tr.start(); await b.advance(8000); await p; assert.ok(x.last().fps > 25); x.tr.destroy();
});
await test('tracker: camera freezes without a word -> reopened', async () => {
  const b = fakeBrowser(), { tr, fr } = track(b), p = tr.start(); await b.advance(2000); await p; b.o.frozen = true; await b.advance(7000); b.o.frozen = false; await b.advance(4000);
  assert.ok(b.log.tracks.length >= 2); assert.equal(live(b), 1); assert.ok(b.now() - fr.at(-1).t < 200); tr.destroy();
});
await test('tracker: camera pulled out for good', async () => {
  const b = fakeBrowser({ gum: (c, n) => (n > 1 ? { error: domErr('NotFoundError') } : null) }), { tr, fr, last } = track(b), p = tr.start(); await b.advance(2000); await p;
  b.log.tracks[0].die(); await b.advance(2000); assert.deepEqual([last().phase, last().code], ['error', 'ended']); assert.equal(fr.at(-1).lm, null); tr.destroy();
});
await test('tracker: stop() during the prompt, start() twice, switchCamera', async () => {
  const b = fakeBrowser({ gum: (c, n) => (n === 1 ? { wait: 2000 } : null) }), { tr, fr, last } = track(b);
  let p = tr.start(); assert.equal(tr.start(), p); await b.advance(300); tr.stop(); await b.advance(4000); assert.equal(await p, false); assert.equal(live(b), 0); assert.equal(last().phase, 'idle');
  p = tr.start(); await b.advance(2000); assert.equal(await p, true); const n = fr.length;
  const s = tr.switchCamera(); await b.advance(1500); assert.equal(await s, true); assert.equal(tr.mirrored, false); assert.ok(fr.length > n + 20 && rising(fr)); assert.equal(live(b), 1); tr.destroy();
});
await test('tracker: bitmaps that hang or fail', async () => {
  let b = fakeBrowser({ bitmap: (s, a) => (a ? new Promise(() => {}) : null) }), x = track(b), p = x.tr.start(); await b.advance(9000); await p; assert.ok(x.last().fps > 20); assert.equal(b.log.workers.length, 1); x.tr.destroy();
  b = fakeBrowser({ offscreen: true, bitmap: () => { throw new Error('DataCloneError'); }, mainEngine: mainEngine() });
  b.env.OffscreenCanvas = class { getContext() { return null; } }; b.doc.createElement = ((f) => (t) => (t === 'canvas' ? { width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (q, r, w, h) => ({ data: new Uint8Array(w * h * 4) }) }) } : f(t)))(b.doc.createElement);
  x = track(b); p = x.tr.start(); await b.advance(9000); await p; assert.equal(x.last().where, 'main'); assert.equal(x.last().phase, 'ready'); x.tr.destroy();
});
await test('tracker: listeners that throw do no harm; portrait; preload; 60 fps', async () => {
  let b = fakeBrowser({ w: 480, h: 640 }), n = 0, tr = createTracker({ env: b.env, onFrame: (f) => { n++; assert.equal(f.aspect, 0.75); throw new Error('mine'); }, onStatus: () => { throw new Error('mine'); } });
  let p = tr.preload(); await b.advance(1500); assert.equal(await p, true); assert.equal(b.log.gum.length, 0); p = tr.start(); await b.advance(2000); await p; assert.ok(n > 40); assert.ok(b.log.errors.every((e) => e.message === 'mine')); assert.equal(b.log.fetches.length, 2); tr.destroy();
  b = fakeBrowser({ worker: goodWorker({ ms: 6 }), capabilities: { frameRate: { max: 60 } }, apply: (c, s) => ({ ...s, frameRate: c.frameRate.ideal }) }); tr = createTracker({ env: b.env }); p = tr.start(); await b.advance(6000); await p; assert.equal(b.log.tracks[0].applied.length, 1); tr.destroy();
});

console.log(`cam: ${pass} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
