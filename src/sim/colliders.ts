/**
 * Static collision world for manual driving: tree trunks, rocks, fence posts, bales and pillars are
 * circles; guard rails and stone walls are capsule segments. Everything lives in a uniform spatial
 * hash so the car only tests the handful of obstacles around it.
 */
export interface CircleCollider {
  x: number;
  z: number;
  r: number;
}

export interface SegmentCollider {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  r: number;
}

export interface Contact {
  /** penetration depth (m, >0 when overlapping) */
  depth: number;
  /** unit normal pointing from the obstacle towards the probe */
  nx: number;
  nz: number;
}

export class ColliderWorld {
  readonly circles: CircleCollider[] = [];
  readonly segs: SegmentCollider[] = [];
  private cell = 12;
  private grid = new Map<number, number[]>();
  private stamp: Uint32Array = new Uint32Array(0);
  private stampId = 1;
  private built = false;

  addCircle(x: number, z: number, r: number) {
    this.circles.push({ x, z, r });
    this.built = false;
  }

  addSegment(ax: number, az: number, bx: number, bz: number, r: number) {
    this.segs.push({ ax, az, bx, bz, r });
    this.built = false;
  }

  get count() {
    return this.circles.length + this.segs.length;
  }

  private key(cx: number, cz: number) {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  private insert(id: number, minX: number, minZ: number, maxX: number, maxZ: number) {
    const c = this.cell;
    const x0 = Math.floor(minX / c);
    const x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c);
    const z1 = Math.floor(maxZ / c);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) this.grid.set(k, (arr = []));
        arr.push(id);
      }
    }
  }

  build() {
    this.grid.clear();
    this.circles.forEach((s, i) => this.insert(i, s.x - s.r, s.z - s.r, s.x + s.r, s.z + s.r));
    this.segs.forEach((s, i) => {
      const id = -(i + 1);
      this.insert(id, Math.min(s.ax, s.bx) - s.r, Math.min(s.az, s.bz) - s.r, Math.max(s.ax, s.bx) + s.r, Math.max(s.az, s.bz) + s.r);
    });
    this.stamp = new Uint32Array(this.circles.length + this.segs.length + 1);
    this.built = true;
  }

  /** All contacts of a probe circle (x, z, radius) with the world. */
  probe(x: number, z: number, radius: number, out: Contact[]) {
    out.length = 0;
    if (!this.built) this.build();
    const c = this.cell;
    const x0 = Math.floor((x - radius - 1) / c);
    const x1 = Math.floor((x + radius + 1) / c);
    const z0 = Math.floor((z - radius - 1) / c);
    const z1 = Math.floor((z + radius + 1) / c);
    const sid = ++this.stampId;
    const nC = this.circles.length;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.grid.get(this.key(cx, cz));
        if (!arr) continue;
        for (const id of arr) {
          const si = id >= 0 ? id : nC - id - 1;
          if (this.stamp[si] === sid) continue;
          this.stamp[si] = sid;
          let px: number;
          let pz: number;
          let r: number;
          if (id >= 0) {
            const s = this.circles[id];
            px = s.x;
            pz = s.z;
            r = s.r;
          } else {
            const s = this.segs[-id - 1];
            const dx = s.bx - s.ax;
            const dz = s.bz - s.az;
            const l2 = dx * dx + dz * dz;
            const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
            px = s.ax + dx * t;
            pz = s.az + dz * t;
            r = s.r;
          }
          const ox = x - px;
          const oz = z - pz;
          const d = Math.sqrt(ox * ox + oz * oz);
          const depth = radius + r - d;
          if (depth > 0) {
            const inv = d > 1e-6 ? 1 / d : 0;
            out.push({ depth, nx: d > 1e-6 ? ox * inv : 1, nz: d > 1e-6 ? oz * inv : 0 });
          }
        }
      }
    }
    return out;
  }
}
