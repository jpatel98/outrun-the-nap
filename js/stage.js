// Everything three-dimensional in one place, so the page and the tests build the same scene.
import * as THREE from 'three';
import { createEnv } from './gfx/env.js';
import { createWorld } from './gfx/world.js';
import { createRunner } from './gfx/runner.js';
import { createItems } from './gfx/items.js';
import { createNap } from './gfx/nap.js';
import { createFx } from './gfx/fx.js';
import { createCamera } from './camera3d.js';

export function createStage({ path, quality, seed, look }) {
  const scene = new THREE.Scene();
  const env = createEnv(scene, { quality }), world = createWorld(scene, { path, quality, seed });
  const runner = createRunner({ quality, look }), items = createItems(scene, { path, quality }), nap = createNap(scene, { quality });
  const fx = createFx(scene, { quality, path }), film = createCamera(path);
  scene.add(runner.group); runner.group.rotation.order = 'YXZ';
  // soft contact shadow under the feet (all qualities: it says how high you are)
  const N = 28, pos = [0, 0, 0], col = [0.13, 0.08, 0.25, 0.5], idx = [];
  for (let i = 0; i <= N; i++) { const a = (i / N) * Math.PI * 2; pos.push(Math.cos(a), 0, Math.sin(a)); col.push(0.13, 0.08, 0.25, 0); if (i) idx.push(0, i + 1, i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); g.setIndex(idx);
  const blob = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
  blob.rotation.order = 'YXZ'; blob.renderOrder = 2; scene.add(blob);
  const camPos = new THREE.Vector3(), pt = { x: 0, y: 0, z: 0 };
  const view = { s: 0, x: 0, y: 0, z: 0, speed: 0, napGap: 30, danger: 0, camPos, camera: film.cam, lookBack: false };
  const worldView = { ...view };
  let P = path, back = 0;
  return {
    scene, env, world, runner, items, nap, fx, film, view,
    reset(np) { P = np; world.reset(np); items.reset(np); fx.reset(np); film.setPath(np); back = 0; },
    update(dt, t, sim) {
      const r = sim.runner, grp = runner.group;
      P.at(r.s, 0, r.y, pt); grp.position.set(pt.x, pt.y, pt.z); grp.rotation.set(r.ground ? P.pitch(r.s) : P.pitch(r.s) * 0.5, P.yaw(r.s), 0);
      const k = Math.max(0.35, 1 - r.y * 0.45) * (1 + r.crouch * 0.25);
      P.at(r.s, 0, 0.022, pt); blob.position.set(pt.x, pt.y, pt.z); blob.rotation.set(P.pitch(r.s), P.yaw(r.s), 0); blob.scale.set(0.46 * k, 1, 0.52 * k); blob.visible = r.y > -0.05;
      view.s = r.s; view.x = grp.position.x; view.y = P.y(r.s); view.z = grp.position.z; view.speed = r.speed; view.napGap = sim.nap.gap; view.danger = sim.nap.danger;
      film.update(dt, r, sim.nap.danger); camPos.copy(film.cam.position);
      const looking = film.mode === 'title' || film.mode === 'caught' || film.mode === 'finish'; view.lookBack = looking && film.mode !== 'finish';
      back += ((looking ? 1 : 0) - back) * Math.min(1, dt * 1.2);
      Object.assign(worldView, view);
      env.update(dt, t, view); world.update(dt, t, worldView);
      runner.setDanger(sim.nap.danger); runner.update(dt, t, r);
      items.update(dt, t, sim, view); nap.update(dt, t, sim.nap, view, P); fx.update(dt, t, sim, view, runner);
    },
  };
}
