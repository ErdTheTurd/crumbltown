/**
 * Mouse: hole aims toward pointer in world space.
 * Touch: drag-anywhere virtual stick — origin at touch start.
 *
 * Coordinates are always CSS pixels (matching camera.viewW/H and the
 * ctx transform after setTransform(dpr)). Never use canvas.width/height here.
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.pointerX = 0;
    this.pointerY = 0;
    this.hasPointer = false;
    this.touchActive = false;
    this.stickOX = 0;
    this.stickOY = 0;
    this.stickX = 0;
    this.stickY = 0;
    this.mode = 'mouse'; // mouse | touch
    this._onMove = this._onMove.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);

    canvas.addEventListener('mousemove', this._onMove);
    canvas.addEventListener('mousedown', this._onDown);
    window.addEventListener('mouseup', this._onUp);
    canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    canvas.addEventListener('touchend', this._onTouchEnd);
    canvas.addEventListener('touchcancel', this._onTouchEnd);
  }

  destroy() {
    const c = this.canvas;
    c.removeEventListener('mousemove', this._onMove);
    c.removeEventListener('mousedown', this._onDown);
    window.removeEventListener('mouseup', this._onUp);
    c.removeEventListener('touchstart', this._onTouchStart);
    c.removeEventListener('touchmove', this._onTouchMove);
    c.removeEventListener('touchend', this._onTouchEnd);
    c.removeEventListener('touchcancel', this._onTouchEnd);
  }

  /** Map client coords → CSS pixels relative to the canvas element. */
  _clientToCanvas(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const cssW = this.canvas.clientWidth || r.width;
    const cssH = this.canvas.clientHeight || r.height;
    return {
      x: ((clientX - r.left) / (r.width || 1)) * cssW,
      y: ((clientY - r.top) / (r.height || 1)) * cssH,
    };
  }

  _onMove(e) {
    this.mode = 'mouse';
    const p = this._clientToCanvas(e.clientX, e.clientY);
    this.pointerX = p.x;
    this.pointerY = p.y;
    this.hasPointer = true;
  }

  _onDown(e) {
    this.mode = 'mouse';
    this.hasPointer = true;
    const p = this._clientToCanvas(e.clientX, e.clientY);
    this.pointerX = p.x;
    this.pointerY = p.y;
  }

  _onUp() {}

  _onTouchStart(e) {
    e.preventDefault();
    this.mode = 'touch';
    const t = e.changedTouches[0];
    const p = this._clientToCanvas(t.clientX, t.clientY);
    this.touchActive = true;
    this.stickOX = p.x;
    this.stickOY = p.y;
    this.stickX = p.x;
    this.stickY = p.y;
    this.hasPointer = true;
  }

  _onTouchMove(e) {
    e.preventDefault();
    if (!this.touchActive) return;
    const t = e.changedTouches[0];
    const p = this._clientToCanvas(t.clientX, t.clientY);
    this.stickX = p.x;
    this.stickY = p.y;
  }

  _onTouchEnd(e) {
    if (e.touches.length === 0) {
      this.touchActive = false;
      this.hasPointer = false;
    }
  }

  /**
   * @param {import('../entities/Hole.js').Hole} hole
   * @param {{screenToWorld:(sx:number,sy:number)=>{x:number,y:number}}} camera
   */
  applyToHole(hole, camera) {
    if (!hole || !hole.alive) return;

    if (this.mode === 'touch' && this.touchActive) {
      let dx = this.stickX - this.stickOX;
      let dy = this.stickY - this.stickOY;
      const len = Math.hypot(dx, dy);
      const dead = 12; // CSS px
      if (len < dead) {
        hole.setInput(0, 0);
        return;
      }
      const max = 70; // CSS px → full throw
      const mag = Math.min(1, (len - dead) / max);
      dx = (dx / len) * mag;
      dy = (dy / len) * mag;
      hole.setInput(dx, dy);
      return;
    }

    if (this.mode === 'mouse' && this.hasPointer) {
      const world = camera.screenToWorld(this.pointerX, this.pointerY);
      const dx = world.x - hole.x;
      const dy = world.y - hole.y;
      const len = Math.hypot(dx, dy);
      if (len < 8) {
        hole.setInput(0, 0);
        return;
      }
      const mag = Math.min(1, len / (hole.radius * 2.5 + 40));
      hole.setInput((dx / len) * mag, (dy / len) * mag);
      return;
    }

    hole.setInput(0, 0);
  }

  drawStick(ctx) {
    if (this.mode !== 'touch' || !this.touchActive) return;
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#2A241F';
    ctx.fillStyle = '#F2EBE0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(this.stickOX, this.stickOY, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.arc(this.stickX, this.stickY, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
