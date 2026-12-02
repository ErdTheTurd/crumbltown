/** Short, modest pickups. Durations are round-clock seconds. */
export const POWERUPS = {
  /** Wider effective rim / tip zone — props overhang and tip in sooner (no suction). */
  magnet: { dur: 5, label: 'Wide Rim', rimBonus: 0.32 },
  speed: { dur: 4, label: 'Speed', mult: 1.35 },
  grow: { dur: 5, label: 'Grow', mult: 1.18 },
  shield: { dur: 5, label: 'Shield' },
};

export const BUFF_TYPES = ['magnet', 'speed', 'grow', 'shield'];

/** Rare golden props: worth coins at round end, no buff. */
export const GOLD = 'gold';
