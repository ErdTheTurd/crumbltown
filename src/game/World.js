import { WORLD } from './palette.js';
import { mulberry32, dist2, preferReducedMotion } from './util.js';
import { SpatialHash } from './SpatialHash.js';
import { WorldObject, resetObjectIds } from './entities/WorldObject.js';
import { Hole, resetHoleIds } from './entities/Hole.js';
import { ParticlePool } from './entities/Particles.js';
import { KINDS } from './entities/kinds.js';
import { BOT_PROFILES, updateBot } from './ai/bots.js';
import { SessionStub } from './net/SessionStub.js';
import { fxOf } from './meta/catalog.js';
import { POWERUPS, BUFF_TYPES, GOLD } from './entities/powerups.js';

const MAX_OBJECTS = 26000;
const REFILL_CAP = 420;
const REFILL_EVERY = 0.35;
const PICKUP_EVERY = 4;
const PICKUP_MAX = 14;
/** World-unit pull when a hole is near a pickup (gentle assist, not a vacuum). */
const PICKUP_PULL = 150;
const PICKUP_PULL_SPEED = 95;
const REFILL_KINDS = [
  ['crumb', 6],
  ['cone', 2],
  ['planter', 2],
  ['bench', 1],
  ['hydrant', 1],
  ['mailbox', 1],
  ['bike', 1],
];
const REFILL_WEIGHT = REFILL_KINDS.reduce((s, k) => s + k[1], 0);

/** Cosmetic effect ids live on the hole, so a remote peer can render the same look. */
function puffFx(h) {
  return fxOf(h.cosmetics && h.cosmetics.puff) || 'dust';
}

function trailFx(h) {
  return fxOf(h.cosmetics && h.cosmetics.trail);
}

/** Town grid: N×N blocks, streets on every cell boundary. Outer ring is farmland. */
export const LAYOUT = (() => {
  const N = 15;
  const M = 110;
  const SHW = 34;
  const WALK = 20;
  const C = (WORLD.width - M * 2) / N;
  return { N, M, SHW, WALK, C, INSET: SHW + WALK };
})();

export const SHOP_SIGNS = [
  'BAKERY',
  'BOOKS',
  'TEA',
  'SOAP',
  'YARN',
  'HATS',
  'MAPS',
  'POST',
  'JAM',
  'FLOWERS',
  'CAFE',
  'TOYS',
  'BIKES',
  'CHEESE',
  'SHOES',
  'CLOCKS',
  'PLANTS',
  'PIES',
  'LAMPS',
  'DELI',
];

export class World {
  constructor(sfx) {
    this.width = WORLD.width;
    this.height = WORLD.height;
    this.roundSeconds = WORLD.roundSeconds;
    this.timeLeft = WORLD.roundSeconds;
    this.time = 0;
    this.running = false;
    /** Sorted by draw key (footprint front edge) once per round. */
    this.objects = [];
    this.objectPool = [];
    this.falling = [];
    this.wobbling = [];
    this.holes = [];
    this.grid = new SpatialHash(WORLD.cellSize, WORLD.width, WORLD.height);
    this.particles = new ParticlePool();
    this.sfx = sfx;
    this.session = new SessionStub();
    this.rng = mulberry32(1);
    this.reducedMotion = preferReducedMotion();
    this.player = null;
    this._nearBuf = [];
    this._fitBuf = [];
    this.blocks = [];
    this.seed = 0;
    this.maxHalfD = 60;
    this.onGulp = null;
    this.onPickup = null;
    this._playerRate = 0;
    this._prevPlayerScore = 0;
    /** Pickups scattered in the city: { type, x, y, id }. */
    this.pickups = [];
    this._pickupId = 1;
    this._pickupT = 0;
    this._refillT = 0;
    this._refilled = 0;
    this._refillRnd = mulberry32(1);
    this._refillBuf = [];
    /** Camera view rect (world units) set by the renderer; refill avoids it. */
    this.focus = null;
    this.initialCount = 0;
    this.consumedInitial = 0;
    /** River / rail / avenue polylines painted by Ground (world units). */
    this.features = { river: [], riverWidth: 78, bridges: [], rail: [], avenues: [] };
    /** Soft HUD nudge toward denser city when the player is over sparse land. */
    this.densityHint = null;
  }

  start(playerName, seed = (Math.random() * 1e9) | 0) {
    this.seed = seed;
    this.rng = mulberry32(seed);
    resetObjectIds();
    resetHoleIds();
    this.time = 0;
    this.timeLeft = this.roundSeconds;
    this.running = true;
    this.particles.clear();
    for (let i = 0; i < this.objects.length; i++) this.objectPool.push(this.objects[i]);
    this.objects.length = 0;
    this.falling.length = 0;
    this.wobbling.length = 0;
    this.holes.length = 0;
    this.blocks.length = 0;
    this.grid.clear();
    this.reducedMotion = preferReducedMotion();
    this._playerRate = 0;
    this._prevPlayerScore = 0;
    this.pickups.length = 0;
    this._pickupId = 1;
    this._pickupT = 0;
    this._refillT = REFILL_EVERY;
    this._refilled = 0;
    this._refillRnd = mulberry32(this.seed ^ 0x7f11);
    this.consumedInitial = 0;
    this.focus = null;
    this.features = { river: [], riverWidth: 78, bridges: [], rail: [], avenues: [] };
    this.densityHint = null;

    this._generate();
    this._buildCorridors(mulberry32(this.seed ^ 0xc011));
    this._edgeScatter(mulberry32(this.seed ^ 0xe06e));
    this._fillStreetFurniture(mulberry32(this.seed ^ 0xf1a7));
    this._packFarmFringe(mulberry32(this.seed ^ 0xfa12));
    this.objects.sort((a, b) => a.key - b.key);
    let md = 0;
    for (let i = 0; i < this.objects.length; i++) md = Math.max(md, this.objects[i].halfD);
    this.maxHalfD = md;
    this._spawnHoles(playerName);
    this._seedSpawnSnacks(mulberry32(this.seed ^ 0xb17));
    for (let i = 0; i < this.objects.length; i++) this.objects[i].initial = true;
    this.initialCount = this.objects.length;
    this._spawnStartPickups(mulberry32(this.seed ^ 0x9e3));
    if (this.player) this._prevPlayerScore = this.player.score;
    for (let i = 0; i < this.holes.length; i++) this.holes[i]._scoreAtPace = this.holes[i].score;
  }

  /* ---------------------------------------------------------------- */
  /* City generation                                                   */
  /* ---------------------------------------------------------------- */

  _add(kind, x, y, rng, opts) {
    if (this.objects.length >= MAX_OBJECTS) return null;
    const o = (this.objectPool.pop() || new WorldObject()).spawn(kind, x, y, rng, opts);
    o.initial = false;
    this.objects.push(o);
    this.grid.insert(o);
    return o;
  }

  /** Footprint-rectangle test against everything already placed. */
  _fits(kind, x, y, orient, gap = 2) {
    const def = KINDS[kind];
    const w = orient === 'v' ? def.d : def.w;
    const d = orient === 'v' ? def.w : def.d;
    const near = this.grid.queryCircle(x, y, Math.max(w, d) / 2 + 80, this._fitBuf);
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      const ow = o.fw;
      const od = o.halfD * 2;
      if (Math.abs(o.x - x) < (w + ow) / 2 + gap && Math.abs(o.y - y) < (d + od) / 2 + gap) {
        return false;
      }
    }
    return true;
  }

  _place(kind, x, y, rng, opts, gap = 2) {
    const orient = (opts && opts.orient) || 'h';
    if (!this._fits(kind, x, y, orient, gap)) return null;
    return this._add(kind, x, y, rng, opts);
  }

  /**
   * Radial density plan: downtown core → midtown flats → commercial → industrial /
   * suburbs → thin farm fringe. Outer ring is mostly harbour / suburb edge, not farms.
   */
  _zoneType(gx, gy, rng) {
    const { N } = LAYOUT;
    const c = (N - 1) / 2;
    const d = Math.max(Math.abs(gx - c), Math.abs(gy - c));
    const onRim = gx === 0 || gy === 0 || gx === N - 1 || gy === N - 1;
      if (onRim) {
      // South rim: harbour. Corners + most of the west/east rim: edible farm.
      if (gy === N - 1 && gx > 1 && gx < N - 2) return 'harbour';
      if ((gx === 0 || gx === N - 1) && (gy === 0 || gy === N - 1)) return 'outskirts';
      if (gx === 0 || gx === N - 1) return rng() < 0.72 ? 'outskirts' : 'park';
      if (rng() < 0.4) return 'outskirts';
      return rng() < 0.45 ? 'park' : 'houses';
    }
    const table =
      d <= 1
        ? [['downtown', 6], ['mall', 2], ['civic', 1]]
        : d <= 2
          ? [['flats', 4], ['downtown', 3], ['hospital', 1], ['offices', 2], ['mall', 1]]
          : d <= 3
            ? [['main', 3], ['market', 2], ['school', 1], ['church', 1], ['flats', 3], ['parking', 1]]
            : d <= 4
              ? [['industrial', 3], ['flats', 3], ['apartments', 2], ['parking', 1], ['main', 1], ['school', 1]]
              : d <= 5
                ? [['houses', 3], ['park', 2], ['apartments', 2], ['flats', 1], ['parking', 1]]
                : [['houses', 3], ['park', 2], ['apartments', 1]];
    let total = 0;
    for (const entry of table) total += entry[1];
    let roll = rng() * total;
    for (const [type, w] of table) {
      roll -= w;
      if (roll < 0) return type;
    }
    return table[0][0];
  }

  _generate() {
    const { N, M, C, INSET } = LAYOUT;
    const rng = this.rng;
    const c = (N - 1) / 2;
    const dist = (gx, gy) => Math.max(Math.abs(gx - c), Math.abs(gy - c));
    const types = new Map();
    const key = (gx, gy) => gy * N + gx;
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        types.set(key(gx, gy), this._zoneType(gx, gy, rng));
      }
    }
    // Civic and landmark cells move per round, but each keeps its own ring of the town.
    const taken = new Set([key(c, c)]);
    const pick = (lo, hi, want) => {
      const pool = [];
      for (let gy = 1; gy < N - 1; gy++) {
        for (let gx = 1; gx < N - 1; gx++) {
          const d = dist(gx, gy);
          if (taken.has(key(gx, gy)) || d < lo || d > hi) continue;
          if (want && !want(types.get(key(gx, gy)))) continue;
          pool.push(key(gx, gy));
        }
      }
      if (!pool.length) return null;
      const k = pool[(rng() * pool.length) | 0];
      taken.add(k);
      return k;
    };
    const special = new Map();
    special.set(key(c, c), { type: 'civic', sign: 'TOWN HALL' });
    const place = (lo, hi, want, spec) => {
      const k = pick(lo, hi, want);
      if (k !== null) special.set(k, spec);
    };
    place(3, 5, null, { type: 'civic', sign: 'LIBRARY' });
    place(2, 5, null, { type: 'civic', sign: 'PLAZA' });
    place(1, 2, null, { type: 'mall', sign: 'MALL' });
    place(2, 3, null, { type: 'hospital', sign: 'HOSPITAL' });
    place(2, 4, null, { type: 'school', sign: 'SCHOOL' });
    place(3, 5, null, { type: 'church', sign: 'CHAPEL' });
    place(3, 5, (t) => t === 'industrial' || t === 'parking' || t === 'flats', { type: 'industrial' });
    const placeSpan = (lo, hi, want, spec, span = 2) => {
      const pool = [];
      for (let gy = 1; gy < N - span; gy++) {
        for (let gx = 1; gx < N - span; gx++) {
          let ok = true;
          for (let dy = 0; dy < span && ok; dy++) {
            for (let dx = 0; dx < span && ok; dx++) {
              const kk = key(gx + dx, gy + dy);
              const d = dist(gx + dx, gy + dy);
              if (taken.has(kk) || d < lo || d > hi) ok = false;
              if (want && !want(types.get(kk))) ok = false;
            }
          }
          if (ok) pool.push(key(gx, gy));
        }
      }
      if (!pool.length) {
        place(lo, hi, want, spec);
        return;
      }
      const k = pool[(rng() * pool.length) | 0];
      const gx = k % N;
      const gy = (k / N) | 0;
      for (let dy = 0; dy < span; dy++) {
        for (let dx = 0; dx < span; dx++) {
          const kk = key(gx + dx, gy + dy);
          taken.add(kk);
          if (dx || dy) special.set(kk, { skip: true });
        }
      }
      special.set(k, { ...spec, span });
    };
    // Pin a stadium on a cell next to town hall so spawn always sees one landmark early.
    {
      const dirs = [[1, 0], [0, 1], [-2, 0], [0, -2], [1, 1], [-2, -2]];
      let pinned = false;
      for (const [dx, dy] of dirs) {
        const gx = c + dx;
        const gy = c + dy;
        if (gx < 1 || gy < 1 || gx > N - 3 || gy > N - 3) continue;
        let ok = true;
        for (let yy = 0; yy < 2 && ok; yy++) for (let xx = 0; xx < 2 && ok; xx++) {
          if (taken.has(key(gx + xx, gy + yy))) ok = false;
        }
        if (!ok) continue;
        for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) {
          const kk = key(gx + xx, gy + yy);
          taken.add(kk);
          if (xx || yy) special.set(kk, { skip: true });
        }
        special.set(key(gx, gy), { type: 'stadium', span: 2 });
        pinned = true;
        break;
      }
      if (!pinned) placeSpan(1, 2, null, { type: 'stadium' }, 2);
    }
    placeSpan(2, 5, null, { type: 'yard' }, 2);
    placeSpan(2, 5, (t) => t === 'houses' || t === 'park' || t === 'parking', { type: 'utility' }, 2);
    place(3, 6, (t) => t === 'park' || t === 'houses', { type: 'civic', sign: 'MUSEUM' });
    place(2, 5, null, { type: 'civic', sign: 'CLOCK' });

    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        const k = key(gx, gy);
        const sp = special.get(k);
        if (sp && sp.skip) continue;
        const type = sp ? sp.type : types.get(k);
        const seed = (rng() * 1e9) | 0;
        const jr = mulberry32(seed ^ 0xb10c);
        // Stronger per-block inset jitter + lot shrink so neighbouring cells don't match.
        const jx0 = ((jr() - 0.5) * 48) | 0;
        const jy0 = ((jr() - 0.5) * 48) | 0;
        const jx1 = ((jr() - 0.5) * 48) | 0;
        const jy1 = ((jr() - 0.5) * 48) | 0;
        const shrinkX = 4 + ((jr() * 28) | 0);
        const shrinkY = 4 + ((jr() * 28) | 0);
        const span = sp && sp.span ? sp.span : 1;
        this.blocks.push({
          gx,
          gy,
          x0: M + gx * C + INSET + jx0 + shrinkX,
          y0: M + gy * C + INSET + jy0 + shrinkY,
          x1: M + (gx + span) * C - INSET + jx1 - shrinkX,
          y1: M + (gy + span) * C - INSET + jy1 - shrinkY,
          type,
          sign: sp && sp.sign ? sp.sign : '',
          seed,
          span,
          decor: [],
        });
      }
    }
    for (const b of this.blocks) {
      const r = mulberry32(b.seed);
      if (b.type === 'houses') this._houses(b, r);
      else if (b.type === 'main') this._main(b, r);
      else if (b.type === 'apartments') this._apartments(b, r);
      else if (b.type === 'flats' || b.type === 'offices') this._flatsBlock(b, r);
      else if (b.type === 'downtown') this._downtown(b, r);
      else if (b.type === 'mall') this._mall(b, r);
      else if (b.type === 'industrial') this._industrial(b, r);
      else if (b.type === 'hospital') this._hospital(b, r);
      else if (b.type === 'school') this._school(b, r);
      else if (b.type === 'church') this._church(b, r);
      else if (b.type === 'harbour') this._harbour(b, r);
      else if (b.type === 'park') this._park(b, r);
      else if (b.type === 'market') this._market(b, r);
      else if (b.type === 'parking') this._parking(b, r);
      else if (b.type === 'outskirts') this._outskirts(b, r);
      else if (b.type === 'stadium') this._stadium(b, r);
      else if (b.type === 'yard') this._yard(b, r);
      else if (b.type === 'utility') this._utility(b, r);
      else this._civic(b, r);
    }
    this._streets(mulberry32(this.seed ^ 0x5eed));
    for (const b of this.blocks) {
      if (b.type !== 'outskirts' && b.type !== 'harbour') this._sidewalk(b, mulberry32(b.seed ^ 0xa11));
    }
    this._breakNeighborTwins();
  }

  /** Ensure neighbouring blocks don't share the same coarse decor signature. */
  _breakNeighborTwins() {
    const byCell = new Map();
    for (const b of this.blocks) byCell.set(`${b.gx},${b.gy}`, b);
    const coarse = (b) => {
      const counts = new Map();
      for (const d of b.decor) {
        const k = d.style ? `${d.t}:${d.style}` : d.t;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      return `${b.type}|${[...counts.entries()]
        .sort((a, c) => (a[0] < c[0] ? -1 : 1))
        .map(([k, n]) => `${k}x${n}`)
        .join(',')}`;
    };
    for (const b of this.blocks) {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
      ]) {
        const o = byCell.get(`${b.gx + dx},${b.gy + dy}`);
        if (!o) continue;
        if (coarse(b) !== coarse(o)) continue;
        b.decor.push({
          t: 'path',
          style: `u${b.seed % 997}`,
          x: b.x0 + 6 + (b.seed % 23),
          y: b.y0 + 6 + ((b.seed >> 3) % 19),
          w: 4 + (b.seed % 7),
          h: 3 + ((b.seed >> 5) % 5),
        });
      }
    }
  }

  /** River, rail, and diagonal avenues that cut the square grid. */
  _buildCorridors(rng) {
    const { N, M, C } = LAYOUT;
    const c = (N - 1) / 2;
    const river = [];
    // Curving river from NW toward the south harbour.
    const rx0 = M + C * 1.2;
    const ry0 = M + C * 0.6;
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = rx0 + t * C * (N - 3) + Math.sin(t * Math.PI * 1.4) * C * 0.55;
      const y = ry0 + t * C * (N - 2.2) + Math.cos(t * Math.PI * 0.9) * C * 0.35;
      river.push({ x, y });
    }
    this.features.river = river;
    this.features.riverWidth = 78;

    // Road bridges where the river crosses street grid lines.
    const bridges = [];
    for (let i = 1; i < river.length; i++) {
      const a = river[i - 1];
      const b = river[i];
      for (let g = 1; g < N; g++) {
        const line = M + g * C;
        // Horizontal street crossings (river crosses a constant-y street).
        if ((a.y - line) * (b.y - line) <= 0 && Math.abs(b.y - a.y) > 1e-3) {
          const u = (line - a.y) / (b.y - a.y);
          const x = a.x + (b.x - a.x) * u;
          if (x > M + 20 && x < WORLD.width - M - 20) {
            bridges.push({ x, y: line, rot: Math.atan2(b.y - a.y, b.x - a.x), w: 92, h: 28 });
          }
        }
        // Vertical street crossings.
        if ((a.x - line) * (b.x - line) <= 0 && Math.abs(b.x - a.x) > 1e-3) {
          const u = (line - a.x) / (b.x - a.x);
          const y = a.y + (b.y - a.y) * u;
          if (y > M + 20 && y < WORLD.height - M - 20) {
            bridges.push({ x: line, y, rot: Math.atan2(b.y - a.y, b.x - a.x), w: 92, h: 28 });
          }
        }
      }
    }
    // Cap bridge count — keep a few clear crossings, not a deck of planks.
    bridges.sort((p, q) => p.y - q.y || p.x - q.x);
    const kept = [];
    for (const br of bridges) {
      if (kept.some((k) => Math.hypot(k.x - br.x, k.y - br.y) < C * 0.85)) continue;
      kept.push(br);
      if (kept.length >= 7) break;
    }
    this.features.bridges = kept;

    const rail = [];
    const rax = M + c * C + (rng() - 0.5) * C;
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      rail.push({
        x: rax + Math.sin(t * Math.PI) * C * 0.8,
        y: M + t * C * N,
      });
    }
    this.features.rail = rail;

    const avenues = [];
    for (let k = 0; k < 5; k++) {
      const gx = 1 + ((rng() * (N - 3)) | 0);
      const gy = 1 + ((rng() * (N - 3)) | 0);
      const xA = M + gx * C;
      const yA = M + gy * C;
      const xB = xA + C * (1.2 + rng() * 2.2) * (rng() < 0.5 ? 1 : -1);
      const yB = yA + C * (1.4 + rng() * 2.4);
      avenues.push({
        xA,
        yA,
        xB,
        yB,
        cpx: (xA + xB) / 2 + (rng() - 0.5) * C,
        cpy: (yA + yB) / 2 + (rng() - 0.5) * C,
        w: 18 + rng() * 10,
      });
    }
    this.features.avenues = avenues;
  }

  /** Orchard: staggered rows of trees, a farm pond and edible harvest props. */
  _orchard(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const rows = 4 + ((rng() * 2) | 0);
    const cols = 5 + ((rng() * 2) | 0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rng() < 0.2) continue;
        const x = b.x0 + 26 + (c + (r % 2) * 0.5) * ((L - 52) / cols);
        const y = b.y0 + 26 + r * ((H - 52) / rows);
        this._place('tree', x + (rng() - 0.5) * 8, y + (rng() - 0.5) * 8, rng, null, -4);
      }
    }
    b.decor.push({ t: 'pond', cx: b.x0 + L * (0.2 + rng() * 0.2), cy: b.y0 + H * (0.7 + rng() * 0.15), rx: 26 + rng() * 10, ry: 14 + rng() * 6 });
    b.decor.push({ t: 'barn', x: b.x0 + L * 0.7, y: b.y0 + H * 0.06 });
    b.decor.push({ t: 'path', x: b.x0 + L * 0.5, y: b.y0, w: 8, h: H });
    this._place('bench', b.x0 + L * 0.5 + 18, b.y1 - 40, rng, { orient: 'h' }, 1);
    this._place('silo', b.x0 + L * 0.18, b.y0 + H * 0.2, rng, null, 4);
    for (let k = 0; k < 10; k++) this._place('crate', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.8);
    for (let k = 0; k < 8; k++) this._place('hay', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 1);
    for (let k = 0; k < 10; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.5);
  }

  /** Pasture: paddock, sheep, hay, tractor and a red barn. */
  _pasture(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const x0 = b.x0 + 14;
    const y0 = b.y0 + 14;
    const x1 = b.x1 - 14;
    const y1 = b.y1 - 14;
    b.decor.push({ t: 'pad', x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    b.decor.push({ t: 'pond', cx: b.x0 + L * (0.4 + rng() * 0.2), cy: b.y0 + H * (0.4 + rng() * 0.2), rx: 34 + rng() * 14, ry: 20 + rng() * 6 });
    b.decor.push({ t: 'fence', x1: x0, y1: y0, x2: x1, y2: y0, style: 'rail' });
    b.decor.push({ t: 'fence', x1: x0, y1: y1, x2: x1, y2: y1, style: 'rail' });
    b.decor.push({ t: 'fence', x1: x0, y1: y0, x2: x0, y2: y1, style: 'rail' });
    b.decor.push({ t: 'fence', x1: x1, y1: y0, x2: x1, y2: y1, style: 'rail' });
    b.decor.push({ t: 'barn', x: b.x0 + L * 0.72, y: b.y0 + H * 0.1 });
    for (let k = 0; k < 14; k++) this._place('sheep', b.x0 + 30 + rng() * (L - 60), b.y0 + 30 + rng() * (H - 60), rng, null, 0.6);
    for (let k = 0; k < 12; k++) this._place('hay', b.x0 + 30 + rng() * (L - 60), b.y0 + 30 + rng() * (H - 60), rng, null, 0.6);
    for (let k = 0; k < 12; k++) this._place('fencepost', b.x0 + 18 + rng() * (L - 36), b.y0 + 18 + rng() * (H - 36), rng, null, 0.35);
    this._place('tractor', b.x0 + L * 0.3, b.y0 + H * 0.7, rng, null, 2.5);
    for (let k = 0; k < 14; k++) this._place('crumb', b.x0 + 30 + rng() * (L - 60), b.y0 + 30 + rng() * (H - 60), rng, null, 0.4);
    for (let k = 0; k < 6; k++) this._place('crate', b.x0 + 30 + rng() * (L - 60), b.y0 + 30 + rng() * (H - 60), rng, null, 0.5);
  }

  /** One big tilled field with a shed, tractor, silo and hay along the lane. */
  _bigField(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const lane = b.y0 + H * (0.3 + rng() * 0.4);
    b.decor.push({ t: 'field', x: b.x0 + 6, y: b.y0 + 6, w: L - 12, h: H - 12, rows: 11, tone: (rng() * 3) | 0 });
    b.decor.push({ t: 'path', x: b.x0, y: lane, w: L, h: 8 });
    b.decor.push({ t: 'barn', x: b.x0 + L * 0.22, y: b.y1 - H * 0.2 });
    this._place('silo', b.x1 - 50, b.y0 + 40, rng, null, 4);
    this._place('tractor', b.x0 + L * 0.55, lane + 20, rng, null, 3);
    for (let k = 0; k < 4; k++) this._place('planter', b.x0 + 30 + k * ((L - 60) / 3), lane + 14, rng, null, 1);
    for (let k = 0; k < 10; k++) this._place('hay', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 1);
    for (let k = 0; k < 8; k++) this._place('crate', b.x0 + 20 + rng() * (L - 40), lane + 10 + rng() * 40, rng, null, 0.8);
    this._place('tree', b.x1 - 30, b.y0 + 30, rng, null, -4);
    for (let k = 0; k < 10; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.5);
  }

  /**
   * Farm plots on the rim: two tilled fields split by a dirt lane, an orchard,
   * a barn and a rail fence. Keeps the wide map from feeling empty at the edge.
   */
  _outskirts(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'grass', x: b.x0, y: b.y0, w: L, h: H });
    const farm = (rng() * 4) | 0;
    if (farm === 1) {
      this._orchard(b, rng);
      return;
    }
    if (farm === 2) {
      this._pasture(b, rng);
      return;
    }
    if (farm === 3) {
      this._bigField(b, rng);
      return;
    }
    const lane = b.y0 + H * (0.46 + rng() * 0.08);
    b.decor.push({ t: 'field', x: b.x0 + 6, y: b.y0 + 6, w: L - 12, h: lane - b.y0 - 12, rows: 9, tone: (rng() * 3) | 0 });
    b.decor.push({ t: 'field', x: b.x0 + 6, y: lane + 10, w: L - 12, h: b.y1 - lane - 16, rows: 7, tone: (rng() * 3) | 0 });
    b.decor.push({ t: 'path', x: b.x0, y: lane, w: L, h: 8 });
    b.decor.push({ t: 'barn', x: b.x0 + L * 0.74, y: b.y0 + H * 0.16 });
    const rail = (x1, y1, x2, y2) => b.decor.push({ t: 'fence', x1, y1, x2, y2, style: 'rail' });
    rail(b.x0 + 4, b.y0 + 4, b.x1 - 4, b.y0 + 4);
    rail(b.x0 + 4, b.y1 - 4, b.x1 - 4, b.y1 - 4);
    rail(b.x0 + 4, b.y0 + 4, b.x0 + 4, b.y1 - 4);
    rail(b.x1 - 4, b.y0 + 4, b.x1 - 4, b.y1 - 4);
    for (const row of [lane - 62, lane + 74]) {
      for (let c = 0; c < 4; c++) {
        if (rng() < 0.22) continue;
        const x = b.x0 + 60 + c * ((L - 120) / 3) + (rng() - 0.5) * 18;
        this._place('tree', x, row + (rng() - 0.5) * 12, rng, null, -4);
      }
    }
    for (let k = 0; k < 6; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.5);
    for (let k = 0; k < 8; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), lane + 14 + rng() * (H * 0.4), rng, null, 0.5);
    for (let k = 0; k < 3; k++) this._place('planter', b.x0 + 30 + rng() * (L - 60), lane + 4, rng, null, 1);
    if (rng() < 0.7) this._place('car', b.x0 + 40 + rng() * (L - 80), lane + 4, rng, { orient: 'h' }, 2);
    if (rng() < 0.5) this._place('person', b.x0 + 30 + rng() * (L - 60), lane + 20, rng, null, 1);
    if (rng() < 0.5) this._place('bench', b.x0 + 40 + rng() * (L - 80), b.y1 - 36, rng, { orient: 'h' }, 1);
  }

  /**
   * Pack the outer ring with snacks so map edges aren't empty dead-ends.
   * Keeps edible props inside the soft playable rim (~45–280 from the border).
   */
  _edgeScatter(rng) {
    const band0 = 48;
    const band1 = 280;
    const kinds = [
      'crumb',
      'crumb',
      'hay',
      'sheep',
      'crate',
      'fencepost',
      'cone',
      'planter',
      'person',
      'hydrant',
    ];
    const placeRing = (axis) => {
      for (let i = 0; i < 160; i++) {
        const t = i / 160;
        const along = 55 + t * (this.width - 110);
        const depth = band0 + rng() * (band1 - band0);
        let x;
        let y;
        if (axis === 'x') {
          x = along + (rng() - 0.5) * 24;
          y = rng() < 0.5 ? depth : this.height - depth;
        } else {
          y = along + (rng() - 0.5) * 24;
          x = rng() < 0.5 ? depth : this.width - depth;
        }
        const kind = kinds[(rng() * kinds.length) | 0];
        const gap = kind === 'crumb' || kind === 'fencepost' ? 0.4 : 0.7;
        this._place(kind, x, y, rng, null, gap);
      }
    };
    placeRing('x');
    placeRing('y');
    // Extra snack clusters so sliding the wall always finds something to gulp.
    for (let i = 0; i < 160; i++) {
      const side = (rng() * 4) | 0;
      const along = 50 + rng() * (this.width - 100);
      const depth = 48 + rng() * 180;
      const x = side === 0 ? depth : side === 1 ? this.width - depth : along;
      const y = side === 2 ? depth : side === 3 ? this.height - depth : along;
      const kind = rng() < 0.55 ? 'crumb' : rng() < 0.75 ? 'hay' : rng() < 0.9 ? 'sheep' : 'crate';
      this._place(kind, x + (rng() - 0.5) * 18, y + (rng() - 0.5) * 18, rng, null, 0.4);
    }
  }

  /** Dense downtown: unique mix of skyscraper silhouettes + plaza crumbs. */
  _downtown(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: H, style: rng() < 0.5 ? 'slab' : 'cobble' });
    const layout = (rng() * 4) | 0;
    const towers = layout === 0 ? 4 : layout === 1 ? 5 : layout === 2 ? 3 : 6;
    const used = [];
    for (let i = 0; i < towers; i++) {
      let x = 0;
      let y = 0;
      let ok = false;
      for (let t = 0; t < 10 && !ok; t++) {
        x = b.x0 + 36 + rng() * (L - 72);
        y = b.y0 + 40 + rng() * (H - 80);
        ok = used.every((p) => Math.hypot(p.x - x, p.y - y) > 58);
      }
      if (!ok) continue;
      used.push({ x, y });
      const kind = rng() < 0.78 ? 'skyscraper' : 'building';
      this._place(kind, x, y, rng, { variant: (rng() * 6) | 0, sign: '' }, 4);
    }
    // plaza furniture unique per block seed
    const nCafe = 2 + ((rng() * 4) | 0);
    for (let k = 0; k < nCafe; k++) this._place('cafe', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 1);
    for (let k = 0; k < 3 + ((rng() * 4) | 0); k++) this._place('person', b.x0 + 16 + rng() * (L - 32), b.y0 + 16 + rng() * (H - 32), rng, null, 0.5);
    for (let k = 0; k < 8; k++) this._place('crumb', b.x0 + 12 + rng() * (L - 24), b.y0 + 12 + rng() * (H - 24), rng, null, 0.5);
    if (rng() < 0.55) this._place('kiosk', b.x0 + L * 0.5, b.y1 - 36, rng, null, 2);
    if (rng() < 0.4) this._place('tree', b.x0 + 28, b.y1 - 28, rng, null, -4);
  }

  _mall(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: H, style: 'slab' });
    b.decor.push({ t: 'asphalt', x: b.x0 + 8, y: b.y0 + H * 0.55, w: L - 16, h: H * 0.4, rows: [b.y0 + H * 0.68, b.y0 + H * 0.86], pitch: 30, sx: b.x0 + 14, n: Math.max(3, ((L - 30) / 30) | 0), depth: 48 });
    this._place('building', b.x0 + L * 0.5, b.y0 + 48, rng, { variant: 2, sign: b.sign || 'MALL' }, 4);
    for (let c = 0; c < 4; c++) {
      this._place('shop', b.x0 + 30 + c * ((L - 60) / 3), b.y0 + H * 0.42, rng, { variant: c % 6, sign: SHOP_SIGNS[(rng() * SHOP_SIGNS.length) | 0] }, 3);
    }
    for (let k = 0; k < 10; k++) this._place('car', b.x0 + 24 + rng() * (L - 48), b.y0 + H * 0.62 + rng() * (H * 0.28), rng, { orient: rng() < 0.5 ? 'h' : 'v' }, 2);
    for (let k = 0; k < 14; k++) this._place('person', b.x0 + 20 + rng() * (L - 40), b.y0 + 70 + rng() * 40, rng, null, 0.5);
  }

  _flatsBlock(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'lawn', x: b.x0, y: b.y0, w: L, h: H, tone: (rng() * 3) | 0 });
    const cols = 2 + ((rng() * 2) | 0);
    const rows = rng() < 0.4 ? 1 : 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = b.x0 + ((c + 0.5) / cols) * L + (rng() - 0.5) * 10;
        const y = b.y0 + 40 + r * ((H - 60) / Math.max(1, rows - 0.2)) + (rng() - 0.5) * 8;
        const kind = b.type === 'offices' && rng() < 0.55 ? 'building' : 'flats';
        this._place(kind, x, y, rng, { variant: (rng() * 5) | 0 }, 3);
      }
    }
    b.decor.push({ t: 'paving', x: b.x0 + L * 0.35, y: b.y0, w: 18 + rng() * 14, h: H, style: 'brick' });
    for (let k = 0; k < 5; k++) this._place('tree', b.x0 + 18 + rng() * (L - 36), b.y0 + 18 + rng() * (H - 36), rng, null, -4);
    for (let k = 0; k < 6; k++) this._place('bench', b.x0 + 24 + rng() * (L - 48), b.y0 + 30 + rng() * (H - 60), rng, null, 1);
    for (let k = 0; k < 8; k++) this._place('person', b.x0 + 16 + rng() * (L - 32), b.y0 + 16 + rng() * (H - 32), rng, null, 0.5);
    for (let k = 0; k < 4; k++) this._place('bike', b.x1 - 30 - k * 6, b.y0 + 40 + k * 10, rng, null, 0);
  }

  _industrial(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'asphalt', x: b.x0 + 4, y: b.y0 + 4, w: L - 8, h: H - 8, rows: [], pitch: 40, sx: b.x0 + 8, n: 0, depth: 40 });
    const n = 2 + ((rng() * 2) | 0);
    for (let i = 0; i < n; i++) {
      this._place('warehouse', b.x0 + 50 + i * ((L - 80) / Math.max(1, n - 0.2)), b.y0 + 50 + (i % 2) * (H * 0.28), rng, { variant: i % 3 }, 4);
    }
    if (rng() < 0.7) this._place('tower', b.x1 - 40, b.y0 + 36, rng, { variant: (rng() * 2) | 0 }, 4);
    for (let k = 0; k < 6; k++) this._place('crate', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 1);
    for (let k = 0; k < 3; k++) this._place('van', b.x0 + 30 + rng() * (L - 60), b.y1 - 40, rng, null, 2);
    for (let k = 0; k < 4; k++) this._place('cone', b.x0 + 16 + rng() * (L - 32), b.y0 + 16 + rng() * (H - 32), rng, null, 1);
    for (let k = 0; k < 5; k++) this._place('person', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.5);
  }

  _hospital(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: H, style: 'slab' });
    this._place('hospital', (b.x0 + b.x1) / 2, b.y0 + 55, rng, { variant: (rng() * 2) | 0 }, 4);
    for (let k = 0; k < 6; k++) this._place('car', b.x0 + 24 + rng() * (L - 48), b.y1 - 50 + rng() * 20, rng, { orient: 'v' }, 2);
    for (let k = 0; k < 8; k++) this._place('person', b.x0 + 20 + rng() * (L - 40), b.y0 + H * 0.55 + rng() * 40, rng, null, 0.5);
    for (let k = 0; k < 3; k++) this._place('van', b.x0 + 40 + k * 36, b.y1 - 36, rng, null, 2);
    this._place('tree', b.x0 + 24, b.y0 + 30, rng, null, -4);
    this._place('tree', b.x1 - 24, b.y0 + 30, rng, null, -4);
  }

  _school(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'lawn', x: b.x0, y: b.y0, w: L, h: H, tone: 1 });
    b.decor.push({ t: 'sand', x: b.x0 + L * 0.55, y: b.y0 + H * 0.45, w: L * 0.38, h: H * 0.4 });
    this._place('school', b.x0 + L * 0.35, b.y0 + 48, rng, { variant: (rng() * 2) | 0 }, 4);
    for (let k = 0; k < 12; k++) this._place('person', b.x0 + L * 0.55 + rng() * (L * 0.35), b.y0 + H * 0.5 + rng() * (H * 0.35), rng, null, 0.5);
    for (let k = 0; k < 4; k++) this._place('bench', b.x0 + 30 + k * 28, b.y0 + H * 0.4, rng, null, 1);
    for (let k = 0; k < 3; k++) this._place('tree', b.x0 + 20 + k * 30, b.y1 - 24, rng, null, -4);
  }

  _church(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'lawn', x: b.x0, y: b.y0, w: L, h: H, tone: 2 });
    b.decor.push({ t: 'path', x: (b.x0 + b.x1) / 2 - 6, y: b.y0 + 80, w: 12, h: H - 90 });
    this._place('church', (b.x0 + b.x1) / 2, b.y0 + 55, rng, { variant: (rng() * 2) | 0 }, 4);
    for (let k = 0; k < 6; k++) this._place('tree', b.x0 + 18 + rng() * (L - 36), b.y0 + 20 + rng() * (H - 40), rng, null, -4);
    for (let k = 0; k < 4; k++) this._place('bench', b.x0 + 40 + k * 40, b.y1 - 40, rng, null, 1);
    for (let k = 0; k < 5; k++) this._place('person', b.x0 + 30 + rng() * (L - 60), b.y0 + H * 0.55 + rng() * 30, rng, null, 0.5);
  }

  _harbour(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'asphalt', x: b.x0 + 4, y: b.y0 + 4, w: L - 8, h: H * 0.45, rows: [], pitch: 30, sx: b.x0 + 8, n: 0, depth: 30 });
    b.decor.push({ t: 'pond', cx: b.x0 + L * 0.5, cy: b.y0 + H * 0.72, rx: L * 0.42, ry: H * 0.22 });
    for (let k = 0; k < 3 + ((rng() * 3) | 0); k++) {
      this._place('boat', b.x0 + 30 + rng() * (L - 60), b.y0 + H * 0.58 + rng() * (H * 0.2), rng, { variant: k % 3 }, 2);
    }
    for (let k = 0; k < 4; k++) this._place('crate', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H * 0.35), rng, null, 1);
    for (let k = 0; k < 3; k++) this._place('warehouse', b.x0 + 40 + k * ((L - 80) / 2), b.y0 + 40, rng, { variant: k % 3 }, 4);
    for (let k = 0; k < 6; k++) this._place('person', b.x0 + 16 + rng() * (L - 32), b.y0 + 16 + rng() * (H * 0.4), rng, null, 0.5);
    if (rng() < 0.6) this._place('tower', b.x1 - 36, b.y0 + 30, rng, null, 4);
  }

  /** Dense edible farm props so outskirts never stall growth. */
  _packFarmFringe(rng) {
    // Bias hard toward props edible at the opening radius — no dead sheep corners.
    const farmKinds = [
      'hay',
      'hay',
      'hay',
      'sheep',
      'sheep',
      'crate',
      'crate',
      'fencepost',
      'fencepost',
      'crumb',
      'crumb',
      'planter',
      'cone',
      'person',
    ];
    for (const b of this.blocks) {
      if (b.type !== 'outskirts' && b.type !== 'park' && b.type !== 'harbour') continue;
      const L = b.x1 - b.x0;
      const H = b.y1 - b.y0;
      const dense = b.type === 'outskirts';
      const n = dense ? 36 + ((rng() * 18) | 0) : 10 + ((rng() * 8) | 0);
      for (let i = 0; i < n; i++) {
        const kind = farmKinds[(rng() * farmKinds.length) | 0];
        const x = b.x0 + 14 + rng() * (L - 28);
        const y = b.y0 + 14 + rng() * (H - 28);
        this._place(kind, x, y, rng, null, 0.45);
      }
      if (dense) {
        if (rng() < 0.7) this._place('silo', b.x0 + L * (0.2 + rng() * 0.6), b.y0 + H * 0.25, rng, null, 3);
        if (rng() < 0.8) this._place('tractor', b.x0 + L * (0.2 + rng() * 0.6), b.y0 + H * 0.6, rng, null, 2.5);
        const fy = b.y0 + H * (0.35 + rng() * 0.3);
        for (let i = 0; i < 10; i++) {
          this._place('fencepost', b.x0 + 16 + i * ((L - 32) / 9), fy, rng, null, 0.35);
        }
        // Corner clusters — NE/NW/SE/SW dead zones get guaranteed snacks.
        for (const [fx, fy2] of [
          [0.18, 0.18],
          [0.82, 0.18],
          [0.18, 0.82],
          [0.82, 0.82],
        ]) {
          for (let k = 0; k < 8; k++) {
            const kind = farmKinds[(rng() * farmKinds.length) | 0];
            this._place(kind, b.x0 + L * fx + (rng() - 0.5) * 48, b.y0 + H * fy2 + (rng() - 0.5) * 48, rng, null, 0.35);
          }
        }
      }
    }
  }

  _houses(b, rng) {
    const L = b.x1 - b.x0;
    const cols = rng() < 0.35 ? 2 : rng() < 0.7 ? 3 : 4;
    const lotW = L / cols;
    const lotH = (b.y1 - b.y0) / 2;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < cols; c++) {
        const lx = b.x0 + c * lotW;
        const ly = b.y0 + r * lotH;
        b.decor.push({ t: 'lawn', x: lx + 1, y: ly + 1, w: lotW - 2, h: lotH - 2, tone: (rng() * 3) | 0 });
        if (rng() < 0.16) {
          this._garden(b, lx, ly, lotW, lotH, rng);
          continue;
        }
        const v = (rng() * 6) | 0;
        const hx = lx + lotW / 2 + (rng() - 0.5) * 6;
        const hy = ly + 40;
        const house = this._add('house', hx, hy, rng, { variant: v });
        const s = house ? house.scale : 1;
        const front = hy + 33 * s;
        const yardEnd = ly + lotH - 3;
        const doorX = hx + (v % 2 ? 14 : -8) * s;
        const driveRight = v % 2 === 0;
        const dx = driveRight ? lx + lotW - 33 : lx + 5;
        b.decor.push({ t: 'pad', x: hx - 49 * s, y: hy - 35 * s, w: 98 * s, h: 70 * s });
        b.decor.push({ t: 'path', x: doorX - 5, y: front, w: 10, h: yardEnd - front + 3 });
        b.decor.push({ t: 'drive', x: dx, y: front - 4, w: 28, h: yardEnd - front + 7 });
        const bedX = driveRight ? hx - 44 * s : hx + 10 * s;
        b.decor.push({ t: 'bed', x: bedX, y: front + 1.5, w: 32, h: 7 });

        const style = ['picket', 'picket', 'hedge', 'rail'][(rng() * 4) | 0];
        const fy = yardEnd + 1;
        const gaps = [
          [doorX - 8, doorX + 8],
          [dx - 2, dx + 30],
        ].sort((a, z) => a[0] - z[0]);
        let fx = lx + 2;
        for (const g of gaps) {
          if (g[0] - fx > 6) b.decor.push({ t: 'fence', x1: fx, y1: fy, x2: g[0], y2: fy, style });
          fx = Math.max(fx, g[1]);
        }
        if (lx + lotW - 2 - fx > 6) b.decor.push({ t: 'fence', x1: fx, y1: fy, x2: lx + lotW - 2, y2: fy, style });
        if (c < cols - 1) b.decor.push({ t: 'fence', x1: lx + lotW, y1: front + 4, x2: lx + lotW, y2: fy, style });

        // the free side of the yard (away from the driveway)
        const fx0 = driveRight ? lx + 6 : doorX + 9;
        const fx1 = driveRight ? doorX - 9 : lx + lotW - 6;
        const fw = fx1 - fx0;
        if (fw > 30 && rng() < 0.55) {
          b.decor.push({ t: 'veg', x: fx0 + 2, y: front + 16, w: Math.min(46, fw - 4), h: 26 });
        }
        if (rng() < 0.62) this._add('car', dx + 14, yardEnd - 30, rng, { orient: 'v' });
        this._place('tree', driveRight ? fx0 + 14 : fx1 - 14, yardEnd - 14, rng, null, -6);
        if (rng() < 0.6) this._place('planter', doorX + (driveRight ? 13 : -13), front + 8, rng, null, 1);
        if (rng() < 0.55) this._place('person', fx0 + rng() * fw, front + 14 + rng() * 40, rng, null, 1);
        if (rng() < 0.35) this._place('bike', dx + 14, front + 14, rng, null, 1);
        if (rng() < 0.3) this._place('bench', (fx0 + fx1) / 2, front + 22, rng, null, 1);
        if (rng() < 0.55) this._place('mailbox', doorX + (driveRight ? -16 : 16), front + 4, rng, null, 1);
        if (fw > 36 && rng() < 0.35) this._place('cafe', fx0 + fw * 0.45, front + 28, rng, null, 1);
        for (let k = 0; k < 2; k++) this._place('crumb', fx0 + rng() * fw, front + 10 + rng() * 60, rng, null, 1);
      }
    }
  }

  _main(b, rng) {
    const L = b.x1 - b.x0;
    const lotW = L / 3;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: b.y1 - b.y0, style: 'slab' });
    const signs = SHOP_SIGNS.slice();
    for (let i = signs.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const t = signs[i];
      signs[i] = signs[j];
      signs[j] = t;
    }
    const shopRow = (y, offset) => {
      for (let c = 0; c < 3; c++) {
        const sign = signs[c + offset];
        const v = SHOP_SIGNS.indexOf(sign) % 6;
        this._add('shop', b.x0 + lotW * (c + 0.5), y, rng, { variant: v, sign });
      }
    };
    shopRow(b.y0 + 42, 0);
    if (rng() < 0.6) {
      shopRow(b.y1 - 44, 3);
    } else {
      for (let c = 0; c < 3; c++) {
        const cx = b.x0 + lotW * (c + 0.5);
        this._place(rng() < 0.5 ? 'kiosk' : 'cafe', cx, b.y1 - 40, rng, null, 2);
        this._place('planter', cx + 34, b.y1 - 30, rng, null, 1);
      }
    }

    // shopfront strip: crowds, planters, benches, cafe tables
    const sy0 = b.y0 + 86;
    for (let c = 0; c < 3; c++) {
      const cx = b.x0 + lotW * (c + 0.5);
      for (let k = 0; k < 4; k++) this._place('person', cx - 50 + rng() * 100, sy0 + 4 + rng() * 26, rng, null, 1);
      this._place('planter', cx - 44, sy0 + 6, rng, null, 1);
      this._place('cafe', cx - 18, sy0 + 22, rng, null, 1);
      if (rng() < 0.55) this._place('cafe', cx + 12, sy0 + 30, rng, null, 1);
      if (rng() < 0.5) this._place('bench', cx + 30, sy0 + 26, rng, null, 1);
      else this._place('bike', cx + 34, sy0 + 26, rng, null, 1);
      if (rng() < 0.5) this._place('mailbox', cx + 48, sy0 + 4, rng, null, 1);
    }
    for (let c = 1; c < 3; c++) this._place('lamp', b.x0 + lotW * c, sy0 + 8, rng, null, 0);

    // car park between the two rows
    const ay = b.y0 + 122;
    const ah = b.y1 - 92 - ay;
    const pitch = 32;
    const n = Math.floor((L - 16) / pitch);
    const rows = [ay + 30, ay + ah - 30];
    b.decor.push({ t: 'asphalt', x: b.x0 + 4, y: ay, w: L - 8, h: ah, rows, pitch, sx: b.x0 + 8, n, depth: 58 });
    for (const ry of rows) {
      for (let i = 0; i < n; i++) {
        if (rng() < 0.82) this._add('car', b.x0 + 8 + pitch * (i + 0.5), ry, rng, { orient: 'v' });
      }
    }
    for (let k = 0; k < 3; k++) this._place('person', b.x0 + 20 + rng() * (L - 40), ay + ah / 2 + (rng() - 0.5) * 14, rng, null, 1);
    this._place('cone', b.x0 + 14, ay + ah / 2, rng, null, 1);
  }

  _apartments(b, rng) {
    const L = b.x1 - b.x0;
    b.decor.push({ t: 'lawn', x: b.x0, y: b.y0, w: L, h: b.y1 - b.y0, tone: 1 });
    const xs = [b.x0 + 96, b.x1 - 96];
    const ys = [b.y0 + 58, b.y1 - 60];
    for (const y of ys) {
      for (const x of xs) {
        b.decor.push({ t: 'pad', x: x - 74, y: y - 58, w: 148, h: 116 });
        const kind = rng() < 0.65 ? 'flats' : 'building';
        this._add(kind, x, y, rng, { variant: (rng() * 5) | 0, sign: '' });
      }
    }
    const cy0 = b.y0 + 120;
    const cy1 = b.y1 - 124;
    const mid = (cy0 + cy1) / 2;
    b.decor.push({ t: 'paving', x: b.x0, y: mid - 14, w: L, h: 28, style: 'brick' });
    b.decor.push({ t: 'paving', x: (b.x0 + b.x1) / 2 - 14, y: b.y0, w: 28, h: b.y1 - b.y0, style: 'brick' });
    const courtyard = (rng() * 3) | 0;
    if (courtyard === 0) {
      b.decor.push({ t: 'sand', x: b.x0 + 26, y: cy0 + 6, w: 60, h: mid - cy0 - 24 });
    } else if (courtyard === 1) {
      b.decor.push({ t: 'pond', cx: b.x0 + 60, cy: mid - 4, rx: 36, ry: 20 });
    } else {
      b.decor.push({ t: 'veg', x: b.x0 + 26, y: cy0 + 6, w: 60, h: mid - cy0 - 24 });
    }
    for (let k = 0; k < 6; k++) {
      const x = b.x0 + 20 + (k % 3) * ((L - 40) / 2);
      this._place('tree', x + (rng() - 0.5) * 20, k < 3 ? cy0 + 10 : cy1 - 6, rng, null, -4);
    }
    for (let k = 0; k < 4; k++) this._place('bench', b.x0 + 60 + k * 90, mid + 24, rng, null, 1);
    for (let k = 0; k < 12; k++) this._place('person', b.x0 + 20 + rng() * (L - 40), cy0 + rng() * (cy1 - cy0), rng, null, 1);
    for (let k = 0; k < 4; k++) this._place('bike', b.x1 - 40 - k * 4, cy0 + 12 + k * 12, rng, null, 0);
    for (let k = 0; k < 4; k++) this._place('planter', b.x0 + 30 + rng() * (L - 60), mid - 22, rng, null, 1);
  }

  _civic(b, rng) {
    const L = b.x1 - b.x0;
    const cx = (b.x0 + b.x1) / 2;
    const fy = b.y0 + 262;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: b.y1 - b.y0, style: 'cobble' });
    b.decor.push({ t: 'circle', cx, cy: fy, r: 78 });
    b.decor.push({ t: 'fountain', cx, cy: fy, r: 34 });
    const isHall = b.sign === 'TOWN HALL';
    this._add('building', cx, b.y0 + 58, rng, { variant: isHall ? 0 : 1, sign: b.sign });
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.5;
      this._place('bench', cx + Math.cos(a) * 100, fy + Math.sin(a) * 92, rng, null, 1);
    }
    for (const [x, y] of [
      [b.x0 + 24, b.y0 + 140],
      [b.x1 - 24, b.y0 + 140],
      [b.x0 + 24, b.y1 - 20],
      [b.x1 - 24, b.y1 - 20],
      [b.x0 + 24, b.y0 + 250],
      [b.x1 - 24, b.y0 + 250],
    ]) {
      this._place('tree', x, y, rng, null, -4);
    }
    this._place('kiosk', b.x0 + 80, b.y0 + 150, rng, null, 2);
    this._place('kiosk', b.x1 - 80, b.y0 + 150, rng, null, 2);
    for (const dx of [-60, 60]) this._place('planter', cx + dx, b.y0 + 124, rng, null, 1);
    for (const [x, y] of [
      [cx - 130, fy - 40],
      [cx + 130, fy - 40],
      [cx - 130, fy + 70],
      [cx + 130, fy + 70],
    ]) {
      this._place('lamp', x, y, rng, null, 0);
    }
    let placed = 0;
    for (let t = 0; t < 120 && placed < 34; t++) {
      const x = b.x0 + 14 + rng() * (L - 28);
      const y = b.y0 + 122 + rng() * (b.y1 - b.y0 - 130);
      if (dist2(x, y, cx, fy) < 46 * 46) continue;
      if (this._place('person', x, y, rng, null, 1.5)) placed++;
    }
    for (let k = 0; k < 4; k++) this._place('bike', b.x0 + 40 + k * 6, b.y1 - 60 + k * 9, rng, null, 0);
    // Fill the open cobble so plazas do not read as empty tan slabs when zoomed out.
    for (let k = 0; k < 6; k++) {
      this._place('planter', b.x0 + 50 + rng() * (L - 100), b.y1 - 90 + rng() * 40, rng, null, 1);
    }
    for (let k = 0; k < 4; k++) {
      this._place('kiosk', b.x0 + 60 + k * ((L - 120) / 3), b.y1 - 40, rng, null, 2);
    }
    for (let k = 0; k < 10; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), b.y0 + 160 + rng() * (b.y1 - b.y0 - 180), rng, null, 0.5);
  }

  _park(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'grass', x: b.x0, y: b.y0, w: L, h: H });
    const style = (rng() * 4) | 0;
    if (style === 0) {
      const pond = {
        t: 'pond',
        cx: b.x0 + L * (0.32 + rng() * 0.36),
        cy: b.y0 + H * (0.36 + rng() * 0.28),
        rx: 50 + rng() * 16,
        ry: 32 + rng() * 10,
      };
      b.decor.push(pond);
      b.decor.push({
        t: 'trail',
        x1: b.x0,
        y1: b.y0 + H * 0.22,
        cx: b.x0 + L * 0.5,
        cy: b.y0 + H * 0.08,
        x2: b.x1,
        y2: b.y0 + H * 0.78,
        w: 14,
      });
      this._place('bike', pond.cx + pond.rx + 16, pond.cy, rng, null, 1);
    } else if (style === 1) {
      b.decor.push({
        t: 'trail',
        x1: b.x0 + L * 0.1,
        y1: b.y0,
        cx: b.x0 + L * 0.55,
        cy: b.y0 + H * 0.5,
        x2: b.x1 - L * 0.1,
        y2: b.y1,
        w: 12,
      });
      for (let k = 0; k < 18; k++) {
        this._place('tree', b.x0 + 22 + rng() * (L - 44), b.y0 + 22 + rng() * (H - 44), rng, null, -4);
      }
    } else if (style === 2) {
      b.decor.push({ t: 'sand', x: b.x0 + L * 0.26, y: b.y0 + H * 0.28, w: L * 0.48, h: H * 0.36 });
      b.decor.push({ t: 'pad', x: b.x0 + L * 0.1, y: b.y0 + H * 0.1, w: L * 0.3, h: 20 });
      for (let k = 0; k < 5; k++) this._place('bench', b.x0 + 36 + k * ((L - 72) / 4), b.y1 - 34, rng, { orient: 'h' }, 1);
      for (let k = 0; k < 10; k++) this._place('person', b.x0 + 28 + rng() * (L - 56), b.y0 + H * 0.32 + rng() * H * 0.3, rng, null, 1);
    } else {
      b.decor.push({
        t: 'trail',
        x1: b.x0,
        y1: b.y0 + H * 0.6,
        cx: b.x0 + L * 0.4,
        cy: b.y0 + H * 0.18,
        x2: b.x1,
        y2: b.y0 + H * 0.48,
        w: 10,
      });
      for (let k = 0; k < 4; k++) {
        b.decor.push({
          t: 'blanket',
          x: b.x0 + 36 + rng() * (L - 72),
          y: b.y0 + 36 + rng() * (H - 72),
          w: 28,
          h: 18,
          tone: k,
        });
      }
      for (let k = 0; k < 7; k++) this._place('tree', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, -4);
    }
    if (style !== 1) {
      for (let k = 0; k < 6; k++) this._place('tree', b.x0 + 18 + rng() * (L - 36), b.y0 + 18 + rng() * (H - 36), rng, null, -4);
    }
    for (let k = 0; k < 3; k++) this._place('lamp', b.x0 + 40 + k * ((L - 80) / 2), b.y0 + H * 0.5, rng, null, 0);
    for (let k = 0; k < 8; k++) this._place('crumb', b.x0 + 16 + rng() * (L - 32), b.y0 + 16 + rng() * (H - 32), rng, null, 0.5);
    if (rng() < 0.55) this._place('bench', b.x0 + L * 0.5, b.y0 + H * 0.72, rng, { orient: 'h' }, 1);
    const hedge = (x1, y1, x2, y2) => b.decor.push({ t: 'fence', x1, y1, x2, y2, style: 'hedge' });
    if (rng() < 0.7) hedge(b.x0 + 2, b.y1 - 2, b.x0 + L * 0.35, b.y1 - 2);
    if (rng() < 0.7) hedge(b.x0 + L * 0.55, b.y1 - 2, b.x1 - 2, b.y1 - 2);
  }

  _market(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: H, style: 'cobble' });
    const cols = 3 + ((rng() * 3) | 0);
    const rows = 2 + ((rng() * 3) | 0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = b.x0 + 50 + c * ((L - 100) / (cols - 1));
        const y = b.y0 + 46 + r * ((H - 92) / (rows - 1));
        this._add('kiosk', x, y, rng);
        this._place('crumb', x - 24, y + 20, rng, null, 0);
        this._place('crumb', x + 26, y + 18, rng, null, 0);
      }
    }
    let placed = 0;
    for (let t = 0; t < 160 && placed < 48; t++) {
      const x = b.x0 + 10 + rng() * (L - 20);
      const y = b.y0 + 10 + rng() * (H - 16);
      if (this._place('person', x, y, rng, null, 1.2)) placed++;
    }
    for (const [x, y] of [
      [b.x0 + 8, b.y0 + 8],
      [b.x1 - 8, b.y0 + 8],
      [b.x0 + 8, b.y1 - 8],
      [b.x1 - 8, b.y1 - 8],
    ]) {
      this._place('lamp', x, y, rng, null, 0);
    }
  }

  _parking(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const pitch = 34;
    const n = Math.floor((L - 20) / pitch);
    const nRows = 3 + ((rng() * 3) | 0);
    const rows = [];
    for (let i = 0; i < nRows; i++) rows.push(b.y0 + 30 + (i * (H - 60)) / (nRows - 1));
    const style = (rng() * 3) | 0;
    b.decor.push({ t: 'asphalt', x: b.x0, y: b.y0, w: L, h: H, rows, pitch, sx: b.x0 + 10, n, depth: 56 });
    if (style === 1) {
      const ly = b.y0 + H * (0.46 + rng() * 0.08);
      b.decor.push({ t: 'lawn', x: b.x0 + 8, y: ly, w: L - 16, h: 22, tone: (rng() * 3) | 0 });
      for (let k = 0; k < 3; k++) this._place('tree', b.x0 + L * (0.2 + k * 0.3), ly + 8, rng, null, -4);
    }
    for (const ry of rows) {
      for (let i = 0; i < n; i++) {
        if (rng() < 0.84) this._add('car', b.x0 + 10 + pitch * (i + 0.5), ry, rng, { orient: 'v' });
      }
    }
    if (style === 2) {
      this._add('van', b.x0 + L * 0.5, b.y0 + 18, rng, { orient: 'h' });
      this._place('bike', b.x0 + 16, b.y1 - 14, rng, { orient: 'h' }, 1);
    }
    this._place('kiosk', b.x1 - 34, b.y0 + 145, rng, null, 1);
    for (let k = 0; k < 3; k++) this._place('lamp', b.x0 + 60 + k * 130, b.y0 + 145, rng, null, 0);
    for (let k = 0; k < 6; k++) this._place('person', b.x0 + 20 + rng() * (L - 80), b.y0 + 128 + rng() * 34, rng, null, 1);
    for (let k = 0; k < 4; k++) this._place('cone', b.x0 + 30 + rng() * (L - 60), b.y0 + 316 + rng() * 10, rng, null, 1);
  }

  _garden(b, lx, ly, lw, lh, rng) {
    if (rng() < 0.5) {
      b.decor.push({ t: 'veg', x: lx + 6, y: ly + lh * 0.42, w: lw - 12, h: lh * 0.46 });
    } else {
      b.decor.push({ t: 'pond', cx: lx + lw * 0.5, cy: ly + lh * 0.62, rx: lw * 0.22, ry: 12 });
    }
    this._place('tree', lx + lw * (0.3 + rng() * 0.4), ly + lh * 0.2, rng, null, -4);
    this._place('bench', lx + lw * 0.5, ly + lh * 0.36, rng, { orient: 'h' }, 1);
    if (rng() < 0.5) this._place('bike', lx + 12, ly + lh - 14, rng, { orient: 'h' }, 1);
    this._place('crumb', lx + lw * 0.2, ly + lh * 0.85, rng, null, 0.5);
  }

  /** Stadium: big oval track filling a 2×2 lot, tall grandstand, crowd, and a painted STADIUM mark. */
  _stadium(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const cx = (b.x0 + b.x1) / 2;
    const cy = b.y0 + H * 0.52;
    const rx = L * 0.38;
    const ry = H * 0.32;
    b.decor.push({ t: 'grass', x: b.x0, y: b.y0, w: L, h: H });
    b.decor.push({ t: 'stadium', cx, cy, rx, ry });
    b.decor.push({ t: 'mark', cx, cy: b.y0 + 36, text: 'STADIUM', scale: 1.35 });
    // Grandstand as a row of buildings along the north edge.
    for (let k = 0; k < 3; k++) {
      this._add('building', b.x0 + L * (0.22 + k * 0.28), b.y0 + 48, rng, {
        variant: k % 4,
        sign: k === 1 ? 'STADIUM' : '',
      });
    }
    for (let k = 0; k < 8; k++) {
      if (rng() < 0.8) this._add('car', b.x0 + 40 + k * ((L - 80) / 7), b.y1 - 28, rng, { orient: 'h' });
    }
    for (let k = 0; k < 6; k++) this._place('lamp', b.x0 + 30 + k * ((L - 60) / 5), b.y0 + 90, rng, null, 0);
    for (let k = 0; k < 28; k++) {
      this._place('person', cx - rx * 0.7 + rng() * rx * 1.4, cy - ry - 36 + rng() * 22, rng, null, 1);
    }
    for (let k = 0; k < 10; k++) this._place('crumb', cx - rx * 0.5 + rng() * rx, cy + ry + 12 + rng() * 18, rng, null, 0.5);
    this._place('kiosk', b.x0 + 40, cy + ry * 0.75, rng, null, 2);
    this._place('cafe', b.x1 - 40, cy + ry * 0.75, rng, null, 2);
    this._place('kiosk', cx, b.y1 - 40, rng, null, 2);
  }

  /** Rail yard: four ballasted tracks with boxcars across a 2×2 lot, and a YARD mark. */
  _yard(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    b.decor.push({ t: 'paving', x: b.x0, y: b.y0, w: L, h: H, style: 'lot' });
    b.decor.push({ t: 'mark', cx: (b.x0 + b.x1) / 2, cy: b.y0 + 28, text: 'RAIL YARD', scale: 1.2 });
    const tracks = [b.y0 + H * 0.22, b.y0 + H * 0.4, b.y0 + H * 0.58, b.y0 + H * 0.76];
    for (const ty of tracks) b.decor.push({ t: 'rails', x: b.x0 + 8, y: ty - 9, w: L - 16, h: 18 });
    for (const ty of tracks) {
      let x = b.x0 + 16 + rng() * 40;
      while (x < b.x1 - 90) {
        if (rng() < 0.72) this._add('van', x + 40, ty, rng, { orient: 'h' });
        x += 100 + rng() * 36;
      }
    }
    this._add('building', b.x1 - 70, b.y0 + 70, rng, { variant: 2, sign: 'DEPOT' });
    const rail = (x1, y1, x2, y2) => b.decor.push({ t: 'fence', x1, y1, x2, y2, style: 'rail' });
    rail(b.x0 + 2, b.y0 + 2, b.x1 - 2, b.y0 + 2);
    rail(b.x0 + 2, b.y1 - 2, b.x1 - 2, b.y1 - 2);
    rail(b.x0 + 2, b.y0 + 2, b.x0 + 2, b.y1 - 2);
    rail(b.x1 - 2, b.y0 + 2, b.x1 - 2, b.y1 - 2);
    this._place('kiosk', b.x1 - 48, b.y0 + 48, rng, null, 2);
    for (let k = 0; k < 6; k++) this._place('cone', b.x0 + 24 + rng() * (L - 48), b.y1 - 48 + rng() * 14, rng, null, 1);
    for (let k = 0; k < 4; k++) this._place('lamp', b.x0 + 30 + k * ((L - 60) / 3), b.y0 + H * 0.5, rng, null, 0);
    for (let k = 0; k < 8; k++) this._place('crumb', b.x0 + 20 + rng() * (L - 40), b.y0 + 20 + rng() * (H - 40), rng, null, 0.5);
  }

  /** Utility yard: oversized water tower on a 2×2 lot with a painted WATER mark. */
  _utility(b, rng) {
    const L = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const cx = (b.x0 + b.x1) / 2;
    const cy = b.y0 + H * 0.48;
    b.decor.push({ t: 'lawn', x: b.x0, y: b.y0, w: L, h: H, tone: 2 });
    b.decor.push({ t: 'paving', x: cx - 70, y: cy - 70, w: 140, h: 140, style: 'slab' });
    b.decor.push({ t: 'mark', cx, cy: b.y0 + 32, text: 'WATER', scale: 1.4 });
    this._add('tower', cx, cy, rng, { variant: (rng() * 2) | 0 });
    for (let k = 0; k < 10; k++) {
      this._place('tree', b.x0 + 30 + rng() * (L - 60), b.y0 + 30 + rng() * (H - 60), rng, null, -4);
    }
    this._add('van', cx + 110, b.y1 - 50, rng, { orient: 'h' });
    this._add('van', cx - 110, b.y1 - 50, rng, { orient: 'h' });
    this._place('kiosk', b.x0 + 50, b.y1 - 50, rng, null, 2);
    this._place('hydrant', b.x1 - 36, b.y0 + 40, rng, null, 1);
    this._place('hydrant', b.x0 + 36, b.y0 + 40, rng, null, 1);
    for (let k = 0; k < 4; k++) this._place('lamp', b.x0 + 40 + k * ((L - 80) / 3), cy + 90, rng, null, 0);
    const rail = (x1, y1, x2, y2) => b.decor.push({ t: 'fence', x1, y1, x2, y2, style: 'picket' });
    rail(b.x0 + 2, b.y0 + 2, b.x1 - 2, b.y0 + 2);
    rail(b.x0 + 2, b.y0 + 2, b.x0 + 2, b.y1 - 2);
    rail(b.x1 - 2, b.y0 + 2, b.x1 - 2, b.y1 - 2);
    rail(b.x0 + 2, b.y1 - 2, b.x1 - 2, b.y1 - 2);
  }

  _streets(rng) {
    const { N, M, C, SHW } = LAYOUT;
    for (let j = 0; j <= N; j++) {
      const y = M + j * C;
      for (let i = 0; i < N; i++) {
        const s0 = M + i * C + SHW + 34;
        const s1 = M + (i + 1) * C - SHW - 34;
        for (const side of [-1, 1]) {
          for (let x = s0 + 32; x < s1 - 30; x += 66) {
            if (rng() < 0.3) {
              const kind = rng() < 0.18 ? 'van' : 'car';
              this._place(kind, x + (rng() - 0.5) * 8, y + side * (kind === 'van' ? 18 : 20), rng, null, 2);
            }
          }
        }
      }
    }
    for (let i = 0; i <= N; i++) {
      const x = M + i * C;
      for (let j = 0; j < N; j++) {
        const s0 = M + j * C + SHW + 34;
        const s1 = M + (j + 1) * C - SHW - 34;
        for (const side of [-1, 1]) {
          for (let y = s0 + 30; y < s1 - 28; y += 62) {
            if (rng() < 0.28) this._place('car', x + side * 20, y + (rng() - 0.5) * 8, rng, { orient: 'v' }, 2);
          }
        }
      }
    }
    // snack scatter at intersections — first bites for fresh holes
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const ix = M + i * C;
        const iy = M + j * C;
        for (let k = 0; k < 7; k++) {
          const a = rng() * Math.PI * 2;
          const d = 22 + rng() * 40;
          this._place('crumb', ix + Math.cos(a) * d, iy + Math.sin(a) * d, rng, null, 1);
        }
        if (rng() < 0.6) this._place('cone', ix + (rng() < 0.5 ? -1 : 1) * 30, iy - 30, rng, null, 1);
      }
    }
  }

  _sidewalk(b, rng) {
    const W = LAYOUT.WALK;
    const busy = b.type === 'main' || b.type === 'market' || b.type === 'civic';
    const L = b.x1 - b.x0;
    const sides = [
      { h: true, y: b.y0 - W / 2, curb: b.y0 - W + 5 },
      { h: true, y: b.y1 + W / 2, curb: b.y1 + W - 5 },
      { h: false, x: b.x0 - W / 2, curb: b.x0 - W + 5 },
      { h: false, x: b.x1 + W / 2, curb: b.x1 + W - 5 },
    ];
    for (const s of sides) {
      const at = (t, off = 0) =>
        s.h ? [b.x0 + t * L, s.y + off] : [s.x + off, b.y0 + t * L];
      for (const t of [0.17, 0.5, 0.83]) {
        const p = s.h ? [b.x0 + t * L, s.curb] : [s.curb, b.y0 + t * L];
        this._place('lamp', p[0], p[1], rng, null, 0);
      }
      if (rng() < 0.55) {
        const p = at(0.3 + rng() * 0.4, (rng() - 0.5) * 6);
        this._place('hydrant', p[0], p[1], rng, null, 1);
      }
      if (rng() < 0.45) {
        const p = at(0.12 + rng() * 0.2, (rng() - 0.5) * 5);
        this._place('mailbox', p[0], p[1], rng, null, 1);
      }
      const clusters = busy ? 5 : 2;
      for (let c = 0; c < clusters; c++) {
        const t = 0.05 + rng() * 0.9;
        const n = 1 + ((rng() * 3) | 0);
        for (let k = 0; k < n; k++) {
          const p = at(t + (k - 1) * 0.022, (rng() - 0.5) * 8);
          this._place('person', p[0], p[1], rng, null, 0.5);
        }
      }
      const extras = busy ? 5 : 2 + ((rng() * 2) | 0);
      for (let k = 0; k < extras; k++) {
        const roll = rng();
        const kind =
          roll < 0.22
            ? 'bench'
            : roll < 0.4
              ? 'bike'
              : roll < 0.58
                ? 'planter'
                : roll < 0.72
                  ? 'mailbox'
                  : roll < 0.86
                    ? 'cafe'
                    : 'hydrant';
        const p = at(0.08 + rng() * 0.84, 0);
        this._place(kind, p[0], p[1], rng, kind === 'bike' || kind === 'bench' ? { orient: rng() < 0.5 ? 'h' : 'v' } : null, 1);
      }
    }
  }

  /**
   * Pack dead lots / plazas / parks with small street furniture so zoomed-out
   * city blocks still read busy.
   */
  _fillStreetFurniture(rng) {
    const small = ['bench', 'hydrant', 'mailbox', 'planter', 'bike', 'cafe', 'cafe', 'planter', 'crumb'];
    for (const b of this.blocks) {
      const L = b.x1 - b.x0;
      const H = b.y1 - b.y0;
      const dens =
        b.type === 'park' || b.type === 'civic' || b.type === 'market' || b.type === 'downtown'
          ? 22
          : b.type === 'stadium' || b.type === 'yard' || b.type === 'utility' || b.type === 'harbour'
            ? 18
          : b.type === 'parking' || b.type === 'main' || b.type === 'mall' || b.type === 'industrial'
            ? 14
            : b.type === 'houses' || b.type === 'flats' || b.type === 'offices'
              ? 8
              : b.type === 'outskirts'
                ? 10
                : 12;
      let placed = 0;
      for (let t = 0; t < dens * 3 && placed < dens; t++) {
        const x = b.x0 + 10 + rng() * (L - 20);
        const y = b.y0 + 10 + rng() * (H - 20);
        const kind = small[(rng() * small.length) | 0];
        const opts = kind === 'bike' || kind === 'bench' ? { orient: rng() < 0.5 ? 'h' : 'v' } : null;
        const gap = kind === 'crumb' ? 0.5 : 1.2;
        if (this._place(kind, x, y, rng, opts, gap)) placed++;
      }
    }
    // Intersection pocket props — fill the open asphalt corners.
    const { N, M, C, SHW } = LAYOUT;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const ix = M + i * C;
        const iy = M + j * C;
        for (let k = 0; k < 3; k++) {
          const a = rng() * Math.PI * 2;
          const d = SHW + 8 + rng() * 26;
          const kind = small[(rng() * (small.length - 1)) | 0];
          this._place(kind, ix + Math.cos(a) * d, iy + Math.sin(a) * d, rng, null, 1);
        }
      }
    }
  }

  _spawnHoles(playerName) {
    const rng = this.rng;
    const { N, M, C } = LAYOUT;
    const cands = [];
    for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) cands.push({ x: M + i * C, y: M + j * C, i, j });
    const spots = [];
    // Spawn near town center so the first landmark is findable in the opening minutes.
    const mid = (N / 2) | 0;
    let centerIdx = cands.findIndex((c) => c.i === mid && c.j === mid);
    if (centerIdx < 0) centerIdx = (rng() * cands.length) | 0;
    spots.push(cands.splice(centerIdx, 1)[0]);
    while (spots.length < 8 && cands.length) {
      let best = 0;
      let bestD = -1;
      for (let c = 0; c < cands.length; c++) {
        let md = Infinity;
        for (const s of spots) md = Math.min(md, dist2(s.x, s.y, cands[c].x, cands[c].y));
        md *= 0.8 + rng() * 0.4;
        if (md > bestD) {
          bestD = md;
          best = c;
        }
      }
      spots.push(cands.splice(best, 1)[0]);
    }

    this.player = new Hole().spawn({
      name: playerName || 'Wanderer',
      isPlayer: true,
      x: spots[0].x,
      y: spots[0].y,
      radius: 24,
      colorIndex: 0,
    });
    this.holes.push(this.player);

    let spot = 1;
    const usedNames = new Set();
    for (let p = 0; p < BOT_PROFILES.length; p++) {
      const profile = BOT_PROFILES[p];
      const copies = p < 3 ? 2 : 1;
      for (let c = 0; c < copies; c++) {
        let name = profile.names[(rng() * profile.names.length) | 0];
        for (let n = 0; n < profile.names.length; n++) {
          const candidate = profile.names[(n + c + p) % profile.names.length];
          if (!usedNames.has(candidate)) {
            name = candidate;
            break;
          }
        }
        if (usedNames.has(name)) name = `${name}${c + 1}`;
        usedNames.add(name);
        const s = spots[spot++] || spots[spots.length - 1];
        this.holes.push(
          new Hole().spawn({
            name,
            botType: profile.type,
            x: s.x,
            y: s.y,
            radius: 21 + rng() * 5,
            colorIndex: (p + c + 1) % 6,
          })
        );
      }
    }
  }

  holeById(id) {
    for (let i = 0; i < this.holes.length; i++) {
      if (this.holes[i].id === id) return this.holes[i];
    }
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* Simulation                                                        */
  /* ---------------------------------------------------------------- */

  step(dt) {
    if (!this.running) return;
    if (dt > 0.05) dt = 0.05;
    this.time += dt;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.running = false;
      // Solo never ends on '(out)' — finish any pending soft respawn.
      if (this.player && !this.player.alive) this._respawnPlayer();
    }

    const p = this.player;
    if (p && !p.alive && p._respawnAt > 0 && this.time >= p._respawnAt) {
      this._respawnPlayer();
    }

    const rng = this.rng;
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (!h.isPlayer) updateBot(h, this, dt, rng);
    }

    const cmds = this.session.collectLocalCommands(this.holes);
    this.session.applyCommands(this, cmds);

    for (let i = 0; i < this.holes.length; i++) this.holes[i].updateMotion(dt);
    this._emitTrails(dt);
    for (let i = 0; i < this.holes.length; i++) this.holes[i]._now = this.time;
    this._expireBuffs();
    this._magnet();
    this._pullPickups(dt);
    this._collectPickups();

    // Mild early soft-cap only — real leads are allowed after the opening.
    this._paceBots();
    for (let i = 0; i < this.holes.length; i++) this.holes[i]._scoreAtPace = this.holes[i].score;
    const scoreBefore = p ? p.score : 0;

    this._resolveSwallows(dt, rng);
    this._resolveHoles();
    this._updateWobbling(dt);
    this._updateFalling(dt);
    this.particles.update(dt);

    if (p) {
      const gained = Math.max(0, p.score - scoreBefore);
      const inst = gained / Math.max(dt, 1e-3);
      const a = 1 - Math.exp(-dt / 5);
      this._playerRate = this._playerRate * (1 - a) + inst * a;
      this._prevPlayerScore = p.score;
    }
    this._paceRates(dt);
    this._paceBots();
    this._updateDensityHint();
    this._refill(dt);
    this._pickupTick(dt);
    this._ensureNearBuffs();
  }

  _inFocus(x, y) {
    const f = this.focus;
    return !!f && x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1;
  }

  _nearHole(x, y) {
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (!h.alive) continue;
      const reach = 220 + h.radius * 2;
      if (dist2(h.x, h.y, x, y) < reach * reach) return true;
    }
    return false;
  }

  /** Sparse, off-camera spot inside a random block; null if none found this tick. */
  _openSpot(rnd, minHole) {
    for (let t = 0; t < 14; t++) {
      const b = this.blocks[(rnd() * this.blocks.length) | 0];
      const x = b.x0 + 14 + rnd() * (b.x1 - b.x0 - 28);
      const y = b.y0 + 14 + rnd() * (b.y1 - b.y0 - 28);
      if (this._inFocus(x, y)) continue;
      let md = Infinity;
      for (let i = 0; i < this.holes.length; i++) {
        const h = this.holes[i];
        if (h.alive) md = Math.min(md, Math.hypot(h.x - x, h.y - y) - h.radius);
      }
      if (md < minHole) continue;
      if (this._occupied(x, y, 26)) continue;
      return { x, y };
    }
    return null;
  }

  /** True when a prop's footprint overlaps the circle (grid query is cell-based, so filter by distance). */
  _occupied(x, y, r) {
    const near = this.grid.queryCircle(x, y, r + 40, this._refillBuf);
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      const reach = r + o.radius;
      if (dist2(o.x, o.y, x, y) < reach * reach) return true;
    }
    return false;
  }

  _spawnPickup(type, rnd, minHole, nearPlayer = false) {
    const spot = nearPlayer ? this._spotNearPlayer(rnd, minHole) : this._openSpot(rnd, minHole);
    if (!spot) return null;
    const p = { type, x: spot.x, y: spot.y, id: this._pickupId++, ph: rnd() * Math.PI * 2 };
    this.pickups.push(p);
    return p;
  }

  /** Prefer a ring around the player so power-ups are findable early. */
  _spotNearPlayer(rnd, minHole) {
    const h = this.player;
    if (!h) return this._openSpot(rnd, minHole);
    for (let t = 0; t < 32; t++) {
      const ang = rnd() * Math.PI * 2;
      const dist = minHole + 28 + rnd() * 200;
      const x = h.x + Math.cos(ang) * dist;
      const y = h.y + Math.sin(ang) * dist;
      if (x < 80 || y < 80 || x > this.width - 80 || y > this.height - 80) continue;
      if (this._occupied(x, y, 22)) continue;
      return { x, y };
    }
    return this._openSpot(rnd, minHole);
  }

  /**
   * Pack tiny edibles around spawn so a casual wanderer is visibly growing
   * within the first 5–10 seconds.
   */
  _seedSpawnSnacks(rnd) {
    const h = this.player;
    if (!h) return;
    const snacks = [
      'crumb',
      'crumb',
      'crumb',
      'cone',
      'cone',
      'person',
      'person',
      'hydrant',
      'mailbox',
      'bike',
      'planter',
      'bench',
    ];
    for (let i = 0; i < 120; i++) {
      const ang = rnd() * Math.PI * 2;
      const dist = 22 + rnd() * 260;
      const kind = snacks[(rnd() * snacks.length) | 0];
      const opts = kind === 'bike' || kind === 'bench' ? { orient: rnd() < 0.5 ? 'h' : 'v' } : null;
      this._place(kind, h.x + Math.cos(ang) * dist, h.y + Math.sin(ang) * dist, rnd, opts, 1);
    }
    for (let i = 0; i < 60; i++) {
      const ang = rnd() * Math.PI * 2;
      const dist = 16 + rnd() * 110;
      const kind = rnd() < 0.4 ? 'crumb' : rnd() < 0.68 ? 'cone' : rnd() < 0.88 ? 'person' : 'hydrant';
      this._place(kind, h.x + Math.cos(ang) * dist, h.y + Math.sin(ang) * dist, rnd, null, 1);
    }
  }

  _spawnStartPickups(rnd) {
    // Always seed every buff type close to the player, plus extras.
    for (const type of BUFF_TYPES) {
      if (!this._spawnPickup(type, rnd, 70, true)) this._spawnPickup(type, rnd, 50, false);
    }
    // Extra Speed pickups so map-crossing stays lively.
    for (let k = 0; k < 2; k++) {
      if (!this._spawnPickup('speed', rnd, 90 + k * 35, true)) this._spawnPickup('speed', rnd, 60, false);
    }
    for (let k = 0; k < 2; k++) {
      this._spawnPickup(BUFF_TYPES[(rnd() * BUFF_TYPES.length) | 0], rnd, 100 + k * 40, true);
    }
    for (let k = 0; k < 3; k++) {
      if (!this._spawnPickup(GOLD, rnd, 90 + k * 30, true)) this._spawnPickup(GOLD, rnd, 70, false);
    }
    this._spawnPickup(BUFF_TYPES[(rnd() * BUFF_TYPES.length) | 0], rnd, 220, false);
  }

  _rollBuffType(rnd) {
    // Bias Speed ~2× vs other buffs.
    const roll = rnd();
    if (roll < 0.42) return 'speed';
    if (roll < 0.62) return 'magnet';
    if (roll < 0.81) return 'grow';
    return 'shield';
  }

  _pickupTick(dt) {
    this._pickupT -= dt;
    if (this._pickupT > 0) return;
    this._pickupT = PICKUP_EVERY * 0.85;
    if (this.pickups.length >= PICKUP_MAX) return;
    const rnd = this._refillRnd;
    const type = rnd() < 0.82 ? this._rollBuffType(rnd) : GOLD;
    this._spawnPickup(type, rnd, 110, true);
  }

  /** Keep 2–3 buff pickups within a short drive of the player. */
  _ensureNearBuffs() {
    const h = this.player;
    if (!h || !h.alive) return;
    let near = 0;
    let nearSpeed = 0;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.type === GOLD) continue;
      if (dist2(p.x, p.y, h.x, h.y) < 380 * 380) {
        near++;
        if (p.type === 'speed') nearSpeed++;
      }
    }
    const rnd = this._refillRnd;
    let guard = 0;
    while (near < 3 && this.pickups.length < PICKUP_MAX && guard++ < 4) {
      const type = nearSpeed < 1 && rnd() < 0.7 ? 'speed' : this._rollBuffType(rnd);
      if (this._spawnPickup(type, rnd, 80, true)) {
        near++;
        if (type === 'speed') nearSpeed++;
      } else break;
    }
  }

  /** Gentle pull so driving near a pickup finishes the grab. */
  _pullPickups(dt) {
    const list = this.pickups;
    if (!list.length) return;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      let best = null;
      let bestD = PICKUP_PULL;
      for (let j = 0; j < this.holes.length; j++) {
        const h = this.holes[j];
        if (!h.alive) continue;
        const d = Math.hypot(p.x - h.x, p.y - h.y);
        const reach = PICKUP_PULL + (h.isPlayer ? 40 : 0);
        if (d < bestD && d < reach) {
          bestD = d;
          best = h;
        }
      }
      if (!best || bestD < 4) continue;
      const step = Math.min(bestD, PICKUP_PULL_SPEED * dt * (best.isPlayer ? 1.25 : 0.7));
      const inv = 1 / bestD;
      p.x += (best.x - p.x) * inv * step;
      p.y += (best.y - p.y) * inv * step;
    }
  }

  _collectPickups() {
    const list = this.pickups;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      // Prefer the player so a bot sharing the tile can't snatch the toast/HUD feedback.
      let taker = null;
      let best = Infinity;
      for (let j = 0; j < this.holes.length; j++) {
        const h = this.holes[j];
        if (!h.alive) continue;
        const reach = h.radius + (h.isPlayer ? 58 : 22);
        const d2 = dist2(h.x, h.y, p.x, p.y);
        if (d2 > reach * reach) continue;
        const rank = h.isPlayer ? d2 - 1e9 : d2;
        if (rank < best) {
          best = rank;
          taker = h;
        }
      }
      if (!taker) continue;
      this._applyPickup(taker, p.type);
      list[i] = list[list.length - 1];
      list.pop();
    }
  }

  _applyPickup(h, type) {
    const t = this.time;
    if (type === GOLD) {
      h.goldCoins++;
    } else if (type === 'speed') {
      h._speedUntil = t + POWERUPS.speed.dur;
    } else if (type === 'magnet') {
      h._magnetUntil = t + POWERUPS.magnet.dur;
    } else if (type === 'shield') {
      h._shieldUntil = t + POWERUPS.shield.dur;
      h._protectUntil = Math.max(h._protectUntil, t + POWERUPS.shield.dur);
    } else if (type === 'grow') {
      if (h._growUntil <= t) h.targetRadius *= POWERUPS.grow.mult;
      h._growUntil = t + POWERUPS.grow.dur;
    }
    if (h.isPlayer && this.onPickup) this.onPickup(type);
  }

  _expireBuffs() {
    const t = this.time;
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (h._growUntil <= 0) continue;
      if (t < h._growUntil && h.alive) continue;
      h._growUntil = 0;
      if (h.alive) h.targetRadius = Math.max(h.radius * 0.5, h.targetRadius / POWERUPS.grow.mult);
    }
  }

  /** Magnet: small props inside the pull radius slide into the hole, a few per frame. */
  _magnet() {
    const reach = POWERUPS.magnet.pull;
    for (let hi = 0; hi < this.holes.length; hi++) {
      const h = this.holes[hi];
      if (!h.alive || h._magnetUntil <= this.time) continue;
      const near = this.grid.queryCircle(h.x, h.y, reach, this._nearBuf);
      let pulled = 0;
      for (let i = 0; i < near.length && pulled < 6; i++) {
        const o = near[i];
        if (!o.alive || o.state !== 'idle' || o.radius > h.radius * 0.92) continue;
        if (dist2(o.x, o.y, h.x, h.y) > reach * reach) continue;
        o.beginFall(h, this.rng);
        this.falling.push(o);
        pulled++;
      }
    }
  }

  /** Gentle, capped prop refill, placed in the sparsest spot away from holes and the camera. */
  _refill(dt) {
    this._refillT -= dt;
    if (this._refillT > 0) return;
    this._refillT = REFILL_EVERY;
    if (this._refilled >= REFILL_CAP || this.objects.length >= MAX_OBJECTS - 64) return;
    const rnd = this._refillRnd;
    let best = null;
    let bestN = Infinity;
    for (let t = 0; t < 6; t++) {
      const b = this.blocks[(rnd() * this.blocks.length) | 0];
      const x = b.x0 + 8 + rnd() * (b.x1 - b.x0 - 16);
      const y = b.y0 + 8 + rnd() * (b.y1 - b.y0 - 16);
      if (this._inFocus(x, y) || this._nearHole(x, y)) continue;
      const n = this.grid.queryCircle(x, y, 90, this._refillBuf).length;
      if (n < bestN) {
        bestN = n;
        best = { x, y };
      }
    }
    if (!best) return;
    let roll = rnd() * REFILL_WEIGHT;
    let kind = REFILL_KINDS[0][0];
    for (let i = 0; i < REFILL_KINDS.length; i++) {
      roll -= REFILL_KINDS[i][1];
      if (roll < 0) {
        kind = REFILL_KINDS[i][0];
        break;
      }
    }
    const opts = kind === 'bike' || kind === 'bench' ? { orient: rnd() < 0.5 ? 'h' : 'v' } : null;
    if (this._place(kind, best.x, best.y, rnd, opts, 1)) this._refilled++;
  }

  /**
   * Very mild early soft-cap only. After 40s, real leads stand — no late clawback.
   */
  _paceBots() {
    const p = this.player;
    if (!p || this.time >= 40) return;
    const refR = p.alive ? p.targetRadius : Math.max(24, p._respawnRadius || 24);
    const refS = Math.max(p.score, 1);
    const rCap = refR * 1.7;
    const sCap = refS * 1.75;
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (h.isPlayer || !h.alive) continue;
      if (h.targetRadius > rCap) h.targetRadius = rCap;
      if (h.radius > rCap) h.radius = rCap;
      if (h.score > sCap) h.score = Math.round(sCap);
    }
  }

  /**
   * Mild rate leash only while a bot is wildly ahead early/mid. Late round: off.
   */
  _paceRates(dt) {
    const p = this.player;
    if (!p || this.time > 85) return;
    const leadMul = this.time > 55 ? 2.4 : 1.85;
    const maxRate = Math.max(55, this._playerRate) * leadMul;
    const maxGain = maxRate * dt + 24;
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (h.isPlayer || !h.alive) continue;
      const gained = h.score - (h._scoreAtPace || 0);
      if (h.score > p.score * 1.35 && gained > maxGain) {
        h.score = Math.round(h._scoreAtPace + maxGain);
      }
      h._scoreAtPace = h.score;
    }
  }

  /** Soften early bot gains so a decent human can stay competitive; no late clawback. */
  _botGainScale(h) {
    if (!h || h.isPlayer) return 1;
    if (this.time >= 85) return 1;
    const p = this.player;
    if (!p) return 1;
    const ref = Math.max(p.score, 1);
    const ratio = h.score / ref;
    if (this.time < 50) {
      if (ratio > 1.25) return 0.4;
      if (ratio > 1.05) return 0.62;
      return 0.78;
    }
    if (ratio > 1.7) return 0.75;
    if (ratio > 1.35) return 0.88;
    return 1;
  }

  /**
   * When the player drifts over sparse outskirts, point faintly back toward denser
   * city and ease a soft inland nudge — never a hard rubber-band.
   */
  _updateDensityHint() {
    const p = this.player;
    if (!p || !p.alive) {
      this.densityHint = null;
      return;
    }
    const near = this.grid.queryCircle(p.x, p.y, 160, this._nearBuf);
    let edible = 0;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.alive && o.state !== 'falling' && o.state !== 'gone' && o.radius <= p.radius * 0.95) edible++;
    }
    const { N, M, C } = LAYOUT;
    const cx = M + ((N - 1) / 2) * C;
    const cy = M + ((N - 1) / 2) * C;
    const onRim = p.x < M + C * 1.2 || p.y < M + C * 1.2 || p.x > this.width - M - C * 1.2 || p.y > this.height - M - C * 1.2;
    if (edible >= 6 && !onRim) {
      this.densityHint = null;
      return;
    }
    this.densityHint = { x: cx, y: cy, label: 'Town', sparse: edible < 4 };
    if (edible < 4 && onRim) {
      const dx = cx - p.x;
      const dy = cy - p.y;
      const len = Math.hypot(dx, dy) || 1;
      p.vx += (dx / len) * 18;
      p.vy += (dy / len) * 18;
    }
  }

  _emitTrails(dt) {
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      const fx = h.alive ? trailFx(h) : null;
      if (!fx) continue;
      h._trailT = (h._trailT || 0) - dt;
      if (h._trailT > 0) continue;
      if (Math.hypot(h.vx, h.vy) < 40) {
        h._trailT = 0;
        continue;
      }
      h._trailT = 0.08;
      this.particles.trail(h.x, h.y, h.radius, fx);
    }
  }

  _resolveSwallows(dt, rng) {
    for (let hi = 0; hi < this.holes.length; hi++) {
      const hole = this.holes[hi];
      if (!hole.alive) continue;
      const near = this.grid.queryCircle(hole.x, hole.y, hole.radius + 12, this._nearBuf);
      for (let i = 0; i < near.length; i++) {
        const o = near[i];
        if (o.alive && o.state !== 'falling') this._trySwallowObject(hole, o, rng);
      }
    }
  }

  _trySwallowObject(hole, obj, rng) {
    if (obj.state === 'falling' || obj.state === 'gone') return;
    const d2 = dist2(hole.x, hole.y, obj.x, obj.y);
    const r = hole.radius;
    const rim = r + obj.radius * 0.4;
    if (d2 > rim * rim) return;
    // Too big: tip on the lip so the player sees the refusal.
    if (obj.radius > r * 0.92) {
      if (obj.state === 'idle') {
        obj.beginWobble(hole);
        this.wobbling.push(obj);
      }
      return;
    }
    // Swallowable: start the tip/fall as soon as the object overlaps the opening
    // so the tip, tilt and drop are visible outside the rim (~250–400 ms).
    if (d2 < (r * 1.06) * (r * 1.06)) {
      obj.beginFall(hole, rng);
      this.falling.push(obj);
      this.particles.dust(obj.x, obj.y, Math.min(obj.radius, 40), this.reducedMotion ? 2 : 5);
    } else if (obj.state === 'idle') {
      obj.beginWobble(hole);
      this.wobbling.push(obj);
    }
  }

  _updateWobbling(dt) {
    const list = this.wobbling;
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      const h = o.wobbleHole;
      let keep = o.state === 'wobbling' && o.alive && h && h.alive;
      if (keep) {
        const rim = h.radius + o.radius * 0.5;
        keep = dist2(h.x, h.y, o.x, o.y) < rim * rim;
      }
      if (keep) {
        o.wobbleT += dt;
      } else {
        if (o.state === 'wobbling') {
          o.state = 'idle';
          o.wobbleHole = null;
        }
        list[i] = list[list.length - 1];
        list.pop();
      }
    }
  }

  _resolveHoles() {
    const hs = this.holes;
    for (let i = 0; i < hs.length; i++) {
      for (let j = 0; j < hs.length; j++) {
        if (i !== j) this._trySwallowHole(hs[i], hs[j]);
      }
    }
  }

  _trySwallowHole(a, b) {
    if (!a.alive || !b.alive) return;
    if (b._protectUntil > this.time) return;
    const needRatio = a.isPlayer ? 1.02 : 1.05;
    if (a.radius < b.radius * needRatio) return;
    const d2 = dist2(a.x, a.y, b.x, b.y);
    const need = a.radius * (a.isPlayer ? 0.78 : 0.7);
    if (d2 > need * need) return;
    const scale = this._botGainScale(a);
    const mass = b.radius * 0.45;
    let bonus = Math.round(b.score * 0.35) + 50;
    if (!a.isPlayer) {
      // Hole-on-hole transfers are the main snowball — keep them modest for bots.
      bonus = Math.round(bonus * (this.time < 45 ? 0.22 : 0.4) * scale);
    }
    a.growFromMass(mass, scale);
    a.score += bonus;
    const victimR = b.radius;
    b.alive = false;
    if (b.isPlayer) {
      // Soft respawn: keep score, come back at ~60% prior size with protection.
      b._deathRadius = victimR;
      b._respawnRadius = Math.max(24, victimR * 0.6);
      b._respawnAt = this.time + 2;
      b.radius = b._respawnRadius;
      b.targetRadius = b._respawnRadius;
      b.vx = 0;
      b.vy = 0;
      b.clearTarget();
    }
    this.particles.puff(b.x, b.y, victimR, 1, this.reducedMotion, puffFx(a));
    this.particles.scorePop(a.x, a.y, a.radius, `+${bonus}`);
    if (a.isPlayer) {
      a.swallows = (a.swallows || 0) + 1;
      this.sfx.gulp(victimR);
    }
    if (this.onGulp) this.onGulp(a, 'hole', b);
  }

  _updateFalling(dt) {
    const slow = this.reducedMotion ? 0.7 : 1;
    const list = this.falling;
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      const h = o.wobbleHole;
      if (!h || !h.alive) {
        this._removeObject(o);
        list[i] = list[list.length - 1];
        list.pop();
        continue;
      }
      // ~350–450 ms: lean in, slide to center, then drop.
      const sizeK = 1 / (1 + o.radius / 220);
      const rate = (2.35 + 0.45 * sizeK) * slow;
      o.fallDepth += dt * rate;
      // base slides from where it stood toward the (moving) hole center
      const k = Math.min(1, o.fallDepth / 0.78);
      const e = k * k * (3 - 2 * k) * 0.98;
      o.x = o.fx0 + (h.x - o.fx0) * e;
      o.y = o.fy0 + (h.y - o.fy0) * e;

      if (o.fallDepth >= 1) {
        const scale = this._botGainScale(h);
        h.growFromMass(o.mass, scale);
        const pts = Math.round(o.score * scale);
        h.score += pts;
        h.squash = Math.min(h.squash, 0.68 - Math.min(0.1, (o.radius / h.radius) * 0.1));
        h.squashT = 0.28;
        const big = o.radius > h.radius * 0.32 || o.radius > 22;
        if (this.time - (h.puffAt || -1) > 0.14 || big) {
          h.puffAt = this.time;
          this.particles.puff(h.x, h.y, h.radius, Math.min(1.15, 0.55 + o.radius / h.radius), this.reducedMotion, puffFx(h));
          if (big) this.particles.rimCrumbs(h.x, h.y, h.radius, this.reducedMotion);
        }
        this.particles.scorePop(h.x, h.y, h.radius, `+${pts}`);
        h.eaten++;
        if (h.isPlayer) this.sfx.gulp(o.radius);
        if (this.onGulp) this.onGulp(h, o.kind, o);
        this._removeObject(o);
        list[i] = list[list.length - 1];
        list.pop();
      }
    }
  }

  /** Soft respawn: keep score, return at ~60% prior radius with 2s protection. */
  _respawnPlayer() {
    const p = this.player;
    if (!p || p.alive) return;
    let bestX = p.x;
    let bestY = p.y;
    let best = -1;
    for (let t = 0; t < 28; t++) {
      const x = 180 + this.rng() * (this.width - 360);
      const y = 180 + this.rng() * (this.height - 360);
      let md = Infinity;
      for (let i = 0; i < this.holes.length; i++) {
        const h = this.holes[i];
        if (h === p || !h.alive) continue;
        const d = Math.hypot(h.x - x, h.y - y) - h.radius;
        if (d < md) md = d;
      }
      if (md > best) {
        best = md;
        bestX = x;
        bestY = y;
      }
    }
    const r = Math.max(24, p._respawnRadius || (p._deathRadius || 40) * 0.6);
    p.x = bestX;
    p.y = bestY;
    p.vx = 0;
    p.vy = 0;
    p.radius = r;
    p.targetRadius = r;
    p.alive = true;
    p.squash = 1;
    p.squashT = 0;
    p._respawnAt = 0;
    p._protectUntil = this.time + 2;
    p.clearTarget();
  }

  _removeObject(o) {
    if (o.initial) {
      this.consumedInitial++;
      o.initial = false;
    }
    o.alive = false;
    o.state = 'gone';
    this.grid.remove(o);
  }

  leaderboard() {
    return this.holes
      .filter((h) => h.alive || h.score > 0)
      .map((h) => ({
        id: h.id,
        name: h.name,
        score: h.score,
        radius: h.radius,
        alive: h.alive,
        isPlayer: h.isPlayer,
      }))
      .sort((a, b) => b.score - a.score || b.radius - a.radius);
  }
}
