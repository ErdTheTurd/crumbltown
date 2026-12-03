import { PALETTE, WORLD, VIEW } from '../palette.js';
import { clamp, dist2, lerp, mulberry32, preferReducedMotion, zoomFor } from '../util.js';
import { LAYOUT } from '../World.js';
import { Sprites } from './Sprites.js';
import { Ground } from './Ground.js';
import { holeSkin, drawHoleRim, drawHoleWall, irregular } from '../cosmetics/holeSkins.js';
import { puffSprites } from '../cosmetics/puffs.js';
import { renderNameTag } from '../cosmetics/nameTags.js';

const T = VIEW.tilt;
const HS = VIEW.hs;
const INK = '#2A241F';
/** Town asphalt edge (LAYOUT.M − SHW). Clamp against this, not world 0. */
const TOWN0 = LAYOUT.M - LAYOUT.SHW;
const TOWN1 = WORLD.width - TOWN0;
/** Max countryside (world units) past the town wall allowed on screen. */
const CAM_EDGE_MARGIN = 30;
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
    return zoomFor(hole.radius, hole.score, this.viewW, this.viewH);
  }

  /** Keep the view mostly over the city; hole goes off-centre near edges. */
  clampToMap() {
    const vz = this.vz || this.zoom;
    const halfW = this.viewW / 2 / vz;
    const halfH = this.viewH / 2 / (vz * T);
    const m = CAM_EDGE_MARGIN;
    // Left edge of view ≥ town − margin  →  cam.x ≥ halfW + TOWN0 − m
    const minX = halfW + TOWN0 - m;
    const maxX = TOWN1 + m - halfW;
    const minY = halfH + TOWN0 - m;
    const maxY = TOWN1 + m - halfH;
    this.x = minX > maxX ? (TOWN0 + TOWN1) / 2 : clamp(this.x, minX, maxX);
    this.y = minY > maxY ? (TOWN0 + TOWN1) / 2 : clamp(this.y, minY, maxY);
  }

  snap(hole) {
    if (!hole) return;
    this.x = hole.x;
    this.y = hole.y;
    this.zoom = this.targetZoom = this._zoomFor(hole);
    this.vz = this.zoom;
    this.clampToMap();
  }

  follow(hole, dt) {
    if (!hole) return;
    // Respawn teleports the hole; snap rather than easing across the map.
    const dx = hole.x - this.x;
    const dy = hole.y - this.y;
    if (dx * dx + dy * dy > 380 * 380) {
      this.snap(hole);
      return;
    }
    // Prefer centering the hole, then clamp so the view stays over the city.
    // Near edges the hole drifts off-centre instead of showing empty farmland.
    const nearEdge =
      hole.x < 220 ||
      hole.y < 220 ||
      hole.x > WORLD.width - 220 ||
      hole.y > WORLD.height - 220;
    const smooth = this.reduced ? 14 : nearEdge ? 16 : 10;
    this.x = lerp(this.x, hole.x, Math.min(1, smooth * dt));
    this.y = lerp(this.y, hole.y, Math.min(1, smooth * dt));
    this.targetZoom = this._zoomFor(hole);
    // Smooth zoom-out with growth; reduced motion snaps instead of lingering.
    if (this.reduced) this.zoom = this.targetZoom;
    else this.zoom = lerp(this.zoom, this.targetZoom, Math.min(1, 2.2 * dt));
    this.clampToMap();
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
    this._fpsWall = 0;
    this._fpsFrames = 0;
    this._titleT = 0;
    this._titleCam = null;
    this._titleMode = false;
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
    this._backdrop = null;
    this._backdropT = 0;
    this._prewarmState = null;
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
    this._backdrop = null;
    this._chips.clear();
    this._pops.clear();
  }

  _tickFps(t0) {
    if (!this._fpsWall) this._fpsWall = t0;
    this._fpsFrames++;
    const wallSpan = t0 - this._fpsWall;
    if (wallSpan >= 400) {
      this.fps = Math.round((this._fpsFrames * 1000) / wallSpan);
      this._fpsFrames = 0;
      this._fpsWall = t0;
    }
  }

  /**
   * Ultra-lightweight (<0.25ms) illustrated storybook backdrop for Title, Shop,
   * and Loading screens — holds a rock-solid 60 FPS without rendering 20k world props.
   */
  drawBackdrop(dt) {
    const t0 = performance.now();
    this._tickFps(t0);
    this._backdropT += dt;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!this._backdrop || this._backdrop.width !== W || this._backdrop.height !== H) {
      this._backdrop = buildBackdropCanvas(W, H, this.dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._backdrop, 0, 0);

    // Subtle drifting storybook clouds (3 tiny translucent shapes, <0.05ms).
    if (!this.camera.reduced) {
      const dpr = this.dpr;
      ctx.fillStyle = 'rgba(255, 250, 240, 0.34)';
      for (let i = 0; i < 3; i++) {
        const span = W + 240 * dpr;
        const cx = ((this._backdropT * (14 + i * 5) * dpr + i * W * 0.36) % span) - 120 * dpr;
        const cy = H * (0.14 + i * 0.11);
        const rx = (52 + i * 16) * dpr;
        const ry = (18 + i * 4) * dpr;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.ellipse(cx - rx * 0.42, cy + ry * 0.2, rx * 0.55, ry * 0.72, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + rx * 0.44, cy + ry * 0.18, rx * 0.5, ry * 0.68, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    this.frameMs = performance.now() - t0;
  }

  /** Start incremental, time-budgeted prewarming before the countdown begins. */
  beginPrewarm(world) {
    this._world = world;
    this._seed = world.seed;
    this.ground.reset(world);
    if (world.player) this.camera.snap(world.player);
    this._updateLevel(0, true);
    const spriteTotal = this.sprites.planPrewarm(world.objects);
    const groundTotal = this.ground.planWarm(this.camera, this.level, 3);
    this._prewarmState = {
      spriteTotal: Math.max(1, spriteTotal),
      groundTotal: Math.max(1, groundTotal),
      spritesDone: spriteTotal === 0,
      groundDone: groundTotal === 0,
      waitFrames: 0,
    };
  }

  /**
   * Advance prewarming inside `budgetMs` per frame so the loading screen stays at 60 FPS
   * and finishes 100% of sprites + ground + GPU promotions before countdown starts.
   */
  stepPrewarm(budgetMs = 7) {
    const st = this._prewarmState;
    if (!st) return { done: true, progress: 1, label: 'Ready!' };
    const start = performance.now();
    let spDoneCount = st.spriteTotal;
    let grDoneCount = st.groundDone ? st.groundTotal : 0;

    if (!st.spritesDone) {
      const res = this.sprites.stepPrewarm(budgetMs);
      spDoneCount = res.doneCount;
      st.spritesDone = res.done;
    }

    const left = budgetMs - (performance.now() - start);
    if (st.spritesDone && !st.groundDone && left > 0.5) {
      const res = this.ground.stepWarm(left);
      grDoneCount = res.doneCount;
      st.groundDone = res.done;
    } else if (st.groundDone) {
      grDoneCount = st.groundTotal;
    }

    const pending = this.sprites.pendingPromotes + this.ground.pendingPromotes;
    let done = false;
    if (st.spritesDone && st.groundDone) {
      st.waitFrames++;
      // Wait for pending createImageBitmap promotions (capped at 40 frames so we never stall).
      if (pending === 0 || st.waitFrames >= 40) done = true;
    }

    const spFrac = Math.min(1, spDoneCount / st.spriteTotal);
    const grFrac = Math.min(1, grDoneCount / st.groundTotal);
    const promFrac = st.spritesDone && st.groundDone ? (pending === 0 ? 1 : 0.96) : 0;
    const progress = done ? 1 : Math.min(0.99, spFrac * 0.52 + grFrac * 0.4 + promFrac * 0.08);
    const label = !st.spritesDone
      ? 'Drawing the town…'
      : !st.groundDone
        ? 'Laying the streets & river…'
        : 'Warming up…';
    return { done, progress, label };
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

  /** Pick the bake level for the camera's zoom. Drawn zoom snaps to it for 1:1 blits. */
  _updateLevel(dt, snap) {
    const zd = this.camera.zoom * this.dpr;
    // Wider hysteresis so growth zoom-out doesn't thrash bake levels every few seconds.
    if (snap || this._snapLevel || Math.abs(zd / this.level - 1) > 0.1) {
      this.level = quantize(zd);
      this._snapLevel = false;
    }
    // Always draw at the bake level — scaled blits during zoom easing caused 38–45 fps dips.
    this.zr = this.level;
    this.sprites.setLevel(this.level);
    this.camera.vz = this.zr / this.dpr;
  }

  draw(world, dt, input) {
    const t0 = performance.now();
    this._dashT = (this._dashT || 0) + dt * 14 * this.dpr;
    this._tickFps(t0);
    if (world !== this._world || world.seed !== this._seed) this._prepare(world);

    const cam = this.camera;
    if (this._titleMode) {
      // Idle title: gentle sway over a frozen preview (no sim step / no edge void).
      if (!this._titleCam && world.player) {
        this._titleCam = { x: world.player.x, y: world.player.y };
        cam.snap(world.player);
        this._titleCam.x = cam.x;
        this._titleCam.y = cam.y;
      }
      this._titleT += dt;
      if (this._titleCam) {
        const sway = this.reduced ? 0 : 1;
        cam.x = this._titleCam.x + Math.sin(this._titleT * 0.32) * 22 * sway;
        cam.y = this._titleCam.y + Math.cos(this._titleT * 0.26) * 14 * sway;
        cam.clampToMap();
      }
    } else {
      this._titleCam = null;
      this._titleT = 0;
      if (world.player) cam.follow(world.player, dt);
    }
    this._updateLevel(dt, false);
    cam.clampToMap();
    const ctx = this.ctx;
    const dpr = this.dpr;
    const z = this.zr;
    const exact = z === this.level;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const ox = Math.round((cam.viewW / 2) * dpr - cam.x * z);
    const oy = Math.round((cam.viewH / 2) * dpr - cam.y * T * z);
    const sprites = this.sprites;
    const early = world.time < 22;
    const title = this._titleMode;
    // Low per-frame sprite budget during live play since loading prewarmed the round.
    sprites.beginFrame(exact ? 6 : 3);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    this.ground.draw(ctx, cam, z, this.level, ox, oy);
    this._setFocus(world, cam);
    this._drawPowerAuras(ctx, world, z, ox, oy);
    this._drawPickups(ctx, world, z, ox, oy);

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

    const halfW = cam.viewW / 2 / cam.vz + 160;
    const topY = cam.y - cam.viewH / 2 / (cam.vz * T) - 40;
    const botY = cam.y + cam.viewH / 2 / (cam.vz * T) + Math.max(480, world.maxHalfD + 440);
    const objs = world.objects;
    let lo = 0;
    let hi = objs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (objs[mid].key < topY) lo = mid + 1;
      else hi = mid;
    }
    // LOD uses CSS zoom (cam.vz), not device bake scale — zoom-out is when fill hurts.
    const lodZ = cam.vz;
    const tinyCut = title
      ? lodZ < 1.1
        ? 16
        : 12
      : lodZ < 0.65
        ? 28
        : lodZ < 0.8
          ? 20
          : lodZ < 0.95
            ? 14
            : lodZ < 1.15
              ? 9
              : lodZ < 1.35
                ? 6
                : 0;
    const lodStride = title || lodZ < 0.75 ? 3 : lodZ < 0.95 ? 2 : lodZ < 1.2 ? 2 : 1;
    const lodMaxR = lodZ < 0.75 ? 48 : lodZ < 0.95 ? 34 : 22;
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
      // At low zoom, skip every other mid-size idle prop to cut fill.
      if (lodStride > 1 && o.state === 'idle' && o.radius < lodMaxR && (o.id & 1) === 1) continue;
      const s = sprites.get(o);
      const sc = z / s.scale;
      const tipLean = o.state === 'tipping' || o.state === 'wobbling';
      const dropPx = tipLean && o.fallZ ? o.fallZ * z * 0.55 : 0;
      const px = tipLean && o.state === 'tipping' ? (o.pivotOffX || 0) * 0.55 : 0;
      const py = tipLean && o.state === 'tipping' ? (o.pivotOffY || 0) * 0.55 : 0;
      const bx = (o.x + px) * z + ox;
      const by = (o.y + py) * T * z + oy + dropPx;
      const dw = s.cw * sc;
      const dh = s.ch * sc;
      const dx = sc === 1 ? Math.round(bx) - s.ax : bx - s.ax * sc;
      const dy = sc === 1 ? Math.round(by) - s.ay : by - s.ay * sc;
      if (dy > H || dy + dh < 0 || dx > W || dx + dw < 0) continue;
      if (tipLean && o.wobbleHole) {
        // Physical rim-edge lean / committed tip: rotates about the overhanging lip.
        const a = o.tipAngle || o.angle || 0;
        ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), bx, by);
        const offX = tipLean && o.state === 'tipping' ? -px * z : 0;
        const offY = tipLean && o.state === 'tipping' ? -py * T * z : 0;
        ctx.drawImage(s.canvas, offX - s.ax * sc, offY - s.ay * sc, dw, dh);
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
    this._drawLandmarkHints(ctx, world, z, ox, oy);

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
    const you = h.isPlayer;
    const skin = holeSkin(h.cosmetics.skin);
    const lip = you && skin.id === 'skin:classic' ? '#8A5E2E' : skin.lip;
    if (skin.id === 'skin:classic') {
      // Player rim is a warmer mustard-tan so it reads as the hero against rival browns.
      const rim = you ? '#D4A84A' : '#8A7058';
      const clod = you ? '#E0C078' : '#A88B6C';
      const crack = you ? 'rgba(90,55,22,0.75)' : 'rgba(74,59,47,0.75)';

      // cracked-earth rim
      ctx.fillStyle = 'rgba(42,36,31,0.16)';
      irregular(ctx, cx + rx * 0.06, cy + ry * 0.1, rx * 1.3, ry * 1.32, seed + 9, 0.08);
      ctx.fill();
      if (you) {
        // Outer mustard band so the hero hole reads at a glance on asphalt.
        ctx.fillStyle = '#E2B65A';
        irregular(ctx, cx, cy, rx * 1.34, ry * 1.36, seed + 1, 0.07);
        ctx.fill();
      }
      ctx.fillStyle = rim;
      irregular(ctx, cx, cy, rx * 1.22, ry * 1.24, seed, 0.09);
      ctx.fill();
      ctx.strokeStyle = you ? 'rgba(42,36,31,0.75)' : 'rgba(42,36,31,0.45)';
      ctx.lineWidth = Math.max(1, z * (you ? 1.2 : 0.7));
      ctx.stroke();
      ctx.strokeStyle = crack;
      ctx.lineWidth = Math.max(0.8, z * 0.55);
      ctx.beginPath();
      for (let c = 0; c < 9; c++) {
        const a = seed * 0.37 + c * 0.71 + Math.sin(c * 2.3 + seed) * 0.3;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const r0 = 1.03;
        const r1 = 1.13 + ((c * 37) % 7) * 0.012;
        ctx.moveTo(cx + ca * rx * r0, cy + sa * ry * r0);
        const mx = cx + Math.cos(a + 0.06) * rx * ((r0 + r1) / 2);
        const my = cy + Math.sin(a + 0.06) * ry * ((r0 + r1) / 2);
        ctx.lineTo(mx, my);
        ctx.lineTo(cx + Math.cos(a - 0.03) * rx * r1, cy + Math.sin(a - 0.03) * ry * r1);
      }
      ctx.stroke();
      ctx.fillStyle = clod;
      for (let c = 0; c < 7; c++) {
        const a = seed * 0.9 + c * 0.93;
        const px = cx + Math.cos(a) * rx * 1.14;
        const py = cy + Math.sin(a) * ry * 1.15;
        ctx.beginPath();
        ctx.ellipse(px, py, Math.max(1.2, z * (1.6 + (c % 3) * 0.6)), Math.max(0.9, z * (1.1 + (c % 2) * 0.4)), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // inner lip
      ctx.fillStyle = lip;
      irregular(ctx, cx, cy, rx * 1.05, ry * 1.06, seed + 2, 0.05);
      ctx.fill();

      // the opening: lit far wall falls away to darkness
      ctx.save();
      irregular(ctx, cx, cy, rx, ry, seed + 4, 0.04);
      ctx.clip();
      const g = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
      g.addColorStop(0, '#6E5743');
      g.addColorStop(0.22, '#54422F');
      g.addColorStop(0.5, '#33281F');
      g.addColorStop(0.78, '#1E1713');
      g.addColorStop(1, '#130F0C');
      ctx.fillStyle = g;
      ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
      // earth strata + roots on the far wall
      ctx.lineWidth = Math.max(1, z * 0.8);
      for (let s = 1; s <= 4; s++) {
        ctx.strokeStyle = s % 2 ? 'rgba(150,122,94,0.28)' : 'rgba(42,33,27,0.35)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + ry * 0.16 * s, rx * (1 - s * 0.035), ry, 0, Math.PI * 1.06, Math.PI * 1.94);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(42,33,27,0.45)';
      ctx.lineWidth = Math.max(0.8, z * 0.5);
      ctx.beginPath();
      for (let c = 0; c < 6; c++) {
        const a = Math.PI * (1.15 + c * 0.14) + Math.sin(seed + c) * 0.05;
        const x0 = cx + Math.cos(a) * rx * 0.98;
        const y0 = cy + Math.sin(a) * ry * 0.98;
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(x0 + rx * 0.04, y0 + ry * 0.25, x0 - rx * 0.02, y0 + ry * (0.35 + (c % 3) * 0.08));
      }
      ctx.stroke();
      const deep = ctx.createRadialGradient(cx, cy + ry * 0.5, ry * 0.1, cx, cy + ry * 0.5, rx * 0.85);
      deep.addColorStop(0, 'rgba(12,9,8,1)');
      deep.addColorStop(0.7, 'rgba(15,12,10,0.95)');
      deep.addColorStop(1, 'rgba(15,12,10,0)');
      ctx.fillStyle = deep;
      ctx.beginPath();
      ctx.ellipse(cx, cy + ry * 0.5, rx * 0.86, ry * 0.68, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      if (you) {
        ctx.fillStyle = '#E2B65A';
        irregular(ctx, cx, cy, rx * 1.34, ry * 1.36, seed + 1, 0.07);
        ctx.fill();
      }
      drawHoleRim(ctx, skin, cx, cy, rx, ry, seed, z);
      drawHoleWall(ctx, skin, cx, cy, rx, ry, seed, z);
    }

    // falling objects: tipped around the rim edge, accelerating downward under gravity
    const falls = this._fallBuf;
    falls.length = 0;
    const list = world.falling;
    for (let i = 0; i < list.length; i++) if (list[i].wobbleHole === h) falls.push(list[i]);
    if (falls.length) {
      falls.sort((a, b) => b.fallZ - a.fallZ);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, cy);
      ctx.ellipse(cx, cy, rx * 0.99, ry * 0.99, 0, 0, Math.PI * 2);
      ctx.clip();
      for (let i = 0; i < falls.length; i++) if (falls[i].fallZ >= 12) this._drawFalling(ctx, falls[i], h, z, ox, oy);
      ctx.restore();
      for (let i = 0; i < falls.length; i++) if (falls[i].fallZ < 12) this._drawFalling(ctx, falls[i], h, z, ox, oy);
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      // near lip redrawn over whatever is dropping past it
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, cy, W, ry * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.06, ry * 1.07, 0, 0, Math.PI * 2);
      ctx.ellipse(cx, cy, rx * 0.98, ry * 0.97, 0, 0, Math.PI * 2);
      ctx.fillStyle = lip;
      ctx.fill('evenodd');
      ctx.restore();
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(you ? 1.8 : 1.2, z * (you ? 1.25 : 0.95));
    irregular(ctx, cx, cy, rx, ry, seed + 4, 0.04);
    ctx.stroke();
    if (h.team === 0 || h.team === 1) {
      ctx.strokeStyle = h.team === 0 ? '#D14B3A' : '#3A74C4';
      ctx.lineWidth = Math.max(2.6, z * 2.1);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.045, ry * 1.055, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (you) {
      ctx.strokeStyle = 'rgba(201,149,42,0.85)';
      ctx.lineWidth = Math.max(1.4, z * 1.1);
      irregular(ctx, cx, cy, rx * 1.01, ry * 1.01, seed + 4, 0.04);
      ctx.stroke();
    }
    ctx.strokeStyle = you ? 'rgba(212,176,106,0.75)' : 'rgba(168,139,108,0.6)';
    ctx.lineWidth = Math.max(1, z * 0.8);
    ctx.beginPath();
    ctx.ellipse(cx, cy + 0.6 * z, rx * 1.02, ry * 1.03, 0, 0.15, Math.PI - 0.15);
    ctx.stroke();
  }

  _drawFalling(ctx, o, h, z, ox, oy) {
    const s = this.sprites.get(o);
    const d = o.fallDepth;
    const straight = o.dropMode === 'straight';
    // Physical rim-pivot tip + gravity drop + slow receding scale into pit darkness.
    // Straight drops skip the pivot lean and shrink faster for a quick gulp.
    const dropPx = o.fallZ * z;
    const pivotBlend = straight ? 0 : Math.max(0, 1 - o.fallZ / Math.max(28, o.height * 0.7));
    const px = o.pivotOffX * pivotBlend;
    const py = o.pivotOffY * pivotBlend;
    const bx = (o.x + px) * z + ox;
    const by = (o.y + py) * T * z + oy + dropPx;

    // Tip drops stay readable longer; straight drops shrink quickly into the pit.
    const sc = straight
      ? 1 / (1 + o.fallZ / Math.max(48, h.radius * 0.85))
      : 1 / (1 + o.fallZ / Math.max(140, h.radius * 2.4));
    const cos = Math.cos(o.angle) * sc;
    const sin = Math.sin(o.angle) * sc;
    ctx.setTransform(cos, sin, -sin, cos, bx, by);
    const ks = z / s.scale;
    const offX = -px * z;
    const offY = -py * T * z;
    ctx.drawImage(s.canvas, offX - s.ax * ks, offY - s.ay * ks, s.cw * ks, s.ch * ks);
    const dark = Math.min(1, d * 0.95);
    if (dark > 0.03) {
      const ds = this.sprites.dark(o);
      const kd = z / ds.scale;
      ctx.globalAlpha = dark;
      ctx.drawImage(ds.canvas, offX - ds.ax * kd, offY - ds.ay * kd, ds.cw * kd, ds.ch * kd);
      ctx.globalAlpha = 1;
    }
  }

  /** Solid mustard ring + YOU flag so the player's hole is the clear hero. */
  _drawPlayerOutline(ctx, h, z, ox, oy) {
    if (!h || !h.alive || !h.isPlayer) return;
    const dpr = this.dpr;
    const sq = 1 - h.squash;
    const cx = h.x * z + ox;
    const cy = h.y * T * z + oy;
    const rx = h.radius * z * (1 + sq * 0.6) * 1.08;
    const ry = h.radius * T * z * (1 - sq * 0.6) * 1.09;
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4.2 * dpr;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.mustard;
    ctx.lineWidth = 2.4 * dpr;
    ctx.setLineDash([7 * dpr, 5 * dpr]);
    ctx.lineDashOffset = -this._dashT;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Crisp terracotta recoil arc when bumping an unswallowable building.
    if (h._bumpT > 0) {
      const a = Math.min(1, h._bumpT / 0.22);
      ctx.strokeStyle = `rgba(209, 76, 54, ${(0.85 * a).toFixed(2)})`;
      ctx.lineWidth = 4.5 * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.12, ry * 1.12, 0, h._bumpAng - 0.85, h._bumpAng + 0.85);
      ctx.stroke();
    }

    // Small YOU marker parked on the near-right rim so it never hides under the name chip.
    const tag = this._youTag || (this._youTag = makeYouTag(dpr));
    const tw = tag.width;
    const th = tag.height;
    ctx.drawImage(
      tag,
      Math.round(cx + rx * 0.55 - tw * 0.2),
      Math.round(cy + ry * 0.15 - th * 0.35),
    );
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
      } else if (p.kind === 'crumb') {
        const size = p.size * z * (1 + t * 0.35);
        ctx.globalAlpha = (1 - t) * 0.9;
        const crumbSet = puffSprites('crumbs');
        ctx.drawImage(crumbSet[p.tone % crumbSet.length], sx - size, sy - size, size * 2, size * 2);
      } else {
        const fill = p.kind === 'warn' ? '#E56B55' : PALETTE.scorePop;
        const c = this._popCanvas(p.text, fill);
        ctx.globalAlpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const sc = (t < 0.15 ? 0.7 + t * 2 : 1) * (dpr / 2);
        ctx.drawImage(c, sx - (c.width * sc) / 2, sy - (c.height * sc) / 2, c.width * sc, c.height * sc);
      }
    }
    ctx.globalAlpha = 1;
  }

  _popCanvas(text, fill = PALETTE.scorePop) {
    const key = `${text}|${fill}`;
    let c = this._pops.get(key);
    if (c) return c;
    if (this._pops.size > 200) this._pops.clear();
    c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = '700 44px Fredoka, "Shantell Sans", sans-serif';
    g.font = font;
    const w = Math.ceil(g.measureText(text).width) + 20;
    c.width = w;
    c.height = 60;
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 8;
    g.strokeStyle = INK;
    g.strokeText(text, w / 2, 30);
    g.fillStyle = fill;
    g.fillText(text, w / 2, 30);
    this._pops.set(key, c);
    return c;
  }

  /** Camera view rect in world units (plus margin) so refill never pops props in on screen. */
  _setFocus(world, cam) {
    const f = world.focus || (world.focus = { x0: 0, y0: 0, x1: 0, y1: 0 });
    const hw = cam.viewW / 2 / cam.vz + 120;
    const hh = cam.viewH / 2 / (cam.vz * T) + 120;
    f.x0 = cam.x - hw;
    f.x1 = cam.x + hw;
    f.y0 = cam.y - hh;
    f.y1 = cam.y + hh;
  }

  /**
   * Power-up pickups: distinct colored silhouettes that stay readable when zoomed out
   * (screen size floors as z drops).
   */
  _drawPickups(ctx, world, z, ox, oy) {
    const list = world.pickups;
    if (!list.length) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const bob = world.reducedMotion ? 0 : 1;
    // Soft floor so late-round zoom doesn't shrink tokens into dots.
    const r = Math.max(30, 48 * Math.pow(Math.max(z, 0.35), 0.42));
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const sx = p.x * z + ox;
      const sy = p.y * T * z + oy;
      if (sx < -r * 2 || sx > W + r * 2 || sy < -r * 2 || sy > H + r * 2) continue;
      const lift = Math.sin(world.time * 2.4 + p.ph) * 3.5 * Math.max(z, 0.5) * bob;
      ctx.fillStyle = 'rgba(42,36,31,0.28)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, r * 1.05, r * T * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();
      const cy = sy - Math.max(8, 10 * z) + lift;
      this._drawPickupBody(ctx, p.type, sx, cy, r, p.id);
    }
  }

  _drawPickupBody(ctx, type, x, y, r, id) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const lw = Math.max(2, r * 0.08);
    ctx.lineWidth = lw;
    ctx.strokeStyle = INK;
    if (type === 'magnet') {
      // Wide Rim token: expanding beveled ring (no suction!).
      ctx.strokeStyle = PALETTE.brick;
      ctx.lineWidth = lw * 1.25;
      ctx.setLineDash([r * 0.28, r * 0.18]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = PALETTE.cream;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = PALETTE.brick;
      ctx.lineWidth = lw * 1.1;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.46, Math.sin(a) * r * 0.46);
        ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
        ctx.stroke();
      }
    } else if (type === 'speed') {
      // Lightning bolt — sky blue.
      ctx.fillStyle = PALETTE.window;
      ctx.beginPath();
      ctx.moveTo(r * 0.1, -r * 0.78);
      ctx.lineTo(-r * 0.35, r * 0.05);
      ctx.lineTo(-r * 0.05, r * 0.05);
      ctx.lineTo(-r * 0.2, r * 0.78);
      ctx.lineTo(r * 0.42, -r * 0.08);
      ctx.lineTo(r * 0.08, -r * 0.08);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (type === 'grow') {
      // Up arrow — moss.
      ctx.fillStyle = PALETTE.moss;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.78);
      ctx.lineTo(r * 0.72, r * 0.05);
      ctx.lineTo(r * 0.28, r * 0.05);
      ctx.lineTo(r * 0.28, r * 0.72);
      ctx.lineTo(-r * 0.28, r * 0.72);
      ctx.lineTo(-r * 0.28, r * 0.05);
      ctx.lineTo(-r * 0.72, r * 0.05);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (type === 'shield') {
      // Shield — slate.
      ctx.fillStyle = PALETTE.windowDark;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.78);
      ctx.quadraticCurveTo(r * 0.72, -r * 0.55, r * 0.62, r * 0.08);
      ctx.quadraticCurveTo(r * 0.42, r * 0.55, 0, r * 0.78);
      ctx.quadraticCurveTo(-r * 0.42, r * 0.55, -r * 0.62, r * 0.08);
      ctx.quadraticCurveTo(-r * 0.72, -r * 0.55, 0, -r * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = PALETTE.window;
      ctx.lineWidth = Math.max(1.5, lw * 0.7);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.45);
      ctx.lineTo(0, r * 0.4);
      ctx.moveTo(-r * 0.28, -r * 0.05);
      ctx.lineTo(r * 0.28, -r * 0.05);
      ctx.stroke();
    } else {
      // Gold coin — mustard disc (slightly irregular).
      ctx.fillStyle = PALETTE.mustard;
      irregular(ctx, 0, 0, r * 0.92, r * 0.88, id * 2.7, 0.06);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.strokeStyle = '#F4D98A';
      ctx.lineWidth = Math.max(1.4, lw * 0.65);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Shield: dashed sky ring. Wide Rim: glowing terracotta effective tip-zone ring. */
  _drawPowerAuras(ctx, world, z, ox, oy) {
    const now = world.time;
    const dpr = this.dpr;
    for (let i = 0; i < world.holes.length; i++) {
      const h = world.holes[i];
      if (!h.alive) continue;
      const cx = h.x * z + ox;
      const cy = h.y * T * z + oy;
      if (h._magnetUntil > now) {
        const eff = world.effectiveRim(h) * z;
        ctx.save();
        ctx.strokeStyle = 'rgba(184,107,82,0.82)';
        ctx.fillStyle = 'rgba(184,107,82,0.12)';
        ctx.lineWidth = 2.2 * dpr;
        ctx.setLineDash([5 * dpr, 4 * dpr]);
        ctx.lineDashOffset = -this._dashT * 0.6;
        ctx.beginPath();
        ctx.ellipse(cx, cy, eff, eff * T, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      if (h._shieldUntil > now) {
        const rx = h.radius * z * 1.2;
        const ry = h.radius * T * z * 1.2;
        ctx.save();
        ctx.strokeStyle = 'rgba(90,132,144,0.9)';
        ctx.lineWidth = 2.2 * dpr;
        ctx.setLineDash([5 * dpr, 6 * dpr]);
        ctx.lineDashOffset = this._dashT;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /** Faint edge arrows toward nearest unique landmarks when off-screen. */
  _drawLandmarkHints(ctx, world, z, ox, oy) {
    if (this._titleMode || !world.player) return;
    const p = world.player;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = this.dpr;
    // Fade once the player is inside / next to any downtown block; collapse downtown into one centroid.
    let downtownAlpha = 1;
    let nearDowntown = false;
    let dtX = 0;
    let dtY = 0;
    let dtN = 0;
    const marks = [];
    const seen = new Set();
    for (const b of world.blocks) {
      if (b.type === 'downtown') {
        const mx = (b.x0 + b.x1) / 2;
        const my = (b.y0 + b.y1) / 2;
        dtX += mx;
        dtY += my;
        dtN++;
        const inside =
          p.x > b.x0 - 40 && p.x < b.x1 + 40 && p.y > b.y0 - 40 && p.y < b.y1 + 40;
        if (inside) {
          nearDowntown = true;
          downtownAlpha = 0;
        } else {
          const d = Math.hypot(p.x - mx, p.y - my);
          if (d < 420) {
            nearDowntown = true;
            downtownAlpha = Math.min(downtownAlpha, clamp((d - 180) / 240, 0, 1));
          }
        }
        continue;
      }
      if (b.type !== 'stadium' && b.type !== 'yard' && b.type !== 'utility') continue;
      const label =
        b.type === 'stadium' ? 'Stadium' : b.type === 'yard' ? 'Rail yard' : 'Water tower';
      if (seen.has(label)) continue;
      seen.add(label);
      const mx = (b.x0 + b.x1) / 2;
      const my = (b.y0 + b.y1) / 2;
      marks.push({ x: mx, y: my, label, priority: 1, d2: dist2(p.x, p.y, mx, my) });
    }
    if (world.densityHint && world.densityHint.sparse && !nearDowntown) {
      marks.push({
        x: world.densityHint.x,
        y: world.densityHint.y,
        label: world.densityHint.label || 'Town',
        priority: 0, // Sparse rim guidance takes priority over Downtown when both overlap.
        d2: dist2(p.x, p.y, world.densityHint.x, world.densityHint.y),
      });
    }
    if (dtN > 0) {
      const mx = dtX / dtN;
      const my = dtY / dtN;
      marks.push({ x: mx, y: my, label: 'Downtown', priority: 1, d2: dist2(p.x, p.y, mx, my) });
    }
    marks.sort((a, b) => a.priority - b.priority || a.d2 - b.d2);

    const pad = 28 * dpr;
    const cx = W / 2;
    const cy = H / 2;
    const placed = [];
    let shown = 0;
    for (const m of marks) {
      if (shown >= 3) break;
      if (m.label === 'Downtown' && downtownAlpha < 0.12) continue;
      const sx = m.x * z + ox;
      const sy = m.y * T * z + oy;
      const on = sx > pad && sx < W - pad && sy > pad && sy < H - pad;
      if (on) continue;
      let dx = sx - cx;
      let dy = sy - cy;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const tx = dx > 0 ? (W - pad - cx) / dx : dx < 0 ? (pad - cx) / dx : Infinity;
      const ty = dy > 0 ? (H - pad - cy) / dy : dy < 0 ? (pad - cy) / dy : Infinity;
      const tHit = Math.min(tx, ty);
      const ax = cx + dx * tHit;
      const ay = cy + dy * tHit;
      // Keep arrows spaced so labels don't smear into one string.
      let crowded = false;
      for (const q of placed) {
        if (Math.hypot(ax - q.ax, ay - q.ay) < 72 * dpr) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
      placed.push({ ax, ay });
      shown++;
      const alpha = (m.label === 'Downtown' ? downtownAlpha : 1) * 0.72;
      if (alpha < 0.08) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(ax, ay);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.fillStyle = '#F2EBE0';
      ctx.strokeStyle = '#2A241F';
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.moveTo(10 * dpr, 0);
      ctx.lineTo(-8 * dpr, -7 * dpr);
      ctx.lineTo(-4 * dpr, 0);
      ctx.lineTo(-8 * dpr, 7 * dpr);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(-Math.atan2(dy, dx));
      ctx.font = `600 ${11 * dpr}px "Shantell Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const ly = dy > 0.35 ? -14 * dpr : 14 * dpr;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(242,235,224,0.9)';
      ctx.strokeText(m.label, 0, ly);
      ctx.fillStyle = '#2A241F';
      ctx.fillText(m.label, 0, ly);
      ctx.restore();
    }
  }

  _drawChips(ctx, world, z, ox, oy) {
    if (this._titleMode) return;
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

function makeYouTag(dpr) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const fs = 11 * dpr;
  const font = `700 ${fs}px Fredoka, "Shantell Sans", sans-serif`;
  g.font = font;
  const text = 'YOU';
  const tw = g.measureText(text).width;
  const padX = 7 * dpr;
  const padY = 4 * dpr;
  c.width = Math.ceil(tw + padX * 2) + 4;
  c.height = Math.ceil(fs + padY * 2) + 6 * dpr;
  const x = 2;
  const y = 2;
  const bw = c.width - 4;
  const bh = c.height - 4 - 4 * dpr;
  g.beginPath();
  g.moveTo(x + 5 * dpr, y);
  g.lineTo(x + bw - 5 * dpr, y);
  g.lineTo(x + bw, y + bh);
  g.lineTo(x + bw / 2, y + bh + 4 * dpr);
  g.lineTo(x, y + bh);
  g.closePath();
  g.fillStyle = PALETTE.mustard;
  g.fill();
  g.lineWidth = 1.6 * dpr;
  g.strokeStyle = INK;
  g.stroke();
  g.font = font;
  g.fillStyle = INK;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x + bw / 2, y + bh / 2 + 0.5 * dpr);
  return c;
}

/**
 * Storybook sunlit hill-town illustration cached to a single offscreen canvas
 * so Title, Shop, and Loading screens stay locked at 60 FPS.
 */
function buildBackdropCanvas(W, H, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.max(2, W);
  c.height = Math.max(2, H);
  const g = c.getContext('2d', { alpha: false });
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#E9DFC9');
  sky.addColorStop(0.42, '#DCE3C6');
  sky.addColorStop(0.45, '#9FB57E');
  sky.addColorStop(1, '#7D9863');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  // Rolling distant meadow hills
  g.fillStyle = '#8FA871';
  g.beginPath();
  g.moveTo(0, H * 0.56);
  g.quadraticCurveTo(W * 0.25, H * 0.42, W * 0.55, H * 0.52);
  g.quadraticCurveTo(W * 0.82, H * 0.6, W, H * 0.48);
  g.lineTo(W, H);
  g.lineTo(0, H);
  g.closePath();
  g.fill();

  // Gentle curving storybook river across lower meadow
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-40 * dpr, H * 0.78);
  g.bezierCurveTo(W * 0.3, H * 0.66, W * 0.62, H * 0.88, W + 40 * dpr, H * 0.72);
  g.strokeStyle = '#CFC3AE';
  g.lineWidth = 44 * dpr;
  g.stroke();
  g.strokeStyle = '#4F879B';
  g.lineWidth = 34 * dpr;
  g.stroke();
  g.strokeStyle = 'rgba(154,202,212,0.7)';
  g.lineWidth = 16 * dpr;
  g.stroke();
  g.restore();

  // Little sunlit town cottages along the ridge
  const rng = mulberry32(4042);
  const roofs = ['#C96B4F', '#D99E46', '#6F8B9C', '#B8725A', '#7E9970'];
  const walls = ['#F3E8D3', '#E8DAC2', '#EFE2CC', '#F6EFE1'];
  const count = Math.max(8, Math.min(18, Math.round(W / (90 * dpr))));
  for (let i = 0; i < count; i++) {
    const bx = ((i + 0.5) / count) * W + (rng() - 0.5) * 26 * dpr;
    const by = H * (0.47 + Math.sin((i / count) * Math.PI) * 0.04) + (rng() - 0.5) * 14 * dpr;
    const bw = (28 + rng() * 24) * dpr;
    const bh = (22 + rng() * 26) * dpr;
    g.fillStyle = walls[(rng() * walls.length) | 0];
    g.strokeStyle = INK;
    g.lineWidth = 1.6 * dpr;
    g.fillRect(bx - bw / 2, by - bh, bw, bh);
    g.strokeRect(bx - bw / 2, by - bh, bw, bh);
    g.fillStyle = roofs[(rng() * roofs.length) | 0];
    g.beginPath();
    g.moveTo(bx - bw * 0.58, by - bh);
    g.lineTo(bx, by - bh - bw * 0.42);
    g.lineTo(bx + bw * 0.58, by - bh);
    g.closePath();
    g.fill();
    g.stroke();
  }

  // Soft warm paper vignette so title & shop cards pop cleanly
  const vig = g.createRadialGradient(W * 0.5, H * 0.48, Math.min(W, H) * 0.18, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
  vig.addColorStop(0, 'rgba(255, 250, 238, 0.14)');
  vig.addColorStop(1, 'rgba(42, 36, 31, 0.24)');
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);
  return c;
}
