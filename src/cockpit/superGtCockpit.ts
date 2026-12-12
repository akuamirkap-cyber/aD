import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createHorizonCar, type HorizonCar } from "./horizonCarCore";
import type { HorizonCockpitUpdate, HorizonMood } from "./horizonCockpit";
import { buildCleanLivePeopleCharacter } from "../sim/peopleRallyBridge";
import { updateCharacterAnimation, type RallyAnimationContext } from "../peopleAssets/three/poseEngine";
import type { RiggedCharacterInstance } from "../peopleAssets/types/character";

/**
 * SuperGT / APEX Motorsport Group B Digital cockpit mounted cleanly inside
 * the full sculpted Horizon Drive body shell (`createHorizonCar`).
 *
 * Host coordinate frame: +Z forward, +X driver left, +Y up.
 * `horizonCar` internal frame: -Z forward, -X driver left, +Y up (rotated Y = PI inside host).
 */
export type SuperGtShellMode = "car" | "horizon";

export interface SuperGtCabin {
  readonly group: THREE.Group;
  readonly cabinRoot: THREE.Group;
  readonly wheelMount: THREE.Group;
  readonly eyeSocket: THREE.Object3D;
  readonly gearHandle: THREE.Object3D;
  readonly brakeHandle: THREE.Object3D;
  readonly sillAnchorLocal: THREE.Vector3;
  setShellMode(mode: SuperGtShellMode): void;
  setPaint(color: number | string | THREE.Color): void;
  setMood(mood: HorizonMood): void;
  update(state: HorizonCockpitUpdate): void;
  dispose(): void;
}

function makeCarbonTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#141820";
  g.fillRect(0, 0, 256, 256);

  const cell = 16;
  for (let y = 0; y < 256; y += cell) {
    for (let x = 0; x < 256; x += cell) {
      const diag = ((x / cell + y / cell) & 1) === 0;
      const grad = g.createLinearGradient(x, y, x + cell, y + cell);
      if (diag) {
        grad.addColorStop(0, "#232a36");
        grad.addColorStop(0.55, "#191f29");
        grad.addColorStop(1, "#0f131a");
      } else {
        grad.addColorStop(0, "#10141c");
        grad.addColorStop(0.5, "#1d2430");
        grad.addColorStop(1, "#141922");
      }
      g.fillStyle = grad;
      g.fillRect(x, y, cell, cell);
      g.fillStyle = "rgba(255,255,255,0.035)";
      g.fillRect(x + 1, y + 1, cell - 4, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  return tex;
}

function makeSeqTopTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1f252f";
  g.fillRect(0, 0, 256, 256);

  const grad = g.createRadialGradient(128, 128, 22, 128, 128, 124);
  grad.addColorStop(0, "#2f3744");
  grad.addColorStop(0.76, "#222833");
  grad.addColorStop(1, "#161b22");
  g.fillStyle = grad;
  g.beginPath();
  g.arc(128, 128, 124, 0, Math.PI * 2);
  g.fill();

  g.strokeStyle = "#5f6b7d";
  g.lineWidth = 6;
  g.beginPath();
  g.arc(128, 128, 114, 0, Math.PI * 2);
  g.stroke();

  g.strokeStyle = "#cbb258";
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(128, 128, 102, 0, Math.PI * 2);
  g.stroke();

  g.fillStyle = "#cfd6e0";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "700 42px Arial, sans-serif";
  g.fillText("+", 128, 62);
  g.font = "800 50px Arial, sans-serif";
  g.fillStyle = "#eef2f7";
  g.fillText("SEQ", 128, 129);
  g.fillStyle = "#cfd6e0";
  g.font = "700 46px Arial, sans-serif";
  g.fillText("−", 128, 196);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawMainCluster(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  kmh: number,
  rpm: number,
  gear: string,
  braking: boolean,
) {
  ctx.fillStyle = "#05070b";
  ctx.fillRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(w * 0.5, h * 0.55, 40, w * 0.5, h * 0.5, w * 0.65);
  bg.addColorStop(0, "rgba(26, 36, 54, 0.42)");
  bg.addColorStop(1, "rgba(4, 6, 10, 0)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = "#f2f5f8";
  ctx.font = "italic 800 22px Arial, sans-serif";
  ctx.fillText("APEX", 38, 30);
  ctx.fillStyle = "#8d96a5";
  ctx.font = "600 13px Arial, sans-serif";
  ctx.fillText("MOTORSPORT", 112, 31);

  ctx.textAlign = "right";
  ctx.fillStyle = "#cbb258";
  ctx.font = "700 13px Arial, sans-serif";
  ctx.fillText("GROUP B  /  DIGITAL", w - 38, 30);

  const segCount = 26;
  const barX0 = 42;
  const barW = w - 84;
  const stepX = barW / segCount;
  const rpmNorm = THREE.MathUtils.clamp((rpm - 900) / 6700, 0, 1);
  const lit = Math.round(rpmNorm * segCount);
  const barY = 50;
  const barH = 22;

  for (let i = 0; i < segCount; i++) {
    const x = barX0 + i * stepX;
    const sw = stepX - 5;
    const isLit = i < lit;
    const ratio = i / (segCount - 1);
    if (isLit) {
      if (ratio > 0.85) ctx.fillStyle = "#ef4444";
      else if (ratio > 0.68) ctx.fillStyle = "#f59e0b";
      else ctx.fillStyle = "#e6ecd4";
    } else {
      ctx.fillStyle = "#181e28";
    }
    ctx.beginPath();
    ctx.moveTo(x + 6, barY);
    ctx.lineTo(x + sw + 6, barY);
    ctx.lineTo(x + sw, barY + barH);
    ctx.lineTo(x, barY + barH);
    ctx.closePath();
    ctx.fill();
  }

  ctx.textAlign = "left";
  ctx.fillStyle = "#6c7687";
  ctx.font = "700 14px Arial, sans-serif";
  ctx.fillText("MODE", 44, 118);
  ctx.fillStyle = braking ? "#f59e0b" : "#dce3ed";
  ctx.font = "700 22px Arial, sans-serif";
  ctx.fillText(braking ? "ABS BRK" : "SPORT+", 44, 148);

  ctx.fillStyle = "#6c7687";
  ctx.font = "700 13px Arial, sans-serif";
  ctx.fillText("STAGE", 44, 210);
  ctx.fillStyle = "#a5b1c2";
  ctx.font = "600 18px Arial, sans-serif";
  ctx.fillText(`G${gear}`, 44, 238);

  ctx.textAlign = "center";
  ctx.fillStyle = "#f6f8fa";
  ctx.font = "italic 800 132px Arial, sans-serif";
  const speedText = String(Math.max(0, Math.round(kmh)));
  ctx.fillText(speedText, w * 0.455, 178);

  ctx.textAlign = "left";
  ctx.fillStyle = "#95a0b0";
  ctx.font = "700 17px Arial, sans-serif";
  ctx.fillText("KM/H", w * 0.455 + (speedText.length >= 3 ? 116 : 86), 218);

  const rx = w * 0.72;
  ctx.textAlign = "left";
  ctx.fillStyle = "#7e8999";
  ctx.font = "700 14px Arial, sans-serif";
  ctx.fillText("ENGINE", rx, 114);

  ctx.fillStyle = rpm > 6800 ? "#f59e0b" : "#f1f4f8";
  ctx.font = "700 58px Arial, sans-serif";
  ctx.fillText((rpm / 1000).toFixed(1), rx, 166);

  ctx.fillStyle = "#8a94a6";
  ctx.font = "700 14px Arial, sans-serif";
  ctx.fillText("RPM x1000", rx, 212);

  ctx.fillStyle = "#161d27";
  ctx.fillRect(42, h - 26, w - 84, 5);
  ctx.fillStyle = rpm > 6700 ? "#f59e0b" : "#7fa4d8";
  ctx.fillRect(42, h - 26, (w - 84) * rpmNorm, 5);
}

function drawSecondaryPod(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rpm: number,
  gear: string,
  braking: boolean,
  isManual: boolean,
  shiftingNow: boolean,
) {
  ctx.fillStyle = "#06080c";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "#202733";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  const cx = w * 0.22;
  const cy = h * 0.5;
  const rad = Math.min(w * 0.19, h * 0.43);

  ctx.fillStyle = "#0a0e14";
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#3a4556";
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();

  const aStart = Math.PI * 0.75;
  const aSpan = Math.PI * 1.5;

  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, rad - 8, aStart, aStart + aSpan * 0.82);
  ctx.stroke();

  ctx.strokeStyle = "#f97316";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, rad - 8, aStart + aSpan * 0.82, aStart + aSpan);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 16; i++) {
    const frac = i / 16;
    const ang = aStart + frac * aSpan;
    const major = i % 2 === 0;
    const r0 = rad - (major ? 22 : 16);
    const r1 = rad - 10;
    ctx.strokeStyle = i >= 14 ? "#fb923c" : "#dce3ee";
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    ctx.stroke();

    if (major) {
      const label = String(i / 2);
      const rt = rad - 37;
      ctx.fillStyle = i >= 14 ? "#fb923c" : "#e2e8f0";
      ctx.font = "700 18px Arial, sans-serif";
      ctx.fillText(label, cx + Math.cos(ang) * rt, cy + Math.sin(ang) * rt);
    }
  }

  ctx.fillStyle = "#b8c2d0";
  ctx.font = "italic 700 13px Arial, sans-serif";
  ctx.fillText("APEX", cx, cy + 28);
  ctx.fillStyle = "#6c7788";
  ctx.font = "600 9px Arial, sans-serif";
  ctx.fillText("RPM x 1000", cx, cy + 43);

  const needleFrac = THREE.MathUtils.clamp(rpm / 8000, 0, 1.03);
  const needleAng = aStart + needleFrac * aSpan;
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleAng) * 16, cy - Math.sin(needleAng) * 16);
  ctx.lineTo(cx + Math.cos(needleAng) * (rad - 15), cy + Math.sin(needleAng) * (rad - 15));
  ctx.stroke();

  ctx.fillStyle = "#1c232e";
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#1d2430";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.44, 24);
  ctx.lineTo(w * 0.44, h - 24);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const gx = w * 0.485;
  ctx.fillStyle = "#7c8798";
  ctx.font = "700 17px Arial, sans-serif";
  ctx.fillText("GEAR", gx, 88);

  ctx.fillStyle = shiftingNow ? "#fef08a" : "#f8fafc";
  ctx.font = "800 84px Arial, sans-serif";
  ctx.fillText(gear, gx + 4, 174);

  const tx = w * 0.655;
  ctx.fillStyle = "#7c8798";
  ctx.font = "700 17px Arial, sans-serif";
  ctx.fillText("TRANSMISSION", tx, 88);

  const statusText = braking ? "DOWNSHIFT" : "SHIFT";
  const statusCol = shiftingNow ? "#fde047" : rpm > 6500 ? "#fbbf24" : "#eab308";
  ctx.fillStyle = statusCol;
  ctx.beginPath();
  ctx.arc(tx + 7, 152, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "700 34px Arial, sans-serif";
  ctx.fillText(statusText, tx + 22, 152);

  ctx.fillStyle = "#94a0b0";
  ctx.font = "600 16px Arial, sans-serif";
  ctx.fillText(isManual ? "6-SPEED DCT" : "6-SPEED SEQ", tx, 206);

  ctx.fillStyle = shiftingNow ? "#fde047" : "#eab308";
  ctx.fillRect(w - 78, h - 28, 30, 12);
}

export function createSuperGtCabin(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  paintHex: number | string | THREE.Color = 0xf5f6f2,
): SuperGtCabin {
  const group = new THREE.Group();
  group.name = "SuperGtHorizonCockpit";

  // Horizon Drive body shell (`horizonCarCore.js`) faces -Z with driver left at -X.
  // Rotate PI around Y so Horizon Drive's front (-Z_car) aligns with +Z_host (Simulation forward).
  const carShellGroup = new THREE.Group();
  carShellGroup.name = "HorizonShellFlip";
  carShellGroup.rotation.y = Math.PI;
  group.add(carShellGroup);

  const horizonState = {
    timeOfDay: 14,
    night: 0,
    rain: 0,
    autopilot: true,
    temperature: 16,
  };
  const horizonRoad = {
    point: (d: number, _lat: number, out: THREE.Vector3) => out.set(0, 0, -d),
    yaw: () => 0,
    x: () => 0,
    curvature: () => 0,
  };
  const horizonCar: HorizonCar = createHorizonCar(
    {
      scene,
      renderer,
      state: horizonState,
      road: horizonRoad,
      landscape: { forestDensity: () => 0 },
      config: { carReflections: false },
    },
    { color: paintHex },
  );

  // Collect Horizon's built-in exterior/interior shell meshes (`paint`, `closing`, `trim`, `glass`, `lens`, `plate`, `wipers`, `interior`, side mirrors)
  // so we can toggle dynamically between `"car"` (actual selected rally car body + glass) and `"horizon"` (classic Horizon Drive cockpit shell).
  horizonCar.headlights.low.visible = false;
  horizonCar.headlights.high.visible = false;
  for (const w of horizonCar.wheels) {
    w.pivot.visible = false;
  }
  let centerMirrorMesh: THREE.Mesh | null = null;
  const horizonShellMeshes: THREE.Mesh[] = [];
  horizonCar.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material | undefined;
    if (mat && mat.name === "car-mirror") {
      const sh = mat as THREE.ShaderMaterial;
      if (sh.uniforms?.uKind?.value === 0) {
        centerMirrorMesh = mesh;
        return;
      }
      horizonShellMeshes.push(mesh);
      mesh.visible = false;
      return;
    }
    if (mesh.name === "steering-wheel" || mesh.name === "car-contact-shadow" || (mat && mat.name === "car-screen")) {
      mesh.visible = false;
      return;
    }
    if (
      mesh.name === "paint" ||
      mesh.name === "closing" ||
      mesh.name === "trim" ||
      mesh.name === "glass" ||
      mesh.name === "lens" ||
      mesh.name === "plate" ||
      mesh.name === "wipers" ||
      mesh.name === "interior" ||
      (mat && mat.name === "mirror-glass")
    ) {
      horizonShellMeshes.push(mesh);
      mesh.visible = false;
    }
  });
  horizonCar.setViewMode("cockpit");
  carShellGroup.add(horizonCar.group);

  // Mount SuperGT cockpit instrumentation & hardware directly onto Horizon Drive's sprung body (`horizonCar.body`).
  // Inside `horizonCar.body`: -Z = forward, -X = driver left, +X = driver right, +Y = up.
  const cabinRoot = horizonCar.body;

  // Driver eye anchor inside `group` (+Z forward, +X driver left, +Y up):
  // Positioned cleanly behind the enlarged 1.65x steering wheel looking over the hood and through the windshield.
  const eyeSocket = new THREE.Object3D();
  eyeSocket.name = "SuperGtHorizonEyeSocket";
  eyeSocket.position.set(0.345, 1.115, -0.255);
  eyeSocket.rotation.x = 0.068;
  group.add(eyeSocket);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const disposables: { dispose(): void }[] = [];

  const carbonTex = makeCarbonTexture();
  carbonTex.anisotropy = maxAniso;
  const seqTex = makeSeqTopTexture();
  seqTex.anisotropy = maxAniso;
  disposables.push(carbonTex, seqTex);

  const cowlHoodMat = new THREE.MeshStandardMaterial({
    color: 0x1e242e,
    roughness: 0.68,
    metalness: 0.08,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x101318,
    roughness: 0.84,
    metalness: 0.08,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x14171d,
    roughness: 0.78,
    metalness: 0.12,
  });
  const dashSlateMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.64,
    metalness: 0.1,
  });
  const carbonMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: carbonTex,
    roughness: 0.34,
    metalness: 0.16,
    clearcoat: 0.55,
    clearcoatRoughness: 0.2,
  });
  const alloyMat = new THREE.MeshStandardMaterial({
    color: 0xb2bcc9,
    roughness: 0.26,
    metalness: 0.84,
  });
  const darkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x3b424d,
    roughness: 0.36,
    metalness: 0.68,
  });
  const rubberBootMat = new THREE.MeshStandardMaterial({
    color: 0x16191f,
    roughness: 0.88,
    metalness: 0.04,
  });

  disposables.push(
    cowlHoodMat,
    pillarMat,
    darkTrimMat,
    dashSlateMat,
    carbonMat,
    alloyMat,
    darkAlloyMat,
    rubberBootMat,
  );

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D = cabinRoot,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const COCKPIT_SCALE = 1.65;
  const CLUSTER_SCALE = 1.62;

  const carOnlyDashGroup = new THREE.Group();
  carOnlyDashGroup.name = "CarOnlyCarbonDash";
  cabinRoot.add(carOnlyDashGroup);

  // Frame the live center rear-view mirror cleanly when Horizon's greenhouse is hidden
  if (centerMirrorMesh) {
    const cm = centerMirrorMesh as THREE.Mesh;
    const mirrorHousing = addMesh(new RoundedBoxGeometry(0.195, 0.056, 0.016, 2, 0.005), pillarMat, carOnlyDashGroup);
    mirrorHousing.position.copy(cm.position);
    mirrorHousing.quaternion.copy(cm.quaternion);
    mirrorHousing.translateZ(-0.009);
  }

  // ---- 0. Compact Carbon Rally Dashboard & Center Console Tunnel (Real Car Cockpit Mode) ----
  // Tucked cleanly inside all rally/GT car cowls while framing the 1.65x cockpit instrumentation & shifters.
  addMesh(new RoundedBoxGeometry(1.12, 0.085, 0.34, 3, 0.020), carbonMat, carOnlyDashGroup, 0, 0.715, -0.50);
  addMesh(new RoundedBoxGeometry(1.08, 0.032, 0.28, 2, 0.012), pillarMat, carOnlyDashGroup, 0, 0.76, -0.52);
  addMesh(new RoundedBoxGeometry(1.10, 0.26, 0.24, 2, 0.014), darkTrimMat, carOnlyDashGroup, 0, 0.56, -0.49);
  // Alcantara anti-glare instrument binnacle cowl around enlarged 1.62x cluster
  addMesh(new RoundedBoxGeometry(0.60, 0.032, 0.20, 2, 0.012), pillarMat, carOnlyDashGroup, -0.365, 0.948, -0.47, -0.14);
  addMesh(new RoundedBoxGeometry(0.032, 0.19, 0.19, 2, 0.01), pillarMat, carOnlyDashGroup, -0.645, 0.85, -0.47);
  addMesh(new RoundedBoxGeometry(0.032, 0.19, 0.19, 2, 0.01), pillarMat, carOnlyDashGroup, -0.08, 0.85, -0.47);
  // Steering column shroud & center shifter console
  addMesh(new RoundedBoxGeometry(0.16, 0.14, 0.28, 2, 0.022), cowlHoodMat, carOnlyDashGroup, -0.365, 0.71, -0.36, -0.32);
  addMesh(new RoundedBoxGeometry(0.36, 0.08, 0.76, 2, 0.018), carbonMat, carOnlyDashGroup, 0.0, 0.475, -0.22);
  addMesh(new THREE.BoxGeometry(0.32, 0.22, 0.86), pillarMat, carOnlyDashGroup, 0.0, 0.355, -0.16);
  addMesh(new THREE.BoxGeometry(1.04, 0.03, 0.92), pillarMat, carOnlyDashGroup, 0, 0.255, -0.08);
  // Carbon trim accent strip beneath binnacle
  addMesh(new RoundedBoxGeometry(0.60, 0.042, 0.024, 2, 0.008), carbonMat, carOnlyDashGroup, -0.365, 0.71, -0.445, -0.14);

  // ---- 1. Primary Driver OLED Digital Cluster (`APEX MOTORSPORT / GROUP B DIGITAL`, 1.62x) ----
  const clusterGroup = new THREE.Group();
  clusterGroup.name = "SuperGtMainCluster";
  clusterGroup.position.set(-0.365, 0.855, -0.465);
  clusterGroup.rotation.set(-0.22, 0, 0);
  clusterGroup.scale.setScalar(CLUSTER_SCALE);
  cabinRoot.add(clusterGroup);

  addMesh(new RoundedBoxGeometry(0.345, 0.128, 0.032, 2, 0.01), cowlHoodMat, clusterGroup, 0, 0, -0.018);
  addMesh(new RoundedBoxGeometry(0.33, 0.116, 0.014, 2, 0.006), pillarMat, clusterGroup, 0, 0, -0.004);

  const mainCanvas = document.createElement("canvas");
  mainCanvas.width = 1024;
  mainCanvas.height = 320;
  const mainCtx = mainCanvas.getContext("2d")!;
  drawMainCluster(mainCtx, mainCanvas.width, mainCanvas.height, 58, 5300, "1", false);
  const mainTex = new THREE.CanvasTexture(mainCanvas);
  mainTex.colorSpace = THREE.SRGBColorSpace;
  mainTex.anisotropy = maxAniso;
  disposables.push(mainTex);

  const mainScreenMat = new THREE.MeshBasicMaterial({ map: mainTex, toneMapped: false });
  disposables.push(mainScreenMat);
  const mainScreen = addMesh(
    new THREE.PlaneGeometry(0.312, 0.104),
    mainScreenMat,
    clusterGroup,
    0,
    0,
    0.004,
  );
  mainScreen.receiveShadow = false;

  // ---- 2. Secondary Center-Right Instrument Pod (Circular Analog Tach + GEAR + TRANSMISSION, 1.62x) ----
  const podGroup = new THREE.Group();
  podGroup.name = "SuperGtSecondaryPod";
  podGroup.rotation.order = "YXZ";
  podGroup.position.set(0.115, 0.848, -0.345);
  podGroup.rotation.set(-0.12, -0.27, 0);
  podGroup.scale.setScalar(CLUSTER_SCALE);
  cabinRoot.add(podGroup);

  addMesh(new RoundedBoxGeometry(0.348, 0.188, 0.034, 3, 0.014), cowlHoodMat, podGroup, 0, 0, -0.014);
  addMesh(new RoundedBoxGeometry(0.326, 0.156, 0.018, 2, 0.008), pillarMat, podGroup, 0, 0.002, -0.001);

  const podCanvas = document.createElement("canvas");
  podCanvas.width = 768;
  podCanvas.height = 300;
  const podCtx = podCanvas.getContext("2d")!;
  drawSecondaryPod(podCtx, podCanvas.width, podCanvas.height, 5300, "1", false, true, false);
  const podTex = new THREE.CanvasTexture(podCanvas);
  podTex.colorSpace = THREE.SRGBColorSpace;
  podTex.anisotropy = maxAniso;
  disposables.push(podTex);

  const podScreenMat = new THREE.MeshBasicMaterial({ map: podTex, toneMapped: false });
  disposables.push(podScreenMat);
  const podScreen = addMesh(
    new THREE.PlaneGeometry(0.308, 0.132),
    podScreenMat,
    podGroup,
    0,
    0.002,
    0.009,
  );
  podScreen.receiveShadow = false;

  // Compact multi-slat vent bar beneath secondary pod for crisp SuperGT console silhouette
  const buildVent = (vx: number, vy: number, vz: number, vw: number, vh: number, ry = 0) => {
    const vg = new THREE.Group();
    vg.position.set(vx, vy, vz);
    vg.rotation.y = ry;
    vg.scale.setScalar(CLUSTER_SCALE);
    carOnlyDashGroup.add(vg);
    addMesh(new RoundedBoxGeometry(vw, vh, 0.018, 2, 0.005), darkAlloyMat, vg, 0, 0, 0);
    const slats: THREE.BufferGeometry[] = [];
    for (let s = -1; s <= 1; s++) {
      const slat = new THREE.BoxGeometry(vw - 0.014, 0.005, 0.01);
      slat.translate(0, s * (vh * 0.24), 0.008);
      slats.push(slat);
    }
    const mergedSlats = mergeGeometries(slats)!;
    slats.forEach((g) => g.dispose());
    addMesh(mergedSlats, darkAlloyMat, vg, 0, 0, 0);
    addMesh(new RoundedBoxGeometry(0.016, 0.011, 0.012, 2, 0.002), alloyMat, vg, 0, 0, 0.012);
  };
  buildVent(-0.08, 0.675, -0.365, 0.155, 0.044, -0.08);

  // ---- 3. Tall Sequential Shifter (`SEQ`) & Vertical Hydraulic Handbrake Lever (Scaled 1.65x matching wheelMount!) ----
  const seqPivot = new THREE.Group();
  seqPivot.name = "SuperGtSeqShifterPivot";
  seqPivot.position.set(-0.075, 0.505, -0.245);
  seqPivot.scale.setScalar(COCKPIT_SCALE);
  cabinRoot.add(seqPivot);

  addMesh(new THREE.CylinderGeometry(0.028, 0.038, 0.036, 18), rubberBootMat, seqPivot, 0, 0.018, 0);
  addMesh(new THREE.CylinderGeometry(0.012, 0.0138, 0.145, 20), alloyMat, seqPivot, 0, 0.098, 0);

  // Tall tapered & weighted ergonomic rally shift knob (convex teardrop profile for clean grip & feedback)
  const gearHandle = new THREE.Group();
  gearHandle.name = "SuperGtGearHandle";
  gearHandle.position.set(0, 0.215, 0);
  seqPivot.add(gearHandle);
  addMesh(new THREE.CylinderGeometry(0.0178, 0.0155, 0.018, 28), alloyMat, gearHandle, 0, -0.044, 0);
  const knobProfile = [
    new THREE.Vector2(0.0, -0.036),
    new THREE.Vector2(0.0175, -0.036),
    new THREE.Vector2(0.0195, -0.022),
    new THREE.Vector2(0.0224, -0.006),
    new THREE.Vector2(0.0260, 0.009),
    new THREE.Vector2(0.0282, 0.022),
    new THREE.Vector2(0.0268, 0.032),
    new THREE.Vector2(0.0230, 0.040),
    new THREE.Vector2(0.0195, 0.043),
    new THREE.Vector2(0.0, 0.043),
  ];
  addMesh(new THREE.LatheGeometry(knobProfile, 32), darkAlloyMat, gearHandle, 0, 0, 0);
  addMesh(new THREE.CylinderGeometry(0.0196, 0.0224, 0.0045, 32), dashSlateMat, gearHandle, 0, 0.0425, 0);
  const seqCapMat = new THREE.MeshStandardMaterial({ map: seqTex, roughness: 0.42, metalness: 0.18 });
  disposables.push(seqCapMat);
  addMesh(new THREE.CircleGeometry(0.0188, 32), seqCapMat, gearHandle, 0, 0.045, 0, -Math.PI / 2, 0, 0);

  const hbPivot = new THREE.Group();
  hbPivot.name = "SuperGtHandbrakePivot";
  hbPivot.position.set(0.085, 0.505, -0.265);
  hbPivot.scale.setScalar(COCKPIT_SCALE);
  cabinRoot.add(hbPivot);

  addMesh(new RoundedBoxGeometry(0.072, 0.012, 0.086, 2, 0.003), darkAlloyMat, hbPivot, 0, 0.006, 0);
  const bootProf = [
    new THREE.Vector2(0.038, 0.01),
    new THREE.Vector2(0.034, 0.02),
    new THREE.Vector2(0.024, 0.026),
    new THREE.Vector2(0.031, 0.035),
    new THREE.Vector2(0.021, 0.043),
    new THREE.Vector2(0.026, 0.052),
    new THREE.Vector2(0.017, 0.062),
  ];
  addMesh(new THREE.LatheGeometry(bootProf, 24), rubberBootMat, hbPivot, 0, 0, 0);
  addMesh(new THREE.CylinderGeometry(0.011, 0.013, 0.125, 16), darkAlloyMat, hbPivot, 0, 0.112, 0);

  const brakeHandle = new THREE.Group();
  brakeHandle.name = "SuperGtBrakeHandle";
  brakeHandle.position.set(0, 0.185, 0);
  hbPivot.add(brakeHandle);
  addMesh(new THREE.CylinderGeometry(0.022, 0.02, 0.042, 20), dashSlateMat, brakeHandle, 0, 0, 0);
  addMesh(new THREE.CylinderGeometry(0.024, 0.022, 0.016, 20), darkAlloyMat, brakeHandle, 0, 0.021, 0);

  // ---- 4. Steering Wheel Mount Aligned With Horizon Drive Column (Scaled 1.65x) ----
  // Inside `horizonCar.body`, +Z faces driver and +X faces driver's right — identical to `createSteeringAssembly()`!
  const wheelMount = new THREE.Group();
  wheelMount.name = "SuperGtWheelMount";
  wheelMount.rotation.order = "YXZ";
  wheelMount.position.set(-0.365, 0.742, -0.275);
  wheelMount.rotation.set(-0.36, 0, 0);
  wheelMount.scale.setScalar(COCKPIT_SCALE);
  cabinRoot.add(wheelMount);

  // Left door sill anchor inside `group` (+X = driver left, +Z = forward, +Y = up)
  const sillAnchorLocal = new THREE.Vector3(0.76, 0.875, -0.05);

  // ---- 4B. PeopleAssets OMP WRC-R Bucket Seats + Driver (#21, gloves/head hidden) & Co-Driver (#22) Scaled ~1.67x ----
  // Mounted in `cabinRoot` (-Z forward, -X driver left, +Y up) rotated Y = PI so PeopleAssets +Z faces forward.
  const cockpitDriverMount = new THREE.Group();
  cockpitDriverMount.name = "PeopleAssetsCockpitDriver";
  cockpitDriverMount.rotation.y = Math.PI;
  cockpitDriverMount.position.set(-0.38, -0.59, 0.22);
  cockpitDriverMount.scale.setScalar(1.54);
  cabinRoot.add(cockpitDriverMount);

  const driverChar: RiggedCharacterInstance = buildCleanLivePeopleCharacter(21, {
    omitGloves: true,
    omitHead: true,
    omitSeatControls: true,
    omitContactShadow: true,
  });
  driverChar.rootGroup.updateMatrixWorld(true);
  cockpitDriverMount.add(driverChar.rootGroup);

  const cockpitCoDriverMount = new THREE.Group();
  cockpitCoDriverMount.name = "PeopleAssetsCockpitCoDriver";
  cockpitCoDriverMount.rotation.y = Math.PI;
  cockpitCoDriverMount.position.set(0.37, -0.58, 0.06);
  cockpitCoDriverMount.scale.setScalar(1.50);
  cabinRoot.add(cockpitCoDriverMount);

  const coDriverChar: RiggedCharacterInstance = buildCleanLivePeopleCharacter(22, {
    omitSeatControls: true,
    omitContactShadow: true,
  });
  cockpitCoDriverMount.add(coDriverChar.rootGroup);

  const coDriverCtx: RallyAnimationContext = {
    carX: 0,
    carSpeed: 30,
    carActive: true,
    manualRefBlend: null,
  };

  // Pre-allocated driver base & pose helpers (zero GC allocation per frame)
  const driverSpineBaseQ = driverChar.refQuats.Spine?.clone() ?? new THREE.Quaternion();
  const driverChestBaseQ = driverChar.refQuats.Chest?.clone() ?? new THREE.Quaternion();
  const driverArmLBaseQ = driverChar.refQuats.UpperArm_L?.clone() ?? new THREE.Quaternion();
  const driverArmRBaseQ = driverChar.refQuats.UpperArm_R?.clone() ?? new THREE.Quaternion();
  const driverForeLBaseQ = driverChar.refQuats.LowerArm_L?.clone() ?? new THREE.Quaternion();
  const driverForeRBaseQ = driverChar.refQuats.LowerArm_R?.clone() ?? new THREE.Quaternion();
  const tmpEulerCockpit = new THREE.Euler(0, 0, 0, "XYZ");
  const tmpQuatCockpit = new THREE.Quaternion();

  // ---- 5. Dedicated Layer-2 Cockpit Lighting (Balanced PBR fill on Horizon shell + APEX wheel/hands) ----
  const skyFill = new THREE.HemisphereLight(0xeef5ff, 0x3b4454, 1.35);
  const sunFill = new THREE.DirectionalLight(0xfff5e4, 1.75);
  sunFill.position.set(-0.45, 2.3, 1.0);
  sunFill.target.position.set(0.28, 0.85, 0.25);
  const cabinBounce = new THREE.PointLight(0xe4eeff, 0.55, 2.6, 1.4);
  cabinBounce.position.set(0.18, 1.45, -0.08);
  group.add(skyFill, sunFill, sunFill.target, cabinBounce);

  // Pre-allocated animation state (zero per-frame heap allocations)
  let dashTimer = 0;
  let lastKmh = -1;
  let lastRpmBucket = -1;
  let lastGear = "";
  let lastBrake = false;
  let lastShifting = false;
  let seqDir = 0;
  let seqTimer = 99;
  let seqAnim = 0;
  let lastGearKey = "";
  let hbVisual = 0;
  const nightTargetCol = new THREE.Color(0x90a8cc);
  const daySunCol = new THREE.Color(0xfff5e4);
  let currentShellMode: SuperGtShellMode = "car";
  let disposed = false;

  return {
    group,
    cabinRoot,
    wheelMount,
    eyeSocket,
    gearHandle,
    brakeHandle,
    sillAnchorLocal,
    setShellMode(shellMode: SuperGtShellMode) {
      currentShellMode = shellMode;
      const showHorizon = shellMode === "horizon";
      for (const m of horizonShellMeshes) m.visible = showHorizon;
      carOnlyDashGroup.visible = !showHorizon;
      eyeSocket.position.set(showHorizon ? 0.355 : 0.345, showHorizon ? 1.135 : 1.115, showHorizon ? -0.245 : -0.255);
      if (!showHorizon) {
        horizonCar.setBodyPose({ pitch: 0, roll: 0, heave: 0 });
      }
    },
    setPaint(color) {
      horizonCar.setPaint(color);
    },
    setMood(mood) {
      const nightMix = mood === "night" ? 1 : mood === "dusk" ? 0.35 : 0;
      horizonState.night = nightMix;
      skyFill.intensity = THREE.MathUtils.lerp(1.35, 0.34, nightMix);
      sunFill.intensity = THREE.MathUtils.lerp(1.75, 0.38, nightMix);
      cabinBounce.intensity = THREE.MathUtils.lerp(0.55, 0.28, nightMix);
    },
    update(s) {
      if (disposed) return;

      // Sync Horizon Drive shell atmosphere, chassis pose & front wheel steer
      horizonState.night = s.nightMix;
      horizonState.timeOfDay = s.nightMix > 0.5 ? 22.5 : 14;
      horizonState.autopilot = !(s.isManual ?? true);
      horizonCar.setSteering(s.steerAngle);
      if (currentShellMode === "horizon") {
        horizonCar.setBodyPose({
          pitch: s.bodyPitch * 0.26,
          roll: s.bodyRoll * 0.26,
          heave: s.bodyHeave * 0.26,
        });
      } else {
        // Keep instrumentation & steering wheel rigidly locked to the real car chassis in "car" cockpit mode
        horizonCar.setBodyPose({ pitch: 0, roll: 0, heave: 0 });
      }
      horizonCar.update({ dt: s.dt, realDt: s.realDt, time: s.elapsed, focusD: s.distanceM });

      skyFill.intensity = THREE.MathUtils.lerp(1.35, 0.34, s.nightMix);
      sunFill.intensity = THREE.MathUtils.lerp(1.75, 0.38, s.nightMix);
      sunFill.color.copy(daySunCol).lerp(nightTargetCol, s.nightMix);
      cabinBounce.intensity = THREE.MathUtils.lerp(0.55, 0.28, s.nightMix);

      // Synchronized sequential lever throw while right hand grips SEQ knob:
      // rx < 0 pushes knob toward dash (-Z, '+'); rx > 0 pulls knob toward driver (+Z, '-')
      const gearStr = String(s.gear);
      if (lastGearKey && gearStr !== lastGearKey) {
        const gPrev = lastGearKey === "R" ? 0 : Number(lastGearKey) || 1;
        const gCur = gearStr === "R" ? 0 : Number(gearStr) || 1;
        seqDir = gCur > gPrev ? -1 : 1;
        seqTimer = 0;
      }
      lastGearKey = gearStr;
      seqTimer += s.dt;
      const seqThrowStart = 0.11;
      const seqThrowDur = 0.27;
      const seqTarget =
        seqDir !== 0 && seqTimer >= seqThrowStart && seqTimer <= seqThrowStart + seqThrowDur
          ? seqDir * 0.19 * Math.sin(((seqTimer - seqThrowStart) / seqThrowDur) * Math.PI)
          : 0;
      seqAnim = THREE.MathUtils.damp(seqAnim, seqTarget, 22, s.dt);
      seqPivot.rotation.x = seqAnim;

      // Vertical hydraulic handbrake backward pull (+Z toward driver -> rx > 0)
      const hbTarget = s.handbrake ? 0.34 : 0;
      hbVisual = THREE.MathUtils.damp(hbVisual, hbTarget, 18, s.dt);
      hbPivot.rotation.x = hbVisual;

      // Refresh APEX OLED cluster & right GEAR/TRANSMISSION pod textures (~30Hz or on gear/brake event)
      dashTimer += s.dt;
      const kmh = Math.max(0, s.speed * 3.6);
      const kmhRound = Math.round(kmh);
      const rpmBucket = Math.round(s.rpm / 60);
      const shiftingNow = seqTimer < 0.55;
      const dirty =
        kmhRound !== lastKmh ||
        rpmBucket !== lastRpmBucket ||
        gearStr !== lastGear ||
        s.braking !== lastBrake ||
        shiftingNow !== lastShifting;

      if (dirty && (dashTimer >= 0.032 || gearStr !== lastGear || s.braking !== lastBrake || shiftingNow !== lastShifting)) {
        dashTimer = 0;
        lastKmh = kmhRound;
        lastRpmBucket = rpmBucket;
        lastGear = gearStr;
        lastBrake = s.braking;
        lastShifting = shiftingNow;
        drawMainCluster(mainCtx, mainCanvas.width, mainCanvas.height, kmh, s.rpm, gearStr, s.braking);
        mainTex.needsUpdate = true;
        drawSecondaryPod(podCtx, podCanvas.width, podCanvas.height, s.rpm, gearStr, s.braking, s.isManual ?? true, shiftingNow);
        podTex.needsUpdate = true;
      }

      // Sync PeopleAssets cockpit driver torso/sleeves subtly with car G-forces & steering
      // while keeping PeopleAssets gloves hidden (`omitGloves: true`) for original simulation hands.
      const bodyRoll = THREE.MathUtils.clamp(s.bodyRoll, -0.18, 0.18);
      const bodyPitch = THREE.MathUtils.clamp(s.bodyPitch, -0.14, 0.14);
      const steerFollow = THREE.MathUtils.clamp(s.steerAngle, -0.8, 0.8);

      tmpEulerCockpit.set(bodyPitch * 0.25, 0, -bodyRoll * 0.45);
      tmpQuatCockpit.setFromEuler(tmpEulerCockpit);
      driverChar.boneMap.Spine.quaternion.copy(driverSpineBaseQ).multiply(tmpQuatCockpit);

      tmpEulerCockpit.set(bodyPitch * 0.3, 0, -bodyRoll * 0.55);
      tmpQuatCockpit.setFromEuler(tmpEulerCockpit);
      driverChar.boneMap.Chest.quaternion.copy(driverChestBaseQ).multiply(tmpQuatCockpit);

      // Subtle sleeve follow matching real steering wheel & shift/handbrake motion
      tmpEulerCockpit.set(-steerFollow * 0.16, 0, -steerFollow * 0.12);
      tmpQuatCockpit.setFromEuler(tmpEulerCockpit);
      driverChar.boneMap.UpperArm_L.quaternion.copy(driverArmLBaseQ).multiply(tmpQuatCockpit);
      driverChar.boneMap.LowerArm_L.quaternion.copy(driverForeLBaseQ);

      const shiftDrop = THREE.MathUtils.clamp(Math.abs(seqAnim) * 2.2 + hbVisual * 0.9, 0, 0.42);
      tmpEulerCockpit.set(steerFollow * 0.16 + shiftDrop * 0.24, -shiftDrop * 0.18, -steerFollow * 0.12 + shiftDrop * 0.28);
      tmpQuatCockpit.setFromEuler(tmpEulerCockpit);
      driverChar.boneMap.UpperArm_R.quaternion.copy(driverArmRBaseQ).multiply(tmpQuatCockpit);
      tmpEulerCockpit.set(shiftDrop * 0.22, 0, 0);
      tmpQuatCockpit.setFromEuler(tmpEulerCockpit);
      driverChar.boneMap.LowerArm_R.quaternion.copy(driverForeRBaseQ).multiply(tmpQuatCockpit);
      driverChar.skeleton.update();

      coDriverCtx.carSpeed = Math.max(0, s.speed);
      updateCharacterAnimation(coDriverChar, "cockpit-attack", s.elapsed, Math.min(s.dt, 0.05), coDriverCtx);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const disposeCharNonShared = (ch: RiggedCharacterInstance) => {
        ch.rootGroup.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh && m.geometry && !m.geometry.userData?.sharedCached) {
            m.geometry.dispose();
          }
        });
      };
      disposeCharNonShared(driverChar);
      disposeCharNonShared(coDriverChar);
      horizonCar.dispose();
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}
