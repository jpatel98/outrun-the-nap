// Runs the REAL pose library, wasm and models in Node: a software 2D canvas (enough for drawFigure) and a WebGL fake that
// remembers uploaded pixels and hands them back to readPixels, which is all that the CPU delegate asks of WebGL.
import vm from 'node:vm';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const CAM_DEPS = root + 'node_modules';
export const LIB = CAM_DEPS + '/@mediapipe/tasks-vision/';
export const MODELS = root + 'dist/pose/'; // the models that `npm run build` fetched

export async function bundleWorker(extra = {}) {
  const esbuild = await import('esbuild');
  return esbuild.build({
    entryPoints: [fileURLToPath(new URL('../js/cam/poseWorker.js', import.meta.url))], bundle: true, format: 'iife', write: false, metafile: true,
    // An alias, not only nodePaths: esbuild tries the folders above the file first, and a newer copy up there would win.
    alias: { '@mediapipe/tasks-vision': LIB + 'vision_bundle.mjs' },
    nodePaths: [CAM_DEPS], target: ['es2020', 'safari15'], logLevel: 'silent', ...extra,
  });
}

// ---- software canvas --------------------------------------------------------------------------------------------
export function rgbaCanvas(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
export class Raster2D {
  constructor(cv) { this.canvas = cv; this.fillStyle = '#000000'; this.ox = 0; this.oy = 0; this.k = 1; }
  get img() { const c = this.canvas; if (!c.data || c.data.length !== c.width * c.height * 4) c.data = new Uint8ClampedArray(c.width * c.height * 4); return c; }
  beginPath() { this.p = []; } moveTo(x, y) { this.p.push([x, y]); } lineTo(x, y) { this.p.push([x, y]); } closePath() {}
  ellipse(x, y, rx, ry) { for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; this.p.push([x + rx * Math.cos(a), y + ry * Math.sin(a)]); } }
  fillRect(x, y, w, h) { this.beginPath(); this.p.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]); this.fill(); }
  fill() {
    const { data, width: W, height: H } = this.img, [r, g, b] = hex(this.fillStyle), S = 4;
    const P = this.p.map(([x, y]) => [x * this.k + this.ox, y * this.k + this.oy]);
    let y0 = Infinity, y1 = -Infinity; for (const q of P) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    const cov = new Float32Array(W);
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
      cov.fill(0); let any = false;
      for (let s = 0; s < S; s++) {
        const sy = y + (s + 0.5) / S, xs = [];
        for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
          const a = P[i], c = P[j];
          if ((a[1] > sy) !== (c[1] > sy)) xs.push(a[0] + ((sy - a[1]) * (c[0] - a[0])) / (c[1] - a[1]));
        }
        xs.sort((m, n) => m - n);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const l = Math.max(0, xs[i]), e = Math.min(W, xs[i + 1]);
          for (let x = Math.floor(l); x < e; x++) { cov[x] += Math.max(0, Math.min(e, x + 1) - Math.max(l, x)) / S; any = true; }
        }
      }
      if (any) for (let x = 0; x < W; x++) if (cov[x] > 0) {
        const o = (y * W + x) * 4, k = Math.min(1, cov[x]);
        data[o] += (r - data[o]) * k; data[o + 1] += (g - data[o + 1]) * k; data[o + 2] += (b - data[o + 2]) * k; data[o + 3] = 255;
      }
    }
  }
}

// ---- WebGL that only moves pixels ---------------------------------------------------------------------------------
function fakeGL(canvas, o) {
  let tex = null, fb = null;
  const f = {
    canvas,
    createTexture: () => ({ w: 0, h: 0, data: null }), createFramebuffer: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}),
    createProgram: () => ({}), createShader: () => ({}), fenceSync: () => ({}), clientWaitSync: () => 0x911a,
    bindTexture: (t, x) => { tex = x; }, bindFramebuffer: (t, x) => { fb = x; },
    framebufferTexture2D: (t, a, tt, x) => { if (fb) fb.tex = x; }, checkFramebufferStatus: () => 0x8cd5,
    texImage2D: (...a) => { if (a.length === 6) { const s = a[5]; tex.w = s.width; tex.h = s.height; tex.data = s.data; } else { tex.w = a[3]; tex.h = a[4]; tex.data = a[8] || null; } },
    texStorage2D: (t, l, i, w, h) => { tex.w = w; tex.h = h; },
    readPixels: (x, y, w, h, fm, ty, out, off) => { const d = fb && fb.tex && fb.tex.data; if (d) out.set(d.subarray(0, w * h * 4), off || 0); },
    getParameter: (p) => (p === 0x1f01 ? o.renderer || 'Fake GPU' : { 0x1f02: 'WebGL 2.0 (fake)', 0x1f00: 'fake', 0x8b8c: 'WebGL GLSL ES 3.00', 0x0d33: 4096, 0x821b: 3, 0x821c: 0, 0x8872: 16, 0x8b4d: 32, 0x8cdf: 8 }[p] ?? 0),
    getContextAttributes: () => ({ alpha: true }), getSupportedExtensions: () => [], getExtension: () => null, getError: () => 0,
    getShaderParameter: () => true, getProgramParameter: () => true, getShaderInfoLog: () => '', getProgramInfoLog: () => '',
    getAttribLocation: () => 0, getUniformLocation: () => ({}), getUniformBlockIndex: () => 0, isContextLost: () => false,
  };
  const K = { TEXTURE_2D: 0xde1, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, FRAMEBUFFER: 0x8d40, RENDERER: 0x1f01 };
  const nop = () => {};
  return new Proxy(f, { get(t, k) {
    if (k in t || typeof k !== 'string') return t[k];
    if (/^[A-Z]/.test(k)) return K[k] ?? 0;
    return k.startsWith('current') ? undefined : nop;
  } });
}

// A worker-like global scope running the real bundle. opts: { gl:false, renderer, gpu:'throw'|'ok', ua }
export function realWorker(code, opts = {}) {
  const out = [], waits = [], loads = [], canvases = [];
  class WebGLRenderingContext {}
  class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; this.on = {}; canvases.push(this); }
    addEventListener(n, fn) { this.on[n] = fn; }
    getContext(t) {
      if (t.startsWith('webgl')) return opts.gl === false ? null : (this.gl ??= fakeGL(this, opts));
      return t === '2d' ? (this.c2 ??= new Raster2D(this)) : null;
    }
  }
  const sb = {
    console: { log() {}, info() {}, warn() {}, error() {} }, TextDecoder, TextEncoder, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    OffscreenCanvas, WebGLRenderingContext, WebGL2RenderingContext: class {}, URL, crypto, close() {},
    // Chrome on iPhone: the user agent for which the library, left alone, calls document.createElement in a worker
    navigator: { userAgent: opts.ua || 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1', platform: 'iPhone', hardwareConcurrency: 4 },
    ImageData: class { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } },
    fetch: (u) => { loads.push('FETCH ' + u); return Promise.reject(new Error('no network in this test')); },
  };
  sb.self = sb; sb.location = { href: 'https://game.test/js/pose-worker.js' };
  sb.postMessage = (m) => { out.push(m); for (const w of waits.splice(0)) w(); };
  const ctx = vm.createContext(sb, { codeGeneration: { strings: false, wasm: true } });      // eval and new Function throw: the CSP, in Node
  sb.importScripts = (u) => { loads.push(u); vm.runInContext(fs.readFileSync(LIB + 'wasm/' + u.split('/').pop(), 'utf8'), ctx); };
  vm.runInContext(code, ctx);
  return {
    out, loads, canvases, sb,
    send: (m) => sb.onmessage({ data: m }),
    async until(type, from = 0, ms = 60000) {
      const end = Date.now() + ms;
      for (;;) {
        const m = out.slice(from).find((x) => type.split('|').includes(x.type));
        if (m) return m;
        if (Date.now() > end) throw new Error('no ' + type);
        await new Promise((r) => { waits.push(r); setTimeout(r, 1000); });
      }
    },
  };
}
export function toArrayBuffer(sb, file) {
  const b = fs.readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
