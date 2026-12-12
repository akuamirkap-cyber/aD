import { useCallback, useEffect, useRef, useState } from "react";
import { driveAudio, type EngineId } from "./audio/driveAudio";
import { coDriverAudio } from "./audio/coDriverAudio";
import StartMenu, { type MenuSelection } from "./components/StartMenu";
import PeopleAssetsApp from "./peopleAssets/PeopleAssetsApp";
import type { MenuTheme } from "./menu/MenuShowroom";
import { CockpitWindshield, type WindshieldState } from "./components/CockpitWindshield";
import { PacenoteHud } from "./components/PacenoteHud";
import { MENU_CARS, type LiveryStyle } from "./menu/garageData";
import { preloadCelicaGlb } from "./sim/celicaCar";
import { preloadAllCustomGlbs } from "./sim/customGlbCars";
import { preloadRecreationAssets } from "./sim/meadowWorld/recreationAssets";
import { preloadCompositionAssets, preloadCompositionSky } from "./sim/compositionWorld/assets";
import { preloadRecreationZipAssets } from "./sim/recreationWorld/textures";
import { AOR_LEVELS, COLOR_STYLE_LIST, CamMode, CarDesign, CockpitStyle, ColorStyleId, HdriMode, PacenoteFrame, PacenoteLang, PhaseInfo, PoseMode, Quality, STAGES, Simulation, SmokeShaderMode, SmokeStyle, StageId, TreeStyleMode, WeatherMode, ZipVisualVersion, resolveTheme } from "./sim/Simulation";

const CAMS: { id: CamMode; key: string; label: string; title: string; sub: string }[] = [
  { id: "chase", key: "1", label: "Chase", title: "Chase camera — follows behind the car (1)", sub: "Behind the car" },
  { id: "cockpit", key: "2", label: "Cockpit", title: "Cockpit — driver's eye view (2)", sub: "Driver's eye" },
  { id: "cinematic", key: "3", label: "Cinematic", title: "Cinematic — automatic director cut (3)", sub: "Director cut" },
  { id: "cinematic2", key: "4", label: "Cine V2", title: "Cinematic V2 — trackside stations: spectator crane, jump cams, head-on, corner exits (4)", sub: "Director cut v2" },
  { id: "aor", key: "5", label: "Art of Rally", title: "Art of Rally isometric camera levels 1–8 ([ / ] to step height & distance) (5)", sub: "Isometric levels" },
];
const CAM_IDS: CamMode[] = CAMS.map((c) => c.id);
const POSES: { id: Exclude<PoseMode, "off">; key: string; label: string; title: string }[] = [
  { id: "jump", key: "6", label: "Jump Drift", title: "Pose 1: Sideways airborne crest jump + dust wall — press again to replay (6)" },
  { id: "pan", key: "7", label: "Panning", title: "Pose 2: Low telephoto high-speed drift with horizontal motion blur (7)" },
  { id: "tandem", key: "8", label: "Tandem", title: "Pose 3: High 3/4 wide sweeper tandem drift + massive smoke plume (8)" },
];

const QUALITIES: Quality[] = ["low", "medium", "high", "ultra"];
const SHAKES: { gain: number; label: string }[] = [
  { gain: 0, label: "Off" },
  { gain: 1, label: "Real" },
  { gain: 1.7, label: "Heavy" },
];

const BAR_H = "max(0px, calc((100vh - 100vw / 2.2) / 2))";

const params = new URLSearchParams(window.location.search);
const stageParam = params.get("stage");
const initialStage: StageId =
  stageParam === "apex" ||
  stageParam === "lakeland" ||
  stageParam === "apex2" ||
  stageParam === "ouninpohja" ||
  stageParam === "ounin_v3" ||
  stageParam === "ounin_stylized" ||
  stageParam === "ounin_grand" ||
  stageParam === "meadow_ridge" ||
  stageParam === "recreation" ||
  stageParam === "composition" ||
  stageParam === "composition_snow" ||
  stageParam === "composition_snow_v2"
    ? stageParam
    : "composition";
const STAGE_OPTIONS: { id: StageId; label: string }[] = [
  { id: "composition", label: "Composition Zip" },
  { id: "composition_snow", label: "Comp Snow Zip" },
  { id: "composition_snow_v2", label: "Comp Snow Zip V2" },
  { id: "recreation", label: "Recreation Zip" },
  { id: "meadow_ridge", label: "Meadow Ridge" },
  { id: "ouninpohja", label: "Ouninpohja" },
  { id: "ounin_v3", label: "Ouninpohja V3" },
  { id: "ounin_stylized", label: "Ounin Stylized" },
  { id: "ounin_grand", label: "Ounin × Stylized" },
  { id: "apex", label: "Apex" },
  { id: "lakeland", label: "Lakeland V2" },
  { id: "apex2", label: "Apex V2" },
];
const DRIVE_CODES = ["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const initialWeather: WeatherMode =
  params.get("snow") === "1"
    ? "snow"
    : params.get("wet") === "1"
      ? "wet"
      : params.get("dry2") === "1"
        ? "dry2"
        : initialStage === "composition_snow" || initialStage === "composition_snow_v2"
          ? "snow"
          : "dry";
const initialNight = params.get("night") === "1";
const wcParam = params.get("watercolor");
const initialTreeStyle: TreeStyleMode =
  wcParam === "1" || wcParam === "watercolor"
    ? "watercolor"
    : wcParam === "mix" || wcParam === "hybrid"
      ? "hybrid"
      : "natural";
const narrowParam = Number(params.get("narrow"));
const initialNarrowRoad = Number.isFinite(narrowParam) && narrowParam >= 20 && narrowParam <= 70;
const initialNarrowPct = initialNarrowRoad ? Math.round(narrowParam) : 35;
const smokeParam = params.get("smoke");
const smokeFxParam = params.get("smokefx");
const initialSmokeShader: SmokeShaderMode =
  smokeFxParam === "vape_fluid" || smokeFxParam === "vape_fluid_v2" || smokeFxParam === "classic" || smokeFxParam === "chimera" || smokeFxParam === "chimera_soft" || smokeFxParam === "volumetric"
    ? smokeFxParam
    : "vape_fluid";
const langParam = params.get("lang");
const initialPacenoteLang: PacenoteLang = langParam === "en" || langParam === "ja" ? langParam : "id";
const camParam = params.get("cam");
const qParam = params.get("q") as Quality | null;
const initialPs1 = params.get("ps1") === "1";
const hdriParam = params.get("hdri") ?? params.get("sky");
const initialHdriMode: HdriMode =
  hdriParam === "composition" || hdriParam === "recreation" || hdriParam === "procedural" ? hdriParam : "auto";
const verParam = params.get("ver");
const initialVisualVersion: ZipVisualVersion = verParam === "legacy" ? "legacy" : "zip";
const cockpitParam = params.get("cockpit");
const initialCockpitStyle: CockpitStyle = cockpitParam === "horizon" ? "horizon" : "car";

function Segmented<T extends string | number>({ value, options, onChange, title }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; title: string }) {
  return (
    <div title={title} className="flex items-center rounded-full border border-white/10 bg-white/[0.04] p-0.5">
      {options.map((o) => (
        <button
          key={String(o.id)}
          onClick={() => onChange(o.id)}
          className={`h-6 whitespace-nowrap rounded-full px-2.5 text-[9.5px] font-medium uppercase tracking-[0.18em] transition-colors ${
            value === o.id ? "bg-white text-black" : "text-white/55 hover:text-white"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const skipMenu =
  params.get("play") === "1" ||
  params.get("start") === "1" ||
  params.get("game") === "1" ||
  params.get("drive") === "1" ||
  params.get("still") === "1" ||
  !!stageParam;

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<Simulation | null>(null);
  const [screen, setScreen] = useState<"menu" | "game" | "people">(skipMenu ? "game" : "menu");
  const [selectedCarId, setSelectedCarId] = useState<string>(MENU_CARS[0].id);
  const [selectedLiveryId, setSelectedLiveryId] = useState<number>(MENU_CARS[0].liveries[0].id);
  const [carDesign, setCarDesign] = useState<CarDesign>(MENU_CARS[0].defaultDesign);
  const [carLook, setCarLook] = useState<{ paint?: number; paintMetalness?: number; carNumber?: string; livery?: LiveryStyle }>(() => {
    const l = MENU_CARS[0].liveries[0];
    return {
      paint: l.paintHex,
      paintMetalness: l.paintMetalness,
      carNumber: l.number,
      livery: l,
    };
  });
  const [stage, setStage] = useState<StageId>(initialStage);
  const [menuTheme, setMenuTheme] = useState<MenuTheme>("sakura");
  const [weather, setWeather] = useState<WeatherMode>(initialWeather);
  const [night, setNight] = useState<boolean>(initialNight);
  const snow = weather === "snow";
  const wet = weather === "wet";
  const dry2 = weather === "dry2";
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<CamMode>(camParam && (CAM_IDS as string[]).includes(camParam) ? (camParam as CamMode) : "cinematic");
  const [shot, setShot] = useState("Wide Cinematic");
  const [quality, setQuality] = useState<Quality>(qParam && QUALITIES.includes(qParam) ? qParam : "high");
  const [smoke, setSmoke] = useState<SmokeStyle>(
    smokeParam === "smoke" || smokeParam === "dust" || smokeParam === "snow" || smokeParam === "spray"
      ? smokeParam
      : resolveTheme(initialStage, initialWeather === "snow", initialWeather === "wet", initialWeather === "dry2").defaultSmoke
  );
  const [smokeShader, setSmokeShader] = useState<SmokeShaderMode>(initialSmokeShader);
  const [shake, setShake] = useState(1);
  const [pace, setPace] = useState(() => {
    const v = Number(params.get("pace"));
    return v === 1 || v === 1.5 || v === 2 || v === 3 ? v : 1;
  });
  const [manual, setManual] = useState(params.get("drive") === "1");
  const [tele, setTele] = useState({ kmh: 0, gear: "1" });
  const [race, setRace] = useState(params.get("race") === "1");
  const [soundOn, setSoundOn] = useState(params.get("sound") !== "0");
  const [soundLive, setSoundLive] = useState(false);
  const [pacenoteOn, setPacenoteOn] = useState(params.get("codriver") !== "0");
  const [pacenoteLang, setPacenoteLang] = useState<PacenoteLang>(initialPacenoteLang);
  const [pacenoteFrame, setPacenoteFrame] = useState<PacenoteFrame>({ active: null, upcoming: [], distanceM: 0 });
  const [coDriverSpeaking, setCoDriverSpeaking] = useState(false);
  const [coDriverError, setCoDriverError] = useState<string | null>(null);
  const [engine, setEngine] = useState<EngineId>("s55");
  const [passTail, setPassTail] = useState<number>(() => {
    const p = Number(params.get("passtail"));
    return Number.isFinite(p) && p >= 0 && p <= 60 ? Math.round(p) : 20;
  });
  const [ri, setRi] = useState<{ state: string; count: number; pos: number; total: number; lap: number; laps: number; finishPos: number } | null>(null);
  const [flash, setFlash] = useState<{ dir: number; pos: number; key: number } | null>(null);
  const [phase, setPhase] = useState<PhaseInfo>({ index: 1, label: "Approach" });
  const [phaseKey, setPhaseKey] = useState(0);
  const [ui, setUi] = useState(true);
  const [bars, setBars] = useState(false);
  const [aorLevel, setAorLevel] = useState(3);
  const [aorRot, setAorRot] = useState(85);
  const [aorFov, setAorFov] = useState(42);
  const [colorStyle, setColorStyle] = useState<ColorStyleId>("blue");
  const [hdriMode, setHdriMode] = useState<HdriMode>(initialHdriMode);
  const [visualVersion, setVisualVersion] = useState<ZipVisualVersion>(initialVisualVersion);
  const [ps1Mode, setPs1Mode] = useState<boolean>(initialPs1);
  const [pose, setPose] = useState<PoseMode>("off");
  const [poseCustomCam, setPoseCustomCam] = useState(false);
  const [vista, setVista] = useState(params.get("vista") !== "0");
  const [treeStyle, setTreeStyle] = useState<TreeStyleMode>(initialTreeStyle);
  const [narrowRoad, setNarrowRoad] = useState<boolean>(initialNarrowRoad);
  const [narrowPct, setNarrowPct] = useState<number>(initialNarrowPct);
  const [appliedNarrowPct, setAppliedNarrowPct] = useState<number>(initialNarrowRoad ? initialNarrowPct : 0);
  const roadWidthScale = appliedNarrowPct > 0 ? Math.max(0.3, Math.min(0.8, 1 - appliedNarrowPct / 100)) : 1;
  const [wipersOn, setWipersOn] = useState(true);
  const [cockpitStyle, setCockpitStyle] = useState<CockpitStyle>(initialCockpitStyle);
  const windshieldRef = useRef<WindshieldState>({ kmh: 0, grime: 0, splash: 0, drift: 0 });

  // latest user choices, read when a stage is (re)built
  const pref = useRef({ mode, cockpitStyle, quality, smoke, smokeShader, shake, stage, weather, night, vista, treeStyle, roadWidthScale, narrowRoad, narrowPct, snow, wet, dry2, pace, manual, race, soundOn, pacenoteOn, engine, carDesign, carLook, aorLevel, aorRot, aorFov, colorStyle, hdriMode, visualVersion, ps1Mode });
  pref.current = { mode, cockpitStyle, quality, smoke, smokeShader, shake, stage, weather, night, vista, treeStyle, roadWidthScale, narrowRoad, narrowPct, snow, wet, dry2, pace, manual, race, soundOn, pacenoteOn, engine, carDesign, carLook, aorLevel, aorRot, aorFov, colorStyle, hdriMode, visualVersion, ps1Mode };

  useEffect(() => {
    void preloadCelicaGlb();
    void preloadAllCustomGlbs();
    void preloadCompositionSky();
    void preloadCompositionAssets(8);
    void preloadRecreationZipAssets(8);
    void preloadRecreationAssets(8);
  }, []);

  useEffect(() => {
    const sync = () => {
      setCoDriverSpeaking(coDriverAudio.isSpeaking);
      setCoDriverError(coDriverAudio.error);
    };
    sync();
    return coDriverAudio.onChange(sync);
  }, []);

  useEffect(() => {
    if (screen !== "game") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let sim: Simulation | null = null;
    setReady(false);
    setProgress(0);
    setError(null);
    (async () => {
      try {
        sim = await Simulation.create(
          canvas,
          {
            onPhase: (p) => {
              setPhase(p);
              setPhaseKey((k) => k + 1);
            },
            onShot: (s) => setShot(s),
            onManual: (on) => {
              // a driving key took over from the autopilot: the director's cuts are for watching
              setManual(on);
              if (on && pref.current.mode !== "chase" && pref.current.mode !== "cockpit" && pref.current.mode !== "aor") {
                setMode("chase");
                simRef.current?.setCameraMode("chase");
              }
            },
            onPacenote: (pn) => setPacenoteFrame(pn),
          },
          (p) => !cancelled && setProgress(p),
          {
            stage,
            snow,
            wet,
            dry2,
            night: pref.current.night,
            vista: pref.current.vista,
            treeStyle: pref.current.treeStyle,
            roadWidthScale: pref.current.roadWidthScale,
            quality: pref.current.quality,
            cam: pref.current.mode,
            cockpitStyle: pref.current.cockpitStyle,
            smoke: pref.current.smoke,
            smokeShader: pref.current.smokeShader,
            shake: pref.current.shake,
            pace: pref.current.pace,
            manual: pref.current.manual,
            race: pref.current.race,
            warp: Number(params.get("warp") || 0),
            carDesign: pref.current.carDesign,
            paint: pref.current.carLook.paint,
            paintMetalness: pref.current.carLook.paintMetalness,
            carNumber: pref.current.carLook.carNumber,
            livery: pref.current.carLook.livery,
            aorLevel: pref.current.aorLevel,
            aorRotation: pref.current.aorRot,
            aorFov: pref.current.aorFov,
            colorStyle: pref.current.colorStyle,
            hdriMode: pref.current.hdriMode,
            visualVersion: pref.current.visualVersion,
            ps1Mode: pref.current.ps1Mode,
            isCancelled: () => cancelled,
          }
        );
        if (!sim || cancelled) {
          sim?.dispose(false);
          sim = null;
          return;
        }
        simRef.current = sim;
        (window as unknown as { __sim?: Simulation }).__sim = sim;
        setReady(true);
        if (params.get("still") !== "1") sim.start();
      } catch (e) {
        if (!cancelled) {
          console.error(e);
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    const onResize = () => simRef.current?.resize();
    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelled = true;
      simRef.current?.stop();
      setError("WebGL context lost — please reload or switch stage.");
      setReady(false);
    };
    const onContextRestored = () => {
      setError(null);
    };
    window.addEventListener("resize", onResize);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      // a finished stage owns its canvas: release the GL context with it
      if (sim) sim.dispose(simRef.current === sim);
      simRef.current = null;
    };
  }, [screen, stage, snow, wet, dry2, roadWidthScale]);

  const handleStartFromMenu = useCallback(({ car, livery, design, stage: chosenStage, visualVersion: chosenVisualVersion, theme: chosenTheme }: MenuSelection) => {
    setSelectedCarId(car.id);
    setSelectedLiveryId(livery.id);
    setCarDesign(design);
    setMenuTheme(chosenTheme);
    setCarLook({
      paint: livery.paintHex,
      paintMetalness: livery.paintMetalness,
      carNumber: livery.number,
      livery,
    });
    setVisualVersion(chosenVisualVersion);
    setStage(chosenStage);
    const isSnowStage = chosenStage === "composition_snow" || chosenStage === "composition_snow_v2";
    const wasSnowStage = pref.current.stage === "composition_snow" || pref.current.stage === "composition_snow_v2";
    const nextWeather: WeatherMode =
      isSnowStage
        ? "snow"
        : wasSnowStage && pref.current.weather === "snow"
          ? "dry"
          : pref.current.weather;
    setWeather(nextWeather);
    setSmoke(resolveTheme(chosenStage, nextWeather === "snow", nextWeather === "wet", nextWeather === "dry2").defaultSmoke);
    if (pref.current.soundOn) {
      driveAudio.setEnabled(true);
      void driveAudio.unlock().then(() => setSoundLive(driveAudio.started));
    }
    coDriverAudio.setSoundEnabled(pref.current.soundOn);
    coDriverAudio.setLang(pacenoteLang);
    coDriverAudio.setEnabled(pref.current.pacenoteOn);
    if (pref.current.soundOn && pref.current.pacenoteOn) coDriverAudio.unlock();
    setScreen("game");
  }, []);

  const returnToMenu = useCallback(() => {
    driveAudio.setEnabled(false);
    coDriverAudio.stop();
    setPacenoteFrame({ active: null, upcoming: [], distanceM: 0 });
    setScreen("menu");
  }, []);

  const choose = useCallback((m: CamMode) => {
    setPoseCustomCam(true);
    setMode(m);
    simRef.current?.setCameraMode(m);
  }, []);

  const changeCockpitStyle = useCallback((s: CockpitStyle) => {
    setCockpitStyle(s);
    simRef.current?.setCockpitStyle(s);
  }, []);

  const launchPose = useCallback((p: PoseMode) => {
    setPose(p);
    setPoseCustomCam(false);
    simRef.current?.triggerPose(p);
  }, []);

  const restart = useCallback(() => {
    setPose("off");
    setPoseCustomCam(false);
    simRef.current?.triggerPose("off");
    simRef.current?.restart();
  }, []);

  const changeQuality = useCallback((q: Quality) => {
    setQuality(q);
    simRef.current?.setQuality(q);
  }, []);

  const changeSmoke = useCallback((s: SmokeStyle) => {
    setSmoke(s);
    simRef.current?.setSmokeStyle(s);
  }, []);

  const changeSmokeShader = useCallback((m: SmokeShaderMode) => {
    setSmokeShader(m);
    simRef.current?.setSmokeShaderMode(m);
  }, []);

  const changeShake = useCallback((g: number) => {
    setShake(g);
    simRef.current?.setShake(g);
  }, []);

  const changePace = useCallback((n: number) => {
    setPace(n);
    simRef.current?.setPace(n);
  }, []);

  const changeCarDesign = useCallback((d: CarDesign) => {
    setCarDesign(d);
    simRef.current?.setCarDesign(d);
  }, []);

  const changeAorLevel = useCallback((lvl: number) => {
    const clamped = Math.max(1, Math.min(8, lvl));
    setAorLevel(clamped);
    simRef.current?.setAorCamera({ level: clamped });
  }, []);

  const changeAorRot = useCallback((rot: number) => {
    setAorRot(rot);
    simRef.current?.setAorCamera({ rotation: rot });
  }, []);

  const changeAorFov = useCallback((fov: number) => {
    setAorFov(fov);
    simRef.current?.setAorCamera({ fov });
  }, []);

  const changeColorStyle = useCallback((id: ColorStyleId) => {
    setColorStyle(id);
    simRef.current?.setColorStyle(id);
  }, []);

  const changeHdriMode = useCallback((m: HdriMode) => {
    setHdriMode(m);
    simRef.current?.setHdriMode(m);
  }, []);

  const changeVisualVersion = useCallback((v: ZipVisualVersion) => {
    setVisualVersion(v);
    simRef.current?.setVisualVersion(v);
  }, []);

  const changePs1Mode = useCallback((on: boolean) => {
    setPs1Mode(on);
    simRef.current?.setPs1Mode(on);
  }, []);

  /** Drive V2: you drive (W A S D + Space) / the autopilot drives */
  const changeManual = useCallback(
    (on: boolean) => {
      setManual(on);
      simRef.current?.setManual(on);
      if (on && pref.current.mode !== "chase" && pref.current.mode !== "cockpit" && pref.current.mode !== "aor") choose("chase");
    },
    [choose]
  );

  // ---- engine sound. Browsers only allow audio after a user gesture: the first click or key
  // press inside the stage switches the ignition on (fuel pump, starter, the engine fires).
  useEffect(() => {
    if (screen !== "game") return;
    driveAudio.setEnabled(soundOn);
    coDriverAudio.setSoundEnabled(soundOn);
    coDriverAudio.setEnabled(pacenoteOn);
    if (!soundOn) return;
    if (soundLive) {
      if (pacenoteOn) coDriverAudio.unlock();
      return;
    }
    const go = () => {
      void driveAudio.unlock().then(() => setSoundLive(driveAudio.started));
      if (pref.current.pacenoteOn) coDriverAudio.unlock();
    };
    window.addEventListener("pointerdown", go);
    window.addEventListener("keydown", go);
    return () => {
      window.removeEventListener("pointerdown", go);
      window.removeEventListener("keydown", go);
    };
  }, [screen, soundOn, soundLive, pacenoteOn]);

  const changeSound = useCallback((on: boolean) => {
    setSoundOn(on);
    driveAudio.setEnabled(on);
    coDriverAudio.setSoundEnabled(on);
    if (on) {
      void driveAudio.unlock().then(() => setSoundLive(driveAudio.started));
      if (pref.current.pacenoteOn) coDriverAudio.unlock();
    }
  }, []);

  const changePacenote = useCallback((on: boolean) => {
    setPacenoteOn(on);
    coDriverAudio.setEnabled(on);
    if (on) {
      coDriverAudio.unlock();
      simRef.current?.prewarmPacenotes();
    }
  }, []);

  const changePacenoteLang = useCallback((lang: PacenoteLang) => {
    setPacenoteLang(lang);
    coDriverAudio.setLang(lang);
    if (pref.current.pacenoteOn) {
      coDriverAudio.unlock();
      simRef.current?.prewarmPacenotes();
    }
  }, []);

  useEffect(() => {
    coDriverAudio.setLang(pacenoteLang);
  }, [pacenoteLang]);

  const changeEngine = useCallback((e: EngineId) => {
    setEngine(e);
    driveAudio.setEngine(e);
  }, []);

  const changePassTail = useCallback((pct: number) => {
    const clamped = Math.max(0, Math.min(60, Math.round(pct)));
    setPassTail(clamped);
    driveAudio.setPassTail(clamped);
  }, []);

  useEffect(() => {
    driveAudio.setPassTail(passTail);
  }, [passTail]);

  /** rival rallycross: 7 rivals on the grid / the stage to yourself */
  const changeRace = useCallback((on: boolean) => {
    setRace(on);
    setFlash(null);
    simRef.current?.setRace(on);
  }, []);

  // places / lap / countdown while racing
  useEffect(() => {
    if (!race) {
      setRi(null);
      return;
    }
    const id = window.setInterval(() => {
      const r = simRef.current?.raceInfo;
      if (!r) return;
      setRi({ state: r.state, count: Math.ceil(r.countdown), pos: r.pos, total: r.total, lap: r.lap, laps: r.laps, finishPos: r.finishPos });
      if (r.change !== 0) setFlash({ dir: r.change, pos: r.pos, key: Date.now() });
      // the call-out is for the moment of the pass: gone after 2.5 s, and never carried onto the next grid
      else setFlash((f) => (f && (r.state !== "race" || Date.now() - f.key > 2500) ? null : f));
    }, 80);
    return () => window.clearInterval(id);
  }, [race, ready]);

  // speed / gear read-out while driving
  useEffect(() => {
    if (!manual) return;
    const id = window.setInterval(() => {
      const t = simRef.current?.telemetry;
      if (t) setTele({ kmh: Math.round(t.kmh), gear: t.gear });
    }, 100);
    return () => window.clearInterval(id);
  }, [manual]);

  // live windshield drop / puddle-splash / grime telemetry feed when in cockpit view
  const cockpitActive = ready && mode === "cockpit" && (pose === "off" || poseCustomCam);
  useEffect(() => {
    if (!cockpitActive) return;
    const id = window.setInterval(() => {
      const t = simRef.current?.telemetry;
      if (t) {
        windshieldRef.current.kmh = t.kmh;
        windshieldRef.current.grime = t.grime;
        windshieldRef.current.splash = t.splash;
        windshieldRef.current.drift = t.drift;
      }
    }, 55);
    return () => window.clearInterval(id);
  }, [cockpitActive]);

  // driving keys must not "click" a focused button (Space) while steering
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (!DRIVE_CODES.includes(e.code)) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && el !== document.body && el.tagName !== "SELECT") el.blur();
    };
    window.addEventListener("keydown", onDown, true);
    return () => window.removeEventListener("keydown", onDown, true);
  }, []);

  const changeStage = useCallback((st: StageId) => {
    if (st === pref.current.stage) return;
    setPose("off");
    setPoseCustomCam(false);
    const isSnowStage = st === "composition_snow" || st === "composition_snow_v2";
    const wasSnowStage = pref.current.stage === "composition_snow" || pref.current.stage === "composition_snow_v2";
    const nextWeather: WeatherMode =
      isSnowStage
        ? "snow"
        : wasSnowStage && pref.current.weather === "snow"
          ? "dry"
          : pref.current.weather;
    setWeather(nextWeather);
    setSmoke(resolveTheme(st, nextWeather === "snow", nextWeather === "wet", nextWeather === "dry2").defaultSmoke);
    setStage(st);
  }, []);

  /** dry <-> dry v2 terracotta dirt <-> after-rain wet/puddles <-> winter snow: stage rebuilds with matching weather */
  const changeWeather = useCallback((w: WeatherMode) => {
    if (w === pref.current.weather) return;
    setPose("off");
    setPoseCustomCam(false);
    const wasSnowStage = pref.current.stage === "composition_snow" || pref.current.stage === "composition_snow_v2";
    const nextStage: StageId = wasSnowStage && w !== "snow" ? "composition" : pref.current.stage;
    if (nextStage !== pref.current.stage) setStage(nextStage);
    setSmoke(resolveTheme(nextStage, w === "snow", w === "wet", w === "dry2").defaultSmoke);
    setWeather(w);
  }, []);

  /** instant live Day <-> Night rally lighting toggle (no stage rebuild!) */
  const changeNight = useCallback((on: boolean) => {
    setNight(on);
    simRef.current?.setNight(on);
  }, []);

  /** instant live distant mountain / foothill vista toggle (no stage rebuild!) */
  const changeVista = useCallback((on: boolean) => {
    setVista(on);
    simRef.current?.setVista(on);
  }, []);

  /** instant live Natural <-> Natural × Watercolor <-> Watercolor tree style switcher (no stage rebuild!) */
  const changeTreeStyle = useCallback((style: TreeStyleMode) => {
    setTreeStyle(style);
    simRef.current?.setTreeStyle(style);
  }, []);

  /** narrow road width mode: 0 (normal) or 20%–70% narrower (debounced while sliding) */
  const narrowTimerRef = useRef<number>(0);
  const toggleNarrowRoad = useCallback((on: boolean) => {
    window.clearTimeout(narrowTimerRef.current);
    setNarrowRoad(on);
    setAppliedNarrowPct(on ? pref.current.narrowPct : 0);
  }, []);
  const adjustNarrowPct = useCallback((pct: number, immediate = false) => {
    const clamped = Math.max(20, Math.min(70, Math.round(pct)));
    setNarrowPct(clamped);
    window.clearTimeout(narrowTimerRef.current);
    if (!pref.current.narrowRoad) return;
    if (immediate) {
      setAppliedNarrowPct(clamped);
    } else {
      narrowTimerRef.current = window.setTimeout(() => {
        setAppliedNarrowPct(clamped);
      }, 240);
    }
  }, []);
  useEffect(() => () => window.clearTimeout(narrowTimerRef.current), []);

  useEffect(() => {
    if (screen !== "game") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        returnToMenu();
        return;
      }
      const k = e.key.toLowerCase();
      if (k >= "1" && k <= "5") choose(CAM_IDS[Number(k) - 1]);
      else if (k === "6") launchPose("jump");
      else if (k === "7") launchPose("pan");
      else if (k === "8") launchPose("tandem");
      else if (k === "0") launchPose("off");
      else if (k === "[" || k === "-") {
        if (pref.current.mode === "aor") changeAorLevel(pref.current.aorLevel - 1);
      } else if (k === "]" || k === "=") {
        if (pref.current.mode === "aor") changeAorLevel(pref.current.aorLevel + 1);
      }
      else if (k === "c") choose(CAM_IDS[(CAM_IDS.indexOf(pref.current.mode) + 1) % CAM_IDS.length]);
      else if (k === "r") restart();
      else if (k === "h") setUi((v) => !v);
      else if (k === "l") setBars((v) => !v);
      else if (k === "n") {
        const order: WeatherMode[] = ["dry", "dry2", "wet", "snow"];
        changeWeather(order[(order.indexOf(pref.current.weather) + 1) % order.length]);
      }
      else if (k === "y") changeNight(!pref.current.night);
      else if (k === "j") changeVista(!pref.current.vista);
      else if (k === "o") {
        const order: TreeStyleMode[] = ["natural", "hybrid", "watercolor"];
        changeTreeStyle(order[(order.indexOf(pref.current.treeStyle) + 1) % order.length]);
      }
      else if (k === "x") toggleNarrowRoad(!pref.current.narrowRoad);
      else if (k === "i") setWipersOn((v) => !v);
      else if (k === "m") changeManual(!pref.current.manual);
      else if (k === "b") changeRace(!pref.current.race);
      else if (k === "u") changeSound(!pref.current.soundOn);
      else if (k === "z") changePacenote(!pref.current.pacenoteOn);
      else if (k === "e") {
        const order: EngineId[] = ["s55", "s54", "s63"];
        changeEngine(order[(order.indexOf(pref.current.engine) + 1) % order.length]);
      }
      else if (k === "t") {
        if (pref.current.manual) simRef.current?.respawn();
      }
      else if (k === "v") {
        const order = [1, 1.5, 2, 3];
        changePace(order[(order.indexOf(pref.current.pace) + 1) % order.length]);
      }
      else if (k === "g") {
        const loose: SmokeStyle = pref.current.snow ? "snow" : pref.current.wet ? "spray" : "dust";
        changeSmoke(pref.current.smoke === "smoke" ? loose : "smoke");
      }
      else if (k === "f") {
        const order: SmokeShaderMode[] = ["vape_fluid", "vape_fluid_v2", "chimera_soft", "chimera", "volumetric", "classic"];
        changeSmokeShader(order[(order.indexOf(pref.current.smokeShader) + 1) % order.length]);
      }
      else if (k === "k") {
        const i = SHAKES.findIndex((s) => s.gain === pref.current.shake);
        changeShake(SHAKES[(i + 1) % SHAKES.length].gain);
      } else if (k === "p") {
        const i = COLOR_STYLE_LIST.findIndex((s) => s.id === pref.current.colorStyle);
        changeColorStyle(COLOR_STYLE_LIST[(i + 1) % COLOR_STYLE_LIST.length].id);
      } else if (k === "q") {
        changePs1Mode(!pref.current.ps1Mode);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, choose, launchPose, restart, returnToMenu, changeSmoke, changeSmokeShader, changeShake, changeWeather, changeNight, changeVista, changeTreeStyle, toggleNarrowRoad, changePace, changeManual, changeRace, changeSound, changePacenote, changeEngine, changeAorLevel, changeColorStyle, changePs1Mode]);

  if (screen === "menu") {
    return (
      <StartMenu
        initialCarId={selectedCarId}
        initialLiveryId={selectedLiveryId}
        initialDesign={carDesign}
        initialStage={stage}
        initialVisualVersion={visualVersion}
        initialTheme={menuTheme}
        onStart={handleStartFromMenu}
        onOpenPeopleAssets={() => setScreen("people")}
      />
    );
  }

  if (screen === "people") {
    return <PeopleAssetsApp onBack={() => setScreen("menu")} />;
  }

  const theme = STAGES[stage];
  const gravel = theme.surface === "gravel" || theme.customWorld === "composition" || theme.ouninVariant === "v3";
  const topStyle = { top: bars ? `max(10px, calc(${BAR_H} / 2 - 20px))` : undefined };
  const pacenoteShowing = pacenoteOn && (!!pacenoteFrame.active || !!coDriverError);
  const manualHintStyle = pacenoteShowing
    ? { top: bars ? `max(78px, calc(${BAR_H} / 2 + 44px))` : 78 }
    : topStyle;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black text-white select-none">
      <canvas key={`${stage}-${weather}-${roadWidthScale}`} ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <CockpitWindshield
        active={cockpitActive}
        weather={weather}
        night={night}
        wipersOn={wipersOn}
        cockpitStyle={cockpitStyle}
        stateRef={windshieldRef}
      />

      {/* cinematic letterbox */}
      {bars && ready && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-black" style={{ height: BAR_H }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black" style={{ height: BAR_H }} />
        </>
      )}

      {ready && ui && (
        <>
          {pacenoteOn && (
            <PacenoteHud
              frame={pacenoteFrame}
              speaking={coDriverSpeaking}
              error={coDriverError}
              lang={pacenoteLang}
              topStyle={topStyle}
            />
          )}
          <div className="pointer-events-none absolute left-6 top-5 sm:left-8 sm:top-7" style={topStyle}>
            <div className="text-[10px] font-medium uppercase tracking-[0.42em] text-white/60">{gravel ? theme.name : "Apex Rally"}</div>
            <div className="mt-1 text-[11px] uppercase tracking-[0.3em] text-white/35">
              {gravel ? (
                <>
                  {theme.event} · <span className="text-sky-200/70">{theme.difficulty}</span>
                  {(stage === "composition" || stage === "composition_snow" || stage === "composition_snow_v2" || stage === "recreation") && (
                    <span className={visualVersion === "legacy" ? "text-amber-300/80" : "text-emerald-300/75"}>
                      {visualVersion === "legacy" ? " · Versi Lama" : " · Zip Asli"}
                    </span>
                  )}
                  {snow && " · Snow"}
                  {wet && " · Wet & Mud"}
                  {dry2 && " · Dry Dirt V2"}
                  {night && " · Night"}
                </>
              ) : snow ? (
                night ? "Winter night stage · real-time simulation" : "Winter stage · real-time simulation"
              ) : wet ? (
                night ? "After rain night · wet puddles · real-time simulation" : "After rain · wet puddles · real-time simulation"
              ) : dry2 ? (
                night ? "Night terracotta dirt · real-time simulation" : "Dry terracotta dirt · real-time simulation"
              ) : night ? (
                "Night rally stage · real-time simulation"
              ) : (
                "Drift demonstration · real-time simulation"
              )}
            </div>
          </div>

          <div className="pointer-events-none absolute right-6 top-5 text-right sm:right-8 sm:top-7" style={topStyle}>
            <div className="text-[10px] uppercase tracking-[0.36em] text-white/40">
              {pose !== "off" ? `Drift Pose · ${POSES.find((p) => p.id === pose)?.label}` : `Camera · ${CAMS.find((c) => c.id === mode)?.label}`}
            </div>
            <div className="mt-1 text-[11px] uppercase tracking-[0.28em] text-white/60">
              {pose !== "off" || mode === "cinematic" || mode === "cinematic2" || mode === "aor" ? shot : CAMS.find((c) => c.id === mode)?.sub}
            </div>
          </div>

          <div
            key={phaseKey}
            className="pointer-events-none absolute bottom-36 left-6 animate-[fadeUp_1.1s_ease-out_both] sm:left-8"
            style={{ bottom: bars ? `calc(${BAR_H} + 22px)` : undefined }}
          >
            <div className={`text-[10px] uppercase tracking-[0.42em] ${phase.index === 7 ? "text-sky-300/90" : manual ? "text-amber-300/90" : "text-lime-300/80"}`}>
              {manual ? "You drive" : `Phase ${String(phase.index).padStart(2, "0")}`}
            </div>
            <div className="mt-1 text-sm font-light uppercase tracking-[0.34em] text-white/85">{phase.label}</div>
          </div>

          {race && ri && (
            <>
              {/* place + lap */}
              <div className="pointer-events-none absolute right-6 text-right sm:right-8" style={{ top: bars ? `calc(${BAR_H} + 18px)` : 76 }}>
                <div className="text-3xl font-light tabular-nums tracking-[0.06em] text-white/95">
                  P{ri.pos}
                  <span className="ml-1 text-sm text-white/45">/ {ri.total}</span>
                </div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.34em] text-white/55">
                  Lap {ri.lap} / {ri.laps}
                </div>
                {flash && (
                  <div key={flash.key} className={`mt-1.5 animate-[fadeUp_0.5s_ease-out_both] text-[10px] font-medium uppercase tracking-[0.3em] ${flash.dir > 0 ? "text-lime-300" : "text-rose-400"}`}>
                    {flash.dir > 0 ? `▲ Overtake · P${flash.pos}` : `▼ Passed · P${flash.pos}`}
                  </div>
                )}
              </div>
              {/* start lights */}
              {ri.state === "grid" && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div key={ri.count} className="animate-[fadeUp_0.35s_ease-out_both] text-center">
                    <div className="text-[11px] uppercase tracking-[0.5em] text-white/60">Rival Rallycross · {ri.total} cars</div>
                    <div className="mt-2 text-8xl font-extralight tabular-nums text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.6)]">{Math.max(1, Math.min(3, ri.count))}</div>
                  </div>
                </div>
              )}
              {ri.state === "finish" && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="animate-[fadeUp_0.6s_ease-out_both] text-center">
                    <div className="text-[11px] uppercase tracking-[0.5em] text-white/60">Finish</div>
                    <div className="mt-2 text-7xl font-extralight text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.6)]">
                      P{ri.finishPos}
                      <span className="ml-2 text-2xl text-white/50">/ {ri.total}</span>
                    </div>
                    <div className="mt-3 text-[10px] uppercase tracking-[0.4em] text-white/50">{ri.finishPos === 1 ? "Winner" : ri.finishPos <= 3 ? "Podium" : "Next race lining up"}</div>
                  </div>
                </div>
              )}
            </>
          )}

          {manual && (
            <>
              <div className="pointer-events-none absolute left-1/2 top-5 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-black/40 px-3.5 py-1.5 text-[9.5px] uppercase tracking-[0.22em] text-white/60 backdrop-blur-sm" style={manualHintStyle}>
                {[
                  ["W", "gas"],
                  ["S", "brake · reverse"],
                  ["A D", "steer"],
                  ["Space", "handbrake"],
                  ["T", "back to road"],
                  ["M", "autopilot"],
                ].map(([key, what]) => (
                  <span key={key} className="flex items-center gap-1.5">
                    <span className="rounded border border-white/25 px-1.5 py-0.5 text-[9px] font-medium tracking-[0.1em] text-white/75">{key}</span>
                    {what}
                  </span>
                ))}
              </div>
              <div className="pointer-events-none absolute bottom-36 right-6 text-right sm:right-8" style={{ bottom: bars ? `calc(${BAR_H} + 22px)` : undefined }}>
                <div className="text-2xl font-light tabular-nums tracking-[0.08em] text-white/90">
                  {tele.kmh}
                  <span className="ml-1.5 text-[10px] uppercase tracking-[0.3em] text-white/45">km/h</span>
                </div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.34em] text-white/50">Gear {tele.gear}</div>
              </div>
            </>
          )}

          <div
            className="absolute bottom-4 left-1/2 flex w-max max-w-[96vw] -translate-x-1/2 flex-col items-center gap-1.5"
            style={{ bottom: bars ? `max(10px, calc(${BAR_H} / 2 - 38px))` : undefined }}
          >
            {soundOn && !soundLive && (
              <div className="pointer-events-none animate-pulse rounded-full bg-black/55 px-3.5 py-1 text-[9.5px] uppercase tracking-[0.3em] text-amber-200/90 backdrop-blur-sm">
                Click or press any key to start the engine
              </div>
            )}
            {/* stage · particles · landing shake */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-1.5 py-1 backdrop-blur-md">
              <Segmented
                title="Stage"
                value={stage}
                onChange={changeStage}
                options={STAGE_OPTIONS}
              />
              <Segmented
                title="Car body & skin: Custom GLB (Default), Celica GT-Four, Lancer Evo IX (GLB), Porsche 924 GTR (GLB), Impreza WRC (GLB), Impreza '99 GT4 (GLB), Evo IX DiRT 2 (GLB), Porsche 996 GT300 (GLB), or Impreza '04"
                value={carDesign}
                onChange={changeCarDesign}
                options={[
                  { id: "customglb" as CarDesign, label: "Custom GLB" },
                  { id: "celica" as CarDesign, label: "Celica GT-4" },
                  { id: "evo9" as CarDesign, label: "Evo IX" },
                  { id: "porsche924" as CarDesign, label: "924 GTR" },
                  { id: "imprezawrc" as CarDesign, label: "Impreza WRC" },
                  { id: "impreza99" as CarDesign, label: "Impreza '99" },
                  { id: "evo9dirt2" as CarDesign, label: "Evo IX DiRT2" },
                  { id: "porsche996" as CarDesign, label: "996 GT300" },
                  { id: "impreza" as CarDesign, label: "Impreza '04" },
                ]}
              />
              <Segmented
                title="Art of Rally color palette & lighting style (P)"
                value={colorStyle}
                onChange={changeColorStyle}
                options={COLOR_STYLE_LIST.map((s) => ({ id: s.id, label: s.label }))}
              />
              <Segmented
                title="Sky & HDRI environment mode: Auto (Map HDRI: Comp HDRI on Composition Zip, Rec HDRI on Recreation Zip) · Comp HDRI (sky.jpg) · Rec HDRI · Sim Sky"
                value={hdriMode}
                onChange={changeHdriMode}
                options={[
                  { id: "auto" as HdriMode, label: "Auto HDRI" },
                  { id: "composition" as HdriMode, label: "Comp HDRI" },
                  { id: "recreation" as HdriMode, label: "Rec HDRI" },
                  { id: "procedural" as HdriMode, label: "Sim Sky" },
                ]}
              />
              <Segmented
                title="Pencahayaan, langit HDRI, texture tanah & jalan map Composition / Recreation: Zip Asli atau kembali ke Versi Lama"
                value={visualVersion}
                onChange={changeVisualVersion}
                options={[
                  { id: "zip" as ZipVisualVersion, label: "Zip Asli" },
                  { id: "legacy" as ZipVisualVersion, label: "Versi Lama" },
                ]}
              />
              <Segmented
                title="Visual render filter: Modern HDR or PS1 Easy Delivery Co. style (240p, Bayer dithering, RGB555, CRT scanlines) (Q)"
                value={ps1Mode ? "ps1" : "clean"}
                onChange={(v) => changePs1Mode(v === "ps1")}
                options={[
                  { id: "clean", label: "Clean" },
                  { id: "ps1", label: "PS1 Easy" },
                ]}
              />
              <Segmented
                title="Rival rallycross: race 7 rivals from a standing start, or run the stage alone (B)"
                value={race ? "race" : "solo"}
                onChange={(v) => changeRace(v === "race")}
                options={[
                  { id: "solo", label: "Solo" },
                  { id: "race", label: "Rival ×8" },
                ]}
              />
              <Segmented
                title="Who drives: the autopilot, or you — Horizon Drive manual with W A S D + Space (M)"
                value={manual ? "drive" : "auto"}
                onChange={(v) => changeManual(v === "drive")}
                options={[
                  { id: "auto", label: "Auto" },
                  { id: "drive", label: "Horizon Drive" },
                ]}
              />
              <Segmented
                title="Weather: Dry · Dry v2 (terracotta brown dirt) · Wet (after rain & puddles) · Snow (N)"
                value={weather}
                onChange={changeWeather}
                options={[
                  { id: "dry" as WeatherMode, label: "Dry" },
                  { id: "dry2" as WeatherMode, label: "Dry v2" },
                  { id: "wet" as WeatherMode, label: "Wet" },
                  { id: "snow" as WeatherMode, label: "Snow" },
                ]}
              />
              <Segmented
                title="Time of day: Day or Night Rally with WRC LED pod, beams & tail-light smoke glow (Y)"
                value={night ? "night" : "day"}
                onChange={(v) => changeNight(v === "night")}
                options={[
                  { id: "day", label: "Day" },
                  { id: "night", label: "Night" },
                ]}
              />
              <Segmented
                title="Distant layered mountain & misty hill horizon vista (J)"
                value={vista ? "on" : "off"}
                onChange={(v) => changeVista(v === "on")}
                options={[
                  { id: "off", label: "Flat" },
                  { id: "on", label: "Vista" },
                ]}
              />
              <Segmented
                title="Tree style across all stage trees: Natural 3D · Natural × Watercolor blend · Watercolor wash (O)"
                value={treeStyle}
                onChange={changeTreeStyle}
                options={[
                  { id: "natural" as TreeStyleMode, label: "Natural" },
                  { id: "hybrid" as TreeStyleMode, label: "Natural × WC" },
                  { id: "watercolor" as TreeStyleMode, label: "Watercolor" },
                ]}
              />
              <Segmented
                title="Road width mode: Normal or Narrow (20%–70% narrower) (X)"
                value={narrowRoad ? "narrow" : "normal"}
                onChange={(v) => toggleNarrowRoad(v === "narrow")}
                options={[
                  { id: "normal", label: "Wide" },
                  { id: "narrow", label: `Narrow -${narrowPct}%` },
                ]}
              />
              {narrowRoad && (
                <div
                  title="Adjust narrow road width reduction: 20% to 70%"
                  className="flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5"
                >
                  <span className="text-[9px] uppercase tracking-[0.16em] text-white/55">Width</span>
                  <input
                    type="range"
                    min={20}
                    max={70}
                    step={1}
                    value={narrowPct}
                    onChange={(e) => adjustNarrowPct(Number(e.target.value), false)}
                    onPointerUp={(e) => adjustNarrowPct(Number((e.target as HTMLInputElement).value), true)}
                    className="h-1 w-16 cursor-pointer accent-white"
                  />
                  <span className="w-8 text-right text-[9.5px] font-medium tabular-nums tracking-[0.08em] text-white">
                    -{narrowPct}%
                  </span>
                </div>
              )}
              {cockpitActive && (
                <Segmented
                  title="Mode kokpit: Kokpit Mobil (body & kaca mobil pilihan) atau Horizon Drive (kokpit Horizon klasik)"
                  value={cockpitStyle}
                  onChange={changeCockpitStyle}
                  options={[
                    { id: "car" as CockpitStyle, label: "Kokpit Mobil" },
                    { id: "horizon" as CockpitStyle, label: "Horizon Drive" },
                  ]}
                />
              )}
              {cockpitActive && (wet || snow) && (
                <Segmented
                  title="Cockpit windshield wipers (I)"
                  value={wipersOn ? "on" : "off"}
                  onChange={(v) => setWipersOn(v === "on")}
                  options={[
                    { id: "off", label: "Wiper Off" },
                    { id: "on", label: "Wiper" },
                  ]}
                />
              )}
              <Segmented
                title={
                  snow
                    ? "Particle style: snow powder or white tyre smoke (G)"
                    : wet
                      ? "Particle style: water spray mist or white tyre smoke (G)"
                      : "Particle style: gravel dust or white tyre smoke (G)"
                }
                value={smoke}
                onChange={changeSmoke}
                options={[
                  snow
                    ? { id: "snow" as SmokeStyle, label: "Powder" }
                    : wet
                      ? { id: "spray" as SmokeStyle, label: "Spray" }
                      : { id: "dust" as SmokeStyle, label: "Dust" },
                  { id: "smoke" as SmokeStyle, label: "Smoke" },
                ]}
              />
              <Segmented
                title="3D Smoke shader: Fluid Vape · Fluid Vape V2 (extra-thick 0.1-0.5s initial exit) · Chimera Soft · Chimera 3D · Billow 3D · Classic (F)"
                value={smokeShader}
                onChange={changeSmokeShader}
                options={[
                  { id: "vape_fluid" as SmokeShaderMode, label: "Fluid Vape" },
                  { id: "vape_fluid_v2" as SmokeShaderMode, label: "Fluid Vape V2" },
                  { id: "chimera_soft" as SmokeShaderMode, label: "Chimera Soft" },
                  { id: "chimera" as SmokeShaderMode, label: "Chimera 3D" },
                  { id: "volumetric" as SmokeShaderMode, label: "Billow 3D" },
                  { id: "classic" as SmokeShaderMode, label: "Classic" },
                ]}
              />
              <Segmented
                title="Pace of the car and driver: 1×, 1.5×, 2×, or 3× speed (V)"
                value={pace}
                onChange={changePace}
                options={[
                  { id: 1, label: "1×" },
                  { id: 1.5, label: "1.5×" },
                  { id: 2, label: "2×" },
                  { id: 3, label: "3×" },
                ]}
              />
              <Segmented
                title="Engine sound on / off (U)"
                value={soundOn ? "on" : "off"}
                onChange={(v) => changeSound(v === "on")}
                options={[
                  { id: "off", label: "Mute" },
                  { id: "on", label: "Sound" },
                ]}
              />
              <Segmented
                title="WRC Co-Driver pacenotes & voice (Z)"
                value={pacenoteOn ? "on" : "off"}
                onChange={(v) => changePacenote(v === "on")}
                options={[
                  { id: "off", label: "Notes Off" },
                  { id: "on", label: "Co-Driver" },
                ]}
              />
              {pacenoteOn && (
                <Segmented
                  title="Co-Driver voice language: Indonesian · English · Japanese"
                  value={pacenoteLang}
                  onChange={changePacenoteLang}
                  options={[
                    { id: "id" as PacenoteLang, label: "ID" },
                    { id: "en" as PacenoteLang, label: "EN" },
                    { id: "ja" as PacenoteLang, label: "JA" },
                  ]}
                />
              )}
              {soundOn && (
                <>
                  <Segmented
                    title="Engine: S55 3.0 twin-turbo straight-six · S54 3.2 naturally aspirated straight-six · S63 4.4 twin-turbo V8 (E)"
                    value={engine}
                    onChange={changeEngine}
                    options={[
                      { id: "s55" as EngineId, label: "I6 Turbo" },
                      { id: "s54" as EngineId, label: "I6 NA" },
                      { id: "s63" as EngineId, label: "V8" },
                    ]}
                  />
                  <div
                    title="Adjust pass-by receding fadeout linger (+0% standard to +60% longer tail)"
                    className="flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2"
                  >
                    <span className="text-[9px] uppercase tracking-[0.14em] text-white/55">Fade</span>
                    {[10, 20, 30].map((pct) => (
                      <button
                        key={pct}
                        onClick={() => changePassTail(pct)}
                        className={`h-5 rounded-full px-1.5 text-[9px] font-medium tabular-nums transition-colors ${
                          passTail === pct ? "bg-white text-black" : "text-white/55 hover:text-white"
                        }`}
                      >
                        +{pct}%
                      </button>
                    ))}
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={5}
                      value={passTail}
                      onChange={(e) => changePassTail(Number(e.target.value))}
                      className="h-1 w-14 cursor-pointer accent-white"
                    />
                    <span className="w-8 text-right text-[9.5px] font-medium tabular-nums text-white">
                      +{passTail}%
                    </span>
                  </div>
                </>
              )}
              <Segmented
                title="Landing screen shake (K)"
                value={shake}
                onChange={changeShake}
                options={SHAKES.map((s) => ({ id: s.gain, label: s.gain === 0 ? "Shake off" : s.label }))}
              />
            </div>

            {mode === "aor" && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2 py-1 backdrop-blur-md">
                <div title="Art of Rally camera levels 1–8 ([ / ] keys)" className="flex items-center rounded-full border border-white/10 bg-white/[0.04] p-0.5">
                  {AOR_LEVELS.map((lv) => (
                    <button
                      key={lv.level}
                      title={`Cam ${lv.level} · ${lv.label} — Distance ${lv.dist}m, Height ${lv.height}m (${lv.slantDist.toFixed(0)}m, ${lv.pitchDeg}°)`}
                      onClick={() => changeAorLevel(lv.level)}
                      className={`h-6 rounded-full px-2 text-[9.5px] font-medium uppercase tracking-[0.14em] transition-colors ${
                        aorLevel === lv.level ? "bg-white text-black" : "text-white/55 hover:text-white"
                      }`}
                    >
                      C{lv.level}
                    </button>
                  ))}
                </div>
                <Segmented
                  title="Camera rotation tracking behind the car (0% world-locked, 100% locked behind tail)"
                  value={aorRot}
                  onChange={changeAorRot}
                  options={[
                    { id: 0, label: "Rot 0%" },
                    { id: 50, label: "50%" },
                    { id: 85, label: "85%" },
                    { id: 100, label: "100%" },
                  ]}
                />
                <Segmented
                  title="Field of View (35° tight – 48° wide)"
                  value={aorFov}
                  onChange={changeAorFov}
                  options={[
                    { id: 35, label: "35°" },
                    { id: 42, label: "42°" },
                    { id: 48, label: "48°" },
                  ]}
                />
              </div>
            )}

            {/* cameras (chase · cockpit · cinematic · cine v2 · art of rally) · 3 drift showcase poses · restart · quality · letterbox */}
            <div className="flex flex-wrap items-center justify-center gap-1 rounded-full border border-white/10 bg-black/45 px-2 py-1.5 backdrop-blur-md">
              {CAMS.map((s) => (
                <button
                  key={s.id}
                  title={s.title}
                  onClick={() => choose(s.id)}
                  className={`h-7 rounded-full px-3 text-[10px] font-medium uppercase tracking-[0.18em] transition-colors ${
                    (pose === "off" || poseCustomCam) && mode === s.id ? "bg-white text-black" : "text-white/60 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <div className="mx-1 h-4 w-px bg-white/15" />
              {POSES.map((p) => (
                <button
                  key={p.id}
                  title={p.title}
                  onClick={() => launchPose(p.id)}
                  className={`h-7 rounded-full px-3 text-[10px] font-medium uppercase tracking-[0.16em] transition-colors ${
                    pose === p.id ? "bg-amber-400 text-black" : "text-amber-200/80 hover:bg-amber-400/20 hover:text-amber-100"
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <div className="mx-1 h-4 w-px bg-white/15" />
              <button
                title="Restart simulation (R)"
                onClick={restart}
                className="grid h-7 w-7 place-items-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7" />
                  <path d="M3 4v5h5" />
                </svg>
              </button>
              <select
                value={quality}
                onChange={(e) => changeQuality(e.target.value as Quality)}
                title="Visual quality"
                className="h-7 cursor-pointer rounded-full bg-transparent px-2 text-[10px] uppercase tracking-[0.2em] text-white/60 outline-none hover:text-white"
              >
                {QUALITIES.map((q) => (
                  <option key={q} value={q} className="bg-neutral-900 text-white">
                    {q}
                  </option>
                ))}
              </select>
              <button
                title="Letterbox (L)"
                onClick={() => setBars((v) => !v)}
                className={`grid h-7 w-7 place-items-center rounded-full transition-colors ${bars ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="6" width="18" height="12" rx="1.5" />
                </svg>
              </button>
              <button
                title="Back to Menu (Esc)"
                onClick={returnToMenu}
                className="h-7 rounded-full px-2.5 text-[10px] font-medium uppercase tracking-[0.2em] text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                Menu
              </button>
            </div>
          </div>
        </>
      )}

      {/* loading */}
      <div className={`pointer-events-none absolute inset-0 grid place-items-center bg-black transition-opacity duration-1000 ${ready && !error ? "opacity-0" : "opacity-100"}`}>
        <div className="w-72 text-center">
          <div className="text-[11px] uppercase tracking-[0.5em] text-white/70">{gravel ? theme.name : "Apex Rally"}</div>
          <div className="mt-2 text-[10px] uppercase tracking-[0.3em] text-white/35">
            {error
              ? "WebGL error"
              : gravel
                ? `${theme.event} · ${theme.difficulty}${snow ? " · snow" : wet ? " · wet & mud" : ""} · building stage`
                : snow
                  ? "Building winter circuit"
                  : wet
                    ? "Building wet circuit"
                    : "Building circuit"}
          </div>
          <div className="mt-6 h-px w-full bg-white/10">
            <div className="h-px bg-white/80 transition-all duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          {error && <div className="mt-4 text-[10px] leading-relaxed text-red-300/80">{error}</div>}
        </div>
      </div>
    </div>
  );
}
