/**
 * Round payouts. Top placements matter most; swallowing rivals and golden
 * props add to it; eating the town adds a capped, log-scaled appetite bonus.
 * Typical round: ~20–40 coins. A win: ~60–80. Local only, no purchases.
 */
export const REWARD = {
  place: [40, 24, 14],
  placeFloor: 12,
  swallowEach: 5,
  swallowCap: 25,
  goldEach: 5,
  appetiteCap: 18,
  dailyWin: 25,
};

const STORAGE_KEY = 'crumbltown.dailyWin.v1';

/** Log-scaled so huge late-round scores don't swamp placement. */
export function appetiteCoins(score) {
  const s = Math.max(0, Number(score) || 0);
  if (s < 1200) return 0;
  return Math.min(REWARD.appetiteCap, Math.floor(Math.log2(s / 1200) * 2.4));
}

export function roundReward({
  score,
  place,
  swallows = 0,
  gold = 0,
  dailyWin = false,
  coinBonusPct = 0,
  doubleCoins = false,
}) {
  const safeScore = Math.max(0, Math.floor(score || 0));
  const safeSwallows = Math.max(0, Math.floor(swallows || 0));
  const safeGold = Math.max(0, Math.floor(gold || 0));
  const lines = [
    {
      id: 'appetite',
      label: 'Appetite',
      detail: safeScore.toLocaleString('en-US'),
      value: appetiteCoins(safeScore),
    },
    {
      id: 'place',
      label: 'Placement',
      detail: ordinal(place),
      value: REWARD.place[place - 1] ?? REWARD.placeFloor,
    },
    {
      id: 'swallows',
      label: 'Rival holes you swallowed',
      detail: String(safeSwallows),
      value: Math.min(REWARD.swallowCap, safeSwallows * REWARD.swallowEach),
    },
  ];
  if (safeGold > 0) {
    lines.push({
      id: 'gold',
      label: 'Golden props',
      detail: String(safeGold),
      value: safeGold * REWARD.goldEach,
    });
  }
  if (dailyWin) {
    lines.push({ id: 'daily', label: 'Daily first win', detail: 'bonus', value: REWARD.dailyWin });
  }
  let subtotal = lines.reduce((sum, line) => sum + line.value, 0);
  const pct = Math.max(0, Number(coinBonusPct) || 0);
  if (pct > 0 && subtotal > 0) {
    const extra = Math.max(1, Math.round(subtotal * pct));
    lines.push({
      id: 'upgrade-coins',
      label: 'Coin bonus upgrade',
      detail: `+${Math.round(pct * 100)}%`,
      value: extra,
    });
    subtotal += extra;
  }
  if (doubleCoins && subtotal > 0) {
    lines.push({
      id: 'boost-double',
      label: 'Double coins boost',
      detail: '2×',
      value: subtotal,
    });
    subtotal *= 2;
  }
  return { lines, total: subtotal };
}

/** Local calendar day, e.g. 2026-12-02. */
export function dayKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * True exactly once per local day: the caller should only ask after a win.
 * Remembers the day in localStorage; no account, no network.
 */
let memoryDay = null;

export function claimDailyWin(storage, now = new Date()) {
  const today = dayKey(now);
  let last = memoryDay;
  try {
    if (storage) last = storage.getItem(STORAGE_KEY);
  } catch {
    last = memoryDay;
  }
  if (last === today) return false;
  memoryDay = today;
  try {
    if (storage) storage.setItem(STORAGE_KEY, today);
  } catch {
    /* quota or private mode: the in-memory day still blocks a second bonus */
  }
  return true;
}

function ordinal(place) {
  if (place === 1) return '1st';
  if (place === 2) return '2nd';
  if (place === 3) return '3rd';
  return `${place}th`;
}
