import { clamp, lerp, smoothstep, wrapAngle } from "./math";
import { Track, TrackQuery, makeQuery } from "./track";
import type { Vehicle, HeightFn } from "./vehicle";
import type { DriftDriver } from "./driver";
import type { ColliderWorld, Contact } from "./colliders";
import { resolveCarPairCollision, resolveVehicleWorldCollision } from "./collisionSolver";

/**
 * Rival rallycross: eight cars, one stage. Pure logic (no rendering) so it can run headless.
 *
 *  - Grid: 2 x 4 staggered standing start, three-second countdown.
 *  - Every car has the same physics and the same autonomous driver as the hero car. What differs is
 *    race craft: each driver picks a lane, pulls out to pass a slower car (inside of the next corner
 *    if it is free), holds its lane beside another car, and lifts instead of ramming.
 *  - Slipstream: tucked in behind another car the drag drops and the car gains on the straight.
 *  - Form: every rival's pace breathes in and out over ~15-25 s, so they attack and fade in turn;
 *    and the field is gently pulled towards the hero car (rivals far ahead ease off, rivals far
 *    behind push), so the fight stays around you for the whole race.
 *  - Contact: cars are solid for each other (three circles each, rigid-body impulses) — rubbing is
 *    racing. A car that ends up stranded is put back on the road.
 */

export interface Racer {
  id: number;
  hero: boolean;
  car: Vehicle;
  driver: DriftDriver;
  /** arc length / signed lateral offset on the stage */
  s: number;
  e: number;
  /** distance raced (m, continuous over laps; the start line is 0) */
  progress: number;
  pos: number;
  lane: number;
  passJ: number;
  passSide: number;
  draft: number;
  slingshot: number;
  respawns: number;
  /** set for one step when the car was put back on the road */
  teleported: boolean;
  w1: number;
  p1: number;
  w2: number;
  p2: number;
  base: { aLat: number; power: number; cdA: number };
  stuckT: number;
  offT: number;
  warpT: number;
  q: TrackQuery;
}

export type RaceState = "grid" | "race" | "finish";

export interface RaceInfo {
  state: RaceState;
  /** seconds to the start (0 once racing) */
  countdown: number;
  pos: number;
  total: number;
  lap: number;
  laps: number;
  finishPos: number;
  /** +1 = the hero just gained a place, -1 = just lost one (cleared by the reader) */
  change: number;
}

export class RaceManager {
  readonly racers: Racer[] = [];
  state: RaceState = "grid";
  countdown = 3.4;
  laps = 3;
  time = 0;
  finishPos = 0;
  /** the finish has been shown long enough: the owner should line the cars up again */
  wantRestart = false;
  // statistics (also used by the headless test)
  gained = 0;
  lost = 0;
  contacts = 0;
  warps = 0;
  change = 0;
  private finishT = 0;
  private tp = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  private ct: Contact[] = [];
  private order: Racer[] = [];

  constructor(private track: Track, private hf: HeightFn, cars: { car: Vehicle; driver: DriftDriver }[]) {
    cars.forEach((c, i) => {
      // deterministic, different rhythm for every rival
      const h = (k: number) => {
        const v = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453;
        return v - Math.floor(v);
      };
      this.racers.push({
        id: i,
        hero: i === 0,
        car: c.car,
        driver: c.driver,
        s: 0,
        e: 0,
        progress: 0,
        pos: i + 1,
        lane: 0,
        passJ: -1,
        passSide: 1,
        draft: 0,
        slingshot: 0,
        respawns: 0,
        teleported: false,
        w1: (Math.PI * 2) / (10 + 9 * h(1)),
        p1: h(2) * 6.283,
        w2: (Math.PI * 2) / (37 + 20 * h(3)),
        p2: h(4) * 6.283,
        base: { aLat: c.driver.cfg.aLat, power: c.car.cfg.powerScale, cdA: c.car.cfg.cdA },
        stuckT: 0,
        offT: 0,
        warpT: 0,
        q: makeQuery(),
      });
    });
    this.order = this.racers.slice();
    // a lap is 2.5 - 7 km: race distance ~9-15 km
    this.laps = clamp(Math.round(10000 / track.length), 2, 4);
  }

  get hero() {
    return this.racers[0];
  }

  get info(): RaceInfo {
    const h = this.hero;
    const c = this.change;
    this.change = 0;
    return {
      state: this.state,
      countdown: this.state === "grid" ? Math.max(0, this.countdown) : 0,
      pos: h.pos,
      total: this.racers.length,
      lap: clamp(Math.floor(h.progress / this.track.length) + 1, 1, this.laps),
      laps: this.laps,
      finishPos: this.finishPos,
      change: c,
    };
  }

  /** Line the field up: two columns, staggered rows, the hero on the second row. */
  grid() {
    const tr = this.track;
    // slot order: the hero takes slot 3 (P4), rivals fill the rest
    const slots = [3, 0, 1, 2, 4, 5, 6, 7];
    const gridOff = Math.min(2.35, Math.max(0.75, tr.halfWidth * 0.48));
    this.racers.forEach((r, i) => {
      const k = slots[i];
      const row = Math.floor(k / 2);
      const col = k % 2;
      const s = 12 - row * 6.8 - col * 2.4;
      const e = col === 0 ? gridOff : -gridOff;
      tr.pointAt(s, this.tp);
      const x = this.tp.x + Math.cos(this.tp.hdg) * e;
      const z = this.tp.z - Math.sin(this.tp.hdg) * e;
      r.car.reset(x, z, this.tp.hdg, 0, this.hf);
      r.driver.reset();
      r.lane = e;
      r.passJ = -1;
      r.draft = 0;
      r.slingshot = 0;
      r.s = tr.wrapS(s);
      r.e = e;
      r.progress = s;
      r.stuckT = r.offT = 0;
      r.teleported = true;
      this.restore(r);
      r.driver.laneOffset = e;
      r.driver.vCap = Infinity;
    });
    this.state = "grid";
    this.countdown = 3.4;
    this.finishPos = 0;
    this.finishT = 0;
    this.wantRestart = false;
    this.time = 0;
    this.gained = this.lost = this.contacts = this.warps = 0;
    for (const r of this.racers) r.warpT = 0;
    this.change = 0;
    this.rank(false);
  }

  private restore(r: Racer) {
    r.driver.cfg.aLat = r.base.aLat;
    r.car.cfg.powerScale = r.base.power;
    r.car.cfg.cdA = r.base.cdA;
  }

  /** Give the cars back to solo running. */
  release() {
    for (const r of this.racers) {
      this.restore(r);
      r.driver.laneOffset = 0;
      r.driver.vCap = Infinity;
    }
  }

  /** Clock time (not scaled by the pace): countdown and the pause after the finish. */
  tick(dt: number) {
    if (this.state === "grid") {
      this.countdown -= dt;
      if (this.countdown <= 0) this.state = "race";
    } else if (this.state === "finish") {
      this.finishT -= dt;
      if (this.finishT <= 0) this.wantRestart = true;
    }
  }

  private ds(a: Racer, b: Racer) {
    const L = this.track.length;
    let d = b.s - a.s;
    if (d > L / 2) d -= L;
    else if (d < -L / 2) d += L;
    return d;
  }

  /** Race craft for every car: pace, slipstream, lane choice. Call before the cars are stepped. */
  pre(dt: number, heroManual: boolean) {
    this.time += dt;
    const tr = this.track;
    const maxLane = Math.max(0.55, tr.halfWidth - Math.min(2.3, tr.halfWidth * 0.42));
    const hero = this.hero;
    const rs = this.racers;
    const vRef = Math.max(hero.car.speed, 18);
    // the stretched v2 stages are driven on the limit already: no extra corner speed there
    const fast = tr.layoutScale > 1;
    const paceMax = fast ? 0.985 : 1.0;
    // the middle of the rival pack
    const median = (this.order[3].progress + this.order[4].progress) * 0.5;
    for (const r of rs) {
      const V = r.car.speed;
      // ---- pace: form + the pull towards the hero (gaps measured in seconds, so it works at any speed)
      let pace: number;
      let power = 1;
      if (r.hero) {
        pace = 0.982;
        if (!heroManual) {
          // pulling away from the field (measured against the middle of the pack): gentle rubberband keeps pack close
          const lead = smoothstep(1.2, 4.2, (r.progress - median) / vRef);
          pace -= 0.055 * lead;
          power -= 0.22 * lead;
          // ...and dropped behind the pack: dig in and slice back through traffic
          const behind = smoothstep(0.5, 2.8, (median - r.progress) / vRef);
          pace = lerp(pace, paceMax + 0.018, behind);
          power += 0.28 * behind;
        }
      } else {
        const form = 0.5 + 0.5 * Math.sin(this.time * r.w1 + r.p1) * (0.65 + 0.35 * Math.sin(this.time * r.w2 + r.p2));
        pace = 0.935 + 0.085 * form;
        const gap = (r.progress - hero.progress) / vRef; // s, + = ahead of the hero
        if (gap > 0) {
          const a = smoothstep(1.0, 3.8, gap);
          pace -= 0.11 * a;
          power -= 0.28 * a;
          power -= 0.04 * smoothstep(1.0, 0.15, gap); // close fight stays wheel-to-wheel
        } else {
          const b = smoothstep(0.45, 2.5, -gap);
          const far = smoothstep(2.5, 6.2, -gap);
          pace = lerp(pace, paceMax + 0.04 * far, b);
          power += 0.34 * b + 0.28 * far;
          // right in the hero's mirror: launch aggressive overtake dives!
          const atk = smoothstep(2.2, 0.25, -gap);
          power += (fast ? 0.26 : 0.16) * atk;
          pace = lerp(pace, Math.max(pace, paceMax + 0.012), 0.78 * atk);
        }
      }
      // ---- traffic & wheel-to-wheel overtaking
      const look = 16 + V * 1.1;
      let ahead: Racer | null = null;
      let aheadDs = Infinity;
      let draft = 0;
      let target = 0;
      let vCap = Infinity;
      let beside = false;
      for (const o of rs) {
        if (o === r) continue;
        const ds = this.ds(r, o);
        const de = o.e - r.e;
        if (ds > 2 && ds < 36 && Math.abs(de) < 1.85) draft = Math.max(draft, 1 - ds / 36);
        if (Math.abs(ds) < 5.6 && Math.abs(de) < 2.2) {
          // door-to-door battle: hold compact parallel lane next to rival without bailing out
          const sgn = Math.abs(de) > 0.05 ? -Math.sign(de) : r.id < o.id ? 1 : -1;
          target = clamp(o.e + sgn * 2.22, -maxLane, maxLane);
          beside = true;
        } else if (ds > 0 && ds < look && ds < aheadDs && Math.abs(de) < 2.15) {
          ahead = o;
          aheadDs = ds;
        }
      }
      r.draft += (draft - r.draft) * Math.min(1, dt * 3.5);
      // Carryover slingshot keeps tow momentum alive after pulling out alongside the lead car
      if (draft > r.slingshot) r.slingshot = Math.min(1, r.slingshot + dt * 2.4);
      else r.slingshot = Math.max(0, r.slingshot - dt * 0.38);

      if (r.passJ >= 0) {
        const o = rs[r.passJ];
        const ds = this.ds(r, o);
        if (ds < -6.0 || ds > look * 1.7 + 12) r.passJ = -1;
        else if (!beside) {
          target = clamp(o.e + r.passSide * 2.28, -maxLane, maxLane);
          // only modulate throttle right at bumper-to-bumper overlap to avoid rear-ending
          if (ds > 0 && ds < 4.5 && Math.abs(o.e - r.e) < 1.85) vCap = o.car.speed + 0.6 + (ds - 3.6) * 0.9;
        }
      } else if (ahead && !beside) {
        const o: Racer = ahead;
        if (V - o.car.speed > -2.5 || aheadDs < 14 || r.slingshot > 0.25) {
          const kA = tr.curvatureAt(r.s + 35);
          const free = (side: number) => {
            const rawCand = o.e + side * 2.28;
            if (Math.abs(rawCand) > maxLane + 0.25) return false;
            const cand = clamp(rawCand, -maxLane, maxLane);
            if (Math.abs(cand - o.e) < 1.9) return false;
            for (const k of rs) {
              if (k === r || k === o) continue;
              if (Math.abs(this.ds(r, k)) < 9.5 && Math.abs(k.e - cand) < 1.95) return false;
            }
            return true;
          };
          // inside of the next corner (left turn: kappa > 0, inside = left = +), else the roomier side
          let side = Math.abs(kA) > 1 / 500 ? Math.sign(kA) : o.e > 0 ? -1 : 1;
          if (!free(side)) side = -side;
          if (free(side)) {
            r.passJ = o.id;
            r.passSide = side;
            target = clamp(o.e + side * 2.28, -maxLane, maxLane);
          } else if (aheadDs < 12) {
            vCap = Math.max(8, o.car.speed + (aheadDs - 5.2) * 0.7);
          }
        }
      }
      const effDraft = Math.max(r.draft, r.slingshot);
      if (r.hero && heroManual) {
        // the player drives: slipstream + slingshot tow boost applies cleanly
        r.driver.laneOffset = 0;
        r.driver.vCap = Infinity;
        r.car.cfg.powerScale = r.base.power * (1 + 0.1 * r.draft + 0.18 * r.slingshot);
        r.car.cfg.cdA = r.base.cdA * (1 - 0.55 * effDraft);
        continue;
      }
      const overtaking = r.passJ >= 0 || beside;
      const latRate = overtaking ? 5.2 : 3.2;
      const cornerCommit = 1 + (overtaking || r.slingshot > 0.3 ? 0.045 : 0);
      r.lane += clamp(target - r.lane, -latRate * dt, latRate * dt);
      r.driver.laneOffset = r.lane;
      r.driver.vCap = vCap;
      r.driver.cfg.aLat = r.base.aLat * pace * pace * cornerCommit;
      r.car.cfg.powerScale = r.base.power * power * (1 + 0.1 * r.draft + 0.18 * r.slingshot + (overtaking ? 0.05 : 0));
      r.car.cfg.cdA = r.base.cdA * (1 - 0.55 * effDraft);
    }
  }

  /** Drive and integrate the rivals (the hero is stepped by its owner). */
  stepRivals(dt: number) {
    for (const r of this.racers) {
      if (r.hero) continue;
      r.driver.update(dt, r.car, this.track);
      r.car.step(dt, this.hf);
    }
  }

  /**
   * Car against car, then car against scenery. Returns how hard the hero was hit (0..1).
   * @param world scenery colliders (optional); the hero is tested against it unless `heroManual`
   *              (its owner already does that with finer steps)
   */
  resolve(world: ColliderWorld | null, heroManual: boolean) {
    const rs = this.racers;
    let heroHit = 0;
    for (let i = 0; i < rs.length; i++) {
      const A = rs[i].car;
      for (let j = i + 1; j < rs.length; j++) {
        const B = rs[j].car;
        const dv = resolveCarPairCollision(A, B);
        if (dv > 0) {
          if (dv > 0.6) this.contacts++;
          if (i === 0) heroHit = Math.max(heroHit, Math.min(1, dv / 9));
        }
      }
    }
    if (world) {
      for (const r of rs) {
        if (r.hero && heroManual) continue;
        const dv = resolveVehicleWorldCollision(r.car, world, this.ct, r.car.prevX, r.car.prevZ);
        if (r.hero) heroHit = Math.max(heroHit, Math.min(1, dv / 16));
      }
    }
    return heroHit;
  }

  /** Bookkeeping after the cars moved: progress, places, stranded cars, the finish. */
  post(dt: number, heroManual: boolean) {
    const tr = this.track;
    const L = tr.length;
    for (const r of this.racers) {
      r.teleported = false;
      const q = tr.query(r.car.x, r.car.z, r.q);
      if (isFinite(q.dist)) {
        let d = q.s - r.s;
        if (d > L / 2) d -= L;
        else if (d < -L / 2) d += L;
        r.progress += d;
        r.s = q.s;
        r.e = q.e;
      }
      if (r.hero && heroManual) continue;
      // stranded: off the road for good, parked, or pointing the wrong way
      const off = !isFinite(q.dist) || Math.abs(q.e) > tr.halfWidth + tr.shoulder + 5;
      r.offT = off ? r.offT + dt : 0;
      const wrong = Math.abs(wrapAngle(r.car.yaw - q.hdg)) > 1.9;
      r.stuckT = r.car.speed < 2.5 || wrong ? r.stuckT + dt : 0;
      if (r.offT > 2.0 || r.stuckT > 2.6) this.rescue(r);
      // catch-up: a rival that has dropped right out of the fight rejoins at the back of the pack
      r.warpT += dt;
      if (!r.hero && this.state === "race" && r.warpT > 6) {
        const hero = this.hero;
        const vRef = Math.max(hero.car.speed, 18);
        if ((hero.progress - r.progress) / vRef > 5.5) {
          const back = Math.max(50, 2.4 * vRef);
          r.s = tr.wrapS(hero.s - back);
          r.progress = hero.progress - back;
          this.rescue(r, Math.max(14, hero.car.speed));
          r.respawns--;
          this.warps++;
          r.warpT = 0;
        }
      }
    }
    this.rank(true);
    if (this.state === "race" && this.hero.progress >= this.laps * L) {
      this.state = "finish";
      this.finishPos = this.hero.pos;
      this.finishT = 7;
    }
  }

  /** Put a stranded car back on the road in a free lane, rolling. */
  private rescue(r: Racer, speed = -1) {
    const tr = this.track;
    let lane = 0;
    for (const cand of [0, 2.9, -2.9, 1.5, -1.5]) {
      let ok = true;
      for (const o of this.racers) {
        if (o === r) continue;
        if (Math.abs(this.ds(r, o)) < 8 && Math.abs(o.e - cand) < 2.3) ok = false;
      }
      if (ok) {
        lane = cand;
        break;
      }
    }
    tr.pointAt(r.s, this.tp);
    const x = this.tp.x + Math.cos(this.tp.hdg) * lane;
    const z = this.tp.z - Math.sin(this.tp.hdg) * lane;
    r.car.reset(x, z, this.tp.hdg, speed > 0 ? speed : Math.max(14, 0.75 * r.driver.vTarget), this.hf);
    r.driver.reset();
    r.lane = lane;
    r.e = lane;
    r.passJ = -1;
    r.stuckT = r.offT = 0;
    r.respawns++;
    r.teleported = true;
  }

  private rank(count: boolean) {
    const before = this.hero.pos;
    this.order.sort((a, b) => b.progress - a.progress);
    this.order.forEach((r, i) => (r.pos = i + 1));
    const now = this.hero.pos;
    if (count && this.state === "race" && now !== before) {
      if (now < before) {
        this.gained += before - now;
        this.change = 1;
      } else {
        this.lost += now - before;
        this.change = -1;
      }
    }
  }
}
