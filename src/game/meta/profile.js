import { CATALOG, ITEMS, DEFAULT_COSMETICS } from './catalog.js';

/** Current key. Older keys are read once and migrated here. */
export const PROFILE_KEY = 'crumbltown.profile.v2';
const LEGACY_KEYS = ['crumbltown.profile.v1', 'crumbltown.shop.v1', 'crumbltown.cosmetics.v1'];
const VERSION = 2;
const MAX_COINS = 1e9;
const CATEGORIES = ['skin', 'puff', 'trail', 'tag'];
const FREE_IDS = CATALOG.filter((item) => item.price === 0).map((item) => item.id);

function freshData() {
  return { v: VERSION, coins: 0, owned: [...FREE_IDS], equipped: { ...DEFAULT_COSMETICS } };
}

/** Sanitise any saved blob: free items always owned; equipped must be owned. */
export function parseProfile(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  // Accept v1 and v2; reject unknown shapes.
  if (data.v !== 1 && data.v !== 2 && data.v !== VERSION) return null;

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

  return { v: VERSION, coins, owned: [...owned], equipped };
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
 * Coins, owned and equipped cosmetics. Everything is local; there are no
 * purchases, accounts or network calls.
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
    // Always rewrite to the current key so equipped/owned stay consistent and
    // stale legacy keys (cookie equipped without ownership, etc.) are retired.
    // Only drop legacy keys after a successful v2 write so a quota miss can't
    // erase the only durable copy.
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

  /** @returns {boolean} true when the v2 profile was persisted. */
  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(PROFILE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      /* quota or private mode: the session still works */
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

  /** Re-apply owned/equipped invariants (stale keys, mid-session corruption). */
  sanitize() {
    const owned = new Set(FREE_IDS);
    for (const id of this.data.owned) {
      if (typeof id === 'string' && ITEMS[id]) owned.add(id);
    }
    this.data.owned = [...owned];
    for (const cat of CATEGORIES) {
      const id = this.data.equipped[cat];
      const ok = typeof id === 'string' && ITEMS[id] && ITEMS[id].cat === cat && owned.has(id);
      if (!ok) this.data.equipped[cat] = DEFAULT_COSMETICS[cat];
    }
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
}
