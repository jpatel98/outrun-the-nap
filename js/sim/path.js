// The endless path. s = course parameter (metres, increases as you run). World z = -s.
// Everything on the course is placed through at(); the path bends and rolls by itself.
export function makePath(seed = 1) {
  const p1 = (seed * 1.7) % 6.283, p2 = (seed * 3.1) % 6.283, p3 = (seed * 0.77) % 6.283;
  const x0 = 13 * Math.sin(p1) + 5 * Math.sin(p2), y0 = 1.6 * Math.sin(p3) + 0.5 * Math.sin(p1);
  const ease = (s) => (s <= 0 ? 0 : s >= 60 ? 1 : (s / 60) * (s / 60) * (3 - 2 * (s / 60)));
  const dease = (s) => (s <= 0 || s >= 60 ? 0 : (6 * (s / 60) * (1 - s / 60)) / 60);
  const rx = (s) => 13 * Math.sin(s / 95 + p1) + 5 * Math.sin(s / 41 + p2) - x0;
  const ry = (s) => 1.6 * Math.sin(s / 60 + p3) + 0.5 * Math.sin(s / 23 + p1) - y0;
  const x = (s) => rx(s) * ease(s);
  const y = (s) => ry(s) * ease(s);
  const dx = (s) => ((13 / 95) * Math.cos(s / 95 + p1) + (5 / 41) * Math.cos(s / 41 + p2)) * ease(s) + rx(s) * dease(s);
  const dy = (s) => ((1.6 / 60) * Math.cos(s / 60 + p3) + (0.5 / 23) * Math.cos(s / 23 + p1)) * ease(s) + ry(s) * dease(s);
  return {
    x, y, dx, dy,
    // true metres travelled per unit of s
    scale: (s) => Math.sqrt(1 + dx(s) ** 2 + dy(s) ** 2),
    // rotation.y that makes an object whose front is -Z face along the path
    yaw: (s) => -Math.atan(dx(s)),
    // rotation.x (applied after yaw, order 'YXZ') that tilts it to the slope
    pitch: (s) => Math.atan(dy(s)),
    // world position of a point `lat` metres to the right of the centre line and `h` above the ground
    at(s, lat = 0, h = 0, out = { x: 0, y: 0, z: 0 }) {
      const d = dx(s), l = Math.sqrt(1 + d * d);
      out.x = x(s) + lat / l; out.y = y(s) + h; out.z = -s + (lat * d) / l;
      return out;
    },
  };
}
