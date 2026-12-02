// During live play, switch layers off one at a time and record avg draw ms + frame interval.
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, join, resolve, sep } from 'path';
const root = join(process.cwd(), process.argv[2] || 'dist');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const f = resolve(root, '.' + p);
  if (!f.startsWith(root + sep)) return res.writeHead(403).end();
  if (!existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(4185, '127.0.0.1', r));
const browser = await chromium.launch({
  args: (process.env.PT_ARGS || '--ignore-gpu-blocklist --enable-gpu-rasterization').split(' '),
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4185/?fps=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.fill('#nickname', 'probe');
await page.click('#btn-play');
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const r = window.__crumbltown.renderer;
  const od = r.draw.bind(r);
  let last = performance.now();
  window.__acc = { n: 0, draw: 0, iv: 0 };
  r.draw = (...a) => {
    const t = performance.now();
    od(...a);
    const A = window.__acc;
    A.n++;
    A.draw += performance.now() - t;
    A.iv += t - last;
    last = t;
  };
});
async function phase(name, setup) {
  if (setup) await page.evaluate(setup);
  await page.evaluate(() => (window.__acc = { n: 0, draw: 0, iv: 0 }));
  for (let i = 0; i < 20; i++) {
    await page.mouse.move(720 + Math.cos(i * 0.3) * 300, 450 + Math.sin(i * 0.3) * 200);
    await page.waitForTimeout(100);
  }
  const a = await page.evaluate(() => window.__acc);
  console.log(name.padEnd(26), 'draw', (a.draw / a.n).toFixed(2), 'ms  frame', (a.iv / a.n).toFixed(1), 'ms');
}
await phase('all');
await phase('no holes', () => {
  const r = window.__crumbltown.renderer;
  r._h = r._drawHole;
  r._drawHole = () => {};
});
await phase('no holes/particles/chips', () => {
  const r = window.__crumbltown.renderer;
  r._p = r._drawParticles;
  r._c = r._drawChips;
  r._drawParticles = () => {};
  r._drawChips = () => {};
});
await phase('+ no sprites', () => {
  const r = window.__crumbltown.renderer;
  r._s = r.sprites.get;
  const blank = document.createElement('canvas');
  blank.width = blank.height = 2;
  r.sprites.get = () => ({ canvas: blank, ax: 0, ay: 0, cw: 1, ch: 1, top: 1 });
});
await phase('+ no ground', () => {
  const r = window.__crumbltown.renderer;
  r.ground.draw = () => {};
});
await phase('restore all but ground', () => {
  const r = window.__crumbltown.renderer;
  r._drawHole = r._h;
  r._drawParticles = r._p;
  r._drawChips = r._c;
  r.sprites.get = r._s;
});
await browser.close();
server.close();
