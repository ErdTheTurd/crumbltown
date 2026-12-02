/** Object archetypes: radius = swallow threshold; mass drives score/growth. */
export const KINDS = {
  crumb: { radius: 6, mass: 1, score: 5, label: 'crumb' },
  cone: { radius: 10, mass: 2, score: 12, label: 'cone' },
  hydrant: { radius: 12, mass: 3, score: 18, label: 'hydrant' },
  person: { radius: 11, mass: 3, score: 20, label: 'person' },
  bike: { radius: 16, mass: 5, score: 35, label: 'bike' },
  bench: { radius: 18, mass: 6, score: 40, label: 'bench' },
  kiosk: { radius: 26, mass: 12, score: 80, label: 'kiosk' },
  tree: { radius: 28, mass: 14, score: 90, label: 'tree' },
  car: { radius: 34, mass: 22, score: 140, label: 'car' },
  van: { radius: 42, mass: 32, score: 200, label: 'van' },
  house: { radius: 58, mass: 55, score: 380, label: 'house' },
  shop: { radius: 72, mass: 80, score: 520, label: 'shop' },
  building: { radius: 95, mass: 130, score: 900, label: 'building' },
};

export const KIND_LIST = Object.keys(KINDS);

/** Spawn weights early → late density biases handled in World. */
export const SPAWN_WEIGHTS = [
  ['crumb', 18],
  ['cone', 14],
  ['hydrant', 8],
  ['person', 16],
  ['bike', 10],
  ['bench', 8],
  ['kiosk', 6],
  ['tree', 10],
  ['car', 8],
  ['van', 4],
  ['house', 5],
  ['shop', 3],
  ['building', 2],
];

export function pickKind(rng) {
  let total = 0;
  for (let i = 0; i < SPAWN_WEIGHTS.length; i++) total += SPAWN_WEIGHTS[i][1];
  let r = rng() * total;
  for (let i = 0; i < SPAWN_WEIGHTS.length; i++) {
    r -= SPAWN_WEIGHTS[i][1];
    if (r <= 0) return SPAWN_WEIGHTS[i][0];
  }
  return 'crumb';
}
