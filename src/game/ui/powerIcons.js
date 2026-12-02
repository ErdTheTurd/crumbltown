/** Inline SVG glyphs for the power-up HUD chips. Same shapes as the ground tokens in Renderer. */
const INK = '#2A241F';

const ICONS = {
  magnet:
    `<path d="M-6 -8 L-6 1 Q-6 8 0 8 Q6 8 6 1 L6 -8" fill="none" stroke="#B86B52" stroke-width="4.2" stroke-linecap="round"/>` +
    `<path d="M-6 -5 L-6 -8 M6 -5 L6 -8" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`,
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
