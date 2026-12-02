// Times ground-chunk bakes and sprite builds in the real page.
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
await new Promise((r) => server.listen(4183, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4183/?fps=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.waitForTimeout(800);
const r = await page.evaluate(() => {
  const g = window.__crumbltown.renderer.ground;
  const out = {};
  for (const L of [1, 1.5, 2, 2.5]) {
    const c = document.createElement('canvas');
    const ts = [];
    for (let k = 0; k < 4; k++) {
      const t = performance.now();
      g._bake(c, 2 + k, 3, L);
      c.getContext('2d').getImageData(0, 0, 1, 1);
      ts.push(+(performance.now() - t).toFixed(1));
    }
    out['L' + L] = ts;
  }
  const sp = window.__crumbltown.renderer.sprites;
  sp.clear();
  const t = performance.now();
  sp.prewarm(window.__crumbltown.world.objects);
  out.spritePrewarmMs = +(performance.now() - t).toFixed(1);
  out.spriteCount = sp.cache.size;
  return out;
});
console.log(JSON.stringify(r));
await browser.close();
server.close();
