/** Inline SVG glyphs for the power-up HUD chips. Same shapes as the ground tokens in Renderer. */
const INK = '#2A241F';

const ICONS = {
  // Expanding rim / wider tip zone (no suction!)
  magnet:
    `<circle r="8.2" fill="none" stroke="#B86B52" stroke-width="2.2" stroke-dasharray="3.5 2"/>` +
    `<circle r="4.4" fill="none" stroke="${INK}" stroke-width="1.8"/>` +
    `<path d="M-9.5 0 L-6.2 0 M6.2 0 L9.5 0 M0 -9.5 L0 -6.2 M0 6.2 L0 9.5" stroke="#B86B52" stroke-width="1.8" stroke-linecap="round"/>`,
  speed:
    `<path d="M-9 -5 L5 -5 M-7 0 L9 0 M-9 5 L5 5" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" fill="none"/>`,
  grow:
    `<path d="M0 -10 L9 0 L4 0 L4 9 L-4 9 L-4 0 L-9 0 Z" fill="#4F7A62" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  shield:
    `<path d="M0 -10 Q9 -8 8 1 Q6 8 0 10 Q-6 8 -8 1 Q-9 -8 0 -10 Z" fill="#8EB8C4" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  gold:
    `<circle r="7.5" fill="#C9952A" stroke="${INK}" stroke-width="1.4"/><circle r="3.4" fill="none" stroke="#F4D98A" stroke-width="1.2"/>`,
};

export function powerIconSvg(type) {
  const body = ICONS[type] || ICONS.gold;
  return `<svg class="power-icon" viewBox="-11 -11 22 22" aria-hidden="true" focusable="false">${body}</svg>`;
}
