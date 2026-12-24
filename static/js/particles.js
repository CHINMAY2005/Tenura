// Ambient architectural background particles rendered on a fixed DPR-scaled canvas.
// Features gentle floating motion, soft twinkling, faint proximity links, and subtle cursor drift.

const PALETTE = [
  { rgb: '196, 106, 59', weight: 0.28 }, // Terracotta
  { rgb: '45, 106, 79', weight: 0.30 },  // Sage
  { rgb: '199, 156, 86', weight: 0.24 }, // Warm gold
  { rgb: '30, 50, 42', weight: 0.18 },   // Pine
];

function pickColor() {
  const r = Math.random();
  let acc = 0;
  for (const entry of PALETTE) {
    acc += entry.weight;
    if (r <= acc) return entry.rgb;
  }
  return PALETTE[0].rgb;
}

export function mountParticles(canvasEl) {
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return () => {};

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const state = {
    width: 0,
    height: 0,
    dpr: 1,
    particles: [],
    mouseX: -9999,
    mouseY: -9999,
    mouseActive: false,
    rafId: null,
    destroyed: false,
  };

  function makeParticle(randomY = true) {
    const rgb = pickColor();
    return {
      x: Math.random() * state.width,
      y: randomY ? Math.random() * state.height : state.height + 16,
      radius: 1.4 + Math.random() * 2.8,
      vx: (Math.random() - 0.5) * 0.22,
      vy: -(0.10 + Math.random() * 0.26),
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 0.35 + Math.random() * 0.45,
      swayAmp: 0.12 + Math.random() * 0.22,
      baseAlpha: 0.16 + Math.random() * 0.26,
      twinklePhase: Math.random() * Math.PI * 2,
      twinkleSpeed: 0.8 + Math.random() * 1.1,
      rgb,
    };
  }

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const changed = w !== state.width || h !== state.height || dpr !== state.dpr;
    if (!changed) return;

    state.width = w;
    state.height = h;
    state.dpr = dpr;
    canvasEl.width = Math.round(w * dpr);
    canvasEl.height = Math.round(h * dpr);
    canvasEl.style.width = `${w}px`;
    canvasEl.style.height = `${h}px`;

    const targetCount = Math.max(28, Math.min(68, Math.round((w * h) / 22000)));
    while (state.particles.length < targetCount) {
      state.particles.push(makeParticle(true));
    }
    if (state.particles.length > targetCount) {
      state.particles.length = targetCount;
    }
  }

  function drawFrame(now) {
    if (state.destroyed) return;
    const t = now * 0.001;
    const { width: w, height: h, dpr, particles } = state;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Update positions
    if (!reducedMotion) {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx + Math.sin(t * p.swaySpeed + p.swayPhase) * p.swayAmp;
        p.y += p.vy;

        // Gentle cursor repulsion for subtle ambient interactivity
        if (state.mouseActive) {
          const dx = p.x - state.mouseX;
          const dy = p.y - state.mouseY;
          const distSq = dx * dx + dy * dy;
          const influence = 130;
          if (distSq > 1 && distSq < influence * influence) {
            const dist = Math.sqrt(distSq);
            const push = (1 - dist / influence) * 0.55;
            p.x += (dx / dist) * push;
            p.y += (dy / dist) * push;
          }
        }

        if (p.y < -20) {
          p.y = h + 16;
          p.x = Math.random() * w;
        }
        if (p.x < -20) p.x = w + 16;
        if (p.x > w + 20) p.x = -16;
      }
    }

    // Subtle proximity connecting lines
    const linkDist = 115;
    const linkDistSq = linkDist * linkDist;
    ctx.lineWidth = 0.7;
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < linkDistSq) {
          const ratio = 1 - Math.sqrt(dSq) / linkDist;
          ctx.strokeStyle = `rgba(92, 118, 104, ${(ratio * 0.11).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    // Soft particle motes with delicate glow
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const pulse = reducedMotion ? 1 : 0.72 + 0.28 * Math.sin(t * p.twinkleSpeed + p.twinklePhase);
      const alpha = p.baseAlpha * pulse;

      ctx.fillStyle = `rgba(${p.rgb}, ${(alpha * 0.32).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * 2.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(${p.rgb}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reducedMotion) {
      state.rafId = requestAnimationFrame(drawFrame);
    }
  }

  function onPointerMove(e) {
    state.mouseX = e.clientX;
    state.mouseY = e.clientY;
    state.mouseActive = true;
  }

  function onPointerLeave() {
    state.mouseActive = false;
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerleave', onPointerLeave);

  if (reducedMotion) {
    drawFrame(performance.now());
  } else {
    state.rafId = requestAnimationFrame(drawFrame);
  }

  return () => {
    state.destroyed = true;
    if (state.rafId !== null) cancelAnimationFrame(state.rafId);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', onPointerLeave);
  };
}
