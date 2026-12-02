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

const MAX_OBJECTS = 520;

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
    this.blocks = []; // decorative road blocks for painting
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
    const cols = 7;
    const rows = 7;
    const margin = 160;
    const bw = (this.width - margin * 2) / cols;
    const bh = (this.height - margin * 2) / rows;
    const styles = ['yard', 'plaza', 'garden', 'market', 'mews'];
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const jitter = 18;
        const x = margin + gx * bw + (rng() - 0.5) * jitter;
        const y = margin + gy * bh + (rng() - 0.5) * jitter;
        const w = bw - 70 - rng() * 20;
        const h = bh - 70 - rng() * 20;
        const park = rng() < 0.16;
        this.blocks.push({
          x,
          y,
          w,
          h,
          park,
          style: park ? 'park' : styles[(rng() * styles.length) | 0],
          seed: (rng() * 1e6) | 0,
          fence: rng() < 0.55,
          patio: rng() < 0.4,
        });
      }
    }
  }

  _spawnObjects() {
    const rng = this.rng;

    // Anchor each parcel with real buildings so lots aren't empty canvases
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.park || b.style === 'park') {
        // park props
        for (let t = 0; t < 3; t++) {
          const x = b.x + 40 + rng() * (b.w - 80);
          const y = b.y + 40 + rng() * (b.h - 80);
          this.objects.push(this._allocObject().spawn(rng() < 0.7 ? 'tree' : 'bench', x, y, rng));
        }
        continue;
      }
      const bigKinds =
        b.style === 'market'
          ? ['shop', 'kiosk', 'shop']
          : b.style === 'mews'
            ? ['house', 'house', 'shop']
            : b.style === 'plaza'
              ? ['building', 'shop', 'kiosk']
              : ['house', 'house', 'tree'];
      const n = 1 + ((rng() * 2) | 0);
      for (let k = 0; k < n; k++) {
        const kind = bigKinds[(rng() * bigKinds.length) | 0];
        const x = b.x + 36 + k * (b.w * 0.32) + rng() * 20;
        const y = b.y + 40 + rng() * 30;
        this.objects.push(this._allocObject().spawn(kind, x, y, rng));
      }
      // yard clutter
      for (let c = 0; c < 3; c++) {
        const kind = rng() < 0.4 ? 'tree' : rng() < 0.7 ? 'bench' : 'hydrant';
        const x = b.x + 20 + rng() * (b.w - 40);
        const y = b.y + b.h * 0.55 + rng() * (b.h * 0.35);
        if (!this._tooCrowded(x, y, 22)) {
          this.objects.push(this._allocObject().spawn(kind, x, y, rng));
        }
      }
    }

    // Clustered snacks so mid-round streets still hold uneaten pockets
    const clusterCount = 28;
    for (let c = 0; c < clusterCount; c++) {
      const cx = 120 + rng() * (this.width - 240);
      const cy = 120 + rng() * (this.height - 240);
      const n = 4 + ((rng() * 5) | 0);
      for (let k = 0; k < n; k++) {
        const kind = rng() < 0.55 ? 'crumb' : rng() < 0.75 ? 'cone' : 'person';
        const x = cx + (rng() - 0.5) * 70;
        const y = cy + (rng() - 0.5) * 70;
        if (this._tooCrowded(x, y, 14)) continue;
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
        if (this.blocks.length && rng() < 0.65) {
          const b = this.blocks[(rng() * this.blocks.length) | 0];
          x = b.x + 28 + rng() * Math.max(16, b.w - 56);
          y = b.y + 28 + rng() * Math.max(16, b.h - 56);
        } else {
          x = 80 + rng() * (this.width - 160);
          y = 80 + rng() * (this.height - 160);
        }
        tries++;
      } while (tries < 10 && this._tooCrowded(x, y, kindRadius(kind) * 1.7));
      this.objects.push(this._allocObject().spawn(kind, x, y, rng));
    }
  }

  _tooCrowded(x, y, minD) {
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i];
      if (dist2(o.x, o.y, x, y) < minD * minD) return true;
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
      // two of some types for variety
      const copies = p < 2 ? 2 : 1;
      for (let c = 0; c < copies; c++) {
        let name = profile.names[(rng() * profile.names.length) | 0];
        // Ensure unique nicknames on the board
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
    // clamp huge frames
    if (dt > 0.05) dt = 0.05;
    this.time += dt;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.running = false;
    }

    const rng = this.rng;

    // Bots think
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i];
      if (!h.isPlayer) updateBot(h, this, dt, rng);
    }

    // Optional command pass-through for future net sync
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
      // wobble at rim
      if (d2 < (hole.radius + obj.radius * 0.2) * (hole.radius + obj.radius * 0.2)) {
        if (obj.state !== 'wobbling') obj.beginWobble(hole);
        obj.wobbleT += dt;
        obj.wobbleAmp = 0.1 + Math.sin(obj.wobbleT * 18) * 0.08;
        obj.angle = Math.sin(obj.wobbleT * 16) * obj.wobbleAmp;
      }
      return;
    }

    // close enough to tip in
    if (d2 < (hole.radius * 0.75) * (hole.radius * 0.75) || obj.state === 'wobbling') {
      if (obj.state !== 'falling') {
        obj.beginFall(hole, rng);
      }
    } else if (obj.state !== 'wobbling') {
      obj.beginWobble(hole);
    } else {
      obj.wobbleT += dt;
      obj.angle = Math.sin(obj.wobbleT * 20) * 0.2;
      if (obj.wobbleT > 0.18) obj.beginFall(hole, rng);
    }
  }

  _trySwallowHole(a, b, rng) {
    if (a === b || !a.alive || !b.alive) return;
    if (a.radius < b.radius * 1.05) return;
    const d2 = dist2(a.x, a.y, b.x, b.y);
    const need = (a.radius * 0.7) * (a.radius * 0.7);
    if (d2 > need) return;
    // swallow rival
    const mass = b.radius * 0.45;
    a.growFromMass(mass);
    a.score += Math.round(b.score * 0.35) + 50;
    b.alive = false;
    this.particles.gulp(b.x, b.y, b.radius, this.reducedMotion);
    // Offset away from name chip (chip sits above the hole)
    this.particles.scorePop(
      a.x + a.radius * 0.65,
      a.y + a.radius * 0.15,
      `+${Math.round(b.score * 0.35) + 50}`
    );
    if (a.isPlayer) this.sfx.gulp(b.radius);
    if (this.onGulp) this.onGulp(a, 'hole', b);
  }

  _updateFalling(dt) {
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i];
      if (!o.alive || o.state !== 'falling') continue;
      const hole = o.wobbleHole;
      if (!hole || !hole.alive) {
        o.state = 'idle';
        continue;
      }
      o.x += o.fallVx * dt;
      o.y += o.fallVy * dt;
      o.angle += o.angularVel * dt;
      o.fallScale -= dt * 1.8;
      // pull inward
      o.fallVx += (hole.x - o.x) * 3 * dt;
      o.fallVy += (hole.y - o.y) * 3 * dt;
      if (o.fallScale <= 0.15 || dist2(o.x, o.y, hole.x, hole.y) < (hole.radius * 0.2) ** 2) {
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
