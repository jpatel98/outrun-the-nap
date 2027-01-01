// Two bodies in one picture: who is who? The one further left on the screen is player one, the other is player two.
//
//   const pair = createPair();
//   const [a, b] = pair.split({ t, all, aspect, mirrored });   // each { t, lm, aspect } for that player's detector, and `raw` for drawing
//
// Each detector gets its own half of the picture, as if it were a whole one: "move to the middle" then means the middle of their half.
const RECENT_MS = 4000;      // a player who was here this recently keeps their place when the other one leaves

const mid = (b) => (b[11].x + b[12].x + b[23].x + b[24].x) / 4, midY = (b) => (b[11].y + b[12].y + b[23].y + b[24].y) / 4;
const torso = (b) => Math.abs(b[23].y + b[24].y - b[11].y - b[12].y) / 2;

export function createPair() {
  const last = [null, null];                     // where each player was last seen: { x, t }, x on the screen
  return {
    reset() { last[0] = last[1] = null; },
    split({ t, all = [], aspect, mirrored = true }) {
      const on = (b) => (mirrored ? 1 - mid(b) : mid(b));
      let list = all.slice(0, 2);
      // the tracker sometimes follows one person twice
      if (list.length === 2 && Math.hypot((mid(list[0]) - mid(list[1])) * aspect, midY(list[0]) - midY(list[1])) < 0.35 * Math.max(torso(list[0]), torso(list[1]))) list = [list[0]];
      const got = [null, null];
      if (list.length === 2) { list.sort((a, b) => on(a) - on(b)); got[0] = list[0]; got[1] = list[1]; } else if (list.length === 1) {
        const x = on(list[0]), far = last.map((l) => (l && t - l.t < RECENT_MS ? Math.abs(l.x - x) : 9));
        got[Math.min(...far) < 0.25 ? (far[0] <= far[1] ? 0 : 1) : x < 0.5 ? 0 : 1] = list[0];
      }
      return got.map((raw, i) => {
        if (raw) last[i] = { x: on(raw), t };
        const right = (i === 1) !== mirrored;     // which half of the camera's own picture
        return { t, aspect: aspect / 2, raw, lm: raw && raw.map((p) => ({ x: p.x * 2 - (right ? 1 : 0), y: p.y, z: p.z, visibility: p.visibility })) };
      });
    },
  };
}
