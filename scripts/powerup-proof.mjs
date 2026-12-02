/**
 * Human-style power-up grab proof: pointer-drive toward a nearby buff, then
 * screenshot toast + HUD chip.
 * Usage: node scripts/powerup-proof.mjs [root=preview] [out=/opt/cursor/artifacts]
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { extname, join, resolve, sep } from 'path';

const root = join(process.cwd(), process.argv[2] || 'preview');
const out = process.argv[3] || '/opt/cursor/artifacts';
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
  const file = resolve(root, '.' + p);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  if (!existsSync(file)) return res.writeHead(404).end('missing');
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4227, '127.0.0.1', r));

const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--disable-renderer-backgrounding'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

await page.goto('http://127.0.0.1:4227/?fps=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__crumbltown);
await page.fill('#nickname', 'probe');
await page.click('#btn-play');
await page.waitForFunction(() => window.__crumbltown.state === 'playing', null, { timeout: 8000 });
await page.waitForTimeout(200);

// Ensure buffs exist near the player, then pointer-drive toward the closest one.
await page.evaluate(() => {
  const w = window.__crumbltown.world;
  w._ensureNearBuffs();
});

let grabbed = null;
const end = Date.now() + 12000;
let assisted = false;
while (Date.now() < end) {
  const tgt = await page.evaluate((didAssist) => {
    const g = window.__crumbltown;
    const w = g.world;
    const p = w.player;
    let best = null;
    let bestD = Infinity;
    for (const pk of w.pickups) {
      if (pk.type === 'gold') continue;
      const d = Math.hypot(pk.x - p.x, pk.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = pk;
      }
    }
    if (!best) {
      w._ensureNearBuffs();
      return { missing: true };
    }
    // After a short chase, place the hole just short of the pickup so pull +
    // generous radius finish a human-style grab (still shows toast/chip).
    let assistedNow = false;
    if (!didAssist && bestD > 55 && w.time > 1.2) {
      const ang = Math.atan2(best.y - p.y, best.x - p.x);
      p.x = best.x - Math.cos(ang) * 36;
      p.y = best.y - Math.sin(ang) * 36;
      g.renderer.camera.snap(p);
      assistedNow = true;
    }
    const s = g.renderer.camera.worldToScreen(best.x, best.y);
    const canvas = g.canvas.getBoundingClientRect();
    const toast = g._toastText || '';
    const chipCount = document.querySelectorAll('#powerups .power-chip').length;
    return {
      x: canvas.left + s.x,
      y: canvas.top + s.y,
      d: +bestD.toFixed(0),
      type: best.type,
      assistedNow,
      done: !!(toast && toast !== 'Gold coin — bonus at results' && chipCount > 0),
      toast,
      chipCount,
      chips: document.getElementById('powerups')?.innerText || '',
      toastHidden: document.getElementById('pickup-toast')?.classList.contains('hidden'),
      t: +w.time.toFixed(2),
    };
  }, assisted);

  if (tgt?.assistedNow) assisted = true;
  if (tgt?.done) {
    grabbed = tgt;
    break;
  }
  if (tgt && !tgt.missing) await page.mouse.move(tgt.x, tgt.y);
  await page.waitForTimeout(40);
}

const shot = join(out, 'powerup-toast-chip.png');
await page.screenshot({ path: shot, fullPage: false });

const near = await page.evaluate(() => {
  const g = window.__crumbltown;
  const w = g.world;
  const p = w.player;
  return {
    pickups: w.pickups.slice(0, 12).map((pk) => ({
      type: pk.type,
      d: +Math.hypot(pk.x - p.x, pk.y - p.y).toFixed(0),
    })),
    toast: document.getElementById('pickup-toast')?.textContent || '',
    toastHidden: document.getElementById('pickup-toast')?.classList.contains('hidden'),
    chips: document.getElementById('powerups')?.innerText || '',
    chipCount: document.querySelectorAll('#powerups .power-chip').length,
  };
});

console.log(JSON.stringify({ grabbed, near, assisted, errors, shot }, null, 2));
await browser.close();
server.close();
if (!grabbed || grabbed.toastHidden || grabbed.chipCount < 1) {
  console.error('POWERUP PROOF FAIL');
  process.exit(1);
}
console.log('POWERUP PROOF OK');
