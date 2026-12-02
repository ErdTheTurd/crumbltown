import { PALETTE } from '../palette.js';

/** Shared illustration helpers — ink + wash, not flat icon fills. */
export function wash(ctx, pathFn, color, alpha = 0.35) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  pathFn();
  ctx.fill();
  ctx.restore();
}

export function ink(ctx, pathFn, width = 2.1, color = '#3A322C') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  pathFn();
  ctx.stroke();
  // soft under-stroke + thin top stroke for brushy ink
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = width * 1.55;
  ctx.strokeStyle = '#5A4A3A';
  pathFn();
  ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(0.8, width * 0.4);
  ctx.strokeStyle = '#1E1814';
  pathFn();
  ctx.stroke();
  ctx.restore();
}

export function fillInk(ctx, pathFn, fill, strokeW = 2) {
  ctx.fillStyle = fill;
  pathFn();
  ctx.fill();
  ink(ctx, pathFn, strokeW);
}

/** Irregular rounded rect path (no fill). */
export function wobbleRect(ctx, x, y, w, h, r, rng) {
  const j = () => (rng() - 0.5) * 1.8;
  ctx.beginPath();
  ctx.moveTo(x + r + j(), y + j());
  ctx.lineTo(x + w - r + j(), y + j());
  ctx.quadraticCurveTo(x + w + j(), y + j(), x + w + j(), y + r);
  ctx.lineTo(x + w + j(), y + h - r + j());
  ctx.quadraticCurveTo(x + w + j(), y + h + j(), x + w - r, y + h + j());
  ctx.lineTo(x + r + j(), y + h + j());
  ctx.quadraticCurveTo(x + j(), y + h + j(), x + j(), y + h - r);
  ctx.lineTo(x + j(), y + r + j());
  ctx.quadraticCurveTo(x + j(), y + j(), x + r, y);
  ctx.closePath();
}

export function blob(ctx, cx, cy, rx, ry, segs, wob, rng) {
  ctx.beginPath();
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const w = 1 + (rng() - 0.5) * wob;
    const x = cx + Math.cos(t) * rx * w;
    const y = cy + Math.sin(t) * ry * w;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function paperGrain(ctx, w, h, rng, alpha = 0.05) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rng() > 0.5 ? '#2A241F' : '#F2EBE0';
    ctx.fillRect(rng() * w, rng() * h, 1 + rng(), 1 + rng());
  }
  ctx.restore();
}

export function grassTuft(ctx, x, y, rng) {
  ctx.strokeStyle = PALETTE.grassDark;
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (rng() - 0.5) * 6, y - 4 - rng() * 5, x + (rng() - 0.5) * 8, y - 8 - rng() * 4);
    ctx.stroke();
  }
}

export function cobble(ctx, x, y, rng) {
  const rx = 4 + rng() * 5;
  const ry = 3 + rng() * 3;
  blob(ctx, x, y, rx, ry, 8, 0.15, rng);
  ctx.fillStyle = rng() > 0.5 ? '#C4B8A4' : '#B8AC98';
  ctx.fill();
  ink(ctx, () => blob(ctx, x, y, rx, ry, 8, 0.12, rng), 1);
}
