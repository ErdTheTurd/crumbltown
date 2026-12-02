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

    for (let i = 0; i < 4; i++) place(`cone${i}`, 52, 68, (c, w, h) => drawCone(c, w, h, seed(i, 1), i));
    for (let i = 0; i < 3; i++) place(`hydrant${i}`, 52, 68, (c, w, h) => drawHydrant(c, w, h, seed(i, 2), i));
    for (let i = 0; i < 4; i++) place(`bench${i}`, 80, 48, (c, w, h) => drawBench(c, w, h, seed(i, 3), i));
    for (let i = 0; i < 4; i++) place(`bike${i}`, 72, 48, (c, w, h) => drawBike(c, w, h, seed(i, 4), i));
    for (let i = 0; i < 8; i++) place(`person${i}`, 42, 62, (c, w, h) => drawPerson(c, w, h, seed(i, 5), i));
    for (let i = 0; i < 6; i++) place(`tree${i}`, 84, 100, (c, w, h) => drawTree(c, w, h, seed(i, 6), i));
    for (let i = 0; i < 8; i++) place(`car${i}`, 108, 72, (c, w, h) => drawCar(c, w, h, seed(i, 7), i));
    for (let i = 0; i < 4; i++) place(`van${i}`, 116, 78, (c, w, h) => drawVan(c, w, h, seed(i, 8), i));
    for (let i = 0; i < 5; i++) place(`kiosk${i}`, 80, 90, (c, w, h) => drawKiosk(c, w, h, seed(i, 9), i));
    for (let i = 0; i < 6; i++) place(`house${i}`, 128, 132, (c, w, h) => drawHouse(c, w, h, seed(i, 10), i));
    for (let i = 0; i < 6; i++) place(`shop${i}`, 140, 142, (c, w, h) => drawShop(c, w, h, seed(i, 11), i));
    for (let i = 0; i < 4; i++) place(`building${i}`, 144, 196, (c, w, h) => drawBuilding(c, w, h, seed(i, 12), i));
    for (let i = 0; i < 4; i++) place(`crumb${i}`, 22, 18, (c, w, h) => drawCrumb(c, w, h, seed(i, 13), i));
    for (let i = 0; i < 4; i++) place(`lamp${i}`, 30, 58, (c, w, h) => drawLamp(c, w, h, seed(i, 14), i));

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

/** 3/4 car: visible near side + roof + front cabin. */
function drawCar(ctx, w, h, rng, i) {
  const body = PALETTE.carBody[i % PALETTE.carBody.length];
  const side = shadeHex(body, 0.78);
  wash(ctx, () => blob(ctx, w / 2, h - 4, 32, 5, 8, 0.1, rng), '#2A241F', 0.16);
  // near side panel (extruded down)
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(8, h * 0.48);
    ctx.lineTo(w - 10, h * 0.48);
    ctx.lineTo(w - 6, h - 10);
    ctx.lineTo(12, h - 10);
    ctx.closePath();
  }, side, 1.8);
  // cabin / roof
  fillInk(ctx, () => wobbleRect(ctx, 6, 18, w - 14, h * 0.38, 10, rng), body, 2);
  fillInk(ctx, () => wobbleRect(ctx, 22, 10, w - 48, 16, 5, rng), PALETTE.window, 1.5);
  ctx.strokeStyle = 'rgba(42,36,31,0.35)';
  ctx.beginPath();
  ctx.moveTo(w / 2, 12);
  ctx.lineTo(w / 2, 24);
  ctx.stroke();
  // wheels tucked under side
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.ellipse(24, h - 9, 7, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(w - 26, h - 9, 7, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C9BFAE';
  ctx.beginPath();
  ctx.ellipse(24, h - 9, 3, 2, 0, 0, Math.PI * 2);
  ctx.ellipse(w - 26, h - 9, 3, 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = i % 2 === 0 ? PALETTE.mustard : '#E8E0D0';
  ctx.fillRect(w - 14, 28, 6, 8);
}

function drawVan(ctx, w, h, rng, i) {
  const bodies = ['#7A8B5C', '#6B8FA3', '#8A6B7A', '#B89A4A'];
  const body = bodies[i % 4];
  const side = shadeHex(body, 0.75);
  wash(ctx, () => blob(ctx, w / 2, h - 4, 34, 5, 8, 0.1, rng), '#2A241F', 0.16);
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(6, h * 0.42);
    ctx.lineTo(w - 8, h * 0.42);
    ctx.lineTo(w - 4, h - 10);
    ctx.lineTo(10, h - 10);
    ctx.closePath();
  }, side, 1.8);
  fillInk(ctx, () => wobbleRect(ctx, 4, 10, w - 12, h * 0.4, 7, rng), body, 2);
  fillInk(ctx, () => wobbleRect(ctx, w - 34, 16, 20, 18, 3, rng), PALETTE.window, 1.4);
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.ellipse(26, h - 8, 7, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(w - 28, h - 8, 7, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  fillInk(ctx, () => wobbleRect(ctx, 14, 24, 42, 16, 3, rng), '#F2EBE0', 1.4);
}

function drawKiosk(ctx, w, h, rng, i) {
  const awn = [PALETTE.awningAlt, PALETTE.awning, PALETTE.awningGold, '#6A5A7A', '#5A7A8A'][i % 5];
  const wall = i % 2 ? PALETTE.plasterAlt : PALETTE.plaster;
  wash(ctx, () => blob(ctx, w / 2, h - 3, 20, 4, 8, 0.1, rng), '#2A241F', 0.14);
  // side face
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w - 18, 28);
    ctx.lineTo(w - 4, 34);
    ctx.lineTo(w - 4, h - 6);
    ctx.lineTo(w - 18, h - 10);
    ctx.closePath();
  }, shadeHex(wall, 0.82), 1.6);
  fillInk(ctx, () => wobbleRect(ctx, 10, 28, w - 28, h - 36, 6, rng), wall, 2);
  ctx.fillStyle = awn;
  ctx.beginPath();
  ctx.moveTo(2, 28);
  ctx.lineTo(w - 14, 28);
  ctx.lineTo(w - 8, 14);
  ctx.lineTo(8, 14);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(2, 28);
    ctx.lineTo(w - 14, 28);
    ctx.lineTo(w - 8, 14);
    ctx.lineTo(8, 14);
    ctx.closePath();
  }, 1.8);
  for (let s = 0; s < 4; s++) {
    ctx.beginPath();
    ctx.arc(14 + s * 14, 28, 5, Math.PI, 0);
    ctx.stroke();
  }
  fillInk(ctx, () => wobbleRect(ctx, 16, 40, w - 44, 20, 3, rng), PALETTE.windowDark, 1.4);
  fillInk(ctx, () => wobbleRect(ctx, 18, 42, w - 48, 12, 2, rng), '#EDE4D4', 1.2);
}

function drawHouse(ctx, w, h, rng, i) {
  const walls = [PALETTE.plaster, PALETTE.plasterAlt, '#D2C0A8', '#C4B49A', '#DECDB8', '#C8BCA8'];
  const roofs = [PALETTE.roof, PALETTE.roofAlt, '#6A4A40', '#7A5548', '#5E6E78', '#8A5A48'];
  const wall = walls[i % walls.length];
  const roof = roofs[i % roofs.length];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 30, 5, 8, 0.1, rng), '#2A241F', 0.16);
  // Wide right side wall (reads as 3/4, not a flat stamp)
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w - 36, 42);
    ctx.lineTo(w - 4, 54);
    ctx.lineTo(w - 4, h - 6);
    ctx.lineTo(w - 36, h - 16);
    ctx.closePath();
  }, shadeHex(wall, 0.78), 1.8);
  // Front facade
  fillInk(ctx, () => wobbleRect(ctx, 10, 44, w - 46, h - 52, 4, rng), wall, 2);
  // Roof: front pitch + side plane
  ctx.fillStyle = roof;
  ctx.beginPath();
  ctx.moveTo(6, 48);
  ctx.lineTo(w * 0.42, 10);
  ctx.lineTo(w - 30, 48);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(6, 48);
    ctx.lineTo(w * 0.42, 10);
    ctx.lineTo(w - 30, 48);
    ctx.closePath();
  }, 2);
  ctx.fillStyle = shadeHex(roof, 0.85);
  ctx.beginPath();
  ctx.moveTo(w * 0.42, 10);
  ctx.lineTo(w - 8, 22);
  ctx.lineTo(w - 6, 52);
  ctx.lineTo(w - 30, 48);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w * 0.42, 10);
    ctx.lineTo(w - 8, 22);
    ctx.lineTo(w - 6, 52);
    ctx.lineTo(w - 30, 48);
    ctx.closePath();
  }, 1.6);
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - 18, h - 34, 18, 26, 2, rng), PALETTE.wood, 1.5);
  ctx.fillStyle = PALETTE.windowDark;
  ctx.fillRect(w / 2 - 12, h - 26, 6, 8);
  fillInk(ctx, () => wobbleRect(ctx, 20, 56, 16, 14, 2, rng), PALETTE.window, 1.3);
  fillInk(ctx, () => wobbleRect(ctx, w - 58, 56, 16, 14, 2, rng), PALETTE.window, 1.3);
  fillInk(ctx, () => wobbleRect(ctx, w * 0.55, 18, 9, 18, 2, rng), PALETTE.brick, 1.3);
  if (i % 2 === 0) {
    fillInk(ctx, () => wobbleRect(ctx, 18, 68, 20, 6, 2, rng), PALETTE.wood, 1.1);
    ctx.fillStyle = PALETTE.leaf;
    ctx.beginPath();
    ctx.arc(22, 66, 2.5, 0, Math.PI * 2);
    ctx.arc(30, 65, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawShop(ctx, w, h, rng, i) {
  const walls = [PALETTE.plaster, PALETTE.plasterAlt, '#D4C4B0', '#C8B8A4', '#DCCCB8', '#B8C4C0'];
  const awnings = [PALETTE.awning, PALETTE.awningGold, PALETTE.awningAlt, '#7A5A6A', '#5A7A8A', '#8A6B4A'];
  const wall = walls[i % walls.length];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 34, 5, 8, 0.1, rng), '#2A241F', 0.16);
  // Wide side face
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w - 32, 34);
    ctx.lineTo(w - 4, 46);
    ctx.lineTo(w - 4, h - 6);
    ctx.lineTo(w - 32, h - 16);
    ctx.closePath();
  }, shadeHex(wall, 0.78), 1.8);
  // Flat roof plane
  ctx.fillStyle = PALETTE.roofAlt;
  ctx.beginPath();
  ctx.moveTo(6, 34);
  ctx.lineTo(w - 26, 34);
  ctx.lineTo(w - 6, 42);
  ctx.lineTo(18, 42);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(6, 34);
    ctx.lineTo(w - 26, 34);
    ctx.lineTo(w - 6, 42);
    ctx.lineTo(18, 42);
    ctx.closePath();
  }, 1.5);
  fillInk(ctx, () => wobbleRect(ctx, 8, 40, w - 32, h - 48, 5, rng), wall, 2);
  const awn = awnings[i % awnings.length];
  ctx.fillStyle = awn;
  wobbleRect(ctx, 4, 28, w - 30, 16, 3, rng);
  ctx.fill();
  ink(ctx, () => wobbleRect(ctx, 4, 28, w - 30, 16, 3, rng), 1.8);
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#F2EBE0';
  for (let s = 0; s < 5; s++) ctx.fillRect(10 + s * 18, 30, 8, 12);
  ctx.restore();
  fillInk(ctx, () => wobbleRect(ctx, 16, 54, w - 50, 24, 3, rng), PALETTE.window, 1.5);
  fillInk(ctx, () => wobbleRect(ctx, 20, 58, w - 58, 14, 2, rng), '#F0E6D4', 1.3);
  fillInk(ctx, () => wobbleRect(ctx, w / 2 - 18, h - 36, 22, 28, 3, rng), PALETTE.wood, 1.5);
  ctx.fillStyle = PALETTE.brick;
  ctx.beginPath();
  ctx.arc(30, 74, 2, 0, Math.PI * 2);
  ctx.arc(40, 76, 2.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawBuilding(ctx, w, h, rng, i) {
  const tones = ['#9AA7AE', '#8A9A92', '#A89A8E', '#7E8E9A'];
  const tone = tones[i % tones.length];
  wash(ctx, () => blob(ctx, w / 2, h - 3, 38, 6, 8, 0.1, rng), '#2A241F', 0.16);
  // Side face
  fillInk(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w - 28, 14);
    ctx.lineTo(w - 4, 28);
    ctx.lineTo(w - 4, h - 8);
    ctx.lineTo(w - 28, h - 16);
    ctx.closePath();
  }, shadeHex(tone, 0.78), 2);
  // Roof top
  ctx.fillStyle = '#B0A898';
  ctx.beginPath();
  ctx.moveTo(6, 16);
  ctx.lineTo(w - 30, 16);
  ctx.lineTo(w - 6, 28);
  ctx.lineTo(22, 28);
  ctx.closePath();
  ctx.fill();
  ink(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(6, 16);
    ctx.lineTo(w - 30, 16);
    ctx.lineTo(w - 6, 28);
    ctx.lineTo(22, 28);
    ctx.closePath();
  }, 1.5);
  fillInk(ctx, () => wobbleRect(ctx, 8, 24, w - 36, h - 36, 4, rng), tone, 2.2);
  fillInk(ctx, () => wobbleRect(ctx, 5, 12, w - 34, 12, 2, rng), '#C4B8A4', 1.4);
  ctx.fillStyle = PALETTE.window;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const wx = 18 + col * 28 + (rng() - 0.5) * 2;
      const wy = 36 + row * 24;
      wobbleRect(ctx, wx, wy, 16, 12, 2, rng);
      ctx.fill();
      ink(ctx, () => wobbleRect(ctx, wx, wy, 16, 12, 2, rng), 1.1);
    }
  }
  // Side windows
  ctx.fillStyle = shadeHex(PALETTE.window, 0.85);
  for (let row = 0; row < 4; row++) {
    const wy = 44 + row * 28;
    ctx.fillRect(w - 22, wy, 10, 10);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(w - 22, wy, 10, 10);
  }
  fillInk(ctx, () => wobbleRect(ctx, 18, h - 34, w - 56, 16, 2, rng), '#E8DFD0', 1.4);
}

function shadeHex(hex, factor) {
  if (!hex || hex[0] !== '#' || hex.length < 7) return hex;
  const r = Math.round(parseInt(hex.slice(1, 3), 16) * factor);
  const g = Math.round(parseInt(hex.slice(3, 5), 16) * factor);
  const b = Math.round(parseInt(hex.slice(5, 7), 16) * factor);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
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
