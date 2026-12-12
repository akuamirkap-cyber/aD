import * as THREE from "three";
import type { ColliderWorld, Contact } from "./colliders";
import type { Track, TrackPoint } from "./track";

const tmpContacts: Contact[] = [];
const tmpTp: TrackPoint = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };

/**
 * Checks whether the ray from `cam` -> `target` has an unobstructed line of sight
 * over terrain crests/embankments and through trackside barriers, guardrails, walls, boulders, or trunks.
 */
export function isSightlineClear(
  camX: number,
  camY: number,
  camZ: number,
  tgtX: number,
  tgtY: number,
  tgtZ: number,
  ground: (x: number, z: number) => number,
  colliders?: ColliderWorld | null
): boolean {
  const gCam = ground(camX, camZ);
  if (camY < gCam + 0.36) return false;

  if (colliders && colliders.count > 0) {
    // Reject spots physically overlapping a wall, guardrail, post, boulder, or trunk below treetop height
    colliders.probe(camX, camZ, 0.95, tmpContacts);
    if (tmpContacts.length > 0 && camY < gCam + 2.35) return false;
  }

  const dx = tgtX - camX;
  const dy = tgtY - camY;
  const dz = tgtZ - camZ;
  const samples = 8;
  for (let i = 1; i < samples; i++) {
    const u = i / samples;
    const px = camX + dx * u;
    const py = camY + dy * u;
    const pz = camZ + dz * u;
    const gp = ground(px, pz);
    // Terrain crest / earth bank blocking view of the car
    if (gp + 0.36 > py) return false;

    if (colliders && colliders.count > 0) {
      colliders.probe(px, pz, 0.55, tmpContacts);
      // Trackside barriers, retaining walls, distance boards & trunks block low/eye-level rays;
      // elevated crane shots (>1.85m above local terrain) safely look down over barriers.
      if (tmpContacts.length > 0 && py < gp + 1.85) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Evaluates candidate trackside offsets & heights so static trackside/jump/corner cameras
 * pick an unobstructed vantage point on the road-clear side of guardrails, snowbanks, and crests.
 */
export function pickClearTracksidePos(
  s: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  prefSide: number,
  offsets: readonly number[],
  heights: readonly number[],
  track: Track,
  ground: (x: number, z: number) => number,
  colliders?: ColliderWorld | null
): { pos: THREE.Vector3; side: number } {
  track.pointAt(s, tmpTp);
  const lx = Math.cos(tmpTp.hdg);
  const lz = -Math.sin(tmpTp.hdg);

  const sides = [prefSide, -prefSide];
  let bestPos: THREE.Vector3 | null = null;
  let bestSide = prefSide;
  let bestPenalty = Infinity;

  for (const h of heights) {
    for (const off of offsets) {
      for (const sd of sides) {
        const cx = tmpTp.x + lx * sd * off;
        const cz = tmpTp.z + lz * sd * off;
        const g = ground(cx, cz);
        const cy = Math.max(g + h, tmpTp.y + h);
        if (isSightlineClear(cx, cy, cz, targetX, targetY, targetZ, ground, colliders)) {
          return { pos: new THREE.Vector3(cx, cy, cz), side: sd };
        }
        // Fallback score if even alternate candidates have minor graze
        let pen = Math.max(0, g - tmpTp.y) * 2.0 + (sd === prefSide ? 0 : 0.4) + h * 0.25;
        if (colliders && colliders.count > 0) {
          colliders.probe(cx, cz, 0.9, tmpContacts);
          pen += tmpContacts.length * 4.0;
        }
        if (pen < bestPenalty) {
          bestPenalty = pen;
          bestPos = new THREE.Vector3(cx, cy + 0.9, cz);
          bestSide = sd;
        }
      }
    }
  }

  return {
    pos: bestPos ?? new THREE.Vector3(tmpTp.x + lx * prefSide * offsets[0], ground(tmpTp.x, tmpTp.z) + heights[0], tmpTp.z + lz * prefSide * offsets[0]),
    side: bestSide,
  };
}

/**
 * Per-frame physical clearance guard for moving cameras (chase, orbit, wide, low-side, AOR, pose).
 * Smoothly elevates or nudges the camera out of walls, embankments, trunks, and terrain crests so the
 * rally car never gets hidden behind an obstacle.
 */
export function guardCameraPosition(
  pos: THREE.Vector3,
  tgtX: number,
  tgtY: number,
  tgtZ: number,
  ground: (x: number, z: number) => number,
  colliders?: ColliderWorld | null,
  isAerial = false
): void {
  // 1. Keep the camera body itself outside solid trunks/walls/guardrails when near ground level
  const gEnd = ground(pos.x, pos.z);
  let minCamY = gEnd + (isAerial ? 1.4 : 0.52);

  if (colliders && colliders.count > 0 && pos.y < gEnd + 2.5) {
    colliders.probe(pos.x, pos.z, 0.9, tmpContacts);
    if (tmpContacts.length > 0) {
      let pushX = 0;
      let pushZ = 0;
      for (const c of tmpContacts) {
        pushX += c.nx * (c.depth + 0.12);
        pushZ += c.nz * (c.depth + 0.12);
      }
      const pLen = Math.hypot(pushX, pushZ);
      if (pLen > 0.01 && pLen < 2.2) {
        pos.x += pushX;
        pos.z += pushZ;
      } else {
        // Inside dense/thick obstacle: lift over it
        minCamY = Math.max(minCamY, gEnd + 2.15);
      }
    }
  }

  // 2. Ensure ray from car target -> camera does not dip below a terrain crest or behind a barrier
  const dx = pos.x - tgtX;
  const dz = pos.z - tgtZ;
  const steps = 6;
  for (let i = 2; i <= steps; i++) {
    const u = i / steps;
    const px = tgtX + dx * u;
    const pz = tgtZ + dz * u;
    const gp = ground(px, pz);
    const neededMidY = gp + 0.45;
    const reqEndYFromGround = tgtY + (neededMidY - tgtY) / u;
    if (reqEndYFromGround > minCamY) {
      minCamY = reqEndYFromGround;
    }

    if (colliders && colliders.count > 0) {
      colliders.probe(px, pz, 0.5, tmpContacts);
      if (tmpContacts.length > 0) {
        const currMidY = tgtY + (Math.max(pos.y, minCamY) - tgtY) * u;
        if (currMidY < gp + 1.65) {
          const reqOverWall = tgtY + (gp + 1.72 - tgtY) / u;
          if (reqOverWall > minCamY) {
            minCamY = reqOverWall;
          }
        }
      }
    }
  }

  // Cap unreasonable spikes while always clearing immediate walls/crests
  if (pos.y < minCamY) {
    pos.y = Math.min(minCamY, gEnd + 16);
  }
}
