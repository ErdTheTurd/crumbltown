// End-to-end check for coins, shop, equip and persistence.
// Needs playwright (`npm i --no-save playwright`). Serves a built folder (default: preview).
// Usage: node scripts/shop-test.mjs [dir=preview] [outDir=/opt/cursor/artifacts]
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { extname, join } from 'path';

const args = process.argv.slice(2);
const root = join(process.cwd(), args[0] || 'preview');
const out = args[1] || '/opt/cursor/artifacts';
mkdirSync(out, { recursive: true });
const PROFILE_KEY = 'crumbltown.profile.v2';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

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
await new Promise((r) => server.listen(4182, r));
const URL = 'http://127.0.0.1:4182/';

const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function profile(page) {
  return page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return raw ? JSON.parse(raw) : null;
  }, PROFILE_KEY);
}

async function coinsText(page, sel) {
  return (await page.textContent(sel)).replace(/[^\d]/g, '');
}

async function shopDetail(page) {
  return {
    name: await page.textContent('#shop-name'),
    action: await page.textContent('#shop-action'),
    disabled: await page.$eval('#shop-action', (b) => b.disabled),
  };
}

async function tab(page, id) {
  await page.click(`#shop-tabs [data-tab="${id}"]`);
}

/** Random-walk steering with the pointer (desktop) or a touch drag (mobile). */
async function steer(page, ms, touch) {
  const vp = page.viewportSize();
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  let x = vp.width / 2;
  let y = vp.height / 2;
  let tx = x;
  let ty = y;
  const end = Date.now() + ms;
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  let next = 0;
  while (Date.now() < end) {
    if (Date.now() > next) {
      tx = vp.width * (0.15 + Math.random() * 0.7);
      ty = vp.height * (0.2 + Math.random() * 0.6);
      next = Date.now() + 700;
    }
    x += (tx - x) * 0.25;
    y += (ty - y) * 0.25;
    if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    else await page.mouse.move(x, y);
    await sleep(40);
  }
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function playRound(page, secs, touch) {
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  await page.evaluate((s) => {
    window.__crumbltown.world.timeLeft = s;
  }, secs);
  await steer(page, secs * 1000 + 300, touch);
  await page.waitForSelector('#results-screen:not(.hidden)', { timeout: 15000 });
}

async function runProfile(name, viewport, touch) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const shot = (f) => page.screenshot({ path: join(out, `${name}-${f}.png`) });

  console.log(`\n== ${name} ${viewport.width}x${viewport.height} ${touch ? 'touch' : 'mouse'} ==`);
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown && document.fonts.status === 'loaded');
  await sleep(600);

  const wallet0 = await page.textContent('#title-wallet');
  check(`${name}: title shows wallet`, /0 coins/.test(wallet0), wallet0);
  await shot('1-title');

  // Shop from title: Upgrades is the first tab; check unaffordable upgrade + mobile overflow.
  if (touch) await page.tap('#btn-shop');
  else await page.click('#btn-shop');
  await page.waitForSelector('#shop-screen:not(.hidden)');
  await sleep(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${name}: shop has no horizontal overflow`, overflow <= 1, `overflow=${overflow}px`);

  await page.click('#shop-grid [data-id="upg:size"]');
  const upgLocked = await shopDetail(page);
  check(`${name}: unaffordable upgrade is locked`, upgLocked.disabled && /Need 120 more/.test(upgLocked.action), upgLocked.action);

  await tab(page, 'skin');
  await page.click('#shop-grid [data-id="skin:cookie"]');
  const cheap = await shopDetail(page);
  check(`${name}: unaffordable item is locked`, cheap.disabled && /Need 150 more/.test(cheap.action), cheap.action);
  await shot('2-shop-locked');
  await page.click('#btn-shop-back');
  await page.waitForSelector('#title-screen:not(.hidden)');

  // Earn coins from real rounds until planned purchases (upgrade + boost + two cosmetics) are affordable.
  const target = 470;
  let rounds = 0;
  let coins = 0;
  let totalEarned = 0;
  while (coins < target && rounds < 14) {
    rounds++;
    const before = (await profile(page))?.coins ?? 0;
    await playRound(page, 40, touch);
    if (rounds === 1) {
      await sleep(1500);
      await shot('3-results-countup');
    }
    await page.waitForSelector('#coin-panel.done', { timeout: 10000 });
    const shownTotal = Number(await coinsText(page, '#coin-total'));
    const after = (await profile(page))?.coins ?? 0;
    check(
      `${name}: round ${rounds} earned coins`,
      after - before === shownTotal && shownTotal >= 0,
      `shown +${shownTotal}, saved ${before} -> ${after}`,
    );
    totalEarned += shownTotal;
    coins = after;
    if (rounds === 1) {
      const lines = await page.$$eval('#coin-lines li', (els) => els.map((e) => e.textContent));
      const hasDaily = lines.some((l) => /Daily first win/.test(l));
      const hasGold = lines.some((l) => /Golden props/.test(l));
      const expected = 3 + (hasDaily ? 1 : 0) + (hasGold ? 1 : 0);
      check(`${name}: results breakdown has ${expected} lines`, lines.length === expected, lines.join(' | '));
      await shot('4-results-final');
    }
    if (coins < target) {
      await page.click('#btn-menu');
      await page.waitForSelector('#title-screen:not(.hidden)');
    }
  }
  check(`${name}: earned enough for upgrades, boost, and cosmetics`, coins >= target, `coins ${coins} after ${rounds} round(s)`);

  // Buy upgrade, boost, and cosmetics from results → shop.
  await page.click('#btn-results-shop');
  await page.waitForSelector('#shop-screen:not(.hidden)');

  // 1) Buy upgrade (Starting Size Lv 1 = 120c)
  await tab(page, 'upgrade');
  await page.click('#shop-grid [data-id="upg:size"]');
  const metaBefore = await page.textContent('#shop-meta');
  await page.click('#shop-action');
  const afterUpg = await profile(page);
  const metaAfter = await page.textContent('#shop-meta');
  check(
    `${name}: buy Starting Size Lv 1`,
    afterUpg.upgrades['upg:size'] === 1 && /→/.test(metaBefore) && metaAfter !== metaBefore,
    `${metaBefore} | after: ${metaAfter}`,
  );
  await shot('5a-shop-upgrades');

  // 2) Buy & arm Head Start boost (60c)
  await tab(page, 'boost');
  await page.click('#shop-grid [data-id="boost:headstart"]');
  await page.click('#shop-action');
  const afterBoost = await profile(page);
  check(
    `${name}: buy & auto-arm Head Start boost`,
    afterBoost.boosts['boost:headstart'] === 1 && afterBoost.armedBoosts.includes('boost:headstart'),
    `stock=${afterBoost.boosts['boost:headstart']}, armed=${JSON.stringify(afterBoost.armedBoosts)}`,
  );
  await shot('5b-shop-boosts');

  // 3) Buy & equip Cookie skin (150c)
  await tab(page, 'skin');
  await page.click('#shop-grid [data-id="skin:cookie"]');
  const coinsBefore = (await profile(page)).coins;
  await page.click('#shop-action');
  const afterBuy = await profile(page);
  check(
    `${name}: buy cookie skin`,
    afterBuy.coins === coinsBefore - 150 && afterBuy.owned.includes('skin:cookie'),
    `coins ${coinsBefore} -> ${afterBuy.coins}`,
  );
  check(`${name}: action switches to Equip`, (await shopDetail(page)).action === 'Equip');
  await page.click('#shop-action');
  check(`${name}: equip cookie skin`, (await profile(page)).equipped.skin === 'skin:cookie');
  await shot('5-shop-cookie-equipped');

  await tab(page, 'tag');
  await page.click('#shop-grid [data-id="tag:ticket"]');
  await page.click('#shop-action');
  await page.click('#shop-action');
  const afterTag = await profile(page);
  check(
    `${name}: buy and equip ticket tag`,
    afterTag.owned.includes('tag:ticket') && afterTag.equipped.tag === 'tag:ticket',
    `coins ${afterTag.coins}`,
  );
  await shot('6-shop-ticket');

  // Play with the look + upgrade + armed boost and confirm they take effect and boost consumes 1 stock.
  await page.click('#btn-shop-back');
  await page.waitForSelector('#results-screen:not(.hidden)');
  await page.click('#btn-menu');
  await page.waitForSelector('#title-screen:not(.hidden)');
  const titleBoostArmed = await page.$eval('#title-boosts [data-boost="boost:headstart"]', (el) => el.classList.contains('armed'));
  check(`${name}: title boost bar shows armed Head Start`, titleBoostArmed);
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  const roundState = await page.evaluate(() => ({
    cosmetics: window.__crumbltown.world.player.cosmetics,
    startRadius: window.__crumbltown.world.player.radius,
    mods: window.__crumbltown.world.player.mods,
    headstartStock: window.__crumbltown.profile.boostCount('boost:headstart'),
  }));
  check(`${name}: round uses equipped look`, roundState.cosmetics.skin === 'skin:cookie' && roundState.cosmetics.tag === 'tag:ticket', JSON.stringify(roundState.cosmetics));
  check(
    `${name}: round applies upgrade + consumes Head Start boost`,
    roundState.startRadius >= 27.5 && roundState.headstartStock === 0,
    `startR=${roundState.startRadius.toFixed(1)}, remainingStock=${roundState.headstartStock}`,
  );
  await sleep(2500);
  await steer(page, 2500, touch);
  await shot('7-ingame-cookie-ticket');
  await page.evaluate(() => {
    window.__crumbltown.world.timeLeft = 0.5;
  });
  await page.waitForSelector('#results-screen:not(.hidden)', { timeout: 10000 });
  await page.waitForSelector('#coin-panel.done', { timeout: 10000 });
  await page.click('#btn-menu');
  await page.waitForSelector('#title-screen:not(.hidden)');

  // Reload: everything persisted.
  const saved = await profile(page);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown);
  await sleep(400);
  const reloaded = await profile(page);
  const walletNow = await page.textContent('#title-wallet');
  check(
    `${name}: reload keeps coins, owned and equipped`,
    reloaded.coins === saved.coins &&
      reloaded.owned.includes('skin:cookie') &&
      reloaded.owned.includes('tag:ticket') &&
      reloaded.equipped.skin === 'skin:cookie' &&
      reloaded.equipped.tag === 'tag:ticket',
    `${walletNow}`,
  );
  check(`${name}: title wallet matches saved coins`, walletNow.includes(String(saved.coins)), walletNow);
  if (touch) await page.tap('#btn-shop');
  else await page.click('#btn-shop');
  await tab(page, 'skin');
  await page.click('#shop-grid [data-id="skin:cookie"]');
  check(`${name}: shop shows cookie equipped after reload`, (await shopDetail(page)).action === 'Equipped');
  await page.click('#btn-shop-back');

  // Corrupt save: boot must still work and recover to a clean profile.
  // Stale v1 save: cookie equipped but not owned, and low coins — must not stay Equipped.
  await page.evaluate((k) => {
    localStorage.setItem(
      'crumbltown.profile.v1',
      JSON.stringify({
        v: 1,
        coins: 14,
        owned: ['skin:classic', 'puff:dust', 'trail:none', 'tag:plain'],
        equipped: { skin: 'skin:cookie', puff: 'puff:dust', trail: 'trail:none', tag: 'tag:plain' },
      })
    );
    localStorage.removeItem(k);
  }, PROFILE_KEY);
  await page.reload();
  await page.waitForFunction(() => window.__crumbltown);
  if (touch) await page.tap('#btn-shop');
  else await page.click('#btn-shop');
  await page.waitForSelector('#shop-screen:not(.hidden)');
  const stale = await page.evaluate(() => {
    const p = window.__crumbltown.profile;
    return { coins: p.coins, skin: p.equippedId('skin'), ownsCookie: p.owns('skin:cookie') };
  });
  check(`${name}: migrates stale equipped cookie`, stale.skin === 'skin:classic' && !stale.ownsCookie && stale.coins === 14, JSON.stringify(stale));
  await tab(page, 'skin');
  await page.click('#shop-grid [data-id="skin:cookie"]');
  check(`${name}: stale cookie is not Equipped in UI`, (await shopDetail(page)).action !== 'Equipped');
  await page.click('#btn-shop-back');

  await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"coins":"lots",oops'), PROFILE_KEY);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__crumbltown);
  await sleep(400);
  const wallet2 = await page.textContent('#title-wallet');
  const backup = await page.evaluate((k) => localStorage.getItem(k + '.corrupt'), PROFILE_KEY);
  check(`${name}: corrupt save recovers to defaults`, /^0 coins/.test(wallet2) && backup !== null, wallet2);
  await page.click('#btn-play');
  await page.waitForSelector('#hud:not(.hidden)');
  check(`${name}: game still starts after corrupt save`, true);
  await page.evaluate(() => {
    window.__crumbltown.world.timeLeft = 0.5;
  });
  await page.waitForSelector('#coin-panel.done', { timeout: 10000 });
  check(`${name}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));

  await context.close();
}

try {
  await runProfile('desktop', { width: 1440, height: 900 }, false);
  await runProfile('mobile', { width: 390, height: 844 }, true);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
