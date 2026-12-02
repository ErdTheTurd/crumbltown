import {
  CATALOG,
  ITEMS,
  TABS,
  UPGRADES,
  UPGRADE_MAP,
  BOOSTS,
  BOOST_MAP,
  tierOf,
  fxOf,
  upgradeNextPrice,
} from '../meta/catalog.js';
import { holeSkin, drawHoleRim, drawHoleWall, drawHoleOutline } from '../cosmetics/holeSkins.js';
import { renderNameTag } from '../cosmetics/nameTags.js';
import { drawPuffSample, PuffPreview } from '../cosmetics/puffs.js';

const PREVIEW_NAME = 'Wanderer';
const T = 0.6;
const INK = '#2A241F';

/**
 * Full Crumbltown shop: permanent upgrades, one-round boosts, and cosmetics.
 * Everything is earned with in-game coins and saved locally on the device.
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
    this.metaEl = root.querySelector('#shop-meta');
    this.blurbEl = root.querySelector('#shop-blurb');
    this.action = root.querySelector('#shop-action');
    this.secondary = root.querySelector('#shop-action-secondary');
    this.note = root.querySelector('#shop-note');
    this.testBtn = root.querySelector('#shop-test');
    this.backBtn = root.querySelector('#btn-shop-back');

    this.tabsEl.innerHTML = TABS.map(
      (t) => `<button class="shop-tab" type="button" role="tab" data-tab="${t.id}">${t.label}</button>`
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
    if (this.secondary) {
      this.secondary.addEventListener('click', () => this.doSecondary());
    }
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
    if (!this.sel[id]) {
      if (id === 'upgrade') this.sel[id] = UPGRADES[0].id;
      else if (id === 'boost') this.sel[id] = BOOSTS[0].id;
      else this.sel[id] = this.profile.equippedId(id);
    }
    this.note.textContent = '';
    this.renderAll();
  }

  select(id) {
    if (this.tab === 'upgrade') {
      if (!UPGRADE_MAP[id]) return;
    } else if (this.tab === 'boost') {
      if (!BOOST_MAP[id]) return;
    } else {
      const item = ITEMS[id];
      if (!item || item.cat !== this.tab) return;
    }
    this.sel[this.tab] = id;
    this.note.textContent = '';
    this.renderAll();
  }

  renderAll() {
    this.coins.textContent = this.profile.coins.toLocaleString('en-US');
    for (const btn of this.tabsEl.children) {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === this.tab));
    }
    if (this.testBtn) {
      const isCosmetic = this.tab !== 'upgrade' && this.tab !== 'boost';
      this.testBtn.classList.toggle('hidden', !isCosmetic);
    }
    this.renderGrid();
    this.renderDetail();
  }

  renderGrid() {
    const selected = this.sel[this.tab];

    if (this.tab === 'upgrade') {
      this.grid.innerHTML = UPGRADES.map((u) => {
        const lv = this.profile.upgradeLevel(u.id);
        const maxed = lv >= u.maxLevel;
        const nextPrice = upgradeNextPrice(u, lv);
        const state = maxed ? 'MAXED' : `${nextPrice.toLocaleString('en-US')} coins`;
        const pips = Array.from({ length: u.maxLevel }, (_, i) =>
          `<span class="pip${i < lv ? ' filled' : ''}"></span>`
        ).join('');
        const cls = ['shop-item', 'upgrade-item', u.id === selected ? 'selected' : '', maxed ? 'equipped' : '']
          .filter(Boolean)
          .join(' ');
        return `<button class="${cls}" type="button" data-id="${u.id}" aria-label="${u.name}, Level ${lv} of ${u.maxLevel}, ${state}">
          <canvas class="shop-thumb" width="192" height="120"></canvas>
          <span class="shop-item-name">${u.name}</span>
          <span class="shop-pips" aria-hidden="true">${pips}</span>
          <span class="shop-item-state">Lv ${lv}/${u.maxLevel} · ${state}</span>
        </button>`;
      }).join('');
      const canvases = this.grid.querySelectorAll('canvas.shop-thumb');
      UPGRADES.forEach((u, i) => paintUpgradeThumb(canvases[i], u, this.profile.upgradeLevel(u.id)));
      return;
    }

    if (this.tab === 'boost') {
      this.grid.innerHTML = BOOSTS.map((b) => {
        const count = this.profile.boostCount(b.id);
        const armed = this.profile.isBoostArmed(b.id);
        const state = armed
          ? `Armed · ×${count}`
          : count > 0
            ? `Owned ×${count}`
            : `${b.price.toLocaleString('en-US')} coins`;
        const cls = [
          'shop-item',
          'boost-item',
          b.id === selected ? 'selected' : '',
          armed ? 'equipped' : '',
          count > 0 ? 'owned' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<button class="${cls}" type="button" data-id="${b.id}" aria-label="${b.name}, ${state}">
          <canvas class="shop-thumb" width="192" height="120"></canvas>
          <span class="shop-item-name">${b.name}</span>
          <span class="shop-item-state">${state}</span>
        </button>`;
      }).join('');
      const canvases = this.grid.querySelectorAll('canvas.shop-thumb');
      BOOSTS.forEach((b, i) =>
        paintBoostThumb(canvases[i], b, this.profile.boostCount(b.id), this.profile.isBoostArmed(b.id))
      );
      return;
    }

    const equipped = this.profile.equippedId(this.tab);
    const items = CATALOG.filter((item) => item.cat === this.tab);
    this.grid.innerHTML = items
      .map((item) => {
        const owned = this.profile.owns(item.id);
        const isEq = owned && item.id === equipped;
        const state = isEq ? 'Equipped' : owned ? 'Owned' : item.price.toLocaleString('en-US');
        const cls = [
          'shop-item',
          item.id === selected ? 'selected' : '',
          isEq ? 'equipped' : '',
          owned ? 'owned' : '',
          item.price >= 2000 ? 'premium' : '',
        ]
          .filter(Boolean)
          .join(' ');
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
    const coins = this.profile.coins;
    if (this.secondary) this.secondary.classList.add('hidden');
    if (this.metaEl) {
      this.metaEl.textContent = '';
      this.metaEl.classList.add('hidden');
    }

    if (this.tab === 'upgrade') {
      const u = UPGRADE_MAP[id];
      if (!u) return;
      const lv = this.profile.upgradeLevel(u.id);
      const maxed = lv >= u.maxLevel;
      const nextPrice = upgradeNextPrice(u, lv);
      this.nameEl.textContent = u.name;
      this.tierEl.textContent = maxed
        ? `PERMANENT · LEVEL ${lv}/${u.maxLevel} · MAXED`
        : `PERMANENT · LEVEL ${lv}/${u.maxLevel} · ${nextPrice.toLocaleString('en-US')} coins`;
      this.blurbEl.textContent = u.blurb;
      if (this.metaEl) {
        const curText = u.format(u.values[lv]);
        const nextText = maxed ? 'Max level' : u.format(u.values[lv + 1]);
        this.metaEl.textContent = maxed ? `Current: ${curText} (Maxed)` : `Current: ${curText}  →  Next: ${nextText}`;
        this.metaEl.classList.remove('hidden');
      }
      if (maxed) {
        this.mode = null;
        this.action.textContent = 'Maxed out';
        this.action.disabled = true;
      } else if (coins >= nextPrice) {
        this.mode = 'upgrade';
        this.action.textContent = `Upgrade for ${nextPrice.toLocaleString('en-US')}`;
        this.action.disabled = false;
      } else {
        this.mode = null;
        this.action.textContent = `Need ${(nextPrice - coins).toLocaleString('en-US')} more`;
        this.action.disabled = true;
      }
      return;
    }

    if (this.tab === 'boost') {
      const b = BOOST_MAP[id];
      if (!b) return;
      const count = this.profile.boostCount(b.id);
      const armed = this.profile.isBoostArmed(b.id);
      const price = b.price.toLocaleString('en-US');
      this.nameEl.textContent = b.name;
      this.tierEl.textContent = `ONE-ROUND BOOST · ${price} coins`;
      this.blurbEl.textContent = b.blurb;
      if (this.metaEl) {
        this.metaEl.textContent = armed
          ? `Owned: ×${count} · Armed for your next round`
          : count > 0
            ? `Owned: ×${count} · Tap Arm to use next round`
            : 'Owned: ×0 · Consumed when a round begins';
        this.metaEl.classList.remove('hidden');
      }
      if (coins >= b.price) {
        this.mode = 'buy-boost';
        this.action.textContent = `Buy 1 for ${price}`;
        this.action.disabled = false;
      } else {
        this.mode = null;
        this.action.textContent = `Need ${(b.price - coins).toLocaleString('en-US')} more`;
        this.action.disabled = true;
      }
      if (this.secondary) {
        this.secondary.classList.remove('hidden');
        this.secondary.disabled = count <= 0;
        this.secondary.textContent = armed ? 'Armed ✓ (Disarm)' : 'Arm for next round';
        this.secondary.classList.toggle('armed', armed);
      }
      return;
    }

    const item = ITEMS[id];
    if (!item) return;
    const owned = this.profile.owns(id);
    const equipped = owned && this.profile.equippedId(item.cat) === id;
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
    if (this.mode === 'upgrade') {
      const u = UPGRADE_MAP[id];
      if (!u || !this.profile.buyUpgrade(id)) return;
      this.sfx.coin();
      const lv = this.profile.upgradeLevel(id);
      this.note.textContent = `${u.name} upgraded to Lv ${lv}/${u.maxLevel} (${u.format(u.values[lv])})!`;
      this.renderAll();
      return;
    }

    if (this.mode === 'buy-boost') {
      const b = BOOST_MAP[id];
      if (!b || !this.profile.buyBoost(id, true)) return;
      this.sfx.coin();
      const count = this.profile.boostCount(id);
      this.note.textContent = `${b.name} bought (×${count}) and armed for your next round!`;
      this.renderAll();
      return;
    }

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

  doSecondary() {
    if (this.tab !== 'boost') return;
    const id = this.sel.boost;
    const b = BOOST_MAP[id];
    if (!b || this.profile.boostCount(id) <= 0) return;
    const armed = this.profile.toggleBoost(id);
    this.sfx.ui();
    this.note.textContent = armed
      ? `${b.name} armed for next round.`
      : `${b.name} disarmed (kept in stock).`;
    this.renderAll();
  }

  gulp() {
    const set = this.previewSet();
    const { cx, cy, ry } = this.hole;
    this.squash = 0.7;
    this.preview.emit(fxOf(set.puff) || 'dust', cx, cy - ry * 0.2, 14, this.dpr);
    if (this.sfx) this.sfx.gulp(40);
  }

  /** Equipped look with the selected cosmetic swapped in, so you see it before buying. */
  previewSet() {
    const set = this.profile.cosmetics();
    const sel = this.sel[this.tab];
    if (sel && ITEMS[sel]) set[ITEMS[sel].cat] = sel;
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

    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = this.dpr;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (this.tab === 'upgrade') {
      const u = UPGRADE_MAP[this.sel.upgrade];
      if (u) paintUpgradeStage(ctx, W, H, dpr, u, this.profile.upgradeLevel(u.id), this.t);
      this.raf = requestAnimationFrame((t) => this._frame(t));
      return;
    }

    if (this.tab === 'boost') {
      const b = BOOST_MAP[this.sel.boost];
      if (b) {
        paintBoostStage(
          ctx,
          W,
          H,
          dpr,
          b,
          this.profile.boostCount(b.id),
          this.profile.isBoostArmed(b.id),
          this.t
        );
      }
      this.raf = requestAnimationFrame((t) => this._frame(t));
      return;
    }

    const set = this.previewSet();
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

/* ---------------- Upgrade & Boost Storybook Artwork ---------------- */

function drawGlyph(ctx, icon, cx, cy, r, accent) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Medallion plate
  ctx.fillStyle = '#FFF9EE';
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(2, r * 0.08);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = INK;
  ctx.fillStyle = '#FFF9EE';
  ctx.lineWidth = Math.max(1.8, r * 0.085);

  if (icon === 'size' || icon === 'headstart') {
    // Expanding ringed hole + outward arrows
    ctx.fillStyle = '#2A241F';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.08, r * 0.38, r * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFF9EE';
    ctx.lineWidth = Math.max(2, r * 0.09);
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * r * 0.34, -r * 0.22);
      ctx.lineTo(s * r * 0.58, -r * 0.42);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, r * 0.08, r * 0.54, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (icon === 'speed') {
    // Lightning bolt
    ctx.beginPath();
    ctx.moveTo(r * 0.1, -r * 0.54);
    ctx.lineTo(-r * 0.32, r * 0.06);
    ctx.lineTo(0, r * 0.06);
    ctx.lineTo(-r * 0.14, r * 0.54);
    ctx.lineTo(r * 0.34, -r * 0.08);
    ctx.lineTo(r * 0.02, -r * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (icon === 'pull' || icon === 'pickupmagnet') {
    // Expanding tip-zone rim (no suction)
    ctx.strokeStyle = '#B86B52';
    ctx.lineWidth = Math.max(2, r * 0.08);
    ctx.setLineDash([r * 0.14, r * 0.09]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#F2EBE0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.8, r * 0.07);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#B86B52';
    ctx.lineWidth = Math.max(1.8, r * 0.07);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.34, Math.sin(a) * r * 0.34);
      ctx.lineTo(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56);
      ctx.stroke();
    }
  } else if (icon === 'powerdur') {
    // Hourglass / stopwatch
    ctx.beginPath();
    ctx.arc(0, r * 0.06, r * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.06);
    ctx.lineTo(0, -r * 0.22);
    ctx.moveTo(0, r * 0.06);
    ctx.lineTo(r * 0.22, r * 0.14);
    ctx.stroke();
  } else if (icon === 'coins' || icon === 'doublecoins') {
    // Gold coin emblem (×2 for double coins)
    ctx.fillStyle = '#F2C955';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `700 ${Math.round(r * 0.56)}px Fredoka, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(icon === 'doublecoins' ? '2×' : '$', 0, r * 0.04);
  } else if (icon === 'protect' || icon === 'shield') {
    // Storybook shield
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.52);
    ctx.lineTo(r * 0.44, -r * 0.32);
    ctx.lineTo(r * 0.38, r * 0.14);
    ctx.quadraticCurveTo(0, r * 0.58, 0, r * 0.58);
    ctx.quadraticCurveTo(0, r * 0.58, -r * 0.38, r * 0.14);
    ctx.lineTo(-r * 0.44, -r * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Lucky clover / sparkle star for extra pickups
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 === 0 ? r * 0.52 : r * 0.2;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function paintUpgradeThumb(canvas, u, lv) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  drawGlyph(ctx, u.icon, W / 2, H * 0.5, Math.min(W, H) * 0.36, u.accent);
  // Small level badge
  ctx.fillStyle = lv >= u.maxLevel ? '#4F7A62' : '#2A241F';
  ctx.font = '700 18px Fredoka, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`Lv ${lv}`, W - 10, 8);
}

function paintBoostThumb(canvas, b, count, armed) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  drawGlyph(ctx, b.icon, W / 2, H * 0.5, Math.min(W, H) * 0.36, b.accent);
  if (count > 0) {
    ctx.fillStyle = armed ? '#4F7A62' : '#2A241F';
    ctx.font = '700 18px Fredoka, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(`×${count}`, W - 10, 8);
  }
}

function paintUpgradeStage(ctx, W, H, dpr, u, lv, t) {
  const bob = Math.sin(t * 2.4) * 4 * dpr;
  drawGlyph(ctx, u.icon, W * 0.5, H * 0.44 + bob, Math.min(W, H) * 0.28, u.accent);
  // Progress bar along bottom of preview
  const bw = W * 0.68;
  const bh = 14 * dpr;
  const bx = (W - bw) / 2;
  const by = H * 0.8;
  ctx.fillStyle = '#FFF9EE';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2 * dpr;
  ctx.fillRect(bx, by, bw, bh);
  const segW = bw / u.maxLevel;
  for (let i = 0; i < u.maxLevel; i++) {
    if (i < lv) {
      ctx.fillStyle = u.accent;
      ctx.fillRect(bx + i * segW + 2 * dpr, by + 2 * dpr, segW - 4 * dpr, bh - 4 * dpr);
    }
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(bx + i * segW, by);
      ctx.lineTo(bx + i * segW, by + bh);
      ctx.stroke();
    }
  }
  ctx.strokeRect(bx, by, bw, bh);
}

function paintBoostStage(ctx, W, H, dpr, b, count, armed, t) {
  const bob = Math.sin(t * 2.6) * 5 * dpr;
  const cx = W * 0.5;
  const cy = H * 0.46 + bob;
  const r = Math.min(W, H) * 0.28;
  if (armed) {
    ctx.save();
    ctx.strokeStyle = b.accent;
    ctx.lineWidth = 3 * dpr;
    ctx.setLineDash([8 * dpr, 6 * dpr]);
    ctx.lineDashOffset = -t * 28 * dpr;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  drawGlyph(ctx, b.icon, cx, cy, r, b.accent);
  ctx.fillStyle = armed ? '#4F7A62' : INK;
  ctx.font = `700 ${Math.round(13 * dpr)}px Fredoka, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(armed ? `ARMED · ×${count} IN STOCK` : `IN STOCK: ×${count}`, W * 0.5, H * 0.86);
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
      drawPuffSample(
        ctx,
        fx,
        cx + Math.cos(a) * r,
        cy + Math.sin(a) * r * T,
        W * 0.06 * (0.75 + (i % 3) * 0.2),
        0.9,
        i
      );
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
