/**
 * Shop catalog: permanent upgrades, one-round boosts, and cosmetics.
 * Cosmetics are plain string ids so a multiplayer peer can render the same look.
 * Local coins only — no real money, no ads, no personal data.
 */
export const TABS = [
  { id: 'upgrade', label: 'Upgrades' },
  { id: 'boost', label: 'Boosts' },
  { id: 'skin', label: 'Holes' },
  { id: 'puff', label: 'Gulp puffs' },
  { id: 'trail', label: 'Trails' },
  { id: 'tag', label: 'Name tags' },
];

/**
 * Permanent, levelled upgrades (player-only; bots never receive upgrades).
 * Values are intentionally modest so max-level players still face real bot pressure.
 */
export const UPGRADES = [
  {
    id: 'upg:size',
    cat: 'upgrade',
    icon: 'size',
    accent: '#4F7A62',
    name: 'Starting size',
    blurb: 'Open each round slightly wider so early snacks drop in sooner.',
    maxLevel: 5,
    prices: [120, 260, 480, 800, 1250],
    values: [0, 0.5, 1, 1.5, 2, 2.5],
    format: (v) => (v === 0 ? 'Base (24)' : `+${v} radius`),
  },
  {
    id: 'upg:speed',
    cat: 'upgrade',
    icon: 'speed',
    accent: '#D19A2E',
    name: 'Top speed',
    blurb: 'Glide a little brisker across streets and parks.',
    maxLevel: 5,
    prices: [140, 300, 540, 880, 1350],
    values: [0, 0.015, 0.03, 0.045, 0.06, 0.08],
    format: (v) => (v === 0 ? 'Base' : `+${+(v * 100).toFixed(1)}%`),
  },
  {
    id: 'upg:pull',
    cat: 'upgrade',
    icon: 'pull',
    accent: '#B86B52',
    name: 'Tip rim',
    blurb: 'Bevel the hole edge so overhanging props tip over the lip a bit sooner.',
    maxLevel: 5,
    prices: [130, 280, 520, 860, 1300],
    values: [0, 0.03, 0.06, 0.09, 0.12, 0.15],
    format: (v) => (v === 0 ? 'Base rim' : `+${Math.round(v * 100)}% tip rim`),
  },
  {
    id: 'upg:powerdur',
    cat: 'upgrade',
    icon: 'powerdur',
    accent: '#5889A0',
    name: 'Power-up duration',
    blurb: 'Keep Wide Rim, Speed, Grow, and Shield running longer.',
    maxLevel: 4,
    prices: [150, 340, 620, 1000],
    values: [0, 0.08, 0.16, 0.24, 0.32],
    format: (v) => (v === 0 ? 'Base' : `+${Math.round(v * 100)}% time`),
  },
  {
    id: 'upg:coins',
    cat: 'upgrade',
    icon: 'coins',
    accent: '#C9952A',
    name: 'Coin bonus',
    blurb: 'Earn extra coins from every finished round.',
    maxLevel: 5,
    prices: [160, 360, 660, 1050, 1600],
    values: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
    format: (v) => (v === 0 ? 'Base' : `+${Math.round(v * 100)}% coins`),
  },
  {
    id: 'upg:protect',
    cat: 'upgrade',
    icon: 'protect',
    accent: '#4F7FA8',
    name: 'Respawn shield',
    blurb: 'Stay safe from rival holes longer after respawning.',
    maxLevel: 4,
    prices: [100, 220, 400, 650],
    values: [0, 0.75, 1.5, 2.25, 3.0],
    format: (v) => `${(2 + v).toFixed(2).replace(/\.00$/, '')}s safe`,
  },
  {
    id: 'upg:pickups',
    cat: 'upgrade',
    icon: 'pickups',
    accent: '#9C5E7E',
    name: 'Lucky pickups',
    blurb: 'Boost how often power-ups and golden props appear on the map.',
    maxLevel: 4,
    prices: [140, 320, 580, 950],
    values: [0, 0.08, 0.16, 0.24, 0.32],
    format: (v) => (v === 0 ? 'Base' : `+${Math.round(v * 100)}% spawns`),
  },
];

/** One-round consumables bought with coins and armed before a round starts. */
export const BOOSTS = [
  {
    id: 'boost:headstart',
    cat: 'boost',
    icon: 'headstart',
    accent: '#4F7A62',
    name: 'Head start',
    shortName: 'Head start',
    price: 60,
    blurb: 'Begin the next round +3.5 radius bigger right out of the gate.',
    effect: '+3.5 start radius · 1 round',
  },
  {
    id: 'boost:shield',
    cat: 'boost',
    icon: 'shield',
    accent: '#4F7FA8',
    name: 'Starting shield',
    shortName: 'Start shield',
    price: 50,
    blurb: 'Open the next round with 10s of rival protection.',
    effect: '10s opening shield · 1 round',
  },
  {
    id: 'boost:doublecoins',
    cat: 'boost',
    icon: 'doublecoins',
    accent: '#C9952A',
    name: 'Double coins',
    shortName: '2× Coins',
    price: 90,
    blurb: 'Double your total coin payout at the end of the next round.',
    effect: '2× round coins · 1 round',
  },
  {
    id: 'boost:pickupmagnet',
    cat: 'boost',
    icon: 'pickupmagnet',
    accent: '#B86B52',
    name: 'Wide rim boost',
    shortName: 'Wide rim',
    price: 75,
    blurb: 'Widen your tip zone and pickup catch edge for the whole round.',
    effect: '+12% tip rim · wider pickup edge · 1 round',
  },
];

export const UPGRADE_MAP = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));
export const BOOST_MAP = Object.fromEntries(BOOSTS.map((b) => [b.id, b]));

export const CATALOG = [
  // Hole skins (18 total: 9 original + 9 new, including 3 premium 2,000–5,000)
  { id: 'skin:classic', cat: 'skin', name: 'Cracked earth', price: 0, blurb: 'The original hole, dug in honest dirt.' },
  { id: 'skin:cookie', cat: 'skin', name: 'Cookie crumb', price: 150, blurb: 'A golden crumbly rim with chocolate chips in the wall.' },
  { id: 'skin:pebble', cat: 'skin', name: 'River pebbles', price: 200, blurb: 'A ring of smooth stones, stacked like a dry wall.' },
  { id: 'skin:donut', cat: 'skin', name: 'Glazed donut', price: 250, blurb: 'Berry-glazed pastry rim dotted with bakery sprinkles.' },
  { id: 'skin:manhole', cat: 'skin', name: 'Manhole', price: 300, blurb: 'Iron cover rim with bolts, and a ladder going down.' },
  { id: 'skin:tin', cat: 'skin', name: 'Tin can', price: 400, blurb: 'A ribbed tin rim with rivets and a few honest dents.' },
  { id: 'skin:waffle', cat: 'skin', name: 'Honey waffle', price: 450, blurb: 'Toasted waffle rim with warm amber honey inside.' },
  { id: 'skin:mossy', cat: 'skin', name: 'Mossy well', price: 500, blurb: 'Damp stone rim, with moss dripping down the wall.' },
  { id: 'skin:mosaic', cat: 'skin', name: 'Tile mosaic', price: 650, blurb: 'Hand-cut terracotta and sea-blue tiles all round.' },
  { id: 'skin:compass', cat: 'skin', name: 'Brass compass', price: 750, blurb: 'Engraved brass bezel with cardinal ticks and dial wall.' },
  { id: 'skin:brick', cat: 'skin', name: 'Brick well', price: 800, blurb: 'Laid brick courses all the way to the bottom.' },
  { id: 'skin:koi', cat: 'skin', name: 'Koi pond', price: 950, blurb: 'Flagstone rim with lily pads and bright koi below.' },
  { id: 'skin:sandbox', cat: 'skin', name: 'Sandbox', price: 1000, blurb: 'A plank rim around a sand-speckled wall.' },
  { id: 'skin:record', cat: 'skin', name: 'Vinyl groove', price: 1200, blurb: 'Pressed record grooves spinning around a mustard label.' },
  { id: 'skin:stained', cat: 'skin', name: 'Stained glass', price: 1500, blurb: 'Lead-framed amber, teal, and ruby panes lit from above.' },
  { id: 'skin:clockwork', cat: 'skin', name: 'Clockwork vault', price: 2200, blurb: 'Interlocking brass gears, rivets, and watch-spring depth.' },
  { id: 'skin:gilded', cat: 'skin', name: 'Gilded crown', price: 3500, blurb: 'Hammered gold filigree set with gems over deep velvet.' },
  { id: 'skin:starlight', cat: 'skin', name: 'Starlight astrolabe', price: 5000, blurb: 'Brass observatory ring framing an inked midnight sky.' },

  // Gulp puffs (9 total)
  { id: 'puff:dust', cat: 'puff', name: 'Dust', price: 0, fx: 'dust', blurb: 'Plain dust kicked off the rim.' },
  { id: 'puff:leaves', cat: 'puff', name: 'Autumn leaves', price: 150, fx: 'leaves', blurb: 'A flurry of leaves when something drops in.' },
  { id: 'puff:bubbles', cat: 'puff', name: 'Soap bubbles', price: 220, fx: 'bubbles', blurb: 'Iridescent little bubbles floating up from every bite.' },
  { id: 'puff:smoke', cat: 'puff', name: 'Chimney smoke', price: 300, fx: 'smoke', blurb: 'Slow grey puffs that drift up out of the hole.' },
  { id: 'puff:petals', cat: 'puff', name: 'Blossom petals', price: 400, fx: 'petals', blurb: 'Soft orchard petals scattered on every gulp.' },
  { id: 'puff:confetti', cat: 'puff', name: 'Confetti', price: 600, fx: 'confetti', blurb: 'Paper confetti for every gulp.' },
  { id: 'puff:sparks', cat: 'puff', name: 'Forge sparks', price: 750, fx: 'sparks', blurb: 'Warm amber embers popping off the rim.' },
  { id: 'puff:coins', cat: 'puff', name: 'Gold clinks', price: 1400, fx: 'coins', blurb: 'A celebratory burst of golden tokens.' },
  { id: 'puff:stars', cat: 'puff', name: 'Starlight dust', price: 2400, fx: 'stars', blurb: 'Inked golden stars sparkling up from the abyss.' },

  // Trails (8 total)
  { id: 'trail:none', cat: 'trail', name: 'No trail', price: 0, blurb: 'Nothing left behind while you roll.' },
  { id: 'trail:dust', cat: 'trail', name: 'Dust kicks', price: 150, fx: 'dust-kick', blurb: 'Small dust puffs as you move.' },
  { id: 'trail:petals', cat: 'trail', name: 'Petal drift', price: 250, fx: 'petals', blurb: 'Orchard blossoms fluttering in your wake.' },
  { id: 'trail:crumbs', cat: 'trail', name: 'Crumb trail', price: 350, fx: 'crumbs', blurb: 'Crumbs drop behind you as you move.' },
  { id: 'trail:bubbles', cat: 'trail', name: 'Bubble wake', price: 450, fx: 'bubbles', blurb: 'Floating soap bubbles trailing along the road.' },
  { id: 'trail:ink', cat: 'trail', name: 'Ink splatters', price: 700, fx: 'ink', blurb: 'Storybook fountain-pen drops scattered behind you.' },
  { id: 'trail:sparks', cat: 'trail', name: 'Ember trail', price: 1100, fx: 'sparks', blurb: 'Crackling workshop embers glowing as you cruise.' },
  { id: 'trail:stardust', cat: 'trail', name: 'Starlight wake', price: 2200, fx: 'stars', blurb: 'A shimmering ribbon of golden stars.' },

  // Name tags (11 total)
  { id: 'tag:plain', cat: 'tag', name: 'Plain', price: 0, blurb: 'The standard name label.' },
  { id: 'tag:ticket', cat: 'tag', name: 'Ticket', price: 120, blurb: 'A paper ticket with notched ends.' },
  { id: 'tag:kraft', cat: 'tag', name: 'Kraft label', price: 150, blurb: 'Brown shipping tag with a string hole.' },
  { id: 'tag:ribbon', cat: 'tag', name: 'Ribbon', price: 250, blurb: 'A moss-green ribbon banner.' },
  { id: 'tag:wood', cat: 'tag', name: 'Carved sign', price: 300, blurb: 'Warm timber signboard with brass corner pins.' },
  { id: 'tag:chalk', cat: 'tag', name: 'Chalkboard', price: 400, blurb: 'Chalk letters on a wooden slate.' },
  { id: 'tag:stamp', cat: 'tag', name: 'Rubber stamp', price: 600, blurb: 'Bold ink stamp with a double border.' },
  { id: 'tag:brass', cat: 'tag', name: 'Brass plaque', price: 850, blurb: 'Burnished brass nameplate with corner rivets.' },
  { id: 'tag:wax', cat: 'tag', name: 'Wax seal', price: 1200, blurb: 'Parchment strip sealed in deep crimson wax.' },
  { id: 'tag:gilded', cat: 'tag', name: 'Gilded crest', price: 2000, blurb: 'Gold-leaf frame with an inked heraldic trim.' },
  { id: 'tag:royal', cat: 'tag', name: 'Starlight banner', price: 3200, blurb: 'Midnight-blue pennant stitched with gold stars.' },
];

export const ITEMS = Object.fromEntries(CATALOG.map((item) => [item.id, item]));

export const DEFAULT_COSMETICS = Object.freeze({
  skin: 'skin:classic',
  puff: 'puff:dust',
  trail: 'trail:none',
  tag: 'tag:plain',
});

export function tierOf(item) {
  if (item.cat === 'upgrade') return 'Permanent upgrade';
  if (item.cat === 'boost') return '1-round boost';
  if (item.price === 0) return 'Free';
  if (item.price >= 2000) return 'Premium';
  if (item.price <= 250) return 'Common';
  if (item.price <= 750) return 'Uncommon';
  return 'Rare';
}

export function fxOf(id) {
  const item = ITEMS[id];
  return item && item.fx ? item.fx : null;
}

export function upgradeLevelValue(id, level) {
  const u = UPGRADE_MAP[id];
  if (!u) return 0;
  const lv = Math.max(0, Math.min(u.prices.length, level | 0));
  return u.values[lv];
}

export function upgradeNextPrice(idOrObj, level) {
  const u = typeof idOrObj === 'string' ? UPGRADE_MAP[idOrObj] : idOrObj;
  if (!u || !u.prices) return null;
  const lv = Math.max(0, Math.min(u.prices.length, level | 0));
  return lv < u.prices.length ? u.prices[lv] : null;
}

/**
 * Compute active round modifiers for the local player from upgrades + armed boosts.
 * Bots never receive modifiers.
 */
export function buildRoundModifiers(upgrades = {}, activeBoosts = []) {
  const boostSet = new Set(activeBoosts);
  const startRadiusBonus =
    upgradeLevelValue('upg:size', upgrades['upg:size']) + (boostSet.has('boost:headstart') ? 3.5 : 0);
  const speedMult = 1 + upgradeLevelValue('upg:speed', upgrades['upg:speed']);
  const pullBonus = upgradeLevelValue('upg:pull', upgrades['upg:pull']);
  const powerDurMult = 1 + upgradeLevelValue('upg:powerdur', upgrades['upg:powerdur']);
  const coinBonusPct = upgradeLevelValue('upg:coins', upgrades['upg:coins']);
  const respawnProtect = 2 + upgradeLevelValue('upg:protect', upgrades['upg:protect']);
  const pickupSpawnBonus = upgradeLevelValue('upg:pickups', upgrades['upg:pickups']);
  return {
    startRadiusBonus,
    speedMult,
    pullBonus,
    powerDurMult,
    coinBonusPct,
    respawnProtect,
    pickupSpawnBonus,
    startShieldDur: boostSet.has('boost:shield') ? 10 : 0,
    doubleCoins: boostSet.has('boost:doublecoins'),
    pickupMagnet: boostSet.has('boost:pickupmagnet'),
    boosts: [...boostSet],
  };
}

/** Maxed-out permanent upgrades (used by balance-sim to verify bots still give a fight). */
export function maxUpgradesMap() {
  const out = {};
  for (const u of UPGRADES) out[u.id] = u.prices.length;
  return out;
}
