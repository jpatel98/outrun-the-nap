// The film camera: behind the runner in play, swinging round for the title, the catch and the finish.
import * as THREE from 'three';
const lerp = (a, b, k) => a + (b - a) * k, ez = (k) => k * k * (3 - 2 * k);
export function createCamera(path) {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800);
  const p = { x: 0, y: 0, z: 0 }, q = { x: 0, y: 0, z: 0 };
  let shake = 0, yF = 0, vF = 0, side = 0, t = 0, mode = 'title', mix = 0, from = 'title', P = path, bobY = 0;
  // each shot: camera [metres ahead of the runner, lat, height], target [ahead, lat, height], fov add
  const SHOTS = {
    title: (por) => por ? [5.2 + Math.sin(t * 0.17) * 0.3, 0.9 + Math.sin(t * 0.23) * 0.3, 1.5, -3, 0.35, -1.3, 4] : [3.5 + Math.sin(t * 0.17) * 0.35, 2.15 + Math.sin(t * 0.23) * 0.25, 1.05, -2.6, -0.95, 1.65, 0],
    play: (por) => [por ? -4.5 : -4.0, 0, por ? 2.6 : 2.25, 6.2, 0, por ? 0.75 : 1.0, 0],
    caught: (por) => por ? [5.6, 1.4 + Math.sin(t * 0.2) * 0.3, 1.9, -1.5, -0.1, -1.0, 2] : [4.6, 1.7 + Math.sin(t * 0.2) * 0.3, 1.5, -1.5, -0.3, 1.5, 2],
    finish: () => [3.6 * Math.cos(t * 0.25 + 2.4), 3.4 * Math.sin(t * 0.25 + 2.4), 1.5, 0, 0, 1.0, -4],
    ready: (por) => [por ? -4.4 : -3.9, 0.5, por ? 2.3 : 1.9, 5, 0, 0.95, 0],
  };
  const A = new Array(7);
  return {
    cam,
    get mode() { return mode; },
    set(m, snap) { if (m === mode && !snap) return; from = mode; mode = m; mix = snap ? 1 : 0; },
    setPath(np) { P = np; },
    shake(k) { shake = Math.min(1, shake + k); },
    update(dt, r, danger) {
      t += dt; mix = Math.min(1, mix + dt / 1.5);
      const por = cam.aspect < 0.85, a = SHOTS[from](por), b = SHOTS[mode](por), k = ez(mix);
      for (let i = 0; i < 7; i++) A[i] = lerp(a[i], b[i], k);
      vF += (r.speed - vF) * Math.min(1, dt * 1.6);
      yF += (r.y - yF) * Math.min(1, dt * 7);
      bobY += ((r.ground ? -Math.max(0, r.squash) * 0.1 : 0) - bobY) * Math.min(1, dt * 14);
      const play = mode === 'play' ? k : 0;
      const back = A[0] - play * vF * 0.055, low = play * r.crouch * 0.28;
      P.at(r.s + back, A[1], A[2] + play * yF * 0.32 - low + bobY, p);
      P.at(r.s + A[3], A[4], A[5] + yF * (play * 0.3 + (1 - play) * 0.2) - low * 0.6, q);
      shake = Math.max(0, shake - dt * 1.9);
      const sh = shake * shake * 0.16;
      cam.position.set(p.x + sh * Math.sin(t * 61), p.y + sh * Math.sin(t * 53 + 1), p.z);
      cam.lookAt(q.x, q.y, q.z);
      side += ((play ? P.dx(r.s + 9) - P.dx(r.s) : 0) - side) * Math.min(1, dt * 2);
      cam.rotateZ(-side * 0.22 + sh * 0.25 * Math.sin(t * 47));
      const want = (por ? 74 : cam.aspect > 1.9 ? 50 : 55) + A[6] + play * Math.max(0, vF - 4) * 1.15 + danger * play * 3;
      cam.fov = want; cam.updateProjectionMatrix();
    },
    resize(w, h) { cam.aspect = w / h; cam.updateProjectionMatrix(); },
  };
}
