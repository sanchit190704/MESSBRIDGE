import React, { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';

export const motionAllowed = () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  && !document.documentElement.dataset.motionPaused;

export function pointerDepth(event: PointerEvent<HTMLElement>, strength = 1) {
  if (event.pointerType !== 'mouse' || !motionAllowed()) return;
  const element = event.currentTarget;
  const box = element.getBoundingClientRect();
  element.style.setProperty('--pointer-x', String(((event.clientX - box.left) / box.width - .5) * strength));
  element.style.setProperty('--pointer-y', String(((event.clientY - box.top) / box.height - .5) * strength));
}

export function resetDepth(event: PointerEvent<HTMLElement>) {
  event.currentTarget.style.removeProperty('--pointer-x');
  event.currentTarget.style.removeProperty('--pointer-y');
}

export const magnetic = { onPointerMove: (event: PointerEvent<HTMLElement>) => pointerDepth(event), onPointerLeave: resetDepth };

type Particle = { x: number; y: number; vx: number; vy: number; phase: number; kind: number };

function targetPoints(text: string, count: number): Array<[number, number]> {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 110;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.fillStyle = '#fff';
  if (text === 'tiffin') {
    for (let row = 0; row < 4; row++) ctx.fillRect(132 - row * 2, 22 + row * 20, 96 + row * 4, 14);
    ctx.fillRect(167, 10, 26, 10);
  } else {
    ctx.font = 'bold 47px Georgia';
    ctx.textAlign = 'center';
    ctx.fillText(text, 180, 70, 345);
  }
  const alpha = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const points: Array<[number, number]> = [];
  for (let y = 0; y < 110; y += 3) {
    for (let x = 0; x < 360; x += 3) {
      if (alpha[(y * 360 + x) * 4 + 3] > 160) points.push([x / 360, y / 110]);
    }
  }
  return Array.from({ length: count }, (_, index) => points[Math.min(points.length - 1, Math.floor(index * points.length / count))] ?? [.5, .5]);
}

export function FoodParticles({ paused }: { paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = canvas?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !container || !ctx || paused) return;
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const touch = matchMedia('(pointer: coarse)').matches;
    const count = touch ? 22 : 110;
    const palette = ['#f5dfba', '#c4814b', '#a3a478', '#e8cfa8'];
    const targets = ['MessBridge', 'tiffin', 'Good Food'].map((text) => targetPoints(text, count));
    const particles: Particle[] = Array.from({ length: count }, (_, index) => ({
      x: .06 + Math.random() * .88, y: .07 + Math.random() * .86, vx: 0, vy: 0,
      phase: Math.random() * Math.PI * 2, kind: index % palette.length,
    }));
    const homes = particles.map(({ x, y }) => [x, y] as const);
    let width = 1;
    let height = 1;
    let pointer: [number, number] | null = null;
    let visible = false;
    let frame = 0;
    let previous = 0;
    const resize = () => {
      width = Math.max(1, canvas.clientWidth);
      height = Math.max(1, canvas.clientHeight);
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - previous < (touch ? 40 : 24)) return;
      const elapsed = Math.min(2, (now - previous) / 32 || 1);
      previous = now;
      ctx.clearRect(0, 0, width, height);
      const bounds = container.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, -bounds.top / bounds.height));
      const shape = touch || progress < .12 ? -1 : progress < .33 ? 0 : progress < .53 ? 1 : progress < .71 ? 2 : -1;
      for (const [index, part] of particles.entries()) {
        const home = homes[index];
        const target = targets[shape]?.[index];
        const x = target ? .06 + target[0] * .88 : home[0] + Math.sin(now / 1400 + part.phase) * .018;
        const y = target ? .24 + target[1] * .22 : home[1] + Math.cos(now / 2200 + part.phase) * .022;
        part.vx = (part.vx + (x - part.x) * .017 * elapsed) * .87;
        part.vy = (part.vy + (y - part.y) * .017 * elapsed) * .87;
        if (pointer) {
          const dx = part.x - pointer[0];
          const dy = part.y - pointer[1];
          const distance = Math.hypot(dx * width, dy * height);
          if (distance < 70) {
            const force = (1 - distance / 70) * .10;
            part.vx += dx * force;
            part.vy += dy * force;
          }
        }
        part.x = Math.max(.012, Math.min(.988, part.x + part.vx));
        part.y = Math.max(.012, Math.min(.988, part.y + part.vy));
        ctx.fillStyle = palette[part.kind];
        ctx.globalAlpha = (shape < 0 ? .27 : .47) + (index % 3) * .05;
        const px = part.x * width;
        const py = part.y * height;
        const angle = part.phase + Math.sin(now / 1600 + part.phase) * .32;
        ctx.beginPath();
        if (part.kind === 2) {
          const dx = 2.6 * Math.cos(angle);
          const dy = 2.6 * Math.sin(angle);
          ctx.moveTo(px - dx, py - dy);
          ctx.quadraticCurveTo(px - dy, py + dx, px + dx, py + dy);
          ctx.quadraticCurveTo(px + dy, py - dx, px - dx, py - dy);
        } else {
          ctx.ellipse(px, py, part.kind === 0 ? 2.4 : 1.05, part.kind === 3 ? .65 : .9, angle, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, width, height);
      if (visible && !document.hidden && !preference.matches) frame = requestAnimationFrame(draw);
    };
    const observe = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observe.observe(canvas);
    const size = new ResizeObserver(resize);
    size.observe(canvas);
    const move = (event: globalThis.PointerEvent) => {
      const bounds = canvas.getBoundingClientRect();
      pointer = [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
    };
    const leave = () => { pointer = null; };
    if (!touch) {
      container.addEventListener('pointermove', move);
      container.addEventListener('pointerleave', leave);
    }
    preference.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      cancelAnimationFrame(frame);
      observe.disconnect();
      size.disconnect();
      container.removeEventListener('pointermove', move);
      container.removeEventListener('pointerleave', leave);
      preference.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      ctx.clearRect(0, 0, width, height);
    };
  }, [paused]);
  return <canvas className="food-particles" aria-hidden="true" ref={canvasRef} />;
}

export function SkeletonCards() {
  return <div className="food-grid" aria-busy="true" aria-label="Loading messes">
    {[0, 1, 2].map((index) => <div className="food-card food-skeleton" aria-hidden="true" key={index} style={{ '--card-order': index } as CSSProperties}>
      <div /><span /><span />
    </div>)}
  </div>;
}
