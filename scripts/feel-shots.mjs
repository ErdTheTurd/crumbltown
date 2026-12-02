// Capture mid-swallow + hero-hole frames, and soak fps at two viewports.
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = join(process.cwd(), process.argv[2] || 'preview');
const out = process.argv[3] || '/opt/cursor/artifacts/feel';
mkdirSync(out, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const f = resolve(root, '.' + p);
  if (!f.startsWith(root + sep)) return res.writeHead(403).end();
  if (!existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(4195, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });

async function open(vw, vh, dpr) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4195/?debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await page.fill('#nickname', 'Feel');
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  return { ctx, page };
}

async function fpsSoak(vw, vh, dpr, label) {
  const { ctx, page } = await open(vw, vh, dpr);
  await page.waitForTimeout(1500);
  const mover = async (ms) => {
    const end = Date.now() + ms;
    let a = 0;
    while (Date.now() < end) {
      a += 0.12;
      await page.mouse.move(vw / 2 + Math.cos(a) * vw * 0.28, vh / 2 + Math.sin(a) * vh * 0.22);
      await page.waitForTimeout(70);
    }
  };
  // Force some growth so zoom-out is in play for the second half.
  await page.evaluate(() => {
    const p = window.__crumbltown.world.player;
    p.targetRadius = 55;
  });
  await mover(2000);
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const [fps] = await Promise.all([
      page.evaluate(
        () =>
          new Promise((res) => {
            let n = 0;
            const t0 = performance.now();
            let slow = 0;
            let last = t0;
            let draw = 0;
            const R = window.__crumbltown.renderer;
            (function f(t) {
              if (t - last > 20) slow++;
              last = t;
              n++;
              draw += R.frameMs;
              if (t - t0 < 3000) requestAnimationFrame(f);
              else res([+(n / ((t - t0) / 1000)).toFixed(1), slow, +(draw / n).toFixed(2), R.fps]);
            })(t0);
          }),
      ),
      mover(3000),
    ]);
    samples.push(fps);
    console.log(label, 'run', i + 1, fps);
  }
  await page.screenshot({ path: join(out, `${label}-play.png`) });
  await ctx.close();
  return samples;
}

async function heroAndSwallow() {
  const { ctx, page } = await open(1440, 900, 2);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(out, 'hero-hole.png') });

  // Freeze sim and step a forced car fall by hand so we can grab a clean mid-tip frame.
  const caught = await page.evaluate(() => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    w.running = false;
    let car = null;
    for (const o of w.objects) {
      if (o.alive && o.kind === 'car' && o.state === 'idle') {
        car = o;
        break;
      }
    }
    if (!car) {
      for (const o of w.objects) {
        if (o.alive && o.state === 'idle' && o.radius < p.radius * 0.85) {
          car = o;
          break;
        }
      }
    }
    if (!car) return null;
    w.falling.length = 0;
    car.x = p.x + p.radius * 1.05;
    car.y = p.y + p.radius * 0.15;
    car.beginFall(p, () => 0.35);
    car.fallDirX = -1;
    car.fallDirY = 0.2;
    w.falling.push(car);
    window.__feelCar = car;
    return { kind: car.kind, r: car.radius };
  });
  console.log('forced fall', caught);

  const depths = [0.12, 0.28, 0.42, 0.58, 0.75, 0.92];
  const frames = [];
  for (let i = 0; i < depths.length; i++) {
    const d = depths[i];
    await page.evaluate((depth) => {
      const car = window.__feelCar;
      const w = window.__crumbltown.world;
      const p = w.player;
      if (!car || !p) return;
      car.fallDepth = depth;
      const k = Math.min(1, depth / 0.85);
      const e = k * k * (3 - 2 * k) * 0.95;
      car.x = car.fx0 + (p.x - car.fx0) * e;
      car.y = car.fy0 + (p.y - car.fy0) * e;
      // One draw tick with frozen world.
      window.__crumbltown.renderer.draw(w, 0.016, window.__crumbltown.input);
    }, d);
    const file = `swallow-${String(i).padStart(2, '0')}-d${d}.png`;
    await page.screenshot({ path: join(out, file) });
    frames.push({ file, depth: d });
  }
  copyFileSync(join(out, 'swallow-02-d0.42.png'), join(out, 'mid-swallow.png'));
  console.log('frames', frames);
  await ctx.close();
}

await heroAndSwallow();
const desk = await fpsSoak(1280, 800, 2, 'desk-1280x800');
const phone = await fpsSoak(390, 844, 2, 'phone-390');
console.log('SUMMARY desk', desk);
console.log('SUMMARY phone', phone);
await browser.close();
server.close();
