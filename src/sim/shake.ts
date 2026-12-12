import * as THREE from "three";
import { ValueNoise, clamp } from "./math";
export type ShakeLevel = "off" | "realistic" | "intense";

/**
 * Landing camera shake, built to read as a physical event rather than a canned wobble:
 *
 *  - Trauma model: every impact adds trauma, shake amplitude = trauma^2 and trauma decays linearly,
 *    so big hits ring out longer while small ones die quickly (non-linear fall-off feels natural).
 *  - Smooth multi-octave value noise (not sines) drives yaw / pitch / roll and a little translation;
 *    rotation dominates because that is what makes a real camera image jump.
 *  - The "thud": underdamped springs for vertical travel, pitch and roll receive a velocity kick at
 *    the moment of impact. The camera dips with the landing, rebounds and settles in a few cycles,
 *    like a camera rig / operator absorbing the hit through the ground.
 *  - Strength scales with landing speed, falls off with camera-to-car distance and depends on how
 *    the shot is mounted (ground tripod near the landing > chase vehicle > drone > helicopter).
 *  - A continuous high-frequency rumble for vehicle-mounted shots on rough gravel.
 *  - Exposes an impact pulse for the post pipeline (brief radial blur + chromatic split).
 */
export class CameraShake {
  level = 1;
  /** 0..1 continuous road rumble requested by the director */
  rumble = 0;
  /** 0..1 fast-decaying impact pulse for post-processing */
  impulse = 0;
  private trauma = 0;
  private y = 0;
  private vy = 0;
  private p = 0;
  private vp = 0;
  private r = 0;
  private vr = 0;
  private t = 0;
  private n = new ValueNoise(8812);

  static levelValue(l: ShakeLevel) {
    return l === "off" ? 0 : l === "intense" ? 1.9 : 1;
  }

  reset() {
    this.trauma = this.y = this.vy = this.p = this.vp = this.r = this.vr = 0;
    this.impulse = 0;
  }

  /**
   * @param k     impact strength 0..1 (from the vertical landing speed)
   * @param dist  camera to car distance (m)
   * @param mount how strongly the current shot couples to the impact (0..1.2)
   */
  hit(k: number, dist: number, mount: number) {
    if (this.level <= 0 || k <= 0) return;
    const near = 1 / (1 + Math.max(0, dist - 4) / 16);
    const a = clamp(k * this.level * (0.3 + 0.7 * near) * mount, 0, 2.2);
    this.trauma = Math.min(1.3, this.trauma + 0.2 + 0.8 * a);
    this.vy -= 1.7 * a; // thrown down with the impact
    this.vp += (0.75 + 0.35 * Math.random()) * a; // nod
    this.vr += (Math.random() - 0.5) * 1.3 * a; // random roll kick
    this.impulse = Math.max(this.impulse, Math.min(1, a));
  }

  /** continuous air-pressure buffet when the car blasts past a trackside camera */
  buffet(a: number) {
    if (this.level <= 0 || a <= 0) return;
    this.trauma = Math.max(this.trauma, Math.min(0.62, this.trauma + a * this.level));
  }

  update(dt: number) {
    this.t += dt;
    const sub = 4;
    const h = dt / sub;
    const spring = (x: number, v: number, f: number, z: number): [number, number] => {
      const w = Math.PI * 2 * f;
      for (let i = 0; i < sub; i++) {
        v += (-w * w * x - 2 * z * w * v) * h;
        x += v * h;
      }
      return [x, v];
    };
    [this.y, this.vy] = spring(this.y, this.vy, 4.4, 0.2);
    [this.p, this.vp] = spring(this.p, this.vp, 3.3, 0.26);
    [this.r, this.vr] = spring(this.r, this.vr, 2.5, 0.3);
    this.trauma = Math.max(0, this.trauma - dt * 0.9);
    this.impulse *= Math.exp(-dt * 6.0);
  }

  /** Apply in camera space after the camera has been aimed. */
  apply(cam: THREE.PerspectiveCamera) {
    const s = this.trauma * this.trauma;
    const t = this.t;
    const nn = (f: number, seed: number) => this.n.n2(t * f, seed * 17.31);
    const rm = this.rumble * this.level;
    if (s > 1e-5 || rm > 1e-4 || Math.abs(this.y) + Math.abs(this.p) + Math.abs(this.r) > 1e-5) {
      const yaw = (0.02 * nn(8.5, 1) + 0.006 * nn(23, 2)) * s + 0.0009 * rm * nn(27, 11);
      const pitch = (0.024 * nn(9.5, 3) + 0.007 * nn(25, 4)) * s + this.p + 0.0012 * rm * nn(31, 12);
      const roll = (0.03 * nn(7.0, 5) + 0.006 * nn(21, 6)) * s + this.r + 0.0007 * rm * nn(19, 13);
      cam.translateX(0.045 * nn(8, 7) * s);
      cam.translateY(this.y + 0.05 * nn(9, 8) * s + 0.004 * rm * nn(29, 14));
      cam.rotateY(yaw);
      cam.rotateX(-pitch);
      cam.rotateZ(roll);
    }
  }
}
