import { clamp } from '../util.js';
import { WORLD } from '../palette.js';
import { DEFAULT_COSMETICS } from '../meta/catalog.js';
import { POWERUPS } from './powerups.js';

let holeIds = 1;

/** Soften after car tier (~35) so house tier (~55) lands well before 1 min. */
const GROW_KNEE = 44;
const GROW_SPAN = 104;

/** Playable margin from world border — strictly inside camera TOWN0-CAM_EDGE_MARGIN (46). */
export const HOLE_MIN_EDGE = 76;

export function resetHoleIds() {
  holeIds = 1;
}

export class Hole {
  constructor() {
    this.id = 0;
    this.isHole = true;
    this.name = '';
    this.isPlayer = false;
    this.isHuman = false;
    this.sid = '';
    /** -1 = FFA / solo; 0 = Red team; 1 = Blue team. */
    this.team = -1;
    this.botType = null;
    this.colorIndex = 0;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.radius = 24;
    this.targetRadius = 24;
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
    /** Bounded per-step nudge from sparse rim (world units/sec, frame-rate independent). */
    this._nudgeX = 0;
    this._nudgeY = 0;
    /** Visual cue when bumping an unswallowable building. */
    this._bumpT = 0;
    this._bumpAng = 0;
    this._tooBigAt = -9;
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
    /** Player-only upgrade/boost modifiers (null for bots). */
    this.mods = null;
    /** Cosmetic item ids only (skin, puff, trail, tag). Never read by the sim. */
    this.cosmetics = DEFAULT_COSMETICS;
  }

  spawn(opts) {
    this.id = opts.id != null ? opts.id : holeIds++;
    this.name = opts.name;
    this.isPlayer = !!opts.isPlayer;
    this.isHuman = opts.isHuman != null ? !!opts.isHuman : !!opts.isPlayer;
    this.sid = opts.sid || '';
    this.team = opts.team != null ? opts.team : -1;
    this.botType = opts.botType || null;
    this.colorIndex = opts.colorIndex | 0;
    this.x = opts.x;
    this.y = opts.y;
    this.vx = 0;
    this.vy = 0;
    this.radius = opts.radius || 24;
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
    this._nudgeX = 0;
    this._nudgeY = 0;
    this._bumpT = 0;
    this._bumpAng = 0;
    this._tooBigAt = -9;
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
    this.mods = opts.mods || null;
    this.cosmetics = DEFAULT_COSMETICS;
    return this;
  }

  /** Directional input for bots (and legacy). Preserves magnitude in 0..1; clamps > 1. */
  setInput(dx, dy) {
    this.hasTarget = false;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      this.inputX = 0;
      this.inputY = 0;
    } else if (len > 1) {
      this.inputX = dx / len;
      this.inputY = dy / len;
    } else {
      this.inputX = dx;
      this.inputY = dy;
    }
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
    // Raised ~15% early so opening movement feels snappy; eases smoothly with growth.
    let s = clamp(206 - this.radius * 0.52, 102, 206);
    if (this.mods && this.mods.speedMult) s *= this.mods.speedMult;
    if (this._speedUntil > this._now) s *= POWERUPS.speed.mult;
    return s;
  }

  growFromMass(mass, scale = 1) {
    const s = scale < 0 ? 0 : scale;
    // Unmistakable early growth: every few swallows visibly swells the hole!
    // Zero diminishing-return penalty on early props; gentle late taper so skyscrapers need real bites.
    const r = this.targetRadius;
    const massNeed = r < 48 ? 0 : (r - 48) * 0.28;
    const massFactor = massNeed <= 0 || mass >= massNeed ? 1 : 0.45 + 0.55 * (mass / massNeed);
    const scoreMul =
      r < 32 ? 3.2 : r < 46 ? 2.25 : r < 62 ? 1.55 : r < 84 ? 1.1 : r < 108 ? 0.85 : 0.6;
    this.score += Math.round(mass * scoreMul * massFactor * s);
    const ease =
      r < 34 ? 0.36 : r < 46 ? 0.28 : r < 62 ? 0.23 : r < 82 ? 0.17 : r < 106 ? 0.13 : 0.09;
    const k = Math.max(0, r - GROW_KNEE) / GROW_SPAN;
    const grow = (Math.sqrt(mass) * 0.42 * ease * massFactor * s) / (1 + k * k * 0.78);
    this.targetRadius += grow;
    // Outward gulp pulse so each swallow feels punchy and physical.
    this.squash = Math.min(this.squash, 0.88);
    this.squashT = 0.14;
  }

  updateMotion(dt) {
    if (!this.alive) return;
    const spd = this.maxSpeed();
    const minX = HOLE_MIN_EDGE;
    const maxX = WORLD.width - HOLE_MIN_EDGE;
    const minY = HOLE_MIN_EDGE;
    const maxY = WORLD.height - HOLE_MIN_EDGE;

    let tvx = 0;
    let tvy = 0;
    let blend = 16;

    if (this.hasTarget) {
      const dx = this.targetX - this.x;
      const dy = this.targetY - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 3) {
        tvx = 0;
        tvy = 0;
        blend = 18;
      } else {
        const arrive = Math.max(26, this.radius * 0.85);
        const desired = dist < arrive ? spd * (dist / arrive) : spd;
        tvx = (dx / dist) * desired;
        tvy = (dy / dist) * desired;
      }
    } else {
      tvx = this.inputX * spd;
      tvy = this.inputY * spd;
      blend = 14;
    }

    // Apply bounded sparse-rim nudge only when it won't fight strong deliberate input.
    tvx += this._nudgeX;
    tvy += this._nudgeY;
    const tlen = Math.hypot(tvx, tvy);
    if (tlen > spd) {
      tvx = (tvx / tlen) * spd;
      tvy = (tvy / tlen) * spd;
    }

    const eps = 1.5;
    const atL = this.x <= minX + eps;
    const atR = this.x >= maxX - eps;
    const atT = this.y <= minY + eps;
    const atB = this.y >= maxY - eps;

    // Clean, monotone wall handling:
    // - Aiming into a wall zeros ONLY the outward axis and slides smoothly along the edge.
    // - Aiming away from a wall responds immediately with zero residual wall-stick lag.
    let instantLeave = false;
    if (atL) {
      if (tvx < 0) tvx = 0;
      else if (tvx > 1) instantLeave = true;
    } else if (atR) {
      if (tvx > 0) tvx = 0;
      else if (tvx < -1) instantLeave = true;
    }
    if (atT) {
      if (tvy < 0) tvy = 0;
      else if (tvy > 1) instantLeave = true;
    } else if (atB) {
      if (tvy > 0) tvy = 0;
      else if (tvy < -1) instantLeave = true;
    }

    // When sliding parallel to an edge with outward component removed, preserve full slide speed.
    if ((atL || atR) && tvx === 0 && Math.abs(tvy) > 1 && Math.abs(tvy) < spd) {
      tvy = Math.sign(tvy) * spd;
    }
    if ((atT || atB) && tvy === 0 && Math.abs(tvx) > 1 && Math.abs(tvx) < spd) {
      tvx = Math.sign(tvx) * spd;
    }

    if (instantLeave) {
      this.vx = tvx;
      this.vy = tvy;
    } else {
      const a = Math.min(1, blend * dt);
      this.vx = this.vx * (1 - a) + tvx * a;
      this.vy = this.vy * (1 - a) + tvy * a;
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
    this.radius += dr * Math.min(1, 6.2 * dt);

    if (this._bumpT > 0) this._bumpT = Math.max(0, this._bumpT - dt);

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
