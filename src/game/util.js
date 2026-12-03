/** Seeded RNG so maps feel authored, not pure random chaos. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function length(x, y) {
  return Math.hypot(x, y);
}

export function normalize(x, y) {
  const len = Math.hypot(x, y);
  if (len < 1e-6) return { x: 0, y: 0 };
  return { x: x / len, y: y / len };
}

/**
 * Shared camera zoom mapping.
 * Holds zoom steady during opening growth (r 24→32) so the player unmistakably sees
 * their hole swell on screen, then widens ~2.2× as cars, houses, and towers come into play.
 */
export function zoomFor(radius, score, viewW, viewH) {
  const base = Math.max(1.4, Math.min(1.95, Math.min(viewW, viewH * 1.3) / 640));
  const tR = clamp((radius - 32) / 56, 0, 1);
  const tS = clamp((score - 3200) / 22800, 0, 1);
  const t = Math.max(tR, tS);
  const eased = t * t * (3 - 2 * t);
  let z = base * (1 - eased * (1 - 1 / 2.2));
  const cap = (Math.min(viewW, viewH) * 0.5) / Math.max(radius * 1.85, 1);
  z = Math.min(z, cap);
  return Math.max(base / 2.25, z);
}

/** Imperfect polyline for hand-drawn strokes (mutates out array of {x,y}). */
export function organicEllipse(cx, cy, rx, ry, segs, wobble, rng, out) {
  out.length = 0;
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const w = 1 + (rng() - 0.5) * wobble;
    out.push({
      x: cx + Math.cos(t) * rx * w,
      y: cy + Math.sin(t) * ry * w,
    });
  }
  return out;
}

export function preferReducedMotion() {
  return (
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export const NICK_KEY = 'crumbltown_nickname';

export function loadNickname() {
  try {
    const tab = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(NICK_KEY) : '';
    if (tab) return tab;
    return localStorage.getItem(NICK_KEY) || '';
  } catch {
    return '';
  }
}

export function saveNickname(name) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(NICK_KEY, name);
  } catch {
    /* ignore quota / private mode */
  }
  try {
    localStorage.setItem(NICK_KEY, name);
  } catch {
    /* ignore quota / private mode */
  }
}
