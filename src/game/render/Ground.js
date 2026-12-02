import { PALETTE, VIEW, WORLD } from '../palette.js';
import { LAYOUT } from '../World.js';
import { mulberry32 } from '../util.js';

const T = VIEW.tilt;
const HS = VIEW.hs;
export const CHUNK = 256;
const MIN_CHUNKS = 48;
// Chrome keeps roughly 64 MB of canvas images resident (sprites take ~20 of it);
// past that every chunk is re-uploaded each frame, so stay well under it.
const BYTE_BUDGET = 30e6;
const INK = '#2A241F';

/**
 * Static ground baked into projected-space chunks (x, y·tilt) and cached.
 * Everything here is flat or near-flat, so it never needs per-frame work.
 */
export class Ground {
  constructor() {
    this.chunks = new Map();
    this.spare = [];
    this.world = null;
    this.seed = -1;
    this.level = 1;
    this.frame = 0;
    this.patterns = null;
    this.bakedThisFrame = 0;
    this.maxChunks = MIN_CHUNKS;
    this.bakeBudget = 1;
    this.pendingPromotes = 0;
    this._warmPlan = [];
    this._warmIdx = 0;
  }

  reset(world) {
    if (world === this.world && world.seed === this.seed) return;
    this.world = world;
    this.seed = world.seed;
    this._warmPlan = [];
    this._warmIdx = 0;
    for (const c of this.chunks.values()) this._release(c);
    this.chunks.clear();
  }

  _release(c) {
    c.gen++;
    if (c.image && c.image.close) c.image.close();
    else if (c.image && this.spare.length < 6) this.spare.push(c.image);
    c.image = null;
  }

  /** Bake every chunk in view at the renderer's level (sync helper). */
  warm(cam, level, rings = 2) {
    this.level = level;
    const r = this._range(cam, Math.max(1, rings | 0));
    for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) this._ensure(i, j, true);
  }

  /** Plan incremental ground baking around spawn for the lightweight loading screen. */
  planWarm(cam, level, rings = 2) {
    this.level = level;
    const r = this._range(cam, Math.max(1, rings | 0));
    const list = [];
    const ci = (r.i0 + r.i1) / 2;
    const cj = (r.j0 + r.j1) / 2;
    for (let j = r.j0; j <= r.j1; j++) {
      for (let i = r.i0; i <= r.i1; i++) {
        list.push({ i, j, d: Math.hypot(i - ci, j - cj) });
      }
    }
    list.sort((a, b) => a.d - b.d);
    this._warmPlan = list;
    this._warmIdx = 0;
    return list.length;
  }

  /** Bake queued ground chunks inside `budgetMs` so loading stays at 60 FPS. */
  stepWarm(budgetMs = 6) {
    const start = performance.now();
    this.bakedThisFrame = 0;
    while (this._warmIdx < this._warmPlan.length) {
      const item = this._warmPlan[this._warmIdx++];
      const c = this._ensure(item.i, item.j, true);
      if (c) c.used = this.frame + 1;
      if (performance.now() - start >= budgetMs) break;
    }
    return {
      done: this._warmIdx >= this._warmPlan.length,
      doneCount: this._warmIdx,
      total: this._warmPlan.length,
    };
  }

  _range(cam, margin) {
    const hw = cam.viewW / 2 / cam.vz;
    const hh = cam.viewH / 2 / (cam.vz * T);
    return {
      i0: Math.floor((cam.x - hw) / CHUNK) - margin,
      i1: Math.floor((cam.x + hw) / CHUNK) + margin,
      j0: Math.floor((cam.y - hh) / CHUNK) - margin,
      j1: Math.floor((cam.y + hh) / CHUNK) + margin,
    };
  }

  _ensure(i, j, force) {
    const key = (i + 64) * 1024 + (j + 64);
    let c = this.chunks.get(key);
    if (c && c.level === this.level) return c;
    if (!force && this.bakedThisFrame >= this.bakeBudget) return c;
    this.bakedThisFrame++;
    const canvas = this.spare.pop() || document.createElement('canvas');
    this._bake(canvas, i, j, this.level);
    if (!c) {
      c = { key, image: null, level: this.level, used: this.frame, gen: 0 };
      this.chunks.set(key, c);
    } else {
      this._release(c);
      c.level = this.level;
    }
    c.image = canvas;
    this._promote(c, canvas);
    return c;
  }

  /** Swap the bake canvas for an immutable bitmap — stays resident on the GPU. */
  _promote(c, canvas) {
    if (typeof createImageBitmap !== 'function') return;
    const gen = ++c.gen;
    this.pendingPromotes++;
    createImageBitmap(canvas).then(
      (bm) => {
        this.pendingPromotes = Math.max(0, this.pendingPromotes - 1);
        if (c.gen !== gen || c.image !== canvas) {
          bm.close();
          return;
        }
        c.image = bm;
        if (this.spare.length < 6) this.spare.push(canvas);
      },
      () => {
        this.pendingPromotes = Math.max(0, this.pendingPromotes - 1);
      }
    );
  }

  /**
   * `level` is the bake scale (device px per world unit), `z` the zoom actually
   * drawn; when they match chunks are blitted 1:1 at whole-pixel offsets.
   */
  draw(ctx, cam, z, level, ox, oy) {
    this.frame++;
    this.bakedThisFrame = 0;
    this.level = level;
    // Always cap runtime background baking to 1 chunk/frame so gameplay holds 60 FPS.
    this.bakeBudget = 1;
    const r = this._range(cam, 0);
    const exact = z === level;
    for (let j = r.j0; j <= r.j1; j++) {
      for (let i = r.i0; i <= r.i1; i++) {
        const key = (i + 64) * 1024 + (j + 64);
        let c = this.chunks.get(key);
        if (!c) c = this._ensure(i, j, true);
        else if (c.level !== level) c = this._ensure(i, j, false);
        c.used = this.frame;
        if (exact && c.level === level) {
          ctx.drawImage(c.image, i * CHUNK * z + ox, j * CHUNK * T * z + oy);
        } else {
          const x0 = Math.floor(i * CHUNK * z + ox);
          const y0 = Math.floor(j * CHUNK * T * z + oy);
          const x1 = Math.floor((i + 1) * CHUNK * z + ox);
          const y1 = Math.floor((j + 1) * CHUNK * T * z + oy);
          ctx.drawImage(c.image, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
        }
      }
    }
    // keep one ring around the view warm; at most one bake per frame
    const p = this._range(cam, 1);
    const bytes = CHUNK * this.level * CHUNK * T * this.level * 4;
    const visible = (r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1);
    const ring = (p.i1 - p.i0 + 1) * (p.j1 - p.j0 + 1);
    this.maxChunks = Math.max(visible + 2, Math.min(ring + 4, Math.floor(BYTE_BUDGET / bytes)));
    if (ring <= this.maxChunks) {
      for (let j = p.j0; j <= p.j1; j++) {
        for (let i = p.i0; i <= p.i1; i++) {
          const c = this.chunks.get((i + 64) * 1024 + (j + 64));
          if (c) c.used = this.frame;
          if ((!c || c.level !== this.level) && this.bakedThisFrame < this.bakeBudget) this._ensure(i, j, false);
        }
      }
    }
    while (this.chunks.size > this.maxChunks) {
      let oldK = -1;
      let oldU = Infinity;
      for (const [k, c] of this.chunks) {
        if (c.used < oldU) {
          oldU = c.used;
          oldK = k;
        }
      }
      if (oldK < 0 || oldU >= this.frame) break;
      this._release(this.chunks.get(oldK));
      this.chunks.delete(oldK);
    }
  }

  /* -------------------------------------------------------------- */

  _bake(canvas, i, j, level) {
    const cw = Math.round(CHUNK * level);
    const ch = Math.round(CHUNK * T * level);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!this.patterns) this.patterns = makePatterns(ctx);
    const pats = this.patterns;
    const wx0 = i * CHUNK;
    const wy0 = j * CHUNK;
    const g = {
      ctx,
      pat: pats[0],
      /** Each block/decor picks one of the pattern variants, so the same tile never lines up across the town. */
      pvar: (rng) => pats[(rng() * pats.length) | 0],
      // flat: world coords, y foreshortened by the transform
      flat() {
        ctx.setTransform(level, 0, 0, level * T, -wx0 * level, -wy0 * T * level);
      },
      // upright: x world, y already projected (for things with height)
      upright() {
        ctx.setTransform(level, 0, 0, level, -wx0 * level, -wy0 * T * level);
      },
    };
    g.flat();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    paintGround(g, this.world, wx0, wy0, wx0 + CHUNK, wy0 + CHUNK);
  }
}

/* ------------------------------------------------------------------ */
/* Patterns (tiles defined in world units at 2 px/unit)                 */
/* ------------------------------------------------------------------ */

function tile(size, draw) {
  const c = document.createElement('canvas');
  c.width = size * 2;
  c.height = size * 2;
  const g = c.getContext('2d');
  g.scale(2, 2);
  draw(g, size, mulberry32(size * 977 + draw.length));
  return c;
}

/** Tile orientation/offset variants: rotated, mirrored and shifted so repeats don't line up. */
const PAT_VARIANTS = [
  { rot: 0, dx: 0, dy: 0, flip: 1 },
  { rot: 90, dx: 17, dy: 41, flip: 1 },
  { rot: 0, dx: 33, dy: 9, flip: -1 },
  { rot: 180, dx: 49, dy: 27, flip: 1 },
];

function makePatterns(ctx) {
  const mk = (canvas) =>
    PAT_VARIANTS.map((v) => {
      const p = ctx.createPattern(canvas, 'repeat');
      if (p.setTransform) p.setTransform(new DOMMatrix().translate(v.dx, v.dy).rotate(v.rot).scale(0.5 * v.flip, 0.5));
      return p;
    });
  const asphalt = tile(64, (g, s, rng) => {
    g.fillStyle = '#9C9487';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = rng() < 0.5 ? 'rgba(42,36,31,0.12)' : 'rgba(242,235,224,0.14)';
      g.fillRect(rng() * s, rng() * s, 0.6 + rng(), 0.6 + rng());
    }
  });
  const lot = tile(64, (g, s, rng) => {
    g.fillStyle = '#8A8478';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 220; i++) {
      g.fillStyle = rng() < 0.5 ? 'rgba(42,36,31,0.13)' : 'rgba(242,235,224,0.12)';
      g.fillRect(rng() * s, rng() * s, 0.6 + rng(), 0.6 + rng());
    }
  });
  const slab = tile(32, (g, s, rng) => {
    g.fillStyle = '#D6CAB4';
    g.fillRect(0, 0, s, s);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        g.fillStyle = `rgba(${rng() < 0.5 ? '42,36,31' : '242,235,224'},${0.03 + rng() * 0.06})`;
        g.fillRect(x * 16 + 0.6, y * 16 + 0.6, 15, 15);
      }
    }
    g.strokeStyle = 'rgba(42,36,31,0.2)';
    g.lineWidth = 0.7;
    g.beginPath();
    g.moveTo(0, 0.3);
    g.lineTo(s, 0.3);
    g.moveTo(0, 16.3);
    g.lineTo(s, 16.3);
    g.moveTo(0.3, 0);
    g.lineTo(0.3, s);
    g.moveTo(16.3, 0);
    g.lineTo(16.3, s);
    g.stroke();
  });
  const walk = tile(20, (g, s) => {
    g.fillStyle = '#CFC4B1';
    g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(42,36,31,0.16)';
    g.lineWidth = 0.6;
    g.strokeRect(0.3, 0.3, s, s);
  });
  const cobble = tile(48, (g, s, rng) => {
    g.fillStyle = '#B3A58E';
    g.fillRect(0, 0, s, s);
    const tones = ['#CFC2AB', '#C6B8A0', '#D8CCB6', '#BFB098'];
    for (let r = 0; r < 8; r++) {
      for (let c = -1; c < 7; c++) {
        const x = c * 7 + (r % 2) * 3.5 + 3.5;
        const y = r * 6 + 3;
        g.fillStyle = tones[(rng() * 4) | 0];
        g.beginPath();
        g.ellipse(x, y, 3 + rng() * 0.4, 2.4 + rng() * 0.3, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = 'rgba(42,36,31,0.18)';
        g.lineWidth = 0.4;
        g.stroke();
      }
    }
  });
  const brick = tile(32, (g, s) => {
    g.fillStyle = '#A9806A';
    g.fillRect(0, 0, s, s);
    g.fillStyle = '#B98E74';
    for (let r = 0; r < 8; r++) {
      for (let c = -1; c < 4; c++) {
        g.fillRect(c * 10 + (r % 2) * 5 + 0.5, r * 4 + 0.5, 9, 3);
      }
    }
  });
  const lawn = tile(64, (g, s, rng) => {
    g.fillStyle = '#86A86E';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      const x = rng() * s;
      const y = rng() * s;
      g.strokeStyle = rng() < 0.6 ? 'rgba(79,122,98,0.45)' : 'rgba(190,210,160,0.4)';
      g.lineWidth = 0.6;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 0.8, y - 1.6);
      g.stroke();
    }
  });
  const grass = tile(64, (g, s, rng) => {
    g.fillStyle = '#79A066';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = rng() < 0.5 ? 'rgba(79,122,98,0.22)' : 'rgba(170,200,140,0.2)';
      g.beginPath();
      g.ellipse(rng() * s, rng() * s, 6 + rng() * 10, 4 + rng() * 6, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 70; i++) {
      const x = rng() * s;
      const y = rng() * s;
      g.strokeStyle = 'rgba(58,106,68,0.5)';
      g.lineWidth = 0.6;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 0.6, y - 1.8);
      g.stroke();
    }
    const blooms = ['#E8DCC8', PALETTE.mustard, '#C45A4A'];
    for (let i = 0; i < 5; i++) {
      g.fillStyle = blooms[i % 3];
      g.fillRect(rng() * s, rng() * s, 1, 1);
    }
  });
  const sets = {
    asphalt: mk(asphalt),
    lot: mk(lot),
    slab: mk(slab),
    walk: mk(walk),
    cobble: mk(cobble),
    brick: mk(brick),
    lawn: mk(lawn),
    grass: mk(grass),
  };
  return PAT_VARIANTS.map((_, i) => Object.fromEntries(Object.entries(sets).map(([k, arr]) => [k, arr[i]])));
}

/* ------------------------------------------------------------------ */
/* Ground painting                                                     */
/* ------------------------------------------------------------------ */

function hash2(a, b) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function overlaps(x0, y0, x1, y1, bx0, by0, bx1, by1) {
  return x1 > bx0 && x0 < bx1 && y1 > by0 && y0 < by1;
}

function paintGround(g, world, x0, y0, x1, y1) {
  const { ctx } = g;
  const { N, M, C, SHW, WALK } = LAYOUT;
  const tx0 = M - SHW;
  const tx1 = WORLD.width - M + SHW;

  paintFields(g, x0, y0, x1, y1, tx0, tx1);

  if (!overlaps(x0, y0, x1, y1, tx0 - 20, tx0 - 20, tx1 + 20, tx1 + 20)) return;

  // verge + low stone wall around town
  g.flat();
  ctx.fillStyle = '#9DAA78';
  ctx.fillRect(tx0 - 14, tx0 - 14, tx1 - tx0 + 28, tx1 - tx0 + 28);

  // roads
  ctx.fillStyle = g.pat.asphalt;
  for (let k = 0; k <= N; k++) {
    const c = M + k * C;
    if (overlaps(x0, y0, x1, y1, tx0, c - SHW, tx1, c + SHW)) ctx.fillRect(tx0, c - SHW, tx1 - tx0, SHW * 2);
    if (overlaps(x0, y0, x1, y1, c - SHW, tx0, c + SHW, tx1)) ctx.fillRect(c - SHW, tx0, SHW * 2, tx1 - tx0);
  }
  paintRoadMarks(g, x0, y0, x1, y1);
  paintCharacterStreets(g, world, x0, y0, x1, y1);

  // town wall (upright)
  g.upright();
  ctx.strokeStyle = '#B5AA98';
  ctx.lineWidth = 3.4;
  ctx.strokeRect(tx0 - 10, (tx0 - 10) * T - 2, tx1 - tx0 + 20, (tx1 - tx0 + 20) * T);
  ctx.strokeStyle = 'rgba(42,36,31,0.55)';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(tx0 - 11.6, (tx0 - 11.6) * T - 3.6, tx1 - tx0 + 23.2, (tx1 - tx0 + 23.2) * T);

  for (const b of world.blocks) {
    const bx0 = b.x0 - WALK;
    const by0 = b.y0 - WALK;
    const bx1 = b.x1 + WALK;
    const by1 = b.y1 + WALK;
    if (!overlaps(x0, y0, x1, y1, bx0 - 4, by0 - 4, bx1 + 4, by1 + 8)) continue;
    // sidewalk + curb
    g.flat();
    ctx.fillStyle = g.pvar(mulberry32(b.seed ^ 0x51)).walk;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
    g.upright();
    ctx.fillStyle = '#9C9282';
    ctx.fillRect(bx0, by1 * T, bx1 - bx0, 2.2);
    ctx.strokeStyle = '#E2D8C6';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(bx0 + 0.8, by0 * T + 0.6, bx1 - bx0 - 1.6, (by1 - by0) * T - 1.2);
    ctx.strokeStyle = 'rgba(42,36,31,0.4)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(bx0, by1 * T + 2.2);
    ctx.lineTo(bx1, by1 * T + 2.2);
    ctx.stroke();
    // lots
    for (let k = 0; k < b.decor.length; k++) {
      const d = b.decor[k];
      paintDecor(g, d, mulberry32(hash2(b.seed, k)));
    }
  }
  // Draw river, bridges, and rail over lot fills so corridors stay continuous.
  paintCorridors(g, world, x0, y0, x1, y1);
}

/** Soft plazas and diagonal avenues at street level so the town is not a tiled waffle. */
function paintCharacterStreets(g, world, x0, y0, x1, y1) {
  const { ctx, pat } = g;
  const { N, M, C } = LAYOUT;
  g.flat();
  // Per-feature seeds so chunk culling never desyncs the shared stream —
  // neighboring chunks must draw the same plaza / alley where they overlap.
  for (let j = 1; j < N; j++) {
    for (let i = 1; i < N; i++) {
      const fr = mulberry32((world.seed ^ 0xc2a1) + i * 131 + j * 9176);
      if (fr() > 0.22) continue;
      const cx = M + i * C;
      const cy = M + j * C;
      const useCobble = fr() < 0.5;
      const rx = 28 + fr() * 18;
      const ry = 22 + fr() * 14;
      const rot = fr() * 0.4;
      if (!overlaps(x0, y0, x1, y1, cx - 50, cy - 50, cx + 50, cy + 50)) continue;
      ctx.fillStyle = useCobble ? pat.cobble : pat.brick;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const feats = world.features || {};
  // Seeded + world avenues (diagonal / curving).
  const avenues = feats.avenues || [];
  for (let k = 0; k < avenues.length; k++) {
    const a = avenues[k];
    if (!overlaps(x0, y0, x1, y1, Math.min(a.xA, a.xB) - 24, Math.min(a.yA, a.yB) - 24, Math.max(a.xA, a.xB) + 24, Math.max(a.yA, a.yB) + 24)) continue;
    ctx.strokeStyle = 'rgba(160,148,128,0.9)';
    ctx.lineWidth = a.w || 20;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.xA, a.yA);
    ctx.quadraticCurveTo(a.cpx, a.cpy, a.xB, a.yB);
    ctx.stroke();
  }
  for (let k = 0; k < 8; k++) {
    const fr = mulberry32((world.seed ^ 0xa11e) + k * 4099);
    const gx = 1 + ((fr() * (N - 3)) | 0);
    const gy = 1 + ((fr() * (N - 3)) | 0);
    const xA = M + gx * C;
    const yA = M + gy * C;
    const xB = xA + C * (0.6 + fr() * 0.8) * (fr() < 0.5 ? 1 : -1);
    const yB = yA + C * (0.6 + fr() * 0.8);
    const cpx = (xA + xB) / 2 + (fr() - 0.5) * 40;
    const cpy = (yA + yB) / 2 + (fr() - 0.5) * 40;
    if (!overlaps(x0, y0, x1, y1, Math.min(xA, xB) - 20, Math.min(yA, yB) - 20, Math.max(xA, xB) + 20, Math.max(yA, yB) + 20)) continue;
    ctx.strokeStyle = 'rgba(170,140,110,0.85)';
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xA, yA);
    ctx.quadraticCurveTo(cpx, cpy, xB, yB);
    ctx.stroke();
  }
}

/** Continuous river + bridges + rail drawn above lot fills so they never clip into strips. */
function paintCorridors(g, world, x0, y0, x1, y1) {
  const { ctx } = g;
  const feats = world.features || {};
  g.flat();

  // Rail cutting through town.
  const rail = feats.rail || [];
  if (rail.length > 1) {
    ctx.strokeStyle = 'rgba(90,78,68,0.72)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(rail[0].x, rail[0].y);
    for (let i = 1; i < rail.length; i++) ctx.lineTo(rail[i].x, rail[i].y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(200,188,168,0.6)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([10, 12]);
    ctx.beginPath();
    ctx.moveTo(rail[0].x, rail[0].y);
    for (let i = 1; i < rail.length; i++) ctx.lineTo(rail[i].x, rail[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Wide multi-lane curving river corridor with stone embankments and ripples.
  const river = feats.river || [];
  const riverW = feats.riverWidth || 175;
  if (river.length > 1) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const traceRiver = () => {
      ctx.beginPath();
      ctx.moveTo(river[0].x, river[0].y);
      for (let i = 1; i < river.length; i++) ctx.lineTo(river[i].x, river[i].y);
    };
    // Outer stone quay / promenade
    ctx.strokeStyle = '#CFC3AE';
    ctx.lineWidth = riverW + 30;
    traceRiver();
    ctx.stroke();
    // Quay inner ink rim
    ctx.strokeStyle = 'rgba(42,36,31,0.48)';
    ctx.lineWidth = riverW + 8;
    traceRiver();
    ctx.stroke();
    // Deep river water
    ctx.strokeStyle = '#4F879B';
    ctx.lineWidth = riverW;
    traceRiver();
    ctx.stroke();
    // Mid-channel sunlit band
    ctx.strokeStyle = 'rgba(136,188,200,0.72)';
    ctx.lineWidth = riverW * 0.56;
    traceRiver();
    ctx.stroke();
    // Center bright shimmer
    ctx.strokeStyle = 'rgba(196,224,230,0.42)';
    ctx.lineWidth = riverW * 0.22;
    traceRiver();
    ctx.stroke();
    // Subtle current ripple dashes
    ctx.strokeStyle = 'rgba(240,248,250,0.5)';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([22, 34]);
    traceRiver();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Wide road bridges spanning the river.
  const bridges = feats.bridges || [];
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i];
    const bw = br.w || riverW + 46;
    const bh = br.h || 46;
    const reach = bw * 0.55 + 40;
    if (!overlaps(x0, y0, x1, y1, br.x - reach, br.y - reach, br.x + reach, br.y + reach)) continue;
    ctx.save();
    ctx.translate(br.x, br.y);
    ctx.rotate(br.rot || 0);
    // Drop shadow onto water
    ctx.fillStyle = 'rgba(28,44,54,0.28)';
    ctx.fillRect(-bw / 2 + 5, -bh / 2 + 7, bw, bh);
    // Stone abutments at each bank
    ctx.fillStyle = '#D8CCB8';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.fillRect(-bw / 2 - 4, -bh / 2 - 4, 16, bh + 8);
    ctx.strokeRect(-bw / 2 - 4, -bh / 2 - 4, 16, bh + 8);
    ctx.fillRect(bw / 2 - 12, -bh / 2 - 4, 16, bh + 8);
    ctx.strokeRect(bw / 2 - 12, -bh / 2 - 4, 16, bh + 8);
    // Sidewalk strips + asphalt road deck
    ctx.fillStyle = '#CFC3AE';
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.fillStyle = PALETTE.asphalt;
    ctx.fillRect(-bw / 2, -bh / 2 + 7, bw, bh - 14);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    // Center road lane dashes
    ctx.strokeStyle = 'rgba(244,236,214,0.82)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(-bw / 2 + 10, 0);
    ctx.lineTo(bw / 2 - 10, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    // Stone parapets + corner pillars
    ctx.fillStyle = '#E6DCC8';
    ctx.fillRect(-bw / 2, -bh / 2 - 4, bw, 5);
    ctx.fillRect(-bw / 2, bh / 2 - 1, bw, 5);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-bw / 2, -bh / 2 - 4, bw, 5);
    ctx.strokeRect(-bw / 2, bh / 2 - 1, bw, 5);
    for (const px of [-bw / 2 + 6, 0, bw / 2 - 6]) {
      ctx.fillStyle = '#EFE6D6';
      ctx.fillRect(px - 3, -bh / 2 - 5, 6, 7);
      ctx.strokeRect(px - 3, -bh / 2 - 5, 6, 7);
      ctx.fillRect(px - 3, bh / 2 - 2, 6, 7);
      ctx.strokeRect(px - 3, bh / 2 - 2, 6, 7);
    }
    ctx.restore();
  }
}

function paintFields(g, x0, y0, x1, y1, tx0, tx1) {
  const { ctx } = g;
  const BAND = 118;
  g.flat();
  // Soft meadow fill (no ploughed grid) so far-out chunks stay calm.
  ctx.fillStyle = '#8FA876';
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

  const bandHit = (wx, wy) => {
    const outL = wx < tx0;
    const outR = wx > tx1;
    const outT = wy < tx0;
    const outB = wy > tx1;
    if (!(outL || outR || outT || outB)) return false;
    const dx = outL ? tx0 - wx : outR ? wx - tx1 : 0;
    const dy = outT ? tx0 - wy : outB ? wy - tx1 : 0;
    return Math.max(dx, dy) <= BAND + 24;
  };

  // Meadow mottling only inside the outskirts band.
  const S = 96;
  for (let cy = Math.floor(y0 / S) - 1; cy * S < y1 + S; cy++) {
    for (let cx = Math.floor(x0 / S) - 1; cx * S < x1 + S; cx++) {
      const fx = cx * S;
      const fy = cy * S;
      if (!bandHit(fx + S / 2, fy + S / 2)) continue;
      const rng = mulberry32(hash2(cx + 41, cy + 19));
      g.flat();
      ctx.fillStyle = ['#96AE7A', '#87A070', '#A3B584', '#8B9E6C'][(rng() * 4) | 0];
      ctx.beginPath();
      ctx.ellipse(fx + 12 + rng() * (S - 24), fy + 12 + rng() * (S - 24), 18 + rng() * 22, 12 + rng() * 14, rng(), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Soft dirt verge just outside the wall, then a rail fence.
  g.flat();
  const verge = 36;
  if (overlaps(x0, y0, x1, y1, tx0 - verge, tx0 - verge, tx1 + verge, tx1 + verge)) {
    ctx.fillStyle = '#A8AE7C';
    ctx.fillRect(tx0 - verge, tx0 - verge, tx1 - tx0 + verge * 2, verge);
    ctx.fillRect(tx0 - verge, tx1, tx1 - tx0 + verge * 2, verge);
    ctx.fillRect(tx0 - verge, tx0, verge, tx1 - tx0);
    ctx.fillRect(tx1, tx0, verge, tx1 - tx0);
  }

  g.upright();
  const fence = (xA, yA, xB, yB, seed) => {
    const rng = mulberry32(seed);
    const dx = xB - xA;
    const dy = yB - yA;
    const len = Math.hypot(dx, dy) || 1;
    const steps = Math.max(2, (len / 18) | 0);
    ctx.strokeStyle = '#6B5340';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(xA, yA * T - 5);
    ctx.lineTo(xB, yB * T - 5);
    ctx.moveTo(xA, yA * T - 10.5);
    ctx.lineTo(xB, yB * T - 10.5);
    ctx.stroke();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = xA + dx * t + (rng() - 0.5) * 0.6;
      const py = yA + dy * t;
      ctx.strokeStyle = '#5A4636';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(px, py * T);
      ctx.lineTo(px + (rng() - 0.5) * 0.7, py * T - 14);
      ctx.stroke();
    }
  };
  const pad = 22;
  if (overlaps(x0, y0, x1, y1, tx0 - pad - 4, tx0 - pad - 4, tx1 + pad + 4, tx1 + pad + 4)) {
    fence(tx0 - pad, tx0 - pad, tx1 + pad, tx0 - pad, 901);
    fence(tx0 - pad, tx1 + pad, tx1 + pad, tx1 + pad, 902);
    fence(tx0 - pad, tx0 - pad, tx0 - pad, tx1 + pad, 903);
    fence(tx1 + pad, tx0 - pad, tx1 + pad, tx1 + pad, 904);
  }

  // Barns + hay bales along the narrow band (hand-drawn, not a farm grid).
  const mid = (tx0 + tx1) * 0.5;
  const places = [];
  for (let i = 0; i < 8; i++) {
    const t = 0.08 + i * 0.12;
    const along = tx0 + (tx1 - tx0) * t;
    places.push([tx0 - 48, along], [tx1 + 48, along], [along, tx0 - 48], [along, tx1 + 48]);
  }
  places.push([tx0 - 55, mid], [tx1 + 55, mid], [mid, tx0 - 55], [mid, tx1 + 55]);
  for (let i = 0; i < places.length; i++) {
    const [bx, by] = places[i];
    if (!overlaps(x0, y0, x1, y1, bx - 40, by - 30, bx + 40, by + 30)) continue;
    if (i % 3 === 0) paintBarn(g, bx, by, mulberry32(hash2(i * 17 + 3, 55)));
    paintHay(g, bx + 22, by + 6, mulberry32(hash2(i * 13 + 9, 71)));
    if (i % 2 === 0) paintHay(g, bx - 18, by + 12, mulberry32(hash2(i * 11 + 5, 83)));
  }
}

function paintBarn(g, x, y, rng) {
  const { ctx } = g;
  g.flat();
  ctx.fillStyle = 'rgba(42,36,31,0.14)';
  ctx.beginPath();
  ctx.ellipse(x + 4, y + 6, 28, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  g.upright();
  const w = 36;
  const d = 22;
  const h = 18;
  // roof
  ctx.fillStyle = '#8A5A48';
  ctx.beginPath();
  ctx.moveTo(x - w / 2 - 2, y * T - h * 0.55);
  ctx.lineTo(x, y * T - h - 4);
  ctx.lineTo(x + w / 2 + 2, y * T - h * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // body
  ctx.fillStyle = '#C9B08A';
  ctx.fillRect(x - w / 2, y * T - h * 0.55, w, h * 0.55 + d * T * 0.15);
  ctx.strokeRect(x - w / 2, y * T - h * 0.55, w, h * 0.55 + d * T * 0.15);
  ctx.fillStyle = '#6E5340';
  ctx.fillRect(x - 5, y * T - 8, 10, 10);
  ctx.strokeRect(x - 5, y * T - 8, 10, 10);
  // loft window
  ctx.fillStyle = '#8EB8C4';
  ctx.fillRect(x - 3, y * T - h * 0.45, 6, 5);
  ctx.strokeRect(x - 3, y * T - h * 0.45, 6, 5);
  void rng;
}

function paintHay(g, x, y, rng) {
  const { ctx } = g;
  g.flat();
  ctx.fillStyle = 'rgba(42,36,31,0.12)';
  ctx.beginPath();
  ctx.ellipse(x, y + 2, 10, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  g.upright();
  ctx.fillStyle = '#C9A84A';
  ctx.beginPath();
  ctx.ellipse(x, y * T - 4, 9 + rng() * 2, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120,90,30,0.55)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(x - 6, y * T - 4);
  ctx.lineTo(x + 6, y * T - 5);
  ctx.stroke();
}

function paintRoadMarks(g, x0, y0, x1, y1) {
  const { ctx } = g;
  const { N, M, C, SHW } = LAYOUT;
  g.flat();
  ctx.fillStyle = 'rgba(236,228,210,0.85)';
  for (let k = 0; k <= N; k++) {
    const c = M + k * C;
    for (let s = 0; s < N; s++) {
      const a = M + s * C + SHW + 22;
      const b = M + (s + 1) * C - SHW - 22;
      if (overlaps(x0, y0, x1, y1, a, c - 3, b, c + 3)) {
        for (let x = a; x < b - 10; x += 30) ctx.fillRect(x, c - 1.3, 16, 2.6);
      }
      if (overlaps(x0, y0, x1, y1, c - 3, a, c + 3, b)) {
        for (let y = a; y < b - 10; y += 30) ctx.fillRect(c - 1.3, y, 2.6, 16);
      }
    }
  }
  // zebra crossings on every approach
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const ix = M + i * C;
      const iy = M + j * C;
      if (!overlaps(x0, y0, x1, y1, ix - SHW - 30, iy - SHW - 30, ix + SHW + 30, iy + SHW + 30)) continue;
      ctx.fillStyle = 'rgba(236,228,210,0.8)';
      for (let x = ix - SHW + 5; x < ix + SHW - 4; x += 9) {
        ctx.fillRect(x, iy - SHW - 16, 5, 13);
        ctx.fillRect(x, iy + SHW + 3, 5, 13);
      }
      for (let y = iy - SHW + 5; y < iy + SHW - 4; y += 9) {
        ctx.fillRect(ix - SHW - 16, y, 13, 5);
        ctx.fillRect(ix + SHW + 3, y, 13, 5);
      }
      // manhole
      const rng = mulberry32(hash2(i * 7 + 1, j * 13 + 5));
      ctx.fillStyle = '#6E675D';
      ctx.beginPath();
      ctx.ellipse(ix + (rng() - 0.5) * 30, iy + (rng() - 0.5) * 30, 6, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42,36,31,0.45)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
}

function inked(ctx, alpha = 0.45, lw = 0.9) {
  ctx.strokeStyle = `rgba(42,36,31,${alpha})`;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function wobblyRect(ctx, x, y, w, h, rng, j = 1) {
  ctx.beginPath();
  ctx.moveTo(x + (rng() - 0.5) * j, y + (rng() - 0.5) * j);
  ctx.lineTo(x + w + (rng() - 0.5) * j, y + (rng() - 0.5) * j);
  ctx.lineTo(x + w + (rng() - 0.5) * j, y + h + (rng() - 0.5) * j);
  ctx.lineTo(x + (rng() - 0.5) * j, y + h + (rng() - 0.5) * j);
  ctx.closePath();
}

function paintDecor(g, d, rng) {
  const { ctx } = g;
  const pat = g.pvar(rng);
  switch (d.t) {
    case 'lawn': {
      g.flat();
      ctx.fillStyle = pat.lawn;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      const tone = ['rgba(255,250,220,0.06)', 'rgba(40,70,40,0.07)', 'rgba(200,190,120,0.08)'][d.tone || 0];
      ctx.fillStyle = tone;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(255,255,240,0.06)';
      for (let y = d.y; y < d.y + d.h; y += 24) ctx.fillRect(d.x, y, d.w, 12);
      break;
    }
    case 'grass': {
      g.flat();
      ctx.fillStyle = pat.grass;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'paving': {
      g.flat();
      ctx.fillStyle = pat[d.style] || pat.slab;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.6);
      inked(ctx, 0.25, 0.8);
      break;
    }
    case 'asphalt': {
      g.flat();
      ctx.fillStyle = pat.lot;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(42,36,31,0.12)';
      for (let k = 0; k < 6; k++) {
        ctx.beginPath();
        ctx.ellipse(d.x + rng() * d.w, d.y + rng() * d.h, 5 + rng() * 6, 3 + rng() * 4, rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(236,228,210,0.85)';
      for (const ry of d.rows) {
        for (let k = 0; k <= d.n; k++) {
          ctx.fillRect(d.sx + k * d.pitch - 0.8, ry - d.depth / 2, 1.6, d.depth);
        }
        ctx.fillRect(d.sx, ry - d.depth / 2, d.n * d.pitch, 1.2);
      }
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.5);
      inked(ctx, 0.35, 1);
      break;
    }
    case 'circle': {
      g.flat();
      ctx.fillStyle = pat.slab;
      ctx.beginPath();
      ctx.arc(d.cx, d.cy, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42,36,31,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(d.cx, d.cy, d.r * 0.72, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(42,36,31,0.14)';
      ctx.stroke();
      break;
    }
    case 'fountain': {
      g.upright();
      const cy = d.cy * T;
      const ry = d.r * T;
      // outer basin wall
      ctx.fillStyle = '#A99E8C';
      ctx.beginPath();
      ctx.ellipse(d.cx, cy, d.r, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#CFC4B0';
      ctx.beginPath();
      ctx.ellipse(d.cx, cy - 4, d.r, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = '#7FA6B0';
      ctx.beginPath();
      ctx.ellipse(d.cx, cy - 4, d.r - 5, ry - 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      inked(ctx, 0.5, 0.8);
      ctx.strokeStyle = 'rgba(236,240,236,0.6)';
      ctx.lineWidth = 0.8;
      for (let k = 1; k <= 3; k++) {
        ctx.beginPath();
        ctx.ellipse(d.cx, cy - 4, (d.r - 5) * k * 0.28, (ry - 3.5) * k * 0.28, 0, 0.2, Math.PI - 0.2);
        ctx.stroke();
      }
      // pedestal + bowl + spout
      ctx.fillStyle = '#BFB4A0';
      ctx.fillRect(d.cx - 3, cy - 18, 6, 14);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(d.cx - 3, cy - 18, 6, 14);
      ctx.fillStyle = '#CFC4B0';
      ctx.beginPath();
      ctx.ellipse(d.cx, cy - 18, 11, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(236,240,236,0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(d.cx, cy - 19);
      ctx.quadraticCurveTo(d.cx - 2, cy - 30, d.cx - 8, cy - 20);
      ctx.moveTo(d.cx, cy - 19);
      ctx.quadraticCurveTo(d.cx + 2, cy - 30, d.cx + 8, cy - 20);
      ctx.stroke();
      break;
    }
    case 'mark': {
      g.flat();
      const { cx, cy, text, scale = 1 } = d;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.04 + (rng() - 0.5) * 0.06);
      ctx.fillStyle = 'rgba(42,36,31,0.55)';
      ctx.font = `700 ${Math.round(22 * scale)}px Fredoka, "Shantell Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text || '', 0, 0);
      ctx.strokeStyle = 'rgba(246,238,222,0.85)';
      ctx.lineWidth = 1.2;
      ctx.strokeText(text || '', 0, 0);
      ctx.restore();
      break;
    }
    case 'stadium': {
      g.flat();
      const { cx, cy, rx, ry } = d;
      ctx.fillStyle = '#B5684C';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx + 10, ry + 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pat.grass;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx - 8, ry - 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(246,238,222,0.9)';
      ctx.lineWidth = 1.6;
      for (const k of [3, -3]) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx + k, ry + k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      const sy = cy - ry - 30;
      const w = rx * 1.4;
      const x0 = cx - w / 2;
      ctx.fillStyle = '#7A5A4A';
      ctx.fillRect(x0, sy, w, 22);
      const cell = w / 18;
      for (let row = 0; row < 4; row++) {
        for (let k = 0; k < 18; k++) {
          const pick = (k + row * 2) % 4;
          ctx.fillStyle = pick === 0 ? PALETTE.mustard : pick === 1 ? '#3F7A6A' : pick === 2 ? '#C45A4A' : '#E8DCC8';
          ctx.fillRect(x0 + k * cell + 0.5, sy + 2 + row * 4.5, cell - 1.2, 3);
        }
      }
      break;
    }
    case 'rails': {
      g.flat();
      ctx.fillStyle = 'rgba(190,178,156,0.8)';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#5E4632';
      for (let x = d.x + 2; x < d.x + d.w - 2; x += 7) ctx.fillRect(x, d.y + 2, 2.4, d.h - 4);
      ctx.fillStyle = '#8E8A84';
      ctx.fillRect(d.x, d.y + d.h * 0.3, d.w, 1.3);
      ctx.fillRect(d.x, d.y + d.h * 0.7, d.w, 1.3);
      break;
    }
    case 'pond': {
      g.flat();
      ctx.fillStyle = '#5F8C88';
      ctx.beginPath();
      ctx.ellipse(d.cx, d.cy, d.rx + 4, d.ry + 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7AA6AC';
      ctx.beginPath();
      ctx.ellipse(d.cx, d.cy + 1, d.rx, d.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      inked(ctx, 0.5, 1.2);
      ctx.strokeStyle = 'rgba(236,240,236,0.55)';
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 4; k++) {
        const x = d.cx - d.rx * 0.5 + rng() * d.rx;
        const y = d.cy - d.ry * 0.4 + rng() * d.ry * 0.8;
        ctx.beginPath();
        ctx.moveTo(x - 6, y);
        ctx.lineTo(x + 6, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#5E8A52';
      for (let k = 0; k < 5; k++) {
        ctx.beginPath();
        ctx.ellipse(d.cx + (rng() - 0.5) * d.rx * 1.2, d.cy + (rng() - 0.5) * d.ry, 3.5, 3.5, 0, 0.3, Math.PI * 2);
        ctx.lineTo(d.cx, d.cy);
        ctx.fill();
      }
      g.upright();
      ctx.strokeStyle = '#4F7A48';
      ctx.lineWidth = 0.9;
      for (let k = 0; k < 16; k++) {
        const a = rng() * Math.PI * 2;
        const x = d.cx + Math.cos(a) * (d.rx + 2);
        const y = (d.cy + Math.sin(a) * (d.ry + 2)) * T;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 1, y - 6 - rng() * 3);
        ctx.moveTo(x + 1.5, y);
        ctx.lineTo(x + 2.5, y - 5 - rng() * 3);
        ctx.stroke();
      }
      break;
    }
    case 'trail': {
      g.flat();
      ctx.beginPath();
      ctx.moveTo(d.x1, d.y1);
      ctx.quadraticCurveTo(d.cx, d.cy, d.x2, d.y2);
      ctx.strokeStyle = 'rgba(42,36,31,0.18)';
      ctx.lineWidth = d.w + 2;
      ctx.stroke();
      ctx.strokeStyle = '#D6C6A6';
      ctx.lineWidth = d.w;
      ctx.stroke();
      break;
    }
    case 'field': {
      g.flat();
      const tones = ['#B9A56E', '#8FA060', '#A88A5A'];
      ctx.fillStyle = tones[d.tone % tones.length];
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.6);
      ctx.fill();
      inked(ctx, 0.35, 0.8);
      ctx.strokeStyle = 'rgba(70,56,36,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const rows = d.rows || 8;
      for (let k = 1; k < rows; k++) {
        const y = d.y + (d.h * k) / rows + (rng() - 0.5);
        ctx.moveTo(d.x + 3, y);
        ctx.lineTo(d.x + d.w - 3, y + (rng() - 0.5) * 1.5);
      }
      ctx.stroke();
      break;
    }
    case 'barn': {
      g.upright();
      const x = d.x;
      const base = d.y * T;
      const w = 46;
      const h = 26;
      const roof = 18;
      ctx.fillStyle = 'rgba(42,36,31,0.2)';
      ctx.beginPath();
      ctx.ellipse(x + w / 2, base + 2, w * 0.62, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9E4B3C';
      ctx.fillRect(x, base - h, w, h);
      ctx.fillStyle = '#4E4A47';
      ctx.beginPath();
      ctx.moveTo(x - 4, base - h);
      ctx.lineTo(x + w / 2, base - h - roof);
      ctx.lineTo(x + w + 4, base - h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#3A2E28';
      ctx.fillRect(x + w / 2 - 6, base - 14, 12, 14);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, base - h, w, h);
      break;
    }
    case 'fence':
      paintFence(g, d, rng);
      break;
    case 'bed': {
      g.flat();
      ctx.fillStyle = '#7A5A44';
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.8);
      ctx.fill();
      inked(ctx, 0.4, 0.7);
      const blooms = [PALETTE.awningAlt, PALETTE.mustard, '#E8DCC8', '#7A5A8A', '#4F8A5A'];
      for (let k = 0; k < d.w / 2.4; k++) {
        ctx.fillStyle = blooms[(rng() * blooms.length) | 0];
        ctx.beginPath();
        ctx.arc(d.x + 1.5 + rng() * (d.w - 3), d.y + 1.5 + rng() * (d.h - 3), 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'path': {
      g.flat();
      ctx.fillStyle = '#D9CDB7';
      for (let y = d.y + 2; y < d.y + d.h - 2; y += 7) {
        ctx.beginPath();
        ctx.ellipse(d.x + d.w / 2 + (rng() - 0.5) * 2, y + 2.5, d.w / 2 - 0.5, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
        inked(ctx, 0.25, 0.5);
      }
      break;
    }
    case 'drive': {
      g.flat();
      ctx.fillStyle = '#C2B7A3';
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.6);
      ctx.fill();
      inked(ctx, 0.25, 0.6);
      ctx.fillStyle = 'rgba(42,36,31,0.15)';
      for (let k = 0; k < 40; k++) ctx.fillRect(d.x + rng() * d.w, d.y + rng() * d.h, 1, 1);
      ctx.fillStyle = 'rgba(42,36,31,0.08)';
      ctx.fillRect(d.x + 5, d.y, 4, d.h);
      ctx.fillRect(d.x + d.w - 9, d.y, 4, d.h);
      break;
    }
    case 'veg': {
      g.flat();
      ctx.fillStyle = '#7A5A44';
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.8);
      ctx.fill();
      inked(ctx, 0.35, 0.6);
      g.upright();
      for (let y = d.y + 4; y < d.y + d.h - 2; y += 6) {
        for (let x = d.x + 3; x < d.x + d.w - 2; x += 5) {
          ctx.fillStyle = rng() < 0.2 ? '#C45A4A' : '#5E8A4E';
          ctx.beginPath();
          ctx.ellipse(x + rng(), y * T - 1.5, 2.2, 1.8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'pad': {
      g.flat();
      ctx.fillStyle = '#C9BDA8';
      ctx.fillRect(d.x, d.y, d.w, d.h + 3);
      break;
    }
    case 'sand': {
      g.flat();
      ctx.fillStyle = '#8B6548';
      ctx.fillRect(d.x - 2, d.y - 2, d.w + 4, d.h + 4);
      ctx.fillStyle = '#E3D3A8';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(42,36,31,0.12)';
      for (let k = 0; k < 30; k++) ctx.fillRect(d.x + rng() * d.w, d.y + rng() * d.h, 1, 1);
      break;
    }
    case 'blanket': {
      g.flat();
      ctx.fillStyle = '#EDE4D4';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = d.tone ? '#5A7A9A' : PALETTE.awningAlt;
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 4; x++) {
          if ((x + y) % 2 === 0) ctx.fillRect(d.x + x * (d.w / 4), d.y + y * (d.h / 3), d.w / 4, d.h / 3);
        }
      }
      wobblyRect(ctx, d.x, d.y, d.w, d.h, rng, 0.6);
      inked(ctx, 0.4, 0.6);
      break;
    }
    default:
      break;
  }
}

function paintFence(g, d, rng) {
  const { ctx } = g;
  g.upright();
  const horiz = Math.abs(d.y2 - d.y1) < 0.5;
  const ax = d.x1;
  const ay = d.y1 * T;
  const bx = d.x2;
  const by = d.y2 * T;
  if (d.style === 'hedge') {
    const h = 7 * HS;
    ctx.strokeStyle = '#3F6A48';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay - h * 0.4);
    ctx.lineTo(bx, by - h * 0.4);
    ctx.stroke();
    ctx.strokeStyle = '#5E8F5C';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay - h * 0.75);
    ctx.lineTo(bx, by - h * 0.75);
    ctx.stroke();
    ctx.fillStyle = '#6E9E66';
    const len = Math.hypot(bx - ax, by - ay);
    for (let s = 0; s < len; s += 5) {
      const t = s / len;
      ctx.beginPath();
      ctx.arc(ax + (bx - ax) * t + (rng() - 0.5), ay + (by - ay) * t - h * 0.9 + (rng() - 0.5), 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(42,36,31,0.5)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(ax, ay + 2.5);
    ctx.lineTo(bx, by + 2.5);
    ctx.stroke();
    return;
  }
  const h = (d.style === 'rail' ? 6 : 7) * HS;
  const post = d.style === 'rail' ? '#8B6548' : '#EDE4D4';
  const step = horiz ? (d.style === 'rail' ? 14 : 4.2) : d.style === 'rail' ? 14 * T : 3.6;
  const len = horiz ? bx - ax : by - ay;
  ctx.strokeStyle = post;
  ctx.lineWidth = d.style === 'rail' ? 1.6 : 1.5;
  ctx.beginPath();
  for (let s = 0; s <= len + 0.01; s += step) {
    const x = horiz ? ax + s : ax;
    const y = horiz ? ay : ay + s;
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - h - (rng() - 0.5) * 0.6);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(42,36,31,0.55)';
  ctx.lineWidth = 0.5;
  ctx.stroke();
  ctx.strokeStyle = post;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(ax, ay - h * 0.7);
  ctx.lineTo(bx, by - h * 0.7);
  if (d.style === 'rail') {
    ctx.moveTo(ax, ay - h * 0.3);
    ctx.lineTo(bx, by - h * 0.3);
  }
  ctx.stroke();
}
