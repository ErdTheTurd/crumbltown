// Isolate frame costs by switching render layers off on a static title view.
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
await new Promise((r) => server.listen(4182, '127.0.0.1', r));
const browser = await chromium.launch({
  args: (process.env.PT_ARGS || '--ignore-gpu-blocklist --enable-gpu-rasterization').split(' '),
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4182/?fps=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.waitForTimeout(1500);
const fps = () =>
  page.evaluate(
    () =>
      new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        function f(t) {
          n++;
          if (t - t0 < 2500) requestAnimationFrame(f);
          else res(+(n / ((t - t0) / 1000)).toFixed(1));
        }
        requestAnimationFrame(f);
      })
  );
console.log('all layers', await fps());
await page.evaluate(() => {
  const r = window.__crumbltown.renderer;
  r._g = r.ground.draw;
  r.ground.draw = () => {};
});
console.log('no ground', await fps());
await page.evaluate(() => {
  const r = window.__crumbltown.renderer;
  r.ground.draw = r._g;
  r._s = r.sprites.get;
  const blank = document.createElement('canvas');
  blank.width = blank.height = 2;
  r.sprites.get = () => ({ canvas: blank, ax: 0, ay: 0, cw: 1, ch: 1, top: 1 });
});
console.log('no sprites', await fps());
await page.evaluate(() => {
  const r = window.__crumbltown.renderer;
  r.sprites.get = r._s;
  r._h = r._drawHole;
  r._drawHole = () => {};
});
console.log('no holes', await fps());
await page.evaluate(() => {
  const r = window.__crumbltown.renderer;
  r._drawHole = r._h;
  r._d = r.draw;
  r.draw = () => {};
});
console.log('no draw at all', await fps());
await browser.close();
server.close();
