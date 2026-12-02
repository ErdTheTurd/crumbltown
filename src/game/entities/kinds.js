/**
 * Object archetypes: radius = swallow threshold; mass drives score/growth.
 * w/d = ground footprint, h = wall/body height (world units, before per-object scale).
 */
export const KINDS = {
  crumb: { radius: 6, mass: 1, score: 5, w: 8, d: 6, h: 3 },
  cone: { radius: 8, mass: 2, score: 10, w: 8, d: 8, h: 14 },
  lamp: { radius: 9, mass: 2, score: 12, w: 6, d: 6, h: 36 },
  hydrant: { radius: 10, mass: 3, score: 16, w: 8, d: 8, h: 14 },
  mailbox: { radius: 9, mass: 2, score: 14, w: 8, d: 8, h: 16 },
  person: { radius: 10, mass: 3, score: 20, w: 9, d: 6, h: 22 },
  planter: { radius: 12, mass: 4, score: 24, w: 16, d: 10, h: 8 },
  cafe: { radius: 11, mass: 3, score: 22, w: 14, d: 14, h: 10 },
  bike: { radius: 15, mass: 5, score: 32, w: 26, d: 8, h: 14 },
  bench: { radius: 17, mass: 6, score: 40, w: 30, d: 10, h: 12 },
  kiosk: { radius: 26, mass: 12, score: 80, w: 40, d: 28, h: 28 },
  tree: { radius: 26, mass: 14, score: 90, w: 30, d: 20, h: 40 },
  // Farm fringe snacks — edible from the opening radius (~22).
  hay: { radius: 11, mass: 5, score: 28, w: 22, d: 16, h: 14 },
  sheep: { radius: 10, mass: 4, score: 26, w: 18, d: 10, h: 14 },
  crate: { radius: 11, mass: 5, score: 30, w: 18, d: 16, h: 14 },
  fencepost: { radius: 8, mass: 2, score: 12, w: 6, d: 6, h: 16 },
  tractor: { radius: 24, mass: 18, score: 140, w: 58, d: 28, h: 26 },
  silo: { radius: 28, mass: 32, score: 260, w: 44, d: 44, h: 88 },
  boat: { radius: 24, mass: 16, score: 120, w: 52, d: 22, h: 18 },
  // Swallow thresholds tuned so a casual player hits cars ~15–20s and houses ~45–50s.
  car: { radius: 27, mass: 20, score: 140, w: 56, d: 26, h: 18 },
  van: { radius: 36, mass: 28, score: 200, w: 68, d: 30, h: 24 },
  house: { radius: 46, mass: 48, score: 380, w: 92, d: 66, h: 34 },
  // Mid-rise flats / terraces — denser districts between suburbs and downtown.
  flats: { radius: 58, mass: 62, score: 460, w: 108, d: 72, h: 96 },
  shop: { radius: 72, mass: 80, score: 520, w: 112, d: 80, h: 52 },
  warehouse: { radius: 68, mass: 70, score: 480, w: 150, d: 90, h: 48 },
  school: { radius: 64, mass: 66, score: 440, w: 130, d: 90, h: 56 },
  hospital: { radius: 78, mass: 88, score: 580, w: 140, d: 100, h: 72 },
  church: { radius: 60, mass: 70, score: 500, w: 80, d: 100, h: 110 },
  building: { radius: 95, mass: 130, score: 900, w: 140, d: 110, h: 118 },
  // Late-game skyline — tall extruded silhouettes that read at distance.
  skyscraper: { radius: 118, mass: 180, score: 1400, w: 78, d: 78, h: 240 },
  tower: { radius: 70, mass: 110, score: 1200, w: 72, d: 72, h: 210 },
};

export const KIND_LIST = Object.keys(KINDS);

/** Variant counts per kind (sprite silhouettes, not recolors only). */
export const VARIANTS = {
  crumb: 3,
  cone: 2,
  lamp: 2,
  hydrant: 2,
  mailbox: 2,
  person: 10,
  planter: 3,
  cafe: 3,
  bike: 3,
  bench: 2,
  kiosk: 5,
  tree: 6,
  hay: 3,
  sheep: 3,
  crate: 3,
  fencepost: 2,
  tractor: 2,
  silo: 2,
  boat: 3,
  car: 6,
  van: 3,
  house: 6,
  flats: 5,
  shop: 6,
  warehouse: 3,
  school: 2,
  hospital: 2,
  church: 2,
  building: 4,
  skyscraper: 6,
  tower: 2,
};
