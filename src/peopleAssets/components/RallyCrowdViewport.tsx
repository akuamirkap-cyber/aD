import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SPECTATOR_SPECS } from '../data/spectatorSpecs';
import { buildRiggedSpectator } from '../three/geometryBuilder';
import {
  applyWindRagdollImpulse,
  computeAndCachePoses,
  getCountdownPhase,
  updateCharacterAnimation,
} from '../three/poseEngine';
import {
  applyStyleModeToUniforms,
  getSpectatorBodyMaterial,
} from '../three/ps1Shader';
import { buildEnvironments, RALLY_WORLD_SLOTS } from '../three/rallyStage';
import { createSkeletonVisualizer } from '../three/skeletonOverlay';
import { getCountdownBoardTextures } from '../three/textures';
import {
  AnimationMode,
  AtmosphereMode,
  BoneName,
  EnvironmentMode,
  LineupFilter,
  PoseMap,
  RenderStyleMode,
  RiggedCharacterInstance,
  SpectatorCategory,
} from '../types/character';

export type CameraPreset =
  | 'reference-lineup'
  | 'focus-selected'
  | 'rally-trackside'
  | 'cockpit-onboard'
  | 'cockpit-seats-3q';

const NEW_ROLE_CATS: SpectatorCategory[] = [
  'marshalls',
  'service-park',
  'podium-crew',
  'flare-umbrella-fans',
];

interface RallyCrowdViewportProps {
  styleMode: RenderStyleMode;
  ps1PixelScale: number;
  jitterOverride: number | null;
  envMode: EnvironmentMode;
  atmosphere: AtmosphereMode;
  activeTeamId: 1 | 2 | 3 | 4;
  inspectSeatsOnly?: boolean;
  lineupFilter: LineupFilter;
  animMode: AnimationMode;
  manualRefBlend: number | null;
  ragdollImpulseTrigger: number;
  isPlaying: boolean;
  animSpeed: number;
  showBones: boolean;
  showWireframe: boolean;
  selectedCharId: number;
  selectedBone: BoneName;
  cameraPreset: CameraPreset;
  cameraTrigger: number;
  manualBoneOverrides: Record<number, PoseMap>;
  onSelectCharacter: (id: number) => void;
  onCharactersReady: (chars: RiggedCharacterInstance[]) => void;
}

function isCharVisibleInView(
  char: RiggedCharacterInstance,
  envMode: EnvironmentMode,
  filter: LineupFilter,
  activeTeamId: 1 | 2 | 3 | 4
): boolean {
  const cat = char.spec.category;
  if (envMode === 'cockpit-duo') {
    return cat === 'rally-crew' && char.spec.teamId === activeTeamId;
  }
  if (envMode === 'rally-world') {
    return NEW_ROLE_CATS.includes(cat);
  }
  if (envMode === 'finland-stage' && filter === 'all-50') {
    return cat !== 'rally-crew';
  }
  if (filter === 'all-50') return true;
  if (filter === 'new-roles-15') return NEW_ROLE_CATS.includes(cat);
  return cat === filter;
}

function getTargetSlotForChar(
  char: RiggedCharacterInstance,
  envMode: EnvironmentMode,
  filter: LineupFilter
): { x: number; y: number; z: number; yaw: number } {
  const s = char.spec;

  if (envMode === 'cockpit-duo') {
    return {
      x: s.crewRole === 'driver' ? 0.35 : -0.35,
      y: 0,
      z: 0,
      yaw: 0,
    };
  }

  if (envMode === 'rally-world') {
    const slot = RALLY_WORLD_SLOTS[s.id];
    if (slot) return slot;
    return { x: s.lineupX, y: 0, z: s.lineupZ, yaw: s.lineupYaw };
  }

  if (filter === 'marshalls') {
    const idx = s.id - 36; // 0..2
    return { x: (idx - 1) * 1.05, y: 0, z: 0, yaw: s.lineupYaw };
  }
  if (filter === 'service-park') {
    const idx = s.id - 39; // 0..3
    return {
      x: (idx - 1.5) * 0.98,
      y: 0,
      z: s.isSquatting ? 0.22 : 0,
      yaw: s.lineupYaw,
    };
  }
  if (filter === 'podium-crew') {
    const idx = s.id - 43; // 0..3
    return { x: (idx - 1.5) * 0.94, y: 0, z: 0, yaw: s.lineupYaw };
  }
  if (filter === 'flare-umbrella-fans') {
    const idx = s.id - 47; // 0..3
    return { x: (idx - 1.5) * 0.98, y: 0, z: 0, yaw: s.lineupYaw };
  }
  if (filter === 'new-roles-15') {
    if (s.id <= 42) {
      const idx = s.id - 36; // 0..6
      return { x: (idx - 3) * 0.98, y: 0, z: 0.45, yaw: s.lineupYaw };
    } else {
      const idx = s.id - 43; // 0..7
      return { x: (idx - 3.5) * 0.96, y: 0, z: -0.65, yaw: s.lineupYaw };
    }
  }

  if (envMode === 'finland-stage') {
    if (filter === 'new-archetypes' || filter === 'new-raincoats') {
      const idx = (s.id - 1) % 5;
      return { x: (idx - 2) * 1.15, y: 0, z: 0.18, yaw: 0.28 };
    }
    if (filter === 'casual-wear') {
      const idx = s.id - 29;
      return { x: (idx - 3) * 1.05, y: 0, z: s.isSquatting ? 0.45 : 0.2, yaw: 0.28 };
    }
    if (filter === 'rally-crew') {
      const idx = s.id - 21;
      const pairIdx = Math.floor(idx / 2);
      const inPair = idx % 2;
      return {
        x: (pairIdx - 1.5) * 1.85 + (inPair === 0 ? 0.36 : -0.36),
        y: 0,
        z: 0.1,
        yaw: 0.18,
      };
    }
    return { x: s.stageX, y: 0, z: s.stageZ, yaw: s.lineupYaw * 0.7 };
  }

  // Studio Reference mode
  if (filter === 'rally-crew') {
    const idx = s.id - 21;
    const pairIdx = Math.floor(idx / 2);
    const inPair = idx % 2;
    return {
      x: (pairIdx - 1.5) * 1.68 + (inPair === 0 ? -0.36 : 0.36),
      y: 0,
      z: 0,
      yaw: 0.22,
    };
  }
  if (filter === 'casual-wear') {
    const idx = s.id - 29;
    return { x: (idx - 3) * 0.78, y: 0, z: 0, yaw: s.lineupYaw };
  }
  if (filter === 'new-archetypes') {
    const idx = s.id - 11;
    return { x: (idx - 2) * 0.78, y: 0, z: 0, yaw: s.lineupYaw };
  }
  if (filter === 'new-raincoats') {
    const idx = s.id - 16;
    return { x: (idx - 2) * 0.78, y: 0, z: 0, yaw: s.lineupYaw };
  }
  return { x: s.lineupX, y: 0, z: s.lineupZ, yaw: s.lineupYaw };
}

function getRallyWorldCameraFraming(
  cam: THREE.PerspectiveCamera,
  filter: LineupFilter
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
  const tanHalfHFov = Math.max(0.24, tanHalfFov * cam.aspect);

  if (filter === 'marshalls') {
    const z = Math.max(4.8, 1.95 / tanHalfHFov);
    return {
      target: new THREE.Vector3(-5.20, 1.16, -0.05),
      pos: new THREE.Vector3(-5.20, 1.48, z),
    };
  }
  if (filter === 'service-park') {
    const z = Math.max(5.2, 2.25 / tanHalfHFov);
    return {
      target: new THREE.Vector3(-1.74, 1.02, -0.05),
      pos: new THREE.Vector3(-1.74, 1.44, z),
    };
  }
  if (filter === 'podium-crew') {
    const z = Math.max(5.2, 2.22 / tanHalfHFov);
    return {
      target: new THREE.Vector3(1.85, 1.32, -0.05),
      pos: new THREE.Vector3(1.85, 1.66, z),
    };
  }
  if (filter === 'flare-umbrella-fans') {
    const z = Math.max(5.3, 2.30 / tanHalfHFov);
    return {
      target: new THREE.Vector3(5.35, 1.18, -0.05),
      pos: new THREE.Vector3(5.35, 1.54, z),
    };
  }

  // Overview of all 4 zones (#36-#50)
  const zAll = Math.min(22.5, Math.max(11.8, 7.35 / tanHalfHFov));
  return {
    target: new THREE.Vector3(0.20, 1.18, -0.10),
    pos: new THREE.Vector3(0.10, 2.35, zAll),
  };
}

function applySceneEnvironmentAndAtmosphere(
  scene: THREE.Scene,
  stageCtrl: ReturnType<typeof buildEnvironments>,
  hemiLight: THREE.HemisphereLight,
  dirLight: THREE.DirectionalLight,
  characters: RiggedCharacterInstance[],
  envMode: EnvironmentMode,
  atmosphere: AtmosphereMode
) {
  stageCtrl.studioGroup.visible = envMode === 'studio-reference';
  stageCtrl.finlandGroup.visible = envMode === 'finland-stage';
  stageCtrl.cockpitGroup.visible = envMode === 'cockpit-duo';
  stageCtrl.rallyWorldGroup.visible = envMode === 'rally-world';

  const isOutdoor = envMode === 'rally-world' || envMode === 'finland-stage';

  if (envMode === 'studio-reference') {
    scene.background = new THREE.Color('#dedede');
    scene.fog = null;
    hemiLight.color.set('#ffffff');
    hemiLight.groundColor.set('#bdbdbd');
    hemiLight.intensity = 1.25;
    dirLight.color.set('#fffcf5');
    dirLight.intensity = 1.55;
    dirLight.position.set(3.5, 8.5, 6.5);
  } else if (envMode === 'cockpit-duo') {
    scene.background = new THREE.Color('#c8e0ed');
    scene.fog = new THREE.Fog('#c8e0ed', 14, 38);
    hemiLight.color.set('#eef6ff');
    hemiLight.groundColor.set('#5a6270');
    hemiLight.intensity = 1.35;
    dirLight.color.set('#fff6e0');
    dirLight.intensity = 1.75;
    dirLight.position.set(-2.5, 6.5, 5.5);
  } else if (isOutdoor && atmosphere === 'night-service') {
    scene.background = new THREE.Color('#0f172a');
    scene.fog = new THREE.Fog('#0f172a', 18, 46);
    hemiLight.color.set('#5b7aa8');
    hemiLight.groundColor.set('#1a2230');
    hemiLight.intensity = 0.58;
    dirLight.color.set('#93c5fd');
    dirLight.intensity = 0.72;
    dirLight.position.set(-4.5, 9.0, 6.0);
  } else if (isOutdoor && atmosphere === 'rain-stage') {
    scene.background = new THREE.Color('#7c90a3');
    scene.fog = new THREE.Fog('#7c90a3', 16, 44);
    hemiLight.color.set('#cbd5e1');
    hemiLight.groundColor.set('#4e5d52');
    hemiLight.intensity = 0.98;
    dirLight.color.set('#e2e8f0');
    dirLight.intensity = 1.18;
    dirLight.position.set(-4.0, 9.0, 5.5);
  } else {
    scene.background = new THREE.Color('#cbe2ee');
    scene.fog = new THREE.Fog('#cbe2ee', 22, 54);
    hemiLight.color.set('#dff1ff');
    hemiLight.groundColor.set('#8f7f5e');
    hemiLight.intensity = 1.2;
    dirLight.color.set('#ffeac2');
    dirLight.intensity = 1.82;
    dirLight.position.set(-5.0, 9.5, 7.0);
  }

  // Tune mechanic headlamp volumetric beam opacity & light intensity by atmosphere
  const coneOpacity =
    isOutdoor && atmosphere === 'night-service'
      ? 0.34
      : isOutdoor && atmosphere === 'rain-stage'
      ? 0.20
      : 0.11;
  const lampLightIntensity =
    isOutdoor && atmosphere === 'night-service'
      ? 3.8
      : isOutdoor && atmosphere === 'rain-stage'
      ? 1.1
      : 0.35;

  for (const ch of characters) {
    if (ch.headlampBeamGroup) {
      const cone = ch.headlampBeamGroup.getObjectByName('__HeadlampCone') as
        | THREE.Mesh
        | undefined;
      if (cone && cone.material instanceof THREE.MeshBasicMaterial) {
        cone.material.opacity = coneOpacity;
      }
    }
    if (ch.headlampLight) {
      ch.headlampLight.intensity = lampLightIntensity;
    }
  }
}

export const RallyCrowdViewport: React.FC<RallyCrowdViewportProps> = ({
  styleMode,
  ps1PixelScale,
  jitterOverride,
  envMode,
  atmosphere,
  activeTeamId,
  inspectSeatsOnly = false,
  lineupFilter,
  animMode,
  manualRefBlend,
  ragdollImpulseTrigger,
  isPlaying,
  animSpeed,
  showBones,
  showWireframe,
  selectedCharId,
  selectedBone,
  cameraPreset,
  cameraTrigger,
  manualBoneOverrides,
  onSelectCharacter,
  onCharactersReady,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const liveStateRef = useRef({
    styleMode,
    ps1PixelScale,
    jitterOverride,
    envMode,
    atmosphere,
    activeTeamId,
    inspectSeatsOnly,
    lineupFilter,
    animMode,
    manualRefBlend,
    isPlaying,
    animSpeed,
    showBones,
    showWireframe,
    selectedCharId,
    selectedBone,
    manualBoneOverrides,
  });

  liveStateRef.current = {
    styleMode,
    ps1PixelScale,
    jitterOverride,
    envMode,
    atmosphere,
    activeTeamId,
    inspectSeatsOnly,
    lineupFilter,
    animMode,
    manualRefBlend,
    isPlaying,
    animSpeed,
    showBones,
    showWireframe,
    selectedCharId,
    selectedBone,
    manualBoneOverrides,
  };

  const sceneApiRef = useRef<{
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    characters: RiggedCharacterInstance[];
    desiredCamPos: THREE.Vector3 | null;
    desiredTarget: THREE.Vector3 | null;
    selectionRing: THREE.Mesh;
    hemiLight: THREE.HemisphereLight;
    dirLight: THREE.DirectionalLight;
    scene: THREE.Scene;
    stageCtrl: ReturnType<typeof buildEnvironments>;
  } | null>(null);

  const computeLineupCameraPos = (
    cam: THREE.PerspectiveCamera,
    filter: LineupFilter,
    env: EnvironmentMode
  ) => {
    if (env === 'cockpit-duo') {
      return new THREE.Vector3(-0.48, 1.14, 2.08);
    }
    if (env === 'rally-world') {
      return getRallyWorldCameraFraming(cam, filter).pos;
    }

    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
    const tanHalfHFov = Math.max(0.22, tanHalfFov * cam.aspect);

    let halfWidthNeeded = 3.72;
    if (filter === 'marshalls') {
      halfWidthNeeded = 1.95;
    } else if (
      filter === 'service-park' ||
      filter === 'podium-crew' ||
      filter === 'flare-umbrella-fans'
    ) {
      halfWidthNeeded = 2.35;
    } else if (filter === 'new-roles-15') {
      halfWidthNeeded = 4.25;
    } else if (filter === 'casual-wear') {
      halfWidthNeeded = 2.95;
    } else if (filter === 'new-archetypes' || filter === 'new-raincoats') {
      halfWidthNeeded = 2.35;
    } else if (filter === 'rally-crew') {
      halfWidthNeeded = 3.45;
    } else if (env === 'finland-stage') {
      halfWidthNeeded = 7.9;
    } else if (filter === 'all-50') {
      halfWidthNeeded = 4.85;
    }

    const zDist = Math.max(4.8, halfWidthNeeded / tanHalfHFov);
    const yHeight =
      filter === 'all-50'
        ? 2.85
        : filter === 'new-roles-15'
        ? 1.85
        : filter === 'rally-crew'
        ? 1.38
        : 1.44;
    return new THREE.Vector3(-0.72 * (zDist / 7.65), yHeight, zDist);
  };

  useEffect(() => {
    applyStyleModeToUniforms(styleMode, jitterOverride ?? undefined);
    const bodyMat = getSpectatorBodyMaterial();
    bodyMat.wireframe = showWireframe;
  }, [styleMode, jitterOverride, showWireframe]);

  useEffect(() => {
    if (ragdollImpulseTrigger === 0) return;
    const api = sceneApiRef.current;
    if (!api) return;
    applyWindRagdollImpulse(api.characters, 1.35);
  }, [ragdollImpulseTrigger]);

  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;
    api.stageCtrl.clearRoleVFX();
    applySceneEnvironmentAndAtmosphere(
      api.scene,
      api.stageCtrl,
      api.hemiLight,
      api.dirLight,
      api.characters,
      envMode,
      atmosphere
    );
  }, [envMode, atmosphere]);

  useEffect(() => {
    const api = sceneApiRef.current;
    const el = containerRef.current;
    if (!api || !el) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    api.renderer.setPixelRatio(dpr * ps1PixelScale);
    api.renderer.setSize(el.clientWidth, el.clientHeight, false);
  }, [ps1PixelScale]);

  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;

    if (cameraPreset === 'cockpit-seats-3q') {
      api.desiredTarget = new THREE.Vector3(0.02, 0.62, -0.04);
      api.desiredCamPos = new THREE.Vector3(-1.12, 0.92, 1.42);
      return;
    }

    if (cameraPreset === 'cockpit-onboard' || envMode === 'cockpit-duo') {
      if (cameraPreset === 'focus-selected') {
        const char = api.characters.find((c) => c.spec.id === selectedCharId);
        if (char) {
          const slot = getTargetSlotForChar(char, envMode, lineupFilter);
          api.desiredTarget = new THREE.Vector3(slot.x, 0.9, slot.z + 0.06);
          api.desiredCamPos = new THREE.Vector3(
            slot.x + (char.spec.crewRole === 'driver' ? 0.28 : -0.28),
            1.04,
            slot.z + 1.48
          );
          return;
        }
      }
      api.desiredTarget = new THREE.Vector3(0.02, 0.86, 0.08);
      api.desiredCamPos = new THREE.Vector3(-0.42, 1.08, 1.94);
      return;
    }

    if (cameraPreset === 'focus-selected') {
      const char = api.characters.find((c) => c.spec.id === selectedCharId);
      if (char) {
        const slot = getTargetSlotForChar(char, envMode, lineupFilter);
        const focusH =
          slot.y +
          (char.spec.isSquatting
            ? 0.64
            : char.spec.isSeated
            ? 0.76
            : char.spec.id === 44 || char.spec.id === 50
            ? 1.12 * char.spec.heightScale
            : 0.98 * char.spec.heightScale);
        api.desiredTarget = new THREE.Vector3(slot.x, focusH, slot.z);
        api.desiredCamPos = new THREE.Vector3(
          slot.x + 0.36,
          focusH + 0.28,
          slot.z + (char.spec.id === 40 || char.spec.id === 50 ? 2.85 : 2.55)
        );
      }
      return;
    }

    if (envMode === 'rally-world') {
      const framing = getRallyWorldCameraFraming(api.camera, lineupFilter);
      api.desiredTarget = framing.target;
      api.desiredCamPos = framing.pos;
      return;
    }

    if (cameraPreset === 'reference-lineup') {
      const zCenter =
        envMode === 'studio-reference' && lineupFilter === 'all-50'
          ? -2.15
          : lineupFilter === 'new-roles-15'
          ? -0.10
          : 0;
      const yCenter = lineupFilter === 'rally-crew' ? 0.78 : 0.98;
      api.desiredTarget = new THREE.Vector3(0.05, yCenter, zCenter);
      api.desiredCamPos = computeLineupCameraPos(
        api.camera,
        lineupFilter,
        envMode
      );
    } else if (cameraPreset === 'rally-trackside') {
      api.desiredTarget = new THREE.Vector3(0.1, 1.05, 0.8);
      api.desiredCamPos = new THREE.Vector3(-7.4, 2.05, 8.8);
    }
  }, [
    cameraPreset,
    selectedCharId,
    cameraTrigger,
    lineupFilter,
    envMode,
    activeTeamId,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#cbe2ee');

    const camera = new THREE.PerspectiveCamera(
      30,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      140
    );

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL unavailable');
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * ps1PixelScale);
    renderer.setSize(container.clientWidth, container.clientHeight, false);
    renderer.domElement.className = 'w-full h-full block outline-none';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.85;
    controls.maxDistance = 36;
    controls.maxPolarAngle = Math.PI * 0.495;

    if (envMode === 'rally-world') {
      const initFrame = getRallyWorldCameraFraming(camera, lineupFilter);
      camera.position.copy(initFrame.pos);
      controls.target.copy(initFrame.target);
    } else {
      camera.position.copy(computeLineupCameraPos(camera, lineupFilter, envMode));
      controls.target.set(0.05, 0.96, -0.75);
    }
    controls.update();

    const cancelCamGlide = () => {
      if (sceneApiRef.current) {
        sceneApiRef.current.desiredCamPos = null;
        sceneApiRef.current.desiredTarget = null;
      }
    };
    controls.addEventListener('start', cancelCamGlide);

    const hemiLight = new THREE.HemisphereLight('#dff1ff', '#8f7f5e', 1.2);
    hemiLight.position.set(0, 12, 0);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight('#ffeac2', 1.82);
    dirLight.position.set(-5.0, 9.5, 7.0);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.camera.left = -10.5;
    dirLight.shadow.camera.right = 10.5;
    dirLight.shadow.camera.top = 7.5;
    dirLight.shadow.camera.bottom = -7.5;
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 38;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight('#dbeafe', 0.45);
    rimLight.position.set(-4, 4, -5);
    scene.add(rimLight);

    const stageCtrl = buildEnvironments(scene);

    // Build all 50 Rigged Characters (35 Original + 15 New Rally World Roles)!
    const characters: RiggedCharacterInstance[] = SPECTATOR_SPECS.map((spec) => {
      const char = buildRiggedSpectator(spec);
      computeAndCachePoses(char);
      const slot = getTargetSlotForChar(char, envMode, lineupFilter);
      char.rootGroup.position.set(slot.x, slot.y, slot.z);
      char.rootGroup.rotation.set(0, slot.yaw, 0);
      scene.add(char.rootGroup);
      return char;
    });

    // Immediately apply initial environment visibility & lighting on first mount!
    applySceneEnvironmentAndAtmosphere(
      scene,
      stageCtrl,
      hemiLight,
      dirLight,
      characters,
      envMode,
      atmosphere
    );

    const ringGeo = new THREE.RingGeometry(0.26, 0.31, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const selectionRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    scene.add(selectionRing);

    const skelVis = createSkeletonVisualizer(scene, characters);

    sceneApiRef.current = {
      renderer,
      camera,
      controls,
      characters,
      desiredCamPos: null,
      desiredTarget: null,
      selectionRing,
      hemiLight,
      dirLight,
      scene,
      stageCtrl,
    };

    onCharactersReady(characters);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y
      );
      if (dist > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const pickables = characters
        .filter((c) => c.rootGroup.visible)
        .map((c) => c.skinnedMesh);
      const hits = raycaster.intersectObjects(pickables, false);
      if (hits.length > 0) {
        const hitMesh = hits[0].object;
        const found = characters.find((c) => c.skinnedMesh === hitMesh);
        if (found) {
          onSelectCharacter(found.spec.id);
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr * liveStateRef.current.ps1PixelScale);
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    const countdownTextures = getCountdownBoardTextures();
    let lastCountdownStep = -1;
    let flareTimer = 0;
    let champagneTimer = 0;

    let rafId = 0;
    let lastTime = performance.now();
    let animClock = 0;
    const tmpSlotVec = new THREE.Vector3();
    const tmpVfxPos = new THREE.Vector3();
    const tmpVfxDir = new THREE.Vector3();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const rawDt = Math.min(0.04, (now - lastTime) / 1000);
      lastTime = now;

      const st = liveStateRef.current;
      const dt = st.isPlaying ? rawDt * st.animSpeed : 0;
      animClock += dt;

      const carActive =
        st.envMode === 'finland-stage' ||
        (st.animMode === 'rally-drama' &&
          st.envMode !== 'cockpit-duo' &&
          st.envMode !== 'rally-world');
      const cockpitActive = st.envMode === 'cockpit-duo';
      const rainAllowed =
        st.envMode === 'rally-world' || st.envMode === 'finland-stage';

      const { carX, carSpeed } = stageCtrl.updateStage(
        dt,
        animClock,
        carActive,
        cockpitActive,
        st.atmosphere,
        rainAllowed
      );

      // Update live 5-4-3-2-1-GO! Start Countdown board step
      const { stepIndex } = getCountdownPhase(animClock);
      const shouldSwapCountdown = stepIndex !== lastCountdownStep;
      if (shouldSwapCountdown) {
        lastCountdownStep = stepIndex;
      }

      const vfxActive =
        st.animMode !== 't-pose' && st.animMode !== 'reference-static';
      flareTimer += dt;
      champagneTimer += dt;
      const doEmitFlare = vfxActive && flareTimer >= 0.085;
      const doEmitChampagne =
        vfxActive && st.animMode !== 'natural-idle' && champagneTimer >= 0.052;
      if (doEmitFlare) flareTimer = 0;
      if (doEmitChampagne) champagneTimer = 0;

      for (const char of characters) {
        const vis = isCharVisibleInView(
          char,
          st.envMode,
          st.lineupFilter,
          st.activeTeamId
        );
        char.rootGroup.visible = vis;
        if (!vis) continue;

        const slot = getTargetSlotForChar(char, st.envMode, st.lineupFilter);
        tmpSlotVec.set(slot.x, slot.y, slot.z);
        char.rootGroup.position.lerp(tmpSlotVec, 0.18);
        char.rootGroup.rotation.y = THREE.MathUtils.lerp(
          char.rootGroup.rotation.y,
          slot.yaw,
          0.18
        );

        const hideCrewBody =
          st.inspectSeatsOnly && char.spec.category === 'rally-crew';
        char.armatureGroup.visible = !hideCrewBody;
        if (char.chairGroup?.userData.emptySeatHarness) {
          (
            char.chairGroup.userData.emptySeatHarness as THREE.Object3D
          ).visible = hideCrewBody;
        }

        if (shouldSwapCountdown && char.countdownScreenMat) {
          char.countdownScreenMat.map = countdownTextures[stepIndex];
          char.countdownScreenMat.needsUpdate = true;
        }

        const charOverrides = st.manualBoneOverrides[char.spec.id];
        updateCharacterAnimation(
          char,
          st.animMode,
          animClock,
          dt,
          {
            carX,
            carSpeed,
            carActive,
            manualRefBlend: st.manualRefBlend,
            onCameraFlash: stageCtrl.triggerCameraFlash,
          },
          charOverrides
        );
        char.rootGroup.updateMatrixWorld(true);

        if (doEmitFlare && char.flareAnchor && char.flareColor) {
          char.flareAnchor.getWorldPosition(tmpVfxPos);
          stageCtrl.emitFlareSmoke(tmpVfxPos, char.flareColor);
        }

        if (
          doEmitChampagne &&
          char.champagneAnchor &&
          char.champagneDirAnchor
        ) {
          char.champagneAnchor.getWorldPosition(tmpVfxPos);
          char.champagneDirAnchor.getWorldPosition(tmpVfxDir);
          tmpVfxDir.sub(tmpVfxPos);
          stageCtrl.emitChampagneSpray(tmpVfxPos, tmpVfxDir);
        }
      }

      const activeChar = characters.find((c) => c.spec.id === st.selectedCharId);
      if (activeChar && activeChar.rootGroup.visible) {
        selectionRing.position.set(
          activeChar.rootGroup.position.x,
          activeChar.rootGroup.position.y + 0.006,
          activeChar.rootGroup.position.z + activeChar.armatureGroup.position.z
        );
        selectionRing.visible = st.envMode !== 'cockpit-duo';
      } else {
        selectionRing.visible = false;
      }

      skelVis.update(st.showBones, st.selectedCharId, st.selectedBone);

      const api = sceneApiRef.current;
      if (api?.desiredCamPos && api?.desiredTarget) {
        camera.position.lerp(api.desiredCamPos, 0.09);
        controls.target.lerp(api.desiredTarget, 0.09);
        if (
          camera.position.distanceTo(api.desiredCamPos) < 0.015 &&
          controls.target.distanceTo(api.desiredTarget) < 0.015
        ) {
          api.desiredCamPos = null;
          api.desiredTarget = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', cancelCamGlide);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      skelVis.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`w-full h-full relative cursor-grab active:cursor-grabbing ${
        ps1PixelScale < 0.99 ? 'ps1-pixelated' : ''
      }`}
    >
      {webglError && (
        <div className="absolute inset-0 grid place-items-center bg-zinc-950 p-6 text-center text-xs text-zinc-300">
          <div>
            <p className="font-semibold text-amber-300">WebGL tidak tersedia</p>
            <p className="mt-1 text-zinc-400">{webglError}</p>
          </div>
        </div>
      )}
    </div>
  );
};
