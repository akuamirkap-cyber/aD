import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { CarBodyLook, CarBodyResult, CarWheelMesh } from "./carTypes";
import { createExteriorPeopleCrewOverlay } from "./peopleRallyBridge";

export type CustomGlbCarId =
  | "customglb"
  | "porsche924"
  | "evo9"
  | "imprezawrc"
  | "impreza99"
  | "evo9dirt2"
  | "porsche996";

export interface CustomGlbCarSpec {
  id: CustomGlbCarId;
  url: string;
  wheelPrefix: string;
  verts: number;
  tris: number;
  sizeMb: string;
  defaultHubColor: number;
  helmetPos: [number, number, number];
  steerPos: [number, number, number];
  wheelOffsetX?: number;
}

export const CUSTOM_GLB_SPECS: Record<CustomGlbCarId, CustomGlbCarSpec> = {
  customglb: {
    id: "customglb",
    url: "/assets/custom-default-car.glb",
    wheelPrefix: "__none__",
    verts: 258000,
    tris: 358934,
    sizeMb: "17.39 MB",
    defaultHubColor: 0xe6e9ef,
    helmetPos: [0.33, 1.05, -0.24],
    steerPos: [0.33, 0.90, 0.22],
    wheelOffsetX: 0.055,
  },
  porsche924: {
    id: "porsche924",
    url: "/assets/porsche-924-gtr-lite.glb",
    wheelPrefix: "porsche_wheel_canon",
    verts: 54121,
    tris: 36692,
    sizeMb: "0.41 MB",
    defaultHubColor: 0xc9a042,
    helmetPos: [0.33, 0.96, -0.34],
    steerPos: [0.33, 0.83, 0.18],
  },
  evo9: {
    id: "evo9",
    url: "/assets/evo-ix-lite.glb",
    wheelPrefix: "evo9_wheel_canon",
    verts: 60606,
    tris: 32353,
    sizeMb: "0.98 MB",
    defaultHubColor: 0xd4d8de,
    helmetPos: [0.34, 1.08, -0.30],
    steerPos: [0.34, 0.92, 0.22],
  },
  imprezawrc: {
    id: "imprezawrc",
    url: "/assets/impreza-wrc-lite.glb",
    wheelPrefix: "imprezawrc_wheel_canon",
    verts: 8828,
    tris: 8052,
    sizeMb: "0.32 MB",
    defaultHubColor: 0xd4a638,
    helmetPos: [0.33, 1.10, -0.28],
    steerPos: [0.33, 0.95, 0.24],
    wheelOffsetX: 0.015,
  },
  impreza99: {
    id: "impreza99",
    url: "/assets/impreza-99-lite.glb",
    wheelPrefix: "impreza99_wheel_canon",
    verts: 2047,
    tris: 2041,
    sizeMb: "0.05 MB",
    defaultHubColor: 0xd4a638,
    helmetPos: [0.33, 1.06, -0.28],
    steerPos: [0.33, 0.92, 0.22],
    wheelOffsetX: -0.075,
  },
  evo9dirt2: {
    id: "evo9dirt2",
    url: "/assets/evo-ix-dirt2-lite.glb",
    wheelPrefix: "evo9dirt2_wheel_canon",
    verts: 12502,
    tris: 8627,
    sizeMb: "0.31 MB",
    defaultHubColor: 0xe6e9ef,
    helmetPos: [0.34, 1.08, -0.30],
    steerPos: [0.34, 0.92, 0.22],
    wheelOffsetX: 0.025,
  },
  porsche996: {
    id: "porsche996",
    url: "/assets/porsche-996-lite.glb",
    wheelPrefix: "porsche996_wheel_canon",
    verts: 11512,
    tris: 8263,
    sizeMb: "0.28 MB",
    defaultHubColor: 0xd8b044,
    helmetPos: [0.32, 0.96, -0.30],
    steerPos: [0.32, 0.82, 0.20],
    wheelOffsetX: 0.075,
  },
};

export const ALL_CUSTOM_GLB_IDS: CustomGlbCarId[] = [
  "customglb",
  "porsche924",
  "evo9",
  "imprezawrc",
  "impreza99",
  "evo9dirt2",
  "porsche996",
];

export function isCustomGlbCarId(design: string): design is CustomGlbCarId {
  return (
    design === "customglb" ||
    design === "porsche924" ||
    design === "evo9" ||
    design === "imprezawrc" ||
    design === "impreza99" ||
    design === "evo9dirt2" ||
    design === "porsche996"
  );
}

export function getCustomGlbWheelOffsetX(design: string): number {
  if (!isCustomGlbCarId(design)) return 0;
  return CUSTOM_GLB_SPECS[design].wheelOffsetX ?? 0;
}

export type CustomGlbBodyResult = CarBodyResult;

interface CachedCustomTemplate {
  bodyGroup: THREE.Group;
  wheelGroup: THREE.Group;
}

const templateCache = new Map<CustomGlbCarId, CachedCustomTemplate>();
const loadPromises = new Map<CustomGlbCarId, Promise<CachedCustomTemplate | null>>();
const loadedListeners = new Map<CustomGlbCarId, Set<() => void>>();

function bakeGeometryWorld(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geo = mesh.geometry.clone();
  const posAttr = geo.getAttribute("position");
  const normAttr = geo.getAttribute("normal");
  const uvAttr = geo.getAttribute("uv");
  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);

  // Quantized GLBs store attributes in normalized Int16/Int8 InterleavedBufferAttributes (range [-1, 1]).
  // Always unpack into fresh Float32Array BufferAttributes instead of mutating in place.
  if (posAttr) {
    const posOut = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      posOut[i * 3] = tmpPos.x;
      posOut[i * 3 + 1] = tmpPos.y;
      posOut[i * 3 + 2] = tmpPos.z;
    }
    geo.setAttribute("position", new THREE.BufferAttribute(posOut, 3));
  }

  if (normAttr) {
    const normOut = new Float32Array(normAttr.count * 3);
    for (let i = 0; i < normAttr.count; i++) {
      tmpNorm.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      normOut[i * 3] = tmpNorm.x;
      normOut[i * 3 + 1] = tmpNorm.y;
      normOut[i * 3 + 2] = tmpNorm.z;
    }
    geo.setAttribute("normal", new THREE.BufferAttribute(normOut, 3));
  }

  if (uvAttr) {
    const uvOut = new Float32Array(uvAttr.count * 2);
    for (let i = 0; i < uvAttr.count; i++) {
      uvOut[i * 2] = uvAttr.getX(i);
      uvOut[i * 2 + 1] = uvAttr.getY(i);
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uvOut, 2));
  }

  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function markSharedTextures(root: THREE.Object3D) {
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.anisotropy = 8;
        std.map.userData.sharedCached = true;
      }
      if (std.emissiveMap) std.emissiveMap.userData.sharedCached = true;
      if (std.normalMap) std.normalMap.userData.sharedCached = true;
      if (std.roughnessMap) std.roughnessMap.userData.sharedCached = true;
      mat.userData.sharedCached = true;
    }
  });
}

export function preloadCustomGlb(id: CustomGlbCarId): Promise<CachedCustomTemplate | null> {
  const cached = templateCache.get(id);
  if (cached) return Promise.resolve(cached);
  const existing = loadPromises.get(id);
  if (existing) return existing;

  const spec = CUSTOM_GLB_SPECS[id];
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const promise = loader
    .loadAsync(spec.url)
    .then((gltf) => {
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      markSharedTextures(scene);

      const bodyGroup = new THREE.Group();
      const wheelGroup = new THREE.Group();

      scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh) return;
        const bakedGeo = bakeGeometryWorld(m);
        const clone = new THREE.Mesh(bakedGeo, m.material);
        clone.name = m.name || m.parent?.name || "";
        const parentName = m.parent?.name || "";
        if (clone.name.includes(spec.wheelPrefix) || parentName.includes(spec.wheelPrefix)) {
          wheelGroup.add(clone);
        } else {
          bodyGroup.add(clone);
        }
      });

      const entry: CachedCustomTemplate = { bodyGroup, wheelGroup };
      templateCache.set(id, entry);
      const subs = loadedListeners.get(id);
      if (subs) {
        for (const cb of [...subs]) cb();
      }
      return entry;
    })
    .catch((err) => {
      console.error(`Failed to load ${spec.url}:`, err);
      loadPromises.delete(id);
      return null;
    });

  loadPromises.set(id, promise);
  return promise;
}

export function preloadAllCustomGlbs(): Promise<unknown> {
  return Promise.all(ALL_CUSTOM_GLB_IDS.map((id) => preloadCustomGlb(id)));
}

export function isCustomGlbLoaded(id: CustomGlbCarId): boolean {
  return templateCache.has(id);
}

export function onCustomGlbLoaded(id: CustomGlbCarId, cb: () => void): () => void {
  if (templateCache.has(id)) {
    cb();
    return () => {};
  }
  let set = loadedListeners.get(id);
  if (!set) {
    set = new Set();
    loadedListeners.set(id, set);
  }
  set.add(cb);
  void preloadCustomGlb(id);
  return () => {
    set?.delete(cb);
  };
}

function getSourceTexture(mat: THREE.Material | THREE.Material[] | undefined): THREE.Texture | null {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) return null;
  const std = m as THREE.MeshStandardMaterial;
  return std.map ?? null;
}

function getSourceColor(mat: THREE.Material | THREE.Material[] | undefined): THREE.Color {
  const m = Array.isArray(mat) ? mat[0] : mat;
  const std = m as THREE.MeshStandardMaterial | undefined;
  return std?.color ? std.color.clone() : new THREE.Color(0xffffff);
}

function getMaterialName(obj: THREE.Object3D, mat: THREE.Material | THREE.Material[] | undefined): string {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (m?.name) return m.name.toLowerCase();
  return obj.name.toLowerCase();
}

function buildDriversHelmetOverlay(
  spec: CustomGlbCarSpec,
  root: THREE.Group,
  disposables: { dispose(): void }[]
): {
  interiorGroup: THREE.Group;
  wheelWheel: THREE.Group;
  helmet: THREE.Group | null;
  shiftLeds: THREE.MeshStandardMaterial[];
} {
  const interiorGroup = new THREE.Group();
  root.add(interiorGroup);

  void disposables;
  const seatScale = spec.helmetPos[1] < 1.0 ? 0.76 : spec.helmetPos[1] < 1.05 ? 0.80 : 0.83;
  const crew = createExteriorPeopleCrewOverlay({
    parent: interiorGroup,
    driverHelmetPos: spec.helmetPos,
    driverSpecId: 23,
    coDriverSpecId: 24,
    seatScale,
    includeSeats: false,
    includeBodies: true,
  });
  const helmet: THREE.Group | null = crew.helmet;

  const wheelWheel = new THREE.Group();
  wheelWheel.position.set(spec.steerPos[0], spec.steerPos[1], spec.steerPos[2]);
  const swDummy = new THREE.Group();
  wheelWheel.add(swDummy);
  interiorGroup.add(wheelWheel);

  return {
    interiorGroup,
    wheelWheel,
    helmet,
    shiftLeds: [],
  };
}

export function buildCustomGlbBody(
  id: CustomGlbCarId,
  root: THREE.Group,
  look: CarBodyLook,
  disposables: { dispose(): void }[],
  wheelPos: { a: number; b: number } = { a: 1.26, b: 1.29 }
): CustomGlbBodyResult | null {
  const spec = CUSTOM_GLB_SPECS[id];
  const tpl = templateCache.get(id);
  if (!tpl) {
    void preloadCustomGlb(id);
    return null;
  }

  // Preserve original authentic skin on livery id 1, tint on custom liveries
  const useCustomTint = !!look.livery?.id && look.livery.id !== 1 && look.color !== undefined;
  const paintTint = useCustomTint
    ? new THREE.Color(0xffffff).lerp(new THREE.Color(look.color), 0.72)
    : new THREE.Color(0xffffff);

  let srcGlassTex: THREE.Texture | null = null;
  if (id === "customglb") {
    for (const ch of tpl.bodyGroup.children) {
      const m = ch as THREE.Mesh;
      if (!m.isMesh) continue;
      if (getMaterialName(m, m.material).includes("window_glass")) {
        srcGlassTex = getSourceTexture(m.material);
        if (srcGlassTex) break;
      }
    }
  }

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: paintTint,
    metalness: look.metalness ?? 0.16,
    roughness: 0.24,
    clearcoat: 0.92,
    clearcoatRoughness: 0.055,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x141e2c,
    metalness: 0.05,
    roughness: 0.03,
    ior: 1.52,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    transparent: true,
    opacity: look.withInterior ? 0.48 : 0.65,
    depthWrite: false,
    envMapIntensity: 2.0,
    side: THREE.DoubleSide,
    specularIntensity: 1.0,
    specularColor: new THREE.Color(0xeef6ff),
  });

  const uCockpitGlass = { value: 0 };
  glassMat.userData.uCockpit = uCockpitGlass;
  glassMat.customProgramCacheKey = () => "custom-glb-physical-glass-v6";
  glassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCockpit = uCockpitGlass;
    shader.fragmentShader =
      "uniform float uCockpit;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `vec3 glbViewDir = normalize(vViewPosition);
        vec3 glbSurfN = normalize(vNormal);
        vec3 glbFaceN = gl_FrontFacing ? glbSurfN : -glbSurfN;
        float glbNdotV = abs(dot(glbSurfN, glbViewDir));
        float glbFresnel = pow(clamp(1.0 - glbNdotV, 0.0, 1.0), 1.6);
        vec3 glbRefl = reflect(-glbViewDir, glbFaceN);
        float glbReflBand = clamp(glbRefl.y * 0.55 + 0.50, 0.0, 1.0);
        float glbGlint = pow(clamp(glbRefl.y * 0.52 + 0.54, 0.0, 1.0), 3.0) * 0.35;
        vec3 glbSkyRefl = mix(vec3(0.60, 0.76, 0.90), vec3(0.96, 0.98, 1.00), glbReflBand) + vec3(glbGlint);
        if (uCockpit > 0.5) {
          // Cockpit driver's eye: 100% crystal clear transmission, zero dark tint, zero jagged Fresnel rim artifacts
          diffuseColor.a = 0.0;
          outgoingLight = vec3(0.0);
        } else {
          diffuseColor.a = mix(diffuseColor.a, min(0.90, diffuseColor.a + 0.28), glbFresnel);
        }
        #include <opaque_fragment>`
      );
  };

  let tailTex: THREE.Texture | null = null;
  let tailEmissiveTex: THREE.Texture | null = null;
  for (const ch of tpl.bodyGroup.children) {
    const m = ch as THREE.Mesh;
    if (!m.isMesh) continue;
    const nm = getMaterialName(m, m.material);
    const bb = m.geometry.boundingBox;
    const zCenter = bb ? (bb.min.z + bb.max.z) * 0.5 : -1;
    if (zCenter < -0.35 && (nm.includes("tail_lights") || nm.includes("headlight"))) {
      const std = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial | undefined;
      tailTex = getSourceTexture(m.material);
      tailEmissiveTex = std?.emissiveMap ?? tailTex;
      if (tailTex || tailEmissiveTex) break;
    }
  }

  const tailMat = new THREE.MeshStandardMaterial({
    color: tailTex ? 0xffffff : 0x520608,
    map: tailTex ?? undefined,
    emissive: 0xff1e10,
    emissiveMap: tailEmissiveTex ?? tailTex ?? undefined,
    emissiveIntensity: 0.92,
    roughness: 0.20,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });

  const matteBlack = new THREE.MeshStandardMaterial({
    color: 0x101216,
    roughness: 0.88,
    metalness: 0.05,
  });

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.92, metalness: 0.0 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: look.livery?.hubColor ?? spec.defaultHubColor,
    metalness: 0.42,
    roughness: 0.30,
    side: THREE.DoubleSide,
  });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x4a4d52, metalness: 0.9, roughness: 0.5 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd8252b, metalness: 0.2, roughness: 0.35 });
  const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x5c626b, roughness: 0.42, metalness: 0.82 });

  disposables.push(paintMat, glassMat, tailMat, matteBlack, tireMat, rimMat, discMat, caliperMat, knuckleMat);

  const bodyParts: THREE.Mesh[] = [];
  const skipMeshes: THREE.Object3D[] = [];
  const cockpitHidden: THREE.Object3D[] = [];
  const partMatCache = new Map<string, THREE.Material>();

  for (const srcChild of tpl.bodyGroup.children) {
    const srcMesh = srcChild as THREE.Mesh;
    if (!srcMesh.isMesh) continue;

    const geo = srcMesh.geometry.clone();
    disposables.push(geo);

    const matName = getMaterialName(srcMesh, srcMesh.material);
    const srcTex = getSourceTexture(srcMesh.material);
    const srcColor = getSourceColor(srcMesh.material);
    const srcMatStd = (Array.isArray(srcMesh.material) ? srcMesh.material[0] : srcMesh.material) as THREE.MeshStandardMaterial | undefined;
    const bb = geo.boundingBox;
    const zCenter = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;
    const isLampMat = matName.includes("tail_lights") || matName.includes("headlight");
    const isRearTailLamp = isLampMat && zCenter < -0.35;
    const isFrontLamp = (isLampMat && zCenter >= -0.35) || matName.includes("bulb") || matName.includes("fog") || matName.includes("gauge");
    const alphaTest = srcMatStd?.alphaTest ? srcMatStd.alphaTest : srcMatStd?.transparent ? 0.15 : 0;

    let targetMat: THREE.Material;
    let isTransparentOverlay = false;

    if (matName === "car_body_paint") {
      if (srcTex && !paintMat.map) {
        paintMat.map = srcTex;
      }
      if (srcMatStd?.normalMap && !paintMat.normalMap) {
        paintMat.normalMap = srcMatStd.normalMap;
      }
      if (srcMatStd?.roughnessMap && !paintMat.roughnessMap) {
        paintMat.roughnessMap = srcMatStd.roughnessMap;
        paintMat.roughness = 0.92;
      }
      if (srcMatStd?.metalnessMap && !paintMat.metalnessMap) {
        paintMat.metalnessMap = srcMatStd.metalnessMap;
        paintMat.metalness = 0.85;
      }
      if (id === "customglb") {
        paintMat.clearcoat = 0.35;
      }
      paintMat.needsUpdate = true;
      targetMat = paintMat;
    } else if (matName.includes("car_body_paint")) {
      // Secondary paint layer (e.g. Porsche fenders, Evo IX metallic base shell, Porsche 996 masked decals)
      const key = `paint2:${matName}:${srcTex?.uuid ?? srcColor.getHexString()}:${alphaTest}:${srcMatStd?.transparent ? 1 : 0}`;
      const hit = partMatCache.get(key);
      if (hit) {
        targetMat = hit;
      } else {
        targetMat = new THREE.MeshPhysicalMaterial({
          color: useCustomTint ? paintTint : srcTex ? 0xffffff : srcColor,
          map: srcTex ?? undefined,
          metalness: look.metalness ?? (matName.includes("metal") ? 0.34 : 0.16),
          roughness: 0.24,
          clearcoat: 0.92,
          clearcoatRoughness: 0.055,
          envMapIntensity: 1.15,
          transparent: !!srcMatStd?.transparent,
          alphaTest,
          side: THREE.DoubleSide,
        });
        partMatCache.set(key, targetMat);
        disposables.push(targetMat);
      }
    } else if (matName.includes("window_glass")) {
      targetMat = glassMat;
      isTransparentOverlay = true;
    } else if (isRearTailLamp) {
      targetMat = tailMat;
    } else {
      const isGlassLike = matName.includes("lights_glass") || matName.includes("bulb_glass");
      const isBadgeGlass = matName.includes("badge_glass");
      const key = `${matName}:${srcTex?.uuid ?? srcColor.getHexString()}:${isGlassLike ? "gl" : isBadgeGlass ? "bg" : isFrontLamp ? "fl" : "op"}:${alphaTest}:${srcMatStd?.transparent ? 1 : 0}:${srcMatStd?.emissiveMap?.uuid ?? ""}`;
      const hit = partMatCache.get(key);
      if (hit) {
        targetMat = hit;
        isTransparentOverlay = isGlassLike || isBadgeGlass;
      } else {
        if (isGlassLike) {
          targetMat = new THREE.MeshPhysicalMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            emissive: srcMatStd?.emissiveMap ? 0xffe4b8 : 0x000000,
            emissiveMap: srcMatStd?.emissiveMap ?? undefined,
            emissiveIntensity: srcMatStd?.emissiveMap ? 0.35 : 0,
            transparent: true,
            opacity: 0.56,
            roughness: 0.07,
            metalness: 0.05,
            clearcoat: 1.0,
            clearcoatRoughness: 0.03,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          isTransparentOverlay = true;
        } else if (isBadgeGlass) {
          targetMat = new THREE.MeshStandardMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            transparent: true,
            alphaTest: 0.05,
            roughness: 0.22,
            metalness: 0.2,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          isTransparentOverlay = true;
        } else if (matName.includes("chrome") || matName.includes("mirror") || matName.includes("exhaust")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            roughness: 0.16,
            metalness: 0.86,
            side: THREE.DoubleSide,
          });
        } else if (isFrontLamp) {
          targetMat = new THREE.MeshStandardMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            emissive: 0xfff3d8,
            emissiveMap: srcMatStd?.emissiveMap ?? srcTex ?? undefined,
            emissiveIntensity: 0.38,
            roughness: 0.22,
            metalness: 0.25,
            side: THREE.DoubleSide,
          });
        } else {
          targetMat = new THREE.MeshStandardMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            emissive: srcMatStd?.emissiveMap ? 0xffffff : 0x000000,
            emissiveMap: srcMatStd?.emissiveMap ?? undefined,
            emissiveIntensity: srcMatStd?.emissiveMap ? 0.55 : 0,
            roughness: srcMatStd?.roughness ?? 0.68,
            metalness: srcMatStd?.metalness ?? 0.14,
            transparent: !!srcMatStd?.transparent,
            alphaTest,
            side: THREE.DoubleSide,
          });
        }
        partMatCache.set(key, targetMat);
        disposables.push(targetMat);
      }
    }

    const mesh = new THREE.Mesh(geo, targetMat);
    mesh.name = srcMesh.name;
    if (isTransparentOverlay) {
      mesh.renderOrder = 3;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      skipMeshes.push(mesh);
      if (matName.includes("window_glass") || matName.includes("glass")) {
        cockpitHidden.push(mesh);
      }
    } else {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    root.add(mesh);
    bodyParts.push(mesh);
  }

  // Narrow matte-black inner wheelhouse core tucked inside arches so wheel wells stay solid without poking out
  const linerW = id === "customglb" ? 1.24 : 0.84;
  for (const wz of [wheelPos.a, -wheelPos.b]) {
    const linerGeo = new THREE.BoxGeometry(linerW, 0.28, 0.66);
    disposables.push(linerGeo);
    const liner = new THREE.Mesh(linerGeo, matteBlack);
    liner.position.set(0, 0.39, wz);
    liner.castShadow = true;
    liner.receiveShadow = true;
    root.add(liner);
    bodyParts.push(liner);
  }

  // Sealed dark matte cabin floor/firewall/dash/seatbacks inside customglb so semi-transparent glass shows realistic interior depth without exterior light leaks
  if (id === "customglb") {
    const cabinTub = new THREE.Group();
    cabinTub.name = "customglb_cabin_tub";
    const cabinSpecs: { size: [number, number, number]; pos: [number, number, number]; rotX?: number }[] = [
      { size: [1.46, 0.44, 0.24], pos: [0, 0.67, 0.72] }, // wide front firewall sealing lower windshield corners
      { size: [1.48, 0.36, 1.24], pos: [0, 0.63, -0.02] }, // full cabin floor/tub blocking underbody gap
      { size: [1.44, 0.16, 0.42], pos: [0, 0.81, 0.46], rotX: -0.16 }, // front dashboard cowl
      { size: [0.16, 0.26, 1.06], pos: [0.68, 0.78, -0.08] }, // left inner door sill bolster
      { size: [0.16, 0.26, 1.06], pos: [-0.68, 0.78, -0.08] }, // right inner door sill bolster
      { size: [0.92, 0.30, 0.72], pos: [0, 0.75, -0.96], rotX: 0.08 }, // rear bulkhead & parcel shelf
      { size: [0.36, 0.44, 0.12], pos: [0.31, 0.79, -0.44], rotX: -0.16 }, // driver seatback
      { size: [0.36, 0.44, 0.12], pos: [-0.31, 0.79, -0.44], rotX: -0.16 }, // co-driver seatback
    ];
    for (const c of cabinSpecs) {
      const geo = new THREE.BoxGeometry(c.size[0], c.size[1], c.size[2]);
      disposables.push(geo);
      const part = new THREE.Mesh(geo, matteBlack);
      part.position.set(c.pos[0], c.pos[1], c.pos[2]);
      if (c.rotX) part.rotation.x = c.rotX;
      part.receiveShadow = true;
      cabinTub.add(part);
      bodyParts.push(part);
    }
    root.add(cabinTub);
    skipMeshes.push(cabinTub);
    cockpitHidden.push(cabinTub);
  }

  let interiorGroup: THREE.Group | null = null;
  let wheelWheel: THREE.Group | null = null;
  let helmet: THREE.Group | null = null;
  let shiftLeds: THREE.MeshStandardMaterial[] = [];

  if (look.withInterior) {
    const cabin = buildDriversHelmetOverlay(spec, root, disposables);
    interiorGroup = cabin.interiorGroup;
    wheelWheel = cabin.wheelWheel;
    helmet = cabin.helmet;
    shiftLeds = cabin.shiftLeds;
  }

  return {
    tailMat,
    glassMat,
    paintMat,
    rimMat,
    tireMat,
    discMat,
    caliperMat,
    knuckleMat,
    interiorGroup,
    wheelWheel,
    helmet,
    shiftLeds,
    bodyParts,
    skipMeshes,
    cockpitHidden,
  };
}

export function buildCustomGlbWheel(
  id: CustomGlbCarId,
  discMat: THREE.Material,
  caliperMat: THREE.Material,
  knuckleMat: THREE.Material,
  fallbackWheel?: () => CarWheelMesh
): CarWheelMesh | null {
  const tpl = templateCache.get(id);
  if (!tpl || tpl.wheelGroup.children.length === 0) {
    return fallbackWheel ? fallbackWheel() : null;
  }

  const spin = new THREE.Group();
  const matCache = new Map<string, THREE.Material>();

  for (const child of tpl.wheelGroup.children) {
    const src = child as THREE.Mesh;
    if (!src.isMesh) continue;
    const mName = getMaterialName(src, src.material);
    const srcTex = getSourceTexture(src.material);
    const srcColor = getSourceColor(src.material);
    const key = `${mName}:${srcTex?.uuid ?? srcColor.getHexString()}`;
    let mat = matCache.get(key);
    if (!mat) {
      const isWheelRim = mName.includes("rim");
      mat = isWheelRim
        ? new THREE.MeshPhysicalMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            roughness: 0.30,
            metalness: 0.36,
            clearcoat: 0.48,
            clearcoatRoughness: 0.14,
            side: THREE.DoubleSide,
          })
        : new THREE.MeshStandardMaterial({
            color: srcTex ? 0xffffff : srcColor,
            map: srcTex ?? undefined,
            roughness: 0.88,
            metalness: 0.04,
            side: THREE.DoubleSide,
          });
      matCache.set(key, mat);
    }
    const part = new THREE.Mesh(src.geometry.clone(), mat);
    part.castShadow = true;
    part.receiveShadow = true;
    spin.add(part);
  }

  // Inner brake disc + upright/caliper behind the wheel spokes
  const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.02, 24);
  discGeo.rotateZ(Math.PI / 2);
  discGeo.translate(-0.02, 0, 0);
  spin.add(new THREE.Mesh(discGeo, discMat));

  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.098, 0.082), caliperMat);
  caliper.position.set(-0.005, 0.018, -0.128);
  const carrier = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.038, 14), knuckleMat);
  carrier.rotation.z = Math.PI / 2;
  carrier.position.set(-0.045, 0, 0);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.105, 0.058), knuckleMat);
  spine.position.set(-0.075, -0.012, 0);
  const ballLug = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.024, 0.034), knuckleMat);
  ballLug.position.set(-0.115, -0.055, 0);

  return { spin, statics: [caliper, carrier, spine, ballLug] };
}
