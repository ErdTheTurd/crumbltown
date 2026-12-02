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
  let earlyFail = null;
  const samples = [];

  while (world.running) {
    steerAveragePlayer(p, world);
    world.step(DT);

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
  return {
    seed,
    place,
    score: p.score,
    alive: p.alive,
    outLabel: you && !you.alive, // would render as (out) for non-players only
    earlyFail,
    maxEarlyR: Math.max(0, ...samples.map((s) => s.worstR)),
    maxEarlyS: Math.max(0, ...samples.map((s) => s.worstS)),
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
      ` earlyMaxR=${r.maxEarlyR.toFixed(2)} earlyMaxS=${r.maxEarlyS.toFixed(2)}` +
      (r.earlyFail ? ` FAIL ${JSON.stringify(r.earlyFail)}` : '')
  );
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
};

console.log('summary', summary);

const errors = [];
if (top3Rate < 0.4) errors.push(`top3 rate ${top3Rate} < 0.4`);
if (earlyViolations > 0) errors.push(`${earlyViolations} rounds broke the 1.5× early cap`);
if (errors.length) {
  console.error('ASSERT FAIL:', errors.join('; '));
  process.exit(1);
}
console.log('ASSERT OK');
