import {
  CATALOG,
  ITEMS,
  DEFAULT_COSMETICS,
  UPGRADES,
  UPGRADE_MAP,
  BOOSTS,
  BOOST_MAP,
  upgradeNextPrice,
  buildRoundModifiers,
} from './catalog.js';

/** Current storage key. Legacy keys are read once and migrated here. */
export const PROFILE_KEY = 'crumbltown.profile.v2';
const LEGACY_KEYS = ['crumbltown.profile.v1', 'crumbltown.shop.v1', 'crumbltown.cosmetics.v1'];
const VERSION = 3;
const MAX_COINS = 1e9;
const MAX_BOOST_STACK = 99;
const CATEGORIES = ['skin', 'puff', 'trail', 'tag'];
const FREE_IDS = CATALOG.filter((item) => item.price === 0).map((item) => item.id);

function emptyUpgrades() {
  const out = {};
  for (const u of UPGRADES) out[u.id] = 0;
  return out;
}

function emptyBoosts() {
  const out = {};
  for (const b of BOOSTS) out[b.id] = 0;
  return out;
}

function freshData() {
  return {
    v: VERSION,
    coins: 0,
    owned: [...FREE_IDS],
    equipped: { ...DEFAULT_COSMETICS },
    upgrades: emptyUpgrades(),
    boosts: emptyBoosts(),
    armedBoosts: [],
  };
}

/** Sanitise any saved blob (v1, v2, or v3): migrate cleanly and enforce invariants. */
export function parseProfile(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  if (data.v !== 1 && data.v !== 2 && data.v !== 3 && data.v !== VERSION) return null;

  const coins = Number.isFinite(data.coins)
    ? Math.min(MAX_COINS, Math.max(0, Math.floor(data.coins)))
    : 0;

  const owned = new Set(FREE_IDS);
  if (Array.isArray(data.owned)) {
    for (const id of data.owned) {
      if (typeof id === 'string' && ITEMS[id]) owned.add(id);
    }
  }

  const equipped = {};
  for (const cat of CATEGORIES) {
    const id = data.equipped && data.equipped[cat];
    const ok = typeof id === 'string' && ITEMS[id] && ITEMS[id].cat === cat && owned.has(id);
    equipped[cat] = ok ? id : DEFAULT_COSMETICS[cat];
  }

  const upgrades = emptyUpgrades();
  if (data.upgrades && typeof data.upgrades === 'object') {
    for (const u of UPGRADES) {
      const lv = Math.floor(Number(data.upgrades[u.id]) || 0);
      upgrades[u.id] = Math.max(0, Math.min(u.prices.length, lv));
    }
  }

  const boosts = emptyBoosts();
  if (data.boosts && typeof data.boosts === 'object') {
    for (const b of BOOSTS) {
      const n = Math.floor(Number(data.boosts[b.id]) || 0);
      boosts[b.id] = Math.max(0, Math.min(MAX_BOOST_STACK, n));
    }
  }

  const armedSet = new Set();
  if (Array.isArray(data.armedBoosts)) {
    for (const id of data.armedBoosts) {
      if (typeof id === 'string' && BOOST_MAP[id] && boosts[id] > 0) armedSet.add(id);
    }
  }

  return {
    v: VERSION,
    coins,
    owned: [...owned],
    equipped,
    upgrades,
    boosts,
    armedBoosts: [...armedSet],
  };
}

function defaultStorage() {
  try {
    const s = window.localStorage;
    const probe = `${PROFILE_KEY}.probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/**
 * Local player profile: coins, cosmetics, permanent upgrades, and one-round boosts.
 * Everything stays in localStorage — no real money, no ads, no personal data.
 */
export class Profile {
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    this.data = this._load();
  }

  _readRaw() {
    if (!this.storage) return null;
    try {
      const cur = this.storage.getItem(PROFILE_KEY);
      if (cur != null) return { raw: cur, from: PROFILE_KEY };
      for (const key of LEGACY_KEYS) {
        const raw = this.storage.getItem(key);
        if (raw != null) return { raw, from: key };
      }
    } catch {
      return null;
    }
    return null;
  }

  _load() {
    const found = this._readRaw();
    if (!found) return freshData();
    const parsed = parseProfile(found.raw);
    if (!parsed) {
      try {
        this.storage.setItem(`${PROFILE_KEY}.corrupt`, found.raw);
      } catch {
        /* keep going with defaults */
      }
      return freshData();
    }
    this.data = parsed;
    const wrote = this.save();
    if (wrote && found.from !== PROFILE_KEY) {
      for (const key of LEGACY_KEYS) {
        try {
          this.storage.removeItem(key);
        } catch {
          /* ignore */
        }
      }
    }
    return parsed;
  }

  /** @returns {boolean} true when the profile was persisted. */
  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(PROFILE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  get coins() {
    return this.data.coins;
  }

  owns(id) {
    return this.data.owned.includes(id);
  }

  equippedId(cat) {
    const id = this.data.equipped[cat];
    if (typeof id === 'string' && ITEMS[id] && ITEMS[id].cat === cat && this.owns(id)) return id;
    this.data.equipped[cat] = DEFAULT_COSMETICS[cat];
    return this.data.equipped[cat];
  }

  upgradeLevel(id) {
    const u = UPGRADE_MAP[id];
    if (!u) return 0;
    const lv = Math.floor(Number(this.data.upgrades && this.data.upgrades[id]) || 0);
    return Math.max(0, Math.min(u.prices.length, lv));
  }

  boostCount(id) {
    if (!BOOST_MAP[id]) return 0;
    const n = Math.floor(Number(this.data.boosts && this.data.boosts[id]) || 0);
    return Math.max(0, Math.min(MAX_BOOST_STACK, n));
  }

  isBoostArmed(id) {
    return this.boostCount(id) > 0 && Array.isArray(this.data.armedBoosts) && this.data.armedBoosts.includes(id);
  }

  armedBoosts() {
    return (this.data.armedBoosts || []).filter((id) => BOOST_MAP[id] && this.boostCount(id) > 0);
  }

  /** Re-apply all invariants (owned/equipped, upgrade levels, boost stock). */
  sanitize() {
    const owned = new Set(FREE_IDS);
    for (const id of this.data.owned || []) {
      if (typeof id === 'string' && ITEMS[id]) owned.add(id);
    }
    this.data.owned = [...owned];
    if (!this.data.equipped) this.data.equipped = { ...DEFAULT_COSMETICS };
    for (const cat of CATEGORIES) {
      const id = this.data.equipped[cat];
      const ok = typeof id === 'string' && ITEMS[id] && ITEMS[id].cat === cat && owned.has(id);
      if (!ok) this.data.equipped[cat] = DEFAULT_COSMETICS[cat];
    }
    if (!this.data.upgrades) this.data.upgrades = emptyUpgrades();
    for (const u of UPGRADES) {
      const lv = Math.floor(Number(this.data.upgrades[u.id]) || 0);
      this.data.upgrades[u.id] = Math.max(0, Math.min(u.prices.length, lv));
    }
    if (!this.data.boosts) this.data.boosts = emptyBoosts();
    for (const b of BOOSTS) {
      const n = Math.floor(Number(this.data.boosts[b.id]) || 0);
      this.data.boosts[b.id] = Math.max(0, Math.min(MAX_BOOST_STACK, n));
    }
    this.data.armedBoosts = [...new Set((this.data.armedBoosts || []).filter((id) => BOOST_MAP[id] && this.data.boosts[id] > 0))];
    this.data.v = VERSION;
    this.save();
    return this.data;
  }

  cosmetics() {
    this.sanitize();
    return { ...this.data.equipped };
  }

  earn(amount) {
    const n = Math.max(0, Math.floor(Number(amount) || 0));
    this.data.coins = Math.min(MAX_COINS, this.data.coins + n);
    this.save();
    return this.data.coins;
  }

  buy(id) {
    const item = ITEMS[id];
    if (!item || this.owns(id) || this.data.coins < item.price) return false;
    this.data.coins -= item.price;
    this.data.owned.push(id);
    this.save();
    return true;
  }

  equip(id) {
    const item = ITEMS[id];
    if (!item || !this.owns(id)) return false;
    this.data.equipped[item.cat] = id;
    this.save();
    return true;
  }

  buyUpgrade(id) {
    const u = UPGRADE_MAP[id];
    if (!u) return false;
    const lv = this.upgradeLevel(id);
    const price = upgradeNextPrice(id, lv);
    if (price === null || this.data.coins < price) return false;
    this.data.coins -= price;
    this.data.upgrades[id] = lv + 1;
    this.save();
    return true;
  }

  buyBoost(id) {
    const b = BOOST_MAP[id];
    if (!b || this.data.coins < b.price || this.boostCount(id) >= MAX_BOOST_STACK) return false;
    this.data.coins -= b.price;
    this.data.boosts[id] = this.boostCount(id) + 1;
    if (!this.data.armedBoosts.includes(id)) this.data.armedBoosts.push(id);
    this.save();
    return true;
  }

  toggleBoost(id) {
    if (!BOOST_MAP[id] || this.boostCount(id) <= 0) return false;
    const idx = this.data.armedBoosts.indexOf(id);
    if (idx >= 0) this.data.armedBoosts.splice(idx, 1);
    else this.data.armedBoosts.push(id);
    this.save();
    return true;
  }

  /** Consume armed boosts when a round begins and return the active round modifiers. */
  consumeForRound() {
    this.sanitize();
    const active = [];
    for (const id of this.data.armedBoosts) {
      if (this.data.boosts[id] > 0) {
        this.data.boosts[id] -= 1;
        active.push(id);
      }
    }
    this.data.armedBoosts = [];
    this.save();
    return buildRoundModifiers(this.data.upgrades, active);
  }

  /** Read-only preview of modifiers (without consuming boosts). */
  previewModifiers() {
    return buildRoundModifiers(this.data.upgrades, this.armedBoosts());
  }
}
