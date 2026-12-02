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
    // Stay close early so hand-inked detail reads; still clamp hole screen size.
    let z = 1.55 - (hole.radius - 22) * 0.004;
    const viewMin = Math.min(this.viewW, this.viewH);
    const maxHolePx = viewMin * 0.4;
    const cap = maxHolePx / Math.max(hole.radius * 2.2, 1);
    z = Math.min(z, cap);
    this.targetZoom = clampZoom(z);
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
  return z < 0.36 ? 0.36 : z > 1.65 ? 1.65 : z;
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
    const g = document.createElement('canvas');
    g.width = 512;
    g.height = 512;
    const c = g.getContext('2d');
    const rng = mulberry32(42);
    // Soft mottled lawn — not flat fill
    const grad = c.createLinearGradient(0, 0, 512, 512);
    grad.addColorStop(0, '#6E9A72');
    grad.addColorStop(0.5, '#7AAB7E');
    grad.addColorStop(1, '#628F6A');
    c.fillStyle = grad;
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = rng() > 0.5 ? 'rgba(85,122,90,0.35)' : 'rgba(140,180,130,0.3)';
      c.beginPath();
      c.ellipse(rng() * 512, rng() * 512, 2 + rng() * 6, 1 + rng() * 3, rng(), 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 0.07;
    for (let i = 0; i < 1000; i++) {
      c.fillStyle = rng() > 0.5 ? '#2A241F' : '#F2EBE0';
      c.fillRect(rng() * 512, rng() * 512, 1, 1);
    }
    c.globalAlpha = 1;
    this._ground = g;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Cap backing-store pixels — Retina 1440×900 at DPR 2 is 2880×1800 and
    // was ~30fps in software; prefer sharpness under ~2.2M CSS*dpr².
    const raw = window.devicePixelRatio || 1;
    let dpr = Math.min(raw, 2);
    const budget = 2.2e6;
    if (w * h * dpr * dpr > budget) {
      dpr = Math.max(1, Math.sqrt(budget / (w * h)));
    }
    this.dpr = dpr;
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

    // Paper tooth + soft vignette — sells illustrated print, not flat UI chrome
    ctx.save();
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = '#2A241F';
    const grain = this._grain || (this._grain = makeGrain());
    ctx.drawImage(grain, 0, 0, w, h);
    ctx.globalAlpha = 1;
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(42,36,31,0.16)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    if (input) input.drawStick(ctx);
  }

  _drawTerrain(ctx, world, cam) {
    const hw = cam.viewW / cam.zoom / 2 + 64;
    const hh = cam.viewH / cam.zoom / 2 + 64;
    const x0 = cam.x - hw;
    const y0 = cam.y - hh;
    const x1 = cam.x + hw;
    const y1 = cam.y + hh;

    // Beyond-town fields (not endless identical lawn)
    ctx.fillStyle = '#5A7A58';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = 'rgba(42,36,31,0.06)';
    for (let fx = Math.floor(x0 / 80) * 80; fx < x1; fx += 80) {
      ctx.fillRect(fx, y0, 2, y1 - y0);
    }

    // Town lawn only inside the map
    const tile = 512;
    const ix0 = Math.max(0, x0);
    const iy0 = Math.max(0, y0);
    const ix1 = Math.min(world.width, x1);
    const iy1 = Math.min(world.height, y1);
    const sx = Math.floor(ix0 / tile) * tile;
    const sy = Math.floor(iy0 / tile) * tile;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, world.width, world.height);
    ctx.clip();
    for (let y = sy; y < iy1; y += tile) {
      for (let x = sx; x < ix1; x += tile) {
        ctx.drawImage(this._ground, x, y);
      }
    }
    ctx.restore();

    // Town boundary — dirt track + fence so the edge reads finished
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 28;
    ctx.strokeRect(30, 30, world.width - 60, world.height - 60);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.strokeRect(18, 18, world.width - 36, world.height - 36);
    ctx.strokeStyle = PALETTE.wood;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.strokeRect(22, 22, world.width - 44, world.height - 44);
    ctx.setLineDash([]);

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
    const cam = this.camera;
    const hw = cam.viewW / cam.zoom / 2 + 80;
    const hh = cam.viewH / cam.zoom / 2 + 80;
    for (let i = 0; i < world.blocks.length; i++) {
      const b = world.blocks[i];
      if (b.x > cam.x + hw || b.x + b.w < cam.x - hw) continue;
      if (b.y > cam.y + hh || b.y + b.h < cam.y - hh) continue;
      drawLivedInBlock(ctx, b, this.atlas);
    }

    // Only draw avenue dashes when the axes are on-screen
    ctx.save();
    ctx.strokeStyle = PALETTE.roadLine;
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 14]);
    ctx.beginPath();
    if (Math.abs(cam.y - world.height / 2) < hh + 40) {
      ctx.moveTo(cam.x - hw, world.height / 2);
      ctx.lineTo(cam.x + hw, world.height / 2);
    }
    if (Math.abs(cam.x - world.width / 2) < hw + 40) {
      ctx.moveTo(world.width / 2, cam.y - hh);
      ctx.lineTo(world.width / 2, cam.y + hh);
    }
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

      // Facade / awning text matches the world name for this building
      if (o.signShort && cam.zoom > 0.38) {
        const label = o.signShort;
        let fontPx = Math.max(8, Math.min(14, dh * 0.14));
        if (o.kind === 'shop' || o.kind === 'kiosk') fontPx = Math.max(9, dh * 0.13);
        if (o.kind === 'van') fontPx = Math.max(8, dw * 0.12);
        ctx.save();
        ctx.translate(o.x, o.y - dh * 0.15);
        if (o.angle) ctx.rotate(o.angle);
        ctx.fillStyle = PALETTE.ink;
        ctx.font = `700 ${fontPx}px "Shantell Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let ty = 0;
        if (o.kind === 'shop') ty = dh * 0.08;
        else if (o.kind === 'kiosk') ty = dh * 0.12;
        else if (o.kind === 'van') ty = -dh * 0.05;
        else if (o.kind === 'building') ty = dh * 0.38;
        else if (o.kind === 'house') ty = -dh * 0.42;
        else ty = -dh * 0.4;
        ctx.fillText(label, 0, ty);
        ctx.restore();
      } else if (o.sign && o.kind === 'house' && cam.zoom > 0.5) {
        ctx.fillStyle = PALETTE.inkSoft;
        ctx.font = `${Math.max(8, 9 * scale)}px "Shantell Sans", sans-serif`;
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

      // Soft contact shadow under rim
      ctx.fillStyle = 'rgba(42,36,31,0.18)';
      ctx.beginPath();
      ctx.ellipse(h.x + 2, h.y + ry * 0.15, rx * 1.2, ry * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();

      // crumbly outer dirt apron
      ctx.fillStyle = '#6B5340';
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.18, ry * 1.18, h.id, 0.09);
      ctx.fill();

      // mid dirt lip
      ctx.fillStyle = PALETTE.holeRim;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.08, ry * 1.08, h.id + 1, 0.06);
      ctx.fill();

      // lighter cracked lip ring
      ctx.fillStyle = '#7A6250';
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.02, ry * 1.02, h.id + 4, 0.05);
      ctx.fill();

      // void with depth
      const g = ctx.createRadialGradient(h.x - rx * 0.12, h.y - ry * 0.18, ry * 0.05, h.x, h.y, rx);
      g.addColorStop(0, '#3A3028');
      g.addColorStop(0.35, PALETTE.holeInner);
      g.addColorStop(1, PALETTE.holeVoid);
      ctx.fillStyle = g;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.9, ry * 0.9, h.id + 2, 0.04);
      ctx.fill();

      ctx.strokeStyle = 'rgba(139,107,74,0.4)';
      ctx.lineWidth = Math.max(1.2, rx * 0.045);
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.58, ry * 0.58, h.id + 3, 0.03);
      ctx.stroke();

      // ink outline
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.18, ry * 1.18, h.id, 0.09);
      ctx.stroke();

      // pebbles + grass tufts on rim
      for (let c = 0; c < 7; c++) {
        const a = h.id * 1.7 + c * 0.95;
        const px = h.x + Math.cos(a) * rx * 1.08;
        const py = h.y + Math.sin(a) * ry * 1.08;
        ctx.fillStyle = c % 2 === 0 ? PALETTE.holeRimLight : '#8B7355';
        ctx.beginPath();
        ctx.ellipse(px, py, 2 + (c % 3), 1.5 + (c % 2), a, 0, Math.PI * 2);
        ctx.fill();
        if (c % 3 === 0) {
          ctx.strokeStyle = PALETTE.grassDark;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.quadraticCurveTo(px + 2, py - 5, px - 1, py - 8);
          ctx.stroke();
        }
      }

      // name tag — paper chip, always readable
      const label = h.name;
      if (label) {
        ctx.font = `600 ${Math.max(11, Math.min(15, 12 + h.radius * 0.04))}px "Shantell Sans", sans-serif`;
        const tw = ctx.measureText(label).width;
        const lx = h.x - tw / 2 - 7;
        const ly = h.y - ry - 20;
        ctx.fillStyle = '#F2EBE0';
        let stroke = PALETTE.ink;
        if (h.isPlayer) stroke = PALETTE.mustard;
        else if (h.botType === 'hunter') stroke = PALETTE.brick;
        else if (h.botType === 'cautious') stroke = PALETTE.awning;
        else if (h.botType === 'farmer') stroke = PALETTE.moss;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = h.isPlayer || h._hunt > 0.4 || h._fear > 0.5 ? 2.8 : 1.8;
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

function makeGrain() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const rng = mulberry32(99);
  for (let i = 0; i < 1800; i++) {
    g.fillStyle = rng() > 0.5 ? '#2A241F' : '#F2EBE0';
    g.fillRect(rng() * 256, rng() * 256, 1, 1);
  }
  return c;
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
    cone: { w: 34, h: 42 },
    hydrant: { w: 32, h: 42 },
    person: { w: 30, h: 44 },
    bike: { w: 50, h: 32 },
    bench: { w: 52, h: 26 },
    kiosk: { w: 58, h: 58 },
    tree: { w: 72, h: 86 },
    car: { w: 78, h: 42 },
    van: { w: 88, h: 46 },
    house: { w: 110, h: 100 },
    shop: { w: 128, h: 112 },
    building: { w: 140, h: 158 },
  };
  return map[kind] || { w: 32, h: 32 };
}

function spriteKey(o) {
  switch (o.kind) {
    case 'cone':
      return `cone${o.variant % 4}`;
    case 'hydrant':
      return `hydrant${o.variant % 3}`;
    case 'bench':
      return `bench${o.variant % 4}`;
    case 'bike':
      return `bike${o.variant % 4}`;
    case 'person':
      return `person${o.variant % 8}`;
    case 'tree':
      return `tree${o.variant % 6}`;
    case 'car':
      return `car${o.huePick % 8}`;
    case 'van':
      return `van${o.variant % 4}`;
    case 'kiosk':
      return `kiosk${o.variant % 5}`;
    case 'house':
      return `house${o.variant % 6}`;
    case 'shop':
      return `shop${o.variant % 6}`;
    case 'building':
      return `building${o.variant % 4}`;
    case 'crumb':
      return `crumb${o.variant % 4}`;
    default:
      return o.kind;
  }
}

/** Composed illustrated parcel — yards, fences, beds, paths, not empty hatch. */
function drawLivedInBlock(ctx, b, atlas) {
  const rng = mulberry32(b.seed);

  // Sidewalk ring with broken curb line
  ctx.fillStyle = '#C9BDAA';
  roundish(ctx, b.x - 16, b.y - 16, b.w + 32, b.h + 32, 16, rng);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 1.8;
  ctx.globalAlpha = 0.35;
  ctx.stroke();
  ctx.globalAlpha = 1;

  if (b.park || b.style === 'park') {
    drawParkBlock(ctx, b, rng, atlas);
    return;
  }

  // Main lot fill by style
  const fills = {
    yard: '#B9C8A6',
    plaza: '#D2C6B2',
    garden: '#A8BC98',
    market: '#D6C8B4',
    mews: '#C8BCAA',
  };
  ctx.fillStyle = fills[b.style] || '#C8BCAA';
  roundish(ctx, b.x, b.y, b.w, b.h, 12, rng);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.45;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Building pad(s) — painted footprints so lots feel occupied even before props
  const pads = 1 + ((b.seed >> 3) % 2);
  for (let p = 0; p < pads; p++) {
    const pw = 48 + rng() * Math.min(80, b.w * 0.35);
    const ph = 40 + rng() * Math.min(60, b.h * 0.3);
    const px = b.x + 18 + p * (b.w * 0.35) + rng() * 10;
    const py = b.y + 20 + rng() * 16;
    ctx.fillStyle = p % 2 === 0 ? '#E0D4C0' : '#D8CCB8';
    roundish(ctx, px, py, pw, ph, 6, rng);
    ctx.fill();
    ctx.strokeStyle = 'rgba(42,36,31,0.25)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // tiny foundation shadow
    ctx.fillStyle = 'rgba(42,36,31,0.08)';
    ctx.fillRect(px + 4, py + ph - 4, pw - 8, 4);
  }

  if (b.style === 'yard' || b.style === 'garden') {
    // Lawn patches + flower beds
    for (let g = 0; g < 6; g++) {
      ctx.fillStyle = g % 2 === 0 ? 'rgba(79,122,98,0.35)' : 'rgba(110,154,114,0.3)';
      ctx.beginPath();
      ctx.ellipse(
        b.x + 24 + rng() * (b.w - 48),
        b.y + b.h * 0.55 + rng() * (b.h * 0.3),
        12 + rng() * 18,
        7 + rng() * 10,
        rng() * 0.5,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    // flower bed
    const bx = b.x + 20 + rng() * 30;
    const by = b.y + b.h - 50;
    ctx.fillStyle = '#6B4E38';
    roundish(ctx, bx, by, 40, 14, 4, rng);
    ctx.fill();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const blooms = [PALETTE.brick, PALETTE.mustard, '#7A5A8A', PALETTE.awningAlt];
    for (let f = 0; f < 5; f++) {
      ctx.fillStyle = blooms[f % blooms.length];
      ctx.beginPath();
      ctx.arc(bx + 6 + f * 7, by + 5 + (f % 2), 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (b.style === 'plaza') {
    for (let i = 0; i < 14; i++) {
      const cx = b.x + 12 + rng() * (b.w - 24);
      const cy = b.y + 12 + rng() * (b.h - 24);
      ctx.fillStyle = rng() > 0.5 ? '#C4B8A4' : '#B8AC98';
      ctx.beginPath();
      ctx.ellipse(cx, cy, 5 + rng() * 5, 3 + rng() * 3, rng(), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42,36,31,0.2)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  } else if (b.style === 'market') {
    for (let s = 0; s < 3; s++) {
      const sx = b.x + 14 + s * ((b.w - 36) / 3);
      const sy = b.y + b.h * 0.55 + (s % 2) * 18;
      ctx.fillStyle = s % 2 === 0 ? PALETTE.awningAlt : PALETTE.awningGold;
      roundish(ctx, sx, sy, 34, 14, 3, rng);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#F2EBE0';
      ctx.globalAlpha = 0.35;
      for (let t = 0; t < 3; t++) ctx.fillRect(sx + 4 + t * 10, sy + 2, 5, 10);
      ctx.globalAlpha = 1;
    }
  } else {
    // mews: brick path
    ctx.strokeStyle = 'rgba(42,36,31,0.12)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(b.x + 16, b.y + b.h - 20);
    ctx.quadraticCurveTo(b.x + b.w * 0.4, b.y + b.h * 0.5, b.x + b.w - 20, b.y + 30);
    ctx.stroke();
  }

  // Fence with posts
  if (b.fence) {
    const fy = b.y + 8;
    ctx.strokeStyle = PALETTE.wood;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(b.x + 6, fy);
    for (let fx = b.x + 6; fx < b.x + b.w - 6; fx += 12) {
      ctx.lineTo(fx + 3, fy - 6 - rng() * 3);
      ctx.lineTo(fx + 9, fy);
    }
    ctx.stroke();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    for (let fx = b.x + 10; fx < b.x + b.w - 10; fx += 24) {
      ctx.fillStyle = PALETTE.wood;
      ctx.fillRect(fx - 2, fy - 2, 4, 10);
      ctx.strokeStyle = PALETTE.ink;
      ctx.strokeRect(fx - 2, fy - 2, 4, 10);
    }
  }

  if (b.patio) {
    const px = b.x + b.w * 0.52;
    const py = b.y + b.h * 0.58;
    ctx.fillStyle = '#C2B6A2';
    roundish(ctx, px, py, 42, 32, 5, rng);
    ctx.fill();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(42,36,31,0.15)';
    ctx.beginPath();
    ctx.moveTo(px + 6, py + 10);
    ctx.lineTo(px + 36, py + 10);
    ctx.moveTo(px + 6, py + 20);
    ctx.lineTo(px + 36, py + 20);
    ctx.stroke();
  }

  // Edge clutter — lamps, planters, crates, barrels
  const clutter = 4 + (b.seed % 4);
  for (let d = 0; d < clutter; d++) {
    const edge = d % 4;
    let dx;
    let dy;
    if (edge === 0) {
      dx = b.x + 10 + rng() * (b.w - 20);
      dy = b.y + 8;
    } else if (edge === 1) {
      dx = b.x + b.w - 10;
      dy = b.y + 14 + rng() * (b.h - 28);
    } else if (edge === 2) {
      dx = b.x + 10 + rng() * (b.w - 20);
      dy = b.y + b.h - 10;
    } else {
      dx = b.x + 10;
      dy = b.y + 14 + rng() * (b.h - 28);
    }
    const roll = (b.seed + d * 31) % 5;
    if (roll === 0 && atlas.frames[`lamp${d % 4}`]) {
      atlas.draw(ctx, `lamp${d % 4}`, dx, dy, 16, 30, (rng() - 0.5) * 0.1);
    } else if (roll === 1) {
      ctx.fillStyle = '#5A7A4A';
      roundish(ctx, dx - 8, dy - 4, 16, 10, 3, rng);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#6B8F5A';
      ctx.beginPath();
      ctx.arc(dx - 3, dy - 7, 3.2, 0, Math.PI * 2);
      ctx.arc(dx + 4, dy - 8, 2.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (roll === 2) {
      ctx.fillStyle = PALETTE.wood;
      roundish(ctx, dx - 7, dy - 5, 14, 12, 2, rng);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.stroke();
    } else if (roll === 3) {
      ctx.fillStyle = PALETTE.brick;
      ctx.beginPath();
      ctx.ellipse(dx, dy, 6, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(42,36,31,0.35)';
      ctx.beginPath();
      ctx.ellipse(dx, dy - 1, 5, 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = PALETTE.inkSoft;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dx - 5, dy - 9, 10, 16);
      ctx.beginPath();
      ctx.moveTo(dx - 5, dy - 2);
      ctx.lineTo(dx + 5, dy - 2);
      ctx.stroke();
    }
  }
}

function drawParkBlock(ctx, b, rng, atlas) {
  ctx.fillStyle = '#5A8A62';
  roundish(ctx, b.x, b.y, b.w, b.h, 18, rng);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  // soft grass mottling
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(70,120,80,0.25)' : 'rgba(130,180,120,0.2)';
    ctx.beginPath();
    ctx.ellipse(b.x + rng() * b.w, b.y + rng() * b.h, 10 + rng() * 20, 6 + rng() * 12, rng(), 0, Math.PI * 2);
    ctx.fill();
  }
  // winding path
  ctx.strokeStyle = '#C9BDAA';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(b.x + 16, b.y + b.h * 0.7);
  ctx.bezierCurveTo(
    b.x + b.w * 0.3,
    b.y + 20,
    b.x + b.w * 0.6,
    b.y + b.h - 30,
    b.x + b.w - 18,
    b.y + b.h * 0.35
  );
  ctx.stroke();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.35;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // pond with shore
  ctx.fillStyle = '#6A9AAA';
  ctx.beginPath();
  ctx.ellipse(b.x + b.w * 0.55, b.y + b.h * 0.55, 24 + rng() * 10, 14 + rng() * 6, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(242,235,224,0.35)';
  ctx.beginPath();
  ctx.ellipse(b.x + b.w * 0.52, b.y + b.h * 0.52, 10, 4, -0.3, 0, Math.PI);
  ctx.stroke();
  // benches + lamp
  if (atlas.frames.bench0) atlas.draw(ctx, 'bench0', b.x + 40, b.y + 36, 28, 14, -0.05);
  if (atlas.frames.bench1) atlas.draw(ctx, 'bench1', b.x + b.w - 50, b.y + b.h - 40, 28, 14, 0.08);
  if (atlas.frames.lamp0) atlas.draw(ctx, 'lamp0', b.x + b.w * 0.3, b.y + b.h * 0.4, 14, 28, 0);
}
