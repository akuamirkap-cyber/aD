import * as THREE from 'three';
import { AtmosphereMode } from '../types/character';
import { getPodiumFasciaTexture, getZoneSignTexture } from './textures';

export interface WorldSlot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/**
 * Single source of truth for the 15 new Rally World Characters (#36-#50)
 * in the 4-zone Dunia Reli diorama (matches Podium step heights & bay mats to the millimeter!).
 */
export const RALLY_WORLD_SLOTS: Record<number, WorldSlot> = {
  // Zone 1: Start / Finish Marshall & Flagman
  36: { x: -6.20, y: 0, z: 0.06, yaw: 0.18 },
  37: { x: -5.20, y: 0, z: 0.0, yaw: 0.10 },
  38: { x: -4.20, y: 0, z: 0.06, yaw: -0.08 },
  // Zone 2: Service Park / Pit Crew
  39: { x: -3.05, y: 0, z: 0.22, yaw: 0.22 },
  40: { x: -2.15, y: 0, z: -0.05, yaw: 0.12 },
  41: { x: -1.28, y: 0, z: 0.02, yaw: 0.06 },
  42: { x: -0.42, y: 0, z: 0.08, yaw: -0.10 },
  // Zone 3: Podium Kemenangan (exact step heights!)
  43: { x: 0.65, y: 0.22, z: 0.0, yaw: 0.16 },
  44: { x: 1.46, y: 0.36, z: -0.02, yaw: 0.04 },
  45: { x: 2.24, y: 0.36, z: 0.04, yaw: -0.10 },
  46: { x: 3.05, y: 0.14, z: 0.0, yaw: -0.18 },
  // Zone 4: Suporter Flare, Terompet/Cowbell & Payung Hujan
  47: { x: 4.04, y: 0, z: 0.04, yaw: 0.18 },
  48: { x: 4.84, y: 0, z: -0.02, yaw: -0.12 },
  49: { x: 5.64, y: 0, z: 0.08, yaw: 0.08 },
  50: { x: 6.70, y: 0, z: 0.0, yaw: -0.20 },
};

export interface RallyStageController {
  studioGroup: THREE.Group;
  finlandGroup: THREE.Group;
  cockpitGroup: THREE.Group;
  rallyWorldGroup: THREE.Group;
  rallyCarGroup: THREE.Group;
  triggerCameraFlash: (worldPos: THREE.Vector3) => void;
  emitFlareSmoke: (worldPos: THREE.Vector3, color: 'orange' | 'blue') => void;
  emitChampagneSpray: (origin: THREE.Vector3, dir: THREE.Vector3) => void;
  clearRoleVFX: () => void;
  updateStage: (
    dt: number,
    time: number,
    enableCarFlyby: boolean,
    enableCockpitMotion: boolean,
    atmosphere?: AtmosphereMode,
    showRainAllowed?: boolean
  ) => { carX: number; carSpeed: number };
}

function makeFlatMesh(
  geo: THREE.BufferGeometry,
  hex: string,
  roughness = 0.92
): THREE.Mesh {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: hex,
    flatShading: true,
    roughness,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(nonIdx, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

function createArtOfRallyPineTree(scale = 1.0): THREE.Group {
  const tree = new THREE.Group();

  const trunk = makeFlatMesh(
    new THREE.CylinderGeometry(0.08 * scale, 0.13 * scale, 0.95 * scale, 6),
    '#6e4d36'
  );
  trunk.position.y = 0.47 * scale;
  tree.add(trunk);

  const greens = ['#2e5941', '#36684c', '#407858'];
  const tiers = [
    { y: 1.35, r: 0.78, h: 1.35 },
    { y: 2.15, r: 0.6, h: 1.2 },
    { y: 2.85, r: 0.42, h: 1.0 },
  ];

  tiers.forEach((t, idx) => {
    const cone = makeFlatMesh(
      new THREE.ConeGeometry(t.r * scale, t.h * scale, 6),
      greens[idx]
    );
    cone.position.y = t.y * scale;
    cone.rotation.y = idx * 0.45;
    tree.add(cone);
  });

  return tree;
}

function createGroupBRallyCar(): {
  car: THREE.Group;
  wheels: THREE.Mesh[];
  frontWheelPivots: THREE.Group[];
  exhaustFlame: THREE.Mesh;
} {
  const car = new THREE.Group();
  const wheels: THREE.Mesh[] = [];
  const frontWheelPivots: THREE.Group[] = [];

  const chassisLower = makeFlatMesh(
    new THREE.BoxGeometry(2.02, 0.36, 1.0),
    '#f4f7fc',
    0.62
  );
  chassisLower.position.y = 0.34;
  car.add(chassisLower);

  const stripe = makeFlatMesh(
    new THREE.BoxGeometry(2.04, 0.12, 1.02),
    '#0e4dc4',
    0.62
  );
  stripe.position.y = 0.34;
  car.add(stripe);

  const goldAccent = makeFlatMesh(
    new THREE.BoxGeometry(2.05, 0.045, 1.025),
    '#f59e0b',
    0.55
  );
  goldAccent.position.y = 0.25;
  car.add(goldAccent);

  // Semi-transparent rally cabin glass so you can spot the Driver + Co-Driver inside!
  const cabinGlass = new THREE.Mesh(
    new THREE.BoxGeometry(1.04, 0.34, 0.84),
    new THREE.MeshStandardMaterial({
      color: '#1e293b',
      flatShading: true,
      transparent: true,
      opacity: 0.52,
      roughness: 0.25,
    })
  );
  cabinGlass.position.set(-0.08, 0.66, 0);
  car.add(cabinGlass);

  // Miniature Low-Poly Helmeted Driver & Co-Driver silhouettes inside cabin (+X forward)!
  const miniDriverHelm = makeFlatMesh(
    new THREE.DodecahedronGeometry(0.1, 0),
    '#c2f016',
    0.5
  );
  miniDriverHelm.position.set(0.04, 0.68, -0.2);
  car.add(miniDriverHelm);

  const miniCoDriverHelm = makeFlatMesh(
    new THREE.DodecahedronGeometry(0.095, 0),
    '#f8fafc',
    0.5
  );
  miniCoDriverHelm.position.set(0.0, 0.65, 0.2);
  car.add(miniCoDriverHelm);

  const miniNotes = makeFlatMesh(
    new THREE.BoxGeometry(0.11, 0.08, 0.14),
    '#ffffff',
    0.8
  );
  miniNotes.position.set(0.14, 0.56, 0.2);
  miniNotes.rotation.z = 0.4;
  car.add(miniNotes);

  const roof = makeFlatMesh(
    new THREE.BoxGeometry(0.9, 0.06, 0.8),
    '#f4f7fc',
    0.6
  );
  roof.position.set(-0.08, 0.84, 0);
  car.add(roof);

  const wing = makeFlatMesh(
    new THREE.BoxGeometry(0.2, 0.24, 0.98),
    '#0e4dc4',
    0.6
  );
  wing.position.set(-0.94, 0.7, 0);
  car.add(wing);

  for (const zOff of [-0.29, -0.1, 0.1, 0.29]) {
    const lamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.06, 6),
      new THREE.MeshBasicMaterial({ color: '#ffe875' })
    );
    lamp.rotation.z = Math.PI / 2;
    lamp.position.set(1.03, 0.4, zOff);
    car.add(lamp);
  }

  for (const zOff of [-0.34, 0.34]) {
    const tail = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.09, 0.18),
      new THREE.MeshBasicMaterial({ color: '#ff2e2e' })
    );
    tail.position.set(-1.02, 0.4, zOff);
    car.add(tail);
  }

  const exhaustFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.34, 6).rotateZ(Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: '#ff9d2e',
      transparent: true,
      opacity: 0.9,
    })
  );
  exhaustFlame.position.set(-1.16, 0.22, -0.26);
  exhaustFlame.visible = false;
  car.add(exhaustFlame);

  const wheelGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.19, 8);
  wheelGeo.rotateX(Math.PI / 2);
  const wheelPositions: Array<[number, number, number, boolean]> = [
    [0.64, 0.22, 0.48, true],
    [0.64, 0.22, -0.48, true],
    [-0.64, 0.22, 0.48, false],
    [-0.64, 0.22, -0.48, false],
  ];

  for (const [wx, wy, wz, isFront] of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const w = makeFlatMesh(wheelGeo.clone(), '#1d2024', 0.9);
    const rim = makeFlatMesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.2, 6).rotateX(Math.PI / 2),
      '#f8fafc',
      0.5
    );
    w.add(rim);
    pivot.add(w);
    car.add(pivot);
    wheels.push(w);
    if (isFront) frontWheelPivots.push(pivot);
  }

  return { car, wheels, frontWheelPivots, exhaustFlame };
}

/**
 * Builds Cutaway Rally Car Cockpit (FIA Tubular Roll-Cage + Low Cutaway Dash + Moving Stage Road)
 * for side-by-side Driver (x = +0.35) + Co-Driver (x = -0.35) showcase!
 */
function buildCutawayCockpit(): {
  cockpitGroup: THREE.Group;
  cockpitRigShell: THREE.Group;
  shiftLights: THREE.Mesh[];
  passingTrees: THREE.Group[];
} {
  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'CutawayRallyCockpitEnv';
  cockpitGroup.visible = false;

  // Scenic rushing gravel stage floor beneath the car
  const stageGrass = makeFlatMesh(
    new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2),
    '#7c9c59',
    0.96
  );
  stageGrass.position.y = -0.18;
  cockpitGroup.add(stageGrass);

  const stageRoad = makeFlatMesh(
    new THREE.BoxGeometry(5.6, 0.04, 60),
    '#d5b384',
    0.95
  );
  stageRoad.position.y = -0.16;
  cockpitGroup.add(stageRoad);

  const passingTrees: THREE.Group[] = [];
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const t = createArtOfRallyPineTree(1.1 + (i % 3) * 0.2);
    t.position.set(side * (3.8 + (i % 3) * 1.1), -0.16, -24 + i * 4.5);
    cockpitGroup.add(t);
    passingTrees.push(t);
  }

  // Cutaway Car Interior Shell & FIA Tubular Roll-Cage
  const cockpitRigShell = new THREE.Group();
  cockpitGroup.add(cockpitRigShell);

  // Carbon/Steel Floorpan + Center Transmission Tunnel
  const floorPan = makeFlatMesh(
    new THREE.BoxGeometry(1.48, 0.04, 1.65),
    '#1c2028',
    0.75
  );
  floorPan.position.set(0, -0.02, 0.18);
  cockpitRigShell.add(floorPan);

  const centerTunnel = makeFlatMesh(
    new THREE.BoxGeometry(0.18, 0.16, 1.55),
    '#252a34',
    0.7
  );
  centerTunnel.position.set(0, 0.07, 0.18);
  cockpitRigShell.add(centerTunnel);

  // Aluminum Co-Driver Angled Footrest & Driver Drilled Racing Pedal Box!
  const coFootrest = makeFlatMesh(
    new THREE.BoxGeometry(0.38, 0.16, 0.03),
    '#cbd5e1',
    0.45
  );
  coFootrest.position.set(-0.35, 0.09, 0.72);
  coFootrest.rotation.x = 0.45;
  cockpitRigShell.add(coFootrest);

  for (const pxOff of [-0.09, 0, 0.09]) {
    const pedal = makeFlatMesh(
      new THREE.BoxGeometry(0.052, 0.12, 0.018),
      '#d1d8e2',
      0.4
    );
    pedal.position.set(0.35 + pxOff, 0.12, 0.72);
    pedal.rotation.x = 0.35;
    cockpitRigShell.add(pedal);
  }

  // Low Cutaway Flocked Rally Dashboard (kept at y=0.66 so Driver hands & Co-Driver pacenotes are 100% visible!)
  const dashBar = makeFlatMesh(
    new THREE.BoxGeometry(1.42, 0.15, 0.28),
    '#161920',
    0.92
  );
  dashBar.position.set(0, 0.64, 0.68);
  cockpitRigShell.add(dashBar);

  // Co-Driver Coralba / Monit Digital Rally Tripmeter on Left Dash (-X)
  const tripmeter = makeFlatMesh(
    new THREE.BoxGeometry(0.22, 0.08, 0.05),
    '#0f172a',
    0.4
  );
  tripmeter.position.set(-0.35, 0.74, 0.62);
  cockpitRigShell.add(tripmeter);

  const tripScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.045, 0.055),
    new THREE.MeshBasicMaterial({ color: '#38bdf8' })
  );
  tripScreen.position.set(-0.35, 0.74, 0.62);
  cockpitRigShell.add(tripScreen);

  // Driver LED RPM Shift-Light Cluster (+X)
  const shiftPod = makeFlatMesh(
    new THREE.BoxGeometry(0.24, 0.07, 0.06),
    '#111318',
    0.4
  );
  shiftPod.position.set(0.35, 0.75, 0.6);
  cockpitRigShell.add(shiftPod);

  const shiftLights: THREE.Mesh[] = [];
  const ledColors = ['#22c55e', '#22c55e', '#eab308', '#eab308', '#ef4444', '#3b82f6'];
  for (let i = 0; i < 6; i++) {
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.022, 0.066),
      new THREE.MeshBasicMaterial({ color: ledColors[i] })
    );
    led.position.set(0.35 + (i - 2.5) * 0.034, 0.76, 0.6);
    cockpitRigShell.add(led);
    shiftLights.push(led);
  }

  // FIA White/Silver Tubular Roll-Cage (B-pillars, Roof hoop, Rear X-brace, Harness bar, A-pillars!)
  const addTube = (p1: THREE.Vector3, p2: THREE.Vector3, radius = 0.022) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const tube = makeFlatMesh(
      new THREE.CylinderGeometry(radius, radius, len, 6),
      '#e2e8f0',
      0.42
    );
    tube.position.copy(p1).add(p2).multiplyScalar(0.5);
    tube.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize()
    );
    cockpitRigShell.add(tube);
  };

  for (const s of [-1, 1]) {
    const xOut = s * 0.7;
    // Main B-pillar hoop behind seats
    addTube(new THREE.Vector3(xOut, 0, -0.36), new THREE.Vector3(xOut, 1.32, -0.28));
    // Roof longitudinal rail
    addTube(new THREE.Vector3(xOut, 1.32, -0.28), new THREE.Vector3(xOut * 0.92, 1.26, 0.56));
    // Sloped A-pillar down to front dash corner
    addTube(new THREE.Vector3(xOut * 0.92, 1.26, 0.56), new THREE.Vector3(xOut, 0.64, 0.78));
    // Door side-impact diagonal bar (low enough for clear side inspection!)
    addTube(new THREE.Vector3(xOut, 0.08, 0.75), new THREE.Vector3(xOut, 0.56, -0.34), 0.018);
    addTube(new THREE.Vector3(xOut, 0.52, 0.75), new THREE.Vector3(xOut, 0.08, -0.34), 0.018);
  }

  // Top windshield header bar + Rear B-pillar cross-bar + Harness mounting bar + Rear X-brace
  addTube(new THREE.Vector3(-0.64, 1.26, 0.56), new THREE.Vector3(0.64, 1.26, 0.56));
  addTube(new THREE.Vector3(-0.7, 1.32, -0.28), new THREE.Vector3(0.7, 1.32, -0.28));
  addTube(new THREE.Vector3(-0.7, 0.76, -0.33), new THREE.Vector3(0.7, 0.76, -0.33));
  addTube(new THREE.Vector3(-0.68, 0.1, -0.36), new THREE.Vector3(0.68, 1.3, -0.28), 0.018);
  addTube(new THREE.Vector3(0.68, 0.1, -0.36), new THREE.Vector3(-0.68, 1.3, -0.28), 0.018);

  // Roof Onboard Action-Camera Mount (just like Reference Photo 1!)
  const roofCam = makeFlatMesh(
    new THREE.BoxGeometry(0.08, 0.065, 0.07),
    '#181b20',
    0.4
  );
  roofCam.position.set(0, 1.22, 0.12);
  cockpitRigShell.add(roofCam);

  return { cockpitGroup, cockpitRigShell, shiftLights, passingTrees };
}

/**
 * Builds the 4-Zone "Dunia Reli" Showcase Diorama for the 15 new Rally World Characters (#36-#50):
 * 1) Start/Finish Line (Marshall & Flagman)
 * 2) Service Park Bay (Mechanics, Tool Chest, Spare Tires, Night Service Lamps)
 * 3) Victory Podium (3-step P1/P2/P3 podium with plaques & sponsor wall)
 * 4) Spectator Verge (Pine trees, rally tape, orange/blue flares, trumpet/cowbell & rain umbrella)
 */
function buildRallyWorldDiorama(): {
  rallyWorldGroup: THREE.Group;
  worldNightLights: THREE.PointLight[];
} {
  const g = new THREE.Group();
  g.name = 'RallyWorld4ZoneDiorama';
  g.visible = false;

  const worldNightLights: THREE.PointLight[] = [];

  // Broad Art-of-Rally grass meadow base
  const meadow = makeFlatMesh(
    new THREE.PlaneGeometry(72, 54).rotateX(-Math.PI / 2),
    '#7c9c59',
    0.96
  );
  meadow.position.y = -0.025;
  g.add(meadow);

  // Clean light-gravel / tarmac promenade deck flush with y = 0
  const mainDeck = makeFlatMesh(
    new THREE.BoxGeometry(16.6, 0.05, 4.6),
    '#cbd5e1',
    0.92
  );
  mainDeck.position.set(0.2, -0.026, -0.05);
  g.add(mainDeck);

  // Foreground gravel road edge ribbon for visual grounding
  const frontRoad = makeFlatMesh(
    new THREE.BoxGeometry(50, 0.04, 2.8),
    '#d5b384',
    0.95
  );
  frontRoad.position.set(0, -0.022, 3.6);
  g.add(frontRoad);

  // Helper for crisp overhead zone sign banners placed cleanly BEHIND characters (z = -1.25)
  const addZoneArch = (
    cx: number,
    width: number,
    title: string,
    subtitle: string,
    accent: string,
    bannerH = 2.55
  ) => {
    const zBack = -1.28;
    const halfW = width * 0.5;
    for (const s of [-1, 1]) {
      const post = makeFlatMesh(
        new THREE.CylinderGeometry(0.042, 0.048, bannerH + 0.25, 6),
        '#1e293b',
        0.55
      );
      post.position.set(cx + s * (halfW - 0.06), (bannerH + 0.25) * 0.5, zBack);
      g.add(post);

      const foot = makeFlatMesh(
        new THREE.BoxGeometry(0.22, 0.06, 0.26),
        '#334155',
        0.7
      );
      foot.position.set(cx + s * (halfW - 0.06), 0.03, zBack);
      g.add(foot);
    }
    const boardBack = makeFlatMesh(
      new THREE.BoxGeometry(width, 0.62, 0.08),
      '#0f172a',
      0.6
    );
    boardBack.position.set(cx, bannerH, zBack);
    g.add(boardBack);

    const signMat = new THREE.MeshBasicMaterial({
      map: getZoneSignTexture(title, subtitle, accent),
    });
    const signFace = new THREE.Mesh(
      new THREE.PlaneGeometry(width - 0.08, 0.56),
      signMat
    );
    signFace.position.set(cx, bannerH, zBack + 0.044);
    g.add(signFace);
  };

  // --- ZONE 1: START / FINISH MARSHALL & FLAGMAN (x = -5.20) ---
  const tarmacPad = makeFlatMesh(
    new THREE.BoxGeometry(3.2, 0.014, 2.5),
    '#334155',
    0.9
  );
  tarmacPad.position.set(-5.20, -0.008, 0.05);
  g.add(tarmacPad);

  // Checkered start/finish line stripe along front of Zone 1
  for (let i = 0; i < 12; i++) {
    for (let r = 0; r < 2; r++) {
      const sq = makeFlatMesh(
        new THREE.BoxGeometry(0.24, 0.006, 0.22),
        (i + r) % 2 === 0 ? '#f8fafc' : '#0f172a',
        0.8
      );
      sq.position.set(-6.52 + i * 0.24, 0.001, 0.86 + r * 0.22);
      g.add(sq);
    }
  }
  // Low-poly orange safety cones flanking start gate
  for (const cx of [-6.68, -3.72]) {
    const base = makeFlatMesh(new THREE.BoxGeometry(0.24, 0.03, 0.24), '#1f2937');
    base.position.set(cx, 0.015, 0.58);
    g.add(base);
    const cone = makeFlatMesh(new THREE.ConeGeometry(0.09, 0.34, 6), '#ff5a00', 0.7);
    cone.position.set(cx, 0.20, 0.58);
    g.add(cone);
    const stripe = makeFlatMesh(new THREE.CylinderGeometry(0.052, 0.068, 0.06, 6), '#f8fafc', 0.6);
    stripe.position.set(cx, 0.20, 0.58);
    g.add(stripe);
  }
  addZoneArch(-5.20, 2.95, 'START / FINISH', 'MARSHALL & FLAGMAN', '#f97316', 2.48);

  // --- ZONE 2: SERVICE PARK / PIT CREW (x = -1.74) ---
  const pitMat = makeFlatMesh(
    new THREE.BoxGeometry(3.55, 0.014, 2.5),
    '#1f242e',
    0.88
  );
  pitMat.position.set(-1.74, -0.008, 0.05);
  g.add(pitMat);

  // Amber workshop floor boundary border
  for (const bz of [-1.16, 1.24]) {
    const line = makeFlatMesh(new THREE.BoxGeometry(3.5, 0.006, 0.08), '#f59e0b', 0.7);
    line.position.set(-1.74, 0.001, bz);
    g.add(line);
  }
  // Low-poly red rolling mechanic tool cabinet behind pit crew
  const toolChest = makeFlatMesh(new THREE.BoxGeometry(0.92, 0.78, 0.42), '#dc2626', 0.55);
  toolChest.position.set(-2.35, 0.42, -0.88);
  g.add(toolChest);
  const chestTop = makeFlatMesh(new THREE.BoxGeometry(0.94, 0.05, 0.44), '#181c22', 0.7);
  chestTop.position.set(-2.35, 0.83, -0.88);
  g.add(chestTop);
  for (let d = 0; d < 4; d++) {
    const pull = makeFlatMesh(new THREE.BoxGeometry(0.76, 0.025, 0.03), '#e2e8f0', 0.4);
    pull.position.set(-2.35, 0.20 + d * 0.16, -0.66);
    g.add(pull);
  }
  // Stacked spare gravel tires behind #41 & #42
  for (let t = 0; t < 3; t++) {
    const tire = makeFlatMesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.19, 12),
      '#1d2026',
      0.92
    );
    tire.position.set(-0.92, 0.095 + t * 0.195, -0.86);
    g.add(tire);
    const rim = makeFlatMesh(
      new THREE.CylinderGeometry(0.15, 0.15, 0.20, 8),
      '#f1f5f9',
      0.5
    );
    rim.position.set(-0.92, 0.095 + t * 0.195, -0.86);
    g.add(rim);
  }
  addZoneArch(-1.74, 3.25, 'SERVICE PARK', 'PIT CREW & MALAM', '#38bdf8', 2.48);

  const serviceLight = new THREE.PointLight('#fff3d1', 0, 7.5, 1.5);
  serviceLight.position.set(-1.74, 2.2, 0.5);
  g.add(serviceLight);
  worldNightLights.push(serviceLight);

  // --- ZONE 3: PODIUM KEMENANGAN (x = +1.85) ---
  const podiumSteps: Array<{
    x: number;
    w: number;
    h: number;
    place: '1' | '2' | '3';
    topHex: string;
  }> = [
    { x: 0.65, w: 0.84, h: 0.22, place: '2', topHex: '#94a3b8' },
    { x: 1.85, w: 1.56, h: 0.36, place: '1', topHex: '#f59e0b' },
    { x: 3.05, w: 0.84, h: 0.14, place: '3', topHex: '#b45309' },
  ];
  for (const st of podiumSteps) {
    const block = makeFlatMesh(
      new THREE.BoxGeometry(st.w, st.h, 0.96),
      '#1e293b',
      0.65
    );
    block.position.set(st.x, st.h * 0.5, 0.0);
    g.add(block);

    const carpet = makeFlatMesh(
      new THREE.BoxGeometry(st.w - 0.04, 0.012, 0.92),
      st.topHex,
      0.75
    );
    carpet.position.set(st.x, st.h - 0.004, 0.0);
    g.add(carpet);

    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(st.w - 0.08, 0.66), st.h * 0.82),
      new THREE.MeshBasicMaterial({ map: getPodiumFasciaTexture(st.place) })
    );
    plaque.position.set(st.x, st.h * 0.5, 0.485);
    g.add(plaque);
  }
  // Sleek rally podium backdrop wall behind the steps
  const backdrop = makeFlatMesh(
    new THREE.BoxGeometry(3.26, 2.18, 0.10),
    '#0f172a',
    0.75
  );
  backdrop.position.set(1.85, 1.09, -1.22);
  g.add(backdrop);
  const backdropStripe = makeFlatMesh(
    new THREE.BoxGeometry(3.28, 0.18, 0.12),
    '#1d4ed8',
    0.6
  );
  backdropStripe.position.set(1.85, 1.25, -1.22);
  g.add(backdropStripe);
  addZoneArch(1.85, 3.24, 'PODIUM JUARA', 'DRIVER & CO-DRIVER', '#f59e0b', 2.52);

  const podiumLight = new THREE.PointLight('#ffe8a3', 0, 8.0, 1.5);
  podiumLight.position.set(1.85, 2.4, 0.8);
  g.add(podiumLight);
  worldNightLights.push(podiumLight);

  // --- ZONE 4: ZONA SUPORTER — FLARE, TEROMPET & PAYUNG (x = +5.35) ---
  const grassPad = makeFlatMesh(
    new THREE.BoxGeometry(3.65, 0.016, 2.5),
    '#88a862',
    0.95
  );
  grassPad.position.set(5.35, -0.009, 0.05);
  g.add(grassPad);

  // Red-and-white rally safety tape along front of supporter pad
  const tapePosts = [3.68, 5.35, 7.05];
  for (let i = 0; i < tapePosts.length; i++) {
    const px = tapePosts[i];
    const post = makeFlatMesh(
      new THREE.CylinderGeometry(0.028, 0.032, 0.68, 5),
      '#7d5638'
    );
    post.position.set(px, 0.34, 0.96);
    g.add(post);
    if (i < tapePosts.length - 1) {
      const nx = tapePosts[i + 1];
      const segs = 6;
      const sw = (nx - px) / segs;
      for (let s = 0; s < segs; s++) {
        const seg = makeFlatMesh(
          new THREE.BoxGeometry(sw + 0.005, 0.048, 0.012),
          s % 2 === 0 ? '#e8382c' : '#f8fafc',
          0.7
        );
        const sag = Math.sin(((s + 0.5) / segs) * Math.PI) * 0.028;
        seg.position.set(px + (s + 0.5) * sw, 0.56 - sag, 0.96);
        g.add(seg);
      }
    }
  }
  addZoneArch(5.35, 3.25, 'ZONA SUPORTER', 'FLARE • COWBELL • HUJAN', '#22c55e', 2.48);

  // Scenic low-poly Art-of-Rally pine trees framing the far background
  const bgTrees: Array<[number, number, number]> = [
    [-8.6, -2.6, 1.35],
    [-6.9, -3.5, 1.25],
    [-4.0, -3.9, 1.4],
    [-1.2, -4.1, 1.3],
    [1.8, -4.2, 1.45],
    [4.4, -3.8, 1.3],
    [7.2, -3.3, 1.35],
    [9.0, -2.5, 1.25],
  ];
  for (const [tx, tz, ts] of bgTrees) {
    const tree = createArtOfRallyPineTree(ts);
    tree.position.set(tx, 0, tz);
    g.add(tree);
  }

  return { rallyWorldGroup: g, worldNightLights };
}

export function buildEnvironments(scene: THREE.Scene): RallyStageController {
  const studioGroup = new THREE.Group();
  studioGroup.name = 'StudioReferenceEnv';

  const studioFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 44),
    new THREE.ShadowMaterial({ opacity: 0.18 })
  );
  studioFloor.rotation.x = -Math.PI / 2;
  studioFloor.position.y = 0.001;
  studioFloor.receiveShadow = true;
  studioGroup.add(studioFloor);

  scene.add(studioGroup);

  // =========================================================
  // ART OF RALLY — FINLAND GRAVEL STAGE
  // =========================================================
  const finlandGroup = new THREE.Group();
  finlandGroup.name = 'ArtOfRallyFinlandStage';
  finlandGroup.visible = false;

  const grassGround = makeFlatMesh(
    new THREE.PlaneGeometry(68, 52, 18, 12).rotateX(-Math.PI / 2),
    '#7c9c59',
    0.96
  );
  grassGround.position.y = -0.015;
  finlandGroup.add(grassGround);

  const bankGeo = new THREE.BoxGeometry(24, 0.16, 4.8, 16, 1, 3);
  const bankPos = bankGeo.attributes.position;
  for (let i = 0; i < bankPos.count; i++) {
    const z = bankPos.getZ(i);
    if (z > 1.3 && bankPos.getY(i) > 0) {
      bankPos.setY(i, -0.06);
    }
  }
  const spectatorVerge = makeFlatMesh(bankGeo, '#88a862', 0.95);
  spectatorVerge.position.set(0, -0.08, -0.45);
  finlandGroup.add(spectatorVerge);

  const gravelRoad = makeFlatMesh(
    new THREE.BoxGeometry(52, 0.05, 3.3, 28, 1, 4),
    '#d5b384',
    0.95
  );
  gravelRoad.position.set(0, -0.02, 3.05);
  finlandGroup.add(gravelRoad);

  for (const grooveZ of [2.52, 3.58]) {
    const groove = makeFlatMesh(
      new THREE.BoxGeometry(52, 0.055, 0.44),
      '#c49f6e',
      0.96
    );
    groove.position.set(0, -0.018, grooveZ);
    finlandGroup.add(groove);
  }

  const postPositions = [-8.6, -6.5, -4.3, -2.15, 0, 2.15, 4.3, 6.5, 8.6];
  for (let i = 0; i < postPositions.length; i++) {
    const px = postPositions[i];
    const post = makeFlatMesh(
      new THREE.CylinderGeometry(0.032, 0.036, 0.88, 5),
      '#7d5638'
    );
    post.position.set(px, 0.42, 1.05);
    finlandGroup.add(post);

    if (i < postPositions.length - 1) {
      const nextX = postPositions[i + 1];
      const segCount = 6;
      const segW = (nextX - px) / segCount;
      for (let s = 0; s < segCount; s++) {
        const tapeSeg = new THREE.Mesh(
          new THREE.BoxGeometry(segW + 0.005, 0.055, 0.012),
          new THREE.MeshStandardMaterial({
            color: s % 2 === 0 ? '#e8382c' : '#f5f7fa',
            roughness: 0.7,
            flatShading: true,
          })
        );
        const sag = Math.sin(((s + 0.5) / segCount) * Math.PI) * 0.035;
        tapeSeg.position.set(px + (s + 0.5) * segW, 0.72 - sag, 1.05);
        finlandGroup.add(tapeSeg);
      }
    }
  }

  const treeCoords: Array<[number, number, number]> = [
    [-8.4, -3.5, 1.2],
    [-6.2, -4.2, 1.3],
    [-4.2, -4.8, 1.4],
    [-2.1, -3.9, 1.1],
    [-0.2, -5.1, 1.45],
    [1.8, -4.3, 1.25],
    [4.0, -4.9, 1.4],
    [6.1, -3.8, 1.2],
    [8.2, -4.5, 1.35],
    [-6.6, 6.4, 1.25],
    [6.4, 6.5, 1.3],
  ];

  for (const [tx, tz, ts] of treeCoords) {
    const tree = createArtOfRallyPineTree(ts);
    tree.position.set(tx, 0, tz);
    finlandGroup.add(tree);
  }

  scene.add(finlandGroup);

  // =========================================================
  // CUTAWAY RALLY COCKPIT SHOWCASE ENVIRONMENT
  // =========================================================
  const { cockpitGroup, cockpitRigShell, shiftLights, passingTrees } =
    buildCutawayCockpit();
  scene.add(cockpitGroup);

  // =========================================================
  // 4-ZONE "DUNIA RELI" SHOWCASE DIORAMA (#36 - #50)
  // =========================================================
  const { rallyWorldGroup, worldNightLights } = buildRallyWorldDiorama();
  scene.add(rallyWorldGroup);

  // =========================================================
  // GROUP B DRIFT CAR + GRAVEL DUST + CAMERA FLASH BURST
  // =========================================================
  const rallyCarGroup = new THREE.Group();
  rallyCarGroup.visible = false;
  const { car, wheels, frontWheelPivots, exhaustFlame } = createGroupBRallyCar();
  rallyCarGroup.add(car);
  scene.add(rallyCarGroup);

  const flashLight = new THREE.PointLight('#ffffff', 0, 14, 1.5);
  scene.add(flashLight);

  const flashBurstMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.18, 0),
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      depthTest: false,
    })
  );
  flashBurstMesh.renderOrder = 995;
  flashBurstMesh.visible = false;
  scene.add(flashBurstMesh);

  let flashTimer = 0;

  const triggerCameraFlash = (worldPos: THREE.Vector3) => {
    flashLight.position.copy(worldPos);
    flashBurstMesh.position.copy(worldPos);
    flashTimer = 0.14;
  };

  interface DustPuff {
    mesh: THREE.Mesh;
    age: number;
    life: number;
    vel: THREE.Vector3;
  }
  const dustPool: DustPuff[] = [];
  const dustGeo = new THREE.DodecahedronGeometry(0.19, 0);
  for (let i = 0; i < 28; i++) {
    const m = new THREE.Mesh(
      dustGeo,
      new THREE.MeshStandardMaterial({
        color: '#ead9be',
        flatShading: true,
        roughness: 0.95,
        transparent: true,
        opacity: 0.75,
      })
    );
    m.visible = false;
    scene.add(m);
    dustPool.push({
      mesh: m,
      age: 99,
      life: 1.0,
      vel: new THREE.Vector3(),
    });
  }

  // =========================================================
  // RALLY SMOKE FLARE (ORANGE & BLUE) + CHAMPAGNE SPRAY + RAIN VFX
  // =========================================================
  interface FlarePuff {
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    age: number;
    life: number;
    vel: THREE.Vector3;
  }
  const flarePool: FlarePuff[] = [];
  const flareGeo = new THREE.DodecahedronGeometry(0.11, 0);
  for (let i = 0; i < 56; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ff6b1a',
      emissive: '#ff4500',
      emissiveIntensity: 0.18,
      flatShading: true,
      roughness: 0.92,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const m = new THREE.Mesh(flareGeo, mat);
    m.visible = false;
    scene.add(m);
    flarePool.push({
      mesh: m,
      mat,
      age: 99,
      life: 1.4,
      vel: new THREE.Vector3(),
    });
  }
  let flareCursor = 0;

  const emitFlareSmoke = (worldPos: THREE.Vector3, color: 'orange' | 'blue') => {
    const p = flarePool[flareCursor % flarePool.length];
    flareCursor++;
    p.age = 0;
    p.life = 1.15 + (flareCursor % 5) * 0.14;
    p.mesh.visible = true;
    p.mesh.position.copy(worldPos);
    p.mesh.scale.setScalar(0.42);
    if (color === 'orange') {
      p.mat.color.set(flareCursor % 2 === 0 ? '#ff6a1a' : '#fb923c');
      p.mat.emissive.set('#ea580c');
    } else {
      p.mat.color.set(flareCursor % 2 === 0 ? '#0ea5e9' : '#38bdf8');
      p.mat.emissive.set('#0284c7');
    }
    p.vel.set(
      0.34 + ((flareCursor * 7) % 9 - 4) * 0.055,
      0.86 + (flareCursor % 4) * 0.14,
      -0.08 + ((flareCursor * 3) % 7 - 3) * 0.05
    );
  };

  interface FoamDrop {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    age: number;
    life: number;
    vel: THREE.Vector3;
  }
  const champagnePool: FoamDrop[] = [];
  const foamGeo = new THREE.OctahedronGeometry(0.036, 0);
  for (let i = 0; i < 36; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: i % 3 === 0 ? '#fef08a' : '#fffdf5',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const m = new THREE.Mesh(foamGeo, mat);
    m.visible = false;
    scene.add(m);
    champagnePool.push({
      mesh: m,
      mat,
      age: 99,
      life: 0.85,
      vel: new THREE.Vector3(),
    });
  }
  let foamCursor = 0;

  const emitChampagneSpray = (origin: THREE.Vector3, dir: THREE.Vector3) => {
    const p = champagnePool[foamCursor % champagnePool.length];
    foamCursor++;
    p.age = 0;
    p.life = 0.72 + (foamCursor % 4) * 0.10;
    p.mesh.visible = true;
    p.mesh.position.copy(origin);
    p.mesh.scale.setScalar(0.65);
    const spreadX = (((foamCursor * 13) % 11) - 5) * 0.08;
    const spreadY = (((foamCursor * 7) % 9) - 4) * 0.07;
    const spreadZ = (((foamCursor * 5) % 9) - 4) * 0.08;
    p.vel.copy(dir).normalize().multiplyScalar(2.65 + (foamCursor % 3) * 0.35);
    p.vel.x += spreadX;
    p.vel.y += spreadY + 0.55;
    p.vel.z += spreadZ;
  };

  const clearRoleVFX = () => {
    for (const p of flarePool) {
      p.age = 99;
      p.mesh.visible = false;
    }
    for (const f of champagnePool) {
      f.age = 99;
      f.mesh.visible = false;
    }
  };

  // Stylized falling low-poly rain streaks for "Etape Hujan" atmosphere mode
  const rainGroup = new THREE.Group();
  rainGroup.name = 'RallyRainStreaks';
  rainGroup.visible = false;
  const rainDropCount = 170;
  const rainGeo = new THREE.BoxGeometry(0.012, 0.34, 0.012);
  const rainMat = new THREE.MeshBasicMaterial({
    color: '#dbeafe',
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });
  const rainDrops: Array<{ mesh: THREE.Mesh; speed: number }> = [];
  for (let i = 0; i < rainDropCount; i++) {
    const drop = new THREE.Mesh(rainGeo, rainMat);
    const rx = (((i * 73) % 100) / 100 - 0.5) * 20.0;
    const ry = (((i * 37) % 100) / 100) * 6.2;
    const rz = (((i * 53) % 100) / 100 - 0.5) * 10.0 + 0.8;
    drop.position.set(rx, ry, rz);
    drop.rotation.z = -0.14;
    rainGroup.add(drop);
    rainDrops.push({ mesh: drop, speed: 7.5 + (i % 5) * 1.1 });
  }
  scene.add(rainGroup);

  let carX = -22;
  let spawnTimer = 0;
  let dustCursor = 0;

  const updateStage = (
    dt: number,
    time: number,
    enableCarFlyby: boolean,
    enableCockpitMotion: boolean,
    atmosphere: AtmosphereMode = 'daylight',
    showRainAllowed = false
  ): { carX: number; carSpeed: number } => {
    // Update night-service overhead diorama lights
    const nightIntensity = atmosphere === 'night-service' && rallyWorldGroup.visible ? 2.4 : 0;
    for (const nl of worldNightLights) {
      nl.intensity = THREE.MathUtils.lerp(nl.intensity, nightIntensity, 0.15);
    }

    // Update stylized falling rain streaks in Etape Hujan
    const rainActive = atmosphere === 'rain-stage' && showRainAllowed;
    rainGroup.visible = rainActive;
    if (rainActive && dt > 0) {
      for (const rd of rainDrops) {
        rd.mesh.position.y -= rd.speed * dt;
        rd.mesh.position.x -= rd.speed * 0.14 * dt;
        if (rd.mesh.position.y < 0.05) {
          rd.mesh.position.y = 6.2;
          if (rd.mesh.position.x < -10) rd.mesh.position.x += 20;
        }
      }
    }

    // Update orange & blue smoke flare plumes
    for (const p of flarePool) {
      if (p.age < p.life) {
        p.age += dt;
        const u = p.age / p.life;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.vel.x += dt * 0.25;
        p.mesh.rotation.x += dt * 1.4;
        p.mesh.rotation.y += dt * 1.8;
        p.mesh.scale.setScalar(0.42 + u * 2.15);
        p.mat.opacity = Math.sin((1 - u) * Math.PI * 0.5) * 0.68;
        if (p.age >= p.life) {
          p.mesh.visible = false;
        }
      }
    }

    // Update sparkling champagne spray foam droplets (with ballistic gravity!)
    for (const f of champagnePool) {
      if (f.age < f.life) {
        f.age += dt;
        const u = f.age / f.life;
        f.vel.y -= 5.8 * dt;
        f.mesh.position.addScaledVector(f.vel, dt);
        f.mesh.rotation.x += dt * 5.0;
        f.mesh.rotation.z += dt * 4.0;
        f.mesh.scale.setScalar(0.65 + u * 1.15);
        f.mat.opacity = (1 - u) * 0.92;
        if (f.age >= f.life || f.mesh.position.y < 0.02) {
          f.mesh.visible = false;
          f.age = 99;
        }
      }
    }
    if (flashTimer > 0) {
      flashTimer = Math.max(0, flashTimer - dt);
      const fNorm = flashTimer / 0.14;
      flashLight.intensity = fNorm * 16.0;
      flashBurstMesh.visible = true;
      flashBurstMesh.scale.set(
        1 + (1 - fNorm) * 2.2,
        0.35 + fNorm * 1.4,
        1 + (1 - fNorm) * 2.2
      );
      flashBurstMesh.rotation.z += dt * 18;
      (flashBurstMesh.material as THREE.MeshBasicMaterial).opacity = fNorm;
    } else {
      flashLight.intensity = 0;
      flashBurstMesh.visible = false;
    }

    // Animate Cutaway Cockpit rushing trees, chassis roll & RPM shift-lights!
    if (enableCockpitMotion) {
      const rpmLevel = Math.floor(((Math.sin(time * 3.8) + 1) * 0.5) * 6.99);
      shiftLights.forEach((led, idx) => {
        led.visible = idx <= rpmLevel;
      });

      const chassisVibration = Math.sin(time * 22.0) * 0.004;
      const bodyRoll = Math.sin(time * 1.35) * 0.018;
      cockpitRigShell.position.y = chassisVibration;
      cockpitRigShell.rotation.z = bodyRoll;

      for (const tree of passingTrees) {
        tree.position.z -= dt * 18.0;
        if (tree.position.z < -26) {
          tree.position.z += 54;
        }
      }
    }

    if (!enableCarFlyby) {
      rallyCarGroup.visible = false;
      for (const d of dustPool) d.mesh.visible = false;
      return { carX: -99, carSpeed: 0 };
    }

    rallyCarGroup.visible = true;
    const carSpeed = 11.4;
    carX += carSpeed * dt;
    if (carX > 25) {
      carX = -25;
    }

    const inCornerZone = Math.exp(-(carX * carX) / 48.0);
    const driftSlipAngle = -0.34 * inCornerZone + Math.sin(time * 3.8) * 0.04;
    const carZ = 3.05 - inCornerZone * 0.28 + Math.sin(time * 2.4) * 0.08;
    const suspensionBounce = Math.abs(Math.sin(time * 24.0)) * 0.026;

    rallyCarGroup.position.set(carX, suspensionBounce, carZ);
    rallyCarGroup.rotation.set(
      Math.sin(time * 18.0) * 0.015,
      driftSlipAngle,
      -0.045 * inCornerZone
    );

    for (const fp of frontWheelPivots) {
      fp.rotation.y = -driftSlipAngle * 0.85;
    }
    for (const w of wheels) {
      w.rotation.z -= dt * 28;
    }

    exhaustFlame.visible =
      inCornerZone > 0.35 && Math.sin(time * 37.0) > 0.78;

    spawnTimer += dt;
    if (spawnTimer > 0.038 && Math.abs(carX) < 18) {
      spawnTimer = 0;
      const p = dustPool[dustCursor % dustPool.length];
      dustCursor++;
      p.age = 0;
      p.life = 0.72 + (dustCursor % 4) * 0.14;
      p.mesh.visible = true;
      p.mesh.position.set(
        carX - 0.95,
        0.16,
        carZ + (dustCursor % 2 === 0 ? 0.44 : -0.44) + inCornerZone * 0.22
      );
      p.mesh.scale.setScalar(0.55);
      p.vel.set(
        -2.2,
        0.9 + (dustCursor % 3) * 0.28,
        -0.45 * inCornerZone + ((dustCursor % 5) - 2) * 0.22
      );
    }

    for (const p of dustPool) {
      if (p.age < p.life) {
        p.age += dt;
        const u = p.age / p.life;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.rotation.x += dt * 2.1;
        p.mesh.rotation.y += dt * 1.7;
        p.mesh.scale.setScalar(0.55 + u * 1.85);
        (p.mesh.material as THREE.MeshStandardMaterial).opacity = (1 - u) * 0.68;
        if (p.age >= p.life) {
          p.mesh.visible = false;
        }
      }
    }

    return { carX, carSpeed };
  };

  return {
    studioGroup,
    finlandGroup,
    cockpitGroup,
    rallyWorldGroup,
    rallyCarGroup,
    triggerCameraFlash,
    emitFlareSmoke,
    emitChampagneSpray,
    clearRoleVFX,
    updateStage,
  };
}
