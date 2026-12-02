import { PALETTE } from '../palette.js';
import { mulberry32 } from '../util.js';
import { ink, fillInk, wobbleRect, blob, paperGrain, wash } from './ink.js';

/**
 * Hand-inked sprite atlas. Variants are deliberately different silhouettes,
 * not recolors of one stamp.
 */
export class Atlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 2048;
    this.canvas.height = 2048;
    this.ctx = this.canvas.getContext('2d');
    this.frames = {};
    this.built = false;
  }

  build() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, 2048, 2048);
    let x = 8;
    let y = 8;
    let rowH = 0;

    const place = (key, w, h, draw) => {
      if (x + w + 8 > 2048) {
        x = 8;
        y += rowH + 8;
        rowH = 0;
      }
      rowH = Math.max(rowH, h);
      ctx.save();
      ctx.translate(x, y);
      draw(ctx, w, h);
      paperGrain(ctx, w, h, mulberry32(key.length * 99 + w), 0.04);
      ctx.restore();
      this.frames[key] = { x, y, w, h };
      x += w + 8;
    };

    for (let i = 0; i < 4; i++) place(`cone${i}`, 52, 60, (c, w, h) => drawCone(c, w, h, seed(i, 1), i));
    for (let i = 0; i < 3; i++) place(`hydrant${i}`, 48, 60, (c, w, h) => drawHydrant(c, w, h, seed(i, 2), i));
    for (let i = 0; i < 4; i++) place(`bench${i}`, 76, 40, (c, w, h) => drawBench(c, w, h, seed(i, 3), i));
    for (let i = 0; i < 4; i++) place(`bike${i}`, 68, 44, (c, w, h) => drawBike(c, w, h, seed(i, 4), i));
    for (let i = 0; i < 8; i++) place(`person${i}`, 40, 56, (c, w, h) => drawPerson(c, w, h, seed(i, 5), i));
    for (let i = 0; i < 6; i++) place(`tree${i}`, 80, 92, (c, w, h) => drawTree(c, w, h, seed(i, 6), i));
    for (let i = 0; i < 8; i++) place(`car${i}`, 92, 52, (c, w, h) => drawCar(c, w, h, seed(i, 7), i));
    for (let i = 0; i < 4; i++) place(`van${i}`, 104, 56, (c, w, h) => drawVan(c, w, h, seed(i, 8), i));
    for (let i = 0; i < 5; i++) place(`kiosk${i}`, 74, 74, (c, w, h) => drawKiosk(c, w, h, seed(i, 9), i));
    for (let i = 0; i < 6; i++) place(`house${i}`, 100, 94, (c, w, h) => drawHouse(c, w, h, seed(i, 10), i));
    for (let i = 0; i < 6; i++) place(`shop${i}`, 116, 100, (c, w, h) => drawShop(c, w, h, seed(i, 11), i));
    for (let i = 0; i < 4; i++) place(`building${i}`, 124, 148, (c, w, h) => drawBuilding(c, w, h, seed(i, 12), i));
    for (let i = 0; i < 4; i++) place(`crumb${i}`, 22, 18, (c, w, h) => drawCrumb(c, w, h, seed(i, 13), i));
    for (let i = 0; i < 4; i++) place(`lamp${i}`, 28, 52, (c, w, h) => drawLamp(c, w, h, seed(i, 14), i));

    this.built = true;
  }

  draw(ctx, key, dx, dy, dw, dh, angle = 0) {
    const f = this.frames[key];
    if (!f) return;
    ctx.save();
    ctx.translate(dx, dy);
    if (angle) ctx.rotate(angle);
    ctx.drawImage(this.canvas, f.x, f.y, f.w, f.h, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
}

function seed(i, lane) {
  return mulberry32((i + 1) * 7919 + lane * 104729);
}

function drawCone(ctx, w, h, rng, i) {
  const body = ['#D9792F', '#C45A2A', '#E08840', '#B85A28'][i % 4];
  // soft shadow wash
  wash(ctx, () => blob(ctx, w / 2, h - 4, 14, 4, 8, 0.1, rng), '#2A241F', 0.15);
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + (rng() - 0.5) * 3, 3 + rng());
    ctx.lineTo(w - 3 - rng() * 2, h - 5);
    ctx.quadraticCurveTo(w / 2, h - 1, 3 + rng() * 2, h - 5);
    ctx.closePath();
  }, body, 2.2);
  ctx.fillStyle = PALETTE.coneStripe;
  wobbleRect(ctx, 8, h * 0.42, w - 16, 8, 2, rng);
  ctx.fill();
  ink(ctx, () => wobbleRect(ctx, 8, h * 0.42, w - 16, 8, 2, rng), 1.4);
  if (i % 2 === 0) {
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.28, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawHydrant(ctx, w, h, rng, i) {
  const red = i % 2 === 0 ? '#C0453A' : '#8B3A32';
  wash(ctx, () => blob(ctx, w / 2, h - 3, 12, 3, 8, 0.1, rng), '#2A241F', 0.15);
  fillInk(ctx, () => wobbleRect(ctx, 14, 20, w - 28, h - 28, 7, rng), red, 2);
  fillInk(ctx, () => blob(ctx, w / 2, 14, 11, 9, 10, 0.12, rng), red, 1.8);
  // nozzles
  fillInk(ctx, () => wobbleRect(ctx, 2, 30, 12, 9, 3, rng), red, 1.5);
  fillInk(ctx, () => wobbleRect(ctx, w - 14, 30, 12, 9, 3, rng), red, 1.5);
  ctx.fillStyle = PALETTE.mustard;
  ctx.beginPath();
  ctx.arc(w / 2, 34 + i, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.arc(w / 2, 34 + i, 3.5, 0, Math.PI * 2);
  }, 1.3);
  // chain hint
  ctx.strokeStyle = PALETTE.inkSoft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(w / 2 + 8, 22, 5, 0.2, Math.PI);
  ctx.stroke();
}

function drawBench(ctx, w, h, rng, i) {
  const wood = ['#6E533E', '#5A4334', '#7A5E48', '#4E3A2E'][i % 4];
  wash(ctx, () => wobbleRect(ctx, 6, h - 6, w - 12, 5, 2, rng), '#2A241F', 0.12);
  fillInk(ctx, () => wobbleRect(ctx, 4, 8, w - 8, 11, 3, rng), wood, 1.8);
  // slats
  ctx.strokeStyle = 'rgba(42,36,31,0.35)';
  ctx.lineWidth = 1;
  for (let s = 0; s < 3; s++) {
    ctx.beginPath();
    ctx.moveTo(10, 11 + s * 3);
    ctx.lineTo(w - 10, 11 + s * 3 + (rng() - 0.5));
    ctx.stroke();
  }
  fillInk(ctx, () => wobbleRect(ctx, 8, 20, 7, h - 22, 2, rng), wood, 1.4);
  fillInk(ctx, () => wobbleRect(ctx, w - 15, 20, 7, h - 22, 2, rng), wood, 1.4);
  if (i === 2) {
    // bird
    ctx.fillStyle = PALETTE.inkSoft;
    ctx.beginPath();
    ctx.ellipse(w * 0.55, 6, 4, 3, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBike(ctx, w, h, rng, i) {
  const frame = ['#3D6B8A', '#5A4A6A', '#4A7A5A', '#8A5A3A'][i % 4];
  wash(ctx, () => blob(ctx, w / 2, h - 4, 20, 3, 8, 0.1, rng), '#2A241F', 0.12);
  ctx.strokeStyle = frame;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(16, h - 12, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - 16, h - 12, 10, 0, Math.PI * 2);
  ctx.stroke();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(16, h - 12);
    ctx.lineTo(w * 0.42, h - 30);
    ctx.lineTo(w - 18, h - 12);
    ctx.moveTo(w * 0.42, h - 30);
    ctx.lineTo(w * 0.55, 8);
    ctx.lineTo(w - 20, 14);
    ctx.moveTo(w * 0.42, h - 30);
    ctx.lineTo(20, 14);
  }, 2);
  // basket / bag quirk
  if (i % 2 === 0) {
    fillInk(ctx, () => wobbleRect(ctx, 6, 12, 14, 10, 2, rng), PALETTE.awningGold, 1.4);
  } else {
    ctx.strokeStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.moveTo(w - 22, 10);
    ctx.quadraticCurveTo(w - 10, 4, w - 14, 16);
    ctx.stroke();
  }
}

function drawPerson(ctx, w, h, rng, i) {
  const skin = PALETTE.person[i % PALETTE.person.length];
  const shirt = PALETTE.shirt[i % PALETTE.shirt.length];
  const pants = ['#4A4038', '#3D5A6A', '#5A4A3A', '#2A241F'][i % 4];
  wash(ctx, () => blob(ctx, w / 2, h - 2, 9, 2.5, 6, 0.1, rng), '#2A241F', 0.14);
  // legs with pants
  fillInk(ctx, () => wobbleRect(ctx, 11, 38, 7, h - 42, 2, rng), pants, 1.4);
  fillInk(ctx, () => wobbleRect(ctx, w - 18, 38, 7, h - 42, 2, rng), pants, 1.4);
  // shoes
  ctx.fillStyle = '#2A241F';
  ctx.fillRect(10, h - 5, 9, 3);
  ctx.fillRect(w - 19, h - 5, 9, 3);
  // torso
  fillInk(ctx, () => wobbleRect(ctx, 7, 18, w - 14, 22, 6, rng), shirt, 1.7);
  // arms
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(8, 22);
    ctx.quadraticCurveTo(2, 30, 6, 38);
    ctx.moveTo(w - 8, 22);
    ctx.quadraticCurveTo(w - 2, 28, w - 6, 38);
  }, 2);
  // head
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.arc(w / 2 + (rng() - 0.5), 10, 8.5, 0, Math.PI * 2);
  }, skin, 1.6);
  // hair
  const hair = ['#2A241F', '#6B4E38', '#C9952A', '#4A4038'][i % 4];
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.ellipse(w / 2, 6, 9, 5, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  const quirk = i % 4;
  if (quirk === 0) {
    fillInk(ctx, () => blob(ctx, w / 2, 3, 11, 4, 8, 0.1, rng), PALETTE.brick, 1.3);
  } else if (quirk === 1) {
    fillInk(ctx, () => wobbleRect(ctx, w - 15, 22, 10, 14, 2, rng), PALETTE.awning, 1.2);
  } else if (quirk === 2) {
    ctx.strokeStyle = PALETTE.moss;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(7, 26);
    ctx.quadraticCurveTo(w / 2, 34, w - 7, 26);
    ctx.stroke();
  } else {
    fillInk(ctx, () => wobbleRect(ctx, 4, 4, 12, 5, 2, rng), PALETTE.mustard, 1.2);
  }
}

function drawTree(ctx, w, h, rng, i) {
  wash(ctx, () => blob(ctx, w / 2, h - 4, 18, 4, 8, 0.1, rng), '#2A241F', 0.16);
  const trunkW = 9 + (i % 3);
  // trunk with bark notch
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - trunkW / 2, h * 0.4, trunkW, h * 0.55, 3, rng), PALETTE.trunk, 1.9);
  ctx.strokeStyle = 'rgba(42,36,31,0.35)';
  ctx.beginPath();
  ctx.moveTo(w / 2 - 1, h * 0.5);
  ctx.quadraticCurveTo(w / 2 + 4, h * 0.65, w / 2 - 2, h * 0.85);
  ctx.stroke();
  const leafA = i % 2 === 0 ? PALETTE.leaf : '#3F7A4A';
  const leafB = i % 2 === 0 ? PALETTE.leafDark : '#2E5A38';
  // three overlapping canopy mounds — not one lollipop
  const mounds = [
    { x: w * 0.35, y: h * 0.32, rx: 18, ry: 16 },
    { x: w * 0.65, y: h * 0.3, rx: 17, ry: 15 },
    { x: w * 0.5, y: h * 0.2, rx: 20 + (i % 3), ry: 17 },
  ];
  for (let m = 0; m < mounds.length; m++) {
    const md = mounds[m];
    wash(ctx, () => blob(ctx, md.x, md.y, md.rx, md.ry, 12, 0.2, rng), m === 2 ? leafA : leafB, 0.5);
    fillInk(ctx, () => blob(ctx, md.x, md.y, md.rx * 0.92, md.ry * 0.92, 12, 0.18, rng), m === 2 ? leafA : leafB, 1.9);
  }
  if (i % 3 === 0) {
    ctx.fillStyle = PALETTE.brick;
    ctx.beginPath();
    ctx.arc(w * 0.4, h * 0.28, 2.8, 0, Math.PI * 2);
    ctx.arc(w * 0.62, h * 0.34, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (i % 3 === 1) {
    ctx.fillStyle = PALETTE.wood;
    blob(ctx, w * 0.55, h * 0.18, 6, 3.5, 6, 0.12, rng);
    ctx.fill();
    ink(ctx, () => blob(ctx, w * 0.55, h * 0.18, 6, 3.5, 6, 0.12, rng), 1.2);
  }
}

function drawCar(ctx, w, h, rng, i) {
  const body = PALETTE.carBody[i % PALETTE.carBody.length];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 28, 4, 8, 0.1, rng), '#2A241F', 0.14);
  // body shape varies: sedan / bug / wagon
  if (i % 3 === 1) {
    fillInk(ctx, () => blob(ctx, w / 2, h * 0.55, w * 0.42, h * 0.28, 12, 0.1, rng), body, 2);
  } else {
    fillInk(ctx, () => wobbleRect(ctx, 4, 16, w - 8, h - 24, 11, rng), body, 2);
  }
  fillInk(ctx, () => wobbleRect(ctx, 18, 6, w - 40, 16, 5, rng), PALETTE.window, 1.5);
  // window divider
  ctx.strokeStyle = 'rgba(42,36,31,0.35)';
  ctx.beginPath();
  ctx.moveTo(w / 2, 8);
  ctx.lineTo(w / 2, 20);
  ctx.stroke();
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(22, h - 7, 6, 0, Math.PI * 2);
  ctx.arc(w - 22, h - 7, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C9BFAE';
  ctx.beginPath();
  ctx.arc(22, h - 7, 2.5, 0, Math.PI * 2);
  ctx.arc(w - 22, h - 7, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = i % 2 === 0 ? PALETTE.mustard : '#E8E0D0';
  ctx.fillRect(w - 11, 22, 5, 7);
}

function drawVan(ctx, w, h, rng, i) {
  const bodies = ['#7A8B5C', '#6B8FA3', '#8A6B7A', '#B89A4A'];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 30, 4, 8, 0.1, rng), '#2A241F', 0.14);
  fillInk(ctx, () => wobbleRect(ctx, 4, 8, w - 8, h - 16, 8, rng), bodies[i % 4], 2);
  fillInk(ctx, () => wobbleRect(ctx, w - 30, 12, 18, 16, 3, rng), PALETTE.window, 1.4);
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(24, h - 6, 6, 0, Math.PI * 2);
  ctx.arc(w - 24, h - 6, 6, 0, Math.PI * 2);
  ctx.fill();
  // blank sign panel for live text
  fillInk(ctx, () => wobbleRect(ctx, 14, 18, 40, 16, 3, rng), '#F2EBE0', 1.4);
}

function drawKiosk(ctx, w, h, rng, i) {
  const awn = [PALETTE.awningAlt, PALETTE.awning, PALETTE.awningGold, '#6A5A7A', '#5A7A8A'][i % 5];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 18, 4, 8, 0.1, rng), '#2A241F', 0.14);
  fillInk(ctx, () => wobbleRect(ctx, 10, 24, w - 20, h - 30, 6, rng), i % 2 ? PALETTE.plasterAlt : PALETTE.plaster, 2);
  // scalloped awning
  ctx.fillStyle = awn;
  ctx.beginPath();
  ctx.moveTo(3, 24);
  ctx.lineTo(w - 3, 24);
  ctx.lineTo(w - 7, 12);
  ctx.lineTo(7, 12);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(3, 24);
    ctx.lineTo(w - 3, 24);
    ctx.lineTo(w - 7, 12);
    ctx.lineTo(7, 12);
    ctx.closePath();
  }, 1.8);
  for (let s = 0; s < 5; s++) {
    ctx.beginPath();
    ctx.arc(12 + s * 12, 24, 5, Math.PI, 0);
    ctx.stroke();
  }
  fillInk(ctx, () => wobbleRect(ctx, 16, 34, w - 32, 18, 3, rng), PALETTE.windowDark, 1.4);
  fillInk(ctx, () => wobbleRect(ctx, 18, 36, w - 36, 12, 2, rng), '#EDE4D4', 1.2);
}

function drawHouse(ctx, w, h, rng, i) {
  const walls = [PALETTE.plaster, PALETTE.plasterAlt, '#D2C0A8', '#C4B49A', '#DECDB8', '#C8BCA8'];
  const roofs = [PALETTE.roof, PALETTE.roofAlt, '#6A4A40', '#7A5548', '#5E6E78', '#8A5A48'];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 28, 4, 8, 0.1, rng), '#2A241F', 0.14);
  fillInk(ctx, () => wobbleRect(ctx, 10, 36, w - 20, h - 42, 4, rng), walls[i % walls.length], 2);
  // roof styles
  ctx.fillStyle = roofs[i % roofs.length];
  ctx.beginPath();
  if (i % 3 === 2) {
    // gambrel-ish
    ctx.moveTo(4, 40);
    ctx.lineTo(w * 0.25, 22);
    ctx.lineTo(w / 2, 8);
    ctx.lineTo(w * 0.75, 22);
    ctx.lineTo(w - 4, 40);
  } else {
    ctx.moveTo(4, 40);
    ctx.lineTo(w / 2 + (rng() - 0.5) * 6, 6);
    ctx.lineTo(w - 4, 40);
  }
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(4, 40);
    ctx.lineTo(w / 2, 6);
    ctx.lineTo(w - 4, 40);
    ctx.closePath();
  }, 2);
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - 9, h - 30, 18, 24, 2, rng), PALETTE.wood, 1.5);
  // door window
  ctx.fillStyle = PALETTE.windowDark;
  ctx.fillRect(w / 2 - 3, h - 22, 6, 8);
  fillInk(ctx, () => wobbleRect(ctx, 16, 46, 16, 14, 2, rng), PALETTE.window, 1.3);
  fillInk(ctx, () => wobbleRect(ctx, w - 34, 46, 16, 14, 2, rng), PALETTE.window, 1.3);
  // cross panes
  ctx.strokeStyle = 'rgba(42,36,31,0.4)';
  ctx.beginPath();
  ctx.moveTo(24, 46);
  ctx.lineTo(24, 60);
  ctx.moveTo(16, 53);
  ctx.lineTo(32, 53);
  ctx.stroke();
  fillInk(ctx, () => wobbleRect(ctx, w * 0.66, 12, 9, 18, 2, rng), PALETTE.brick, 1.3);
  // flower box
  if (i % 2 === 0) {
    fillInk(ctx, () => wobbleRect(ctx, 14, 58, 20, 6, 2, rng), PALETTE.wood, 1.1);
    ctx.fillStyle = PALETTE.leaf;
    ctx.beginPath();
    ctx.arc(18, 56, 2.5, 0, Math.PI * 2);
    ctx.arc(26, 55, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawShop(ctx, w, h, rng, i) {
  const walls = [PALETTE.plaster, PALETTE.plasterAlt, '#D4C4B0', '#C8B8A4', '#DCCCB8', '#B8C4C0'];
  const awnings = [PALETTE.awning, PALETTE.awningGold, PALETTE.awningAlt, '#7A5A6A', '#5A7A8A', '#8A6B4A'];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 32, 4, 8, 0.1, rng), '#2A241F', 0.14);
  fillInk(ctx, () => wobbleRect(ctx, 8, 30, w - 16, h - 36, 5, rng), walls[i % walls.length], 2);
  // awning with stripes
  ctx.fillStyle = awnings[i % awnings.length];
  wobbleRect(ctx, 3, 20, w - 6, 16, 3, rng);
  ctx.fill();
  ink(ctx, () => wobbleRect(ctx, 3, 20, w - 6, 16, 3, rng), 1.8);
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#F2EBE0';
  for (let s = 0; s < 5; s++) ctx.fillRect(8 + s * 20, 22, 8, 12);
  ctx.restore();
  for (let s = 0; s < 6; s++) {
    ctx.beginPath();
    ctx.moveTo(8 + s * 17, 36);
    ctx.quadraticCurveTo(16 + s * 17, 43, 24 + s * 17, 36);
    ctx.stroke();
  }
  fillInk(ctx, () => wobbleRect(ctx, 14, 44, w - 28, 24, 3, rng), PALETTE.window, 1.5);
  // blank sign board
  fillInk(ctx, () => wobbleRect(ctx, 18, 48, w - 36, 14, 2, rng), '#F0E6D4', 1.3);
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - 11, h - 32, 22, 26, 3, rng), PALETTE.wood, 1.5);
  // display goods dots
  ctx.fillStyle = PALETTE.brick;
  ctx.beginPath();
  ctx.arc(28, 62, 2, 0, Math.PI * 2);
  ctx.arc(38, 64, 2.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawBuilding(ctx, w, h, rng, i) {
  const tones = ['#9AA7AE', '#8A9A92', '#A89A8E', '#7E8E9A'];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 36, 5, 8, 0.1, rng), '#2A241F', 0.16);
  fillInk(ctx, () => wobbleRect(ctx, 8, 8, w - 16, h - 14, 4, rng), tones[i % tones.length], 2.2);
  // cornice
  fillInk(ctx, () => wobbleRect(ctx, 5, 6, w - 10, 10, 2, rng), '#B0A898', 1.4);
  ctx.fillStyle = PALETTE.window;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const wx = 18 + col * 30 + (rng() - 0.5) * 2;
      const wy = 20 + row * 22;
      wobbleRect(ctx, wx, wy, 16, 12, 2, rng);
      ctx.fill();
      ink(ctx, () => wobbleRect(ctx, wx, wy, 16, 12, 2, rng), 1.1);
      ctx.strokeStyle = 'rgba(42,36,31,0.3)';
      ctx.beginPath();
      ctx.moveTo(wx + 8, wy);
      ctx.lineTo(wx + 8, wy + 12);
      ctx.stroke();
    }
  }
  fillInk(ctx, () => wobbleRect(ctx, 18, h - 30, w - 36, 16, 2, rng), '#E8DFD0', 1.4);
}

function drawCrumb(ctx, w, h, rng, i) {
  fillInk(
    ctx,
    () => blob(ctx, w / 2, h / 2, 7, 5, 8, 0.25, rng),
    PALETTE.crumb[i % PALETTE.crumb.length],
    1.3
  );
}

function drawLamp(ctx, w, h, rng, i) {
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w / 2, h - 2);
    ctx.lineTo(w / 2 + (rng() - 0.5), 16);
  }, 2.2);
  const lamp = i % 2 === 0 ? PALETTE.awningGold : '#E8D8A8';
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w / 2 - 9, 18);
    ctx.lineTo(w / 2 + 9, 18);
    ctx.lineTo(w / 2, 4);
    ctx.closePath();
  }, lamp, 1.6);
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - 4, h - 8, 8, 6, 2, rng), PALETTE.ink, 1.2);
}
