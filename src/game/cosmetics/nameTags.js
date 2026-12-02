import { PALETTE } from '../palette.js';

const INK = '#2A241F';
const PAPER = '#F2EBE0';

const LOOKS = {
  'tag:plain': { fill: PAPER, text: INK, stroke: null },
  'tag:ticket': { fill: '#FBF6EC', text: '#3B3128', stroke: INK, font: 600 },
  'tag:kraft': { fill: '#C9A67A', text: INK, stroke: INK, font: 600 },
  'tag:ribbon': { fill: '#4F7A62', text: PAPER, stroke: INK, font: 600 },
  'tag:chalk': { fill: '#3B4A44', text: PAPER, stroke: '#8B6548', font: 600 },
  'tag:stamp': { fill: 'rgba(246,239,226,0.96)', text: '#8F4F3C', stroke: '#B86B52', font: 700 },
};

/**
 * One name label as a bitmap. Shapes are drawn per tag style; the caller
 * caches the result by name, role, alert and tag id.
 */
export function renderNameTag({ name, isPlayer = false, botType = null, alert = false, tag = 'tag:plain', dpr = 1 }) {
  const look = LOOKS[tag] || LOOKS['tag:plain'];
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const fs = 13 * dpr;
  const font = `${look.font || 600} ${fs}px "Shantell Sans", sans-serif`;
  g.font = font;
  const tw = g.measureText(name).width;
  const padX = 8 * dpr;
  const dot = isPlayer ? 9 * dpr : 0;
  const extra = tag === 'tag:kraft' ? 8 * dpr : tag === 'tag:ribbon' ? 6 * dpr : 0;
  const w = Math.ceil(tw + padX * 2 + dot + extra) + 4;
  const ht = Math.ceil(21 * dpr) + 4;
  c.width = w;
  c.height = ht;

  const x = 2;
  const y = 2;
  const bw = w - 4;
  const bh = ht - 4;
  const yc = y + bh / 2;
  const lw = (isPlayer || alert ? 2.6 : 1.7) * dpr;

  let stroke = look.stroke || INK;
  if (!look.stroke) {
    if (isPlayer) stroke = PALETTE.mustard;
    else if (botType === 'hunter') stroke = PALETTE.brick;
    else if (botType === 'cautious') stroke = PALETTE.awning;
    else if (botType === 'farmer') stroke = PALETTE.moss;
  }

  tracePath(g, tag, x, y, bw, bh, yc, dpr);
  g.fillStyle = look.fill;
  g.fill();
  g.lineWidth = tag === 'tag:chalk' ? 3 * dpr : lw;
  g.strokeStyle = stroke;
  g.stroke();

  if (tag === 'tag:stamp') {
    g.lineWidth = 1 * dpr;
    g.strokeRect(x + 4 * dpr, y + 4 * dpr, bw - 8 * dpr, bh - 8 * dpr);
  }
  if (tag === 'tag:chalk') {
    g.strokeStyle = 'rgba(242,235,224,0.12)';
    g.lineWidth = 2 * dpr;
    g.beginPath();
    g.moveTo(x + bw * 0.2, y + bh * 0.8);
    g.lineTo(x + bw * 0.45, y + bh * 0.2);
    g.moveTo(x + bw * 0.6, y + bh * 0.9);
    g.lineTo(x + bw * 0.8, y + bh * 0.3);
    g.stroke();
  }
  if (tag === 'tag:kraft') {
    g.fillStyle = PAPER;
    g.beginPath();
    g.arc(x + padX * 0.7, yc, 2.4 * dpr, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1 * dpr;
    g.stroke();
  }
  if (isPlayer) {
    g.fillStyle = PALETTE.mustard;
    g.beginPath();
    g.arc(x + padX + 2 * dpr + (tag === 'tag:kraft' ? extra : 0), yc, 3 * dpr, 0, Math.PI * 2);
    g.fill();
  }

  g.font = font;
  g.fillStyle = look.text;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(name, x + padX + dot + extra, yc + dpr);
  return c;
}

function tracePath(g, tag, x, y, bw, bh, yc, dpr) {
  g.beginPath();
  if (tag === 'tag:ticket') {
    const r = 3 * dpr;
    const n = 4 * dpr;
    g.moveTo(x + r, y);
    g.lineTo(x + bw - r, y);
    g.arcTo(x + bw, y, x + bw, y + r, r);
    g.lineTo(x + bw, yc - n);
    g.arc(x + bw, yc, n, -Math.PI / 2, Math.PI / 2, true);
    g.lineTo(x + bw, y + bh - r);
    g.arcTo(x + bw, y + bh, x + bw - r, y + bh, r);
    g.lineTo(x + r, y + bh);
    g.arcTo(x, y + bh, x, y + bh - r, r);
    g.lineTo(x, yc + n);
    g.arc(x, yc, n, Math.PI / 2, -Math.PI / 2, true);
    g.lineTo(x, y + r);
    g.arcTo(x, y, x + r, y, r);
    g.closePath();
    return;
  }
  if (tag === 'tag:ribbon') {
    const n = 8 * dpr;
    g.moveTo(x, y);
    g.lineTo(x + bw, y);
    g.lineTo(x + bw - n, yc);
    g.lineTo(x + bw, y + bh);
    g.lineTo(x, y + bh);
    g.lineTo(x + n, yc);
    g.closePath();
    return;
  }
  const r = (tag === 'tag:stamp' ? 2 : tag === 'tag:chalk' ? 6 : 6) * dpr;
  g.moveTo(x + r, y);
  g.arcTo(x + bw, y, x + bw, y + bh, r);
  g.arcTo(x + bw, y + bh, x, y + bh, r);
  g.arcTo(x, y + bh, x, y, r);
  g.arcTo(x, y, x + bw, y, r);
  g.closePath();
}
