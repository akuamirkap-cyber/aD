import * as THREE from "three";
import { TerrainField } from "./terrain";
import { Track, makeQuery } from "./track";
import { DEFAULT_CONFIG, Vehicle } from "./vehicle";
import { DEFAULT_DRIVER, DriftDriver, Phase } from "./driver";
import { ATMOS_STATE, EffectiveHdriMode, Environment, FOG_COLOR, SUN_DIR, SUN_FOG_COLOR, applyAtmosphere } from "./environment";
import { Atmosphere, COLOR_STYLES, COLOR_STYLE_LIST, ColorStyleId, HdriMode, STAGES, SmokeStyle, StageId, StageTheme, WeatherMode, ZipVisualVersion, getZipStageAtmosphere, resolveTheme } from "./theme";
import { Snowfall, snowBankHeight } from "./snow";
import { WaterSplashSystem, WetRoadOverlay } from "./wet";
import { DryDirtRoadOverlay, DryDirtRoostSystem } from "./dryDirt";
import { NightRallySystem } from "./night";
import { MountainVistaSystem } from "./mountainVista";
import { ExhaustBackfireSystem } from "./backfire";
import { CarGrimeSystem } from "./carGrime";
import { LiveCrowdSystem } from "./crowdLive";
import { SkyBirdsSystem } from "./skyBirds";
import { buildWorld, World } from "./worldBuilder";
import { createOuninSimWorld } from "./ouninWorld/adapter";
import { createOuninZipSimWorld } from "./ouninZipWorld/adapter";
import { createMeadowSimWorld } from "./meadowWorld/adapter";
import { createRecreationSimWorld } from "./recreationWorld/adapter";
import { preloadRecreationZipAssets } from "./recreationWorld/textures";
import { createCompositionSimWorld } from "./compositionWorld/adapter";
import { getCompositionSky, preloadCompositionAssets, preloadCompositionSky } from "./compositionWorld/assets";
import { preloadRecreationAssets } from "./meadowWorld/recreationAssets";
import { TreeStyleMode, WATERCOLOR_TREES, treeStyleToFactor } from "./stylizedFoliage";
import { CarDesign, CarRig } from "./carModel";
import { BOT_FLEET_PRESETS, type BotCarPreset } from "./sketchfabCars";
import { isCelicaLoaded, preloadCelicaGlb } from "./celicaCar";
import { isCustomGlbCarId, isCustomGlbLoaded, preloadAllCustomGlbs, preloadCustomGlb } from "./customGlbCars";
import type { LiveryStyle } from "../menu/garageData";
import { SmokeEmitters, SmokeShaderMode, SmokeSystem } from "./smoke";
import { TireMarks } from "./tireMarks";
import { PostPipeline, type PostVisualMode } from "./post";
import { CameraDirector, CamMode as DirMode, SHOT_NAMES, AOR_LEVELS } from "./cameraDirector";
import { CameraDirectorV2, SHOT_NAMES_V2 } from "./cameraDirectorV2";
import { buildStations } from "./stations";
import { guardCameraPosition, pickClearTracksidePos } from "./cameraClearance";
import { ManualInput } from "./input";
import type { Contact } from "./colliders";
import { resolveCarPairCollision, resolveVehicleWorldCollision } from "./collisionSolver";
import { OCCLUSION } from "./occlusion";
import { RaceInfo, RaceManager } from "./race";
import { driveAudio } from "../audio/driveAudio";
import { rivalAudio } from "../audio/rivalAudio";
import { coDriverAudio } from "../audio/coDriverAudio";
import { PacenoteTracker, type PacenoteFrame, type PacenoteLang } from "./pacenotes";
import { createHorizonCockpit, type HorizonCockpit } from "../cockpit/horizonCockpit";
import { HorizonManualController } from "./horizonManual";
import { clamp, smoothstep, wrapAngle } from "./math";

export type Quality = "low" | "medium" | "high" | "ultra";
/** chase / cockpit / cinematic (director cut) / cinematic2 (the v2 director with trackside stations) / aor (art of rally levels 1-8) */
export type CamMode = DirMode | "cinematic2";
/** Iconic drift showcase poses inspired by rally & tandem photography */
export type PoseMode = "off" | "jump" | "pan" | "tandem";
export const POSE_LABELS: Record<PoseMode, string> = {
  off: "",
  jump: "Pose 01 · Sideways Crest Jump",
  pan: "Pose 02 · High-Speed Panning Blur",
  tandem: "Pose 03 · Wide Sweeper Tandem",
};
export type { StageId, SmokeStyle, SmokeShaderMode, CarDesign, ColorStyleId, HdriMode, WeatherMode, TreeStyleMode, ZipVisualVersion };
export type CockpitStyle = "car" | "horizon";
export { AOR_LEVELS, COLOR_STYLES, COLOR_STYLE_LIST };

export type { RaceInfo, PacenoteFrame, PacenoteLang };

function getCockpitRigOffset(design: CarDesign): readonly [number, number, number] {
  switch (design) {
    case "porsche924":
      return [0, -0.075, -0.08];
    case "porsche996":
      return [0, -0.075, -0.05];
    case "evo9":
    case "evo9dirt2":
      return [0, 0.02, -0.04];
    case "imprezawrc":
      return [0, 0.03, -0.03];
    case "impreza99":
      return [0, 0.01, -0.03];
    case "celica":
      return [0, -0.02, -0.03];
    case "impreza":
      return [0, 0.02, -0.02];
    case "customglb":
    default:
      return [0, 0, 0];
  }
}

export interface Telemetry {
  kmh: number;
  gear: string;
  grime: number;
  splash: number;
  drift: number;
}
export { STAGES, resolveTheme };

export interface SimOptions {
  quality?: Quality;
  cam?: CamMode;
  cockpitStyle?: CockpitStyle;
  warp?: number;
  stage?: StageId;
  smoke?: SmokeStyle;
  smokeShader?: SmokeShaderMode;
  /** landing screen-shake gain: 0 off, 1 realistic, >1 heavy */
  shake?: number;
  /** run the stage in winter: snow cover, snowbanks, snowfall */
  snow?: boolean;
  /** run the stage right after rain: glossy mirror puddles, damp mud/tarmac, sparkling water splashes */
  wet?: boolean;
  /** Dry v2 sun-baked terracotta brown dirt road with pebbles, sandy ruts & golden-tan dust */
  dry2?: boolean;
  /** Live Night Rally stage mode: midnight moonlight, WRC LED pod, spotlights, ruby tail-light smoke glow & stage lamps */
  night?: boolean;
  /** Toggle multi-layered atmospheric distant mountain & forested hill vista */
  vista?: boolean;
  /** Tree visual style: natural 3D, Natural × Watercolor hybrid blend, or painterly watercolor wash */
  treeStyle?: TreeStyleMode;
  /** Backwards-compatible flag/mode for painterly watercolor wash across all stage trees */
  watercolorTrees?: boolean | TreeStyleMode;
  /** Road width multiplier (1 = standard width, 0.30..0.80 = 70%..20% narrower road) */
  roadWidthScale?: number;
  /** pace multiplier of the car + driver (1 = real time, 3 = three times as fast) */
  pace?: number;
  /** start in Drive V2 (keyboard) */
  manual?: boolean;
  /** rival rallycross: seven rivals on the grid with you */
  race?: boolean;
  /** car paint, livery, design & number chosen from the start menu */
  carDesign?: CarDesign;
  paint?: number;
  paintMetalness?: number;
  carNumber?: string;
  livery?: Partial<LiveryStyle>;
  /** Art of Rally isometric camera settings */
  aorLevel?: number;
  aorRotation?: number;
  aorFov?: number;
  /** Art of Rally color palette & lighting style */
  colorStyle?: ColorStyleId;
  /** PlayStation 1 / Easy Delivery Co. retro 240p Bayer-dithered filter mode */
  ps1Mode?: boolean;
  /** Skybox & PMREM HDRI mode ("auto" = Comp HDRI on Composition Zip, Rec HDRI on Recreation Zip) */
  hdriMode?: HdriMode;
  /** Visual version for Composition & Recreation Zip maps: exact .zip lighting/textures ("zip") vs previous version ("legacy") */
  visualVersion?: ZipVisualVersion;
  /** Abort async scene construction cleanly (e.g. StrictMode unmount or quick stage switch) */
  isCancelled?: () => boolean;
}

export interface PhaseInfo {
  index: number;
  label: string;
}

export interface SimCallbacks {
  onPhase?: (p: PhaseInfo) => void;
  /** display name of the current shot */
  onShot?: (label: string) => void;
  /** a driving key took the car over from the autopilot */
  onManual?: (on: boolean) => void;
  /** live WRC co-driver pacenote state for HUD */
  onPacenote?: (frame: PacenoteFrame) => void;
}

const QUALITY: Record<Quality, { pr: number; shadow: number; smokeScale: number; msaa: number; bloom: number; rate: number; dens: number }> = {
  low: { pr: 1.0, shadow: 1024, smokeScale: 0.42, msaa: 0, bloom: 0.09, rate: 0.65, dens: 1.2 },
  medium: { pr: 1.25, shadow: 1536, smokeScale: 0.48, msaa: 2, bloom: 0.12, rate: 0.85, dens: 1.05 },
  high: { pr: 1.5, shadow: 2048, smokeScale: 0.52, msaa: 2, bloom: 0.14, rate: 1.0, dens: 1.0 },
  ultra: { pr: 2.0, shadow: 4096, smokeScale: 0.58, msaa: 4, bloom: 0.18, rate: 1.0, dens: 1.0 },
};

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

const PHASE_LABELS: Record<Phase, PhaseInfo> = {
  approach: { index: 1, label: "Approach" },
  initiation: { index: 2, label: "Drift Initiation" },
  sustained: { index: 3, label: "Sustained Drift" },
  transition: { index: 5, label: "Drift Transition" },
  exit: { index: 6, label: "Drift Exit" },
};

/**
 * Orchestrates all systems: physics + autonomous driver, car rig, world, smoke, marks, lighting,
 * camera director and the post pipeline. Rendering is delta-time based via requestAnimationFrame.
 */
export class Simulation {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private env!: Environment;
  private field!: TerrainField;
  private track!: Track;
  private world!: World;
  private car!: Vehicle;
  private driver!: DriftDriver;
  private theme!: StageTheme;
  private tq = makeQuery();
  private tqCam = makeQuery();
  private snowfall: Snowfall | null = null;
  private wetOverlay: WetRoadOverlay | null = null;
  private waterSplash: WaterSplashSystem | null = null;
  private dryDirtOverlay: DryDirtRoadOverlay | null = null;
  private dryDirtRoost: DryDirtRoostSystem | null = null;
  private nightRig: NightRallySystem | null = null;
  private vista: MountainVistaSystem | null = null;
  private backfire: ExhaustBackfireSystem | null = null;
  private carGrime: CarGrimeSystem | null = null;
  private liveCrowd: LiveCrowdSystem | null = null;
  private skyBirds: SkyBirdsSystem | null = null;
  private nightOn = false;
  private vistaOn = true;
  private treeStyleMode: TreeStyleMode = "natural";
  private roadScale = 1;
  private pace = 1;
  // Cinematic V2
  readonly director2: CameraDirectorV2;
  private v2Active = false;
  private v2Prev = new THREE.Vector3();
  private v2HavePrev = false;
  private v2Pan = new THREE.Vector2();
  private v2Mask = new THREE.Vector2(0.2, 0.2);
  private v2Center = new THREE.Vector2(0.5, 0.5);
  private v2A = new THREE.Vector3();
  private v2B = new THREE.Vector3();
  // Iconic 3-photo drift showcase poses
  private poseMode: PoseMode = "off";
  private poseCustomCam = false;
  private poseSide = 1;
  private poseTimer = 0;
  private poseCamPos = new THREE.Vector3();
  private poseCamLook = new THREE.Vector3();
  private poseCamAnchor = new THREE.Vector3();
  private posePan = new THREE.Vector2();
  private poseMask = new THREE.Vector2(0.16, 0.22);
  private poseCenter = new THREE.Vector2(0.5, 0.5);
  // Drive (keyboard: Horizon Drive manual system)
  private input = new ManualInput();
  private manual = false;
  private horizonManual = new HorizonManualController();
  private contacts: Contact[] = [];
  private crashCool = 0;
  private offT = 0;
  private thud = false;
  private lastGroundThr = 1;
  private audR = new THREE.Vector3();
  private facing = new THREE.Vector3();
  // rival rallycross
  private race: RaceManager | null = null;
  private raceOn = false;
  private rivals: { car: Vehicle; driver: DriftDriver; rig: CarRig; emit: SmokeEmitters; land: number }[] = [];
  private rivalLooks: BotCarPreset[] = [];
  private carDesign: CarDesign = "customglb";
  private colorStyle: ColorStyleId = "blue";
  private hdriMode: HdriMode = "auto";
  private visualVersion: ZipVisualVersion = "zip";
  private ps1Mode = false;
  private carLookOpts: { color: number; metalness: number; number?: string; livery?: Partial<LiveryStyle> } = { color: 0xf5f6f2, metalness: 0.14 };
  private eye!: THREE.Object3D;
  private horizonCockpit: HorizonCockpit | null = null;
  private cockpitStyle: CockpitStyle = "car";
  private cockpitPitch = 0;
  private cockpitRoll = 0;
  private cockpitY = 0;
  private cockpitInit = false;
  private tqM = makeQuery();
  private rig!: CarRig;
  private smoke!: SmokeSystem;
  private emitters = new SmokeEmitters();
  private marks!: TireMarks;
  private post!: PostPipeline;
  readonly director: CameraDirector;

  private quality: Quality = "high";
  private isSoftGl = false;
  private pixelScale = 1;
  private raf = 0;
  private last = 0;
  private time = 0;
  private running = false;
  private disposed = false;
  private fpsEma = 60;
  private lowT = 0;
  private highT = 0;
  private w = 1;
  private h = 1;
  private phaseKey = "";
  private pacenotes!: PacenoteTracker;
  private lastPacenoteSig = "";
  private lastLand = 0;
  private shadowCenter = new THREE.Vector3();
  private tmpV = new THREE.Vector3();
  private hf = (x: number, z: number) => this.field.groundHeight(x, z);
  /** ground as the cameras see it: in winter the snowbanks on the verges are part of it */
  private camHf = (x: number, z: number) => {
    const y = this.field.groundHeight(x, z);
    if (!this.theme.snow || this.theme.customWorld === "ounin" || this.theme.customWorld === "ouninZip" || this.theme.customWorld === "meadow" || this.theme.customWorld === "recreation" || this.theme.customWorld === "composition") return y;
    const q = this.track.query(x, z, this.tqCam);
    return isFinite(q.dist) ? y + snowBankHeight(Math.abs(q.e), this.track.halfWidth, this.track.shoulder, q.s) : y;
  };

  private constructor(private canvas: HTMLCanvasElement, private cb: SimCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.86;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = true;
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.isSoftGl = typeof glRenderer === "string" && /SwiftShader|llvmpipe|Software/i.test(glRenderer);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.3, 9000);
    this.director = new CameraDirector(this.camera);
    this.director.onShot = (s) => {
      if (!this.v2Active) this.cb.onShot?.(s === "aor" ? this.director.aorShotLabel : SHOT_NAMES[s]);
    };
    this.director2 = new CameraDirectorV2(this.camera);
    this.director2.onShot = (s) => {
      if (this.v2Active) this.cb.onShot?.(SHOT_NAMES_V2[s]);
    };
  }

  static async create(canvas: HTMLCanvasElement, cb: SimCallbacks, onProgress: (p: number) => void, opts?: SimOptions): Promise<Simulation | null> {
    await nextFrame();
    if (opts?.isCancelled?.()) return null;

    const sim = new Simulation(canvas, cb);
    const theme = resolveTheme(opts?.stage ?? "apex", !!opts?.snow, !!opts?.wet, !!opts?.dry2);
    sim.theme = theme;
    sim.nightOn = !!opts?.night;
    sim.cockpitStyle = opts?.cockpitStyle ?? "car";
    const rawTreeStyle = opts?.treeStyle ?? opts?.watercolorTrees;
    sim.treeStyleMode =
      rawTreeStyle === "watercolor" || rawTreeStyle === true
        ? "watercolor"
        : rawTreeStyle === "hybrid"
          ? "hybrid"
          : "natural";
    WATERCOLOR_TREES.value = treeStyleToFactor(sim.treeStyleMode);
    sim.colorStyle = opts?.colorStyle ?? "blue";
    sim.hdriMode = opts?.hdriMode ?? "auto";
    sim.visualVersion = opts?.visualVersion ?? "zip";
    const resolved = sim.resolveColorAtmosphere(sim.colorStyle);
    // stage atmosphere must be selected before anything samples the shared sun / fog constants
    applyAtmosphere(resolved.atmo);
    sim.renderer.toneMappingExposure = resolved.atmo.exposure;
    // stretched stages push the horizon further out
    sim.camera.far = 9000 * Math.max(1, (theme.terrain.scale ?? 1) * 0.9);
    sim.camera.updateProjectionMatrix();
    const roadScale = clamp(opts?.roadWidthScale ?? 1, 0.28, 1.0);
    sim.roadScale = roadScale;
    sim.car = new Vehicle({ ...DEFAULT_CONFIG, ...theme.vehicle });
    const baseLineOff = theme.driver.lineOffset ?? DEFAULT_DRIVER.lineOffset;
    sim.driver = new DriftDriver({
      ...DEFAULT_DRIVER,
      ...theme.driver,
      lineOffset: baseLineOff * roadScale,
    });
    const aniso = Math.min(16, sim.renderer.capabilities.getMaxAnisotropy());
    onProgress(0.05);
    await nextFrame();
    if (opts?.isCancelled?.()) {
      sim.dispose(false);
      return null;
    }
    const initHdri = sim.resolveEffectiveHdri();
    if (initHdri === "composition" && !getCompositionSky()) {
      await preloadCompositionSky();
      if (opts?.isCancelled?.()) {
        sim.dispose(false);
        return null;
      }
    }
    const glbPromise = Promise.all([preloadCelicaGlb(), preloadAllCustomGlbs()]);
    const q0 = QUALITY[opts?.quality ?? "high"];
    const initShadow = sim.isSoftGl ? Math.min(q0.shadow, 1024) : q0.shadow;
    sim.env = new Environment(sim.renderer, sim.scene, initShadow, initHdri, getCompositionSky(), sim.nightOn, sim.visualVersion);
    onProgress(0.2);
    if (theme.customWorld === "meadow") {
      await preloadRecreationAssets(aniso);
      if (opts?.isCancelled?.()) {
        sim.dispose(false);
        return null;
      }
    } else if (theme.customWorld === "recreation") {
      await preloadRecreationZipAssets(aniso);
      if (opts?.isCancelled?.()) {
        sim.dispose(false);
        return null;
      }
    } else if (theme.customWorld === "composition" || theme.ouninVariant === "v3") {
      await preloadCompositionAssets(aniso);
      if (opts?.isCancelled?.()) {
        sim.dispose(false);
        return null;
      }
    }
    if (
      theme.customWorld === "ounin" ||
      theme.customWorld === "ouninZip" ||
      theme.customWorld === "meadow" ||
      theme.customWorld === "recreation" ||
      theme.customWorld === "composition"
    ) {
      const built =
        theme.customWorld === "composition"
          ? createCompositionSimWorld(theme, aniso, roadScale, sim.visualVersion)
          : theme.customWorld === "recreation"
            ? createRecreationSimWorld(theme, aniso, roadScale, sim.visualVersion)
            : theme.customWorld === "meadow"
              ? createMeadowSimWorld(theme, aniso, roadScale)
              : theme.customWorld === "ouninZip"
                ? createOuninZipSimWorld(theme, aniso, roadScale)
                : createOuninSimWorld(theme, aniso, roadScale);
      sim.field = built.field;
      sim.track = built.track;
      sim.world = built.world;
      sim.world.setNight?.(sim.nightOn);
    } else {
      const scaledTrack = {
        ...theme.track,
        halfWidth: (theme.track.halfWidth ?? 6.0) * roadScale,
        shoulder: (theme.track.shoulder ?? 5.5) * (0.35 + 0.65 * roadScale),
      };
      sim.field = new TerrainField(null, theme.terrain);
      sim.track = new Track(sim.field.roadElevation, scaledTrack);
      sim.field.attach(sim.track);
      sim.world = buildWorld(sim.field, sim.track, aniso, theme);
    }
    sim.scene.add(sim.world.group);
    sim.pacenotes = new PacenoteTracker(sim.track);
    onProgress(0.75);
    await nextFrame();
    if (opts?.isCancelled?.()) {
      sim.dispose(false);
      return null;
    }

    await glbPromise;
    if (opts?.isCancelled?.()) {
      sim.dispose(false);
      return null;
    }

    sim.carDesign = opts?.carDesign ?? "customglb";
    sim.carLookOpts = {
      color: opts?.paint ?? theme.paint,
      metalness: opts?.paintMetalness ?? theme.paintMetalness,
      number: opts?.carNumber,
      livery: opts?.livery,
    };
    sim.rig = new CarRig(sim.car.cfg, {
      design: sim.carDesign,
      ...sim.carLookOpts,
    });
    sim.rig.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = true;
    });
    sim.scene.add(sim.rig.root, sim.rig.blob);
    sim.smoke = new SmokeSystem(10000);
    const isGravel = theme.surface === "gravel";
    const style = opts?.smoke ?? theme.defaultSmoke;
    sim.smoke.gravel = isGravel;
    sim.smoke.wetMode = !!theme.wet;
    sim.smoke.dryDirtMode = !!theme.dryDirt;
    sim.smoke.setStyle(style);
    sim.smoke.setShaderMode(opts?.smokeShader ?? "vape_fluid");
    sim.smoke.syncAtmosphere();
    sim.emitters.style = style;
    sim.director.shakeGain = opts?.shake ?? 1;
    sim.director2.shaker.level = opts?.shake ?? 1;
    sim.manual = !!opts?.manual;
    sim.applyDriveTrain();
    sim.applyPace(opts?.pace ?? 1);
    // Ouninpohja opens on the elevated spectator view; photo stages open at road-level
    sim.director.opening =
      theme.customWorld === "meadow" || theme.customWorld === "recreation" || theme.customWorld === "composition"
        ? "C"
        : isGravel
          ? "F"
          : "D";
    sim.director.rough = isGravel ? 1 : 0.45;
    sim.marks = new TireMarks();
    sim.marks.setSurface(
      theme.snow
        ? "snow"
        : theme.wet
          ? isGravel
            ? "wet_gravel"
            : "wet_asphalt"
          : theme.dryDirt
            ? "dry_dirt"
            : theme.surface
    );
    if (theme.snow) {
      sim.snowfall = new Snowfall(7000);
      sim.scene.add(sim.snowfall.points);
    }
    if (theme.wet) {
      sim.wetOverlay = new WetRoadOverlay(sim.track, sim.hf, isGravel);
      sim.wetOverlay.syncAtmosphere(resolved.atmo);
      sim.scene.add(sim.wetOverlay.mesh);
      sim.waterSplash = new WaterSplashSystem(isGravel, 10500);
      sim.waterSplash.syncAtmosphere(resolved.atmo);
      sim.scene.add(sim.waterSplash.mesh);
    }
    if (theme.dryDirt) {
      sim.dryDirtOverlay = new DryDirtRoadOverlay(sim.track, sim.hf);
      sim.dryDirtOverlay.syncAtmosphere(resolved.atmo);
      sim.scene.add(sim.dryDirtOverlay.mesh);
      sim.dryDirtRoost = new DryDirtRoostSystem(5200);
      sim.dryDirtRoost.syncAtmosphere();
      sim.scene.add(sim.dryDirtRoost.mesh);
    }
    sim.scene.add(sim.marks.group);
    const wMode: WeatherMode = theme.snow ? "snow" : theme.wet ? "wet" : theme.dryDirt ? "dry2" : "dry";
    sim.vistaOn = opts?.vista ?? true;
    const isSelfContainedWorld =
      theme.customWorld === "ouninZip" ||
      theme.customWorld === "meadow" ||
      theme.customWorld === "recreation" ||
      theme.customWorld === "composition";
    if (!isSelfContainedWorld) {
      sim.vista = new MountainVistaSystem(wMode, sim.vistaOn);
      sim.vista.syncAtmosphere(sim.nightOn);
      sim.scene.add(sim.vista.group);
    }
    sim.backfire = new ExhaustBackfireSystem(7, sim.rig.exhaustTip);
    sim.backfire.setNight(sim.nightOn);
    sim.scene.add(sim.backfire.group);
    sim.carGrime = new CarGrimeSystem(wMode, isGravel);
    sim.carGrime.bindCarRoot(sim.rig.root);
    sim.scene.add(sim.carGrime.group);
    sim.liveCrowd = new LiveCrowdSystem(sim.track, sim.hf, !!theme.snow, sim.world.zones);
    sim.liveCrowd.setNight(sim.nightOn);
    sim.scene.add(sim.liveCrowd.group);
    sim.skyBirds = new SkyBirdsSystem();
    sim.skyBirds.setNight(sim.nightOn);
    sim.scene.add(sim.skyBirds.group);
    if (sim.nightOn) {
      sim.ensureNightRig();
    }
    sim.ps1Mode = !!opts?.ps1Mode;
    sim.post = new PostPipeline(sim.renderer, sim.scene, sim.camera, sim.smoke);
    sim.post.setAtmosphere(SUN_DIR, FOG_COLOR, SUN_FOG_COLOR, ATMOS_STATE.hazeStrength, ATMOS_STATE.saturation, resolved.grade);
    sim.post.setVisualMode(sim.resolvePostVisualMode());
    sim.post.setNight(sim.nightOn);
    sim.post.setPs1Mode(sim.ps1Mode);
    sim.smoke.setNight(sim.nightOn, 0);
    onProgress(0.9);
    await nextFrame();
    if (opts?.isCancelled?.()) {
      sim.dispose(false);
      return null;
    }

    if (opts?.race) {
      sim.raceOn = true;
      sim.director.crowded = true;
      sim.buildRivals();
    }
    sim.setQuality(opts?.quality ?? "high");
    const cam0 = opts?.cam ?? "cinematic";
    sim.director.setAorOptions({ level: opts?.aorLevel, rotation: opts?.aorRotation, fov: opts?.aorFov });
    sim.v2Active = cam0 === "cinematic2";
    sim.director.mode = cam0 === "cinematic2" ? "cinematic" : cam0;
    sim.director2.mode = "cinematic";
    sim.director2.colliders = sim.world.colliders;
    sim.director2.stations = buildStations(sim.track, sim.camHf, sim.world.zones, sim.world.colliders);
    sim.input.onDriveKey = () => {
      if (!sim.manual && !sim.disposed) {
        sim.setManual(true);
        sim.cb.onManual?.(true);
      }
    };
    sim.director.track = sim.track;
    sim.director.colliders = sim.world.colliders;
    sim.director.snowBanks =
      !!theme.snow &&
      theme.customWorld !== "ounin" &&
      theme.customWorld !== "ouninZip" &&
      theme.customWorld !== "meadow" &&
      theme.customWorld !== "recreation" &&
      theme.customWorld !== "composition";
    if (
      theme.surface === "gravel" ||
      theme.customWorld === "ounin" ||
      theme.customWorld === "ouninZip" ||
      theme.customWorld === "meadow" ||
      theme.customWorld === "recreation" ||
      theme.customWorld === "composition" ||
      theme.customWorld === "finland"
    ) {
      sim.director.clear = sim.track.halfWidth + sim.track.shoulder + 7;
    }
    // driver's-eye fallback anchor on CarRig
    const eye = new THREE.Object3D();
    eye.position.set(0.36, 1.22, -0.22);
    eye.rotation.y = Math.PI;
    sim.eye = eye;
    sim.rig.root.add(eye);
    sim.director.eye = eye;
    if (cam0 === "cockpit") {
      sim.ensureHorizonCockpit();
    }
    sim.restart(opts?.warp ?? 0);
    sim.resize();
    onProgress(1);
    return sim;
  }

  private ensureNightRig(): NightRallySystem {
    if (this.nightRig) return this.nightRig;
    const nr = new NightRallySystem(
      this.track,
      this.hf,
      7,
      !!this.theme.wet,
      this.carDesign,
      BOT_FLEET_PRESETS.map((p) => p.design)
    );
    nr.setEnabled(this.nightOn);
    this.scene.add(nr.group);
    this.nightRig = nr;
    return nr;
  }

  private ensureHorizonCockpit(): HorizonCockpit {
    if (this.horizonCockpit) return this.horizonCockpit;
    const horizonCockpit = createHorizonCockpit({
      scene: this.scene,
      renderer: this.renderer,
      layer: 2,
      color: this.carLookOpts.color,
      initialMode: "horizon-hands",
      initialShell: this.cockpitStyle,
      initialHandPose: "wheel",
    });
    horizonCockpit.host.rotation.order = "YXZ";
    this.scene.add(horizonCockpit.host);
    const cockpitEye = new THREE.Object3D();
    cockpitEye.rotation.y = Math.PI;
    cockpitEye.position.set(0, 0, 0);
    horizonCockpit.eyeSocket.add(cockpitEye);
    this.horizonCockpit = horizonCockpit;
    this.director.eye = cockpitEye;
    this.cockpitInit = false;
    return horizonCockpit;
  }

  setCockpitStyle(style: CockpitStyle) {
    if (style === this.cockpitStyle) return;
    this.cockpitStyle = style;
    this.horizonCockpit?.setShellMode(style);
    this.cockpitInit = false;
  }

  private syncCockpitHost(dt: number, snap: boolean) {
    if (!this.horizonCockpit) return;
    if (this.cockpitStyle === "car") {
      // Lock cockpit 1:1 to CarRig's exact chassis transform so dashboard, steering wheel, and A-pillars/hood never drift apart on slopes, jumps, or drifts.
      this.cockpitPitch = this.car.pitch;
      this.cockpitRoll = this.car.roll;
      this.cockpitY = this.car.rootY;
      this.cockpitInit = true;
      this.horizonCockpit.host.position.set(this.car.x, this.car.rootY, this.car.z);
      this.horizonCockpit.host.rotation.set(-this.car.pitch, this.car.yaw, this.car.roll, "YXZ");
      const [ox, oy, oz] = getCockpitRigOffset(this.carDesign);
      if (ox !== 0) this.horizonCockpit.host.translateX(ox);
      if (oy !== 0) this.horizonCockpit.host.translateY(oy);
      if (oz !== 0) this.horizonCockpit.host.translateZ(oz);
      return;
    }

    const suspPitch = clamp((this.car.pitch - this.car.roadPitch) * 0.55, -0.055, 0.055);
    const suspRoll = clamp((this.car.roll - this.car.roadRoll) * 0.55, -0.065, 0.065);
    const targetPitch = this.car.roadPitch + suspPitch;
    const targetRoll = this.car.roadRoll + suspRoll;
    const targetY = this.car.rootY;
    if (snap || !this.cockpitInit) {
      this.cockpitPitch = targetPitch;
      this.cockpitRoll = targetRoll;
      this.cockpitY = targetY;
      this.cockpitInit = true;
    } else {
      const kPose = 1 - Math.exp(-dt * 20);
      const kY = 1 - Math.exp(-dt * 26);
      this.cockpitPitch += (targetPitch - this.cockpitPitch) * kPose;
      this.cockpitRoll += (targetRoll - this.cockpitRoll) * kPose;
      this.cockpitY += (targetY - this.cockpitY) * kY;
    }
    this.horizonCockpit.host.position.set(this.car.x, this.cockpitY, this.car.z);
    this.horizonCockpit.host.rotation.set(-this.cockpitPitch, this.car.yaw, this.cockpitRoll, "YXZ");
  }

  get currentShot(): string {
    return this.v2Active ? this.director2.shot : this.director.shot;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.0005, (now - this.last) / 1000));
      this.last = now;
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Debug / tooling: simulate without rendering. */
  advance(seconds: number) {
    const step = 1 / 60;
    for (let t = 0; t < seconds; t += step) {
      this.simulate(step);
      this.rig.update(this.car, this.time);
      if (this.raceOn) for (const r of this.rivals) r.rig.update(r.car, this.time);
      const isCockpit = !this.usePoseCam && !this.v2Active && this.director.shot === "cockpit";
      if (isCockpit && !this.horizonCockpit) this.ensureHorizonCockpit();
      if (this.horizonCockpit) {
        this.horizonCockpit.setVisible(isCockpit);
        if (isCockpit) {
          this.syncCockpitHost(step, false);
        }
      }
      this.rig.root.visible = !(isCockpit && this.cockpitStyle === "horizon");
      this.rig.setCockpit(isCockpit && this.cockpitStyle === "car");
      this.updateCamera(step);
      this.smoke.update(this.camera);
    }
  }

  /** Debug / tooling: render exactly one frame. */
  renderOnce() {
    this.post.finishFade();
    this.frame(1 / 60);
  }

  private get usePoseCam() {
    return this.poseMode !== "off" && !this.poseCustomCam;
  }

  setCameraMode(m: CamMode) {
    const cameFromPoseCam = this.usePoseCam;
    if (this.poseMode !== "off") this.poseCustomCam = true;
    const was = this.v2Active;
    this.v2Active = m === "cinematic2";
    if (this.v2Active) {
      if (!was || cameFromPoseCam) {
        this.director2.reset();
        this.v2HavePrev = false;
      }
      this.cb.onShot?.(SHOT_NAMES_V2[this.director2.shot]);
    } else {
      this.director.setMode(m as DirMode);
      if (m === "cockpit" || this.director.shot === "cockpit") this.ensureHorizonCockpit();
      if (was || cameFromPoseCam) this.director.snap();
      this.cb.onShot?.(this.director.shot === "aor" ? this.director.aorShotLabel : SHOT_NAMES[this.director.shot]);
    }
  }

  get currentPose(): PoseMode {
    return this.poseMode;
  }

  private clearPose(notify = true) {
    this.poseMode = "off";
    this.poseCustomCam = false;
    this.posePan.set(0, 0);
    this.driver.laneOffset = 0;
    if (!this.raceOn) {
      for (const r of this.rivals) {
        r.driver.laneOffset = 0;
        r.rig.root.visible = false;
        r.rig.blob.visible = false;
      }
    }
    if (notify) {
      this.cb.onShot?.(
        this.v2Active
          ? SHOT_NAMES_V2[this.director2.shot]
          : this.director.shot === "aor"
            ? this.director.aorShotLabel
            : SHOT_NAMES[this.director.shot]
      );
    }
  }

  /**
   * Launch one of 3 live, real-physics drift showcase scenes inspired by iconic rally/tandem shots:
   * - "jump":   airborne sideways crest jump into a gravel bend with huge billowing dust wall
   * - "pan":    low telephoto side-tracking high-speed slide with crisp horizontal panning blur
   * - "tandem": elevated 3/4 wide sweeper with a door-to-door tandem partner & massive smoke plume
   */
  triggerPose(pose: PoseMode) {
    if (pose === "off") {
      this.clearPose(true);
      return;
    }
    this.poseMode = pose;
    this.poseCustomCam = false;
    this.poseTimer = 0;
    this.posePan.set(0, 0);
    this.v2HavePrev = false;
    const L = this.track.length;
    const p: { x: number; z: number; y: number; hdg: number; kappa: number } = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    const p2: { x: number; z: number; y: number; hdg: number; kappa: number } = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };

    // clear previous tire streak & particles for a crisp hero frame
    this.smoke.clear();
    this.waterSplash?.clear();
    this.dryDirtRoost?.clear();
    this.emitters.reset();
    this.marks.cut(this.car);
    this.driver.reset();
    this.driver.laneOffset = 0;

    // hide extra rival cars unless racing (tandem shows only rival[0])
    if (!this.raceOn) {
      for (const r of this.rivals) {
        r.rig.root.visible = false;
        r.rig.blob.visible = false;
      }
    }

    if (pose === "jump") {
      // Pick the crest jump closest to a sweeping corner so the car flies sideways into a curve!
      let bestS = this.track.jumps[0]?.s ?? L * 0.25;
      let bestScore = -1;
      const cands = this.track.jumps.length ? this.track.jumps : this.track.crests;
      for (const c of cands) {
        const kAfter = Math.max(
          Math.abs(this.track.curvatureAt(c.s + 14)),
          Math.abs(this.track.curvatureAt(c.s + 28)),
          Math.abs(this.track.curvatureAt(c.s + 42))
        );
        const score = c.h * 0.55 + kAfter * 140;
        if (score > bestScore) {
          bestScore = score;
          bestS = c.s;
        }
      }
      this.track.pointAt(bestS, p);
      const kTurn = this.track.curvatureAt(bestS + 22);
      const turnSgn = kTurn === 0 ? 1 : Math.sign(kTurn);
      const kMag = Math.abs(kTurn);
      // Match jump speed & flight arc to the landing corner radius so the car lands cleanly ON the gravel!
      const cornerSafe = kMag > 1e-4 ? Math.sqrt(8.2 / kMag) : 34;
      const speed = clamp(cornerSafe * 1.08, 22, 31);
      const slip = turnSgn * 0.58; // ~33° heroic sideways attitude in mid-air
      const lx0 = Math.cos(p.hdg);
      const lz0 = -Math.sin(p.hdg);
      // start slightly toward the inside-crest line angled toward apex so parabolic flight lands centered on the bend
      const startOff = turnSgn * Math.min(1.1, this.track.halfWidth * 0.22);
      const sx = p.x + lx0 * startOff;
      const sz = p.z + lz0 * startOff;
      const flightHdg = p.hdg + turnSgn * Math.min(0.14, kMag * 9);
      this.car.launchDrift(sx, sz, flightHdg, speed, slip, 3.65, this.hf);
      this.driver.forcedDrift = turnSgn * 0.54;
      this.driver.forcedDriftT = 0.75;
      this.driver.dRef = slip * 0.85;
      this.lastLand = this.car.landCount;

      // Seed a huge dramatic dust wall right behind the crest lip (matches reference photo 1)
      const fx = Math.sin(p.hdg);
      const fz = Math.cos(p.hdg);
      this.emitters.seedTrail(this.smoke, sx, p.y, sz, fx, fz, 32, 130);

      // Low trackside spectator camera ~19m down the curve looking straight back at the sideways jump
      const picked = pickClearTracksidePos(
        bestS + 19,
        this.car.x,
        this.car.rootY + 0.85,
        this.car.z,
        turnSgn,
        [this.track.halfWidth + 2.2, this.track.halfWidth + 1.0, this.track.halfWidth + 3.2],
        [1.35, 2.25, 3.0],
        this.track,
        this.camHf,
        this.world.colliders
      );
      this.poseCamAnchor.copy(picked.pos);
      this.poseCamPos.copy(this.poseCamAnchor);
      this.poseCamLook.set(this.car.x, this.car.rootY + 0.6, this.car.z);
      this.poseSide = picked.side;
      this.camera.fov = 32;
      this.camera.updateProjectionMatrix();
    } else if (pose === "pan") {
      // Find a fast, clean sweeping curve ideal for a high-speed horizontal panning shot
      let bestS = L * 0.15;
      let bestScore = -1;
      for (let s = 0; s < L; s += 20) {
        const k = Math.abs(this.track.curvatureAt(s));
        const k2 = Math.abs(this.track.curvatureAt(s + 30));
        // prefer medium-fast sweepers (not dead straight, not tiny tight hairpin)
        const sc = Math.min(k, 0.014) + Math.min(k2, 0.014) - Math.max(0, k - 0.016) * 2;
        if (sc > bestScore) {
          bestScore = sc;
          bestS = s;
        }
      }
      this.track.pointAt(bestS, p);
      const kPan = this.track.curvatureAt(bestS + 18);
      const turnSgn = Math.sign(kPan) || 1;
      const panSpeed = clamp(Math.sqrt(8.6 / Math.max(Math.abs(kPan), 0.005)), 26, 35);
      const slip = turnSgn * 0.52; // ~30° clean flat-out gravel slide
      this.car.launchDrift(p.x, p.z, p.hdg, panSpeed, slip, 0, this.hf);
      this.driver.forcedDrift = turnSgn * 0.54;
      this.driver.forcedDriftT = 1.1;
      this.driver.dRef = slip;
      this.lastLand = this.car.landCount;

      const fx = Math.sin(p.hdg);
      const fz = Math.cos(p.hdg);
      this.emitters.seedTrail(this.smoke, p.x, p.y, p.z, fx, fz, 26, 95);

      // Stand on the inside-front side so we see the front 3/4 grille, counter-steer, and streaking grass/trees
      const sPose = bestS + 3.5;
      const picked = pickClearTracksidePos(
        sPose,
        this.car.x,
        this.car.rootY + 0.65,
        this.car.z,
        turnSgn,
        [15.5, 11.0, this.track.halfWidth + 2.2],
        [1.25, 2.2, 3.0],
        this.track,
        this.camHf,
        this.world.colliders
      );
      this.poseSide = picked.side;
      this.poseCamPos.copy(picked.pos);
      this.poseCamLook.set(this.car.x, this.car.rootY + 0.65, this.car.z);
      this.camera.fov = 28;
      this.camera.updateProjectionMatrix();
    } else if (pose === "tandem") {
      // Find the longest sustained medium-tight sweeping corner for wide tandem drifting
      let bestS = L * 0.35;
      let bestScore = -1;
      for (let s = 0; s < L; s += 18) {
        const k0 = this.track.curvatureAt(s);
        const k1 = this.track.curvatureAt(s + 22);
        const k2 = this.track.curvatureAt(s + 44);
        if (Math.sign(k0) === Math.sign(k1) && Math.sign(k1) === Math.sign(k2)) {
          const sc = (Math.abs(k0) + Math.abs(k1) + Math.abs(k2)) / 3;
          if (sc > bestScore && sc < 0.028) {
            bestScore = sc;
            bestS = s;
          }
        }
      }
      this.track.pointAt(bestS, p);
      const kTan = this.track.curvatureAt(bestS + 20);
      const turnSgn = Math.sign(kTan) || 1;
      const tanSpeed = clamp(Math.sqrt(8.0 / Math.max(Math.abs(kTan), 0.008)), 20, 29);
      const slip = turnSgn * 0.64; // ~37° deep controllable tandem drift
      const lx = Math.cos(p.hdg);
      const lz = -Math.sin(p.hdg);
      const fx = Math.sin(p.hdg);
      const fz = Math.cos(p.hdg);

      // Player car takes the outer lead line
      const leadOff = -turnSgn * Math.min(1.8, this.track.halfWidth * 0.36);
      const px = p.x + lx * leadOff;
      const pz = p.z + lz * leadOff;
      this.car.launchDrift(px, pz, p.hdg, tanSpeed, slip, 0, this.hf);
      this.driver.laneOffset = leadOff;
      this.driver.forcedDrift = turnSgn * 0.66;
      this.driver.forcedDriftT = 1.3;
      this.driver.dRef = slip;
      this.lastLand = this.car.landCount;
      this.emitters.seedTrail(this.smoke, px, p.y, pz, fx, fz, 32, 115);

      // Spawn door-to-door tandem partner car right beside/behind on the inside line
      if (!this.rivals.length) this.buildRivals();
      const partner = this.rivals[0];
      if (partner) {
        for (let i = 0; i < this.rivals.length; i++) {
          const vis = this.raceOn || i === 0;
          this.rivals[i].rig.root.visible = vis;
          this.rivals[i].rig.blob.visible = vis;
        }
        this.track.pointAt(bestS - 6.0, p2);
        const l2x = Math.cos(p2.hdg);
        const l2z = -Math.sin(p2.hdg);
        const f2x = Math.sin(p2.hdg);
        const f2z = Math.cos(p2.hdg);
        const chaseOff = turnSgn * Math.min(1.75, this.track.halfWidth * 0.34);
        const rx = p2.x + l2x * chaseOff;
        const rz = p2.z + l2z * chaseOff;
        partner.car.launchDrift(rx, rz, p2.hdg, tanSpeed * 1.01, slip * 0.96, 0, this.hf);
        partner.driver.reset();
        partner.driver.laneOffset = chaseOff;
        partner.driver.forcedDrift = turnSgn * 0.64;
        partner.driver.forcedDriftT = 1.3;
        partner.driver.dRef = slip * 0.96;
        partner.emit.reset();
        partner.emit.style = this.emitters.style;
        partner.land = partner.car.landCount;
        partner.emit.seedTrail(this.smoke, rx, p2.y, rz, f2x, f2z, 30, 105);
      }

      // Elevated 3/4 grandstand/drone telephoto looking down over both tandem cars & sweeping curve
      this.poseSide = -turnSgn;
      const cx = p.x + lx * this.poseSide * 19.5 - fx * 9.5;
      const cz = p.z + lz * this.poseSide * 19.5 - fz * 9.5;
      this.poseCamPos.set(cx, this.camHf(cx, cz) + 12.2, cz);
      this.poseCamLook.set(this.car.x - fx * 2.5, this.car.rootY + 0.5, this.car.z - fz * 2.5);
      this.camera.fov = 35;
      this.camera.updateProjectionMatrix();
    }

    this.rig.update(this.car, this.time);
    if (pose === "tandem" && this.rivals[0]) {
      this.rivals[0].rig.update(this.rivals[0].car, this.time);
    }
    this.camera.position.copy(this.poseCamPos);
    this.camera.lookAt(this.poseCamLook);
    this.cb.onShot?.(POSE_LABELS[pose]);
  }

  private updatePoseCamera(dt: number) {
    this.poseTimer += dt;
    const c = this.car;
    const psiV = c.yaw - c.driftAngle;
    const fx = Math.sin(psiV);
    const fz = Math.cos(psiV);
    const lx = Math.cos(psiV);
    const lz = -Math.sin(psiV);

    if (this.poseMode === "jump") {
      // Stationary low spectator lens that subtly leans with the flying car, then holds a dramatic follow
      const dist = Math.hypot(c.x - this.poseCamAnchor.x, c.z - this.poseCamAnchor.z);
      if (dist > 44 && this.poseTimer > 2.2) {
        // car flew well past: gently glide along trackside behind it so framing stays exciting
        const tx = c.x + lx * this.poseSide * 13 - fx * 10;
        const tz = c.z + lz * this.poseSide * 13 - fz * 10;
        const ty = this.camHf(tx, tz) + 2.0;
        const k = 1 - Math.exp(-3.0 * dt);
        this.poseCamPos.x += (tx - this.poseCamPos.x) * k;
        this.poseCamPos.y += (ty - this.poseCamPos.y) * k;
        this.poseCamPos.z += (tz - this.poseCamPos.z) * k;
      } else {
        // classic tripod/handheld spectator pan over the landing apex
        this.poseCamPos.copy(this.poseCamAnchor);
      }
      const lk = 1 - Math.exp(-14 * dt);
      this.poseCamLook.x += (c.x - this.poseCamLook.x) * lk;
      this.poseCamLook.y += (c.rootY + 0.55 - this.poseCamLook.y) * lk;
      this.poseCamLook.z += (c.z - this.poseCamLook.z) * lk;
      this.camera.position.copy(this.poseCamPos);
      this.camera.lookAt(this.poseCamLook);
      this.posePan.set(0, 0);
    } else if (this.poseMode === "pan") {
      // Low telephoto side-tracking rig moving parallel to the drifting car with crisp horizontal motion blur
      const tx = c.x + lx * this.poseSide * 15.2 + fx * 3.6;
      const tz = c.z + lz * this.poseSide * 15.2 + fz * 3.6;
      const ty = Math.max(this.camHf(tx, tz) + 1.05, c.rootY + 0.95);
      const k = 1 - Math.exp(-8.5 * dt);
      this.poseCamPos.x += (tx - this.poseCamPos.x) * k;
      this.poseCamPos.y += (ty - this.poseCamPos.y) * k;
      this.poseCamPos.z += (tz - this.poseCamPos.z) * k;
      guardCameraPosition(this.poseCamPos, c.x, c.rootY + 0.62, c.z, this.camHf, this.world.colliders, false);
      this.poseCamLook.set(c.x + fx * 0.4, c.rootY + 0.62, c.z + fz * 0.4);
      this.camera.position.copy(this.poseCamPos);
      this.camera.lookAt(this.poseCamLook);
      this.camera.updateMatrixWorld();

      // Project car center to keep a razor-sharp mask window around the rally car while streaking background!
      this.v2A.set(c.x, c.rootY + 0.65, c.z).project(this.camera);
      this.poseCenter.set(this.v2A.x * 0.5 + 0.5, this.v2A.y * 0.5 + 0.5);
      const speedK = clamp(c.speed / 34, 0.25, 1.15);
      // streak strictly along screen-horizontal opposite to car travel direction
      const dirSign = -this.poseSide;
      this.posePan.set(dirSign * 0.068 * speedK, 0);
      this.poseMask.set(0.145, 0.165);
    } else if (this.poseMode === "tandem") {
      // High 3/4 sweeping drone/grandstand angle framing BOTH player & tandem partner + smoke wall
      const partner = this.rivals[0];
      const hasPartner = !!partner && partner.rig.root.visible && Math.hypot(partner.car.x - c.x, partner.car.z - c.z) < 42;
      const mx = hasPartner ? (c.x + partner.car.x) * 0.5 : c.x;
      const my = hasPartner ? (c.rootY + partner.car.rootY) * 0.5 : c.rootY;
      const mz = hasPartner ? (c.z + partner.car.z) * 0.5 : c.z;
      const tx = mx + lx * this.poseSide * 19.5 - fx * 9.0;
      const tz = mz + lz * this.poseSide * 19.5 - fz * 9.0;
      const ty = Math.max(this.camHf(tx, tz) + 10.5, my + 11.8);
      const k = 1 - Math.exp(-4.5 * dt);
      this.poseCamPos.x += (tx - this.poseCamPos.x) * k;
      this.poseCamPos.y += (ty - this.poseCamPos.y) * k;
      this.poseCamPos.z += (tz - this.poseCamPos.z) * k;
      guardCameraPosition(this.poseCamPos, mx, my + 0.55, mz, this.camHf, this.world.colliders, true);
      const lk = 1 - Math.exp(-7.5 * dt);
      this.poseCamLook.x += (mx - fx * 1.8 - this.poseCamLook.x) * lk;
      this.poseCamLook.y += (my + 0.45 - this.poseCamLook.y) * lk;
      this.poseCamLook.z += (mz - fz * 1.8 - this.poseCamLook.z) * lk;
      this.camera.position.copy(this.poseCamPos);
      this.camera.lookAt(this.poseCamLook);
      this.posePan.set(0, 0);
    }
  }

  setAorCamera(opts: { level?: number; rotation?: number; fov?: number }) {
    this.director.setAorOptions(opts);
    if (!this.v2Active && !this.usePoseCam && this.director.shot === "aor") {
      this.cb.onShot?.(this.director.aorShotLabel);
    }
  }

  /** One camera update, by whichever director has the camera. */
  private updateCamera(dt: number) {
    if (this.usePoseCam) {
      this.updatePoseCamera(dt);
    } else if (this.v2Active) {
      this.director2.update(dt, this.car, this.driver.phase, this.camHf, { s: this.driver.s, length: this.track.length, gravel: this.theme.surface === "gravel" });
    } else this.director.update(dt, this.car, this.driver.phase, this.camHf);
  }

  /** Panning blur for the v2 director: the world streaks past, a window around the car stays sharp. */
  private v2Blur(dt: number) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    this.v2A.set(this.car.x, this.car.rootY + 0.5, this.car.z);
    let px = 0;
    let py = 0;
    if (this.v2HavePrev) {
      this.v2B.copy(this.v2Prev).project(cam);
      const ax = this.v2B.x;
      const ay = this.v2B.y;
      const az = this.v2B.z;
      this.v2B.copy(this.v2A).project(cam);
      if (az < 1 && this.v2B.z < 1) {
        const kx = (0.5 * 0.025) / dt;
        const sh = this.director2.shot;
        const w = sh === "F" || sh === "G" || sh === "H" || sh === "X" ? 1 : sh === "B" ? 0.85 : sh === "A" ? 0.6 : 0.35;
        px = (ax - this.v2B.x) * kx * w;
        py = (ay - this.v2B.y) * kx * w;
        const len = Math.hypot(px, py);
        if (len > 0.085) {
          px *= 0.085 / len;
          py *= 0.085 / len;
        }
        this.v2Center.set(this.v2B.x * 0.5 + 0.5, this.v2B.y * 0.5 + 0.5);
      }
      const dist = Math.max(1, cam.position.distanceTo(this.v2A));
      const H = dist * Math.tan(cam.fov * 0.5 * 0.0174533);
      this.v2Mask.set(clamp(2.9 / (2 * H * cam.aspect) + 0.03, 0.07, 0.5), clamp(1.25 / (2 * H) + 0.03, 0.07, 0.5));
    }
    this.v2Pan.x += (px - this.v2Pan.x) * 0.5;
    this.v2Pan.y += (py - this.v2Pan.y) * 0.5;
    this.v2Prev.copy(this.v2A);
    this.v2HavePrev = true;
    this.post.setPanBlur(this.v2Pan, this.v2Mask, this.v2Center);
  }

  // ------------------------------------------------------------------ engine sound

  /**
   * What the sound core hears from the car, once per frame. Same signals as in the project the
   * sound comes from: pedals, steering, handbrake and a tyre-slide measure built the same way
   * (lateral scrub + 0.82 x longitudinal slip per wheel, worst wheel wins).
   */
  private feedAudio() {
    const c = this.car;
    const V = c.speed;
    const effPace = this.manual ? 1 : this.pace;
    const hb = c.handbrake > 0.5;
    const shapeThr = (raw: number) => (raw <= 0.11 ? 0 : clamp((raw - 0.11) / 0.89, 0, 1));
    let throttle = shapeThr(c.throttle);
    let brake = clamp(c.brake / 0.5, 0, 1);
    const roadScale = 1 + 0.18 * (effPace - 1);
    let speed = V * roadScale;
    let rpm = c.rpm;
    if (!c.air) {
      this.lastGroundThr = throttle;
    } else if (c.airT <= 0.16) {
      // Crest unload / takeoff: wheels unload and engine flares slightly instead of dropping silent
      throttle = Math.max(throttle, this.lastGroundThr);
      rpm += 350 * (1 - c.airT / 0.16);
    } else {
      // Sustained jump flight: clean off-throttle lift triggers BOV + overrun burble, tyres off ground
      throttle = 0;
      speed *= 0.55;
    }
    const race = this.raceOn ? this.race : null;
    const onGrid = !!race && race.state === "grid";
    // on the grid: held on the brake, revs up against the launch control for the last seconds
    const revving = onGrid && race!.countdown < 2.3;
    if (onGrid) {
      brake = 1;
      throttle = revving ? 1 : 0;
      speed = 0;
      rpm = 0;
    }
    const wheelSpeed = (car: Vehicle) => {
      const awd = car.cfg.awd;
      const wFront = (car.wheels[0].omega + car.wheels[1].omega) * 0.5;
      const wRear = (car.wheels[2].omega + car.wheels[3].omega) * 0.5;
      const wr = awd > 0 ? wFront * awd + wRear * (1 - awd) : wRear;
      const raw = Math.abs(wr * car.cfg.wheelRadius);
      // Keep gearbox input shaft speed coherent during ABS braking or sliding instead of diving to 0
      const rollFloor = !car.air && V > 1.2 ? Math.max(Math.abs(wFront * car.cfg.wheelRadius) * 0.90, V * (hb ? 0.80 : 0.92)) : 0;
      return Math.max(raw, rollFloor);
    };
    const e = Math.abs(this.driver.e);
    const hw = this.track.halfWidth;
    const kerb = this.theme.surface === "asphalt" && !this.theme.snow && !c.air && V > 4 && e > hw - 0.4 && e < hw + 1.6;
    const cp = this.camera.position;
    const right = this.audR.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const pdx = c.x - cp.x;
    const pdy = c.rootY + 0.55 - cp.y;
    const pdz = c.z - cp.z;
    const pDist = Math.hypot(pdx, pdy, pdz);
    const pPan = clamp((pdx * right.x + pdy * right.y + pdz * right.z) / Math.max(pDist, 2.2), -1, 1);
    // Exhaust directivity: -1 = camera ahead of hood (approaching), +1 = camera behind tailpipe (departing)
    const carFwdX = Math.sin(c.yaw);
    const carFwdZ = Math.cos(c.yaw);
    const invH = 1 / Math.max(Math.hypot(pdx, pdz), 0.5);
    // (cam - car) = (-pdx, -pdz), dotted with (-carFwd) = pdx*carFwdX + pdz*carFwdZ
    const rearDot = clamp((pdx * carFwdX + pdz * carFwdZ) * invH, -1, 1);

    const interior = !this.usePoseCam && !this.v2Active && this.director.shot === "cockpit";
    const isChase = !this.usePoseCam && !this.v2Active && this.director.shot === "chase";
    const isAor = !this.usePoseCam && !this.v2Active && this.director.shot === "aor";
    const detached = !interior && !isChase;
    const doppler = interior ? 0 : isChase ? 0.16 : isAor ? 0.28 : clamp(0.98 / Math.pow(effPace, 0.30), 0.70, 0.98);
    const reverbScale = interior ? 0.25 : isChase ? 0.85 : isAor ? 0.90 : 1.05;
    const env = this.theme.snow ? "snow" : this.theme.wet ? "wet" : this.theme.surface === "asphalt" ? "canyon" : "forest";
    const baseSkid = this.skidOf(c);
    // Boost drift tyre squeal & scrub right as the car slides past a close camera!
    const closeDriftGain = detached ? 1 + 0.72 * (1 - clamp((pDist - 4) / 24, 0, 1)) : isChase ? 1.18 : 1.0;
    const effSkid = clamp(baseSkid * closeDriftGain, 0, 1);

    driveAudio.sample({
      throttle,
      brake,
      steer: clamp(c.steerAngle / c.cfg.maxSteer, -1, 1),
      handbrake: hb,
      kerb,
      skid: effSkid,
      speed,
      wheelSpeed: onGrid ? 0 : wheelSpeed(c),
      rpm,
      gear: c.reverse ? 1 : c.gear,
      air: c.air,
      pace: effPace,
      onGrid,
      interior,
      dist: pDist,
      pan: pPan,
      rearDot,
      detached,
      doppler,
      reverbScale,
      env,
    });
    if (this.thud) {
      this.thud = false;
      driveAudio.bump();
    }

    // ---- the rivals (and tandem partner car), heard from where the camera is
    const soloTandem = !race && this.poseMode === "tandem" && this.rivals.length > 0;
    rivalAudio.setActive(!!race || soloTandem);
    if (race || soloTandem) {
      const activeRivals = race ? this.rivals : this.rivals.slice(0, 1);
      activeRivals.forEach((r, i) => {
        const rc = r.car;
        const dx = rc.x - cp.x;
        const dy = rc.rootY + 0.5 - cp.y;
        const dz = rc.z - cp.z;
        const dist = Math.hypot(dx, dy, dz);
        const rInvH = 1 / Math.max(Math.hypot(dx, dz), 0.5);
        const rRearDot = clamp((dx * Math.sin(rc.yaw) + dz * Math.cos(rc.yaw)) * rInvH, -1, 1);
        const rThr = rc.air ? (rc.airT <= 0.16 ? Math.max(shapeThr(rc.throttle), 0.5) : 0) : shapeThr(rc.throttle);
        const rRpm = rc.air && rc.airT <= 0.16 ? rc.rpm + 350 * (1 - rc.airT / 0.16) : rc.rpm;
        const rSpd = rc.air && rc.airT > 0.16 ? rc.speed * roadScale * 0.55 : rc.speed * roadScale;
        const rDriftBoost = 1 + 0.55 * (1 - clamp((dist - 4) / 22, 0, 1));
        rivalAudio.sample(i, {
          throttle: onGrid ? (revving ? 1 : 0) : rThr,
          brake: onGrid ? 1 : clamp(rc.brake / 0.5, 0, 1),
          steer: clamp(rc.steerAngle / rc.cfg.maxSteer, -1, 1),
          handbrake: rc.handbrake > 0.5,
          skid: clamp(this.skidOf(rc) * rDriftBoost, 0, 1),
          speed: onGrid ? 0 : rSpd,
          wheelSpeed: onGrid ? 0 : wheelSpeed(rc),
          rpm: onGrid ? 0 : rRpm,
          gear: rc.reverse ? 1 : rc.gear,
          air: rc.air,
          pace: effPace,
          onGrid,
          dist,
          pan: clamp((dx * right.x + dy * right.y + dz * right.z) / Math.max(dist, 2), -1, 1) * 0.94,
          rearDot: rRearDot,
          env,
        });
      });
    }
    rivalAudio.commit();
  }

  /**
   * Tyre-slide measure for the sound, built like in the project the sound comes from: lateral
   * scrub + 0.82 x longitudinal slip per wheel, worst wheel wins.
   */
  private skidOf(c: Vehicle) {
    const V = c.speed;
    const R = c.cfg.wheelRadius;
    let tn = 0;
    if (!c.air) {
      for (const w of c.wheels) {
        const scrub = Math.abs(w.vlat) + 0.82 * Math.abs(w.omega * R - w.vlong);
        const sl = smoothstep(0.95, 6.9, scrub) * smoothstep(2.2, 8.3, V + Math.abs(w.omega) * 0.08);
        if (sl > tn) tn = sl;
      }
    }
    // rubber on tarmac squeals loudest; on gravel & snow keep crisp drift bite audible when sliding
    const grip = this.theme.snow ? 0.65 : this.theme.surface === "gravel" ? 0.85 : 1;
    return Math.min(1, tn * 0.74 * Math.min(1, V / 11) + (c.handbrake > 0.5 && V > 2.5 ? 0.34 : 0)) * grip;
  }

  // ------------------------------------------------------------------ rival rallycross

  /** Seven rivals (and tandem partner): Impreza, Celica GT-Four, Lancer Evo IX & Porsche. */
  private buildRivals() {
    if (this.race) return;
    this.rivalLooks = BOT_FLEET_PRESETS.slice(0, 7);
    for (const preset of this.rivalLooks) {
      const car = new Vehicle({ ...DEFAULT_CONFIG, ...this.theme.vehicle });
      const baseLineOff = this.theme.driver.lineOffset ?? DEFAULT_DRIVER.lineOffset;
      const driver = new DriftDriver({ ...DEFAULT_DRIVER, ...this.theme.driver, lineOffset: baseLineOff * this.roadScale });
      const rig = new CarRig(car.cfg, {
        design: preset.design,
        color: preset.livery.paintHex,
        metalness: preset.livery.paintMetalness,
        number: preset.livery.number,
        livery: preset.livery,
        rival: true,
      });
      rig.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.receiveShadow = true;
      });
      this.scene.add(rig.root, rig.blob);
      const emit = new SmokeEmitters();
      emit.style = this.emitters.style;
      this.rivals.push({ car, driver, rig, emit, land: 0 });
      this.backfire?.setRivalTip(this.rivals.length - 1, rig.exhaustTip);
    }
    this.race = new RaceManager(this.track, this.hf, [{ car: this.car, driver: this.driver }, ...this.rivals]);
    this.applyPace(this.pace);
  }

  get racing() {
    return this.raceOn;
  }

  /** Rival rallycross on / off: the field lines up on the grid, or you have the stage to yourself. */
  setRace(on: boolean) {
    if (on === this.raceOn) return;
    this.raceOn = on;
    this.director.crowded = on;
    if (on) this.buildRivals();
    else this.race?.release();
    for (const r of this.rivals) {
      r.rig.root.visible = on;
      r.rig.blob.visible = on;
    }
    this.setQuality(this.quality);
    this.restart();
  }

  /** places, lap and countdown for the display (null when not racing) */
  get raceInfo(): RaceInfo | null {
    return this.raceOn && this.race ? this.race.info : null;
  }

  // ------------------------------------------------------------------ Drive V2

  get isManual() {
    return this.manual;
  }

  /** hand the car to the keyboard Horizon Drive controller (true) or back to the autopilot (false) */
  setManual(on: boolean) {
    if (on === this.manual) return;
    this.manual = on;
    const car = this.car;
    car.handbrakeCmd = 0;
    this.applyPace(this.pace); // driving is always in real time
    this.applyDriveTrain();
    this.phaseKey = "";
    if (on) {
      this.horizonManual.syncFromVehicle(car);
    } else {
      // the autopilot needs to start on the stage, pointing the right way
      const q = this.track.query(car.x, car.z, this.tqM);
      // (handing over mid-slide at speed ends in the trees: the autopilot only takes a settled car)
      const lost = !isFinite(q.dist) || Math.abs(q.e) > this.track.halfWidth - 0.5 || Math.abs(wrapAngle(car.yaw - q.hdg)) > 0.5 || Math.abs(car.driftAngle) > 0.35 || car.u < 4 || car.air || car.reverse;
      car.reverse = false;
      if (lost) this.respawn();
      this.driver.reset();
    }
  }

  /**
   * Drive V2 was built around a rear-biased 4WD car. On the classic (rear-drive) stages the centre
   * coupling engages while you drive, so full throttle on a key does not simply spin the car.
   */
  private applyDriveTrain() {
    const base = this.theme.vehicle.awd ?? 0;
    this.car.cfg.awd = this.manual ? Math.max(base, 0.3) : base;
  }

  /** put the car back on the stage centre line at its current position, facing the right way */
  respawn() {
    const car = this.car;
    const q = this.track.query(car.x, car.z, this.tqM);
    const s = isFinite(q.dist) && q.dist < 80 ? q.s : this.driver.s;
    const p = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    this.track.pointAt(s, p);
    this.marks.cut(car);
    car.reset(p.x, p.z, p.hdg, 6, this.hf);
    this.horizonManual.syncFromVehicle(car);
    this.cockpitInit = false;
    this.lastLand = car.landCount;
    this.emitters.reset();
    this.director.snap();
    this.director2.snap();
    this.v2HavePrev = false;
  }

  private rearWheelSpeed(c: Vehicle): number {
    const wRear = (Math.abs(c.wheels[2].omega) + Math.abs(c.wheels[3].omega)) * 0.5;
    return wRear * c.cfg.wheelRadius;
  }

  get telemetry(): Telemetry {
    const c = this.car;
    return {
      kmh: this.rearWheelSpeed(c) * 3.6,
      gear: c.reverse ? "R" : String(c.gear),
      grime: this.carGrime?.grime ?? 0,
      splash: this.carGrime?.splashPulse ?? 0,
      drift: c.driftAngle,
    };
  }

  /**
   * Car vs. world: three circles along the car's length against trunks, rocks, fences, rails and
   * walls. Penetration is pushed out and a rigid-body impulse (restitution + Coulomb scrape friction)
   * is applied at the contact point, so a hit on a front corner spins the car like it should.
   */
  private collide() {
    const col = this.world.colliders;
    const car = this.car;
    const maxDv = resolveVehicleWorldCollision(car, col, this.contacts, car.prevX, car.prevZ);
    if (maxDv > 1.5 && this.crashCool <= 0) {
      const k = Math.min(1, maxDv / 16);
      this.director.kick(k);
      this.director2.kick(k);
      this.emitters.burst(this.smoke, car, k * 0.6);
      this.crashCool = 0.25;
      this.thud = true;
    }
  }

  /**
   * Pace of the car and its driver: N physics steps per rendered frame. The car runs the same
   * line through the same physics, N times as fast on the clock — it covers the ground N times
   * faster and every steering / throttle reaction comes N times quicker. The world around it
   * (crowd, flags, snowfall, the drift of smoke and dust) stays in real time.
   */
  setPace(n: number) {
    this.applyPace(n);
    this.setQuality(this.quality);
  }

  get currentPace() {
    return this.pace;
  }

  private applyPace(n: number) {
    this.pace = clamp(n, 1, 3);
    const eff = this.manual ? 1 : this.pace;
    this.director.pace = eff;
    this.director2.pace = eff;
    this.driver.cfg.sawRate = 1 / eff;
    for (const r of this.rivals) r.driver.cfg.sawRate = 1 / eff;
  }

  get stage(): StageId {
    return this.theme.id;
  }

  get snow(): boolean {
    return !!this.theme.snow;
  }

  get smokeStyle(): SmokeStyle {
    return this.smoke.style;
  }

  get design(): CarDesign {
    return this.carDesign;
  }

  get palette(): ColorStyleId {
    return this.colorStyle;
  }

  get version(): ZipVisualVersion {
    return this.visualVersion;
  }

  private resolveColorAtmosphere(id: ColorStyleId): {
    atmo: Atmosphere;
    grade: { shadowTint: [number, number, number]; highlightTint: [number, number, number]; contrast: number; sunVeil: number };
  } {
    const preset = COLOR_STYLES[id] ?? COLOR_STYLES.blue;
    const zipAtmoKind =
      this.hdriMode === "composition" || this.hdriMode === "recreation"
        ? this.hdriMode
        : this.theme.customWorld === "composition" || this.theme.customWorld === "recreation"
          ? this.theme.customWorld
          : null;
    const base =
      id === "blue" && zipAtmoKind
        ? getZipStageAtmosphere(zipAtmoKind, this.visualVersion, !!this.theme.snow)
        : (this.theme.customWorld === "ouninZip" || this.theme.customWorld === "meadow") && id === "blue"
          ? this.theme.atmosphere
          : preset.atmosphere;
    if (this.nightOn) {
      // Deep velvet midnight rally atmosphere: crisp indigo moonlight rim so terrain/trees read subtly
      // while car WRC LED pods, warm halogen beams, ruby tail-lights & amber stage lamps steal the show!
      const nightAtmo: Atmosphere = {
        ...base,
        sunElevation: 32,
        sunAzimuth: this.theme.atmosphere.sunAzimuth,
        sunColor: [0.34, 0.46, 0.72],
        sunIntensity: this.theme.snow ? 0.52 : 0.34,
        hemiIntensity: this.theme.snow ? 0.30 : 0.20,
        hemiSky: [0.10, 0.16, 0.32],
        hemiGround: [0.035, 0.040, 0.058],
        fogColor: [0.022, 0.032, 0.062],
        horizonColor: [0.045, 0.068, 0.125],
        sunFogColor: [0.14, 0.20, 0.36],
        fogDensity: this.theme.wet ? 0.00145 : 0.00115,
        zenith: [0.006, 0.011, 0.028],
        mid: [0.018, 0.030, 0.068],
        warmth: 0.08,
        cloudCover: 0.72,
        exposure: this.theme.snow ? 0.96 : 1.05,
        envIntensity: this.theme.wet ? 0.32 : 0.20,
        hazeStrength: 0.38,
        saturation: 1.18,
      };
      return {
        atmo: nightAtmo,
        grade: {
          shadowTint: [0.88, 0.93, 1.10],
          highlightTint: [1.02, 1.00, 0.98],
          contrast: 0.34,
          sunVeil: 0.0,
        },
      };
    }

    const atmo: Atmosphere = {
      ...base,
      sunAzimuth: this.theme.atmosphere.sunAzimuth,
      cloudCover: this.theme.wet ? Math.min(base.cloudCover, 0.36) : base.cloudCover,
      envIntensity: this.theme.wet ? Math.max(base.envIntensity, 1.18) : base.envIntensity,
      hazeStrength: this.theme.wet ? Math.max(base.hazeStrength ?? 0.72, 0.90) : base.hazeStrength,
      exposure: this.theme.snow
        ? this.theme.customWorld === "composition"
          ? base.exposure
          : base.exposure * 0.78
        : this.theme.wet
          ? base.exposure * 0.94
          : base.exposure,
      fogDensity: this.theme.snow
        ? Math.max(base.fogDensity, 0.00046)
        : this.theme.wet
          ? Math.max(base.fogDensity, 0.00052)
          : base.fogDensity,
    };
    const baseContrast =
      this.theme.customWorld === "recreation" && id === "blue" && this.visualVersion === "legacy"
        ? 0.08
        : preset.contrast;
    return {
      atmo,
      grade: {
        shadowTint: preset.shadowTint,
        highlightTint: preset.highlightTint,
        contrast: this.theme.wet ? baseContrast * 1.05 : baseContrast,
        sunVeil: preset.sunVeil,
      },
    };
  }

  private resolveEffectiveHdri(): EffectiveHdriMode {
    if (this.hdriMode !== "auto") return this.hdriMode;
    if (this.theme.customWorld === "composition") return "composition";
    if (this.theme.customWorld === "recreation") return "recreation";
    return "procedural";
  }

  private resolvePostVisualMode(): PostVisualMode {
    if (this.nightOn || this.visualVersion !== "zip" || this.colorStyle !== "blue") {
      return "default";
    }
    const eff = this.resolveEffectiveHdri();
    if (this.theme.customWorld === "recreation" || eff === "recreation") return "rec_zip";
    if (this.theme.customWorld === "composition" || eff === "composition") return "comp_zip";
    return "default";
  }

  private applyResolvedAtmosphere() {
    const { atmo, grade } = this.resolveColorAtmosphere(this.colorStyle);
    this.env.setVisualVersion(this.visualVersion);
    this.env.applyAtmosphere(atmo, this.nightOn);
    this.renderer.toneMappingExposure = atmo.exposure;
    this.smoke.syncAtmosphere();
    this.smoke.setNight(this.nightOn, clamp(this.car.brake * 1.35 + this.car.handbrake * 0.9, 0, 1));
    this.wetOverlay?.syncAtmosphere(atmo);
    this.waterSplash?.syncAtmosphere(atmo);
    this.dryDirtOverlay?.syncAtmosphere(atmo);
    this.dryDirtRoost?.syncAtmosphere();
    this.post.setAtmosphere(SUN_DIR, FOG_COLOR, SUN_FOG_COLOR, ATMOS_STATE.hazeStrength, ATMOS_STATE.saturation, grade);
    this.post.setVisualMode(this.resolvePostVisualMode());
    this.post.setNight(this.nightOn);
    this.nightRig?.setEnabled(this.nightOn);
    this.vista?.syncAtmosphere(this.nightOn);
    this.backfire?.setNight(this.nightOn);
    this.liveCrowd?.setNight(this.nightOn);
    this.skyBirds?.setNight(this.nightOn);
    this.world?.setNight?.(this.nightOn);
    this.world?.setVisualVersion?.(this.visualVersion);
  }

  /** Instant live switch between original Zip ("zip") and Legacy ("legacy") lighting, textures & grade. */
  setVisualVersion(ver: ZipVisualVersion) {
    if (ver === this.visualVersion) return;
    this.visualVersion = ver;
    this.applyResolvedAtmosphere();
  }

  /** Instant live toggle between Day and Night Rally mode without reloading the stage. */
  setNight(on: boolean) {
    if (on === this.nightOn) return;
    this.nightOn = on;
    if (on) this.ensureNightRig();
    this.applyResolvedAtmosphere();
  }

  /** Instant live toggle for the layered atmospheric distant mountain & foothill vista. */
  setVista(on: boolean) {
    this.vistaOn = on;
    this.vista?.setEnabled(on);
  }

  get treeStyle(): TreeStyleMode {
    return this.treeStyleMode;
  }

  get watercolorTrees(): boolean {
    return this.treeStyleMode !== "natural";
  }

  /** Instant live switch between Natural, Natural × Watercolor, and Watercolor trees across all stages. */
  setTreeStyle(mode: TreeStyleMode) {
    this.treeStyleMode = mode;
    WATERCOLOR_TREES.value = treeStyleToFactor(mode);
  }

  /** Instant live toggle between natural 3D trees and painterly watercolor-wash trees across all stages. */
  setWatercolorTrees(on: boolean | TreeStyleMode) {
    const mode: TreeStyleMode = on === "watercolor" || on === true ? "watercolor" : on === "hybrid" ? "hybrid" : "natural";
    this.setTreeStyle(mode);
  }

  /** Rinse accumulated mud / dust / snow grime off the car body. */
  washCar() {
    this.carGrime?.reset();
  }

  /** Switch live between Art of Rally color palettes & lighting styles without reloading the stage. */
  setColorStyle(id: ColorStyleId) {
    if (id === this.colorStyle) return;
    this.colorStyle = id;
    this.applyResolvedAtmosphere();
  }

  /** Switch live between Auto (Map HDRI), Composition HDRI (sky.jpg), Recreation HDRI, and Procedural Sky. */
  setHdriMode(mode: HdriMode) {
    if (mode === this.hdriMode) return;
    this.hdriMode = mode;
    const eff = this.resolveEffectiveHdri();
    if (eff === "composition" && !getCompositionSky()) {
      void preloadCompositionSky().then((tex) => {
        if (this.disposed) return;
        if (this.resolveEffectiveHdri() === "composition") {
          this.env.setHdriMode("composition", tex, this.nightOn);
          this.applyResolvedAtmosphere();
        }
      });
      return;
    }
    this.env.setHdriMode(eff, getCompositionSky(), this.nightOn);
    this.applyResolvedAtmosphere();
  }

  /** Instant live toggle for PlayStation 1 / Easy Delivery Co. 240p Bayer-dithered filter mode. */
  setPs1Mode(on: boolean) {
    if (on === this.ps1Mode) return;
    this.ps1Mode = on;
    this.post?.setPs1Mode(on);
  }

  private rebuildPlayerRig(design: CarDesign) {
    if (this.disposed) return;
    if (this.eye?.parent) this.eye.parent.remove(this.eye);
    this.scene.remove(this.rig.root, this.rig.blob);
    this.rig.dispose();

    const nextRig = new CarRig(this.car.cfg, {
      design,
      ...this.carLookOpts,
    });
    nextRig.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = true;
    });
    if (this.eye) nextRig.root.add(this.eye);
    this.scene.add(nextRig.root, nextRig.blob);
    this.rig = nextRig;
    this.carGrime?.bindCarRoot(nextRig.root);
    this.backfire?.setPlayerTip(nextRig.exhaustTip);
    this.nightRig?.setPlayerDesign(design);
    this.rig.update(this.car, this.time);
    this.rig.setCockpit(!this.usePoseCam && !this.v2Active && this.director.shot === "cockpit" && this.cockpitStyle === "car");
  }

  /** Switch live between player car body & wheel designs while preserving the multi-model, multi-vinyl rival fleet. */
  setCarDesign(design: CarDesign) {
    if (design === this.carDesign) return;
    this.carDesign = design;
    if (design === "celica" && !isCelicaLoaded()) {
      void preloadCelicaGlb().then(() => {
        if (!this.disposed && this.carDesign === "celica") {
          this.rebuildPlayerRig("celica");
        }
      });
    }
    if (isCustomGlbCarId(design) && !isCustomGlbLoaded(design)) {
      void preloadCustomGlb(design).then(() => {
        if (!this.disposed && this.carDesign === design) {
          this.rebuildPlayerRig(design);
        }
      });
    }
    this.rebuildPlayerRig(design);
  }

  /** White tyre smoke or tan gravel dust. Existing particles are cleared so the two never mix. */
  setSmokeStyle(style: SmokeStyle) {
    if (style === this.smoke.style) return;
    this.smoke.clear();
    this.smoke.setStyle(style);
    this.smoke.syncAtmosphere();
    this.emitters.style = style;
    this.emitters.reset();
    for (const r of this.rivals) {
      r.emit.style = style;
      r.emit.reset();
    }
  }

  /** Switch live drift smoke shader: Fluid Vape, Fluid Vape V2, Chimera Soft, Chimera 3D (4tGfDW), Billow 3D (4dK3zc), or Classic. */
  setSmokeShaderMode(mode: SmokeShaderMode) {
    this.smoke.setShaderMode(mode);
  }

  /** Re-prewarm upcoming co-driver pacenotes (e.g. after switching TTS language). */
  prewarmPacenotes() {
    if (this.pacenotes?.notes.length) {
      coDriverAudio.prewarm(this.pacenotes.notes, 0);
    }
  }

  /** Landing screen-shake gain: 0 off, 1 realistic, >1 heavy. */
  setShake(gain: number) {
    this.director.shakeGain = gain;
    this.director2.shaker.level = gain;
  }

  setQuality(q: Quality) {
    this.quality = q;
    const p = QUALITY[q];
    this.env.setShadowMapSize(this.isSoftGl ? Math.min(p.shadow, 1024) : p.shadow);
    // (a faster car lays its trail over more road per second: keep the plume from thinning out)
    // eight cars share one particle pool: each one lays a lighter (but denser-looking) trail
    this.emitters.maxRate = 300 * p.rate * Math.sqrt(this.pace) * (this.raceOn ? 0.55 : 1);
    this.emitters.densityScale = p.dens;
    for (const r of this.rivals) {
      r.emit.maxRate = 300 * p.rate * Math.sqrt(this.pace) * 0.3;
      r.emit.densityScale = p.dens;
    }
    this.pixelScale = 1;
    this.applySize();
  }

  restart(warp = 0) {
    const p = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    this.track.pointAt(0, p);
    this.car.reset(p.x, p.z, p.hdg, 18, this.hf);
    if (this.raceOn && this.race) {
      this.race.grid();
      for (const r of this.rivals) {
        r.emit.reset();
        r.land = r.car.landCount;
      }
    }
    this.lastLand = this.car.landCount;
    this.driver.reset();
    this.smoke.clear();
    this.smoke.time = 0;
    this.emitters.reset();
    this.marks.reset();
    this.backfire?.clear();
    this.carGrime?.reset();
    driveAudio.grid();
    this.director.reset();
    this.director2.reset();
    this.v2HavePrev = false;
    this.horizonManual.syncFromVehicle(this.car);
    this.post.restartFade();
    this.time = 0;
    this.phaseKey = "";
    this.pacenotes?.reset();
    this.lastPacenoteSig = "";
    coDriverAudio.stop();
    if (this.pacenotes?.notes.length) {
      coDriverAudio.prewarm(this.pacenotes.notes, 0);
    }
    const step = 1 / 60;
    for (let t = 0; t < warp; t += step) this.simulate(step, false);
    this.rig.update(this.car, this.time);
    const isCockpit = !this.usePoseCam && !this.v2Active && this.director.shot === "cockpit";
    if (isCockpit && !this.horizonCockpit) this.ensureHorizonCockpit();
    this.cockpitInit = false;
    if (this.horizonCockpit) {
      this.horizonCockpit.setVisible(isCockpit);
      this.syncCockpitHost(0.016, true);
    }
    if (this.raceOn) for (const r of this.rivals) r.rig.update(r.car, this.time);
    this.updateCamera(0.016);
    this.skyBirds?.update(0.016, this.time, this.car.x, this.car.rootY, this.car.z);
    this.smoke.update(this.camera);
  }

  resize() {
    this.w = Math.max(2, this.canvas.clientWidth || window.innerWidth);
    this.h = Math.max(2, this.canvas.clientHeight || window.innerHeight);
    this.applySize();
  }

  private applySize() {
    if (!this.post) return;
    const p = QUALITY[this.quality];
    const prCap = this.isSoftGl ? Math.min(p.pr, 1) : p.pr;
    const pr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, prCap) * this.pixelScale);
    const msaa = this.isSoftGl ? 0 : p.msaa;
    const smokeScale = this.isSoftGl ? Math.min(p.smokeScale, 0.40) : p.smokeScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    this.post.setQuality({ smokeScale, bloom: p.bloom, msaa }, this.w, this.h, pr);
  }

  private simulate(dt: number, emit = true) {
    void emit;
    const n = this.manual ? 1 : this.pace;
    const steps = Math.max(1, Math.ceil(n));
    const simDt = (dt * n) / steps;
    const smokeDt = dt / steps;
    this.crashCool -= dt;
    const race = this.raceOn ? this.race : null;
    if (race) {
      race.tick(dt);
      if (race.wantRestart) {
        this.restart();
        return;
      }
    }
    const hold = !!race && race.state === "grid"; // on the grid, waiting for the lights
    for (let i = 0; i < steps; i++) {
      this.smoke.time += smokeDt;
      if (hold) continue;
      if (race) race.pre(simDt, this.manual);
      this.driver.update(simDt, this.car, this.track);
      if (this.manual) {
        // Horizon Drive manual driving dynamics (auto driving below remains completely unchanged)
        this.horizonManual.step(simDt, this.input, this.car, this.hf);
        this.collide();
        this.horizonManual.syncAfterCollide(this.car);
      } else {
        this.car.step(simDt, this.hf);
        if (!race) this.collide();
        // watchdog: an autopilot that has left the road for good is put back on it
        // (in a race the race manager looks after every car, this one included)
        if (!race && Math.abs(this.driver.e) > this.track.halfWidth + this.track.shoulder + 6) this.offT += simDt;
        else this.offT = 0;
        if (this.offT > 2.5) {
          this.respawn();
          this.driver.reset();
          this.offT = 0;
        }
      }
      if (race) {
        race.stepRivals(simDt);
        const hit = race.resolve(this.world.colliders, this.manual);
        if (this.manual) this.horizonManual.syncAfterCollide(this.car);
        if (hit > 0.1 && this.crashCool <= 0) {
          // door-banging: the camera takes the knock
          this.director.kick(hit * 0.8);
          this.director2.kick(hit * 0.8);
          this.emitters.burst(this.smoke, this.car, hit * 0.5);
          this.crashCool = 0.3;
          this.thud = true;
        }
        race.post(simDt, this.manual);
        if (race.hero.teleported) {
          this.lastLand = this.car.landCount;
          this.emitters.reset();
          this.marks.reset();
          this.director.snap();
          this.director2.snap();
          this.v2HavePrev = false;
        }
        for (const r of this.rivals) {
          if (race.racers[this.rivals.indexOf(r) + 1].teleported) {
            r.emit.reset();
            r.land = r.car.landCount;
          }
          if (r.car.landCount !== r.land) {
            r.land = r.car.landCount;
            const rk = Math.min(1, -r.car.landImpact / 6) * 0.7;
            r.emit.burst(this.smoke, r.car, rk);
            this.waterSplash?.burst(r.car, rk * 0.8);
            this.dryDirtRoost?.burst(r.car, rk * 0.75);
          }
          r.emit.update(this.smoke, r.car, smokeDt);
          this.waterSplash?.emitForCar(r.car, smokeDt, undefined, 0.45, false);
          this.dryDirtRoost?.emitForCar(r.car, smokeDt, 0.45);
        }
      } else if (this.poseMode === "tandem" && this.rivals[0]) {
        const p = this.rivals[0];
        p.driver.update(simDt, p.car, this.track);
        p.car.step(simDt, this.hf);
        resolveCarPairCollision(this.car, p.car);
        resolveVehicleWorldCollision(p.car, this.world.colliders, this.contacts, p.car.prevX, p.car.prevZ);
        resolveVehicleWorldCollision(this.car, this.world.colliders, this.contacts, this.car.prevX, this.car.prevZ);
        if (this.manual) this.horizonManual.syncAfterCollide(this.car);
        if (p.car.landCount !== p.land) {
          p.land = p.car.landCount;
          const pk = Math.min(1, -p.car.landImpact / 6) * 0.7;
          p.emit.burst(this.smoke, p.car, pk);
          this.waterSplash?.burst(p.car, pk, this.wetOverlay ?? undefined);
          this.dryDirtRoost?.burst(p.car, pk);
        }
        p.emit.update(this.smoke, p.car, smokeDt);
        this.waterSplash?.emitForCar(p.car, smokeDt, this.wetOverlay ?? undefined, 0.85, false);
        this.dryDirtRoost?.emitForCar(p.car, smokeDt, 0.8);
        this.marks.update(p.car);
      }
      if (this.car.landCount !== this.lastLand) {
        this.lastLand = this.car.landCount;
        const k = Math.min(1, -this.car.landImpact / 6);
        if (k > 0.25) this.thud = true;
        this.emitters.burst(this.smoke, this.car, k);
        this.waterSplash?.burst(this.car, Math.max(0.45, k * 1.15), this.wetOverlay ?? undefined);
        this.dryDirtRoost?.burst(this.car, Math.max(0.35, k));
        this.director.kick(k);
        this.director2.kick(Math.min(1, Math.max(0, (-this.car.landImpact - 0.6) / 5.4)));
      }
      this.emitters.update(this.smoke, this.car, smokeDt);
      this.waterSplash?.emitForCar(this.car, smokeDt, this.wetOverlay ?? undefined, 1.0, true);
      this.dryDirtRoost?.emitForCar(this.car, smokeDt, 1.0);
      this.marks.update(this.car);
    }
    this.time += dt;

    // time until the next big crest, so the director can get into position for the jump
    const jumps = this.track.jumps;
    let tJump = 99;
    this.track.query(this.car.x, this.car.z, this.tq);
    this.director.carS = this.tq.s;
    if (jumps.length) {
      const L = this.track.length;
      let best = Infinity;
      for (let i = 0; i < jumps.length; i++) {
        let d = jumps[i].s - this.tq.s;
        if (d < -6) d += L;
        if (d < best) best = d;
      }
      tJump = best / Math.max(this.car.speed, 5) / (this.manual ? 1 : this.pace); // seconds on the clock
    }
    this.director.jumpIn = tJump;
  }

  private frame(dt: number) {
    this.simulate(dt);
    this.rig.update(this.car, this.time);
    const soloTandem = !this.raceOn && this.poseMode === "tandem" && !!this.rivals[0];
    if (this.raceOn) for (const r of this.rivals) r.rig.update(r.car, this.time);
    else if (soloTandem) this.rivals[0].rig.update(this.rivals[0].car, this.time);
    const isCockpit = !this.usePoseCam && !this.v2Active && this.director.shot === "cockpit";
    if (isCockpit && !this.horizonCockpit) this.ensureHorizonCockpit();
    if (this.horizonCockpit) {
      this.horizonCockpit.setVisible(isCockpit);
      if (isCockpit) {
        this.camera.layers.enable(2);
        this.syncCockpitHost(dt, false);
        const hPose = this.manual ? this.horizonManual.cockpitPose : { pitch: 0, roll: 0, heave: 0 };
        const rearSpd = this.rearWheelSpeed(this.car);
        this.horizonCockpit.update({
          dt,
          realDt: dt,
          elapsed: this.time,
          forwardSpeed: this.car.u,
          speed: rearSpd,
          steerAngle: this.car.steerAngle,
          rpm: this.car.rpm,
          gear: this.car.reverse ? "R" : this.car.gear,
          distanceM: this.driver.s,
          braking: this.car.brake > 0.08,
          handbrake: this.car.handbrake > 0.35,
          isManual: this.manual,
          headlights: this.nightOn,
          nightMix: this.nightOn ? 1 : 0,
          bodyPitch: hPose.pitch * 0.4,
          bodyRoll: hPose.roll * 0.4,
          bodyHeave: hPose.heave * 0.4,
        });
      } else {
        this.camera.layers.disable(2);
      }
    }
    this.rig.root.visible = !(isCockpit && this.cockpitStyle === "horizon");
    this.rig.setCockpit(isCockpit && this.cockpitStyle === "car");
    coDriverAudio.setInterior(isCockpit);
    if (this.pacenotes) {
      if (this.raceOn && this.race?.state === "grid") {
        if (this.lastPacenoteSig !== "grid") {
          this.lastPacenoteSig = "grid";
          this.cb.onPacenote?.({ active: null, upcoming: [], distanceM: 0 });
        }
      } else {
        const pn = this.pacenotes.update(this.tq.s, this.car.speed, (ev, idx) => {
          coDriverAudio.speak(ev);
          coDriverAudio.prewarm(this.pacenotes.notes, idx + 1);
        });
        const sig = `${pn.active?.id ?? -1}:${Math.floor(pn.distanceM / 5)}:${pn.upcoming[0]?.id ?? -1}`;
        if (sig !== this.lastPacenoteSig) {
          this.lastPacenoteSig = sig;
          this.cb.onPacenote?.(pn);
        }
      }
    }
    this.smoke.setNight(this.nightOn, clamp(this.car.brake * 1.35 + this.car.handbrake * 0.9, 0, 1));
    if (!this.usePoseCam && !this.v2Active && this.director.shot === "chase") {
      this.smoke.setNearFade(2.4, 5.2, 0.25);
    } else if (isCockpit) {
      this.smoke.setNearFade(1.8, 4.4, 0.08);
    } else {
      this.smoke.setNearFade(0, 0, 1);
    }
    const carN = this.raceOn ? 1 + this.rivals.length : soloTandem ? 2 : 1;
    this.smoke.setCar(0, this.car.x, this.car.rootY, this.car.z, this.car.yaw);
    this.waterSplash?.setCar(0, this.car.x, this.car.rootY, this.car.z, this.car.yaw);
    if (this.raceOn) {
      for (let i = 0; i < this.rivals.length; i++) {
        const rc = this.rivals[i].car;
        this.smoke.setCar(i + 1, rc.x, rc.rootY, rc.z, rc.yaw);
        this.waterSplash?.setCar(i + 1, rc.x, rc.rootY, rc.z, rc.yaw);
      }
    } else if (soloTandem) {
      const pc = this.rivals[0].car;
      this.smoke.setCar(1, pc.x, pc.rootY, pc.z, pc.yaw);
      this.waterSplash?.setCar(1, pc.x, pc.rootY, pc.z, pc.yaw);
    }
    this.smoke.setCarCount(carN);
    this.waterSplash?.setCarCount(carN);
    this.wetOverlay?.update(this.time);
    this.waterSplash?.update(dt);
    this.dryDirtRoost?.update(dt);

    const eAbsNorm = Math.abs(this.driver.e) / Math.max(this.track.halfWidth, 1);
    if (this.carGrime) {
      this.carGrime.group.visible = !isCockpit;
      this.carGrime.update(dt, this.car, eAbsNorm, isCockpit);
    }
    const audioFire = driveAudio.state.fire > 0;
    this.backfire?.update(dt, this.car, this.rivals, this.raceOn, soloTandem, this.hf, audioFire);
    this.updateCamera(dt);
    this.vista?.update(this.camera);
    const countdownSec =
      this.raceOn && this.race && this.race.state === "grid" ? Math.max(0, this.race.countdown) : undefined;
    this.liveCrowd?.update(
      this.time,
      dt,
      this.car.x,
      this.car.z,
      this.camera.position.x,
      this.camera.position.z,
      countdownSec
    );
    this.skyBirds?.update(dt, this.time, this.car.x, this.car.rootY, this.car.z);
    this.nightRig?.update(this.time, this.camera, this.car, this.rivals, this.raceOn, soloTandem, this.hf);
    this.smoke.update(this.camera);

    // a rival sitting right on the lens (chase view in a pack) is not drawn
    // level of detail by size on screen (distance x lens): simpler trees further out, and rival
    // cars that are small on screen are drawn without their cabin and hub parts
    const fovK = Math.max(0.08, Math.tan((this.camera.fov * Math.PI) / 360) / 0.4663);
    this.world.lod?.(this.camera.position, fovK);
    if (this.raceOn) {
      const cp = this.camera.position;
      for (const r of this.rivals) {
        const dx = r.car.x - cp.x;
        const dy = r.car.rootY + 0.7 - cp.y;
        const dz = r.car.z - cp.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        r.rig.root.visible = d2 > 7.3;
        r.rig.setDetail(Math.sqrt(d2) * fovK < 42);
      }
    }

    this.feedAudio();

    // lighting follows the action (texel-snapped)
    this.shadowCenter.set(this.car.x, this.car.rootY, this.car.z);
    this.env.updateShadow(this.shadowCenter);
    this.env.update(this.camera, this.time);
    this.world.timeUniform.value = this.time;
    this.world.update?.(dt, this.time, this.car);
    this.snowfall?.update(this.camera, this.time, this.renderer.domElement.height);

    // sun veil + light shafts (Recreation Zip)
    this.camera.updateMatrixWorld();
    this.camera.getWorldDirection(this.facing);
    const facingDot = this.facing.dot(SUN_DIR);
    const k = Math.max(0, facingDot);
    let sunU = 0.5;
    let sunV = 0.5;
    let rayAmt = 0;
    if (facingDot > 0.01) {
      this.tmpV.copy(this.camera.position).addScaledVector(SUN_DIR, 1000).project(this.camera);
      if (
        Number.isFinite(this.tmpV.x) &&
        Number.isFinite(this.tmpV.y) &&
        Number.isFinite(this.tmpV.z) &&
        this.tmpV.z >= -1 &&
        this.tmpV.z <= 1
      ) {
        sunU = clamp(this.tmpV.x * 0.5 + 0.5, -2, 3);
        sunV = clamp(this.tmpV.y * 0.5 + 0.5, -2, 3);
        const offEdge = Math.max(0, -sunU, sunU - 1, -sunV, sunV - 1);
        const screenFade = 1 - smoothstep(0.0, 0.45, offEdge);
        rayAmt = clamp(smoothstep(0.05, 0.5, facingDot) * screenFade, 0, 1);
      }
    }
    this.post.setSunScreen(sunU, sunV, Math.pow(k, 6));
    this.post.setSunRays(sunU, sunV, rayAmt);

    if (this.usePoseCam) {
      this.post.setSpeedBlur(this.poseMode === "pan" ? 0.14 : 0);
      this.post.setPanBlur(this.posePan, this.poseMask, this.poseCenter);
    } else if (this.v2Active) {
      // v2: a radial blur pulse on impact + the pan streak; trees between lens and car dissolve
      this.post.setSpeedBlur(Math.min(1, this.director2.shaker.impulse * 0.9));
      this.v2Blur(dt);
    } else {
      this.post.setSpeedBlur(this.director.speedBlur);
      this.post.setPanBlur(this.director.panBlur, this.director.panMask, this.director.panCenter);
    }
    if (!isCockpit) {
      OCCLUSION.uOccCam.value.copy(this.camera.position);
      OCCLUSION.uOccCar.value.set(this.car.x, this.car.rootY + 0.8, this.car.z);
    } else {
      OCCLUSION.uOccCam.value.set(0, -1e5, 0);
      OCCLUSION.uOccCar.value.set(0, -1e5, 0);
    }
    this.reportPhase();
    this.post.render(dt);
    this.adapt(dt);
  }

  private reportPhase() {
    let ph = PHASE_LABELS[this.driver.phase];
    if (this.driver.phase === "sustained" && this.driver.sustainedTime > 3.2) ph = { index: 4, label: this.smoke.style === "dust" ? "Dust Expansion" : this.smoke.style === "snow" ? "Powder Expansion" : "Smoke Expansion" };
    if (this.manual) {
      const c = this.car;
      ph = { index: 0, label: c.reverse ? "Reverse" : c.handbrake > 0.4 && c.speed > 5 ? "Handbrake" : Math.abs(c.driftAngle) > 0.3 && c.speed > 8 ? "Drift" : "Horizon Drive" };
    }
    if (this.car.air && this.car.airT > 0.14 && this.car.lift > 0.12) ph = { index: 7, label: "Airborne" };
    const key = `${ph.index}:${ph.label}`;
    if (key !== this.phaseKey) {
      this.phaseKey = key;
      this.cb.onPhase?.(ph);
    }
  }

  /** Adaptive resolution: protect the frame rate on weaker GPUs. */
  private adapt(dt: number) {
    this.fpsEma += (1 / dt - this.fpsEma) * Math.min(1, dt * 2);
    if (this.fpsEma < 44) {
      this.lowT += dt;
      this.highT = 0;
    } else if (this.fpsEma > 57) {
      this.highT += dt;
      this.lowT = 0;
    } else {
      this.lowT = 0;
      this.highT = 0;
    }
    if (this.lowT > 2.2 && this.pixelScale > 0.55) {
      this.pixelScale = Math.max(0.55, this.pixelScale - 0.12);
      this.lowT = 0;
      this.applySize();
    } else if (this.highT > 7 && this.pixelScale < 1) {
      this.pixelScale = Math.min(1, this.pixelScale + 0.08);
      this.highT = 0;
      this.applySize();
    }
  }

  dispose(loseContext = false) {
    if (this.disposed) return;
    this.disposed = true;
    driveAudio.idle();
    rivalAudio.setActive(false);
    rivalAudio.silence();
    coDriverAudio.stop();
    this.stop();
    this.input.dispose();
    this.post?.dispose();
    this.snowfall?.dispose();
    this.wetOverlay?.dispose();
    this.waterSplash?.dispose();
    this.dryDirtOverlay?.dispose();
    this.dryDirtRoost?.dispose();
    this.nightRig?.dispose();
    this.vista?.dispose();
    this.backfire?.dispose();
    this.carGrime?.dispose();
    this.liveCrowd?.dispose();
    this.skyBirds?.dispose();
    this.smoke?.dispose();
    this.marks?.dispose();
    this.horizonCockpit?.dispose();
    this.rig?.dispose();
    for (const r of this.rivals) r.rig.dispose();
    this.world?.dispose();
    this.env?.dispose();
    this.renderer.dispose();
    if (loseContext) this.renderer.forceContextLoss();
  }

  get isDisposed() {
    return this.disposed;
  }
}
