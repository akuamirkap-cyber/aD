import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp, lerp } from "./math";

interface FlockOrbit {
  kind: "vee" | "circle";
  count: number;
  baseRadius: number;
  speed: number;
  altitude: number;
  dir: 1 | -1;
  phase: number;
  scale: number;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

function tint(g: THREE.BufferGeometry, c: THREE.Color) {
  const n = g.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}

function buildWhiteBirdGeometry(): THREE.BufferGeometry {
  const pureWhite = lin(0.99, 0.99, 0.985);
  const softPearl = lin(0.92, 0.94, 0.97);
  const wingTip = lin(0.96, 0.97, 0.985);
  const beakGold = lin(0.92, 0.64, 0.22);

  const parts: THREE.BufferGeometry[] = [];

  // Streamlined body (+Z forward)
  const body = new THREE.SphereGeometry(1, 10, 7);
  body.scale(0.11, 0.085, 0.38);
  parts.push(tint(body, pureWhite));

  // Slender neck + head
  const neck = new THREE.CylinderGeometry(0.042, 0.065, 0.26, 7);
  neck.rotateX(Math.PI * 0.42);
  neck.translate(0, 0.035, 0.36);
  parts.push(tint(neck, pureWhite));

  const head = new THREE.SphereGeometry(0.062, 8, 6);
  head.scale(0.95, 0.9, 1.15);
  head.translate(0, 0.065, 0.50);
  parts.push(tint(head, pureWhite));

  // Small beak
  const beak = new THREE.ConeGeometry(0.028, 0.14, 6);
  beak.rotateX(Math.PI * 0.5);
  beak.translate(0, 0.056, 0.61);
  parts.push(tint(beak, beakGold));

  // Fanned tail
  const tail = new THREE.BoxGeometry(0.24, 0.018, 0.28);
  tail.translate(0, 0.01, -0.42);
  parts.push(tint(tail, softPearl));

  // Swept two-segment wings for natural gull/tern silhouette
  for (const sx of [-1, 1]) {
    const inner = new THREE.BoxGeometry(0.46, 0.024, 0.26);
    inner.rotateY(sx * -0.14);
    inner.rotateZ(sx * 0.06);
    inner.translate(sx * 0.29, 0.028, 0.04);
    parts.push(tint(inner, pureWhite));

    const outer = new THREE.BoxGeometry(0.44, 0.018, 0.17);
    outer.rotateY(sx * -0.34);
    outer.rotateZ(sx * -0.05);
    outer.translate(sx * 0.69, 0.036, -0.08);
    parts.push(tint(outer, wingTip));
  }

  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Animated white birds soaring and flying in V-formations high across the sky on every stage.
 * Uses a single InstancedMesh + vertex-shader wingbeat modulation with zero per-frame allocations.
 */
export class SkyBirdsSystem {
  readonly group = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly geo: THREE.BufferGeometry;
  private readonly timeU = { value: 0 };
  private readonly flocks: FlockOrbit[] = [
    { kind: "vee", count: 8, baseRadius: 145, speed: 15.5, altitude: 38, dir: 1, phase: 0.4, scale: 1.45 },
    { kind: "vee", count: 7, baseRadius: 195, speed: 14.0, altitude: 52, dir: -1, phase: 2.6, scale: 1.32 },
    { kind: "circle", count: 11, baseRadius: 82, speed: 11.5, altitude: 30, dir: 1, phase: 1.3, scale: 1.28 },
  ];
  private readonly totalCount: number;
  private readonly dummy = new THREE.Object3D();
  private anchorX = 0;
  private anchorZ = 0;
  private anchorY = 0;
  private initialized = false;

  constructor() {
    this.totalCount = this.flocks.reduce((acc, f) => acc + f.count, 0);
    this.geo = buildWhiteBirdGeometry();
    this.mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.0,
      emissive: new THREE.Color(0xf4f7fb),
      emissiveIntensity: 0.18,
    });
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.timeU;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
          float bPh = float(gl_InstanceID) * 1.93;
          float wx = max(abs(transformed.x) - 0.08, 0.0);
          float glideGate = clamp(sin(uTime * 0.55 + bPh * 0.7) * 1.35 + 0.45, 0.12, 1.0);
          float flap = sin(uTime * 8.2 + bPh) * 0.42 * glideGate;
          float dihedral = 0.09 * (1.0 - glideGate);
          transformed.y += wx * (flap + dihedral);
          #endif`
        );
    };
    this.mat.customProgramCacheKey = () => "sky_white_birds_v1";

    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, this.totalCount);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.group.add(this.mesh);
  }

  setNight(on: boolean) {
    this.mat.emissiveIntensity = on ? 0.05 : 0.18;
    this.mat.color.setHex(on ? 0xb4c2d8 : 0xffffff);
  }

  update(dt: number, time: number, focusX: number, focusY: number, focusZ: number) {
    this.timeU.value = time;
    if (!this.initialized) {
      this.anchorX = focusX;
      this.anchorY = focusY;
      this.anchorZ = focusZ;
      this.initialized = true;
    } else {
      const k = clamp(dt * 0.35, 0, 1);
      this.anchorX = lerp(this.anchorX, focusX, k);
      this.anchorY = lerp(this.anchorY, focusY, clamp(dt * 0.5, 0, 1));
      this.anchorZ = lerp(this.anchorZ, focusZ, k);
    }

    let idx = 0;
    for (let fi = 0; fi < this.flocks.length; fi++) {
      const fl = this.flocks[fi];
      if (fl.kind === "vee") {
        const w = (fl.speed / fl.baseRadius) * fl.dir;
        const th = time * w + fl.phase;
        // Gently undulating ellipse overhead so flocks cross the sky cleanly
        const rx = fl.baseRadius;
        const rz = fl.baseRadius * 0.72;
        const lx = this.anchorX + Math.sin(th) * rx;
        const lz = this.anchorZ + Math.cos(th) * rz;
        const vx = Math.cos(th) * rx * w;
        const vz = -Math.sin(th) * rz * w;
        const vLen = Math.hypot(vx, vz) || 1;
        const fx = vx / vLen;
        const fz = vz / vLen;
        const yaw = Math.atan2(fx, fz);
        const bank = -0.14 * fl.dir;

        for (let b = 0; b < fl.count; b++) {
          const row = Math.ceil(b / 2);
          const side = b === 0 ? 0 : b % 2 === 1 ? 1 : -1;
          const back = row * 2.7;
          const lat = side * row * 2.1;
          const py = this.anchorY + fl.altitude + Math.sin(time * 0.55 + b * 0.8 + fi) * 0.85 + row * 0.25;
          this.dummy.position.set(lx - fx * back + fz * lat, py, lz - fz * back - fx * lat);
          this.dummy.rotation.set(-0.03, yaw, bank, "YXZ");
          this.dummy.scale.setScalar(fl.scale * (b === 0 ? 1.08 : 0.96 + (b % 3) * 0.04));
          this.dummy.updateMatrix();
          this.mesh.setMatrixAt(idx++, this.dummy.matrix);
        }
      } else {
        for (let b = 0; b < fl.count; b++) {
          const dir: 1 | -1 = b % 2 === 0 ? 1 : -1;
          const r = fl.baseRadius + (b % 5) * 18;
          const spd = fl.speed + (b % 3) * 1.2;
          const th = time * (spd / r) * dir + fl.phase + b * 0.71;
          const ox = Math.sin(fl.phase + b * 2.1) * 65;
          const oz = Math.cos(fl.phase + b * 1.7) * 65;
          const px = this.anchorX + ox + Math.sin(th) * r;
          const pz = this.anchorZ + oz + Math.cos(th) * r;
          const py = this.anchorY + fl.altitude + (b % 4) * 7.5 + Math.sin(time * 0.42 + b * 1.3) * 2.1;
          const yaw = th + (dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
          this.dummy.position.set(px, py, pz);
          this.dummy.rotation.set(0, yaw, -0.26 * dir, "YXZ");
          this.dummy.scale.setScalar(fl.scale * (0.9 + (b % 4) * 0.08));
          this.dummy.updateMatrix();
          this.mesh.setMatrixAt(idx++, this.dummy.matrix);
        }
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
