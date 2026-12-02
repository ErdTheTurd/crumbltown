import { PALETTE, WORLD, VIEW } from '../palette.js';
import { Atlas } from './Atlas.js';
import { lerp, mulberry32, preferReducedMotion } from '../util.js';

export class Camera {
  constructor() {
    this.x = WORLD.width / 2;
    this.y = WORLD.height / 2;
    this.zoom = 1;
    this.targetZoom = 1;
    this.tilt = VIEW.tilt;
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
    const smooth = this.reduced ? 8 : 5.5;
    this.x = lerp(this.x, hole.x, Math.min(1, smooth * dt));
    this.y = lerp(this.y, hole.y, Math.min(1, smooth * dt));
    let z = 1.62 - (hole.radius - 22) * 0.0042;
    const viewMin = Math.min(this.viewW, this.viewH);
    const maxHolePx = viewMin * 0.38;
    const cap = maxHolePx / Math.max(hole.radius * 2.2, 1);
    z = Math.min(z, cap);
    this.targetZoom = clampZoom(z);
    const zSmooth = this.reduced ? 3 : 2;
    this.zoom = lerp(this.zoom, this.targetZoom, Math.min(1, zSmooth * dt));
  }

  /** CSS-pixel screen → world (accounts for Y tilt). */
  screenToWorld(sx, sy) {
    const t = this.tilt;
    return {
      x: this.x + (sx - this.viewW / 2) / this.zoom,
      y: this.y + (sy - this.viewH / 2) / (this.zoom * t),
    };
  }

  worldToScreen(wx, wy) {
    const t = this.tilt;
    return {
      x: (wx - this.x) * this.zoom + this.viewW / 2,
      y: (wy - this.y) * this.zoom * t + this.viewH / 2,
    };
  }
}

function clampZoom(z) {
  return z < 0.34 ? 0.34 : z > 1.6 ? 1.6 : z;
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
    const tilt = cam.tilt;

    this._fpsAcc += dt;
    this._fpsFrames++;
    if (this._fpsAcc >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsAcc);
      this._fpsAcc = 0;
      this._fpsFrames = 0;
    }

    if (world.player) cam.follow(world.player, dt);

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, PALETTE.skyTop);
    grad.addColorStop(1, PALETTE.skyBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    // 2.5D: foreshorten world Y — circles become openings, facades read taller
    ctx.scale(cam.zoom, cam.zoom * tilt);
    ctx.translate(-cam.x, -cam.y);

    this._drawTerrain(ctx, world, cam);
    this._drawBlocks(ctx, world);

    // Split objects: ground vs falling (falling drawn inside hole after void)
    const ground = this._vis || (this._vis = []);
    const falling = this._falling || (this._falling = []);
    ground.length = 0;
    falling.length = 0;
    this._collectVisible(world, cam, ground, falling);

    // Early-fall props still tip over the rim above the opening
    const tipping = this._tipping || (this._tipping = []);
    tipping.length = 0;
    const sunk = this._sunk || (this._sunk = []);
    sunk.length = 0;
    for (let i = 0; i < falling.length; i++) {
      if (falling[i].fallDepth < 0.5) tipping.push(falling[i]);
      else sunk.push(falling[i]);
    }

    ground.sort((a, b) => a.y - b.y);
    for (let i = 0; i < ground.length; i++) {
      this._drawOneObject(ctx, ground[i], cam, false);
    }

    // Hole opening + sunk props first; tip lean drawn AFTER apron so it stays visible
    this._drawHolesPass(ctx, world, sunk, cam);

    tipping.sort((a, b) => a.y - b.y);
    for (let i = 0; i < tipping.length; i++) {
      this._drawOneObject(ctx, tipping[i], cam, false);
    }

    // Name chips above tipping props
    this._drawHoleLabels(ctx, world);

    this._drawParticles(ctx, world);

    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = '#2A241F';
    const grain = this._grain || (this._grain = makeGrain());
    ctx.drawImage(grain, 0, 0, w, h);
    ctx.globalAlpha = 1;
    const vig = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.35,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.72
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(42,36,31,0.16)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    if (input) input.drawStick(ctx);
  }

  _collectVisible(world, cam, ground, falling) {
    const hw = cam.viewW / cam.zoom / 2 + 140;
    const hh = cam.viewH / (cam.zoom * cam.tilt) / 2 + 160;
    const objs = world.objects;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o.alive || o.state === 'gone') continue;
      if (Math.abs(o.x - cam.x) > hw || Math.abs(o.y - cam.y) > hh) continue;
      if (o.state === 'falling') falling.push(o);
      else ground.push(o);
    }
  }

  _drawTerrain(ctx, world, cam) {
    const hw = cam.viewW / cam.zoom / 2 + 64;
    const hh = cam.viewH / (cam.zoom * cam.tilt) / 2 + 64;
    const x0 = cam.x - hw;
    const y0 = cam.y - hh;
    const x1 = cam.x + hw;
    const y1 = cam.y + hh;

    ctx.fillStyle = '#5A7A58';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = 'rgba(42,36,31,0.06)';
    for (let fx = Math.floor(x0 / 80) * 80; fx < x1; fx += 80) {
      ctx.fillRect(fx, y0, 2, y1 - y0);
    }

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

    ctx.fillStyle = PALETTE.road;
    ctx.fillRect(60, 60, world.width - 120, world.height - 120);

    ctx.fillStyle = PALETTE.roadLine;
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(world.width / 2 - 40 + i * 8, world.height / 2 - 52, 4, 18);
      ctx.fillRect(world.width / 2 - 52, world.height / 2 - 40 + i * 8, 18, 4);
    }
  }

  _drawBlocks(ctx, world) {
    const cam = this.camera;
    const hw = cam.viewW / cam.zoom / 2 + 80;
    const hh = cam.viewH / (cam.zoom * cam.tilt) / 2 + 100;
    for (let i = 0; i < world.blocks.length; i++) {
      const b = world.blocks[i];
      if (b.x > cam.x + hw || b.x + b.w < cam.x - hw) continue;
      if (b.y > cam.y + hh || b.y + b.h < cam.y - hh) continue;
      drawLivedInBlock(ctx, b, this.atlas);
    }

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

  _drawOneObject(ctx, o, cam, insideHole) {
    const atlas = this.atlas;
    const key = spriteKey(o);
    const depth = o.state === 'falling' ? o.fallDepth : 0;
    const scale =
      (o.state === 'falling' ? o.fallScale : 1) * (o.radius / baseRadius(o.kind));
    const sz = spriteSize(o.kind);
    const dw = sz.w * scale;
    const dh = sz.h * scale;

    // Sink below the rim as depth grows (world Y down + scale already)
    const sink = insideHole ? depth * (o.height * 0.55 + 28) : 0;
    const drawX = o.x;
    const drawY = o.y + sink * 0.35 - dh * 0.15;

    if (!insideHole) {
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = '#2A241F';
      ctx.beginPath();
      ctx.ellipse(o.x, o.y + dh * 0.28, dw * 0.34, dh * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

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

    const tumble =
      o.angle + (o.state === 'falling' ? o.fallTip * (0.5 + depth) : o.fallTip || 0);

    if (insideHole) {
      // Clipped by caller — tumble + sink + darken as it drops into the void
      const t = Math.min(1, (depth - 0.5) / 0.5);
      const shade = 0.2 + t * 0.7;
      const sinkY = t * (36 + o.height * 0.5);
      ctx.save();
      ctx.globalAlpha = Math.max(0.18, 1 - t * 0.65);
      ctx.translate(drawX, drawY + sinkY);
      ctx.rotate(tumble + t * 2.5);
      ctx.scale(Math.max(0.4, 1 - t * 0.45), Math.max(0.35, 1 - t * 0.55));
      atlas.draw(ctx, key, 0, 0, dw, dh, 0);
      ctx.fillStyle = `rgba(10,8,6,${shade})`;
      ctx.fillRect(-dw / 2 - 2, -dh / 2 - 2, dw + 4, dh + 4);
      ctx.restore();
      return;
    }

    // Hinge tip: feet stay near rim, body rotates over into the opening
    if (o.state === 'falling' && depth < 0.5) {
      const hole = o.wobbleHole;
      const toward = hole
        ? Math.atan2(hole.y - o.y, hole.x - o.x)
        : 0;
      const lean = Math.min(1, 0.2 + depth / 0.42); // 0.2 → 1
      const hinge = lean * (Math.PI * 0.55); // up to ~99°
      const slide = lean * Math.min(hole ? hole.radius * 0.35 : 20, 28);
      ctx.save();
      ctx.translate(
        o.x + Math.cos(toward) * slide,
        o.y + Math.sin(toward) * slide
      );
      ctx.rotate(toward);
      // Local +X = into hole; tip forward around the near edge
      ctx.translate(-dw * 0.05, 0);
      ctx.rotate(hinge);
      ctx.translate(0, -dh * 0.42);
      atlas.draw(ctx, key, 0, 0, dw, dh, o.angle * 0.4);
      ctx.restore();
    } else {
      atlas.draw(ctx, key, drawX, drawY, dw, dh, tumble);
    }

    if (o.signShort && cam.zoom > 0.36) {
      const label = o.signShort;
      let fontPx = Math.max(8, Math.min(14, dh * 0.14));
      if (o.kind === 'shop' || o.kind === 'kiosk') fontPx = Math.max(9, dh * 0.13);
      if (o.kind === 'van') fontPx = Math.max(8, dw * 0.12);
      ctx.save();
      ctx.translate(drawX, drawY);
      if (tumble) ctx.rotate(tumble);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = `700 ${fontPx}px "Shantell Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let ty = 0;
      if (o.kind === 'shop') ty = dh * 0.12;
      else if (o.kind === 'kiosk') ty = dh * 0.14;
      else if (o.kind === 'van') ty = -dh * 0.02;
      else if (o.kind === 'building') ty = dh * 0.4;
      else if (o.kind === 'house') ty = -dh * 0.38;
      else ty = -dh * 0.35;
      ctx.fillText(label, 0, ty);
      ctx.restore();
    }
  }

  /**
   * Hole as a real opening: dirt apron → void → clipped falling props → rim.
   */
  _drawHolesPass(ctx, world, falling, cam) {
    const holes = world.holes;
    const order = this._holeOrder || (this._holeOrder = []);
    order.length = 0;
    for (let i = 0; i < holes.length; i++) if (holes[i].alive) order.push(holes[i]);
    order.sort((a, b) => a.y - b.y || a.radius - b.radius);

    // Group falling by nearest hole
    const byHole = this._fallByHole || (this._fallByHole = new Map());
    byHole.clear();
    for (let i = 0; i < falling.length; i++) {
      const o = falling[i];
      const h = o.wobbleHole;
      if (!h || !h.alive) continue;
      let list = byHole.get(h.id);
      if (!list) {
        list = [];
        byHole.set(h.id, list);
      }
      list.push(o);
    }

    for (let i = 0; i < order.length; i++) {
      const h = order[i];
      const pulse = 1 + (1 - h.squash) * 0.06;
      const rx = h.radius * pulse;
      const ry = h.radius * (2 - pulse);

      // Contact shadow
      ctx.fillStyle = 'rgba(42,36,31,0.2)';
      ctx.beginPath();
      ctx.ellipse(h.x + 2, h.y + ry * 0.2, rx * 1.25, ry * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Dirt apron
      ctx.fillStyle = '#6B5340';
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.2, ry * 1.2, h.id, 0.09);
      ctx.fill();

      ctx.fillStyle = PALETTE.holeRim;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.1, ry * 1.1, h.id + 1, 0.06);
      ctx.fill();

      ctx.fillStyle = '#7A6250';
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.03, ry * 1.03, h.id + 4, 0.05);
      ctx.fill();

      // Interior walls (cylindrical feel under the rim)
      ctx.save();
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.92, ry * 0.92, h.id + 2, 0.04);
      ctx.clip();

      // Wall band
      const wall = ctx.createLinearGradient(h.x, h.y - ry, h.x, h.y + ry);
      wall.addColorStop(0, '#3A3028');
      wall.addColorStop(0.35, '#241E18');
      wall.addColorStop(1, PALETTE.holeVoid);
      ctx.fillStyle = wall;
      ctx.fillRect(h.x - rx, h.y - ry, rx * 2, ry * 2);

      // Deep void
      const g = ctx.createRadialGradient(
        h.x - rx * 0.1,
        h.y - ry * 0.15,
        ry * 0.05,
        h.x,
        h.y,
        rx * 0.95
      );
      g.addColorStop(0, '#2A221C');
      g.addColorStop(0.45, PALETTE.holeInner);
      g.addColorStop(1, PALETTE.holeVoid);
      ctx.fillStyle = g;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y + ry * 0.08, rx * 0.82, ry * 0.82, h.id + 5, 0.03);
      ctx.fill();

      // Falling objects clipped to the opening — tip, tumble, sink
      const falls = byHole.get(h.id);
      if (falls) {
        falls.sort((a, b) => a.fallDepth - b.fallDepth);
        for (let f = 0; f < falls.length; f++) {
          this._drawOneObject(ctx, falls[f], cam, true);
        }
      }

      ctx.restore();

      // Inner depth ring
      ctx.strokeStyle = 'rgba(139,107,74,0.35)';
      ctx.lineWidth = Math.max(1.2, rx * 0.04);
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.55, ry * 0.55, h.id + 3, 0.03);
      ctx.stroke();

      // Rim lip on top of clipped contents
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 1.2, ry * 1.2, h.id, 0.09);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(139,107,74,0.55)';
      ctx.lineWidth = Math.max(2, rx * 0.06);
      ctx.beginPath();
      irregularEllipse(ctx, h.x, h.y, rx * 0.95, ry * 0.95, h.id + 6, 0.04);
      ctx.stroke();

      // Rim pebbles / grass
      for (let c = 0; c < 7; c++) {
        const a = h.id * 1.7 + c * 0.95;
        const px = h.x + Math.cos(a) * rx * 1.1;
        const py = h.y + Math.sin(a) * ry * 1.1;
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
    }
  }

  _drawHoleLabels(ctx, world) {
    const holes = world.holes;
    for (let i = 0; i < holes.length; i++) {
      const h = holes[i];
      if (!h.alive || !h.name) continue;
      const pulse = 1 + (1 - h.squash) * 0.06;
      const ry = h.radius * (2 - pulse);
      ctx.font = `600 ${Math.max(11, Math.min(15, 12 + h.radius * 0.04))}px "Shantell Sans", sans-serif`;
      const tw = ctx.measureText(h.name).width;
      const lx = h.x - tw / 2 - 7;
      const ly = h.y - ry - 22;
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
      ctx.fillText(h.name, h.x, ly - 3);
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
    cone: { w: 34, h: 48 },
    hydrant: { w: 36, h: 48 },
    person: { w: 30, h: 48 },
    bike: { w: 54, h: 36 },
    bench: { w: 54, h: 30 },
    kiosk: { w: 62, h: 72 },
    tree: { w: 76, h: 96 },
    car: { w: 86, h: 56 },
    van: { w: 94, h: 62 },
    house: { w: 124, h: 130 },
    shop: { w: 142, h: 140 },
    building: { w: 152, h: 196 },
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

/** Composed illustrated parcel — yards, fences, beds, paths. */
function drawLivedInBlock(ctx, b, atlas) {
  const rng = mulberry32(b.seed);

  ctx.fillStyle = '#C9BDAA';
  roundish(ctx, b.x - 14, b.y - 14, b.w + 28, b.h + 28, 14, rng);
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

  // Pads + ground stamps so lots aren't empty beige
  const pads = 3 + ((b.seed >> 3) % 2);
  for (let p = 0; p < pads; p++) {
    const pw = 40 + rng() * Math.min(64, b.w * 0.28);
    const ph = 32 + rng() * Math.min(44, b.h * 0.24);
    const px = b.x + 10 + (p % 3) * (b.w * 0.3) + rng() * 6;
    const py = b.y + 12 + ((p / 3) | 0) * (b.h * 0.28) + rng() * 8;
    ctx.fillStyle = p % 2 === 0 ? '#E0D4C0' : '#D8CCB8';
    roundish(ctx, px, py, pw, ph, 6, rng);
    ctx.fill();
    ctx.fillStyle = 'rgba(42,36,31,0.14)';
    ctx.fillRect(px + 2, py + ph - 3, pw - 4, 6);
    ctx.strokeStyle = 'rgba(42,36,31,0.25)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  // Dense ground speckles / cobble / tufts across the lot
  for (let s = 0; s < 28; s++) {
    const sx = b.x + 8 + rng() * (b.w - 16);
    const sy = b.y + 8 + rng() * (b.h - 16);
    if (s % 3 === 0) {
      ctx.fillStyle = 'rgba(79,122,98,0.28)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 5 + rng() * 8, 3 + rng() * 4, rng(), 0, Math.PI * 2);
      ctx.fill();
    } else if (s % 3 === 1) {
      ctx.fillStyle = rng() > 0.5 ? '#C4B8A4' : '#B8AC98';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 3 + rng() * 3, 2 + rng() * 2, rng(), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = PALETTE.grassDark;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + 2, sy - 4, sx - 1, sy - 7);
      ctx.stroke();
    }
  }

  if (b.style === 'yard' || b.style === 'garden') {
    for (let g = 0; g < 8; g++) {
      ctx.fillStyle = g % 2 === 0 ? 'rgba(79,122,98,0.35)' : 'rgba(110,154,114,0.3)';
      ctx.beginPath();
      ctx.ellipse(
        b.x + 20 + rng() * (b.w - 40),
        b.y + b.h * 0.45 + rng() * (b.h * 0.4),
        10 + rng() * 16,
        6 + rng() * 9,
        rng() * 0.5,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    const bx = b.x + 16 + rng() * 24;
    const by = b.y + b.h - 44;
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
    for (let i = 0; i < 18; i++) {
      const cx = b.x + 12 + rng() * (b.w - 24);
      const cy = b.y + 12 + rng() * (b.h - 24);
      ctx.fillStyle = rng() > 0.5 ? '#C4B8A4' : '#B8AC98';
      ctx.beginPath();
      ctx.ellipse(cx, cy, 5 + rng() * 5, 3 + rng() * 3, rng(), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (b.style === 'market') {
    for (let s = 0; s < 4; s++) {
      const sx = b.x + 12 + s * ((b.w - 30) / 4);
      const sy = b.y + b.h * 0.52 + (s % 2) * 16;
      ctx.fillStyle = s % 2 === 0 ? PALETTE.awningAlt : PALETTE.awningGold;
      roundish(ctx, sx, sy, 32, 14, 3, rng);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = 'rgba(42,36,31,0.12)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(b.x + 16, b.y + b.h - 20);
    ctx.quadraticCurveTo(b.x + b.w * 0.4, b.y + b.h * 0.5, b.x + b.w - 20, b.y + 30);
    ctx.stroke();
  }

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
    for (let fx = b.x + 10; fx < b.x + b.w - 10; fx += 24) {
      ctx.fillStyle = PALETTE.wood;
      ctx.fillRect(fx - 2, fy - 2, 4, 10);
      ctx.strokeStyle = PALETTE.ink;
      ctx.strokeRect(fx - 2, fy - 2, 4, 10);
    }
  }

  if (b.patio) {
    const px = b.x + b.w * 0.5;
    const py = b.y + b.h * 0.55;
    ctx.fillStyle = '#C2B6A2';
    roundish(ctx, px, py, 42, 32, 5, rng);
    ctx.fill();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const clutter = 5 + (b.seed % 4);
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
      atlas.draw(ctx, `lamp${d % 4}`, dx, dy, 16, 32, (rng() - 0.5) * 0.1);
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
    } else {
      ctx.strokeStyle = PALETTE.inkSoft;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dx - 5, dy - 9, 10, 16);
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
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(70,120,80,0.25)' : 'rgba(130,180,120,0.2)';
    ctx.beginPath();
    ctx.ellipse(b.x + rng() * b.w, b.y + rng() * b.h, 10 + rng() * 20, 6 + rng() * 12, rng(), 0, Math.PI * 2);
    ctx.fill();
  }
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
  ctx.fillStyle = '#6A9AAA';
  ctx.beginPath();
  ctx.ellipse(b.x + b.w * 0.55, b.y + b.h * 0.55, 24 + rng() * 10, 14 + rng() * 6, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  if (atlas.frames.bench0) atlas.draw(ctx, 'bench0', b.x + 40, b.y + 36, 28, 14, -0.05);
  if (atlas.frames.bench1) atlas.draw(ctx, 'bench1', b.x + b.w - 50, b.y + b.h - 40, 28, 14, 0.08);
  if (atlas.frames.lamp0) atlas.draw(ctx, 'lamp0', b.x + b.w * 0.3, b.y + b.h * 0.4, 14, 28, 0);
}
