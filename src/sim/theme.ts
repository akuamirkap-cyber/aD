import type { DriverConfig } from "./driver";
import type { TrackOptions } from "./track";
import type { VehicleConfig } from "./vehicle";

export type StageId =
  | "composition"
  | "composition_snow"
  | "composition_snow_v2"
  | "recreation"
  | "meadow_ridge"
  | "ouninpohja"
  | "ounin_stylized"
  | "ounin_grand"
  | "ounin_v3"
  | "apex"
  | "lakeland"
  | "apex2";

export type SmokeStyle = "smoke" | "dust" | "snow" | "spray";
export type WeatherMode = "dry" | "dry2" | "wet" | "snow";
export type ColorStyleId = "blue" | "gold" | "crimson" | "sunset" | "nordic" | "emerald";
export type HdriMode = "auto" | "composition" | "recreation" | "procedural";
export type ZipVisualVersion = "zip" | "legacy";

export interface Atmosphere {
  sunElevation: number;
  sunAzimuth: number;
  sunColor: [number, number, number];
  sunIntensity: number;
  hemiIntensity: number;
  hemiSky: [number, number, number];
  hemiGround: [number, number, number];
  fogColor: [number, number, number];
  horizonColor?: [number, number, number];
  sunFogColor?: [number, number, number];
  fogDensity: number;
  zenith: [number, number, number];
  mid: [number, number, number];
  warmth: number;
  cloudCover: number;
  exposure: number;
  envIntensity: number;
  hazeStrength?: number;
  saturation?: number;
}

export interface ColorStylePreset {
  id: ColorStyleId;
  label: string;
  atmosphere: Atmosphere;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  contrast: number;
  sunVeil: number;
}

export interface StageTheme {
  id: StageId;
  name: string;
  event: string;
  difficulty: string;
  surface: "gravel" | "asphalt";
  defaultSmoke: SmokeStyle;
  snow?: boolean;
  wet?: boolean;
  dryDirt?: boolean;
  customWorld?: "ounin" | "ouninZip" | "meadow" | "recreation" | "composition";
  ouninVariant?: "stylized" | "combined" | "v3";
  paint: number;
  paintMetalness: number;
  track: TrackOptions;
  terrain: {
    hillAmp?: number;
    mountainAmp?: number;
    foothillAmp?: number;
    scale?: number;
    lakes?: boolean;
  };
  vehicle: Partial<VehicleConfig>;
  driver: Partial<DriverConfig>;
  atmosphere: Atmosphere;
}

const BLUE_ATMOS: Atmosphere = {
  sunElevation: 22,
  sunAzimuth: 205,
  sunColor: [1.0, 0.89, 0.72],
  sunIntensity: 2.35,
  hemiIntensity: 0.92,
  hemiSky: [0.58, 0.76, 0.98],
  hemiGround: [0.22, 0.25, 0.19],
  fogColor: [0.68, 0.83, 0.96],
  horizonColor: [0.80, 0.90, 0.99],
  sunFogColor: [1.0, 0.78, 0.48],
  fogDensity: 0.00038,
  zenith: [0.09, 0.26, 0.62],
  mid: [0.28, 0.56, 0.88],
  warmth: 0.62,
  cloudCover: 0.48,
  exposure: 0.92,
  envIntensity: 1.0,
  hazeStrength: 0.72,
  saturation: 1.18,
};

// Exact lighting/atmosphere from realistic-plant-scene-composition (1).zip (timeOfDay = 0.5, elev = 64deg, az = 122deg)
export const COMPOSITION_ZIP_ATMOS: Atmosphere = {
  ...BLUE_ATMOS,
  sunElevation: 64,
  sunAzimuth: 122,
  sunColor: [1.0, 0.92158, 0.74540],
  sunIntensity: 3.15,
  hemiIntensity: 1.75,
  hemiSky: [0.35, 0.58, 0.84],
  hemiGround: [0.34, 0.30, 0.22],
  fogColor: [0.522, 0.638, 0.694],
  horizonColor: [0.522, 0.638, 0.694],
  sunFogColor: [1.0, 0.92, 0.75],
  fogDensity: 0.00145,
  zenith: [0.2015, 0.4793, 0.8069],
  mid: [0.36, 0.56, 0.76],
  warmth: 0.22,
  cloudCover: 0.42,
  exposure: 1.0,
  envIntensity: 0.55,
  hazeStrength: 0.22,
  saturation: 1.13,
};

// Exact Alpine Winter ("snow") atmosphere from realistic-plant-scene-composition (2).zip (ICE_SUN / ICE_FOG)
export const COMPOSITION_SNOW_ATMOS: Atmosphere = {
  ...BLUE_ATMOS,
  sunElevation: 48,
  sunAzimuth: 118,
  sunColor: [1.0, 0.985, 0.94],
  sunIntensity: 2.75,
  hemiIntensity: 1.55,
  hemiSky: [0.68, 0.80, 0.96],
  hemiGround: [0.56, 0.64, 0.76],
  fogColor: [0.839, 0.894, 0.957],
  horizonColor: [0.86, 0.91, 0.97],
  sunFogColor: [1.0, 0.94, 0.86],
  fogDensity: 0.00115,
  zenith: [0.20, 0.44, 0.78],
  mid: [0.48, 0.68, 0.88],
  warmth: 0.16,
  cloudCover: 0.45,
  exposure: 0.92,
  envIntensity: 0.62,
  hazeStrength: 0.24,
  saturation: 1.12,
};

export const COMPOSITION_LEGACY_ATMOS: Atmosphere = {
  ...BLUE_ATMOS,
  sunElevation: 34,
  sunAzimuth: 122,
  sunColor: [1.0, 0.96, 0.88],
  sunIntensity: 2.85,
  hemiIntensity: 1.08,
  hemiSky: [0.64, 0.82, 1.0],
  hemiGround: [0.24, 0.20, 0.12],
  fogColor: [0.74, 0.82, 0.86],
  horizonColor: [0.80, 0.89, 0.94],
  sunFogColor: [1.0, 0.92, 0.76],
  fogDensity: 0.00036,
  zenith: [0.09, 0.30, 0.72],
  mid: [0.30, 0.56, 0.86],
  warmth: 0.42,
  cloudCover: 0.42,
  exposure: 1.04,
  envIntensity: 1.15,
  hazeStrength: 0.52,
  saturation: 1.15,
};

// Exact lighting/atmosphere from realistic-plant-scene-recreation (2).zip (sunColor 0xffb066 @ 5.6, hemi 0xb4c6ee/0x8a7450 @ 1.9, exposure 1.3)
export const RECREATION_ZIP_ATMOS: Atmosphere = {
  ...BLUE_ATMOS,
  sunElevation: 27.97,
  sunAzimuth: 212,
  sunColor: [1.0, 0.43415, 0.13287],
  sunIntensity: 5.6,
  hemiIntensity: 1.9,
  hemiSky: [0.45641, 0.56471, 0.85499],
  hemiGround: [0.25415, 0.17465, 0.08022],
  fogColor: [0.46, 0.50, 0.62],
  horizonColor: [0.82, 0.66, 0.62],
  sunFogColor: [1.15, 0.70, 0.36],
  fogDensity: 0.00042,
  zenith: [0.11, 0.24, 0.58],
  mid: [0.30, 0.40, 0.66],
  warmth: 0.78,
  cloudCover: 0.45,
  exposure: 1.30,
  envIntensity: 0.85,
  hazeStrength: 0.0,
  saturation: 1.06,
};

export const RECREATION_LEGACY_ATMOS: Atmosphere = {
  ...BLUE_ATMOS,
  sunElevation: 28,
  sunAzimuth: 212,
  sunColor: [1.0, 0.78, 0.52],
  sunIntensity: 5.4,
  hemiIntensity: 1.9,
  hemiSky: [0.58, 0.68, 0.92],
  hemiGround: [0.36, 0.27, 0.14],
  fogColor: [0.56, 0.62, 0.72],
  horizonColor: [0.84, 0.70, 0.64],
  sunFogColor: [1.0, 0.72, 0.40],
  fogDensity: 0.00038,
  zenith: [0.11, 0.24, 0.58],
  mid: [0.30, 0.40, 0.66],
  warmth: 0.72,
  cloudCover: 0.45,
  exposure: 1.24,
  envIntensity: 1.20,
  hazeStrength: 0.56,
  saturation: 1.10,
};

export function getZipStageAtmosphere(
  kind: "composition" | "recreation",
  ver: ZipVisualVersion,
  snow = false,
): Atmosphere {
  if (kind === "composition") {
    if (snow) return COMPOSITION_SNOW_ATMOS;
    return ver === "legacy" ? COMPOSITION_LEGACY_ATMOS : COMPOSITION_ZIP_ATMOS;
  }
  return ver === "legacy" ? RECREATION_LEGACY_ATMOS : RECREATION_ZIP_ATMOS;
}

export const COLOR_STYLES: Record<ColorStyleId, ColorStylePreset> = {
  blue: {
    id: "blue",
    label: "Azure",
    atmosphere: { ...BLUE_ATMOS },
    shadowTint: [0.95, 0.98, 1.05],
    highlightTint: [1.02, 1.0, 0.96],
    contrast: 0.16,
    sunVeil: 0.12,
  },
  gold: {
    id: "gold",
    label: "Golden Hour",
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 13,
      sunColor: [1.0, 0.78, 0.50],
      sunIntensity: 2.45,
      hemiSky: [0.62, 0.74, 0.92],
      hemiGround: [0.26, 0.22, 0.16],
      fogColor: [0.78, 0.80, 0.88],
      horizonColor: [0.94, 0.84, 0.70],
      sunFogColor: [1.0, 0.68, 0.34],
      fogDensity: 0.00044,
      zenith: [0.11, 0.24, 0.56],
      mid: [0.36, 0.54, 0.80],
      warmth: 0.92,
      cloudCover: 0.44,
      exposure: 0.95,
      hazeStrength: 0.82,
      saturation: 1.24,
    },
    shadowTint: [0.96, 0.94, 1.04],
    highlightTint: [1.06, 0.99, 0.90],
    contrast: 0.19,
    sunVeil: 0.20,
  },
  crimson: {
    id: "crimson",
    label: "Dusk Peach",
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 9,
      sunColor: [1.0, 0.66, 0.44],
      sunIntensity: 2.25,
      hemiIntensity: 0.86,
      hemiSky: [0.64, 0.66, 0.88],
      hemiGround: [0.22, 0.18, 0.18],
      fogColor: [0.76, 0.72, 0.84],
      horizonColor: [0.96, 0.76, 0.68],
      sunFogColor: [1.0, 0.56, 0.38],
      fogDensity: 0.00048,
      zenith: [0.12, 0.18, 0.46],
      mid: [0.42, 0.46, 0.74],
      warmth: 1.0,
      cloudCover: 0.52,
      exposure: 0.96,
      hazeStrength: 0.85,
      saturation: 1.22,
    },
    shadowTint: [0.94, 0.93, 1.06],
    highlightTint: [1.07, 0.96, 0.91],
    contrast: 0.21,
    sunVeil: 0.24,
  },
  sunset: {
    id: "sunset",
    label: "Amber",
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 16,
      sunColor: [1.0, 0.83, 0.58],
      sunIntensity: 2.4,
      fogColor: [0.74, 0.82, 0.90],
      horizonColor: [0.92, 0.87, 0.76],
      sunFogColor: [1.0, 0.74, 0.42],
      warmth: 0.82,
      cloudCover: 0.40,
      exposure: 0.93,
      saturation: 1.20,
    },
    shadowTint: [0.96, 0.97, 1.03],
    highlightTint: [1.04, 1.0, 0.93],
    contrast: 0.17,
    sunVeil: 0.16,
  },
  nordic: {
    id: "nordic",
    label: "Nordic Crisp",
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 24,
      sunColor: [0.98, 0.96, 0.92],
      sunIntensity: 2.2,
      hemiSky: [0.62, 0.80, 0.99],
      hemiGround: [0.24, 0.27, 0.25],
      fogColor: [0.72, 0.86, 0.97],
      horizonColor: [0.84, 0.93, 1.0],
      sunFogColor: [0.98, 0.90, 0.76],
      fogDensity: 0.00034,
      zenith: [0.11, 0.30, 0.66],
      mid: [0.34, 0.62, 0.90],
      warmth: 0.34,
      cloudCover: 0.56,
      exposure: 0.90,
      hazeStrength: 0.64,
      saturation: 1.12,
    },
    shadowTint: [0.94, 0.98, 1.06],
    highlightTint: [1.0, 1.01, 1.0],
    contrast: 0.15,
    sunVeil: 0.08,
  },
  emerald: {
    id: "emerald",
    label: "Meadow",
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 28,
      sunColor: [1.0, 0.93, 0.80],
      sunIntensity: 2.38,
      hemiSky: [0.56, 0.80, 0.95],
      hemiGround: [0.22, 0.29, 0.18],
      fogColor: [0.69, 0.86, 0.94],
      horizonColor: [0.81, 0.93, 0.96],
      sunFogColor: [1.0, 0.85, 0.58],
      fogDensity: 0.00035,
      zenith: [0.08, 0.28, 0.60],
      mid: [0.26, 0.60, 0.84],
      warmth: 0.48,
      cloudCover: 0.45,
      exposure: 0.91,
      hazeStrength: 0.68,
      saturation: 1.24,
    },
    shadowTint: [0.95, 0.99, 1.02],
    highlightTint: [1.01, 1.02, 0.95],
    contrast: 0.16,
    sunVeil: 0.10,
  },
};

export const COLOR_STYLE_LIST: ColorStylePreset[] = Object.values(COLOR_STYLES);

const OUNIN_VEHICLE: Partial<VehicleConfig> = {
  awd: 0.38,
  muFrontX: 1.08,
  muFrontY: 1.12,
  muRearX: 0.96,
  muRearY: 0.95,
  peakSlipAngleF: 0.18,
  peakSlipAngleR: 0.21,
  rollRes: 0.020,
  powerScale: 1.38,
  airYawDamp: 340,
};

const ASPHALT_VEHICLE: Partial<VehicleConfig> = {
  awd: 0.34,
  muFrontX: 1.28,
  muFrontY: 1.34,
  muRearX: 1.14,
  muRearY: 1.12,
  peakSlipAngleF: 0.14,
  peakSlipAngleR: 0.16,
  rollRes: 0.010,
  powerScale: 1.34,
  airYawDamp: 380,
};

export const STAGES: Record<StageId, StageTheme> = {
  composition: {
    id: "composition",
    name: "Composition Ridge",
    event: "Forest Composition · Special",
    difficulty: "Cutting Banks & Ruts",
    surface: "gravel",
    defaultSmoke: "dust",
    customWorld: "composition",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 4.6,
      shoulder: 1.65,
      bankGain: 1.5,
      layoutScale: 1.0,
      shoulderDrop: 0.06,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 0,
      foothillAmp: 0,
      scale: 1.0,
      lakes: false,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.4,
      lineOffset: 0,
    },
    atmosphere: { ...COMPOSITION_ZIP_ATMOS },
  },
  composition_snow: {
    id: "composition_snow",
    name: "Col de Turini",
    event: "Winter Composition · Special",
    difficulty: "4 Sectors · Alpine Snow",
    surface: "asphalt",
    defaultSmoke: "snow",
    snow: true,
    customWorld: "composition",
    paint: 0x1646b6,
    paintMetalness: 0.34,
    track: {
      halfWidth: 4.6,
      shoulder: 1.65,
      bankGain: 1.5,
      layoutScale: 1.0,
      shoulderDrop: 0.06,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 0,
      foothillAmp: 0,
      scale: 1.0,
      lakes: false,
    },
    vehicle: ASPHALT_VEHICLE,
    driver: {
      aLat: 9.2,
      lineOffset: 0,
    },
    atmosphere: { ...COMPOSITION_SNOW_ATMOS },
  },
  composition_snow_v2: {
    id: "composition_snow_v2",
    name: "Col de Turini V2",
    event: "Winter Alpine V2 · Advance",
    difficulty: "Switchbacks · Cliff Parapets",
    surface: "asphalt",
    defaultSmoke: "snow",
    snow: true,
    customWorld: "composition",
    paint: 0x1646b6,
    paintMetalness: 0.34,
    track: {
      halfWidth: 4.6,
      shoulder: 1.65,
      bankGain: 1.5,
      layoutScale: 1.0,
      shoulderDrop: 0.06,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 0,
      foothillAmp: 0,
      scale: 1.0,
      lakes: false,
    },
    vehicle: ASPHALT_VEHICLE,
    driver: {
      aLat: 9.0,
      lineOffset: 0,
    },
    atmosphere: { ...COMPOSITION_SNOW_ATMOS },
  },
  recreation: {
    id: "recreation",
    name: "Recreation Ridge",
    event: "Realistic Forest · Special",
    difficulty: "Sunlit Dirt & Slopes",
    surface: "gravel",
    defaultSmoke: "dust",
    customWorld: "recreation",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 4.65,
      shoulder: 1.55,
      bankGain: 1.8,
      layoutScale: 1.0,
      shoulderDrop: 0.08,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 0,
      foothillAmp: 0,
      scale: 1.0,
      lakes: false,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.4,
      lineOffset: 0,
    },
    atmosphere: { ...RECREATION_ZIP_ATMOS },
  },
  ouninpohja: {
    id: "ouninpohja",
    name: "Ouninpohja",
    event: "Rally Finland · SS6",
    difficulty: "Fast Gravel & Crests",
    surface: "gravel",
    defaultSmoke: "dust",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 5.5,
      shoulder: 4.5,
      bankGain: 2.6,
      maxGrade: 0.09,
      jumpMin: 0.72,
      layoutScale: 1.12,
      shoulderDrop: 0.42,
    },
    terrain: {
      hillAmp: 1.15,
      mountainAmp: 180,
      foothillAmp: 36,
      scale: 1.12,
      lakes: true,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.6,
      lineOffset: 0,
    },
    atmosphere: { ...BLUE_ATMOS, sunAzimuth: 205 },
  },
  ounin_stylized: {
    id: "ounin_stylized",
    name: "Ouninpohja Stylized",
    event: "Jämsä Forest · Special",
    difficulty: "Technical Jumps",
    surface: "gravel",
    defaultSmoke: "dust",
    customWorld: "ouninZip",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 3.15,
      shoulder: 1.6,
      bankGain: 3.2,
      layoutScale: 1.0,
      shoulderDrop: 0.22,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 60,
      foothillAmp: 20,
      scale: 1.0,
      lakes: true,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.2,
      lineOffset: 0,
    },
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 36.87,
      sunAzimuth: 319.55,
      sunColor: [1.0, 0.94, 0.85],
      sunIntensity: 2.35,
      hemiIntensity: 0.92,
      hemiSky: [0.84, 0.89, 0.96],
      hemiGround: [0.58, 0.63, 0.38],
      fogColor: [0.7, 0.82, 0.92],
      horizonColor: [0.76, 0.86, 0.95],
      sunFogColor: [1.0, 0.84, 0.58],
      fogDensity: 0.00046,
      zenith: [0.13, 0.33, 0.72],
      mid: [0.42, 0.62, 0.85],
      warmth: 0.42,
      cloudCover: 0.5,
      exposure: 0.94,
      hazeStrength: 0.58,
      saturation: 1.12,
    },
  },
  ounin_grand: {
    id: "ounin_grand",
    name: "Ouninpohja × Stylized",
    event: "Grand Loop · Combined",
    difficulty: "Twin Big Jumps",
    surface: "gravel",
    defaultSmoke: "dust",
    customWorld: "ounin",
    ouninVariant: "combined",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 4.8,
      shoulder: 3.6,
      bankGain: 3.2,
      layoutScale: 1.0,
      shoulderDrop: 0.22,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 110,
      foothillAmp: 28,
      scale: 1.0,
      lakes: true,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.5,
      lineOffset: 0,
    },
    atmosphere: { ...BLUE_ATMOS, sunAzimuth: 212 },
  },
  ounin_v3: {
    id: "ounin_v3",
    name: "Ouninpohja V3",
    event: "Ouninpohja · Composition Flora & Asphalt",
    difficulty: "Fast Tarmac Jumps",
    surface: "asphalt",
    defaultSmoke: "smoke",
    customWorld: "ouninZip",
    ouninVariant: "v3",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 3.15,
      shoulder: 1.6,
      bankGain: 3.2,
      layoutScale: 1.0,
      shoulderDrop: 0.22,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 60,
      foothillAmp: 20,
      scale: 1.0,
      lakes: true,
    },
    vehicle: ASPHALT_VEHICLE,
    driver: {
      aLat: 9.4,
      lineOffset: 0,
    },
    atmosphere: {
      ...COMPOSITION_ZIP_ATMOS,
      sunElevation: 48,
      sunAzimuth: 318,
    },
  },
  meadow_ridge: {
    id: "meadow_ridge",
    name: "Meadow Ridge",
    event: "Countryside Gravel · Photo Stage",
    difficulty: "Sunlit Dirt & Banks",
    surface: "gravel",
    defaultSmoke: "dust",
    customWorld: "meadow",
    paint: 0xf5f6f2,
    paintMetalness: 0.16,
    track: {
      halfWidth: 4.55,
      shoulder: 1.6,
      bankGain: 2.4,
      layoutScale: 1.0,
      shoulderDrop: 0.14,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 0,
      foothillAmp: 0,
      scale: 1.0,
      lakes: false,
    },
    vehicle: OUNIN_VEHICLE,
    driver: {
      aLat: 8.4,
      lineOffset: 0,
    },
    atmosphere: {
      ...BLUE_ATMOS,
      sunElevation: 34,
      sunAzimuth: 32,
      sunColor: [1.0, 0.95, 0.85],
      sunIntensity: 2.52,
      hemiIntensity: 0.95,
      hemiSky: [0.58, 0.80, 0.99],
      hemiGround: [0.28, 0.30, 0.16],
      fogColor: [0.66, 0.83, 0.96],
      horizonColor: [0.70, 0.86, 0.98],
      sunFogColor: [1.0, 0.90, 0.70],
      fogDensity: 0.00032,
      zenith: [0.09, 0.34, 0.78],
      mid: [0.27, 0.57, 0.91],
      warmth: 0.36,
      cloudCover: 0.44,
      exposure: 0.94,
      hazeStrength: 0.54,
      saturation: 1.18,
    },
  },
  apex: {
    id: "apex",
    name: "Apex Circuit",
    event: "Alpine Tarmac · Pass",
    difficulty: "Technical Hairpins",
    surface: "asphalt",
    defaultSmoke: "smoke",
    paint: 0x1646b6,
    paintMetalness: 0.42,
    track: {
      halfWidth: 6.2,
      shoulder: 4.8,
      bankGain: 2.2,
      maxGrade: 0.08,
      jumpMin: 0.85,
      layoutScale: 1.0,
      shoulderDrop: 0.5,
    },
    terrain: {
      hillAmp: 1.0,
      mountainAmp: 620,
      foothillAmp: 58,
      scale: 1.0,
      lakes: false,
    },
    vehicle: ASPHALT_VEHICLE,
    driver: {
      aLat: 10.6,
      lineOffset: 0,
    },
    atmosphere: { ...BLUE_ATMOS, sunAzimuth: 222 },
  },
  lakeland: {
    id: "lakeland",
    name: "Lakeland V2",
    event: "Kakaristo · High Speed",
    difficulty: "Flowing Crests",
    surface: "gravel",
    defaultSmoke: "dust",
    paint: 0xf5f6f8,
    paintMetalness: 0.18,
    track: {
      halfWidth: 5.8,
      shoulder: 5.0,
      bankGain: 2.8,
      maxGrade: 0.075,
      jumpMin: 0.8,
      layoutScale: 1.48,
      shoulderDrop: 0.44,
    },
    terrain: {
      hillAmp: 1.22,
      mountainAmp: 220,
      foothillAmp: 46,
      scale: 1.48,
      lakes: true,
    },
    vehicle: {
      ...OUNIN_VEHICLE,
      powerScale: 1.44,
    },
    driver: {
      aLat: 9.0,
      lineOffset: 0,
    },
    atmosphere: { ...BLUE_ATMOS, sunAzimuth: 188 },
  },
  apex2: {
    id: "apex2",
    name: "Apex V2",
    event: "Dolomites · Grand Tour",
    difficulty: "High-Speed Tarmac",
    surface: "asphalt",
    defaultSmoke: "smoke",
    paint: 0xd61c24,
    paintMetalness: 0.34,
    track: {
      halfWidth: 6.4,
      shoulder: 5.0,
      bankGain: 2.4,
      maxGrade: 0.075,
      jumpMin: 0.9,
      layoutScale: 1.46,
      shoulderDrop: 0.5,
    },
    terrain: {
      hillAmp: 1.08,
      mountainAmp: 700,
      foothillAmp: 68,
      scale: 1.46,
      lakes: false,
    },
    vehicle: {
      ...ASPHALT_VEHICLE,
      powerScale: 1.42,
    },
    driver: {
      aLat: 11.2,
      lineOffset: 0,
    },
    atmosphere: { ...BLUE_ATMOS, sunAzimuth: 230 },
  },
};

export function resolveTheme(id: StageId, snow: boolean, wet: boolean, dry2 = false): StageTheme {
  const base = STAGES[id] ?? STAGES.ouninpohja;
  const isCompSnow =
    id === "composition_snow" ||
    id === "composition_snow_v2" ||
    (id === "composition" && snow) ||
    (id === "ounin_v3" && snow);
  const useSnow = snow || id === "composition_snow" || id === "composition_snow_v2";
  const theme: StageTheme = {
    ...base,
    surface: isCompSnow ? "asphalt" : base.surface,
    track: { ...base.track },
    terrain: { ...base.terrain },
    vehicle: { ...(isCompSnow ? ASPHALT_VEHICLE : base.vehicle) },
    driver: { ...base.driver },
    atmosphere: { ...(isCompSnow ? COMPOSITION_SNOW_ATMOS : base.atmosphere) },
  };

  if (useSnow) {
    theme.snow = true;
    theme.wet = false;
    theme.dryDirt = false;
    theme.defaultSmoke = "snow";
    theme.vehicle = {
      ...theme.vehicle,
      muFrontX: (theme.vehicle.muFrontX ?? 1.1) * 0.72,
      muFrontY: (theme.vehicle.muFrontY ?? 1.15) * 0.70,
      muRearX: (theme.vehicle.muRearX ?? 0.98) * 0.68,
      muRearY: (theme.vehicle.muRearY ?? 0.98) * 0.65,
      rollRes: 0.026,
    };
    theme.driver = {
      ...theme.driver,
      aLat: (theme.driver.aLat ?? 9.0) * 0.68,
    };
  } else if (wet) {
    theme.wet = true;
    theme.snow = false;
    theme.dryDirt = false;
    theme.defaultSmoke = "spray";
    theme.vehicle = {
      ...theme.vehicle,
      muFrontX: (theme.vehicle.muFrontX ?? 1.1) * 0.84,
      muFrontY: (theme.vehicle.muFrontY ?? 1.15) * 0.82,
      muRearX: (theme.vehicle.muRearX ?? 0.98) * 0.80,
      muRearY: (theme.vehicle.muRearY ?? 0.98) * 0.78,
      rollRes: (theme.vehicle.rollRes ?? 0.018) + 0.004,
    };
    theme.driver = {
      ...theme.driver,
      aLat: (theme.driver.aLat ?? 9.0) * 0.82,
    };
  } else if (dry2) {
    theme.dryDirt = true;
    theme.snow = false;
    theme.wet = false;
    theme.defaultSmoke = "dust";
  }

  return theme;
}
