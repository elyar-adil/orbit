// Draw the night landscape in low resolution for crisp pixel edges.
const c = document.querySelector("canvas").getContext("2d");
let seed = 33;
function rand() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
function dot(x, y, color, w = 1, h = 1) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), w, h);
}
for (let i = 0; i < 180; i++) {
  let x = rand() * 320 + 20,
    y = rand() * 94 + 6;
  dot(x, y, rand() < 0.75 ? "#655988" : "#c8b5ff");
  if (i % 17 === 0) {
    dot(x - 2, y, "#a89acf", 5);
    dot(x, y - 3, "#cdbcf7", 1, 7);
  }
}
function ring(front) {
  for (let i = 0; i < 2400; i++) {
    let a = (i / 2400) * Math.PI + (front ? 0 : Math.PI),
      r = 49 + rand() * 8;
    let x = r * Math.cos(a),
      y = r * 0.18 * Math.sin(a);
    dot(
      180 + x * 0.93 + y * 0.36,
      43 - x * 0.36 + y * 0.93,
      rand() < 0.55 ? "#ab88ed" : "#e1caff",
    );
  }
}
ring(false);
for (let y = -27; y <= 27; y++)
  for (let x = -27; x <= 27; x++) {
    if (x * x + y * y > 730) continue;
    let light =
      Math.sqrt(730 - x * x - y * y) -
      x -
      y * 0.9 +
      rand() * 5 +
      Math.sin((y + x * 0.36) * 0.6) * 4;
    dot(
      180 + x,
      43 + y,
      [
        "#473179",
        "#65429e",
        "#855ac8",
        "#9f70e4",
        "#bd96ff",
        "#d5bcff",
        "#f3dcff",
      ][Math.max(0, Math.min(6, Math.floor(light / 9) + 1))],
    );
  }
ring(true);
for (let l = 0; l < 4; l++) {
  let noise = 0;
  for (let x = 0; x < 360; x++) {
    noise = noise * 0.92 + rand() * 3 - 1.5;
    let d = Math.abs(x - 180) / 180;
    let y = Math.floor(
      83 +
        l * 9 +
        Math.sin(x * 0.052 + l * 3) * 6 +
        noise +
        Math.sin(x * 0.14) * 2 -
        30 * d +
        Math.pow(d, 7) * 60,
    );
    let color = ["#645490", "#49396e", "#30264e", "#211c34"][l];
    dot(x, y, color, 1, Math.max(0, 112 - y));
    if (l >= 2 && rand() < 0.19 && d > 0.28) {
      let h = 6 + rand() * 27 * d;
      for (let j = 0; j < h; j++) {
        let w = Math.floor(j * 0.18 * rand() + 0.45);
        dot(x - w, y - h + j, color, w * 2 + 1);
      }
    }
  }
}
let fade = c.createLinearGradient(0, 83, 0, 112);
fade.addColorStop(0, "#11121600");
fade.addColorStop(1, "#111216");
dot(0, 82, fade, 360, 30);
