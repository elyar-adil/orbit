'use strict';

// Real 3D orbit geometry projected through a small perspective camera onto a
// transparent Canvas 2D layer. The sculptural swallow behind it is artwork,
// not a live mesh. No external library, GPU requirement or tracking.
(() => {
  const hero = document.querySelector('[data-flight]');
  const canvas = hero?.querySelector('[data-orbit]');
  if (!hero || !canvas) return;
  const compact = matchMedia('(max-width: 760px), (max-aspect-ratio: 6/5)');
  const media = matchMedia('(prefers-reduced-motion: no-preference)');
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) return;
  let width = 0, height = 0, scale = 1, dpr = 1, centerX = 0, centerY = 0;
  let visible = true, frame = 0, last = 0, totalFrames = 0, totalDraw = 0;
  let targetX = 0, targetY = 0, cameraX = 0, cameraY = 0;
  const rings = [
    { radius: 1.67, tilt: 0.95, roll: -0.44, spin: 0.28, phase: 0.5 },
    { radius: 1.88, tilt: 1.16, roll: 0.42, spin: -0.20, phase: 2.2 },
    { radius: 1.22, tilt: 0.68, roll: -0.78, spin: 0.34, phase: 4.1 }
  ];
  const tau = Math.PI * 2;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const allowed = () => !compact.matches && media.matches && !navigator.connection?.saveData;
  function transformPoint(ring, angle) {
    // Tilt and roll each three-dimensional ring, then rotate the camera
    // about the x/y axes. Coordinates and perspective vary with true depth.
    let x = ring.radius * Math.cos(angle);
    let y = ring.radius * Math.sin(angle) * Math.cos(ring.tilt);
    let z = ring.radius * Math.sin(angle) * Math.sin(ring.tilt);
    const r = ring.roll;
    const rolled = x * Math.cos(r) - y * Math.sin(r);
    y = x * Math.sin(r) + y * Math.cos(r); x = rolled;
    const rx = -cameraY * 0.21, ry = cameraX * 0.26;
    const sy = y * Math.cos(rx) - z * Math.sin(rx);
    z = y * Math.sin(rx) + z * Math.cos(rx); y = sy;
    const sx = x * Math.cos(ry) + z * Math.sin(ry);
    z = -x * Math.sin(ry) + z * Math.cos(ry); x = sx;
    const perspective = 5.1 / (5.1 - z);
    return { x: centerX + x * scale * perspective, y: centerY + y * scale * perspective, z, perspective };
  }
  function resize() {
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (!width || !height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    centerX = width * 0.725; centerY = height * 0.49;
    scale = Math.min(width * 0.23, height * 0.28);
  }
  function draw(now) {
    frame = 0;
    if (!allowed() || !visible || document.hidden) return;
    frame = requestAnimationFrame(draw);
    // Cap the art at 30fps; do not make the whole browser paint at 60/120Hz.
    if (now - last < 32) return;
    last = now;
    const started = performance.now();
    cameraX += (targetX - cameraX) * 0.1;
    cameraY += (targetY - cameraY) * 0.1;
    const progress = clamp(-hero.getBoundingClientRect().top / Math.max(1, height), 0, 1);
    hero.style.setProperty('--camera-x', `${cameraX * 9}px`);
    hero.style.setProperty('--camera-y', `${cameraY * 7 + progress * 28}px`);
    hero.style.setProperty('--camera-rx', `${cameraY * -1.5}deg`);
    hero.style.setProperty('--camera-ry', `${cameraX * 1.8}deg`);
    context.clearRect(0, 0, width, height);
    context.lineWidth = 0.9;
    const lights = [];
    for (const ring of rings) {
      context.beginPath();
      for (let i = 0; i <= 64; i++) {
        const p = transformPoint(ring, i / 64 * tau);
        if (i === 0) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y);
      }
      context.strokeStyle = 'rgba(142,174,255,.15)';
      context.stroke();
      for (let i = 0; i < 2; i++) {
        const point = transformPoint(ring, now * 0.001 * ring.spin + ring.phase + i * Math.PI);
        lights.push(point);
      }
    }
    lights.sort((a, b) => a.z - b.z);
    for (const p of lights) {
      const size = 3.2 * p.perspective, glow = size * 3.2;
      const halo = context.createRadialGradient(p.x, p.y, 0, p.x, p.y, glow);
      halo.addColorStop(0, 'rgba(219,233,255,.92)');
      halo.addColorStop(.28, 'rgba(116,166,255,.5)');
      halo.addColorStop(1, 'rgba(53,93,255,0)');
      context.fillStyle = halo; context.beginPath(); context.arc(p.x, p.y, glow, 0, tau); context.fill();
      const pearl = context.createRadialGradient(p.x - size * .3, p.y - size * .4, .1, p.x, p.y, size);
      pearl.addColorStop(0, '#ffffff'); pearl.addColorStop(.32, '#b6d0ff'); pearl.addColorStop(.81, '#3557dc'); pearl.addColorStop(1, '#16236d');
      context.fillStyle = pearl; context.beginPath(); context.arc(p.x, p.y, size, 0, tau); context.fill();
    }
    totalFrames++; totalDraw += performance.now() - started;
    if (totalFrames === 1 || totalFrames % 15 === 0) {
      canvas.dataset.frames = String(totalFrames);
      canvas.dataset.drawMs = (totalDraw / totalFrames).toFixed(3);
    }
  }
  function update() {
    if (allowed() && visible && !document.hidden) {
      if (!frame) {
        resize();
        canvas.dataset.motion = 'active';
        frame = requestAnimationFrame(draw);
      }
    } else {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; canvas.dataset.motion = 'static';
      context.clearRect(0, 0, width, height);
      for (const property of ['--camera-x', '--camera-y', '--camera-rx', '--camera-ry']) hero.style.removeProperty(property);
    }
  }
  hero.addEventListener('pointermove', event => {
    if (!allowed() || event.pointerType === 'touch') return;
    const rect = hero.getBoundingClientRect();
    targetX = clamp((event.clientX - rect.left) / rect.width * 2 - 1, -1, 1);
    targetY = clamp((event.clientY - rect.top) / rect.height * 2 - 1, -1, 1);
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { targetX = 0; targetY = 0; });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting && entry.intersectionRatio > 0.001; update(); }, { threshold: [0, 0.001] }).observe(hero);
  }
  media.addEventListener('change', update);
  compact.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  window.addEventListener('resize', () => { if (allowed()) resize(); update(); }, { passive: true });
  update();
})();
