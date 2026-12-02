/**
 * Headless balance + respawn checks (no canvas).
 * Usage: node scripts/balance-sim.mjs
 *
 * Calibrates against a casual human-like path (~35% efficiency), not a vacuum eater.
 *
 * Asserts:
 *  1) Across 32+ rounds, the casual player places top-3 often enough.
 *  2) Early soft leash (1.8×) rarely broken.
 *  3) Soft respawn still works.
 *  4) Growth windows + capped zoom widen (~2.8×).
 *  5) Win-margin spread is bounded (no habitual 2× runaways).
 */
import { World } from '../src/game/World.js';
import { dist2, normalize, zoomFor as sharedZoomFor } from '../src/game/util.js';
import { roundReward } from '../src/game/meta/rewards.js';
import { buildRoundModifiers, maxUpgradesMap } from '../src/game/meta/catalog.js';

const sfx = { gulp() {}, ui() {}, bump() {}, reduced: true };
const DT = 1 / 30;
const ROUNDS = 32;
const VIEW_W = 1280;
const VIEW_H = 720;
const nearBuf = [];

function zoomFor(radius, score = 0) {
  return sharedZoomFor(radius, score, VIEW_W, VIEW_H);
}

function viewWidth(radius, score = 0) {
  return +(VIEW_W / zoomFor(radius, score)).toFixed(0);
}

/**
 * Real-browser human stand-in (~35% efficiency): short look, meander, slow commit.
 */
function steerCasualPlayer(hole, world, rng) {
  if (!hole.alive) return;
  const look = 220 + hole.radius * 0.6;
  let best = null;
  let bestScore = -1e9;
  const near = world.grid.queryCircle(hole.x, hole.y, look, nearBuf);
  for (let i = 0; i < near.length; i++) {
    const o = near[i];
    if (!o.alive || o.state === 'falling' || o.state === 'tipping' || o.state === 'gone') continue;
    if (o.radius > hole.radius * 0.92) continue;
    const d = Math.sqrt(dist2(hole.x, hole.y, o.x, o.y)) || 1;
    const value = (o.score * (1 + o.mass * 0.012)) / d + rng() * 0.03;
    if (value > bestScore) {
      bestScore = value;
      best = o;
    }
  }
  for (let i = 0; i < world.pickups.length; i++) {
    const pk = world.pickups[i];
    const d = Math.hypot(pk.x - hole.x, pk.y - hole.y);
    if (d > 240) continue;
    const value = (pk.type === 'gold' ? 30 : 90) / Math.max(d, 1);
    if (value > bestScore) {
      bestScore = value;
      best = { x: pk.x, y: pk.y };
    }
  }

  let ix = 0;
  let iy = 0;
  const wander = () => {
    const t = world.time * 0.22 + hole.id * 1.7;
    ix = Math.cos(t) + Math.sin(t * 0.41) * 0.55;
    iy = Math.sin(t * 0.85) + Math.cos(t * 0.53) * 0.45;
  };

  if (best && rng() < 0.35) {
    const n = normalize(best.x - hole.x, best.y - hole.y);
    const drift = (rng() - 0.5) * 0.9;
    ix = n.x + -n.y * drift;
    iy = n.y + n.x * drift;
  } else {
    wander();
  }

  for (let i = 0; i < world.holes.length; i++) {
    const o = world.holes[i];
    if (!o.alive || o === hole || o.radius < hole.radius * 1.25) continue;
    const d2 = dist2(hole.x, hole.y, o.x, o.y);
    const range = (hole.radius + o.radius) * 4.2 + 70;
    if (d2 < range * range) {
      const d = Math.sqrt(d2) || 1;
      const w = 0.65 * (1 - d / range);
      ix += ((hole.x - o.x) / d) * w;
      iy += ((hole.y - o.y) / d) * w;
    }
  }
  const n = normalize(ix, iy);
  hole.setInput(n.x * 0.95, n.y * 0.95);
}

function markGrowth(p) {
  const z = +zoomFor(p.radius, p.score).toFixed(3);
  return {
    score: p.score,
    r: +p.radius.toFixed(1),
    zoom: z,
    screenPx: +(p.radius * z).toFixed(1),
    viewW: viewWidth(p.radius, p.score),
    eaten: 0,
  };
}

function runRound(seed, playerMods = null) {
  const world = new World(sfx);
  world.start('Sim', seed | 0, playerMods);
  const p = world.player;
  const rng = (() => {
    let s = (seed ^ 0x9e3779b9) >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  })();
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
  const growth = { t10: null, t30: null, t60: null, t120: null };
  const marks = [10, 30, 60, 120];
  let nextMark = 0;
  let carAt = null;
  let houseAt = null;

  while (world.running) {
    steerCasualPlayer(p, world, rng);
    world.step(DT);

    if (carAt === null && p.radius >= 30) carAt = world.time;
    if (houseAt === null && p.radius >= 50) houseAt = world.time;

    if (nextMark < marks.length && world.time >= marks[nextMark]) {
      const key = `t${marks[nextMark]}`;
      const g = markGrowth(p);
      g.eaten = +(p.eaten / world.initialCount).toFixed(3);
      growth[key] = g;
      nextMark++;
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
      if (worstR > 1.8 + 1e-6 || worstS > 1.8 + 1e-6) {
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
  const scores = board.map((e) => e.score);
  const topSpread = scores.length >= 2 ? scores[0] - scores[Math.min(2, scores.length - 1)] : 0;
  const second = scores[1] || 1;
  const winMargin = scores[0] / Math.max(1, second);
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
    outLabel: you && !you.alive,
    earlyFail,
    maxEarlyR: Math.max(0, ...samples.map((s) => s.worstR)),
    maxEarlyS: Math.max(0, ...samples.map((s) => s.worstS)),
    growth,
    carAt,
    houseAt,
    topSpread,
    topScore: scores[0] || 0,
    winMargin: +winMargin.toFixed(3),
    secondScore: second,
  };
}

function testRespawn() {
  const world = new World(sfx);
  world.start('Respawn', 4242);
  const p = world.player;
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

  predator.x = p.x;
  predator.y = p.y;
  predator.radius = predator.targetRadius = 80;
  world._trySwallowHole(predator, p);
  if (!p.alive) throw new Error('protected player was swallowed');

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

console.log(`Running ${ROUNDS} casual human-path rounds…`);
const results = [];
let earlyViolations = 0;
let top3 = 0;
const placeHist = {};
for (let i = 0; i < ROUNDS; i++) {
  const seed = 1000 + i * 97;
  const r = runRound(seed);
  results.push(r);
  placeHist[r.place] = (placeHist[r.place] || 0) + 1;
  if (r.place > 0 && r.place <= 3) top3++;
  if (r.earlyFail) earlyViolations++;
  console.log(
    `round ${i + 1}/${ROUNDS} seed=${seed} place=${r.place} score=${r.score}` +
      ` city=${(r.cityEaten * 100).toFixed(0)}% topEat=${(r.leaderEaten * 100).toFixed(0)}%` +
      ` car@${r.carAt === null ? '-' : r.carAt.toFixed(0)}s house@${r.houseAt === null ? '-' : r.houseAt.toFixed(0)}s` +
      ` margin=${r.winMargin} spread=${r.topSpread} coins=${r.coins}` +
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
const avgGrowth = (key) => {
  const rows = results.map((r) => r.growth[key]).filter(Boolean);
  if (!rows.length) return null;
  return {
    score: +(rows.reduce((a, r) => a + r.score, 0) / rows.length).toFixed(0),
    r: +(rows.reduce((a, r) => a + r.r, 0) / rows.length).toFixed(1),
    zoom: +(rows.reduce((a, r) => a + r.zoom, 0) / rows.length).toFixed(3),
    screenPx: +(rows.reduce((a, r) => a + r.screenPx, 0) / rows.length).toFixed(1),
    viewW: +(rows.reduce((a, r) => a + r.viewW, 0) / rows.length).toFixed(0),
    eaten: +(rows.reduce((a, r) => a + r.eaten, 0) / rows.length).toFixed(3),
  };
};

const margins = results.map((r) => r.winMargin).sort((a, b) => a - b);
const summary = {
  rounds: ROUNDS,
  top3,
  top3Rate: +top3Rate.toFixed(3),
  placeHist,
  earlyViolations,
  avgPlace: +(results.reduce((s, r) => s + r.place, 0) / ROUNDS).toFixed(2),
  avgScore: +(results.reduce((s, r) => s + r.score, 0) / ROUNDS).toFixed(0),
  worstEarlyR: +Math.max(...results.map((r) => r.maxEarlyR)).toFixed(3),
  worstEarlyS: +Math.max(...results.map((r) => r.maxEarlyS)).toFixed(3),
  avgCityEaten: +(results.reduce((s, r) => s + r.cityEaten, 0) / ROUNDS).toFixed(3),
  maxCityEaten: +Math.max(...results.map((r) => r.cityEaten)).toFixed(3),
  avgLeaderEaten: +(results.reduce((s, r) => s + r.leaderEaten, 0) / ROUNDS).toFixed(3),
  maxLeaderEaten: +Math.max(...results.map((r) => r.leaderEaten)).toFixed(3),
  avgCarAt: +(
    results.filter((r) => r.carAt !== null).reduce((s, r) => s + r.carAt, 0) /
    Math.max(1, results.filter((r) => r.carAt !== null).length)
  ).toFixed(1),
  avgHouseAt: +(
    results.filter((r) => r.houseAt !== null).reduce((s, r) => s + r.houseAt, 0) /
    Math.max(1, results.filter((r) => r.houseAt !== null).length)
  ).toFixed(1),
  avgTopSpread: +(results.reduce((s, r) => s + r.topSpread, 0) / ROUNDS).toFixed(0),
  avgWinMargin: +(results.reduce((s, r) => s + r.winMargin, 0) / ROUNDS).toFixed(3),
  p90WinMargin: margins[Math.min(margins.length - 1, Math.floor(margins.length * 0.9))],
  maxWinMargin: margins[margins.length - 1],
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
  growth: {
    t10: avgGrowth('t10'),
    t30: avgGrowth('t30'),
    t60: avgGrowth('t60'),
    t120: avgGrowth('t120'),
  },
};

const startView = viewWidth(24);
const startScreenPx = +(24 * zoomFor(24, 0)).toFixed(1);
if (summary.growth.t120) {
  summary.viewWiden = +(summary.growth.t120.viewW / startView).toFixed(2);
}
if (summary.growth.t10) {
  summary.startScreenPx = startScreenPx;
  summary.t10ScreenRatio = +(summary.growth.t10.screenPx / startScreenPx).toFixed(2);
}

console.log('summary', summary);

const errors = [];
if (top3Rate < 0.25) errors.push(`top3 rate ${top3Rate} < 0.25 (casual path)`);
if (earlyViolations > 6) errors.push(`${earlyViolations} rounds broke the 1.8× early soft leash`);
if (summary.growth.t10 && summary.growth.t10.r < 30) {
  errors.push(`10s radius ${summary.growth.t10.r} too small (want ≥30 for clearly visible early growth)`);
}
if (summary.growth.t10 && summary.growth.t10.screenPx < startScreenPx * 1.25) {
  errors.push(
    `10s on-screen pixel radius ${summary.growth.t10.screenPx}px vs start ${startScreenPx}px (${summary.t10ScreenRatio}× < 1.25× — camera zoom hides early growth)`
  );
}
if (summary.growth.t30 && summary.growth.t30.r < 30) {
  errors.push(`30s radius ${summary.growth.t30.r} too small (want ≥30)`);
}
if (summary.avgCarAt && (summary.avgCarAt < 2 || summary.avgCarAt > 28)) {
  errors.push(`avg car tier @ ${summary.avgCarAt}s (band 2–28; real-play ~15–20)`);
}
if (summary.avgHouseAt && (summary.avgHouseAt < 10 || summary.avgHouseAt > 75)) {
  errors.push(`avg house tier @ ${summary.avgHouseAt}s (band 10–75; real-play ~45–50)`);
}
if (summary.avgPlace > 3.5) {
  errors.push(`avg place ${summary.avgPlace} > 3.5 (decent human should top-3 most rounds)`);
}
if (summary.growth.t120 && summary.growth.t120.r < 60) {
  errors.push(`120s radius ${summary.growth.t120.r} too small (want ≥60)`);
}
if (summary.growth.t120 && summary.growth.t120.r > 160) {
  errors.push(`120s radius ${summary.growth.t120.r} too large (want ≤160)`);
}
if (summary.viewWiden && (summary.viewWiden < 1.9 || summary.viewWiden > 3.0)) {
  errors.push(`view widen ${summary.viewWiden}× outside 1.9–3.0 (want ~2×+ by late human growth)`);
}
if (summary.maxLeaderEaten > 0.4) {
  errors.push(`leader ate ${summary.maxLeaderEaten} of city (want ≤0.4)`);
}
if (summary.p90WinMargin > 2.2) {
  errors.push(`p90 win margin ${summary.p90WinMargin} > 2.2 (runaways too common)`);
}
if (errors.length) {
  console.error('ASSERT FAIL:', errors.join('; '));
  process.exit(1);
}

// Also test a fully maxed-out upgrade profile against un-upgraded bots.
const maxMods = buildRoundModifiers(maxUpgradesMap(), []);
console.log('\nRunning 16 rounds with MAX-UPGRADED player vs base bots…');
const upgResults = [];
for (let i = 0; i < 16; i++) {
  upgResults.push(runRound(5000 + i * 101, maxMods));
}
const upgWins = upgResults.filter((r) => r.place === 1).length;
const upgTop3 = upgResults.filter((r) => r.place <= 3).length;
const upgAvgPlace = +(upgResults.reduce((s, r) => s + r.place, 0) / upgResults.length).toFixed(2);
const upgAvgScore = +(upgResults.reduce((s, r) => s + r.score, 0) / upgResults.length).toFixed(0);
const upgBotWins = upgResults.length - upgWins;
const upgMargins = upgResults.map((r) => r.winMargin).sort((a, b) => a - b);
console.log('maxUpgraded summary', {
  rounds: upgResults.length,
  wins: upgWins,
  botWins: upgBotWins,
  top3: upgTop3,
  avgPlace: upgAvgPlace,
  avgScore: upgAvgScore,
  p90WinMargin: upgMargins[Math.min(upgMargins.length - 1, Math.floor(upgMargins.length * 0.9))],
});
if (upgBotWins === 0) {
  console.error('ASSERT FAIL: max-upgraded player won 100% of rounds — bots could not fight back');
  process.exit(1);
}
console.log('ASSERT OK');
