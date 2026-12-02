/** Short, modest pickups. Durations are round-clock seconds. */
export const POWERUPS = {
  magnet: { dur: 5, label: 'Magnet', pull: 150 },
  speed: { dur: 4, label: 'Speed', mult: 1.35 },
  grow: { dur: 5, label: 'Grow', mult: 1.18 },
  shield: { dur: 5, label: 'Shield' },
};

export const BUFF_TYPES = ['magnet', 'speed', 'grow', 'shield'];

/** Rare golden props: worth coins at round end, no buff. */
export const GOLD = 'gold';
