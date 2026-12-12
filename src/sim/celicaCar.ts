import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { CarBodyLook, CarBodyResult, CarWheelMesh } from "./carTypes";
import { createExteriorPeopleCrewOverlay } from "./peopleRallyBridge";

export const CELICA_GLB_URL = "/assets/celica-gt4-lite.glb";

export const CELICA_MESH_STATS = {
  verts: 13527,
  tris: 9343,
  sizeMb: "0.41 MB",
  url: CELICA_GLB_URL,
};

export type CelicaBodyResult = CarBodyResult & {
  skipMeshes?: THREE.Object3D[];
};

interface CachedCelicaTemplate {
  bodyGroup: THREE.Group;
  wheelGroup: THREE.Group;
}

let cachedTemplate: CachedCelicaTemplate | null = null;
let loadPromise: Promise<CachedCelicaTemplate | null> | null = null;
const loadedListeners = new Set<() => void>();

function bakeGeometryWorld(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geo = mesh.geometry.clone();
  const posAttr = geo.getAttribute("position");
  const normAttr = geo.getAttribute("normal");
  const uvAttr = geo.getAttribute("uv");
  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);

  // Quantized GLBs store POSITION/NORMAL in normalized Int16/Int8 InterleavedBufferAttributes (range [-1, 1]).
  // Writing world-space coordinates back via setXYZ overflows Int16 and explodes the mesh.
  // Always bake into fresh Float32Array BufferAttributes.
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

export function preloadCelicaGlb(): Promise<CachedCelicaTemplate | null> {
  if (cachedTemplate) return Promise.resolve(cachedTemplate);
  if (loadPromise) return loadPromise;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loadPromise = loader
    .loadAsync(CELICA_GLB_URL)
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
        clone.name = [m.parent?.name, m.name].filter(Boolean).join(" ");
        if (clone.name.includes("celica_wheel_canon")) {
          wheelGroup.add(clone);
        } else {
          bodyGroup.add(clone);
        }
      });

      const entry: CachedCelicaTemplate = { bodyGroup, wheelGroup };
      cachedTemplate = entry;
      for (const cb of [...loadedListeners]) cb();
      return entry;
    })
    .catch((err) => {
      console.error(`Failed to load ${CELICA_GLB_URL}:`, err);
      loadPromise = null;
      return null;
    });

  return loadPromise;
}

export function isCelicaLoaded(): boolean {
  return cachedTemplate !== null;
}

export function onCelicaLoaded(cb: () => void): () => void {
  if (cachedTemplate) {
    cb();
    return () => {};
  }
  loadedListeners.add(cb);
  void preloadCelicaGlb();
  return () => {
    loadedListeners.delete(cb);
  };
}

function getSourceTexture(mat: THREE.Material | THREE.Material[] | undefined): THREE.Texture | null {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) return null;
  const std = m as THREE.MeshStandardMaterial;
  return std.map ?? null;
}

function getMaterialName(obj: THREE.Object3D, mat: THREE.Material | THREE.Material[] | undefined): string {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (m?.name) return m.name.toLowerCase();
  return obj.name.toLowerCase();
}

function buildCelicaDriversHelmetOverlay(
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
  const crew = createExteriorPeopleCrewOverlay({
    parent: interiorGroup,
    driverHelmetPos: [0.34, 1.045, -0.22],
    driverSpecId: 25,
    coDriverSpecId: 26,
    seatScale: 0.81,
    includeSeats: false,
    includeBodies: true,
  });
  const helmet: THREE.Group | null = crew.helmet;

  // Steering wheel pivot kept compatible with CarRig.update
  const wheelWheel = new THREE.Group();
  wheelWheel.position.set(0.34, 0.88, 0.20);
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

export function buildCelicaBody(
  root: THREE.Group,
  look: CarBodyLook,
  disposables: { dispose(): void }[],
  wheelPos: { a: number; b: number } = { a: 1.26, b: 1.29 }
): CelicaBodyResult | null {
  const tpl = cachedTemplate;
  if (!tpl) {
    void preloadCelicaGlb();
    return null;
  }

  // Preserve authentic Celica GT-Four Castrol Rally skin by default (livery id 1)
  const useCustomTint = !!look.livery?.id && look.livery.id !== 1 && look.color !== undefined;
  const paintTint = useCustomTint
    ? new THREE.Color(0xffffff).lerp(new THREE.Color(look.color), 0.72)
    : new THREE.Color(0xffffff);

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
    color: 0x0d141c,
    metalness: 0.05,
    roughness: 0.04,
    ior: 1.54,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    transparent: true,
    opacity: look.withInterior ? 0.52 : 0.74,
    depthWrite: false,
    envMapIntensity: 1.75,
    side: THREE.DoubleSide,
    specularIntensity: 1.0,
  });

  const uCockpitGlass = { value: 0 };
  glassMat.userData.uCockpit = uCockpitGlass;
  glassMat.customProgramCacheKey = () => "celica-fresnel-glass-v2";
  glassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCockpit = uCockpitGlass;
    shader.fragmentShader =
      "uniform float uCockpit;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `vec3 celViewDir = normalize(vViewPosition);
        vec3 celSurfN = normalize(vNormal);
        vec3 celFaceN = gl_FrontFacing ? celSurfN : -celSurfN;
        float celNdotV = abs(dot(celSurfN, celViewDir));
        float celFresnel = pow(clamp(1.0 - celNdotV, 0.0, 1.0), 1.5);
        vec3 celRefl = reflect(-celViewDir, celFaceN);
        float celReflBand = clamp(celRefl.y * 0.60 + 0.52, 0.0, 1.0);
        float celGlint = pow(clamp(celRefl.y * 0.52 + 0.54, 0.0, 1.0), 2.8) * 0.24;
        vec3 celSkyRefl = mix(vec3(0.56, 0.70, 0.84), vec3(0.95, 0.98, 1.00), celReflBand) + vec3(celGlint);
        if (uCockpit > 0.5) {
          diffuseColor.a = 0.0;
          outgoingLight = vec3(0.0);
        }
        #include <opaque_fragment>`
      );
  };

  // Live reactive brake/tail lamp material — uses the Lights_Satin texture where available
  let tailTex: THREE.Texture | null = null;
  for (const ch of tpl.bodyGroup.children) {
    const m = ch as THREE.Mesh;
    if (!m.isMesh) continue;
    const nm = getMaterialName(m, m.material);
    if (nm.includes("lights_pod") || nm.includes("lights_satin")) {
      tailTex = getSourceTexture(m.material);
      if (tailTex) break;
    }
  }

  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tailTex ?? undefined,
    emissive: 0xff2210,
    emissiveMap: tailTex ?? undefined,
    emissiveIntensity: 0.85,
    roughness: 0.22,
    metalness: 0.1,
    transparent: !!tailTex,
    side: THREE.DoubleSide,
  });

  const matteBlack = new THREE.MeshStandardMaterial({
    color: 0x101216,
    roughness: 0.88,
    metalness: 0.05,
  });

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.92, metalness: 0.0 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: look.livery?.hubColor ?? 0xf1f3f6,
    metalness: 0.36,
    roughness: 0.32,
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

    const meshName = srcMesh.name.toLowerCase();
    const matName = getMaterialName(srcMesh, srcMesh.material);
    const srcTex = getSourceTexture(srcMesh.material);

    const isRearTailPod =
      meshName.includes("rearlight1") ||
      meshName.includes("rearlight2") ||
      meshName.includes("rearlight5") ||
      meshName.includes("light_pod_b") ||
      meshName.includes("pit2");

    let targetMat: THREE.Material;
    let isTransparentOverlay = false;

    if (matName.includes("car_body_paint")) {
      if (srcTex && !paintMat.map) {
        paintMat.map = srcTex;
        paintMat.needsUpdate = true;
      }
      targetMat = paintMat;
    } else if (matName.includes("window_glass")) {
      if (srcTex && !glassMat.map) {
        glassMat.map = srcTex;
        glassMat.needsUpdate = true;
      }
      targetMat = glassMat;
      isTransparentOverlay = true;
    } else if (isRearTailPod) {
      targetMat = tailMat;
    } else {
      const key = `${matName}:${srcTex?.uuid ?? "notex"}`;
      const hit = partMatCache.get(key);
      if (hit) {
        targetMat = hit;
        isTransparentOverlay = matName.includes("interior_glass") || matName.includes("lights_glass");
      } else {
        if (matName.includes("interior_glass")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            transparent: true,
            alphaTest: 0.08,
            roughness: 0.25,
            metalness: 0.05,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          isTransparentOverlay = true;
        } else if (matName.includes("lights_glass")) {
          targetMat = new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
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
        } else if (matName.includes("lights_satin") || matName.includes("lights_pod")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            emissive: 0xfff5e0,
            emissiveMap: srcTex ?? undefined,
            emissiveIntensity: 0.28,
            roughness: 0.18,
            metalness: 0.25,
            transparent: !!srcTex,
            alphaTest: 0.04,
            side: THREE.DoubleSide,
          });
        } else if (matName.includes("grills")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            alphaTest: 0.32,
            roughness: 0.78,
            metalness: 0.22,
            side: THREE.DoubleSide,
          });
        } else if (matName.includes("dials")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            emissive: 0xffffff,
            emissiveMap: srcTex ?? undefined,
            emissiveIntensity: 0.65,
            roughness: 0.35,
            metalness: 0.1,
            side: THREE.DoubleSide,
          });
        } else if (matName.includes("shiny_metal")) {
          targetMat = new THREE.MeshPhysicalMaterial({
            color: useCustomTint ? paintTint : 0xffffff,
            map: srcTex ?? undefined,
            roughness: 0.28,
            metalness: 0.32,
            clearcoat: 0.75,
            clearcoatRoughness: 0.08,
            envMapIntensity: 1.15,
            side: THREE.DoubleSide,
          });
        } else if (matName.includes("cloth") || matName.includes("plastic") || matName.includes("stitching")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            alphaTest: 0.25,
            roughness: 0.78,
            metalness: 0.08,
            side: THREE.DoubleSide,
          });
        } else if (matName.includes("carbon_fibre") || matName.includes("chrome") || matName.includes("mirror")) {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            roughness: matName.includes("chrome") || matName.includes("mirror") ? 0.14 : 0.42,
            metalness: matName.includes("chrome") || matName.includes("mirror") ? 0.88 : 0.25,
            side: THREE.DoubleSide,
          });
        } else {
          targetMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            roughness: 0.72,
            metalness: 0.12,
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
      mesh.renderOrder = matName.includes("interior_glass") ? 4 : 3;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      skipMeshes.push(mesh);
      if (matName.includes("window_glass") || matName.includes("interior_glass")) {
        cockpitHidden.push(mesh);
      }
    } else {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    root.add(mesh);
    bodyParts.push(mesh);
  }

  // Narrow matte-black inner wheelhouse core tucked inside ±0.44m so arches stay solid without poking out
  for (const wz of [wheelPos.a, -wheelPos.b]) {
    const linerGeo = new THREE.BoxGeometry(0.86, 0.30, 0.68);
    disposables.push(linerGeo);
    const liner = new THREE.Mesh(linerGeo, matteBlack);
    liner.position.set(0, 0.40, wz);
    liner.castShadow = true;
    liner.receiveShadow = true;
    root.add(liner);
    bodyParts.push(liner);
  }

  let interiorGroup: THREE.Group | null = null;
  let wheelWheel: THREE.Group | null = null;
  let helmet: THREE.Group | null = null;
  let shiftLeds: THREE.MeshStandardMaterial[] = [];

  if (look.withInterior) {
    const cabin = buildCelicaDriversHelmetOverlay(root, disposables);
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

export function buildCelicaWheel(
  discMat: THREE.Material,
  caliperMat: THREE.Material,
  knuckleMat: THREE.Material,
  fallbackWheel?: () => CarWheelMesh
): CarWheelMesh | null {
  const tpl = cachedTemplate;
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
    const key = `${mName}:${srcTex?.uuid ?? "notex"}`;
    let mat = matCache.get(key);
    if (!mat) {
      const isWheelRim = mName.includes("wheel");
      mat = isWheelRim
        ? new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            map: srcTex ?? undefined,
            roughness: 0.34,
            metalness: 0.24,
            clearcoat: 0.45,
            clearcoatRoughness: 0.14,
            side: THREE.DoubleSide,
          })
        : new THREE.MeshStandardMaterial({
            color: 0xffffff,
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

  // Inner brake disc + upright/caliper behind the OZ Rally spokes
  const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.02, 28);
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
