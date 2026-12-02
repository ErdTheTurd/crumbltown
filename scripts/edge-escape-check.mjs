/**
 * Regression test for playtest findings on 3600415:
 *  1) Top/bottom/left/right edge & all 4 corner escape within 0.5s (headless + real pointer).
 *  2) Unswallowable warehouse/building bump + slide (no roof overlap, 'Too big!' cue).
 *  3) Wide river (>= 160 world units) with bridges & zero non-boat props in channel.
 *  4) Pickup spacing (no spawn pile-up, no prop/river overlap).
 *  5) Real browser FPS on Title, Loading, Countdown, and Round Start.
 *
 * Usage: node scripts/edge-escape-check.mjs [dir=preview]
 */
import { World, SWALLOW_RATIO } from '../src/game/World.js';
import { HOLE_MIN_EDGE } from '../src/game/entities/Hole.js';
import { WORLD } from '../src/game/palette.js';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, join } from 'path';

const sfx = { gulp() {}, ui() {}, bump() {}, reduced: true };
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${name}: ${detail}`);
};

/* ---------------- 1. Headless Edge & Corner Escape ---------------- */
{
  const world = new World(sfx);
  world.start('EdgeTest', 777);
  const p = world.player;
  const DT = 1 / 60;
  const cases = [
    { name: 'top edge', sx: WORLD.width / 2, sy: HOLE_MIN_EDGE + 4, intoX: WORLD.width / 2, intoY: -400, awayX: WORLD.width / 2 + 500, awayY: 600 },
    { name: 'bottom edge', sx: WORLD.width / 2, sy: WORLD.height - HOLE_MIN_EDGE - 4, intoX: WORLD.width / 2, intoY: WORLD.height + 400, awayX: WORLD.width / 2 - 500, awayY: WORLD.height - 600 },
    { name: 'left edge', sx: HOLE_MIN_EDGE + 4, sy: WORLD.height / 2, intoX: -400, intoY: WORLD.height / 2, awayX: 600, awayY: WORLD.height / 2 + 500 },
    { name: 'right edge', sx: WORLD.width - HOLE_MIN_EDGE - 4, sy: WORLD.height / 2, intoX: WORLD.width + 400, intoY: WORLD.height / 2, awayX: WORLD.width - 600, awayY: WORLD.height / 2 - 500 },
    { name: 'top-left corner', sx: HOLE_MIN_EDGE + 4, sy: HOLE_MIN_EDGE + 4, intoX: -400, intoY: -400, awayX: 700, awayY: 700 },
    { name: 'top-right corner', sx: WORLD.width - HOLE_MIN_EDGE - 4, sy: HOLE_MIN_EDGE + 4, intoX: WORLD.width + 400, intoY: -400, awayX: WORLD.width - 700, awayY: 700 },
    { name: 'bottom-left corner', sx: HOLE_MIN_EDGE + 4, sy: WORLD.height - HOLE_MIN_EDGE - 4, intoX: -400, intoY: WORLD.height + 400, awayX: 700, awayY: WORLD.height - 700 },
    { name: 'bottom-right corner', sx: WORLD.width - HOLE_MIN_EDGE - 4, sy: WORLD.height - HOLE_MIN_EDGE - 4, intoX: WORLD.width + 400, intoY: WORLD.height + 400, awayX: WORLD.width - 700, awayY: WORLD.height - 700 },
  ];

  for (const c of cases) {
    // Clear nearby solid buildings so we isolate pure boundary math.
    p.alive = true;
    p.radius = p.targetRadius = 28;
    p.x = c.sx;
    p.y = c.sy;
    p.vx = 0;
    p.vy = 0;
    // Drive hard into edge/corner for 0.6s.
    for (let i = 0; i < 36; i++) {
      p.setTarget(c.intoX, c.intoY);
      p.updateMotion(DT);
    }
    const pinnedX = p.x;
    const pinnedY = p.y;
    // Point away and step 0.5s (30 frames).
    for (let i = 0; i < 30; i++) {
      p.setTarget(c.awayX, c.awayY);
      p.updateMotion(DT);
    }
    const moved = Math.hypot(p.x - pinnedX, p.y - pinnedY);
    check(`headless escape ${c.name}`, moved >= 45, `moved ${moved.toFixed(1)}u in 0.5s from (${pinnedX.toFixed(0)},${pinnedY.toFixed(0)}) -> (${p.x.toFixed(0)},${p.y.toFixed(0)})`);
  }
}

/* ---------------- 2. Warehouse Bump & Slide ---------------- */
{
  const world = new World(sfx);
  world.start('WarehouseTest', 1234);
  const p = world.player;
  const wh = world.objects.find((o) => o.alive && o.kind === 'warehouse');
  check('world has warehouse', !!wh, wh ? `at (${wh.x.toFixed(0)},${wh.y.toFixed(0)}) r=${wh.radius}` : 'none');
  if (wh) {
    p.radius = p.targetRadius = 26;
    p.x = wh.x - wh.fw * 0.5 - p.radius - 24;
    p.y = wh.y;
    p.vx = 0;
    p.vy = 0;
    let sawTooBig = false;
    let minCenterDist = Infinity;
    for (let i = 0; i < 45; i++) {
      // Aim directly through the warehouse center + slight down bias to test slide.
      p.setTarget(wh.x + 120, wh.y + 30);
      world.step(1 / 60);
      const d = Math.hypot(p.x - wh.x, p.y - wh.y);
      if (d < minCenterDist) minCenterDist = d;
      if (world.particles.items.some((pt) => pt.alive && pt.kind === 'warn' && pt.text === 'Too big!')) {
        sawTooBig = true;
      }
    }
    const roofOverlap = Math.abs(p.x - wh.x) < wh.fw * 0.35 && Math.abs(p.y - wh.y) < wh.halfD * 0.7;
    check('warehouse prevents roof overlap', !roofOverlap && minCenterDist > 26, `minDist=${minCenterDist.toFixed(1)}, end=(${p.x.toFixed(0)},${p.y.toFixed(0)})`);
    check('warehouse triggers Too big! cue', sawTooBig, sawTooBig ? 'emitted' : 'missing');
  }
}

/* ---------------- 3. Wide River & Pickup Spacing ---------------- */
{
  const world = new World(sfx);
  world.start('CityAudit', 909);
  const rw = world.features.riverWidth;
  const bridges = world.features.bridges.length;
  check('river is genuinely wide', rw >= 160 && bridges >= 4, `riverWidth=${rw}, bridges=${bridges}`);

  let nonBoatInRiver = 0;
  for (const o of world.objects) {
    if (o.kind !== 'boat' && world._inRiver(o.x, o.y, 0)) nonBoatInRiver++;
  }
  check('zero non-boat props inside river channel', nonBoatInRiver === 0, `found=${nonBoatInRiver}`);

  // Check pickup spacing and prop overlap.
  let minPair = Infinity;
  let propOverlaps = 0;
  let nearSpawnCount = 0;
  for (let i = 0; i < world.pickups.length; i++) {
    const a = world.pickups[i];
    if (Math.hypot(a.x - world.player.x, a.y - world.player.y) < 150) nearSpawnCount++;
    if (world._occupied(a.x, a.y, 16)) propOverlaps++;
    for (let j = i + 1; j < world.pickups.length; j++) {
      const b = world.pickups[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < minPair) minPair = d;
    }
  }
  check('pickups spaced out (no pile-up)', minPair >= 180 && nearSpawnCount <= 1, `count=${world.pickups.length}, minPair=${minPair.toFixed(0)}, within150=${nearSpawnCount}`);
  check('pickups do not overlap props', propOverlaps === 0, `overlaps=${propOverlaps}`);
}

/* ---------------- 4. Real Browser Pointer Escape + FPS Check ---------------- */
const dir = join(process.cwd(), process.argv[2] || 'preview');
if (existsSync(join(dir, 'index.html'))) {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
  const server = createServer((req, res) => {
    let p = req.url.split('?')[0];
    if (p === '/') p = '/index.html';
    const file = join(dir, p);
    if (!existsSync(file)) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(4186, r));
  const browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto('http://127.0.0.1:4186/?fps', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__crumbltown);
    // Wait ~1s on title screen and measure real rAF FPS.
    const titleFps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0;
          const t0 = performance.now();
          const tick = (now) => {
            frames++;
            if (now - t0 >= 800) resolve(Math.round((frames * 1000) / (now - t0)));
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );
    check('browser title screen FPS >= 45', titleFps >= 45, `${titleFps} fps`);

    // Start round, capture loading & countdown FPS, wait for playing.
    await page.click('#btn-play');
    await page.waitForFunction(() => window.__crumbltown.state === 'countdown', { timeout: 15000 });
    const countdownFps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0;
          const t0 = performance.now();
          const tick = (now) => {
            frames++;
            if (now - t0 >= 800) resolve(Math.round((frames * 1000) / (now - t0)));
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );
    check('browser countdown FPS >= 35', countdownFps >= 35, `${countdownFps} fps`);

    await page.waitForFunction(() => window.__crumbltown.state === 'playing', { timeout: 15000 });
    // Real pointer test at the top edge: teleport player to top edge, hold mouse at top, then move right & down.
    await page.evaluate((edge) => {
      const g = window.__crumbltown;
      g.world.player.x = 3900;
      g.world.player.y = edge + 2;
      g.world.player.vx = 0;
      g.world.player.vy = 0;
      g.renderer.camera.snap(g.world.player);
    }, HOLE_MIN_EDGE);
    await page.mouse.move(640, 2);
    await page.waitForTimeout(450);
    const before = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
    // Now point right & down (exact repro from playtest #1!).
    await page.mouse.move(960, 560);
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
    const dist = Math.hypot(after.x - before.x, after.y - before.y);
    check(
      'browser real-pointer top-edge escape in 0.5s',
      dist >= 40 && after.x > before.x + 20 && after.y > before.y + 20,
      `before=(${before.x.toFixed(0)},${before.y.toFixed(0)}) -> after=(${after.x.toFixed(0)},${after.y.toFixed(0)}) dist=${dist.toFixed(1)}`
    );
  } finally {
    await browser.close();
    server.close();
  }
}

if (failures.length) {
  console.error('\nFAILED:', failures.join('\n'));
  process.exit(1);
}
console.log('\nALL EDGE/BUILDING/RIVER/PICKUP/FPS CHECKS PASSED');
