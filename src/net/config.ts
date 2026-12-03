// Shared erd-games Supabase Realtime configuration for Crumbltown.
// Broadcast + Presence ONLY — no database reads/writes, no auth, no chat, no personal data.
export const SUPABASE_URL = 'https://qhiddojozadcdafzaptx.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_CLr8K1b9RJwGGDkqMtnQYg__fYYarZa';

export const ROOM_CHANNEL_PREFIX = 'crumbltown:room:';
export const TEAM_ROOM_CHANNEL_PREFIX = 'crumbltown:room:team:';

export const ROOM_CAPACITY = 8;
export const ROOM_POOL_SIZE = 40;
export const JOIN_TIMEOUT_MS = 6000;
export const LOBBY_MS = 60_000;
export const LOBBY_REBROADCAST_MS = 1000;

// Lobby join settles long enough for presence to converge before a newcomer elects itself host.
export const JOIN_SETTLE_MS = 900;
// Lobby roster hellos from clients to the host; joiners stay on the host's roster even before presence syncs.
export const LOBBY_SEEN_TTL_MS = 4000;
// A client that has not seen the start after the countdown re-requests it at this cadence.
export const START_WATCHDOG_MS = 2000;
export const START_REQUEST_MS = 1500;
// Match liveness: host heartbeats and snapshots keep clients from electing a new host.
export const MATCH_HEARTBEAT_MS = 1000;
export const HOST_SILENCE_MS = 2000;
export const ELECTION_TICK_MS = 500;
export const PEER_LIVE_MS = 2500;
// After a tab becomes visible, wait this long for peer snapshots before authoring the sim.
// Prevents a thawed host from continuing a stale epoch while higher-epoch snaps are in flight.
export const RESUME_GRACE_MS = 900;

export const NET = {
  SNAP_MS: 66,          // ~15 Hz authoritative host snapshots
  INPUT_MS: 66,         // ~15 Hz client steering updates
  INPUT_HEARTBEAT_MS: 250,
  INTERP_RATE: 14,      // smooth client-side position convergence
};
