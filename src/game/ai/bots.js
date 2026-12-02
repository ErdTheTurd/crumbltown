import { dist2, normalize, clamp } from '../util.js';

export const BOT_PROFILES = [
  {
    type: 'farmer',
    names: ['Mossy', 'Puddle', 'Crumbly', 'Nettle'],
    /** Greedy: chase densest nearby edible clusters, ignore fights. */
  },
  {
    type: 'hunter',
    names: ['Pounce', 'Snap', 'Gulp', 'Chase'],
    /** Chase smaller holes when close; otherwise farm. */
  },
  {
    type: 'cautious',
    names: ['Whisper', 'Sidestep', 'Timid', 'Drift'],
    /** Flee bigger holes; pick safe snacks. */
  },
  {
    type: 'wanderer',
    names: ['Meander', 'Lark', 'Zigzag', 'Bramble'],
    /** Circles and sweeps lanes — looks purposeful. */
  },
];

/**
 * Personality-driven steering. Mutates hole.inputX/Y.
 * Uses shared query buffers from world to avoid allocations.
 */
export function updateBot(hole, world, dt, rng) {
  if (!hole.alive || hole.isPlayer) return;

  hole._aiTimer -= dt;
  const type = hole.botType || 'farmer';

  // Opportunistic fear of larger holes
  let fleeX = 0;
  let fleeY = 0;
  let fleeW = 0;
  const holes = world.holes;
  for (let i = 0; i < holes.length; i++) {
    const other = holes[i];
    if (!other.alive || other === hole) continue;
    const d2 = dist2(hole.x, hole.y, other.x, other.y);
    const range = (hole.radius + other.radius) * 4.5;
    if (d2 > range * range) continue;
    if (other.radius > hole.radius * 1.08) {
      const d = Math.sqrt(d2) || 1;
      const w = (type === 'cautious' ? 2.2 : 1) * (1 - d / range);
      fleeX += ((hole.x - other.x) / d) * w;
      fleeY += ((hole.y - other.y) / d) * w;
      fleeW += w;
    }
  }

  let huntX = 0;
  let huntY = 0;
  let huntW = 0;
  if (type === 'hunter') {
    for (let i = 0; i < holes.length; i++) {
      const other = holes[i];
      if (!other.alive || other === hole) continue;
      if (other.radius >= hole.radius * 0.95) continue;
      const d2 = dist2(hole.x, hole.y, other.x, other.y);
      const range = 520 + hole.radius * 3;
      if (d2 > range * range) continue;
      const d = Math.sqrt(d2) || 1;
      const w = 1.4 * (1 - d / range) * (hole.radius / Math.max(other.radius, 8));
      huntX += ((other.x - hole.x) / d) * w;
      huntY += ((other.y - hole.y) / d) * w;
      huntW += w;
    }
  }

  // Retarget snack periodically
  if (hole._aiTimer <= 0) {
    hole._aiTimer = 0.35 + rng() * (type === 'wanderer' ? 1.1 : 0.7);
    pickTarget(hole, world, type, rng);
  }

  let tx = hole._aiTx - hole.x;
  let ty = hole._aiTy - hole.y;
  const tlen = Math.hypot(tx, ty) || 1;
  tx /= tlen;
  ty /= tlen;

  // wanderer adds circling bias
  if (type === 'wanderer') {
    const side = Math.sin(world.time * 0.7 + hole.id) * 0.55;
    const ox = -ty * side;
    const oy = tx * side;
    tx += ox;
    ty += oy;
  }

  let ix = tx;
  let iy = ty;

  if (huntW > 0.15 && type === 'hunter') {
    ix = ix * 0.35 + (huntX / huntW) * 0.65;
    iy = iy * 0.35 + (huntY / huntW) * 0.65;
  }

  if (fleeW > 0.1) {
    const fear = type === 'cautious' ? 0.95 : type === 'farmer' ? 0.55 : 0.4;
    const n = normalize(fleeX, fleeY);
    ix = ix * (1 - fear) + n.x * fear;
    iy = iy * (1 - fear) + n.y * fear;
    hole._fear = fear;
  } else {
    hole._fear *= 0.9;
  }

  // Soft wall avoidance
  const margin = 180;
  if (hole.x < margin) ix += (margin - hole.x) / margin;
  if (hole.y < margin) iy += (margin - hole.y) / margin;
  if (hole.x > world.width - margin) ix -= (hole.x - (world.width - margin)) / margin;
  if (hole.y > world.height - margin) iy -= (hole.y - (world.height - margin)) / margin;

  const n = normalize(ix, iy);
  // Farmers commit harder; cautious is twitchier
  const commit = type === 'farmer' ? 0.95 : type === 'cautious' ? 0.7 : 0.85;
  hole.setInput(n.x * commit, n.y * commit);
}

function pickTarget(hole, world, type, rng) {
  const objs = world.objects;
  let best = null;
  let bestScore = -1e9;
  const reach = hole.radius;

  // Sample a subset for performance
  const n = objs.length;
  const samples = Math.min(80, n);
  const start = (rng() * n) | 0;
  for (let s = 0; s < samples; s++) {
    const o = objs[(start + s * 7) % n];
    if (!o.alive || o.state === 'falling' || o.state === 'gone') continue;
    if (o.radius > reach * 0.92) continue; // can't eat yet
    const d2 = dist2(hole.x, hole.y, o.x, o.y);
    if (d2 > 700 * 700) continue;
    const d = Math.sqrt(d2) || 1;
    let value = o.score / d;
    if (type === 'farmer') value *= 1.35 + o.mass * 0.02;
    if (type === 'cautious') value *= 1.1 - Math.min(0.4, o.radius / 100);
    // Prefer denser neighborhoods lightly
    value += rng() * 0.02;
    if (value > bestScore) {
      bestScore = value;
      best = o;
    }
  }

  if (best) {
    hole._aiTx = best.x + (rng() - 0.5) * 20;
    hole._aiTy = best.y + (rng() - 0.5) * 20;
  } else {
    // roam toward unexplored quadrant
    hole._aiTx = clamp(hole.x + (rng() - 0.5) * 900, 80, world.width - 80);
    hole._aiTy = clamp(hole.y + (rng() - 0.5) * 900, 80, world.height - 80);
  }
}
