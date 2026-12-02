// Real-loop playtest + perf probe. Needs a one-off `npm i --no-save playwright`.
// Usage: node scripts/playtest.mjs [dir=preview] [outDir=/opt/cursor/artifacts] [--video]
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync, copyFileSync, rmSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const root = join(process.cwd(), args[0] || 'preview');
const out = args[1] || '/opt/cursor/artifacts';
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
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end('missing');
    return;
  }
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4181, '127.0.0.1', r));
const URL = 'http://127.0.0.1:4181/?fps=1';

const browser = await chromium.launch({
  args: process.env.PT_ARGS
    ? process.env.PT_ARGS.split(' ')
    : ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
});

async function measure(page, ms, during) {
  const p = page.evaluate(
    (ms) =>
      new Promise((res) => {
        const g = window.__crumbltown;
        const w = g.world;
        const orig = w.step.bind(w);
        let stepMs = 0;
        let steps = 0;
        w.step = (dt) => {
          const t = performance.now();
          orig(dt);
          stepMs += performance.now() - t;
          steps++;
        };
        const samples = [];
        let draws = 0;
        const t0 = performance.now();
        let last = t0;
        function f(t) {
          samples.push(t - last);
          last = t;
          draws += g.renderer.frameMs;
          if (t - t0 < ms) requestAnimationFrame(f);
          else {
            w.step = orig;
            samples.shift();
            const n = samples.length;
            const sorted = samples.slice().sort((a, b) => a - b);
            res({
              fps: +(n / ((t - t0) / 1000)).toFixed(1),
              p50: +sorted[n >> 1].toFixed(1),
              p95: +sorted[(n * 0.95) | 0].toFixed(1),
              worst: +sorted[n - 1].toFixed(1),
              drawMs: +(draws / n).toFixed(2),
              stepMs: +(stepMs / Math.max(1, steps)).toFixed(2),
              sprites: g.renderer.stats.sprites,
              objects: g.renderer.stats.objects,
              zoom: +g.renderer.camera.zoom.toFixed(2),
              dpr: +g.renderer.dpr.toFixed(2),
              canvas: `${g.canvas.width}x${g.canvas.height}`,
            });
          }
        }
        requestAnimationFrame(f);
      }),
    ms
  );
  if (during) await during();
  return p;
}

/** Freeze the sim at the first falling object past `depth` of `minR` size. */
async function captureFall(page, file, depth, minR) {
  const ok = await page.evaluate(
    ({ depth, minR }) =>
      new Promise((res) => {
        const g = window.__crumbltown;
        const w = g.world;
        const t0 = performance.now();
        function f() {
          const hit = w.falling.find((o) => o.wobbleHole === w.player && o.radius >= minR && o.fallDepth >= depth);
          if (hit) {
            w._frozenStep = w.step;
            w.step = () => {};
            res(`${hit.kind} r=${hit.radius.toFixed(0)} depth=${hit.fallDepth.toFixed(2)}`);
          } else if (performance.now() - t0 > 9000) res(null);
          else requestAnimationFrame(f);
        }
        f();
      }),
    { depth, minR }
  );
  if (ok) {
    await page.waitForTimeout(120);
    await page.screenshot({ path: join(out, file) });
    await page.evaluate(() => {
      const w = window.__crumbltown.world;
      w.step = w._frozenStep;
    });
  }
  return ok;
}

const report = {};

// ---------------- desktop 1440x900 @2x ----------------
{
  const vidDir = '/tmp/crumbl-vid';
  rmSync(vidDir, { recursive: true, force: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    ...(flags.has('--video') ? { recordVideo: { dir: vidDir, size: { width: 1440, height: 900 } } } : {}),
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
  const tBoot = Date.now();
  await page.goto(URL);
  await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
  report.bootMs = Date.now() - tBoot;
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(out, 'v21-title-1440.png') });
  report.titleDesktop = await measure(page, 3000);

  await page.fill('#nickname', 'ERD');
  await page.click('#btn-play');
  await page.waitForTimeout(700);

  // steering through the real loop: park the cursor right of the hole
  const before = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
  await page.mouse.move(720 + 320, 450 + 10);
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
  report.steer = { dx: +(after.x - before.x).toFixed(1), dy: +(after.y - before.y).toFixed(1) };
  await page.mouse.move(720, 450);
  await page.waitForTimeout(500);
  const settle = await page.evaluate(() => {
    const g = window.__crumbltown;
    const p = g.renderer.camera.screenToWorld(720, 450);
    return +Math.hypot(g.world.player.x - p.x, g.world.player.y - p.y).toFixed(1);
  });
  report.steer.settleErr = settle;

  // play: sweep the cursor around for a while and measure
  let ang = 0;
  report.playDesktop = await measure(page, 6000, async () => {
    for (let i = 0; i < 55; i++) {
      ang += 0.12;
      await page.mouse.move(720 + Math.cos(ang) * 260, 450 + Math.sin(ang * 0.7) * 170);
      await page.waitForTimeout(100);
    }
  });
  await page.screenshot({ path: join(out, 'v21-play-1440.png') });
  report.score = await page.evaluate(() => window.__crumbltown.world.player.score);

  // fall stills — small prop, then a car once the hole is big enough
  await page.mouse.move(720 + 200, 450 + 40);
  report.fallSmall = await captureFall(page, 'v21-fall-small-1440.png', 0.45, 6);
  await page.evaluate(() => {
    const w = window.__crumbltown.world;
    const p = w.player;
    p.radius = p.targetRadius = 46;
    const car = w.objects.find(
      (o) => o.alive && o.kind === 'car' && Math.hypot(o.x - p.x, o.y - p.y) < 900 && o.orient === 'h'
    );
    if (car) {
      p.x = car.x - 30;
      p.y = car.y - 70;
    }
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const g = window.__crumbltown;
    const p = g.world.player;
    const car = g.world.objects.find((o) => o.alive && o.kind === 'car' && o.orient === 'h' && Math.hypot(o.x - p.x, o.y - p.y) < 120);
    if (car) g.world.player.setTarget(car.x, car.y);
  });
  const sc = await page.evaluate(() => window.__crumbltown.renderer.camera.worldToScreen(window.__crumbltown.world.player.x, window.__crumbltown.world.player.y + 70));
  await page.mouse.move(sc.x, sc.y);
  report.fallCarTip = await captureFall(page, 'v21-fall-car-tip-1440.png', 0.32, 28);
  report.fallCarSink = await captureFall(page, 'v21-fall-car-sink-1440.png', 0.7, 28);

  // late game: big hole, zoomed out
  await page.evaluate(() => {
    const p = window.__crumbltown.world.player;
    p.radius = p.targetRadius = 120;
  });
  await page.waitForTimeout(2500);
  report.bigDesktop = await measure(page, 4000, async () => {
    for (let i = 0; i < 38; i++) {
      ang += 0.1;
      await page.mouse.move(720 + Math.cos(ang) * 300, 450 + Math.sin(ang) * 200);
      await page.waitForTimeout(100);
    }
  });
  await page.screenshot({ path: join(out, 'v21-big-1440.png') });
  const video = page.video();
  await context.close();
  if (video) copyFileSync(await video.path(), join(out, 'v21-desktop-play.webm'));
}

// ---------------- phone 390x844 touch ----------------
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR (mobile)', e.message));
  await page.goto(URL);
  await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(out, 'v21-title-390.png') });
  await page.tap('#btn-play');
  await page.waitForTimeout(600);
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const before = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
  await touch('touchStart', 195, 422);
  await touch('touchMove', 195, 300);
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => ({ x: window.__crumbltown.world.player.x, y: window.__crumbltown.world.player.y }));
  report.touchSteer = { dx: +(after.x - before.x).toFixed(1), dy: +(after.y - before.y).toFixed(1) };
  let a = 0;
  report.playPhone = await measure(page, 6000, async () => {
    for (let i = 0; i < 55; i++) {
      a += 0.15;
      await touch('touchMove', 195 + Math.cos(a) * 120, 422 + Math.sin(a * 0.8) * 220);
      await page.waitForTimeout(100);
    }
  });
  await page.screenshot({ path: join(out, 'v21-play-390.png') });
  report.fallPhone = await captureFall(page, 'v21-fall-390.png', 0.45, 6);
  await touch('touchEnd', 0, 0);
  await context.close();
}

console.log(JSON.stringify(report, null, 2));
await browser.close();
server.close();
