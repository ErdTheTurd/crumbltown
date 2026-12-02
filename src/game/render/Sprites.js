import { PALETTE, VIEW } from '../palette.js';
import { KINDS } from '../entities/kinds.js';
import { mulberry32 } from '../util.js';

/**
 * Pre-rendered sprite cache. Every sprite uses the single 3/4 camera:
 * ground y × T, heights rise straight up by HS, light from the upper left,
 * shadows fall down-right. Origin of each sprite = footprint center on ground.
 */
const T = VIEW.tilt;
const HS = VIEW.hs;
export const SPRITE_SCALE = 2.5;

const INK = '#2A241F';
const SHADOW = 'rgba(42,36,31,0.22)';
const SH_X = 0.55; // shadow offset per unit height (ground x)
const SH_Y = 0.32; // shadow offset per unit height (ground y)

/**
 * Sprites are baked at exactly the renderer's device zoom so they can be
 * blitted 1:1 on whole pixels — scaled blits cost ~4x more fill.
 */
export class Sprites {
  constructor() {
    this.level = SPRITE_SCALE;
    this.cache = new Map();
    this.prev = null;
    this.darkCache = new Map();
    this.budget = Infinity;
    /** Defer GPU uploads so round-start prewarm doesn't GC-hitch for ~20s. */
    this._deferPromote = false;
    this._promoteQ = [];
    this.pendingPromotes = 0;
    this._warmList = [];
    this._warmIdx = 0;
  }

  clear() {
    this.cache.clear();
    this.prev = null;
    this.darkCache.clear();
    this._promoteQ.length = 0;
    this._warmList = [];
    this._warmIdx = 0;
  }

  setLevel(level) {
    if (level === this.level) return;
    this.prev = this.cache;
    this.cache = new Map();
    this.darkCache.clear();
    this._promoteQ.length = 0;
    this.level = level;
  }

  /** Builds allowed this frame; anything over budget falls back to the old level. */
  beginFrame(budget) {
    this.budget = budget;
    // A few ImageBitmap promotions per frame — spreads GPU upload / GC cost.
    this._flushPromote(4);
  }

  get(o) {
    let s = this.cache.get(o.spriteKey);
    if (!s) {
      const old = this.prev && this.prev.get(o.spriteKey);
      if (old && this.budget <= 0) return old;
      this.budget--;
      s = buildSprite(o.kind, o.variant, o.orient, o.sign, this.level);
      this.cache.set(o.spriteKey, s);
      this._enqueuePromote(s);
    }
    return s;
  }

  /** Same silhouette, nearly black — cross-faded in as an object sinks. */
  dark(o) {
    let s = this.darkCache.get(o.spriteKey);
    if (!s) {
      const base = this.get(o);
      const c = document.createElement('canvas');
      c.width = base.cw;
      c.height = base.ch;
      const g = c.getContext('2d');
      g.drawImage(base.canvas, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(16,12,10,0.92)';
      g.fillRect(0, 0, c.width, c.height);
      s = { canvas: c, ax: base.ax, ay: base.ay, cw: base.cw, ch: base.ch, top: base.top, scale: base.scale };
      if (this.darkCache.size >= 40) this.darkCache.delete(this.darkCache.keys().next().value);
      this.darkCache.set(o.spriteKey, s);
      this._enqueuePromote(s);
    }
    return s;
  }

  prewarm(objects) {
    this.budget = Infinity;
    this._deferPromote = true;
    const seen = new Set();
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (seen.has(o.spriteKey)) continue;
      seen.add(o.spriteKey);
      this.get(o);
      if (seen.size >= 520) break;
    }
    this._deferPromote = false;
    this.prev = null;
    this._flushPromote(64);
  }

  /** Deduplicate unique sprite keys for incremental time-budgeted prewarm. */
  planPrewarm(objects) {
    const seen = new Set();
    const list = [];
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (seen.has(o.spriteKey)) continue;
      seen.add(o.spriteKey);
      if (!this.cache.has(o.spriteKey)) list.push(o);
      if (seen.size >= 520) break;
    }
    this._warmList = list;
    this._warmIdx = 0;
    this.prev = null;
    return list.length;
  }

  /** Build & promote a time-sliced chunk of planned sprites (keeps loading at 60 FPS). */
  stepPrewarm(budgetMs = 6) {
    const start = performance.now();
    this.budget = Infinity;
    this._deferPromote = true;
    while (this._warmIdx < this._warmList.length) {
      this.get(this._warmList[this._warmIdx++]);
      if (performance.now() - start >= budgetMs) break;
    }
    this._deferPromote = false;
    // Drain promotions in bounded bursts so GPU uploads finish before countdown.
    this._flushPromote(24);
    const builtDone = this._warmIdx >= this._warmList.length;
    const done = builtDone && this._promoteQ.length === 0;
    return {
      done,
      doneCount: this._warmIdx,
      total: this._warmList.length,
      queuedPromotes: this._promoteQ.length,
    };
  }

  /** Spend leftover build budget re-baking the old level; drop it when done. */
  idle() {
    this._flushPromote(6);
    if (!this.prev) return;
    for (const [key, old] of this.prev) {
      if (this.cache.has(key)) continue;
      if (this.budget <= 0) return;
      this.budget--;
      const s = buildSprite(old.id[0], old.id[1], old.id[2], old.id[3], this.level);
      this.cache.set(key, s);
      this._enqueuePromote(s);
    }
    this.prev = null;
  }

  _enqueuePromote(s) {
    if (this._deferPromote) {
      this._promoteQ.push(s);
      return;
    }
    promote(s, this);
  }

  _flushPromote(n) {
    let left = n;
    while (left > 0 && this._promoteQ.length) {
      promote(this._promoteQ.shift(), this);
      left--;
    }
  }
}

/** Small canvases are re-uploaded on every draw; an ImageBitmap stays resident. */
function promote(s, owner) {
  if (typeof createImageBitmap !== 'function') return;
  if (s._promoting || (typeof ImageBitmap !== 'undefined' && s.canvas instanceof ImageBitmap)) return;
  s._promoting = true;
  if (owner) owner.pendingPromotes++;
  const src = s.canvas;
  createImageBitmap(src).then(
    (bm) => {
      s._promoting = false;
      if (owner) owner.pendingPromotes = Math.max(0, owner.pendingPromotes - 1);
      if (s.canvas === src) s.canvas = bm;
      else bm.close();
    },
    () => {
      s._promoting = false;
      if (owner) owner.pendingPromotes = Math.max(0, owner.pendingPromotes - 1);
    }
  );
}

function buildSprite(kind, variant, orient, sign, S) {
  const def = KINDS[kind];
  const rng = mulberry32(hashStr(`${kind}|${variant}|${orient}|${sign}`));
  const spec = SPECS[kind](def, variant, orient, sign, rng);
  // whole-pixel anchor so a 1:1 blit lands exactly on the grid
  const ax = Math.ceil(-spec.x0 * S);
  const ay = Math.ceil(-spec.y0 * S);
  const cw = Math.max(2, ax + Math.ceil(spec.x1 * S) + 1);
  const ch = Math.max(2, ay + Math.ceil(spec.y1 * S) + 1);
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(S, 0, 0, S, ax, ay);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  spec.draw(ctx, rng);
  return {
    canvas,
    ax,
    ay,
    cw,
    ch,
    scale: S,
    id: [kind, variant, orient, sign],
    /** Height of sprite above the ground anchor, in world-projected units */
    top: -spec.y0,
  };
}

/* ------------------------------------------------------------------ */
/* Drawing helpers (projected units)                                   */
/* ------------------------------------------------------------------ */

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function shade(hex, f) {
  if (!hex || hex[0] !== '#' || hex.length < 7) return hex;
  const c = (i) => {
    const v = Math.round(parseInt(hex.slice(i, i + 2), 16) * f);
    return (v < 0 ? 0 : v > 255 ? 255 : v).toString(16).padStart(2, '0');
  };
  return `#${c(1)}${c(3)}${c(5)}`;
}

function poly(ctx, pts, rng, j = 0.4) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i] + (rng() - 0.5) * j;
    const y = pts[i + 1] + (rng() - 0.5) * j;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function rect(ctx, x, y, w, h, rng, j = 0.4) {
  poly(ctx, [x, y, x + w, y, x + w, y + h, x, y + h], rng, j);
}

function paint(ctx, fill, lw = 1, stroke = INK) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (lw) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function stroke(ctx, pts, lw, col, rng, j = 0.3) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i] + (rng() - 0.5) * j;
    const y = pts[i + 1] + (rng() - 0.5) * j;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineWidth = lw;
  ctx.strokeStyle = col;
  ctx.stroke();
}

function blob(ctx, cx, cy, rx, ry, rng, wob = 0.14, segs = 12) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const w = 1 + (rng() - 0.5) * wob;
    pts.push(cx + Math.cos(t) * rx * w, cy + Math.sin(t) * ry * w);
  }
  ctx.beginPath();
  const n = segs;
  const mx = (pts[0] + pts[(n - 1) * 2]) / 2;
  const my = (pts[1] + pts[(n - 1) * 2 + 1]) / 2;
  ctx.moveTo(mx, my);
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    const nx = pts[((i + 1) % n) * 2];
    const ny = pts[((i + 1) % n) * 2 + 1];
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  ctx.closePath();
}

/** Soft watercolor blotches clipped to the current path. */
function wash(ctx, color, alpha, x, y, w, h, rng, n = 4) {
  ctx.save();
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    ctx.beginPath();
    ctx.ellipse(
      x + rng() * w,
      y + rng() * h,
      w * (0.2 + rng() * 0.3),
      h * (0.2 + rng() * 0.3),
      rng() * 3,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.restore();
}

/** Diagonal pen hatching clipped to the current path. */
function hatch(ctx, x, y, w, h, gap, alpha, rng) {
  ctx.save();
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let i = -h; i < w; i += gap) {
    const j = (rng() - 0.5) * 0.6;
    ctx.moveTo(x + i + j, y + h);
    ctx.lineTo(x + i + h + j, y);
  }
  ctx.stroke();
  ctx.restore();
}

function ellipse(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
}

/** Ground shadow for a box footprint: hull of footprint and its offset copy. */
const MAX_SHADOW_H = 80;

function shadowExt(h) {
  const sh = Math.min(h, MAX_SHADOW_H);
  return { dx: sh * SH_X, dy: sh * SH_Y * T };
}

function boxShadow(ctx, w, d, h, rng, cx = 0, cgy = 0) {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const yb = (cgy - d / 2) * T;
  const yf = (cgy + d / 2) * T;
  const { dx, dy } = shadowExt(h);
  poly(ctx, [x0, yb, x1, yb, x1 + dx, yb + dy, x1 + dx, yf + dy, x0 + dx, yf + dy, x0, yf], rng, 0.8);
  ctx.fillStyle = SHADOW;
  ctx.fill();
}

function blobShadow(ctx, h, rx, rng, cx = 0) {
  ctx.fillStyle = SHADOW;
  blob(ctx, cx + h * SH_X * 0.6, h * SH_Y * T * 0.6, rx, rx * T * 0.9, rng, 0.1, 10);
  ctx.fill();
}

/** Box face y-coordinates for a footprint (projected). */
function faces(d, h, cgy = 0) {
  const fb = (cgy + d / 2) * T;
  const ft = fb - h * HS;
  const bt = (cgy - d / 2) * T - h * HS;
  return { fb, ft, bt };
}

/** Hand-lettered sign text, fitted to a box. Letters jitter like brushwork. */
function letter(ctx, text, cx, cy, maxW, maxH, rng, color = INK) {
  if (!text) return;
  let size = maxH / 0.74;
  ctx.font = `700 ${size}px "Shantell Sans", "Fredoka", sans-serif`;
  const spacing = size * 0.04;
  let total = 0;
  for (const ch of text) total += ctx.measureText(ch).width + spacing;
  total -= spacing;
  if (total > maxW) {
    size *= maxW / total;
    ctx.font = `700 ${size}px "Shantell Sans", "Fredoka", sans-serif`;
    total = 0;
    for (const ch of text) total += ctx.measureText(ch).width + size * 0.04;
    total -= size * 0.04;
  }
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = color;
  let x = cx - total / 2;
  for (const ch of text) {
    const w = ctx.measureText(ch).width;
    ctx.save();
    ctx.translate(x + w / 2, cy + (rng() - 0.5) * size * 0.06);
    ctx.rotate((rng() - 0.5) * 0.09);
    ctx.fillText(ch, -w / 2, size * 0.03);
    ctx.restore();
    x += w + size * 0.04;
  }
}

function windowPane(ctx, x, y, w, h, rng, frame = PALETTE.plaster, glass = PALETTE.window) {
  rect(ctx, x, y, w, h, rng, 0.3);
  paint(ctx, glass, 0.8);
  // sky reflection streak
  ctx.save();
  rect(ctx, x, y, w, h, rng, 0);
  ctx.clip();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = '#E4EEF0';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.15, y + h * 0.9);
  ctx.lineTo(x + w * 0.55, y + h * 0.1);
  ctx.stroke();
  ctx.restore();
  stroke(ctx, [x + w / 2, y, x + w / 2, y + h], 0.5, frame, rng, 0.1);
  stroke(ctx, [x, y + h / 2, x + w, y + h / 2], 0.5, frame, rng, 0.1);
  rect(ctx, x, y, w, h, rng, 0.2);
  paint(ctx, null, 0.8);
}

/* ------------------------------------------------------------------ */
/* Specs                                                               */
/* ------------------------------------------------------------------ */

const SPECS = {
  tower: (def, v) => ({
    x0: -42,
    y0: -220,
    x1: 42,
    y1: 16,
    draw(ctx, rng) {
      blobShadow(ctx, 48, 28, rng);
      const leg = '#4E463F';
      const top = -148;
      stroke(ctx, [-22, 0, -14, top + 40], 3.4, leg, rng, 0.25);
      stroke(ctx, [22, 0, 14, top + 40], 3.4, leg, rng, 0.25);
      stroke(ctx, [-2, 0, -2, top + 40], 2.2, leg, rng, 0.2);
      stroke(ctx, [-18, -36, 18, -58], 1.6, leg, rng, 0.15);
      stroke(ctx, [18, -36, -18, -58], 1.6, leg, rng, 0.15);
      stroke(ctx, [-18, -72, 18, -90], 1.6, leg, rng, 0.15);
      stroke(ctx, [18, -72, -18, -90], 1.6, leg, rng, 0.15);
      stroke(ctx, [-18, -108, 18, -126], 1.6, leg, rng, 0.15);
      stroke(ctx, [18, -108, -18, -126], 1.6, leg, rng, 0.15);
      stroke(ctx, [-28, top + 40, 28, top + 40], 2.2, leg, rng, 0.15);
      const wood = v ? '#9A7150' : '#B08A64';
      poly(ctx, [-30, top + 40, 30, top + 40, 26, top, -26, top], rng, 0.5);
      paint(ctx, wood, 1.2);
      stroke(ctx, [-28, top + 14, 28, top + 14], 1.4, INK, rng, 0.12);
      stroke(ctx, [-27, top + 28, 27, top + 28], 1.4, INK, rng, 0.12);
      poly(ctx, [-34, top, 34, top, 0, top - 36], rng, 0.4);
      paint(ctx, v ? '#5A7A8A' : '#7A5548', 1.1);
      ctx.fillStyle = '#E8DCC8';
      ctx.font = '700 11px Fredoka, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WATER', 0, top + 22);
      ctx.fillStyle = PALETTE.coneStripe;
      ctx.fillRect(-7, top + 30, 14, 6);
    },
  }),

  crumb: (def, v) => ({
    x0: -6,
    y0: -6,
    x1: 8,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 3, 4.5, rng);
      const tone = ['#C8A06A', '#B98A55', '#D2B07C'][v];
      blob(ctx, 0, -1.5, 4.2, 3, rng, 0.35, 9);
      paint(ctx, tone, 0.7);
      ctx.fillStyle = '#4A3424';
      for (let i = 0; i < 3; i++) {
        ellipse(ctx, -2 + rng() * 4, -2.5 + rng() * 2, 0.7, 0.55);
        ctx.fill();
      }
    },
  }),

  cone: (def, v) => ({
    x0: -7,
    y0: -16,
    x1: 12,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 14, 4.5, rng);
      const body = v ? '#C9662E' : PALETTE.cone;
      rect(ctx, -5, -1.8, 10, 4.2, rng, 0.3);
      paint(ctx, shade(body, 0.8), 0.8);
      poly(ctx, [-3.6, -0.6, 3.6, -0.6, 0.4, -12.5, -0.4, -12.5], rng, 0.3);
      paint(ctx, body, 0.9);
      poly(ctx, [-2.5, -4.5, 2.5, -4.5, 1.7, -7.5, -1.7, -7.5], rng, 0.2);
      paint(ctx, PALETTE.coneStripe, 0.5);
    },
  }),

  lamp: (def, v) => ({
    x0: -6,
    y0: -34,
    x1: 20,
    y1: 9,
    draw(ctx, rng) {
      ctx.fillStyle = SHADOW;
      poly(ctx, [0, 0, 18, 6.5, 19, 7.5, 1, 1.4], rng, 0.2);
      ctx.fill();
      rect(ctx, -2.2, -2.4, 4.4, 3, rng, 0.2);
      paint(ctx, '#3E3833', 0.6);
      stroke(ctx, [0, -2, 0.2, -25], 1.5, '#3E3833', rng, 0.3);
      if (v === 0) {
        poly(ctx, [-3.2, -25, 3.2, -25, 2.6, -30, -2.6, -30], rng, 0.2);
        paint(ctx, '#EADFB8', 0.8);
        poly(ctx, [-4, -30, 4, -30, 0, -33], rng, 0.2);
        paint(ctx, '#3E3833', 0.7);
      } else {
        stroke(ctx, [0, -25, 4, -27, 6, -26], 1.2, '#3E3833', rng, 0.2);
        blob(ctx, 6, -24.5, 2.6, 2, rng, 0.1, 8);
        paint(ctx, '#EADFB8', 0.7);
      }
    },
  }),

  hydrant: (def, v) => ({
    x0: -7,
    y0: -16,
    x1: 12,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 14, 4.5, rng);
      const red = v ? '#A84438' : PALETTE.hydrant;
      rect(ctx, -4, -1.5, 8, 2.4, rng, 0.2);
      paint(ctx, shade(red, 0.75), 0.7);
      rect(ctx, -2.8, -10, 5.6, 9, rng, 0.3);
      paint(ctx, red, 0.9);
      blob(ctx, 0, -10.5, 3, 2.2, rng, 0.1, 8);
      paint(ctx, red, 0.8);
      rect(ctx, -4.6, -7.5, 1.8, 2.4, rng, 0.2);
      paint(ctx, shade(red, 0.85), 0.6);
      rect(ctx, 2.8, -7.5, 1.8, 2.4, rng, 0.2);
      paint(ctx, shade(red, 0.85), 0.6);
      ctx.fillStyle = PALETTE.mustard;
      ellipse(ctx, 0, -6, 1.1, 1.1);
      ctx.fill();
    },
  }),

  mailbox: (def, v) => ({
    x0: -7,
    y0: -18,
    x1: 12,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 12, 4, rng);
      const blue = v ? '#2F5A72' : PALETTE.mailbox;
      stroke(ctx, [0, -1, 0, -8], 1.6, '#5A4E44', rng, 0.1);
      rect(ctx, -4.5, -16, 9, 8, rng, 0.25);
      paint(ctx, blue, 0.85);
      rect(ctx, -3.2, -14.5, 6.4, 3.2, rng, 0.15);
      paint(ctx, shade(blue, 0.75), 0.6);
      ctx.fillStyle = PALETTE.mustard;
      ellipse(ctx, 3.2, -12.2, 1.2, 1.2);
      ctx.fill();
      stroke(ctx, [4.5, -12, 7, -14], 1.1, '#C0453A', rng, 0.1);
    },
  }),

  cafe: (def, v) => ({
    x0: -11,
    y0: -12,
    x1: 14,
    y1: 7,
    draw(ctx, rng) {
      boxShadow(ctx, 14, 14, 6, rng);
      const cloth = [PALETTE.cafe, '#F2E8D8', '#D9CDB8'][v];
      const topY = -5.2;
      ellipse(ctx, 0, topY, 7.2, 3.6);
      paint(ctx, cloth, 0.85);
      stroke(ctx, [0, topY, 0, -0.6], 1.2, '#5A4E44', rng, 0.1);
      const seat = '#6E533E';
      rect(ctx, -9.2, topY + 1.2, 3.8, 2.4, rng, 0.2);
      paint(ctx, seat, 0.7);
      rect(ctx, 5.4, topY + 1.2, 3.8, 2.4, rng, 0.2);
      paint(ctx, seat, 0.7);
      stroke(ctx, [-7.4, topY + 3.4, -7.4, -0.4], 1, '#3E3833', rng, 0.1);
      stroke(ctx, [7.2, topY + 3.4, 7.2, -0.4], 1, '#3E3833', rng, 0.1);
      if (v === 0) {
        ellipse(ctx, 0, topY - 1.4, 1.3, 1);
        paint(ctx, '#8B6548', 0.6);
      } else if (v === 1) {
        ctx.fillStyle = PALETTE.awning;
        ellipse(ctx, -1.5, topY - 0.8, 1, 0.8);
        ctx.fill();
        ellipse(ctx, 1.6, topY - 0.8, 1, 0.8);
        ctx.fill();
      }
    },
  }),

  person: (def, v) => ({
    x0: -8,
    y0: v % 10 === 8 ? -26 : -21,
    x1: 14,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 18, 4.2, rng);
      const skin = PALETTE.person[v % 4];
      const shirt = PALETTE.shirt[v % 5];
      const pants = ['#4A4038', '#3D5A6A', '#5A4A3A', '#6B5A48'][(v + 1) % 4];
      const hairC = ['#2A241F', '#6B4E38', '#B88A3A', '#4A4038', '#8F4F3C'][(v * 3) % 5];
      // legs
      stroke(ctx, [-1.4, -6.5, -1.6, -0.6], 1.9, pants, rng, 0.2);
      stroke(ctx, [1.4, -6.5, 1.7, -0.6], 1.9, pants, rng, 0.2);
      ctx.fillStyle = INK;
      ellipse(ctx, -1.8, -0.4, 1.3, 0.7);
      ctx.fill();
      ellipse(ctx, 1.9, -0.4, 1.3, 0.7);
      ctx.fill();
      // torso (dress silhouette on some)
      if (v % 5 === 3) {
        poly(ctx, [-2.4, -13.5, 2.4, -13.5, 3.8, -5.5, -3.8, -5.5], rng, 0.3);
      } else {
        rect(ctx, -3, -13.5, 6, 7.4, rng, 0.35);
      }
      paint(ctx, shirt, 0.8);
      // arms
      stroke(ctx, [-3, -12.5, -4.2, -8.5, -3.6, -6.8], 1.2, shade(shirt, 0.85), rng, 0.2);
      stroke(ctx, [3, -12.5, 4.1, -8.6, 3.7, -6.8], 1.2, shade(shirt, 0.85), rng, 0.2);
      // head + hair
      ellipse(ctx, 0, -16, 2.8, 2.9);
      paint(ctx, skin, 0.7);
      ctx.fillStyle = hairC;
      ctx.beginPath();
      ctx.ellipse(0, -17, 3, 2.1, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      const q = v % 10;
      if (q === 0) {
        poly(ctx, [-3.6, -17.6, 3.6, -17.6, 2.4, -20, -2.4, -20], rng, 0.2);
        paint(ctx, PALETTE.brick, 0.6);
      } else if (q === 1) {
        rect(ctx, 3.2, -11, 3, 4, rng, 0.2);
        paint(ctx, PALETTE.awning, 0.6);
      } else if (q === 2) {
        stroke(ctx, [-3, -13, 0, -12, 3, -13], 1.4, PALETTE.mustard, rng, 0.1);
      } else if (q === 4) {
        stroke(ctx, [4, -8, 5, -19], 0.7, INK, rng, 0.1);
        ctx.beginPath();
        ctx.moveTo(-1, -19);
        ctx.quadraticCurveTo(5, -25, 11, -19);
        ctx.closePath();
        paint(ctx, PALETTE.awningAlt, 0.7);
      } else if (q === 5) {
        rect(ctx, -5, -12.5, 2.4, 5, rng, 0.2);
        paint(ctx, PALETTE.wood, 0.6);
      } else if (q === 6) {
        // dog on a lead
        stroke(ctx, [3.6, -7, 7, -3.5], 0.5, INK, rng, 0.1);
        blob(ctx, 8.5, -2.4, 2.6, 1.6, rng, 0.1, 8);
        paint(ctx, '#B88A5A', 0.6);
        ellipse(ctx, 10.6, -3.6, 1.2, 1.1);
        paint(ctx, '#B88A5A', 0.5);
      } else if (q === 7) {
        rect(ctx, -2.5, -12.8, 5, 6, rng, 0.2);
        paint(ctx, '#EDE4D4', 0.5);
      } else if (q === 8) {
        stroke(ctx, [4, -8, 4, -21], 0.5, INK, rng, 0.1);
        ellipse(ctx, 4, -22.5, 2, 2.4);
        paint(ctx, PALETTE.mustard, 0.6);
      }
    },
  }),

  planter: (def, v) => ({
    x0: -10,
    y0: -16,
    x1: 16,
    y1: 8,
    draw(ctx, rng) {
      boxShadow(ctx, 16, 10, 8, rng);
      const f = faces(10, 7);
      const pot = ['#A8644A', PALETTE.wood, '#8A8378'][v];
      rect(ctx, -8, f.bt, 16, f.ft - f.bt, rng, 0.3);
      paint(ctx, shade(pot, 1.12), 0.7);
      rect(ctx, -8, f.ft, 16, f.fb - f.ft, rng, 0.3);
      paint(ctx, pot, 0.8);
      const leaf = v === 2 ? '#5E8A52' : PALETTE.leaf;
      blob(ctx, -3, f.ft - 3, 5, 4, rng, 0.25, 10);
      paint(ctx, leaf, 0.8);
      blob(ctx, 3.5, f.ft - 4, 5, 4.4, rng, 0.25, 10);
      paint(ctx, shade(leaf, 1.12), 0.8);
      if (v === 0) {
        const blooms = [PALETTE.awningAlt, PALETTE.mustard, '#E8DCC8'];
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = blooms[i % 3];
          ellipse(ctx, -6 + rng() * 12, f.ft - 7 + rng() * 5, 1, 1);
          ctx.fill();
        }
      }
    },
  }),

  bike: (def, v) => ({
    x0: -15,
    y0: -14,
    x1: 20,
    y1: 6,
    draw(ctx, rng) {
      ctx.fillStyle = SHADOW;
      blob(ctx, 4, 1.5, 15, 3, rng, 0.1, 10);
      ctx.fill();
      const frame = ['#3D6B8A', '#8F4F3C', '#4F7A62'][v];
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = INK;
      ellipse(ctx, -8, -4.5, 4.4, 4.4);
      ctx.stroke();
      ellipse(ctx, 8, -4.5, 4.4, 4.4);
      ctx.stroke();
      stroke(ctx, [-8, -4.5, -2, -4.5, 3, -10.5, -4.5, -10.5, -8, -4.5], 1.3, frame, rng, 0.2);
      stroke(ctx, [-2, -4.5, -4.5, -10.5], 1.3, frame, rng, 0.2);
      stroke(ctx, [8, -4.5, 3, -10.5, 3.6, -12.5, 6, -12.6], 1.3, frame, rng, 0.2);
      stroke(ctx, [-5.8, -11.6, -3.2, -11.6], 1.6, INK, rng, 0.1);
      if (v === 0) {
        rect(ctx, 5.5, -12.6, 5, 3.6, rng, 0.2);
        paint(ctx, PALETTE.awningGold, 0.6);
      }
    },
  }),

  bench: (def, v) => ({
    x0: -18,
    y0: -16,
    x1: 24,
    y1: 8,
    draw(ctx, rng) {
      boxShadow(ctx, 30, 10, 7, rng);
      const wood = v ? '#7A5E48' : PALETTE.bench;
      // backrest (behind)
      const by = -4 * T;
      rect(ctx, -14.5, by - 14 * HS, 29, 6 * HS, rng, 0.3);
      paint(ctx, wood, 0.8);
      stroke(ctx, [-14, by - 11.5 * HS, 14, by - 11.5 * HS], 0.4, INK, rng, 0.2);
      // seat top
      const s = faces(10, 6);
      rect(ctx, -15, s.bt, 30, s.ft - s.bt, rng, 0.3);
      paint(ctx, shade(wood, 1.15), 0.8);
      stroke(ctx, [-14, (s.bt + s.ft) / 2, 14, (s.bt + s.ft) / 2], 0.4, INK, rng, 0.2);
      rect(ctx, -15, s.ft, 30, 1.4, rng, 0.2);
      paint(ctx, shade(wood, 0.8), 0.6);
      // legs + iron arms
      stroke(ctx, [-13, s.ft + 1.4, -13, s.fb], 1.2, '#3E3833', rng, 0.1);
      stroke(ctx, [13, s.ft + 1.4, 13, s.fb], 1.2, '#3E3833', rng, 0.1);
      stroke(ctx, [-14.6, s.ft, -14.6, by - 9 * HS], 1, '#3E3833', rng, 0.1);
      stroke(ctx, [14.6, s.ft, 14.6, by - 9 * HS], 1, '#3E3833', rng, 0.1);
    },
  }),

  kiosk: (def, v) => {
    const w = 40;
    const d = 28;
    return {
      x0: -26,
      y0: -36,
      x1: 38,
      y1: 18,
      draw(ctx, rng) {
        boxShadow(ctx, w + 4, d, 26, rng);
        const canopy = [PALETTE.awningAlt, PALETTE.awning, PALETTE.awningGold, '#7A5A6A', '#5A7A8A'][v];
        const f = faces(d, 12);
        // counter top + goods
        rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.3);
        paint(ctx, '#C9AE88', 0.8);
        const goods = [
          [PALETTE.brick, PALETTE.mustard, '#7A8B5C'],
          ['#E8DCC8', '#C8A06A', '#B98A55'],
          [PALETTE.awningAlt, '#E0B0A0', PALETTE.mustard],
          ['#6B8FA3', '#E8DCC8', '#8A6B7A'],
          ['#7A8B5C', '#4F8A5A', PALETTE.brick],
        ][v];
        for (let i = 0; i < 14; i++) {
          ctx.fillStyle = goods[i % 3];
          ellipse(ctx, -w / 2 + 4 + rng() * (w - 8), f.ft - 2 - rng() * 5, 1.7, 1.3);
          ctx.fill();
          ctx.lineWidth = 0.35;
          ctx.strokeStyle = INK;
          ctx.stroke();
        }
        // counter front: planks + painted panel
        rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.3);
        paint(ctx, PALETTE.wood, 0.9);
        for (let i = 1; i < 5; i++) {
          stroke(ctx, [-w / 2 + i * 8, f.ft + 0.5, -w / 2 + i * 8, f.fb - 0.5], 0.4, INK, rng, 0.2);
        }
        rect(ctx, -9, f.ft + 2, 18, 5, rng, 0.2);
        paint(ctx, '#EDE4D4', 0.6);
        // posts
        const cz = 28;
        const cf = (d / 2 + 2) * T - cz * HS;
        stroke(ctx, [-w / 2 + 1, f.ft, -w / 2 + 1, cf], 1.2, '#4A3B2F', rng, 0.1);
        stroke(ctx, [w / 2 - 1, f.ft, w / 2 - 1, cf], 1.2, '#4A3B2F', rng, 0.1);
        // canopy top (striped)
        const cb = (-d / 2 - 1) * T - (cz + 3) * HS;
        poly(ctx, [-w / 2 - 3, cf, w / 2 + 3, cf, w / 2 + 1, cb, -w / 2 - 1, cb], rng, 0.3);
        paint(ctx, '#EDE4D4', 0.9);
        ctx.save();
        poly(ctx, [-w / 2 - 3, cf, w / 2 + 3, cf, w / 2 + 1, cb, -w / 2 - 1, cb], rng, 0);
        ctx.clip();
        ctx.fillStyle = canopy;
        for (let i = 0; i < 6; i += 2) {
          const x = -w / 2 - 3 + i * ((w + 6) / 6);
          ctx.fillRect(x, cb - 1, (w + 6) / 6, cf - cb + 2);
        }
        ctx.restore();
        poly(ctx, [-w / 2 - 3, cf, w / 2 + 3, cf, w / 2 + 1, cb, -w / 2 - 1, cb], rng, 0.3);
        paint(ctx, null, 0.9);
        // scalloped valance
        ctx.beginPath();
        const n = 6;
        const vw = (w + 6) / n;
        ctx.moveTo(-w / 2 - 3, cf);
        for (let i = 0; i < n; i++) {
          const x = -w / 2 - 3 + i * vw;
          ctx.quadraticCurveTo(x + vw / 2, cf + 4.5, x + vw, cf);
        }
        ctx.closePath();
        paint(ctx, canopy, 0.8);
      },
    };
  },

  tree: (def, v) => ({
    x0: -24,
    y0: -50,
    x1: 36,
    y1: 14,
    draw(ctx, rng) {
      const leaf = [PALETTE.leaf, '#4A7F50', '#3F6E4A', '#4F8A5A', '#6E9A5E', '#557F4E'][v];
      const light = shade(leaf, 1.25);
      const dark = shade(leaf, 0.72);
      ctx.fillStyle = SHADOW;
      blob(ctx, 11, 4, 17, 17 * T * 0.85, rng, 0.2, 12);
      ctx.fill();
      const trunk = v === 4 ? '#E6DED0' : PALETTE.trunk;
      if (v === 5) {
        poly(ctx, [-4, 0, -1, 0, -2.5, -16, -6, -17], rng, 0.3);
        paint(ctx, trunk, 0.8);
        poly(ctx, [1, 0, 4, 0, 6, -15, 3, -16], rng, 0.3);
        paint(ctx, trunk, 0.8);
      } else {
        poly(ctx, [-2.6, 0, 2.6, 0, 1.8, -16, -1.8, -16], rng, 0.3);
        paint(ctx, trunk, 0.8);
        if (v === 4) {
          for (let i = 0; i < 4; i++) {
            stroke(ctx, [-1.6, -3 - i * 3.5, 0.6, -3.6 - i * 3.5], 0.7, INK, rng, 0.2);
          }
        }
      }
      if (v === 2) {
        // pine tiers
        for (let i = 0; i < 3; i++) {
          const y = -14 - i * 9;
          const hw = 13 - i * 3.5;
          poly(ctx, [-hw, y, hw, y, 0, y - 15], rng, 0.8);
          paint(ctx, i % 2 ? leaf : dark, 1);
          ctx.save();
          poly(ctx, [-hw, y, hw, y, 0, y - 15], rng, 0);
          ctx.clip();
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = light;
          poly(ctx, [-hw, y, -hw * 0.2, y, 0, y - 15], rng, 0);
          ctx.fill();
          ctx.restore();
        }
        return;
      }
      if (v === 1) {
        blob(ctx, 0, -30, 9, 17, rng, 0.18, 14);
        paint(ctx, leaf, 1);
        blob(ctx, -2.5, -34, 5, 9, rng, 0.2, 10);
        ctx.fillStyle = light;
        ctx.globalAlpha = 0.7;
        ctx.fill();
        ctx.globalAlpha = 1;
        for (let i = 0; i < 7; i++) {
          const y = -20 - rng() * 22;
          stroke(ctx, [-3 + rng() * 6, y, -1 + rng() * 6, y - 1.6], 0.5, dark, rng, 0.2);
        }
        return;
      }
      const mounds =
        v === 5
          ? [
              [-6, -24, 9, 8],
              [6, -25, 9, 8],
              [0, -31, 10, 8],
            ]
          : [
              [-8, -23, 9, 8],
              [8, -23, 9, 8],
              [-4, -31, 10, 9],
              [5, -32, 9, 8.5],
              [0, -26, 11, 9],
            ];
      const rad = v === 4 ? 0.85 : 1;
      // outline silhouette first
      for (const m of mounds) {
        blob(ctx, m[0], m[1], m[2] * rad + 1, m[3] * rad + 1, rng, 0.2, 11);
        paint(ctx, INK, 0);
      }
      for (const m of mounds) {
        blob(ctx, m[0], m[1], m[2] * rad, m[3] * rad, rng, 0.2, 11);
        ctx.fillStyle = leaf;
        ctx.fill();
      }
      // under-shade + highlights
      ctx.save();
      ctx.beginPath();
      for (const m of mounds) ctx.ellipse(m[0], m[1], m[2] * rad, m[3] * rad, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = dark;
      ctx.globalAlpha = 0.75;
      blob(ctx, 5, -17, 16, 7, rng, 0.2, 10);
      ctx.fill();
      ctx.fillStyle = light;
      ctx.globalAlpha = 0.65;
      blob(ctx, -5, -32, 8, 5.5, rng, 0.25, 10);
      ctx.fill();
      blob(ctx, 6, -30, 4, 3, rng, 0.25, 8);
      ctx.fill();
      ctx.restore();
      for (let i = 0; i < 9; i++) {
        const x = -10 + rng() * 20;
        const y = -34 + rng() * 16;
        stroke(ctx, [x, y, x + 1.6, y - 1.3], 0.55, dark, rng, 0.2);
      }
      if (v === 3) {
        ctx.fillStyle = PALETTE.brick;
        for (let i = 0; i < 9; i++) {
          ellipse(ctx, -9 + rng() * 18, -34 + rng() * 15, 1.2, 1.2);
          ctx.fill();
        }
      }
    },
  }),

  car: (def, v, orient) => (orient === 'v' ? carV(v) : carH(v)),

  van: (def, v) => {
    const w = 68;
    const d = 30;
    return {
      x0: -38,
      y0: -32,
      x1: 52,
      y1: 22,
      draw(ctx, rng) {
        boxShadow(ctx, w, d, 22, rng);
        const body = ['#7A8B5C', '#E2D7C4', '#6B8FA3'][v];
        ctx.fillStyle = INK;
        ellipse(ctx, -20, 8.5, 5, 4);
        ctx.fill();
        ellipse(ctx, 21, 8.5, 5, 4);
        ctx.fill();
        // cargo box
        const f = faces(d, 24);
        rect(ctx, -w / 2, f.bt, w - 16, f.ft - f.bt, rng, 0.4);
        paint(ctx, shade(body, 1.1), 0.9);
        rect(ctx, -w / 2, f.ft, w - 16, f.fb - f.ft - 1, rng, 0.4);
        paint(ctx, body, 1);
        // cab
        const c = faces(d, 16);
        poly(ctx, [w / 2 - 16, c.bt, w / 2 - 4, c.bt, w / 2, c.ft + 3, w / 2 - 16, c.ft], rng, 0.3);
        paint(ctx, shade(body, 1.1), 0.9);
        rect(ctx, w / 2 - 16, c.ft, 16, c.fb - c.ft - 1, rng, 0.3);
        paint(ctx, body, 0.9);
        windowPane(ctx, w / 2 - 13, c.ft + 1.5, 9, 6, rng, body);
        // side livery — painted shapes, no text
        const stripe = [PALETTE.mustard, PALETTE.awningAlt, '#E8DCC8'][v];
        rect(ctx, -w / 2 + 2, f.ft + 8, w - 20, 3, rng, 0.2);
        paint(ctx, stripe, 0.5);
        if (v === 0) {
          blob(ctx, -14, f.ft + 4.5, 6, 3, rng, 0.15, 10);
          paint(ctx, '#D2B07C', 0.7);
          stroke(ctx, [-17, f.ft + 3.5, -16, f.ft + 5.5], 0.6, INK, rng, 0.1);
          stroke(ctx, [-13, f.ft + 3.5, -12, f.ft + 5.5], 0.6, INK, rng, 0.1);
        } else if (v === 1) {
          rect(ctx, -18, f.ft + 2, 10, 6, rng, 0.2);
          paint(ctx, '#EDE4D4', 0.6);
          stroke(ctx, [-18, f.ft + 2, -13, f.ft + 5.5, -8, f.ft + 2], 0.6, INK, rng, 0.1);
        } else {
          for (let i = 0; i < 3; i++) {
            ellipse(ctx, -18 + i * 6, f.ft + 4.5, 2.2, 2.2);
            paint(ctx, PALETTE.awningAlt, 0.5);
          }
        }
        ctx.fillStyle = PALETTE.mustard;
        rect(ctx, w / 2 - 2.5, c.fb - 6, 2, 2.4, rng, 0.1);
        ctx.fill();
      },
    };
  },

  hay: (def, v) => ({
    x0: -14,
    y0: -18,
    x1: 18,
    y1: 10,
    draw(ctx, rng) {
      blobShadow(ctx, 20, 12, rng);
      const straw = ['#C9AE6A', '#B8964E', '#D4BC7A'][v];
      for (let i = 0; i < 3; i++) {
        const y = -i * 5;
        rect(ctx, -11 + i * 0.6, y - 4, 20 - i * 1.2, 6, rng, 0.35);
        paint(ctx, shade(straw, 1 - i * 0.08), 0.9);
        for (let k = 0; k < 4; k++) {
          stroke(ctx, [-8 + k * 5, y - 3, -6 + k * 5, y + 1], 0.5, shade(straw, 0.7), rng, 0.2);
        }
      }
    },
  }),

  sheep: (def, v) => ({
    x0: -12,
    y0: -16,
    x1: 14,
    y1: 8,
    draw(ctx, rng) {
      blobShadow(ctx, 16, 9, rng);
      const wool = ['#EDE6D8', '#E2D8C6', '#D6CBB8'][v];
      blob(ctx, 0, -6, 9, 6.5, rng, 0.25, 10);
      paint(ctx, wool, 1);
      blob(ctx, -7, -8, 4.5, 4, rng, 0.2, 8);
      paint(ctx, shade(wool, 0.95), 0.8);
      // head
      ellipse(ctx, 8, -7, 3.2, 2.8);
      paint(ctx, '#3E3833', 0.7);
      ctx.fillStyle = '#EADFB8';
      ellipse(ctx, 9.2, -7.4, 0.7, 0.7);
      ctx.fill();
      // legs
      for (const x of [-5, -1, 3, 6]) {
        stroke(ctx, [x, 0, x + (rng() - 0.5), 4], 1.3, '#3E3833', rng, 0.1);
      }
    },
  }),

  crate: (def, v) => ({
    x0: -12,
    y0: -16,
    x1: 16,
    y1: 10,
    draw(ctx, rng) {
      const w = 18;
      const d = 16;
      const H = 14;
      boxShadow(ctx, w, d, H, rng);
      const wood = ['#8B6548', '#A07A52', '#6E533E'][v];
      const f = faces(d, H);
      rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.3);
      paint(ctx, shade(wood, 1.12), 0.9);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.3);
      paint(ctx, wood, 1);
      stroke(ctx, [-w / 2 + 2, f.ft + 2, w / 2 - 2, f.fb - 2], 0.7, shade(wood, 0.7), rng, 0.15);
      stroke(ctx, [w / 2 - 2, f.ft + 2, -w / 2 + 2, f.fb - 2], 0.7, shade(wood, 0.7), rng, 0.15);
      for (let i = 1; i < 3; i++) {
        stroke(ctx, [-w / 2 + 1, f.ft + i * 3.5, w / 2 - 1, f.ft + i * 3.5], 0.55, INK, rng, 0.15);
      }
    },
  }),

  fencepost: (def, v) => ({
    x0: -5,
    y0: -18,
    x1: 8,
    y1: 6,
    draw(ctx, rng) {
      blobShadow(ctx, 6, 4, rng);
      const post = v ? '#8B6548' : '#EDE4D4';
      rect(ctx, -2, -14, 4, 16, rng, 0.2);
      paint(ctx, post, 0.9);
      stroke(ctx, [-5, -10, 5, -10], 1.4, post, rng, 0.1);
      stroke(ctx, [-5, -5, 5, -5], 1.4, post, rng, 0.1);
    },
  }),

  tractor: (def, v) => ({
    x0: -34,
    y0: -30,
    x1: 40,
    y1: 18,
    draw(ctx, rng) {
      const w = 58;
      const d = 28;
      boxShadow(ctx, w, d, 22, rng);
      const body = v ? '#6B8FA3' : '#C4785A';
      const f = faces(d, 14);
      ctx.fillStyle = INK;
      ellipse(ctx, -16, f.fb + 1, 8, 6.5);
      ctx.fill();
      ellipse(ctx, 18, f.fb + 1, 5.5, 4.5);
      ctx.fill();
      rect(ctx, -w / 2 + 4, f.bt, w - 18, f.ft - f.bt, rng, 0.35);
      paint(ctx, shade(body, 1.1), 0.9);
      rect(ctx, -w / 2 + 4, f.ft, w - 18, f.fb - f.ft, rng, 0.35);
      paint(ctx, body, 1);
      const c = faces(18, 12, 4);
      rect(ctx, 4, c.ft, 18, c.fb - c.ft, rng, 0.3);
      paint(ctx, shade(body, 0.92), 0.9);
      windowPane(ctx, 8, c.ft + 1.5, 10, 6, rng, body);
      rect(ctx, -w / 2 + 6, f.ft + 2, 10, 6, rng, 0.2);
      paint(ctx, PALETTE.mustard, 0.7);
    },
  }),

  silo: (def, v) => ({
    x0: -28,
    y0: -100,
    x1: 36,
    y1: 20,
    draw(ctx, rng) {
      blobShadow(ctx, 40, 24, rng);
      const body = v ? '#B8C4C0' : '#D2BC98';
      const H = 88;
      // cylinder facade
      rect(ctx, -20, -H * HS + 8, 40, H * HS - 4, rng, 0.4);
      paint(ctx, body, 1.1);
      wash(ctx, shade(body, 0.82), 0.25, -20, -H * HS + 8, 40, H * HS - 4, rng, 3);
      for (let i = 0; i < 5; i++) {
        stroke(ctx, [-18, -12 - i * 14, 18, -12 - i * 14], 0.55, shade(body, 0.7), rng, 0.15);
      }
      // dome
      ctx.beginPath();
      ctx.ellipse(0, -H * HS + 8, 22, 12, 0, Math.PI, 0);
      ctx.closePath();
      paint(ctx, shade(body, 1.12), 1);
      // ladder
      stroke(ctx, [16, -4, 16, -H * HS + 18], 1.2, INK, rng, 0.1);
      for (let i = 0; i < 8; i++) {
        stroke(ctx, [13, -8 - i * 10, 19, -8 - i * 10], 0.7, INK, rng, 0.1);
      }
    },
  }),

  boat: (def, v) => ({
    x0: -30,
    y0: -22,
    x1: 34,
    y1: 12,
    draw(ctx, rng) {
      blobShadow(ctx, 42, 14, rng);
      const hull = ['#5A7A8A', '#C4785A', '#7A8B5C'][v];
      poly(ctx, [-24, 2, 24, 2, 18, 8, -18, 8], rng, 0.3);
      paint(ctx, hull, 1);
      poly(ctx, [-20, 2, 16, 2, 10, -6, -14, -6], rng, 0.3);
      paint(ctx, shade(hull, 1.15), 0.9);
      stroke(ctx, [0, -6, 0, -18], 1.4, '#6B4E38', rng, 0.1);
      poly(ctx, [0, -18, 14, -8, 0, -8], rng, 0.25);
      paint(ctx, '#EDE4D4', 0.8);
    },
  }),

  flats: (def, v) => flatsSpec(v),
  warehouse: (def, v) => warehouseSpec(v),
  school: (def, v) => schoolSpec(v),
  hospital: (def, v) => hospitalSpec(v),
  church: (def, v) => churchSpec(v),
  skyscraper: (def, v) => skyscraperSpec(v),
  house: (def, v) => houseSpec(v),
  shop: (def, v, orient, sign) => shopSpec(v, sign),
  building: (def, v, orient, sign) => buildingSpec(v, sign),
};

function carH(v) {
  const w = 56;
  const d = 26;
  return {
    x0: -32,
    y0: -24,
    x1: 44,
    y1: 18,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, 14, rng);
      const body = PALETTE.carBody[v % 5];
      const f = faces(d, 10);
      ctx.fillStyle = INK;
      ellipse(ctx, -17, f.fb + 0.4, 4.6, 3.6);
      ctx.fill();
      ellipse(ctx, 17, f.fb + 0.4, 4.6, 3.6);
      ctx.fill();
      const pickup = v === 5;
      // body top
      rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.4);
      paint(ctx, shade(body, 1.14), 0.9);
      // body side
      poly(ctx, [-w / 2, f.ft, w / 2, f.ft, w / 2 - 1, f.fb - 1, -w / 2 + 1, f.fb - 1], rng, 0.4);
      paint(ctx, body, 1);
      stroke(ctx, [-w / 2 + 2, f.ft + 3, w / 2 - 2, f.ft + 3], 0.4, shade(body, 0.7), rng, 0.2);
      // wheel arches
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.ellipse(-17, f.fb - 0.6, 5, 3.4, 0, Math.PI, 0);
      ctx.ellipse(17, f.fb - 0.6, 5, 3.4, 0, Math.PI, 0);
      ctx.fill();
      // cabin
      const cx0 = pickup ? 4 : v === 2 ? -14 : -12;
      const cx1 = pickup ? 22 : v === 3 ? 10 : 14;
      const cb = faces(18, 8, 0);
      const zb = f.ft;
      const zt = zb - 8 * HS;
      poly(ctx, [cx0, zb, cx1, zb, cx1 - 4, zt, cx0 + 4, zt], rng, 0.3);
      paint(ctx, shade(body, 0.95), 0.9);
      const wy0 = zt + 1;
      const wy1 = zb - 1;
      poly(ctx, [cx0 + 4.2, wy0, (cx0 + cx1) / 2 - 0.6, wy0, (cx0 + cx1) / 2 - 0.6, wy1, cx0 + 1.8, wy1], rng, 0.2);
      paint(ctx, PALETTE.window, 0.6);
      poly(ctx, [(cx0 + cx1) / 2 + 0.6, wy0, cx1 - 4.2, wy0, cx1 - 1.8, wy1, (cx0 + cx1) / 2 + 0.6, wy1], rng, 0.2);
      paint(ctx, PALETTE.window, 0.6);
      // roof
      rect(ctx, cx0 + 4, zt - (cb.ft - cb.bt) + 2, cx1 - cx0 - 8, cb.ft - cb.bt - 2, rng, 0.3);
      paint(ctx, shade(body, 1.22), 0.8);
      if (pickup) {
        for (let i = 0; i < 3; i++) {
          rect(ctx, -22 + i * 7, f.ft - 9, 6, 5, rng, 0.2);
          paint(ctx, PALETTE.wood, 0.5);
        }
      }
      ctx.fillStyle = '#EADFB8';
      rect(ctx, w / 2 - 3, f.ft + 1.5, 2.4, 2.6, rng, 0.1);
      ctx.fill();
      ctx.fillStyle = PALETTE.awningAlt;
      rect(ctx, -w / 2 + 0.6, f.ft + 1.5, 2.2, 2.4, rng, 0.1);
      ctx.fill();
    },
  };
}

function carV(v) {
  const w = 26;
  const d = 52;
  return {
    x0: -17,
    y0: -32,
    x1: 26,
    y1: 24,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, 14, rng);
      const body = PALETTE.carBody[v % 5];
      const f = faces(d, 10);
      ctx.fillStyle = INK;
      rect(ctx, -w / 2 - 0.5, f.fb - 4, 4, 5.5, rng, 0.2);
      ctx.fill();
      rect(ctx, w / 2 - 3.5, f.fb - 4, 4, 5.5, rng, 0.2);
      ctx.fill();
      rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.4);
      paint(ctx, shade(body, 1.14), 0.9);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft - 1, rng, 0.4);
      paint(ctx, body, 1);
      // grille + lamps
      rect(ctx, -5, f.ft + 3, 10, 3, rng, 0.2);
      paint(ctx, shade(body, 0.7), 0.5);
      ctx.fillStyle = '#EADFB8';
      ellipse(ctx, -9, f.ft + 3.5, 1.8, 1.4);
      ctx.fill();
      ellipse(ctx, 9, f.ft + 3.5, 1.8, 1.4);
      ctx.fill();
      // cabin: windshield face + roof
      const cy = v === 2 ? -6 : -3;
      const c = faces(26, 8, cy);
      const zb = c.fb - 10 * HS + 8 * HS;
      const base = (cy + 13) * T - 10 * HS;
      const top = base - 8 * HS;
      poly(ctx, [-11, base, 11, base, 8.5, top, -8.5, top], rng, 0.3);
      paint(ctx, PALETTE.window, 0.8);
      stroke(ctx, [-6, base - 0.8, -2, top + 0.8], 0.6, '#E4EEF0', rng, 0.1);
      const rt = (cy - 13) * T - 18 * HS;
      rect(ctx, -8.5, rt, 17, top - rt, rng, 0.3);
      paint(ctx, shade(body, 1.22), 0.8);
      void zb;
    },
  };
}

function flatsSpec(v) {
  const w = 108;
  const d = 72;
  const H = [88, 96, 104, 112, 120][v];
  const walls = ['#C4A890', '#B86B52', '#D6CCB8', '#A9B5B6', '#B97A5E'];
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 6,
    y0: -(H + 18) * HS - 8,
    x1: w / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = walls[v];
      const f = faces(d, H);
      flatRoof(ctx, rng, w, f);
      // water tank / terrace rail
      if (v % 2 === 0) {
        rect(ctx, 18, f.bt + 4, 16, 12, rng, 0.25);
        paint(ctx, '#8A6B4A', 0.85);
        ellipse(ctx, 26, f.bt + 4, 8, 3);
        paint(ctx, '#A07F5C', 0.7);
      } else {
        stroke(ctx, [-w / 2 + 4, f.ft - 2, w / 2 - 4, f.ft - 2], 1.2, INK, rng, 0.15);
        for (let i = 0; i < 9; i++) {
          stroke(ctx, [-w / 2 + 6 + i * 12, f.ft - 2, -w / 2 + 6 + i * 12, f.ft - 8], 0.8, INK, rng, 0.1);
        }
      }
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.15);
      wash(ctx, shade(wall, 0.84), 0.22, -w / 2, f.ft, w, f.fb - f.ft, rng, 3);
      const rows = 4 + (v % 3);
      const cols = 5;
      const top = f.ft + 6;
      const bottom = f.fb - 16;
      const rowH = (bottom - top) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wx = -w / 2 + 8 + c * ((w - 16) / cols);
          const wy = top + r * rowH + 1;
          const ww = (w - 16) / cols - 6;
          const wh = rowH - 5;
          windowPane(ctx, wx, wy, ww, wh * 0.7, rng, wall);
          // balcony slab
          rect(ctx, wx - 1, wy + wh * 0.7, ww + 2, 2.4, rng, 0.2);
          paint(ctx, '#C9BFAE', 0.6);
          stroke(ctx, [wx - 1, wy + wh * 0.7, wx - 1, wy + wh * 0.7 - 4, wx + ww + 1, wy + wh * 0.7 - 4, wx + ww + 1, wy + wh * 0.7], 0.55, INK, rng, 0.1);
        }
      }
      rect(ctx, -10, f.fb - 18, 20, 16, rng, 0.3);
      paint(ctx, PALETTE.wood, 0.9);
      rect(ctx, -w / 2, f.fb - 2.2, w, 2.2, rng, 0.25);
      paint(ctx, shade(wall, 0.7), 0.6);
    },
  };
}

function warehouseSpec(v) {
  const w = 150;
  const d = 90;
  const H = 48;
  const walls = ['#B8A890', '#A89F90', '#C4B49A'];
  const f0 = faces(d, H);
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 8,
    y0: Math.floor(f0.bt - 34),
    x1: w / 2 + Math.ceil(sh.dx) + 10,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = walls[v];
      const f = faces(d, H);
      // sawtooth / low pitch roof
      rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.5);
      paint(ctx, '#9E968A', 1);
      for (let i = 0; i < 4; i++) {
        const x = -w / 2 + 10 + i * 34;
        poly(ctx, [x, f.ft, x + 16, f.bt + 4, x + 32, f.ft], rng, 0.3);
        paint(ctx, shade('#9E968A', 1.1), 0.7);
      }
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.1);
      // loading bays
      for (let i = 0; i < 4; i++) {
        const x = -w / 2 + 14 + i * 34;
        rect(ctx, x, f.fb - 22, 22, 20, rng, 0.25);
        paint(ctx, '#3E3833', 0.85);
        rect(ctx, x + 2, f.fb - 20, 18, 8, rng, 0.2);
        paint(ctx, PALETTE.windowDark, 0.5);
      }
      // chimney
      rect(ctx, w / 2 - 22, f.bt - 28, 10, 34, rng, 0.25);
      paint(ctx, '#6E675D', 0.9);
      // crane arm silhouette
      if (v === 1) {
        stroke(ctx, [-10, f.bt - 4, 50, f.bt - 22], 2.2, '#4E463F', rng, 0.15);
        stroke(ctx, [50, f.bt - 22, 50, f.ft + 10], 1.4, '#4E463F', rng, 0.1);
      }
    },
  };
}

function schoolSpec(v) {
  const w = 130;
  const d = 90;
  const H = 56;
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 6,
    y0: -86,
    x1: w / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = v ? '#D6CCB8' : '#E2D3B8';
      const f = faces(d, H);
      flatRoof(ctx, rng, w, f);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.1);
      // central clock pediment
      poly(ctx, [-28, f.ft, 28, f.ft, 0, f.ft - 18], rng, 0.3);
      paint(ctx, shade(wall, 1.08), 0.9);
      ellipse(ctx, 0, f.ft - 6, 6, 6);
      paint(ctx, '#F2EBE0', 0.8);
      stroke(ctx, [0, f.ft - 6, 0, f.ft - 9], 0.7, INK, rng, 0.05);
      stroke(ctx, [0, f.ft - 6, 3, f.ft - 6], 0.7, INK, rng, 0.05);
      for (let c = 0; c < 6; c++) {
        windowPane(ctx, -w / 2 + 10 + c * 20, f.ft + 14, 14, 16, rng, wall);
      }
      rect(ctx, -12, f.fb - 20, 24, 18, rng, 0.25);
      paint(ctx, PALETTE.awning, 0.9);
      // yard flag
      stroke(ctx, [w / 2 - 16, f.fb - 4, w / 2 - 16, f.ft + 8], 1.3, '#6B4E38', rng, 0.1);
      rect(ctx, w / 2 - 16, f.ft + 8, 12, 8, rng, 0.2);
      paint(ctx, PALETTE.awningAlt, 0.7);
    },
  };
}

function hospitalSpec(v) {
  const w = 140;
  const d = 100;
  const H = 72;
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 6,
    y0: -110,
    x1: w / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = v ? '#D9E0DC' : '#E8DFD0';
      const f = faces(d, H);
      flatRoof(ctx, rng, w, f);
      // helipad
      ellipse(ctx, 0, (f.bt + f.ft) / 2, 16, 8);
      paint(ctx, '#C9BFAE', 0.7);
      stroke(ctx, [-8, (f.bt + f.ft) / 2, 8, (f.bt + f.ft) / 2], 1.4, PALETTE.awningAlt, rng, 0.1);
      stroke(ctx, [0, (f.bt + f.ft) / 2 - 5, 0, (f.bt + f.ft) / 2 + 5], 1.4, PALETTE.awningAlt, rng, 0.1);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.15);
      // red cross plaque
      rect(ctx, -14, f.ft + 6, 28, 18, rng, 0.25);
      paint(ctx, '#F2EBE0', 0.9);
      rect(ctx, -3, f.ft + 8, 6, 14, rng, 0.15);
      paint(ctx, PALETTE.awningAlt, 0.8);
      rect(ctx, -8, f.ft + 12, 16, 6, rng, 0.15);
      paint(ctx, PALETTE.awningAlt, 0.8);
      const rows = 3;
      const cols = 6;
      const top = f.ft + 30;
      const bottom = f.fb - 18;
      const rowH = (bottom - top) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wx = -w / 2 + 10 + c * ((w - 20) / cols);
          windowPane(ctx, wx, top + r * rowH, (w - 20) / cols - 7, rowH - 5, rng, wall);
        }
      }
      rect(ctx, -16, f.fb - 18, 32, 16, rng, 0.25);
      paint(ctx, '#5A7A8A', 0.9);
    },
  };
}

function churchSpec(v) {
  const w = 80;
  const d = 100;
  const H = 56;
  const spire = v ? 70 : 90;
  const ridge = -(H + 22) * HS;
  const sh = shadowExt(H + 20);
  return {
    x0: -w / 2 - 8,
    y0: Math.floor(ridge - spire * HS - 14),
    x1: w / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H + 20, rng);
      const wall = v ? '#D6CCB8' : '#E8DCC8';
      const f = faces(d, H);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.45);
      paint(ctx, wall, 1.1);
      // nave windows
      for (const x of [-22, 0, 22]) {
        ctx.beginPath();
        ctx.moveTo(x - 6, f.ft + 28);
        ctx.lineTo(x - 6, f.ft + 10);
        ctx.arc(x, f.ft + 10, 6, Math.PI, 0);
        ctx.lineTo(x + 6, f.ft + 28);
        ctx.closePath();
        paint(ctx, PALETTE.window, 0.8);
      }
      rect(ctx, -8, f.fb - 20, 16, 18, rng, 0.25);
      paint(ctx, PALETTE.wood, 0.9);
      // pitched roof
      const ridge = -(H + 22) * HS;
      pitchedRoof(ctx, rng, w, d, 4, f.ft + 2, ridge, f.bt, '#7A5548', false);
      // tower + spire
      rect(ctx, -12, ridge - spire * HS + 20, 24, spire * HS - 8, rng, 0.35);
      paint(ctx, shade(wall, 0.95), 1);
      windowPane(ctx, -5, ridge - 10, 10, 12, rng, wall);
      poly(ctx, [-16, ridge - spire * HS + 22, 16, ridge - spire * HS + 22, 0, ridge - spire * HS - 8], rng, 0.3);
      paint(ctx, '#5E6E78', 1);
    },
  };
}

function skyscraperSpec(v) {
  // Several heights/shapes: glass tower, stepped art-deco, needle, slab, heli, crown.
  const profiles = [
    { w: 70, d: 70, H: 220, top: 'flat' },
    { w: 78, d: 64, H: 200, top: 'step' },
    { w: 56, d: 56, H: 260, top: 'needle' },
    { w: 86, d: 72, H: 180, top: 'tank' },
    { w: 64, d: 80, H: 240, top: 'heli' },
    { w: 74, d: 74, H: 210, top: 'crown' },
  ];
  const p = profiles[v % profiles.length];
  const { w, d, H, top } = p;
  const walls = ['#A9B5B6', '#D6CCB8', '#8FA3A8', '#C4B49A', '#B8C4C0', '#9AA8A0'];
  const tiers =
    top === 'step'
      ? [
          { h: 0.55, s: 1 },
          { h: 0.28, s: 0.78 },
          { h: 0.17, s: 0.55 },
        ]
      : top === 'crown'
        ? [
            { h: 0.78, s: 1 },
            { h: 0.22, s: 0.68 },
          ]
        : [{ h: 1, s: 1 }];
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 10,
    y0: -(H + 48) * HS - 4,
    x1: (w + 6) / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w + 6, d, H, rng);
      const wall = walls[v % walls.length];
      const glass = v % 2 === 0;
      let raised = 0;
      for (let ti = 0; ti < tiers.length; ti++) {
        const th = H * tiers[ti].h;
        const s = tiers[ti].s;
        const tw = w * s;
        const td = d * s;
        const f = faces(td, th, -raised);
        rect(ctx, -tw / 2, f.bt, tw, f.ft - f.bt, rng, 0.4);
        paint(ctx, glass ? '#8FA3A8' : '#BDAF98', 1);
        rect(ctx, -tw / 2, f.ft, tw, f.fb - f.ft, rng, 0.4);
        paint(ctx, wall, 1.15);
        wash(ctx, shade(wall, 0.82), 0.2, -tw / 2, f.ft, tw, f.fb - f.ft, rng, 3);
        const rows = Math.max(3, (th / 16) | 0);
        const cols = Math.max(3, (tw / 12) | 0);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const wx = -tw / 2 + 4 + c * ((tw - 8) / cols);
            const wy = f.ft + 3 + r * ((f.fb - f.ft - 6) / rows);
            const ww = (tw - 8) / cols - 3.5;
            const wh = (f.fb - f.ft - 6) / rows - 2.5;
            if (glass) {
              rect(ctx, wx, wy, ww, wh, rng, 0.12);
              paint(ctx, shade(PALETTE.window, 0.95 + (c % 2) * 0.08), 0.55);
            } else if (r % 2 === 0) {
              windowPane(ctx, wx, wy, ww, wh, rng, wall);
            }
          }
        }
        raised += th;
      }
      const tipY = -H * HS;
      if (top === 'needle') {
        stroke(ctx, [0, tipY + 8, 0, tipY - 36], 2.2, '#5E6E78', rng, 0.12);
        poly(ctx, [-6, tipY + 8, 6, tipY + 8, 0, tipY - 10], rng, 0.2);
        paint(ctx, '#7A5548', 0.9);
      } else if (top === 'tank') {
        rect(ctx, -12, tipY + 4, 18, 14, rng, 0.25);
        paint(ctx, '#8A6B4A', 0.85);
        ellipse(ctx, -3, tipY + 4, 9, 3.2);
        paint(ctx, '#A07F5C', 0.75);
      } else if (top === 'heli') {
        ellipse(ctx, 0, tipY + 10, 18, 8);
        paint(ctx, '#C9BFAE', 0.75);
        stroke(ctx, [-10, tipY + 10, 10, tipY + 10], 1.5, PALETTE.mustard, rng, 0.1);
        stroke(ctx, [0, tipY + 5, 0, tipY + 15], 1.5, PALETTE.mustard, rng, 0.1);
      } else if (top === 'crown' || top === 'step') {
        poly(ctx, [-w * 0.22, tipY + 6, w * 0.22, tipY + 6, 0, tipY - 16], rng, 0.25);
        paint(ctx, '#5E6E78', 1);
      } else {
        rect(ctx, -10, tipY + 2, 14, 10, rng, 0.2);
        paint(ctx, '#C9C1B3', 0.7);
      }
      const base = faces(d, 18);
      rect(ctx, -10, base.fb - 16, 20, 14, rng, 0.25);
      paint(ctx, glass ? '#5A7A8A' : PALETTE.wood, 0.9);
    },
  };
}

function houseSpec(v) {
  const w = 92;
  const d = 66;
  const H = 34;
  const R = 22;
  const walls = [PALETTE.plaster, '#B97A5E', '#E2D3B8', PALETTE.plasterAlt, '#D2BC98', '#B8C4C0'];
  const roofs = ['#A85A44', '#5E6E78', '#7A5548', '#B86B52', '#6E7A58', '#8A8378'];
  const style = ['gable', 'gable', 'hip', 'hip', 'dormer', 'flat'][v];
  return {
    x0: -w / 2 - 8,
    y0: -56,
    x1: w / 2 + 30,
    y1: d / 2 * T + 18,
    draw(ctx, rng) {
      boxShadow(ctx, w + 4, d, H + R * 0.6, rng);
      const wall = walls[v];
      const roof = roofs[v];
      const f = faces(d, H);
      const ov = 4;
      const ridge = -(H + R) * HS;
      // facade
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.1);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0);
      wash(ctx, shade(wall, 0.85), 0.25, -w / 2, f.ft, w, f.fb - f.ft, rng, 3);
      if (v === 1) {
        ctx.fillStyle = shade(wall, 0.82);
        for (let r = 0; r < 7; r++) {
          for (let c = 0; c < 14; c++) {
            if (rng() < 0.35) {
              ctx.fillRect(-w / 2 + 2 + c * 6.4 + (r % 2) * 3, f.ft + 2 + r * 3.2, 4, 1.2);
            }
          }
        }
      } else if (v === 4) {
        for (let y = f.ft + 3; y < f.fb - 1; y += 2.8) {
          stroke(ctx, [-w / 2 + 1, y, w / 2 - 1, y], 0.35, shade(wall, 0.7), rng, 0.3);
        }
      }
      // base plinth
      rect(ctx, -w / 2, f.fb - 2.2, w, 2.2, rng, 0.3);
      paint(ctx, shade(wall, 0.72), 0.6);
      // door + step
      const dx = v % 2 ? 14 : -8;
      rect(ctx, dx - 6, f.fb - 15, 12, 14, rng, 0.3);
      paint(ctx, [PALETTE.awning, PALETTE.wood, PALETTE.brick, '#5A7A9A', PALETTE.moss, PALETTE.wood][v], 1);
      rect(ctx, dx - 4, f.fb - 13, 8, 4, rng, 0.2);
      paint(ctx, PALETTE.windowDark, 0.5);
      ctx.fillStyle = PALETTE.mustard;
      ellipse(ctx, dx + 3.6, f.fb - 7.5, 0.8, 0.8);
      ctx.fill();
      rect(ctx, dx - 8, f.fb - 1.2, 16, 2.6, rng, 0.2);
      paint(ctx, '#C4B8A4', 0.6);
      // windows
      const wins = v % 2 ? [-32, -12] : [10, 30];
      for (const wx of wins) {
        windowPane(ctx, wx - 6, f.ft + 4, 12, 10, rng, wall);
        if (v === 0) {
          rect(ctx, wx - 9.5, f.ft + 3.6, 3, 10.8, rng, 0.2);
          paint(ctx, PALETTE.awning, 0.6);
          rect(ctx, wx + 6.5, f.ft + 3.6, 3, 10.8, rng, 0.2);
          paint(ctx, PALETTE.awning, 0.6);
        }
        if (v === 3 || v === 0) {
          rect(ctx, wx - 7, f.ft + 14, 14, 2.6, rng, 0.2);
          paint(ctx, PALETTE.wood, 0.5);
          const blooms = [PALETTE.awningAlt, PALETTE.mustard, '#E8DCC8', '#C45A4A'];
          for (let i = 0; i < 5; i++) {
            ctx.fillStyle = blooms[(i + v) % 4];
            ellipse(ctx, wx - 5 + i * 2.5, f.ft + 13.6, 1.1, 1.1);
            ctx.fill();
          }
        }
      }
      if (v === 2) {
        // porch hood over door
        poly(ctx, [dx - 10, f.fb - 15, dx + 10, f.fb - 15, dx + 8, f.fb - 20, dx - 8, f.fb - 20], rng, 0.3);
        paint(ctx, roof, 0.9);
        stroke(ctx, [dx - 9, f.fb - 15, dx - 9, f.fb - 1], 0.9, PALETTE.plaster, rng, 0.1);
        stroke(ctx, [dx + 9, f.fb - 15, dx + 9, f.fb - 1], 0.9, PALETTE.plaster, rng, 0.1);
      }
      // roof
      if (style === 'flat') {
        rect(ctx, -w / 2 - 1, f.bt, w + 2, f.ft - f.bt, rng, 0.5);
        paint(ctx, '#BDAF98', 1.1);
        rect(ctx, -w / 2 + 3, f.bt + 2.5, w - 6, f.ft - f.bt - 5, rng, 0.4);
        paint(ctx, '#9E968A', 0.6);
        // rooftop garden beds + water tank
        for (let i = 0; i < 3; i++) {
          rect(ctx, -w / 2 + 8 + i * 16, f.bt + 6, 12, 7, rng, 0.3);
          paint(ctx, PALETTE.wood, 0.6);
          blob(ctx, -w / 2 + 14 + i * 16, f.bt + 7.5, 6, 3, rng, 0.3, 9);
          paint(ctx, PALETTE.leaf, 0.6);
        }
        rect(ctx, 22, f.bt + 3, 12, 13, rng, 0.3);
        paint(ctx, '#8A6B4A', 0.8);
        ellipse(ctx, 28, f.bt + 3, 6, 2.4);
        paint(ctx, '#A07F5C', 0.7);
        stroke(ctx, [-w / 2 - 1, f.ft, w / 2 + 1, f.ft], 1.6, INK, rng, 0.3);
        return;
      }
      const eave = f.ft + 3;
      pitchedRoof(ctx, rng, w, d, ov, eave, ridge, f.bt, roof, style === 'hip');
      stroke(ctx, [-w / 2 - ov, eave, w / 2 + ov, eave], 1.4, INK, rng, 0.3);
      if (style === 'dormer') {
        const dy = (eave + ridge) / 2 + 2;
        rect(ctx, -10, dy - 6, 20, 10, rng, 0.3);
        paint(ctx, wall, 0.9);
        windowPane(ctx, -5, dy - 4, 10, 7, rng, wall);
        poly(ctx, [-13, dy - 5, 13, dy - 5, 0, dy - 14], rng, 0.3);
        paint(ctx, shade(roof, 0.9), 0.9);
      }
      // chimney
      const cx = v % 2 ? -24 : 26;
      const cTop = ridge + 4;
      rect(ctx, cx - 4, cTop, 8, 12, rng, 0.3);
      paint(ctx, PALETTE.brick, 0.9);
      rect(ctx, cx - 5, cTop - 3, 10, 3, rng, 0.2);
      paint(ctx, shade(PALETTE.brick, 1.15), 0.8);
    },
  };
}

/** Flat roof with parapet: warm tar-and-gravel, never concrete grey. */
function flatRoof(ctx, rng, w, f) {
  rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.5);
  paint(ctx, '#BDAF98', 1.1);
  rect(ctx, -w / 2 + 3, f.bt + 2.5, w - 6, f.ft - f.bt - 5, rng, 0.4);
  paint(ctx, '#AA9C86', 0.6);
  ctx.fillStyle = '#958771';
  for (let i = 0; i < w * 0.4; i++) {
    ctx.fillRect(-w / 2 + 5 + rng() * (w - 10), f.bt + 4 + rng() * (f.ft - f.bt - 8), 0.9, 0.6);
  }
  rect(ctx, -w / 2 + 3, f.bt + 2.5, w - 6, f.ft - f.bt - 5, rng, 0);
  wash(ctx, '#8F826D', 0.18, -w / 2, f.bt, w, f.ft - f.bt, rng, 3);
}

/** Tiled roof seen from the 3/4 camera: front slope, optional hip ends. */
function pitchedRoof(ctx, rng, w, d, ov, eave, ridge, bt, roof, hip) {
  const rh = (w - d) / 2;
  if (hip) {
    poly(ctx, [-w / 2 - ov, eave, -rh, ridge, -w / 2 - ov, bt - 1], rng, 0.4);
    paint(ctx, shade(roof, 1.15), 1);
    poly(ctx, [w / 2 + ov, eave, rh, ridge, w / 2 + ov, bt - 1], rng, 0.4);
    paint(ctx, shade(roof, 0.8), 1);
    poly(ctx, [-w / 2 - ov, eave, w / 2 + ov, eave, rh, ridge, -rh, ridge], rng, 0.5);
    paint(ctx, roof, 1.2);
  } else {
    rect(ctx, -w / 2 - ov, ridge - 2.4, w + ov * 2, 2.4, rng, 0.3);
    paint(ctx, shade(roof, 0.78), 0.8);
    poly(ctx, [-w / 2 - ov, eave, w / 2 + ov, eave, w / 2 + ov, ridge, -w / 2 - ov, ridge], rng, 0.5);
    paint(ctx, roof, 1.2);
  }
  ctx.save();
  poly(
    ctx,
    hip
      ? [-w / 2 - ov, eave, w / 2 + ov, eave, rh, ridge, -rh, ridge]
      : [-w / 2 - ov, eave, w / 2 + ov, eave, w / 2 + ov, ridge, -w / 2 - ov, ridge],
    rng,
    0
  );
  ctx.clip();
  ctx.strokeStyle = shade(roof, 0.72);
  ctx.lineWidth = 0.45;
  let row = 0;
  for (let y = eave - 3.4; y > ridge; y -= 3.4) {
    ctx.beginPath();
    ctx.moveTo(-w / 2 - ov, y + (rng() - 0.5) * 0.4);
    ctx.lineTo(w / 2 + ov, y + (rng() - 0.5) * 0.4);
    ctx.stroke();
    ctx.beginPath();
    for (let x = -w / 2 + (row % 2) * 3; x < w / 2; x += 6) {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 3.4);
    }
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    row++;
  }
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = '#F2EBE0';
  ctx.fillRect(-w / 2 - ov, ridge, w * 0.45, eave - ridge);
  ctx.restore();
}

const SHOP_GOODS = {
  BAKERY: ['#D2B07C', '#C8A06A', '#E8DCC8'],
  BOOKS: [PALETTE.brick, '#5A7A9A', PALETTE.mustard],
  TEA: [PALETTE.awning, '#E8DCC8', PALETTE.brick],
  SOAP: ['#E0B0A0', '#B8C4C0', '#E8DCC8'],
  YARN: [PALETTE.awningAlt, PALETTE.mustard, '#7A5A8A'],
  HATS: ['#4A4038', PALETTE.brick, '#C9AE88'],
  MAPS: ['#E8DCC8', '#6B8FA3', '#7A8B5C'],
  POST: [PALETTE.awningAlt, '#E8DCC8', PALETTE.mustard],
  JAM: ['#A84438', '#7A5A8A', PALETTE.mustard],
  FLOWERS: [PALETTE.awningAlt, PALETTE.mustard, '#E8DCC8'],
  CAFE: ['#6B4E38', '#E8DCC8', '#C8A06A'],
  TOYS: [PALETTE.mustard, '#6B8FA3', PALETTE.awningAlt],
  BIKES: ['#3D6B8A', PALETTE.brick, '#4A4038'],
  CHEESE: [PALETTE.mustard, '#E8D08A', '#D2B07C'],
  SHOES: ['#6B4E38', '#4A4038', PALETTE.brick],
  CLOCKS: ['#C9AE88', '#E8DCC8', '#6B4E38'],
  PLANTS: ['#4F8A5A', '#7A8B5C', PALETTE.awningAlt],
  PIES: ['#C8A06A', '#A84438', '#E8DCC8'],
  LAMPS: ['#EADFB8', PALETTE.mustard, '#7A8B5C'],
  DELI: ['#C45A4A', '#E0B0A0', '#7A8B5C'],
};

function shopSpec(v, sign) {
  const w = 112;
  const d = 80;
  const H = 52;
  const walls = [PALETTE.plaster, '#D9C6A8', '#B8C4C0', '#E2D3B8', '#C8A994', '#D8CCB8'];
  const awnings = [PALETTE.awning, PALETTE.awningAlt, PALETTE.awningGold, '#7A5A6A', '#5A7A8A', PALETTE.brick];
  return {
    x0: -w / 2 - 6,
    y0: -92,
    x1: w / 2 + 30,
    y1: d / 2 * T + 18,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = walls[v];
      const awn = awnings[v];
      const f = faces(d, H);
      const pitched = v === 1 || v === 2 || v === 4 || v === 5;
      if (!pitched) {
        flatRoof(ctx, rng, w, f);
        const ax = -30 + rng() * 40;
        rect(ctx, ax, f.bt + 8, 16, 6, rng, 0.3);
        paint(ctx, '#C9C1B3', 0.8);
        rect(ctx, ax, f.bt + 14, 16, 5, rng, 0.3);
        paint(ctx, '#A79F92', 0.8);
        ellipse(ctx, ax + 8, f.bt + 16.5, 2, 1.5);
        paint(ctx, '#6E675D', 0.5);
        rect(ctx, 26, f.bt + 6, 10, 10, rng, 0.3);
        paint(ctx, '#9FB8BE', 0.7);
        stroke(ctx, [26, f.bt + 11, 36, f.bt + 11], 0.4, INK, rng, 0.1);
      }
      // facade
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.5);
      paint(ctx, wall, 1.1);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0);
      wash(ctx, shade(wall, 0.85), 0.22, -w / 2, f.ft, w, f.fb - f.ft, rng, 3);
      stroke(ctx, [-w / 2, f.ft + 1.4, w / 2, f.ft + 1.4], 0.6, shade(wall, 0.65), rng, 0.2);
      // display windows + door
      const goods = SHOP_GOODS[sign] || SHOP_GOODS.CAFE;
      const wy = f.ft + 13;
      const wh = f.fb - wy - 4;
      for (const side of [-1, 1]) {
        const x0 = side < 0 ? -w / 2 + 6 : 12;
        const ww = w / 2 - 18;
        rect(ctx, x0, wy, ww, wh, rng, 0.3);
        paint(ctx, PALETTE.windowDark, 1);
        for (let i = 0; i < 9; i++) {
          ctx.fillStyle = goods[i % 3];
          const gx = x0 + 3 + (i % 5) * ((ww - 6) / 4.5);
          const gy = wy + wh - 3 - ((i / 5) | 0) * 5;
          blob(ctx, gx, gy, 2.2, 1.7, rng, 0.25, 7);
          ctx.fill();
          ctx.lineWidth = 0.35;
          ctx.strokeStyle = INK;
          ctx.stroke();
        }
        ctx.save();
        rect(ctx, x0, wy, ww, wh, rng, 0);
        ctx.clip();
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = '#E4EEF0';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x0 + 4, wy + wh);
        ctx.lineTo(x0 + 12, wy);
        ctx.moveTo(x0 + 9, wy + wh);
        ctx.lineTo(x0 + 15, wy);
        ctx.stroke();
        ctx.restore();
      }
      rect(ctx, -6, wy - 1, 12, f.fb - wy, rng, 0.3);
      paint(ctx, PALETTE.wood, 1);
      rect(ctx, -4, wy + 1, 8, 6, rng, 0.2);
      paint(ctx, PALETTE.window, 0.5);
      rect(ctx, -w / 2, f.fb - 2, w, 2, rng, 0.3);
      paint(ctx, shade(wall, 0.7), 0.6);
      // striped awning, seen from above
      const a0 = f.ft + 5;
      const a1 = f.ft + 13;
      poly(ctx, [-w / 2 + 2, a0, w / 2 - 2, a0, w / 2 + 2, a1, -w / 2 - 2, a1], rng, 0.3);
      paint(ctx, '#EDE4D4', 0);
      ctx.save();
      poly(ctx, [-w / 2 + 2, a0, w / 2 - 2, a0, w / 2 + 2, a1, -w / 2 - 2, a1], rng, 0);
      ctx.clip();
      ctx.fillStyle = awn;
      const n = 12;
      for (let i = 0; i < n; i += 2) {
        const xt = -w / 2 + 2 + (i * (w - 4)) / n;
        const xb = -w / 2 - 2 + (i * (w + 4)) / n;
        ctx.beginPath();
        ctx.moveTo(xt, a0);
        ctx.lineTo(xt + (w - 4) / n, a0);
        ctx.lineTo(xb + (w + 4) / n, a1);
        ctx.lineTo(xb, a1);
        ctx.fill();
      }
      ctx.restore();
      poly(ctx, [-w / 2 + 2, a0, w / 2 - 2, a0, w / 2 + 2, a1, -w / 2 - 2, a1], rng, 0.3);
      paint(ctx, null, 1);
      ctx.beginPath();
      const vw = (w + 4) / n;
      ctx.moveTo(-w / 2 - 2, a1);
      for (let i = 0; i < n; i++) {
        const x = -w / 2 - 2 + i * vw;
        ctx.quadraticCurveTo(x + vw / 2, a1 + 4, x + vw, a1);
      }
      ctx.closePath();
      paint(ctx, awn, 0.8);
      // crate of goods by the door
      rect(ctx, w / 2 - 14, f.fb - 6, 9, 5.5, rng, 0.3);
      paint(ctx, PALETTE.wood, 0.7);
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = goods[i % 3];
        ellipse(ctx, w / 2 - 12.5 + i * 2, f.fb - 6.5, 1.2, 1);
        ctx.fill();
      }
      if (pitched) {
        const roofs = { 1: '#A85A44', 2: '#5E6E78', 4: '#7A5548', 5: '#B86B52' };
        pitchedRoof(ctx, rng, w, d, 3, f.ft + 3, -(H + 20) * HS, f.bt, roofs[v], true);
        stroke(ctx, [-w / 2 - 3, f.ft + 3, w / 2 + 3, f.ft + 3], 1.4, INK, rng, 0.3);
        const cx = v % 2 ? 30 : -30;
        rect(ctx, cx - 4, -(H + 20) * HS + 6, 8, 11, rng, 0.3);
        paint(ctx, PALETTE.brick, 0.9);
        rect(ctx, cx - 5, -(H + 20) * HS + 3, 10, 3, rng, 0.2);
        paint(ctx, shade(PALETTE.brick, 1.15), 0.8);
      }
      // fascia sign standing on the roof edge — big, hand-lettered
      if (sign) {
        const sw = w * 0.8;
        const sh = 19;
        const sy = f.ft - sh + 1;
        stroke(ctx, [-sw / 2 + 8, sy + sh, -sw / 2 + 8, f.ft + 1], 1.4, INK, rng, 0.1);
        stroke(ctx, [sw / 2 - 8, sy + sh, sw / 2 - 8, f.ft + 1], 1.4, INK, rng, 0.1);
        rect(ctx, -sw / 2, sy, sw, sh, rng, 0.5);
        paint(ctx, '#F2EBE0', 1.3);
        rect(ctx, -sw / 2 + 2, sy + 2, sw - 4, sh - 4, rng, 0.3);
        paint(ctx, null, 0.5, awn);
        letter(ctx, sign, 0, sy + sh / 2, sw - 10, sh * 0.62, rng, INK);
      }
    },
  };
}

function buildingSpec(v, sign) {
  const w = 140;
  const d = 110;
  const H = 118;
  const walls = ['#D6CCB8', '#B97A5E', '#E2D3B8', '#A9B5B6'];
  const sh = shadowExt(H);
  return {
    x0: -w / 2 - 6,
    y0: -176,
    x1: w / 2 + Math.ceil(sh.dx) + 8,
    y1: (d / 2) * T + Math.ceil(sh.dy) + 8,
    draw(ctx, rng) {
      boxShadow(ctx, w, d, H, rng);
      const wall = walls[v];
      const f = faces(d, H);
      const pitched = v === 1 || v === 2;
      if (!pitched) {
        rect(ctx, -w / 2, f.bt, w, f.ft - f.bt, rng, 0.6);
        paint(ctx, '#BDAF98', 1.2);
        rect(ctx, -w / 2 + 3.5, f.bt + 3, w - 7, f.ft - f.bt - 6, rng, 0.4);
        paint(ctx, v === 3 ? '#8FA07A' : '#AA9C86', 0.6);
        if (v === 3) {
          for (let i = 0; i < 6; i++) {
            blob(ctx, -50 + i * 20, f.bt + 14 + (i % 2) * 14, 7, 5, rng, 0.3, 10);
            paint(ctx, PALETTE.leaf, 0.6);
          }
        } else if (v === 2) {
          // water tank on legs
          stroke(ctx, [24, f.bt + 26, 24, f.bt + 16], 0.9, INK, rng, 0.1);
          stroke(ctx, [40, f.bt + 26, 40, f.bt + 16], 0.9, INK, rng, 0.1);
          rect(ctx, 22, f.bt + 2, 20, 15, rng, 0.3);
          paint(ctx, '#8A6B4A', 0.9);
          ellipse(ctx, 32, f.bt + 2, 10, 3.6);
          paint(ctx, '#A07F5C', 0.8);
          rect(ctx, -40, f.bt + 12, 22, 10, rng, 0.3);
          paint(ctx, '#C9C1B3', 0.8);
        } else {
          rect(ctx, -46, f.bt + 10, 18, 9, rng, 0.3);
          paint(ctx, '#C9C1B3', 0.8);
          rect(ctx, 30, f.bt + 22, 14, 8, rng, 0.3);
          paint(ctx, '#C9C1B3', 0.8);
        }
      }
      // facade
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0.6);
      paint(ctx, wall, 1.3);
      rect(ctx, -w / 2, f.ft, w, f.fb - f.ft, rng, 0);
      wash(ctx, shade(wall, 0.84), 0.22, -w / 2, f.ft, w, f.fb - f.ft, rng, 4);
      if (v === 1) {
        ctx.fillStyle = shade(wall, 0.84);
        for (let r = 0; r < 18; r++) {
          for (let c = 0; c < 20; c++) {
            if (rng() < 0.28) ctx.fillRect(-w / 2 + 2 + c * 7 + (r % 2) * 3.5, f.ft + 3 + r * 3.3, 5, 1.3);
          }
        }
      }
      // cornice / frieze band
      rect(ctx, -w / 2 - 2, f.ft - 1, w + 4, 5, rng, 0.4);
      paint(ctx, shade(wall, 1.12), 0.9);
      const hasSign = !!sign;
      const friezeH = hasSign ? 15 : 0;
      if (hasSign) {
        rect(ctx, -w * 0.36, f.ft + 5, w * 0.72, friezeH, rng, 0.4);
        paint(ctx, '#F2EBE0', 1.1);
        letter(ctx, sign, 0, f.ft + 5 + friezeH / 2, w * 0.66, friezeH * 0.66, rng, INK);
      }
      // window grid
      const top = f.ft + 8 + friezeH;
      const bottom = f.fb - 20;
      const rows = 3;
      const cols = 6;
      const rowH = (bottom - top) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (v <= 1 && r === rows - 1 && (c === 2 || c === 3)) continue;
          const wx = -w / 2 + 9 + c * ((w - 18) / cols);
          const wy = top + r * rowH + 1;
          const ww = (w - 18) / cols - 7;
          const wh = rowH - 5;
          if (v === 1) {
            ctx.beginPath();
            ctx.moveTo(wx, wy + wh);
            ctx.lineTo(wx, wy + ww / 2);
            ctx.arc(wx + ww / 2, wy + ww / 2, ww / 2, Math.PI, 0);
            ctx.lineTo(wx + ww, wy + wh);
            ctx.closePath();
            paint(ctx, PALETTE.window, 0.8);
          } else {
            windowPane(ctx, wx, wy, ww, wh, rng, wall);
          }
          if (v === 2 && r < rows - 1) {
            rect(ctx, wx - 2, wy + wh, ww + 4, 2.8, rng, 0.2);
            paint(ctx, '#8A8378', 0.6);
            stroke(ctx, [wx - 2, wy + wh, wx - 2, wy + wh - 4, wx + ww + 2, wy + wh - 4, wx + ww + 2, wy + wh], 0.5, INK, rng, 0.1);
          }
          if (v === 3 && rng() < 0.5) {
            rect(ctx, wx, wy + wh - 1, ww, 2.4, rng, 0.2);
            paint(ctx, PALETTE.wood, 0.4);
            ctx.fillStyle = rng() < 0.5 ? PALETTE.awningAlt : PALETTE.mustard;
            ctx.fillRect(wx + 1, wy + wh - 2.4, ww - 2, 1.4);
          }
        }
      }
      // entrance
      if (v === 0) {
        // portico with columns + steps
        poly(ctx, [-26, f.fb - 22, 26, f.fb - 22, 0, f.fb - 32], rng, 0.3);
        paint(ctx, '#E8DFD0', 1);
        rect(ctx, -26, f.fb - 22, 52, 3, rng, 0.3);
        paint(ctx, '#E8DFD0', 0.8);
        for (let i = 0; i < 5; i++) {
          rect(ctx, -23 + i * 11, f.fb - 19, 3.4, 15, rng, 0.2);
          paint(ctx, '#F2EBE0', 0.7);
        }
        rect(ctx, -6, f.fb - 17, 12, 13, rng, 0.2);
        paint(ctx, PALETTE.wood, 0.8);
        for (let s = 0; s < 3; s++) {
          rect(ctx, -30 + s * 2, f.fb - 4 + s * 1.6, 60 - s * 4, 1.8, rng, 0.2);
          paint(ctx, '#C9BFAE', 0.5);
        }
        // clock cupola on the roof
        const cy = f.ft - 4;
        rect(ctx, -9, cy - 16, 18, 16, rng, 0.3);
        paint(ctx, '#E8DFD0', 1);
        ellipse(ctx, 0, cy - 9, 5, 5);
        paint(ctx, '#F2EBE0', 0.8);
        stroke(ctx, [0, cy - 9, 0, cy - 12.5], 0.7, INK, rng, 0.05);
        stroke(ctx, [0, cy - 9, 2.6, cy - 9], 0.7, INK, rng, 0.05);
        ctx.beginPath();
        ctx.moveTo(-11, cy - 16);
        ctx.quadraticCurveTo(0, cy - 34, 11, cy - 16);
        ctx.closePath();
        paint(ctx, PALETTE.awning, 1);
      } else {
        rect(ctx, -12, f.fb - 18, 24, 17, rng, 0.3);
        paint(ctx, v === 1 ? PALETTE.awning : PALETTE.wood, 1);
        rect(ctx, -9, f.fb - 15, 18, 7, rng, 0.2);
        paint(ctx, PALETTE.window, 0.5);
        poly(ctx, [-16, f.fb - 18, 16, f.fb - 18, 13, f.fb - 23, -13, f.fb - 23], rng, 0.3);
        paint(ctx, v === 3 ? PALETTE.awningAlt : PALETTE.awningGold, 0.9);
      }
      if (pitched) {
        const ridge = -(H + 26) * HS;
        const roof = v === 1 ? '#5E6E78' : '#A85A44';
        pitchedRoof(ctx, rng, w, d, 4, f.ft + 2, ridge, f.bt, roof, true);
        stroke(ctx, [-w / 2 - 4, f.ft + 2, w / 2 + 4, f.ft + 2], 1.5, INK, rng, 0.3);
        for (let k = -1; k <= 1; k++) {
          const dx = k * 38;
          const dy = (f.ft + ridge) / 2 + 4;
          rect(ctx, dx - 8, dy - 5, 16, 10, rng, 0.3);
          paint(ctx, wall, 0.9);
          windowPane(ctx, dx - 4.5, dy - 3, 9, 7, rng, wall);
          poly(ctx, [dx - 11, dy - 4.5, dx + 11, dy - 4.5, dx, dy - 13], rng, 0.3);
          paint(ctx, shade(roof, 0.9), 0.9);
        }
        for (const cx of [-50, 50]) {
          rect(ctx, cx - 4, ridge + 2, 8, 12, rng, 0.3);
          paint(ctx, PALETTE.brick, 0.9);
          rect(ctx, cx - 5, ridge - 1, 10, 3, rng, 0.2);
          paint(ctx, shade(PALETTE.brick, 1.15), 0.8);
        }
      }
      rect(ctx, -w / 2, f.fb - 2.4, w, 2.4, rng, 0.3);
      paint(ctx, shade(wall, 0.7), 0.6);
    },
  };
}
