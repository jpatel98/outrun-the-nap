// The pose model and its engine, fetched from our own site with real progress.

// Byte sizes of the files we ship (0.10.21). Used when the server compresses, because Content-Length is then the packed size.
export const SIZES = {
  'vision_wasm_internal.wasm': 9574032,
  'vision_wasm_nosimd_internal.wasm': 9448638,
  'pose_landmarker_lite.task': 5777746,
  'pose_landmarker_full.task': 9398198,
};

// A tiny module that uses one SIMD instruction, the same probe that the library makes. iOS before 16.4 says no.
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
export function hasSimd(env = globalThis) {
  try { return env.WebAssembly.validate(SIMD); } catch { return false; }
}

export function assetUrls(base, model, simd) {
  const stem = simd ? 'vision_wasm_internal' : 'vision_wasm_nosimd_internal';
  return {
    glue: `${base}pose/wasm/${stem}.js`,
    wasm: `${base}pose/wasm/${stem}.wasm`,
    model: `${base}pose/pose_landmarker_${model === 'full' ? 'full' : 'lite'}.task`,
  };
}

// Resolves to an ArrayBuffer. onProgress(bytesSoFar, bytesTotal).
export async function fetchBytes(url, { env = globalThis, onProgress = () => {}, minBytes = 1e5, tries = 3, signal } = {}) {
  let last;
  for (let n = 0; n < tries; n++) {
    if (n) await new Promise((r) => env.setTimeout(r, 600 * n));
    if (signal && signal.aborted) break;
    try { return await once(url, env, onProgress, minBytes, signal); } catch (e) { last = e; if (e && e.final) break; }
  }
  throw last || new Error('cancelled');
}

async function once(url, env, onProgress, minBytes, signal) {
  const res = await env.fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) throw Object.assign(new Error(`${url}: HTTP ${res.status}`), { final: res.status === 404 });
  // a single-page fallback answers "200, here is index.html" for a missing file
  if (/text\/html/i.test(res.headers.get('content-type') || '')) throw Object.assign(new Error(`${url}: got a web page`), { final: true });
  const known = SIZES[url.split('/').pop().split('?')[0]] || 0;
  const packed = res.headers.get('content-encoding');
  const total = known || (!packed && +res.headers.get('content-length')) || 0;
  let out;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    let buf = new Uint8Array(total || 1 << 20), n = 0;
    onProgress(0, total);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > buf.length) {
        const bigger = new Uint8Array(Math.max(buf.length * 2, n + value.length));
        bigger.set(buf.subarray(0, n)); buf = bigger;
      }
      buf.set(value, n); n += value.length;
      onProgress(n, Math.max(total, n));
    }
    out = n === buf.length ? buf.buffer : buf.slice(0, n).buffer;
  } else out = await res.arrayBuffer();
  if (out.byteLength < minBytes) throw new Error(`${url}: only ${out.byteLength} bytes`);
  onProgress(out.byteLength, out.byteLength);
  return out;
}
