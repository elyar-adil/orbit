// Coordinates in the illustration's 360 × 112 design space.
const canvas = document.querySelector("#sky canvas, .welcome canvas");
const ctx = canvas.getContext("2d");
ctx.scale(canvas.width / 360, canvas.height / 112);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const still = () => reduced.matches || document.body.classList.contains("still");
document.addEventListener("motionchange", schedule);
const flock = [
  [35, 75, 0.34],
  [67, 48, 0.44],
  [92, 80, 0.54],
  [125, 56, 0.72],
  [153, 86, 0.41],
  [184, 49, 1],
  [221, 72, 0.58],
  [253, 34, 0.67],
  [283, 56, 0.39],
  [314, 22, 0.32],
].map(([x, y, size], i) => ({
  x,
  y,
  size,
  phase: i * 2.4,
  dx: 0,
  dy: 0,
  vx: 0,
  vy: 0,
}));

const body = new Path2D(
  "M-30 -6L-9 -4Q1 -6 10 -4Q19 -9 26 0Q20 -1 14 3Q8 7 -10 4L-30 6L-22 0Z",
);
const belly = new Path2D("M-30 6Q-16 0 3 1Q14 2 21 0Q14 7 -10 4Z");
function swallow(b, t) {
  const beat = Math.sin(t * (4.6 - b.size) + b.phase);
  const lift = still() ? 1 : 0.86 + 0.22 * beat;
  ctx.save();
  ctx.translate(b.x + b.dx, b.y + b.dy);
  ctx.rotate(-0.46 + Math.atan2(b.vy, 400) * 0.5);
  ctx.scale(b.size, b.size);
  ctx.globalAlpha = 0.28 + 0.72 * b.size;
  ctx.fillStyle = "#faf7f1";
  // Wings pivot at the shoulders. The head and forked tail stay rigid.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(1, side * lift);
    ctx.beginPath();
    ctx.moveTo(-9, 1);
    ctx.bezierCurveTo(-19, 10, -19, 22, -16, 30);
    ctx.bezierCurveTo(-11, 20, 6, 12, 10, 1);
    ctx.fill();
    ctx.restore();
  }
  ctx.fill(body);
  ctx.fillStyle = "#99989b";
  ctx.fill(belly);
  ctx.restore();
}

let pointer,
  frame,
  last,
  visible = false,
  time = 0;
function draw(now) {
  frame = 0;
  const dt = Math.min((now - last) / 1000 || 0, 0.04);
  last = now;
  if (!still()) time += dt;
  ctx.clearRect(0, 0, 360, 112);
  for (const b of flock) {
    const phase = time * 1.1 + b.phase;
    let x = 5 * Math.sin(phase),
      y = 4 * Math.cos(phase * 1.3);
    if (pointer) {
      const dx = b.x - pointer.x,
        dy = b.y - pointer.y;
      const distance = Math.hypot(dx, dy);
      const force = Math.max(0, 1 - distance / 90) ** 2;
      x += force * dx * 1.3;
      y += force * dy;
    }
    for (const axis of ["x", "y"]) {
      const d = "d" + axis,
        v = "v" + axis;
      const target = axis === "x" ? x : y;
      const margin = 34 * b.size;
      const min = margin - b[axis],
        max = (axis === "x" ? 360 : 112) - margin - b[axis];
      b[v] += ((target - b[d]) * 34 - b[v] * 8) * dt;
      b[d] = still()
        ? 0
        : Math.max(min, Math.min(max, b[d] + b[v] * dt));
      if (still()) b[v] = 0;
    }
    swallow(b, time);
  }
  if (!still()) schedule();
}
function schedule() {
  if (visible && !document.hidden && !frame) {
    frame = requestAnimationFrame(draw);
  }
}
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  if (!visible) pointer = null;
  schedule();
}).observe(canvas);
document.addEventListener("visibilitychange", schedule);
reduced.addEventListener("change", schedule);
function point(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) * 360) / r.width,
    y: ((e.clientY - r.top) * 112) / r.height,
  };
}
canvas.onpointermove = (e) => {
  pointer = point(e);
};
canvas.onpointerleave = canvas.onpointercancel = () => {
  pointer = null;
};
canvas.onpointerdown = (e) => {
  if (still()) return;
  const p = point(e);
  for (const b of flock) {
    const angle = Math.atan2(b.y - p.y, b.x - p.x);
    b.vx = 260 * Math.cos(angle);
    b.vy = 165 * Math.sin(angle);
  }
};
