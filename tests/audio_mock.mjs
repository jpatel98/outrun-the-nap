// A strict fake AudioContext (throws on what real browsers reject or what would click / be NaN) plus a small offline renderer of the
// recorded graph, so levels, pitch and timing can be measured in Node. Covers just the nodes js/audio.js uses.
const num = (v, m) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`bad number ${m}: ${v}`); return v; };
class Param {
  constructor(ctx, v, name) { this.ctx = ctx; this._v = v; this.name = name; this.ev = []; this.mods = []; }
  set value(v) { this._v = num(v, this.name); this.ev = [{ k: 0, v, t: 0 }]; } get value() { return this._v; }
  add(e) { num(e.v, this.name); num(e.t, this.name + ' time'); if (e.t < 0) throw new Error('negative time'); if (e.t < this.ctx.currentTime - 0.05) throw new Error(`${this.name}: event ${(this.ctx.currentTime - e.t).toFixed(3)} s in the past`); let i = this.ev.length; while (i > 0 && this.ev[i - 1].t > e.t) i--; this.ev.splice(i, 0, e); return this; }
  setValueAtTime(v, t) { return this.add({ k: 0, v, t }); } linearRampToValueAtTime(v, t) { return this.add({ k: 1, v, t }); }
  exponentialRampToValueAtTime(v, t) { if (!(v > 0)) throw new Error(`${this.name}: exponential ramp to ${v}`); if (!this.ev.length && !(this._v > 0)) throw new Error('exponential ramp from 0'); return this.add({ k: 2, v, t }); }
  setTargetAtTime(v, t, tau) { if (!(tau > 0)) throw new Error('tau ' + tau); return this.add({ k: 3, v, t, tau }); }
  cancelScheduledValues(t) { num(t, 'cancel'); this.ev = this.ev.filter((e) => e.t < t); return this; }
  // sequential evaluator: call with growing t
  reset() { this.i = 0; this.cur = this._v0 ?? this._v; this.base = this.cur; this.bt = 0; this.tg = null; }
  at(t) {
    while (this.i < this.ev.length && this.ev[this.i].t <= t) { const e = this.ev[this.i++]; if (e.k === 3) { this.base = this.val(e.t); this.tg = e; } else { this.base = e.v; this.tg = null; } this.bt = e.t; }
    return this.val(t);
  }
  val(t) { if (this.tg) return this.tg.v + (this.base - this.tg.v) * Math.exp(-(t - this.tg.t) / this.tg.tau); const n = this.ev[this.i]; if (n && (n.k === 1 || n.k === 2)) { const u = Math.min(1, Math.max(0, (t - this.bt) / Math.max(1e-6, n.t - this.bt))); return n.k === 1 ? this.base + (n.v - this.base) * u : this.base * Math.pow(n.v / this.base, u); } return this.base; }
}
class Node_ {
  constructor(ctx, type) { this.ctx = ctx; this.ntype = type; this.ins = []; this.outs = new Set(); this.born = ctx.currentTime; ctx.nodes.push(this); ctx.liveNodes.add(this); }
  connect(d) { if (!d) throw new Error('connect(undefined)'); (d instanceof Param ? d.mods : d.ins).push(this); this.outs.add(d); return d; }
  disconnect() { this.outs.clear(); this.ctx.liveNodes.delete(this); this.gone = true; }
  start(t = 0) { if (this.t0 !== undefined) throw new Error('start twice'); num(t, 'start'); this.t0 = Math.max(t, this.ctx.currentTime); this.ctx.sources.add(this); }
  stop(t = 0) { num(t, 'stop'); if (this.t0 === undefined) throw new Error('stop before start'); if (t <= this.t0) throw new Error('stop <= start'); this.t1 = t; }
}
export class MockContext {
  constructor() { this.sampleRate = MockContext.rate; this.currentTime = 0; this.state = 'suspended'; this.nodes = []; this.liveNodes = new Set(); this.sources = new Set(); this.destination = new Node_(this, 'dest'); this.peakSources = 0; MockContext.last = this; }
  resume() { this.state = 'running'; return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); }
  mk(t, ps) { const n = new Node_(this, t); for (const [k, v] of Object.entries(ps)) n[k] = new Param(this, v, `${t}.${k}`); return n; }
  createGain() { return this.mk('gain', { gain: 1 }); } createOscillator() { const n = this.mk('osc', { frequency: 440, detune: 0 }); n.type = 'sine'; return n; }
  createBiquadFilter() { const n = this.mk('biquad', { frequency: 350, Q: 1, gain: 0, detune: 0 }); n.type = 'lowpass'; return n; } createDelay() { return this.mk('delay', { delayTime: 0 }); }
  createDynamicsCompressor() { return this.mk('comp', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }); } createWaveShaper() { return this.mk('shaper', {}); }
  createBufferSource() { return this.mk('buf', { playbackRate: 1 }); } createBuffer(c, n, r) { const d = new Float32Array(n); return { length: n, sampleRate: r, duration: n / r, getChannelData: () => d }; }
  advance(dt) { if (this.state !== 'running') return; this.currentTime += dt; let n = 0; for (const s of this.sources) { if (s.t1 !== undefined && s.t1 <= this.currentTime) { this.sources.delete(s); s.onended?.(); } else if (s.t0 <= this.currentTime) n++; } this.peakSources = Math.max(this.peakSources, n); }
}
MockContext.rate = 22050;

// Renders everything recorded in ctx from 0 to `dur` seconds. taps: nodes whose summed output is also returned.
export function render(ctx, dur, taps = []) {
  const sr = ctx.sampleRate, N = Math.ceil(dur * sr), B = 64, dest = ctx.destination, out = new Float32Array(N), tapOut = taps.map(() => new Float32Array(N)), CTRL = 16;
  // life span of each node: sources by start/stop, others from their inputs; permanent buses contain a delay loop, so treat those as always on
  const span = new Map(), life = (n, seen = new Set()) => { if (span.has(n)) return span.get(n); if (seen.has(n)) return [Infinity, -Infinity]; seen.add(n); let r; if (n.t0 !== undefined) r = [n.t0, n.t1 ?? Infinity]; else { r = [Infinity, -Infinity]; for (const i of n.ins) { const q = life(i, seen); r[0] = Math.min(r[0], q[0]); r[1] = Math.max(r[1], q[1]); } if (n.ntype === 'delay' || n.ins.some((i) => i.ntype === 'delay')) r[1] = Infinity; } seen.delete(n); r[1] += 0.02; span.set(n, r); return r; };
  for (const n of ctx.nodes) { for (const p of Object.values(n)) if (p instanceof Param) p.reset(); n.buf = null; n.stamp = -1; n.z = [0, 0, 0, 0]; n.ph = 0; if (n.ntype === 'delay') { n.line = new Float32Array(sr); n.w = 0; } }
  const zero = new Float32Array(B); let blk = 0;
  function pull(n) {
    if (n.stamp === blk) return n.buf ?? zero; n.stamp = blk; const t = blk * B / sr, L = life(n);
    if (n.ntype !== 'delay' && (t + B / sr < L[0] || t > L[1])) { n.buf = null; return zero; }
    const o = n.own ?? (n.own = new Float32Array(B)); let input = zero;
    if (n.ntype === 'delay') { const d = Math.round(n.delayTime.at(t) * sr), r = new Float32Array(B); for (let i = 0; i < B; i++) r[i] = n.line[(n.w + i - d + sr * 2) % sr]; n.buf = r; const s = sum(n.ins); for (let i = 0; i < B; i++) n.line[(n.w + i) % sr] = s[i]; n.w = (n.w + B) % sr; return r; }
    if (n.ins.length) input = sum(n.ins);
    const mod = (p) => (p.mods.length ? sum(p.mods) : null);
    if (n.ntype === 'osc') { const m = mod(n.detune); let f = 0; for (let i = 0; i < B; i++) { const T = t + i / sr; if (i % CTRL === 0) f = n.frequency.at(T) * Math.pow(2, (n.detune.at(T) + (m ? m[i] : 0)) / 1200); if (T < n.t0 || T >= (n.t1 ?? Infinity)) { o[i] = 0; continue; } n.ph += f / sr; n.ph -= Math.floor(n.ph); const p = n.ph; o[i] = n.type === 'sine' ? Math.sin(p * 6.283185) : n.type === 'triangle' ? (p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4) : n.type === 'square' ? (p < 0.5 ? 1 : -1) : (p < 0.5 ? 2 * p : 2 * p - 2); } }
    else if (n.ntype === 'buf') { const d = n.buffer.getChannelData(0); for (let i = 0; i < B; i++) { const T = t + i / sr; o[i] = T < n.t0 || T >= (n.t1 ?? Infinity) ? 0 : n.loop ? d[Math.floor((T - n.t0) * sr) % d.length] : d[Math.floor((T - n.t0) * sr)] ?? 0; } }
    else if (n.ntype === 'gain') { const m = mod(n.gain); let a = n.gain.at(t); const b = n.gain.at(t + B / 2 / sr), c = n.gain.at(t + (B - 1) / sr); for (let i = 0; i < B; i++) { const h = B / 2; const g = i < h ? a + (b - a) * i / h : b + (c - b) * (i - h) / h; o[i] = input[i] * (g + (m ? m[i] : 0)); } }
    else if (n.ntype === 'biquad') { const f = Math.min(sr * 0.49, Math.max(10, n.frequency.at(t))), q = n.Q.at(t), w = 2 * Math.PI * f / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * (n.type === 'bandpass' ? Math.max(q, 1e-4) : Math.pow(10, q / 20))); let b0, b1, b2; if (n.type === 'lowpass') { b1 = 1 - c; b0 = b2 = b1 / 2; } else if (n.type === 'highpass') { b1 = -(1 + c); b0 = b2 = -b1 / 2; } else { b0 = al; b1 = 0; b2 = -al; } const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al, z = n.z; for (let i = 0; i < B; i++) { const x = input[i], y = (b0 * x + b1 * z[0] + b2 * z[1] - a1 * z[2] - a2 * z[3]) / a0; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; o[i] = y; } }
    else if (n.ntype === 'comp') { const T = n.threshold._v, K = n.knee._v, R = n.ratio._v, red = (x) => (x < T ? 0 : x < T + K ? -(1 - 1 / R) * (x - T) ** 2 / (2 * K) : -(1 - 1 / R) * (x - T - K / 2)), mk = Math.pow(10, -red(0) * 0.6 / 20), ka = Math.exp(-1 / (n.attack._v * sr)), kr = Math.exp(-1 / (n.release._v * sr)); for (let i = 0; i < B; i++) { const l = 20 * Math.log10(Math.abs(input[i]) + 1e-6), g = red(l); n.ph = g < n.ph ? g + (n.ph - g) * ka : g + (n.ph - g) * kr; o[i] = input[i] * Math.pow(10, n.ph / 20) * mk; } }
    else if (n.ntype === 'shaper') { const c = n.curve; for (let i = 0; i < B; i++) { const x = Math.min(1, Math.max(-1, input[i])), p = (x + 1) / 2 * (c.length - 1), k = Math.min(c.length - 2, p | 0); o[i] = c[k] + (c[k + 1] - c[k]) * (p - k); } }
    else o.set(input);
    n.buf = o; return o;
  }
  function sum(list) { const r = new Float32Array(B); for (const n of list) { const b = pull(n); if (b !== zero) for (let i = 0; i < B; i++) r[i] += b[i]; } return r; }
  for (blk = 0; blk * B < N; blk++) { dest.stamp = -1; const b = sum(dest.ins), e = Math.min(B, N - blk * B); for (let i = 0; i < e; i++) out[blk * B + i] = b[i]; taps.forEach((n, k) => { const q = pull(n); for (let i = 0; i < e; i++) tapOut[k][blk * B + i] = q[i]; }); if (blk % 400 === 0) prune(blk * B / sr); }
  // drop finished voices from the bus input lists so long renders stay linear
  function prune(t) { for (const n of ctx.nodes) if (n.ins.length > 24) n.ins = n.ins.filter((i) => life(i)[1] > t); }
  return { out, taps: tapOut, sr };
}
export function wav(path, x, sr, fs) { const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40); for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2); fs.writeFileSync(path, b); }
