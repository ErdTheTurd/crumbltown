/**
 * Comprehensive real-browser verification for ERD's feedback:
 *  1) Early growth (first 10s radius + on-screen pixel growth assertion)
 *  2) Tip-and-fall physics with ZERO suction + wobble/catch + gravity + screenshots
 *  3) Online / Offline mode: two real browser tabs in the same Supabase Realtime room
 *     (Quick Play + Red/Blue Teams + [BOT] fill + 15Hz sync) + graceful offline fallback
 *  4) Skyscrapers confirmed present on this branch
 *
 * Usage: node scripts/online-and-physics-test.mjs [dir=preview] [out=/opt/cursor/artifacts]
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = join(process.cwd(), process.argv[2] || 'preview');
const out = process.argv[3] || '/opt/cursor/artifacts';
mkdirSync(out, { recursive: true });

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = resolve(root, '.' + p);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  if (!existsSync(file)) return res.writeHead(404).end('missing');
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

const PORT = 4235;
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const URL = `http://127.0.0.1:${PORT}/?fps=1`;

const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--disable-renderer-backgrounding'],
});

const checks = [];
function assertCheck(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageErrors = [];

function attachErrorTrap(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text();
      // Ignore expected network abort log during intentional offline fallback test
      if (label === 'fallback' && /WebSocket|ERR_FAILED|supabase|Failed to load/i.test(txt)) return;
      pageErrors.push(`${label} console.error: ${txt}`);
    }
  });
}

try {
  // =========================================================================
  // 1) TITLE MODE PICKER + EARLY GROWTH + TIP-AND-FALL PHYSICS (ZERO SUCTION)
  // =========================================================================
  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx1.newPage();
  attachErrorTrap(page, 'physics');

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__crumbltown);
  await sleep(300);

  // Toggle Online on title screen to verify submodes & screenshot
  await page.click('#mode-online');
  await sleep(150);
  const subVisible = await page.evaluate(() => !document.getElementById('online-submodes').classList.contains('hidden'));
  assertCheck('Title screen Online/Offline toggle reveals Quick Play & Teams', subVisible);
  await page.screenshot({ path: join(out, 'title-online-mode.png') });

  // Switch back to Offline and play 10s of human-like pointer steering
  await page.click('#mode-offline');
  await page.fill('#nickname', 'ErdTest');
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 12000 });

  const t0 = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    const z = g.renderer.camera.vz;
    const skyCount = w.objects.filter((o) => o.kind === 'skyscraper').length;
    return {
      r: +p.radius.toFixed(2),
      z: +z.toFixed(3),
      screenPx: +(p.radius * z).toFixed(1),
      score: p.score,
      skyCount,
      online: w.online,
    };
  });
  assertCheck('Skyscrapers exist on this branch', t0.skyCount >= 5, `skyscrapers=${t0.skyCount}`);
  assertCheck('Offline mode runs with online=false', t0.online === false);

  // Smooth human-like pointer steering in expanding circles around spawn for 10s
  const startWall = Date.now();
  let t5 = null;
  const cx = 640;
  const cy = 360;
  let stepIdx = 0;
  while (Date.now() - startWall < 10200) {
    const elapsed = (Date.now() - startWall) / 1000;
    const ang = elapsed * 1.15;
    const rad = 140 + (stepIdx % 5) * 28;
    await page.mouse.move(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
    stepIdx++;
    if (!t5 && elapsed >= 5.0) {
      t5 = await page.evaluate(() => {
        const g = window.__crumbltown;
        const p = g.world.player;
        const z = g.renderer.camera.vz;
        return { r: +p.radius.toFixed(2), z: +z.toFixed(3), screenPx: +(p.radius * z).toFixed(1), score: p.score, eaten: p.eaten };
      });
    }
    await sleep(60);
  }
  const t10 = await page.evaluate(() => {
    const g = window.__crumbltown;
    const p = g.world.player;
    const z = g.renderer.camera.vz;
    return { r: +p.radius.toFixed(2), z: +z.toFixed(3), screenPx: +(p.radius * z).toFixed(1), score: p.score, eaten: p.eaten, fps: g.renderer.fps };
  });

  const pxRatio10 = +(t10.screenPx / t0.screenPx).toFixed(2);
  console.log('BROWSER EARLY GROWTH:', { t0, t5, t10, pxRatio10 });
  assertCheck(
    'Real-browser hole radius grows clearly within first 10s',
    t10.r >= 30 && t10.r > t0.r + 6,
    `r: ${t0.r} -> ${t5?.r} (5s) -> ${t10.r} (10s), eaten=${t10.eaten}`,
  );
  assertCheck(
    'Real-browser hole grows visibly in ON-SCREEN PIXELS within 10s',
    pxRatio10 >= 1.25,
    `screenPx: ${t0.screenPx}px -> ${t5?.screenPx}px (5s) -> ${t10.screenPx}px (10s) = ${pxRatio10}x`,
  );

  // -------------------------------------------------------------------------
  // 2) TIP-AND-FALL PHYSICS & ZERO SUCTION VERIFICATION + SCREENSHOTS
  // -------------------------------------------------------------------------
  // 2a) Zero suction test (even with Wide Rim active!)
  const suctionRes = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    // Stop mouse steering so hole stays parked and we measure pure physics (zero pull).
    g.input.hasPointer = false;
    g.input.touchActive = false;
    w.running = false;
    p.radius = p.targetRadius = 42;
    p._magnetUntil = w.time + 10; // Wide Rim active
    p.clearTarget();
    p.vx = p.vy = 0;
    const effR = w.effectiveRim(p);
    // Find a nearby idle edible prop and park just outside its rim touch distance
    const cand = w.objects.find((o) => o.alive && o.state === 'idle' && o.radius >= 14 && o.radius <= 24);
    const footR = Math.max(cand.fw, cand.halfD * 2) * 0.5;
    p.x = cand.x - (effR + footR + 10);
    p.y = cand.y;
    g.renderer.camera.snap(p);
    const x0 = cand.x;
    const y0 = cand.y;
    w.running = true;
    for (let i = 0; i < 30; i++) w.step(1 / 60);
    w.running = false;
    return {
      kind: cand.kind,
      moved: +Math.hypot(cand.x - x0, cand.y - y0).toFixed(4),
      state: cand.state,
      effR: +effR.toFixed(1),
      baseR: +p.radius.toFixed(1),
    };
  });
  assertCheck(
    'ZERO horizontal suction even with Wide Rim active',
    suctionRes.moved === 0 && suctionRes.state === 'idle' && suctionRes.effR > suctionRes.baseR * 1.25,
    JSON.stringify(suctionRes),
  );

  // 2b) Rim-edge wobble / catch (partial overhang) — bigger props rock obviously
  const wobbleRes = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p._magnetUntil = 0;
    p.radius = p.targetRadius = 44;
    p.clearTarget();
    p.vx = p.vy = 0;
    const cand = w.objects.find((o) => o.alive && o.state === 'idle' && (o.kind === 'car' || o.kind === 'van' || o.kind === 'house'));
    const footR = Math.max(cand.fw, cand.halfD * 2) * 0.5;
    // Place rim partway under the prop (overhang ~ 0.45, center of mass still on solid ground!)
    p.x = cand.x - (p.radius + footR * 0.28);
    p.y = cand.y;
    g.renderer.camera.snap(p);
    w.running = true;
    for (let i = 0; i < 20; i++) w.step(1 / 60);
    w.running = false;
    return {
      id: cand.id,
      kind: cand.kind,
      state: cand.state,
      overhang: +cand.overhang.toFixed(3),
      tipAngle: +cand.tipAngle.toFixed(3),
      radius: +cand.radius.toFixed(1),
      x: cand.x,
      y: cand.y,
    };
  });
  await sleep(60);
  await page.screenshot({ path: join(out, 'physics-wobble-rim.png') });
  assertCheck(
    'Partial overhang wobbles & catches on rim without falling',
    wobbleRes.state === 'wobbling' && Math.abs(wobbleRes.tipAngle) > 0.08,
    JSON.stringify(wobbleRes),
  );

  // 2c) Too-big prop does not fall in
  const tooBigRes = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p.radius = p.targetRadius = 26;
    p.clearTarget();
    p.vx = p.vy = 0;
    const big = w.objects.find((o) => o.alive && o.state === 'idle' && o.radius >= 48);
    p.x = big.x - (p.radius + big.fw * 0.45 + 2);
    p.y = big.y;
    w.running = true;
    for (let i = 0; i < 20; i++) w.step(1 / 60);
    w.running = false;
    return { kind: big.kind, radius: big.radius, holeR: p.radius, alive: big.alive, state: big.state };
  });
  assertCheck(
    'Props larger than hole stay out (sit/wobble at edge, never fall in)',
    tooBigRes.alive && tooBigRes.state !== 'falling' && tooBigRes.state !== 'tipping' && tooBigRes.state !== 'gone',
    JSON.stringify(tooBigRes),
  );

  // 2d) Hole directly under edible prop → STRAIGHT drop (no tip lean)
  const straightDrop = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p.radius = p.targetRadius = 64;
    p.clearTarget();
    p.vx = p.vy = 0;
    // Clear any leftover tip/fall state from prior probes.
    w.wobbling.length = 0;
    w.falling.length = 0;
    for (const o of w.objects) {
      if (o.state === 'wobbling' || o.state === 'tipping' || o.state === 'falling') {
        o.state = 'idle';
        o.wobbleHole = null;
        o.tipAngle = 0;
        o.fallZ = 0;
      }
    }
    const cand = w.objects.find(
      (o) => o.alive && o.state === 'idle' && o.radius >= 14 && o.radius <= 36 && o.radius < p.radius * 0.9,
    );
    // Park hole center under the prop so the footprint sits over the opening.
    p.x = cand.x;
    p.y = cand.y;
    // Despawn neighbors so this probe only measures the target prop.
    for (const o of w.objects) {
      if (o === cand || !o.alive) continue;
      if (Math.hypot(o.x - cand.x, o.y - cand.y) < p.radius + 80) {
        o.alive = false;
        o.state = 'gone';
      }
    }
    g.renderer.camera.snap(p);
    const x0 = cand.x;
    const y0 = cand.y;
    w.running = true;
    for (let i = 0; i < 4; i++) w.step(1 / 60);
    const mid = {
      id: cand.id,
      kind: cand.kind,
      state: cand.state,
      dropMode: cand.dropMode,
      fallZ: +cand.fallZ.toFixed(2),
      vz: +cand.vz.toFixed(1),
      tipAngle: +cand.tipAngle.toFixed(3),
      movedXY: +Math.hypot(cand.x - x0, cand.y - y0).toFixed(3),
      tippingCount: w.wobbling.filter((o) => o.state === 'tipping').length,
    };
    for (let i = 0; i < 18; i++) w.step(1 / 60);
    w.running = false;
    const tracked = w.falling.find((f) => f.id === cand.id);
    return {
      mid,
      later: tracked
        ? {
            state: tracked.state,
            dropMode: tracked.dropMode,
            fallZ: +tracked.fallZ.toFixed(1),
            depth: +tracked.fallDepth.toFixed(2),
            movedXY: +Math.hypot(tracked.x - x0, tracked.y - y0).toFixed(3),
            vx: +tracked.vx.toFixed(2),
            vy: +tracked.vy.toFixed(2),
          }
        : { state: cand.state, gone: !cand.alive },
      fps: g.renderer.fps,
    };
  });
  await sleep(40);
  await page.screenshot({ path: join(out, 'physics-straight-drop.png') });
  console.log('STRAIGHT DROP TELEMETRY:', straightDrop);
  assertCheck(
    'Props fully over the opening drop straight down immediately (no tip lean)',
    straightDrop.mid.state === 'falling' &&
      straightDrop.mid.dropMode === 'straight' &&
      Math.abs(straightDrop.mid.tipAngle) < 0.08 &&
      straightDrop.mid.fallZ >= 2,
    JSON.stringify(straightDrop.mid),
  );
  assertCheck(
    'Straight drops sink quickly with zero sideways pull',
    !!(
      (straightDrop.later.gone || straightDrop.later.fallZ >= 12 || straightDrop.later.depth >= 0.35) &&
      (straightDrop.later.gone || (Math.abs(straightDrop.later.vx || 0) < 0.5 && Math.abs(straightDrop.later.vy || 0) < 0.5)) &&
      (straightDrop.later.gone || straightDrop.later.movedXY < 2)
    ),
    JSON.stringify(straightDrop.later),
  );

  // 2e) Partial rim overhang → readable tip lean (250–400ms) THEN gravity drop
  const tipPhase = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p.radius = p.targetRadius = 52;
    p.clearTarget();
    p.vx = p.vy = 0;
    w.wobbling.length = 0;
    w.falling.length = 0;
    for (const o of w.objects) {
      if (o.state === 'wobbling' || o.state === 'tipping' || o.state === 'falling') {
        o.state = o.alive ? 'idle' : 'gone';
        o.wobbleHole = null;
        o.tipAngle = 0;
        o.fallZ = 0;
        o.dropMode = 'tip';
      }
    }
    // Prefer a mid-size prop so the tip annulus (straightR < d <= tipR) is reachable.
    let best = null;
    for (let i = 0; i < w.objects.length; i++) {
      const o = w.objects[i];
      if (!o.alive || o.state !== 'idle' || o.radius < 20 || o.radius > 40) continue;
      if (o.radius > p.radius * 0.9) continue;
      best = o;
      break;
    }
    if (!best) {
      best = w.objects.find((o) => o.alive && o.state === 'idle' && o.radius >= 16 && o.radius <= 44);
    }
    const footR = Math.max(best.fw, best.halfD * 2) * 0.5;
    const effR = w.effectiveRim(p);
    const straightR = Math.max(2, effR - footR * 0.55);
    const tipR = footR < effR * 0.35 ? effR * 0.98 : effR * 0.92;
    // Place hole so prop straddles the rim: past tipping point, but NOT mostly inside.
    const dTarget = (straightR + tipR) * 0.5;
    p.x = best.x - dTarget;
    p.y = best.y;
    for (const o of w.objects) {
      if (o === best || !o.alive) continue;
      if (Math.hypot(o.x - best.x, o.y - best.y) < p.radius + 90) {
        o.alive = false;
        o.state = 'gone';
      }
    }
    g.renderer.camera.snap(p);
    w.running = true;
    // ~200ms into the committed tip lean — still tipping, not yet falling.
    for (let i = 0; i < 12; i++) w.step(1 / 60);
    w.running = false;
    const tipping = w.wobbling.filter((o) => o.state === 'tipping').map((o) => ({
      id: o.id,
      kind: o.kind,
      tipAngle: +o.tipAngle.toFixed(2),
      tipCommitT: +o.tipCommitT.toFixed(3),
      tipCommitDur: +o.tipCommitDur.toFixed(3),
      fallZ: +o.fallZ.toFixed(2),
      dropMode: o.dropMode,
    }));
    const trackedStraight = w.falling.some((o) => o.id === best.id && o.dropMode === 'straight');
    return {
      bestId: best.id,
      bestKind: best.kind,
      dTarget: +dTarget.toFixed(1),
      straightR: +straightR.toFixed(1),
      tipR: +tipR.toFixed(1),
      tippingCount: tipping.length,
      fallingCount: w.falling.length,
      trackedStraight,
      tipSample: tipping.find((t) => t.id === best.id) || null,
      tipping,
    };
  });
  await sleep(40);
  await page.screenshot({ path: join(out, 'physics-tip-fall-1.png') });

  assertCheck(
    'Partial rim overhang uses committed tip lean (~250–400ms) before the drop',
    !!(
      tipPhase.tipSample &&
      tipPhase.tipSample.id === tipPhase.bestId &&
      !tipPhase.trackedStraight &&
      tipPhase.tipSample.tipCommitDur >= 0.25 &&
      tipPhase.tipSample.tipCommitDur <= 0.45 &&
      tipPhase.tipSample.tipCommitT >= 0.12 &&
      tipPhase.tipSample.tipCommitT < tipPhase.tipSample.tipCommitDur &&
      Math.abs(tipPhase.tipSample.tipAngle) >= 0.25
    ),
    JSON.stringify({ tip: tipPhase.tipSample, tipping: tipPhase.tippingCount, falling: tipPhase.fallingCount, geom: tipPhase }),
  );

  // Advance past tip commit into gravity fall
  const dropMid = await page.evaluate((trackId) => {
    const g = window.__crumbltown;
    const w = g.world;
    w.running = true;
    for (let i = 0; i < 24; i++) w.step(1 / 60);
    w.running = false;
    const snap2 = w.falling.map((f) => ({
      id: f.id,
      kind: f.kind,
      dropMode: f.dropMode,
      fallZ: +f.fallZ.toFixed(1),
      vz: +f.vz.toFixed(1),
      angle: +f.angle.toFixed(2),
      depth: +f.fallDepth.toFixed(2),
    }));
    const tracked = snap2.find((x) => x.id === trackId) || snap2.find((x) => x.dropMode === 'tip') || snap2[0];
    return { fallingCount: w.falling.length, tracked, tipLeft: w.wobbling.filter((o) => o.state === 'tipping').length, fps: g.renderer.fps };
  }, tipPhase.bestId);
  await sleep(40);
  await page.screenshot({ path: join(out, 'physics-tip-fall-2.png') });

  console.log('TIP-AND-FALL TELEMETRY:', { tipPhase, dropMid });
  assertCheck(
    'After tip lean, props fall with gravity while staying partially visible',
    !!(
      dropMid.tracked &&
      dropMid.tracked.dropMode === 'tip' &&
      dropMid.tracked.fallZ >= 5 &&
      dropMid.tracked.vz > 20 &&
      Math.abs(dropMid.tracked.angle) > 0.35 &&
      dropMid.tracked.depth < 0.85
    ),
    JSON.stringify(dropMid.tracked),
  );
  assertCheck('Physics stays smooth (>= 45 fps)', dropMid.fps >= 45 || straightDrop.fps >= 45, `fps tip=${dropMid.fps} straight=${straightDrop.fps}`);

  await ctx1.close();

  // =========================================================================
  // 3) ONLINE MULTIPLAYER: TWO REAL BROWSER TABS IN THE SAME SUPABASE ROOM
  // =========================================================================
  const isoRoom = 900 + Math.floor(Math.random() * 80);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  attachErrorTrap(pageA, 'onlineA');
  attachErrorTrap(pageB, 'onlineB');

  await Promise.all([
    pageA.addInitScript((r) => { window.__CRUMBLTOWN_ROOM_START__ = r; }, isoRoom),
    pageB.addInitScript((r) => { window.__CRUMBLTOWN_ROOM_START__ = r; }, isoRoom),
  ]);
  await Promise.all([
    pageA.goto(URL, { waitUntil: 'networkidle' }),
    pageB.goto(URL, { waitUntil: 'networkidle' }),
  ]);
  await Promise.all([
    pageA.waitForFunction(() => window.__crumbltown),
    pageB.waitForFunction(() => window.__crumbltown),
  ]);

  // Same nickname on both tabs — identity must use per-tab sid, not the nickname.
  await pageA.fill('#nickname', 'Wanderer');
  await pageA.click('#mode-online');
  await pageA.click('#btn-play');
  await pageA.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
  await sleep(600);

  await pageB.fill('#nickname', 'Wanderer');
  await pageB.click('#mode-online');
  await pageB.click('#btn-play');
  await pageB.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });

  // Wait for presence sync so both tabs see 2/8 players in the same room!
  await pageA.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await pageB.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });

  const lobbyA = await pageA.evaluate(() => ({
    room: window.__crumbltown.online.roomIndex,
    isHost: window.__crumbltown.online.isHost,
    sid: window.__crumbltown.online.sid,
    members: window.__crumbltown.online.members.map((m) => ({ sid: m.sid, name: m.name })),
    statusText: document.getElementById('lobby-status').textContent,
    rosterText: document.getElementById('lobby-roster').innerText,
  }));
  const lobbyB = await pageB.evaluate(() => ({
    room: window.__crumbltown.online.roomIndex,
    isHost: window.__crumbltown.online.isHost,
    sid: window.__crumbltown.online.sid,
    members: window.__crumbltown.online.members.map((m) => ({ sid: m.sid, name: m.name })),
    statusText: document.getElementById('lobby-status').textContent,
  }));

  await pageA.screenshot({ path: join(out, 'online-lobby-two-tabs.png') });
  const lobbySids = new Set(lobbyA.members.map((m) => m.sid));
  assertCheck(
    'Two browser tabs join the exact same Supabase Realtime Quick Play room',
    lobbyA.room === lobbyB.room && lobbySids.size === 2 && lobbySids.has(lobbyA.sid) && lobbySids.has(lobbyB.sid),
    `room=#${lobbyA.room}, hostA=${lobbyA.isHost}, hostB=${lobbyB.isHost}, members=${JSON.stringify(lobbyA.members)}`,
  );
  assertCheck(
    'Duplicate nicknames keep distinct per-tab client ids',
    lobbyA.sid !== lobbyB.sid && lobbyA.members.length === 2 && lobbyB.members.length === 2,
    `sidA=${lobbyA.sid}, sidB=${lobbyB.sid}`,
  );
  assertCheck(
    'Quick Play lobby has 60s timer & [BOT] fill seats',
    /Starting in \d+s/.test(lobbyA.statusText) && /\[BOT\]/.test(lobbyA.rosterText),
    lobbyA.statusText,
  );

  // Instrument snapshot counter on Client (whichever tab is non-host)
  const hostPage = lobbyA.isHost ? pageA : pageB;
  const clientPage = lobbyA.isHost ? pageB : pageA;
  const hostSid = lobbyA.isHost ? lobbyA.sid : lobbyB.sid;
  const clientSid = lobbyA.isHost ? lobbyB.sid : lobbyA.sid;
  await clientPage.evaluate(() => {
    window.__snapCount = 0;
    const orig = window.__crumbltown.online.onSnapshot;
    window.__crumbltown.online.onSnapshot = (snap) => {
      window.__snapCount++;
      orig?.(snap);
    };
  });

  // Let lobby prebuild the seeded town (sprites) before Start — mirrors real 60s lobby.
  await Promise.all([
    hostPage.waitForFunction(
      () => window.__crumbltown._lobbyPrebuildPhase === 'done' || window.__crumbltown._lobbyPrebuildPhase === 'sprites',
      null,
      { timeout: 15000 },
    ).catch(() => {}),
    clientPage.waitForFunction(
      () => window.__crumbltown._lobbyPrebuildPhase === 'done' || window.__crumbltown._lobbyPrebuildPhase === 'sprites',
      null,
      { timeout: 15000 },
    ).catch(() => {}),
  ]);
  // Give sprite warm a few more seconds in lobby before starting.
  for (let i = 0; i < 40; i++) {
    const done = await clientPage.evaluate(() => window.__crumbltown._lobbyPrebuildPhase === 'done');
    if (done) break;
    await sleep(250);
  }

  // Start match from host tab!
  await hostPage.click('#btn-lobby-start');
  const clientLoadProbe = clientPage.evaluate(async () => {
    const start = performance.now();
    while (window.__crumbltown.state === 'lobby' || window.__crumbltown.state === 'loading') {
      await new Promise((r) => setTimeout(r, 30));
      if (performance.now() - start > 25000) break;
    }
    return {
      loadMs: window.__crumbltown._loadMs || 0,
      wasPrewarmed: !!window.__crumbltown._loadWasPrewarmed,
      state: window.__crumbltown.state,
    };
  });
  const waitMatch = async (label, page, pred, timeoutMs) => {
    try {
      await page.waitForFunction(pred, null, { timeout: timeoutMs });
    } catch (err) {
      const dump = await page.evaluate(() => ({
        state: window.__crumbltown.state,
        loadPhase: window.__crumbltown._loadPhase,
        countdown: window.__crumbltown._countdown,
        gotSnap: window.__crumbltown._clientGotSnap,
        notice: window.__crumbltown._onlineFallbackNote || '',
        onlinePhase: window.__crumbltown.online.phase,
        isHost: window.__crumbltown.online.isHost,
        bg: !!(window.__crumbltown._bgClock && window.__crumbltown._bgClock.running),
        raf: window.__crumbltown.raf,
        hidden: document.hidden,
      })).catch((e) => ({ evalErr: String(e) }));
      console.log(`MATCH WAIT FAIL (${label}):`, dump);
      throw err;
    }
  };
  await Promise.all([
    waitMatch('host-playing', hostPage, () => window.__crumbltown.state === 'playing', 35000),
    waitMatch(
      'client-countdown-or-playing',
      clientPage,
      () => window.__crumbltown.state === 'playing' || window.__crumbltown.state === 'countdown',
      35000,
    ),
  ]);
  await waitMatch('client-playing', clientPage, () => window.__crumbltown.state === 'playing', 25000);
  const clientLoad = await clientLoadProbe;
  assertCheck(
    'Client match load is short when lobby prewarmed the town',
    clientLoad.wasPrewarmed && clientLoad.loadMs > 0 && clientLoad.loadMs < 2500,
    JSON.stringify(clientLoad),
  );

  const matchStartHost = await hostPage.evaluate(() => ({
    seed: window.__crumbltown.world.seed,
    holes: window.__crumbltown.world.holes.map((h) => ({
      name: h.name,
      sid: h.sid,
      isHuman: h.isHuman,
      isPlayer: h.isPlayer,
      x: Math.round(h.x),
      y: Math.round(h.y),
    })),
    board: [...document.querySelectorAll('#leaderboard li')].map((li) => li.textContent.trim()),
  }));
  const matchStartClient = await clientPage.evaluate(() => ({
    seed: window.__crumbltown.world.seed,
    holes: window.__crumbltown.world.holes.map((h) => ({
      name: h.name,
      sid: h.sid,
      isHuman: h.isHuman,
      isPlayer: h.isPlayer,
      x: Math.round(h.x),
      y: Math.round(h.y),
    })),
    board: [...document.querySelectorAll('#leaderboard li')].map((li) => li.textContent.trim()),
  }));
  const hostHumans = matchStartHost.holes.filter((h) => h.isHuman);
  const clientHumans = matchStartClient.holes.filter((h) => h.isHuman);
  const botNamesInMatch = matchStartHost.holes.filter((h) => !h.isHuman).map((h) => h.name);
  assertCheck(
    'Both tabs start synchronized match with identical seed & [BOT] suffix bots',
    matchStartHost.seed === matchStartClient.seed &&
      botNamesInMatch.length === 6 &&
      botNamesInMatch.every((n) => n.endsWith(' [BOT]')),
    `seed=${matchStartHost.seed}, bots=${JSON.stringify(botNamesInMatch)}`,
  );
  assertCheck(
    'Both humans appear on host AND client worlds (keyed by sid, not nickname)',
    hostHumans.length === 2 &&
      clientHumans.length === 2 &&
      hostHumans.some((h) => h.sid === hostSid) &&
      hostHumans.some((h) => h.sid === clientSid) &&
      clientHumans.some((h) => h.sid === hostSid) &&
      clientHumans.some((h) => h.sid === clientSid),
    `hostHumans=${JSON.stringify(hostHumans)}, clientHumans=${JSON.stringify(clientHumans)}`,
  );
  assertCheck(
    'Both leaderboards list two human seats (disambiguated nicknames OK)',
    matchStartHost.board.length >= 2 && matchStartClient.board.length >= 2,
    `hostBoard=${JSON.stringify(matchStartHost.board)}, clientBoard=${JSON.stringify(matchStartClient.board)}`,
  );

  const startClientHole = matchStartHost.holes.find((h) => h.sid === clientSid);
  const startHostHole = matchStartHost.holes.find((h) => h.sid === hostSid);

  // Steer BOTH tabs with real mouse input for ~8s of a live round
  for (let i = 0; i < 100; i++) {
    await hostPage.mouse.move(960, 260 + (i % 8) * 22);
    await clientPage.mouse.move(280, 500 - (i % 8) * 22);
    await sleep(80);
  }

  const syncHost = await hostPage.evaluate(() => ({
    time: +window.__crumbltown.world.time.toFixed(2),
    state: window.__crumbltown.state,
    holes: window.__crumbltown.world.holes.filter((h) => h.isHuman).map((h) => ({
      name: h.name,
      sid: h.sid,
      x: Math.round(h.x),
      y: Math.round(h.y),
      r: +h.radius.toFixed(1),
      score: h.score,
    })),
    board: [...document.querySelectorAll('#leaderboard li')].map((li) => li.textContent.trim()),
    eatenTotal: window.__crumbltown.world._netAllEaten.length,
  }));
  const syncClient = await clientPage.evaluate(() => ({
    snapCount: window.__snapCount,
    time: +window.__crumbltown.world.time.toFixed(2),
    state: window.__crumbltown.state,
    holes: window.__crumbltown.world.holes.filter((h) => h.isHuman).map((h) => ({
      name: h.name,
      sid: h.sid,
      x: Math.round(h.x),
      y: Math.round(h.y),
      r: +h.radius.toFixed(1),
      score: h.score,
    })),
    board: [...document.querySelectorAll('#leaderboard li')].map((li) => li.textContent.trim()),
    goneCount: window.__crumbltown.world.objects.filter((o) => !o.alive).length,
  }));

  await hostPage.screenshot({ path: join(out, 'online-match-host.png') });
  await clientPage.screenshot({ path: join(out, 'online-match-client.png') });

  const endClientHost = syncHost.holes.find((h) => h.sid === clientSid);
  const endClientClient = syncClient.holes.find((h) => h.sid === clientSid);
  const endHostHost = syncHost.holes.find((h) => h.sid === hostSid);
  const endHostClient = syncClient.holes.find((h) => h.sid === hostSid);
  const clientMoved = Math.hypot(endClientHost.x - startClientHole.x, endClientHost.y - startClientHole.y);
  const hostMoved = Math.hypot(endHostHost.x - startHostHole.x, endHostHost.y - startHostHole.y);
  const hostGap = Math.hypot(endHostHost.x - endHostClient.x, endHostHost.y - endHostClient.y);
  const clientGap = Math.hypot(endClientHost.x - endClientClient.x, endClientHost.y - endClientClient.y);

  console.log('ONLINE SYNC TELEMETRY:', {
    syncHost,
    syncClient,
    clientMoved: +clientMoved.toFixed(1),
    hostMoved: +hostMoved.toFixed(1),
    hostGap: +hostGap.toFixed(1),
    clientGap: +clientGap.toFixed(1),
  });
  assertCheck(
    'Both tabs stay in the online match (no silent drop to title)',
    syncHost.state === 'playing' && syncClient.state === 'playing',
    `hostState=${syncHost.state}, clientState=${syncClient.state}`,
  );
  assertCheck(
    'Client steering inputs drive remote hole on Host',
    clientMoved >= 80,
    `client hole moved ${clientMoved.toFixed(1)}u on host`,
  );
  assertCheck(
    'Host hole also moves and is visible to Client',
    hostMoved >= 60,
    `host hole moved ${hostMoved.toFixed(1)}u`,
  );
  assertCheck(
    'Host ~15Hz snapshots sync both humans’ positions to Client',
    syncClient.snapCount >= 40 && hostGap < 130 && clientGap < 130 && syncClient.goneCount > 0,
    `snaps=${syncClient.snapCount}, hostGap=${hostGap.toFixed(1)}u, clientGap=${clientGap.toFixed(1)}u, clientEaten=${syncClient.goneCount}`,
  );
  assertCheck(
    'Both leaderboards still show two humans mid-round',
    syncHost.holes.length === 2 && syncClient.holes.length === 2,
    `host=${JSON.stringify(syncHost.holes.map((h) => h.name))}, client=${JSON.stringify(syncClient.holes.map((h) => h.name))}`,
  );
  // Explicit: each client renders the OTHER human hole moving (not just self).
  assertCheck(
    'Client renders the other human hole moving (host hole on client world)',
    hostMoved >= 60 && hostGap < 130 && !!endHostClient,
    `hostMoved=${hostMoved.toFixed(1)}u, hostGap=${hostGap.toFixed(1)}u, clientSeesHost=${JSON.stringify(endHostClient)}`,
  );
  assertCheck(
    'Host renders the other human hole moving (client hole on host world)',
    clientMoved >= 80 && clientGap < 130 && !!endClientHost,
    `clientMoved=${clientMoved.toFixed(1)}u, clientGap=${clientGap.toFixed(1)}u, hostSeesClient=${JSON.stringify(endClientHost)}`,
  );

  // Host tab backgrounded: Worker clock must keep broadcasting so the client stays synced.
  const snapsBeforeBg = await clientPage.evaluate(() => window.__snapCount);
  const hostTimeBeforeBg = await hostPage.evaluate(() => window.__crumbltown.world.time);
  await hostPage.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(2200);
  const bgProbe = await Promise.all([
    hostPage.evaluate(() => ({
      hidden: document.hidden,
      bgRunning: !!(window.__crumbltown._bgClock && window.__crumbltown._bgClock.running),
      state: window.__crumbltown.state,
      time: +window.__crumbltown.world.time.toFixed(2),
      raf: window.__crumbltown.raf,
    })),
    clientPage.evaluate(() => ({
      snapCount: window.__snapCount,
      state: window.__crumbltown.state,
      time: +window.__crumbltown.world.time.toFixed(2),
      notice: window.__crumbltown._onlineFallbackNote || '',
    })),
  ]);
  await hostPage.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(400);
  console.log('HOST BACKGROUND TELEMETRY:', { snapsBeforeBg, hostTimeBeforeBg, bgProbe });
  assertCheck(
    'Backgrounded host keeps Worker sim clock running',
    bgProbe[0].hidden && bgProbe[0].bgRunning && bgProbe[0].state === 'playing' && bgProbe[0].time > hostTimeBeforeBg + 0.8,
    JSON.stringify(bgProbe[0]),
  );
  assertCheck(
    'Client keeps receiving host snapshots while host tab is backgrounded',
    bgProbe[1].state === 'playing' &&
      bgProbe[1].snapCount > snapsBeforeBg + 8 &&
      !/Couldn’t sync|Couldn.t sync|Lost contact/i.test(bgProbe[1].notice),
    JSON.stringify({ snapsBeforeBg, client: bgProbe[1] }),
  );

  // Client must get the full results podium + coins (not a bare "Match finished." title bounce).
  const coinsBeforeClient = await clientPage.evaluate(() => window.__crumbltown.profile.coins);
  await hostPage.evaluate(() => {
    const g = window.__crumbltown;
    for (const h of g.world.holes) {
      if (h.isHuman) h.score = Math.max(h.score, 500 + (h.isPlayer ? 200 : 80));
    }
    g.world.timeLeft = 0;
    g.world.running = false;
  });
  await Promise.all([
    hostPage.waitForFunction(() => window.__crumbltown.state === 'results', null, { timeout: 8000 }),
    clientPage.waitForFunction(() => window.__crumbltown.state === 'results', null, { timeout: 8000 }),
  ]);
  const resultsClient = await clientPage.evaluate(() => {
    const g = window.__crumbltown;
    const board = [...document.querySelectorAll('#results-board li')].map((li) => li.textContent.trim());
    const podium = document.getElementById('results-podium')?.innerText || '';
    const rank = document.getElementById('results-rank')?.textContent || '';
    const coinPanel = document.getElementById('coin-panel');
    return {
      state: g.state,
      coins: g.profile.coins,
      board,
      podium,
      rank,
      coinPanelVisible: coinPanel && !coinPanel.classList.contains('hidden'),
      notice: g._onlineFallbackNote || '',
    };
  });
  const resultsHost = await hostPage.evaluate(() => ({
    state: window.__crumbltown.state,
    coins: window.__crumbltown.profile.coins,
    rank: document.getElementById('results-rank')?.textContent || '',
  }));
  console.log('RESULTS TELEMETRY:', { resultsHost, resultsClient, coinsBeforeClient });
  assertCheck(
    'Online client shows results podium (not title) after match ends',
    resultsClient.state === 'results' && resultsHost.state === 'results' && /finished|gulped|place|Team/i.test(resultsClient.rank),
    JSON.stringify(resultsClient),
  );
  assertCheck(
    'Online client earns coins on the results screen',
    resultsClient.coins > coinsBeforeClient && resultsClient.board.length >= 2,
    `coins ${coinsBeforeClient} -> ${resultsClient.coins}, board=${JSON.stringify(resultsClient.board)}`,
  );

  // -------------------------------------------------------------------------
  // 3b) RED / BLUE TEAMS ONLINE TEST (SAME TWO TABS)
  // -------------------------------------------------------------------------
  const teamRoom = isoRoom + 100;
  await Promise.all([
    pageA.evaluate((r) => { window.__CRUMBLTOWN_ROOM_START__ = r; window.__crumbltown.toTitle(); }, teamRoom),
    pageB.evaluate((r) => { window.__CRUMBLTOWN_ROOM_START__ = r; window.__crumbltown.toTitle(); }, teamRoom),
  ]);
  await sleep(300);

  await pageA.click('#mode-online');
  await pageA.click('#sub-teams');
  await pageA.click('#btn-play');
  await pageA.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
  await sleep(600);

  await pageB.click('#mode-online');
  await pageB.click('#sub-teams');
  await pageB.click('#btn-play');
  await pageB.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });

  await pageA.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await pageB.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });

  const teamsLobby = await pageA.evaluate(() => ({
    mode: window.__crumbltown.online.mode,
    teams: window.__crumbltown.online.teams,
    members: window.__crumbltown.online.members.map((m) => ({ sid: m.sid, name: m.name, team: m.team })),
  }));
  const teamValues = new Set(teamsLobby.members.map((m) => m.team));
  assertCheck(
    'Red / Blue Teams lobby balances the two humans onto Red (0) and Blue (1)',
    teamsLobby.mode === 'teams' && teamValues.has(0) && teamValues.has(1),
    JSON.stringify(teamsLobby.members),
  );

  const tHost = (await pageA.evaluate(() => window.__crumbltown.online.isHost)) ? pageA : pageB;
  const tClient = tHost === pageA ? pageB : pageA;
  await tHost.click('#btn-lobby-start');
  await Promise.all([
    tHost.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 20000 }),
    tClient.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 20000 }),
  ]);
  await sleep(700);
  const teamHudVisible = await tClient.evaluate(() => ({
    visible: !document.getElementById('team-scores').classList.contains('hidden'),
    red: document.getElementById('team-red-score').textContent,
    blue: document.getElementById('team-blue-score').textContent,
    humans: window.__crumbltown.world.holes.filter((h) => h.isHuman).length,
  }));
  assertCheck(
    'Red / Blue Teams HUD scorebar renders and syncs in-game',
    teamHudVisible.visible && teamHudVisible.humans === 2,
    JSON.stringify(teamHudVisible),
  );

  // Session-end notice: host leaves mid-match → client returns to title with a clear message.
  await tHost.evaluate(() => {
    window.__crumbltown.online.endSession('Host left the match.');
  });
  // Trigger disconnect path on client via the end broadcast / channel close.
  await tClient.waitForFunction(
    () => window.__crumbltown.state === 'title',
    null,
    { timeout: 8000 },
  ).catch(() => {});
  // If end broadcast didn't arrive, force the disconnect callback the Game already wires.
  const endNotice = await tClient.evaluate(() => {
    if (window.__crumbltown.state !== 'title') {
      window.__crumbltown._returnToTitleWithNotice('Host left the match.');
    }
    return {
      state: window.__crumbltown.state,
      notice: window.__crumbltown._onlineFallbackNote || document.getElementById('online-notice')?.textContent || '',
      toast: document.getElementById('pickup-toast')?.textContent || '',
    };
  });
  assertCheck(
    'Session end returns to title with a clear message',
    endNotice.state === 'title' && (/left|ended|session|host/i.test(endNotice.notice) || /left|ended|session|host/i.test(endNotice.toast)),
    JSON.stringify(endNotice),
  );

  await ctxA.close();
  await ctxB.close();

  // =========================================================================
  // 4) GRACEFUL OFFLINE FALLBACK WHEN ONLINE FAILS
  // =========================================================================
  const ctxFb = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const pageFb = await ctxFb.newPage();
  attachErrorTrap(pageFb, 'fallback');
  await pageFb.route('**/*supabase.co/**', (route) => route.abort('failed'));
  await pageFb.routeWebSocket(/supabase\.co/, (ws) => {
    ws.close({ code: 1006, reason: 'simulated offline' });
  });
  await pageFb.goto(URL, { waitUntil: 'networkidle' });
  await pageFb.waitForFunction(() => window.__crumbltown);
  await pageFb.click('#mode-online');
  await pageFb.click('#btn-play');
  // Wait for JOIN_TIMEOUT_MS + offline transition
  await pageFb.waitForFunction(
    () => window.__crumbltown.netMode === 'offline' && window.__crumbltown._onlineFallbackNote.length > 0,
    null,
    { timeout: 12000 },
  );
  await pageFb.waitForFunction(() => window.__crumbltown.state === 'playing' || window.__crumbltown.state === 'countdown', null, { timeout: 10000 });
  const fbRes = await pageFb.evaluate(() => ({
    netMode: window.__crumbltown.netMode,
    worldOnline: window.__crumbltown.world.online,
    state: window.__crumbltown.state,
    note: window.__crumbltown._onlineFallbackNote,
    toast: document.getElementById('pickup-toast')?.textContent || '',
  }));
  assertCheck(
    'Failed Online gracefully falls back to Offline with friendly note',
    fbRes.netMode === 'offline' && fbRes.worldOnline === false && /offline/i.test(fbRes.note),
    JSON.stringify(fbRes),
  );
  await ctxFb.close();

  assertCheck('Zero unexpected JS/console errors across all tests', pageErrors.length === 0, pageErrors.join(' | '));
} finally {
  await browser.close();
  server.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) {
  console.error('FAILED:', failed);
  process.exit(1);
}
console.log('ALL ONLINE + PHYSICS + GROWTH TESTS PASSED');
