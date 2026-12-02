// Steady-state fps soak: three 3s runs in play (BIG=1 adds a zoomed-out r=120 hole).
// VIEW=390x844x3 for phone. Usage: node scripts/fps-soak.mjs [dist|preview]
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, join, resolve, sep } from 'path';
const root = join(process.cwd(), process.argv[2] || 'dist');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer((req, res) => { let p = req.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = resolve(root, '.' + p);
  if (!f.startsWith(root + sep)) return res.writeHead(403).end(); if (!existsSync(f)) return res.writeHead(404).end(); res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f)); });
await new Promise((r) => server.listen(4191, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const [vw, vh, dsf] = (process.env.VIEW || '1440x900x2').split('x').map(Number);
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dsf });
if (process.env.SEED) {
  const profile = { v: 1, coins: 999, owned: ['skin:classic', 'puff:dust', 'trail:none', 'tag:plain', 'skin:cookie', 'puff:leaves', 'trail:crumbs', 'tag:ticket'], equipped: { skin: 'skin:cookie', puff: 'puff:leaves', trail: 'trail:crumbs', tag: 'tag:ticket' } };
  await ctx.addInitScript((data) => localStorage.setItem('crumbltown.profile.v2', data), JSON.stringify(profile));
}
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4191/?fps=1');
await page.waitForFunction(() => window.__crumbltown && window.__crumbltown.renderer.fps > 0);
await page.fill('#nickname', 'probe');
await page.click('#btn-play');
await page.waitForTimeout(3000);
const fpsRun = () => page.evaluate(() => new Promise((res) => { const R = window.__crumbltown.renderer; let dm = 0, gm = 0; if (!R._g0) { R._g0 = R.ground.draw.bind(R.ground); } R.ground.draw = (...a) => { const t = performance.now(); R._g0(...a); gm += performance.now() - t; }; let n = 0; const t0 = performance.now(); let slow = 0, last = t0; (function f(t) { if (t - last > 20) slow++; last = t; n++; dm += R.frameMs; if (t - t0 < 3000) requestAnimationFrame(f); else res([+(n / ((t - t0) / 1000)).toFixed(1), slow, 'draw', +(dm / n).toFixed(2), 'ground', +(gm / n).toFixed(2), R.ground.chunks.size, R.ground.level, R.stats.sprites]); })(t0); }));
let ang = 0;
const mover = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) { ang += 0.1; await page.mouse.move(vw / 2 + Math.cos(ang) * vw * 0.25, vh / 2 + Math.sin(ang) * vh * 0.25); await page.waitForTimeout(80); } };
for (let k = 0; k < 3; k++) { const [r] = await Promise.all([fpsRun(), mover(3000)]); console.log('play', r); }
if (process.env.BIG) {
  await page.evaluate(() => { const p = window.__crumbltown.world.player; p.radius = p.targetRadius = 120; });
  await mover(3000);
  for (let k = 0; k < 3; k++) { const [r] = await Promise.all([fpsRun(), mover(3000)]); console.log('big', r, await page.evaluate(() => window.__crumbltown.renderer.ground.chunks.size)); }
}
await browser.close(); server.close();
