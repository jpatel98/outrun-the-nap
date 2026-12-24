// The webcam: opening it, keeping it alive, and saying in plain codes why it is not there.
//
//   const cam = createCamera({ onEvent });
//   const r = await cam.start();          // { ok:true } | { ok:false, code, detail } - never rejects. Call it from a tap.
//   cam.stop();                           // every track stopped, camera light off
//
// Codes: 'denied' | 'no_camera' | 'in_use' | 'insecure' | 'unsupported' | 'ended' | 'overconstrained' | 'unknown' | 'stopped'
//   'denied' has detail 'dismissed' (asking again shows the prompt again), 'blocked' (site setting), 'system' (OS setting)
//   or 'policy' (an iframe or a Permissions-Policy header forbids it).
// Events: live, interrupted, resumed, pause (page hidden), resume (page back), light, error.

const W = 640, H = 480;
const DARK_ON = 42, DARK_OFF = 54;       // mean luma 0..255, with a gap so that it does not flicker
const HIDDEN_RELEASE_MS = 20000;         // hidden this long: let go of the camera, take it again on return
const MUTED_RESTART_MS = 4000;

export function createCamera({ onEvent = () => {}, env = globalThis, facing = 'user', hiddenReleaseMs = HIDDEN_RELEASE_MS } = {}) {
  const doc = env.document, nav = env.navigator || {};
  let gen = 0;                 // every start/stop/restart takes a new number; late answers with an old one are thrown away
  let wanted = false;          // should the camera be on?
  let stream = null, track = null, unhook = null, video = null;
  let deviceId = null, state = 'off', restarts = 0, paused = false;
  let lightTimer = 0, hiddenTimer = 0, mutedTimer = 0, checkTimer = 0;
  let small = null, sctx = null, darkRun = 0, dark = false, luma = -1;

  const emit = (e) => { try { onEvent(e); } catch (err) { env.console?.error?.(err); } };
  const wait = (ms) => new Promise((r) => env.setTimeout(r, ms));
  const hidden = () => !!(doc && doc.hidden);

  function ensureVideo() {
    if (video) return video;
    video = doc.createElement('video');
    // iOS plays inline only with the attributes, not just the properties
    video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', ''); video.setAttribute('autoplay', '');
    video.playsInline = true; video.muted = true; video.autoplay = true;
    if ('disablePictureInPicture' in video) video.disablePictureInPicture = true;
    return video;
  }
  // Safari stops decoding for videos that are detached or display:none, so park it in the page, practically invisible.
  function park() {
    if (!video || video.parentNode || !doc.body) return;
    const s = video.style;
    s.position = 'fixed'; s.left = '0'; s.top = '0'; s.width = '2px'; s.height = '2px';
    s.opacity = '0.01'; s.pointerEvents = 'none'; s.zIndex = '-1';
    video.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(video);
  }

  // ---- opening -------------------------------------------------------------------------------------------------

  function ladder() {
    const pick = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } };
    return [
      { width: { ideal: W }, height: { ideal: H }, frameRate: { ideal: 30 }, ...pick },
      pick,
      deviceId ? { facingMode: { ideal: facing } } : true,
      ...(deviceId ? [true] : []),
    ];
  }

  async function open(my) {
    if (env.isSecureContext === false) return fail('insecure', 'https_needed');
    const md = nav.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') return fail('unsupported', 'no_getUserMedia');
    const steps = ladder();
    let last = null, busyRetries = 0;
    for (let i = 0; i < steps.length;) {
      const t0 = env.performance.now();
      try {
        // The first call runs in the same tick as start(), which Safari wants for its user-gesture rule.
        const s = await md.getUserMedia({ audio: false, video: steps[i] });
        if (my !== gen) { stopTracks(s); return fail('stopped', 'cancelled'); }
        if (!s.getVideoTracks || !s.getVideoTracks().length) { stopTracks(s); return fail('no_camera', 'no_video_track'); }
        return { ok: true, stream: s };
      } catch (e) {
        if (my !== gen) return fail('stopped', 'cancelled');
        last = await explain(e, env.performance.now() - t0);
        if (my !== gen) return fail('stopped', 'cancelled');
        if (last.code === 'overconstrained') { i++; continue; }
        if (last.code === 'in_use' && busyRetries < 2) {           // often just the previous owner letting go
          busyRetries++; await wait(450 * busyRetries);
          if (my !== gen) return fail('stopped', 'cancelled');
          if (busyRetries === 2) i++;                              // and some drivers only dislike the size
          continue;
        }
        return last;
      }
    }
    return last || fail('unknown', '');
  }

  async function explain(e, elapsed) {
    const name = (e && e.name) || '', msg = String((e && e.message) || e || '');
    switch (name) {
      case 'NotAllowedError': case 'PermissionDeniedError': case 'SecurityError':
        return fail('denied', await whyDenied(name, msg, elapsed));
      case 'NotFoundError': case 'DevicesNotFoundError': return fail('no_camera', msg);
      case 'NotReadableError': case 'TrackStartError': case 'AbortError': return fail('in_use', msg);
      case 'OverconstrainedError': case 'ConstraintNotSatisfiedError': return fail('overconstrained', e.constraint || msg);
      case 'NotSupportedError': return fail('unsupported', msg);
      case 'TypeError': return fail(env.isSecureContext === false ? 'insecure' : 'unsupported', msg);
      default: return fail('unknown', (name ? name + ': ' : '') + msg);
    }
  }
  async function whyDenied(name, msg, elapsed) {
    const policy = doc && (doc.permissionsPolicy || doc.featurePolicy);
    try { if (policy && policy.allowsFeature && !policy.allowsFeature('camera')) return 'policy'; } catch { /* not there */ }
    if (name === 'SecurityError') return 'policy';
    if (/system/i.test(msg)) return 'system';
    if (/dismiss/i.test(msg)) return 'dismissed';
    let st = '';
    try { st = (await nav.permissions.query({ name: 'camera' })).state; } catch { /* Firefox, old Safari */ }
    if (st === 'granted') return 'system';                         // the site may, the browser itself may not
    if (st === 'prompt' && elapsed > 150) return 'dismissed';      // faster than a person: no prompt was shown
    return 'blocked';
  }

  async function begin(my) {
    const r = await open(my);
    if (!r.ok) return r;
    // Not until here: with a camera already running, iOS would have muted the old track.
    release();
    stream = r.stream; track = stream.getVideoTracks()[0];
    hook(track);
    const v = ensureVideo();
    park();
    v.srcObject = stream;
    const playing = await play(v);
    if (my !== gen) return fail('stopped', 'cancelled');
    const sized = await waitForPicture(v, 7000, my);
    if (my !== gen) return fail('stopped', 'cancelled');
    if (!sized) {
      release();
      return playing === 'gesture' ? fail('unknown', 'tap_needed') : fail('in_use', 'no_picture');
    }
    state = track.muted ? 'interrupted' : 'live';
    startLight();
    return { ok: true };
  }

  async function play(v) {
    try { await v.play(); return 'ok'; } catch (e) {
      if (e && e.name === 'NotAllowedError') {                     // autoplay refused: the next touch plays it
        const go = () => { off(); Promise.resolve(v.play()).catch(() => {}); };
        const off = () => { doc.removeEventListener('pointerdown', go, true); doc.removeEventListener('keydown', go, true); };
        doc.addEventListener('pointerdown', go, true); doc.addEventListener('keydown', go, true);
        return 'gesture';
      }
      return 'aborted';                                            // a newer srcObject took over
    }
  }
  async function waitForPicture(v, ms, my) {
    const end = env.performance.now() + ms;
    for (;;) {
      if (v.videoWidth > 0 && v.readyState >= 2) return true;
      if (my !== gen || !track || track.readyState === 'ended') return false;
      if (env.performance.now() > end && !hidden()) return false;
      await wait(40);
    }
  }

  // ---- closing -------------------------------------------------------------------------------------------------

  function stopTracks(s) { try { for (const t of s.getTracks()) t.stop(); } catch { /* gone already */ } }
  function release() {
    env.clearInterval(lightTimer); lightTimer = 0;
    env.clearTimeout(mutedTimer); mutedTimer = 0;
    env.clearTimeout(checkTimer); checkTimer = 0;
    if (unhook) { unhook(); unhook = null; }
    if (stream) stopTracks(stream);
    stream = track = null;
    // The light goes out only when nothing holds the stream any more, the element included.
    if (video) { try { video.pause(); } catch { /* */ } video.srcObject = null; }
  }

  // ---- staying alive -------------------------------------------------------------------------------------------

  function hook(t) {
    const ended = () => { if (t === track) lost('track_ended'); };
    const muted = () => {
      if (t !== track) return;
      state = 'interrupted'; emit({ type: 'interrupted', detail: 'muted' });
      env.clearTimeout(mutedTimer);
      // A phone call or another app has the camera. It usually unmutes by itself; if not, ask for it again.
      mutedTimer = env.setTimeout(() => { if (t === track && t.muted && !hidden()) restart('muted'); }, MUTED_RESTART_MS);
    };
    const unmuted = () => {
      if (t !== track) return;
      env.clearTimeout(mutedTimer);
      if (state === 'interrupted') { state = 'live'; if (video) play(video); emit({ type: 'resumed' }); }
    };
    t.addEventListener('ended', ended); t.addEventListener('mute', muted); t.addEventListener('unmute', unmuted);
    unhook = () => {
      t.removeEventListener('ended', ended); t.removeEventListener('mute', muted); t.removeEventListener('unmute', unmuted);
    };
  }
  function lost(why) {
    if (state === 'starting') return;                              // begin() is watching and will say so
    state = 'interrupted';
    if (hidden()) return;                                          // iOS ends tracks in the background: handled on return
    emit({ type: 'interrupted', detail: why });
    restart(why);
  }

  async function restart(why) {
    if (!wanted) return fail('stopped', 'cancelled');
    if (hidden()) return fail('stopped', 'hidden');
    const my = ++gen;
    release();
    state = 'starting';
    if (++restarts > 4) { wanted = false; state = 'off'; const f = fail('ended', why); emit({ type: 'error', ...f }); return f; }
    await wait(150 * restarts);
    if (my !== gen) return fail('stopped', 'cancelled');
    let r = await begin(my);
    if (my !== gen) return fail('stopped', 'cancelled');
    if (!r.ok && deviceId) { deviceId = null; r = await begin(my); if (my !== gen) return fail('stopped', 'cancelled'); }
    if (r.ok) { emit({ type: 'live', restarted: true, ...size() }); env.setTimeout(() => { if (my === gen) restarts = 0; }, 15000); return r; }
    wanted = false; state = 'off'; release();
    // The camera was there a moment ago: say that it went away, and why it did not come back.
    const f = r.code === 'denied' ? r : fail('ended', r.code + (r.detail ? ': ' + r.detail : ''));
    emit({ type: 'error', ...f });
    return f;
  }

  function onVisibility() {
    if (!wanted) return;
    if (hidden()) {
      if (paused) return;
      paused = true; emit({ type: 'pause' });
      env.clearTimeout(hiddenTimer);
      hiddenTimer = env.setTimeout(() => { if (wanted && hidden() && state !== 'starting') { release(); state = 'interrupted'; } }, hiddenReleaseMs);
      return;
    }
    env.clearTimeout(hiddenTimer);
    if (!paused) return;
    paused = false; restarts = 0;
    if (state === 'starting') { emit({ type: 'resume' }); return; }
    if (!track || track.readyState === 'ended') { emit({ type: 'resume' }); restart('was_hidden'); return; }
    play(video);
    emit({ type: 'resume' });
    // iOS can come back with a track that says "live" and a frozen picture.
    const t = track, was = video.currentTime;
    env.clearTimeout(checkTimer);
    checkTimer = env.setTimeout(() => {
      if (t === track && !hidden() && (track.muted || video.currentTime === was)) restart('frozen');
    }, 1500);
  }

  // ---- light ---------------------------------------------------------------------------------------------------

  function startLight() {
    env.clearInterval(lightTimer);
    lightTimer = env.setInterval(measureLight, 1000);
  }
  function measureLight() {
    if (!video || !video.videoWidth || hidden() || state !== 'live') return;
    try {
      if (!small) {
        small = doc.createElement('canvas'); small.width = 32; small.height = 24;
        sctx = small.getContext('2d', { willReadFrequently: true });
      }
      if (!sctx) return;
      sctx.drawImage(video, 0, 0, 32, 24);
      const d = sctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      luma = sum / (d.length / 4);
    } catch { return; }
    const now = dark ? luma < DARK_OFF : luma < DARK_ON;
    darkRun = now === dark ? 0 : darkRun + 1;
    if (darkRun >= 2) { dark = now; darkRun = 0; emit({ type: 'light', dark, luma }); }
  }

  // ---- public --------------------------------------------------------------------------------------------------

  const size = () => ({ width: video ? video.videoWidth : 0, height: video ? video.videoHeight : 0 });

  async function start(opts = {}) {
    if (opts.facing) { facing = opts.facing; deviceId = null; }
    const my = ++gen;
    wanted = true; restarts = 0; state = 'starting'; paused = hidden();
    if (doc) { doc.removeEventListener('visibilitychange', onVisibility); doc.addEventListener('visibilitychange', onVisibility); }
    let r;
    try { r = await begin(my); } catch (e) { r = fail('unknown', String((e && e.message) || e)); }
    if (my !== gen) return fail('stopped', 'cancelled');
    if (!r.ok) { wanted = false; state = 'off'; release(); emit({ type: 'error', ...r }); return r; }
    emit({ type: 'live', ...size() });
    return r;
  }

  function stop() {
    gen++; wanted = false; state = 'off'; paused = false;
    env.clearTimeout(hiddenTimer);
    release();
    dark = false; darkRun = 0; luma = -1;
    if (doc) doc.removeEventListener('visibilitychange', onVisibility);
    if (video && video.parentNode === doc.body) doc.body.removeChild(video);
  }

  // Phones: front <-> back. Desktops: the next camera in the list. Goes back to the old one if the new one fails.
  async function switchCamera() {
    if (!wanted) { facing = facing === 'user' ? 'environment' : 'user'; deviceId = null; return { ok: true }; }
    const old = { facing, deviceId, id: settings().deviceId };
    const reported = settings().facingMode;
    let list = [];
    try { list = (await nav.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { /* fine */ }
    if (!wanted) return fail('stopped', 'cancelled');
    if (reported) { facing = reported === 'user' ? 'environment' : 'user'; deviceId = null; }
    else if (list.length > 1) {
      const i = list.findIndex((d) => d.deviceId === old.id);
      deviceId = list[(i + 1) % list.length].deviceId || null;
    } else if (list.length === 1) return fail('no_camera', 'only_one');
    else { facing = facing === 'user' ? 'environment' : 'user'; deviceId = null; }
    const my = ++gen;
    state = 'starting'; restarts = 0;
    release();                                                     // Android and iOS allow one open camera at a time
    let r = await begin(my);
    if (my !== gen) return fail('stopped', 'cancelled');
    if (r.ok) { emit({ type: 'live', switched: true, ...size() }); return r; }
    facing = old.facing; deviceId = old.deviceId;
    const back = await begin(my);
    if (my !== gen) return fail('stopped', 'cancelled');
    if (back.ok) { emit({ type: 'live', ...size() }); return r; }
    wanted = false; state = 'off'; release();
    emit({ type: 'error', ...back });
    return back;
  }

  function settings() { try { return (track && track.getSettings && track.getSettings()) || {}; } catch { return {}; } }

  // 60 fps gives fresher frames, but only take it when the picture keeps its size.
  async function boostFps() {
    const t = track;
    if (!t || !t.applyConstraints || !t.getCapabilities) return false;
    try {
      const cap = t.getCapabilities(), before = settings();
      if (!cap.frameRate || !(cap.frameRate.max >= 50) || before.frameRate >= 50) return false;
      const keep = { width: { ideal: before.width || W }, height: { ideal: before.height || H } };
      if (!deviceId && before.facingMode) keep.facingMode = { ideal: facing };
      await t.applyConstraints({ ...keep, frameRate: { ideal: 60 } });
      if (t !== track) return false;
      const after = settings();
      if ((after.width || 0) * (after.height || 0) >= (before.width || 0) * (before.height || 0) && after.frameRate >= 50) return true;
      await t.applyConstraints({ ...keep, frameRate: { ideal: 30 } });
    } catch { /* keep what we have */ }
    return false;
  }

  return {
    start, stop, switchCamera, boostFps, measureLight,
    restart: (why = 'asked') => restart(why),
    get video() { return ensureVideo(); },
    get state() { return state; },
    get live() { return state === 'live'; },
    get dark() { return dark; },
    get luma() { return luma; },
    get facing() { return settings().facingMode || facing; },
    // show the picture like a mirror unless it is the back camera
    get mirrored() { return (settings().facingMode || (deviceId ? 'user' : facing)) !== 'environment'; },
    get fps() { return settings().frameRate || 0; },
  };
}

function fail(code, detail) { return { ok: false, code, detail: detail || '' }; }
