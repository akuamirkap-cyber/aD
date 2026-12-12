import * as THREE from 'three';

export const BONE_NAMES = [
  'Root',          // 0
  'Hips',          // 1
  'Spine',         // 2
  'Chest',         // 3
  'Neck',          // 4
  'Head',          // 5
  'Jaw',           // 6  (Articulated Lower Jaw & Chin for expressive shouting / pacenote speech!)
  'Brow_L',        // 7  (Left Eyebrow for fierce focus / surprise / excitement!)
  'Brow_R',        // 8  (Right Eyebrow for fierce focus / surprise / excitement!)
  'Shoulder_L',    // 9
  'UpperArm_L',    // 10
  'LowerArm_L',    // 11
  'Hand_L',        // 12
  'Prop_L',        // 13
  'Shoulder_R',    // 14
  'UpperArm_R',    // 15
  'LowerArm_R',    // 16
  'Hand_R',        // 17
  'Prop_R',        // 18
  'UpperLeg_L',    // 19
  'LowerLeg_L',    // 20
  'Foot_L',        // 21
  'UpperLeg_R',    // 22
  'LowerLeg_R',    // 23
  'Foot_R',        // 24
  'Accessory_A',   // 25 (Upper Cape / Scarf / Poncho flow)
  'Accessory_B',   // 26 (Lower Cape / Flag cloth / Page flutter)
] as const;

export type BoneName = (typeof BONE_NAMES)[number];

export type EulerTuple = [number, number, number];

export type PoseMap = Partial<Record<BoneName, EulerTuple>>;

export type QuatPoseMap = Partial<Record<BoneName, THREE.Quaternion>>;

export type AgeGroup = 'adult' | 'kid' | 'elderly';

export type BuildType = 'standard' | 'athletic' | 'slim' | 'kid' | 'elderly';

export type SpectatorCategory =
  | 'ref-10'
  | 'new-archetypes'
  | 'new-raincoats'
  | 'casual-wear'
  | 'rally-crew'
  | 'marshalls'
  | 'service-park'
  | 'podium-crew'
  | 'flare-umbrella-fans';

export type LineupFilter =
  | 'all-50'
  | 'new-roles-15'
  | 'marshalls'
  | 'service-park'
  | 'podium-crew'
  | 'flare-umbrella-fans'
  | 'rally-crew'
  | 'casual-wear'
  | 'ref-10'
  | 'new-archetypes'
  | 'new-raincoats';

export type ShirtGraphicMotif =
  | 'sunset-rally-mountain'
  | 'stage-01-finland'
  | 'nordic-speed-crest'
  | 'vintage-037-stripes'
  | 'suomi-lion-rally';

export type HelmetSubStyle =
  | 'stilo-venti-wrc'    // Sculpted Stilo Venti WRC composite shell + integrated curved cheek-boom arm + sun peak + roof vents
  | 'agv-monster-pro'    // Aggressive aero crown ridge + multi-color livery + thick integrated chin-guard boom pod
  | 'arai-gp-jet'        // Classic rounded Arai jet shell + black/red visor peak + side HANS posts + sleek mic
  | 'bell-groupb-retro'; // Classic 1986 Group B open-face shell + chrome snaps + short tinted peak + wire boom mic

export type HeadwearType =
  | 'cap'
  | 'beanie'
  | 'ponytail'
  | 'finnish-tophat'
  | 'poncho-hood'
  | 'wavy-hair'
  | 'curly-afro-fade'
  | 'double-braids'
  | 'undercut-manbun'
  | 'kid-earmuffs-cap'
  | 'elderly-flatcap'
  | 'elderly-bun-hood'
  | 'souwester-rainhat'
  | 'backwards-cap-headset'
  | 'rally-helmet-pro'
  | 'rally-helmet-retro';

export type JacketStyle =
  | 'windbreaker'
  | 'slim-rain'
  | 'tshirt-cape'
  | 'graphic-tshirt'
  | 'pullover-hoodie'
  | 'long-sleeve-tee'
  | 'long-parka'
  | 'poncho-over-jacket'
  | 'elderly-vest-flannel'
  | 'press-photo-vest'
  | 'storm-slicker'
  | 'belted-rain-trench'
  | 'tactical-rain-cape'
  | 'rally-suit'
  | 'marshall-vest'
  | 'mechanic-wearpack';

export type HandShape = 'fist' | 'open' | 'grip';

export type PropType =
  | 'none'
  | 'binoculars'
  | 'drink-can'
  | 'smartphone'
  | 'backpack'
  | 'finnish-flag-stick'
  | 'finnish-cape'
  | 'winter-scarf'
  | 'folding-chair'
  | 'coffee-mug'
  | 'dslr-flash-camera'
  | 'pro-cinema-camera'
  | 'snack-bag'
  | 'snack-bite'
  | 'thermos-cup'
  | 'marshall-radio'
  | 'marshall-radio-left'
  | 'eyeglasses'
  | 'rally-bucket-seat'
  | 'steering-wheel-column'
  | 'pacenotes-book'
  | 'start-countdown-board'
  | 'checkered-flag'
  | 'yellow-flag'
  | 'impact-wrench'
  | 'rally-quick-jack'
  | 'gravel-spare-tire'
  | 'hip-rally-helmet'
  | 'victory-trophy'
  | 'codriver-trophy'
  | 'champagne-bottle'
  | 'smoke-flare-orange'
  | 'smoke-flare-blue'
  | 'rally-trumpet'
  | 'rally-cowbell'
  | 'open-umbrella';

export interface PonchoOverlayConfig {
  color: string;
  creaseColor: string;
  opacity: number;
  lengthFactor: number;
  hasHood: boolean;
  reflectiveStripeColor?: string;
}

export interface SpectatorSpec {
  id: number; // 1..28
  category: SpectatorCategory;
  code: string;
  nameId: string;
  nameEn: string;
  roleTag: string;
  gender: 'male' | 'female';
  ageGroup: AgeGroup;
  buildType: BuildType;

  heightScale: number;
  shoulderScale: number;
  waistScale: number;
  hipScale: number;
  headScale: number;

  // Appearance colors & facial charisma
  skinColor: string;
  hairColor: string;
  eyeIrisColor?: string;
  hasBeard: boolean;
  beardStyle?: 'stubble' | 'full' | 'mustache';
  mouthOpen: boolean;

  headwear: HeadwearType;
  helmetSubStyle?: HelmetSubStyle;
  hatColor: string;
  hatAccentColor?: string;
  helmetStripeColor?: string;
  helmetMicColor?: string;
  hasBalaclava?: boolean;

  jacketStyle: JacketStyle;
  jacketColor: string;
  jacketSecondaryColor: string;
  sleeveContrastColor?: string;
  shirtGraphic?: ShirtGraphicMotif;
  hasChestLogo?: boolean;
  ponchoOverlay?: PonchoOverlayConfig;

  // Rally Driver / Co-Driver & World Role gear options
  crewRole?: 'driver' | 'codriver';
  teamId?: 1 | 2 | 3 | 4;
  gloveColor?: string;
  harnessColor?: string;
  hasHansDevice?: boolean;
  hasDrinkTube?: boolean;
  seatAccentColor?: string;
  hasHeadlamp?: boolean;
  isPodiumSuit?: boolean;
  hipHelmetColor?: string;
  hipHelmetStripeColor?: string;
  umbrellaColors?: [string, string];

  pantsColor: string;
  pantsTexture: 'denim-blue' | 'denim-dark' | 'charcoal' | 'rain-pants';
  shoeColor: string;
  shoeSoleColor: string;
  isRainBoot?: boolean;

  leftHandShape: HandShape;
  rightHandShape: HandShape;
  props: PropType[];
  isSeated?: boolean;
  isSquatting?: boolean;

  // Individualized organic timing
  naturalTempo: number;
  reactionDelay: number;
  idleCycleSeconds: number;
  ragdollLooseness: number;

  // Placement
  lineupX: number;
  lineupZ: number;
  stageX: number;
  stageZ: number;
  lineupYaw: number;

  referencePose: PoseMap;
  idlePose: PoseMap;
}

export interface RagdollBoneState {
  currentQuat: THREE.Quaternion;
  angVel: THREE.Vector3;
}

export interface CharacterPhysicsState {
  initialized: boolean;
  bones: Record<BoneName, RagdollBoneState>;
  hipsPos: THREE.Vector3;
  hipsVel: THREE.Vector3;
  walkOffsetZ: number;
  walkVelZ: number;
  walkOffsetX: number;
  stepPhase: number;
  externalWindImpulse: THREE.Vector3;
  flashCooldown: number;
  steerAngle: number;
  handbrakePull: number;
  shifterPull: number;
}

export type RenderStyleMode = 'hybrid' | 'art-of-rally' | 'ps1-retro';

export type EnvironmentMode =
  | 'rally-world'
  | 'studio-reference'
  | 'finland-stage'
  | 'cockpit-duo';

export type AtmosphereMode = 'daylight' | 'rain-stage' | 'night-service';

export type AnimationMode =
  | 'idle-to-reference'
  | 'rally-drama'
  | 'cockpit-attack'
  | 'reference-alive'
  | 'natural-idle'
  | 'signature-action'
  | 'reference-static'
  | 'shared-cheer'
  | 'shared-dodge'
  | 't-pose';

export interface RiggedCharacterInstance {
  spec: SpectatorSpec;
  rootGroup: THREE.Group;
  armatureGroup: THREE.Group;
  chairGroup?: THREE.Group;
  steeringWheelPivot?: THREE.Group;
  handbrakePivot?: THREE.Group;
  shifterPivot?: THREE.Group;
  flashAnchor?: THREE.Object3D;
  countdownScreenMat?: THREE.MeshBasicMaterial;
  headlampBeamGroup?: THREE.Group;
  headlampLight?: THREE.PointLight;
  flareAnchor?: THREE.Object3D;
  flareColor?: 'orange' | 'blue';
  champagneAnchor?: THREE.Object3D;
  champagneDirAnchor?: THREE.Object3D;
  skinnedMesh: THREE.SkinnedMesh;
  ponchoMesh?: THREE.SkinnedMesh;
  skeleton: THREE.Skeleton;
  bones: THREE.Bone[];
  boneMap: Record<BoneName, THREE.Bone>;
  bindPositions: Record<BoneName, THREE.Vector3>;
  refQuats: QuatPoseMap;
  idleQuats: QuatPoseMap;
  physics: CharacterPhysicsState;
  triangleCount: number;
  vertexCount: number;
}
