const LINE_GAP_MS = 260;
const LINE_FIRST_MS = 160;
const COUNT_MS = 1100;
const TICK_MIN_MS = 55;

const ease = (t) => 1 - Math.pow(1 - t, 3);

/** Results-screen breakdown: lines drop in, then the total counts up once and freezes. */
export class CoinReport {
  constructor(root, sfx) {
    this.root = root;
    this.sfx = sfx;
    this.lines = root.querySelector('#coin-lines');
    this.total = root.querySelector('#coin-total');
    this.wallet = root.querySelector('#coin-wallet');
    this.timers = [];
    this.raf = 0;
    this._locked = false;
  }

  show(reward, walletBefore, walletAfter) {
    this.cancel();
    this._locked = false;
    this.root.classList.remove('done');
    this.lines.innerHTML = reward.lines
      .map((line) => `<li><span>${line.label}<em>${line.detail}</em></span><span class="coin-line-v">+${line.value}</span></li>`)
      .join('');
    this.total.textContent = '+0';
    this.wallet.textContent = `Wallet ${walletBefore.toLocaleString('en-US')}`;

    const items = this.lines.children;
    for (let i = 0; i < items.length; i++) {
      this.timers.push(setTimeout(() => items[i].classList.add('show'), LINE_FIRST_MS + i * LINE_GAP_MS));
    }
    const start = LINE_FIRST_MS + reward.lines.length * LINE_GAP_MS + 120;
    this.timers.push(setTimeout(() => this._count(reward.total, walletBefore, walletAfter), start));
  }

  _count(total, from, to) {
    if (this._locked) return;
    const t0 = performance.now();
    let lastTick = -Infinity;
    let lastValue = -1;
    const finish = () => {
      this._locked = true;
      this.total.textContent = `+${total}`;
      this.wallet.textContent = `Wallet ${to.toLocaleString('en-US')}`;
      this.root.classList.add('done');
      this.raf = 0;
    };
    const step = (now) => {
      if (this._locked) {
        this.raf = 0;
        return;
      }
      const p = Math.min(1, (now - t0) / COUNT_MS);
      const e = ease(p);
      const value = Math.round(total * e);
      this.total.textContent = `+${value}`;
      this.wallet.textContent = `Wallet ${Math.round(from + (to - from) * e).toLocaleString('en-US')}`;
      if (value !== lastValue) {
        lastValue = value;
        if (this.sfx && now - lastTick > TICK_MIN_MS && value > 0) {
          lastTick = now;
          this.sfx.tick(value);
        }
      }
      if (p < 1) this.raf = requestAnimationFrame(step);
      else finish();
    };
    this.raf = requestAnimationFrame(step);
  }

  cancel() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this._locked = false;
  }
}
