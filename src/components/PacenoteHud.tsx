import type { PacenoteEvent, PacenoteFrame, PacenoteLang, PacenoteModifier } from "../sim/pacenotes";

function badgeColor(ev: PacenoteEvent): { bg: string; border: string; text: string; accent: string } {
  if (ev.dir === "JUMP") {
    return {
      bg: "bg-amber-500/20",
      border: "border-amber-400/75",
      text: "text-amber-200",
      accent: "#fbbf24",
    };
  }
  if (ev.dir === "CREST") {
    return {
      bg: "bg-sky-500/18",
      border: "border-sky-300/65",
      text: "text-sky-100",
      accent: "#7dd3fc",
    };
  }
  if (ev.grade <= 1) {
    return {
      bg: "bg-red-600/30",
      border: "border-red-500/85",
      text: "text-red-100",
      accent: "#f87171",
    };
  }
  if (ev.grade === 2) {
    return {
      bg: "bg-orange-500/25",
      border: "border-orange-400/80",
      text: "text-orange-100",
      accent: "#fb923c",
    };
  }
  if (ev.grade === 3) {
    return {
      bg: "bg-amber-400/20",
      border: "border-amber-300/75",
      text: "text-amber-100",
      accent: "#fcd34d",
    };
  }
  if (ev.grade === 4) {
    return {
      bg: "bg-yellow-300/15",
      border: "border-yellow-200/65",
      text: "text-yellow-100",
      accent: "#fef08a",
    };
  }
  if (ev.grade === 5) {
    return {
      bg: "bg-lime-400/15",
      border: "border-lime-300/60",
      text: "text-lime-100",
      accent: "#bef264",
    };
  }
  return {
    bg: "bg-emerald-400/15",
    border: "border-emerald-300/55",
    text: "text-emerald-100",
    accent: "#6ee7b7",
  };
}

function modifierStyle(mod: PacenoteModifier): string {
  switch (mod) {
    case "DONT CUT":
      return "border-red-400/75 bg-red-500/25 text-red-100";
    case "CAUTION":
      return "border-amber-400/80 bg-amber-500/25 text-amber-100";
    case "CUT":
      return "border-emerald-400/65 bg-emerald-500/20 text-emerald-100";
    case "NARROWS":
      return "border-orange-400/65 bg-orange-500/20 text-orange-100";
    case "OVER CREST":
    case "TIGHTENS":
      return "border-yellow-300/55 bg-yellow-400/15 text-yellow-100";
    default:
      return "border-white/25 bg-white/10 text-white/85";
  }
}

function CornerArrowSvg({ ev, size = 20 }: { ev: PacenoteEvent; size?: number }) {
  const flip = ev.dir === "R" ? "scale(-1, 1)" : undefined;

  if (ev.dir === "JUMP" || ev.dir === "CREST") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 16c4.5 0 5.5-8 9-8s4.5 8 9 8" />
        {ev.dir === "JUMP" && <path d="M9 5l3-2.5L15 5" />}
      </svg>
    );
  }

  // Hairpin (grade 0)
  if (ev.grade === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: flip } : undefined}>
        <path d="M16 20V9a4.5 4.5 0 0 0-9 0v6" />
        <path d="M4 12l3 3 3-3" />
      </svg>
    );
  }

  // Sharp 1-2
  if (ev.grade <= 2) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: flip } : undefined}>
        <path d="M16 20v-7.5a2.5 2.5 0 0 0-2.5-2.5H6" />
        <path d="M9 7l-3 3 3 3" />
      </svg>
    );
  }

  // Medium 3-4
  if (ev.grade <= 4) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: flip } : undefined}>
        <path d="M16 20v-6l-8-8" />
        <path d="M13 6H8v5" />
      </svg>
    );
  }

  // Fast 5-6
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: flip } : undefined}>
      <path d="M14 20c0-5-1.5-9.5-5.5-14.5" />
      <path d="M13 5.5H8.5V10" />
    </svg>
  );
}

function modifierLabel(mod: PacenoteModifier, lang: PacenoteLang): string {
  if (lang === "ja") {
    switch (mod) {
      case "DONT CUT": return "インカット禁止";
      case "CAUTION": return "注意";
      case "CUT": return "インカット";
      case "NARROWS": return "ナロー";
      case "OVER CREST": return "クレスト";
      case "TIGHTENS": return "タイト";
      case "OPENS": return "オープン";
      case "LONG": return "ロング";
    }
  }
  if (lang === "id") {
    switch (mod) {
      case "DONT CUT": return "JANGAN POTONG";
      case "CAUTION": return "AWAS";
      case "CUT": return "POTONG";
      case "NARROWS": return "MENYEMPIT";
      case "OVER CREST": return "PUNCAK";
      case "TIGHTENS": return "MENUTUP";
      case "OPENS": return "MEMBUKA";
      case "LONG": return "PANJANG";
    }
  }
  return mod === "DONT CUT" ? "DON'T CUT" : mod;
}

export function PacenoteHud({
  frame,
  speaking,
  error,
  lang = "id",
  topStyle,
}: {
  frame: PacenoteFrame;
  speaking: boolean;
  error: string | null;
  lang?: PacenoteLang;
  topStyle?: React.CSSProperties;
}) {
  const active = frame.active;
  if (!active && !error) return null;

  const col = active ? badgeColor(active) : null;
  const subText = active ? (active.subtitleByLang?.[lang] ?? active.subtitle) : "";

  return (
    <div
      className="pointer-events-none absolute left-1/2 top-4 z-20 flex -translate-x-1/2 flex-col items-center gap-1 sm:top-5"
      style={topStyle}
    >
      {active && col && (
        <div className="flex items-center gap-1.5">
          {/* Primary minimalist WRC active pacenote strip */}
          <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-black/65 px-2.5 py-1.5 shadow-[0_6px_24px_rgba(0,0,0,0.45)] backdrop-blur-md">
            <div className={`flex h-9 min-w-[44px] items-center justify-center gap-1 rounded-md border px-1.5 ${col.bg} ${col.border} ${col.text}`}>
              <CornerArrowSvg ev={active} size={17} />
              {active.grade <= 6 && (
                <span className="text-[17px] font-bold leading-none tabular-nums tracking-tight">
                  {active.badge}
                </span>
              )}
            </div>

            <div className="flex flex-col justify-center">
              <div className="flex items-center gap-1">
                {active.modifiers.length > 0 ? (
                  active.modifiers.map((m) => (
                    <span
                      key={m}
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-[0.12em] border ${modifierStyle(m)}`}
                    >
                      {modifierLabel(m, lang)}
                    </span>
                  ))
                ) : (
                  <span className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-white/80">
                    {active.dir === "JUMP" ? "JUMP" : active.dir === "CREST" ? "CREST" : active.dir === "L" ? `LEFT ${active.badge}` : `RIGHT ${active.badge}`}
                  </span>
                )}
                {frame.distanceM > 0 && (
                  <span className="ml-0.5 text-[9.5px] font-medium tabular-nums text-white/50">
                    {frame.distanceM}m
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-center gap-1.5">
                <span className="text-[9.5px] font-medium uppercase tracking-[0.16em] text-white/70">
                  {subText}
                </span>
                {speaking && (
                  <span className="inline-flex h-2.5 items-end gap-[2px]" aria-label="Co-driver speaking">
                    <span className="w-[2px] animate-[pulse_0.45s_ease-in-out_infinite] rounded-full bg-emerald-400" style={{ height: "75%" }} />
                    <span className="w-[2px] animate-[pulse_0.35s_ease-in-out_infinite_0.12s] rounded-full bg-emerald-300" style={{ height: "100%" }} />
                    <span className="w-[2px] animate-[pulse_0.5s_ease-in-out_infinite_0.22s] rounded-full bg-emerald-400" style={{ height: "55%" }} />
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Upcoming ghost notes */}
          {frame.upcoming.slice(0, 2).map((next, idx) => {
            const nc = badgeColor(next);
            const hasDanger = next.modifiers.includes("DONT CUT") || next.modifiers.includes("CAUTION");
            return (
              <div
                key={`${next.id}-${idx}`}
                className={`hidden items-center gap-1 rounded-md border border-white/10 bg-black/50 px-1.5 py-1 backdrop-blur-sm sm:flex ${
                  idx === 0 ? "opacity-70" : "opacity-40"
                }`}
              >
                <div className={`flex h-7 min-w-[34px] items-center justify-center gap-0.5 rounded border px-1 ${nc.bg} ${nc.border} ${nc.text}`}>
                  <CornerArrowSvg ev={next} size={13} />
                  {next.grade <= 6 && (
                    <span className="text-[12px] font-bold leading-none tabular-nums">{next.badge}</span>
                  )}
                </div>
                {hasDanger && idx === 0 && (
                  <span className="rounded border border-red-400/50 bg-red-500/20 px-1 py-0.5 text-[7.5px] font-bold uppercase tracking-[0.08em] text-red-200">
                    {next.modifiers.includes("DONT CUT") ? modifierLabel("DONT CUT", lang) : "!"}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <div className="max-w-[min(92vw,460px)] truncate rounded-full border border-amber-300/35 bg-black/75 px-3 py-0.5 text-[9px] tracking-[0.06em] text-amber-100/90 backdrop-blur-sm">
          Co-driver: {error}
        </div>
      )}
    </div>
  );
}
