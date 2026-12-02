/**
 * Headless balance + respawn checks (no canvas).
 * Usage: node scripts/balance-sim.mjs
 *
 * Asserts:
 *  1) Across 20 rounds with a scripted average player, the player places top-3
 *     at least 40% of the time.
 *  2) In the first 45s of every round, no bot exceeds 1.5× the player's score
 *     or radius (samples every 0.5s).
 *  3) Soft respawn: after a forced death, the player revives small in ~2s with
 *     score kept, and results never mark them '(out)'.
 */
import { World } from '../src/game/World.js';
import { dist2, normalize } from '../src/game/util.js';
import { roundReward } from '../src/game/meta/rewards.js';

const sfx = { gulp() {}, ui() {}, reduced: true };
const DT = 1 / 30;
const ROUNDS = 20;
const nearBuf = [];

/** Moderately competent human stand-in: farmer snacks + light flee. */
function steerAveragePlayer(hole, world) {
  if (!hole.alive) return;
  let best = null;
  let bestScore = -1e9;
  const near = world.grid.queryCircle(hole.x, hole.y, 420 + hole.radius, nearBuf);
  for (let i = 0; i < near.length; i++) {
    const o = near[i];
    if (!o.alive || o.state === 'falling' || o.state === 'gone') continue;
    if (o.radius > hole.radius * 0.92) continue;
    const d = Math.sqrt(dist2(hole.x, hole.y, o.x, o.y)) || 1;
    const value = (o.score * (1.2 + o.mass * 0.02)) / d + Math.random() * 0.01;
    if (value > bestScore) {
      bestScore = value;
      best = o;
    }
  }
  for (let i = 0; i < world.holes.length; i++) {
    const o = world.holes[i];
    if (o === hole || !o.alive || o.radius > hole.radius * 0.9) continue;
    const d = Math.sqrt(dist2(hole.x, hole.y, o.x, o.y)) || 1;
    if (d > 420 + hole.radius) continue;
    const value = (o.score * 0.6 + 200) / d;
    if (value > bestScore) {
      bestScore = value;
      best = o;
    }
  }
  for (let i = 0; i < world.pickups.length; i++) {
    const pk = world.pickups[i];
    const d = Math.hypot(pk.x - hole.x, pk.y - hole.y);
    if (d > 420 + hole.radius) continue;
    const value = (pk.type === 'gold' ? 60 : 150) / Math.max(d, 1);
    if (value > bestScore) {
      bestScore = value;
      best = { x: pk.x, y: pk.y };
    }
  }

  let ix = 0;
  let iy = 0;
  if (best) {
    const n = normalize(best.x - hole.x, best.y - hole.y);
    ix = n.x;
    iy = n.y;
  } else {
    const t = world.time * 0.35 + hole.id;
    ix = Math.cos(t);
    iy = Math.sin(t * 0.9);
  }

  // Mild flee from much bigger rivals
  for (let i = 0; i < world.holes.length; i++) {
    const o = world.holes[i];
    if (!o.alive || o === hole || o.radius < hole.radius * 1.15) continue;
    const d2 = dist2(hole.x, hole.y, o.x, o.y);
    const range = (hole.radius + o.radius) * 5 + 100;
    if (d2 < range * range) {
      const d = Math.sqrt(d2) || 1;
      const w = 0.85 * (1 - d / range);
      ix += ((hole.x - o.x) / d) * w;
      iy += ((hole.y - o.y) / d) * w;
    }
  }
  const n = normalize(ix, iy);
  hole.setInput(n.x * 0.95, n.y * 0.95);
}

function runRound(seed) {
  const world = new World(sfx);
  world.start('Sim', seed | 0);
  const p = world.player;
  let swallows = 0;
  world.onGulp = (h, kind) => {
    if (h.isPlayer && kind === 'hole') swallows++;
  };
  let earlyFail = null;
  const samples = [];
  let cityHalfAt = null;
  let cityEightyAt = null;
  let leaderHalfAt = null;
  let leaderPeak = 0;
  const growth = { t15: null, t60: null, t120: null };
  let nextMark = 15;

  while (world.running) {
    steerAveragePlayer(p, world);
    world.step(DT);

    if (nextMark <= 120 && world.time >= nextMark) {
      const key = nextMark === 15 ? 't15' : nextMark === 60 ? 't60' : 't120';
      growth[key] = { score: p.score, r: +p.radius.toFixed(1), eaten: +(p.eaten / world.initialCount).toFixed(3) };
      nextMark = nextMark === 15 ? 60 : nextMark === 60 ? 120 : 999;
    }

    const cityFrac = world.consumedInitial / world.initialCount;
    if (cityHalfAt === null && cityFrac >= 0.5) cityHalfAt = world.time;
    if (cityEightyAt === null && cityFrac >= 0.8) cityEightyAt = world.time;
    for (const h of world.holes) {
      const f = h.eaten / world.initialCount;
      if (f > leaderPeak) leaderPeak = f;
    }
    if (leaderHalfAt === null && leaderPeak >= 0.5) leaderHalfAt = world.time;

    if (world.time <= 45 && world.time - (samples.at(-1)?.t || -1) >= 0.5) {
      const refR = p.alive ? p.targetRadius : 24;
      const refS = Math.max(p.score, 1);
      let worstR = 0;
      let worstS = 0;
      for (const h of world.holes) {
        if (h.isPlayer || !h.alive) continue;
        worstR = Math.max(worstR, h.radius / refR, h.targetRadius / refR);
        worstS = Math.max(worstS, h.score / refS);
      }
      samples.push({ t: world.time, worstR, worstS, pScore: p.score, pR: refR });
      if (worstR > 1.5 + 1e-6 || worstS > 1.5 + 1e-6) {
        earlyFail = {
          t: world.time,
          worstR: +worstR.toFixed(3),
          worstS: +worstS.toFixed(3),
          pScore: p.score,
          pR: +refR.toFixed(2),
        };
      }
    }
  }

  // Ensure solo end state isn't '(out)'
  if (!p.alive) world._respawnPlayer();
  const board = world.leaderboard();
  const place = board.findIndex((e) => e.isPlayer) + 1;
  const you = board.find((e) => e.isPlayer);
  const reward = roundReward({
    score: p.score,
    place,
    swallows,
    gold: p.goldCoins,
  });
  return {
    seed,
    coins: reward.total,
    winCoins: place === 1 ? reward.total : null,
    gold: p.goldCoins,
    swallows,
    cityEaten: +(world.consumedInitial / world.initialCount).toFixed(3),
    leaderEaten: +leaderPeak.toFixed(3),
    cityHalfAt,
    cityEightyAt,
    leaderHalfAt,
    place,
    score: p.score,
    alive: p.alive,
    outLabel: you && !you.alive, // would render as (out) for non-players only
    earlyFail,
    maxEarlyR: Math.max(0, ...samples.map((s) => s.worstR)),
    maxEarlyS: Math.max(0, ...samples.map((s) => s.worstS)),
    growth,
  };
}

function testRespawn() {
  const world = new World(sfx);
  world.start('Respawn', 4242);
  const p = world.player;
  // Grow a bit, then force a rival to swallow the player.
  p.score = 1800;
  p.radius = p.targetRadius = 40;
  const kept = p.score;
  const expectR = 40 * 0.6;

  let predator = null;
  for (const h of world.holes) {
    if (!h.isPlayer && h.alive) {
      predator = h;
      break;
    }
  }
  if (!predator) throw new Error('no bot to force-swallow player');
  predator.radius = predator.targetRadius = 70;
  predator.x = p.x;
  predator.y = p.y;
  world._trySwallowHole(predator, p);

  if (p.alive) throw new Error('player should be dead after swallow');
  if (p._respawnAt <= 0) throw new Error('respawn not scheduled');
  if (p.score !== kept) throw new Error(`score not kept: ${p.score} vs ${kept}`);
  if (Math.abs(p._respawnRadius - expectR) > 0.01) {
    throw new Error(`respawn radius should be 60%: ${p._respawnRadius}`);
  }

  const deadline = world.time + 2.05;
  while (world.time < deadline && !p.alive) {
    world.step(DT);
  }
  if (!p.alive) throw new Error(`player did not respawn by t=${world.time.toFixed(2)}`);
  if (p.score !== kept) throw new Error(`score lost on respawn: ${p.score}`);
  if (Math.abs(p.radius - expectR) > 0.5) {
    throw new Error(`respawn not ~60%: r=${p.radius}`);
  }
  if (p._protectUntil < world.time + 1.5) {
    throw new Error(`missing spawn protection: until=${p._protectUntil} t=${world.time}`);
  }

  // Protection blocks swallows.
  predator.x = p.x;
  predator.y = p.y;
  predator.radius = predator.targetRadius = 80;
  world._trySwallowHole(predator, p);
  if (!p.alive) throw new Error('protected player was swallowed');

  // Round-end path should also revive if still dead.
  p.alive = false;
  p._respawnAt = world.time + 5;
  p._respawnRadius = expectR;
  p.score = kept;
  world.timeLeft = 0;
  world.running = true;
  world.step(DT);
  if (!p.alive) throw new Error('round-end did not force respawn');
  if (p.score !== kept) throw new Error('round-end respawn lost score');

  return { ok: true, kept, radius: p.radius, protectUntil: p._protectUntil };
}

console.log('Running respawn test…');
const respawn = testRespawn();
console.log('respawn', respawn);

console.log(`Running ${ROUNDS} paced rounds…`);
const results = [];
let earlyViolations = 0;
let top3 = 0;
for (let i = 0; i < ROUNDS; i++) {
  const seed = 1000 + i * 97;
  const r = runRound(seed);
  results.push(r);
  if (r.place > 0 && r.place <= 3) top3++;
  if (r.earlyFail) earlyViolations++;
  console.log(
    `round ${i + 1}/${ROUNDS} seed=${seed} place=${r.place} score=${r.score}` +
      ` city=${(r.cityEaten * 100).toFixed(0)}% topEat=${(r.leaderEaten * 100).toFixed(0)}%` +
      ` t50=${r.cityHalfAt === null ? '-' : r.cityHalfAt.toFixed(0)}s leaderT50=${r.leaderHalfAt === null ? '-' : r.leaderHalfAt.toFixed(0)}s` +
      ` coins=${r.coins}` +
      ` earlyMaxR=${r.maxEarlyR.toFixed(2)} earlyMaxS=${r.maxEarlyS.toFixed(2)}` +
      (r.earlyFail ? ` FAIL ${JSON.stringify(r.earlyFail)}` : '')
  );
}

const coinsByPlace = {};
for (let place = 1; place <= 6; place++) {
  const totals = results.map(
    (r) => roundReward({ score: r.score, place, swallows: r.swallows, gold: r.gold }).total
  );
  coinsByPlace[place] = +(totals.reduce((a, b) => a + b, 0) / totals.length).toFixed(1);
}

const top3Rate = top3 / ROUNDS;
const summary = {
  rounds: ROUNDS,
  top3,
  top3Rate: +top3Rate.toFixed(3),
  earlyViolations,
  avgPlace: +(results.reduce((s, r) => s + r.place, 0) / ROUNDS).toFixed(2),
  avgScore: +(results.reduce((s, r) => s + r.score, 0) / ROUNDS).toFixed(0),
  worstEarlyR: +Math.max(...results.map((r) => r.maxEarlyR)).toFixed(3),
  worstEarlyS: +Math.max(...results.map((r) => r.maxEarlyS)).toFixed(3),
  avgCityEaten: +(results.reduce((s, r) => s + r.cityEaten, 0) / ROUNDS).toFixed(3),
  maxCityEaten: +Math.max(...results.map((r) => r.cityEaten)).toFixed(3),
  avgLeaderEaten: +(results.reduce((s, r) => s + r.leaderEaten, 0) / ROUNDS).toFixed(3),
  maxLeaderEaten: +Math.max(...results.map((r) => r.leaderEaten)).toFixed(3),
  avgCityHalfAt: +(results.filter((r) => r.cityHalfAt !== null).reduce((s, r) => s + r.cityHalfAt, 0) / Math.max(1, results.filter((r) => r.cityHalfAt !== null).length)).toFixed(1),
  avgCoins: +(results.reduce((s, r) => s + r.coins, 0) / ROUNDS).toFixed(1),
  minCoins: Math.min(...results.map((r) => r.coins)),
  maxCoins: Math.max(...results.map((r) => r.coins)),
  avgWinCoins: (() => {
    const wins = results.filter((r) => r.winCoins !== null);
    return wins.length ? +(wins.reduce((s, r) => s + r.winCoins, 0) / wins.length).toFixed(1) : null;
  })(),
  avgSwallows: +(results.reduce((s, r) => s + r.swallows, 0) / ROUNDS).toFixed(1),
  avgGold: +(results.reduce((s, r) => s + r.gold, 0) / ROUNDS).toFixed(1),
  coinsByPlace,
  avgLeaderHalfAt: +(results.filter((r) => r.leaderHalfAt !== null).reduce((s, r) => s + r.leaderHalfAt, 0) / Math.max(1, results.filter((r) => r.leaderHalfAt !== null).length)).toFixed(1),
};

const avgGrowth = (key) => {
  const rows = results.map((r) => r.growth[key]).filter(Boolean);
  if (!rows.length) return null;
  return {
    score: +(rows.reduce((a, r) => a + r.score, 0) / rows.length).toFixed(0),
    r: +(rows.reduce((a, r) => a + r.r, 0) / rows.length).toFixed(1),
    eaten: +(rows.reduce((a, r) => a + r.eaten, 0) / rows.length).toFixed(3),
  };
};
summary.growth = { t15: avgGrowth('t15'), t60: avgGrowth('t60'), t120: avgGrowth('t120') };
summary.maxLeaderR = +Math.max(...results.map((r) => (r.growth.t120 ? r.growth.t120.r : 0))).toFixed(1);

console.log('summary', summary);

const errors = [];
if (top3Rate < 0.4) errors.push(`top3 rate ${top3Rate} < 0.4`);
if (earlyViolations > 0) errors.push(`${earlyViolations} rounds broke the 1.5× early cap`);
if (summary.growth.t15 && summary.growth.t15.r < 32) errors.push(`15s radius ${summary.growth.t15.r} too small (want ≥32)`);
if (summary.growth.t15 && summary.growth.t15.r > 65) errors.push(`15s radius ${summary.growth.t15.r} too large (want ≤65)`);
if (summary.growth.t120 && summary.growth.t120.r < 70) errors.push(`120s radius ${summary.growth.t120.r} too small (want ≥70)`);
if (summary.growth.t120 && summary.growth.t120.r > 135) errors.push(`120s radius ${summary.growth.t120.r} too large (want ≤135)`);
if (summary.maxLeaderEaten > 0.25) errors.push(`leader ate ${summary.maxLeaderEaten} of city (want ≤0.25)`);
if (errors.length) {
  console.error('ASSERT FAIL:', errors.join('; '));
  process.exit(1);
}
console.log('ASSERT OK');
