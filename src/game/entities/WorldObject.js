import { KINDS, VARIANTS } from './kinds.js';

let nextId = 1;

export function resetObjectIds() {
  nextId = 1;
}

/**
 * Static/swallowable city prop with lightweight rigid-body tip-and-fall state.
 * States: idle | wobbling | tipping | falling | gone
 *
 * No suction: nothing is pulled sideways toward the hole.
 * - Footprint mostly/fully over the opening → straight drop (quick sink + shrink).
 * - Partial rim overhang → lean-and-tip, then gravity drop.
 * - Too big for the opening → never falls.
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
    /** Footprint width (world x), half depth (world y), and visual height. */
    this.fw = 8;
    this.halfD = 4;
    this.height = 12;
    this.key = 0;

    // Rim-edge wobble / partial-overhang catch state
    this.wobbleT = 0;
    this.wobbleHole = null;
    this.tipAngle = 0;
    this.tipVel = 0;
    this.overhang = 0;

    // Committed tip lean (~250–400ms) before the gravity drop — must be readable at real speed.
    this.tipCommitT = 0;
    this.tipCommitDur = 0.32;
    this.tipTargetAngle = 0;

    // Rigid-body tip-and-drop state (zero horizontal suction!)
    this._earlyGulp = false;
    this.dropMode = 'tip'; // 'tip' | 'straight'
    this.fallDepth = 0; // normalized 0..1 depth into pit for clip/sort/darkness
    this.fallZ = 0; // vertical drop distance below ground (world units)
    this.vz = 0; // downward gravity velocity (world units/sec)
    this.vx = 0; // horizontal tumble velocity from tipping over the lip
    this.vy = 0;
    this.angle = 0; // rigid-body rotation around rim edge (radians)
    this.angVel = 0; // angular velocity (rad/sec)
    this.pivotOffX = 0; // rim pivot offset relative to prop center at tip start
    this.pivotOffY = 0;
    this.fx0 = 0;
    this.fy0 = 0;
    this.fallDirX = 0;
    this.fallDirY = 0;
    this.spin = 0;
    this.fallTime = 0;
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
    this.height = (def.h || 16) * this.scale;
    this.key = y + this.halfD;
    this.spriteKey = `${kind}:${this.variant}:${this.orient}:${this.sign}`;
    this.wobbleT = 0;
    this.wobbleHole = null;
    this.tipAngle = 0;
    this.tipVel = 0;
    this.overhang = 0;
    this.tipCommitT = 0;
    this.tipCommitDur = 0.32;
    this.tipTargetAngle = 0;
    this.dropMode = 'tip';
    this._earlyGulp = false;
    this.fallDepth = 0;
    this.fallZ = 0;
    this.vz = 0;
    this.vx = 0;
    this.vy = 0;
    this.angle = 0;
    this.angVel = 0;
    this.pivotOffX = 0;
    this.pivotOffY = 0;
    this.fallTime = 0;
    this.spin = 0;
    return this;
  }

  beginWobble(hole, overhang = 0.2) {
    this.wobbleHole = hole;
    this.overhang = overhang;
    if (this.state !== 'idle') return;
    this.state = 'wobbling';
    this.wobbleT = 0;
    this.tipAngle = 0;
    this.tipVel = 0;
  }

  /**
   * Commit to tipping over the rim: a readable lean (~250–400ms) before the drop.
   * Keeps the prop on the lip while the tilt angle grows so players SEE the tip.
   */
  beginTip(hole, rng) {
    if (this.state === 'tipping' || this.state === 'falling' || this.state === 'gone') return;
    this.state = 'tipping';
    this.wobbleHole = hole;
    this.tipCommitT = 0;
    // Bigger / heavier props tip a beat longer so the lean reads clearly.
    const sizeT = Math.min(0.12, this.radius / 420);
    this.tipCommitDur = 0.28 + sizeT + (rng ? rng() * 0.08 : 0.04);

    const dx = hole.x - this.x;
    const dy = hole.y - this.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      const a = rng ? rng() * Math.PI * 2 : 0;
      this.fallDirX = Math.cos(a);
      this.fallDirY = Math.sin(a);
    } else {
      this.fallDirX = dx / len;
      this.fallDirY = dy / len;
    }
    const footR = Math.min(this.fw * 0.45, Math.max(4, this.radius * 0.55));
    this.pivotOffX = this.fallDirX * footR;
    this.pivotOffY = this.fallDirY * Math.min(this.halfD, footR);
    const side = Math.abs(this.fallDirX) > 0.18 ? Math.sign(this.fallDirX) : (this.id & 1 ? 1 : -1);
    this.spin = side;
    // Target a clear, readable lean (~35–55°) before releasing into the pit.
    this.tipTargetAngle = side * (0.62 + Math.min(0.28, this.radius / 160));
    if (!this.tipAngle) this.tipAngle = side * 0.08;
    this.tipVel = side * 1.8;
    this.angle = this.tipAngle;
    this.angVel = 0;
    this.fallZ = 0;
    this.vz = 0;
  }

  /**
   * Enter physical tip-and-drop around the rim edge.
   * Starts from the committed tip lean, rotates over the rim edge, and
   * accelerates downward under gravity — kept slow enough to stay visible.
   */
  beginFall(hole, rng) {
    this.state = 'falling';
    this.dropMode = 'tip';
    this.wobbleHole = hole;
    this.fallDepth = 0;
    this.fallZ = 0;
    this.fallTime = 0;
    this.fx0 = this.x;
    this.fy0 = this.y;

    if (!this.fallDirX && !this.fallDirY) {
      const dx = hole.x - this.x;
      const dy = hole.y - this.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) {
        const a = rng ? rng() * Math.PI * 2 : 0;
        this.fallDirX = Math.cos(a);
        this.fallDirY = Math.sin(a);
      } else {
        this.fallDirX = dx / len;
        this.fallDirY = dy / len;
      }
    }

    // Rim pivot: bottom corner facing the hole opening so it tips ABOUT the rim edge.
    const footR = Math.min(this.fw * 0.45, Math.max(4, this.radius * 0.55));
    if (!this.pivotOffX && !this.pivotOffY) {
      this.pivotOffX = this.fallDirX * footR;
      this.pivotOffY = this.fallDirY * Math.min(this.halfD, footR);
    }

    // Gentle physical topple velocity over the lip (proportional to lean, never suction!).
    const len = Math.hypot(hole.x - this.x, hole.y - this.y);
    const toppleSpd = Math.min(42, 12 + Math.min(len, hole.radius * 0.65) * 0.4);
    this.vx = this.fallDirX * toppleSpd;
    this.vy = this.fallDirY * toppleSpd;
    this.vz = 8; // soft initial dip — gravity takes over after the visible tip

    const side = this.spin || (Math.abs(this.fallDirX) > 0.18 ? Math.sign(this.fallDirX) : 1);
    this.angle = this.tipAngle || this.tipTargetAngle || side * 0.35;
    this.angVel = side * (1.6 + (rng ? rng() * 0.9 : 0.4)) / (1 + this.radius / 110);
    this.spin = side;
  }

  /**
   * Footprint is mostly/fully over the opening — drop straight down immediately.
   * Quick sink + shrink, no rim lean, zero sideways pull.
   */
  beginStraightDrop(hole) {
    if (this.state === 'falling' || this.state === 'gone') return;
    this.state = 'falling';
    this.dropMode = 'straight';
    this.wobbleHole = hole;
    this.fallDepth = 0;
    this.fallZ = 1.5;
    this.fallTime = 0;
    this.fx0 = this.x;
    this.fy0 = this.y;
    this.fallDirX = 0;
    this.fallDirY = 0;
    this.pivotOffX = 0;
    this.pivotOffY = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 70; // snappy initial plunge
    this.tipAngle = 0;
    this.tipVel = 0;
    this.tipTargetAngle = 0;
    this.angle = 0;
    this.angVel = (this.id & 1 ? 1 : -1) * 0.35;
    this.spin = this.angVel >= 0 ? 1 : -1;
  }
}
