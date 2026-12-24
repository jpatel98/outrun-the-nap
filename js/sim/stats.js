// What the player really did. Counts bodies, not pixels: jumps/squats/steps come from the control signal.
export function createStats() {
  let cadSum = 0, nextSample = 5, sCad = 0, sSpd = 0, sN = 0;
  const st = {
    time: 0, active: 0, distance: 0, steps: 0,
    jumps: 0, squats: 0, jumpsCleared: 0, squatsCleared: 0, cleared: 0,
    hits: 0, coins: 0, streak: 0, bestStreak: 0, catches: 0,
    cadence: 0, avgCadence: 0, bestCadence: 0, // steps per second; best = best 5 s stretch
    topSpeed: 0,
    paceSeries: [], // one { t, cadence, speed } every 5 s of running time
    tick(dt, cadence, speed, metres) {
      st.time += dt; st.distance += metres; st.cadence = cadence;
      if (cadence > 0.5 || speed > 1) { st.active += dt; cadSum += cadence * dt; st.avgCadence = cadSum / st.active; }
      if (speed > st.topSpeed) st.topSpeed = speed;
      sCad += cadence * dt; sSpd += speed * dt; sN += dt;
      if (st.time >= nextSample) {
        const c = sCad / sN;
        st.paceSeries.push({ t: nextSample, cadence: c, speed: sSpd / sN });
        if (c > st.bestCadence) st.bestCadence = c;
        nextSample += 5; sCad = sSpd = sN = 0;
      }
    },
    clear(type) {
      st.cleared++; st.streak++;
      if (type === 'duck') st.squatsCleared++; else st.jumpsCleared++;
      if (st.streak > st.bestStreak) st.bestStreak = st.streak;
    },
    hit() { st.hits++; st.streak = 0; },
    summary() {
      const done = st.cleared + st.hits;
      return {
        time: st.time, active: st.active, distance: Math.round(st.distance), steps: st.steps,
        jumps: st.jumps, squats: st.squats, jumpsCleared: st.jumpsCleared, squatsCleared: st.squatsCleared,
        cleared: st.cleared, hits: st.hits, clearRate: done ? st.cleared / done : 1, bestStreak: st.bestStreak, coins: st.coins,
        stepsPerMin: Math.round(st.avgCadence * 60), bestStepsPerMin: Math.round(Math.max(st.bestCadence, st.avgCadence) * 60),
        avgSpeed: st.active ? st.distance / st.active : 0, topSpeed: st.topSpeed,
        catches: st.catches, paceSeries: st.paceSeries.slice(),
      };
    },
  };
  return st;
}
