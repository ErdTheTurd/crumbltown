// Compositor baseline: a near-empty canvas at the same backing size as the game,
// so headless-VM limits can be separated from the game's own frame cost.
import { chromium } from 'playwright';

const browser = await chromium.launch({
  args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding'],
});
for (const [w, h, dsf, bw, bh] of [
  [1440, 900, 2, 2039, 1274],
  [1440, 900, 2, 1873, 1170],
  [1440, 900, 1, 1440, 900],
]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  await page.setContent(`<body style="margin:0"><canvas id=c width=${bw} height=${bh} style="width:${w}px;height:${h}px"></canvas></body>`);
  const r = await page.evaluate(
    () =>
      new Promise((res) => {
        const c = document.getElementById('c');
        const g = c.getContext('2d', { alpha: false });
        let n = 0;
        const t0 = performance.now();
        function f(t) {
          g.fillStyle = n % 2 ? '#93A56E' : '#94A56E';
          g.fillRect(0, 0, c.width, c.height);
          n++;
          if (t - t0 < 3000) requestAnimationFrame(f);
          else res(+(n / ((t - t0) / 1000)).toFixed(1));
        }
        requestAnimationFrame(f);
      })
  );
  console.log(`${w}x${h}@${dsf} canvas ${bw}x${bh}: ${r} fps`);
  await ctx.close();
}
await browser.close();
