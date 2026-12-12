import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import { clamp } from "./math";

/**
 * Persistent rubber deposits. One ring-buffered ribbon per tyre, built from slip power, alpha-faded
 * across the width with tread streaks. Stroke breaks use degenerate pairs so ring wrap never
 * produces stretched quads.
 */
class Strip {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private mark: Float32Array;
  private geo: THREE.BufferGeometry;
  private head = 0;
  private active = false;
  private lx = 0;
  private lz = 0;
  private hasLast = false;
  dirty = false;

  constructor(private count: number, material: THREE.Material) {
    this.pos = new Float32Array(count * 2 * 3);
    this.mark = new Float32Array(count * 2 * 2);
    for (let i = 0; i < count * 2; i++) this.mark[i * 2 + 1] = i % 2;
    const idx = new Uint32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = i * 2, b = i * 2 + 1, c = j * 2, d = j * 2 + 1;
      idx.set([a, b, c, b, d, c], i * 6);
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aMark", new THREE.BufferAttribute(this.mark, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  private write(i: number, x: number, y: number, z: number, px: number, pz: number, a: number) {
    const o = i * 6;
    this.pos[o] = x + px; this.pos[o + 1] = y; this.pos[o + 2] = z + pz;
    this.pos[o + 3] = x - px; this.pos[o + 4] = y; this.pos[o + 5] = z - pz;
    this.mark[i * 4] = a;
    this.mark[i * 4 + 2] = a;
  }

  add(x: number, y: number, z: number, alpha: number, halfW: number) {
    if (alpha < 0.04) {
      if (this.active) {
        // terminator pair: collapse onto the last point with alpha 0
        this.write(this.head, this.lx, y, this.lz, 0, 0, 0);
        this.head = (this.head + 1) % this.count;
        this.write(this.head, this.lx, y, this.lz, 0, 0, 0);
        this.active = false;
        this.dirty = true;
      }
      return;
    }
    if (!this.active) {
      this.write(this.head, x, y, z, 0, 0, 0);
      this.head = (this.head + 1) % this.count;
      this.active = true;
      this.hasLast = false;
    }
    if (this.hasLast) {
      const dx = x - this.lx;
      const dz = z - this.lz;
      const d = Math.hypot(dx, dz);
      if (d < 0.24) return;
      const px = (dz / d) * halfW;
      const pz = (-dx / d) * halfW;
      this.write(this.head, x, y, z, px, pz, alpha);
      this.head = (this.head + 1) % this.count;
      this.write(this.head, x, y, z, 0, 0, 0); // guard pair against ring wrap
    } else {
      // first real point: fade in from the zero-alpha start pair
      this.write(this.head, x, y, z, 0, 0, 0);
    }
    this.lx = x;
    this.lz = z;
    this.hasLast = true;
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    (this.geo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute("aMark") as THREE.BufferAttribute).needsUpdate = true;
    this.dirty = false;
  }

  reset() {
    this.pos.fill(0);
    for (let i = 0; i < this.count * 2; i++) this.mark[i * 2] = 0;
    this.active = false;
    this.hasLast = false;
    this.head = 0;
    this.dirty = true;
  }

  dispose() {
    this.geo.dispose();
  }
}

export class TireMarks {
  readonly group = new THREE.Group();
  private strips: Strip[] = [];
  private material: THREE.ShaderMaterial;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uCol: { value: new THREE.Vector3(0.012, 0.011, 0.01) }, uGain: { value: 0.78 } }]),
      vertexShader: /* glsl */ `
        attribute vec2 aMark;
        varying vec2 vMark;
        #include <fog_pars_vertex>
        void main() {
          vMark = aMark;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vMark;
        uniform vec3 uCol;
        uniform float uGain;
        #include <fog_pars_fragment>
        void main() {
          float across = smoothstep(0.0, 0.3, vMark.y) * smoothstep(1.0, 0.7, vMark.y);
          float streak = 0.72 + 0.28 * sin(vMark.y * 71.0) * sin(vMark.y * 23.0 + 1.3);
          float a = vMark.x * across * streak * uGain;
          gl_FragColor = vec4(uCol, a);
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const counts = [1400, 1400, 4200, 4200];
    for (const c of counts) {
      const s = new Strip(c, this.material);
      this.strips.push(s);
      this.group.add(s.mesh);
    }
  }

  update(car: Vehicle) {
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const k = i < 2 ? 0.5 : 1.0;
      const alpha = clamp(w.power / 16000, 0, 1) * k * clamp(w.fz / 1800, 0.2, 1);
      this.strips[i].add(w.cx, w.roadY + 0.018, w.cz, alpha > 0.07 ? Math.min(alpha, 0.95) : 0, i < 2 ? 0.11 : 0.125);
      this.strips[i].flush();
    }
  }

  /** asphalt: black rubber. gravel: darker, damp ruts. snow: blue-grey lines. wet_*: sleek dark water/mud channels. */
  setSurface(kind: "asphalt" | "gravel" | "dry_dirt" | "snow" | "wet_asphalt" | "wet_gravel") {
    const u = this.material.uniforms;
    if (kind === "dry_dirt") {
      u.uCol.value.set(0.24, 0.135, 0.065);
      u.uGain.value = 0.56;
    } else if (kind === "gravel") {
      u.uCol.value.set(0.13, 0.095, 0.065);
      u.uGain.value = 0.5;
    } else if (kind === "wet_gravel") {
      u.uCol.value.set(0.065, 0.042, 0.024);
      u.uGain.value = 0.68;
    } else if (kind === "wet_asphalt") {
      u.uCol.value.set(0.015, 0.020, 0.028);
      u.uGain.value = 0.46;
    } else if (kind === "snow") {
      u.uCol.value.set(0.34, 0.43, 0.56);
      u.uGain.value = 0.42;
    } else {
      u.uCol.value.set(0.012, 0.011, 0.01);
      u.uGain.value = 0.78;
    }
  }

  /** end the current marks (the car is about to be moved) */
  cut(car: Vehicle) {
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      this.strips[i].add(w.cx, w.roadY + 0.018, w.cz, 0, 0.1);
      this.strips[i].flush();
    }
  }

  reset() {
    for (const s of this.strips) s.reset();
  }

  dispose() {
    for (const s of this.strips) s.dispose();
    this.material.dispose();
  }
}
