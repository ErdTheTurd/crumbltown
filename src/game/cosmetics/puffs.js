import { mulberry32 } from '../util.js';

const DUST_TONES = ['#B8A68C', '#C9B8A0', '#8B7355'];

export const PUFF_FX = {
  dust: { tones: DUST_TONES, shape: 'blob', size: 1, lift: 1, gravity: 60, life: 1 },
  'dust-kick': { tones: DUST_TONES, shape: 'blob', size: 0.7, lift: 0.8, gravity: 70, life: 0.8 },
  leaves: { tones: ['#7A8B5C', '#B89A4A', '#C4785A', '#4F7A62'], shape: 'leaf', size: 1.15, lift: 1.05, gravity: 42, life: 1.25 },
  smoke: { tones: ['#D6CFC2', '#B3AB9D', '#E9E4DA'], shape: 'blob', size: 2.2, lift: 0.45, gravity: -8, life: 1.6 },
  confetti: { tones: ['#C9952A', '#B86B52', '#4F7A62', '#5A8490', '#E8DCC8'], shape: 'rect', size: 0.9, lift: 1.25, gravity: 80, life: 1.2 },
  crumbs: { tones: ['#C9B8A0', '#8B6B4A', '#E8DCC8'], shape: 'crumb', size: 0.7, lift: 0.5, gravity: 110, life: 0.7 },
  bubbles: { tones: ['#8EB8C4', '#B5D6DF', '#E8F4F7', '#D9C8E4'], shape: 'bubble', size: 1.05, lift: 0.75, gravity: -18, life: 1.35 },
  petals: { tones: ['#E8A8B4', '#F4CED4', '#D97B8A', '#FBF6EC'], shape: 'petal', size: 1.05, lift: 0.9, gravity: 32, life: 1.3 },
  sparks: { tones: ['#E0A030', '#D96830', '#F2D06B', '#B84A2A'], shape: 'spark', size: 0.85, lift: 1.35, gravity: 90, life: 0.9 },
  coins: { tones: ['#D9A938', '#C9952A', '#F0CC68'], shape: 'coin', size: 1.0, lift: 1.3, gravity: 115, life: 1.1 },
  stars: { tones: ['#E0B44C', '#FFF0B8', '#8EB8C4', '#D9A938'], shape: 'star', size: 1.1, lift: 1.1, gravity: 24, life: 1.35 },
  ink: { tones: ['#2A241F', '#4A4038', '#3B4A58'], shape: 'splat', size: 0.9, lift: 0.6, gravity: 100, life: 0.85 },
};

const cache = new Map();

export function puffSprites(fx) {
  let set = cache.get(fx);
  if (!set) {
    const def = PUFF_FX[fx] || PUFF_FX.dust;
    set = def.tones.map((tone, i) => paintPuff(def.shape, tone, i));
    cache.set(fx, set);
  }
  return set;
}

function paintPuff(shape, tone, i) {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const g = c.getContext('2d');
  const rng = mulberry32(31 + i * 17 + tone.charCodeAt(1));
  g.fillStyle = tone;
  if (shape === 'blob') {
    for (let k = 0; k < 5; k++) {
      g.globalAlpha = 0.35 + rng() * 0.3;
      g.beginPath();
      g.ellipse(10 + rng() * 12, 10 + rng() * 12, 5 + rng() * 5, 4 + rng() * 4, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  } else if (shape === 'leaf') {
    g.translate(16, 16);
    g.rotate(i * 0.9);
    g.globalAlpha = 0.92;
    g.beginPath();
    g.ellipse(0, 0, 11, 5.5, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(42,36,31,0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(-9, 0);
    g.lineTo(9, 0);
    g.stroke();
  } else if (shape === 'rect') {
    g.translate(16, 16);
    g.rotate(i * 0.9 + 0.3);
    g.fillRect(-6, -3, 12, 6);
  } else if (shape === 'bubble') {
    g.globalAlpha = 0.55;
    g.beginPath();
    g.arc(16, 16, 9, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 0.85;
    g.strokeStyle = '#3B5C6A';
    g.lineWidth = 1.4;
    g.stroke();
    g.fillStyle = '#FFFFFF';
    g.beginPath();
    g.ellipse(12.5, 12.5, 2.6, 1.5, -0.6, 0, Math.PI * 2);
    g.fill();
  } else if (shape === 'petal') {
    g.translate(16, 16);
    g.rotate(i * 1.1);
    g.beginPath();
    g.moveTo(0, -9);
    g.bezierCurveTo(7, -6, 7, 5, 0, 9);
    g.bezierCurveTo(-7, 5, -7, -6, 0, -9);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(130,62,74,0.35)';
    g.lineWidth = 1;
    g.stroke();
  } else if (shape === 'spark') {
    g.translate(16, 16);
    g.rotate(i * 0.7);
    g.beginPath();
    g.moveTo(0, -10);
    g.lineTo(3, 0);
    g.lineTo(0, 10);
    g.lineTo(-3, 0);
    g.closePath();
    g.fill();
  } else if (shape === 'coin') {
    g.beginPath();
    g.arc(16, 16, 8.5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#2A241F';
    g.lineWidth = 1.6;
    g.stroke();
    g.strokeStyle = '#8F6A1C';
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(16, 16, 5, 0, Math.PI * 2);
    g.stroke();
  } else if (shape === 'star') {
    g.translate(16, 16);
    g.rotate(i * 0.5);
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
      const r = k % 2 === 0 ? 10 : 4.2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(42,36,31,0.55)';
    g.lineWidth = 1.1;
    g.stroke();
  } else if (shape === 'splat') {
    g.beginPath();
    g.arc(16, 16, 5.5, 0, Math.PI * 2);
    g.fill();
    for (let k = 0; k < 5; k++) {
      const a = rng() * Math.PI * 2;
      const dist = 6 + rng() * 5;
      g.beginPath();
      g.arc(16 + Math.cos(a) * dist, 16 + Math.sin(a) * dist, 1.5 + rng() * 1.8, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rng() * 0.6;
      const r = 5 + rng() * 3;
      const px = 16 + Math.cos(a) * r;
      const py = 16 + Math.sin(a) * r * 0.8;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  }
  return c;
}

/** Draws one sprite centred at (x, y) with half-width `size`. */
export function drawPuffSample(ctx, fx, x, y, size, alpha = 1, index = 0) {
  const set = puffSprites(fx);
  const img = set[index % set.length];
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, x - size, y - size * 0.8, size * 2, size * 1.6);
  ctx.globalAlpha = 1;
}

/** Self-contained emitter for the shop preview; the game uses the world pool. */
export class PuffPreview {
  constructor() {
    this.items = [];
  }

  emit(fx, x, y, n, scale) {
    const def = PUFF_FX[fx] || PUFF_FX.dust;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (30 + Math.random() * 60) * scale;
      this.items.push({
        fx,
        x: x + Math.cos(a) * 14 * scale,
        y: y + Math.sin(a) * 6 * scale,
        z: 4 * scale,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * 0.5,
        vz: (40 + Math.random() * 60) * scale * def.lift,
        life: 0,
        max: (0.5 + Math.random() * 0.4) * def.life,
        size: (6 + Math.random() * 6) * scale * def.size,
        tone: (Math.random() * def.tones.length) | 0,
        g: def.gravity * scale,
      });
    }
    if (this.items.length > 220) this.items.splice(0, this.items.length - 220);
  }

  update(dt) {
    const items = this.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.life += dt;
      if (p.life >= p.max) {
        items.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vz -= p.g * dt;
      p.vx *= 1 - Math.min(1, 2.5 * dt);
      p.vy *= 1 - Math.min(1, 2.5 * dt);
    }
  }

  draw(ctx) {
    for (const p of this.items) {
      const t = p.life / p.max;
      const set = puffSprites(p.fx);
      const img = set[p.tone % set.length];
      const s = p.size * (1 + t * 0.9);
      ctx.globalAlpha = (1 - t) * 0.8;
      ctx.drawImage(img, p.x - s, p.y - p.z - s * 0.8, s * 2, s * 1.6);
    }
    ctx.globalAlpha = 1;
  }
}
