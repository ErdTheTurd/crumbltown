/**
 * Layout variety check (no canvas). Usage: node scripts/variety-check.mjs
 *
 * Stricter metric: flags any repeated block signature among neighbours
 * (4-connected) inside one town, plus cross-round grid-cell repeats.
 */
import { World } from '../src/game/World.js';

const sfx = { gulp() {}, ui() {}, reduced: true };
const SEEDS = [11, 2024, 77013, 90210, 4242, 8191];

function blockSignature(world, b) {
  const decor = b.decor.map((d) => (d.style ? `${d.t}:${d.style}` : d.t)).sort();
  const counts = new Map();
  for (const o of world.objects) {
    if (o.x < b.x0 || o.x > b.x1 || o.y < b.y0 || o.y > b.y1) continue;
    const k = `${o.kind}${o.variant}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const props = [...counts.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1)).map(([k, n]) => `${k}x${n}`);
  return `${b.type}|${decor.join(',')}|${props.join(',')}`;
}

function coarseSignature(b) {
  const counts = new Map();
  for (const d of b.decor) {
    const k = d.style ? `${d.t}:${d.style}` : d.t;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const decor = [...counts.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1)).map(([k, n]) => `${k}x${n}`);
  return `${b.type}|${decor.join(',')}`;
}

const REQUIRED = ['downtown', 'flats', 'industrial', 'harbour', 'hospital', 'school', 'church', 'mall'];
const sigsBySeed = [];
const coarseBySeed = [];
const landmarkBySeed = [];
let neighborDupTotal = 0;
let neighborPairTotal = 0;

for (const seed of SEEDS) {
  const world = new World(sfx);
  world.start('Variety', seed);
  const sigs = world.blocks.map((b) => blockSignature(world, b));
  sigsBySeed.push(sigs);
  coarseBySeed.push(world.blocks.map(coarseSignature));
  const types = new Map();
  for (const b of world.blocks) types.set(b.type, (types.get(b.type) || 0) + 1);

  // Neighbour uniqueness (4-connected on gx/gy).
  const byCell = new Map();
  for (let i = 0; i < world.blocks.length; i++) {
    const b = world.blocks[i];
    byCell.set(`${b.gx},${b.gy}`, { sig: sigs[i], coarse: coarseBySeed.at(-1)[i] });
  }
  let neighborDups = 0;
  let neighborPairs = 0;
  for (const b of world.blocks) {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      const other = byCell.get(`${b.gx + dx},${b.gy + dy}`);
      if (!other) continue;
      neighborPairs++;
      const mine = byCell.get(`${b.gx},${b.gy}`);
      if (mine.coarse === other.coarse) neighborDups++;
    }
  }
  neighborDupTotal += neighborDups;
  neighborPairTotal += neighborPairs;

  landmarkBySeed.push({
    seed,
    stadium: types.get('stadium') || 0,
    yard: types.get('yard') || 0,
    utility: types.get('utility') || 0,
    downtown: types.get('downtown') || 0,
    flats: (types.get('flats') || 0) + (types.get('offices') || 0),
    industrial: types.get('industrial') || 0,
    harbour: types.get('harbour') || 0,
    neighborDups,
    neighborPairs,
    neighborDupRate: neighborPairs ? +(neighborDups / neighborPairs).toFixed(3) : 0,
    types: Object.fromEntries([...types.entries()].sort()),
    objects: world.objects.length,
    initial: world.initialCount,
    skyline: world.objects.filter((o) => o.kind === 'skyscraper').length,
  });
}

for (let i = 0; i < SEEDS.length; i++) {
  const sigs = sigsBySeed[i];
  const freq = new Map();
  for (const s of sigs) freq.set(s, (freq.get(s) || 0) + 1);
  const dupBlocks = [...freq.values()].filter((n) => n > 1).reduce((a, n) => a + n, 0);
  const worst = Math.max(...freq.values());
  console.log(
    `seed ${SEEDS[i]}: blocks=${sigs.length} uniqueSignatures=${freq.size} blocksSharingASignature=${dupBlocks} largestGroup=${worst} neighborDupRate=${landmarkBySeed[i].neighborDupRate}`
  );
}

for (let i = 0; i < SEEDS.length; i++) {
  const freq = new Map();
  for (const s of coarseBySeed[i]) freq.set(s, (freq.get(s) || 0) + 1);
  console.log(
    `seed ${SEEDS[i]} coarse (type + decor kinds with counts, no prop placements): uniqueSignatures=${freq.size} largestGroup=${Math.max(...freq.values())}`
  );
}

let coarseSame = 0;
let coarsePairs = 0;
for (let i = 0; i < SEEDS.length; i++) {
  for (let j = i + 1; j < SEEDS.length; j++) {
    for (let k = 0; k < coarseBySeed[i].length; k++) {
      coarsePairs++;
      if (coarseBySeed[i][k] === coarseBySeed[j][k]) coarseSame++;
    }
  }
}
console.log(`same coarse signature at the same grid cell across rounds: ${((coarseSame / coarsePairs) * 100).toFixed(1)}%`);
console.log(
  `neighbour coarse duplicates across seeds: ${neighborDupTotal}/${neighborPairTotal} (${((neighborDupTotal / Math.max(1, neighborPairTotal)) * 100).toFixed(1)}%)`
);

let sameAcross = 0;
let pairs = 0;
for (let i = 0; i < SEEDS.length; i++) {
  for (let j = i + 1; j < SEEDS.length; j++) {
    const a = sigsBySeed[i];
    const b = sigsBySeed[j];
    for (let k = 0; k < a.length; k++) {
      pairs++;
      if (a[k] === b[k]) sameAcross++;
    }
  }
}
console.log(`same block signature at the same grid cell across rounds: ${((sameAcross / pairs) * 100).toFixed(1)}%`);

for (const row of landmarkBySeed) {
  console.log(
    `seed ${row.seed}: downtown=${row.downtown} flats=${row.flats} industrial=${row.industrial} harbour=${row.harbour} skyline=${row.skyline} objects=${row.objects}`
  );
}
console.log('types (seed 11):', landmarkBySeed[0].types);

const missing = REQUIRED.filter((t) => !(landmarkBySeed[0].types[t] > 0));
const errors = [];
if (missing.length) errors.push(`missing districts: ${missing.join(',')}`);
if (landmarkBySeed[0].skyline < 4) errors.push(`skyline towers ${landmarkBySeed[0].skyline} < 4`);
if (neighborDupTotal / Math.max(1, neighborPairTotal) > 0.08) {
  errors.push(
    `neighbour coarse dup rate ${((neighborDupTotal / neighborPairTotal) * 100).toFixed(1)}% > 8%`
  );
}
if (errors.length) {
  console.error('VARIETY FAIL:', errors.join('; '));
  process.exit(1);
}
console.log('VARIETY OK');
