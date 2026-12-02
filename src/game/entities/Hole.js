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
    /** Pointer-follow target (player). Null when no pointer. */
    this.hasTarget = false;
    this.targetX = 0;
    this.targetY = 0;
    this._cells = null;
    this._qStamp = 0;
    this._aiTimer = 0;
    this._aiTx = 0;
    this._aiTy = 0;
    this._fear = 0;
    this._hunt = 0;
    this._respawnAt = 0;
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
    this.hasTarget = false;
    this.targetX = this.x;
    this.targetY = this.y;
    this._aiTimer = 0;
    this._aiTx = this.x;
    this._aiTy = this.y;
    this._fear = 0;
    this._hunt = 0;
    this._respawnAt = 0;
    return this;
  }

  /** Directional input for bots (and legacy). Mag 0..1. */
  setInput(dx, dy) {
    this.hasTarget = false;
    const n = normalize(dx, dy);
    this.inputX = n.x;
    this.inputY = n.y;
  }

  /** Player: go to this world point. */
  setTarget(x, y) {
    this.hasTarget = true;
    this.targetX = x;
    this.targetY = y;
  }

  clearTarget() {
    this.hasTarget = false;
    this.inputX = 0;
    this.inputY = 0;
  }

  maxSpeed() {
    // Responsive chase — slightly faster so pointer tracking feels glued
    return clamp(230 - this.radius * 0.45, 110, 230);
  }

  growFromMass(mass, scale = 1) {
    const s = scale < 0 ? 0 : scale;
    this.score += Math.round(mass * 6 * s);
    const r = this.targetRadius;
    const ease = r < 36 ? 0.72 : r < 55 ? 0.55 : r < 75 ? 0.42 : 0.32;
    const grow = Math.sqrt(mass) * 0.62 * ease * s;
    this.targetRadius += grow;
    this.squash = Math.min(this.squash, 0.9);
    this.squashT = 0.12;
  }

  updateMotion(dt) {
    if (!this.alive) return;
    const spd = this.maxSpeed();
    const margin = Math.max(this.radius * 0.65, 48);
    const minX = margin;
    const maxX = WORLD.width - margin;
    const minY = margin;
    const maxY = WORLD.height - margin;

    if (this.hasTarget) {
      // Chase a reachable point — raw cursor may sit off-map near edges.
      const tx = clamp(this.targetX, minX, maxX);
      const ty = clamp(this.targetY, minY, maxY);
      const dx = tx - this.x;
      const dy = ty - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 3) {
        this.vx *= 0.35;
        this.vy *= 0.35;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
      } else {
        // Arrive: full speed until close, then ease in
        const arrive = Math.max(28, this.radius * 0.9);
        const desired = dist < arrive ? spd * (dist / arrive) : spd;
        const tvx = (dx / dist) * desired;
        const tvy = (dy / dist) * desired;
        // Snappy blend (~14/s) — not the old heavy inertia
        const a = Math.min(1, 14 * dt);
        this.vx = this.vx * (1 - a) + tvx * a;
        this.vy = this.vy * (1 - a) + tvy * a;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
      }
    } else {
      // Bot / directional path — still lighter than v1 inertia
      const ax = this.inputX * spd;
      const ay = this.inputY * spd;
      const a = Math.min(1, 10 * dt);
      this.vx = this.vx * (1 - a) + ax * a;
      this.vy = this.vy * (1 - a) + ay * a;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
    }

    // Soft walls: snap onto the playable rim and drop the outward slam so
    // pointing back into the map never has to fight accumulated wall velocity.
    if (this.x < minX) {
      this.x = minX;
      if (this.vx < 0) this.vx = 0;
    } else if (this.x > maxX) {
      this.x = maxX;
      if (this.vx > 0) this.vx = 0;
    }
    if (this.y < minY) {
      this.y = minY;
      if (this.vy < 0) this.vy = 0;
    } else if (this.y > maxY) {
      this.y = maxY;
      if (this.vy > 0) this.vy = 0;
    }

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
