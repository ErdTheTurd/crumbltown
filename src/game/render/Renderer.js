import { PALETTE, WORLD } from '../palette.js';
import { Atlas } from './Atlas.js';
import { lerp, mulberry32, preferReducedMotion } from '../util.js';

export class Camera {
  constructor() {
    this.x = WORLD.width / 2;
    this.y = WORLD.height / 2;
    this.zoom = 1;
    this.targetZoom = 1;
    this.reduced = preferReducedMotion();
    this.viewW = 800;
    this.viewH = 600;
  }

  resize(w, h) {
    this.viewW = w;
    this.viewH = h;
  }

  follow(hole, dt) {
    if (!hole) return;
    const smooth = this.reduced ? 8 : 4.5;
    this.x = lerp(this.x, hole.x, Math.min(1, smooth * dt));
    this.y = lerp(this.y, hole.y, Math.min(1, smooth * dt));
    // zoom out as hole grows — stay readable late-game
    const z = clampZoom(1.12 - (hole.radius - 22) * 0.003);
    this.targetZoom = z;
    const zSmooth = this.reduced ? 3 : 1.8;
    this.zoom = lerp(this.zoom, this.targetZoom, Math.min(1, zSmooth * dt));
  }

  screenToWorld(sx, sy) {
    return {
      x: this.x + (sx - this.viewW / 2) / this.zoom,
      y: this.y + (sy - this.viewH / 2) / this.zoom,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.zoom + this.viewW / 2,
      y: (wy - this.y) * this.zoom + this.viewH / 2,
    };
  }
}

function clampZoom(z) {
  return z < 0.42 ? 0.42 : z > 1.15 ? 1.15 : z;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.atlas = new Atlas();
    this.atlas.build();
    this.camera = new Camera();
    this.dpr = 1;
    this._ground = null;
    this._buildGround();
    this.fps = 0;
    this._fpsAcc = 0;
    this._fpsFrames = 0;
  }

  _buildGround() {
    // Cached city ground texture tile
    const g = document.createElement('canvas');
    g.width = 512;
    g.height = 512;
    const c = g.getContext('2d');
    const rng = mulberry32(42);
    c.fillStyle = PALETTE.grass;
    c.fillRect(0, 0, 512, 512);
    // grass flecks
    for (let i = 0; i < 400; i++) {
      c.fillStyle = rng() > 0.5 ? PALETTE.grassDark : '#7AAB7E';
      c.fillRect(rng() * 512, rng() * 512, 2 + rng() * 3, 1 + rng());
    }
    // paper grain
    c.globalAlpha = 0.06;
    for (let i = 0; i < 800; i++) {
      c.fillStyle = '#2A241F';
      c.fillRect(rng() * 512, rng() * 512, 1, 1);
    }
    c.globalAlpha = 1;
    this._ground = g;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.resize(w, h);
  }

  draw(world, dt, input) {
    const ctx = this.ctx;
    const cam = this.camera;
    const w = cam.viewW;
    const h = cam.viewH;

    this._fpsAcc += dt;
    this._fpsFrames++;
    if (this._fpsAcc >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsAcc);
      this._fpsAcc = 0;
      this._fpsFrames = 0;
    }

    if (world.player) cam.follow(world.player, dt);

    // sky wash
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, PALETTE.skyTop);
    grad.addColorStop(1, PALETTE.skyBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    this._drawTerrain(ctx, world, cam);
    this._drawBlocks(ctx, world);
    this._drawObjects(ctx, world, cam);
    this._drawHoles(ctx, world);
    this._drawParticles(ctx, world);

    ctx.restore();

    if (input) input.drawStick(ctx);
  }

  _drawTerrain(ctx, world, cam) {
    // Visible world AABB in world space
    const hw = cam.viewW / cam.zoom / 2 + 64;
    const hh = cam.viewH / cam.zoom / 2 + 64;
    const x0 = cam.x - hw;
    const y0 = cam.y - hh;
    const x1 = cam.x + hw;
    const y1 = cam.y + hh;

    const tile = 512;
    const sx = Math.floor(x0 / tile) * tile;
    const sy = Math.floor(y0 / tile) * tile;
    for (let y = sy; y < y1; y += tile) {
      for (let x = sx; x < x1; x += tile) {
        ctx.drawImage(this._ground, x, y);
      }
    }

    // Full road bed first (streets between parcels)
    ctx.fillStyle = PALETTE.road;
    ctx.fillRect(60, 60, world.width - 120, world.height - 120);

    // Crosswalk ticks on main axes
    ctx.fillStyle = PALETTE.roadLine;
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(world.width / 2 - 40 + i * 8, world.height / 2 - 52, 4, 18);
      ctx.fillRect(world.width / 2 - 52, world.height / 2 - 40 + i * 8, 18, 4);
    }
  }

  _drawBlocks(ctx, world) {
    for (let i = 0; i < world.blocks.length; i++) {
      const b = world.blocks[i];
      const rng = mulberry32(b.seed);
      // sidewalk ring
      ctx.fillStyle = PALETTE.sidewalk;
      roundish(ctx, b.x - 14, b.y - 14, b.w + 28, b.h + 28, 14, rng);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42,36,31,0.2)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (b.park) {
        ctx.fillStyle = '#5F8F68';
        roundish(ctx, b.x, b.y, b.w, b.h, 18, rng);
        ctx.fill();
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#C9BDAA';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(b.x + 20, b.y + b.h / 2);
        ctx.quadraticCurveTo(b.x + b.w / 2, b.y + 30, b.x + b.w - 20, b.y + b.h / 2);
        ctx.stroke();
        // tiny pond
        ctx.fillStyle = '#7EA8B4';
        ctx.beginPath();
        ctx.ellipse(b.x + b.w * 0.55, b.y + b.h * 0.55, 22, 14, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        const fill = b.seed % 3 === 0 ? '#D8CCB6' : b.seed % 3 === 1 ? '#CFC3AD' : '#D2C8B4';
        ctx.fillStyle = fill;
        roundish(ctx, b.x, b.y, b.w, b.h, 12, rng);
        ctx.fill();
        ctx.strokeStyle = 'rgba(42,36,31,0.28)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // courtyard hatch
        ctx.save();
        ctx.strokeStyle = 'rgba(42,36,31,0.06)';
        ctx.lineWidth = 1;
        for (let hx = b.x + 8; hx < b.x + b.w - 8; hx += 14) {
          ctx.beginPath();
          ctx.moveTo(hx, b.y + 6);
          ctx.lineTo(hx + 8, b.y + b.h - 6);
          ctx.stroke();
        }
        ctx.restore();
        // planter boxes / lamp posts — static décor, not gameplay props
        const decor = 2 + (b.seed % 3);
        for (let d = 0; d < decor; d++) {
          const dx = b.x + 18 + ((b.seed + d * 97) % Math.max(1, (b.w - 36) | 0));
          const dy = b.y + 16 + ((b.seed + d * 53) % Math.max(1, (b.h - 32) | 0));
          if (d % 2 === 0) {
            ctx.fillStyle = '#5A7A4A';
            ctx.fillRect(dx - 6, dy - 4, 12, 8);
            ctx.strokeStyle = PALETTE.ink;
            ctx.lineWidth = 1.2;
            ctx.strokeRect(dx - 6, dy - 4, 12, 8);
            ctx.fillStyle = '#6B8F5A';
            ctx.beginPath();
            ctx.arc(dx - 2, dy - 6, 3, 0, Math.PI * 2);
            ctx.arc(dx + 3, dy - 7, 2.5, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.strokeStyle = PALETTE.ink;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(dx, dy + 10);
            ctx.lineTo(dx, dy - 8);
            ctx.stroke();
            ctx.fillStyle = PALETTE.awningGold;
            ctx.beginPath();
            ctx.arc(dx, dy - 10, 3.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    }

    // dashed road centerlines across main avenues
    ctx.save();
    ctx.strokeStyle = PALETTE.roadLine;
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 14]);
    ctx.beginPath();
    ctx.moveTo(100, world.height / 2);
    ctx.lineTo(world.width - 100, world.height / 2);
    ctx.moveTo(world.width / 2, 100);
    ctx.lineTo(world.width / 2, world.height - 100);
    ctx.stroke();
    ctx.restore();
  }

  _drawObjects(ctx, world, cam) {
    const atlas = this.atlas;
    const hw = cam.viewW / cam.zoom / 2 + 120;
    const hh = cam.viewH / cam.zoom / 2 + 120;
    const objs = world.objects;

    // painter's algorithm-ish: y sort only visible — use insertion into temp? avoid alloc: draw in array order but accept slight overlap errors for perf, OR sort indices.
    // For charm, sort visible subset into reusable buffer.
    const buf = this._vis || (this._vis = []);
    buf.length = 0;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o.alive || o.state === 'gone') continue;
      if (Math.abs(o.x - cam.x) > hw || Math.abs(o.y - cam.y) > hh) continue;
      buf.push(o);
    }
    buf.sort((a, b) => a.y - b.y);

    for (let i = 0; i < buf.length; i++) {
      const o = buf[i];
      const key = spriteKey(o);
      const scale = (o.state === 'falling' ? o.fallScale : 1) * (o.radius / baseRadius(o.kind));
      const dw = spriteSize(o.kind).w * scale;
      const dh = spriteSize(o.kind).h * scale;

      // soft contact shadow
      ctx.globalAlpha = 0.18 * (o.state === 'falling' ? o.fallScale : 1);
      ctx.fillStyle = '#2A241F';
      ctx.beginPath();
      ctx.ellipse(o.x, o.y + dh * 0.35, dw * 0.35, dh * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      if (o.state === 'wobbling') {
        ctx.save();
        ctx.strokeStyle = PALETTE.wobble;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.radius + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      atlas.draw(ctx, key, o.x, o.y - dh * 0.15, dw, dh, o.angle);

      if (o.sign && o.radius > 40 && cam.zoom > 0.45) {
        ctx.fillStyle = PALETTE.ink;
        ctx.font = `${Math.max(9, 11 * scale)}px "Shantell Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(o.sign, o.x, o.y - dh * 0.55);
      }
    }
  }

  _drawHoles(ctx, world) {
    const holes = world.holes;
    // draw smaller first so big holes feel dominant
    const order = this._holeOrder || (this._holeOrder = []);
    order.length = 0;
    for (let i = 0; i < holes.length; i++) if (holes[i].alive) order.push(holes[i]);
    order.sort((a, b) => a.radius - b.radius);

    for (let i = 0; i < order.length; i++) {
      const h = order[i];
      // Keep nearly circular — squash is a subtle pulse, not an oval morph
      const pulse = 1 + (1 - h.squash) * 0.06;
      const rx = h.radius * pulse;
      const ry = h.radius * (2 - pulse);

      // crumbly outer dirt apron
      ctx.fillStyle = '#6B5340';
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.16, ry * 1.16, h.id, 0.07);
      ctx.fill();

      // rim lip
      ctx.fillStyle = PALETTE.holeRim;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.06, ry * 1.06, h.id + 1, 0.05);
      ctx.fill();

      // void with depth rings
      const g = ctx.createRadialGradient(h.x - rx * 0.1, h.y - ry * 0.15, ry * 0.05, h.x, h.y, rx);
      g.addColorStop(0, '#2E2420');
      g.addColorStop(0.45, PALETTE.holeInner);
      g.addColorStop(1, PALETTE.holeVoid);
      ctx.fillStyle = g;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.9, ry * 0.9, h.id + 2, 0.035);
      ctx.fill();

      ctx.strokeStyle = 'rgba(139,107,74,0.35)';
      ctx.lineWidth = Math.max(1.2, rx * 0.04);
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.62, ry * 0.62, h.id + 3, 0.03);
      ctx.stroke();

      // ink outline + crumb highlights
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.16, ry * 1.16, h.id, 0.07);
      ctx.stroke();

      ctx.fillStyle = PALETTE.holeRimLight;
      for (let c = 0; c < 5; c++) {
        const a = h.id * 1.7 + c * 1.3;
        ctx.beginPath();
        ctx.arc(
          h.x + Math.cos(a) * rx * 1.05,
          h.y + Math.sin(a) * ry * 1.05,
          2 + (c % 3),
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      // name tag — paper chip, always readable
      const label = h.name;
      if (label) {
        ctx.font = `600 ${Math.max(11, Math.min(15, 12 + h.radius * 0.04))}px "Shantell Sans", sans-serif`;
        const tw = ctx.measureText(label).width;
        const lx = h.x - tw / 2 - 7;
        const ly = h.y - ry - 20;
        ctx.fillStyle = '#F2EBE0';
        ctx.strokeStyle = h.isPlayer ? PALETTE.mustard : PALETTE.ink;
        ctx.lineWidth = h.isPlayer ? 2.6 : 1.8;
        roundRectPath(ctx, lx, ly - 12, tw + 14, 18, 7);
        ctx.fill();
        ctx.stroke();
        if (h.isPlayer) {
          ctx.fillStyle = PALETTE.mustard;
          ctx.beginPath();
          ctx.arc(lx + 6, ly - 3, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = PALETTE.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, h.x, ly - 3);
      }
    }
  }

  _drawParticles(ctx, world) {
    const items = world.particles.items;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.alive) continue;
      const t = p.life / p.maxLife;
      if (p.kind === 'score') {
        ctx.globalAlpha = 1 - t;
        ctx.font = `700 18px Fredoka, sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = PALETTE.ink;
        ctx.strokeText(p.text || '', p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text || '', p.x, p.y);
        ctx.globalAlpha = 1;
      } else {
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 - t * 0.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }
}

function irregularEllipse(ctx, cx, cy, rx, ry, seed, wobble) {
  const segs = 22;
  for (let s = 0; s <= segs; s++) {
    const t = (s / segs) * Math.PI * 2;
    const wob =
      1 +
      Math.sin(t * 3 + seed) * wobble +
      Math.cos(t * 5 + seed * 1.3) * wobble * 0.5;
    const px = cx + Math.cos(t) * rx * wob;
    const py = cy + Math.sin(t) * ry * wob;
    if (s === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function roundish(ctx, x, y, w, h, r, rng) {
  ctx.beginPath();
  ctx.moveTo(x + r, y + (rng() - 0.5) * 2);
  ctx.lineTo(x + w - r, y + (rng() - 0.5) * 2);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w + (rng() - 0.5) * 2, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h + (rng() - 0.5) * 2);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x + (rng() - 0.5) * 2, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function baseRadius(kind) {
  const map = {
    crumb: 6,
    cone: 10,
    hydrant: 12,
    person: 11,
    bike: 16,
    bench: 18,
    kiosk: 26,
    tree: 28,
    car: 34,
    van: 42,
    house: 58,
    shop: 72,
    building: 95,
  };
  return map[kind] || 12;
}

function spriteSize(kind) {
  const map = {
    crumb: { w: 14, h: 12 },
    cone: { w: 28, h: 34 },
    hydrant: { w: 26, h: 34 },
    person: { w: 22, h: 32 },
    bike: { w: 40, h: 26 },
    bench: { w: 44, h: 22 },
    kiosk: { w: 48, h: 48 },
    tree: { w: 52, h: 62 },
    car: { w: 64, h: 34 },
    van: { w: 72, h: 38 },
    house: { w: 78, h: 72 },
    shop: { w: 90, h: 80 },
    building: { w: 100, h: 118 },
  };
  return map[kind] || { w: 32, h: 32 };
}

function spriteKey(o) {
  switch (o.kind) {
    case 'person':
      return `person${o.variant % 4}`;
    case 'tree':
      return `tree${o.variant % 3}`;
    case 'car':
      return `car${o.huePick % 4}`;
    case 'house':
      return `house${o.variant % 3}`;
    case 'shop':
      return `shop${o.variant % 2}`;
    default:
      return o.kind;
  }
}
