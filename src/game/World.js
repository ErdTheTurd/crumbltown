import { WORLD } from './palette.js';
import { mulberry32, dist2, preferReducedMotion } from './util.js';
import { SpatialHash } from './SpatialHash.js';
import { WorldObject, resetObjectIds } from './entities/WorldObject.js';
import { Hole, resetHoleIds } from './entities/Hole.js';
import { ParticlePool } from './entities/Particles.js';
import { pickKind, KINDS } from './entities/kinds.js';

function kindRadius(kind) {
  return (KINDS[kind] && KINDS[kind].radius) || 12;
}
import { BOT_PROFILES, updateBot } from './ai/bots.js';
import { SessionStub } from './net/SessionStub.js';

const MAX_OBJECTS = 980;

export class World {
  constructor(sfx) {
    this.width = WORLD.width;
    this.height = WORLD.height;
    this.roundSeconds = WORLD.roundSeconds;
    this.timeLeft = WORLD.roundSeconds;
    this.time = 0;
    this.running = false;
    this.objects = [];
    this.objectPool = [];
    this.holes = [];
    this.grid = new SpatialHash(WORLD.cellSize, WORLD.width, WORLD.height);
    this.particles = new ParticlePool();
    this.sfx = sfx;
    this.session = new SessionStub();
    this.rng = mulberry32(1);
    this.reducedMotion = preferReducedMotion();
    this.player = null;
    this._nearBuf = [];
    this.blocks = [];
    this.onGulp = null;
  }

  start(playerName, seed = (Math.random() * 1e9) | 0) {
    this.rng = mulberry32(seed);
    resetObjectIds();
    resetHoleIds();
    this.time = 0;
    this.timeLeft = this.roundSeconds;
    this.running = true;
    this.particles.clear();
    this.objects.length = 0;
    this.objectPool.length = 0;
    this.holes.length = 0;
    this.blocks.length = 0;
    this.reducedMotion = preferReducedMotion();

    this._generateCityLayout();
    this._spawnObjects();
    this._spawnHoles(playerName);
  }

  _allocObject() {
    return this.objectPool.pop() || new WorldObject();
  }

  _freeObject(o) {
    o.alive = false;
    o.state = 'gone';
    this.objectPool.push(o);
  }

  _generateCityLayout() {
    const rng = this.rng;
    const cols = 8;
    const rows = 8;
    const margin = 140;
    const bw = (this.width - margin * 2) / cols;
    const bh = (this.height - margin * 2) / rows;
    const styles = ['yard', 'plaza', 'garden', 'market', 'mews'];
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const jitter = 10;
        const x = margin + gx * bw + (rng() - 0.5) * jitter;
        const y = margin + gy * bh + (rng() - 0.5) * jitter;
        // Tight parcels — thin streets so land fills up
        const w = bw - 36 - rng() * 10;
        const h = bh - 36 - rng() * 10;
        const park = rng() < 0.07;
        this.blocks.push({
          x,
          y,
          w,
          h,
          park,
          style: park ? 'park' : styles[(rng() * styles.length) | 0],
          seed: (rng() * 1e6) | 0,
          fence: rng() < 0.65,
          patio: rng() < 0.5,
        });
      }
    }
  }

  _spawnObjects() {
    const rng = this.rng;

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.park || b.style === 'park') {
        for (let t = 0; t < 7; t++) {
          const x = b.x + 28 + rng() * (b.w - 56);
          const y = b.y + 28 + rng() * (b.h - 56);
          const kind = rng() < 0.55 ? 'tree' : rng() < 0.8 ? 'bench' : 'person';
          if (!this._tooCrowded(x, y, 18)) {
            this.objects.push(this._allocObject().spawn(kind, x, y, rng));
          }
        }
        continue;
      }

      const bigKinds =
        b.style === 'market'
          ? ['shop', 'shop', 'kiosk', 'van']
          : b.style === 'mews'
            ? ['house', 'house', 'house', 'shop']
            : b.style === 'plaza'
              ? ['building', 'shop', 'kiosk', 'building']
              : b.style === 'garden'
                ? ['house', 'tree', 'house', 'tree']
                : ['house', 'house', 'shop', 'tree'];

      // Pack 5–7 buildings/props onto each parcel footprint
      const n = 5 + ((rng() * 3) | 0);
      for (let k = 0; k < n; k++) {
        const kind = bigKinds[(rng() * bigKinds.length) | 0];
        const col = k % 3;
        const row = (k / 3) | 0;
        const x = b.x + 24 + col * (b.w * 0.3) + rng() * 14;
        const y = b.y + 28 + row * (b.h * 0.26) + rng() * 12;
        if (!this._tooCrowded(x, y, kindRadius(kind) * 1.05)) {
          this.objects.push(this._allocObject().spawn(kind, x, y, rng));
        }
      }

      // Yard / sidewalk clutter fills leftover land — grid + jitter
      const clutterN = 10 + ((rng() * 6) | 0);
      for (let c = 0; c < clutterN; c++) {
        if (this.objects.length >= MAX_OBJECTS) break;
        const roll = rng();
        const kind =
          roll < 0.22
            ? 'tree'
            : roll < 0.35
              ? 'bench'
              : roll < 0.48
                ? 'hydrant'
                : roll < 0.62
                  ? 'cone'
                  : roll < 0.8
                    ? 'person'
                    : roll < 0.9
                      ? 'bike'
                      : 'crumb';
        const cols = 4;
        const rows = 3;
        const gx = c % cols;
        const gy = ((c / cols) | 0) % rows;
        const x = b.x + 14 + (gx + 0.3 + rng() * 0.5) * ((b.w - 28) / cols);
        const y = b.y + 14 + (gy + 0.3 + rng() * 0.5) * ((b.h - 28) / rows);
        if (!this._tooCrowded(x, y, 12)) {
          this.objects.push(this._allocObject().spawn(kind, x, y, rng));
        }
      }
    }

    // Street lanes packed with cars, people, cones
    this._spawnStreetFurniture(rng);

    // Snack clusters in remaining gaps
    const clusterCount = 36;
    for (let c = 0; c < clusterCount; c++) {
      const cx = 100 + rng() * (this.width - 200);
      const cy = 100 + rng() * (this.height - 200);
      const n = 5 + ((rng() * 6) | 0);
      for (let k = 0; k < n; k++) {
        const kind = rng() < 0.5 ? 'crumb' : rng() < 0.75 ? 'cone' : 'person';
        const x = cx + (rng() - 0.5) * 60;
        const y = cy + (rng() - 0.5) * 60;
        if (this._tooCrowded(x, y, 12)) continue;
        this.objects.push(this._allocObject().spawn(kind, x, y, rng));
      }
    }

    const count = Math.max(0, MAX_OBJECTS - this.objects.length);
    for (let i = 0; i < count; i++) {
      const kind = pickKind(rng);
      let x;
      let y;
      let tries = 0;
      do {
        if (this.blocks.length && rng() < 0.7) {
          const b = this.blocks[(rng() * this.blocks.length) | 0];
          x = b.x + 16 + rng() * Math.max(12, b.w - 32);
          y = b.y + 16 + rng() * Math.max(12, b.h - 32);
        } else {
          x = 70 + rng() * (this.width - 140);
          y = 70 + rng() * (this.height - 140);
        }
        tries++;
      } while (tries < 8 && this._tooCrowded(x, y, kindRadius(kind) * 1.25));
      if (this.objects.length >= MAX_OBJECTS) break;
      this.objects.push(this._allocObject().spawn(kind, x, y, rng));
    }
    // Hard cap — street packing can overshoot before fill loop
    while (this.objects.length > MAX_OBJECTS) this.objects.pop();
  }

  _spawnStreetFurniture(rng) {
    // Cars parked along parcel edges / avenues
    for (let i = 0; i < this.blocks.length; i++) {
      if (this.objects.length >= MAX_OBJECTS - 40) break;
      const b = this.blocks[i];
      const parked = 1 + ((rng() * 3) | 0);
      for (let p = 0; p < parked; p++) {
        const side = p % 4;
        let x;
        let y;
        if (side === 0) {
          x = b.x + 20 + rng() * (b.w - 40);
          y = b.y - 22;
        } else if (side === 1) {
          x = b.x + b.w + 22;
          y = b.y + 20 + rng() * (b.h - 40);
        } else if (side === 2) {
          x = b.x + 20 + rng() * (b.w - 40);
          y = b.y + b.h + 22;
        } else {
          x = b.x - 22;
          y = b.y + 20 + rng() * (b.h - 40);
        }
        if (x < 80 || y < 80 || x > this.width - 80 || y > this.height - 80) continue;
        const kind = rng() < 0.7 ? 'car' : rng() < 0.85 ? 'van' : 'bike';
        if (!this._tooCrowded(x, y, kindRadius(kind) * 1.1)) {
          this.objects.push(this._allocObject().spawn(kind, x, y, rng));
        }
      }
      // People on sidewalks
      for (let p = 0; p < 3; p++) {
        const x = b.x - 10 + rng() * (b.w + 20);
        const y = b.y - 10 + rng() * (b.h + 20);
        if (!this._tooCrowded(x, y, 14)) {
          this.objects.push(this._allocObject().spawn('person', x, y, rng));
        }
      }
    }
  }

  _tooCrowded(x, y, minD) {
    // Sample recent objects only for spawn-time density — O(k) not O(n²)
    const n = this.objects.length;
    const start = Math.max(0, n - 140);
    const min2 = minD * minD;
    for (let i = start; i < n; i++) {
      const o = this.objects[i];
      if (dist2(o.x, o.y, x, y) < min2) return true;
    }
    // Also check a few random earlier ones
    for (let t = 0; t < 12 && n > 0; t++) {
      const o = this.objects[(Math.random() * n) | 0];
      if (dist2(o.x, o.y, x, y) < min2) return true;
    }
    return false;
  }

  _spawnHoles(playerName) {
    const rng = this.rng;
    const spots = this._spreadSpots(8, rng);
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
      const copies = p < 2 ? 2 : 1;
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
        const s = spots[spot++] || {
          x: 400 + rng() * (this.width - 800),
          y: 400 + rng() * (this.height - 800),
        };
        const bot = new Hole().spawn({
          name,
          botType: profile.type,
          x: s.x,
          y: s.y,
          radius: 20 + rng() * 6,
          colorIndex: (p + c + 1) % 6,
        });
        this.holes.push(bot);
      }
    }
  }

  _spreadSpots(n, rng) {
    const spots = [];
    for (let i = 0; i < n; i++) {
      let best = null;
      let bestMin = -1;
      for (let t = 0; t < 40; t++) {
        const x = 300 + rng() * (this.width - 600);
        const y = 300 + rng() * (this.height - 600);
        let minD = Infinity;
        for (let s = 0; s < spots.length; s++) {
          const d = dist2(x, y, spots[s].x, spots[s].y);
          if (d < minD) minD = d;
        }
        if (spots.length === 0 || minD > bestMin) {
          bestMin = spots.length === 0 ? 0 : minD;
          best = { x, y };
        }
      }
      spots.push(best);
    }
    return spots;
  }

  holeById(id) {
    for (let i = 0; i < this.holes.length; i++) {
      if (this.holes[i].id === id) return this.holes[i];
    }
    return null;
  }

  step(dt) {
    if (!this.running) return;
    if (dt > 0.05) dt = 0.05;
    this.time += dt;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.running = false;
    }

    const rng = this.rng;

    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (!h.isPlayer) updateBot(h, this, dt, rng);
    }

    const cmds = this.session.collectLocalCommands(this.holes);
    this.session.applyCommands(this, cmds);

    for (let i = 0; i < this.holes.length; i++) {
      this.holes[i].updateMotion(dt);
    }

    this._rebuildGrid();
    this._resolveSwallows(dt, rng);
    this._updateFalling(dt);
    this.particles.update(dt);
  }

  _rebuildGrid() {
    this.grid.clear();
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i];
      if (o.alive && o.state !== 'gone') this.grid.insert(o);
    }
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (h.alive) this.grid.insert(h);
    }
  }

  _resolveSwallows(dt, rng) {
    for (let hi = 0; hi < this.holes.length; hi++) {
      const hole = this.holes[hi];
      if (!hole.alive) continue;
      const near = this.grid.queryCircle(
        hole.x,
        hole.y,
        hole.radius + 80,
        this._nearBuf
      );

      for (let i = 0; i < near.length; i++) {
        const e = near[i];
        if (e === hole) continue;
        if (!e.alive) continue;

        if (e.isHole) {
          this._trySwallowHole(hole, e, rng);
          continue;
        }

        this._trySwallowObject(hole, e, dt, rng);
      }
    }
  }

  _trySwallowObject(hole, obj, dt, rng) {
    if (obj.state === 'falling' || obj.state === 'gone') return;
    const d2 = dist2(hole.x, hole.y, obj.x, obj.y);
    const reach = hole.radius * 0.92;
    const rim = hole.radius + obj.radius * 0.55;
    if (d2 > rim * rim) {
      if (obj.state === 'wobbling' && obj.wobbleHole === hole) {
        obj.state = 'idle';
        obj.wobbleAmp = 0;
        obj.angle *= 0.8;
      }
      return;
    }

    const canEat = obj.radius <= reach;
    if (!canEat) {
      if (d2 < (hole.radius + obj.radius * 0.2) * (hole.radius + obj.radius * 0.2)) {
        if (obj.state !== 'wobbling') obj.beginWobble(hole);
        obj.wobbleT += dt;
        obj.wobbleAmp = 0.1 + Math.sin(obj.wobbleT * 18) * 0.08;
        // Tip toward hole while too big
        const ang = Math.atan2(hole.y - obj.y, hole.x - obj.x);
        obj.angle = ang * 0.15 + Math.sin(obj.wobbleT * 16) * obj.wobbleAmp;
        obj.fallTip = ang * 0.2;
      }
      return;
    }

    // Start tipping at the outer rim so the lean is readable before the sink
    if (d2 < (hole.radius * 0.95) * (hole.radius * 0.95) || obj.state === 'wobbling') {
      if (obj.state !== 'falling') {
        obj.beginFall(hole, rng);
      }
    } else if (obj.state !== 'wobbling') {
      obj.beginWobble(hole);
    } else {
      obj.wobbleT += dt;
      const ang = Math.atan2(hole.y - obj.y, hole.x - obj.x);
      obj.angle = ang * 0.35 + Math.sin(obj.wobbleT * 20) * 0.25;
      obj.fallTip = 0.5 + Math.sin(obj.wobbleT * 14) * 0.2;
      if (obj.wobbleT > 0.1) obj.beginFall(hole, rng);
    }
  }

  _trySwallowHole(a, b, rng) {
    if (a === b || !a.alive || !b.alive) return;
    if (a.radius < b.radius * 1.05) return;
    const d2 = dist2(a.x, a.y, b.x, b.y);
    const need = (a.radius * 0.7) * (a.radius * 0.7);
    if (d2 > need) return;
    const mass = b.radius * 0.45;
    a.growFromMass(mass);
    a.score += Math.round(b.score * 0.35) + 50;
    b.alive = false;
    this.particles.gulp(b.x, b.y, b.radius, this.reducedMotion);
    this.particles.scorePop(
      a.x + a.radius * 0.65,
      a.y + a.radius * 0.15,
      `+${Math.round(b.score * 0.35) + 50}`
    );
    if (a.isPlayer) this.sfx.gulp(b.radius);
    if (this.onGulp) this.onGulp(a, 'hole', b);
  }

  _updateFalling(dt) {
    const slow = this.reducedMotion ? 0.55 : 1;
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i];
      if (!o.alive || o.state !== 'falling') continue;
      const hole = o.wobbleHole;
      if (!hole || !hole.alive) {
        o.state = 'idle';
        o.fallDepth = 0;
        continue;
      }

      // Tip phase is slower so lean reads; sink accelerates later
      const rate = o.fallDepth < 0.5 ? 0.55 : 1.25;
      o.fallDepth += dt * rate * slow;
      o.x += o.fallVx * dt;
      o.y += o.fallVy * dt;
      o.angle += o.angularVel * dt;
      o.angularVel *= 1 + 0.45 * dt;
      o.fallTip += dt * 2.2 * slow;

      // Stronger pull once tipped past the rim
      const pull = (o.fallDepth < 0.35 ? 2.2 : 6) + o.fallDepth * 9;
      o.fallVx += (hole.x - o.x) * pull * dt;
      o.fallVy += (hole.y - o.y) * pull * dt;
      o.fallVx *= 1 - Math.min(0.85, 1.6 * dt);
      o.fallVy *= 1 - Math.min(0.85, 1.6 * dt);

      // Full size while tipping; shrink only after crossing into the void
      o.fallScale =
        o.fallDepth < 0.5
          ? 1
          : Math.max(0.3, 1.15 - (o.fallDepth - 0.5) * 1.4);

      // Must visibly tip and sink — never pop out on first frames
      if (o.fallDepth >= 1) {
        hole.growFromMass(o.mass);
        hole.score += o.score;
        this.particles.gulp(hole.x, hole.y, Math.min(hole.radius, 40), this.reducedMotion);
        this.particles.scorePop(
          hole.x + hole.radius * 0.7,
          hole.y + hole.radius * 0.1,
          `+${o.score}`
        );
        if (hole.isPlayer) this.sfx.gulp(o.radius);
        if (this.onGulp) this.onGulp(hole, o.kind, o);
        o.alive = false;
        o.state = 'gone';
      }
    }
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
