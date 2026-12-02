import { World } from './World.js';
import { Renderer } from './render/Renderer.js';
import { Input } from './input/Input.js';
import { Sfx } from './audio/Sfx.js';
import { loadNickname, saveNickname, preferReducedMotion } from './util.js';
import { Profile } from './meta/profile.js';
import { roundReward, claimDailyWin } from './meta/rewards.js';
import { POWERUPS } from './entities/powerups.js';
import { powerIconSvg } from './ui/powerIcons.js';
import { CoinReport } from './ui/CoinReport.js';
import { Shop } from './ui/Shop.js';

export class Game {
  constructor() {
    this.canvas = document.getElementById('game');
    this.sfx = new Sfx();
    this.sfx.reduced = preferReducedMotion();
    this.world = new World(this.sfx);
    this.renderer = new Renderer(this.canvas);
    this.input = new Input(this.canvas);
    this.profile = new Profile();
    this.swallows = 0;
    this.world.onGulp = (h, kind) => {
      if (h.isPlayer && kind === 'hole') this.swallows++;
    };
    this.world.onPickup = (type) => {
      if (type === 'gold') this.sfx.coin();
      else this.sfx.ui();
      this._showPickupToast(type);
      // Refresh chips immediately — don't wait for the next HUD throttle tick.
      this._updatePowerups();
    };
    this._powerHtml = '';
    this._toastUntil = 0;
    this._toastText = '';
    this._tierCars = false;
    this._tierHouses = false;
    this._tierUntil = 0;
    this._tierText = '';
    this._countdown = 0;
    this._loadT = 0;
    this.state = 'title'; // title | loading | countdown | playing | results | shop
    this.raf = 0;
    this.last = 0;
    const params = new URLSearchParams(location.search);
    this.showFps = params.has('fps') || params.get('debug') === '1';

    this.el = {
      title: document.getElementById('title-screen'),
      results: document.getElementById('results-screen'),
      hud: document.getElementById('hud'),
      timer: document.getElementById('timer'),
      score: document.getElementById('score'),
      board: document.getElementById('leaderboard'),
      callout: document.getElementById('finish-callout'),
      powerups: document.getElementById('powerups'),
      pickupToast: document.getElementById('pickup-toast'),
      nick: document.getElementById('nickname'),
      play: document.getElementById('btn-play'),
      again: document.getElementById('btn-again'),
      shopOpen: document.getElementById('btn-shop'),
      resultsShop: document.getElementById('btn-results-shop'),
      titleWallet: document.getElementById('title-wallet'),
      menu: document.getElementById('btn-menu'),
      resultsRank: document.getElementById('results-rank'),
      resultsPodium: document.getElementById('results-podium'),
      resultsBoard: document.getElementById('results-board'),
      touchHint: document.getElementById('touch-hint'),
      fps: document.getElementById('fps-meter'),
    };

    this.el.nick.value = loadNickname();
    this.el.play.addEventListener('click', () => this.startRound());
    this.el.again.addEventListener('click', () => this.startRound());
    this.el.menu.addEventListener('click', () => this.toTitle());
    this.el.shopOpen.addEventListener('click', () => this.openShop());
    this.el.resultsShop.addEventListener('click', () => this.openShop());
    this.el.nick.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.startRound();
    });

    window.addEventListener('resize', () => this.renderer.resize());
    this.renderer.resize();

    if (this.showFps) this.el.fps.classList.remove('hidden');
    this._hudT = 0;
    this._boardHtml = '';
    this._fpsT = 0;

    this.coinReport = new CoinReport(document.getElementById('coin-panel'), this.sfx);
    this.shop = new Shop({
      root: document.getElementById('shop-screen'),
      profile: this.profile,
      sfx: this.sfx,
      onBack: () => this.leaveShop(),
    });
    this._renderWallet();

    if (document.fonts && document.fonts.load) {
      for (const face of ['700 24px "Shantell Sans"', '600 13px "Shantell Sans"', '700 36px Fredoka']) {
        document.fonts
          .load(face)
          .then(() => {
            this.renderer.relabel();
            // Re-bake while deferred so a mid-round font load doesn't hitch for seconds.
            if (this.world && this.world.objects && this.world.objects.length) {
              this.renderer.sprites.prewarm(this.world.objects);
            }
          })
          .catch(() => {});
      }
    }

    // idle preview world on title
    this._bootPreview();
    this._loop = this._loop.bind(this);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this._loop);
  }

  _bootPreview() {
    this.world.start('', 99);
    // Freeze the preview world — redraw + gentle camera sway only (60 fps idle).
    this.world.running = false;
    if (this.world.player) this.world.player.name = '';
    this.renderer._titleMode = true;
    this.renderer._titleCam = null;
    this.renderer._titleT = 0;
  }

  toTitle() {
    this.sfx.ui();
    this.state = 'title';
    this.el.title.classList.remove('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    this._renderWallet();
    this._bootPreview();
  }

  openShop() {
    this.sfx.ui();
    this._shopFrom = this.state === 'results' ? 'results' : 'title';
    this.state = 'shop';
    this.el.title.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.shop.open('skin');
  }

  leaveShop() {
    this.shop.close();
    this.sfx.ui();
    this._renderWallet();
    if (this._shopFrom === 'results') {
      this.state = 'results';
      this.el.results.classList.remove('hidden');
    } else {
      this.state = 'title';
      this.el.title.classList.remove('hidden');
    }
  }

  _renderWallet() {
    this.el.titleWallet.textContent = `${this.profile.coins.toLocaleString('en-US')} coins`;
  }

  startRound() {
    this.sfx.resume();
    this.sfx.ui();
    const name = (this.el.nick.value || 'Wanderer').trim().slice(0, 14) || 'Wanderer';
    this.el.nick.value = name;
    saveNickname(name);

    this.renderer._titleMode = false;
    this.renderer._titleCam = null;
    this.coinReport.cancel();
    this.profile.sanitize();
    this.world.start(name);
    // Hold the sim while caches prewarm behind a short loading state.
    this.world.running = false;
    if (this.world.player) this.world.player.cosmetics = this.profile.cosmetics();
    this.swallows = 0;
    this.state = 'loading';
    this._loadT = 0;
    this._countdown = 3.15;
    this.el.title.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    if (this.el.callout) {
      this.el.callout.textContent = 'Loading…';
      this.el.callout.classList.remove('hidden');
    }
    this._calloutHtml = 'Loading…';
    this._powerHtml = '';
    this._toastUntil = 0;
    this._toastText = '';
    this._tierCars = false;
    this._tierHouses = false;
    this._tierUntil = 0;
    this._tierText = '';
    if (this.el.powerups) this.el.powerups.innerHTML = '';
    if (this.el.pickupToast) {
      this.el.pickupToast.classList.add('hidden');
      this.el.pickupToast.textContent = '';
    }

    // Deep prewarm before countdown so 3-2-1 stays near 60 fps.
    this.renderer.camera.snap(this.world.player);
    this.renderer._prepare(this.world);
    this.renderer.sprites._flushPromote(180);
    this.renderer.ground.warm(this.renderer.camera, this.renderer.level, 4);

    const touch =
      matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    if (touch) {
      this.el.touchHint.classList.remove('hidden');
      setTimeout(() => this.el.touchHint.classList.add('hidden'), 2800);
    }
  }

  _beginCountdown() {
    this.state = 'countdown';
    this._countdown = 3.15;
    if (this.el.callout) {
      this.el.callout.textContent = '3';
      this.el.callout.classList.remove('hidden');
    }
    this._calloutHtml = '3';
    this.sfx.ui();
  }

  endRound() {
    // Only settle once — re-entry would keep earning and re-running the count-up.
    if (this.state === 'results') return;
    this.state = 'results';
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    if (this.el.pickupToast) this.el.pickupToast.classList.add('hidden');
    this.el.results.classList.remove('hidden');
    const board = this.world.leaderboard();
    const you = board.findIndex((e) => e.isPlayer);
    const place = you < 0 ? board.length : you + 1;
    const ordinal = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : `${place}th`;
    this.el.resultsRank.textContent =
      place === 1
        ? 'You gulped the town — first place!'
        : `You finished ${ordinal} this round.`;

    const player = this.world.player;
    const score = player ? player.score : 0;
    const gold = player ? player.goldCoins : 0;
    const swallows = Math.max(this.swallows, player ? player.swallows || 0 : 0);
    this.swallows = swallows;
    const dailyWin = place === 1 && claimDailyWin(this.profile.storage);
    const reward = roundReward({ score, place, swallows, gold, dailyWin });
    const before = this.profile.coins;
    this.profile.earn(reward.total);
    this.coinReport.show(reward, before, this.profile.coins);
    const top = board.slice(0, 3);
    const podiumSlots = [
      { e: top[1], label: '2nd', cls: 'p2' },
      { e: top[0], label: '1st', cls: 'p1' },
      { e: top[2], label: '3rd', cls: 'p3' },
    ].filter((s) => s.e);
    if (this.el.resultsPodium) {
      this.el.resultsPodium.innerHTML = podiumSlots
        .map((s) => {
          const cls = ['podium-slot', s.cls, s.e.isPlayer ? 'you' : ''].filter(Boolean).join(' ');
          return `<div class="${cls}"><div class="podium-medal">${s.label}</div><div class="podium-name">${escapeHtml(
            s.e.name
          )}</div><div class="podium-score">${s.e.score}</div></div>`;
        })
        .join('');
    }

    this.el.resultsBoard.innerHTML = board
      .map((e, i) => {
        const cls = e.isPlayer ? ' class="you"' : '';
        // Solo soft-respawn: the local player is never shown as '(out)'.
        const out = !e.alive && !e.isPlayer ? ' (out)' : '';
        return `<li${cls}><span><span class="place">${i + 1}.</span> ${escapeHtml(
          e.name
        )}${out}</span><span class="pts">${e.score}</span></li>`;
      })
      .join('');
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.state === 'loading') {
      this._loadT += dt;
      // Heavy GPU promote + ground bake before the countdown starts.
      this.renderer.sprites._flushPromote(96);
      this.renderer.sprites.idle();
      this.renderer.ground.warm(this.renderer.camera, this.renderer.level, 4);
      const queueLeft = this.renderer.sprites._promoteQ
        ? this.renderer.sprites._promoteQ.length
        : 0;
      if (this._loadT >= 0.55 && queueLeft < 12) this._beginCountdown();
      else if (this._loadT >= 1.35) this._beginCountdown();
    } else if (this.state === 'countdown') {
      this._countdown -= dt;
      // Light residual warm — bulk work already finished in loading.
      this.renderer.sprites._flushPromote(12);
      this.renderer.sprites.idle();
      this.renderer.ground.warm(this.renderer.camera, this.renderer.level, 2);
      const n = Math.ceil(this._countdown);
      const text = n > 0 ? String(n) : 'Go!';
      if (this.el.callout && text !== this._calloutHtml) {
        this._calloutHtml = text;
        this.el.callout.textContent = text;
        this.el.callout.classList.remove('hidden');
        if (n > 0) this.sfx.ui();
      }
      if (this._countdown <= 0) {
        this.state = 'playing';
        this.world.running = true;
        this._calloutHtml = '';
        if (this.el.callout) {
          this.el.callout.classList.add('hidden');
          this.el.callout.textContent = '';
        }
      }
    } else if (this.state === 'playing') {
      this.input.applyToHole(this.world.player, this.renderer.camera);
      this.world.step(dt);
      this._hudT -= dt;
      if (this._hudT <= 0 || !this.world.running) {
        this._hudT = 0.2;
        this._updateHud();
      }
      if (!this.world.running) this.endRound();
    } else if (this.state === 'title' || this.state === 'shop') {
      // Frozen preview + camera sway only — keeps idle redraw at ~60 fps.
      this.world.timeLeft = this.world.roundSeconds;
      this.world.running = false;
      this.renderer._titleMode = true;
    }

    this.renderer.draw(
      this.world,
      dt,
      this.state === 'playing' ? this.input : null
    );

    if (this.showFps) {
      this._fpsT -= dt;
      if (this._fpsT <= 0) {
        this._fpsT = 0.25;
        const r = this.renderer;
        this.el.fps.textContent = `${r.fps} fps · ${r.frameMs.toFixed(1)}ms · ${r.stats.sprites}/${r.stats.objects}`;
      }
    }

    this.raf = requestAnimationFrame(this._loop);
  }

  _showPickupToast(type) {
    const el = this.el.pickupToast;
    if (!el) return;
    const text =
      type === 'gold'
        ? 'Gold coin — bonus at results'
        : type === 'magnet'
          ? 'Magnet!'
          : type === 'speed'
            ? 'Speed!'
            : type === 'grow'
              ? 'Grow!'
              : type === 'shield'
                ? 'Shield!'
                : 'Pickup!';
    this._toastText = text;
    this._toastUntil = performance.now() + 1600;
    el.textContent = text;
    el.classList.remove('hidden');
  }

  _updatePowerups() {
    const el = this.el.powerups;
    if (!el) return;
    const w = this.world;
    const p = w.player;
    const t = w.time;
    const chips = [];
    if (p && p.alive && w.running) {
      const timed = [
        ['magnet', p._magnetUntil],
        ['speed', p._speedUntil],
        ['grow', p._growUntil],
        ['shield', p._shieldUntil],
      ];
      for (const [type, until] of timed) {
        if (until <= t) continue;
        const left = until - t;
        const dur = POWERUPS[type].dur;
        const pct = Math.max(0, Math.min(100, (left / dur) * 100));
        chips.push(
          `<div class="power-chip power-${type}">${powerIconSvg(type)}<span class="power-name">${POWERUPS[type].label}</span><span class="power-time">${left.toFixed(1)}s</span><span class="power-bar" aria-hidden="true"><span style="width:${pct.toFixed(1)}%"></span></span></div>`
        );
      }
    }
    const html = chips.join('');
    if (html !== this._powerHtml) {
      this._powerHtml = html;
      el.innerHTML = html;
    }
    const toast = this.el.pickupToast;
    if (toast && this._toastUntil && performance.now() > this._toastUntil) {
      this._toastUntil = 0;
      this._toastText = '';
      toast.classList.add('hidden');
      toast.textContent = '';
    }
  }

  _updateHud() {
    const t = Math.ceil(this.world.timeLeft);
    const m = (t / 60) | 0;
    const s = t % 60;
    this.el.timer.textContent = `${m}:${s.toString().padStart(2, '0')}`;
    if (t <= 10) this.el.timer.classList.add('urgent');
    else this.el.timer.classList.remove('urgent');
    const p = this.world.player;
    this.el.score.textContent = p ? String(p.score) : '0';

    const ranked = this.world.leaderboard();
    let board = ranked.slice(0, 6);
    const you = ranked.find((e) => e.isPlayer);
    if (you && !board.includes(you)) board = [...ranked.slice(0, 5), you];
    const html = board
      .map((e) => {
        const cls = e.isPlayer ? ' class="you"' : '';
        return `<li${cls}><span class="nm">${escapeHtml(e.name)}</span><span class="sc">${e.score}</span></li>`;
      })
      .join('');
    if (html !== this._boardHtml) {
      this._boardHtml = html;
      this.el.board.innerHTML = html;
    }

    this._updatePowerups();
    this._updateTierCallouts(p);

    if (this.el.callout) {
      const now = performance.now();
      let text = '';
      if (this._tierUntil > now && this._tierText) {
        text = this._tierText;
      } else if (this.world.timeLeft <= 10 && this.world.running) {
        const leader = ranked[0];
        const youIdx = ranked.findIndex((e) => e.isPlayer);
        const yourPlace = youIdx < 0 ? ranked.length : youIdx + 1;
        if (leader && leader.isPlayer) text = "You're leading — hold on!";
        else if (leader) text = `${leader.name} leads · you're ${ordinal(yourPlace)}`;
        else text = 'Final stretch!';
      }
      if (text) {
        if (text !== this._calloutHtml) {
          this._calloutHtml = text;
          this.el.callout.textContent = text;
        }
        this.el.callout.classList.remove('hidden');
      } else if (!this.el.callout.classList.contains('hidden')) {
        this.el.callout.classList.add('hidden');
        this._calloutHtml = '';
      }
    }
  }

  /** Celebrate tier jumps: cars ~15–20s, houses ~45–50s for a casual player. */
  _updateTierCallouts(p) {
    if (!p || !p.alive || this.state !== 'playing') return;
    // Match lowered swallow thresholds (car≈27 → r≈30; house≈46 → r≈50).
    if (!this._tierCars && p.radius >= 30) {
      this._tierCars = true;
      this._tierText = 'Cars are snack-sized now!';
      this._tierUntil = performance.now() + 2800;
      this.sfx.ui();
    } else if (!this._tierHouses && p.radius >= 50) {
      this._tierHouses = true;
      this._tierText = 'Houses are fair game!';
      this._tierUntil = performance.now() + 2800;
      this.sfx.ui();
    }
  }
}


function ordinal(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
