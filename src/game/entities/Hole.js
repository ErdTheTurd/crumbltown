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
    // bot scratch
    this._aiTimer = 0;
    this._aiTx = 0;
    this._aiTy = 0;
    this._fear = 0;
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
    return this;
  }

  setInput(dx, dy) {
    const n = normalize(dx, dy);
    this.inputX = n.x;
    this.inputY = n.y;
  }

  /** Speed slows slightly as hole grows — keeps late game readable. */
  maxSpeed() {
    return clamp(210 - this.radius * 0.35, 95, 210);
  }

  growFromMass(mass) {
    this.score += Math.round(mass * 8);
    // Early gulps feel chunky; taper so late game doesn't explode.
    const ease = this.targetRadius < 40 ? 1.35 : this.targetRadius < 80 ? 1.1 : 0.85;
    const grow = Math.sqrt(mass) * 1.25 * ease;
    this.targetRadius += grow;
    // Mild pulse only — avoid lingering oval squash while chain-gulping.
    this.squash = Math.min(this.squash, 0.88);
    this.squashT = 0.14;
  }

  updateMotion(dt) {
    if (!this.alive) return;
    const spd = this.maxSpeed();
    const ax = this.inputX * spd;
    const ay = this.inputY * spd;
    // light inertia
    this.vx = this.vx * 0.82 + ax * 0.18;
    this.vy = this.vy * 0.82 + ay * 0.18;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    const margin = this.radius * 0.5;
    this.x = clamp(this.x, margin, WORLD.width - margin);
    this.y = clamp(this.y, margin, WORLD.height - margin);

    // smooth radius toward target
    const dr = this.targetRadius - this.radius;
    this.radius += dr * Math.min(1, 4.5 * dt);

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
