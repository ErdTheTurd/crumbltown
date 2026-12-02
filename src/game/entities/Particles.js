import { PUFF_FX } from '../cosmetics/puffs.js';

const MAX = 260;

/**
 * Fixed pool — no allocations while emitting during gameplay.
 * Particles live in world space with a height (z) so dust can rise
 * out of the hole and settle on the ground in the same 3/4 camera.
 */
export class ParticlePool {
  constructor() {
    this.items = new Array(MAX);
    for (let i = 0; i < MAX; i++) {
      this.items[i] = {
        alive: false,
        kind: 'dust',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 2,
        tone: 0,
        style: 'dust',
        g: 60,
        text: '',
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

  /** Kicked-up dirt where an object leaves the ground at the rim. */
  dust(x, y, r, count) {
    for (let i = 0; i < count; i++) {
      const p = this._next();
      const a = Math.random() * Math.PI * 2;
      const sp = 14 + Math.random() * 30;
      p.alive = true;
      p.kind = 'dust';
      p.x = x + Math.cos(a) * r * 0.4;
      p.y = y + Math.sin(a) * r * 0.3;
      p.z = 2;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
      p.vz = 18 + Math.random() * 26;
      p.life = 0;
      p.maxLife = 0.45 + Math.random() * 0.35;
      p.size = 3 + Math.random() * 3 + r * 0.06;
      p.style = 'dust';
      p.g = 60;
      p.tone = (Math.random() * PUFF_FX.dust.tones.length) | 0;
    }
  }

  /** Little puff kicked up off the rim on a gulp; `amount` 0..1 by bite size. */
  puff(x, y, r, amount, reduced, fx = 'dust') {
    const def = PUFF_FX[fx] || PUFF_FX.dust;
    const count = reduced ? 3 : Math.round((4 + Math.min(r, 120) / 20) * amount);
    for (let i = 0; i < count; i++) {
      const p = this._next();
      const a = Math.random() * Math.PI * 2;
      const sp = 12 + Math.random() * 18;
      p.alive = true;
      p.kind = 'dust';
      p.x = x + Math.cos(a) * r * 0.95;
      p.y = y + Math.sin(a) * r * 0.95;
      p.z = 1;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
      p.vz = (16 + Math.random() * 22) * def.lift;
      p.life = 0;
      p.maxLife = (0.35 + Math.random() * 0.3) * def.life;
      p.size = (3 + Math.random() * 3 + Math.min(r, 80) * 0.04) * def.size;
      p.style = fx;
      p.g = def.gravity;
      p.tone = (Math.random() * def.tones.length) | 0;
    }
  }

  /** Hand-drawn crumb flecks on the rim when something big goes in. */
  rimCrumbs(x, y, r, reduced) {
    const count = reduced ? 4 : 9;
    for (let i = 0; i < count; i++) {
      const p = this._next();
      const a = Math.random() * Math.PI * 2;
      const sp = 8 + Math.random() * 22;
      p.alive = true;
      p.kind = 'crumb';
      p.x = x + Math.cos(a) * r * (0.88 + Math.random() * 0.18);
      p.y = y + Math.sin(a) * r * (0.88 + Math.random() * 0.18);
      p.z = 2 + Math.random() * 6;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp * 0.7;
      p.vz = 22 + Math.random() * 28;
      p.life = 0;
      p.maxLife = 0.5 + Math.random() * 0.4;
      p.g = 75;
      p.size = 2.4 + Math.random() * 3.2 + Math.min(r, 90) * 0.03;
      p.tone = (Math.random() * 5) | 0;
    }
  }

  /** One drifting speck left behind a moving hole. */
  trail(x, y, r, fx) {
    const def = PUFF_FX[fx] || PUFF_FX.dust;
    const p = this._next();
    const a = Math.random() * Math.PI * 2;
    const sp = 6 + Math.random() * 10;
    p.alive = true;
    p.kind = 'dust';
    p.x = x + Math.cos(a) * r * 0.5;
    p.y = y + Math.sin(a) * r * 0.4;
    p.z = 1;
    p.vx = Math.cos(a) * sp;
    p.vy = Math.sin(a) * sp * 0.5;
    p.vz = (8 + Math.random() * 8) * def.lift;
    p.life = 0;
    p.maxLife = (0.45 + Math.random() * 0.25) * def.life;
    p.size = (2.4 + Math.random() * 1.6 + r * 0.03) * def.size;
    p.style = fx;
    p.g = def.gravity;
    p.tone = (Math.random() * def.tones.length) | 0;
  }

  scorePop(x, y, r, text) {
    const p = this._next();
    p.alive = true;
    p.kind = 'score';
    this._popSide = (this._popSide || 0) + 1;
    const side = this._popSide % 3;
    p.x = x + r * (0.2 + side * 0.2);
    p.y = y - side * 4;
    p.z = r * 0.7 + 14 + side * 10;
    p.vx = 8 + side * 6;
    p.vy = 0;
    p.vz = 58;
    p.life = 0;
    p.maxLife = 1.05;
    p.size = 1;
    p.text = text;
  }

  tooBigPop(x, y, r) {
    const p = this._next();
    p.alive = true;
    p.kind = 'warn';
    p.x = x;
    p.y = y;
    p.z = r * 0.65 + 16;
    p.vx = 0;
    p.vy = 0;
    p.vz = 40;
    p.life = 0;
    p.maxLife = 0.85;
    p.size = 1;
    p.text = 'Too big!';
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
      p.z += p.vz * dt;
      if (p.kind === 'dust' || p.kind === 'crumb') {
        const drag = 1 - Math.min(0.9, 3 * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.vz -= p.g * dt;
        if (p.z < 0 && p.vz < 0) {
          p.z = 0;
          p.vz = 0;
        }
      } else {
        p.vz *= 1 - Math.min(0.9, 2.5 * dt);
      }
    }
  }
}
