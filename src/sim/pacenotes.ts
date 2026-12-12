import { clamp } from "./math";
import type { Track } from "./track";

export type PacenoteDir = "L" | "R" | "JUMP" | "CREST";
export type PacenoteLang = "id" | "en" | "ja";

export type PacenoteModifier =
  | "DONT CUT"
  | "CUT"
  | "CAUTION"
  | "NARROWS"
  | "OVER CREST"
  | "TIGHTENS"
  | "OPENS"
  | "LONG";

export interface PacenoteEvent {
  id: number;
  s: number;
  endS: number;
  dir: PacenoteDir;
  /** 1..6 for corners, 0 for hairpin, 7 for jump/crest */
  grade: number;
  badge: string;
  modifiers: PacenoteModifier[];
  /** Distance call after this note (50, 80, 100, 150, 200) or 0 if "Into / Ke" */
  distAfter: number;
  /** Spoken professional Indonesian WRC pacenote */
  speechText: string;
  /** Spoken professional WRC pacenote per supported language */
  speechByLang: Record<PacenoteLang, string>;
  /** Compact HUD subtitle per supported language */
  subtitleByLang: Record<PacenoteLang, string>;
  /** Compact Indonesian subtitle for minimalist HUD */
  subtitle: string;
  urgency: "normal" | "caution" | "jump";
}

export interface PacenoteFrame {
  active: PacenoteEvent | null;
  upcoming: PacenoteEvent[];
  distanceM: number;
}

const NUM_WORDS_ID: Record<number, string> = {
  1: "satu",
  2: "dua",
  3: "tiga",
  4: "empat",
  5: "lima",
  6: "enam",
};

const NUM_WORDS_EN: Record<number, string> = {
  1: "one",
  2: "two",
  3: "three",
  4: "four",
  5: "five",
  6: "six",
};

const NUM_WORDS_JA: Record<number, string> = {
  1: "いち",
  2: "に",
  3: "さん",
  4: "よん",
  5: "ご",
  6: "ろく",
};

function distWord(d: number, lang: PacenoteLang): string {
  if (lang === "en") {
    if (d >= 200) return "two hundred";
    if (d >= 150) return "one fifty";
    if (d >= 100) return "one hundred";
    if (d >= 80) return "eighty";
    if (d >= 50) return "fifty";
    return "";
  }
  if (lang === "ja") {
    if (d >= 200) return "にひゃく";
    if (d >= 150) return "ひゃくごじゅう";
    if (d >= 100) return "ひゃく";
    if (d >= 80) return "はちじゅう";
    if (d >= 50) return "ごじゅう";
    return "";
  }
  if (d >= 200) return "dua ratus";
  if (d >= 150) return "seratus lima puluh";
  if (d >= 100) return "seratus";
  if (d >= 80) return "delapan puluh";
  if (d >= 50) return "lima puluh";
  return "";
}

function quantizeDist(gapM: number): number {
  if (gapM < 32) return 0; // "Into / Ke / つづく"
  if (gapM < 65) return 50;
  if (gapM < 92) return 80;
  if (gapM < 130) return 100;
  if (gapM < 175) return 150;
  return 200;
}

function circularDist(fromS: number, toS: number, L: number): number {
  let d = (toS - fromS) % L;
  if (d < 0) d += L;
  return d;
}

function formatCallForLang(
  dir: PacenoteDir,
  grade: number,
  modifiers: PacenoteModifier[],
  distAfter: number,
  lang: PacenoteLang
): { speech: string; subtitle: string } {
  if (lang === "en") {
    const dirEn = dir === "L" ? "left" : "right";
    let mainSpoken = "";
    let mainSub = "";

    if (dir === "JUMP") {
      mainSpoken = modifiers.includes("CAUTION") ? "Care, big jump!" : "Jump!";
      mainSub = modifiers.includes("CAUTION") ? "CARE · BIG JUMP" : "JUMP";
    } else if (dir === "CREST") {
      mainSpoken = "Crest";
      mainSub = "CREST";
    } else if (grade === 0) {
      mainSpoken = `Hairpin ${dirEn}`;
      mainSub = `HAIRPIN ${dirEn.toUpperCase()}`;
    } else {
      // Standard WRC English pacenote phrasing: "Three left", "Four right"
      mainSpoken = `${NUM_WORDS_EN[grade]} ${dirEn}`;
      mainSub = `${dirEn.toUpperCase()} ${grade}`;
    }

    const spokenParts: string[] = [];
    const subParts: string[] = [mainSub];

    if (modifiers.includes("CAUTION") && dir !== "JUMP") {
      spokenParts.push("Care");
      subParts.unshift("CARE");
    }

    let corePhrase = mainSpoken;
    if (modifiers.includes("LONG")) {
      corePhrase += " long";
      subParts.push("LONG");
    }
    if (modifiers.includes("TIGHTENS")) {
      corePhrase += " tightens";
      subParts.push("TIGHTENS");
    } else if (modifiers.includes("OPENS")) {
      corePhrase += " opens";
      subParts.push("OPENS");
    }
    spokenParts.push(corePhrase);

    if (modifiers.includes("DONT CUT")) {
      spokenParts.push("don't cut");
      subParts.push("DON'T CUT");
    } else if (modifiers.includes("CUT")) {
      spokenParts.push("cut");
      subParts.push("CUT");
    }
    if (modifiers.includes("OVER CREST")) {
      spokenParts.push("over crest");
      subParts.push("CREST");
    }
    if (modifiers.includes("NARROWS")) {
      spokenParts.push("narrows");
      subParts.push("NARROWS");
    }

    const dWord = distWord(distAfter, "en");
    if (dWord) {
      spokenParts.push(dWord);
      subParts.push(`${distAfter}m`);
    } else {
      spokenParts.push("into");
      subParts.push("INTO");
    }

    return {
      speech: spokenParts.join(", "),
      subtitle: subParts.join(" · "),
    };
  }

  if (lang === "ja") {
    const dirJa = dir === "L" ? "ひだり" : "みぎ";
    const dirSub = dir === "L" ? "左" : "右";
    let mainSpoken = "";
    let mainSub = "";

    if (dir === "JUMP") {
      mainSpoken = modifiers.includes("CAUTION") ? "ちゅうい、ビッグジャンプ！" : "ジャンプ！";
      mainSub = modifiers.includes("CAUTION") ? "注意 · ジャンプ" : "ジャンプ";
    } else if (dir === "CREST") {
      mainSpoken = "クレスト";
      mainSub = "クレスト";
    } else if (grade === 0) {
      mainSpoken = `${dirJa}ヘアピン`;
      mainSub = `${dirSub}ヘアピン`;
    } else {
      mainSpoken = `${dirJa}${NUM_WORDS_JA[grade]}`;
      mainSub = `${dirSub}${grade}`;
    }

    const spokenParts: string[] = [];
    const subParts: string[] = [mainSub];

    if (modifiers.includes("CAUTION") && dir !== "JUMP") {
      spokenParts.push("ちゅうい");
      subParts.unshift("注意");
    }

    let corePhrase = mainSpoken;
    if (modifiers.includes("LONG")) {
      corePhrase += "、ロング";
      subParts.push("ロング");
    }
    if (modifiers.includes("TIGHTENS")) {
      corePhrase += "、タイト";
      subParts.push("タイト");
    } else if (modifiers.includes("OPENS")) {
      corePhrase += "、オープン";
      subParts.push("オープン");
    }
    spokenParts.push(corePhrase);

    if (modifiers.includes("DONT CUT")) {
      spokenParts.push("インカットきんし");
      subParts.push("インカット禁止");
    } else if (modifiers.includes("CUT")) {
      spokenParts.push("インカット");
      subParts.push("インカット");
    }
    if (modifiers.includes("OVER CREST")) {
      spokenParts.push("クレスト");
      subParts.push("クレスト");
    }
    if (modifiers.includes("NARROWS")) {
      spokenParts.push("ナロー");
      subParts.push("ナロー");
    }

    const dWord = distWord(distAfter, "ja");
    if (dWord) {
      spokenParts.push(dWord);
      subParts.push(`${distAfter}m`);
    } else {
      spokenParts.push("つづく");
      subParts.push("連続");
    }

    return {
      speech: spokenParts.join("、"),
      subtitle: subParts.join(" · "),
    };
  }

  // Indonesian ("id")
  const dirIndo = dir === "L" ? "Kiri" : "Kanan";
  let mainSpoken = "";
  let mainSub = "";

  if (dir === "JUMP") {
    mainSpoken = modifiers.includes("CAUTION") ? "Awas! Lompatan besar!" : "Lompatan!";
    mainSub = modifiers.includes("CAUTION") ? "AWAS · LOMPATAN BESAR" : "LOMPATAN";
  } else if (dir === "CREST") {
    mainSpoken = "Melewati puncak";
    mainSub = "PUNCAK";
  } else if (grade === 0) {
    mainSpoken = `Hairpin ${dirIndo.toLowerCase()}`;
    mainSub = `HAIRPIN ${dirIndo.toUpperCase()}`;
  } else {
    mainSpoken = `${dirIndo} ${NUM_WORDS_ID[grade]}`;
    mainSub = `${dirIndo.toUpperCase()} ${grade}`;
  }

  const spokenParts: string[] = [];
  const subParts: string[] = [mainSub];

  if (modifiers.includes("CAUTION") && dir !== "JUMP") {
    spokenParts.push("Hati-hati!");
    subParts.unshift("AWAS");
  }

  let corePhrase = mainSpoken;
  if (modifiers.includes("LONG")) {
    corePhrase += " panjang";
    subParts.push("PANJANG");
  }
  if (modifiers.includes("TIGHTENS")) {
    corePhrase += " menutup";
    subParts.push("MENUTUP");
  } else if (modifiers.includes("OPENS")) {
    corePhrase += " membuka";
    subParts.push("MEMBUKA");
  }
  spokenParts.push(corePhrase);

  if (modifiers.includes("DONT CUT")) {
    spokenParts.push("jangan potong");
    subParts.push("JANGAN POTONG");
  } else if (modifiers.includes("CUT")) {
    spokenParts.push("potong");
    subParts.push("POTONG");
  }
  if (modifiers.includes("OVER CREST")) {
    spokenParts.push("lewat puncak");
    subParts.push("PUNCAK");
  }
  if (modifiers.includes("NARROWS")) {
    spokenParts.push("menyempit");
    subParts.push("MENYEMPIT");
  }

  const dWord = distWord(distAfter, "id");
  if (dWord) {
    spokenParts.push(dWord);
    subParts.push(`${distAfter}m`);
  } else {
    subParts.push("TERUS");
  }

  return {
    speech: spokenParts.join(", "),
    subtitle: subParts.join(" · "),
  };
}

/**
 * Generates an ordered circular sequence of WRC rally pacenotes from any stage Track's
 * curvature, elevation crests, jumps, and road width.
 */
export function buildPacenotes(track: Track): PacenoteEvent[] {
  const N = track.n;
  const ds = track.ds;
  const L = track.length;
  const hw = track.halfWidth;
  if (N < 16 || L < 40) return [];

  const ENTER_K = 0.0034;
  const EXIT_K = 0.0020;

  interface RawSeg {
    startIdx: number;
    endIdx: number;
    dir: "L" | "R";
    kMax: number;
    kEntry: number;
    kExit: number;
    arcM: number;
    sweepRad: number;
  }

  const raw: RawSeg[] = [];
  let inSeg = false;
  let segDir: "L" | "R" = "L";
  let segStart = 0;
  let segKMax = 0;
  let segSweep = 0;
  let kValues: number[] = [];

  for (let i = 0; i < N; i++) {
    const k = track.kappa[i];
    const ak = Math.abs(k);
    const dir: "L" | "R" = k >= 0 ? "L" : "R";

    if (!inSeg) {
      if (ak >= ENTER_K) {
        inSeg = true;
        segDir = dir;
        segStart = i;
        segKMax = ak;
        segSweep = ak * ds;
        kValues = [ak];
      }
    } else {
      const sameDir = dir === segDir;
      if (!sameDir || ak < EXIT_K) {
        const lenIdx = Math.max(1, i - segStart);
        const third = Math.max(1, Math.floor(lenIdx / 3));
        let sumE = 0;
        let sumX = 0;
        for (let t = 0; t < third; t++) sumE += kValues[t];
        for (let t = kValues.length - third; t < kValues.length; t++) sumX += kValues[t];
        raw.push({
          startIdx: segStart,
          endIdx: i,
          dir: segDir,
          kMax: segKMax,
          kEntry: sumE / third,
          kExit: sumX / third,
          arcM: lenIdx * ds,
          sweepRad: segSweep,
        });
        inSeg = false;
        if (ak >= ENTER_K) {
          inSeg = true;
          segDir = dir;
          segStart = i;
          segKMax = ak;
          segSweep = ak * ds;
          kValues = [ak];
        }
      } else {
        if (ak > segKMax) segKMax = ak;
        segSweep += ak * ds;
        kValues.push(ak);
      }
    }
  }
  if (inSeg) {
    const lenIdx = Math.max(1, N - segStart);
    const third = Math.max(1, Math.floor(lenIdx / 3));
    let sumE = 0;
    let sumX = 0;
    for (let t = 0; t < third; t++) sumE += kValues[t];
    for (let t = kValues.length - third; t < kValues.length; t++) sumX += kValues[t];
    raw.push({
      startIdx: segStart,
      endIdx: N - 1,
      dir: segDir,
      kMax: segKMax,
      kEntry: sumE / third,
      kExit: sumX / third,
      arcM: lenIdx * ds,
      sweepRad: segSweep,
    });
  }

  // Filter tiny noise blips
  const filtered = raw.filter((r) => r.arcM >= 10 && r.sweepRad >= 0.08);

  // Merge same-direction corners separated by < 16m
  const merged: RawSeg[] = [];
  for (const seg of filtered) {
    const prev = merged[merged.length - 1];
    if (prev && prev.dir === seg.dir && (seg.startIdx - prev.endIdx) * ds < 16) {
      prev.endIdx = seg.endIdx;
      prev.kMax = Math.max(prev.kMax, seg.kMax);
      prev.kExit = seg.kExit;
      prev.arcM = (prev.endIdx - prev.startIdx) * ds;
      prev.sweepRad += seg.sweepRad;
    } else {
      merged.push({ ...seg });
    }
  }

  type TempNote = Omit<PacenoteEvent, "id" | "distAfter" | "speechText" | "speechByLang" | "subtitleByLang" | "subtitle">;
  const tempNotes: TempNote[] = [];
  let lastDontCutIdx = -3;

  for (let idx = 0; idx < merged.length; idx++) {
    const seg = merged[idx];
    const s = seg.startIdx * ds;
    const endS = seg.endIdx * ds;

    // Classify grade
    let grade = 6;
    if (seg.kMax >= 0.023 || (seg.kMax >= 0.0155 && seg.sweepRad >= 1.68)) {
      grade = 0; // Hairpin
    } else if (seg.kMax >= 0.0175) {
      grade = 1;
    } else if (seg.kMax >= 0.013) {
      grade = 2;
    } else if (seg.kMax >= 0.0088) {
      grade = 3;
    } else if (seg.kMax >= 0.0058) {
      grade = 4;
    } else if (seg.kMax >= 0.0040) {
      grade = 5;
    } else {
      grade = 6;
    }

    const modifiers: PacenoteModifier[] = [];

    // Check if there is a crest right at entry/mid-corner
    const hasCrest = track.crests.some((c) => {
      const d = Math.min(circularDist(s - 18, c.s, L), circularDist(c.s, endS + 8, L));
      return d < endS - s + 28 && c.h >= 0.35;
    });

    const prevEndS = idx > 0 ? merged[idx - 1].endIdx * ds : s - 120;
    const prevGap = circularDist(prevEndS, s, L);
    const isNarrow = hw < 4.5;
    const tightens = seg.kExit > seg.kEntry * 1.42 && seg.arcM > 32 && grade >= 1;
    const opens = seg.kExit < seg.kEntry * 0.58 && seg.arcM > 32 && grade <= 4;

    // Professional WRC "Caution" only on genuine blind/sudden slowdowns after fast runs
    if ((grade === 0 && prevGap > 55) || (grade <= 2 && hasCrest) || (grade === 1 && prevGap > 90)) {
      modifiers.push("CAUTION");
    }

    // Professional WRC "Don't Cut" is surgical & selective (~15-22% of corners, never back-to-back spam)
    const canDontCut = idx - lastDontCutIdx >= 3;
    const hasInsideHazard =
      (hasCrest && grade >= 2 && grade <= 4) ||
      (tightens && grade >= 2 && grade <= 4) ||
      (isNarrow && (grade === 2 || grade === 3) && idx % 3 === 0) ||
      (grade <= 2 && prevGap > 75 && idx % 4 === 1);

    if (canDontCut && hasInsideHazard) {
      modifiers.push("DONT CUT");
      lastDontCutIdx = idx;
    } else if (grade >= 4 && grade <= 5 && !isNarrow && !hasCrest && seg.arcM < 62 && idx % 3 === 1) {
      modifiers.push("CUT");
    }

    if (hasCrest) {
      modifiers.push("OVER CREST");
    }

    if (seg.arcM > 72 && grade >= 2 && grade <= 5) {
      modifiers.push("LONG");
    } else if (tightens && grade >= 2) {
      modifiers.push("TIGHTENS");
    } else if (opens) {
      modifiers.push("OPENS");
    }

    if (isNarrow && grade <= 4 && modifiers.length < 2 && idx % 2 === 0) {
      modifiers.push("NARROWS");
    }

    const urgency: "normal" | "caution" | "jump" = modifiers.includes("CAUTION") || grade <= 1 ? "caution" : "normal";
    tempNotes.push({
      s,
      endS,
      dir: seg.dir,
      grade,
      badge: grade === 0 ? "H" : String(grade),
      modifiers: modifiers.slice(0, 2),
      urgency,
    });
  }

  // Insert standalone Jumps / Big Crests between corners
  for (const j of track.jumps) {
    const insideCorner = tempNotes.some((n) => {
      const dStart = circularDist(n.s - 22, j.s, L);
      const span = circularDist(n.s - 22, n.endS + 16, L);
      return dStart < span;
    });
    if (insideCorner) continue;

    const isBig = j.h >= 0.92;
    tempNotes.push({
      s: j.s,
      endS: (j.s + 18) % L,
      dir: isBig ? "JUMP" : "CREST",
      grade: 7,
      badge: isBig ? "JUMP" : "CREST",
      modifiers: isBig ? ["CAUTION"] : [],
      urgency: isBig ? "jump" : "normal",
    });
  }

  tempNotes.sort((a, b) => a.s - b.s);

  // Build concise, natural WRC speech + HUD labels in ID, EN, and JA
  const result: PacenoteEvent[] = [];
  for (let i = 0; i < tempNotes.length; i++) {
    const cur = tempNotes[i];
    const next = tempNotes[(i + 1) % tempNotes.length];
    const gapM = circularDist(cur.endS, next.s, L);
    const distAfter = tempNotes.length > 1 ? quantizeDist(gapM) : 100;

    const idCall = formatCallForLang(cur.dir, cur.grade, cur.modifiers, distAfter, "id");
    const enCall = formatCallForLang(cur.dir, cur.grade, cur.modifiers, distAfter, "en");
    const jaCall = formatCallForLang(cur.dir, cur.grade, cur.modifiers, distAfter, "ja");

    result.push({
      ...cur,
      id: i,
      distAfter,
      speechText: idCall.speech,
      subtitle: idCall.subtitle,
      speechByLang: {
        id: idCall.speech,
        en: enCall.speech,
        ja: jaCall.speech,
      },
      subtitleByLang: {
        id: idCall.subtitle,
        en: enCall.subtitle,
        ja: jaCall.subtitle,
      },
    });
  }

  return result;
}

export class PacenoteTracker {
  readonly notes: PacenoteEvent[];
  private trackLength: number;
  private lastTriggeredId = -1;
  private lastClearedS = -1;

  constructor(track: Track) {
    this.notes = buildPacenotes(track);
    this.trackLength = track.length;
  }

  reset() {
    this.lastTriggeredId = -1;
    this.lastClearedS = -1;
  }

  update(
    carS: number,
    speedMs: number,
    onCall?: (ev: PacenoteEvent, index: number) => void
  ): PacenoteFrame {
    const N = this.notes.length;
    if (N === 0) return { active: null, upcoming: [], distanceM: 0 };

    const L = this.trackLength;
    const s = ((carS % L) + L) % L;
    // Detect warp/restart jump cleanly
    if (this.lastClearedS >= 0 && circularDist(this.lastClearedS, s, L) > 180 && circularDist(s, this.lastClearedS, L) > 180) {
      this.lastTriggeredId = -1;
    }
    this.lastClearedS = s;

    // Look for either the corner we are currently inside (before endS + 6m) or the nearest upcoming event
    let activeIdx = 0;
    let bestAhead = Infinity;
    for (let i = 0; i < N; i++) {
      const ev = this.notes[i];
      const clearPoint = (ev.endS + 6) % L;
      const distToClear = circularDist(s, clearPoint, L);
      const span = circularDist(ev.s, clearPoint, L);
      if (distToClear <= span + 4) {
        activeIdx = i;
        bestAhead = 0;
        break;
      }
      const distToStart = circularDist(s, ev.s, L);
      if (distToStart < bestAhead) {
        bestAhead = distToStart;
        activeIdx = i;
      }
    }

    const active = this.notes[activeIdx];
    const distToActive = bestAhead === 0 ? 0 : circularDist(s, active.s, L);
    const callLeadM = clamp(48 + speedMs * 2.15, 52, 138);

    if (distToActive <= callLeadM && this.lastTriggeredId !== active.id) {
      this.lastTriggeredId = active.id;
      onCall?.(active, activeIdx);
    }

    // Only keep active card shown if reasonably close (e.g. <= 240m ahead or currently in corner)
    const visibleActive = distToActive <= 240 ? active : null;
    const upcoming: PacenoteEvent[] = [];
    if (N > 1) upcoming.push(this.notes[(activeIdx + 1) % N]);
    if (N > 2) upcoming.push(this.notes[(activeIdx + 2) % N]);

    return {
      active: visibleActive,
      upcoming,
      distanceM: Math.round(distToActive),
    };
  }
}
