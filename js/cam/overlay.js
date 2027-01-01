// The mirror picture: camera, softly dimmed, with a glowing skeleton on top.
//
//   const ov = createOverlay(canvas);
//   ov.draw(video, lm, { mirrored: true, ok, problem, crouch, airborne, handsUp, big });   // once per display frame
//   Two players: one overlay each on the same canvas. The first draws the picture (spots: [0.27, 0.73], where to stand), the second
//   has layer: true and only adds its skeleton. tint: [r, g, b] gives a skeleton its player's colour.
//   ov.resize();                                                                           // after a layout change
//
// lm: null or the 33 landmarks from tracker.onFrame (unmirrored). `problem` is a short word; if it contains feet/legs, head,
// left, right or close/back, that edge of the picture lights up too.
// Left and right mean the camera's picture, as detector.js counts them ('off_left' = small x), and are swapped when mirrored.
// Glows are wide faint strokes, not shadowBlur: that is slow on phones.

const FADE_MS = 350;
const YELLOW = [255, 205, 84], CORAL = [255, 112, 84], TEAL = [54, 214, 208], GREEN = [96, 226, 140], AMBER = [255, 178, 92], CREAM = [255, 244, 224];

// from, to, thickness at each end (in body units, about a shoulder width)
const LIMBS = [
  [23, 25, 0.21, 0.155], [25, 27, 0.15, 0.09], [24, 26, 0.21, 0.155], [26, 28, 0.15, 0.09],
  [27, 31, 0.085, 0.06], [28, 32, 0.085, 0.06],
  [11, 13, 0.14, 0.11], [13, 15, 0.105, 0.07], [12, 14, 0.14, 0.11], [14, 16, 0.105, 0.07],
];
const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const USED = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];
const DOTS = [0.1, 15], NO_DASH = [], MIDDLE = [10, 14];

// "Stand here": right half of a standing person, x from the middle, y from the crown (0) to the soles (1), in body heights.
const BODY = [0, 0, 0.043, 0.004, 0.066, 0.05, 0.062, 0.098, 0.04, 0.132, 0.043, 0.158, 0.096, 0.18, 0.134, 0.205, 0.152, 0.27,
  0.172, 0.36, 0.196, 0.455, 0.2, 0.505, 0.172, 0.515, 0.158, 0.46, 0.135, 0.375, 0.112, 0.31, 0.104, 0.4, 0.118, 0.5,
  0.116, 0.62, 0.103, 0.74, 0.1, 0.86, 0.092, 0.95, 0.132, 0.985, 0.118, 1, 0.045, 1, 0.034, 0.96, 0.034, 0.8, 0.024, 0.66, 0, 0.545];

export function createOverlay(canvas, env = globalThis) {
  const c = canvas.getContext('2d');
  const X = new Float32Array(33), Y = new Float32Array(33), A = new Float32Array(33);   // on screen, in css px; A = how solid
  const col = Float32Array.from(YELLOW), frame = Float32Array.from(CREAM);
  let W = 0, H = 0, dpr = 1, last = 0, seen = -1e9, live = 0, unit = 0, okMix = 0, bigMix = 0, badMix = 0;
  let color = '', colorKey = -1, fcolor = '', fKey = -1, shade = null, soft = null, sc = null, glow = null;

  function resize() {
    dpr = Math.min(2, env.devicePixelRatio || 1);
    W = Math.max(1, canvas.clientWidth || canvas.width / dpr); H = Math.max(1, canvas.clientHeight || canvas.height / dpr);
    const w = Math.round(W * dpr), h = Math.round(H * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    shade = c.createLinearGradient(0, 0, 0, H);                    // evening tint: darker top and bottom, face stays readable
    shade.addColorStop(0, 'rgba(38,22,78,.50)'); shade.addColorStop(0.3, 'rgba(48,28,86,.20)');
    shade.addColorStop(0.7, 'rgba(48,28,86,.22)'); shade.addColorStop(1, 'rgba(30,16,66,.58)');
    glow = {
      top: edge(0, 0, 0, H * 0.22), bottom: edge(0, H, 0, H * 0.78), left: edge(0, 0, W * 0.2, 0), right: edge(W, 0, W * 0.8, 0),
    };
  }
  function edge(x0, y0, x1, y1) {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(255,128,64,.95)'); g.addColorStop(1, 'rgba(255,140,84,0)');
    return g;
  }

  const ease = (dt, ms) => 1 - Math.exp(-dt / ms);
  function toward(a, b, k) { a[0] += (b[0] - a[0]) * k; a[1] += (b[1] - a[1]) * k; a[2] += (b[2] - a[2]) * k; }
  const key = (a) => ((a[0] | 0) << 16) | ((a[1] | 0) << 8) | (a[2] | 0);
  const css = (k) => `rgb(${k >> 16},${(k >> 8) & 255},${k & 255})`;

  function draw(video, lm, o) {
    const now = env.performance.now(), dt = Math.min(100, Math.max(0, now - last)); last = now;
    if (!W || !shade) resize();
    const big = !!o.big, mirrored = o.mirrored !== false;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.globalAlpha = 1;

    // ---- the picture, filling the canvas ----
    const vw = (video && video.videoWidth) || 0, vh = (video && video.videoHeight) || 0;
    let dw = W, dh = H, dx = 0, dy = 0;
    if (vw && vh) {
      const k = Math.max(W / vw, H / vh);
      dw = vw * k; dh = vh * k; dx = (W - dw) / 2; dy = (H - dh) / 2;
    }
    if (o.layer) { /* the picture is there already */ } else if (vw && vh) {
      c.save();
      if (mirrored) { c.translate(W, 0); c.scale(-1, 1); }
      c.drawImage(video, dx, dy, dw, dh);
      // softness: a tiny copy, blown up again, laid half over the sharp one
      if (!soft && env.document) { soft = env.document.createElement('canvas'); soft.width = 64; soft.height = 48; sc = soft.getContext('2d', { alpha: false }); }
      if (sc) { sc.drawImage(video, 0, 0, 64, 48); c.globalAlpha = 0.38; c.imageSmoothingEnabled = true; c.drawImage(soft, dx, dy, dw, dh); c.globalAlpha = 1; }
      c.restore();
    } else { c.fillStyle = '#35245f'; c.fillRect(0, 0, W, H); }
    if (!o.layer) { c.fillStyle = shade; c.fillRect(0, 0, W, H); }

    // ---- moods ----
    const ok = !!o.ok, bad = !ok && !!o.problem;
    okMix += ((ok ? 1 : 0) - okMix) * ease(dt, 160); bigMix += ((big && !ok ? 1 : 0) - bigMix) * ease(dt, 220); badMix += ((bad ? 1 : 0) - badMix) * ease(dt, 200);
    toward(col, o.tint ? o.tint : o.airborne ? CORAL : (o.crouch || 0) > 0.45 ? TEAL : YELLOW, ease(dt, 70));
    toward(frame, ok ? GREEN : bad ? AMBER : CREAM, ease(dt, 160));
    let k = key(col); if (k !== colorKey) { colorKey = k; color = css(k); }
    k = key(frame); if (k !== fKey) { fKey = k; fcolor = css(k); }

    if (o.spots) middle();
    if (badMix > 0.02 && !o.layer && !o.spots) edges(o.problem || '', now, mirrored);
    if (bigMix > 0.02 && !o.layer) for (const x of o.spots || [0.5]) standHere(now, bigMix * (1 - 0.55 * live), x);   // steps back once somebody is there

    // ---- where the joints are now ----
    if (lm && lm.length >= 33) {
      seen = now;
      for (let i = 0; i < USED.length; i++) {
        const j = USED[i], p = lm[j];
        X[j] = mirrored ? W - (dx + p.x * dw) : dx + p.x * dw;
        Y[j] = dy + p.y * dh;
        const v = p.visibility === undefined ? 1 : p.visibility;
        const want = v <= 0.3 ? 0 : v >= 0.65 ? 1 : (v - 0.3) / 0.35;
        A[j] += (want - A[j]) * ease(dt, 90);                      // joints fade, they never blink
      }
      const sw = Math.hypot(X[11] - X[12], Y[11] - Y[12]);
      const torso = Math.hypot((X[11] + X[12] - X[23] - X[24]) / 2, (Y[11] + Y[12] - Y[23] - Y[24]) / 2);
      const u = Math.max(sw, torso * 0.62, 6);                     // turned sideways the shoulders shrink, the torso does not
      unit = unit ? unit + (u - unit) * ease(dt, 120) : u;
      live += (1 - live) * ease(dt, 80);
    } else live = Math.max(0, live - dt / FADE_MS);
    if (now - seen < FADE_MS * 1.5 && live > 0.02 && unit) body(o);
    if (!o.layer) corners(big, now);
    c.globalAlpha = 1;
  }

  // a limb that is thicker at one end, with round ends
  function limb(x0, y0, r0, x1, y1, r1) {
    const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy);
    c.beginPath();
    if (d <= Math.abs(r0 - r1) + 0.01) { c.arc(r0 > r1 ? x0 : x1, r0 > r1 ? y0 : y1, Math.max(r0, r1), 0, 6.2832); return; }
    const a = Math.atan2(dy, dx), b = Math.acos((r0 - r1) / d);
    c.arc(x0, y0, r0, a + b, a - b);
    c.arc(x1, y1, r1, a - b, a + b);
    c.closePath();
  }
  const min2 = (a, b) => (a < b ? a : b);

  function body(o) {
    const u = unit;
    c.lineCap = 'round'; c.lineJoin = 'round'; c.setLineDash(NO_DASH);
    const trunk = min2(min2(A[11], A[12]), min2(A[23], A[24])) * live;
    // glow first, for all of it, so that no limb's haze lies on another limb
    c.fillStyle = color; c.strokeStyle = color;
    for (let pass = 0; pass < 3; pass++) {
      const g = u * (0.21 - pass * 0.07), al = 0.07 + pass * 0.055;
      for (let i = 0; i < LIMBS.length; i++) {
        const l = LIMBS[i], a = min2(A[l[0]], A[l[1]]) * live;
        if (a < 0.03) continue;
        c.globalAlpha = a * al; limb(X[l[0]], Y[l[0]], l[2] * u + g, X[l[1]], Y[l[1]], l[3] * u + g); c.fill();
      }
      if (trunk > 0.03) { c.globalAlpha = trunk * al; trunkPath(); c.lineWidth = 2 * (0.13 * u + g); c.stroke(); c.fill(); }
    }
    // trunk
    if (trunk > 0.03) {
      trunkPath(); c.globalAlpha = trunk * 0.86; c.lineWidth = 0.26 * u; c.stroke(); c.fill();
      c.globalAlpha = trunk * 0.2; c.fillStyle = '#fff'; trunkPath(); c.fill();
    }
    // limbs, each with a soft light along the middle
    for (let i = 0; i < LIMBS.length; i++) {
      const l = LIMBS[i], a = min2(A[l[0]], A[l[1]]) * live;
      if (a < 0.03) continue;
      const x0 = X[l[0]], y0 = Y[l[0]], x1 = X[l[1]], y1 = Y[l[1]];
      c.globalAlpha = a * 0.92; c.fillStyle = color; limb(x0, y0, l[2] * u, x1, y1, l[3] * u); c.fill();
      c.globalAlpha = a * 0.34; c.fillStyle = '#fff'; limb(x0, y0, l[2] * u * 0.42, x1, y1, l[3] * u * 0.42); c.fill();
    }
    // joints
    for (let i = 0; i < JOINTS.length; i++) {
      const j = JOINTS[i], a = A[j] * live;
      if (a < 0.03) continue;
      const r = u * (j === 15 || j === 16 || j === 27 || j === 28 ? 0.075 : 0.092);
      c.globalAlpha = a; c.fillStyle = '#fffaf0'; c.beginPath(); c.arc(X[j], Y[j], r, 0, 6.2832); c.fill();
      c.fillStyle = color; c.beginPath(); c.arc(X[j], Y[j], r * 0.52, 0, 6.2832); c.fill();
    }
    // head
    const ha = A[0] * live;
    if (ha > 0.03) {
      const ears = A[7] > 0.4 && A[8] > 0.4, hx = ears ? (X[7] + X[8]) / 2 : X[0], hy = (ears ? (Y[7] + Y[8]) / 2 : Y[0]) - u * 0.06, r = u * 0.37;
      c.strokeStyle = color; c.beginPath(); c.arc(hx, hy, r, 0, 6.2832);
      c.globalAlpha = ha * 0.13; c.lineWidth = u * 0.42; c.stroke();
      c.globalAlpha = ha * 0.22; c.lineWidth = u * 0.25; c.stroke();
      c.globalAlpha = ha * 0.95; c.lineWidth = u * 0.115; c.stroke();
      c.globalAlpha = ha * 0.5; c.strokeStyle = '#fff'; c.lineWidth = u * 0.035; c.beginPath(); c.arc(hx, hy, r, 3.6, 5.2); c.stroke();
      const up = o.handsUp || 0;
      if (up > 0.01) {                                             // hold-hands-up ring closes around the head
        const R = r + u * 0.2;
        c.lineWidth = u * 0.1; c.strokeStyle = '#fff'; c.globalAlpha = ha * 0.25; c.beginPath(); c.arc(hx, hy, R, 0, 6.2832); c.stroke();
        c.globalAlpha = ha; c.beginPath(); c.arc(hx, hy, R, -1.5708, -1.5708 + 6.2832 * min2(1, up)); c.stroke();
      }
    }
  }
  function trunkPath() {
    c.beginPath(); c.moveTo(X[11], Y[11]); c.lineTo(X[12], Y[12]);
    // drawn in a little at the waist
    const mx = (X[11] + X[12] + X[23] + X[24]) / 4;
    c.quadraticCurveTo((X[12] + X[24]) / 2 * 0.86 + mx * 0.14, (Y[12] + Y[24]) / 2, X[24], Y[24]);
    c.lineTo(X[23], Y[23]);
    c.quadraticCurveTo((X[11] + X[23]) / 2 * 0.86 + mx * 0.14, (Y[11] + Y[23]) / 2, X[11], Y[11]);
    c.closePath();
  }

  function edges(problem, now, mirrored) {
    c.globalAlpha = badMix * (0.75 + 0.25 * Math.sin(now / 260));
    const all = /close|back|big/i.test(problem);
    if (all || /feet|foot|leg|knee|ankle|bottom|low/i.test(problem)) { c.fillStyle = glow.bottom; c.fillRect(0, H * 0.78, W, H * 0.22); }
    if (all || /head|top|high/i.test(problem)) { c.fillStyle = glow.top; c.fillRect(0, 0, W, H * 0.22); }
    const l = /left/i.test(problem), rt = /right/i.test(problem);
    if (all || (mirrored ? rt : l)) { c.fillStyle = glow.left; c.fillRect(0, 0, W * 0.2, H); }
    if (all || (mirrored ? l : rt)) { c.fillStyle = glow.right; c.fillRect(W * 0.8, 0, W * 0.2, H); }
    c.globalAlpha = 1;
  }

  function middle() {
    c.globalAlpha = 0.5; c.strokeStyle = '#fff4e0'; c.lineWidth = Math.max(2, W * 0.006); c.lineCap = 'round'; c.setLineDash(MIDDLE);
    c.beginPath(); c.moveTo(W / 2, H * 0.08); c.lineTo(W / 2, H * 0.92); c.stroke(); c.setLineDash(NO_DASH); c.globalAlpha = 1;
  }
  function standHere(now, mix, x) {
    const h = H * 0.76, top = H * 0.115, cx = W * x, breathe = 1 + 0.008 * Math.sin(now / 480);
    c.save();
    c.globalAlpha = mix * 0.3; c.fillStyle = '#fff4e0';
    c.beginPath(); c.ellipse(cx, top + h * 1.005, h * 0.2, h * 0.026, 0, 0, 6.2832); c.fill();
    outline(cx, top, h, breathe);
    c.globalAlpha = mix * 0.1; c.fill();
    c.setLineDash(DOTS); c.lineDashOffset = -(now / 60) % 15.1; c.lineCap = 'round';
    c.globalAlpha = mix * 0.92; c.strokeStyle = '#fff4e0'; c.lineWidth = Math.max(3.5, h * 0.016); c.stroke();
    c.restore();
  }
  // smooth closed curve through the middle of every pair of points
  function outline(cx, top, h, s) {
    const n = BODY.length / 2, m = 2 * n - 2;
    const px = (i) => (i < n ? BODY[i * 2] : -BODY[(m - i) * 2]) * h * s + cx, py = (i) => (i < n ? BODY[i * 2 + 1] : BODY[(m - i) * 2 + 1]) * h + top;
    c.beginPath(); c.moveTo((px(m - 1) + px(0)) / 2, (py(m - 1) + py(0)) / 2);
    for (let i = 0; i < m; i++) { const j = (i + 1) % m; c.quadraticCurveTo(px(i), py(i), (px(i) + px(j)) / 2, (py(i) + py(j)) / 2); }
    c.closePath();
  }

  function corners(big, now) {
    const s = Math.min(W, H), pad = s * (big ? 0.035 : 0.06), len = s * (big ? 0.12 : 0.15), r = s * (big ? 0.045 : 0.07);
    const lw = Math.max(2.5, s * (big ? 0.011 : 0.018));
    const grow = okMix > 0.5 ? 0 : badMix * Math.sin(now / 260) * lw * 0.8;
    c.setLineDash(NO_DASH); c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = fcolor;
    c.beginPath();
    for (let i = 0; i < 4; i++) {
      const fx = i & 1 ? -1 : 1, fy = i & 2 ? -1 : 1, x = (i & 1 ? W : 0) + fx * (pad + grow), y = (i & 2 ? H : 0) + fy * (pad + grow);
      c.moveTo(x, y + fy * len); c.lineTo(x, y + fy * r); c.quadraticCurveTo(x, y, x + fx * r, y); c.lineTo(x + fx * len, y);
    }
    c.globalAlpha = 0.18 + 0.12 * okMix; c.lineWidth = lw * 2.8; c.stroke();
    c.globalAlpha = 0.75 + 0.25 * okMix; c.lineWidth = lw; c.stroke();
  }

  return { draw, resize };
}
