import React from 'react';
import { SPECTATOR_SPECS } from '../data/spectatorSpecs';
import {
  EnvironmentMode,
  LineupFilter,
  RiggedCharacterInstance,
  SpectatorCategory,
} from '../types/character';

export const NEW_ROLE_CATEGORIES: SpectatorCategory[] = [
  'marshalls',
  'service-park',
  'podium-crew',
  'flare-umbrella-fans',
];

interface CharacterLineupBarProps {
  characters: RiggedCharacterInstance[];
  selectedCharId: number;
  envMode: EnvironmentMode;
  activeTeamId: 1 | 2 | 3 | 4;
  onChangeTeamId: (team: 1 | 2 | 3 | 4) => void;
  lineupFilter: LineupFilter;
  onChangeFilter: (f: LineupFilter) => void;
  onSelectChar: (id: number, zoomFocus?: boolean) => void;
}

const FILTER_TABS: Array<{
  id: LineupFilter;
  label: string;
  count: number;
  accent?: 'new' | 'crew';
}> = [
  { id: 'all-50', label: 'Semua', count: 50 },
  { id: 'new-roles-15', label: '15 Peran Baru', count: 15, accent: 'new' },
  { id: 'marshalls', label: 'Marshall & Flagman', count: 3, accent: 'new' },
  { id: 'service-park', label: 'Mekanik Service Park', count: 4, accent: 'new' },
  { id: 'podium-crew', label: 'Selebrasi Podium', count: 4, accent: 'new' },
  { id: 'flare-umbrella-fans', label: 'Flare, Terompet & Payung', count: 4, accent: 'new' },
  { id: 'rally-crew', label: 'Kru Kokpit', count: 8, accent: 'crew' },
  { id: 'casual-wear', label: 'Kaos & Hoodie', count: 7 },
  { id: 'ref-10', label: '10 Referensi', count: 10 },
  { id: 'new-archetypes', label: '5 Penonton', count: 5 },
  { id: 'new-raincoats', label: '5 Jas Hujan', count: 5 },
];

const WORLD_ZONE_TABS: Array<{
  id: LineupFilter;
  label: string;
  count: number;
}> = [
  { id: 'new-roles-15', label: 'Semua 4 Zona', count: 15 },
  { id: 'marshalls', label: 'Start / Finish Marshall', count: 3 },
  { id: 'service-park', label: 'Mekanik Service Park', count: 4 },
  { id: 'podium-crew', label: 'Selebrasi Podium', count: 4 },
  { id: 'flare-umbrella-fans', label: 'Flare, Cowbell & Payung', count: 4 },
];

const RALLY_TEAMS: Array<{ id: 1 | 2 | 3 | 4; label: string }> = [
  { id: 1, label: 'Tim 1: Neon OMP + Stilo' },
  { id: 2, label: 'Tim 2: WRC Oranye + Biru' },
  { id: 3, label: 'Tim 3: Balaclava Arai GR' },
  { id: 4, label: 'Tim 4: Group B Balaclava' },
];

function getSubLabel(spec: (typeof SPECTATOR_SPECS)[number]): string {
  if (spec.category === 'marshalls') return 'Marshall';
  if (spec.category === 'service-park') {
    return spec.hasHeadlamp ? 'Pit • Headlamp' : 'Pit Crew';
  }
  if (spec.category === 'podium-crew') return 'Podium';
  if (spec.category === 'flare-umbrella-fans') {
    if (spec.id === 50) return 'Etape Hujan';
    if (spec.id === 49) return 'Suporter';
    return 'Smoke Flare';
  }
  if (spec.crewRole === 'driver') return `Driver T${spec.teamId}`;
  if (spec.crewRole === 'codriver') return `Pacenotes T${spec.teamId}`;
  if (spec.isSquatting) return 'Jongkok';
  if (spec.ageGroup === 'kid') return 'Anak';
  if (spec.ageGroup === 'elderly') return 'Lansia';
  if (spec.ponchoOverlay || spec.isRainBoot) return 'Jas Hujan';
  return spec.gender === 'female' ? 'Wanita' : 'Pria';
}

export const CharacterLineupBar: React.FC<CharacterLineupBarProps> = ({
  characters,
  selectedCharId,
  envMode,
  activeTeamId,
  onChangeTeamId,
  lineupFilter,
  onChangeFilter,
  onSelectChar,
}) => {
  const visibleSpecs = SPECTATOR_SPECS.filter((s) => {
    if (envMode === 'cockpit-duo') {
      return s.category === 'rally-crew';
    }
    if (envMode === 'rally-world') {
      if (
        lineupFilter === 'marshalls' ||
        lineupFilter === 'service-park' ||
        lineupFilter === 'podium-crew' ||
        lineupFilter === 'flare-umbrella-fans'
      ) {
        return s.category === lineupFilter;
      }
      return NEW_ROLE_CATEGORIES.includes(s.category);
    }
    if (lineupFilter === 'all-50') return true;
    if (lineupFilter === 'new-roles-15') {
      return NEW_ROLE_CATEGORIES.includes(s.category);
    }
    return s.category === lineupFilter;
  });

  return (
    <div className="bg-zinc-950/92 backdrop-blur-xl border-t border-zinc-800/80 px-3 py-2 z-20 flex flex-col gap-1.5">
      {/* Category Filter Strip / World Zone Switcher / Cockpit Team Switcher */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto">
        {envMode === 'cockpit-duo' ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-mono text-amber-300 font-semibold mr-1 shrink-0">
              Pilih Kru Kokpit:
            </span>
            {RALLY_TEAMS.map((team) => {
              const active = activeTeamId === team.id;
              return (
                <button
                  key={team.id}
                  onClick={() => onChangeTeamId(team.id)}
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-medium transition shrink-0 border ${
                    active
                      ? 'bg-emerald-400 text-zinc-950 border-emerald-300 font-bold shadow-sm'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
                  }`}
                >
                  {team.label}
                </button>
              );
            })}
          </div>
        ) : envMode === 'rally-world' ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-mono text-amber-300 font-semibold mr-1 shrink-0">
              Fokus Zona:
            </span>
            {WORLD_ZONE_TABS.map((tab) => {
              const isAllActive =
                tab.id === 'new-roles-15' &&
                !NEW_ROLE_CATEGORIES.includes(lineupFilter as SpectatorCategory);
              const active = lineupFilter === tab.id || isAllActive;
              return (
                <button
                  key={tab.id}
                  onClick={() => onChangeFilter(tab.id)}
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-medium transition flex items-center gap-1.5 shrink-0 border ${
                    active
                      ? 'bg-amber-400 text-zinc-950 border-amber-300 font-bold shadow-sm'
                      : 'bg-orange-500/10 text-amber-200 border-orange-500/30 hover:bg-orange-500/20'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[10px] px-1 rounded ${
                      active
                        ? 'bg-zinc-950/20 text-zinc-950'
                        : 'bg-zinc-900 text-amber-300'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {FILTER_TABS.map((tab) => {
              const active = lineupFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onChangeFilter(tab.id)}
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-medium transition flex items-center gap-1.5 shrink-0 border ${
                    active
                      ? 'bg-amber-400 text-zinc-950 border-amber-300 font-bold shadow-sm'
                      : tab.accent === 'new'
                      ? 'bg-orange-500/15 text-orange-300 border-orange-500/35 hover:bg-orange-500/25'
                      : tab.accent === 'crew'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200 hover:bg-zinc-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[10px] px-1 rounded ${
                      active
                        ? 'bg-zinc-950/20 text-zinc-950'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <span className="hidden xl:inline text-[10px] font-mono text-zinc-500 shrink-0">
          Klik 1x: Pilih • Klik 2x: Zoom Fokus Karakter
        </span>
      </div>

      {/* Character Cards Row */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {visibleSpecs.map((spec) => {
          const isSelected = selectedCharId === spec.id;
          const isNewRole = spec.id >= 36;
          const isActiveTeamMember =
            envMode === 'cockpit-duo' && spec.teamId === activeTeamId;
          const inst = characters.find((c) => c.spec.id === spec.id);

          return (
            <button
              key={spec.id}
              onClick={() => {
                if (envMode === 'cockpit-duo' && spec.teamId) {
                  onChangeTeamId(spec.teamId);
                }
                onSelectChar(spec.id, false);
              }}
              onDoubleClick={() => onSelectChar(spec.id, true)}
              title={`${spec.nameId} — Klik 2x untuk zoom fokus`}
              className={`group relative flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition shrink-0 text-left ${
                isSelected
                  ? 'bg-zinc-800/95 border-amber-400/80 shadow-md ring-1 ring-amber-400/30'
                  : isActiveTeamMember
                  ? 'bg-emerald-950/40 border-emerald-500/50 hover:bg-emerald-900/40'
                  : isNewRole
                  ? 'bg-zinc-900/85 border-orange-500/30 hover:bg-zinc-800/80 hover:border-amber-400/60'
                  : 'bg-zinc-900/70 border-zinc-800/80 hover:bg-zinc-800/70 hover:border-zinc-700'
              }`}
            >
              <div className="flex flex-col w-2.5 h-8 rounded-full overflow-hidden border border-white/15 shrink-0">
                <span
                  className="flex-1"
                  style={{ backgroundColor: spec.hatColor }}
                />
                <span
                  className="flex-[1.5]"
                  style={{
                    backgroundColor: spec.ponchoOverlay
                      ? spec.ponchoOverlay.color
                      : spec.jacketColor,
                  }}
                />
                <span
                  className="flex-1"
                  style={{
                    backgroundColor:
                      spec.category === 'rally-crew' || spec.category === 'podium-crew'
                        ? spec.jacketSecondaryColor
                        : spec.pantsColor,
                  }}
                />
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      isSelected
                        ? 'text-amber-300'
                        : isNewRole
                        ? 'text-orange-300'
                        : 'text-zinc-400'
                    }`}
                  >
                    #{spec.id}
                  </span>
                  <span className="text-xs font-semibold text-zinc-100 truncate max-w-[125px]">
                    {spec.roleTag}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-zinc-400 flex items-center gap-1">
                  <span>{inst ? `${inst.triangleCount}T` : '...'}</span>
                  <span>•</span>
                  <span className="truncate">{getSubLabel(spec)}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
