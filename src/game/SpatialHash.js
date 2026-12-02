/**
 * Uniform grid spatial partition for broadphase queries.
 * Reused buffers; no per-frame allocations in query hot path when caller reuses result arrays.
 */
export class SpatialHash {
  constructor(cellSize, width, height) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(width / cellSize);
    this.rows = Math.ceil(height / cellSize);
    this.buckets = new Array(this.cols * this.rows);
    for (let i = 0; i < this.buckets.length; i++) this.buckets[i] = [];
    this._queryBuf = [];
  }

  clear() {
    for (let i = 0; i < this.buckets.length; i++) this.buckets[i].length = 0;
  }

  _index(cx, cy) {
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return -1;
    return cy * this.cols + cx;
  }

  insert(entity) {
    const cs = this.cellSize;
    const r = entity.radius;
    const minX = Math.max(0, ((entity.x - r) / cs) | 0);
    const maxX = Math.min(this.cols - 1, ((entity.x + r) / cs) | 0);
    const minY = Math.max(0, ((entity.y - r) / cs) | 0);
    const maxY = Math.min(this.rows - 1, ((entity.y + r) / cs) | 0);
    entity._cells = entity._cells || [];
    entity._cells.length = 0;
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const idx = this._index(cx, cy);
        this.buckets[idx].push(entity);
        entity._cells.push(idx);
      }
    }
  }

  remove(entity) {
    const cells = entity._cells;
    if (!cells) return;
    for (let c = 0; c < cells.length; c++) {
      const bucket = this.buckets[cells[c]];
      const i = bucket.indexOf(entity);
      if (i >= 0) {
        bucket[i] = bucket[bucket.length - 1];
        bucket.pop();
      }
    }
    cells.length = 0;
  }

  /** Returns unique entities overlapping circle; reuses internal buffer. */
  queryCircle(x, y, radius, out = this._queryBuf) {
    out.length = 0;
    const cs = this.cellSize;
    const minX = Math.max(0, ((x - radius) / cs) | 0);
    const maxX = Math.min(this.cols - 1, ((x + radius) / cs) | 0);
    const minY = Math.max(0, ((y - radius) / cs) | 0);
    const maxY = Math.min(this.rows - 1, ((y + radius) / cs) | 0);
    const stamp = (this._stamp = (this._stamp | 0) + 1);
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.buckets[this._index(cx, cy)];
        for (let i = 0; i < bucket.length; i++) {
          const e = bucket[i];
          if (e._qStamp === stamp) continue;
          e._qStamp = stamp;
          out.push(e);
        }
      }
    }
    return out;
  }
}
