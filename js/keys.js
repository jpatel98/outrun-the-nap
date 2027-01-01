// Keyboard and touch stand-in for the camera: same ctl shape as js/motion/detector.js.
// Two players can share a keyboard: bind('left') is W A S D (and Space, left Shift), bind('right') the arrows (and right Shift).
// Zip jogs by himself; Space/Up/W/tap jumps, Down/S/hold-low squats, Right/Shift sprints, Left walks, Escape/P pauses.
const SETS = {
  all: [['Space', 'ArrowUp', 'KeyW'], ['ArrowDown', 'KeyS'], ['ArrowRight', 'KeyD', 'ShiftLeft', 'ShiftRight'], ['ArrowLeft', 'KeyA']],
  left: [['Space', 'KeyW'], ['KeyS'], ['KeyD', 'ShiftLeft'], ['KeyA']],
  right: [['ArrowUp'], ['ArrowDown'], ['ArrowRight', 'ShiftRight'], ['ArrowLeft']],
};
export function createKeys(target = window) {
  const state = { tracked: true, cadence: 0, gait: 'idle', crouch: 0, rise: 0, airborne: false, handsUp: 0, quality: 1 };
  const events = [], down = new Set();
  let on = false, duck = false, foot = 0, phase = 0, airUntil = 0, squatAt = 0, counted = false;
  let [JUMP, DUCK, FAST, SLOW] = SETS.all;
  const has = (l) => l.some((k) => down.has(k));
  function jump(t) { if (t < airUntil) return; airUntil = t + 520; events.push({ type: 'jump', t0: t, t, strength: 1 }); }
  function kd(e) {
    if (!on || e.repeat || e.ctrlKey || e.metaKey || e.altKey) { if (on && [...JUMP, ...DUCK].includes(e.code)) e.preventDefault(); return; }
    down.add(e.code);
    if (JUMP.includes(e.code)) { e.preventDefault(); jump(performance.now()); }
    if (DUCK.includes(e.code)) e.preventDefault();
  }
  const ku = (e) => down.delete(e.code);
  target.addEventListener('keydown', kd); target.addEventListener('keyup', ku); target.addEventListener('blur', () => { down.clear(); duck = false; });
  return {
    state, events,
    get on() { return on; },
    bind(name) { [JUMP, DUCK, FAST, SLOW] = SETS[name]; down.clear(); },
    enable(v) { on = v; down.clear(); duck = false; events.length = 0; state.cadence = 0; state.crouch = 0; },
    tapJump() { if (on) jump(performance.now()); },
    tapDuck(v) { duck = v && on; },
    update(dt, now, running) {
      if (!on) return;
      const want = !running ? 0 : has(FAST) ? 3.4 : has(SLOW) ? 1.3 : 2.7;
      state.cadence += (want - state.cadence) * Math.min(1, dt * 4);
      if (!running && state.cadence < 0.3) state.cadence = 0;
      state.gait = state.cadence > 0.5 ? 'run' : 'idle';
      const low = duck || has(DUCK);
      state.crouch += ((low ? 1 : 0) - state.crouch) * Math.min(1, dt * 16);
      if (low && !squatAt) { squatAt = now; counted = false; }
      if (low && !counted && state.crouch > 0.6) { counted = true; events.push({ type: 'squat', t0: squatAt, t: now, depth: 1 }); }
      if (!low && squatAt) { squatAt = 0; events.push({ type: 'stand', t: now }); }
      const air = now < airUntil;
      if (state.airborne && !air) events.push({ type: 'land', t: now });
      state.airborne = air; state.rise = air ? 0.3 * Math.sin((Math.PI * (airUntil - now)) / 520) : 0;
      if (!air && !low && state.cadence > 0.5) { phase += state.cadence * dt; if (phase >= 1) { phase -= 1; foot ^= 1; events.push({ type: 'step', t: now, foot: foot ? 'R' : 'L' }); } }
    },
    drain() { return events.splice(0); },
  };
}
