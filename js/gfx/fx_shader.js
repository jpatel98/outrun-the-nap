// Particle sprites: every shape is a small signed-distance drawing, no textures.
// SPRITE_GLSL is written in the subset that is valid GLSL ES 3.00 *and* (with a vec shim) C++, so tests/fx.look.mjs can compile the
// very same text with g++ and look at it. Rules: float literals always have a dot, no swizzles, no in/out parameters.
export const SH = { PUFF: 0, GLOW: 1, DROP: 2, GLINT: 3, STAR: 4, PETAL: 5, FEATHER: 6, LEAF: 7, PAPER: 8, RING: 9, ZED: 10, CRUMB: 11, LINT: 12, STREAK: 13, ARC: 14, RIPPLE: 15 };
export const SH_COUNT = 16;

// sprite(p, shape, flip, seed, aa) -> (shade multiplier, amount of white, coverage).  p in -1..1, +x = heading, +y = up
export const SPRITE_GLSL = /* glsl */`
float cap2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
float inside(float d, float aa) { return 1.0 - smoothstep(-aa, aa, d); }
vec3 sprite(vec2 p, float sh, float fl, float sd, float aa) {
  float k = 1.0;
  float w = 0.0;
  float a = 0.0;
  float r = length(p);
  if (sh < 0.5) {                                  // dust puff: lumpy, lit from above
    float an = atan(p.y, p.x + 0.0001);
    float q = r + r * r * (0.09 * sin(an * 3.0 + sd * 6.2832) + 0.07 * sin(an * 5.0 - sd * 11.0));
    a = 1.0 - smoothstep(fl < 0.5 ? 0.0 : 0.30, 0.94, q);
    if (fl < 0.5) a = a * a * 1.25;                // soft version for mist and steam
    k = 0.90 + 0.12 * p.y;
    w = 0.30 * smoothstep(-0.2, 0.8, p.y + 0.25 * sin(p.x * 5.0 + sd * 9.0)) * a;
  } else if (sh < 1.5) {                           // glow
    float g = max(0.0, 1.0 - r);
    a = g * g * (1.0 + 0.8 * g);
    w = 0.6 * smoothstep(0.55, 1.0, g);
  } else if (sh < 2.5) {                           // water drop, head at +x
    float t = clamp((p.x + 0.9) / 1.25, 0.0, 1.0);
    float d = length(vec2(p.x - mix(-0.9, 0.35, t), p.y)) - 0.46 * t * (0.6 + 0.4 * t);
    a = inside(d, aa);
    k = 1.0 - 0.28 * smoothstep(-0.22, 0.0, d);
    w = 0.85 * (1.0 - smoothstep(0.05, 0.2, length(p - vec2(0.42, 0.14)))) + 0.12;
  } else if (sh < 3.5) {                           // four-point glint
    float d = sqrt(abs(p.x)) + sqrt(abs(p.y));
    float g = max(0.0, 1.0 - r * 1.6);
    a = clamp((1.0 - smoothstep(0.72, 1.0, d)) + g * g * 0.9, 0.0, 1.0);
    w = 0.9 * smoothstep(0.35, 0.95, g + 0.25);
  } else if (sh < 4.5) {                           // plump five-point star
    float seg = 1.256637;
    float an = atan(p.x, p.y + 0.0001);
    an = abs(mod(an + 0.5 * seg + 6.283185, seg) - 0.5 * seg);
    vec2 q = vec2(r * cos(an), r * sin(an));
    vec2 tip = vec2(0.94, 0.0);
    vec2 e = vec2(0.50 * 0.809, 0.50 * 0.5878) - tip;
    float d = (e.x * (q.y - tip.y) - e.y * (q.x - tip.x)) / length(e);
    d = max(-d, r - 0.86);
    a = inside(d, aa + 0.03);
    k = 0.86 + 0.2 * smoothstep(-0.7, 0.7, p.y);
    w = 0.55 * (1.0 - smoothstep(0.0, 0.5, length(p - vec2(-0.12, 0.2))));
  } else if (sh < 5.5) {                           // petal, tip at +x with a small notch
    float y = p.y / max(abs(fl), 0.22);
    float hw = 0.62 * sqrt(max(0.0, 1.0 - p.x * p.x)) * (0.72 + 0.28 * p.x);
    float d = abs(y) - hw;
    d = max(d, 0.16 - length(vec2(p.x - 0.98, y * 0.8)));
    a = inside(d, aa * 1.5 + 0.03);
    k = (fl < 0.0 ? 0.82 : 1.0) * (0.86 + 0.16 * p.x);
    w = 0.45 * smoothstep(-0.3, 0.9, p.x) * (1.0 - 0.5 * abs(y));
  } else if (sh < 6.5) {                           // feather: curved, barbed, with a quill
    float bend = 0.34 * (p.x * p.x - 0.35);
    float y = (p.y + bend) / max(abs(fl), 0.35);
    float x = p.x;
    float hw = 0.36 * pow(max(0.0, 1.0 - x * x), 0.55) * (0.8 - 0.3 * x);
    hw = hw * (0.86 + 0.14 * sin(x * 24.0 + abs(y) * 16.0));
    float d = abs(y) - (x > -0.72 ? hw : 0.0);
    float quill = max(abs(y) - 0.03, abs(x + 0.1) - 0.82);
    a = max(inside(d, aa + 0.05) * 0.96, inside(quill, aa));
    k = 0.88 + 0.12 * smoothstep(-0.4, 0.4, y) - 0.14 * inside(quill, aa + 0.02) - 0.05 * sin(x * 24.0 + abs(y) * 16.0);
    w = 0.25;
  } else if (sh < 7.5) {                           // leaf
    float y = p.y / max(abs(fl), 0.25);
    float hw = 0.52 * (1.0 - p.x * p.x) * (1.0 - 0.22 * p.x);
    float d = abs(y) - hw;
    a = max(inside(d, aa * 1.5 + 0.02), inside(max(abs(y) - 0.04, abs(p.x + 0.8) - 0.18), aa));
    k = (fl < 0.0 ? 0.74 : 1.0) * (0.92 + 0.14 * step(0.0, y));
    w = 0.28 * inside(abs(y) - 0.035, aa + 0.02);
  } else if (sh < 8.5) {                           // paper / confetti; seed > 0.5 has lines of text
    float y = p.y / max(abs(fl), 0.12);
    vec2 q = vec2(max(abs(p.x) - 0.66, 0.0), max(abs(y) - 0.44, 0.0));
    a = inside(length(q) - 0.12, aa * 1.5);
    k = (fl < 0.0 ? 0.72 : 1.0) * (0.94 + 0.08 * p.x);
    if (sd > 0.5) k = k * (1.0 - 0.35 * inside(abs(mod(y + 0.55, 0.26) - 0.13) - 0.03, 0.03) * inside(abs(p.x) - 0.5, 0.05));
    w = 0.45 * smoothstep(0.8, 1.0, fl);
  } else if (sh < 9.5) {                           // ring: bright rim, soft inside
    float d = abs(r - 0.84);
    a = (1.0 - smoothstep(0.02, 0.13, d)) + 0.22 * smoothstep(0.3, 0.84, r) * (1.0 - smoothstep(0.84, 0.9, r));
    w = 0.6 * (1.0 - smoothstep(0.0, 0.07, d));
  } else if (sh < 10.5) {                          // a fat sleepy Z with an outline
    float d = min(min(cap2(p, vec2(-0.5, 0.58), vec2(0.5, 0.58)), cap2(p, vec2(0.5, 0.58), vec2(-0.5, -0.58))), cap2(p, vec2(-0.5, -0.58), vec2(0.5, -0.58)));
    a = inside(d - 0.31, aa);
    w = inside(d - 0.17, aa) * 0.94;
    k = 0.8;
  } else if (sh < 11.5) {                          // crumb: chunky, shaded, a few pores
    float an = atan(p.y, p.x + 0.0001);
    float d = r - 0.74 * (1.0 + 0.16 * sin(an * 3.0 + sd * 6.2832) + 0.09 * sin(an * 7.0 + sd * 17.0));
    a = inside(d, aa);
    k = 0.72 + 0.32 * smoothstep(-0.7, 0.6, p.y - 0.3 * p.x) - 0.16 * (1.0 - smoothstep(0.08, 0.2, length(p - vec2(0.25 * sin(sd * 20.0), -0.2))));
    w = 0.25 * smoothstep(0.2, 0.8, p.y - 0.4 * p.x);
  } else if (sh < 12.5) {                          // flip 1 = dandelion seed, flip < 0.5 = tuft of cotton lint
    float an = atan(p.y, p.x + 0.0001) + 0.5 * r * sin(sd * 9.0);
    float s = fl < 0.5 ? 0.42 + 0.2 * cos(an * 7.0 + sd * 6.2832) + 0.25 * r * cos(an * 13.0 + sd * 30.0) : 0.5 + 0.5 * cos(an * 11.0 + sd * 6.2832);
    float e = 1.0 - smoothstep(0.35 + 0.12 * sin(an * 3.0 + sd * 20.0), 0.95, r);
    a = e * (0.22 + 0.6 * smoothstep(0.45, 1.0, s + 0.35 * (1.0 - r))) + 0.6 * (1.0 - smoothstep(0.08, 0.3, r));
    w = 0.4;
  } else if (sh < 13.5) {                          // streak, head at +x; flip < 0.5 = thin (sparks)
    float t = clamp((p.x + 1.0) * 0.5, 0.0, 1.0);
    float e = t * sqrt(max(0.0, 1.0 - t * t * t));
    float g = max(0.0, 1.0 - abs(p.y) / max((fl < 0.5 ? 0.17 : 0.92) * sqrt(e), 0.01));
    a = g * e * 1.35;
    w = 0.7 * g * t;
  } else if (sh < 14.5) {                          // ringing: three arcs facing +x
    float an = abs(atan(p.y, p.x + 0.0001));
    float e = 1.0 - smoothstep(0.62, 0.74, an);
    float d = min(min(abs(r - 0.40), abs(r - 0.64)), abs(r - 0.88));
    a = e * inside(d - 0.055, aa);
    w = 0.25;
  } else {                                         // ripple on water: two wobbly rings and a little foam
    float an = atan(p.y, p.x + 0.0001);
    float q = r + 0.012 * sin(an * 3.0 + sd * 9.0) + 0.008 * sin(an * 5.0 - sd * 5.0);
    a = (1.0 - smoothstep(0.02, 0.10, abs(q - 0.86))) + 0.65 * (1.0 - smoothstep(0.02, 0.08, abs(q - 0.58))) + 0.16 * (1.0 - smoothstep(0.7, 0.86, q));
    w = 0.6;
  }
  return vec3(k, w, clamp(a, 0.0, 1.0));
}
`;

const FRAG_HEAD = /* glsl */`
uniform vec3 uTint;
varying vec4 vCol;
varying vec4 vDat;       // shape, flip, add, seed
varying vec3 vRot;       // cos, sin, antialias width
#include <common>
#include <fog_pars_fragment>
`;
const FRAG_TAIL = /* glsl */`
  vec3 q = sprite(p, floor(vDat.x + 0.5), vDat.y, vDat.w, vRot.z);
  float a = q.z * vCol.a;
  if (a < 0.004) discard;
  vec3 c = mix(vCol.rgb * q.x, vec3(1.0), clamp(q.y, 0.0, 1.0)) * mix(uTint, vec3(1.0), vDat.z);
  float add = vDat.z;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float ff = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float ff = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    c = mix(c, fogColor, ff * (1.0 - add));
    a *= 1.0 - ff * add;
  #endif
  // premultiplied output: add = 0 covers, add = 1 only adds light, one draw call for both
  gl_FragColor = vec4(linearToOutputTexel(vec4(c, 1.0)).rgb * a, a * (1.0 - add));
`;

export const POINT_VERT = /* glsl */`
uniform float uPx;       // half the drawing-buffer height in pixels
attribute float size;    // metres
attribute vec4 color;    // linear rgb + alpha
attribute vec4 aData;    // shape, angle, flip, add
attribute float aSeed;
varying vec4 vCol;
varying vec4 vDat;
varying vec3 vRot;
#include <common>
#include <fog_pars_vertex>
void main() {
  vCol = color;
  vDat = vec4(aData.x, aData.z, aData.w, aSeed);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float d = -mvPosition.z;
  float px = size * projectionMatrix[1][1] * uPx / max(d, 0.05);
  vRot = vec3(cos(aData.y), sin(aData.y), min(0.5, 2.4 / max(px, 1.0)));
  vCol.a *= smoothstep(0.4, 1.5, d) * min(1.0, px * 0.6);
  gl_PointSize = clamp(px, 1.7, 900.0);
  gl_Position = projectionMatrix * mvPosition;
  if (size <= 0.0 || vCol.a < 0.003) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; }
  #ifdef USE_FOG
    vFogDepth = d;
  #endif
}
`;
export const POINT_FRAG = FRAG_HEAD + SPRITE_GLSL + /* glsl */`
void main() {
  vec2 o = vec2(gl_PointCoord.x * 2.0 - 1.0, 1.0 - gl_PointCoord.y * 2.0);
  vec2 p = vec2(vRot.x * o.x + vRot.y * o.y, vRot.x * o.y - vRot.y * o.x);
` + FRAG_TAIL + '}\n';

export const QUAD_VERT = /* glsl */`
attribute vec4 color;
attribute vec4 aData;    // shape, flip, add, seed
varying vec4 vCol;
varying vec4 vDat;
varying vec3 vRot;
varying vec2 vUvq;
#include <common>
#include <fog_pars_vertex>
void main() {
  vCol = color;
  vDat = aData;
  vRot = vec3(1.0, 0.0, 0.03);
  vUvq = uv * 2.0 - 1.0;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vCol.a *= smoothstep(0.3, 1.2, -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
  #ifdef USE_FOG
    vFogDepth = -mvPosition.z;
  #endif
}
`;
export const QUAD_FRAG = FRAG_HEAD.replace('varying vec3 vRot;', 'varying vec3 vRot;\nvarying vec2 vUvq;') + SPRITE_GLSL + /* glsl */`
void main() {
  vec2 p = vUvq;
` + FRAG_TAIL + '}\n';
