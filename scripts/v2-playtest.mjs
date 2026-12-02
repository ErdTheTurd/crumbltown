import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, unlinkSync, readdirSync } from 'fs';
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

await new Promise((r) => server.listen(4179, r));

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  recordVideo: { dir: '/tmp/crumbl-v2-vid', size: { width: 1440, height: 900 } },
});
const page = await context.newPage();
await page.goto('http://127.0.0.1:4179/?fps=1');
await page.waitForFunction(() => window.__crumbltown);
await page.screenshot({ path: '/opt/cursor/artifacts/v2-title-1440.png' });

await page.fill('#nickname', 'ERDv2');
await page.click('#btn-play');
await page.waitForTimeout(400);

const steer = await page.evaluate(async () => {
  const g = window.__crumbltown;
  const cam = g.renderer.camera;
  const hole = g.world.player;
  const start = { x: hole.x, y: hole.y };
  // Aim 220 world units to the right of the hole
  const target = { x: hole.x + 220, y: hole.y };
  const scr = cam.worldToScreen(target.x, target.y);
  const rect = g.canvas.getBoundingClientRect();
  g.input._onMove({
    clientX: rect.left + scr.x,
    clientY: rect.top + scr.y,
  });
  // Simulate ~0.45s of follow
  for (let i = 0; i < 27; i++) {
    g.input.applyToHole(hole, cam);
    hole.updateMotion(1 / 60);
  }
  const moved = Math.hypot(hole.x - start.x, hole.y - start.y);
  const toward = hole.x - start.x;
  const aim = cam.screenToWorld(g.input.pointerX, g.input.pointerY);
  const aimErr = Math.hypot(aim.x - target.x, aim.y - target.y);
  return {
    dpr: g.renderer.dpr,
    aimErr,
    moved,
    toward,
    tilt: cam.tilt,
    objCount: g.world.objects.filter((o) => o.alive).length,
    fps: g.renderer.fps,
  };
});

console.log('STEER', JSON.stringify(steer, null, 2));

const swallow = await page.evaluate(async () => {
  const g = window.__crumbltown;
  const hole = g.world.player;
  // Place a cone on the rim and force a fall
  let cone = null;
  for (const o of g.world.objects) {
    if (o.alive && o.kind === 'cone') {
      cone = o;
      break;
    }
  }
  if (!cone) return { ok: false, reason: 'no cone' };
  cone.x = hole.x + hole.radius * 0.55;
  cone.y = hole.y;
  cone.state = 'idle';
  cone.beginFall(hole, () => 0.5);
  const depths = [];
  const scales = [];
  const angles = [];
  for (let i = 0; i < 120; i++) {
    g.world._updateFalling(1 / 60);
    if (cone.state === 'falling' || cone.state === 'gone') {
      depths.push(+cone.fallDepth.toFixed(3));
      scales.push(+cone.fallScale.toFixed(3));
      angles.push(+cone.angle.toFixed(3));
    }
    if (cone.state === 'gone') break;
  }
  const tipFrames = depths.filter((d) => d < 0.5).length;
  return {
    ok: true,
    finalState: cone.state,
    depths: depths.slice(0, 8).concat(depths.slice(-3)),
    scaleDrop: scales[0] - (scales[scales.length - 1] || 0),
    angleChanged: Math.abs((angles[angles.length - 1] || 0) - (angles[0] || 0)) > 0.2,
    maxDepth: Math.max(...depths, 0),
    tipFrames,
    totalFrames: depths.length,
  };
});

console.log('SWALLOW', JSON.stringify(swallow, null, 2));

// Visual play: tip objects at the rim, then let them sink — keep 1440 for video
await page.evaluate(() => {
  const g = window.__crumbltown;
  const hole = g.world.player;
  const cam = g.renderer.camera;
  // Park camera on a dense market block
  const b = g.world.blocks.find((x) => x.style === 'market') || g.world.blocks[12];
  hole.x = b.x + b.w * 0.45;
  hole.y = b.y + b.h * 0.55;
  cam.x = hole.x;
  cam.y = hole.y;
  let n = 0;
  for (const o of g.world.objects) {
    if (!o.alive || o.state === 'falling') continue;
    if (o.radius > hole.radius * 0.85) continue;
    if (n >= 10) break;
    const a = (n / 10) * Math.PI * 2;
    o.x = hole.x + Math.cos(a) * (hole.radius * 0.92);
    o.y = hole.y + Math.sin(a) * (hole.radius * 0.92);
    o.beginFall(hole, () => Math.random());
    n++;
  }
});

// Wait until tip phase is mid-lean, then screenshot
await page.waitForFunction(() => {
  const g = window.__crumbltown;
  return g.world.objects.some(
    (o) => o.alive && o.state === 'falling' && o.fallDepth > 0.22 && o.fallDepth < 0.45
  );
}, { timeout: 4000 }).catch(() => {});
const tipStats = await page.evaluate(() => {
  const g = window.__crumbltown;
  return g.world.objects
    .filter((o) => o.alive && o.state === 'falling')
    .slice(0, 6)
    .map((o) => ({ kind: o.kind, depth: +o.fallDepth.toFixed(3), scale: +o.fallScale.toFixed(3) }));
});
console.log('TIP_FRAME', JSON.stringify(tipStats));
await page.screenshot({ path: '/opt/cursor/artifacts/v2-swallow-frame.png' });

for (let t = 0; t < 55; t++) {
  await page.mouse.move(720 + Math.sin(t / 8) * 100, 450 + Math.cos(t / 10) * 50);
  await page.waitForTimeout(35);
}

await page.screenshot({ path: '/opt/cursor/artifacts/v2-mid-1440.png' });

// Mobile screenshots in a separate page (don't smash the video viewport)
const mobile = await context.newPage();
await mobile.goto('http://127.0.0.1:4179/?fps=1');
await mobile.setViewportSize({ width: 390, height: 844 });
await mobile.waitForFunction(() => window.__crumbltown);
await mobile.evaluate(() => {
  const g = window.__crumbltown;
  g.renderer.resize();
});
await mobile.fill('#nickname', 'ERDv2');
await mobile.click('#btn-play');
await mobile.waitForTimeout(500);
await mobile.evaluate(() => {
  const g = window.__crumbltown;
  const b = g.world.blocks.find((x) => x.style === 'mews') || g.world.blocks[5];
  g.world.player.x = b.x + b.w / 2;
  g.world.player.y = b.y + b.h / 2;
  g.renderer.camera.x = g.world.player.x;
  g.renderer.camera.y = g.world.player.y;
});
await mobile.waitForTimeout(250);
await mobile.screenshot({ path: '/opt/cursor/artifacts/v2-mid-390.png' });

// Touch-style drag on mobile page
const touch = await mobile.evaluate(() => {
  const g = window.__crumbltown;
  const hole = g.world.player;
  const start = { x: hole.x, y: hole.y };
  g.input.mode = 'touch';
  g.input.touchActive = true;
  const cam = g.renderer.camera;
  const target = { x: hole.x - 160, y: hole.y + 40 };
  const scr = cam.worldToScreen(target.x, target.y);
  g.input.pointerX = scr.x;
  g.input.pointerY = scr.y;
  g.input.stickX = scr.x;
  g.input.stickY = scr.y;
  for (let i = 0; i < 30; i++) {
    g.input.applyToHole(hole, cam);
    hole.updateMotion(1 / 60);
  }
  return {
    moved: Math.hypot(hole.x - start.x, hole.y - start.y),
    towardX: hole.x - start.x,
  };
});
console.log('TOUCH', JSON.stringify(touch, null, 2));

await mobile.screenshot({ path: '/opt/cursor/artifacts/v2-touch-390.png' });
await mobile.close();

const pass =
  steer.aimErr < 10 &&
  steer.moved > 40 &&
  steer.toward > 30 &&
  steer.tilt < 0.8 &&
  steer.objCount > 450 &&
  swallow.ok &&
  swallow.maxDepth > 0.9 &&
  swallow.tipFrames >= 12 &&
  swallow.angleChanged &&
  touch.moved > 30;

console.log(pass ? 'PASS' : 'FAIL');

await context.close();
await browser.close();
server.close();

// Move video artifact
try {
  const dir = '/tmp/crumbl-v2-vid';
  const vids = readdirSync(dir).filter((f) => f.endsWith('.webm'));
  if (vids[0]) {
    const src = join(dir, vids[0]);
    const dest = '/opt/cursor/artifacts/v2-swallow-steer.webm';
    readFileSync(src); // ensure exists
    const { copyFileSync } = await import('fs');
    copyFileSync(src, dest);
    console.log('VIDEO', dest);
  }
} catch (e) {
  console.log('video copy skip', e.message);
}

process.exit(pass ? 0 : 1);
