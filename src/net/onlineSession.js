import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  ROOM_CHANNEL_PREFIX,
  TEAM_ROOM_CHANNEL_PREFIX,
  ROOM_CAPACITY,
  ROOM_POOL_SIZE,
  JOIN_TIMEOUT_MS,
  LOBBY_MS,
  LOBBY_REBROADCAST_MS,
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
    this.seed = 0;
    this.matchId = '';
    this.startsAt = 0;
    this.teams = {}; // sid -> 0 (Red) | 1 (Blue)
    this.members = []; // [{ sid, name, joinedAt, skin, rim, trail, team }]
    this.remoteInputs = new Map(); // sid -> { tx, ty, hasTarget, dx, dy, at }
    this.lastSnap = null;
    this._lobbyTimer = null;
    this._startRetryTimer = null;
    this._presencePulse = null;
    this._snapAcc = 0;
    this._inputAcc = 0;
    this._lastSentInput = null;
    this._closed = false;
    this._matchHumans = null; // locked roster from start handshake
    this._lastPresencePump = 0;
    this._lastLobbyPump = 0;
    this._startPayload = null;
    this._startPulses = 0;
    this._lastStartPump = 0;

    // Callbacks wired by Game
    this.onLobbyUpdate = null;
    this.onMatchStart = null;
    this.onSnapshot = null;
    this.onMatchEnd = null; // graceful end with results → show podium
    this.onDisconnect = null;
  }

  /**
   * Called by Game's Worker clock while the host tab is hidden.
   * Chrome throttles page timers; this keeps lobby/presence/start pulses alive.
   */
  pumpWhileHidden() {
    if (this._closed || !this.channel) return;
    const now = Date.now();
    if (this.profile && now - this._lastPresencePump >= 8000) {
      this._lastPresencePump = now;
      try {
        this.channel.track({ ...this.profile, pulse: now });
      } catch {}
    }
    if (this.phase === 'lobby' && this.isHost) {
      if (this.startsAt && now >= this.startsAt) {
        this._beginMatchAsHost();
        return;
      }
      if (now - this._lastLobbyPump >= LOBBY_REBROADCAST_MS) {
        this._lastLobbyPump = now;
        this._broadcastLobby();
        this.onLobbyUpdate?.(this._lobbyState());
      }
    }
    if (this._startPayload && this.phase === 'playing' && this._startPulses < 8) {
      if (now - this._lastStartPump >= 200) {
        this._lastStartPump = now;
        this._sendStart(this._startPayload);
        this._startPulses++;
      }
    }
  }

  get isHost() {
    return this.hostSid === this.sid;
  }

  get connected() {
    return !!this.channel && !this._closed && (this.phase === 'lobby' || this.phase === 'playing');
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

      // Dedicated start handshake carries the locked human roster + seed.
      ch.on('broadcast', { event: 'start' }, ({ payload }) => {
        if (this.channel !== ch || !payload) return;
        if (this.isHost && payload.needResync && this.phase === 'playing' && this._matchHumans) {
          // Client missed the first pulses — resend the locked roster.
          this._sendStart({
            from: this.sid,
            matchId: this.matchId,
            seed: this.seed,
            mode: this.mode,
            hostSid: this.hostSid,
            teams: { ...this.teams },
            humans: this._matchHumans,
          });
          return;
        }
        if (this.isHost && this.phase === 'lobby' && payload.from && payload.from !== this.sid) {
          // Non-host requested an early start.
          this._beginMatchAsHost();
          return;
        }
        if (!this.isHost && this.phase === 'lobby') {
          this._applyStartPayload(payload);
        }
      });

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
        }
      });

      ch.on('broadcast', { event: 'snap' }, ({ payload }) => {
        if (this.channel === ch && !this.isHost && payload) {
          this.lastSnap = payload;
          this.onSnapshot?.(payload);
        }
      });

      ch.on('broadcast', { event: 'end' }, ({ payload }) => {
        if (this.channel !== ch || !payload) return;
        if (payload.results) {
          this.onMatchEnd?.(payload);
          return;
        }
        if (payload.reason) this.onDisconnect?.(payload.reason);
      });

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
          // Brief listen window so an existing host's lobby state arrives before electing self.
          settleTimer = setTimeout(finalizeJoin, 520);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          fail(err || new Error(`Realtime ${status.toLowerCase()}`), true);
        } else if (status === 'CLOSED' && this.channel === ch && !this._closed) {
          this.onDisconnect?.('Lost connection to online room.');
        }
      });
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
    out.sort((a, b) => (a.joinedAt - b.joinedAt) || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0));
    return out;
  }

  _syncPresence() {
    if (!this.channel) return;
    const prevHost = this.hostSid;
    this.members = this._readPresence(this.channel);
    if (!this.members.some((m) => m.sid === this.sid) && this.profile) {
      this.members.push({ ...this.profile });
      this.members.sort((a, b) => (a.joinedAt - b.joinedAt) || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0));
    }
    this.hostSid = this.members.length ? this.members[0].sid : this.sid;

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
      } else if (prevHost && prevHost !== this.hostSid) {
        // Host changed; wait for new host's next lobby pulse.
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
    this._lobbyTimer = setInterval(() => {
      if (this._closed || !this.channel) return;
      if (this.phase !== 'lobby') return;
      if (this.isHost) {
        if (this.startsAt && Date.now() >= this.startsAt) {
          this._beginMatchAsHost();
          return;
        }
        this._broadcastLobby();
      }
      this.onLobbyUpdate?.(this._lobbyState());
    }, LOBBY_REBROADCAST_MS);
  }

  _broadcastLobby() {
    if (!this.channel || this._closed) return;
    this.channel.send({
      type: 'broadcast',
      event: 'lobby',
      payload: {
        h: this.hostSid,
        phase: this.phase,
        startsAt: this.startsAt,
        seed: this.seed,
        mode: this.mode,
        teams: this.teams,
        matchId: this.matchId || '',
      },
    });
  }

  _handleLobbyPayload(p) {
    // Only trust lobby state from the deterministically elected host (oldest presence member).
    // Never allow a newer peer to overwrite hostSid and deadlock host election.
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

    // Lobby phase pulse only — match start goes through the dedicated `start` event.
    if (this.phase === 'lobby') {
      this.onLobbyUpdate?.(this._lobbyState());
    }
  }

  requestStart() {
    if (!this.channel || this.phase !== 'lobby') return;
    if (this.isHost) {
      this._beginMatchAsHost();
    } else {
      this.channel.send({
        type: 'broadcast',
        event: 'start',
        payload: { from: this.sid },
      });
    }
  }

  _beginMatchAsHost() {
    if (this.phase !== 'lobby' || !this.isHost) return;
    // Re-read presence right before locking the roster so late joiners aren't dropped.
    this._syncPresence();
    if (!this.members.some((m) => m.sid === this.sid) && this.profile) {
      this.members.push({ ...this.profile });
      this.members.sort((a, b) => (a.joinedAt - b.joinedAt) || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0));
    }
    this._assignTeams();
    for (const m of this.members) {
      m.team = this.mode === 'teams' ? (this.teams[m.sid] ?? 0) : -1;
    }
    if (!this.seed) this.seed = Math.floor(Math.random() * 1e9) + 1;
    this.matchId = `${this.seed.toString(36)}-${this.sid.slice(0, 4)}`;
    this.phase = 'playing';
    this.startsAt = Date.now();
    clearInterval(this._lobbyTimer);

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
    this._startPulses = 0;
    this._lastStartPump = Date.now();
    this._sendStart(payload);
    // Retransmit so late/lossy clients still catch the handshake.
    let pulses = 0;
    clearInterval(this._startRetryTimer);
    this._startRetryTimer = setInterval(() => {
      if (this._closed || this.phase !== 'playing') {
        clearInterval(this._startRetryTimer);
        return;
      }
      this._sendStart(payload);
      this._startPulses = ++pulses;
      if (pulses >= 8) clearInterval(this._startRetryTimer);
    }, 180);

    this._broadcastLobby();
    this.onMatchStart?.(this._matchConfig());
  }

  _sendStart(payload) {
    if (!this.channel || this._closed) return;
    this.channel.send({
      type: 'broadcast',
      event: 'start',
      payload,
    });
  }

  _applyStartPayload(payload) {
    if (!payload || this.phase !== 'lobby') return;
    if (!payload.seed || !Array.isArray(payload.humans) || !payload.humans.length) return;
    // Reject starts that don't include us — host roster was stale.
    if (!payload.humans.some((h) => h.sid === this.sid)) {
      // Ask host to retry once presence catches up; stay in lobby.
      this.channel?.send({
        type: 'broadcast',
        event: 'start',
        payload: { from: this.sid, needResync: true },
      });
      return;
    }
    this.seed = payload.seed;
    this.matchId = payload.matchId || '';
    this.mode = payload.mode === 'teams' ? 'teams' : 'ffa';
    this.hostSid = payload.hostSid || this.hostSid;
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
    clearInterval(this._lobbyTimer);
    this.onMatchStart?.(this._matchConfig());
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

  /** Host: called each frame; broadcasts ~15 Hz world snapshots to clients. */
  tickHost(dt, world) {
    if (!this.connected || !this.isHost || this.phase !== 'playing') return;
    this._snapAcc += dt * 1000;
    if (this._snapAcc < NET.SNAP_MS) return;
    this._snapAcc = 0;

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

    this.channel.send({
      type: 'broadcast',
      event: 'snap',
      payload: {
        t: Math.round(world.time * 100) / 100,
        left: Math.round(world.timeLeft * 100) / 100,
        run: world.running ? 1 : 0,
        matchId: this.matchId,
        holes,
        falls,
        pickups,
      },
    });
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
    this.channel.send({
      type: 'broadcast',
      event: 'input',
      payload: {
        sid: this.sid,
        tx: Math.round(steer.tx || 0),
        ty: Math.round(steer.ty || 0),
        hasTarget: !!steer.hasTarget,
        dx: Math.round((steer.dx || 0) * 100) / 100,
        dy: Math.round((steer.dy || 0) * 100) / 100,
      },
    });
  }

  /**
   * Graceful match end: broadcast final scores so clients can show the results
   * podium + earn coins, then tear down the channel shortly after.
   */
  endMatch(results) {
    if (this.channel && !this._closed && this.isHost) {
      try {
        this.channel.send({
          type: 'broadcast',
          event: 'end',
          payload: {
            reason: 'Match finished.',
            results: results || null,
          },
        });
      } catch {}
      // Brief delay so the results payload can leave before we drop the channel.
      const ch = this.channel;
      setTimeout(() => {
        if (this.channel === ch) this.leave();
      }, 180);
      return;
    }
    this.leave();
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
    clearInterval(this._startRetryTimer);
    clearInterval(this._presencePulse);
    this._lobbyTimer = null;
    this._startRetryTimer = null;
    this._presencePulse = null;
    if (this.channel) {
      try {
        const sb = getSupabase();
        sb.removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    this.phase = 'idle';
    this.hostSid = null;
    this.seed = 0;
    this.matchId = '';
    this.startsAt = 0;
    this.teams = {};
    this.members = [];
    this._matchHumans = null;
    this.remoteInputs.clear();
    this.lastSnap = null;
  }
}
