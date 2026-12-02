import { mulberry32 } from '../util.js';

const SIZE = 384;
const RIM_E = 1.25;
const WALL_E = 1;
const WALL_STOPS = [0, 0.22, 0.5, 0.78, 1];
const INK = '#2A241F';
const TAU = Math.PI * 2;

const sprites = new Map();

const pick = (arr, rng) => arr[(rng() * arr.length) | 0];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Irregular ellipse path in device space; the hand-drawn wobble is seeded. */
export function irregular(ctx, cx, cy, rx, ry, seed, wobble) {
  const segs = Math.min(72, Math.max(26, (rx / 5) | 0));
  ctx.beginPath();
  for (let s = 0; s <= segs; s++) {
    const t = (s / segs) * TAU;
    const w = 1 + Math.sin(t * 3 + seed) * wobble + Math.cos(t * 5 + seed * 1.3) * wobble * 0.5;
    const px = cx + Math.cos(t) * rx * w;
    const py = cy + Math.sin(t) * ry * w;
    if (s === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/* Sprites are painted in unit space: the circle of radius 1 is the opening,
 * and the 3/4 foreshortening is applied by drawing into the ry-scaled box. */
function bake(key, E, paint) {
  let c = sprites.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const g = c.getContext('2d');
  const k = SIZE / (2 * E);
  g.setTransform(k, 0, 0, k, SIZE / 2, SIZE / 2);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  paint(g, mulberry32(hash(key)));
  sprites.set(key, c);
  return c;
}

function sector(g, r0, r1, a0, a1) {
  g.beginPath();
  g.ellipse(0, 0, r1, r1, 0, a0, a1);
  g.ellipse(0, 0, r0, r0, 0, a1, a0, true);
  g.closePath();
  g.fill();
}

function paintCookieRim(g, rng) {
  const crumbs = ['#D9A86A', '#9A6B3C', '#E8C48A', '#7A5230'];
  for (let i = 0; i < 150; i++) {
    const a = rng() * TAU;
    const r = 1.0 + rng() * 0.22;
    const s = 0.018 + rng() * 0.03;
    g.fillStyle = pick(crumbs, rng);
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, s, s * 0.7, rng() * 3, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#3E2A1F';
  for (let i = 0; i < 30; i++) {
    const a = rng() * TAU;
    const r = 1.03 + rng() * 0.13;
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, 0.02, 0.014, rng() * 3, 0, TAU);
    g.fill();
  }
}

function paintCookieWall(g, rng) {
  const tones = ['#2E1E14', '#2E1E14', '#2E1E14', '#B98A55', '#E8C48A'];
  for (let i = 0; i < 110; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.98;
    const s = 0.018 + rng() * 0.03;
    g.globalAlpha = 0.5 + rng() * 0.4;
    g.fillStyle = pick(tones, rng);
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, s, s * 0.6, rng() * 3, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

function paintManholeRim(g) {
  g.strokeStyle = '#4E4840';
  g.lineWidth = 0.02;
  for (const r of [1.1, 1.2]) {
    g.beginPath();
    g.ellipse(0, 0, r, r, 0, 0, TAU);
    g.stroke();
  }
  g.strokeStyle = '#5E574E';
  g.lineWidth = 0.01;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * TAU;
    g.beginPath();
    g.moveTo(Math.cos(a) * 1.02, Math.sin(a) * 1.02);
    g.lineTo(Math.cos(a) * 1.19, Math.sin(a) * 1.19);
    g.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    const x = Math.cos(a) * 1.11;
    const y = Math.sin(a) * 1.11;
    g.fillStyle = '#3A352F';
    g.beginPath();
    g.arc(x, y, 0.028, 0, TAU);
    g.fill();
    g.fillStyle = '#A59D90';
    g.beginPath();
    g.arc(x - 0.008, y - 0.008, 0.011, 0, TAU);
    g.fill();
  }
}

function paintManholeWall(g, rng) {
  const rungs = [-0.55, -0.2, 0.15, 0.5];
  g.lineWidth = 0.02;
  g.strokeStyle = '#17160F';
  for (const v of rungs) {
    g.beginPath();
    g.moveTo(-0.8, v + 0.07);
    g.lineTo(0.8, v + 0.07);
    g.stroke();
  }
  g.lineWidth = 0.05;
  g.strokeStyle = '#8F8A7E';
  for (const v of rungs) {
    g.beginPath();
    g.moveTo(-0.8, v);
    g.lineTo(0.8, v);
    g.stroke();
  }
  g.lineWidth = 0.03;
  g.strokeStyle = 'rgba(122,90,58,0.3)';
  for (let i = 0; i < 7; i++) {
    const u = rng() * 1.6 - 0.8;
    g.beginPath();
    g.moveTo(u, -1);
    g.lineTo(u + 0.02, -0.4 + rng() * 0.3);
    g.stroke();
  }
}

function paintMossRim(g, rng) {
  const greens = ['#4F7A4A', '#6E9A5A', '#8FB37A', '#3A5A36'];
  for (let i = 0; i < 130; i++) {
    const a = rng() * TAU;
    const r = 1.0 + rng() * 0.2;
    const s = 0.02 + rng() * 0.04;
    g.fillStyle = pick(greens, rng);
    g.beginPath();
    g.arc(Math.cos(a) * r, Math.sin(a) * r, s, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#4A3B2F';
  for (let i = 0; i < 26; i++) {
    const a = rng() * TAU;
    const r = 1.02 + rng() * 0.16;
    g.beginPath();
    g.arc(Math.cos(a) * r, Math.sin(a) * r, 0.012, 0, TAU);
    g.fill();
  }
}

function paintMossWall(g, rng) {
  for (let u = -0.9; u <= 0.9; u += 0.09) {
    const len = 0.2 + rng() * 0.45;
    const x0 = u + (rng() - 0.5) * 0.04;
    g.strokeStyle = 'rgba(110,154,90,0.85)';
    g.lineWidth = 0.06;
    g.beginPath();
    g.moveTo(x0, -1.02);
    g.lineTo(x0 + 0.01, -1.02 + len);
    g.stroke();
    g.fillStyle = '#8FB37A';
    g.beginPath();
    g.arc(x0 + 0.01, -1.02 + len, 0.035, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#6A6558';
  for (let i = 0; i < 20; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.9;
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, 0.03, 0.02, rng() * 3, 0, TAU);
    g.fill();
  }
}

function paintBrickRim(g, rng) {
  g.fillStyle = '#E4D9C8';
  sector(g, 1.0, 1.22, 0, TAU);
  const shades = ['#B86B52', '#A65C45', '#C47A60', '#9E5540'];
  for (let row = 0; row < 2; row++) {
    const n = row ? 18 : 16;
    const off = row ? 0.5 : 0;
    const r0 = 1.0 + row * 0.11 + 0.012;
    const r1 = 1.0 + (row + 1) * 0.11 - 0.012;
    for (let i = 0; i < n; i++) {
      const a0 = ((i + off) / n) * TAU + 0.03;
      const a1 = ((i + off + 1) / n) * TAU - 0.03;
      g.fillStyle = pick(shades, rng);
      sector(g, r0, r1, a0, a1);
    }
  }
}

function paintBrickWall(g, rng) {
  g.strokeStyle = 'rgba(222,206,180,0.4)';
  g.lineWidth = 0.025;
  let row = 0;
  for (let v = -1.0; v <= 1.0; v += 0.2, row++) {
    g.beginPath();
    g.moveTo(-1.1, v);
    g.lineTo(1.1, v);
    g.stroke();
    const shift = (row % 2) * 0.3;
    for (let u = shift - 1.2; u <= 1.2; u += 0.6) {
      g.beginPath();
      g.moveTo(u, v);
      g.lineTo(u, v + 0.2);
      g.stroke();
    }
  }
  g.fillStyle = 'rgba(94,50,38,0.3)';
  for (let i = 0; i < 14; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.9;
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, 0.05, 0.03, 0, 0, TAU);
    g.fill();
  }
}

function paintSandRim(g, rng) {
  g.strokeStyle = '#6B4E31';
  g.lineWidth = 0.018;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    g.beginPath();
    g.moveTo(Math.cos(a) * 1.0, Math.sin(a) * 1.0);
    g.lineTo(Math.cos(a) * 1.22, Math.sin(a) * 1.22);
    g.stroke();
  }
  g.strokeStyle = '#C0A075';
  g.lineWidth = 0.02;
  g.beginPath();
  g.ellipse(0, 0, 1.2, 1.2, 0, Math.PI * 1.05, Math.PI * 1.9);
  g.stroke();
  g.fillStyle = '#3A2C1E';
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    g.beginPath();
    g.arc(Math.cos(a) * 1.11, Math.sin(a) * 1.11, 0.02, 0, TAU);
    g.fill();
  }
  g.fillStyle = 'rgba(70,52,30,0.25)';
  for (let i = 0; i < 16; i++) {
    const a = rng() * TAU;
    g.beginPath();
    g.arc(Math.cos(a) * (1.02 + rng() * 0.16), Math.sin(a) * (1.02 + rng() * 0.16), 0.012, 0, TAU);
    g.fill();
  }
}

function paintSandWall(g, rng) {
  const specks = ['#F0DDB0', '#8E7448', '#B89A5E', '#FFF3D6'];
  for (let i = 0; i < 300; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.98;
    g.globalAlpha = 0.5 + rng() * 0.4;
    g.fillStyle = pick(specks, rng);
    g.beginPath();
    g.arc(Math.cos(a) * r, Math.sin(a) * r, 0.006 + rng() * 0.012, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.strokeStyle = 'rgba(122,96,56,0.3)';
  g.lineWidth = 0.02;
  for (const v of [-0.5, 0.0, 0.5]) {
    g.beginPath();
    g.moveTo(-1, v);
    g.bezierCurveTo(-0.4, v - 0.08, 0.4, v + 0.08, 1, v);
    g.stroke();
  }
}

function paintPebbleRim(g, rng) {
  const stones = ['#9C9485', '#7E7666', '#C4BBA8', '#6B6457', '#B3A78F'];
  for (let i = 0; i < 90; i++) {
    const a = rng() * TAU;
    const r = 1.0 + rng() * 0.2;
    const s = 0.03 + rng() * 0.035;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    g.fillStyle = pick(stones, rng);
    g.beginPath();
    g.ellipse(x, y, s, s * 0.72, rng() * 3, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(42,36,31,0.45)';
    g.lineWidth = 0.008;
    g.stroke();
    g.fillStyle = 'rgba(255,250,235,0.35)';
    g.beginPath();
    g.ellipse(x - s * 0.25, y - s * 0.25, s * 0.35, s * 0.22, 0, 0, TAU);
    g.fill();
  }
}

function paintPebbleWall(g, rng) {
  const tones = ['#7A7266', '#5E574C', '#8E8677', '#4A443B'];
  let row = 0;
  for (let v = -1.0; v <= 1.0; v += 0.26, row++) {
    const shift = (row % 2) * 0.17;
    for (let u = -1.3 + shift; u <= 1.3; u += 0.34) {
      g.globalAlpha = 0.7 + rng() * 0.3;
      g.fillStyle = pick(tones, rng);
      g.beginPath();
      g.ellipse(u, v, 0.16, 0.11, (rng() - 0.5) * 0.4, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(30,26,22,0.5)';
      g.lineWidth = 0.014;
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

function paintTinRim(g, rng) {
  g.fillStyle = '#A7A69C';
  sector(g, 1.0, 1.2, 0, TAU);
  g.strokeStyle = 'rgba(70,72,66,0.7)';
  g.lineWidth = 0.012;
  for (const r of [1.06, 1.14]) {
    g.beginPath();
    g.ellipse(0, 0, r, r, 0, 0, TAU);
    g.stroke();
  }
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * TAU;
    const x = Math.cos(a) * 1.1;
    const y = Math.sin(a) * 1.1;
    g.fillStyle = '#4A4C47';
    g.beginPath();
    g.arc(x, y, 0.03, 0, TAU);
    g.fill();
    g.fillStyle = '#E2E0D6';
    g.beginPath();
    g.arc(x - 0.01, y - 0.01, 0.012, 0, TAU);
    g.fill();
  }
  for (let i = 0; i < 6; i++) {
    const a = rng() * TAU;
    g.strokeStyle = 'rgba(40,42,38,0.35)';
    g.lineWidth = 0.02;
    g.beginPath();
    g.arc(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0.05 + rng() * 0.05, a, a + 0.6);
    g.stroke();
  }
}

function paintTinWall(g, rng) {
  g.strokeStyle = 'rgba(226,224,214,0.12)';
  g.lineWidth = 0.02;
  for (let v = -1.0; v <= 1.0; v += 0.08) {
    g.beginPath();
    g.moveTo(-1.1, v);
    g.lineTo(1.1, v);
    g.stroke();
  }
  for (let i = 0; i < 16; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.9;
    g.fillStyle = 'rgba(20,20,18,0.35)';
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, 0.08 + rng() * 0.08, 0.05 + rng() * 0.04, rng() * 3, 0, TAU);
    g.fill();
  }
  g.fillStyle = 'rgba(138,90,60,0.4)';
  for (let i = 0; i < 14; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.95;
    g.beginPath();
    g.arc(Math.cos(a) * r, Math.sin(a) * r, 0.012 + rng() * 0.012, 0, TAU);
    g.fill();
  }
}

function paintMosaicRim(g, rng) {
  g.fillStyle = '#4A3F36';
  sector(g, 1.0, 1.22, 0, TAU);
  const tiles = ['#B86B52', '#C9952A', '#5A8490', '#E8DCC8', '#4F7A62'];
  const rows = [
    { r0: 1.0, r1: 1.08, n: 40 },
    { r0: 1.08, r1: 1.16, n: 44 },
    { r0: 1.16, r1: 1.22, n: 48 },
  ];
  rows.forEach((row, ri) => {
    const off = ri % 2 ? 0.5 : 0;
    for (let i = 0; i < row.n; i++) {
      const a0 = ((i + off) / row.n) * TAU + 0.012;
      const a1 = ((i + off + 1) / row.n) * TAU - 0.012;
      g.fillStyle = pick(tiles, rng);
      sector(g, row.r0 + 0.006, row.r1 - 0.006, a0, a1);
    }
  });
}

function paintMosaicWall(g, rng) {
  const tiles = ['#B86B52', '#C9952A', '#5A8490', '#E8DCC8', '#4F7A62', '#7A5548'];
  const s = 0.2;
  for (let v = -1.0; v < 1.0; v += s) {
    for (let u = -1.1; u < 1.1; u += s) {
      if (rng() < 0.35) continue;
      g.globalAlpha = 0.45 + rng() * 0.35;
      g.fillStyle = pick(tiles, rng);
      g.fillRect(u + 0.02, v + 0.02, s - 0.04, s - 0.04);
    }
  }
  g.globalAlpha = 1;
  g.strokeStyle = 'rgba(30,24,20,0.5)';
  g.lineWidth = 0.02;
  for (let v = -1.0; v <= 1.0; v += s) {
    g.beginPath();
    g.moveTo(-1.1, v);
    g.lineTo(1.1, v);
    g.stroke();
  }
  for (let u = -1.1; u <= 1.1; u += s) {
    g.beginPath();
    g.moveTo(u, -1.0);
    g.lineTo(u, 1.0);
    g.stroke();
  }
}

const SKINS = {
  'skin:classic': {
    id: 'skin:classic',
    rim: '#8A7058',
    lip: '#5C4A3A',
    wall: ['#6E5743', '#54422F', '#33281F', '#1E1713', '#130F0C'],
    rimPaint: null,
    wallPaint: null,
  },
  'skin:cookie': {
    id: 'skin:cookie',
    rim: '#B98A55',
    lip: '#6E4B2E',
    wall: ['#8A5A36', '#6A4329', '#432A1C', '#2A1A12', '#1B110B'],
    rimPaint: paintCookieRim,
    wallPaint: paintCookieWall,
  },
  'skin:manhole': {
    id: 'skin:manhole',
    rim: '#6E685E',
    lip: '#3A352F',
    wall: ['#6B6A62', '#50504A', '#37362F', '#24231F', '#161513'],
    rimPaint: paintManholeRim,
    wallPaint: paintManholeWall,
  },
  'skin:mossy': {
    id: 'skin:mossy',
    rim: '#5F7A4A',
    lip: '#3A4A2E',
    wall: ['#4E6B3E', '#3A5230', '#2A3B24', '#1E2A1A', '#131C11'],
    rimPaint: paintMossRim,
    wallPaint: paintMossWall,
  },
  'skin:brick': {
    id: 'skin:brick',
    rim: '#B86B52',
    lip: '#5E3226',
    wall: ['#9A5A44', '#7A4232', '#5E3226', '#43241A', '#2A1812'],
    rimPaint: paintBrickRim,
    wallPaint: paintBrickWall,
  },
  'skin:sandbox': {
    id: 'skin:sandbox',
    rim: '#9C7A4E',
    lip: '#6F5A3A',
    wall: ['#E0C48E', '#CDAE72', '#A98B56', '#6F5A3A', '#3B3022'],
    rimPaint: paintSandRim,
    wallPaint: paintSandWall,
  },
  'skin:pebble': {
    id: 'skin:pebble',
    rim: '#8E8677',
    lip: '#4E473D',
    wall: ['#6E675A', '#57524A', '#403C35', '#2A2722', '#1A1815'],
    rimPaint: paintPebbleRim,
    wallPaint: paintPebbleWall,
  },
  'skin:tin': {
    id: 'skin:tin',
    rim: '#8F918A',
    lip: '#4A4C47',
    wall: ['#5F625C', '#4A4D48', '#363935', '#23251F', '#151712'],
    rimPaint: paintTinRim,
    wallPaint: paintTinWall,
  },
  'skin:mosaic': {
    id: 'skin:mosaic',
    rim: '#A8775A',
    lip: '#4A3F36',
    wall: ['#7A5E4A', '#5E4A3B', '#44362B', '#2E241C', '#1C1612'],
    rimPaint: paintMosaicRim,
    wallPaint: paintMosaicWall,
  },
};

export function holeSkin(id) {
  return SKINS[id] || SKINS['skin:classic'];
}

/** Rim band, cracks or painted ring, the lip, and the outline. */
export function drawHoleRim(ctx, skin, cx, cy, rx, ry, seed, z) {
  ctx.fillStyle = 'rgba(42,36,31,0.16)';
  irregular(ctx, cx + rx * 0.06, cy + ry * 0.1, rx * 1.3, ry * 1.32, seed + 9, 0.08);
  ctx.fill();
  ctx.fillStyle = skin.rim;
  irregular(ctx, cx, cy, rx * 1.22, ry * 1.24, seed, 0.09);
  ctx.fill();

  if (skin.rimPaint) {
    const s = bake(`rim:${skin.id}`, RIM_E, skin.rimPaint);
    ctx.drawImage(s, cx - rx * RIM_E, cy - ry * RIM_E, rx * 2 * RIM_E, ry * 2 * RIM_E);
  } else {
    ctx.strokeStyle = 'rgba(74,59,47,0.75)';
    ctx.lineWidth = Math.max(0.8, z * 0.55);
    ctx.beginPath();
    for (let c = 0; c < 9; c++) {
      const a = seed * 0.37 + c * 0.71 + Math.sin(c * 2.3 + seed) * 0.3;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const r0 = 1.03;
      const r1 = 1.13 + ((c * 37) % 7) * 0.012;
      ctx.moveTo(cx + ca * rx * r0, cy + sa * ry * r0);
      const mx = cx + Math.cos(a + 0.06) * rx * ((r0 + r1) / 2);
      const my = cy + Math.sin(a + 0.06) * ry * ((r0 + r1) / 2);
      ctx.lineTo(mx, my);
      ctx.lineTo(cx + Math.cos(a - 0.03) * rx * r1, cy + Math.sin(a - 0.03) * ry * r1);
    }
    ctx.stroke();
    ctx.fillStyle = '#A88B6C';
    for (let c = 0; c < 7; c++) {
      const a = seed * 0.9 + c * 0.93;
      const px = cx + Math.cos(a) * rx * 1.14;
      const py = cy + Math.sin(a) * ry * 1.15;
      ctx.beginPath();
      ctx.ellipse(px, py, Math.max(1.2, z * (1.6 + (c % 3) * 0.6)), Math.max(0.9, z * (1.1 + (c % 2) * 0.4)), 0, 0, TAU);
      ctx.fill();
    }
  }

  ctx.strokeStyle = 'rgba(42,36,31,0.45)';
  ctx.lineWidth = Math.max(1, z * 0.7);
  irregular(ctx, cx, cy, rx * 1.22, ry * 1.24, seed, 0.09);
  ctx.stroke();

  ctx.fillStyle = skin.lip;
  irregular(ctx, cx, cy, rx * 1.05, ry * 1.06, seed + 2, 0.05);
  ctx.fill();
}

/** The opening: the lit far wall falls away to darkness. */
export function drawHoleWall(ctx, skin, cx, cy, rx, ry, seed, z) {
  ctx.save();
  irregular(ctx, cx, cy, rx, ry, seed + 4, 0.04);
  ctx.clip();
  const g = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
  skin.wall.forEach((c, i) => g.addColorStop(WALL_STOPS[i], c));
  ctx.fillStyle = g;
  ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  if (skin.wallPaint) {
    const s = bake(`wall:${skin.id}`, WALL_E, skin.wallPaint);
    ctx.drawImage(s, cx - rx, cy - ry, rx * 2, ry * 2);
  }
  ctx.lineWidth = Math.max(1, z * 0.8);
  for (let s = 1; s <= 4; s++) {
    ctx.strokeStyle = s % 2 ? 'rgba(150,122,94,0.28)' : 'rgba(42,33,27,0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 0.16 * s, rx * (1 - s * 0.035), ry, 0, Math.PI * 1.06, Math.PI * 1.94);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(42,33,27,0.45)';
  ctx.lineWidth = Math.max(0.8, z * 0.5);
  ctx.beginPath();
  for (let c = 0; c < 6; c++) {
    const a = Math.PI * (1.15 + c * 0.14) + Math.sin(seed + c) * 0.05;
    const x0 = cx + Math.cos(a) * rx * 0.98;
    const y0 = cy + Math.sin(a) * ry * 0.98;
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + rx * 0.04, y0 + ry * 0.25, x0 - rx * 0.02, y0 + ry * (0.35 + (c % 3) * 0.08));
  }
  ctx.stroke();
  const deep = ctx.createRadialGradient(cx, cy + ry * 0.5, ry * 0.1, cx, cy + ry * 0.5, rx * 0.85);
  deep.addColorStop(0, 'rgba(12,9,8,1)');
  deep.addColorStop(0.7, 'rgba(15,12,10,0.95)');
  deep.addColorStop(1, 'rgba(15,12,10,0)');
  ctx.fillStyle = deep;
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.5, rx * 0.86, ry * 0.68, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export function drawHoleOutline(ctx, cx, cy, rx, ry, seed, z) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.2, z * 0.95);
  irregular(ctx, cx, cy, rx, ry, seed + 4, 0.04);
  ctx.stroke();
}
