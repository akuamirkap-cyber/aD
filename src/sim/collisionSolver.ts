import { clamp } from "./math";
import type { ColliderWorld, Contact } from "./colliders";
import type { Vehicle } from "./vehicle";

/** Three longitudinal hull circles approximating the car body footprint (4.44 m × 1.80 m). */
export const BODY_PROBE_OFFS = [1.32, 0, -1.32] as const;
export const BODY_PROBE_RADIUS = 0.90;

interface NormalAccum {
  nx: number;
  nz: number;
  pushed: number;
  impulseN: number;
}

function getEffectiveHullInertia(car: Vehicle): number {
  // Real chassis/bumper deformation + tyre contact patch scrub resist sudden spin on wall scrapes
  return Math.max(car.cfg.inertiaZ, 2350) * 1.45;
}

/**
 * Swept, sub-stepped car-vs-world rigid-body collision solver.
 *
 * Prevents fast AI or manual vehicles from tunneling ("bablas") through thin walls, guardrails,
 * or retaining barriers when moving at high speed, and applies heavy ~1.34-ton damped crush
 * dynamics (low restitution, Coulomb scrape friction, and deduplicated multi-probe pushout)
 * instead of featherweight pinball bounces.
 */
export function resolveVehicleWorldCollision(
  car: Vehicle,
  col: ColliderWorld,
  contacts: Contact[],
  prevX?: number,
  prevZ?: number,
): number {
  const m = Math.max(car.cfg.mass, 1340);
  const I = getEffectiveHullInertia(car);

  const endX = car.x;
  const endZ = car.z;
  const startX = prevX !== undefined && Number.isFinite(prevX) ? prevX : endX;
  const startZ = prevZ !== undefined && Number.isFinite(prevZ) ? prevZ : endZ;

  let remDx = endX - startX;
  let remDz = endZ - startZ;
  const moveDist = Math.hypot(remDx, remDz);

  // Max advance per substep is 0.32 m vs 0.90 m car radius (+ >=0.18 m wall radius = >=1.08 m):
  // mathematically guarantees the car center can never cross a wall centerline in a single check.
  const subSteps = clamp(Math.ceil(moveDist / 0.32), 1, 16);
  const origSpeed = Math.hypot(car.u, car.v);

  car.x = startX;
  car.z = startZ;

  let maxDv = 0;
  const accum: NormalAccum[] = [];

  for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
    const fracLeft = subSteps - stepIdx;
    car.x += remDx / fracLeft;
    car.z += remDz / fracLeft;
    remDx -= remDx / fracLeft;
    remDz -= remDz / fracLeft;

    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    let stepHit = false;

    // 1. Two-pass deduplicated positional depenetration so overlapping wall segments
    //    never push the car 2x-4x farther out than the true penetration depth.
    accum.length = 0;
    for (let pass = 0; pass < 2; pass++) {
      let moved = false;
      for (const off of BODY_PROBE_OFFS) {
        const px = car.x + sy * off;
        const pz = car.z + cy * off;
        col.probe(px, pz, BODY_PROBE_RADIUS, contacts);
        for (const ct of contacts) {
          let bucket: NormalAccum | null = null;
          for (let bi = 0; bi < accum.length; bi++) {
            const b = accum[bi];
            if (b.nx * ct.nx + b.nz * ct.nz > 0.88) {
              bucket = b;
              break;
            }
          }
          if (!bucket) {
            bucket = { nx: ct.nx, nz: ct.nz, pushed: 0, impulseN: 0 };
            accum.push(bucket);
          }

          // Only apply additional push beyond what was already resolved along this normal in pass 0
          const push = pass === 0 ? Math.max(0, ct.depth - bucket.pushed) : ct.depth;
          if (push > 1e-4) {
            car.x += ct.nx * push;
            car.z += ct.nz * push;
            bucket.pushed += push;
            moved = true;
            stepHit = true;
          }
        }
      }
      if (!moved) break;
    }

    // 2. Heavy sequential-impulse velocity response with low restitution (crushable steel + rail)
    if (stepHit) {
      for (let bi = 0; bi < accum.length; bi++) accum[bi].impulseN = 0;
      for (const off of BODY_PROBE_OFFS) {
        const px = car.x + sy * off;
        const pz = car.z + cy * off;
        col.probe(px, pz, BODY_PROBE_RADIUS + 0.02, contacts);
        for (const ct of contacts) {
          const rx = sy * off - ct.nx * BODY_PROBE_RADIUS;
          const rz = cy * off - ct.nz * BODY_PROBE_RADIUS;
          const vx = car.u * sy + car.v * cy + car.r * rz;
          const vz = car.u * cy - car.v * sy - car.r * rx;
          const vn = vx * ct.nx + vz * ct.nz;
          if (vn >= 0) continue;

          // Low restitution for heavy 1.34-ton vehicle impact; gentle scrapes don't bounce at all
          const speedIntoWall = -vn;
          const restitution = speedIntoWall > 4.0 ? 0.09 : 0.02;
          const k = rz * ct.nx - rx * ct.nz;
          const effMassInv = 1 / m + (k * k) / I;
          let J = (-(1 + restitution) * vn) / effMassInv;

          // Prevent redundant collinear contacts from stacking impulse beyond single-impact cap
          let bucket: NormalAccum | null = null;
          for (let bi = 0; bi < accum.length; bi++) {
            const b = accum[bi];
            if (b.nx * ct.nx + b.nz * ct.nz > 0.88) {
              bucket = b;
              break;
            }
          }
          if (!bucket) {
            bucket = { nx: ct.nx, nz: ct.nz, pushed: 0, impulseN: 0 };
            accum.push(bucket);
          }
          const maxFrameJ = m * speedIntoWall * 1.15;
          if (bucket.impulseN >= maxFrameJ) continue;
          J = Math.min(J, maxFrameJ - bucket.impulseN);
          if (J <= 0) continue;
          bucket.impulseN += J;

          const tx = -ct.nz;
          const tz = ct.nx;
          const vt = vx * tx + vz * tz;
          const kt = rz * tx - rx * tz;
          // Realistic tyre/chassis metal scrape friction along barriers & walls
          const muScrape = 0.28;
          const Jt = clamp(-vt / (1 / m + (kt * kt) / I), -muScrape * J, muScrape * J);

          const dvx = (J * ct.nx + Jt * tx) / m;
          const dvz = (J * ct.nz + Jt * tz) / m;
          car.u += dvx * sy + dvz * cy;
          car.v += dvx * cy - dvz * sy;

          // Damped angular kick preserves car weight and avoids exaggerated spinouts on corner touches
          const dR = clamp(((J * k + Jt * kt) / I) * 0.56, -0.75, 0.75);
          car.r = clamp(car.r + dR, -3.2, 3.2);

          maxDv = Math.max(maxDv, J / m);
        }
      }

      // Redirect remaining sweep distance along post-impact velocity so we slide along the wall
      const remainingSteps = subSteps - stepIdx - 1;
      if (remainingSteps > 0) {
        const postVx = car.u * sy + car.v * cy;
        const postVz = car.u * cy - car.v * sy;
        const postSpd = Math.hypot(postVx, postVz);
        const remDist = Math.hypot(remDx, remDz);
        if (postSpd > 0.05 && origSpeed > 0.05) {
          const scale = (remDist * Math.min(1, postSpd / origSpeed)) / postSpd;
          remDx = postVx * scale;
          remDz = postVz * scale;
        } else {
          remDx = 0;
          remDz = 0;
        }
      }
    }
  }

  // Soft wall-contact drag stabilizes residual yaw wobble right after hard barrier rubs
  if (maxDv > 0.5) {
    car.r *= clamp(1 - Math.min(0.28, maxDv * 0.03), 0.72, 1);
  }

  return maxDv;
}

/**
 * Heavy mass-weighted car-to-car collision resolver for both Race races & Tandem runs.
 * Uses deduplicated deepest-pair separation and realistic low-bounce door-banging physics.
 */
export function resolveCarPairCollision(A: Vehicle, B: Vehicle): number {
  const dx = A.x - B.x;
  const dz = A.z - B.z;
  if (dx * dx + dz * dz > 26) return 0;

  const sA = Math.sin(A.yaw);
  const cA = Math.cos(A.yaw);
  const sB = Math.sin(B.yaw);
  const cB = Math.cos(B.yaw);

  const mA = Math.max(A.cfg.mass, 1340);
  const mB = Math.max(B.cfg.mass, 1340);
  const IA = getEffectiveHullInertia(A);
  const IB = getEffectiveHullInertia(B);
  const invSum = 1 / mA + 1 / mB;
  const wA = (1 / mA) / invSum;
  const wB = (1 / mB) / invSum;

  let maxDv = 0;
  let maxDepth = 0;
  let bestNx = 0;
  let bestNz = 0;
  let bestOa = 0;
  let bestOb = 0;

  // Find the primary deepest overlapping pair first so two touching multi-circle hulls
  // separate by exact penetration depth rather than summing 4-7 overlapping circles!
  for (const oa of BODY_PROBE_OFFS) {
    for (const ob of BODY_PROBE_OFFS) {
      const ax = A.x + sA * oa;
      const az = A.z + cA * oa;
      const bx = B.x + sB * ob;
      const bz = B.z + cB * ob;
      const ox = ax - bx;
      const oz = az - bz;
      const d = Math.hypot(ox, oz);
      const depth = 2 * BODY_PROBE_RADIUS - d;
      if (depth > maxDepth) {
        maxDepth = depth;
        if (d > 1e-5) {
          bestNx = ox / d;
          bestNz = oz / d;
        } else {
          bestNx = 1;
          bestNz = 0;
        }
        bestOa = oa;
        bestOb = ob;
      }
    }
  }

  if (maxDepth <= 0) return 0;

  A.x += bestNx * maxDepth * wA;
  A.z += bestNz * maxDepth * wA;
  B.x -= bestNx * maxDepth * wB;
  B.z -= bestNz * maxDepth * wB;

  const rax = sA * bestOa - bestNx * BODY_PROBE_RADIUS;
  const raz = cA * bestOa - bestNz * BODY_PROBE_RADIUS;
  const rbx = sB * bestOb + bestNx * BODY_PROBE_RADIUS;
  const rbz = cB * bestOb + bestNz * BODY_PROBE_RADIUS;

  const vax = A.u * sA + A.v * cA + A.r * raz;
  const vaz = A.u * cA - A.v * sA - A.r * rax;
  const vbx = B.u * sB + B.v * cB + B.r * rbz;
  const vbz = B.u * cB - B.v * sB - B.r * rbx;

  const vn = (vax - vbx) * bestNx + (vaz - vbz) * bestNz;
  if (vn >= 0) return 0;

  const ka = raz * bestNx - rax * bestNz;
  const kb = rbz * bestNx - rbx * bestNz;
  const restitution = -vn > 3.5 ? 0.08 : 0.02;
  const J = (-(1 + restitution) * vn) / (invSum + (ka * ka) / IA + (kb * kb) / IB);

  const tx = -bestNz;
  const tz = bestNx;
  const vt = (vax - vbx) * tx + (vaz - vbz) * tz;
  const kta = raz * tx - rax * tz;
  const ktb = rbz * tx - rbx * tz;
  const Jt = clamp(-vt / (invSum + (kta * kta) / IA + (ktb * ktb) / IB), -0.22 * J, 0.22 * J);

  const dax = (J * bestNx + Jt * tx) / mA;
  const daz = (J * bestNz + Jt * tz) / mA;
  const dbx = (-J * bestNx - Jt * tx) / mB;
  const dbz = (-J * bestNz - Jt * tz) / mB;

  A.u += dax * sA + daz * cA;
  A.v += dax * cA - daz * sA;
  B.u += dbx * sB + dbz * cB;
  B.v += dbx * cB - dbz * sB;

  A.r = clamp(A.r + clamp(((J * ka + Jt * kta) / IA) * 0.34, -0.55, 0.55), -3.2, 3.2);
  B.r = clamp(B.r - clamp(((J * kb + Jt * ktb) / IB) * 0.34, -0.55, 0.55), -3.2, 3.2);

  maxDv = J / Math.min(mA, mB);
  return maxDv;
}
