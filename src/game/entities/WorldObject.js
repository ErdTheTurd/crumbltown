import { KINDS, VARIANTS } from './kinds.js';

let nextId = 1;

export function resetObjectIds() {
  nextId = 1;
}

/**
 * Static/swallowable city prop.
 * States: idle | wobbling | falling | gone
 *
 * Falling runs fallDepth 0 → 1: 0–0.5 tips over the rim toward the hole
 * center, 0.5–1 slides below the rim and sinks into the dark.
 */
export class WorldObject {
  constructor() {
    this.id = 0;
    this.kind = 'crumb';
    this.x = 0;
    this.y = 0;
    this.radius = 8;
    this.scale = 1;
    this.mass = 1;
    this.score = 5;
    this.alive = false;
    this.initial = false;
    this.state = 'idle';
    this.variant = 0;
    this.orient = 'h';
    this.sign = '';
    this.spriteKey = '';
    /** Footprint width (world x) and half depth (world y) — sort key is y + halfD */
    this.fw = 8;
    this.halfD = 4;
    this.key = 0;
    this.wobbleT = 0;
    this.wobbleHole = null;
    this.fallDepth = 0;
    this.fx0 = 0;
    this.fy0 = 0;
    this.fallDirX = 0;
    this.fallDirY = 0;
    this.spin = 0;
    this._cells = null;
    this._qStamp = 0;
  }

  /**
   * @param {string} kind
   * @param {number} x footprint center
   * @param {number} y footprint center
   * @param {() => number} rng
   * @param {{variant?:number, orient?:'h'|'v', sign?:string}} [opts]
   */
  spawn(kind, x, y, rng, opts) {
    const def = KINDS[kind];
    this.id = nextId++;
    this.kind = kind;
    this.x = x;
    this.y = y;
    this.scale = 1;
    this.radius = def.radius * this.scale;
    this.mass = def.mass;
    this.score = def.score;
    this.alive = true;
    this.state = 'idle';
    const vc = VARIANTS[kind] || 1;
    this.variant = opts && opts.variant != null ? opts.variant % vc : (rng() * vc) | 0;
    this.orient = (opts && opts.orient) || 'h';
    this.sign = (opts && opts.sign) || '';
    const d = this.orient === 'v' ? def.w : def.d;
    this.fw = (this.orient === 'v' ? def.d : def.w) * this.scale;
    this.halfD = (d * this.scale) / 2;
    this.key = y + this.halfD;
    this.spriteKey = `${kind}:${this.variant}:${this.orient}:${this.sign}`;
    this.wobbleT = 0;
    this.wobbleHole = null;
    this.fallDepth = 0;
    this.spin = 0;
    return this;
  }

  beginWobble(hole) {
    if (this.state !== 'idle') return;
    this.state = 'wobbling';
    this.wobbleHole = hole;
    this.wobbleT = 0;
  }

  beginFall(hole, rng) {
    this.state = 'falling';
    this.wobbleHole = hole;
    this.fallDepth = 0;
    this.fx0 = this.x;
    this.fy0 = this.y;
    const dx = hole.x - this.x;
    const dy = hole.y - this.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      this.fallDirX = rng() < 0.5 ? -1 : 1;
      this.fallDirY = 0;
    } else {
      this.fallDirX = dx / len;
      this.fallDirY = dy / len;
    }
    this.spin = (rng() < 0.5 ? -1 : 1) * (0.6 + rng() * 0.9);
  }
}
