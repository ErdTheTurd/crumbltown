/** Deliberate limited palette — morning market city, inked illustration. */
export const PALETTE = {
  skyTop: '#7EB4C4',
  skyBot: '#A8C9B0',
  paper: '#E4D9C8',
  road: '#A89F90',
  roadLine: '#C9BFAE',
  grass: '#6E9A72',
  grassDark: '#557A5A',
  moss: '#4F7A62',
  sidewalk: '#C9BDAA',
  ink: '#2A241F',
  inkSoft: '#5A4E44',
  brick: '#B86B52',
  brickDark: '#8F4F3C',
  plaster: '#E8DCC8',
  plasterAlt: '#D9CDB8',
  awning: '#3F7A6A',
  awningAlt: '#C45A4A',
  awningGold: '#C9952A',
  mustard: '#C9952A',
  window: '#8EB8C4',
  windowDark: '#5A8490',
  roof: '#7A5548',
  roofAlt: '#5E6E78',
  wood: '#8B6548',
  leaf: '#4F8A5A',
  leafDark: '#3A6A44',
  trunk: '#6B4E38',
  cone: '#D9792F',
  coneStripe: '#F2E8D8',
  hydrant: '#C0453A',
  mailbox: '#3F6E8A',
  cafe: '#E8DCC8',
  bench: '#6E533E',
  bike: '#3D6B8A',
  carBody: ['#6B8FA3', '#C4785A', '#7A8B5C', '#B89A4A', '#8A6B7A'],
  person: ['#D4A574', '#C4906A', '#E0B888', '#B88060'],
  shirt: ['#4F7A62', '#B86B52', '#5A7A9A', '#C9952A', '#7A5A6A'],
  holeVoid: '#14100E',
  holeInner: '#1E1814',
  holeRim: '#5C4A3A',
  holeRimLight: '#8B6B4A',
  crumb: ['#C9B8A0', '#8B6B4A', '#5C4A3A', '#E8DCC8', '#B86B52'],
  scorePop: '#C9952A',
  wobble: 'rgba(201, 149, 42, 0.55)',
  botFill: ['#6B8FA3', '#C4785A', '#7A8B5C', '#B89A4A', '#8A6B7A', '#5A8490'],
  sideShade: 'rgba(42,36,31,0.18)',
};

export const WORLD = {
  width: 4200,
  height: 4200,
  roundSeconds: 120,
  cellSize: 96,
};

/**
 * One orthographic 3/4 camera pitched down from horizontal:
 * ground Y is foreshortened by `tilt` (sin pitch) and heights rise straight
 * up the screen by `hs` (cos pitch). Every sprite and ground layer uses these.
 */
export const VIEW = {
  tilt: 0.6,
  hs: 0.8,
};
