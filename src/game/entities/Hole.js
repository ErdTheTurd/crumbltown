import { clamp, normalize } from '../util.js';
import { WORLD } from '../palette.js';

let holeIds = 1;

export function resetHoleIds() {
  holeIds = 1;
}

export class Hole {
  constructor() {
    this.id = 0;
    this.isHole = true;
    this.name = '';
    this.isPlayer = false;
    this.botType = null;
    this.colorIndex = 0;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.radius = 22;
    this.targetRadius = 22;
    this.score = 0;
    this.alive = true;
    this.squash = 1;
    this.squashT = 0;
    this.inputX = 0;
    this.inputY = 0;
    this._cells = null;
    this._qStamp = 0;
    this._aiTimer = 0;
    this._aiTx = 0;
    this._aiTy = 0;
    this._fear = 0;
    this._hunt = 0;
  }

  spawn(opts) {
    this.id = holeIds++;
    this.name = opts.name;
    this.isPlayer = !!opts.isPlayer;
    this.botType = opts.botType || null;
    this.colorIndex = opts.colorIndex | 0;
    this.x = opts.x;
    this.y = opts.y;
    this.vx = 0;
    this.vy = 0;
    this.radius = opts.radius || 22;
    this.targetRadius = this.radius;
    this.score = 0;
    this.alive = true;
    this.squash = 1;
    this.squashT = 0;
    this.inputX = 0;
    this.inputY = 0;
    this._aiTimer = 0;
    this._aiTx = this.x;
    this._aiTy = this.y;
    this._fear = 0;
    this._hunt = 0;
    return this;
  }

  setInput(dx, dy) {
    const n = normalize(dx, dy);
    this.inputX = n.x;
    this.inputY = n.y;
  }

  maxSpeed() {
    // Slightly slower overall so farming doesn't clear streets in 20s
    return clamp(185 - this.radius * 0.4, 85, 185);
  }

  growFromMass(mass) {
    // Score still rewards gulps; radius grows slowly so buildings arrive mid/late round.
    this.score += Math.round(mass * 6);
    const r = this.targetRadius;
    const ease = r < 36 ? 0.72 : r < 55 ? 0.55 : r < 75 ? 0.42 : 0.32;
    const grow = Math.sqrt(mass) * 0.62 * ease;
    this.targetRadius += grow;
    this.squash = Math.min(this.squash, 0.9);
    this.squashT = 0.12;
  }

  updateMotion(dt) {
    if (!this.alive) return;
    const spd = this.maxSpeed();
    const ax = this.inputX * spd;
    const ay = this.inputY * spd;
    this.vx = this.vx * 0.82 + ax * 0.18;
    this.vy = this.vy * 0.82 + ay * 0.18;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    // Keep holes inside the town fence, not parked in the outer void
    const margin = Math.max(this.radius * 0.65, 48);
    this.x = clamp(this.x, margin, WORLD.width - margin);
    this.y = clamp(this.y, margin, WORLD.height - margin);

    const dr = this.targetRadius - this.radius;
    this.radius += dr * Math.min(1, 3.8 * dt);

    if (this.squashT > 0) {
      this.squashT -= dt;
      this.squash = lerpToward(this.squash, 1, 14 * dt);
      if (this.squashT <= 0) this.squash = 1;
    } else {
      this.squash = lerpToward(this.squash, 1, 10 * dt);
    }
  }
}

function lerpToward(a, b, t) {
  return a + (b - a) * Math.min(1, t);
}
