// Shaders and shared materials for the props. Every ShaderMaterial carries a flat stand-in for the software renderer.
import * as THREE from 'three';

/** Soft camera-facing glow: position/scale/colour come from the instance. Additive. */
export function glowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 vP; varying vec3 vC;
#include <fog_pars_vertex>
void main(){ vP = position.xy; vC = instanceColor; vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0); float s = length(instanceMatrix[0].xyz); mvPosition.xy += position.xy * s; mvPosition.z += s * 0.3; gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `varying vec2 vP; varying vec3 vC;
#include <common>
#include <fog_pars_fragment>
void main(){ float d = length(vP); float a = max(0.0, 1.0 - d); a = a * a * (0.6 + 0.8 * a);
gl_FragColor = vec4(vC * a, 1.0);
#ifdef USE_FOG
 #ifdef FOG_EXP2
 float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
 #else
 float f = smoothstep(fogNear, fogFar, vFogDepth);
 #endif
 gl_FragColor.rgb *= 1.0 - f;
#endif
}`,
  });
}
/** Contact shade on the path under a prop. Instance colour r = strength. */
export function blobMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), fog: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: `varying vec2 vP; varying float vA;
#include <fog_pars_vertex>
void main(){ vP = position.xz; vA = instanceColor.r; vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `varying vec2 vP; varying float vA;
#include <common>
#include <fog_pars_fragment>
void main(){ vec2 q = max(abs(vP) - vec2(0.35), 0.0) / 0.65; float a = max(0.0, 1.0 - length(q)); a = a * a * (3.0 - 2.0 * a) * vA;
#ifdef USE_FOG
 #ifdef FOG_EXP2
 a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
 #else
 a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
 #endif
#endif
gl_FragColor = vec4(0.13, 0.05, 0.14, a); }`,
  });
}

/**
 * The stream: a flat patch on the path that looks sunken. For each pixel the eye ray is followed below the surface
 * until it meets the far/near bank wall or the water, so the channel has real parallax without cutting the path mesh.
 * Local frame: x across, z 0..-len, eye position given per frame in world space.
 */
export function waterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uT: { value: 0 } }]), fog: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `attribute vec4 aHit; varying vec3 vL; varying vec3 vE; varying vec4 vH; varying float vN;
#include <fog_pars_vertex>
void main(){ vL = position; vH = aHit; mat4 m = modelMatrix * instanceMatrix; mat3 r = mat3(m); vec3 d = cameraPosition - m[3].xyz; vE = vec3(dot(d, r[0]) / dot(r[0], r[0]), dot(d, r[1]) / max(1e-4, dot(r[1], r[1])), dot(d, r[2]) / dot(r[2], r[2])); vN = m[3].x * 0.37 + m[3].y;
vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `uniform float uT; varying vec3 vL; varying vec3 vE; varying vec4 vH; varying float vN;
#include <common>
#include <fog_pars_fragment>
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float wav(vec2 p, float t){ return sin(p.x * 5.0 - t * 3.2 + 2.0 * ns(p * 2.0)) * 0.5 + sin(p.x * 9.0 + p.y * 7.0 - t * 4.7) * 0.25 + ns(p * 6.0 + vec2(-t * 1.9, t * 0.3)) * 0.8; }
void main(){
  const float LEN = 1.5; const float DEP = 0.15;
  vec3 ray = normalize(vL - vE); float ty = DEP / max(0.02, -ray.y); vec3 w = vL + ray * ty; // meeting with the water level
  float wall = 0.0, up = 0.0; float zf = -LEN + 0.02, zn = -0.02;
  if (w.z < zf) { float k = (zf - vL.z) / min(-1e-4, ray.z); vec3 q = vL + ray * k; up = clamp(1.0 + q.y / DEP, 0.0, 1.0); wall = 1.0; w = q; }
  vec3 col;
  if (wall > 0.5) { float s = ns(vec2(w.x * 4.0, up * 1.5) + vN); col = mix(vec3(0.13, 0.055, 0.03), vec3(0.42, 0.21, 0.10), up * 0.8 + s * 0.35); col *= 0.75 + 0.35 * step(0.35, fract(w.x * 2.6 + floor(up * 2.0) * 0.5 + s * 0.4)); }
  else {
    vec2 p = w.xz; float t = uT, e = 0.03, a = wav(p, t), gx = wav(p + vec2(e, 0.0), t) - a, gz = wav(p + vec2(0.0, e), t) - a;
    if (vH.w > 0.5) { float d = distance(p, vH.xy), r = vH.z * 1.9; float ring = sin((d - r) * 17.0) * exp(-pow((d - r) * 2.6, 2.0)) * exp(-vH.z * 1.1); gx += ring * (p.x - vH.x) / max(d, 0.05) * 0.35; gz += ring * (p.y - vH.y) / max(d, 0.05) * 0.35; }
    vec3 n = normalize(vec3(-gx * 2.2, 1.0, -gz * 2.2)); float fr = pow(1.0 - clamp(dot(-ray, n), 0.0, 1.0), 3.0);
    vec2 pb = p + ray.xz / max(0.1, -ray.y) * 0.16 + n.xz * 0.07; float cell = ns(pb * 7.0) , peb = smoothstep(0.45, 0.62, ns(pb * 13.0 + 7.0));
    vec3 bed = mix(vec3(0.02, 0.23, 0.36), vec3(0.09, 0.50, 0.55), cell) + peb * vec3(0.10, 0.11, 0.06); float ca = 1.0 - abs(ns(pb * 5.0 + vec2(t * 0.5, -t * 0.35)) * 2.0 - 1.0); bed += pow(ca, 9.0) * vec3(0.32, 0.45, 0.36);
    vec3 r = reflect(ray, n); vec3 sky = mix(vec3(1.0, 0.62, 0.32), vec3(0.32, 0.66, 1.0), smoothstep(0.02, 0.75, r.y));
    col = mix(bed, sky, 0.16 + 0.72 * fr); col += vec3(1.0, 0.86, 0.6) * pow(max(0.0, dot(r, normalize(vec3(-0.25, 0.42, -0.87)))), 60.0) * 1.3;
    float edge = min(p.y - zf, zn - p.y); float fo = smoothstep(0.13, 0.02, edge + 0.05 * sin(p.x * 11.0 + t * 2.0) * ns(p * 5.0 + t * 0.6)); fo = max(fo, smoothstep(0.9, 1.15, a) * 0.5); col = mix(col, vec3(0.92, 0.98, 1.0), clamp(fo, 0.0, 1.0) * 0.8);
    col *= mix(0.55, 1.0, smoothstep(0.0, 0.3, zn - p.y));
  }
  gl_FragColor = vec4(col, 1.0);
#include <colorspace_fragment>
#include <fog_fragment>
}`,
  });
}

/** Lambert/Standard with a soft rim, so rounded things keep an edge against the busy background. */
export function rimmed(mat, color, strength, power = 2.5) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: new THREE.Color(color).multiplyScalar(strength) };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += uRim * pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), ${power.toFixed(2)});`);
  };
  mat.customProgramCacheKey = () => `rim${power}`; return mat;
}
