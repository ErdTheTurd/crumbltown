/**
 * Automated steering check: after pointing the mouse, the hole must move toward it.
 * Usage: node scripts/steer-check.mjs [preview|dist]
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = join(process.cwd(), process.argv[2] || 'preview');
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
await new Promise((r) => server.listen(4193, '127.0.0.1', r));

const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist'] });
const vw = 1280;
const vh = 800;
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto('http://127.0.0.1:4193/?debug=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.fill('#nickname', 'steer');
await page.click('#btn-play');
await page.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 8000 });
await page.waitForTimeout(200);

const before = await page.evaluate(() => {
  const p = window.__crumbltown.world.player;
  return { x: p.x, y: p.y };
});
const cam = await page.evaluate(() => {
  const c = window.__crumbltown.renderer.camera;
  return { x: c.x, y: c.y, vz: c.vz, viewW: c.viewW, viewH: c.viewH, T: 0.6 };
});
// Aim well to the right of the hole on screen.
const sx = vw * 0.78;
const sy = vh * 0.5;
await page.mouse.move(sx, sy);
await page.waitForTimeout(700);
const after = await page.evaluate(() => {
  const p = window.__crumbltown.world.player;
  return { x: p.x, y: p.y, hasTarget: p.hasTarget };
});

const dx = after.x - before.x;
const dy = after.y - before.y;
const moved = Math.hypot(dx, dy);
// World point under the cursor should be to the right of the hole.
const worldX = cam.x + (sx - cam.viewW / 2) / cam.vz;
const towardRight = worldX > before.x;
// Require motion aligned with the cursor, not just a matching horizontal sign
// (a mostly-vertical dodge can still make dx slightly positive).
const aligned = towardRight
  ? dx > 8 && Math.abs(dx) >= Math.abs(dy) * 0.55
  : dx < -8 && Math.abs(dx) >= Math.abs(dy) * 0.55;
const ok = moved > 18 && after.hasTarget && aligned;

console.log({ before, after, moved: +moved.toFixed(1), dx: +dx.toFixed(1), dy: +dy.toFixed(1), towardRight, aligned, ok, errs });
await browser.close();
server.close();
if (!ok) {
  console.error('STEER FAIL');
  process.exit(1);
}
console.log('STEER OK');
