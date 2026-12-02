const PLACE_COINS = [120, 80, 50];
const PLACE_FLOOR = 20;
const SCORE_PER_COIN = 50;
const SWALLOW_COINS = 2;
const SWALLOW_CAP = 150;

export function roundReward({ score, place, swallows }) {
  const safeScore = Math.max(0, Math.floor(score || 0));
  const safeSwallows = Math.max(0, Math.floor(swallows || 0));
  const lines = [
    {
      id: 'score',
      label: 'Score',
      detail: safeScore.toLocaleString('en-US'),
      value: Math.floor(safeScore / SCORE_PER_COIN),
    },
    {
      id: 'place',
      label: 'Placement',
      detail: ordinal(place),
      value: PLACE_COINS[place - 1] ?? PLACE_FLOOR,
    },
    {
      id: 'swallows',
      label: 'Swallows',
      detail: String(safeSwallows),
      value: Math.min(SWALLOW_CAP, safeSwallows * SWALLOW_COINS),
    },
  ];
  const total = lines.reduce((sum, line) => sum + line.value, 0);
  return { lines, total };
}

function ordinal(place) {
  if (place === 1) return '1st';
  if (place === 2) return '2nd';
  if (place === 3) return '3rd';
  return `${place}th`;
}
