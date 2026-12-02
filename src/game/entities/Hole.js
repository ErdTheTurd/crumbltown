import { clamp, normalize } from '../util.js';
import { WORLD } from '../palette.js';
import { DEFAULT_COSMETICS } from '../meta/catalog.js';
import { POWERUPS } from './powerups.js';

let holeIds = 1;

/** Soften after car tier (~35) so house tier (~63) still lands mid-round. */
const GROW_KNEE = 40;
const GROW_SPAN = 100;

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
    this._deathRadius = 24;
    this._respawnRadius = 24;
    this._protectUntil = 0;
    this._scoreAtPace = 0;
    this.eaten = 0;
    this.goldCoins = 0;
    this.swallows = 0;
    /** Round clock mirror (set by World each step) so buffs can read it without a back-reference. */
    this._now = 0;
    this._speedUntil = 0;
    this._magnetUntil = 0;
    this._shieldUntil = 0;
    this._growUntil = 0;
    /** Cosmetic item ids only (skin, puff, trail, tag). Never read by the sim. */
    this.cosmetics = DEFAULT_COSMETICS;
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
    this._deathRadius = this.radius;
    this._respawnRadius = this.radius;
    this._protectUntil = 0;
    this._scoreAtPace = 0;
    this.eaten = 0;
    this.goldCoins = 0;
    this.swallows = 0;
    this._now = 0;
    this._speedUntil = 0;
    this._magnetUntil = 0;
    this._shieldUntil = 0;
    this._growUntil = 0;
    this.cosmetics = DEFAULT_COSMETICS;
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
    // ~30% slower than the old 250→115 curve; slows further as the hole grows.
    let s = clamp(172 - this.radius * 0.55, 78, 172);
    if (this._speedUntil > this._now) s *= POWERUPS.speed.mult;
    return s;
  }

  growFromMass(mass, scale = 1) {
    const s = scale < 0 ? 0 : scale;
    // Calibrated to real-browser humans (prior sim was ~3–4× too fast vs playtest).
    // Target: obviously bigger by 8s, cars ~15–20s, houses ~45–50s.
    // Late game: tiny props give diminishing returns — bigger bites needed to keep growing.
    const r = this.targetRadius;
    const massNeed = Math.max(1, r * 0.2);
    const massFactor = mass >= massNeed ? 1 : 0.32 + 0.68 * (mass / massNeed);
    const scoreMul =
      r < 30 ? 2.9 : r < 40 ? 2.05 : r < 55 ? 1.45 : r < 75 ? 1.0 : r < 95 ? 0.7 : 0.45;
    this.score += Math.round(mass * scoreMul * massFactor * s);
    const ease = r < 28 ? 0.2 : r < 36 ? 0.17 : r < 48 ? 0.2 : r < 60 ? 0.15 : r < 85 ? 0.09 : 0.05;
    const k = Math.max(0, r - GROW_KNEE) / GROW_SPAN;
    const grow = (Math.sqrt(mass) * 0.32 * ease * massFactor * s) / (1 + k * k);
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

    let tvx = 0;
    let tvy = 0;
    // Softer ease-in so the slower top speed still feels smooth and mouse-led.
    let blend = 16;

    if (this.hasTarget) {
      // Use the raw cursor so inland intent isn't crushed by clamping the target
      // onto the same wall the hole is already sitting on.
      const dx = this.targetX - this.x;
      const dy = this.targetY - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 3) {
        tvx = 0;
        tvy = 0;
        blend = 18;
      } else {
        const arrive = Math.max(28, this.radius * 0.9);
        const desired = dist < arrive ? spd * (dist / arrive) : spd;
        tvx = (dx / dist) * desired;
        tvy = (dy / dist) * desired;
      }
    } else {
      tvx = this.inputX * spd;
      tvy = this.inputY * spd;
      blend = 14;
    }

    const eps = 0.75;
    const atL = this.x <= minX + eps;
    const atR = this.x >= maxX - eps;
    const atT = this.y <= minY + eps;
    const atB = this.y >= maxY - eps;
    const onWall = atL || atR || atT || atB;

    // Slide at full tangential speed; leave the wall at full inland speed.
    if (atL || atR) {
      if ((atL && tvx < 0) || (atR && tvx > 0)) {
        tvx = 0;
        if (Math.abs(tvy) > 1) tvy = Math.sign(tvy) * spd;
      } else if ((atL && tvx > 0) || (atR && tvx < 0)) {
        // Leaving: snap to desired so the hole doesn't "stick".
        blend = 60;
        const len = Math.hypot(tvx, tvy) || 1;
        tvx = (tvx / len) * spd;
        tvy = (tvy / len) * spd;
      }
    }
    if (atT || atB) {
      if ((atT && tvy < 0) || (atB && tvy > 0)) {
        tvy = 0;
        if (Math.abs(tvx) > 1) tvx = Math.sign(tvx) * spd;
      } else if ((atT && tvy > 0) || (atB && tvy < 0)) {
        blend = 60;
        const len = Math.hypot(tvx, tvy) || 1;
        tvx = (tvx / len) * spd;
        tvy = (tvy / len) * spd;
      }
    }

    const a = Math.min(1, blend * dt);
    this.vx = this.vx * (1 - a) + tvx * a;
    this.vy = this.vy * (1 - a) + tvy * a;
    if (onWall && blend >= 60) {
      // Instant leave — don't carry residual wall-parallel lag.
      this.vx = tvx;
      this.vy = tvy;
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;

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
