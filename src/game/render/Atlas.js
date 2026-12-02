import { PALETTE } from '../palette.js';
import { mulberry32, organicEllipse } from '../util.js';

/**
 * Runtime sprite sheet with imperfect inked strokes — looks hand-illustrated,
 * not icon-pack / AI-gradient.
 */
export class Atlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 1024;
    this.ctx = this.canvas.getContext('2d');
    this.frames = {};
    this._pts = [];
    this.built = false;
  }

  build() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, 1024, 1024);
    // paper tooth
    ctx.fillStyle = '#00000000';
    ctx.fillRect(0, 0, 1024, 1024);

    let x = 8;
    let y = 8;
    let rowH = 0;

    const place = (key, w, h, draw) => {
      if (x + w + 8 > 1024) {
        x = 8;
        y += rowH + 8;
        rowH = 0;
      }
      rowH = Math.max(rowH, h);
      ctx.save();
      ctx.translate(x, y);
      draw(ctx, w, h);
      ctx.restore();
      this.frames[key] = { x, y, w, h };
      x += w + 8;
    };

    const rng = mulberry32(0xc0ffee);

    place('cone', 48, 56, (c, w, h) => drawCone(c, w, h, rng));
    place('hydrant', 44, 56, (c, w, h) => drawHydrant(c, w, h, rng));
    place('bench', 72, 36, (c, w, h) => drawBench(c, w, h, rng));
    place('bike', 64, 40, (c, w, h) => drawBike(c, w, h, rng));
    for (let i = 0; i < 4; i++) {
      place(`person${i}`, 36, 52, (c, w, h) => drawPerson(c, w, h, rng, i));
    }
    for (let i = 0; i < 3; i++) {
      place(`tree${i}`, 72, 84, (c, w, h) => drawTree(c, w, h, rng, i));
    }
    for (let i = 0; i < 4; i++) {
      place(`car${i}`, 88, 48, (c, w, h) => drawCar(c, w, h, rng, i));
    }
    place('van', 100, 52, (c, w, h) => drawVan(c, w, h, rng));
    place('kiosk', 70, 70, (c, w, h) => drawKiosk(c, w, h, rng));
    for (let i = 0; i < 3; i++) {
      place(`house${i}`, 96, 88, (c, w, h) => drawHouse(c, w, h, rng, i));
    }
    for (let i = 0; i < 2; i++) {
      place(`shop${i}`, 110, 96, (c, w, h) => drawShop(c, w, h, rng, i));
    }
    place('building', 120, 140, (c, w, h) => drawBuilding(c, w, h, rng));
    place('crumb', 20, 16, (c, w, h) => drawCrumb(c, w, h, rng));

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

function inkStroke(ctx, pathFn, width = 2.2) {
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  pathFn();
  ctx.stroke();
}

function wobbleRect(ctx, x, y, w, h, r, rng) {
  ctx.beginPath();
  const inset = () => 0.6 + rng() * 1.2;
  ctx.moveTo(x + r, y + (rng() - 0.5) * inset());
  ctx.lineTo(x + w - r, y + (rng() - 0.5) * inset());
  ctx.quadraticCurveTo(x + w, y, x + w + (rng() - 0.5), y + r);
  ctx.lineTo(x + w + (rng() - 0.5) * inset(), y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h + (rng() - 0.5));
  ctx.lineTo(x + r, y + h + (rng() - 0.5) * inset());
  ctx.quadraticCurveTo(x, y + h, x + (rng() - 0.5), y + h - r);
  ctx.lineTo(x + (rng() - 0.5) * inset(), y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCone(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.cone;
  ctx.beginPath();
  ctx.moveTo(w * 0.5 + (rng() - 0.5) * 2, 4);
  ctx.lineTo(w - 4, h - 6);
  ctx.lineTo(4, h - 6);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 4);
    ctx.lineTo(w - 4, h - 6);
    ctx.lineTo(4, h - 6);
    ctx.closePath();
  }, 2);
  ctx.fillStyle = PALETTE.coneStripe;
  ctx.fillRect(6, h * 0.45, w - 12, 7);
  ctx.strokeStyle = PALETTE.ink;
  ctx.strokeRect(6, h * 0.45, w - 12, 7);
}

function drawHydrant(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.hydrant;
  wobbleRect(ctx, 12, 18, w - 24, h - 26, 6, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 12, 18, w - 24, h - 26, 6, rng));
  // cap
  ctx.beginPath();
  ctx.ellipse(w / 2, 16, 10, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // nozzles
  ctx.fillRect(4, 28, 10, 8);
  ctx.fillRect(w - 14, 28, 10, 8);
  ctx.strokeRect(4, 28, 10, 8);
  ctx.strokeRect(w - 14, 28, 10, 8);
  ctx.fillStyle = PALETTE.mustard;
  ctx.beginPath();
  ctx.arc(w / 2, 36, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawBench(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.bench;
  wobbleRect(ctx, 4, 10, w - 8, 10, 3, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 4, 10, w - 8, 10, 3, rng), 1.8);
  ctx.fillRect(8, 22, 6, h - 24);
  ctx.fillRect(w - 14, 22, 6, h - 24);
  ctx.strokeRect(8, 22, 6, h - 24);
  ctx.strokeRect(w - 14, 22, 6, h - 24);
  // slats
  ctx.strokeStyle = PALETTE.inkSoft;
  ctx.beginPath();
  ctx.moveTo(10, 14);
  ctx.lineTo(w - 10, 14);
  ctx.moveTo(10, 17);
  ctx.lineTo(w - 10, 17);
  ctx.stroke();
}

function drawBike(ctx, w, h, rng) {
  ctx.strokeStyle = PALETTE.bike;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(16, h - 12, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - 16, h - 12, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.moveTo(16, h - 12);
  ctx.lineTo(w * 0.45, h - 28);
  ctx.lineTo(w - 18, h - 12);
  ctx.moveTo(w * 0.45, h - 28);
  ctx.lineTo(w * 0.55, 10);
  ctx.lineTo(w - 22, 14);
  ctx.moveTo(w * 0.45, h - 28);
  ctx.lineTo(22, 16);
  ctx.stroke();
  // basket quirk
  ctx.fillStyle = PALETTE.awningGold;
  ctx.fillRect(8, 14, 12, 8);
  ctx.strokeRect(8, 14, 12, 8);
}

function drawPerson(ctx, w, h, rng, i) {
  const skin = PALETTE.person[i % PALETTE.person.length];
  const shirt = PALETTE.shirt[i % PALETTE.shirt.length];
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(w / 2, 12, 8, 0, Math.PI * 2);
  ctx.fill();
  inkStroke(ctx, () => {
    ctx.beginPath();
    ctx.arc(w / 2, 12, 8, 0, Math.PI * 2);
  }, 1.6);
  ctx.fillStyle = shirt;
  wobbleRect(ctx, 8, 20, w - 16, 18, 5, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 8, 20, w - 16, 18, 5, rng), 1.6);
  ctx.strokeStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.moveTo(12, 40);
  ctx.lineTo(10, h - 4);
  ctx.moveTo(w - 12, 40);
  ctx.lineTo(w - 10, h - 4);
  ctx.stroke();
  // tiny bag or hat quirk
  if (i % 2 === 0) {
    ctx.fillStyle = PALETTE.awning;
    ctx.fillRect(w - 14, 24, 8, 10);
    ctx.strokeRect(w - 14, 24, 8, 10);
  } else {
    ctx.fillStyle = PALETTE.brick;
    ctx.beginPath();
    ctx.ellipse(w / 2, 6, 9, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawTree(ctx, w, h, rng, i) {
  ctx.fillStyle = PALETTE.trunk;
  wobbleRect(ctx, w / 2 - 6, h * 0.45, 12, h * 0.5, 3, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, w / 2 - 6, h * 0.45, 12, h * 0.5, 3, rng), 1.8);
  const pts = [];
  organicEllipse(w / 2, h * 0.35, 26 + i * 2, 22 + i, 14, 0.12, rng, pts);
  ctx.fillStyle = i === 1 ? PALETTE.leafDark : PALETTE.leaf;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let p = 1; p < pts.length; p++) ctx.lineTo(pts[p].x, pts[p].y);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, () => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let p = 1; p < pts.length; p++) ctx.lineTo(pts[p].x, pts[p].y);
    ctx.closePath();
  }, 2);
  // fruit dots
  ctx.fillStyle = PALETTE.brick;
  ctx.beginPath();
  ctx.arc(w * 0.4, h * 0.3, 2.5, 0, Math.PI * 2);
  ctx.arc(w * 0.62, h * 0.38, 2, 0, Math.PI * 2);
  ctx.fill();
}

function drawCar(ctx, w, h, rng, i) {
  const body = PALETTE.carBody[i % PALETTE.carBody.length];
  ctx.fillStyle = body;
  wobbleRect(ctx, 4, 14, w - 8, h - 22, 10, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 4, 14, w - 8, h - 22, 10, rng), 2);
  ctx.fillStyle = PALETTE.window;
  wobbleRect(ctx, 18, 8, w - 40, 14, 4, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 18, 8, w - 40, 14, 4, rng), 1.5);
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(22, h - 8, 6, 0, Math.PI * 2);
  ctx.arc(w - 22, h - 8, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.mustard;
  ctx.fillRect(w - 10, 20, 4, 6);
}

function drawVan(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.carBody[2];
  wobbleRect(ctx, 4, 8, w - 8, h - 16, 8, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 4, 8, w - 8, h - 16, 8, rng), 2);
  ctx.fillStyle = PALETTE.window;
  ctx.fillRect(w - 28, 14, 16, 14);
  ctx.strokeRect(w - 28, 14, 16, 14);
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(24, h - 6, 6, 0, Math.PI * 2);
  ctx.arc(w - 24, h - 6, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#F2EBE0';
  ctx.font = '9px sans-serif';
  ctx.fillText('MAIL', 16, 28);
}

function drawKiosk(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.plaster;
  wobbleRect(ctx, 10, 22, w - 20, h - 28, 6, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 10, 22, w - 20, h - 28, 6, rng));
  // awning
  ctx.fillStyle = PALETTE.awningAlt;
  ctx.beginPath();
  ctx.moveTo(4, 24);
  ctx.lineTo(w - 4, 24);
  ctx.lineTo(w - 8, 14);
  ctx.lineTo(8, 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // scallops
  ctx.strokeStyle = PALETTE.ink;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(12 + i * 12, 24, 5, Math.PI, 0);
    ctx.stroke();
  }
  ctx.fillStyle = PALETTE.windowDark;
  ctx.fillRect(18, 34, w - 36, 16);
  ctx.strokeRect(18, 34, w - 36, 16);
  ctx.fillStyle = PALETTE.ink;
  ctx.font = 'bold 8px sans-serif';
  ctx.fillText('TEA', 24, 46);
}

function drawHouse(ctx, w, h, rng, i) {
  const wall = i === 1 ? PALETTE.plasterAlt : PALETTE.plaster;
  ctx.fillStyle = wall;
  wobbleRect(ctx, 10, 34, w - 20, h - 40, 4, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 10, 34, w - 20, h - 40, 4, rng));
  ctx.fillStyle = i === 2 ? PALETTE.roofAlt : PALETTE.roof;
  ctx.beginPath();
  ctx.moveTo(6, 38);
  ctx.lineTo(w / 2 + (rng() - 0.5) * 4, 8);
  ctx.lineTo(w - 6, 38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PALETTE.wood;
  ctx.fillRect(w / 2 - 8, h - 28, 16, 22);
  ctx.strokeRect(w / 2 - 8, h - 28, 16, 22);
  ctx.fillStyle = PALETTE.window;
  ctx.fillRect(18, 44, 14, 12);
  ctx.fillRect(w - 32, 44, 14, 12);
  ctx.strokeRect(18, 44, 14, 12);
  ctx.strokeRect(w - 32, 44, 14, 12);
  // chimney pot
  ctx.fillStyle = PALETTE.brick;
  ctx.fillRect(w * 0.68, 14, 8, 16);
  ctx.strokeRect(w * 0.68, 14, 8, 16);
}

function drawShop(ctx, w, h, rng, i) {
  ctx.fillStyle = PALETTE.plaster;
  wobbleRect(ctx, 8, 28, w - 16, h - 34, 5, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 8, 28, w - 16, h - 34, 5, rng));
  ctx.fillStyle = i === 0 ? PALETTE.awning : PALETTE.awningGold;
  ctx.fillRect(4, 22, w - 8, 14);
  ctx.strokeRect(4, 22, w - 8, 14);
  for (let s = 0; s < 6; s++) {
    ctx.beginPath();
    ctx.moveTo(8 + s * 16, 36);
    ctx.quadraticCurveTo(16 + s * 16, 42, 24 + s * 16, 36);
    ctx.stroke();
  }
  ctx.fillStyle = PALETTE.window;
  ctx.fillRect(14, 44, w - 28, 22);
  ctx.strokeRect(14, 44, w - 28, 22);
  ctx.fillStyle = PALETTE.ink;
  ctx.font = 'bold 9px sans-serif';
  ctx.fillText(i === 0 ? 'BOOKS' : 'BAKES', 28, 58);
  ctx.fillStyle = PALETTE.wood;
  ctx.fillRect(w / 2 - 10, h - 30, 20, 24);
  ctx.strokeRect(w / 2 - 10, h - 30, 20, 24);
}

function drawBuilding(ctx, w, h, rng) {
  ctx.fillStyle = '#9AA7AE';
  wobbleRect(ctx, 8, 8, w - 16, h - 14, 4, rng);
  ctx.fill();
  inkStroke(ctx, () => wobbleRect(ctx, 8, 8, w - 16, h - 14, 4, rng), 2.2);
  ctx.fillStyle = PALETTE.window;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const wx = 18 + col * 30;
      const wy = 16 + row * 22;
      ctx.fillRect(wx, wy, 16, 12);
      ctx.strokeRect(wx, wy, 16, 12);
    }
  }
  ctx.fillStyle = PALETTE.ink;
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText('CITY HALL', 22, h - 18);
}

function drawCrumb(ctx, w, h, rng) {
  ctx.fillStyle = PALETTE.crumb[1];
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, 7, 5, rng(), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 1.4;
  ctx.stroke();
}
