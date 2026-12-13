/* Crisp 60fps Canvas 2D interactive prop animations for FlyChess NEXT
 * Supports: chicken, brick, water, tea, tomato, flower
 * Zero external image assets, Retina-sharp vector + particle rendering.
 */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInCubic = (t) => t * t * t;
  const easeOutBack = (t) => {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function arcPos(start, end, t, arcHeight) {
    const x = lerp(start.x, end.x, t);
    const y = lerp(start.y, end.y, t) - Math.sin(t * Math.PI) * arcHeight;
    return { x, y };
  }

  // ------------------------------------------------------------------ drawing helpers
  function drawStar(ctx, x, y, r, rot, fill, stroke) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.45;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(1.2, r * 0.14);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFeather(ctx, x, y, len, rot, alpha) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.quadraticCurveTo(0, -len * 0.34, len * 0.5, 0);
    ctx.quadraticCurveTo(0, len * 0.34, -len * 0.5, 0);
    ctx.fillStyle = '#fff9f0';
    ctx.fill();
    ctx.strokeStyle = '#e6d5c3';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-len * 0.45, 0);
    ctx.lineTo(len * 0.45, 0);
    ctx.strokeStyle = '#d9c2a8';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
  }

  function drawChickenSprite(ctx, x, y, sc, rot, wingPhase) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(sc, sc);

    // Tail feathers
    ctx.fillStyle = '#d92b2b';
    for (let i = -1; i <= 1; i++) {
      ctx.save();
      ctx.translate(22, -4);
      ctx.rotate(-0.45 + i * 0.28 + Math.sin(wingPhase) * 0.12);
      ctx.beginPath();
      ctx.ellipse(12, 0, 15, 5.5, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Body
    const bodyGrad = ctx.createRadialGradient(-4, -4, 4, 0, 4, 28);
    bodyGrad.addColorStop(0, '#ffffff');
    bodyGrad.addColorStop(0.7, '#f7eee4');
    bodyGrad.addColorStop(1, '#e3d0be');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.ellipse(2, 6, 25, 20, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ccb6a1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Wing (flapping)
    ctx.save();
    ctx.translate(4, 4);
    ctx.rotate(Math.sin(wingPhase) * 0.55 - 0.2);
    ctx.fillStyle = '#fff5eb';
    ctx.strokeStyle = '#d4bca4';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(4, 2, 14, 9, -0.25, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Head & neck
    ctx.fillStyle = '#d62828';
    ctx.beginPath();
    ctx.ellipse(-14, -10, 12, 13, -0.2, 0, TAU);
    ctx.fill();

    // Comb
    ctx.fillStyle = '#ef233c';
    ctx.beginPath();
    ctx.arc(-18, -24, 5.5, 0, TAU);
    ctx.arc(-12, -26, 6, 0, TAU);
    ctx.arc(-6, -23, 5, 0, TAU);
    ctx.fill();

    // Eye
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-17, -13, 5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#1d1d1f';
    ctx.beginPath();
    ctx.arc(-18, -13, 2.5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-19, -14, 1, 0, TAU);
    ctx.fill();

    // Beak
    ctx.fillStyle = '#ffb703';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-24, -10);
    ctx.lineTo(-34, -7);
    ctx.lineTo(-24, -3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Feet
    ctx.strokeStyle = '#e07a16';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, 24); ctx.lineTo(-7, 32);
    ctx.moveTo(8, 24); ctx.lineTo(10, 32);
    ctx.stroke();

    ctx.restore();
  }

  function drawBrickHalf(ctx, x, y, sc, rot, isLeft) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    const w = 24, h = 24;
    // Top face
    ctx.fillStyle = '#d96b43';
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, -h / 2);
    ctx.lineTo(w / 2 + 7, -h / 2 - 7);
    ctx.lineTo(-w / 2 + 7, -h / 2 - 7);
    ctx.closePath();
    ctx.fill();
    // Side face
    ctx.fillStyle = '#8c351c';
    ctx.beginPath();
    ctx.moveTo(w / 2, -h / 2);
    ctx.lineTo(w / 2 + 7, -h / 2 - 7);
    ctx.lineTo(w / 2 + 7, h / 2 - 7);
    ctx.lineTo(w / 2, h / 2);
    ctx.closePath();
    ctx.fill();
    // Front face
    ctx.fillStyle = '#b84a27';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#6e2612';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    // Crack edge
    ctx.strokeStyle = '#f2b89b';
    ctx.lineWidth = 1.6;
    const cx = isLeft ? w / 2 : -w / 2;
    ctx.beginPath();
    ctx.moveTo(cx, -h / 2);
    ctx.lineTo(cx + (isLeft ? -4 : 4), -4);
    ctx.lineTo(cx, 4);
    ctx.lineTo(cx + (isLeft ? -3 : 3), h / 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawFullBrick(ctx, x, y, sc, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    const w = 46, h = 24;
    // Top face
    ctx.fillStyle = '#de7148';
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, -h / 2);
    ctx.lineTo(w / 2 + 8, -h / 2 - 8);
    ctx.lineTo(-w / 2 + 8, -h / 2 - 8);
    ctx.closePath();
    ctx.fill();
    // Right face
    ctx.fillStyle = '#8a341b';
    ctx.beginPath();
    ctx.moveTo(w / 2, -h / 2);
    ctx.lineTo(w / 2 + 8, -h / 2 - 8);
    ctx.lineTo(w / 2 + 8, h / 2 - 8);
    ctx.lineTo(w / 2, h / 2);
    ctx.closePath();
    ctx.fill();
    // Front face
    ctx.fillStyle = '#bc4c28';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#6e2612';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    // Brick holes
    ctx.fillStyle = '#732914';
    ctx.beginPath();
    ctx.ellipse(-10, -h / 2 - 4, 5, 2.2, 0, 0, TAU);
    ctx.ellipse(12, -h / 2 - 4, 5, 2.2, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawTomato(ctx, x, y, r, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.15, 0, 0, r);
    grad.addColorStop(0, '#ff6b6b');
    grad.addColorStop(0.55, '#e62e2d');
    grad.addColorStop(1, '#9e1414');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, 2, r * 1.05, r * 0.92, 0, 0, TAU);
    ctx.fill();
    // Glossy highlight
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.34, -r * 0.25, r * 0.26, r * 0.14, -0.6, 0, TAU);
    ctx.fill();
    // Green calyx
    ctx.fillStyle = '#2d9d44';
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(0, -r * 0.72);
      ctx.rotate((i * TAU) / 5);
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.22, r * 0.14, r * 0.34, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawRose(ctx, x, y, r, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    // Stem
    ctx.strokeStyle = '#2b8a3e';
    ctx.lineWidth = Math.max(2.5, r * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, r * 0.4);
    ctx.quadraticCurveTo(r * 0.15, r * 1.1, -r * 0.1, r * 1.7);
    ctx.stroke();
    // Leaves
    ctx.fillStyle = '#37b24d';
    ctx.beginPath();
    ctx.ellipse(r * 0.35, r * 1.0, r * 0.34, r * 0.16, -0.4, 0, TAU);
    ctx.ellipse(-r * 0.3, r * 1.25, r * 0.3, r * 0.14, 0.5, 0, TAU);
    ctx.fill();
    // Rose petals layered
    const colors = ['#c9184a', '#e01e5a', '#ff4d6d', '#ff758f'];
    for (let layer = 0; layer < 4; layer++) {
      const count = 6 - layer;
      const lr = r * (0.92 - layer * 0.18);
      ctx.fillStyle = colors[layer];
      for (let i = 0; i < count; i++) {
        const a = (i * TAU) / count + layer * 0.5;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * lr * 0.32, Math.sin(a) * lr * 0.32, lr * 0.52, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawPetal(ctx, x, y, size, rot, color, alpha) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.bezierCurveTo(size * 0.9, -size * 0.5, size * 0.7, size * 0.8, 0, size);
    ctx.bezierCurveTo(-size * 0.7, size * 0.8, -size * 0.9, -size * 0.5, 0, -size);
    ctx.fill();
    ctx.restore();
  }

  function drawBucket(ctx, x, y, sc, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    // Handle
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -16, 18, Math.PI, 0);
    ctx.stroke();
    // Bucket body
    const g = ctx.createLinearGradient(-22, 0, 22, 0);
    g.addColorStop(0, '#2563eb');
    g.addColorStop(0.5, '#60a5fa');
    g.addColorStop(1, '#1d4ed8');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-22, -16);
    ctx.lineTo(22, -16);
    ctx.lineTo(16, 22);
    ctx.lineTo(-16, 22);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1e40af';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Rim
    ctx.fillStyle = '#bfdbfe';
    ctx.beginPath();
    ctx.ellipse(0, -16, 22, 6, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#1e40af';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  function drawTeapot(ctx, x, y, sc, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    // Handle
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(20, 0, 12, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.stroke();
    // Spout
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.moveTo(-18, 4);
    ctx.quadraticCurveTo(-34, 0, -38, -14);
    ctx.lineTo(-31, -16);
    ctx.quadraticCurveTo(-26, -6, -15, -6);
    ctx.closePath();
    ctx.fill();
    // Body
    const g = ctx.createRadialGradient(-6, -6, 4, 0, 2, 24);
    g.addColorStop(0, '#fef3c7');
    g.addColorStop(0.5, '#f59e0b');
    g.addColorStop(1, '#92400e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 2, 22, 18, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Lid
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.ellipse(0, -14, 13, 4.5, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -19, 3.8, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawTeacup(ctx, x, y, sc, fillRatio) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sc, sc);
    // Saucer
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 16, 28, 7, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    // Cup handle
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(17, 2, 8, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.stroke();
    // Cup body
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-18, -10);
    ctx.lineTo(18, -10);
    ctx.quadraticCurveTo(16, 15, 0, 15);
    ctx.quadraticCurveTo(-16, 15, -18, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Tea liquid inside
    if (fillRatio > 0.02) {
      ctx.fillStyle = '#d97706';
      ctx.beginPath();
      ctx.ellipse(0, -10 + (1 - fillRatio) * 6, 16, 4.5, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ 6 effect renderers
  const EFFECTS = {
    chicken: {
      duration: 2.1,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.58;
        const rand = seededRandom(item.seed);
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, item.end, p, 110 * s);
          const dir = item.end.x < item.start.x ? 1 : -1;
          // Trailing feathers
          for (let i = 0; i < 6; i++) {
            const fp = p - i * 0.065;
            if (fp > 0) {
              const fpos = arcPos(item.start, item.end, fp, 110 * s);
              drawFeather(ctx, fpos.x + (rand() - 0.5) * 18, fpos.y + i * 4, 15 * s, fp * 8 + i, 1 - i * 0.16);
            }
          }
          ctx.save();
          ctx.translate(pos.x, pos.y);
          ctx.scale(dir, 1);
          drawChickenSprite(ctx, 0, 0, (0.85 + 0.25 * Math.sin(p * Math.PI)) * s, Math.sin(p * 18) * 0.22, t * 32);
          ctx.restore();
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.75 ? 1 - (it - 0.75) / 0.25 : 1;
          ctx.save();
          ctx.globalAlpha = fade;
          // Impact ring
          if (it < 0.35) {
            const rp = it / 0.35;
            ctx.strokeStyle = `rgba(255, 196, 61, ${1 - rp})`;
            ctx.lineWidth = 4 * (1 - rp) * s;
            ctx.beginPath();
            ctx.arc(item.end.x, item.end.y, (18 + rp * 62) * s, 0, TAU);
            ctx.stroke();
          }
          // Burst of fluttering feathers
          for (let i = 0; i < 14; i++) {
            const ang = (i / 14) * TAU + rand() * 0.4;
            const spd = (45 + rand() * 75) * s;
            const fx = item.end.x + Math.cos(ang) * spd * easeOutCubic(it);
            const fy = item.end.y + Math.sin(ang) * spd * easeOutCubic(it) + it * it * 45 * s;
            drawFeather(ctx, fx, fy, (14 + rand() * 8) * s, ang + it * 5, fade * (1 - it * 0.35));
          }
          // Bouncing chicken
          const bounce = Math.abs(Math.sin(it * Math.PI * 3.5)) * (1 - it) * 28 * s;
          drawChickenSprite(ctx, item.end.x, item.end.y - bounce, 1.05 * s, Math.sin(it * 24) * 0.18, t * 28);
          ctx.restore();
        }
      },
    },

    brick: {
      duration: 2.0,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.52;
        const rand = seededRandom(item.seed);
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, item.end, p, 120 * s);
          drawFullBrick(ctx, pos.x, pos.y, (0.85 + 0.2 * Math.sin(p * Math.PI)) * s, p * TAU * 1.8);
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.72 ? 1 - (it - 0.72) / 0.28 : 1;
          ctx.save();
          ctx.globalAlpha = fade;
          // Shockwave
          if (it < 0.3) {
            const rp = it / 0.3;
            ctx.strokeStyle = `rgba(217, 107, 67, ${1 - rp})`;
            ctx.lineWidth = 5 * (1 - rp) * s;
            ctx.beginPath();
            ctx.arc(item.end.x, item.end.y, (16 + rp * 74) * s, 0, TAU);
            ctx.stroke();
          }
          // Two cracked brick halves tumbling away
          const drop = it * it * 90 * s;
          drawBrickHalf(ctx, item.end.x - (14 + it * 46) * s, item.end.y - 10 * s + drop, s, -0.3 - it * 2.4, true);
          drawBrickHalf(ctx, item.end.x + (14 + it * 46) * s, item.end.y - 10 * s + drop, s, 0.3 + it * 2.6, false);
          // Rubble shards
          for (let i = 0; i < 12; i++) {
            const ang = (i / 12) * TAU + rand() * 0.5;
            const dist = (25 + rand() * 65) * easeOutCubic(it) * s;
            const rx = item.end.x + Math.cos(ang) * dist;
            const ry = item.end.y + Math.sin(ang) * dist + it * it * 55 * s;
            ctx.fillStyle = i % 2 === 0 ? '#b84a27' : '#d96b43';
            ctx.fillRect(rx - 3 * s, ry - 3 * s, 6 * s, 5 * s);
          }
          // Orbiting dizzy stars above target
          for (let i = 0; i < 3; i++) {
            const a = it * TAU * 2.2 + (i * TAU) / 3;
            const sx = item.end.x + Math.cos(a) * 34 * s;
            const sy = item.end.y - 34 * s + Math.sin(a) * 11 * s;
            drawStar(ctx, sx, sy, 10 * s, a, '#fde047', '#ca8a04');
          }
          ctx.restore();
        }
      },
    },

    water: {
      duration: 2.0,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.45;
        const rand = seededRandom(item.seed);
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, { x: item.end.x + 38 * s, y: item.end.y - 44 * s }, p, 80 * s);
          drawBucket(ctx, pos.x, pos.y, 0.9 * s, lerp(0, -0.45, p));
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.72 ? 1 - (it - 0.72) / 0.28 : 1;
          ctx.save();
          ctx.globalAlpha = fade;
          // Tilting bucket pouring water
          const tilt = -0.45 - easeOutCubic(clamp(it * 2.2, 0, 1)) * 1.45;
          drawBucket(ctx, item.end.x + 36 * s, item.end.y - 42 * s, 0.95 * s, tilt);
          // Glossy water stream
          if (it < 0.75) {
            const sp = clamp(it / 0.25, 0, 1);
            const grad = ctx.createLinearGradient(item.end.x + 18 * s, item.end.y - 32 * s, item.end.x, item.end.y + 12 * s);
            grad.addColorStop(0, 'rgba(186, 230, 253, 0.95)');
            grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.9)');
            grad.addColorStop(1, 'rgba(2, 132, 199, 0.85)');
            ctx.strokeStyle = grad;
            ctx.lineWidth = (18 * (1 - it * 0.5)) * s;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(item.end.x + 18 * s, item.end.y - 34 * s);
            ctx.quadraticCurveTo(
              item.end.x - 4 * s,
              item.end.y - 16 * s,
              lerp(item.end.x + 14 * s, item.end.x - 2 * s, sp),
              lerp(item.end.y - 30 * s, item.end.y + 8 * s, sp)
            );
            ctx.stroke();
          }
          // Expanding splash ripples
          for (let r = 0; r < 2; r++) {
            const rp = clamp((it - r * 0.16) / 0.75, 0, 1);
            if (rp > 0) {
              ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - rp) * 0.85})`;
              ctx.lineWidth = 3.5 * (1 - rp) * s;
              ctx.beginPath();
              ctx.ellipse(item.end.x, item.end.y + 10 * s, (16 + rp * 64) * s, (8 + rp * 26) * s, 0, 0, TAU);
              ctx.stroke();
            }
          }
          // Water droplets
          for (let i = 0; i < 18; i++) {
            const ang = -Math.PI + rand() * Math.PI * 1.4 - 0.2;
            const dist = (20 + rand() * 70) * easeOutCubic(it) * s;
            const dx = item.end.x + Math.cos(ang) * dist;
            const dy = item.end.y + Math.sin(ang) * dist * 0.7 + it * it * 55 * s;
            ctx.fillStyle = i % 3 === 0 ? '#e0f2fe' : '#38bdf8';
            ctx.beginPath();
            ctx.arc(dx, dy, (3.2 + rand() * 3.8) * s * (1 - it * 0.4), 0, TAU);
            ctx.fill();
          }
          ctx.restore();
        }
      },
    },

    tea: {
      duration: 2.2,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.48;
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, { x: item.end.x + 42 * s, y: item.end.y - 46 * s }, p, 85 * s);
          drawTeapot(ctx, pos.x, pos.y, 0.9 * s, lerp(0, -0.25, p));
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.75 ? 1 - (it - 0.75) / 0.25 : 1;
          ctx.save();
          ctx.globalAlpha = fade;
          // Teacup at target
          const cupScale = easeOutBack(clamp(it * 3, 0, 1)) * 0.95 * s;
          drawTeacup(ctx, item.end.x - 4 * s, item.end.y + 12 * s, cupScale, clamp(it * 1.5, 0, 1));
          // Tilting teapot
          const tilt = -0.25 - Math.sin(clamp(it * 1.3, 0, 1) * Math.PI) * 0.55;
          drawTeapot(ctx, item.end.x + 42 * s, item.end.y - 44 * s, 0.92 * s, tilt);
          // Amber tea stream
          if (it > 0.08 && it < 0.72) {
            ctx.strokeStyle = 'rgba(217, 119, 6, 0.9)';
            ctx.lineWidth = 4.5 * s;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(item.end.x + 8 * s, item.end.y - 34 * s);
            ctx.quadraticCurveTo(item.end.x - 2 * s, item.end.y - 12 * s, item.end.x - 4 * s, item.end.y + 4 * s);
            ctx.stroke();
          }
          // Rising steam curls
          for (let i = 0; i < 3; i++) {
            const sp = (it * 1.4 + i * 0.33) % 1;
            const sx = item.end.x - 14 * s + i * 10 * s + Math.sin(sp * TAU) * 5 * s;
            const sy = item.end.y - 2 * s - sp * 42 * s;
            ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - sp) * 0.75})`;
            ctx.lineWidth = 2.5 * s;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.quadraticCurveTo(sx + 5 * s, sy - 8 * s, sx - 2 * s, sy - 16 * s);
            ctx.stroke();
          }
          ctx.restore();
        }
      },
    },

    tomato: {
      duration: 2.0,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.5;
        const rand = seededRandom(item.seed);
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, item.end, p, 105 * s);
          drawTomato(ctx, pos.x, pos.y, (20 + 5 * Math.sin(p * Math.PI)) * s, p * TAU * 2);
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.72 ? 1 - (it - 0.72) / 0.28 : 1;
          const pop = easeOutBack(clamp(it * 4, 0, 1));
          ctx.save();
          ctx.globalAlpha = fade;
          // Juicy splatter core
          ctx.fillStyle = '#dc2626';
          ctx.beginPath();
          const lobes = 9;
          for (let i = 0; i <= lobes * 4; i++) {
            const a = (i / (lobes * 4)) * TAU;
            const r = (24 + Math.sin(a * lobes) * 10 + Math.cos(a * 3) * 6) * pop * s;
            const px = item.end.x + Math.cos(a) * r;
            const py = item.end.y + Math.sin(a) * r + it * 10 * s;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          // Gloss highlight on splat
          ctx.fillStyle = 'rgba(255, 180, 180, 0.38)';
          ctx.beginPath();
          ctx.ellipse(item.end.x - 8 * s, item.end.y - 6 * s + it * 10 * s, 10 * pop * s, 5 * pop * s, -0.5, 0, TAU);
          ctx.fill();
          // Seeds
          ctx.fillStyle = '#fde68a';
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * TAU + 0.3;
            ctx.beginPath();
            ctx.ellipse(
              item.end.x + Math.cos(a) * 14 * pop * s,
              item.end.y + Math.sin(a) * 12 * pop * s + it * 10 * s,
              3 * s, 1.8 * s, a, 0, TAU
            );
            ctx.fill();
          }
          // Flying juice droplets
          for (let i = 0; i < 14; i++) {
            const ang = (i / 14) * TAU + rand() * 0.4;
            const dist = (26 + rand() * 58) * easeOutCubic(it) * s;
            ctx.fillStyle = i % 3 === 0 ? '#ef4444' : '#b91c1c';
            ctx.beginPath();
            ctx.arc(
              item.end.x + Math.cos(ang) * dist,
              item.end.y + Math.sin(ang) * dist + it * it * 38 * s,
              (3 + rand() * 3.5) * s * (1 - it * 0.3),
              0, TAU
            );
            ctx.fill();
          }
          ctx.restore();
        }
      },
    },

    flower: {
      duration: 2.2,
      render(ctx, item, t) {
        const s = item.scale;
        const flyDur = 0.55;
        const rand = seededRandom(item.seed);
        const petalColors = ['#ff4d6d', '#ff758f', '#ff8fa3', '#ffb3c1'];
        if (t < flyDur) {
          const p = t / flyDur;
          const pos = arcPos(item.start, item.end, p, 100 * s);
          for (let i = 0; i < 7; i++) {
            const pp = p - i * 0.055;
            if (pp > 0) {
              const ppos = arcPos(item.start, item.end, pp, 100 * s);
              drawPetal(ctx, ppos.x + (rand() - 0.5) * 18, ppos.y + i * 3, 7 * s, pp * 9 + i, petalColors[i % 4], 1 - i * 0.13);
            }
          }
          drawRose(ctx, pos.x, pos.y, 18 * s, Math.sin(p * 10) * 0.35);
        } else {
          const it = (t - flyDur) / (this.duration - flyDur);
          const fade = it > 0.72 ? 1 - (it - 0.72) / 0.28 : 1;
          ctx.save();
          ctx.globalAlpha = fade;
          // Soft pink bloom glow
          const glow = ctx.createRadialGradient(item.end.x, item.end.y, 4, item.end.x, item.end.y, 68 * s);
          glow.addColorStop(0, 'rgba(255, 117, 143, 0.45)');
          glow.addColorStop(1, 'rgba(255, 117, 143, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(item.end.x, item.end.y, 68 * s, 0, TAU);
          ctx.fill();
          // Swirling ring of roses & petals
          const ringR = (22 + easeOutCubic(it) * 34) * s;
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * TAU + it * 1.6;
            drawRose(ctx, item.end.x + Math.cos(a) * ringR, item.end.y + Math.sin(a) * ringR, 11 * s, a);
          }
          for (let i = 0; i < 14; i++) {
            const a = (i / 14) * TAU - it * 2.2 + rand() * 0.4;
            const d = (18 + rand() * 56) * easeOutCubic(it) * s;
            drawPetal(ctx, item.end.x + Math.cos(a) * d, item.end.y + Math.sin(a) * d + it * 24 * s, (6 + rand() * 4) * s, a + it * 4, petalColors[i % 4], fade);
          }
          // Sparkle stars
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * TAU + it * 2;
            const d = (28 + Math.sin(it * Math.PI) * 28) * s;
            drawStar(ctx, item.end.x + Math.cos(a) * d, item.end.y + Math.sin(a) * d, 6.5 * s, it * 4, '#fff3bf', '#fcc419');
          }
          ctx.restore();
        }
      },
    },
  };

  class MahjongEffects {
    constructor(canvas, { dpr = Math.min(2, global.devicePixelRatio || 1) } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.dpr = dpr;
      this.items = [];
      this.raf = 0;
      this.resize();
      if (typeof ResizeObserver !== 'undefined') {
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
      }
      this.ready = Promise.resolve(this);
    }

    resize() {
      const r = this.canvas.getBoundingClientRect();
      this.width = r.width || global.innerWidth;
      this.height = r.height || global.innerHeight;
      this.canvas.width = Math.max(1, Math.round(this.width * this.dpr));
      this.canvas.height = Math.max(1, Math.round(this.height * this.dpr));
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    point(v) {
      if (v instanceof Element) {
        const a = v.getBoundingClientRect();
        const b = this.canvas.getBoundingClientRect();
        return { x: a.left + a.width / 2 - b.left, y: a.top + a.height / 2 - b.top };
      }
      if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) throw Error('Invalid point');
      return { x: v.x, y: v.y };
    }

    async play(kind, { from, to, scale = 1, rate = 1 } = {}) {
      const effect = EFFECTS[kind];
      if (!effect) throw Error('Unknown effect: ' + kind);
      const start = this.point(from);
      const end = this.point(to);
      return new Promise((resolve) => {
        this.items.push({
          effect,
          start,
          end,
          scale,
          rate,
          seed: Math.floor(Math.random() * 1e9),
          beg: performance.now(),
          resolve,
        });
        if (!this.raf) this.raf = requestAnimationFrame((t) => this.tick(t));
      });
    }

    tick(now) {
      this.raf = 0;
      this.ctx.clearRect(0, 0, this.width, this.height);
      const next = [];
      for (const a of this.items) {
        const t = ((now - a.beg) / 1000) * a.rate;
        if (t >= a.effect.duration) {
          a.resolve({ finished: true });
          continue;
        }
        a.effect.render(this.ctx, a, t);
        next.push(a);
      }
      this.items = next;
      if (next.length) this.raf = requestAnimationFrame((t) => this.tick(t));
    }

    clear() {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      for (const a of this.items) a.resolve({ finished: false });
      this.items = [];
      this.ctx.clearRect(0, 0, this.width, this.height);
    }

    destroy() {
      this.clear();
      if (this.observer) this.observer.disconnect();
    }
  }

  global.MahjongEffects = MahjongEffects;
})(window);
