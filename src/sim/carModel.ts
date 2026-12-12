import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Vehicle } from "./vehicle";
import { clamp, smoothstep } from "./math";
import { buildStyledCarBody, buildStyledWheel, makeBrakeRotorTexture, makeTireAlbedoTexture } from "./sketchfabCars";
import { getCustomGlbWheelOffsetX } from "./customGlbCars";
import type { CarDesignId, LiveryStyle } from "../menu/garageData";

export type CarDesign = CarDesignId;

export interface CarLook {
  design?: CarDesign;
  color: number;
  metalness: number;
  number?: string;
  rival?: boolean;
  livery?: Partial<LiveryStyle>;
}

function treadBump() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#b0b0b0";
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = "#222";
  for (let i = 0; i < 64; i++) {
    const x = (i / 64) * 512;
    g.save();
    g.translate(x, 0);
    g.transform(1, 0, 0.45, 1, 0, 0);
    g.fillRect(0, 34, 4, 60);
    g.restore();
  }
  g.fillRect(0, 60, 512, 6);
  g.fillStyle = "#000";
  g.fillRect(0, 0, 512, 22);
  g.fillRect(0, 106, 512, 22);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function blobTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 128, 8, 64, 128, 120);
  grd.addColorStop(0, "rgba(0,0,0,0.95)");
  grd.addColorStop(0.45, "rgba(0,0,0,0.55)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.save();
  g.translate(64, 128);
  g.scale(0.62, 1);
  g.translate(-64, -128);
  g.fillRect(-60, 0, 250, 256);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ------------------------------------------------------------------ draw-call baking

/** Materials that look the same get the same key (so their meshes can be merged). */
function matKey(m: THREE.Material, unique: Set<THREE.Material>) {
  if (unique.has(m)) return m.uuid;
  const s = m as THREE.MeshPhysicalMaterial;
  return [m.type, s.color?.getHex(), s.roughness, s.metalness, s.emissive?.getHex(), s.emissiveIntensity, m.side, s.map?.uuid, s.bumpMap?.uuid, s.bumpScale, m.transparent, m.opacity, s.clearcoat, s.clearcoatRoughness].join("|");
}

/**
 * Merge every static mesh below `parent` (except the subtrees `skip` rejects) into one mesh per
 * material, in `parent`'s space. A car is ~110 separate little meshes; drawn one by one, eight
 * cars cost more than the whole rest of the world. Looks identical, a fraction of the draw calls.
 */
function bakeInto(parent: THREE.Object3D, skip: (o: THREE.Object3D) => boolean, unique: Set<THREE.Material>): THREE.Mesh[] {
  parent.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const groups = new Map<string, { mat: THREE.Material; cast: boolean; detail: boolean; parts: THREE.BufferGeometry[]; src: THREE.Mesh[] }>();
  const walk = (o: THREE.Object3D, detail: boolean) => {
    for (const ch of o.children) {
      if (skip(ch) || ch.userData.skipBake) continue;
      const d = detail || ch.userData.detail === true;
      const m = ch as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material)) {
        let g = m.geometry.clone();
        if (g.index) {
          const ni = g.toNonIndexed();
          g.dispose();
          g = ni;
        }
        for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
        if (!g.getAttribute("normal")) g.computeVertexNormals();
        if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
        rel.multiplyMatrices(inv, m.matrixWorld);
        g.applyMatrix4(rel);
        if (rel.determinant() < 0) {
          // mirrored part: restore the winding
          for (const name of ["position", "normal", "uv"]) {
            const a = g.getAttribute(name) as THREE.BufferAttribute;
            const n = a.itemSize;
            const arr = a.array as Float32Array;
            for (let i = 0; i + 2 < a.count; i += 3) {
              for (let k = 0; k < n; k++) {
                const t = arr[(i + 1) * n + k];
                arr[(i + 1) * n + k] = arr[(i + 2) * n + k];
                arr[(i + 2) * n + k] = t;
              }
            }
          }
        }
        const key = matKey(m.material, unique) + "|" + (d ? 1 : 0);
        let grp = groups.get(key);
        if (!grp) groups.set(key, (grp = { mat: m.material, cast: false, detail: d, parts: [], src: [] }));
        if (m.castShadow) grp.cast = true;
        grp.parts.push(g);
        grp.src.push(m);
      }
      walk(ch, d);
    }
  };
  walk(parent, false);
  const out: THREE.Mesh[] = [];
  groups.forEach((grp) => {
    const merged = grp.parts.length > 1 ? mergeGeometries(grp.parts, false) : grp.parts[0];
    if (!merged) return;
    if (grp.parts.length > 1) grp.parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, grp.mat);
    // tiny parts (mirror caps, trim strips) leave no shadow worth a draw call
    mesh.castShadow = grp.cast && merged.getAttribute("position").count >= 300;
    mesh.userData.detail = grp.detail;
    for (const m of grp.src) {
      m.parent?.remove(m);
      if (!m.geometry.userData?.sharedCached) m.geometry.dispose();
    }
    parent.add(mesh);
    out.push(mesh);
  });
  return out;
}

// ------------------------------------------------------------------ helpers

function beam(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

function makeHelicalSpringGeometry(turns = 7.5, coilRadius = 0.034, wireRadius = 0.0062, tubularSegs = 136, radialSegs = 8) {
  const pts: THREE.Vector3[] = [];
  const N = tubularSegs;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const th = u * turns * Math.PI * 2;
    // ground/flat end coils at t < 0.07 and t > 0.93 so both ends seat flush on spring perches
    const y =
      u < 0.07
        ? (u / 0.07) * 0.025
        : u > 0.93
        ? 1 - ((1 - u) / 0.07) * 0.025
        : 0.025 + ((u - 0.07) / 0.86) * 0.95;
    pts.push(new THREE.Vector3(Math.cos(th) * coilRadius, y, Math.sin(th) * coilRadius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, tubularSegs, wireRadius, radialSegs, false);
}

function makeWishboneGeometry(span: number, halfBaseZ = 0.14) {
  const parts: THREE.BufferGeometry[] = [];
  const makeLink = (ax: number, az: number, bx: number, bz: number, r: number) => {
    const a = new THREE.Vector3(ax, 0, az);
    const b = new THREE.Vector3(bx, 0, bz);
    const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    g.applyQuaternion(q);
    g.translate((ax + bx) * 0.5, 0, (az + bz) * 0.5);
    parts.push(g);
  };
  // front & rear tubular chromoly wishbone legs meeting at outer ball-joint boss
  makeLink(0, halfBaseZ, span, 0, 0.0125);
  makeLink(0, -halfBaseZ, span, 0, 0.0125);
  // inner triangulation brace
  makeLink(span * 0.42, halfBaseZ * 0.58, span * 0.42, -halfBaseZ * 0.58, 0.01);
  // inner bushing sleeves (fore/aft)
  for (const z of [-halfBaseZ, halfBaseZ]) {
    const bush = new THREE.CylinderGeometry(0.019, 0.019, 0.044, 10);
    bush.rotateX(Math.PI / 2);
    bush.translate(0, 0, z);
    parts.push(bush);
  }
  // outer ball-joint boss + vertical pin
  const boss = new THREE.CylinderGeometry(0.022, 0.022, 0.032, 12);
  boss.translate(span, 0.008, 0);
  parts.push(boss);
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function makeDamperBodyGeometry(sideSign: number) {
  const parts: THREE.BufferGeometry[] = [];
  // lower clevis fork + forged outer saddle reaching cleanly to the lower ball-joint boss
  const clevis = new THREE.BoxGeometry(0.034, 0.036, 0.034);
  clevis.translate(0, 0.004, 0);
  parts.push(clevis);
  const saddle = new THREE.BoxGeometry(0.078, 0.022, 0.03);
  saddle.rotateZ(-sideSign * 0.34);
  saddle.translate(sideSign * 0.036, -0.014, 0);
  parts.push(saddle);
  // main damper body cylinder (0.01..0.135)
  const body = new THREE.CylinderGeometry(0.0215, 0.0195, 0.125, 14);
  body.translate(0, 0.0725, 0);
  parts.push(body);
  // threaded preload sleeve
  const sleeve = new THREE.CylinderGeometry(0.0235, 0.0235, 0.075, 14);
  sleeve.translate(0, 0.06, 0);
  parts.push(sleeve);
  // piggyback remote reservoir canister on the inward side of the strut
  const res = new THREE.CylinderGeometry(0.0145, 0.0145, 0.082, 12);
  res.translate(-sideSign * 0.034, 0.064, 0);
  parts.push(res);
  const bridge = new THREE.BoxGeometry(0.034, 0.022, 0.022);
  bridge.translate(-sideSign * 0.017, 0.032, 0);
  parts.push(bridge);
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function makeDamperCollarGeometry(sideSign: number) {
  const parts: THREE.BufferGeometry[] = [];
  // CNC anodized lower spring perch & lock ring
  const perch = new THREE.CylinderGeometry(0.042, 0.037, 0.013, 18);
  perch.translate(0, 0.042, 0);
  parts.push(perch);
  const lockRing = new THREE.CylinderGeometry(0.031, 0.031, 0.008, 16);
  lockRing.translate(0, 0.031, 0);
  parts.push(lockRing);
  // top seal cap & reservoir cap
  const sealCap = new THREE.CylinderGeometry(0.023, 0.023, 0.01, 14);
  sealCap.translate(0, 0.136, 0);
  parts.push(sealCap);
  const resCap = new THREE.CylinderGeometry(0.0155, 0.0155, 0.01, 12);
  resCap.translate(-sideSign * 0.034, 0.106, 0);
  parts.push(resCap);
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

let _cachedWheelBlurTex: THREE.CanvasTexture | null = null;
function makeWheelSpinBlurTexture(): THREE.CanvasTexture {
  if (_cachedWheelBlurTex) return _cachedWheelBlurTex;
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d")!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  g.clearRect(0, 0, size, size);

  // Soft translucent brushed-alloy ring body across spoke zone
  const radGrad = g.createRadialGradient(cx, cy, 30, cx, cy, 122);
  radGrad.addColorStop(0.0, "rgba(255,255,255,0.00)");
  radGrad.addColorStop(0.24, "rgba(235,238,244,0.48)");
  radGrad.addColorStop(0.62, "rgba(248,250,255,0.72)");
  radGrad.addColorStop(0.88, "rgba(220,224,232,0.52)");
  radGrad.addColorStop(1.0, "rgba(255,255,255,0.00)");
  g.fillStyle = radGrad;
  g.beginPath();
  g.arc(cx, cy, 124, 0, Math.PI * 2);
  g.fill();

  // Concentric rotational speed streaks
  for (let r = 38; r <= 116; r += 5) {
    g.strokeStyle = r % 10 === 0 ? "rgba(255,255,255,0.28)" : "rgba(45,48,56,0.22)";
    g.lineWidth = 2.4;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
  }

  // Soft smeared spoke arcs + slight asymmetry so forward spin always reads clearly
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const span = i === 0 ? 0.62 : 0.52;
    g.strokeStyle = i === 0 ? "rgba(255,255,255,0.52)" : "rgba(255,255,255,0.34)";
    g.lineWidth = 52;
    g.beginPath();
    g.arc(cx, cy, 78, a, a + span);
    g.stroke();

    // Dark smeared pocket between spokes
    g.strokeStyle = "rgba(18,20,24,0.42)";
    g.lineWidth = 48;
    g.beginPath();
    g.arc(cx, cy, 78, a + span + 0.04, a + (Math.PI * 2) / 5 - 0.04);
    g.stroke();
  }

  // Subtle rim-valve streak cue to eliminate rotational ambiguity
  g.strokeStyle = "rgba(255,255,255,0.62)";
  g.lineWidth = 7;
  g.beginPath();
  g.arc(cx, cy, 108, -0.22, 0.22);
  g.stroke();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData.sharedCached = true;
  _cachedWheelBlurTex = t;
  return t;
}

export interface WheelRig {
  pivot: THREE.Group;
  steer: THREE.Group;
  spin: THREE.Group;
  side: number;
  wz: number;
  armPivot: THREE.Group;
  strutGroup: THREE.Group;
  springMesh: THREE.Mesh;
  rodMesh: THREE.Mesh;
  topMount: THREE.Vector3;
  botMountX: number;
  blurMesh?: THREE.Mesh;
  blurMat?: THREE.MeshStandardMaterial;
  blurPhase: number;
}

// ------------------------------------------------------------------ rig

export function getExhaustTipForDesign(design: CarDesign): [number, number, number] {
  if (design === "customglb") return [-0.46, 0.24, -2.24];
  if (design === "porsche924") return [-0.36, 0.25, -2.15];
  if (design === "evo9") return [-0.48, 0.24, -2.16];
  if (design === "imprezawrc") return [-0.48, 0.25, -2.16];
  if (design === "impreza99") return [-0.46, 0.24, -2.18];
  if (design === "evo9dirt2") return [-0.48, 0.23, -2.22];
  if (design === "porsche996") return [-0.38, 0.22, -2.42];
  if (design === "impreza") return [-0.46, 0.25, -2.09];
  return [-0.46, 0.26, -2.09];
}

export class CarRig {
  readonly root = new THREE.Group();
  readonly blob: THREE.Mesh;
  readonly wheels: WheelRig[] = [];
  readonly design: CarDesign;
  readonly exhaustTip = new THREE.Vector3(-0.46, 0.26, -2.09);
  private tailMat!: THREE.MeshStandardMaterial;
  private glassMat: THREE.MeshPhysicalMaterial | null = null;
  private glassBaseOpacity = 0.78;
  private glassBaseEnvIntensity = 1.5;
  private glassBaseColor = new THREE.Color(0x0d141c);
  private wheelWheel = new THREE.Group();
  private wheelBasePos = new THREE.Vector3(0.36, 0.98, 0.3);
  private helmet!: THREE.Group;
  private interiorGroup: THREE.Group | null = null;
  private cockpitHidden: THREE.Object3D[] = [];
  private shiftLeds: THREE.MeshStandardMaterial[] = [];
  /** cabin and hub parts: hidden on cars that are small on screen */
  private detail: THREE.Object3D[] = [];
  private detailOn = true;
  private cockpit = false;
  private lastSpinTime = -1;
  private disposables: { dispose(): void }[] = [];

  constructor(private cfg: { a: number; b: number; trackF: number; trackR: number; wheelRadius: number }, look: CarLook = { color: 0xf5f6f2, metalness: 0.14 }) {
    this.root.rotation.order = "YXZ";
    this.design = look.design ?? "customglb";
    const [exX, exY, exZ] = getExhaustTipForDesign(this.design);
    this.exhaustTip.set(exX, exY, exZ);
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      this.disposables.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      return m;
    };
    const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

    const matteBlack = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.85, metalness: 0.0 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8c9199, roughness: 0.42, metalness: 0.85 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.12, metalness: 1.0 });
    const coilSpringMat = new THREE.MeshPhysicalMaterial({ color: 0xebb218, roughness: 0.22, metalness: 0.3, clearcoat: 0.75, clearcoatRoughness: 0.14 });
    const damperBodyMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.28, metalness: 0.88 });
    const anodizedRedMat = new THREE.MeshStandardMaterial({ color: 0xb82224, roughness: 0.26, metalness: 0.82 });
    const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x5c626b, roughness: 0.42, metalness: 0.82 });
    this.disposables.push(matteBlack, steel, chrome, coilSpringMat, damperBodyMat, anodizedRedMat, knuckleMat);

    const tread = treadBump();
    const springGeo = makeHelicalSpringGeometry(7.5, 0.034, 0.0062, 136, 8);
    const rodGeo = new THREE.CylinderGeometry(0.0105, 0.0105, 1, 12);
    rodGeo.translate(0, 0.5, 0);
    const armGeo = makeWishboneGeometry(0.295, 0.14);
    const damperGeoL = makeDamperBodyGeometry(1);
    const damperGeoR = makeDamperBodyGeometry(-1);
    const collarGeoL = makeDamperCollarGeometry(1);
    const collarGeoR = makeDamperCollarGeometry(-1);
    this.disposables.push(tread, springGeo, rodGeo, armGeo, damperGeoL, damperGeoR, collarGeoL, collarGeoR);

    const SUB_X = 0.365;
    const SUB_Y = 0.268;
    const TOP_X = 0.515;
    const TOP_Y = 0.715;
    const R = cfg.wheelRadius;
    const spots: [number, number, boolean][] = [
      [cfg.trackF / 2, cfg.a, true],
      [-cfg.trackF / 2, cfg.a, false],
      [cfg.trackR / 2, -cfg.b, true],
      [-cfg.trackR / 2, -cfg.b, false],
    ];

    const styled = buildStyledCarBody(
      this.design,
      this.root,
      {
        color: look.color,
        metalness: look.metalness,
        number: look.number,
        rival: look.rival,
        livery: look.livery,
        withInterior: true,
      },
      this.disposables,
      { a: cfg.a, b: cfg.b }
    );
      this.tailMat = styled.tailMat;
      this.glassMat = styled.glassMat;
      this.glassBaseOpacity = styled.glassMat?.opacity ?? 0.78;
      this.glassBaseEnvIntensity = styled.glassMat?.envMapIntensity ?? 1.5;
      if (styled.glassMat) this.glassBaseColor.copy(styled.glassMat.color);
      this.shiftLeds = styled.shiftLeds;
      this.interiorGroup = styled.interiorGroup ?? null;
      this.cockpitHidden = styled.cockpitHidden ?? [];
      if (styled.interiorGroup) styled.interiorGroup.userData.detail = true;
      if (styled.wheelWheel) {
        this.wheelWheel = styled.wheelWheel;
        this.wheelBasePos.copy(styled.wheelWheel.position);
        this.root.add(this.wheelWheel);
      }
      if (styled.helmet) {
        this.helmet = styled.helmet;
        this.root.add(this.helmet);
      }

      const darkBowlMat = new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.72, metalness: 0.2, side: THREE.DoubleSide });
      const tireAlbedo = makeTireAlbedoTexture();
      const rotorTex = makeBrakeRotorTexture();
      styled.tireMat.color.setHex(0xffffff);
      styled.tireMat.map = tireAlbedo;
      styled.tireMat.bumpMap = tread;
      styled.tireMat.bumpScale = 1.2;
      styled.discMat.color.setHex(0xffffff);
      styled.discMat.map = rotorTex;
      this.disposables.push(darkBowlMat, tireAlbedo, rotorTex);

      // Inner chassis subframe & strut tower mounts inside arches
      const chassisFrom = this.root.children.length;
      for (const s of [1, -1]) {
        this.root.add(beam(P(s * SUB_X, SUB_Y, 0.65), P(s * SUB_X, SUB_Y, 1.68), 0.023, steel));
        this.root.add(beam(P(s * SUB_X, SUB_Y, -0.7), P(s * SUB_X, SUB_Y, -1.68), 0.023, steel));
        for (const wz of [cfg.a, -cfg.b]) {
          const tz = wz - 0.015;
          this.root.add(beam(P(s * SUB_X, SUB_Y, wz + 0.18), P(s * (SUB_X + 0.04), TOP_Y - 0.02, tz), 0.017, steel));
          this.root.add(beam(P(s * SUB_X, SUB_Y, wz - 0.18), P(s * (SUB_X + 0.04), TOP_Y - 0.02, tz), 0.017, steel));
          this.root.add(beam(P(s * (SUB_X + 0.02), TOP_Y - 0.01, tz), P(s * TOP_X, TOP_Y, tz), 0.022, steel));
          const topPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.056, 0.016, 16), anodizedRedMat);
          topPlate.position.set(s * TOP_X, TOP_Y, tz);
          this.root.add(topPlate);
          const upperSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.043, 0.012, 16), damperBodyMat);
          upperSeat.position.set(s * TOP_X, TOP_Y - 0.014, tz);
          this.root.add(upperSeat);
          for (const dz of [-0.14, 0.14]) {
            this.root.add(box(0.036, 0.046, 0.048, matteBlack, s * (SUB_X + 0.005), SUB_Y, wz + dz));
          }
        }
      }
      for (const wz of [cfg.a, -cfg.b]) {
        this.root.add(beam(P(-SUB_X, SUB_Y, wz), P(SUB_X, SUB_Y, wz), 0.023, steel));
        this.root.add(beam(P(-TOP_X, TOP_Y + 0.012, wz - 0.015), P(TOP_X, TOP_Y + 0.012, wz - 0.015), 0.015, anodizedRedMat));
      }
      for (let i = chassisFrom; i < this.root.children.length; i++) this.root.children[i].userData.detail = true;

      for (const [x, z, left] of spots) {
        const s = left ? 1 : -1;
        const pivot = new THREE.Group();
        pivot.position.set(x, R, z);
        const steer = new THREE.Group();
        const mirror = new THREE.Group();
        mirror.position.x = s * getCustomGlbWheelOffsetX(this.design);
        mirror.scale.x = s;
        const w = buildStyledWheel(this.design, tread, styled.rimMat, styled.tireMat, styled.discMat, styled.caliperMat, styled.knuckleMat, darkBowlMat);
        mirror.add(w.spin, ...w.statics);
        steer.add(mirror);
        pivot.add(steer);
        this.root.add(pivot);

        const armPivot = new THREE.Group();
        armPivot.position.set(s * (SUB_X + 0.005), SUB_Y, z);
        const armMesh = new THREE.Mesh(armGeo, styled.knuckleMat);
        if (!left) armMesh.rotation.y = Math.PI;
        armPivot.add(armMesh);
        this.root.add(armPivot);
        this.detail.push(armPivot);

        const strutGroup = new THREE.Group();
        const damperMesh = new THREE.Mesh(left ? damperGeoL : damperGeoR, damperBodyMat);
        const collarMesh = new THREE.Mesh(left ? collarGeoL : collarGeoR, anodizedRedMat);
        const springMesh = new THREE.Mesh(springGeo, coilSpringMat);
        springMesh.position.y = 0.049;
        const rodMesh = new THREE.Mesh(rodGeo, chrome);
        rodMesh.position.y = 0.115;
        strutGroup.add(damperMesh, collarMesh, springMesh, rodMesh);
        this.root.add(strutGroup);
        this.detail.push(strutGroup);

        this.wheels.push({
          pivot,
          steer,
          spin: w.spin,
          side: s,
          wz: z,
          armPivot,
          strutGroup,
          springMesh,
          rodMesh,
          topMount: new THREE.Vector3(s * TOP_X, TOP_Y, z - 0.015),
          botMountX: s * 0.595,
          blurPhase: 0,
        });
      }
      this.wheels[0].steer.rotation.z = 0.022;
      this.wheels[1].steer.rotation.z = -0.022;
      this.wheels[2].steer.rotation.z = 0.017;
      this.wheels[3].steer.rotation.z = -0.017;

      const unique = new Set<THREE.Material>([this.tailMat, styled.paintMat, styled.glassMat, ...this.shiftLeds]);
      const leds = new Set<THREE.Material>(this.shiftLeds);
      const skipSet = new Set<THREE.Object3D>([
        ...(styled.skipMeshes ?? []),
        ...this.cockpitHidden,
        this.wheelWheel,
        this.helmet,
        ...this.wheels.map((w) => w.pivot),
        ...this.wheels.map((w) => w.armPivot),
        ...this.wheels.map((w) => w.strutGroup),
      ]);
      for (const m of bakeInto(this.root, (o) => skipSet.has(o), unique)) {
        if (m.material === styled.glassMat) m.renderOrder = 3;
        if (look.rival && leds.has(m.material as THREE.Material)) {
          this.root.remove(m);
          m.geometry.dispose();
        } else if (m.userData.detail) this.detail.push(m);
      }
      if (styled.interiorGroup) {
        styled.interiorGroup.traverse((o) => {
          if (o.userData.skipBake && o !== this.helmet && o.userData.detail) {
            this.detail.push(o);
          }
        });
      }
      const blurTex = makeWheelSpinBlurTexture();
      const blurOuterR = 0.214;
      const blurGeo = new THREE.RingGeometry(0.054, blurOuterR, 36);
      blurGeo.rotateY(Math.PI / 2);
      const rimColor = (styled.rimMat as THREE.MeshStandardMaterial).color?.clone() ?? new THREE.Color(0xe6eaef);
      rimColor.lerp(new THREE.Color(0xffffff), 0.18);
      this.disposables.push(blurTex, blurGeo);

      for (const w of this.wheels) {
        for (const m of bakeInto(w.spin, () => false, unique)) {
          if (m.material === styled.rimMat) m.castShadow = false;
          if (m.material === styled.discMat) this.detail.push(m);
        }
        const hub = w.spin.parent!;
        for (const m of bakeInto(hub, (o) => o === w.spin, unique)) this.detail.push(m);

        const blurMat = new THREE.MeshStandardMaterial({
          color: rimColor,
          map: blurTex,
          transparent: true,
          opacity: 0,
          roughness: 0.35,
          metalness: 0.45,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        this.disposables.push(blurMat);
        const blurMesh = new THREE.Mesh(blurGeo, blurMat);
        blurMesh.position.set(0.091, 0, 0);
        blurMesh.visible = false;
        blurMesh.renderOrder = 2;
        hub.add(blurMesh);
        w.blurMesh = blurMesh;
        w.blurMat = blurMat;
      }
      bakeInto(this.wheelWheel.children[0], () => false, unique);
      this.detail.push(this.wheelWheel);

      const bt = blobTexture();
      this.disposables.push(bt);
      this.blob = new THREE.Mesh(
        new THREE.PlaneGeometry(2.9, 5.4),
        new THREE.MeshBasicMaterial({ map: bt, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, color: 0x000000 })
      );
      this.blob.rotation.order = "YXZ";
      this.blob.frustumCulled = false;
      this.blob.renderOrder = 1;
  }

  /** Cockpit camera sits where the driver's head is: hide exterior crew/tub while letting the real car body & windshield render. */
  setCockpit(on: boolean) {
    this.cockpit = on;
    if (this.helmet) this.helmet.visible = this.detailOn && !on;
    if (this.interiorGroup) this.interiorGroup.visible = this.detailOn && !on;
    for (const o of this.cockpitHidden) o.visible = !on;
    if (this.glassMat) {
      this.glassMat.visible = !on;
      const uCockpit = this.glassMat.userData?.uCockpit as { value: number } | undefined;
      if (uCockpit) uCockpit.value = on ? 1 : 0;
      if (on) {
        this.glassMat.color.setHex(0xd2eaf8);
        this.glassMat.opacity = 0.0;
        this.glassMat.envMapIntensity = 0.0;
      } else {
        this.glassMat.color.copy(this.glassBaseColor);
        this.glassMat.opacity = this.glassBaseOpacity;
        this.glassMat.envMapIntensity = this.glassBaseEnvIntensity;
      }
    }
  }

  /** Level of detail: a car that is small on screen is drawn without its cabin and hub parts. */
  setDetail(on: boolean) {
    if (on === this.detailOn) return;
    this.detailOn = on;
    for (const o of this.detail) o.visible = on;
    if (this.helmet) this.helmet.visible = on && !this.cockpit;
    if (this.interiorGroup) this.interiorGroup.visible = on && !this.cockpit;
  }

  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _dir = new THREE.Vector3();

  update(car: Vehicle, time: number) {
    const r = this.root;
    r.position.set(car.x, car.rootY, car.z);
    r.rotation.set(-car.pitch, car.yaw, car.roll, "YXZ");
    const R = this.cfg.wheelRadius;
    const dtBlur = this.lastSpinTime >= 0 ? clamp(time - this.lastSpinTime, 0, 0.05) : 0.016;
    this.lastSpinTime = time;
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const rig = this.wheels[i];
      const hubY = clamp(w.hubY, R - 0.12, R + 0.062);
      const visSteer = i < 2 ? clamp(w.steer * 1.18, -0.82, 0.82) : w.steer;
      if (rig.pivot.userData.baseX === undefined) rig.pivot.userData.baseX = rig.pivot.position.x;
      // Subtle outward knuckle scrub offset at deep lock keeps the tire shoulder clear of the inner fender liner
      const scrubOut = i < 2 ? rig.side * Math.sin(Math.abs(visSteer)) * 0.042 : 0;
      rig.pivot.position.x = (rig.pivot.userData.baseX as number) + scrubOut;
      rig.pivot.position.y = hubY;
      rig.steer.rotation.y = visSteer;
      rig.spin.rotation.x = w.spin;
      if (rig.blurMesh && rig.blurMat) {
        const absOmega = Math.abs(w.omega);
        const blurAlpha = smoothstep(24, 68, absOmega) * 0.86;
        if (blurAlpha > 0.02) {
          rig.blurMesh.visible = true;
          rig.blurMat.opacity = blurAlpha;
          // Cap visual blur-ring advance rate below 60 Hz 5-spoke Nyquist (<= 21 rad/s) so forward motion never aliases
          rig.blurPhase = (rig.blurPhase + Math.sign(w.omega) * Math.min(absOmega, 21) * dtBlur) % (Math.PI * 2);
          rig.blurMesh.rotation.x = rig.blurPhase;
        } else {
          rig.blurMesh.visible = false;
        }
      }
      // Articulate tubular A-arm from subframe hinge to lower ball joint
      rig.armPivot.rotation.z = rig.side * Math.atan2(hubY - 0.323, 0.295);
      // Articulate MacPherson coilover strut from upright clevis up to chassis tower
      const by = hubY - 0.015;
      rig.strutGroup.position.set(rig.botMountX, by, rig.wz);
      this._dir.set(rig.topMount.x - rig.botMountX, rig.topMount.y - by, rig.topMount.z - rig.wz);
      const len = Math.max(0.14, this._dir.length());
      this._dir.multiplyScalar(1 / len);
      rig.strutGroup.quaternion.setFromUnitVectors(this._up, this._dir);
      rig.springMesh.scale.y = Math.max(0.065, len - 0.072);
      rig.rodMesh.scale.y = Math.max(0.02, len - 0.135);
    }
    // brake lights (vivid on lens without over-blooming red fog)
    this.tailMat.emissiveIntensity = 0.85 + car.brake * 2.2 + (car.throttle < 0.08 ? 0.55 : 0);
    // steering wheel & driver head follow the steering
    this.wheelWheel.position.copy(this.wheelBasePos);
    this.wheelWheel.rotation.set(0, 0, 0);
    if (this.wheelWheel.children[0]) {
      this.wheelWheel.children[0].position.set(0, 0, 0);
      this.wheelWheel.children[0].rotation.set(-1.0, 0, -car.steerAngle * 6);
    }
    if (this.helmet) {
      this.helmet.rotation.y = clamp(car.steerAngle * 1.3, -0.5, 0.5) + Math.sin(time * 0.7) * 0.01;
    }
    // shift lights follow the engine speed
    for (let i = 0; i < this.shiftLeds.length; i++) this.shiftLeds[i].emissiveIntensity = car.rpm > 4600 + i * 520 ? 3.2 : 0.05;
    // road-aligned contact shadow (softens & spreads subtly during high airborne crest jumps)
    const [fl, fr, rl, rr] = car.wheels;
    const L = this.cfg.a + this.cfg.b;
    const pitchRoad = Math.atan(((fl.roadY + fr.roadY) / 2 - (rl.roadY + rr.roadY) / 2) / L);
    const rollRoad = Math.atan(((fl.roadY + rl.roadY) / 2 - (fr.roadY + rr.roadY) / 2) / this.cfg.trackF);
    const my = (fl.roadY + fr.roadY + rl.roadY + rr.roadY) / 4;
    const airH = Math.max(0, car.rootY - my - 0.18);
    const shScale = 1 + Math.min(0.45, airH * 0.22);
    this.blob.position.set(car.x, my + 0.03, car.z);
    this.blob.rotation.set(-Math.PI / 2 - pitchRoad, car.yaw, 0, "YXZ");
    this.blob.scale.set(shScale, shScale, 1);
    const bMat = this.blob.material as THREE.MeshBasicMaterial;
    if (bMat && typeof bMat.opacity === "number") {
      bMat.opacity = clamp(0.68 / (1 + airH * 0.55), 0.22, 0.68);
    }
    void rollRoad;
  }

  dispose() {
    for (const d of this.disposables) {
      if ((d as { userData?: { sharedCached?: boolean } })?.userData?.sharedCached) continue;
      d.dispose();
    }
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry && !m.geometry.userData?.sharedCached) {
        m.geometry.dispose();
      }
    });
  }
}
