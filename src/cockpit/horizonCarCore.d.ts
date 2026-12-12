import type * as THREE from 'three';

export interface HorizonCarContext {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  state: {
    timeOfDay: number;
    night: number;
    rain: number;
    autopilot?: boolean;
    temperature?: number;
  };
  road: {
    point(d: number, lat: number, out: THREE.Vector3): THREE.Vector3;
    yaw(d: number): number;
    x(d: number): number;
    curvature(d: number): number;
  };
  landscape: {
    forestDensity(x?: number, z?: number): number;
  };
  config: {
    carReflections?: boolean;
  };
}

export interface HorizonCar {
  group: THREE.Group;
  body: THREE.Group;
  wheels: Array<{
    pivot: THREE.Group;
    spin: THREE.Group;
    front: boolean;
    spokes: THREE.Object3D;
    blur: THREE.Object3D;
  }>;
  visuals: THREE.Object3D[];
  spec: {
    length: number;
    width: number;
    height: number;
    wheelbase: number;
    track: number;
    wheelRadius: number;
  };
  anchors: {
    driverEye: THREE.Vector3;
    hood: THREE.Vector3;
    chaseTarget: THREE.Vector3;
  };
  headlights: {
    low: THREE.SpotLight;
    high: THREE.SpotLight;
  };
  readonly viewMode: 'chase' | 'cockpit' | 'hood';
  setSteering(angleRad: number): void;
  setWheelRotation(angleRad: number): void;
  setBodyPose(pose?: { pitch?: number; roll?: number; heave?: number }): void;
  setLights(lights?: { headlights?: boolean; highBeam?: boolean; brake?: boolean; night?: number }): void;
  setViewMode(mode: 'chase' | 'cockpit' | 'hood'): void;
  updateDashboard(data?: { speed?: number; rpm?: number; gear?: string | number }): void;
  setPaint(color: number | string | THREE.Color): void;
  update(frame?: { dt?: number; realDt?: number; time?: number; focusD?: number }): void;
  dispose(): void;
}

export function createHorizonCar(
  ctx: HorizonCarContext,
  opts?: { color?: number | string | THREE.Color },
): HorizonCar;
