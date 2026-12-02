// Edge camera views + title fps + finish/podium frames for polish pass.
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = resolve(process.cwd(), process.argv[2] || '.');
const out = process.argv[3] || '/opt/cursor/artifacts/polish';
mkdirSync(out, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const candidates = [resolve(root, '.' + p), resolve(root, 'public' + p), resolve(root, 'preview' + p)];
  const f = candidates.find((c) => c.startsWith(root + sep) && existsSync(c));
  if (!f) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(4198, '127.0.0.1', r));
const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
});

const measure = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((res) => {
        const R = window.__crumbltown.renderer;
        let n = 0;
        let slow = 0;
        const t0 = performance.now();
        let last = t0;
        (function f(t) {
          if (t - last > 20) slow++;
          last = t;
          n++;
          if (t - t0 < ms) requestAnimationFrame(f);
          else
            res({
              fps: +(n / ((t - t0) / 1000)).toFixed(1),
              overlay: R.fps,
              slow,
              frameMs: +R.frameMs.toFixed(2),
              sprites: R.stats.sprites,
            });
        })(t0);
      }),
    ms
  );

async function edgeShot(vw, vh, dpr, label) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4198/?debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await page.waitForTimeout(700);
  const title = await measure(page, 2500);
  console.log(label, 'title', title);
  await page.screenshot({ path: join(out, `${label}-title.png`) });

  await page.fill('#nickname', 'Edge');
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  await page.waitForTimeout(400);

  // Pin the player to the west edge and let the camera settle.
  await page.evaluate(() => {
    const g = window.__crumbltown;
    const p = g.world.player;
    p.x = 90;
    p.y = g.world.height * 0.48;
    p.targetX = p.x;
    p.targetY = p.y;
    p.vx = 0;
    p.vy = 0;
    p.radius = 36;
    p.targetRadius = 36;
    g.renderer.camera.snap(p);
    g.renderer.camera.clampToMap();
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, `${label}-edge.png`) });

  // North edge + more zoomed out
  await page.evaluate(() => {
    const g = window.__crumbltown;
    const p = g.world.player;
    p.x = g.world.width * 0.5;
    p.y = 90;
    p.targetX = p.x;
    p.targetY = p.y;
    p.radius = 70;
    p.targetRadius = 70;
    g.renderer.camera.snap(p);
    g.renderer.camera.clampToMap();
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, `${label}-edge-zoom.png`) });

  const play = await measure(page, 2000);
  console.log(label, 'edgePlay', play);

  // Finish callout + podium
  await page.evaluate(() => {
    const g = window.__crumbltown;
    const board = g.world.holes;
    for (let i = 0; i < board.length; i++) {
      board[i].score = 8000 - i * 900 + (board[i].isPlayer ? 500 : 0);
      board[i].alive = true;
    }
    g.world.timeLeft = 8;
    g.world.running = true;
    g._updateHud();
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${label}-callout.png`) });

  await page.evaluate(() => {
    const g = window.__crumbltown;
    g.world.timeLeft = 0;
    g.world.running = false;
    g.endRound();
  });
  await page.waitForSelector('#results-screen:not(.hidden)');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${label}-podium.png`) });

  await ctx.close();
  return { title, play };
}

async function respawnShot() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4198/?debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await page.fill('#nickname', 'Respawn');
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  await page.waitForTimeout(400);

  const before = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    p.radius = 50;
    p.targetRadius = 50;
    p.score = 4242;
    // Grow a predator on top of the player and swallow.
    let predator = null;
    for (const h of w.holes) {
      if (!h.isPlayer && h.alive) {
        predator = h;
        break;
      }
    }
    predator.radius = predator.targetRadius = 90;
    predator.x = p.x;
    predator.y = p.y;
    const deathR = p.radius;
    w._trySwallowHole(predator, p);
    return {
      alive: p.alive,
      deathR,
      expectR: Math.max(24, deathR * 0.6),
      respawnR: p._respawnRadius,
      score: p.score,
      protectUntil: p._protectUntil,
      respawnAt: p._respawnAt,
    };
  });
  console.log('respawn before', before);
  await page.screenshot({ path: join(out, 'respawn-dead.png') });

  // Advance until soft respawn fires.
  await page.evaluate(async () => {
    const g = window.__crumbltown;
    const p = g.world.player;
    const start = g.world.time;
    while (!p.alive && g.world.time < start + 2.2) {
      g.world.step(1 / 30);
      g.renderer.draw(g.world, 1 / 30, null);
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  const after = await page.evaluate(() => {
    const p = window.__crumbltown.world.player;
    const w = window.__crumbltown.world;
    return {
      alive: p.alive,
      radius: +p.radius.toFixed(2),
      expectR: +Math.max(24, (p._deathRadius || 50) * 0.6).toFixed(2),
      score: p.score,
      protectLeft: +(p._protectUntil - w.time).toFixed(2),
      cam: {
        x: +window.__crumbltown.renderer.camera.x.toFixed(1),
        y: +window.__crumbltown.renderer.camera.y.toFixed(1),
      },
    };
  });
  console.log('respawn after', after);

  // Overlay proof text onto a canvas snapshot via page evaluate + screenshot.
  await page.evaluate((info) => {
    const el = document.createElement('div');
    el.id = 'respawn-proof';
    el.style.cssText =
      'position:absolute;left:16px;top:70px;z-index:40;background:rgba(30,24,20,0.82);color:#f2ebe0;padding:10px 14px;border-radius:10px;font:600 14px ui-monospace,monospace;pointer-events:none;';
    el.textContent = `respawn r=${info.radius} (expect ~${info.expectR}) · protect ${info.protectLeft}s · score ${info.score}`;
    document.getElementById('app').appendChild(el);
  }, after);
  await page.screenshot({ path: join(out, 'respawn-alive.png') });

  const ok =
    after.alive &&
    Math.abs(after.radius - after.expectR) < 1 &&
    after.protectLeft > 1.4 &&
    after.score === 4242;
  console.log('respawn ok', ok);
  await ctx.close();
  return { before, after, ok };
}

const desk = await edgeShot(1280, 800, 2, 'desk1280');
const phone = await edgeShot(390, 844, 2, 'phone390');
const respawn = await respawnShot();

for (const f of [
  'desk1280-edge.png',
  'phone390-edge.png',
  'desk1280-edge-zoom.png',
  'phone390-edge-zoom.png',
  'respawn-alive.png',
  'desk1280-podium.png',
  'desk1280-title.png',
]) {
  const src = join(out, f);
  if (existsSync(src)) copyFileSync(src, join('/opt/cursor/artifacts', f));
}

console.log(JSON.stringify({ desk, phone, respawn }, null, 2));
await browser.close();
server.close();
if (!respawn.ok) process.exit(1);
