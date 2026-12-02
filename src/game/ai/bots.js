import { dist2, normalize, clamp } from '../util.js';

export const BOT_PROFILES = [
  {
    type: 'farmer',
    names: ['Mossy', 'Puddle', 'Crumbly', 'Nettle'],
  },
  {
    type: 'hunter',
    names: ['Pounce', 'Snap', 'Burrow', 'Chase'],
  },
  {
    type: 'cautious',
    names: ['Whisper', 'Sidestep', 'Timid', 'Drift'],
  },
  {
    type: 'wanderer',
    names: ['Meander', 'Lark', 'Zigzag', 'Bramble'],
  },
];

/**
 * Personality-driven steering. Hunters lock onto smaller holes;
 * cautious bots flee bigger ones from farther out.
 */
export function updateBot(hole, world, dt, rng) {
  if (!hole.alive || hole.isPlayer) return;

  hole._aiTimer -= dt;
  const type = hole.botType || 'farmer';

  let fleeX = 0;
  let fleeY = 0;
  let fleeW = 0;
  let huntX = 0;
  let huntY = 0;
  let huntW = 0;
  const holes = world.holes;

  for (let i = 0; i < holes.length; i++) {
    const other = holes[i];
    if (!other.alive || other === hole) continue;
    const spawnProtected = other._protectUntil > world.time;
    const d2 = dist2(hole.x, hole.y, other.x, other.y);

    // Fear — cautious reacts farther and harder
    const fearRange =
      type === 'cautious'
        ? (hole.radius + other.radius) * 7.5 + 220
        : (hole.radius + other.radius) * 4.2 + 80;
    if (other.radius > hole.radius * 1.05 && d2 < fearRange * fearRange) {
      const d = Math.sqrt(d2) || 1;
      const w =
        (type === 'cautious' ? 3.2 : type === 'hunter' ? 0.55 : 1.1) *
        (1 - d / fearRange);
      fleeX += ((hole.x - other.x) / d) * w;
      fleeY += ((hole.y - other.y) / d) * w;
      fleeW += w;
    }

    // Hunt — only hunters, and they commit hard. Skip spawn-protected players.
    if (spawnProtected && other.isPlayer) continue;
    if (type === 'hunter' && other.radius < hole.radius * 0.92) {
      const huntRange = 720 + hole.radius * 5;
      if (d2 < huntRange * huntRange) {
        const d = Math.sqrt(d2) || 1;
        const sizeBonus = hole.radius / Math.max(other.radius, 8);
        let w = (1.8 + sizeBonus * 0.6) * (1 - d / huntRange);
        // Prefer snacks/other bots over the player, especially early.
        if (other.isPlayer) w *= world.time < 45 ? 0.05 : 0.35;
        else if (world.time < 45) w *= 1.15;
        huntX += ((other.x - hole.x) / d) * w;
        huntY += ((other.y - hole.y) / d) * w;
        huntW += w;
      }
    }
  }

  hole._hunt = huntW > 0.2 ? Math.min(1, huntW) : hole._hunt * 0.85;
  hole._fear = fleeW > 0.15 ? Math.min(1, fleeW) : hole._fear * 0.85;

  if (hole._aiTimer <= 0) {
    // Early: longer rethink intervals so bots hesitate and wander.
    const early = world.time < 50;
    hole._aiTimer = early
      ? type === 'hunter'
        ? 0.55 + rng() * 0.7
        : 0.7 + rng() * 1.1
      : type === 'hunter'
        ? 0.28 + rng() * 0.4
        : type === 'cautious'
          ? 0.45 + rng() * 0.6
          : 0.5 + rng() * (type === 'wanderer' ? 1.0 : 0.7);
    pickTarget(hole, world, type, rng);
  }

  let tx = hole._aiTx - hole.x;
  let ty = hole._aiTy - hole.y;
  const tlen = Math.hypot(tx, ty) || 1;
  tx /= tlen;
  ty /= tlen;

  // All types weave a bit early; wanderers always do.
  if (type === 'wanderer' || world.time < 45) {
    const side = Math.sin(world.time * 0.55 + hole.id) * (world.time < 45 ? 0.7 : 0.55);
    tx += -ty * side;
    ty += tx * side * 0.15;
  }

  let ix = tx;
  let iy = ty;

  // Hunters: when prey is in range, almost ignore snacks (muted early).
  if (type === 'hunter' && huntW > 0.12 && world.time >= 40) {
    const blend = Math.min(0.9, 0.5 + huntW * 0.25);
    ix = ix * (1 - blend) + (huntX / huntW) * blend;
    iy = iy * (1 - blend) + (huntY / huntW) * blend;
  }

  // Cautious: flee dominates; farmers half-heed; hunters barely
  if (fleeW > 0.08) {
    const fear =
      type === 'cautious' ? 0.98 : type === 'farmer' ? 0.5 : type === 'wanderer' ? 0.6 : 0.28;
    const n = normalize(fleeX, fleeY);
    ix = ix * (1 - fear) + n.x * fear;
    iy = iy * (1 - fear) + n.y * fear;
  }

  const margin = 180;
  if (hole.x < margin) ix += (margin - hole.x) / margin;
  if (hole.y < margin) iy += (margin - hole.y) / margin;
  if (hole.x > world.width - margin) ix -= (hole.x - (world.width - margin)) / margin;
  if (hole.y > world.height - margin) iy -= (hole.y - (world.height - margin)) / margin;

  const n = normalize(ix, iy);
  let commit =
    type === 'hunter' && huntW > 0.15
      ? 0.84
      : type === 'farmer'
        ? 0.68
        : type === 'cautious'
          ? 0.58
          : 0.64;
  // Early: sleepy + occasional full pause so a decent human can take top 3.
  if (world.time < 50) {
    commit *= type === 'hunter' ? 0.45 : 0.34;
    if (rng() < 0.18) commit *= 0.15;
  } else if (world.time < 80) {
    commit *= 0.78;
  }
  // No late rubber-band clawback — only a mild ease if wildly ahead mid-round.
  const player = world.player;
  if (player && player.score > 0 && world.time < 85 && hole.score > player.score * 1.55) {
    commit *= 0.82;
  }
  hole.setInput(n.x * commit, n.y * commit);
}

const nearBuf = [];

function pickTarget(hole, world, type, rng) {
  let best = null;
  let bestScore = -1e9;
  const reach = hole.radius;

  // Short snack reach early; often wander instead of vacuuming the block.
  const look = world.time < 50 ? 160 + hole.radius * 0.55 : 300 + hole.radius * 0.85;
  const near = world.grid.queryCircle(hole.x, hole.y, look, nearBuf);
  const n = near.length;
  const stride = n > 160 ? Math.ceil(n / 160) : 1;
  const preferWander = world.time < 50 && rng() < 0.42;
  if (!preferWander) {
    for (let s = (rng() * stride) | 0; s < n; s += stride) {
      const o = near[s];
      if (!o.alive || o.state === 'falling' || o.state === 'gone') continue;
      if (o.radius > reach * 0.92) continue;
      const d2 = dist2(hole.x, hole.y, o.x, o.y);
      const d = Math.sqrt(d2) || 1;
      let value = o.score / d;
      if (type === 'farmer') value *= 1.1 + o.mass * 0.015;
      if (type === 'cautious') value *= 1.05 - Math.min(0.5, o.radius / 80);
      if (type === 'hunter') value *= world.time < 50 ? 0.85 : 0.5;
      value += rng() * 0.02;
      if (value > bestScore) {
        bestScore = value;
        best = o;
      }
    }
  }

  // Power-ups and golden props are worth a detour when they're close.
  let pick = null;
  let pickScore = bestScore;
  for (let i = 0; i < world.pickups.length; i++) {
    const p = world.pickups[i];
    const d = Math.hypot(p.x - hole.x, p.y - hole.y);
    if (d > 420 + hole.radius) continue;
    let value = (p.type === 'gold' ? 60 : 150) / Math.max(d, 1);
    if (type === 'hunter' && world.time >= 45) value *= 0.6;
    if (value > pickScore) {
      pickScore = value;
      pick = p;
    }
  }

  if (pick) {
    hole._aiTx = pick.x;
    hole._aiTy = pick.y;
  } else if (best) {
    hole._aiTx = best.x + (rng() - 0.5) * 20;
    hole._aiTy = best.y + (rng() - 0.5) * 20;
  } else {
    hole._aiTx = clamp(hole.x + (rng() - 0.5) * 900, 80, world.width - 80);
    hole._aiTy = clamp(hole.y + (rng() - 0.5) * 900, 80, world.height - 80);
  }
}
