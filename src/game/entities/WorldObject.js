import { KINDS } from './kinds.js';

let nextId = 1;

export function resetObjectIds() {
  nextId = 1;
}

/**
 * Static/swallowable city prop. States: idle | wobbling | falling | gone
 * Tip/tumble via lightweight angular physics — no heavy engine.
 */
export class WorldObject {
  constructor() {
    this.id = 0;
    this.kind = 'crumb';
    this.x = 0;
    this.y = 0;
    this.radius = 8;
    this.mass = 1;
    this.score = 5;
    this.alive = false;
    this.state = 'idle';
    this.angle = 0;
    this.angularVel = 0;
    this.fallVx = 0;
    this.fallVy = 0;
    this.fallScale = 1;
    this.wobbleT = 0;
    this.wobbleAmp = 0;
    this.wobbleHole = null;
    this.variant = 0;
    this.sign = '';
    this.huePick = 0;
    this._cells = null;
    this._qStamp = 0;
  }

  spawn(kind, x, y, rng) {
    const def = KINDS[kind];
    this.id = nextId++;
    this.kind = kind;
    this.x = x;
    this.y = y;
    this.radius = def.radius * (0.92 + rng() * 0.16);
    this.mass = def.mass;
    this.score = def.score;
    this.alive = true;
    this.state = 'idle';
    this.angle = (rng() - 0.5) * 0.15;
    this.angularVel = 0;
    this.fallVx = 0;
    this.fallVy = 0;
    this.fallScale = 1;
    this.wobbleT = 0;
    this.wobbleAmp = 0;
    this.wobbleHole = null;
    this.variant = (rng() * 4) | 0;
    this.huePick = (rng() * 5) | 0;
    this.sign = pickSign(kind, rng);
    return this;
  }

  beginWobble(hole) {
    if (this.state !== 'idle') return;
    this.state = 'wobbling';
    this.wobbleHole = hole;
    this.wobbleT = 0;
    this.wobbleAmp = 0.12;
  }

  beginFall(hole, rng) {
    this.state = 'falling';
    this.wobbleHole = hole;
    const dx = this.x - hole.x;
    const dy = this.y - hole.y;
    const len = Math.hypot(dx, dy) || 1;
    this.fallVx = (-dx / len) * (40 + rng() * 60) + (rng() - 0.5) * 30;
    this.fallVy = (-dy / len) * (40 + rng() * 60) + (rng() - 0.5) * 30;
    this.angularVel = (rng() - 0.5) * 8;
    this.fallScale = 1;
  }
}

const SIGNS = [
  'Bean & Bun',
  'Nook Books',
  'Puddle Tea',
  'Mend It',
  'Sunny Soap',
  'Crumb Co.',
  'Hat Hatch',
  'Loop Yarn',
  'Fig & Fork',
  'Drift Maps',
  'Oak Post',
  'Little Latch',
];

function pickSign(kind, rng) {
  if (kind !== 'shop' && kind !== 'kiosk' && kind !== 'house') return '';
  return SIGNS[(rng() * SIGNS.length) | 0];
}
