import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  ROOM_CHANNEL_PREFIX,
  TEAM_ROOM_CHANNEL_PREFIX,
  ROOM_CAPACITY,
  ROOM_POOL_SIZE,
  JOIN_TIMEOUT_MS,
  JOIN_SETTLE_MS,
  LOBBY_MS,
  LOBBY_REBROADCAST_MS,
  LOBBY_SEEN_TTL_MS,
  START_WATCHDOG_MS,
  START_REQUEST_MS,
  MATCH_HEARTBEAT_MS,
  HOST_SILENCE_MS,
  ELECTION_TICK_MS,
  PEER_LIVE_MS,
  RESUME_GRACE_MS,
  NET,
} from './config.ts';

let _client = null;
function getSupabase() {
  if (_client) return _client;
  _client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      params: { eventsPerSecond: 100 },
    },
  });
  return _client;
}

function makeSid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeNick(raw) {
  const s = String(raw || '').replace(/[^\w \-.]/g, '').trim().slice(0, 14);
  return s || 'Player';
}

/** Disambiguate duplicate nicknames for display; identity always stays on sid. */
export function disambiguateNames(members) {
  const counts = new Map();
  const seen = new Map();
  for (const m of members) {
    const base = sanitizeNick(m.name);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  return members.map((m) => {
    const base = sanitizeNick(m.name);
    if ((counts.get(base) || 0) <= 1) return { ...m, name: base, displayName: base };
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const displayName = n === 1 ? base : `${base}·${n}`;
    return { ...m, name: displayName, displayName, rawName: base };
  });
}

const byJoinOrder = (a, b) =>
  (a.joinedAt - b.joinedAt) || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0);

export class OnlineSession {
  constructor() {
    this.sid = makeSid();
    this.joinedAt = Date.now();
    this.channel = null;
    this.roomIndex = 0;
    this.roomName = '';
    this.mode = 'ffa'; // 'ffa' | 'teams'
    this.phase = 'idle'; // 'idle' | 'joining' | 'lobby' | 'playing'
    this.hostSid = null;
    this.hostEpoch = 0; // bumps on every host change during a match; higher epoch wins
    this.seed = 0;
    this.matchId = '';
    this.startsAt = 0;
    this.teams = {}; // sid -> 0 (Red) | 1 (Blue)
    this.members = []; // [{ sid, name, joinedAt, skin, rim, trail, team }]
    this.remoteInputs = new Map(); // sid -> { tx, ty, hasTarget, dx, dy, at }
    this.lastSnap = null;
    this.profile = null;
    this._lobbyTimer = null;
    this._presencePulse = null;
    this._heartbeatTimer = null;
    this._electionTimer = null;
    this._startPulseTimer = null;
    this._snapAcc = 0;
    this._inputAcc = 0;
    this._lastSentInput = null;
    this._closed = false;
    this._matchHumans = null; // locked roster from start handshake
    this._startPayload = null;
    this._startAcks = new Set();
    this._seen = new Map(); // host only: lobby sid -> { profile, at } from client hellos
    this._heard = new Map(); // match: sid -> { at, hidden } from heartbeats and inputs
    this._lastHostAt = 0;
    this._armed = false; // elections only after the live simulation has been seen once
    this._paused = false;
    this._world = null;
    this._lastElectionTick = 0;
    this._lastStartRequest = 0;
    this._resumeGraceUntil = 0; // while waking, listen for higher-epoch snaps before authoring
    this._lastFrameAt = 0; // last rAF frame timestamp (detects background throttling without visibilitychange)
    this._eatenIds = new Set(); // union of all consumed object ids seen in snaps/handoffs
    this._matchEnded = false;
    this._finalResults = null;
    this._endAcks = new Set();
    this._endResendTimer = null;
    this._endLeaveTimer = null;
    this._terminalSnap = null;
    this._terminalEndTimer = null;
    this._rejoinPending = false;
    this._rejoining = false;
    this._rejoinAttempts = 0;
    this._lastHandoff = null;
    this.endedEpoch = 0; // last epoch that published match results (survives leave for asserts)

    // Callbacks wired by Game
    this.onLobbyUpdate = null;
    this.onMatchStart = null;
    this.onSnapshot = null;
    this.onMatchEnd = null; // graceful end with results → show podium
    this.onDisconnect = null;
    this.onRoleChange = null; // ({ isHost, why }) when this tab gains or loses match authority
    this.onPauseChange = null; // (paused) when no human is visible to run the match
    this.onReject = null; // (message) when the match began without this player
  }

  get isHost() {
    return this.hostSid === this.sid;
  }

  get paused() {
    return this._paused;
  }

  /**
   * True only while this tab may advance the authoritative sim and broadcast snaps/results.
   * Hidden, rAF-throttled, paused, ended, and post-wake grace tabs must not author — prevents split brain.
   */
  get isAuthoritativeHost() {
    return (
      this.isHost &&
      this._isActiveTab() &&
      !this._paused &&
      !this._closed &&
      !this._matchEnded &&
      this.phase === 'playing' &&
      Date.now() >= (this._resumeGraceUntil || 0)
    );
  }

  get connected() {
    return (
      (!!this.channel || this._rejoining || this._rejoinPending) &&
      !this._closed &&
      (this.phase === 'lobby' || this.phase === 'playing')
    );
  }

  _isVisible() {
    return typeof document === 'undefined' || !document.hidden;
  }

  /** True when the tab is visible and its rAF loop has not been frozen by background throttling. */
  _isActiveTab() {
    if (!this._isVisible()) return false;
    if (!this._lastFrameAt) return true;
    return Date.now() - this._lastFrameAt < 1800;
  }

  /** Called from Game._stepFrame so backgrounded tabs whose rAF freezes are detected even without visibilitychange. */
  noteLocalFrame() {
    const now = Date.now();
    const prev = this._lastFrameAt;
    this._lastFrameAt = now;
    if (prev && now - prev > 1200 && this.phase === 'playing' && !this._closed && !this._matchEnded) {
      this.onTabWake();
    }
  }

  onTabWake() {
    if (this._closed || this.phase !== 'playing' || this._matchEnded) return;
    this._resumeGraceUntil = Math.max(this._resumeGraceUntil || 0, Date.now() + RESUME_GRACE_MS);
    if (this._rejoinPending) {
      this._rejoinPlayingChannel();
    } else {
      this._broadcast('sync_req', { sid: this.sid, ep: this.hostEpoch });
    }
    this._sendHeartbeat();
  }

  _broadcast(event, payload) {
    if (!this.channel || this._closed) return;
    try {
      this.channel.send({ type: 'broadcast', event, payload });
    } catch {}
  }

  async join({ nickname = 'Player', mode = 'ffa', skin = 'classic', rim = 'classic', trail = 'none', roomStart = null } = {}) {
    this.leave();
    this._closed = false;
    // Fresh per-tab client id every join — never keyed off nickname.
    this.sid = makeSid();
    this.joinedAt = Date.now();
    this.mode = mode === 'teams' ? 'teams' : 'ffa';
    this.phase = 'joining';
    this.profile = {
      sid: this.sid,
      name: sanitizeNick(nickname),
      joinedAt: this.joinedAt,
      skin,
      rim,
      trail,
    };

    const forcedStart = Number(
      roomStart
      ?? (typeof window !== 'undefined' ? window.__CRUMBLTOWN_ROOM_START__ : 0)
      ?? 0,
    );
    const startIdx = forcedStart > 0 ? forcedStart : 1;
    const prefix = this.mode === 'teams' ? TEAM_ROOM_CHANNEL_PREFIX : ROOM_CHANNEL_PREFIX;

    let lastErr = null;
    const maxTries = forcedStart > 0 ? 3 : Math.min(8, ROOM_POOL_SIZE);
    for (let attempt = 0; attempt < maxTries; attempt++) {
      const idx = startIdx + attempt;
      const roomName = `${prefix}${idx}`;
      try {
        const ok = await this._tryRoom(roomName, idx);
        if (ok) return this._lobbyState();
      } catch (err) {
        lastErr = err;
        // Network/subscription failure: don't spin through 8 rooms — fail fast to offline fallback.
        if (err && err.fatal) throw err;
      }
    }
    throw lastErr || new Error('Could not find an open online room.');
  }

  _tryRoom(roomName, idx) {
    return new Promise((resolve, reject) => {
      const sb = getSupabase();
      const ch = sb.channel(roomName, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.sid },
        },
      });

      let settled = false;
      let observedPlaying = false;
      let receivedLobby = false;

      const fail = (err, fatal = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(settleTimer);
        try { sb.removeChannel(ch); } catch {}
        if (err && fatal) err.fatal = true;
        reject(err);
      };

      let settleTimer = null;
      const timeout = setTimeout(() => {
        fail(new Error('Online connection timed out.'), true);
      }, JOIN_TIMEOUT_MS);

      const finalizeJoin = () => {
        if (settled) return;
        const list = this._readPresence(ch);
        if (list.length > ROOM_CAPACITY) {
          fail(new Error('Room full'), false);
          return;
        }
        if (observedPlaying) {
          fail(new Error('Match already in progress'), false);
          return;
        }
        settled = true;
        clearTimeout(timeout);
        clearTimeout(settleTimer);
        this.channel = ch;
        this.roomIndex = idx;
        this.roomName = roomName;
        this.phase = 'lobby';
        this._syncPresence();
        if (this.isHost && !receivedLobby) {
          this.seed = Math.floor(Math.random() * 1e9) + 1;
          this.startsAt = Date.now() + LOBBY_MS;
          this._assignTeams();
          this._broadcastLobby();
        }
        this._startLobbyLoop();
        this._startPresencePulse();
        if (!this.isHost) this._sendHello();
        resolve(true);
      };

      ch.on('presence', { event: 'sync' }, () => {
        if (this.channel === ch) this._syncPresence();
      });

      ch.on('broadcast', { event: 'lobby' }, ({ payload }) => {
        if (!payload) return;
        receivedLobby = true;
        if (payload.phase === 'playing' && !settled) {
          observedPlaying = true;
          fail(new Error('Match already running'), false);
          return;
        }
        if (this.channel === ch || !settled) {
          this._handleLobbyPayload(payload);
        }
      });

      ch.on('broadcast', { event: 'hello' }, ({ payload }) => {
        if (this.channel !== ch || !this.isHost || this.phase !== 'lobby' || !payload || !payload.sid) return;
        const known = this.members.some((m) => m.sid === payload.sid);
        this._seen.set(payload.sid, {
          profile: {
            sid: payload.sid,
            name: sanitizeNick(payload.name),
            joinedAt: Number(payload.joinedAt) || Date.now(),
            skin: payload.skin || 'classic',
            rim: payload.rim || 'classic',
            trail: payload.trail || 'none',
          },
          at: Date.now(),
        });
        if (!known) this._syncPresence();
      });

      // Dedicated start handshake: pulses, acks, late-join requests, and rejects.
      ch.on('broadcast', { event: 'start' }, ({ payload }) => {
        if (this.channel !== ch || !payload) return;
        if (payload.ack) {
          if (this.isHost && payload.matchId === this.matchId && payload.sid) this._startAcks.add(payload.sid);
          return;
        }
        if (payload.to && payload.to !== this.sid) return;
        if (payload.reject) {
          if (payload.to === this.sid && !this.isHost) this._rejectLate();
          return;
        }
        if (payload.want) {
          if (!this.isHost) return;
          if (this.phase === 'lobby') {
            this._beginMatchAsHost();
          } else if (this.phase === 'playing' && this._startPayload) {
            const inRoster = !!this._matchHumans && this._matchHumans.some((h) => h.sid === payload.from);
            if (inRoster) this._sendStart(this._startPayload);
            else this._sendStart({ to: payload.from, reject: 'late' });
          }
          return;
        }
        if (!this.isHost && this.phase === 'lobby') {
          this._applyStartPayload(payload);
        }
      });

      this._bindMatchEvents(ch);

      ch.subscribe(async (status, err) => {
        if (this._closed) {
          fail(new Error('Session closed'), true);
          return;
        }
        if (status === 'SUBSCRIBED') {
          try {
            await ch.track(this.profile);
          } catch (trackErr) {
            fail(trackErr || new Error('Presence track failed'), true);
            return;
          }
          // Listen long enough for presence to converge so a simultaneous joiner is not elected host alone.
          settleTimer = setTimeout(finalizeJoin, JOIN_SETTLE_MS);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (!settled) {
            fail(err || new Error(`Realtime ${status.toLowerCase()}`), true);
          } else if (this.channel === ch && !this._closed && !this._matchEnded) {
            this._onChannelDrop(ch);
          }
        } else if (status === 'CLOSED' && this.channel === ch && !this._closed && !this._matchEnded) {
          this._onChannelDrop(ch);
        }
      });
    });
  }

  _bindMatchEvents(ch) {
    ch.on('broadcast', { event: 'input' }, ({ payload }) => {
      if (this.channel === ch && this.isHost && payload && payload.sid) {
        this.remoteInputs.set(payload.sid, {
          tx: payload.tx,
          ty: payload.ty,
          hasTarget: !!payload.hasTarget,
          dx: payload.dx || 0,
          dy: payload.dy || 0,
          at: Date.now(),
        });
        this._noteHeard(payload.sid, false);
      }
    });

    ch.on('broadcast', { event: 'hb' }, ({ payload }) => {
      if (this.channel !== ch || !payload || !payload.sid || this._closed) return;
      const peerHidden = !!payload.hidden || payload.active === false;
      this._noteHeard(payload.sid, peerHidden);
      if (this._matchEnded && this._finalResults) {
        this._broadcast('end', this._finalResults);
        return;
      }
      if (this.phase !== 'playing' || payload.h !== payload.sid) return;
      const ep = Number(payload.ep) || 0;
      if (!this._acceptHost(payload.sid, ep)) return;
      if (payload.sid !== this.hostSid || ep !== this.hostEpoch) {
        this._adopt(payload.sid, ep, 'heartbeat');
        if (peerHidden) this._lastHostAt = 0;
      } else if (!peerHidden && (!this._armed || payload.auth)) {
        this._lastHostAt = Date.now();
      }
    });

    ch.on('broadcast', { event: 'snap' }, ({ payload }) => {
      if (this.channel !== ch || !payload || this._closed || this._matchEnded) return;
      if (payload.h) {
        const ep = Number(payload.ep) || 0;
        // Equal/higher epoch from another sid steps us down (lowest sid wins ties).
        if (!this._acceptHost(payload.h, ep)) return;
        if (payload.h !== this.hostSid || ep !== this.hostEpoch) {
          this._adopt(payload.h, ep, 'snap');
        } else {
          this._lastHostAt = Date.now();
          // A live author is back — clear the "no visible human" pause on followers.
          if (!this.isHost) this._setPaused(false);
        }
        this._armed = true;
      }
      // After a possible step-down, only non-authors apply the snap to the local world.
      if (this.isAuthoritativeHost) return;
      this._recordSnapEaten(payload);
      this.lastSnap = payload;
      this.onSnapshot?.(payload, this._matchHumans);
      if (!this.isHost && payload.run === 0 && typeof payload.left === 'number' && payload.left <= 0) {
        this._onTerminalSnap(payload);
      }
    });

    ch.on('broadcast', { event: 'handoff' }, ({ payload }) => {
      if (this.channel !== ch || !payload || this.phase !== 'playing' || this._closed || this._matchEnded) return;
      const ep = Number(payload.ep) || 0;
      if (!payload.to || !this._acceptHost(payload.to, ep)) return;
      // Already the host at this epoch (even if hidden or in resume grace): never overwrite our
      // live world with an older same-epoch handoff.
      if (this.isHost && ep === this.hostEpoch && payload.to === this.sid) return;
      this._recordSnapEaten(payload);
      // Apply full hole state before adopting so a new host inherits scores/sizes.
      if (!payload.pre && Array.isArray(payload.holes)) {
        this.lastSnap = payload;
        if (!this.isAuthoritativeHost || payload.to === this.sid) {
          this.onSnapshot?.(payload, this._matchHumans);
        }
      }
      this._adopt(payload.to, ep, 'handoff');
    });

    ch.on('broadcast', { event: 'claim' }, ({ payload }) => {
      if (this.channel !== ch || !payload || this.phase !== 'playing' || this._closed || this._matchEnded) return;
      const ep = Number(payload.ep) || 0;
      if (this._acceptHost(payload.from, ep)) this._adopt(payload.from, ep, 'claim');
    });

    ch.on('broadcast', { event: 'sync_req' }, ({ payload }) => {
      if (this.channel !== ch || !payload || !payload.sid || payload.sid === this.sid || this._closed) return;
      if (this._matchEnded && this._finalResults) {
        this._broadcast('end', this._finalResults);
        return;
      }
      if (this.phase !== 'playing') return;
      const reqEp = Number(payload.ep) || 0;
      if (this.isAuthoritativeHost && this._world) {
        this._broadcast('snap', this._buildSnap(this._world, { includeEaten: true }));
      } else if (
        this._lastHandoff &&
        this._lastHandoff.to === payload.sid &&
        (Number(this._lastHandoff.ep) || 0) >= reqEp
      ) {
        this._broadcast('handoff', this._lastHandoff);
      }
    });

    ch.on('broadcast', { event: 'end' }, ({ payload }) => {
      if (this.channel !== ch || !payload) return;
      if (payload.ack) {
        if (this._matchEnded && payload.sid) {
          this._endAcks.add(payload.sid);
          this._maybeFinishEndTeardown();
        }
        return;
      }
      if (payload.req) {
        if (this._matchEnded && this._finalResults) {
          this._broadcast('end', this._finalResults);
        }
        return;
      }
      if (payload.results) {
        // Only the current-epoch host's results count — ignore stale split-brain endings.
        const ep = Number(payload.ep) || 0;
        const from = payload.h || payload.from || '';
        if (ep < this.hostEpoch) return;
        if (from && !this._acceptHost(from, ep)) return;
        clearTimeout(this._terminalEndTimer);
        this._terminalEndTimer = null;
        this._terminalSnap = null;
        if (from) this._adopt(from, Math.max(ep, this.hostEpoch), 'end');
        else if (ep > this.hostEpoch) this.hostEpoch = ep;
        this.endedEpoch = Math.max(this.endedEpoch, ep, this.hostEpoch);
        this._matchEnded = true;
        this._broadcast('end', { ack: true, sid: this.sid, ep: this.endedEpoch });
        this.onMatchEnd?.(payload);
        return;
      }
      if (payload.reason) this.onDisconnect?.(payload.reason);
    });
  }

  _recordSnapEaten(payload) {
    if (!payload) return;
    if (Array.isArray(payload.eaten)) {
      for (let i = 0; i < payload.eaten.length; i++) this._eatenIds.add(payload.eaten[i]);
    }
    if (Array.isArray(payload.falls)) {
      for (let i = 0; i < payload.falls.length; i++) {
        const id = payload.falls[i] && payload.falls[i][0];
        if (id != null) this._eatenIds.add(id);
      }
    }
  }

  _onTerminalSnap(payload) {
    this._terminalSnap = payload;
    this._broadcast('end', { req: true, sid: this.sid });
    if (this._terminalEndTimer || this._matchEnded) return;
    this._terminalEndTimer = setTimeout(() => {
      this._terminalEndTimer = null;
      if (this._closed || this._matchEnded || !this._terminalSnap) return;
      const snap = this._terminalSnap;
      const ep = Number(snap.ep) || 0;
      if (ep < this.hostEpoch) return;
      // Host already dropped after sending the terminal snapshot; finalize from that authoritative snapshot.
      const holes = Array.isArray(snap.holes)
        ? snap.holes.map((row) => {
            const sid = row[1] || '';
            const hm = (this._matchHumans || []).find((m) => m.sid === sid);
            const wh = this._world && (sid ? this._world.holeBySid(sid) : this._world.holeById(row[0]));
            return [sid, (row[8] | 0), row[9] === 1 ? 1 : 0, (hm && hm.name) || (wh && wh.name) || 'Player'];
          })
        : [];
      this.endedEpoch = Math.max(this.endedEpoch, ep, this.hostEpoch);
      this._matchEnded = true;
      this.onMatchEnd?.({
        reason: 'Match finished.',
        results: { left: 0, holes },
        ep: this.endedEpoch,
        h: snap.h || this.hostSid || '',
      });
    }, 3500);
  }

  _onChannelDrop(ch) {
    if (this.phase !== 'playing') {
      this.onDisconnect?.('Lost connection to online room.');
      return;
    }
    if (this.channel === ch) this.channel = null;
    try { getSupabase().removeChannel(ch); } catch {}
    // Hidden tabs frequently lose their WebSocket under Chrome throttling — wait until wake to rejoin.
    if (!this._isVisible()) {
      this._rejoinPending = true;
      return;
    }
    this._rejoinPlayingChannel();
  }

  _rejoinPlayingChannel() {
    if (this._closed || this._matchEnded || this.phase !== 'playing' || this._rejoining || !this.roomName) return;
    if (this._rejoinAttempts >= 3) {
      this.onDisconnect?.('Lost connection to online room.');
      return;
    }
    this._rejoining = true;
    this._rejoinPending = false;
    this._rejoinAttempts++;
    this._resumeGraceUntil = Math.max(this._resumeGraceUntil || 0, Date.now() + RESUME_GRACE_MS);

    const sb = getSupabase();
    const ch = sb.channel(this.roomName, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.sid },
      },
    });
    this._bindMatchEvents(ch);
    ch.subscribe(async (status) => {
      if (this._closed || this._matchEnded) {
        try { sb.removeChannel(ch); } catch {}
        this._rejoining = false;
        return;
      }
      if (status === 'SUBSCRIBED') {
        this.channel = ch;
        this._rejoining = false;
        this._rejoinAttempts = 0;
        try { await ch.track(this.profile); } catch {}
        this._sendHeartbeat();
        this._broadcast('sync_req', { sid: this.sid, ep: this.hostEpoch });
        if (this._terminalSnap) this._broadcast('end', { req: true, sid: this.sid });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this._rejoining = false;
        if (this.channel === ch) this.channel = null;
        try { sb.removeChannel(ch); } catch {}
        if (!this._isVisible()) {
          this._rejoinPending = true;
        } else if (this._rejoinAttempts < 3) {
          setTimeout(() => this._rejoinPlayingChannel(), 600 * this._rejoinAttempts);
        } else {
          this.onDisconnect?.('Lost connection to online room.');
        }
      }
    });
  }

  _startPresencePulse() {
    clearInterval(this._presencePulse);
    // Keep presence alive during long world builds so peers don't vanish mid-handshake.
    this._presencePulse = setInterval(() => {
      if (this._closed || !this.channel || !this.profile) return;
      try {
        this.channel.track({ ...this.profile, pulse: Date.now() });
      } catch {}
    }, 8000);
  }

  _readPresence(ch) {
    const raw = ch ? ch.presenceState() : {};
    const out = [];
    for (const key of Object.keys(raw)) {
      const entries = raw[key];
      if (!entries || !entries.length) continue;
      const p = entries[0];
      out.push({
        sid: p.sid || key,
        name: sanitizeNick(p.name),
        joinedAt: Number(p.joinedAt) || Date.now(),
        skin: p.skin || 'classic',
        rim: p.rim || 'classic',
        trail: p.trail || 'none',
      });
    }
    out.sort(byJoinOrder);
    return out;
  }

  _mergeSeen() {
    const now = Date.now();
    for (const [sid, entry] of this._seen) {
      if (now - entry.at > LOBBY_SEEN_TTL_MS) {
        this._seen.delete(sid);
        continue;
      }
      if (sid === this.sid || this.members.some((m) => m.sid === sid)) continue;
      this.members.push({ ...entry.profile });
    }
  }

  _syncPresence() {
    if (!this.channel) return;
    this.members = this._readPresence(this.channel);
    this._mergeSeen();
    if (!this.members.some((m) => m.sid === this.sid) && this.profile) {
      this.members.push({ ...this.profile });
    }
    this.members.sort(byJoinOrder);
    if (this.phase === 'lobby') {
      this.hostSid = this.members.length ? this.members[0].sid : this.sid;
    }

    if (this.mode === 'teams') {
      if (this.isHost) this._assignTeams();
      for (const m of this.members) {
        m.team = this.teams[m.sid] ?? 0;
      }
    } else {
      for (const m of this.members) m.team = -1;
    }

    if (this.phase === 'lobby') {
      if (this.isHost) {
        if (!this.seed) this.seed = Math.floor(Math.random() * 1e9) + 1;
        if (!this.startsAt) this.startsAt = Date.now() + LOBBY_MS;
        this._broadcastLobby();
      }
      this.onLobbyUpdate?.(this._lobbyState());
    }
  }

  _assignTeams() {
    if (this.mode !== 'teams') return;
    const next = {};
    let red = 0;
    let blue = 0;
    // Keep existing assignments first so nobody flickers teams in lobby.
    for (const m of this.members) {
      if (this.teams[m.sid] === 0 || this.teams[m.sid] === 1) {
        next[m.sid] = this.teams[m.sid];
        if (next[m.sid] === 0) red++; else blue++;
      }
    }
    for (const m of this.members) {
      if (next[m.sid] === undefined) {
        const t = red <= blue ? 0 : 1;
        next[m.sid] = t;
        if (t === 0) red++; else blue++;
      }
    }
    this.teams = next;
  }

  _startLobbyLoop() {
    clearInterval(this._lobbyTimer);
    this._lobbyTimer = setInterval(() => this._lobbyTick(), LOBBY_REBROADCAST_MS);
  }

  _lobbyTick() {
    if (this._closed || !this.channel || this.phase !== 'lobby') return;
    const now = Date.now();
    if (this.isHost) {
      if (this.startsAt && now >= this.startsAt) {
        this._beginMatchAsHost();
        return;
      }
      this._broadcastLobby();
    } else {
      this._sendHello();
      const overdue = this.startsAt && now >= this.startsAt + START_WATCHDOG_MS;
      if (overdue && now - this._lastStartRequest >= START_REQUEST_MS) {
        this._lastStartRequest = now;
        this._broadcast('start', { from: this.sid, want: true });
      }
    }
    this.onLobbyUpdate?.(this._lobbyState());
  }

  _sendHello() {
    if (!this.profile) return;
    this._broadcast('hello', { ...this.profile });
  }

  _broadcastLobby() {
    if (!this.channel || this._closed) return;
    this._broadcast('lobby', {
      h: this.hostSid,
      phase: this.phase,
      startsAt: this.startsAt,
      seed: this.seed,
      mode: this.mode,
      teams: this.teams,
      matchId: this.matchId || '',
    });
  }

  _handleLobbyPayload(p) {
    // Lobby state is only trusted from the presence-elected host. Match hosts move via epochs instead.
    if (this.phase === 'playing') return;
    if (this.members.length) {
      const elected = this.members[0].sid;
      this.hostSid = elected;
      if (p.h && p.h !== elected) return;
      if (this.isHost && p.phase !== 'playing') return;
    } else if (p.h) {
      this.hostSid = p.h;
    }
    if (p.seed) this.seed = p.seed;
    if (p.startsAt) this.startsAt = p.startsAt;
    if (p.mode) this.mode = p.mode;
    if (p.teams) this.teams = { ...p.teams };
    if (p.matchId) this.matchId = p.matchId;
    for (const m of this.members) {
      m.team = this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1;
    }

    if (this.phase === 'lobby') {
      this.onLobbyUpdate?.(this._lobbyState());
    }
  }

  requestStart() {
    if (!this.channel || this.phase !== 'lobby') return;
    if (this.isHost) {
      this._beginMatchAsHost();
    } else {
      this._broadcast('start', { from: this.sid, want: true });
    }
  }

  _beginMatchAsHost() {
    if (this.phase !== 'lobby' || !this.isHost) return;
    // Re-read presence right before locking the roster so late joiners aren't dropped.
    this._syncPresence();
    if (!this.members.some((m) => m.sid === this.sid) && this.profile) {
      this.members.push({ ...this.profile });
      this.members.sort(byJoinOrder);
    }
    this._assignTeams();
    for (const m of this.members) {
      m.team = this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1;
    }
    if (!this.seed) this.seed = Math.floor(Math.random() * 1e9) + 1;
    this.matchId = `${this.seed.toString(36)}-${this.sid.slice(0, 4)}`;
    this.phase = 'playing';
    this.startsAt = Date.now();
    this.hostEpoch = 0;
    this._resetMatchRuntime();
    clearInterval(this._lobbyTimer);
    this._seen.clear();

    const humans = disambiguateNames(this.members).map((m) => ({
      sid: m.sid,
      name: m.displayName || m.name,
      joinedAt: m.joinedAt,
      skin: m.skin || 'classic',
      rim: m.rim || 'classic',
      trail: m.trail || 'none',
      team: this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1,
    }));
    this._matchHumans = humans;
    this._heard.clear();
    this._lastHostAt = Date.now();

    const payload = {
      from: this.sid,
      matchId: this.matchId,
      seed: this.seed,
      mode: this.mode,
      hostSid: this.hostSid,
      teams: { ...this.teams },
      humans,
    };
    this._startPayload = payload;
    this._startAcks = new Set();
    this._sendStart(payload);
    // Retransmit until every human acks or a few pulses have gone out.
    let pulses = 0;
    clearInterval(this._startPulseTimer);
    this._startPulseTimer = setInterval(() => {
      pulses++;
      const waiting = this._matchHumans.some((h) => h.sid !== this.sid && !this._startAcks.has(h.sid));
      if (this._closed || this.phase !== 'playing' || !waiting || pulses >= 8) {
        clearInterval(this._startPulseTimer);
        this._startPulseTimer = null;
        return;
      }
      this._sendStart(payload);
    }, 180);

    this._broadcastLobby();
    this._startMatchTimers();
    this.onMatchStart?.(this._matchConfig());
  }

  _sendStart(payload) {
    this._broadcast('start', payload);
  }

  _applyStartPayload(payload) {
    if (!payload || this.phase !== 'lobby') return;
    if (!payload.seed || !Array.isArray(payload.humans) || !payload.humans.length) return;
    // Not on the locked roster: stay in the lobby; the start watchdog will ask the host again.
    if (!payload.humans.some((h) => h.sid === this.sid)) return;
    this.seed = payload.seed;
    this.matchId = payload.matchId || '';
    this.mode = payload.mode === 'teams' ? 'teams' : 'ffa';
    this.hostSid = payload.hostSid || this.hostSid;
    this.hostEpoch = 0;
    this._resetMatchRuntime();
    if (payload.teams) this.teams = { ...payload.teams };
    this._matchHumans = payload.humans.map((h) => ({
      sid: h.sid,
      name: h.name,
      joinedAt: h.joinedAt || 0,
      skin: h.skin || 'classic',
      rim: h.rim || 'classic',
      trail: h.trail || 'none',
      team: this.mode === 'teams' ? (h.team === 1 ? 1 : 0) : -1,
    }));
    this.phase = 'playing';
    this._lastHostAt = Date.now();
    clearInterval(this._lobbyTimer);
    this._startMatchTimers();
    this._broadcast('start', { ack: true, sid: this.sid, matchId: this.matchId });
    this.onMatchStart?.(this._matchConfig());
  }

  _rejectLate() {
    const cb = this.onReject;
    this.leave();
    cb?.('The match started just before you joined — press Quick Play again.');
  }

  _resetMatchRuntime() {
    this.endedEpoch = 0;
    this._matchEnded = false;
    this._finalResults = null;
    this._endAcks.clear();
    clearInterval(this._endResendTimer);
    clearTimeout(this._endLeaveTimer);
    clearTimeout(this._terminalEndTimer);
    this._endResendTimer = null;
    this._endLeaveTimer = null;
    this._terminalEndTimer = null;
    this._terminalSnap = null;
    this._eatenIds.clear();
    this._resumeGraceUntil = 0;
    this._lastFrameAt = Date.now();
    this._rejoinPending = false;
    this._rejoining = false;
    this._rejoinAttempts = 0;
    this._lastHandoff = null;
    this.lastSnap = null;
    this._world = null;
  }

  _startMatchTimers() {
    clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = setInterval(() => this._sendHeartbeat(), MATCH_HEARTBEAT_MS);
    clearInterval(this._electionTimer);
    this._electionTimer = setInterval(() => this._electionTick(), ELECTION_TICK_MS);
    this._lastElectionTick = Date.now();
    this._sendHeartbeat();
  }

  _sendHeartbeat() {
    if (this._closed || !this.channel || this.phase !== 'playing' || this._paused) return;
    this._broadcast('hb', {
      sid: this.sid,
      h: this.hostSid,
      ep: this.hostEpoch,
      hidden: !this._isVisible(),
      active: this._isActiveTab(),
      auth: this.isAuthoritativeHost,
    });
  }

  _noteHeard(sid, hidden) {
    const prev = this._heard.get(sid);
    const isHidden = hidden === undefined ? (prev ? prev.hidden : false) : !!hidden;
    this._heard.set(sid, { at: Date.now(), hidden: isHidden });
  }

  /** Visible, recently-heard humans in roster order (sorted by sid); includes self when active. */
  _candidates() {
    const now = Date.now();
    const out = [];
    if (this._isActiveTab()) out.push(this.sid);
    for (const h of this._matchHumans || []) {
      if (h.sid === this.sid) continue;
      const info = this._heard.get(h.sid);
      if (!info || info.hidden || now - info.at > PEER_LIVE_MS) continue;
      out.push(h.sid);
    }
    return out.sort();
  }

  /** Epoch-ordered host acceptance; equal epochs resolve to the lowest sid so concurrent claims converge. */
  _acceptHost(sid, ep) {
    if (!sid) return false;
    if (ep > this.hostEpoch) return true;
    if (ep < this.hostEpoch) return false;
    return !this.hostSid || sid === this.hostSid || sid < this.hostSid;
  }

  _adopt(sid, ep, why) {
    const wasHost = this.isHost;
    this.hostSid = sid;
    this.hostEpoch = ep;
    this._lastHostAt = Date.now();
    this._armed = true;
    // Stepping down always clears pause so a client can follow the new host.
    // Gaining host while hidden/throttled stays paused until an active tab resumes.
    if (sid === this.sid) {
      if (!this._isActiveTab()) {
        this._setPaused(true);
      } else if (Date.now() >= (this._resumeGraceUntil || 0)) {
        this._setPaused(false);
      }
    } else {
      this._setPaused(false);
      this._resumeGraceUntil = 0;
    }
    if (wasHost !== this.isHost) this.onRoleChange?.({ isHost: this.isHost, why });
  }

  _setPaused(paused) {
    if (this._paused === paused) return;
    this._paused = paused;
    this.onPauseChange?.(paused);
  }

  /** Keep a world ref once the local sim exists so countdown/loading handoffs can carry full state. */
  attachWorld(world) {
    if (world) this._world = world;
  }

  /** Lowest other human on the locked roster — used when peers look "hidden" in our stale _heard map. */
  _rosterYieldTarget() {
    const others = (this._matchHumans || [])
      .map((h) => h.sid)
      .filter((s) => s && s !== this.sid)
      .sort();
    return others[0] || null;
  }

  /** Bump epoch, broadcast authority + optional full state, adopt next as host. */
  _transferHost(next, why = 'handoff') {
    if (!next || next === this.sid) return false;
    if (Date.now() < (this._resumeGraceUntil || 0)) return false;
    const ep = this.hostEpoch + 1;
    let payload;
    if (this._world) {
      payload = {
        ...this._buildSnap(this._world, { includeEaten: true }),
        from: this.sid,
        to: next,
        ep,
      };
    } else if (this.lastSnap && Array.isArray(this.lastSnap.holes)) {
      // Forward the latest live snapshot if we were still loading when hidden again.
      payload = {
        ...this.lastSnap,
        eaten: Array.from(this._eatenIds),
        from: this.sid,
        to: next,
        ep,
      };
    } else {
      payload = {
        from: this.sid,
        to: next,
        ep,
        pre: true,
        matchId: this.matchId,
        seed: this.seed,
        h: this.sid,
      };
    }
    this._lastHandoff = payload;
    this._broadcast('handoff', payload);
    this._adopt(next, ep, why);
    return true;
  }

  _claimHost() {
    const ep = this.hostEpoch + 1;
    this._adopt(this.sid, ep, 'claim');
    this._broadcast('claim', { from: this.sid, ep });
    this._sendHeartbeat();
  }

  /** Visible candidate with no live host: claim so loading/countdown matches survive a tab-away. */
  claimIfCandidate() {
    if (this._closed || this._matchEnded || this.phase !== 'playing' || this.isHost) return false;
    if (!this._isActiveTab()) return false;
    if (Date.now() < (this._resumeGraceUntil || 0)) return false;
    const cands = this._candidates();
    if (cands[0] !== this.sid) return false;
    this._claimHost();
    return true;
  }

  /**
   * Hidden/throttled designated host: prefer a visible peer; otherwise yield to the roster target
   * with full state so a waking tab is not left authoring a stale epoch. Never transfer during
   * resume grace (local state may still be stale).
   */
  _handOffOrPause({ forceRosterYield = false } = {}) {
    if (!this.isHost || this._matchEnded) return;
    if (Date.now() < (this._resumeGraceUntil || 0)) {
      this._setPaused(true);
      return;
    }
    const visibleOthers = this._candidates().filter((s) => s !== this.sid);
    let next = visibleOthers[0] || null;
    if (!next && forceRosterYield) next = this._rosterYieldTarget();
    if (next) {
      this._transferHost(next, forceRosterYield && !visibleOthers.length ? 'yield' : 'handoff');
      return;
    }
    this._setPaused(true);
  }

  _electionTick() {
    if (this._closed || this._matchEnded || !this.channel || this.phase !== 'playing') return;
    const now = Date.now();
    if (this.isHost) {
      this._lastElectionTick = now;
      if (!this._isActiveTab()) {
        // Timer path: only hand to someone we can see as active (no hidden↔hidden bounce).
        this._handOffOrPause({ forceRosterYield: false });
      } else if (now >= (this._resumeGraceUntil || 0) && this._paused) {
        this._setPaused(false);
      }
      return;
    }
    const gap = this._lastElectionTick ? now - this._lastElectionTick : 0;
    this._lastElectionTick = now;
    // After the live sim is armed, a long local stall (load hitch) must not look like host silence.
    // Before the first snap, do NOT reset the silence clock — a host who tabbed away during
    // loading never sends snaps, and the visible client must claim within ~2s.
    if (this._armed && gap > ELECTION_TICK_MS * 4) {
      this._lastHostAt = now;
      return;
    }
    if (now < (this._resumeGraceUntil || 0)) return;
    if (now - this._lastHostAt < HOST_SILENCE_MS) return;
    const cands = this._candidates();
    if (!cands.length) {
      this._setPaused(true);
      return;
    }
    if (cands[0] === this.sid) this._claimHost();
  }

  /**
   * Visibility edge:
   * - Going hidden: host must hand off (or roster-yield) so authority leaves this tab.
   * - Becoming visible: resume grace — listen for higher-epoch / other-host snaps before authoring.
   */
  onVisibilityChange() {
    if (this._closed || this._matchEnded || this.phase !== 'playing') return;
    if (!this._isVisible()) {
      if (this.isHost) this._handOffOrPause({ forceRosterYield: true });
      this._sendHeartbeat();
      return;
    }
    this._lastFrameAt = Date.now();
    this._resumeGraceUntil = Date.now() + RESUME_GRACE_MS;
    if (this._rejoinPending) {
      this._rejoinPlayingChannel();
    } else {
      this._broadcast('sync_req', { sid: this.sid, ep: this.hostEpoch });
    }
    this._electionTick();
    this._sendHeartbeat();
  }

  _lobbyState() {
    const secsLeft = this.startsAt ? Math.max(0, Math.ceil((this.startsAt - Date.now()) / 1000)) : Math.ceil(LOBBY_MS / 1000);
    const named = disambiguateNames(this.members);
    return {
      roomIndex: this.roomIndex,
      roomName: this.roomName,
      mode: this.mode,
      isHost: this.isHost,
      hostSid: this.hostSid,
      sid: this.sid,
      seed: this.seed || 0,
      secsLeft,
      capacity: ROOM_CAPACITY,
      members: named.map((m) => ({
        ...m,
        name: m.displayName || m.name,
        team: this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1,
      })),
    };
  }

  _matchConfig() {
    const humans = this._matchHumans
      ? this._matchHumans.map((m) => ({ ...m }))
      : disambiguateNames(this.members).map((m) => ({
          sid: m.sid,
          name: m.displayName || m.name,
          joinedAt: m.joinedAt,
          skin: m.skin || 'classic',
          rim: m.rim || 'classic',
          trail: m.trail || 'none',
          team: this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1,
        }));
    return {
      seed: this.seed || 1,
      mode: this.mode,
      isHost: this.isHost,
      localSid: this.sid,
      matchId: this.matchId,
      roomIndex: this.roomIndex,
      humans,
    };
  }

  _buildSnap(world, { includeEaten = false } = {}) {
    const holes = world.holes.map((h) => [
      h.id,
      h.sid || '',
      Math.round(h.x * 10) / 10,
      Math.round(h.y * 10) / 10,
      Math.round(h.vx * 10) / 10,
      Math.round(h.vy * 10) / 10,
      Math.round(h.radius * 100) / 100,
      Math.round(h.targetRadius * 100) / 100,
      Math.round(h.score),
      h.alive ? 1 : 0,
      Math.round((h.respawnTimer || 0) * 100) / 100,
      h.team,
      h._magnetUntil > world.time ? Math.round((h._magnetUntil - world.time) * 10) / 10 : 0,
      h._speedUntil > world.time ? Math.round((h._speedUntil - world.time) * 10) / 10 : 0,
      h._shieldUntil > world.time ? Math.round((h._shieldUntil - world.time) * 10) / 10 : 0,
    ]);

    const falls = world._netFallDelta.splice(0);
    const pickups = world.pickups.map((p) => [
      p.id,
      Math.round(p.x),
      Math.round(p.y),
      p.type,
      p.alive ? 1 : 0,
    ]);

    const snap = {
      t: Math.round(world.time * 100) / 100,
      left: Math.round(world.timeLeft * 100) / 100,
      run: world.running ? 1 : 0,
      matchId: this.matchId,
      h: this.sid,
      ep: this.hostEpoch,
      holes,
      falls,
      pickups,
    };
    if (includeEaten) {
      const eaten = new Set(this._eatenIds);
      if (Array.isArray(world._netAllEaten)) {
        for (let i = 0; i < world._netAllEaten.length; i++) eaten.add(world._netAllEaten[i]);
      }
      if (eaten.size) snap.eaten = Array.from(eaten);
    }
    return snap;
  }

  /** Host: called each frame; broadcasts ~15 Hz world snapshots to clients. */
  tickHost(dt, world) {
    if (!this.connected || !this.isAuthoritativeHost) return;
    this._world = world;
    this._snapAcc += dt * 1000;
    if (this._snapAcc < NET.SNAP_MS) return;
    this._snapAcc = 0;
    this._broadcast('snap', this._buildSnap(world));
  }

  /** Client: sends steering input to host at ~15 Hz (with 250ms heartbeat). */
  tickClientInput(dt, steer) {
    if (!this.connected || this.isHost || this.phase !== 'playing') return;
    this._inputAcc += dt * 1000;
    const prev = this._lastSentInput;
    const changed = !prev
      || prev.hasTarget !== steer.hasTarget
      || Math.hypot((steer.tx || 0) - (prev.tx || 0), (steer.ty || 0) - (prev.ty || 0)) > 6
      || Math.hypot((steer.dx || 0) - (prev.dx || 0), (steer.dy || 0) - (prev.dy || 0)) > 0.08;
    const due = (changed && this._inputAcc >= NET.INPUT_MS) || this._inputAcc >= NET.INPUT_HEARTBEAT_MS;
    if (!due) return;
    this._inputAcc = 0;
    this._lastSentInput = { ...steer };
    this._broadcast('input', {
      sid: this.sid,
      tx: Math.round(steer.tx || 0),
      ty: Math.round(steer.ty || 0),
      hasTarget: !!steer.hasTarget,
      dx: Math.round((steer.dx || 0) * 100) / 100,
      dy: Math.round((steer.dy || 0) * 100) / 100,
    });
  }

  /**
   * Graceful match end: broadcast final scores with retry/ack so throttled or waking followers
   * reliably receive the authoritative results before the channel closes.
   */
  endMatch(results) {
    // Only the current-epoch author may publish final standings — blocks split-brain podiums.
    if (this.channel && !this._closed && this.isAuthoritativeHost) {
      this._matchEnded = true;
      this.endedEpoch = this.hostEpoch;
      this._endAcks.clear();
      this._finalResults = {
        reason: 'Match finished.',
        results: results || null,
        ep: this.hostEpoch,
        h: this.sid,
      };
      this._broadcast('end', this._finalResults);
      const others = (this._matchHumans || []).filter((h) => h.sid && h.sid !== this.sid);
      const ch = this.channel;
      if (!others.length) {
        this._endLeaveTimer = setTimeout(() => {
          if (this.channel === ch) this.leave();
        }, 180);
        return;
      }
      clearInterval(this._endResendTimer);
      clearTimeout(this._endLeaveTimer);
      let pulses = 0;
      this._endResendTimer = setInterval(() => {
        pulses++;
        if (this._closed || this.channel !== ch || pulses >= 6) {
          clearInterval(this._endResendTimer);
          this._endResendTimer = null;
          return;
        }
        this._broadcast('end', this._finalResults);
      }, 350);
      this._endLeaveTimer = setTimeout(() => {
        if (this.channel === ch) this.leave();
      }, 3200);
      return;
    }
    this.leave();
  }

  _maybeFinishEndTeardown() {
    if (!this._matchEnded || this._closed) return;
    const others = (this._matchHumans || []).filter((h) => h.sid && h.sid !== this.sid);
    if (others.every((h) => this._endAcks.has(h.sid))) {
      const ch = this.channel;
      clearInterval(this._endResendTimer);
      clearTimeout(this._endLeaveTimer);
      this._endResendTimer = null;
      this._endLeaveTimer = setTimeout(() => {
        if (this.channel === ch) this.leave();
      }, 150);
    }
  }

  /** Brief delay before leave so an outbound end-ack can flush on the socket. */
  leaveSoon(ms = 150) {
    const ch = this.channel;
    if (!ch || this._closed) {
      this.leave();
      return;
    }
    clearTimeout(this._endLeaveTimer);
    this._endLeaveTimer = setTimeout(() => {
      if (this.channel === ch) this.leave();
    }, ms);
  }

  /** Tell peers why this session is ending, then leave. */
  endSession(reason) {
    if (this.channel && !this._closed && this.isHost) {
      try {
        this.channel.send({
          type: 'broadcast',
          event: 'end',
          payload: { reason: reason || 'Host ended the session.' },
        });
      } catch {}
    }
    this.leave();
  }

  leave() {
    this._closed = true;
    clearInterval(this._lobbyTimer);
    clearInterval(this._presencePulse);
    clearInterval(this._heartbeatTimer);
    clearInterval(this._electionTimer);
    clearInterval(this._startPulseTimer);
    clearInterval(this._endResendTimer);
    clearTimeout(this._endLeaveTimer);
    clearTimeout(this._terminalEndTimer);
    this._lobbyTimer = null;
    this._presencePulse = null;
    this._heartbeatTimer = null;
    this._electionTimer = null;
    this._startPulseTimer = null;
    this._endResendTimer = null;
    this._endLeaveTimer = null;
    this._terminalEndTimer = null;
    if (this.channel) {
      try {
        const sb = getSupabase();
        sb.removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    this.phase = 'idle';
    this.hostSid = null;
    this.hostEpoch = 0;
    this.seed = 0;
    this.matchId = '';
    this.startsAt = 0;
    this.teams = {};
    this.members = [];
    this._matchHumans = null;
    this._startPayload = null;
    this._startAcks = new Set();
    this._seen.clear();
    this._heard.clear();
    this._lastHostAt = 0;
    this._armed = false;
    this._world = null;
    this._lastElectionTick = 0;
    this._resumeGraceUntil = 0;
    this._lastFrameAt = 0;
    this._eatenIds.clear();
    this._matchEnded = false;
    this._finalResults = null;
    this._endAcks.clear();
    this._terminalSnap = null;
    this._rejoinPending = false;
    this._rejoining = false;
    this._rejoinAttempts = 0;
    this._lastHandoff = null;
    this.remoteInputs.clear();
    this.lastSnap = null;
    this._setPaused(false);
  }
}
