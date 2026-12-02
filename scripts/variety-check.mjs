/**
 * Layout variety check (no canvas). Usage: node scripts/variety-check.mjs
 *
 * For several round seeds it builds the town and reports:
 *  - how many blocks share an identical structural signature (block type,
 *    decor kinds and per-kind prop counts) inside one town,
 *  - how many blocks repeat the exact same signature as the same block in another round,
 *  - which landmark districts appear in each round.
 */
import { World } from '../src/game/World.js';

const sfx = { gulp() {}, ui() {}, reduced: true };
const SEEDS = [11, 2024, 77013, 90210];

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

const sigsBySeed = [];
const coarseBySeed = [];
const landmarkBySeed = [];
for (const seed of SEEDS) {
  const world = new World(sfx);
  world.start('Variety', seed);
  const sigs = world.blocks.map((b) => blockSignature(world, b));
  sigsBySeed.push(sigs);
  coarseBySeed.push(world.blocks.map(coarseSignature));
  const types = new Map();
  for (const b of world.blocks) types.set(b.type, (types.get(b.type) || 0) + 1);
  landmarkBySeed.push({
    seed,
    stadium: types.get('stadium') || 0,
    yard: types.get('yard') || 0,
    utility: types.get('utility') || 0,
    types: Object.fromEntries([...types.entries()].sort()),
    objects: world.objects.length,
    initial: world.initialCount,
  });
}

for (let i = 0; i < SEEDS.length; i++) {
  const sigs = sigsBySeed[i];
  const freq = new Map();
  for (const s of sigs) freq.set(s, (freq.get(s) || 0) + 1);
  const dupBlocks = [...freq.values()].filter((n) => n > 1).reduce((a, n) => a + n, 0);
  const worst = Math.max(...freq.values());
  console.log(
    `seed ${SEEDS[i]}: blocks=${sigs.length} uniqueSignatures=${freq.size} blocksSharingASignature=${dupBlocks} largestGroup=${worst}`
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
    `seed ${row.seed}: stadium=${row.stadium} yard=${row.yard} utility=${row.utility} objects=${row.objects} (initial ${row.initial})`
  );
}
console.log('types (seed 11):', landmarkBySeed[0].types);
