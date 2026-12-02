import { KINDS } from './kinds.js';

let nextId = 1;

export function resetObjectIds() {
  nextId = 1;
}

/**
 * Static/swallowable city prop.
 * States: idle | wobbling | falling | gone
 *
 * Falling uses fallDepth 0→1: tip at rim, slide inward, sink below ground.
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
    /** 0 at rim → 1 fully under the opening */
    this.fallDepth = 0;
    /** Tip lean toward hole (radians), layered on tumble */
    this.fallTip = 0;
    this.wobbleT = 0;
    this.wobbleAmp = 0;
    this.wobbleHole = null;
    this.variant = 0;
    this.sign = '';
    this.signShort = '';
    this.huePick = 0;
    /** Visual height for 2.5D sort / extrusion bias */
    this.height = 16;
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
    this.angle = (rng() - 0.5) * 0.2;
    this.angularVel = 0;
    this.fallVx = 0;
    this.fallVy = 0;
    this.fallScale = 1;
    this.fallDepth = 0;
    this.fallTip = 0;
    this.wobbleT = 0;
    this.wobbleAmp = 0;
    this.wobbleHole = null;
    this.variant = (rng() * 8) | 0;
    this.huePick = (rng() * 8) | 0;
    this.height = visualHeight(kind);
    const named = pickSign(kind, rng);
    this.sign = named.full;
    this.signShort = named.short;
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
    this.fallDepth = 0;
    this.fallScale = 1;
    const dx = hole.x - this.x;
    const dy = hole.y - this.y;
    const len = Math.hypot(dx, dy) || 1;
    // Tip over the rim toward the hole, then tumble
    this.fallTip = 0.4 + rng() * 0.5;
    this.angle = Math.atan2(dy, dx) * 0.55 + (rng() - 0.5) * 0.6;
    this.angularVel = (rng() - 0.5) * 12 + Math.sign(dx || 1) * (3 + rng() * 3);
    // Slide inward with a little sideways skid
    this.fallVx = (dx / len) * (70 + rng() * 50) + (rng() - 0.5) * 35;
    this.fallVy = (dy / len) * (70 + rng() * 50) + (rng() - 0.5) * 35;
  }
}

function visualHeight(kind) {
  const map = {
    crumb: 4,
    cone: 18,
    hydrant: 20,
    person: 28,
    bike: 14,
    bench: 12,
    kiosk: 36,
    tree: 48,
    car: 22,
    van: 28,
    house: 56,
    shop: 62,
    building: 110,
  };
  return map[kind] || 16;
}

const SHOP_SIGNS = [
  { full: 'Bean & Bun', short: 'BEAN' },
  { full: 'Nook Books', short: 'NOOK' },
  { full: 'Puddle Tea', short: 'TEA' },
  { full: 'Mend It', short: 'MEND' },
  { full: 'Sunny Soap', short: 'SOAP' },
  { full: 'Crumb Co.', short: 'CRUMB' },
  { full: 'Hat Hatch', short: 'HATS' },
  { full: 'Loop Yarn', short: 'YARN' },
  { full: 'Fig & Fork', short: 'FIG' },
  { full: 'Drift Maps', short: 'MAPS' },
  { full: 'Oak Post', short: 'POST' },
  { full: 'Little Latch', short: 'LATCH' },
];

const HOUSE_SIGNS = [
  { full: 'Rose Cottage', short: 'ROSE' },
  { full: 'Pebble House', short: 'PEBBLE' },
  { full: 'Willow End', short: 'WILLOW' },
  { full: 'Cupboard Ln', short: 'CUP' },
];

const KIOSK_SIGNS = [
  { full: 'Puddle Tea', short: 'TEA' },
  { full: 'Corner Jam', short: 'JAM' },
  { full: 'Bitty Bites', short: 'BITTY' },
  { full: 'Ink Stand', short: 'INK' },
];

const VAN_SIGNS = [
  { full: 'Parcel Van', short: 'MAIL' },
  { full: 'Market Cart', short: 'MKT' },
  { full: 'Flour Run', short: 'FLOUR' },
];

const BUILDING_SIGNS = [
  { full: 'City Hall', short: 'HALL' },
  { full: 'Library', short: 'LIB' },
  { full: 'Town Works', short: 'WORKS' },
];

function pickSign(kind, rng) {
  const empty = { full: '', short: '' };
  let list = null;
  if (kind === 'shop') list = SHOP_SIGNS;
  else if (kind === 'house') list = HOUSE_SIGNS;
  else if (kind === 'kiosk') list = KIOSK_SIGNS;
  else if (kind === 'van') list = VAN_SIGNS;
  else if (kind === 'building') list = BUILDING_SIGNS;
  if (!list) return empty;
  return list[(rng() * list.length) | 0];
}
