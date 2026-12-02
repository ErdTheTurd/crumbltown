/**
 * Capture downtown skyline + late-round zoomed-out screenshots.
 * Usage: node scripts/skyline-shots.mjs [root] [outDir]
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = resolve(process.cwd(), process.argv[2] || '.');
const out = process.argv[3] || '/opt/cursor/artifacts/skyline';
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
  const candidates = [resolve(root, '.' + p), resolve(root, 'public' + p), resolve(root, 'preview' + p)];
  const f = candidates.find((c) => c.startsWith(root + sep) && existsSync(c));
  if (!f) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(4207, '127.0.0.1', r));
const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
});

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4207/?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
await page.fill('#nickname', 'Sky');
await page.click('#btn-play');
await page.waitForSelector('#hud:not(.hidden)');
// Wait through 3-2-1 countdown.
await page.waitForTimeout(4500);

const info = await page.evaluate(() => {
  const g = window.__crumbltown;
  const w = g.world;
  const p = w.player;
  // Find a downtown block with skyscrapers.
  let target = null;
  for (const b of w.blocks) {
    if (b.type !== 'downtown') continue;
    target = b;
    break;
  }
  if (!target) {
    for (const o of w.objects) {
      if (o.kind === 'skyscraper' && o.alive) {
        target = { x0: o.x - 40, x1: o.x + 40, y0: o.y - 40, y1: o.y + 40 };
        break;
      }
    }
  }
  const cx = (target.x0 + target.x1) / 2;
  const cy = (target.y0 + target.y1) / 2;
  p.x = cx;
  p.y = cy;
  p.targetX = cx;
  p.targetY = cy;
  p.vx = 0;
  p.vy = 0;
  p.radius = 36;
  p.targetRadius = 36;
  g.renderer.camera.snap(p);
  const sky = w.objects.filter((o) => o.kind === 'skyscraper' && o.alive).length;
  const flats = w.objects.filter((o) => o.kind === 'flats' && o.alive).length;
  return { sky, flats, types: [...new Set(w.blocks.map((b) => b.type))].sort(), zoom: g.renderer.camera.zoom };
});
console.log('downtown info', info);
await page.waitForTimeout(200);
await page.screenshot({ path: join(out, 'downtown-skyline.png') });

await page.evaluate(() => {
  const g = window.__crumbltown;
  const p = g.world.player;
  p.radius = 72;
  p.targetRadius = 72;
  g.renderer.camera.snap(p);
});
await page.waitForTimeout(250);
const zoomInfo = await page.evaluate(() => {
  const g = window.__crumbltown;
  return {
    zoom: +g.renderer.camera.zoom.toFixed(3),
    viewW: +(g.renderer.camera.viewW / g.renderer.camera.zoom).toFixed(0),
    r: g.world.player.radius,
  };
});
console.log('zoomed-out', zoomInfo);
await page.screenshot({ path: join(out, 'zoomed-out.png') });

// Before-ish: force a tighter zoom for comparison plate (simulate old wide fear).
await page.evaluate(() => {
  const g = window.__crumbltown;
  const p = g.world.player;
  p.radius = 28;
  p.targetRadius = 28;
  g.renderer.camera.snap(p);
});
await page.waitForTimeout(200);
await page.screenshot({ path: join(out, 'zoom-near.png') });

await browser.close();
server.close();
console.log('wrote', out);
