import { PALETTE, WORLD, VIEW } from '../palette.js';
import { lerp, mulberry32, preferReducedMotion } from '../util.js';
import { Sprites } from './Sprites.js';
import { Ground } from './Ground.js';
import { holeSkin, drawHoleRim, drawHoleWall, irregular } from '../cosmetics/holeSkins.js';
import { puffSprites } from '../cosmetics/puffs.js';
import { renderNameTag } from '../cosmetics/nameTags.js';

const T = VIEW.tilt;
const HS = VIEW.hs;
const INK = '#2A241F';
// Device zoom steps: a 256-unit ground chunk is then a whole number of pixels
// both across (256·q) and down (256·0.6·q).
const ZQ = 5 / 256;
const quantize = (zd) => Math.max(ZQ * 10, Math.round(zd / ZQ) * ZQ);

export class Camera {
  constructor() {
    this.x = WORLD.width / 2;
    this.y = WORLD.height / 2;
    this.zoom = 1.4;
    this.targetZoom = 1.4;
    // zoom actually on screen (quantized by the renderer for pixel-exact blits)
    this.vz = 1.4;
    this.tilt = T;
    this.reduced = preferReducedMotion();
    this.viewW = 800;
    this.viewH = 600;
  }

  resize(w, h) {
    this.viewW = w;
    this.viewH = h;
  }

  _zoomFor(hole) {
    const base = Math.max(0.95, Math.min(1.6, Math.min(this.viewW, this.viewH * 1.3) / 680));
    let z = base - (hole.radius - 22) * 0.0042 * (base / 1.6);
    const cap = (Math.min(this.viewW, this.viewH) * 0.4) / Math.max(hole.radius * 2.2, 1);
    z = Math.min(z, cap);
    return z < 0.34 ? 0.34 : z;
  }

  snap(hole) {
    if (!hole) return;
    this.x = hole.x;
    this.y = hole.y;
    this.zoom = this.targetZoom = this._zoomFor(hole);
  }

  follow(hole, dt) {
    if (!hole) return;
    const smooth = this.reduced ? 8 : 6;
    this.x = lerp(this.x, hole.x, Math.min(1, smooth * dt));
    this.y = lerp(this.y, hole.y, Math.min(1, smooth * dt));
    this.targetZoom = this._zoomFor(hole);
    this.zoom = lerp(this.zoom, this.targetZoom, Math.min(1, (this.reduced ? 3 : 2) * dt));
  }

  /** CSS-pixel screen → world ground point. */
  screenToWorld(sx, sy) {
    return {
      x: this.x + (sx - this.viewW / 2) / this.vz,
      y: this.y + (sy - this.viewH / 2) / (this.vz * T),
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.vz + this.viewW / 2,
      y: (wy - this.y) * this.vz * T + this.viewH / 2,
    };
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.sprites = new Sprites();
    this.ground = new Ground();
    this.camera = new Camera();
    this.dpr = 1;
    this.fps = 0;
    this.frameMs = 0;
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._world = null;
    this._seed = -1;
    this._holeOrder = [];
    this._fallBuf = [];
    this._chips = new Map();
    this._pops = new Map();
    this.stats = { objects: 0, sprites: 0 };
    this.level = 2;
    this.zr = 2;
    this._snapLevel = true;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const raw = window.devicePixelRatio || 1;
    let dpr = Math.min(raw, 2);
    const budget = 2.6e6;
    if (w * h * dpr * dpr > budget) dpr = Math.max(1, Math.sqrt(budget / (w * h)));
    this.dpr = dpr;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.resize(w, h);
    this._snapLevel = true;
    this._chips.clear();
    this._pops.clear();
  }

  /** Font finished loading — signs and chips must be re-lettered. */
  relabel() {
    this.sprites.clear();
    this._chips.clear();
    this._pops.clear();
  }

  _prepare(world) {
    this._world = world;
    this._seed = world.seed;
    this.ground.reset(world);
    if (world.player) this.camera.snap(world.player);
    this._updateLevel(0, true);
    this.sprites.prewarm(world.objects);
    this.ground.warm(this.camera, this.level);
  }

  /** Pick the bake level for the camera's zoom and ease the drawn zoom onto it. */
  _updateLevel(dt, snap) {
    const zd = this.camera.zoom * this.dpr;
    if (snap || this._snapLevel || Math.abs(zd / this.level - 1) > 0.06) {
      this.level = quantize(zd);
      if (snap || this._snapLevel) this.zr = this.level;
      this._snapLevel = false;
    }
    if (this.zr !== this.level) {
      this.zr *= Math.pow(this.level / this.zr, Math.min(1, dt * 7));
      if (Math.abs(this.zr / this.level - 1) < 0.004) this.zr = this.level;
    }
    this.sprites.setLevel(this.level);
    this.camera.vz = this.zr / this.dpr;
  }

  draw(world, dt, input) {
    const t0 = performance.now();
    this._dashT = (this._dashT || 0) + dt * 14 * this.dpr;
    this._fpsAcc += dt;
    this._fpsFrames++;
    if (this._fpsAcc >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsAcc);
      this._fpsAcc = 0;
      this._fpsFrames = 0;
    }
    if (world !== this._world || world.seed !== this._seed) this._prepare(world);

    const cam = this.camera;
    if (world.player) cam.follow(world.player, dt);
    this._updateLevel(dt, false);
    const ctx = this.ctx;
    const dpr = this.dpr;
    const z = this.zr;
    const exact = z === this.level;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const ox = Math.round((cam.viewW / 2) * dpr - cam.x * z);
    const oy = Math.round((cam.viewH / 2) * dpr - cam.y * T * z);
    const sprites = this.sprites;
    sprites.beginFrame(exact ? 6 : 2);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    this.ground.draw(ctx, cam, z, this.level, ox, oy);

    // hole draw slots in the depth order (their far rim)
    const holes = this._holeOrder;
    holes.length = 0;
    for (let i = 0; i < world.holes.length; i++) {
      const h = world.holes[i];
      if (!h.alive) continue;
      h._key = h.y - h.radius * 0.9;
      let j = holes.length;
      holes.push(h);
      while (j > 0 && holes[j - 1]._key > h._key) {
        holes[j] = holes[j - 1];
        j--;
      }
      holes[j] = h;
    }

    const halfW = cam.viewW / 2 / cam.vz + 140;
    const topY = cam.y - cam.viewH / 2 / (cam.vz * T) - 40;
    const botY = cam.y + cam.viewH / 2 / (cam.vz * T) + 230;
    const objs = world.objects;
    let lo = 0;
    let hi = objs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (objs[mid].key < topY) lo = mid + 1;
      else hi = mid;
    }
    const tinyCut = z < 0.7 ? 7 : 0;
    let hiIdx = 0;
    let drawn = 0;
    for (let i = lo; i < objs.length; i++) {
      const o = objs[i];
      if (o.key > botY) break;
      while (hiIdx < holes.length && holes[hiIdx]._key <= o.key) {
        this._drawHole(ctx, holes[hiIdx], world, z, ox, oy);
        hiIdx++;
      }
      if (!o.alive || o.state === 'falling') continue;
      if (o.x < cam.x - halfW || o.x > cam.x + halfW) continue;
      if (o.radius < tinyCut) continue;
      const s = sprites.get(o);
      const sc = z / s.scale;
      const bx = o.x * z + ox;
      const by = o.y * T * z + oy;
      const dw = s.cw * sc;
      const dh = s.ch * sc;
      const dx = sc === 1 ? Math.round(bx) - s.ax : bx - s.ax * sc;
      const dy = sc === 1 ? Math.round(by) - s.ay : by - s.ay * sc;
      if (dy > H || dy + dh < 0 || dx > W || dx + dw < 0) continue;
      if (o.state === 'wobbling' && o.wobbleHole) {
        const amp = 16 / (16 + o.radius * 0.45);
        const lean = (o.wobbleHole.x > o.x ? 0.045 : -0.045) * amp;
        const a = Math.sin(o.wobbleT * 19 + o.id) * 0.075 * amp + lean;
        ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), bx, by);
        ctx.drawImage(s.canvas, -s.ax * sc, -s.ay * sc, dw, dh);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else if (sc === 1) {
        ctx.drawImage(s.canvas, dx, dy);
      } else {
        ctx.drawImage(s.canvas, dx, dy, dw, dh);
      }
      drawn++;
    }
    while (hiIdx < holes.length) {
      this._drawHole(ctx, holes[hiIdx], world, z, ox, oy);
      hiIdx++;
    }

    if (exact) sprites.idle();
    if (input) this._drawPlayerOutline(ctx, world.player, z, ox, oy);
    this._drawParticles(ctx, world, z, ox, oy);
    this._drawChips(ctx, world, z, ox, oy);

    if (input) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      input.drawStick(ctx);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    this.stats.objects = objs.length;
    this.stats.sprites = drawn;
    this.frameMs = this.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  /* ---------------------------------------------------------------- */
  /* Hole                                                              */
  /* ---------------------------------------------------------------- */

  _drawHole(ctx, h, world, z, ox, oy) {
    const cx = h.x * z + ox;
    const cy = h.y * T * z + oy;
    const sq = 1 - h.squash;
    const rx = h.radius * z * (1 + sq * 0.6);
    const ry = h.radius * T * z * (1 - sq * 0.6);
    const W = this.canvas.width;
    if (cx + rx * 1.4 < 0 || cx - rx * 1.4 > W) return;
    const seed = h.id * 7.3;
    const skin = holeSkin(h.cosmetics.skin);
    drawHoleRim(ctx, skin, cx, cy, rx, ry, seed, z);
    drawHoleWall(ctx, skin, cx, cy, rx, ry, seed, z);

    // falling objects: tipped over the rim, sliding under the near edge
    const falls = this._fallBuf;
    falls.length = 0;
    const list = world.falling;
    for (let i = 0; i < list.length; i++) if (list[i].wobbleHole === h) falls.push(list[i]);
    if (falls.length) {
      falls.sort((a, b) => b.fallDepth - a.fallDepth);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, cy);
      ctx.ellipse(cx, cy, rx * 0.99, ry * 0.99, 0, 0, Math.PI * 2);
      ctx.clip();
      for (let i = 0; i < falls.length; i++) if (falls[i].fallDepth >= 0.5) this._drawFalling(ctx, falls[i], h, z, ox, oy);
      ctx.restore();
      for (let i = 0; i < falls.length; i++) if (falls[i].fallDepth < 0.5) this._drawFalling(ctx, falls[i], h, z, ox, oy);
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      // near lip redrawn over whatever is sliding under it
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, cy, W, ry * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.06, ry * 1.07, 0, 0, Math.PI * 2);
      ctx.ellipse(cx, cy, rx * 0.98, ry * 0.97, 0, 0, Math.PI * 2);
      ctx.fillStyle = skin.lip;
      ctx.fill('evenodd');
      ctx.restore();
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.2, z * 0.95);
    irregular(ctx, cx, cy, rx, ry, seed + 4, 0.04);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(168,139,108,0.6)';
    ctx.lineWidth = Math.max(1, z * 0.8);
    ctx.beginPath();
    ctx.ellipse(cx, cy + 0.6 * z, rx * 1.02, ry * 1.03, 0, 0.15, Math.PI - 0.15);
    ctx.stroke();
  }

  _drawFalling(ctx, o, h, z, ox, oy) {
    const s = this.sprites.get(o);
    const d = o.fallDepth;
    const tip = Math.min(1, d / 0.5);
    const u = Math.max(0, Math.min(1, (d - 0.28) / 0.72));
    const sink = u * u * (3 - 2 * u);
    const bx = o.x * z + ox;
    const by = o.y * T * z + oy + sink * (s.top + h.radius * T * 1.3) * z;
    const angle = o.fallDirX * tip * 1.05 + o.spin * sink * 0.7;
    const sc = 1 - 0.32 * sink;
    const squashY = 1 - Math.abs(o.fallDirY) * tip * 0.42;
    const cos = Math.cos(angle) * sc;
    const sin = Math.sin(angle) * sc;
    ctx.setTransform(cos, sin, -sin * squashY, cos * squashY, bx, by);
    const ks = z / s.scale;
    ctx.drawImage(s.canvas, -s.ax * ks, -s.ay * ks, s.cw * ks, s.ch * ks);
    const dark = 0.22 * tip + 0.78 * sink;
    if (dark > 0.02) {
      const ds = this.sprites.dark(o);
      const kd = z / ds.scale;
      ctx.globalAlpha = Math.min(1, dark);
      ctx.drawImage(ds.canvas, -ds.ax * kd, -ds.ay * kd, ds.cw * kd, ds.ch * kd);
      ctx.globalAlpha = 1;
    }
  }

  /** Dashed ink ring over everything so your hole never hides behind a van. */
  _drawPlayerOutline(ctx, h, z, ox, oy) {
    if (!h || !h.alive || !h.isPlayer) return;
    const sq = 1 - h.squash;
    const rx = h.radius * z * (1 + sq * 0.6) * 1.06;
    const ry = h.radius * T * z * (1 - sq * 0.6) * 1.07;
    ctx.save();
    ctx.setLineDash([6 * this.dpr, 5 * this.dpr]);
    ctx.lineDashOffset = -this._dashT;
    ctx.strokeStyle = 'rgba(242,235,224,0.8)';
    ctx.lineWidth = 2.6 * this.dpr;
    ctx.beginPath();
    ctx.ellipse(h.x * z + ox, h.y * T * z + oy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(42,36,31,0.6)';
    ctx.lineWidth = 1.1 * this.dpr;
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------------------------------------------------------- */
  /* Particles + chips (cached bitmaps, no per-frame text)              */
  /* ---------------------------------------------------------------- */

  _drawParticles(ctx, world, z, ox, oy) {
    const items = world.particles.items;
    const dpr = this.dpr;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.alive) continue;
      const t = p.life / p.maxLife;
      const sx = p.x * z + ox;
      const sy = p.y * T * z + oy - p.z * HS * z;
      if (p.kind === 'dust') {
        const size = p.size * z * (1 + t * 0.9);
        const set = puffSprites(p.style);
        ctx.globalAlpha = (1 - t) * 0.75;
        ctx.drawImage(set[p.tone % set.length], sx - size, sy - size * 0.8, size * 2, size * 1.6);
      } else {
        const c = this._popCanvas(p.text);
        ctx.globalAlpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const sc = (t < 0.15 ? 0.7 + t * 2 : 1) * (dpr / 2);
        ctx.drawImage(c, sx - (c.width * sc) / 2, sy - (c.height * sc) / 2, c.width * sc, c.height * sc);
      }
    }
    ctx.globalAlpha = 1;
  }

  _popCanvas(text) {
    let c = this._pops.get(text);
    if (c) return c;
    if (this._pops.size > 200) this._pops.clear();
    c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = '700 36px Fredoka, "Shantell Sans", sans-serif';
    g.font = font;
    const w = Math.ceil(g.measureText(text).width) + 16;
    c.width = w;
    c.height = 52;
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 7;
    g.strokeStyle = INK;
    g.strokeText(text, w / 2, 27);
    g.fillStyle = PALETTE.scorePop;
    g.fillText(text, w / 2, 27);
    this._pops.set(text, c);
    return c;
  }

  _drawChips(ctx, world, z, ox, oy) {
    const dpr = this.dpr;
    for (let i = 0; i < world.holes.length; i++) {
      const h = world.holes[i];
      if (!h.alive || !h.name) continue;
      const alert = h._hunt > 0.4 || h._fear > 0.5;
      const tag = h.isPlayer ? h.cosmetics.tag : 'tag:plain';
      const key = `${h.name}|${h.isPlayer ? 'p' : h.botType}|${alert ? 1 : 0}|${tag}`;
      let c = this._chips.get(key);
      if (!c) {
        c = renderNameTag({ name: h.name, isPlayer: h.isPlayer, botType: h.botType, alert, tag, dpr });
        this._chips.set(key, c);
      }
      const cx = h.x * z + ox;
      const cy = h.y * T * z + oy - h.radius * T * z * 1.3 - 6 * dpr;
      ctx.drawImage(c, Math.round(cx - c.width / 2), Math.round(cy - c.height));
    }
  }
}
