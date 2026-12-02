// Measure title + early + mid-zoom-out + late fps at two viewports.
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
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
await new Promise((r) => server.listen(4197, '127.0.0.1', r));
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
        let draw = 0;
        const t0 = performance.now();
        let last = t0;
        (function f(t) {
          const dt = t - last;
          last = t;
          if (dt > 20) slow++;
          n++;
          draw += R.frameMs;
          if (t - t0 < ms) requestAnimationFrame(f);
          else
            res({
              fps: +(n / ((t - t0) / 1000)).toFixed(1),
              overlay: R.fps,
              slow,
              drawMs: +(draw / n).toFixed(2),
              zoom: +R.camera.zoom.toFixed(2),
              level: +R.level.toFixed(3),
              t: +window.__crumbltown.world.time.toFixed(1),
              sprites: R.stats.sprites,
            });
        })(t0);
      }),
    ms
  );

async function soak(vw, vh, dpr, label) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4197/?debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await page.waitForTimeout(800);
  const title = await measure(page, 3000);
  console.log(label, 'title', title);

  await page.fill('#nickname', 'Fps');
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');

  const mover = async (ms) => {
    const end = Date.now() + ms;
    let a = 0;
    while (Date.now() < end) {
      a += 0.14;
      await page.mouse.move(vw / 2 + Math.cos(a) * vw * 0.32, vh / 2 + Math.sin(a) * vh * 0.26);
      await page.waitForTimeout(50);
    }
  };

  const early = await Promise.all([measure(page, 6000), mover(6000)]).then((r) => r[0]);
  console.log(label, 'early0-6', early);

  // Force growth into the zoom-out hitch band (~25–40s feel).
  await page.evaluate(() => {
    const p = window.__crumbltown.world.player;
    p.targetRadius = 70;
    p.radius = 70;
    window.__crumbltown.world.time = 30;
  });
  await mover(1200);
  const mid = await Promise.all([measure(page, 5000), mover(5000)]).then((r) => r[0]);
  console.log(label, 'midZoom', mid);

  await page.evaluate(() => {
    const p = window.__crumbltown.world.player;
    p.targetRadius = 110;
    p.radius = 110;
    window.__crumbltown.world.time = 70;
  });
  await mover(1000);
  const late = await Promise.all([measure(page, 4000), mover(4000)]).then((r) => r[0]);
  console.log(label, 'late', late);

  await page.screenshot({ path: join(out, `${label}-mid.png`) });
  await ctx.close();
  return { title, early, mid, late };
}

const a = await soak(1280, 800, 2, 'desk1280');
const b = await soak(390, 844, 2, 'phone390');
console.log(JSON.stringify({ desk1280: a, phone390: b }, null, 2));
await browser.close();
server.close();
