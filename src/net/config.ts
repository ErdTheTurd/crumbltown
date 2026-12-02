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

export const NET = {
  SNAP_MS: 66,          // ~15 Hz authoritative host snapshots
  INPUT_MS: 66,         // ~15 Hz client steering updates
  INPUT_HEARTBEAT_MS: 250,
  INTERP_RATE: 14,      // smooth client-side position convergence
};
