import React, { useEffect, useRef } from 'react';
import { useMotionAllowed } from '../lib/theme.js';
import '../ledger.css';

/*
 * "Ledger" background: ruled lines with dot marks, like a page of a records book.
 * - Pointer: a soft lens bulges the lines around it; nearby dots grow and warm from maroon to gold.
 * - Click / tap (variant "full" only): a "stamp" ripple travels outward through the lines.
 * - Idle: the lines breathe very slightly.
 * Pauses while the tab is hidden. In the Classic look, or under prefers-reduced-motion, it draws one still frame.
 * Sits behind the page (fixed, pointer-events: none), so it never blocks clicks.
 */
const MAROON = [122, 31, 43];
const GOLD = [201, 162, 39];
const mix = (t) => MAROON.map((c, i) => Math.round(c + (GOLD[i] - c) * t)).join(',');

export function LedgerBackground({ variant = 'full' }) {
  const canvasRef = useRef(null);
  const still = !useMotionAllowed();

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const reduce = still;
    const coarse = matchMedia('(pointer: coarse)').matches;
    const calm = variant === 'calm';

    const GAP_Y = 34;
    const GAP_X = coarse ? 48 : 34;
    const STEP = 12;
    const LENS_R = calm ? 150 : 190;
    const LENS_PUSH = calm ? 14 : 26;
    const LINE_ALPHA = calm ? 0.05 : 0.075;
    const DOT_ALPHA = calm ? 0.14 : 0.22;

    let w = 0; let h = 0; let raf = 0; let lastMove = 0;
    const target = { x: -9999, y: -9999 };
    const lens = { x: -9999, y: -9999, k: 0 };
    const ripples = [];
    const p = { x: 0, y: 0, heat: 0 };

    function displace(x, y, t) {
      let dx = 0; let dy = 0; let heat = 0;
      if (lens.k > 0.001) {
        const vx = x - lens.x; const vy = y - lens.y; const d = Math.hypot(vx, vy);
        if (d < LENS_R && d > 0.001) {
          const f = 1 - d / LENS_R; const e = f * f * (3 - 2 * f);
          dx += (vx / d) * e * LENS_PUSH * lens.k;
          dy += (vy / d) * e * LENS_PUSH * lens.k;
          heat = e * lens.k;
        }
      }
      for (const r of ripples) {
        const vx = x - r.x; const vy = y - r.y; const d = Math.hypot(vx, vy) || 0.001;
        const band = (d - r.radius) / 46;
        if (band > -2 && band < 2) {
          const e = Math.exp(-band * band * 2) * r.life;
          dx += (vx / d) * e * 14; dy += (vy / d) * e * 14;
          heat = Math.max(heat, e * 0.9);
        }
      }
      if (!reduce) dy += Math.sin(x * 0.006 + t * 0.0006 + y * 0.01) * (calm ? 0.8 : 1.4);
      p.x = x + dx; p.y = y + dy; p.heat = heat;
      return p;
    }

    function draw(t) {
      ctx.clearRect(0, 0, w, h);
      const rows = Math.ceil(h / GAP_Y) + 1;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(122,31,43,${LINE_ALPHA})`;
      for (let r = 0; r < rows; r++) {
        const y0 = r * GAP_Y + GAP_Y / 2;
        ctx.beginPath();
        for (let x = -STEP; x <= w + STEP; x += STEP) {
          displace(x, y0, t);
          if (x === -STEP) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      for (let r = 0; r < rows; r++) {
        const y0 = r * GAP_Y + GAP_Y / 2;
        for (let x = (r % 2) * (GAP_X / 2); x <= w + GAP_X; x += GAP_X) {
          displace(x, y0, t);
          ctx.fillStyle = `rgba(${mix(Math.min(1, p.heat * 1.4))},${DOT_ALPHA + p.heat * 0.6})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, 1.1 + p.heat * 2.2, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (lens.k > 0.02 && !coarse && !calm) {
        ctx.strokeStyle = `rgba(201,162,39,${0.35 * lens.k})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(lens.x, lens.y, 14, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([2, 5]);
        ctx.beginPath(); ctx.arc(lens.x, lens.y, 22, t * 0.0015, t * 0.0015 + Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    function frame(t) {
      lens.x += (target.x - lens.x) * 0.12;
      lens.y += (target.y - lens.y) * 0.12;
      const active = target.x > -999 && t - lastMove < 2200;
      lens.k += ((active ? 1 : 0) - lens.k) * 0.06;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.radius += 6.5; r.life *= 0.985;
        if (r.life < 0.03 || r.radius > Math.hypot(w, h)) ripples.splice(i, 1);
      }
      draw(t);
      raf = document.hidden ? 0 : requestAnimationFrame(frame);
    }
    const start = () => { if (!raf && !reduce && !document.hidden) raf = requestAnimationFrame(frame); };

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduce) draw(0);
    }
    const onMove = (e) => {
      if (e.pointerType === 'touch') return;
      if (lens.x < -999) { lens.x = e.clientX; lens.y = e.clientY; }
      target.x = e.clientX; target.y = e.clientY; lastMove = performance.now();
    };
    const onLeave = () => { target.x = -9999; target.y = -9999; };
    const onDown = (e) => {
      if (reduce || calm) return;
      ripples.push({ x: e.clientX, y: e.clientY, radius: 0, life: 1 });
      if (ripples.length > 4) ripples.shift();
    };

    resize();
    start();
    window.addEventListener('resize', resize);
    if (!still) {
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerdown', onDown, { passive: true });
    }
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', start);
    };
  }, [variant, still]);

  return (
    <div className={`ledger-bg ledger-bg-${variant}`} aria-hidden="true">
      <div className="ledger-bg-wash" />
      <canvas ref={canvasRef} />
    </div>
  );
}
