import { CATALOG, ITEMS, TABS, tierOf, fxOf } from '../meta/catalog.js';
import { holeSkin, drawHoleRim, drawHoleWall, drawHoleOutline } from '../cosmetics/holeSkins.js';
import { renderNameTag } from '../cosmetics/nameTags.js';
import { drawPuffSample, PuffPreview } from '../cosmetics/puffs.js';

const PREVIEW_NAME = 'Wanderer';
const T = 0.6;

/**
 * Cosmetics store. Everything here is a local preference: the wallet is the
 * same Profile the results screen pays into, and no purchase leaves the device.
 */
export class Shop {
  constructor({ root, profile, sfx, onBack }) {
    this.root = root;
    this.profile = profile;
    this.sfx = sfx;
    this.onBack = onBack;
    this.tab = 'skin';
    this.sel = {};
    this.mode = null;
    this.isOpen = false;
    this.t = 0;
    this.squash = 1;
    this.trailT = 0;
    this.raf = 0;
    this.last = 0;
    this.hole = { cx: 0, cy: 0, rx: 1, ry: 1 };
    this.preview = new PuffPreview();
    this.tagCache = new Map();

    this.canvas = root.querySelector('#shop-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.coins = root.querySelector('#shop-coins');
    this.tabsEl = root.querySelector('#shop-tabs');
    this.grid = root.querySelector('#shop-grid');
    this.nameEl = root.querySelector('#shop-name');
    this.tierEl = root.querySelector('#shop-tier');
    this.blurbEl = root.querySelector('#shop-blurb');
    this.action = root.querySelector('#shop-action');
    this.note = root.querySelector('#shop-note');
    this.testBtn = root.querySelector('#shop-test');
    this.backBtn = root.querySelector('#btn-shop-back');

    this.tabsEl.innerHTML = TABS.map(
      (t) => `<button class="shop-tab" type="button" role="tab" data-tab="${t.id}">${t.label}</button>`,
    ).join('');
    this.tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tab]');
      if (btn) this.setTab(btn.dataset.tab);
    });
    this.grid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-id]');
      if (btn) this.select(btn.dataset.id);
    });
    this.action.addEventListener('click', () => this.doAction());
    this.testBtn.addEventListener('click', () => this.gulp());
    this.backBtn.addEventListener('click', () => this.onBack());
    window.addEventListener('keydown', (e) => {
      if (this.isOpen && e.key === 'Escape') this.onBack();
    });
    window.addEventListener('resize', () => {
      if (this.isOpen) this._fit();
    });
  }

  open(tab = 'skin') {
    this.isOpen = true;
    this.root.classList.remove('hidden');
    // Drop any stale selection and re-check equipped ⊆ owned before rendering.
    this.profile.sanitize();
    this.sel = {};
    this.setTab(tab);
    this._fit();
    this.last = performance.now();
    this.raf = requestAnimationFrame((now) => this._frame(now));
  }

  close() {
    this.isOpen = false;
    this.root.classList.add('hidden');
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  setTab(id) {
    this.tab = id;
    if (!this.sel[id]) this.sel[id] = this.profile.equippedId(id);
    this.note.textContent = '';
    this.renderAll();
  }

  select(id) {
    const item = ITEMS[id];
    if (!item || item.cat !== this.tab) return;
    this.sel[this.tab] = id;
    this.note.textContent = '';
    this.renderAll();
  }

  renderAll() {
    this.coins.textContent = this.profile.coins.toLocaleString('en-US');
    for (const btn of this.tabsEl.children) {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === this.tab));
    }
    this.renderGrid();
    this.renderDetail();
  }

  renderGrid() {
    const selected = this.sel[this.tab];
    const equipped = this.profile.equippedId(this.tab);
    const items = CATALOG.filter((item) => item.cat === this.tab);
    this.grid.innerHTML = items
      .map((item) => {
        const owned = this.profile.owns(item.id);
        // Never label Equipped unless the profile both equips and owns it.
        const isEq = owned && item.id === equipped;
        const state = isEq ? 'Equipped' : owned ? 'Owned' : item.price.toLocaleString('en-US');
        const cls = ['shop-item', item.id === selected ? 'selected' : '', isEq ? 'equipped' : '', owned ? 'owned' : ''].join(' ');
        return `<button class="${cls}" type="button" data-id="${item.id}" aria-label="${item.name}, ${state}">
          <canvas class="shop-thumb" width="192" height="120"></canvas>
          <span class="shop-item-name">${item.name}</span>
          <span class="shop-item-state">${state}</span>
        </button>`;
      })
      .join('');
    const canvases = this.grid.querySelectorAll('canvas.shop-thumb');
    items.forEach((item, i) => paintThumb(canvases[i], item));
  }

  renderDetail() {
    const id = this.sel[this.tab];
    const item = ITEMS[id];
    if (!item) return;
    const owned = this.profile.owns(id);
    const equipped = owned && this.profile.equippedId(item.cat) === id;
    const coins = this.profile.coins;
    const price = item.price.toLocaleString('en-US');

    this.nameEl.textContent = item.name;
    this.tierEl.textContent = item.price ? `${tierOf(item)} · ${price} coins` : tierOf(item);
    this.blurbEl.textContent = item.blurb;

    if (equipped) {
      this.mode = null;
      this.action.textContent = 'Equipped';
      this.action.disabled = true;
    } else if (owned) {
      this.mode = 'equip';
      this.action.textContent = 'Equip';
      this.action.disabled = false;
    } else if (coins >= item.price) {
      this.mode = 'buy';
      this.action.textContent = `Buy for ${price}`;
      this.action.disabled = false;
    } else {
      this.mode = null;
      this.action.textContent = `Need ${(item.price - coins).toLocaleString('en-US')} more`;
      this.action.disabled = true;
    }
  }

  doAction() {
    const id = this.sel[this.tab];
    const item = ITEMS[id];
    if (!item) return;
    if (this.mode === 'buy') {
      if (!this.profile.buy(id)) return;
      this.sfx.coin();
      this.note.textContent = `${item.name} is yours. Equip it to wear it.`;
    } else if (this.mode === 'equip') {
      if (!this.profile.equip(id)) return;
      this.sfx.ui();
      this.note.textContent = `${item.name} equipped.`;
    } else {
      return;
    }
    this.renderAll();
  }

  gulp() {
    const set = this.previewSet();
    const { cx, cy, rx, ry } = this.hole;
    this.squash = 0.7;
    this.preview.emit(fxOf(set.puff) || 'dust', cx, cy - ry * 0.2, 14, this.dpr);
    if (this.sfx) this.sfx.gulp(40);
  }

  /** Equipped look with the selected item swapped in, so you see it before buying. */
  previewSet() {
    const set = this.profile.cosmetics();
    const sel = this.sel[this.tab];
    if (sel) set[ITEMS[sel].cat] = sel;
    return set;
  }

  _fit() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, this.canvas.clientWidth);
    const h = Math.round(w / 1.6);
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.height = `${h}px`;
  }

  _frame(now) {
    if (!this.isOpen) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    this.squash += (1 - this.squash) * Math.min(1, dt * 9);
    const set = this.previewSet();

    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = this.dpr;
    let cx = W * 0.5;
    const cy = H * 0.6;
    if (this.tab === 'trail') cx += Math.sin(this.t * 1.5) * W * 0.22;
    const rx = W * 0.2;
    const ry = rx * T;
    const sq = 1 - this.squash;
    const rxs = rx * (1 + sq * 0.6);
    const rys = ry * (1 - sq * 0.6);
    this.hole = { cx, cy, rx: rxs, ry: rys };

    if (this.tab === 'trail' && set.trail !== 'trail:none') {
      this.trailT -= dt;
      if (this.trailT <= 0) {
        this.trailT = 0.06;
        this.preview.emit(fxOf(set.trail), cx, cy, 1, dpr * 0.7);
      }
    }
    this.preview.update(dt);

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const skin = holeSkin(set.skin);
    const seed = 77;
    drawHoleRim(ctx, skin, cx, cy, rxs, rys, seed, dpr * 1.3);
    drawHoleWall(ctx, skin, cx, cy, rxs, rys, seed, dpr * 1.3);
    drawHoleOutline(ctx, cx, cy, rxs, rys, seed, dpr * 1.3);
    this.preview.draw(ctx);

    const tag = this._tagCanvas(set.tag);
    ctx.drawImage(tag, Math.round(cx - tag.width / 2), Math.round(cy - rys * 1.3 - tag.height - 6 * dpr));

    this.raf = requestAnimationFrame((t) => this._frame(t));
  }

  _tagCanvas(id) {
    let c = this.tagCache.get(id);
    if (!c) {
      c = renderNameTag({ name: PREVIEW_NAME, isPlayer: true, tag: id, dpr: this.dpr * 1.1 });
      this.tagCache.set(id, c);
    }
    return c;
  }
}

function paintThumb(canvas, item) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const seed = item.id.length * 13;
  if (item.cat === 'skin') {
    const rx = W * 0.27;
    const ry = rx * T;
    const cx = W / 2;
    const cy = H * 0.58;
    const skin = holeSkin(item.id);
    drawHoleRim(ctx, skin, cx, cy, rx, ry, seed, 1.6);
    drawHoleWall(ctx, skin, cx, cy, rx, ry, seed, 1.6);
    drawHoleOutline(ctx, cx, cy, rx, ry, seed, 1.6);
  } else if (item.cat === 'puff') {
    const cx = W * 0.5;
    const cy = H * 0.66;
    const rx = W * 0.17;
    drawHoleRim(ctx, holeSkin('skin:classic'), cx, cy, rx, rx * T, seed, 1.6);
    drawHoleWall(ctx, holeSkin('skin:classic'), cx, cy, rx, rx * T, seed, 1.6);
    const fx = fxOf(item.id) || 'dust';
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (1.08 + (i / 8) * 0.84);
      const r = rx * (1.55 + (i % 3) * 0.12);
      drawPuffSample(ctx, fx, cx + Math.cos(a) * r, cy + Math.sin(a) * r * T, W * 0.06 * (0.75 + (i % 3) * 0.2), 0.9, i);
    }
  } else if (item.cat === 'trail') {
    const cy = H * 0.6;
    const fx = fxOf(item.id);
    if (fx) {
      for (let i = 0; i < 12; i++) {
        const x = W * 0.1 + i * W * 0.062;
        const y = cy + Math.sin(i * 0.7) * H * 0.1;
        drawPuffSample(ctx, fx, x, y, W * (0.025 + (i / 12) * 0.02), 0.25 + (i / 12) * 0.6, i);
      }
    } else {
      ctx.strokeStyle = 'rgba(42,36,31,0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      ctx.moveTo(W * 0.12, cy);
      ctx.bezierCurveTo(W * 0.3, cy - H * 0.2, W * 0.5, cy + H * 0.2, W * 0.7, cy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const hx = W * 0.8;
    const hy = cy;
    const rx = W * 0.1;
    drawHoleRim(ctx, holeSkin('skin:classic'), hx, hy, rx, rx * T, seed, 1.6);
    drawHoleWall(ctx, holeSkin('skin:classic'), hx, hy, rx, rx * T, seed, 1.6);
  } else {
    const c = renderNameTag({ name: PREVIEW_NAME, isPlayer: true, tag: item.id, dpr: 2 });
    const scale = Math.min(1.5, (W * 0.86) / c.width);
    ctx.drawImage(c, (W - c.width * scale) / 2, (H - c.height * scale) / 2, c.width * scale, c.height * scale);
  }
}
