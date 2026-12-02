import { PALETTE } from '../palette.js';

const MAX = 220;

/**
 * Fixed pool — no allocations while emitting during gameplay.
 */
export class ParticlePool {
  constructor() {
    this.items = new Array(MAX);
    for (let i = 0; i < MAX; i++) {
      this.items[i] = {
        alive: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0,
        size: 2,
        color: PALETTE.crumb[0],
        kind: 'puff',
      };
    }
    this._i = 0;
  }

  clear() {
    for (let i = 0; i < MAX; i++) this.items[i].alive = false;
  }

  _next() {
    for (let n = 0; n < MAX; n++) {
      const i = (this._i + n) % MAX;
      if (!this.items[i].alive) {
        this._i = (i + 1) % MAX;
        return this.items[i];
      }
    }
    const p = this.items[this._i];
    this._i = (this._i + 1) % MAX;
    return p;
  }

  gulp(x, y, radius, reduced) {
    const count = reduced ? 4 : 10 + ((radius / 8) | 0);
    for (let i = 0; i < count; i++) {
      const p = this._next();
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 90;
      p.alive = true;
      p.kind = 'puff';
      p.x = x + Math.cos(a) * radius * 0.4;
      p.y = y + Math.sin(a) * radius * 0.4;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp - 30;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.35;
      p.size = 2 + Math.random() * 4;
      p.color = PALETTE.crumb[(Math.random() * PALETTE.crumb.length) | 0];
    }
  }

  scorePop(x, y, text) {
    const p = this._next();
    p.alive = true;
    p.kind = 'score';
    p.x = x;
    p.y = y;
    // Drift out and up — stays clear of the name chip above the hole
    p.vx = 28 + Math.random() * 24;
    p.vy = -36 - Math.random() * 20;
    p.life = 0;
    p.maxLife = 0.75;
    p.size = 14;
    p.color = PALETTE.scorePop;
    p.text = text;
  }

  update(dt) {
    for (let i = 0; i < MAX; i++) {
      const p = this.items[i];
      if (!p.alive) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.alive = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'puff') {
        p.vx *= 0.92;
        p.vy *= 0.92;
      }
    }
  }
}
