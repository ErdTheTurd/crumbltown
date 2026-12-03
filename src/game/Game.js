import { World } from './World.js';
import { Renderer } from './render/Renderer.js';
import { Input } from './input/Input.js';
import { Sfx } from './audio/Sfx.js';
import { loadNickname, saveNickname, preferReducedMotion } from './util.js';
import { Profile } from './meta/profile.js';
import { BOOSTS } from './meta/catalog.js';
import { roundReward, claimDailyWin } from './meta/rewards.js';
import { POWERUPS } from './entities/powerups.js';
import { powerIconSvg } from './ui/powerIcons.js';
import { CoinReport } from './ui/CoinReport.js';
import { Shop } from './ui/Shop.js';
import { OnlineSession } from '../net/onlineSession.js';
export class Game {
  constructor() {
    this.canvas = document.getElementById('game');
    this.sfx = new Sfx();
    this.sfx.reduced = preferReducedMotion();
    this.world = new World(this.sfx);
    this.renderer = new Renderer(this.canvas);
    this.input = new Input(this.canvas);
    this.profile = new Profile();
    this.online = new OnlineSession();
    this.netMode = 'offline'; // 'offline' | 'online'
    this.onlineKind = 'ffa'; // 'ffa' | 'teams'
    this._matchCfg = null;
    this._worldReadyForMatch = false;
    this._pendingMatchResults = null;
    this._onlineFallbackNote = '';
    this._activeMods = null;
    this.swallows = 0;
    this.world.onGulp = (h, kind) => {
      if (h.isPlayer && kind === 'hole') this.swallows++;
    };
    this.world.onPickup = (type) => {
      if (type === 'gold') this.sfx.coin();
      else this.sfx.ui();
      this._showPickupToast(type);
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
    this._loadPhase = 0;
    this._pendingName = 'Wanderer';
    this.state = 'title'; // title | loading | countdown | playing | results | shop
    this.raf = 0;
    this.last = 0;
    const params = new URLSearchParams(location.search);
    this.showFps = params.has('fps') || params.get('debug') === '1';

    this.el = {
      title: document.getElementById('title-screen'),
      lobby: document.getElementById('lobby-screen'),
      lobbyTitle: document.getElementById('lobby-title'),
      lobbyRoom: document.getElementById('lobby-room'),
      lobbyStatus: document.getElementById('lobby-status'),
      lobbyRoster: document.getElementById('lobby-roster'),
      lobbyStart: document.getElementById('btn-lobby-start'),
      lobbyLeave: document.getElementById('btn-lobby-leave'),
      modeOffline: document.getElementById('mode-offline'),
      modeOnline: document.getElementById('mode-online'),
      onlineSubmodes: document.getElementById('online-submodes'),
      subQuick: document.getElementById('sub-quick'),
      subTeams: document.getElementById('sub-teams'),
      modeDesc: document.getElementById('mode-desc'),
      onlineNotice: document.getElementById('online-notice'),
      teamScores: document.getElementById('team-scores'),
      teamRedScore: document.getElementById('team-red-score'),
      teamBlueScore: document.getElementById('team-blue-score'),
      loading: document.getElementById('loading-screen'),
      loadingLabel: document.getElementById('loading-label'),
      loadingBar: document.getElementById('loading-bar'),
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
      titleBoosts: document.getElementById('title-boosts'),
      resultsBoosts: document.getElementById('results-boosts'),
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
    this.el.shopOpen.addEventListener('click', () => this.openShop('upgrade'));
    this.el.resultsShop.addEventListener('click', () => this.openShop('upgrade'));
    this.el.nick.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.startRound();
    });

    if (this.el.modeOffline) {
      this.el.modeOffline.addEventListener('click', () => this._setNetMode('offline'));
    }
    if (this.el.modeOnline) {
      this.el.modeOnline.addEventListener('click', () => this._setNetMode('online'));
    }
    if (this.el.subQuick) {
      this.el.subQuick.addEventListener('click', () => this._setOnlineKind('ffa'));
    }
    if (this.el.subTeams) {
      this.el.subTeams.addEventListener('click', () => this._setOnlineKind('teams'));
    }
    if (this.el.lobbyStart) {
      this.el.lobbyStart.addEventListener('click', () => {
        this.sfx.ui();
        this.online.requestStart();
      });
    }
    if (this.el.lobbyLeave) {
      this.el.lobbyLeave.addEventListener('click', () => {
        this.online.endSession('A player left the lobby.');
        this._setOnlineNotice('Left the online lobby.');
        this.toTitle();
      });
    }

    this.online.onLobbyUpdate = (st) => {
      if (this.state === 'lobby') {
        this._renderLobby(st);
        this._maybeStartLobbyPrebuild(st);
      }
    };
    this.online.onMatchStart = (cfg) => this._startOnlineMatch(cfg);
    this.online.onRoleChange = (info) => this._onRoleChange(info);
    this.online.onPauseChange = (paused) => this._onPauseChange(paused);
    this.online.onReject = (msg) => this._returnToTitleWithNotice(msg);
    this.online.onSnapshot = (snap, roster) => {
      // Apply while still a client, or when a handoff is installing full state onto the incoming host.
      const isIncomingHandoff = !!(snap && snap.to && snap.to === this.online.sid);
      if (this._worldReadyForMatch && !this.world.isClient && !isIncomingHandoff) return;
      this._clientGotSnap = true;
      this._lastClientSnapAt = performance.now();
      if (this._syncWatch) {
        clearTimeout(this._syncWatch);
        this._syncWatch = null;
      }
      // World not built yet (tab was hidden during loading): keep snap queued on online.lastSnap.
      if (!this._worldReadyForMatch) return;
      this._installSnapOntoWorld(
        snap,
        roster || (this._matchCfg && this._matchCfg.humans),
        !!this.online.isHost,
      );
      if (this.state === 'countdown' && snap.run === 1) {
        this._countdown = 0;
      }
      // Do not finalize clients from a terminal snap alone — wait for the epoch-tagged `end`
      // so every tab credits the same standings (avoids split-brain podiums / missed epochs).
    };
    this.online.onMatchEnd = (payload) => {
      if (this.state === 'results') return;
      this._pendingMatchResults = (payload && payload.results) || null;
      if (payload && payload.results && this._worldReadyForMatch) {
        this._applyMatchResults(payload.results);
      }
      if (
        this.state === 'playing' ||
        this.state === 'countdown' ||
        this.state === 'loading'
      ) {
        this.endRound();
      }
    };
    this.online.onDisconnect = (msg) => {
      const note = msg || 'Online session ended.';
      // Host's graceful end already handled via onMatchEnd; treat leftover "Match finished."
      // as results too so clients never bounce to a bare title screen.
      if (/match finished/i.test(note)) {
        if (
          this.state === 'playing' ||
          this.state === 'countdown' ||
          this.state === 'loading'
        ) {
          this.endRound();
        }
        return;
      }
      if (this.state === 'lobby') {
        this._fallbackToOffline(`${note} — switched to Offline solo play.`);
        return;
      }
      if (
        this.state === 'loading' ||
        this.state === 'countdown' ||
        this.state === 'playing'
      ) {
        this._returnToTitleWithNotice(note);
      }
    };
    this._syncModeUi();

    const wireBoostBar = (el) => {
      if (!el) return;
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-boost]');
        if (!btn) return;
        const id = btn.dataset.boost;
        if (this.profile.boostCount(id) > 0) {
          this.profile.toggleBoost(id);
          this.sfx.ui();
          this._renderBoostBars();
        } else {
          this.openShop('boost', id);
        }
      });
    };
    wireBoostBar(this.el.titleBoosts);
    wireBoostBar(this.el.resultsBoosts);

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
    this._renderBoostBars();

    if (document.fonts && document.fonts.load) {
      for (const face of ['700 24px "Shantell Sans"', '600 13px "Shantell Sans"', '700 36px Fredoka']) {
        document.fonts
          .load(face)
          .then(() => {
            this.renderer.relabel();
            if (
              (this.state === 'countdown' || this.state === 'playing') &&
              this.world &&
              this.world.objects &&
              this.world.objects.length
            ) {
              this.renderer.sprites.prewarm(this.world.objects);
            }
          })
          .catch(() => {});
      }
    }

    this._loop = this._loop.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this._loop);
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  /**
   * A hidden host hands the live match to a visible human (or the match pauses). Chrome throttles
   * hidden tabs, so no sim runs in the background; authority moves instead.
   */
  _onVisibility() {
    // Returning from a long background stay must not trip the 22s client-stall watchdog on wake.
    if (!document.hidden && this._clientGotSnap) {
      this._lastClientSnapAt = performance.now();
    }
    if (this.online) this.online.onVisibilityChange();
  }

  _installSnapOntoWorld(snap, roster, asHost) {
    if (!snap || !this.world || !this._worldReadyForMatch) return;
    if (this.online && this.online._eatenIds && this.online._eatenIds.size) {
      this.world.applyEatenIds(this.online._eatenIds);
    }
    const prevClient = this.world.isClient;
    this.world.isClient = true;
    this.world.applyHostSnapshot(snap, roster || (this._matchCfg && this._matchCfg.humans));
    this.world.isClient = asHost ? false : prevClient;
    if (asHost) {
      for (const h of this.world.holes) {
        if (!h._netInit) continue;
        h.x = h._netX;
        h.y = h._netY;
        h.radius = h._netR;
        h.targetRadius = h._netTR;
      }
    }
  }

  _enterPlayingFromLiveSnap() {
    if (this.el.loading) this.el.loading.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    if (this.el.teamScores) {
      this.el.teamScores.classList.toggle('hidden', this.world.mode !== 'teams');
    }
    const amHost = !!(this.online && this.online.isHost);
    if (this._matchCfg) this._matchCfg.isHost = amHost;
    this.world.isClient = !amHost;
    if (this.online && this.online.lastSnap) {
      this._installSnapOntoWorld(
        this.online.lastSnap,
        this._matchCfg && this._matchCfg.humans,
        amHost,
      );
    }
    if (amHost && this.online) this.online.attachWorld(this.world);
    this.state = 'playing';
    this.world.running = true;
    this._calloutHtml = '';
    if (this.el.callout) {
      this.el.callout.classList.add('hidden');
      this.el.callout.textContent = '';
    }
    this._updatePowerups();
    this._updateHud();
  }

  _onRoleChange({ isHost }) {
    const world = this.world;
    if (this._matchCfg) this._matchCfg.isHost = !!isHost;
    if (!this._worldReadyForMatch || !world || !world.online) {
      // World not built yet (loading): still clear sync watch so we don't drop while hosting.
      if (isHost) {
        this._clientGotSnap = true;
        this._clearSyncWatch();
        this._clearSnapGrace();
      }
      this._setPauseNotice(false);
      return;
    }
    world.isClient = !isHost;
    if (isHost) {
      if (this.online && this.online._eatenIds && this.online._eatenIds.size) {
        world.applyEatenIds(this.online._eatenIds);
      }
      // Snapshots only carry network targets for remote holes; snap live positions before simulating.
      for (const h of world.holes) {
        if (!h._netInit) continue;
        h.x = h._netX;
        h.y = h._netY;
        h.radius = h._netR;
        h.targetRadius = h._netTR;
      }
      this.online.attachWorld(world);
      this._clientGotSnap = true;
      this._clearSyncWatch();
      this._clearSnapGrace();
    } else {
      // Next snap hard-applies transform so a returning host keeps size/score/place.
      for (const h of world.holes) h._netInit = false;
      if (this.online.lastSnap) {
        this._installSnapOntoWorld(
          this.online.lastSnap,
          this._matchCfg && this._matchCfg.humans,
          false,
        );
      }
      this._clientGotSnap = true;
      this._lastClientSnapAt = performance.now();
    }
    this._setPauseNotice(!!(this.online && this.online.paused));
  }

  _onPauseChange(paused) {
    if (this.state !== 'playing' && this.state !== 'countdown') return;
    this._setPauseNotice(paused);
  }

  _setPauseNotice(paused) {
    if (!this.el.pickupToast) return;
    if (paused) {
      this._toastText = 'Match paused — no one is watching. It resumes when a player returns.';
      this._toastUntil = performance.now() + 1e9;
      this.el.pickupToast.textContent = this._toastText;
      this.el.pickupToast.classList.remove('hidden');
    } else if (this._toastUntil > performance.now() + 1e8) {
      this._toastUntil = 0;
      this.el.pickupToast.classList.add('hidden');
      this.el.pickupToast.textContent = '';
    }
  }

  _setNetMode(mode) {
    this.netMode = mode === 'online' ? 'online' : 'offline';
    if (this.netMode === 'online') this._setOnlineNotice('');
    this.sfx.ui();
    this._syncModeUi();
  }

  _setOnlineKind(kind) {
    this.onlineKind = kind === 'teams' ? 'teams' : 'ffa';
    this.sfx.ui();
    this._syncModeUi();
  }

  _setOnlineNotice(msg) {
    this._onlineFallbackNote = msg || '';
    if (!this.el.onlineNotice) return;
    if (msg) {
      this.el.onlineNotice.textContent = msg;
      this.el.onlineNotice.classList.remove('hidden');
    } else {
      this.el.onlineNotice.textContent = '';
      this.el.onlineNotice.classList.add('hidden');
    }
  }

  _syncModeUi() {
    const isOnline = this.netMode === 'online';
    if (this.el.modeOffline) {
      this.el.modeOffline.classList.toggle('active', !isOnline);
      this.el.modeOffline.setAttribute('aria-pressed', String(!isOnline));
    }
    if (this.el.modeOnline) {
      this.el.modeOnline.classList.toggle('active', isOnline);
      this.el.modeOnline.setAttribute('aria-pressed', String(isOnline));
    }
    if (this.el.onlineSubmodes) {
      this.el.onlineSubmodes.classList.toggle('hidden', !isOnline);
    }
    if (this.el.subQuick) {
      const q = this.onlineKind === 'ffa';
      this.el.subQuick.classList.toggle('active', q);
      this.el.subQuick.setAttribute('aria-pressed', String(q));
    }
    if (this.el.subTeams) {
      const tm = this.onlineKind === 'teams';
      this.el.subTeams.classList.toggle('active', tm);
      this.el.subTeams.setAttribute('aria-pressed', String(tm));
    }
    if (this.el.modeDesc) {
      this.el.modeDesc.textContent = !isOnline
        ? 'Solo against bots · no network'
        : this.onlineKind === 'teams'
          ? 'Online Red vs Blue · 60s lobby + [BOT] fill · no chat'
          : 'Online Quick Play · 60s lobby + [BOT] fill · no chat';
    }
    if (this.el.play) {
      this.el.play.textContent = !isOnline
        ? 'Play Offline'
        : this.onlineKind === 'teams'
          ? 'Join Teams Lobby'
          : 'Join Quick Play';
    }
  }

  _maybeStartLobbyPrebuild(st) {
    const seed = (st && st.seed) || this.online.seed;
    if (!seed || this.state !== 'lobby') return;
    if (this._lobbyPrebuildSeed === seed && (this._lobbyPrebuildPhase || this.world.cityPrepared)) return;
    this._lobbyPrebuildSeed = seed;
    this._lobbyPrebuildPhase = 'city'; // city → sprites → done
    this._lobbyPrebuildLabel = '';
    if (this.el.lobbyStatus && st) {
      // Status text still shows countdown; prep note is appended once city starts.
    }
  }

  /** Advance lobby city build + sprite prewarm a few ms per frame (keeps lobby ~60fps). */
  _stepLobbyPrebuild(budgetMs = 5) {
    if (this.state !== 'lobby' || !this._lobbyPrebuildPhase) return;
    if (this._lobbyPrebuildPhase === 'city') {
      const seed = this._lobbyPrebuildSeed || this.online.seed;
      if (!seed) return;
      // One-shot city bake — happens once during the 60s lobby, not during match load.
      this.world.prepareCity(seed);
      this.renderer.beginPrewarm(this.world);
      this._lobbyPrebuildPhase = 'sprites';
      this._lobbyPrebuildLabel = 'Pre-drawing the town…';
      return;
    }
    if (this._lobbyPrebuildPhase === 'sprites') {
      const res = this.renderer.stepPrewarm(budgetMs);
      if (res.done) {
        this._lobbyPrebuildPhase = 'done';
        this._lobbyPrebuildLabel = 'Town ready';
      } else {
        this._lobbyPrebuildLabel = res.label || 'Pre-drawing the town…';
      }
    }
  }

  _renderLobby(st) {
    if (!st || !this.el.lobby) return;
    if (this.el.lobbyTitle) {
      this.el.lobbyTitle.textContent = st.mode === 'teams' ? 'Red / Blue Teams Lobby' : 'Quick Play Lobby';
    }
    if (this.el.lobbyRoom) {
      this.el.lobbyRoom.textContent = `Room #${st.roomIndex}`;
    }
    if (this.el.lobbyStatus) {
      const hostTag = st.isHost ? 'You are host' : 'Waiting for host';
      const prep =
        this._lobbyPrebuildPhase === 'done'
          ? ' · Town ready'
          : this._lobbyPrebuildPhase === 'sprites' || this._lobbyPrebuildPhase === 'city'
            ? ' · Warming town…'
            : '';
      this.el.lobbyStatus.textContent = `Starting in ${st.secsLeft}s · ${st.members.length}/${st.capacity} players · ${hostTag}${prep}`;
    }
    if (this.el.lobbyRoster) {
      const botNames = ['Pebble', 'Clover', 'Pip', 'Waffle', 'Biscuit', 'Mochi', 'Truffle', 'Bramble'];
      if (st.mode === 'teams') {
        this.el.lobbyRoster.classList.add('teams');
        const red = st.members.filter((m) => m.team === 0);
        const blue = st.members.filter((m) => m.team === 1);
        let bi = 0;
        const fillCol = (list, label, cls) => {
          const seats = list.map((m) => {
            const you = m.sid === st.sid;
            const host = m.sid === st.hostSid;
            return `<li class="lobby-seat${you ? ' you' : ''}"><span>${escapeHtml(m.name)}${you ? ' (you)' : ''}</span>${host ? '<span class="lobby-tag">Host</span>' : ''}</li>`;
          });
          while (seats.length < 4) {
            const bn = `${botNames[bi++ % botNames.length]} [BOT]`;
            seats.push(`<li class="lobby-seat bot"><span>${bn}</span><span class="lobby-tag">Bot</span></li>`);
          }
          return `<div class="lobby-col ${cls}"><h3 class="lobby-col-head">${label}</h3><ul class="lobby-list">${seats.join('')}</ul></div>`;
        };
        this.el.lobbyRoster.innerHTML = fillCol(red, 'Red Team', 'red') + fillCol(blue, 'Blue Team', 'blue');
      } else {
        this.el.lobbyRoster.classList.remove('teams');
        const seats = st.members.map((m) => {
          const you = m.sid === st.sid;
          const host = m.sid === st.hostSid;
          return `<li class="lobby-seat${you ? ' you' : ''}"><span>${escapeHtml(m.name)}${you ? ' (you)' : ''}</span>${host ? '<span class="lobby-tag">Host</span>' : ''}</li>`;
        });
        let bi = 0;
        while (seats.length < st.capacity) {
          const bn = `${botNames[bi++ % botNames.length]} [BOT]`;
          seats.push(`<li class="lobby-seat bot"><span>${bn}</span><span class="lobby-tag">Bot</span></li>`);
        }
        this.el.lobbyRoster.innerHTML = `<div class="lobby-col"><ul class="lobby-list">${seats.join('')}</ul></div>`;
      }
    }
  }

  _fallbackToOffline(reason) {
    this.online.leave();
    this._matchCfg = null;
    this._clearSyncWatch();
    this.netMode = 'offline';
    this._syncModeUi();
    const note = reason || 'Online unavailable right now — switched to Offline solo play.';
    this._setOnlineNotice(note);
    if (this.el.lobby) this.el.lobby.classList.add('hidden');
    if (this.el.loading) this.el.loading.classList.add('hidden');
    // Launch offline round seamlessly AND show friendly notice toast.
    this._beginOfflineRound(note);
  }

  _returnToTitleWithNotice(reason) {
    this._clearSyncWatch();
    this.online.leave();
    this._matchCfg = null;
    this._worldReadyForMatch = false;
    this._pendingMatchResults = null;
    const note = reason || 'Online session ended.';
    this._setOnlineNotice(note);
    this.state = 'title';
    this.world.running = false;
    this.el.title.classList.remove('hidden');
    if (this.el.lobby) this.el.lobby.classList.add('hidden');
    if (this.el.loading) this.el.loading.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    if (this.el.teamScores) this.el.teamScores.classList.add('hidden');
    if (this.el.pickupToast) {
      this._toastText = note;
      this._toastUntil = performance.now() + 5200;
      this.el.pickupToast.textContent = note;
      this.el.pickupToast.classList.remove('hidden');
    }
    this._renderWallet();
    this._renderBoostBars();
  }

  _clearSyncWatch() {
    if (this._syncWatch) {
      clearTimeout(this._syncWatch);
      this._syncWatch = null;
    }
    this._clearSnapGrace();
  }

  _clearSnapGrace() {
    if (this._snapGrace) {
      clearInterval(this._snapGrace);
      this._snapGrace = null;
    }
  }

  toTitle() {
    this.sfx.ui();
    this._clearSyncWatch();
    this.online.leave();
    this._matchCfg = null;
    this._worldReadyForMatch = false;
    this._pendingMatchResults = null;
    this._lobbyPrebuildSeed = 0;
    this._lobbyPrebuildPhase = null;
    this._lobbyPrebuildLabel = '';
    this._loadWasPrewarmed = false;
    this.world.cityPrepared = false;
    this.state = 'title';
    this.world.running = false;
    this.el.title.classList.remove('hidden');
    if (this.el.lobby) this.el.lobby.classList.add('hidden');
    if (this.el.loading) this.el.loading.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.teamScores) this.el.teamScores.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    this._syncModeUi();
    this._renderWallet();
    this._renderBoostBars();
  }

  openShop(tab = 'skin', selectId = null) {
    this.sfx.ui();
    this._shopFrom = this.state === 'results' ? 'results' : 'title';
    this.state = 'shop';
    this.el.title.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.shop.open(tab);
    if (selectId) this.shop.select(selectId);
  }

  leaveShop() {
    this.shop.close();
    this.sfx.ui();
    this._renderWallet();
    this._renderBoostBars();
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

  _renderBoostBars() {
    const html = `<div class="boost-bar-head"><span>Next-round boosts</span></div><div class="boost-pills">${BOOSTS.map(
      (b) => {
        const count = this.profile.boostCount(b.id);
        const armed = this.profile.isBoostArmed(b.id);
        const cls = ['boost-pill', armed ? 'armed' : '', count === 0 ? 'empty' : '']
          .filter(Boolean)
          .join(' ');
        const tag = armed ? `ON · ×${count}` : count > 0 ? `×${count}` : '+ Shop';
        return `<button type="button" class="${cls}" data-boost="${b.id}" title="${escapeHtml(
          b.blurb
        )}"><span class="bp-name">${escapeHtml(b.name)}</span><span class="bp-tag">${tag}</span></button>`;
      }
    ).join('')}</div>`;
    if (this.el.titleBoosts) this.el.titleBoosts.innerHTML = html;
    if (this.el.resultsBoosts) this.el.resultsBoosts.innerHTML = html;
  }

  _setLoadingProgress(pct, label) {
    if (this.el.loadingLabel && label) this.el.loadingLabel.textContent = label;
    if (this.el.loadingBar) {
      const p = Math.max(0, Math.min(100, Math.round(pct * 100)));
      this.el.loadingBar.style.width = `${p}%`;
      const track = this.el.loadingBar.parentElement;
      if (track) track.setAttribute('aria-valuenow', String(p));
    }
  }

  startRound() {
    this.sfx.resume();
    this.sfx.ui();
    const name = (this.el.nick.value || 'Wanderer').trim().slice(0, 14) || 'Wanderer';
    this.el.nick.value = name;
    saveNickname(name);
    this._pendingName = name;

    if (this.netMode === 'online') {
      this._joinOnlineLobby(name);
      return;
    }
    this._beginOfflineRound('');
  }

  async _joinOnlineLobby(name) {
    this.online.leave();
    this._matchCfg = null;
    this._lobbyPrebuildSeed = 0;
    this._lobbyPrebuildPhase = null;
    this._lobbyPrebuildLabel = '';
    this._loadWasPrewarmed = false;
    this._setOnlineNotice('');
    this.state = 'lobby';
    this.el.title.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.loading) this.el.loading.classList.add('hidden');
    if (this.el.lobby) this.el.lobby.classList.remove('hidden');
    if (this.el.lobbyStatus) this.el.lobbyStatus.textContent = 'Connecting to Crumbltown online…';
    if (this.el.lobbyRoster) this.el.lobbyRoster.innerHTML = '';

    const cos = this.profile.cosmetics();
    try {
      const st = await this.online.join({
        nickname: name,
        mode: this.onlineKind,
        skin: cos.skin,
        rim: cos.rim,
        trail: cos.trail,
      });
      if (this.state === 'lobby') {
        this._renderLobby(st);
        this._maybeStartLobbyPrebuild(st);
      }
    } catch (err) {
      if (this.state !== 'lobby') return;
      this._fallbackToOffline(
        `Couldn't reach online server (${err && err.message ? err.message : 'offline'}) — playing Offline solo instead.`,
      );
    }
  }

  _startOnlineMatch(cfg) {
    this._matchCfg = cfg;
    this._worldReadyForMatch = false;
    this._pendingMatchResults = null;
    this._clientGotSnap = !!cfg.isHost;
    this._clearSyncWatch();
    this.renderer._titleMode = false;
    this.renderer._titleCam = null;
    this.coinReport.cancel();
    this.profile.sanitize();
    this._activeMods = null;

    this.swallows = 0;
    this.state = 'loading';
    this._loadPhase = 0;
    this._loadStartedAt = 0;
    this._loadMs = 0;
    this._countdown = 2.15;
    this._calloutHtml = '';
    this._powerHtml = '';
    this._toastUntil = 0;
    this._toastText = '';
    this._tierCars = false;
    this._tierHouses = false;
    this._tierUntil = 0;
    this._tierText = '';

    this.el.title.classList.add('hidden');
    if (this.el.lobby) this.el.lobby.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    if (this.el.powerups) this.el.powerups.innerHTML = '';
    if (this.el.pickupToast) {
      this.el.pickupToast.classList.add('hidden');
      this.el.pickupToast.textContent = '';
    }
    if (this.el.loading) this.el.loading.classList.remove('hidden');
    const humanN = (cfg.humans && cfg.humans.length) || 1;
    this._setLoadingProgress(
      0.06,
      cfg.isHost
        ? `Hosting match · ${humanN} player${humanN === 1 ? '' : 's'}…`
        : 'Syncing Crumbltown room…',
    );

    // Clients must receive a host snapshot soon; otherwise bail with a clear message.
    // Generous window so a briefly-backgrounded host (Chrome timer throttle) can recover.
    if (!cfg.isHost) {
      this._lastClientSnapAt = 0;
      this._armSyncWatch();
      // Mid-match grace: a stalled match is handed to a visible player by the online session.
      // Only a visible tab gives up, so a paused match waits for someone to return.
      this._clearSnapGrace();
      this._snapGrace = setInterval(() => {
        if (!this.world.isClient) return;
        if (this.state !== 'playing' && this.state !== 'countdown') return;
        if (document.hidden || !this._clientGotSnap || !this._lastClientSnapAt) return;
        const stall = performance.now() - this._lastClientSnapAt;
        if (stall > 22000) {
          // A visible human in an active room must take over as host rather than bail to title.
          if (this.online && this.online.phase === 'playing' && this.online.connected) {
            this.online.claimIfCandidate();
            this._lastClientSnapAt = performance.now();
            return;
          }
          this._clearSnapGrace();
          this._returnToTitleWithNotice(
            'Lost contact with the host — back at the title screen. Try Quick Play again.',
          );
        }
      }, 2000);
    }
  }

  _armSyncWatch() {
    if (this._syncWatch) clearTimeout(this._syncWatch);
    this._syncWatch = setTimeout(() => {
      this._syncWatch = null;
      if (this._clientGotSnap || (this.online && this.online.isHost)) return;
      if (this.state !== 'loading' && this.state !== 'countdown' && this.state !== 'playing') return;
      if (document.hidden) {
        this._armSyncWatch();
        return;
      }
      // Visible human: take over instead of dropping to the title. Start already carried seed+roster.
      if (this.online && this.online.phase === 'playing') {
        this.online.claimIfCandidate();
        if (this.online.isHost) {
          this._clientGotSnap = true;
          if (this._matchCfg) this._matchCfg.isHost = true;
          if (this.world && this.world.online) {
            this.world.isClient = false;
            this.online.attachWorld(this.world);
          }
          return;
        }
        // Another visible human should host — wait rather than abandon.
        this._armSyncWatch();
        return;
      }
      this._returnToTitleWithNotice(
        'Couldn’t sync with the host — back at the title screen. Try Quick Play again.',
      );
    }, 28000);
  }

  _beginOfflineRound(fallbackToast = '') {
    this.online.leave();
    this._matchCfg = null;
    this._worldReadyForMatch = false;
    this._pendingMatchResults = null;
    this.renderer._titleMode = false;
    this.renderer._titleCam = null;
    this.coinReport.cancel();
    this.profile.sanitize();
    this._activeMods = this.profile.consumeForRound();
    this._renderBoostBars();

    this.swallows = 0;
    this.state = 'loading';
    this._loadPhase = 0;
    this._countdown = 3.15;
    this._calloutHtml = '';
    this._powerHtml = '';
    this._toastUntil = 0;
    this._toastText = '';
    this._pendingFallbackToast = fallbackToast;
    this._tierCars = false;
    this._tierHouses = false;
    this._tierUntil = 0;
    this._tierText = '';

    this.el.title.classList.add('hidden');
    if (this.el.lobby) this.el.lobby.classList.add('hidden');
    this.el.results.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    if (this.el.powerups) this.el.powerups.innerHTML = '';
    if (this.el.pickupToast) {
      this.el.pickupToast.classList.add('hidden');
      this.el.pickupToast.textContent = '';
    }
    if (this.el.loading) this.el.loading.classList.remove('hidden');
    this._setLoadingProgress(0.06, 'Building Crumbltown…');
  }

  _beginCountdown() {
    if (this.el.loading) this.el.loading.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    if (this.el.teamScores) {
      this.el.teamScores.classList.toggle('hidden', this.world.mode !== 'teams');
    }
    this.state = 'countdown';
    // Countdown handoffs need the world even before the first playing snap.
    if (this.world && this.world.online && this.online) this.online.attachWorld(this.world);
    this._countdown = this._matchCfg ? 1.85 : 3.15;
    if (this._pendingFallbackToast && this.el.pickupToast) {
      this._toastText = this._pendingFallbackToast;
      this._toastUntil = performance.now() + 4500;
      this.el.pickupToast.textContent = this._pendingFallbackToast;
      this.el.pickupToast.classList.remove('hidden');
      this._pendingFallbackToast = '';
    }
    if (this.el.callout) {
      const startNum = String(Math.ceil(this._countdown));
      this.el.callout.textContent = startNum;
      this.el.callout.classList.remove('hidden');
      this._calloutHtml = startNum;
    }
    this._updateHud();
    this.sfx.ui();

    const touch =
      matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    if (touch) {
      this.el.touchHint.classList.remove('hidden');
      setTimeout(() => this.el.touchHint.classList.add('hidden'), 2800);
    }
  }

  _applyMatchResults(results) {
    if (!results || !Array.isArray(results.holes)) return;
    for (let i = 0; i < results.holes.length; i++) {
      const row = results.holes[i];
      const sid = row[0];
      const score = row[1] | 0;
      const alive = row[2] === 1;
      const name = row[3];
      let h = sid ? this.world.holeBySid(sid) : null;
      if (!h && name) h = this.world.holes.find((x) => x.name === name) || null;
      if (!h) continue;
      h.score = score;
      h.alive = alive;
    }
    if (typeof results.left === 'number') this.world.timeLeft = results.left;
    this.world.running = false;
  }

  endRound() {
    if (this.state === 'results') return;
    // A designated host still in resume grace / paused must not finalize a stale local clock.
    if (
      this.world.online &&
      this.online &&
      this.online.isHost &&
      !this.online.isAuthoritativeHost
    ) {
      return;
    }
    this.state = 'results';
    this.world.running = false;
    this.el.hud.classList.add('hidden');
    if (this.el.callout) this.el.callout.classList.add('hidden');
    if (this.el.pickupToast) this.el.pickupToast.classList.add('hidden');
    if (this.el.loading) this.el.loading.classList.add('hidden');
    this.el.results.classList.remove('hidden');

    let board;
    if (this._pendingMatchResults && Array.isArray(this._pendingMatchResults.holes) && this._pendingMatchResults.holes.length) {
      const localSid = this.online ? this.online.sid : '';
      board = this._pendingMatchResults.holes.map((row) => ({
        id: 0,
        sid: row[0] || '',
        name: row[3] || 'Player',
        score: row[1] | 0,
        radius: 0,
        alive: row[2] === 1,
        isPlayer: !!localSid && row[0] === localSid,
        team: row[4] != null ? row[4] : -1,
      }));
    } else {
      board = this.world.leaderboard();
    }
    const you = board.findIndex((e) => e.isPlayer);
    const place = you < 0 ? board.length : you + 1;
    const ordinalLabel = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : `${place}th`;
    if (this.world.mode === 'teams') {
      const ts = this.world.teamScores();
      const myTeam = this.world.player ? this.world.player.team : 0;
      const winTeam = ts.red === ts.blue ? -1 : ts.red > ts.blue ? 0 : 1;
      const label = winTeam < 0
        ? `Tie game — Red ${ts.red} vs Blue ${ts.blue}!`
        : winTeam === myTeam
          ? `${winTeam === 0 ? 'Red' : 'Blue'} Team wins (${ts.red} – ${ts.blue})!`
          : `${winTeam === 0 ? 'Red' : 'Blue'} Team took it (${ts.red} – ${ts.blue}) · You placed ${ordinalLabel}.`;
      this.el.resultsRank.textContent = label;
    } else {
      this.el.resultsRank.textContent =
        place === 1
          ? 'You gulped the town — first place!'
          : `You finished ${ordinalLabel} this round.`;
    }
    this._clearSyncWatch();
    if ((this.world.online || this._matchCfg) && this.online && this.online.connected) {
      if (this.online.isAuthoritativeHost) {
        // Only the current-epoch host publishes standings; clients credit those exact results.
        try { this.online.tickHost(1, this.world); } catch {}
        this.online.endMatch({
          left: 0,
          holes: board.map((e) => [e.sid || '', e.score | 0, e.alive ? 1 : 0, e.name, e.team ?? -1]),
        });
      } else if (!this.online.isHost) {
        this.online.leaveSoon(150);
      }
      // Designated-but-not-authoritative (resume grace / paused): wait for the live host's end.
    } else if (this.online) {
      this.online.leave();
    }

    const player = this.world.player;
    const youEntry = board[you];
    const score = youEntry ? youEntry.score : (player ? player.score : 0);
    const gold = player ? player.goldCoins : 0;
    const swallows = Math.max(this.swallows, player ? player.swallows || 0 : 0);
    this.swallows = swallows;
    const dailyWin = place === 1 && claimDailyWin(this.profile.storage);
    const mods = this._activeMods || {};
    const reward = roundReward({
      score,
      place,
      swallows,
      gold,
      dailyWin,
      coinBonusPct: mods.coinBonusPct || 0,
      doubleCoins: !!mods.doubleCoins,
    });
    const before = this.profile.coins;
    this.profile.earn(reward.total);
    this.coinReport.show(reward, before, this.profile.coins);
    this._renderWallet();
    this._renderBoostBars();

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
    this._stepFrame(now, dt, true);
    this.raf = requestAnimationFrame(this._loop);
  }

  /**
   * Shared sim/render step for rAF (visible) and Worker clock (hidden host).
   * @param {number} now
   * @param {number} dt
   * @param {boolean} draw
   */
  _stepFrame(now, dt, draw) {
    if (
      this.online &&
      this.online.phase === 'playing' &&
      (this.state === 'loading' || this.state === 'countdown' || this.state === 'playing')
    ) {
      this.online.noteLocalFrame();
    }
    if (this.state === 'title' || this.state === 'shop') {
      if (draw) this.renderer.drawBackdrop(dt);
    } else if (this.state === 'lobby') {
      if (draw) this.renderer.drawBackdrop(dt);
      // Spend a few ms per frame pre-building the seeded city so match load stays snappy.
      this._stepLobbyPrebuild(draw ? 5.5 : 12);
    } else if (this.state === 'loading') {
      if (draw) this.renderer.drawBackdrop(dt);
      if (this._loadPhase === 0) {
        // Phase 0: let the loading card paint on screen first, then build world on next tick.
        this._loadPhase = 1;
        this._loadStartedAt = now;
      } else if (this._loadPhase === 1) {
        const hadLobbyWarm =
          this._lobbyPrebuildPhase === 'done' ||
          (this.world.cityPrepared && this._lobbyPrebuildSeed && this._matchCfg && this._lobbyPrebuildSeed === this._matchCfg.seed);
        if (this._matchCfg) {
          const cfg = this._matchCfg;
          // Use live host role — a client may have claimed during loading after the host tabbed away.
          const amHost = !!(this.online && this.online.isHost);
          cfg.isHost = amHost;
          const humans = (cfg.humans || []).map((m) => ({
            ...m,
            isLocal: m.sid === cfg.localSid,
          }));
          if (!humans.some((m) => m.isLocal)) {
            this._returnToTitleWithNotice(
              'Online roster missed this tab — back at the title screen. Try again.',
            );
            return;
          }
          // Reuse lobby-prepared city when the seed matches; only spawn holes/snacks.
          if (this.world.cityPrepared && this.world.seed === cfg.seed) {
            this.world.finalizeRound(this._pendingName, null, {
              online: true,
              isClient: !amHost,
              mode: cfg.mode,
              humans,
              seed: cfg.seed,
            });
          } else {
            this.world.start(this._pendingName, cfg.seed, null, {
              online: true,
              isClient: !amHost,
              mode: cfg.mode,
              humans,
            });
          }
          this._worldReadyForMatch = true;
          // Apply each online human's cosmetics (keyed by sid, never by nickname).
          for (const h of this.world.holes) {
            if (!h.isHuman) continue;
            const hm = humans.find((m) => m.sid === h.sid);
            if (hm) h.cosmetics = { skin: hm.skin || 'classic', rim: hm.rim || 'classic', trail: hm.trail || 'none' };
          }
          // If a live match was already in progress while this tab was hidden during loading,
          // immediately install the latest snapshot/handoff instead of resetting to 2:00 / 0 score.
          if (this.online && this.online.lastSnap) {
            this._installSnapOntoWorld(this.online.lastSnap, humans, amHost);
          }
          if (amHost) this.online.attachWorld(this.world);
        } else {
          this.world.start(this._pendingName, undefined, this._activeMods);
          this._worldReadyForMatch = true;
          if (this.world.player) this.world.player.cosmetics = this.profile.cosmetics();
        }
        this.world.running = false;
        // Lobby already prewarmed sprites: only ground + leftover promotions remain.
        this.renderer.beginPrewarm(this.world);
        this._loadPhase = 2;
        this._loadWasPrewarmed = !!hadLobbyWarm;
        this._setLoadingProgress(hadLobbyWarm ? 0.55 : 0.16, hadLobbyWarm ? 'Laying the streets…' : 'Drawing the town…');
      } else {
        // Larger budget when lobby already did the heavy sprite work.
        const budget = this._loadWasPrewarmed ? (draw ? 10 : 18) : (draw ? 7 : 14);
        const res = this.renderer.stepPrewarm(budget);
        const base = this._loadWasPrewarmed ? 0.55 : 0.16;
        const span = this._loadWasPrewarmed ? 0.45 : 0.84;
        this._setLoadingProgress(base + res.progress * span, res.label);
        if (res.done) {
          if (
            this._matchCfg &&
            this.online &&
            !this.online.lastSnap &&
            (this.online._rejoining || this.online._rejoinPending || Date.now() < (this.online._resumeGraceUntil || 0))
          ) {
            return;
          }
          this._loadMs = now - (this._loadStartedAt || now);
          const liveSnap = this._matchCfg && this.online && this.online.lastSnap;
          if (liveSnap && (liveSnap.run === 1 || liveSnap.left < this.world.roundSeconds - 0.5)) {
            this._enterPlayingFromLiveSnap();
          } else {
            this._beginCountdown();
          }
        }
      }
    } else if (this.state === 'countdown') {
      this._countdown -= dt;
      const n = Math.ceil(this._countdown);
      const text = n > 0 ? String(n) : 'Go!';
      if (this.el.callout && text !== this._calloutHtml) {
        this._calloutHtml = text;
        this.el.callout.textContent = text;
        this.el.callout.classList.remove('hidden');
        if (n > 0 && draw) this.sfx.ui();
      }
      if (this._countdown <= 0) {
        this.state = 'playing';
        this.world.running = true;
        this._calloutHtml = '';
        if (this.el.callout) {
          this.el.callout.classList.add('hidden');
          this.el.callout.textContent = '';
        }
        this._updatePowerups();
        // Immediate snap so clients that finished countdown don't sit on a stale run=0 frame.
        if (this.world.online && this.online.isAuthoritativeHost) {
          try {
            this.online.tickHost(1, this.world);
          } catch {}
        }
      }
      if (draw) this.renderer.draw(this.world, dt, null);
    } else if (this.state === 'playing') {
      const online = this.world.online && this.online;
      const authHost = !!(online && this.online.isAuthoritativeHost);
      if (online && !authHost) {
        // Client, or host still in resume grace / paused: never author a stale epoch.
        if (!this.online.isHost) {
          const steer = this.input.getSteer(this.renderer.camera);
          this.online.tickClientInput(dt, steer);
          if (!this.online.paused) this.world.step(dt);
        }
        // Host in grace: freeze until higher-epoch snaps are applied or grace ends.
      } else {
        if (draw) this.input.applyToHole(this.world.player, this.renderer.camera);
        if (authHost) {
          // Apply remote human steering inputs from clients.
          const nowMs = Date.now();
          for (const h of this.world.holes) {
            if (!h.isHuman || h.isPlayer) continue;
            const inp = this.online.remoteInputs.get(h.sid);
            if (inp && inp.hasTarget && nowMs - inp.at < 2500) {
              h.setTarget(inp.tx, inp.ty);
            } else {
              h.clearTarget();
            }
          }
        }
        if (!(online && this.online.paused)) this.world.step(dt);
        if (authHost) this.online.tickHost(dt, this.world);
      }
      this._hudT -= dt;
      if (this._hudT <= 0 || !this.world.running) {
        this._hudT = 0.2;
        this._updateHud();
      }
      if (!this.world.running) {
        // Online followers wait for the authoritative end broadcast; only the live host finalizes locally.
        if (!(this.world.online && this.online && !this.online.isAuthoritativeHost)) {
          this.endRound();
        }
      }
      if (draw) this.renderer.draw(this.world, dt, this.state === 'playing' ? this.input : null);
    } else if (this.state === 'results') {
      if (draw) this.renderer.draw(this.world, dt, null);
    }

    if (draw && this.showFps) {
      this._fpsT -= dt;
      if (this._fpsT <= 0) {
        this._fpsT = 0.25;
        const r = this.renderer;
        this.el.fps.textContent = `${r.fps} fps · ${r.frameMs.toFixed(1)}ms · ${r.stats.sprites}/${r.stats.objects}`;
      }
    }
  }

  _showPickupToast(type) {
    const el = this.el.pickupToast;
    if (!el) return;
    const text =
      type === 'gold'
        ? 'Gold coin — bonus at results'
        : type === 'magnet'
          ? 'Wide Rim!'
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
      const durMul = (p.mods && p.mods.powerDurMult) || 1;
      const timed = [
        ['magnet', p._magnetUntil],
        ['speed', p._speedUntil],
        ['grow', p._growUntil],
        ['shield', p._shieldUntil],
      ];
      for (const [type, until] of timed) {
        if (until <= t) continue;
        const left = until - t;
        const baseDur = POWERUPS[type].dur * durMul;
        const maxDur =
          type === 'shield' && p.mods && p.mods.startShieldDur
            ? Math.max(baseDur, p.mods.startShieldDur)
            : baseDur;
        const pct = Math.max(0, Math.min(100, (left / maxDur) * 100));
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

    if (this.world.mode === 'teams' && this.el.teamScores) {
      const ts = this.world.teamScores();
      this.el.teamScores.classList.remove('hidden');
      if (this.el.teamRedScore) this.el.teamRedScore.textContent = String(ts.red);
      if (this.el.teamBlueScore) this.el.teamBlueScore.textContent = String(ts.blue);
    }

    const ranked = this.world.leaderboard();
    let board = ranked.slice(0, 6);
    const you = ranked.find((e) => e.isPlayer);
    if (you && !board.includes(you)) board = [...ranked.slice(0, 5), you];
    const html = board
      .map((e) => {
        const cls = e.isPlayer ? ' class="you"' : '';
        const dot = e.team === 0
          ? '<span class="team-dot red"></span>'
          : e.team === 1
            ? '<span class="team-dot blue"></span>'
            : '';
        return `<li${cls}><span class="nm">${dot}${escapeHtml(e.name)}</span><span class="sc">${e.score}</span></li>`;
      })
      .join('');
    if (html !== this._boardHtml) {
      this._boardHtml = html;
      this.el.board.innerHTML = html;
    }

    this._updatePowerups();
    this._updateTierCallouts(p);

    if (this.el.callout && this.state === 'playing') {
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

  /** Celebrate tier jumps: cars ~12–16s, houses ~35–45s for a casual player. */
  _updateTierCallouts(p) {
    if (!p || !p.alive || this.state !== 'playing') return;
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
