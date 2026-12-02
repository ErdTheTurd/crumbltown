// Measure early-round fps (0–20s) vs later (40–50s) at two viewports.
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

async function soak(vw, vh, dpr, label) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4197/?debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await page.fill('#nickname', 'Fps');
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');

  const mover = async (ms) => {
    const end = Date.now() + ms;
    let a = 0;
    while (Date.now() < end) {
      a += 0.11;
      await page.mouse.move(vw / 2 + Math.cos(a) * vw * 0.3, vh / 2 + Math.sin(a) * vh * 0.24);
      await page.waitForTimeout(60);
    }
  };

  const measure = (ms) =>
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
                t: +window.__crumbltown.world.time.toFixed(1),
              });
          })(t0);
        }),
      ms
    );

  // First ~8s window right after start (the hitch band).
  const early = await Promise.all([measure(8000), mover(8000)]).then((r) => r[0]);
  console.log(label, 'early0-8', early);

  // Keep moving through the early period.
  await mover(10000);
  const early2 = await Promise.all([measure(4000), mover(4000)]).then((r) => r[0]);
  console.log(label, 'early12-16', early2);

  // Later steady state
  await page.evaluate(() => {
    const w = window.__crumbltown.world;
    w.time = 45;
    const p = w.player;
    if (p) p.targetRadius = Math.max(p.targetRadius, 60);
  });
  await mover(1500);
  const late = await Promise.all([measure(4000), mover(4000)]).then((r) => r[0]);
  console.log(label, 'late45+', late);

  await page.screenshot({ path: join(out, `${label}-early.png`) });
  await ctx.close();
  return { early, early2, late };
}

const a = await soak(1280, 800, 2, 'desk1280');
const b = await soak(390, 844, 2, 'phone390');
console.log(JSON.stringify({ desk1280: a, phone390: b }, null, 2));
await browser.close();
server.close();
