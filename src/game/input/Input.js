/**
 * Mouse + touch: hole tracks the pointer in world space.
 * Dragging a finger is equally direct — no virtual-stick inertia.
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

    window.addEventListener('mousemove', this._onMove);
    canvas.addEventListener('mousedown', this._onDown);
    window.addEventListener('mouseup', this._onUp);
    canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    canvas.addEventListener('touchend', this._onTouchEnd);
    canvas.addEventListener('touchcancel', this._onTouchEnd);
  }

  destroy() {
    const c = this.canvas;
    window.removeEventListener('mousemove', this._onMove);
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
    this.pointerX = p.x;
    this.pointerY = p.y;
    this.hasPointer = true;
  }

  _onTouchMove(e) {
    e.preventDefault();
    if (!this.touchActive) return;
    const t = e.changedTouches[0];
    const p = this._clientToCanvas(t.clientX, t.clientY);
    this.stickX = p.x;
    this.stickY = p.y;
    this.pointerX = p.x;
    this.pointerY = p.y;
  }

  _onTouchEnd(e) {
    if (e.touches.length === 0) {
      this.touchActive = false;
      if (this.mode === 'touch') this.hasPointer = false;
    }
  }

  /**
   * @param {import('../entities/Hole.js').Hole} hole
   * @param {{screenToWorld:(sx:number,sy:number)=>{x:number,y:number},viewW:number,viewH:number,vz:number}} camera
   */
  applyToHole(hole, camera) {
    if (!hole || !hole.alive) return;

    const active =
      (this.mode === 'touch' && this.touchActive) ||
      (this.mode === 'mouse' && this.hasPointer);

    if (!active) {
      hole.clearTarget();
      return;
    }

    const px = Math.max(0, Math.min(camera.viewW || 1, this.pointerX));
    const py = Math.max(0, Math.min(camera.viewH || 1, this.pointerY));
    const world = camera.screenToWorld(px, py);
    if (Number.isFinite(world.x) && Number.isFinite(world.y)) {
      hole.setTarget(world.x, world.y);
    }
  }

  getSteer(camera) {
    const active =
      (this.mode === 'touch' && this.touchActive) ||
      (this.mode === 'mouse' && this.hasPointer);
    if (!active || !camera) return { hasTarget: false, tx: 0, ty: 0, dx: 0, dy: 0 };
    const px = Math.max(0, Math.min(camera.viewW || 1, this.pointerX));
    const py = Math.max(0, Math.min(camera.viewH || 1, this.pointerY));
    const w = camera.screenToWorld(px, py);
    if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) {
      return { hasTarget: false, tx: 0, ty: 0, dx: 0, dy: 0 };
    }
    return { hasTarget: true, tx: w.x, ty: w.y, dx: 0, dy: 0 };
  }

  /** Soft fingertip marker — not a virtual stick (steering is absolute). */
  drawStick(ctx) {
    if (this.mode !== 'touch' || !this.touchActive) return;
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#F2EBE0';
    ctx.strokeStyle = '#2A241F';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(this.pointerX, this.pointerY, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(this.pointerX, this.pointerY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
