// Two bodies in one picture: the right detector must get the right body, in its own half.
import assert from 'node:assert/strict';
import { createPair } from '../js/cam/pair.js';
import { createKeys } from '../js/keys.js';
const at = (x, y = 0.5) => Array.from({ length: 33 }, (_, i) => ({ x: x + (i % 2 ? 0.03 : -0.03), y: y + (i >= 23 ? 0.1 : -0.1), z: 0, visibility: 1 }));
const mid = (b) => (b[11].x + b[12].x + b[23].x + b[24].x) / 4, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
let t = 0; const S = (p, all, mirrored = true) => p.split({ t: (t += 33), all, aspect: 4 / 3, mirrored });
{ // mirrored: the left of the screen is the right of the camera's picture, whatever order the tracker gives
  const p = createPair(), l = at(0.75), r = at(0.25);
  for (const all of [[l, r], [r, l]]) { const [a, b] = S(p, all); assert.equal(a.raw, l); assert.equal(b.raw, r); near(mid(a.lm), 0.5); near(mid(b.lm), 0.5); near(a.aspect, 2 / 3); }
}
{ const p = createPair(), l = at(0.25), r = at(0.75), [a, b] = S(p, [r, l], false); assert.equal(a.raw, l); assert.equal(b.raw, r); near(mid(a.lm), 0.5); }      // back camera
{ // one leaves: the other keeps their place, even a little over the line
  const p = createPair(); S(p, [at(0.75), at(0.35)]); let [a, b] = S(p, [at(0.52)]); assert.equal(a.raw, null); assert.ok(b.raw); [a, b] = S(p, [at(0.7)]); assert.ok(a.raw || b.raw);
}
{ const p = createPair(); let [a, b] = S(p, [at(0.8)]); assert.ok(a.raw && !b.raw); p.reset(); [a, b] = S(p, [at(0.2)]); assert.ok(!a.raw && b.raw); [a, b] = S(p, []); assert.ok(!a.lm && !b.lm); }
{ const p = createPair(), [a, b] = S(p, [at(0.75), at(0.755)]); assert.ok(a.raw && !b.raw); }                // one person seen twice
{ // a shared keyboard: nobody presses the other one's keys
  const on = {}, target = { addEventListener: (n, f) => (on[n] ??= []).push(f) }, a = createKeys(target), b = createKeys(target); a.bind('left'); b.bind('right'); a.enable(true); b.enable(true);
  const tap = (code) => on.keydown.forEach((f) => f({ code, preventDefault() {} })); tap('ArrowUp'); assert.equal(a.events.length, 0); assert.equal(b.events.length, 1); tap('KeyW'); assert.equal(a.events.length, 1); assert.equal(b.events.length, 1);
}
console.log('pair: ok');
