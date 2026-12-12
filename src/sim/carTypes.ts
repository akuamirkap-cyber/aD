import * as THREE from "three";
import type { LiveryStyle } from "../menu/garageData";

export interface CarBodyLook {
  /** Base body paint hex (used if no explicit livery palette provided) */
  color?: number;
  metalness?: number;
  number?: string;
  rival?: boolean;
  /** Full menu livery palette */
  livery?: Partial<LiveryStyle>;
  /** Front wheel turn angle in radians (used for static showroom hero pose) */
  frontSteer?: number;
  /** Build cockpit interior (seats, roll cage, dash, steering wheel, helmets, shift LEDs) */
  withInterior?: boolean;
}

export interface CarWheelMesh {
  spin: THREE.Group;
  statics: THREE.Object3D[];
}

export interface CarBodyResult {
  tailMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  paintMat: THREE.MeshPhysicalMaterial;
  rimMat: THREE.MeshStandardMaterial;
  tireMat: THREE.MeshStandardMaterial;
  discMat: THREE.MeshStandardMaterial;
  caliperMat: THREE.MeshStandardMaterial;
  knuckleMat: THREE.MeshStandardMaterial;
  interiorGroup: THREE.Group | null;
  wheelWheel: THREE.Group | null;
  helmet: THREE.Group | null;
  shiftLeds: THREE.MeshStandardMaterial[];
  bodyParts: THREE.Mesh[];
  skipMeshes?: THREE.Object3D[];
  cockpitHidden?: THREE.Object3D[];
}
