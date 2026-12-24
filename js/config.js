// Shared numbers. Change here, not in the modules.
export const C = {
  path: { halfWidth: 1.7 },
  phys: {
    g: 16, fallMult: 1.12, jumpV: 5.1, jumpVMin: 4.7, jumpVMax: 5.8,   // ~0.8 m apex, ~0.62 s in the air
    mass: 1, standH: 1.62, crouchH: 0.92, radius: 0.28,
    vMax: 9.5, vWalk: 2.4,
  },
  // cadence in steps per second -> target speed in m/s (linear between points)
  pace: [[0, 0], [1.0, 2.4], [1.6, 4.2], [2.2, 5.8], [2.8, 7.2], [3.4, 8.5], [4.2, 9.5]],
  judge: { lateMs: 220, earlyGraceM: 0.25 },
  nap: { start: 26, max: 34, danger: 9, caught: 0 },
  colors: { path: 0xf4d9a8, pathEdge: 0xe8a15c, grass: 0x6fcf73, sunrise: 0xffb56b, sky: 0x8fd3ff, night: 0x2b1b5a, napBody: 0x6a55c8, napBelly: 0x9d8cf0, coin: 0xffd23f, jump: 0xff6b4a, duck: 0x2ec4e6 },
};
