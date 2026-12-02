// Per-frame timeline during real play: interval, draw ms, chunk bakes, sprite misses.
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
await new Promise((r) => server.listen(4184, '127.0.0.1', r));
const browser = await chromium.launch({
  args: (process.env.PT_ARGS || '--ignore-gpu-blocklist --enable-gpu-rasterization').split(' '),
});
const [vw, vh, dsf] = (process.env.VIEW || '1440x900x2').split('x').map(Number);
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dsf });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4184/?fps=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.fill('#nickname', 'probe');
await page.click('#btn-play');
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const g = window.__crumbltown;
  const r = g.renderer;
  const log = (window.__log = []);
  let bakes = 0;
  let misses = 0;
  const ob = r.ground._bake.bind(r.ground);
  r.ground._bake = (...a) => {
    bakes++;
    return ob(...a);
  };
  const sg = r.sprites.get.bind(r.sprites);
  r.sprites.get = (o) => {
    if (!r.sprites.cache.has(o.spriteKey)) misses++;
    return sg(o);
  };
  const od = r.draw.bind(r);
  let cur = null;
  r.draw = (...a) => {
    const t = performance.now();
    if (cur) log.push([+(t - cur.start).toFixed(1), cur.drawMs, cur.bakes, cur.misses, cur.sprites]);
    bakes = 0;
    misses = 0;
    const s = performance.now();
    od(...a);
    cur = { start: t, drawMs: +(performance.now() - s).toFixed(1), bakes, misses, sprites: r.stats.sprites };
    bakes = 0;
    misses = 0;
  };
});
let ang = 0;
for (let i = 0; i < 70; i++) {
  ang += 0.12;
  await page.mouse.move(vw / 2 + Math.cos(ang) * vw * 0.3, vh / 2 + Math.sin(ang * 0.7) * vh * 0.3);
  await page.waitForTimeout(100);
}
const log = await page.evaluate(() => window.__log);
const long = log.filter((f) => f[0] > 20);
const sum = (k) => log.reduce((s, f) => s + f[k], 0);
console.log('frames', log.length, 'long(>20ms)', long.length, 'avgDraw', (sum(1) / log.length).toFixed(2), 'bakes', sum(2), 'misses', sum(3));
console.log('long frames [interval, drawMs, bakes, misses, sprites]:');
console.log(JSON.stringify(long.slice(0, 40)));
const withBake = log.filter((f) => f[2] > 0);
console.log('bake frames draw ms:', JSON.stringify(withBake.map((f) => f[1]).slice(0, 30)));
await browser.close();
server.close();
