import { useCallback, useEffect, useRef, useState } from "react";
import { MENU_CARS, type LiveryStyle, type MenuCar } from "../menu/garageData";
import { MenuShowroom, type MenuTheme } from "../menu/MenuShowroom";
import type { CarDesign } from "../sim/carModel";
import type { StageId, ZipVisualVersion } from "../sim/theme";

export interface MenuSelection {
  car: MenuCar;
  livery: LiveryStyle;
  design: CarDesign;
  stage: StageId;
  visualVersion: ZipVisualVersion;
  theme: MenuTheme;
}

interface StartMenuProps {
  initialCarId?: string;
  initialLiveryId?: number;
  initialDesign?: CarDesign;
  initialStage?: StageId;
  initialVisualVersion?: ZipVisualVersion;
  initialTheme?: MenuTheme;
  onStart: (selection: MenuSelection) => void;
  onOpenPeopleAssets?: () => void;
}

const DESIGN_OPTIONS: { id: CarDesign; label: string }[] = [
  { id: "customglb", label: "custom glb skin (default)" },
  { id: "celica", label: "celica gt-four" },
  { id: "evo9", label: "lancer evo ix (glb)" },
  { id: "porsche924", label: "porsche 924 gtr (glb)" },
  { id: "imprezawrc", label: "subaru impreza wrc (glb)" },
  { id: "impreza99", label: "impreza rally '99 gt4 (glb)" },
  { id: "evo9dirt2", label: "evo ix dirt 2 (glb)" },
  { id: "porsche996", label: "porsche 996 gt300 (glb)" },
  { id: "impreza", label: "impreza '04" },
];

const MENU_STAGE_OPTIONS: { id: StageId; label: string }[] = [
  { id: "composition", label: "composition ridge (zip)" },
  { id: "composition_snow", label: "composition snow (zip)" },
  { id: "composition_snow_v2", label: "composition snow v2 (advance)" },
  { id: "recreation", label: "recreation ridge (zip)" },
  { id: "meadow_ridge", label: "meadow ridge" },
  { id: "ouninpohja", label: "ouninpohja" },
  { id: "ounin_v3", label: "ouninpohja v3" },
  { id: "ounin_stylized", label: "ouninpohja stylized (zip)" },
  { id: "ounin_grand", label: "ouninpohja × stylized" },
  { id: "apex", label: "apex circuit" },
  { id: "lakeland", label: "lakeland v2" },
  { id: "apex2", label: "apex v2" },
];

const THEME_OPTIONS: { id: MenuTheme; label: string; bg: string }[] = [
  { id: "sakura", label: "sakura", bg: "linear-gradient(180deg, #fdf0bd 0%, #fef7db 24%, #fcf8ee 46%, #f5e5e8 100%)" },
  { id: "winter", label: "winter", bg: "linear-gradient(180deg, #dfecfa 0%, #edf4fc 24%, #f5f8fc 46%, #eaf0f7 100%)" },
  { id: "autumn", label: "autumn", bg: "linear-gradient(180deg, #fcdba6 0%, #fde7c6 24%, #fcf2e3 46%, #f1d9c9 100%)" },
];

const VISUAL_VERSION_OPTIONS: { id: ZipVisualVersion; label: string }[] = [
  { id: "zip", label: "zip asli (setelan .zip)" },
  { id: "legacy", label: "versi lama" },
];

function FlagIcon({ flag }: { flag: MenuCar["flag"] }) {
  if (flag.dir === "japan") {
    return (
      <svg width="21" height="14" viewBox="0 0 21 14" aria-hidden="true" className="block shrink-0 border border-black/10">
        <rect x="0" y="0" width="21" height="14" fill={flag.colors[0]} />
        <circle cx="10.5" cy="7" r="4.1" fill={flag.colors[1]} />
      </svg>
    );
  }
  if (flag.dir === "vertical") {
    return (
      <svg width="21" height="14" viewBox="0 0 21 14" aria-hidden="true" className="block shrink-0">
        <rect x="0" y="0" width="7" height="14" fill={flag.colors[0]} />
        <rect x="7" y="0" width="7" height="14" fill={flag.colors[1]} />
        <rect x="14" y="0" width="7" height="14" fill={flag.colors[2]} />
      </svg>
    );
  }
  if (flag.dir === "horizontal") {
    return (
      <svg width="21" height="14" viewBox="0 0 21 14" aria-hidden="true" className="block shrink-0">
        <rect x="0" y="0" width="21" height="4.67" fill={flag.colors[0]} />
        <rect x="0" y="4.67" width="21" height="4.67" fill={flag.colors[1]} />
        <rect x="0" y="9.33" width="21" height="4.67" fill={flag.colors[2]} />
      </svg>
    );
  }
  return (
    <svg width="21" height="14" viewBox="0 0 21 14" aria-hidden="true" className="block shrink-0">
      <rect x="0" y="0" width="21" height="14" fill={flag.colors[0]} />
      <rect x="6" y="0" width="3.5" height="14" fill={flag.colors[1]} />
      <rect x="0" y="5.25" width="21" height="3.5" fill={flag.colors[1]} />
    </svg>
  );
}

export default function StartMenu({ initialCarId, initialLiveryId, initialDesign = "customglb", initialStage, initialVisualVersion = "zip", initialTheme = "sakura", onStart, onOpenPeopleAssets }: StartMenuProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const showroomRef = useRef<MenuShowroom | null>(null);

  const [carIndex, setCarIndex] = useState(() => {
    const idx = initialCarId ? MENU_CARS.findIndex((c) => c.id === initialCarId) : 0;
    return idx >= 0 ? idx : 0;
  });
  const [liveryIndex, setLiveryIndex] = useState(() => {
    const cIdx = initialCarId ? Math.max(0, MENU_CARS.findIndex((c) => c.id === initialCarId)) : 0;
    const lIdx = initialLiveryId ? MENU_CARS[cIdx].liveries.findIndex((l) => l.id === initialLiveryId) : 0;
    return lIdx >= 0 ? lIdx : 0;
  });
  const [design, setDesign] = useState<CarDesign>(initialDesign);
  const [stage, setStage] = useState<StageId>(() => initialStage ?? MENU_CARS[0].stage);
  const [visualVersion, setVisualVersion] = useState<ZipVisualVersion>(initialVisualVersion);
  const [theme, setTheme] = useState<MenuTheme>(initialTheme);
  const [activeRow, setActiveRow] = useState<"car" | "livery" | "design" | "stage" | "visual" | "theme">("livery");
  const [contextLost, setContextLost] = useState(false);

  const car = MENU_CARS[carIndex];
  const livery = car.liveries[liveryIndex % car.liveries.length] ?? car.liveries[0];

  const stepCar = useCallback((dir: number) => {
    const next = (carIndex + dir + MENU_CARS.length) % MENU_CARS.length;
    setActiveRow("car");
    setCarIndex(next);
    setDesign(MENU_CARS[next].defaultDesign);
    setLiveryIndex(0);
  }, [carIndex]);

  const stepLivery = useCallback((dir: number) => {
    setActiveRow("livery");
    const activeCar = MENU_CARS[carIndex];
    const len = activeCar.liveries.length;
    const nextIdx = (liveryIndex + dir + len) % len;
    setLiveryIndex(nextIdx);
  }, [carIndex, liveryIndex]);

  const stepDesign = useCallback((dir = 1) => {
    setActiveRow("design");
    setDesign((d) => {
      const idx = Math.max(0, DESIGN_OPTIONS.findIndex((o) => o.id === d));
      return DESIGN_OPTIONS[(idx + dir + DESIGN_OPTIONS.length) % DESIGN_OPTIONS.length].id;
    });
  }, []);

  const stepStage = useCallback((dir = 1) => {
    setActiveRow("stage");
    setStage((s) => {
      const idx = Math.max(0, MENU_STAGE_OPTIONS.findIndex((o) => o.id === s));
      return MENU_STAGE_OPTIONS[(idx + dir + MENU_STAGE_OPTIONS.length) % MENU_STAGE_OPTIONS.length].id;
    });
  }, []);

  const stepVisualVersion = useCallback((dir = 1) => {
    setActiveRow("visual");
    setVisualVersion((v) => {
      const idx = Math.max(0, VISUAL_VERSION_OPTIONS.findIndex((o) => o.id === v));
      return VISUAL_VERSION_OPTIONS[(idx + dir + VISUAL_VERSION_OPTIONS.length) % VISUAL_VERSION_OPTIONS.length].id;
    });
  }, []);

  const stepTheme = useCallback((dir = 1) => {
    setActiveRow("theme");
    setTheme((t) => {
      const idx = Math.max(0, THEME_OPTIONS.findIndex((o) => o.id === t));
      return THEME_OPTIONS[(idx + dir + THEME_OPTIONS.length) % THEME_OPTIONS.length].id;
    });
  }, []);

  const shuffle = useCallback(() => {
    const nextCar = (carIndex + 1 + Math.floor(Math.random() * Math.max(1, MENU_CARS.length - 1))) % MENU_CARS.length;
    const livs = MENU_CARS[nextCar].liveries;
    const nextLiv = Math.floor(Math.random() * livs.length);
    setCarIndex(nextCar);
    setDesign(MENU_CARS[nextCar].defaultDesign);
    setLiveryIndex(nextLiv);
  }, [carIndex]);

  const launch = useCallback(() => {
    onStart({ car, livery, design, stage, visualVersion, theme });
  }, [car, livery, design, stage, visualVersion, theme, onStart]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let showroom: MenuShowroom | null = null;
    try {
      showroom = new MenuShowroom(canvas, car, livery, design, theme);
      showroomRef.current = showroom;
    } catch {
      setContextLost(true);
    }
    const onResize = () => showroomRef.current?.resize();
    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => setContextLost(false);
    window.addEventListener("resize", onResize);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      showroom?.dispose();
      showroomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      showroomRef.current?.setCar(car, livery, design);
    } catch {
      setContextLost(true);
    }
  }, [car, livery, design]);

  useEffect(() => {
    try {
      showroomRef.current?.setTheme(theme);
    } catch {
      setContextLost(true);
    }
  }, [theme]);

  useEffect(() => {
    const rows: ("car" | "livery" | "design" | "stage" | "visual" | "theme")[] =
      ["car", "livery", "design", "stage", "visual", "theme"];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "arrowup" || k === "w") {
        e.preventDefault();
        setActiveRow((r) => {
          const idx = Math.max(0, rows.indexOf(r));
          return rows[(idx + rows.length - 1) % rows.length];
        });
      } else if (k === "arrowdown" || k === "s") {
        e.preventDefault();
        setActiveRow((r) => {
          const idx = rows.indexOf(r);
          return rows[(idx + 1) % rows.length];
        });
      } else if (k === "arrowleft" || k === "a") {
        e.preventDefault();
        if (activeRow === "car") stepCar(-1);
        else if (activeRow === "livery") stepLivery(-1);
        else if (activeRow === "design") stepDesign(-1);
        else if (activeRow === "stage") stepStage(-1);
        else if (activeRow === "visual") stepVisualVersion(-1);
        else stepTheme(-1);
      } else if (k === "arrowright" || k === "d") {
        e.preventDefault();
        if (activeRow === "car") stepCar(1);
        else if (activeRow === "livery") stepLivery(1);
        else if (activeRow === "design") stepDesign(1);
        else if (activeRow === "stage") stepStage(1);
        else if (activeRow === "visual") stepVisualVersion(1);
        else stepTheme(1);
      } else if (k === "x") {
        e.preventDefault();
        shuffle();
      } else if (k === "p" && onOpenPeopleAssets) {
        e.preventDefault();
        onOpenPeopleAssets();
      } else if (k === "enter" || k === " ") {
        e.preventDefault();
        launch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeRow, stepCar, stepLivery, stepDesign, stepStage, stepVisualVersion, stepTheme, shuffle, launch, onOpenPeopleAssets]);

  const labelColClass = "w-[clamp(180px,19.6vw,300px)] shrink-0";
  const rowTextClass = "text-[clamp(13px,1.06vw,17px)] leading-[1.48] font-normal tracking-[-0.005em]";
  const activeBg = THEME_OPTIONS.find((o) => o.id === theme)?.bg ?? THEME_OPTIONS[0].bg;

  return (
    <div
      className="fixed inset-0 overflow-hidden select-none"
      style={{
        background: activeBg,
      }}
    >
      <canvas ref={canvasRef} className={`absolute inset-0 h-full w-full ${contextLost ? "opacity-0" : "opacity-100"}`} />

      {/* Left-aligned showroom info & selector matching the exact layout */}
      <div className="pointer-events-none relative z-10 flex h-full w-full flex-col justify-start pl-[7.5vw] pt-[12.2vh] pr-6">
        {/* Group | Year */}
        <h1 className="text-[clamp(28px,3.1vw,46px)] font-bold leading-none tracking-[-0.015em] text-[#7f7b6e] lowercase">
          {car.group} | {car.year}
        </h1>

        {/* Car & Livery selectors */}
        <div className={`mt-[3.8vh] flex flex-col gap-[1.1vh] ${rowTextClass}`}>
          {/* Car row */}
          <div className={`flex items-center ${activeRow === "car" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepCar(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              car
            </button>
            <div className="pointer-events-auto relative flex items-center">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous car"
                  onClick={() => stepCar(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next car"
                  onClick={() => stepCar(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepCar(1)}
                className="cursor-pointer text-left lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {car.name}
              </button>
            </div>
          </div>

          {/* Livery row */}
          <div className={`flex items-center ${activeRow === "livery" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepLivery(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              livery
            </button>
            <div className="pointer-events-auto relative flex items-center gap-3">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous livery"
                  onClick={() => stepLivery(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next livery"
                  onClick={() => stepLivery(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepLivery(1)}
                className="cursor-pointer text-left tabular-nums lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {livery.id}
                {livery.label ? ` · ${livery.label}` : ""}
              </button>
            </div>
          </div>

          {/* Body / skin option row */}
          <div className={`flex items-center ${activeRow === "design" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepDesign(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              skin / body
            </button>
            <div className="pointer-events-auto relative flex items-center">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous body skin"
                  onClick={() => stepDesign(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next body skin"
                  onClick={() => stepDesign(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepDesign(1)}
                className="cursor-pointer text-left lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {DESIGN_OPTIONS.find((o) => o.id === design)?.label ?? design}
              </button>
            </div>
          </div>

          {/* Stage / track map row */}
          <div className={`flex items-center ${activeRow === "stage" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepStage(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              stage / map
            </button>
            <div className="pointer-events-auto relative flex items-center">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous stage"
                  onClick={() => stepStage(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next stage"
                  onClick={() => stepStage(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepStage(1)}
                className="cursor-pointer text-left lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {MENU_STAGE_OPTIONS.find((o) => o.id === stage)?.label ?? stage}
              </button>
            </div>
          </div>

          {/* Visual preset row (Zip Asli vs Versi Lama) */}
          <div className={`flex items-center ${activeRow === "visual" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepVisualVersion(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              lighting / preset
            </button>
            <div className="pointer-events-auto relative flex items-center">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous lighting preset"
                  onClick={() => stepVisualVersion(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next lighting preset"
                  onClick={() => stepVisualVersion(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepVisualVersion(1)}
                className="cursor-pointer text-left lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {VISUAL_VERSION_OPTIONS.find((o) => o.id === visualVersion)?.label ?? visualVersion}
              </button>
            </div>
          </div>

          {/* Menu visual theme row (sakura / winter / autumn) */}
          <div className={`flex items-center ${activeRow === "theme" ? "text-[#eb8a1c]" : "text-[#1d1c19]"}`}>
            <button
              type="button"
              onClick={() => stepTheme(1)}
              className={`${labelColClass} pointer-events-auto cursor-pointer text-left lowercase focus-visible:outline-none`}
            >
              theme
            </button>
            <div className="pointer-events-auto relative flex items-center">
              <div className="absolute -left-5 flex items-center gap-[3px]">
                <button
                  type="button"
                  aria-label="Previous menu theme"
                  onClick={() => stepTheme(-1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="4,0 0,3 4,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next menu theme"
                  onClick={() => stepTheme(1)}
                  className="cursor-pointer p-0.5 leading-none opacity-85 hover:opacity-100 focus-visible:outline-none"
                >
                  <svg width="4" height="6" viewBox="0 0 4 6" fill="currentColor" aria-hidden="true">
                    <polygon points="0,0 4,3 0,6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepTheme(1)}
                className="cursor-pointer text-left lowercase whitespace-nowrap focus-visible:outline-none"
              >
                {THEME_OPTIONS.find((o) => o.id === theme)?.label ?? theme}
              </button>
            </div>
          </div>
        </div>

        {/* Flag + technical spec list */}
        <div className="mt-[7.5vh]">
          <div className="mb-[1.4vh]">
            <FlagIcon flag={car.flag} />
          </div>
          <div className={`flex flex-col gap-[0.22vh] text-[#1d1c19] lowercase ${rowTextClass}`}>
            <div className="flex items-baseline">
              <span className={labelColClass}>engine</span>
              <span className="tabular-nums">{car.specs.engine}</span>
            </div>
            <div className="flex items-baseline">
              <span className={labelColClass}>aspiration</span>
              <span>{car.specs.aspiration}</span>
            </div>
            <div className="flex items-baseline">
              <span className={labelColClass}>transmission</span>
              <span>{car.specs.transmission}</span>
            </div>
            <div className="flex items-baseline">
              <span className={labelColClass}>odometer</span>
              <span className="tabular-nums">{car.specs.odometer}</span>
            </div>
            <div className="flex items-baseline">
              <span className={labelColClass}>events</span>
              <span className="tabular-nums">{car.specs.events}</span>
            </div>
            <div className="flex items-baseline">
              <span className={labelColClass}>podiums</span>
              <span className="tabular-nums">{car.specs.podiums}</span>
            </div>
          </div>
        </div>

        {/* Description prose */}
        <p className="mt-[3.4vh] max-w-[clamp(340px,36.8vw,565px)] text-[clamp(12.5px,0.98vw,15.5px)] leading-[1.52] text-[#211f1d] lowercase">
          {car.description}
        </p>

        {/* Bottom prompt actions */}
        <div className={`mt-[4.8vh] flex flex-wrap items-center gap-4 text-[#1d1c19] ${rowTextClass}`}>
          <button
            type="button"
            onClick={launch}
            className="pointer-events-auto flex cursor-pointer items-center gap-3 px-5 py-2.5 rounded-full bg-[#1d1c19] text-white shadow-md hover:bg-[#eb8a1c] active:scale-95 transition-all focus-visible:outline-none"
            title="Klik atau tekan Enter / Spasi untuk jalankan game"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-white/20 text-[11px] font-bold leading-none text-white">
              ↵
            </span>
            <span className="text-xs font-semibold tracking-wider uppercase">Jalankan Game · Start</span>
          </button>

          <button
            type="button"
            onClick={shuffle}
            className="pointer-events-auto flex cursor-pointer items-center gap-2.5 px-3.5 py-2 rounded-full border border-black/15 bg-white/40 hover:bg-white/80 active:scale-95 transition-all lowercase focus-visible:outline-none"
          >
            <span className="grid h-5 w-5 place-items-center rounded-full bg-[#0f0e0d] text-[10px] font-bold leading-none text-white">
              X
            </span>
            <span className="text-xs">shuffle</span>
          </button>

          {onOpenPeopleAssets && (
            <button
              type="button"
              onClick={onOpenPeopleAssets}
              className="pointer-events-auto flex cursor-pointer items-center gap-2.5 px-3.5 py-2 rounded-full border border-black/15 bg-white/40 hover:bg-white/80 active:scale-95 transition-all lowercase focus-visible:outline-none"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-[#0f0e0d] text-[10px] font-bold leading-none text-white">
                P
              </span>
              <span className="text-xs">spectators</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
