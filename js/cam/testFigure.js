// A drawn person, used as a self-test: right after start-up the model must find it, in the right place.
// This catches graphics chips that run the network without an error and return rubbish, warms up both networks
// (a blank frame would only warm the detector), and gives an honest speed reading. Drawn on a 480 x 640 board.

const SKIN = '#d29d7e', SHIRT = '#30578f', PANTS = '#2b2b34', HAIR = '#3b2a20';

export const FIGURE_W = 288, FIGURE_H = 384;
// landmark index -> where it must be (0..1). Head, shoulders, hips, ankles.
export const EXPECT = [[0, 0.502, 0.197], [11, 0.596, 0.31], [12, 0.406, 0.31], [23, 0.549, 0.527], [24, 0.452, 0.527], [27, 0.555, 0.858], [28, 0.445, 0.858]];
const TOLERANCE = 0.09;

export function drawFigure(c, w, h) {
  const X = w / 480, Y = h / 640;
  const poly = (color, pts) => {
    c.fillStyle = color; c.beginPath(); c.moveTo(pts[0] * X, pts[1] * Y);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i] * X, pts[i + 1] * Y);
    c.closePath(); c.fill();
  };
  const oval = (color, x, y, rx, ry) => { c.fillStyle = color; c.beginPath(); c.ellipse(x * X, y * Y, rx * X, ry * Y, 0, 0, Math.PI * 2); c.fill(); };
  c.fillStyle = '#bdb5a9'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#8a6b4f'; c.fillRect(0, 520 * Y, w, 120 * Y);
  oval('#5e4632', 240, 575, 90, 12);
  poly(PANTS, [204, 326, 200, 455, 203, 560, 228, 560, 232, 455, 240, 352, 248, 455, 252, 560, 277, 560, 280, 455, 276, 326]);
  poly('#eeeeee', [196, 558, 230, 558, 230, 572, 188, 572]);
  poly('#eeeeee', [250, 558, 284, 558, 292, 572, 250, 572]);
  poly(SKIN, [168, 262, 160, 335, 156, 352, 170, 356, 176, 338, 190, 268]);
  poly(SKIN, [312, 262, 320, 335, 324, 352, 310, 356, 304, 338, 290, 268]);
  oval(SKIN, 163, 360, 9, 13); oval(SKIN, 317, 360, 9, 13);
  poly(SHIRT, [200, 180, 222, 173, 258, 173, 280, 180, 294, 192, 304, 215, 312, 270, 292, 275, 282, 235, 278, 340, 202, 340, 198, 235, 188, 275, 168, 270, 176, 215, 186, 192]);
  poly('#bd8767', [226, 150, 254, 150, 254, 178, 240, 186, 226, 178]);
  oval(HAIR, 240, 112, 31, 35);
  oval(SKIN, 240, 125, 28, 35);
  poly(HAIR, [213, 112, 216, 92, 240, 84, 264, 92, 267, 112, 256, 99, 224, 99]);
  oval('#ffffff', 229, 119, 5, 3.2); oval('#ffffff', 251, 119, 5, 3.2);
  oval('#222222', 229, 119, 2.6, 2.8); oval('#222222', 251, 119, 2.6, 2.8);
  poly(HAIR, [221, 109, 236, 108, 236, 111, 221, 112]); poly(HAIR, [244, 108, 259, 109, 259, 112, 244, 111]);
  poly('#a8714f', [240, 119, 235, 134, 244, 134]);
  poly('#a04f45', [229, 142, 251, 142, 246, 148, 234, 148]);
}

// lm: Float32Array 33*4
export function figureFound(lm) {
  if (!lm) return false;
  for (const [i, x, y] of EXPECT) if (!(Math.abs(lm[i * 4] - x) < TOLERANCE && Math.abs(lm[i * 4 + 1] - y) < TOLERANCE)) return false;
  return true;
}
