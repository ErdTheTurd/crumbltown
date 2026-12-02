import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, join } from 'path';

const root = join(process.cwd(), 'preview');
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
  const file = join(root, p);
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end('missing');
    return;
  }
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

await new Promise((r) => server.listen(4178, r));

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
await page.goto('http://127.0.0.1:4178/?fps=1');
await page.waitForFunction(() => window.__crumbltown);
await page.fill('#nickname', 'DPR');
await page.click('#btn-play');
await page.waitForTimeout(500);

const result = await page.evaluate(() => {
  const g = window.__crumbltown;
  const canvas = g.canvas;
  const cam = g.renderer.camera;
  const hole = g.world.player;
  let target = null;
  for (const o of g.world.objects) {
    if (o.alive && o.kind === 'cone') {
      o.x = hole.x + 180;
      o.y = hole.y;
      target = o;
      break;
    }
  }
  const scr = cam.worldToScreen(target.x, target.y);
  const rect = canvas.getBoundingClientRect();
  g.input._onMove({
    clientX: rect.left + scr.x,
    clientY: rect.top + scr.y,
  });
  g.input.applyToHole(hole, cam);
  const aim = cam.screenToWorld(g.input.pointerX, g.input.pointerY);
  const err = Math.hypot(aim.x - target.x, aim.y - target.y);

  g.input.mode = 'touch';
  g.input.touchActive = true;
  g.input.stickOX = 200;
  g.input.stickOY = 400;
  g.input.stickX = 270;
  g.input.stickY = 400;
  g.input.applyToHole(hole, cam);
  const mag = Math.hypot(hole.inputX, hole.inputY);

  // Art sanity: atlas frames + shop signs
  const shops = g.world.objects.filter((o) => o.alive && o.kind === 'shop').slice(0, 3);
  return {
    dpr: g.renderer.dpr,
    aimErr: err,
    stickMag: mag,
    atlasFrames: Object.keys(g.renderer.atlas.frames).length,
    shopSigns: shops.map((s) => ({ sign: s.sign, short: s.signShort })),
    blockStyles: [...new Set(g.world.blocks.map((b) => b.style))],
  };
});

console.log(JSON.stringify(result, null, 2));
const pass = result.aimErr < 8 && result.stickMag > 0.85 && result.atlasFrames > 40;
console.log(pass ? 'PASS' : 'FAIL');

// Screenshots for art review
await page.setViewportSize({ width: 1440, height: 900 });
await page.screenshot({ path: '/opt/cursor/artifacts/v11-art-title.png', fullPage: true });
await page.click('#btn-play').catch(() => {});
await page.waitForTimeout(200);
// already playing
await page.evaluate(() => {
  const g = window.__crumbltown;
  // nudge camera into a dense block
  const b = g.world.blocks.find((x) => x.style === 'market') || g.world.blocks[10];
  g.world.player.x = b.x + b.w / 2;
  g.world.player.y = b.y + b.h / 2;
  g.renderer.camera.x = g.world.player.x;
  g.renderer.camera.y = g.world.player.y;
});
await page.waitForTimeout(300);
await page.screenshot({ path: '/opt/cursor/artifacts/v11-art-mid-1440.png' });

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(200);
await page.screenshot({ path: '/opt/cursor/artifacts/v11-art-mid-390.png' });

await browser.close();
server.close();
process.exit(pass ? 0 : 1);
