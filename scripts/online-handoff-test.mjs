/**
 * Real-browser verification for online host migration and the lobby start handshake.
 *
 *  A) Start race: client joins, host presses Start ~2s later. The client must reach `playing`.
 *  B) Simultaneous Quick Play: both tabs press Quick Play in the same tick. They must share one room.
 *  C) Live match: each client renders the other human's hole moving; fps and console errors.
 *  D) Host freeze: the host main thread is blocked (busy-wait) for 4.5s with a CDP lifecycle probe.
 *     A visible human takes over, the timer keeps running, and the old host rejoins as a client.
 *  E) Host hidden: visibilityState is hidden and visibilitychange fires. Authority goes to the
 *     visible human, and the old host rejoins as a client when it is visible again.
 *  F) Both humans hidden: the match pauses (sim frozen). The visible human returns and play resumes.
 *  G) Host hidden during loading/countdown (right after Start, before first snap): visible client
 *     takes over from the start broadcast and reaches playing — no "Couldn't sync" title drop.
 *  H) Returning host keeps score/size: after handoff the old host rejoins with the same hole state,
 *     not a fresh near-zero spawn.
 *  I) Ping-pong A→B→A→B: authority follows the visible tab each switch; both tabs end with identical
 *     standings (no split-brain dual results).
 *
 * Hidden state is emulated by overriding document.hidden / visibilityState and dispatching a real
 * visibilitychange event. Headed Chromium in this sandbox reports every tab as visible, so true
 * background throttling is not reproduced here. The main-thread freeze is a real busy-wait.
 *
 * Usage: node scripts/online-handoff-test.mjs [dir=preview] [out=/opt/cursor/artifacts]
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

const PORT = 4236;
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const URL = `http://127.0.0.1:${PORT}/?fps=1`;

const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--disable-renderer-backgrounding'],
});

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageErrors = [];
function trap(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}

let roomCursor = 3000 + Math.floor(Math.random() * 3000);
const nextRoom = () => {
  roomCursor += 10;
  return roomCursor;
};

async function openPlayer(label, nick, roomBase) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  trap(page, label);
  await page.addInitScript((r) => { window.__CRUMBLTOWN_ROOM_START__ = r; }, roomBase);
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__crumbltown);
  await page.fill('#nickname', nick);
  return { label, nick, ctx, page };
}

async function quickPlayClick(p) {
  await p.page.click('#mode-online');
  await p.page.click('#btn-play');
}

async function waitLobby(p) {
  await p.page.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
}

async function snap(page) {
  return page.evaluate(() => {
    const g = window.__crumbltown;
    const o = g.online;
    const w = g.world;
    return {
      state: g.state,
      sid: o.sid,
      isHost: o.isHost,
      hostSid: o.hostSid,
      epoch: o.hostEpoch,
      phase: o.phase,
      paused: o.paused,
      isClient: !!(w && w.isClient),
      members: (o.members || []).length,
      roomIndex: o.roomIndex,
      timeLeft: +((w && w.timeLeft) || 0).toFixed(2),
      humans: ((w && w.holes) || []).filter((h) => h.isHuman).map((h) => ({
        sid: h.sid,
        name: h.name,
        x: h.x,
        y: h.y,
        score: h.score | 0,
        r: +h.radius.toFixed(1),
      })),
      board: [...document.querySelectorAll('#leaderboard li')].map((li) => li.textContent.trim()),
      fps: g.renderer ? g.renderer.fps : 0,
      toast: document.getElementById('pickup-toast')?.textContent || '',
      notice: g._onlineFallbackNote || document.getElementById('online-notice')?.textContent || '',
      hidden: document.hidden,
    };
  });
}

async function until(label, p, pred, timeoutMs = 15000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < timeoutMs) {
    s = await snap(p.page);
    if (pred(s)) return { s, ms: Date.now() - t0, ok: true };
    await sleep(120);
  }
  return { s, ms: Date.now() - t0, ok: false, label };
}

async function setVisible(p, visible) {
  await p.page.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visible);
}

async function waitMatchPlaying(players) {
  await Promise.all(players.map((p) => p.page.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 25000 })));
}

async function joinRoomAndStart(hostP, clientP, { delayStartMs = 0 } = {}) {
  await quickPlayClick(hostP);
  await waitLobby(hostP);
  await sleep(600);
  await quickPlayClick(clientP);
  await waitLobby(clientP);
  await hostP.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await clientP.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await sleep(delayStartMs);
  const hostNow = (await snap(hostP.page)).isHost ? hostP : clientP;
  const otherNow = hostNow === hostP ? clientP : hostP;
  await hostNow.page.click('#btn-lobby-start');
  return { hostNow, otherNow };
}

const dist = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);
const humanBy = (s, sid) => s.humans.find((h) => h.sid === sid);

try {
  // =========================================================================
  // A) START RACE — client joins, host presses Start 2s later
  // =========================================================================
  {
    const base = nextRoom();
    const A = await openPlayer('raceA', 'Alpha', base);
    const B = await openPlayer('raceB', 'Bravo', base);
    const { hostNow, otherNow } = await joinRoomAndStart(A, B, { delayStartMs: 2000 });
    const clientReached = await until('client playing', otherNow, (s) => s.state === 'playing', 20000);
    const hostReached = await until('host playing', hostNow, (s) => s.state === 'playing', 20000);
    check(
      'Start 2s after a client joins: client reaches playing (no stuck "Starting in 0s")',
      clientReached.ok && hostReached.ok,
      `client ${clientReached.ms}ms, host ${hostReached.ms}ms, clientState=${clientReached.s?.state}, phase=${clientReached.s?.phase}`,
    );
    await A.ctx.close();
    await B.ctx.close();
  }

  // =========================================================================
  // G) HOST HIDDEN DURING LOADING / COUNTDOWN (before first snapshot)
  // =========================================================================
  {
    const base = nextRoom();
    const H = await openPlayer('earlyH', 'HostA', base);
    const C = await openPlayer('earlyC', 'ClientB', base);
    await quickPlayClick(H);
    await waitLobby(H);
    await sleep(600);
    await quickPlayClick(C);
    await waitLobby(C);
    await H.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
    await C.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
    const earlyLobH = await snap(H.page);
    const earlyLobC = await snap(C.page);
    H.sid = earlyLobH.sid;
    C.sid = earlyLobC.sid;
    const hostNow = earlyLobH.isHost ? H : C;
    const clientNow = hostNow === H ? C : H;
    await hostNow.page.click('#btn-lobby-start');
    await hostNow.page.waitForFunction(
      () => ['loading', 'countdown', 'playing'].includes(window.__crumbltown.state),
      null,
      { timeout: 10000 },
    );
    // Common case: press Start, then tab away during loading/countdown before any snap.
    await setVisible(hostNow, false);
    const tookOver = await until(
      'early claim',
      clientNow,
      (s) => s.isHost && (s.state === 'loading' || s.state === 'countdown' || s.state === 'playing'),
      6000,
    );
    const reachedPlay = await until('early playing', clientNow, (s) => s.state === 'playing', 25000);
    await sleep(1500);
    const mid = await snap(clientNow.page);
    await sleep(1500);
    const later = await snap(clientNow.page);
    const oldHostState = await snap(hostNow.page);
    check(
      'Host hidden during loading/countdown: visible client takes over within ~2–4s',
      tookOver.ok && tookOver.ms < 5000,
      `takeover after ${tookOver.ms}ms, state=${tookOver.s?.state}, epoch=${tookOver.s?.epoch}`,
    );
    check(
      'Early takeover reaches playing and the timer advances (no freeze at 2:00)',
      reachedPlay.ok &&
        later.state === 'playing' &&
        mid.timeLeft - later.timeLeft >= 1.0 &&
        !/Couldn.?t sync|Lost contact/i.test(later.notice + later.toast),
      `play=${reachedPlay.ok}, timeLeft ${mid.timeLeft} -> ${later.timeLeft}, notice="${later.notice}"`,
    );
    check(
      'Early takeover: hidden host does not drop the client to the title screen',
      later.state === 'playing' && oldHostState.state !== 'title',
      `client=${later.state}, hiddenHost=${oldHostState.state}`,
    );
    await setVisible(hostNow, true);
    const rejoinEarly = await until(
      'early old host rejoins',
      hostNow,
      (s) => !s.isHost && s.state === 'playing' && s.hostSid === clientNow.sid,
      8000,
    );
    check(
      'Early takeover: old host rejoins as client once visible again',
      rejoinEarly.ok,
      `state=${rejoinEarly.s?.state}, isHost=${rejoinEarly.s?.isHost}, hostSid=${rejoinEarly.s?.hostSid}`,
    );
    await H.ctx.close();
    await C.ctx.close();
  }

  // =========================================================================
  // B) SIMULTANEOUS QUICK PLAY — both tabs press at once, must share one room
  // =========================================================================
  const base = nextRoom();
  const A = await openPlayer('matchA', 'Alpha', base);
  const B = await openPlayer('matchB', 'Bravo', base);
  await Promise.all([quickPlayClick(A), quickPlayClick(B)]);
  await Promise.all([waitLobby(A), waitLobby(B)]);
  await A.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  await B.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
  const [lobA, lobB] = [await snap(A.page), await snap(B.page)];
  A.sid = lobA.sid;
  B.sid = lobB.sid;
  check(
    'Simultaneous Quick Play lands both tabs in one room',
    lobA.roomIndex === lobB.roomIndex && lobA.members === 2 && lobB.members === 2,
    `roomA=${lobA.roomIndex}, roomB=${lobB.roomIndex}, membersA=${lobA.members}, membersB=${lobB.members}`,
  );
  await A.page.screenshot({ path: join(out, 'handoff-lobby-two-tabs.png') });

  let hostP = lobA.isHost ? A : B;
  let clientP = hostP === A ? B : A;
  await sleep(1200);
  await hostP.page.click('#btn-lobby-start');
  await waitMatchPlaying([hostP, clientP]);
  await sleep(500);

  // ---- C) live match: each client renders the other human's hole moving ----
  const c0 = await snap(clientP.page);
  const h0 = await snap(hostP.page);
  for (let i = 0; i < 60; i++) {
    await hostP.page.mouse.move(960, 260 + (i % 8) * 22);
    await clientP.page.mouse.move(280, 500 - (i % 8) * 22);
    await sleep(80);
  }
  const c1 = await snap(clientP.page);
  const h1 = await snap(hostP.page);
  const hostSidC = h0.sid;
  const clientSidC = c0.sid;
  const hostHoleSeenByClient = dist(humanBy(c1, hostSidC), humanBy(c0, hostSidC));
  const clientHoleSeenByHost = dist(humanBy(h1, clientSidC), humanBy(h0, clientSidC));
  check(
    'Each client renders the other human hole moving (client sees host, host sees client)',
    hostHoleSeenByClient >= 40 && clientHoleSeenByHost >= 40,
    `clientSeesHostMoved=${hostHoleSeenByClient.toFixed(1)}u, hostSeesClientMoved=${clientHoleSeenByHost.toFixed(1)}u`,
  );
  check(
    'Both humans appear on both worlds and both leaderboards list both names',
    c1.humans.length === 2 && h1.humans.length === 2 &&
      ['Alpha', 'Bravo'].every((n) => c1.board.some((t) => t.includes(n)) && h1.board.some((t) => t.includes(n))),
    `clientBoard=${JSON.stringify(c1.board)}, hostBoard=${JSON.stringify(h1.board)}`,
  );
  check(
    'Match stays at ~60fps on both tabs (>= 45 floor)',
    c1.fps >= 45 && h1.fps >= 45,
    `fps host=${h1.fps}, client=${c1.fps}`,
  );

  // ---- D) HOST FREEZE: main thread blocked; visible human takes over ----
  const oldHostD = hostP;
  const newHostD = clientP;
  const FREEZE_MS = 4500;
  const cdpD = await oldHostD.ctx.newCDPSession(oldHostD.page);
  await oldHostD.page.evaluate(() => {
    window.__maxTickGap = 0;
    window.__lastTickAt = performance.now();
    window.__freezeIv = setInterval(() => {
      const n = performance.now();
      window.__maxTickGap = Math.max(window.__maxTickGap, n - window.__lastTickAt);
      window.__lastTickAt = n;
    }, 50);
  });
  await sleep(300);

  // CDP lifecycle probe: on a visible page this should suspend timers. It is recorded, not asserted.
  const lifecycleProbe = { ticksDuringFrozen: null };
  {
    await oldHostD.page.evaluate(() => {
      window.__probeIv = setInterval(() => { window.__freezeTicks = (window.__freezeTicks || 0) + 1; }, 50);
    });
    await cdpD.send('Page.setWebLifecycleState', { state: 'frozen' });
    await sleep(2500);
    await cdpD.send('Page.setWebLifecycleState', { state: 'active' });
    lifecycleProbe.ticksDuringFrozen = await oldHostD.page.evaluate(() => {
      clearInterval(window.__probeIv);
      return window.__freezeTicks;
    });
    console.log('LIFECYCLE PROBE: Page.setWebLifecycleState frozen on a visible page, ticks over 2.5s =', lifecycleProbe.ticksDuringFrozen, '(about 125 means not suspended)');
  }
  await oldHostD.page.evaluate(() => {
    window.__maxTickGap = 0;
    window.__lastTickAt = performance.now();
  });

  // Real main-thread freeze: the host's JS is blocked, so it sends no heartbeats or snapshots.
  const tBeforeFreeze = await snap(newHostD.page);
  const busy = oldHostD.page.evaluate((ms) => {
    const t = performance.now();
    while (performance.now() - t < ms) {}
    return ms;
  }, FREEZE_MS);
  const takeover = await until('visible human takes host', newHostD, (s) => s.isHost, 9000);
  const t1 = await snap(newHostD.page);
  await sleep(1500);
  const t2 = await snap(newHostD.page);
  await busy;
  await sleep(300);
  const probe = await oldHostD.page.evaluate(() => {
    clearInterval(window.__freezeIv);
    return { maxTickGapMs: Math.round(window.__maxTickGap) };
  });
  const oldRejoin = await until('old host rejoins as client', oldHostD, (s) => !s.isHost && s.isClient, 8000);
  const oldAfter = await snap(oldHostD.page);
  console.log('FREEZE TELEMETRY:', { tBeforeFreeze: tBeforeFreeze.timeLeft, takeoverMs: takeover.ms, t1: t1.timeLeft, t2: t2.timeLeft, epoch: t2.epoch, ...probe });
  check(
    'Main-thread freeze of the host really blocked it (timer gap >= 3.5s)',
    probe.maxTickGapMs >= 3500,
    `maxTickGap=${probe.maxTickGapMs}ms`,
  );
  check(
    'Frozen host: visible human takes over authority within ~3-4s',
    takeover.ok && takeover.ms < 6000,
    `takeover after ${takeover.ms}ms, newHost epoch=${t2.epoch}`,
  );
  check(
    'Frozen host: the match timer keeps advancing under the new host',
    t1.timeLeft - t2.timeLeft >= 1.0 && t2.humans.length === 2,
    `timeLeft ${t1.timeLeft} -> ${t2.timeLeft} over 1.5s`,
  );
  check(
    'Frozen host: leaderboard still lists both humans on the new host',
    ['Alpha', 'Bravo'].every((n) => t2.board.some((t) => t.includes(n))),
    `board=${JSON.stringify(t2.board)}`,
  );
  check(
    'Frozen host: old host rejoins as a client when it resumes and adopts the new epoch',
    oldRejoin.ok && oldAfter.hostSid === newHostD.sid && oldAfter.epoch === t2.epoch,
    `old host isHost=${oldAfter.isHost}, hostSid=${oldAfter.hostSid}, epoch=${oldAfter.epoch}`,
  );

  // Roles now: newHostD is host, oldHostD is client.
  hostP = newHostD;
  clientP = oldHostD;

  // ---- E) HIDDEN HANDOFF + H) returning host keeps score/size ----
  // Give the current host a fat lead so a bot-pacing bug would crush it to ~20 on takeover.
  await hostP.page.evaluate((sid) => {
    const w = window.__crumbltown.world;
    for (const h of w.holes) {
      if (h.sid !== sid) continue;
      h.score = 3000;
      h.radius = 58;
      h.targetRadius = 58;
    }
  }, hostP.sid);
  await sleep(200);
  const beforeHide = await snap(hostP.page);
  const fatBefore = humanBy(beforeHide, hostP.sid);

  await setVisible(hostP, false);
  const handoffE = await until('hidden host hands off', clientP, (s) => s.isHost, 4000);
  const hiddenAfterHandoff = await snap(hostP.page);
  check(
    'Hidden host hands off to the visible human immediately (visibilitychange)',
    handoffE.ok && !hiddenAfterHandoff.isHost && hiddenAfterHandoff.hostSid === clientP.sid,
    `handoff after ${handoffE.ms}ms, old host isHost=${hiddenAfterHandoff.isHost}, epoch=${hiddenAfterHandoff.epoch}`,
  );
  const e1 = await snap(clientP.page);
  const fatOnNewHost = humanBy(e1, hostP.sid);
  check(
    'Handoff carries the hidden host hole at full score/size onto the new host',
    !!fatOnNewHost && fatOnNewHost.score >= 2500 && fatOnNewHost.r >= 45,
    `before=${JSON.stringify(fatBefore)}, onNewHost=${JSON.stringify(fatOnNewHost)}`,
  );
  await sleep(1500);
  const e2 = await snap(clientP.page);
  check(
    'After handoff the match keeps running on the new host',
    e1.timeLeft - e2.timeLeft >= 1.0 && e2.paused === false,
    `timeLeft ${e1.timeLeft} -> ${e2.timeLeft}`,
  );

  await setVisible(hostP, true);
  const rejoinE = await until('returned host becomes client', hostP, (s) => !s.isHost && s.hostSid === clientP.sid, 6000);
  await sleep(1000);
  const hostBack = await snap(hostP.page);
  const newHostE = await snap(clientP.page);
  const fatBackLocal = humanBy(hostBack, hostP.sid);
  const fatBackRemote = humanBy(newHostE, hostP.sid);
  check(
    'Returning old host rejoins as a client and stays in sync',
    rejoinE.ok && !hostBack.isHost && hostBack.isClient && Math.abs(hostBack.timeLeft - newHostE.timeLeft) < 2.5,
    `returned isHost=${hostBack.isHost}, timers ${hostBack.timeLeft} vs ${newHostE.timeLeft}`,
  );
  check(
    'Returning old host keeps hole score and size (not a fresh near-zero spawn)',
    !!fatBackLocal &&
      fatBackLocal.score >= 2500 &&
      fatBackLocal.r >= 45 &&
      !!fatBackRemote &&
      fatBackRemote.score >= 2500 &&
      Math.abs(fatBackLocal.score - fatBackRemote.score) < 400,
    `local=${JSON.stringify(fatBackLocal)}, remote=${JSON.stringify(fatBackRemote)}`,
  );

  // Roles now: clientP is host, hostP is client (both visible).
  // ---- F) PAUSE when no visible human, RESUME when one returns ----
  const pauseHost = clientP;
  const pauseClient = hostP;
  await setVisible(pauseClient, false);
  await sleep(500);
  await setVisible(pauseHost, false);
  const pausedHost = await until('host pauses', pauseHost, (s) => s.paused, 4000);
  const pausedClient = await until('client pauses', pauseClient, (s) => s.paused, 5000);
  const p1 = await snap(pauseHost.page);
  await sleep(1800);
  const p2 = await snap(pauseHost.page);
  check(
    'No visible human: match pauses and the timer freezes',
    pausedHost.ok && pausedClient.ok && Math.abs(p2.timeLeft - p1.timeLeft) < 0.05,
    `paused host=${pausedHost.ok}, client=${pausedClient.ok}, timeLeft ${p1.timeLeft} -> ${p2.timeLeft}`,
  );
  check(
    'Paused match shows a clear notice',
    /paused/i.test(p2.toast),
    `toast="${p2.toast}"`,
  );
  await pauseHost.page.screenshot({ path: join(out, 'handoff-paused.png') });

  await setVisible(pauseClient, true);
  // Resume grace (~900ms) must elapse before the waking tab authors again.
  const resumed = await until('visible human resumes the match', pauseClient, (s) => s.isHost && !s.paused, 8000);
  await sleep(200);
  const r1 = await snap(pauseClient.page);
  await sleep(1500);
  const r2 = await snap(pauseClient.page);
  const oldPausedHost = await until(
    'hidden host follows the resumed match',
    pauseHost,
    (s) => !s.isHost && s.hostSid === pauseClient.sid,
    6000,
  );
  check(
    'Visible human returns: match resumes with that human as host',
    resumed.ok && r1.isHost && !r1.paused && r1.timeLeft - r2.timeLeft >= 1.0 && oldPausedHost.ok,
    `resume after ${resumed.ms}ms, timeLeft ${r1.timeLeft} -> ${r2.timeLeft}, followerHost=${oldPausedHost.s?.hostSid}`,
  );

  await setVisible(pauseHost, true);
  await sleep(400);

  await A.ctx.close();
  await B.ctx.close();

  // =========================================================================
  // I) PING-PONG A → B → A → B — no split-brain final standings
  // =========================================================================
  {
    const base = nextRoom();
    const P = await openPlayer('pingA', 'HostA', base);
    const Q = await openPlayer('pingB', 'ClientB', base);
    await quickPlayClick(P);
    await waitLobby(P);
    await sleep(600);
    await quickPlayClick(Q);
    await waitLobby(Q);
    await P.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
    await Q.page.waitForFunction(() => window.__crumbltown.online.members.length >= 2, null, { timeout: 10000 });
    const lobP = await snap(P.page);
    const lobQ = await snap(Q.page);
    P.sid = lobP.sid;
    Q.sid = lobQ.sid;
    let host = lobP.isHost ? P : Q;
    let client = host === P ? Q : P;
    await host.page.click('#btn-lobby-start');
    await waitMatchPlaying([host, client]);
    await sleep(400);

    // 1) Switch to B: A hidden, B takes over.
    await setVisible(host, false);
    await setVisible(client, true);
    const toB = await until('ping to B', client, (s) => s.isHost, 6000);
    check('Ping-pong step1: B takes over when A is hidden', toB.ok, `ms=${toB.ms} epoch=${toB.s?.epoch}`);
    host = client;
    client = host === P ? Q : P;
    // Let B author for a bit and plant a distinctive score.
    await sleep(1200);
    await host.page.evaluate((sid) => {
      const w = window.__crumbltown.world;
      for (const h of w.holes) {
        if (h.sid === sid) {
          h.score = 20772;
          h.radius = 70;
          h.targetRadius = 70;
        }
      }
    }, host.sid);
    await sleep(400);
    const bAuth = await snap(host.page);
    const bScore = humanBy(bAuth, host.sid)?.score;

    // 2) Switch back to A: hides B (new host). A must receive handoff/yield state, not a stale fork.
    await setVisible(host, false);
    await setVisible(client, true);
    const toA = await until('ping to A', client, (s) => s.isHost, 6000);
    // Resume grace (~900ms) before A authors — wait past it and confirm B's score landed.
    await sleep(1200);
    const aAfter = await snap(client.page);
    const aSeesB = humanBy(aAfter, host.sid);
    check(
      'Ping-pong step2: A takes over when B is hidden',
      toA.ok && aAfter.isHost && aAfter.epoch > bAuth.epoch,
      `ms=${toA.ms} epoch ${bAuth.epoch} -> ${aAfter.epoch}`,
    );
    check(
      'Ping-pong step2: A adopted B\'s live hole state (not a stale fork)',
      !!aSeesB && aSeesB.score >= (bScore || 0) - 50,
      `B had ${bScore}, A sees ${aSeesB?.score}`,
    );
    // Swap roles: A is host now.
    const prevHost = host;
    host = client;
    client = prevHost;
    await host.page.evaluate((sid) => {
      const w = window.__crumbltown.world;
      for (const h of w.holes) {
        if (h.sid === sid) {
          h.score = Math.max(h.score, 15000);
          h.radius = Math.max(h.radius, 60);
          h.targetRadius = Math.max(h.targetRadius, 60);
        }
      }
    }, host.sid);
    await sleep(500);
    const aAuth = await snap(host.page);

    // 3) Switch back to B: B must step down from any stale epoch and adopt A's state.
    await setVisible(host, false);
    await setVisible(client, true);
    const toB2 = await until('ping back to B', client, (s) => s.isHost, 6000);
    await sleep(1200);
    const bAfter = await snap(client.page);
    const bSeesA = humanBy(bAfter, host.sid);
    const aHoleOnA = humanBy(aAuth, host.sid);
    check(
      'Ping-pong step3: B takes over again (higher epoch, not its stale sim)',
      toB2.ok && bAfter.isHost && bAfter.epoch > aAuth.epoch,
      `ms=${toB2.ms} epoch ${aAuth.epoch} -> ${bAfter.epoch}`,
    );
    check(
      'Ping-pong step3: B adopted A\'s state (no split-brain stale resume)',
      !!bSeesA && !!aHoleOnA && Math.abs(bSeesA.score - aHoleOnA.score) < 500,
      `A had ${aHoleOnA?.score}, B sees ${bSeesA?.score}`,
    );
    host = client;
    client = host === P ? Q : P;

    // Force the authoritative host to end; both tabs must show the same standings.
    await host.page.evaluate(() => {
      const g = window.__crumbltown;
      g.world.timeLeft = 0;
      g.world.running = false;
    });
    await Promise.all([
      host.page.waitForFunction(() => window.__crumbltown.state === 'results', null, { timeout: 10000 }),
      client.page.waitForFunction(() => window.__crumbltown.state === 'results', null, { timeout: 10000 }),
    ]);
    await sleep(500);
    const resultsOf = async (page) => page.evaluate(() => {
      const board = [...document.querySelectorAll('#results-board li')].map((li) => li.textContent.trim());
      const holes = window.__crumbltown.world.holes
        .map((h) => ({ name: h.name, sid: h.sid || '', score: h.score | 0, human: !!h.isHuman }))
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      return {
        board,
        holes,
        epoch: window.__crumbltown.online.endedEpoch || window.__crumbltown.online.hostEpoch,
        coins: window.__crumbltown.profile.coins,
      };
    });
    const resHost = await resultsOf(host.page);
    const resClient = await resultsOf(client.page);
    console.log('PING-PONG RESULTS:', { resHost, resClient });
    const standingsKey = (r) => r.holes.map((h) => `${h.name}:${h.score}`).join('|');
    check(
      'Ping-pong: both tabs show identical final standings (no split brain)',
      standingsKey(resHost) === standingsKey(resClient) && resHost.board.length >= 2,
      `host=${standingsKey(resHost)} client=${standingsKey(resClient)}`,
    );
    check(
      'Ping-pong: both tabs ended on the same epoch',
      resHost.epoch === resClient.epoch && resHost.epoch >= 3,
      `epochs host=${resHost.epoch} client=${resClient.epoch}`,
    );

    await P.ctx.close();
    await Q.ctx.close();
  }

  // ---- Final: no unexpected errors across the whole run ----
  check(
    'Zero console or page errors across all handoff tests',
    pageErrors.length === 0,
    pageErrors.join(' | ').slice(0, 1200),
  );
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
console.log('ALL ONLINE HANDOFF TESTS PASSED');
