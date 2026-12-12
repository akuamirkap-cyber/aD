import * as THREE from "three";
import type { Track } from "./track";
import type { ColliderWorld } from "./colliders";
import { pickClearTracksidePos } from "./cameraClearance";

/** Fixed trackside camera positions used by the Cinematic V2 action shots. */
export interface CameraStation {
  /** arc length the station covers (corner apex or jump crest) */
  s: number;
  pos: THREE.Vector3;
  /** crowd = spectator crane, jump = low side cam at the take-off, headon = car flies at the lens,
   *  corner = low cam at a corner exit (car slides out towards it, dust behind, then pans past) */
  kind: "crowd" | "jump" | "headon" | "corner";
  side: number;
  /** the shot ends once the car is this far past `s` */
  endAfter?: number;
}

interface ZoneLike {
  s0: number;
  s1: number;
  side: number;
  e0: number;
  e1: number;
}

/**
 * Stations for a stage: a crane behind the crowd on the outside of every spectator corner, a low
 * camera beside the landing of every crest, a head-on camera far down the road after the big
 * jumps, and a low camera on the outside of every corner exit.
 */
export function buildStations(
  track: Track,
  ground: (x: number, z: number) => number,
  zones: ZoneLike[],
  colliders?: ColliderWorld | null
): CameraStation[] {
  const out: CameraStation[] = [];
  const p = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  const tgt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  const hw = track.halfWidth;
  const lim = hw + track.shoulder;
  const at = (s: number, e: number, h: number) => {
    track.pointAt(s, p);
    const x = p.x + Math.cos(p.hdg) * e;
    const z = p.z - Math.sin(p.hdg) * e;
    return new THREE.Vector3(x, ground(x, z) + h, z);
  };
  // spectator cranes (the set-back zones are the ones on the outside of a corner)
  for (const zn of zones) {
    if (zn.e0 < lim + 8) continue;
    const mid = (zn.s0 + zn.s1) / 2;
    out.push({ s: track.wrapS(mid), pos: at(mid - 14, zn.side * (zn.e1 + 7), 13.5), kind: "crowd", side: zn.side, endAfter: 75 });
  }
  let side = 1;
  for (const j of track.jumps) {
    track.pointAt(j.s + 2, tgt);
    const picked = pickClearTracksidePos(
      j.s + 21,
      tgt.x,
      tgt.y + 0.8,
      tgt.z,
      side,
      [hw + 1.15, hw + 0.55, hw + 2.0],
      [0.85, 1.45, 2.4],
      track,
      ground,
      colliders
    );
    out.push({ s: j.s, pos: picked.pos, kind: "jump", side: picked.side });
    side = -side;
  }
  side = 1;
  for (const j of track.jumps) {
    if (j.h < 1.3) continue;
    track.pointAt(j.s + 35, tgt);
    const picked = pickClearTracksidePos(
      j.s + 92,
      tgt.x,
      tgt.y + 0.8,
      tgt.z,
      side,
      [hw + 1.1, hw + 0.5, hw + 1.8],
      [0.65, 1.35, 2.3],
      track,
      ground,
      colliders
    );
    out.push({ s: j.s, pos: picked.pos, kind: "headon", side: picked.side, endAfter: 118 });
    side = -side;
  }
  // corners: contiguous runs of real curvature, camera on the outside just past the exit
  const thr = 1 / (250 * track.layoutScale);
  const n = track.n;
  let start = -1;
  let sum = 0;
  for (let ii = 0; ii <= n; ii++) {
    const i = ii % n;
    const on = ii < n && Math.abs(track.kappa[i]) > thr;
    if (on) {
      if (start < 0) {
        start = ii;
        sum = 0;
      }
      sum += track.kappa[i];
    } else if (start >= 0) {
      if ((ii - start) * track.ds > 40) {
        const sExit = ii * track.ds;
        const outside = sum > 0 ? -1 : 1;
        track.pointAt(sExit - 12, tgt);
        const picked = pickClearTracksidePos(
          sExit + 22,
          tgt.x,
          tgt.y + 0.65,
          tgt.z,
          outside,
          [hw + 2.1, hw + 1.05, hw + 0.5],
          [1.25, 2.15, 2.9],
          track,
          ground,
          colliders
        );
        out.push({ s: sExit % track.length, pos: picked.pos, kind: "corner", side: picked.side, endAfter: 50 });
      }
      start = -1;
    }
  }
  return out;
}
