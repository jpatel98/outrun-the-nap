// Two small tools for video frames: when was it taken, and get me a small copy of it.

// Turns frame metadata into one steady, strictly increasing capture time on the performance.now() clock.
export function createClock() {
  let last = -1, offset = null, lastMedia = -1, lastNow = 0;
  return {
    reset() { offset = null; lastMedia = -1; },
    // returns the time in ms, or -1 when this is the same picture as before
    stamp(now, meta) {
      const m = meta || {};
      let t;
      if (m.mediaTime >= 0 && m.mediaTime === lastMedia && !(m.captureTime > last + 0.5)) return -1;
      if (m.captureTime > now - 1500 && m.captureTime <= now + 5) t = Math.min(m.captureTime, now);   // Chrome: the real thing
      else {
        // else: the earliest moment that we know the picture existed
        t = now;
        if (m.presentationTime > now - 500 && m.presentationTime < t) t = m.presentationTime;
        if (m.expectedDisplayTime > now - 500 && m.expectedDisplayTime < t) t = m.expectedDisplayTime;
        if (m.mediaTime >= 0) {
          // mediaTime ticks evenly even when our callback comes late: keep its rhythm, anchored to the least delayed frame
          const ms = m.mediaTime * 1000, d = t - ms;
          if (offset === null || Math.abs(d - offset) > 250) offset = d;
          else offset = Math.min(offset + 0.002 * Math.max(0, now - lastNow), d);
          t = ms + offset;
        }
      }
      lastMedia = m.mediaTime >= 0 ? m.mediaTime : -1; lastNow = now;
      if (!(t > last)) t = last + 0.5;
      last = t;
      return t;
    },
  };
}

// Size for the model: 384 on the long side keeps a person who fills 2/3 of the frame at the network's own 256 px.
export function fit(w, h, long) {
  const k = Math.min(1, long / Math.max(w, h));
  return { w: Math.max(2, Math.round((w * k) / 2) * 2), h: Math.max(2, Math.round((h * k) / 2) * 2) };
}

// Gets an ImageBitmap of the current picture, the cheapest way that this browser can do.
//   'resize'  createImageBitmap(video, { resizeWidth, .. })   Chrome, Firefox, newer Safari
//   'canvas'  draw small, then make a bitmap of the canvas    where the options are ignored or refused
//   'plain'   createImageBitmap(video)                        no 2D canvas to draw on
export function createGrabber(env = globalThis, long = 384) {
  let mode = typeof env.createImageBitmap === 'function' ? 'resize' : 'canvas';
  let cv = null, cx = null, off = false;

  function draw(video, s) {
    if (!cv) {
      off = typeof env.OffscreenCanvas === 'function';
      cv = off ? new env.OffscreenCanvas(s.w, s.h) : env.document.createElement('canvas');
      cx = cv.getContext('2d', { alpha: false, desynchronized: true });
      if (!cx && off) { off = false; cv = env.document.createElement('canvas'); cx = cv.getContext('2d', { alpha: false }); }
      if (!cx) throw new Error('no 2d canvas');
    }
    if (cv.width !== s.w) cv.width = s.w;
    if (cv.height !== s.h) cv.height = s.h;
    cx.drawImage(video, 0, 0, s.w, s.h);
    return cv;
  }

  async function bitmap(video) {
    const s = fit(video.videoWidth, video.videoHeight, long);
    if (mode === 'resize') {
      try {
        const b = await env.createImageBitmap(video, { resizeWidth: s.w, resizeHeight: s.h, resizeQuality: 'medium' });
        if (Math.abs(b.width - s.w) <= 2 && Math.abs(b.height - s.h) <= 2) return b;
        if (b.close) b.close();                                    // options ignored
      } catch { /* options refused, or no video allowed here */ }
      mode = 'canvas';
    }
    if (mode === 'canvas') {
      try {
        const c = draw(video, s);
        if (off && c.transferToImageBitmap) return c.transferToImageBitmap();
        return await env.createImageBitmap(c);
      } catch (e) { if (typeof env.createImageBitmap !== 'function') throw e; mode = 'plain'; }
    }
    return env.createImageBitmap(video);
  }

  return {
    bitmap,
    canvas: (video) => draw(video, fit(video.videoWidth, video.videoHeight, long)),   // for inference on the page itself
    downgrade() { if (mode === 'resize') mode = 'canvas'; else if (mode === 'canvas') mode = 'plain'; return mode; },
    get mode() { return mode; },
  };
}
