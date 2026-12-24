// Draws the overlay into SVG files (Node has no canvas) so that it can be looked at, and checks that odd input does no harm.
// node tests/cam.look.mjs [outdir]    then e.g. soffice --headless --convert-to png /tmp/cam-look/*.svg
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createOverlay } from '../js/cam/overlay.js';

class SvgCtx {
  constructor(cv) { this.canvas = cv; this.out = []; this.defs = []; this.st = []; this.m = [1, 0, 0, 1, 0, 0]; Object.assign(this, { globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', dash: [], lineDashOffset: 0 }); this.d = ''; }
  n(v) { if (!Number.isFinite(v)) throw new Error('not a number in a canvas call'); return +v.toFixed(2); }
  setTransform(...m) { this.m = m; } save() { this.st.push({ m: [...this.m], globalAlpha: this.globalAlpha, fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, lineCap: this.lineCap, dash: this.dash }); } restore() { assert.ok(this.st.length); Object.assign(this, this.st.pop()); }
  translate(x, y) { const m = this.m; m[4] += m[0] * x; m[5] += m[3] * y; } scale(x, y) { this.m[0] *= x; this.m[3] *= y; }
  setLineDash(d) { this.dash = d; }
  beginPath() { this.d = ''; } moveTo(x, y) { this.d += `M${this.n(x)} ${this.n(y)}`; } lineTo(x, y) { this.d += `L${this.n(x)} ${this.n(y)}`; } quadraticCurveTo(a, b, x, y) { this.d += `Q${this.n(a)} ${this.n(b)} ${this.n(x)} ${this.n(y)}`; } closePath() { this.d += 'Z'; }
  arc(x, y, r, a, b) { if (r < 0) throw new Error('negative radius'); let s = b - a; while (s < 0) s += Math.PI * 2; if (s > Math.PI * 2 - 1e-3) { this.d += `M${this.n(x + r)} ${this.n(y)}A${this.n(r)} ${this.n(r)} 0 1 1 ${this.n(x - r)} ${this.n(y)}A${this.n(r)} ${this.n(r)} 0 1 1 ${this.n(x + r)} ${this.n(y)}`; return; } this.d += `${this.d ? 'L' : 'M'}${this.n(x + r * Math.cos(a))} ${this.n(y + r * Math.sin(a))}A${this.n(r)} ${this.n(r)} 0 ${s > Math.PI ? 1 : 0} 1 ${this.n(x + r * Math.cos(b))} ${this.n(y + r * Math.sin(b))}`; }
  ellipse(x, y, a, b) { this.d += `M${this.n(x + a)} ${this.n(y)}A${this.n(a)} ${this.n(b)} 0 1 1 ${this.n(x - a)} ${this.n(y)}A${this.n(a)} ${this.n(b)} 0 1 1 ${this.n(x + a)} ${this.n(y)}`; }
  paint(s) { if (typeof s === 'string') return s; const id = 'g' + this.defs.length; this.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${s.a[0]}" y1="${s.a[1]}" x2="${s.a[2]}" y2="${s.a[3]}">${s.s.map(([o, c]) => { const q = c.match(/rgba\((\d+,\d+,\d+),([\d.]+)\)/); return `<stop offset="${o}" stop-color="rgb(${q[1]})" stop-opacity="${q[2]}"/>`; }).join('')}</linearGradient>`); return `url(#${id})`; }
  tr() { return `transform="matrix(${this.m.join(' ')})"`; }
  fill() { assert.ok(this.globalAlpha >= -1e-9 && this.globalAlpha <= 1.0001, 'alpha ' + this.globalAlpha); this.out.push(`<path d="${this.d}" fill="${this.paint(this.fillStyle)}" fill-opacity="${this.globalAlpha.toFixed(3)}" ${this.tr()}/>`); }
  stroke() { assert.ok(this.globalAlpha >= -1e-9 && this.globalAlpha <= 1.0001, 'alpha ' + this.globalAlpha); this.out.push(`<path d="${this.d}" fill="none" stroke="${this.strokeStyle}" stroke-opacity="${this.globalAlpha.toFixed(3)}" stroke-width="${this.n(this.lineWidth)}" stroke-linecap="${this.lineCap}" stroke-linejoin="${this.lineJoin}" ${this.dash.length ? `stroke-dasharray="${this.dash.join(' ')}" stroke-dashoffset="${this.lineDashOffset}"` : ''} ${this.tr()}/>`); }
  fillRect(x, y, w, h) { const d = this.d; this.d = `M${x} ${y}h${w}v${h}h${-w}Z`; this.fill(); this.d = d; }
  drawImage(im, x, y, w, h) { if (im.room) this.out.push(`<g ${this.tr()}><g transform="translate(${x} ${y}) scale(${w / 640} ${h / 480})">${im.room}</g></g>`); }
  createLinearGradient(...a) { const g = { a, s: [], addColorStop(o, c) { g.s.push([o, c]); } }; return g; }
  svg() { return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.canvas.width}" height="${this.canvas.height}"><defs>${this.defs.join('')}</defs>${this.out.join('\n')}</svg>`; }
}

// a pretend room, lit from the left, with something red on the camera's left: it must come out on the right when mirrored
const room = '<rect width="640" height="480" fill="#c9bfae"/><rect y="390" width="640" height="90" fill="#8c6f55"/><rect x="40" y="60" width="110" height="130" fill="#dfeaf2"/><rect x="60" y="300" width="60" height="100" fill="#b0483a"/><rect x="470" y="190" width="130" height="210" fill="#6d5a48"/>';
let T = 1000;
const env = { devicePixelRatio: 2, performance: { now: () => T }, document: { createElement: () => { const k = { getContext: () => ({ drawImage() {} }) }; return k; } } };
const canvasOf = (w, h) => { const cv = { clientWidth: w, clientHeight: h, width: 0, height: 0 }; cv.ctx = new SvgCtx(cv); cv.getContext = () => cv.ctx; return cv; };

// landmarks from metres: x right in the picture, y up from the floor; the feet at y = floor
function person({ hip = 0.92, knee = [0.02, 0.5], arms = 'down', lift = 0, turn = 1, k = 0.42, cx = 0.5, floor = 0.93 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: 0.5, z: 0, visibility: 0.95 }));
  const at = (i, x, y) => { lm[i].x = cx + (x * k * 0.75 * turn); lm[i].y = floor - (y + lift) * k; };
  const sh = hip + 0.52;
  at(0, 0, sh + 0.2);
  for (const s of [1, -1]) {
    const o = s === 1 ? 0 : 1;
    at(7 + o, s * 0.075, sh + 0.22); at(11 + o, s * 0.19, sh); at(23 + o, s * 0.1, hip);
    at(25 + o, s * (0.11 + knee[0]), knee[1]); at(27 + o, s * 0.12, 0.09); at(31 + o, s * 0.17, 0.02);
    const a = { down: [0.25, -0.27, 0.27, -0.5], run: s === 1 ? [0.27, -0.24, 0.3, 0.02] : [0.25, -0.26, 0.2, -0.45], up: [0.27, 0.24, 0.17, 0.5], front: [0.27, -0.2, 0.2, -0.05] }[arms];
    at(13 + o, s * a[0], sh + a[1]); at(15 + o, s * a[2], sh + a[3]);
  }
  return lm;
}
const video = { videoWidth: 640, videoHeight: 480, room };
const out = process.argv[2] || '/tmp/cam-look';
fs.mkdirSync(out, { recursive: true });
function shot(name, w, h, lm, o, frames = 40) {
  const cv = canvasOf(w, h), ov = createOverlay(cv, env);
  for (let i = 0; i < frames; i++) { T += 16; cv.ctx.out = []; cv.ctx.defs = []; ov.draw(video, typeof lm === 'function' ? lm(i) : lm, { mirrored: true, ...o }); assert.equal(cv.ctx.st.length, 0, 'save without restore'); }
  fs.writeFileSync(`${out}/${name}.svg`, cv.ctx.svg());
  return cv;
}
const squat = person({ hip: 0.58, knee: [0.14, 0.46], arms: 'front' }), jump = person({ lift: 0.24, arms: 'run' }), stand = person();
shot('big-wait', 480, 360, null, { big: true });
shot('big-ok', 480, 360, person({ arms: 'up' }), { big: true, ok: true, handsUp: 0.62 });
shot('big-feet', 480, 360, person({ k: 0.52, floor: 1.1 }).map((p) => ({ ...p, visibility: p.y > 0.97 ? 0.1 : 0.95 })), { big: true, ok: false, problem: 'feet' });
shot('big-portrait', 300, 480, stand, { big: true, ok: true });
shot('pip-run', 200, 150, person({ arms: 'run' }), { ok: true });
shot('pip-jump', 200, 150, jump, { ok: true, airborne: true });
shot('pip-squat', 200, 150, squat, { ok: true, crouch: 1 });
shot('fading', 200, 150, (i) => (i < 30 ? stand : null), { ok: false, problem: 'lost' }, 40);

// mirrored: the person's left shoulder (11, on the camera's right) is drawn on the left
{ const cv = canvasOf(200, 150), ov = createOverlay(cv, env), lm = person({ cx: 0.8 }); for (let i = 0; i < 30; i++) { T += 16; cv.ctx.out = []; ov.draw(video, lm, { mirrored: true }); } const xs = [...cv.ctx.out.join('').matchAll(/d="M([\d.]+) ([\d.]+)A/g)].map((m) => +m[1]); assert.ok(xs.length > 10 && xs.every((x) => x < 100), 'mirrored'); }
// nothing odd may throw
{ const cv = canvasOf(200, 150), ov = createOverlay(cv, env);
  for (const [v, lm, o] of [[null, null, {}], [{ videoWidth: 0, videoHeight: 0 }, null, {}], [video, person().map((p) => ({ ...p, x: 0.5, y: 0.5 })), {}], [video, person().map((p) => ({ x: p.x, y: p.y, z: 0 })), { problem: 'too_close' }], [video, person().map((p) => ({ ...p, visibility: 0 })), { big: true }], [video, [], { handsUp: 2 }]]) for (let i = 0; i < 5; i++) { T += 16; ov.draw(v, lm, o); }
  cv.clientWidth = 0; cv.clientHeight = 0; ov.resize(); ov.draw(video, stand, {}); }
console.log('cam.look: ok, pictures in ' + out);
