// softshot + the real particle shapes. Compiles SPRITE_GLSL (the shader's own text) with g++ into a sprite table and draws fx-points and
// fx-quads through it, blending in sRGB like the canvas does. Also serves as a type check of the GLSL. Needs g++; hasGpp says so.
//   import { shotFx } from '../tests/fx_shot.mjs';  shotFx(scene, camera, '/tmp/a.png', { w, h, ss })
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SPRITE_GLSL, SH_COUNT } from '../js/gfx/fx_shader.js';
const W = 64, FL = 9, SD = 4;
const SHIM = `#include <cmath>
#include <cstdio>
#include <algorithm>
struct vec2{float x,y;vec2(float a,float b):x(a),y(b){} };
struct vec3{float x,y,z;vec3(float a,float b,float c):x(a),y(b),z(c){} };
static vec2 operator-(vec2 a,vec2 b){return vec2(a.x-b.x,a.y-b.y);} static vec2 operator*(vec2 a,float k){return vec2(a.x*k,a.y*k);}
static float dot(vec2 a,vec2 b){return a.x*b.x+a.y*b.y;} static float length(vec2 a){return std::sqrt(dot(a,a));}
static float clamp(float v,float a,float b){return std::min(std::max(v,a),b);} static float mix(float a,float b,float t){return a+(b-a)*t;}
static float smoothstep(float a,float b,float v){float t=clamp((v-a)/(b-a),0.0,1.0);return t*t*(3.0-2.0*t);} static float step(float e,float v){return v<e?0.0:1.0;}
static float mod(float a,float b){return a-b*std::floor(a/b);} static float max(float a,float b){return a>b?a:b;} static float min(float a,float b){return a<b?a:b;}
static float atan(float y,float x){return std::atan2(y,x);} static float sin(float a){return std::sin(a);} static float cos(float a){return std::cos(a);} static float pow(float a,float b){return std::pow(a,b);} static float sqrt(float a){return std::sqrt(a);} static float abs(float a){return std::fabs(a);}
namespace glsl {
`;
export function buildSprites() {
  mkdirSync('/tmp/fx', { recursive: true });
  writeFileSync('/tmp/fx/sprite.cpp', SHIM + SPRITE_GLSL + `}
int main(){FILE*f=fopen("/tmp/fx/sprite.bin","wb");for(int s=0;s<${SH_COUNT};s++)for(int d=0;d<${SD};d++)for(int k=0;k<${FL};k++)for(int y=0;y<${W};y++)for(int x=0;x<${W};x++){
vec2 p((x+0.5)/${W / 2}.0-1.0,(y+0.5)/${W / 2}.0-1.0);vec3 v=glsl::sprite(p,(float)s,-1.0+2.0*k/${FL - 1}.0,(d+0.5)/${SD}.0,0.05);float o[3]={v.x,v.y,v.z};fwrite(o,4,3,f);}fclose(f);}`);
  execFileSync('g++', ['-O2', '-fsingle-precision-constant', '-Wall', '-Wno-unused-function', '-o', '/tmp/fx/sprite', '/tmp/fx/sprite.cpp'], { stdio: 'pipe' });
  execFileSync('/tmp/fx/sprite'); const b = readFileSync('/tmp/fx/sprite.bin'); return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
}
export let hasGpp = true; let tab = null;
try { tab = buildSprites(); } catch (e) { hasGpp = false; if (!/ENOENT/.test(String(e.code))) { console.error(String(e.stderr || e)); throw e; } }
const enc = (c) => (c <= 0 ? 0 : c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055), dec = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const sp = [0, 0, 0];
export function sample(sh, fl, sd, u, v) { // u,v in -1..1
  const i = ((((sh | 0) * SD + Math.min(SD - 1, (sd * SD) | 0)) * FL + Math.round((fl + 1) * (FL - 1) / 2)) * W + Math.min(W - 1, Math.max(0, ((v + 1) * W / 2) | 0))) * W + Math.min(W - 1, Math.max(0, ((u + 1) * W / 2) | 0));
  sp[0] = tab[i * 3]; sp[1] = tab[i * 3 + 1]; sp[2] = tab[i * 3 + 2]; return sp;
}
function blend(col, px, r, g, b, a, add, tint) {
  const w = Math.min(1, sp[1]), k = sp[0], q = a * sp[2]; if (q < 0.004) return; const c = [r, g, b], t = [tint.r, tint.g, tint.b];
  for (let j = 0; j < 3; j++) { const s = (c[j] * k + (1 - c[j] * k) * w) * (t[j] + (1 - t[j]) * add); col[px + j] = dec(Math.min(1, enc(s) * q + enc(col[px + j]) * (1 - q * (1 - add)))); }
}
globalThis.__fxDraw = (o, c) => {
  const { col, dep, W, H, view, proj, P } = c, tint = o.material.uniforms.uTint.value, a = o.geometry.attributes;
  if (o.isPoints) {
    const n = Math.min(o.geometry.drawRange.count, a.position.count), pa = a.position.array, ca = a.color.array, da = a.aData.array;
    for (let i = 0; i < n; i++) {
      const sz = a.size.array[i]; let al = ca[i * 4 + 3]; if (sz <= 0 || al < 0.003) continue; P.set(pa[i * 3], pa[i * 3 + 1], pa[i * 3 + 2]).applyMatrix4(view); const d = -P.z; if (d < 0.3) continue;
      const X = (proj.elements[0] * P.x / d * 0.5 + 0.5) * W, Y = (0.5 - proj.elements[5] * P.y / d * 0.5) * H, R = Math.max(0.9, sz * proj.elements[5] * H * 0.25 / d), n1 = Math.min(1, Math.max(0, (d - 0.4) / 1.1)); al *= n1 * n1 * (3 - 2 * n1);
      const cs = Math.cos(da[i * 4 + 1]), sn = Math.sin(da[i * 4 + 1]);
      for (let y = Math.max(0, Math.ceil(Y - R)); y <= Math.min(H - 1, Y + R); y++) for (let x = Math.max(0, Math.ceil(X - R)); x <= Math.min(W - 1, X + R); x++) {
        if (d >= dep[y * W + x]) continue; const ox = (x - X) / R, oy = (Y - y) / R, u = cs * ox + sn * oy, v = cs * oy - sn * ox; if (Math.abs(u) > 1 || Math.abs(v) > 1) continue;
        sample(da[i * 4], da[i * 4 + 2], a.aSeed.array[i], u, v); blend(col, (y * W + x) * 3, ca[i * 4], ca[i * 4 + 1], ca[i * 4 + 2], al, da[i * 4 + 3], tint);
      }
    }
    return;
  }
  const pa = a.position.array, ca = a.color.array, da = a.aData.array, V = [0, 1, 2, 3].map(() => ({}));
  for (let q = 0; q < pa.length / 12; q++) {
    const al = ca[q * 16 + 3]; if (al < 0.003) continue; let ok = true;
    for (let j = 0; j < 4; j++) { P.set(pa[q * 12 + j * 3], pa[q * 12 + j * 3 + 1], pa[q * 12 + j * 3 + 2]).applyMatrix4(view); const d = -P.z; if (d < 0.2) ok = false; V[j] = { X: (proj.elements[0] * P.x / d * 0.5 + 0.5) * W, Y: (0.5 - proj.elements[5] * P.y / d * 0.5) * H, w: 1 / d, u: j === 1 || j === 2 ? 1 : -1, v: j > 1 ? 1 : -1 }; }
    if (!ok) continue;
    for (const [A, B, C] of [[V[0], V[1], V[2]], [V[0], V[2], V[3]]]) {
      const ar = (B.X - A.X) * (C.Y - A.Y) - (B.Y - A.Y) * (C.X - A.X); if (Math.abs(ar) < 1e-6) continue;
      for (let y = Math.max(0, Math.ceil(Math.min(A.Y, B.Y, C.Y))); y <= Math.min(H - 1, Math.max(A.Y, B.Y, C.Y)); y++) for (let x = Math.max(0, Math.ceil(Math.min(A.X, B.X, C.X))); x <= Math.min(W - 1, Math.max(A.X, B.X, C.X)); x++) {
        const a0 = ((B.X - x) * (C.Y - y) - (B.Y - y) * (C.X - x)) / ar, a1 = ((C.X - x) * (A.Y - y) - (C.Y - y) * (A.X - x)) / ar, a2 = 1 - a0 - a1; if (a0 < 0 || a1 < 0 || a2 < 0) continue;
        const iw = a0 * A.w + a1 * B.w + a2 * C.w; if (1 / iw > dep[y * W + x] * 1.02) continue; const u = (a0 * A.w * A.u + a1 * B.w * B.u + a2 * C.w * C.u) / iw, v = (a0 * A.w * A.v + a1 * B.w * B.v + a2 * C.w * C.v) / iw;
        sample(da[q * 16], 1, da[q * 16 + 3], u, v); blend(col, (y * W + x) * 3, ca[q * 16], ca[q * 16 + 1], ca[q * 16 + 2], al, da[q * 16 + 2], tint);
      }
    }
  }
};
// softshot itself, with one line added at the top of its draw loop
let src = readFileSync(new URL('../tools/softshot.mjs', import.meta.url), 'utf8');
const mark = 'for (const { o } of items) {'; if (!src.includes(mark)) throw new Error('softshot changed: patch point not found');
src = src.replace(mark, mark + " if (o.name === 'fx-points' || o.name === 'fx-quads') { globalThis.__fxDraw(o, { col, dep, W, H, view, proj, P }); continue; }").replace("from 'three'", `from '${import.meta.resolve('three')}'`);
mkdirSync('/tmp/fx', { recursive: true }); const tmp = `/tmp/fx/softshot_${process.pid}.mjs`; writeFileSync(tmp, src);
export const { shot: shotFx, png } = await import(tmp); rmSync(tmp, { force: true });
