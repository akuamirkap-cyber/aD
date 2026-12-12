export const COMP_SECTOR_COUNT = 4;
export const COMP_REF_SECTOR_LEN = 1200;

export type CompBarrierStyle = 0 | 1 | 2 | 3 | 4 | 5;
// 0 none · 1 tape · 2 guardrail · 3 sponsor boards · 4 power boards · 5 snow bank

export interface CompSectorSpec {
  id: number;
  name: string;
  code: string;
  surface: string;
  wallSide: -1 | 0 | 1;
  wallH: number;
  wallKind: 0 | 1; // 0 masonry · 1 natural rock
  dropSide: -1 | 0 | 1;
  dropAmt: number;
  hillAmt: number;
  barrierL: CompBarrierStyle;
  barrierR: CompBarrierStyle;
  crowdL: number;
  crowdR: number;
  treesL: number;
  treesR: number;
  bareMix: number;
  lines: number;
  parked: number;
  accent: string;
  /** Optional cliff-edge stone parapet on V2 (-1 left, 1 right, 0 none). */
  parapetSide?: -1 | 0 | 1;
  /** 0 none · 1 segmented snow-capped stone blocks · 2 continuous low rustic stone wall */
  parapetKind?: 0 | 1 | 2;
  /** Optional normalized start/end fraction [0..1] for non-uniform sector lengths. */
  frac0?: number;
  frac1?: number;
}

export const COMP_SECTORS: CompSectorSpec[] = [
  {
    id: 0,
    name: 'Bois de Turini',
    code: 'S1',
    surface: 'Aspal · salju tipis',
    wallSide: 0,
    wallH: 0,
    wallKind: 0,
    dropSide: 0,
    dropAmt: 0,
    hillAmt: 0.2,
    barrierL: 3,
    barrierR: 1,
    crowdL: 0.3,
    crowdR: 1,
    treesL: 1,
    treesR: 0.85,
    bareMix: 0.46,
    lines: 0.12,
    parked: 0,
    accent: '#e2452f',
  },
  {
    id: 1,
    name: 'Poste de Contrôle',
    code: 'S2',
    surface: 'Aspal basah · hairpin',
    wallSide: -1,
    wallH: 3.4,
    wallKind: 1,
    dropSide: 1,
    dropAmt: 0.24,
    hillAmt: 0.16,
    barrierL: 1,
    barrierR: 2,
    crowdL: 0.95,
    crowdR: 0.8,
    treesL: 0.6,
    treesR: 0.95,
    bareMix: 0.24,
    lines: 0.3,
    parked: 0.4,
    accent: '#f2c230',
  },
  {
    id: 2,
    name: 'Balcon des Cimes',
    code: 'S3',
    surface: 'Aspal kering · marka penuh',
    wallSide: -1,
    wallH: 3.6,
    wallKind: 0,
    dropSide: 1,
    dropAmt: 0.92,
    hillAmt: 0.1,
    barrierL: 5,
    barrierR: 4,
    crowdL: 1,
    crowdR: 0.12,
    treesL: 0.45,
    treesR: 0.3,
    bareMix: 0.32,
    lines: 0.85,
    parked: 0,
    accent: '#5cb8e8',
  },
  {
    id: 3,
    name: 'Coupe de Roche',
    code: 'S4',
    surface: 'Aspal basah · potongan batu',
    wallSide: 1,
    wallH: 15.5,
    wallKind: 1,
    dropSide: -1,
    dropAmt: 0.2,
    hillAmt: 0.3,
    barrierL: 1,
    barrierR: 5,
    crowdL: 0.9,
    crowdR: 0,
    treesL: 0.85,
    treesR: 0.12,
    bareMix: 0.2,
    lines: 0.55,
    parked: 1,
    accent: '#c8873c',
  },
];

/**
 * Advance V2 Sectors — 5 scenic Alpine chapters matching every reference panel:
 * S1 Bois de Turini (TOTAL/ANTELUC + yellow tape + VIRAGE + bare forest slush)
 * S2 Poste de Contrôle (Switchback Hairpin + Stone Watchtower Turret + Armco)
 * S3 Balcon des Cimes (Tall Ashlar Masonry Retaining Wall + Low Rustic Cliff Parapet)
 * S4 Corniche de Pierre (Tall Striated Right Rock Cliff + Snow-Capped Parapet Blocks)
 * S5 Coupe de Roche (Left Rock Cut + POWER MAXED Cliff Hoardings + Valley Descent)
 */
export const COMP_V2_SECTORS: CompSectorSpec[] = [
  {
    id: 0,
    name: 'Bois de Turini',
    code: 'S1',
    surface: 'Aspal basah · salju tepi & tengah',
    wallSide: 0,
    wallH: 0,
    wallKind: 0,
    dropSide: 0,
    dropAmt: 0,
    hillAmt: 0.19,
    barrierL: 3,
    barrierR: 1,
    crowdL: 0.35,
    crowdR: 0.92,
    treesL: 1.0,
    treesR: 0.92,
    bareMix: 0.44,
    lines: 0.42,
    parked: 0,
    accent: '#e2452f',
    parapetSide: 0,
    parapetKind: 0,
    frac0: 0.0,
    frac1: 0.20,
  },
  {
    id: 1,
    name: 'Poste de Contrôle',
    code: 'S2',
    surface: 'Switchback · menara pengawas',
    wallSide: -1,
    wallH: 3.6,
    wallKind: 1,
    dropSide: 1,
    dropAmt: 0.46,
    hillAmt: 0.22,
    barrierL: 1,
    barrierR: 2,
    crowdL: 0.95,
    crowdR: 0.72,
    treesL: 0.72,
    treesR: 0.95,
    bareMix: 0.28,
    lines: 0.56,
    parked: 0.45,
    accent: '#f2c230',
    parapetSide: 0,
    parapetKind: 0,
    frac0: 0.20,
    frac1: 0.45,
  },
  {
    id: 2,
    name: 'Balcon des Cimes',
    code: 'S3',
    surface: 'Tembok batu · tebing lembah',
    wallSide: -1,
    wallH: 5.2,
    wallKind: 0,
    dropSide: 1,
    dropAmt: 1.08,
    hillAmt: 0.24,
    barrierL: 5,
    barrierR: 0,
    crowdL: 0.85,
    crowdR: 0.12,
    treesL: 0.65,
    treesR: 0.88,
    bareMix: 0.34,
    lines: 0.92,
    parked: 0,
    accent: '#5cb8e8',
    parapetSide: 1,
    parapetKind: 2,
    frac0: 0.45,
    frac1: 0.64,
  },
  {
    id: 3,
    name: 'Corniche de Pierre',
    code: 'S4',
    surface: 'Tebing batu · blok pengaman salju',
    wallSide: 1,
    wallH: 15.8,
    wallKind: 1,
    dropSide: -1,
    dropAmt: 1.04,
    hillAmt: 0.28,
    barrierL: 0,
    barrierR: 5,
    crowdL: 0.15,
    crowdR: 0.4,
    treesL: 0.88,
    treesR: 0.36,
    bareMix: 0.22,
    lines: 0.88,
    parked: 0.25,
    accent: '#98c4e8',
    parapetSide: -1,
    parapetKind: 1,
    frac0: 0.64,
    frac1: 0.82,
  },
  {
    id: 4,
    name: 'Coupe de Roche',
    code: 'S5',
    surface: 'Ngarai batu · turunan Power Maxed',
    wallSide: -1,
    wallH: 14.5,
    wallKind: 1,
    dropSide: 1,
    dropAmt: 0.72,
    hillAmt: 0.26,
    barrierL: 5,
    barrierR: 4,
    crowdL: 0.65,
    crowdR: 0.2,
    treesL: 0.45,
    treesR: 0.84,
    bareMix: 0.26,
    lines: 0.68,
    parked: 0.75,
    accent: '#c8873c',
    parapetSide: 0,
    parapetKind: 0,
    frac0: 0.82,
    frac1: 1.0,
  },
];

export interface CompLandmarkSpec {
  /** Normalized stage fraction inside [0, 1). */
  frac: number;
  d: number;
  h: number;
  kind: 0 | 1 | 2; // 0 stone control tower · 1 floodlight mast · 2 marshal van
}

export const COMP_LANDMARKS: CompLandmarkSpec[] = [
  { frac: (COMP_REF_SECTOR_LEN + 372) / (COMP_REF_SECTOR_LEN * COMP_SECTOR_COUNT), d: -15.5, h: 17, kind: 0 },
  { frac: (COMP_REF_SECTOR_LEN + 436) / (COMP_REF_SECTOR_LEN * COMP_SECTOR_COUNT), d: 12.5, h: 13, kind: 1 },
  { frac: (COMP_REF_SECTOR_LEN + 404) / (COMP_REF_SECTOR_LEN * COMP_SECTOR_COUNT), d: 10.2, h: 3.1, kind: 2 },
  { frac: (COMP_REF_SECTOR_LEN + 902) / (COMP_REF_SECTOR_LEN * COMP_SECTOR_COUNT), d: -12.4, h: 11.5, kind: 1 },
];

/** V2 landmarks placed relative to the exact switchback hairpin pocket (frac refined once spline builds). */
export const COMP_V2_LANDMARKS: CompLandmarkSpec[] = [
  { frac: 0.305, d: -17.5, h: 18, kind: 0 }, // Watchtower & turret compound inside hairpin apex
  { frac: 0.292, d: -26.0, h: 14, kind: 1 }, // Floodlight mast by stone gate
  { frac: 0.332, d: 10.5, h: 3.1, kind: 2 }, // Marshal van near hairpin exit
  { frac: 0.620, d: -12.2, h: 12.0, kind: 1 }, // Floodlight mast overlooking ridge
];

export const compSectorOf = (s: number, len: number): number => {
  const secLen = len / COMP_SECTOR_COUNT;
  const ss = ((s % len) + len) % len;
  return Math.max(0, Math.min(COMP_SECTOR_COUNT - 1, Math.floor(ss / secLen)));
};

export function compSectorOfList(s: number, len: number, sectors: CompSectorSpec[]): number {
  const ss = ((s % len) + len) % len;
  const frac = ss / Math.max(1e-5, len);
  for (let i = 0; i < sectors.length; i++) {
    const f0 = sectors[i].frac0 ?? i / sectors.length;
    const f1 = sectors[i].frac1 ?? (i + 1) / sectors.length;
    if (frac >= f0 && frac < f1) return i;
  }
  return sectors.length - 1;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Blends two neighbouring specs across the transition zone of each sector. */
export function blendCompSector(
  s: number,
  len: number,
  sectors: CompSectorSpec[] = COMP_SECTORS,
): { a: CompSectorSpec; b: CompSectorSpec; t: number } {
  const count = sectors.length;
  const ss = ((s % len) + len) % len;
  const frac = ss / Math.max(1e-5, len);
  const i = compSectorOfList(ss, len, sectors);
  const f0 = sectors[i].frac0 ?? i / count;
  const f1 = sectors[i].frac1 ?? (i + 1) / count;
  const span = Math.max(0.02, f1 - f0);
  const local = frac - f0;
  const fade = Math.min(span * 0.28, 72 / Math.max(600, len));
  const a = sectors[i];
  if (local > span - fade) {
    const b = sectors[(i + 1) % count];
    return { a, b, t: smooth((local - (span - fade)) / fade) };
  }
  if (local < fade * 0.5) {
    const p = sectors[(i - 1 + count) % count];
    return { a: p, b: a, t: 0.75 + smooth(local / (fade * 0.5)) * 0.25 };
  }
  return { a, b: a, t: 0 };
}
