// World coordinates use Y for height and positive Z toward the viewer.
type Point = [number, number, number];
export function camera(angle: number, pitch: number, zoom: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle),
    h = Math.sin(pitch),
    v = Math.cos(pitch);
  return ([x, y, z]: Point): Point => {
    const depth = z * c - x * s;
    const scale = (zoom * 1000) / (1000 - depth * v - y * h);
    return [(x * c + z * s) * scale, (depth * h - y * v) * scale, scale];
  };
}
const tau = Math.PI * 2;
function polar(angle: number, r: number, y = 0, offset = 0): Point {
  return [Math.sin(angle) * r + Math.cos(angle) * offset, y, Math.cos(angle) * r - Math.sin(angle) * offset];
}
function series(n: number, f: (i: number) => Point) {
  return Array.from({ length: n }, (_, i) => f(i));
}
const stars = series(1650, (i) => {
  const a = i * 2.39996;
  return polar(a, 12 + Math.sqrt(i) * 9, Math.sin(i * 313.4) * 145 + 55);
});
const graph = series(48, (i) => polar(i * 2.4, 48 + (i % 9) * 16, 105 + Math.sin(i * 12.31) * 68));
const red = "#ff4d4d",
  white = "#e6e9ee",
  steel = "#939eac";
export function paint(ctx: CanvasRenderingContext2D, progress: number, time: number, angle: number, tilt: number) {
  const memory = Math.max(0, 1 - Math.abs(progress - 2)),
    conflict = Math.max(0, 1 - Math.abs(progress - 4)),
    ship = Math.max(0, progress - 4);
  const plan = Math.max(0, 1 - Math.abs(progress - 3));
  const yaw = angle + 0.21 + progress * 0.43;
  const project = camera(
    yaw,
    0.49 + tilt + plan * 0.52 - memory * 0.15 + ship * 0.22,
    1 + memory * 0.08 + conflict * 0.12,
  );
  const path = (points: Point[], opacity: number, width = 0.8, color = steel, fill?: string) => {
    ctx.beginPath();
    for (const point of points) {
      const [x, y] = project(point);
      ctx.lineTo(x, y);
    }
    if (fill) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  function disc(p: Point, r: number, color: string, alpha: number) {
    const [x, y, scale] = project(p);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r * scale, 0, tau);
    ctx.fill();
  }
  function ring(radius: number, y: number, opacity: number, width = 0.7, color = steel, fill?: string) {
    path(
      series(121, (i) => polar((tau * i) / 120, radius, y)),
      opacity,
      width,
      color,
      fill,
    );
  }
  function light(p: Point, r: number, alpha: number) {
    const [x, y] = project(p);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "#ff3535");
    g.addColorStop(1, "#ff242400");
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Receding circular gantry and floor.
  for (let i = 0; i < 64; i++) {
    const a = (tau * i) / 64;
    path([polar(a, 100, -85), polar(a, 530, -85), polar(a, 530, 400)], 0.11);
  }
  for (let i = 0; i < 16; i++) ring(126 + i * 26, -85, 0.12);
  for (const y of [0, 9, 110, 120, 125, 240, 246]) ring(530, y, 0.09);
  const stride = ctx.canvas.clientWidth < 800 ? 3 : 1;
  for (let i = 0; i < stars.length; i += stride) {
    const p = stars[i];
    if (p) disc(p, i % 17 === 0 ? 1 : 0.52, white, 0.24 + 0.17 * Math.cos(time * 0.7 + i));
  }
  for (let i = 0; i < 9; i++) ring(150 + i * 3, -79 + i * 6, 0.33);
  for (let i = 0; i < 100; i++) {
    const a = (i * tau) / 100;
    path([polar(a, 150, -79), polar(a, 175, -30), polar(a, 208, -17)], 0.28);
  }
  for (const y of [-24, -21, -14, -8, -5]) ring(211, y, 0.55);
  ring(211, 0, 0.87, 1, white, "#0b0d10");
  for (const r of [41, 46, 52, 68, 70, 100, 127, 132, 168, 170, 193, 202, 205]) ring(r, 1, 0.48);
  for (let i = 0; i < 180; i++) {
    const a = (tau * i) / 180;
    path([polar(a, 192), polar(a, i % 5 === 0 ? 205 : 197)], 0.67, 0.8, white);
    if (i % 6 === 0) path([polar(a, 53), polar(a, 168)], 0.25);
  }
  const stations = series(5, (i) => [i, (i * tau) / 5, project(polar((i * tau) / 5, 180))[2]]).sort(
    (a, b) => a[2] - b[2],
  );
  function station(index: number, a: number) {
    const p = (r: number, y: number, x: number) => polar(a, r, y, x);
    const active = progress < 0.1 || progress > 1 || progress * 6 > index;
    const ink = conflict > 0.42 && index < 2 ? red : white;
    const level = active ? 0.84 : 0.24;
    const box = (r: number, y: number, w: number, h: number, slant: number) => {
      const at = (x: number, t: number) => p(r + slant * t, y + h * t, x * w);
      path([at(-1, 0), at(1, 0), at(1, 1), at(-1, 1), at(-1, 0)], level, 1, ink, "#0b0e12");
    };
    box(176, 0, 46, 6, 34);
    for (let i = -6; i <= 6; i++) path([p(179, 1, i * 6), p(205, 5, i * 6)], 0.4);
    box(196, 5, 7, 22, 0);
    box(200, 20, 46, 54, 9);
    box(196, 22, 44, 50, 9);
    box(195, 26, 40, 42, 8);
    for (let i = 0; i < 9; i++) {
      const row = (i + 1) / 10;
      const x = -33 + (i % 3) * 3;
      path(
        [p(195 + 8 * row, 26 + 42 * row, x), p(195 + 8 * row, 26 + 42 * row, x + 12 + ((i * 13 + index * 5) % 39))],
        level * 0.78,
        1.2,
        i === 7 ? ink : steel,
      );
    }
    for (let i = 0; i < 4; i++) path([p(196, 22, i * 2 + 25), p(205, 72, i * 2 + 25)], level * 0.32);
    disc(p(205, 76, 0), 2, ink, level);
    for (let i = 0; i < (index % 3) + 1; i++) {
      const t = time * 0.55 + (i * tau) / 3;
      const dot = p(207 + Math.sin(t) * 12, 90 + Math.sin(t) * 4, Math.cos(t) * 23);
      path([p(205, 76, 0), dot], 0.44);
      disc(dot, 2.2, white, 0.9);
    }
  }
  for (const [i, a, d] of stations) if (d < 1) station(i, a);
  for (const [i, a] of stations) {
    const ink = conflict > 0.3 && i < 2 ? red : white;
    const route = (u: number, offset = 0) =>
      polar(a, 177 - 161 * u, 5 + 60 * u + 15 * Math.sin(u * Math.PI), offset * Math.sin(u * Math.PI));
    for (const offset of [-4, 0, 4])
      path(
        series(33, (k) => route(k / 32, offset)),
        offset ? 0.23 : 0.7,
        offset ? 0.6 : 1,
        ink,
      );
    for (let j = 0; j < 24; j++) {
      const u = (time * 0.23 + i * 0.39 + j * 0.04167) % 1;
      disc(route(u, Math.sin(j * 3.7) * 5), j % 6 === 0 ? 1.95 : 0.8, ink, j % 6 === 0 ? 1 : 0.54);
    }
  }
  // The raised hub repeats the four contact points of the brand mark.
  for (let i = 0; i < 7; i++) ring(46 - i, 3 * i + 2, 0.6, 0.8, steel, "#111216");
  for (let i = 0; i < 4; i++) {
    const a = (tau * (i + 0.5)) / 4;
    disc(polar(a, 39, 21), 6, white, 0.95);
    path([polar(a, 37, 24), polar(a, 8, 65)], 0.57, 0.75, white);
  }
  ring(29, 22, 0.9, 1.8, white);
  for (let i = 0; i < 18; i++) ring(26 - i * 0.6, 24 + i * 2, 0.22, 0.6, red);
  light([0, 62, 0], 96, 0.36);
  const core: Point = [0, 66 + Math.sin(time) * 2, 0];
  disc(core, 13, red, 1);
  light(core, 32, 0.4);
  for (let i = 0; i < graph.length; i++) {
    const node = graph[i];
    if (!node) continue;
    const parent = graph[Math.floor((i - 1) / 2)] ?? core;
    path([parent, node], 0.17 + memory * 0.54, 0.7, white);
    disc(node, i % 5 === 0 ? 2.3 : 1.4, white, 0.47 + memory * 0.5);
  }
  for (const [i, a, d] of stations) if (d >= 1) station(i, a);
  if (plan > 0 || conflict > 0 || ship > 0) {
    const branch = plan + conflict + ship;
    for (const side of [-1, 1]) {
      const arc = series(33, (i) => polar(-yaw, 0, 65 + 4 * i, side * 70 * Math.sin((Math.PI * i) / 32)));
      path(arc, branch, 1.5, conflict > 0.4 ? red : white);
      for (const i of [0, 16, 32]) {
        const point = arc[i];
        if (point) disc(point, 4, conflict > 0.4 ? red : white, branch);
      }
    }
    if (conflict > 0) light([0, 193, 0], 42, conflict * 0.7);
    if (ship > 0) {
      const panel = (x: number, y: number) => polar(-yaw, 0, y, x);
      path(
        [panel(-82, 137), panel(82, 137), panel(82, 237), panel(-82, 237), panel(-82, 137)],
        ship,
        1.4,
        white,
        "rgba(17,19,24," + String(ship) + ")",
      );
      path([panel(-82, 220), panel(82, 220)], ship, 1);
      path([panel(-19, 182), panel(-4, 165), panel(28, 202)], ship, 3, white);
    }
  }
  ctx.globalAlpha = 1;
}
