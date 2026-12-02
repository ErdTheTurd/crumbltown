/**
 * Future P2P multiplayer seam.
 *
 * The simulation is driven by:
 *  - authoritative-ish local World state (positions, radii, scores, object states)
 *  - per-hole InputCommand { dx, dy } each tick
 *
 * A WebRTC layer could later:
 *  1. Elect a host or use lockstep with shared seed
 *  2. Exchange InputCommand packets instead of full state
 *  3. Call world.applyCommands(commandsByHoleId) before world.step(dt)
 *
 * v1 is single-player + bots only — this stub documents the contract.
 */
export class SessionStub {
  constructor() {
    this.mode = 'local';
    this.peerIds = [];
  }

  /** @returns {{holeId:number, dx:number, dy:number}[]} */
  collectLocalCommands(holes) {
    const out = [];
    for (let i = 0; i < holes.length; i++) {
      const h = holes[i];
      if (!h.alive) continue;
      out.push({ holeId: h.id, dx: h.inputX, dy: h.inputY });
    }
    return out;
  }

  applyCommands(world, commands) {
    // Identity for local play; multiplayer would remap remote inputs here.
    for (let i = 0; i < commands.length; i++) {
      const c = commands[i];
      const h = world.holeById(c.holeId);
      if (h && h.alive) h.setInput(c.dx, c.dy);
    }
  }
}
