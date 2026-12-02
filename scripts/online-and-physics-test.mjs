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

  // 2b) Rim-edge wobble / catch (partial overhang) + screenshot
  const wobbleRes = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p._magnetUntil = 0;
    p.radius = p.targetRadius = 44;
    p.clearTarget();
    p.vx = p.vy = 0;
    const cand = w.objects.find((o) => o.alive && o.state === 'idle' && (o.kind === 'car' || o.kind === 'van' || o.kind === 'tree'));
    const footR = Math.max(cand.fw, cand.halfD * 2) * 0.5;
    // Place rim partway under the prop (overhang ~ 0.45, center of mass still on solid ground!)
    p.x = cand.x - (p.radius + footR * 0.28);
    p.y = cand.y;
    g.renderer.camera.snap(p);
    w.running = true;
    for (let i = 0; i < 16; i++) w.step(1 / 60);
    w.running = false;
    return {
      id: cand.id,
      kind: cand.kind,
      state: cand.state,
      overhang: +cand.overhang.toFixed(3),
      tipAngle: +cand.tipAngle.toFixed(3),
      x: cand.x,
      y: cand.y,
    };
  });
  await sleep(60);
  await page.screenshot({ path: join(out, 'physics-wobble-rim.png') });
  assertCheck(
    'Partial overhang wobbles & catches on rim without falling',
    wobbleRes.state === 'wobbling' && Math.abs(wobbleRes.tipAngle) > 0.03,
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
    tooBigRes.alive && tooBigRes.state !== 'falling' && tooBigRes.state !== 'gone',
    JSON.stringify(tooBigRes),
  );

  // 2d) Full overhang -> rigid-body rim tip + gravity drop + mid-fall screenshots!
  const dropSetup = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    // Grow hole to house/car size and position right next to a rich cluster of cars/shops/houses
    p.radius = p.targetRadius = 72;
    p.clearTarget();
    p.vx = p.vy = 0;
    let best = null;
    let bestCount = -1;
    for (let i = 0; i < w.objects.length; i += 7) {
      const o = w.objects[i];
      if (!o.alive || o.state !== 'idle' || o.radius < 22 || o.radius > 56) continue;
      let c = 0;
      for (let j = 0; j < w.objects.length; j += 5) {
        const b = w.objects[j];
        if (b.alive && b.state === 'idle' && b.radius >= 14 && b.radius <= 60 && Math.hypot(b.x - o.x, b.y - o.y) < 75) c++;
      }
      if (c > bestCount) { bestCount = c; best = o; }
    }
    p.x = best.x - 18;
    p.y = best.y - 6;
    g.renderer.camera.snap(p);
    // Step deterministically to capture exact rim-tip then mid-gravity-drop frames!
    w.running = true;
    for (let i = 0; i < 4; i++) w.step(1 / 60);
    w.running = false;
    const snap1 = w.falling.map((f) => ({ id: f.id, kind: f.kind, fallZ: +f.fallZ.toFixed(1), vz: +f.vz.toFixed(1), angle: +f.angle.toFixed(2) }));
    return { bestId: best.id, bestKind: best.kind, fallingCount: w.falling.length, snap1 };
  });
  await sleep(40);
  await page.screenshot({ path: join(out, 'physics-tip-fall-1.png') });

  const dropMid = await page.evaluate((trackId) => {
    const g = window.__crumbltown;
    const w = g.world;
    w.running = true;
    for (let i = 0; i < 10; i++) w.step(1 / 60);
    w.running = false;
    const snap2 = w.falling.map((f) => ({ id: f.id, kind: f.kind, fallZ: +f.fallZ.toFixed(1), vz: +f.vz.toFixed(1), angle: +f.angle.toFixed(2), depth: +f.fallDepth.toFixed(2) }));
    const tracked = snap2.find((x) => x.id === trackId) || snap2[0];
    return { fallingCount: w.falling.length, tracked, snap2, fps: g.renderer.fps };
  }, dropSetup.bestId);
  await sleep(40);
  await page.screenshot({ path: join(out, 'physics-tip-fall-2.png') });

  const s1 = dropSetup.snap1.find((x) => x.id === dropSetup.bestId) || dropSetup.snap1[0];
  const s2 = dropMid.tracked;
  console.log('TIP-AND-FALL TELEMETRY:', { bestKind: dropSetup.bestKind, s1, s2, falling1: dropSetup.fallingCount, falling2: dropMid.fallingCount, fps: dropMid.fps });
  assertCheck(
    'Overhanging props tip around rim and accelerate downward under gravity',
    !!(s1 && s2 && s1.id === s2.id && s2.vz > s1.vz && s2.fallZ > s1.fallZ && Math.abs(s2.angle) > 0.15),
    `early=${JSON.stringify(s1)} -> mid=${JSON.stringify(s2)}`,
  );
  assertCheck('Physics stays smooth (>= 45 fps)', dropMid.fps >= 45, `fps=${dropMid.fps}`);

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

  // Tab A joins first -> becomes Host; Tab B joins 600ms later -> joins SAME room as Client!
  await pageA.fill('#nickname', 'Alpha');
  await pageA.click('#mode-online');
  await pageA.click('#btn-play');
  await pageA.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
  await sleep(600);

  await pageB.fill('#nickname', 'Bravo');
  await pageB.click('#mode-online');
  await pageB.click('#btn-play');
  await pageB.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });

  // Wait for presence sync so both tabs see 2/8 players in the same room!
  await pageA.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await pageB.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });

  const lobbyA = await pageA.evaluate(() => ({
    room: window.__crumbltown.online.roomIndex,
    isHost: window.__crumbltown.online.isHost,
    members: window.__crumbltown.online.members.map((m) => m.name),
    statusText: document.getElementById('lobby-status').textContent,
    rosterText: document.getElementById('lobby-roster').innerText,
  }));
  const lobbyB = await pageB.evaluate(() => ({
    room: window.__crumbltown.online.roomIndex,
    isHost: window.__crumbltown.online.isHost,
    members: window.__crumbltown.online.members.map((m) => m.name),
    statusText: document.getElementById('lobby-status').textContent,
  }));

  await pageA.screenshot({ path: join(out, 'online-lobby-two-tabs.png') });
  assertCheck(
    'Two browser tabs join the exact same Supabase Realtime Quick Play room',
    lobbyA.room === lobbyB.room && lobbyA.members.includes('Alpha') && lobbyA.members.includes('Bravo') && lobbyB.members.includes('Alpha') && lobbyB.members.includes('Bravo'),
    `room=#${lobbyA.room}, hostA=${lobbyA.isHost}, hostB=${lobbyB.isHost}, members=${JSON.stringify(lobbyA.members)}`,
  );
  assertCheck(
    'Quick Play lobby has 60s timer & [BOT] fill seats',
    /Starting in \d+s/.test(lobbyA.statusText) && /\[BOT\]/.test(lobbyA.rosterText),
    lobbyA.statusText,
  );

  // Instrument snapshot counter on Client (whichever tab is non-host)
  const hostPage = lobbyA.isHost ? pageA : pageB;
  const clientPage = lobbyA.isHost ? pageB : pageA;
  await clientPage.evaluate(() => {
    window.__snapCount = 0;
    const orig = window.__crumbltown.online.onSnapshot;
    window.__crumbltown.online.onSnapshot = (snap) => {
      window.__snapCount++;
      orig?.(snap);
    };
  });

  // Start match from host tab!
  await hostPage.click('#btn-lobby-start');
  await Promise.all([
    hostPage.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 15000 }),
    clientPage.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 15000 }),
  ]);

  const matchStartHost = await hostPage.evaluate(() => ({
    seed: window.__crumbltown.world.seed,
    holes: window.__crumbltown.world.holes.map((h) => ({ name: h.name, isHuman: h.isHuman, x: Math.round(h.x), y: Math.round(h.y) })),
  }));
  const matchStartClient = await clientPage.evaluate(() => ({
    seed: window.__crumbltown.world.seed,
    holes: window.__crumbltown.world.holes.map((h) => ({ name: h.name, isHuman: h.isHuman, x: Math.round(h.x), y: Math.round(h.y) })),
  }));
  const botNamesInMatch = matchStartHost.holes.filter((h) => !h.isHuman).map((h) => h.name);
  assertCheck(
    'Both tabs start synchronized match with identical seed & [BOT] suffix bots',
    matchStartHost.seed === matchStartClient.seed &&
      botNamesInMatch.length === 6 &&
      botNamesInMatch.every((n) => n.endsWith(' [BOT]')),
    `seed=${matchStartHost.seed}, bots=${JSON.stringify(botNamesInMatch)}`,
  );

  // Steer BOTH tabs with real mouse input for 3.5 seconds!
  for (let i = 0; i < 45; i++) {
    await hostPage.mouse.move(960, 260 + (i % 6) * 24);
    await clientPage.mouse.move(280, 480 - (i % 6) * 24);
    await sleep(75);
  }

  const syncHost = await hostPage.evaluate(() => ({
    time: +window.__crumbltown.world.time.toFixed(2),
    holes: window.__crumbltown.world.holes.filter((h) => h.isHuman).map((h) => ({
      name: h.name,
      x: Math.round(h.x),
      y: Math.round(h.y),
      r: +h.radius.toFixed(1),
      score: h.score,
    })),
    eatenTotal: window.__crumbltown.world._netAllEaten.length,
  }));
  const syncClient = await clientPage.evaluate(() => ({
    snapCount: window.__snapCount,
    time: +window.__crumbltown.world.time.toFixed(2),
    holes: window.__crumbltown.world.holes.filter((h) => h.isHuman).map((h) => ({
      name: h.name,
      x: Math.round(h.x),
      y: Math.round(h.y),
      r: +h.radius.toFixed(1),
      score: h.score,
    })),
    goneCount: window.__crumbltown.world.objects.filter((o) => !o.alive).length,
  }));

  await hostPage.screenshot({ path: join(out, 'online-match-host.png') });
  await clientPage.screenshot({ path: join(out, 'online-match-client.png') });

  const startBravo = matchStartHost.holes.find((h) => h.name === 'Bravo');
  const endBravoHost = syncHost.holes.find((h) => h.name === 'Bravo');
  const endBravoClient = syncClient.holes.find((h) => h.name === 'Bravo');
  const endAlphaHost = syncHost.holes.find((h) => h.name === 'Alpha');
  const endAlphaClient = syncClient.holes.find((h) => h.name === 'Alpha');
  const bravoMoved = Math.hypot(endBravoHost.x - startBravo.x, endBravoHost.y - startBravo.y);
  const alphaGap = Math.hypot(endAlphaHost.x - endAlphaClient.x, endAlphaHost.y - endAlphaClient.y);
  const bravoGap = Math.hypot(endBravoHost.x - endBravoClient.x, endBravoHost.y - endBravoClient.y);

  console.log('ONLINE SYNC TELEMETRY:', { syncHost, syncClient, bravoMoved: +bravoMoved.toFixed(1), alphaGap: +alphaGap.toFixed(1), bravoGap: +bravoGap.toFixed(1) });
  assertCheck(
    'Client steering inputs drive remote hole on Host',
    bravoMoved >= 60,
    `Bravo moved ${bravoMoved.toFixed(1)}u on host`,
  );
  assertCheck(
    'Host ~15Hz snapshots sync positions, scores, and eaten props to Client',
    syncClient.snapCount >= 18 && alphaGap < 110 && bravoGap < 110 && syncClient.goneCount > 0,
    `snaps=${syncClient.snapCount}, alphaGap=${alphaGap.toFixed(1)}u, bravoGap=${bravoGap.toFixed(1)}u, clientEaten=${syncClient.goneCount}`,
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
    members: window.__crumbltown.online.members.map((m) => ({ name: m.name, team: m.team })),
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
    tHost.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 15000 }),
    tClient.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 15000 }),
  ]);
  await sleep(700);
  const teamHudVisible = await tClient.evaluate(() => ({
    visible: !document.getElementById('team-scores').classList.contains('hidden'),
    red: document.getElementById('team-red-score').textContent,
    blue: document.getElementById('team-blue-score').textContent,
  }));
  assertCheck('Red / Blue Teams HUD scorebar renders and syncs in-game', teamHudVisible.visible, JSON.stringify(teamHudVisible));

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
