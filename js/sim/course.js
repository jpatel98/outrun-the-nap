// Infinite seeded course. Positions are metres of s, but spacing is decided in seconds a human needs.
import { C } from '../config.js';

export const V_TOP = C.phys.vMax + 0.3; // nobody ever moves faster than this between two items

export const LEVELS = {
  easy:   { rest: [7.0, 5.0], combo: 0,    comboAfter: 1e9, pace: 5.0 },
  steady: { rest: [5.5, 3.4], combo: 0.16, comboAfter: 60,  pace: 6.0 },
  hard:   { rest: [4.2, 2.4], combo: 0.26, comboAfter: 35,  pace: 6.8 },
};
export const MIN_REST = 2.2, DUCK_TO_JUMP = 0.4, COMBO_JJ = 1.6, COMBO_DJ = 2.0;

// loss = share of speed lost on a hit
export const KINDS = {
  pillows: { type: 'jump', h: 0.42, len: 0.7, loss: 0.45 },
  clock:   { type: 'jump', h: 0.5,  len: 0.6, loss: 0.6 },
  books:   { type: 'jump', h: 0.45, len: 0.8, loss: 0.53 },
  hedge:   { type: 'jump', h: 0.5,  len: 0.7, loss: 0.5 },
  stream:  { type: 'gap',  h: 0,    len: 1.5, loss: 0.5 },
  laundry: { type: 'duck', h: 1.18, len: 0.5, loss: 0.45 },
  branch:  { type: 'duck', h: 1.15, len: 0.7, loss: 0.52 },
  banner:  { type: 'duck', h: 1.15, len: 0.4, loss: 0.48 },
  toast:   { type: 'duck', h: 1.18, len: 0.9, loss: 0.58 },
};
const BIOMES = [
  { jump: ['pillows', 'hedge', 'stream', 'hedge'],           duck: ['branch', 'banner', 'branch', 'laundry'] },
  { jump: ['clock', 'books', 'stream', 'books', 'clock'],    duck: ['laundry', 'banner', 'laundry'] },
  { jump: ['clock', 'books', 'pillows', 'stream', 'pillows'], duck: ['toast', 'branch', 'toast'] },
];

export function rng(seed) {
  let a = (Math.floor(seed * 7919) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AHEAD = 120;

export function createCourse({ seed = 1, level = 'steady', items }) {
  const L = LEVELS[level] || LEVELS.steady;
  const rnd = rng(seed);
  const COIN = 1.6;
  let nextId = 1, cur = 0, started = false, count = 0;
  let lastType = null, inRow = 0, lastKind = null, balance = 0, wasCombo = false;
  let blockUsed = 0, blockLen = 40, seg = [];

  function add(kind, type, s, len, h) {
    const it = { id: nextId++, kind, type, s, len, h, state: 'ahead', tHit: 0, seed: rnd(), warm: false, rest: 0, cued: false, soon: false };
    seg.push(it);
    return it;
  }
  const coin = (s, h) => add('sun', 'coin', s, 0, h);
  function line(from, n, h = 0.9) { for (let i = 0; i < n; i++) coin(from + i * COIN, h); }
  function flush() { seg.sort((a, b) => a.s - b.s); for (const it of seg) items.push(it); seg.length = 0; }

  function pickKind(type, s) {
    const list = BIOMES[Math.floor(Math.max(0, s) / 260) % 3][type];
    let k = list[Math.floor(rnd() * list.length)];
    if (k === lastKind) k = list[Math.floor(rnd() * list.length)];
    if (count < 2 && k === 'stream') k = 'pillows'; // the very first jump is a soft one
    return k;
  }

  function obstacle(type, s, vE) {
    const kind = pickKind(type, s), K = KINDS[kind];
    const len = kind === 'stream' ? 1.3 + rnd() * 0.4 : K.len;
    const it = add(kind, K.type, s, len, K.h);
    it.warm = count < 4;
    const mid = s + len / 2;
    if (type === 'jump') {
      if (rnd() < 0.6 || it.warm) { // coins along the arc an average jump really flies at the expected speed
        const { g, jumpV: V, fallMult } = C.phys, top = (V * V) / (2 * g);
        for (let i = -2; i <= 2; i++) {
          const t = i * 0.115;
          coin(mid + t * vE, 1.15 + (t < 0 ? top - 0.5 * g * t * t : top - 0.5 * g * fallMult * t * t));
        }
      }
    } else if (rnd() < 0.5 || it.warm) for (let i = -1; i <= 1; i++) coin(mid + i * 0.9, 0.6);
    lastKind = kind; inRow = type === lastType ? inRow + 1 : 1; lastType = type;
    balance += type === 'jump' ? 1 : -1;
    count++;
    cur = s + len;
    return it;
  }

  function pickType() {
    if (count < 4) return count % 2 ? 'duck' : 'jump';
    if (inRow >= 3) return lastType === 'jump' ? 'duck' : 'jump';
    const p = 0.5 - 0.12 * Math.max(-3, Math.min(3, balance));
    return rnd() < p ? 'jump' : 'duck';
  }

  function segment(vE, tArr) {
    if (blockUsed >= blockLen) { // recovery: coins only
      const end = cur + 12 * vE;
      let s = cur + 0.9 * vE;
      while (s + 5 * COIN < end - 5) {
        const wave = rnd() < 0.4;
        for (let i = 0; i < 6; i++) coin(s + i * COIN, wave ? 0.9 + 0.35 * Math.sin((i / 5) * Math.PI) : 0.9);
        s += 6 * COIN + 5 + rnd() * 4;
      }
      cur = end; blockUsed = 0; blockLen = 37 + rnd() * 6;
      return;
    }
    const x = Math.min(1, Math.max(0, tArr / 240)), ramp = x * (2 - x);
    let type, rest, min, combo = false;
    if (count >= 4 && !wasCombo && tArr > L.comboAfter && rnd() < L.combo && inRow < 3) {
      combo = true; type = 'jump'; // jump-jump or duck-jump
      min = lastType === 'jump' ? COMBO_JJ : COMBO_DJ;
      rest = min + rnd() * 0.35;
    } else {
      type = pickType();
      const add = lastType === 'duck' && type === 'jump' ? DUCK_TO_JUMP : 0;
      min = MIN_REST + add;
      rest = Math.max(min, (L.rest[0] + (L.rest[1] - L.rest[0]) * ramp) * (0.9 + rnd() * 0.2) + add);
      if (count < 4) rest = Math.max(rest, L.rest[0]);
    }
    wasCombo = combo;
    const gap = Math.max(rest * vE, min * V_TOP), from = cur;
    if (!combo && gap > 20 && rnd() < 0.6) {
      const n = Math.min(7, Math.floor((gap - 13) / COIN));
      line(from + 0.55 * gap - (n * COIN) / 2, n);
    }
    const it = obstacle(type, from + gap, vE);
    it.rest = min; // seconds promised to the player, checked by the tests
    blockUsed += gap / vE;
  }

  return {
    get end() { return cur; },
    // s: runner position, pace: slow average of the player's own speed, time: running time so far
    extend(s, pace, time) {
      const vE = Math.max(3.4, Math.min(C.phys.vMax, pace || L.pace));
      if (!started) {
        if (cur === 0 && !items.length) { line(s + 14, 6); line(s + 34, 6); flush(); }
        if (time < 1.8) return; // wait until we have seen how this person runs
        started = true;
        obstacle('jump', s + Math.max(68, 7.5 * vE), vE).rest = MIN_REST;
        blockUsed = 0;
        flush();
      }
      while (cur < s + AHEAD) { segment(vE, time + (cur - s) / vE); flush(); }
    },
    // take away everything the player has not reached within d metres (after a pause, a wake-up, the finish)
    clearAhead(s, d, obstaclesOnly = false) {
      let n = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.state === 'ahead' && it.s + it.len > s - 0.4 && it.s < s + d && !(obstaclesOnly && it.type === 'coin')) continue;
        items[n++] = it;
      }
      items.length = n;
    },
  };
}

// One course for a race. It is laid out once, for the runner in front and the faster pace of the two (the distances that people need
// between two moves grow with speed), and every player gets their own copy of each item: what one hits or takes is still there for the other.
export function createSharedCourse({ seed, level }) {
  const all = [], course = createCourse({ seed, level, items: all }), runners = [];
  return {
    join(items) {
      const me = { s: 0, pace: 0, time: 0 }; let given = 0; runners.push(me);
      const top = (k) => Math.max(...runners.map((r) => r[k]));
      return {
        extend(s, pace, time) {
          me.s = s; me.pace = pace; me.time = time;
          course.extend(top('s'), top('pace'), top('time'));
          while (given < all.length && all[given].s < s + AHEAD) items.push({ ...all[given++] });
        },
        clearAhead: createCourse({ seed, level, items }).clearAhead,
      };
    },
  };
}
