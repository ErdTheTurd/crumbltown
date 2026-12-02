/**
 * Future P2P multiplayer seam.
 *
 * The simulation is driven by:
 *  - authoritative-ish local World state (positions, radii, scores, object states)
 *  - per-hole InputCommand each tick: either a direction { dx, dy } (bots,
 *    gamepads) or an absolute ground target { tx, ty } (pointer / finger)
 *
 * A WebRTC layer could later:
 *  1. Elect a host or use lockstep with shared seed
 *  2. Exchange InputCommand packets instead of full state
 *  3. Call world.session.applyCommands(world, commands) before world.step(dt)
 *
 * Team modes would only add a teamId per hole and change swallow rules.
 */
export class SessionStub {
  constructor() {
    this.mode = 'local';
    this.peerIds = [];
    this._buf = [];
  }

  /** @returns {{holeId:number, dx:number, dy:number, hasTarget:boolean, tx:number, ty:number}[]} */
  collectLocalCommands(holes) {
    const out = this._buf;
    out.length = 0;
    for (let i = 0; i < holes.length; i++) {
      const h = holes[i];
      if (!h.alive) continue;
      out.push({
        holeId: h.id,
        dx: h.inputX,
        dy: h.inputY,
        hasTarget: h.hasTarget,
        tx: h.targetX,
        ty: h.targetY,
      });
    }
    return out;
  }

  applyCommands(world, commands) {
    // Identity for local play; multiplayer would remap remote inputs here.
    for (let i = 0; i < commands.length; i++) {
      const c = commands[i];
      const h = world.holeById(c.holeId);
      if (!h || !h.alive) continue;
      if (c.hasTarget) h.setTarget(c.tx, c.ty);
      else h.setInput(c.dx, c.dy);
    }
  }
}
