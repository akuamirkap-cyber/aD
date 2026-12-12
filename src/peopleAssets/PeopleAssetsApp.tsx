import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bone,
  Camera,
  CheckCircle2,
  CloudRain,
  Download,
  Flag,
  Gauge,
  LayoutPanelLeft,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  Sun,
  Trophy,
  Users,
} from 'lucide-react';
import {
  CharacterLineupBar,
  NEW_ROLE_CATEGORIES,
} from './components/CharacterLineupBar';
import {
  CameraPreset,
  RallyCrowdViewport,
} from './components/RallyCrowdViewport';
import { RigInspectorPanel } from './components/RigInspectorPanel';
import {
  exportAllPackGLB,
  exportSingleCharacterGLB,
} from './three/exporter';
import {
  AnimationMode,
  AtmosphereMode,
  BoneName,
  EnvironmentMode,
  EulerTuple,
  LineupFilter,
  PoseMap,
  RenderStyleMode,
  RiggedCharacterInstance,
} from './types/character';

export interface PeopleAssetsAppProps {
  onBack?: () => void;
}

export function PeopleAssetsApp({ onBack }: PeopleAssetsAppProps) {
  const [characters, setCharacters] = useState<RiggedCharacterInstance[]>([]);
  const [selectedCharId, setSelectedCharId] = useState<number>(36);
  const [selectedBone, setSelectedBone] = useState<BoneName>('Head');
  const [styleMode, setStyleMode] = useState<RenderStyleMode>('hybrid');
  const [ps1PixelScale, setPs1PixelScale] = useState<number>(1.0);
  const [jitterOverride, setJitterOverride] = useState<number | null>(0.12);
  const [envMode, setEnvMode] = useState<EnvironmentMode>('rally-world');
  const [atmosphere, setAtmosphere] = useState<AtmosphereMode>('daylight');
  const [activeTeamId, setActiveTeamId] = useState<1 | 2 | 3 | 4>(1);
  const [inspectSeatsOnly, setInspectSeatsOnly] = useState<boolean>(false);
  const [lineupFilter, setLineupFilter] = useState<LineupFilter>('new-roles-15');
  const [animMode, setAnimMode] = useState<AnimationMode>('signature-action');
  const [manualRefBlend, setManualRefBlend] = useState<number | null>(null);
  const [ragdollImpulseTrigger, setRagdollImpulseTrigger] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [animSpeed, setAnimSpeed] = useState<number>(1.0);
  const [showBones, setShowBones] = useState<boolean>(false);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [cameraPreset, setCameraPreset] =
    useState<CameraPreset>('reference-lineup');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [manualBoneOverrides, setManualBoneOverrides] = useState<
    Record<number, PoseMap>
  >({});
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!onBack) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const selectedChar = useMemo(
    () => characters.find((c) => c.spec.id === selectedCharId),
    [characters, selectedCharId]
  );

  const totalTriangles = useMemo(
    () => characters.reduce((acc, c) => acc + c.triangleCount, 0),
    [characters]
  );

  const handleSelectCharacter = useCallback(
    (id: number, zoomFocus = false) => {
      setSelectedCharId(id);
      if (zoomFocus) {
        setCameraPreset('focus-selected');
        setCameraTrigger((n) => n + 1);
      }
    },
    []
  );

  const handleChangeTeamId = useCallback((team: 1 | 2 | 3 | 4) => {
    setActiveTeamId(team);
    const firstDriverId = 21 + (team - 1) * 2;
    setSelectedCharId(firstDriverId);
    setCameraPreset('cockpit-onboard');
    setCameraTrigger((n) => n + 1);
  }, []);

  const handleChangeFilter = useCallback((filter: LineupFilter) => {
    setLineupFilter(filter);
    setCameraPreset('reference-lineup');
    setCameraTrigger((n) => n + 1);
    if (filter === 'new-roles-15' || filter === 'marshalls') {
      setSelectedCharId(36);
    } else if (filter === 'service-park') {
      setSelectedCharId(39);
    } else if (filter === 'podium-crew') {
      setSelectedCharId(44);
    } else if (filter === 'flare-umbrella-fans') {
      setSelectedCharId(47);
    } else if (filter === 'rally-crew') {
      setSelectedCharId(21);
      setAnimMode('cockpit-attack');
    } else if (filter === 'casual-wear') {
      setSelectedCharId(33);
    } else if (filter === 'ref-10') {
      setSelectedCharId(3);
    } else if (filter === 'new-archetypes') {
      setSelectedCharId(12);
    } else if (filter === 'new-raincoats') {
      setSelectedCharId(16);
    }
  }, []);

  const handleTriggerCamera = (preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraTrigger((n) => n + 1);
  };

  const handleChangeBoneAxis = useCallback(
    (bone: BoneName, axis: 0 | 1 | 2, rad: number) => {
      setManualBoneOverrides((prev) => {
        const charMap = { ...(prev[selectedCharId] ?? {}) };
        const cur: EulerTuple = [...(charMap[bone] ?? [0, 0, 0])] as EulerTuple;
        cur[axis] = rad;
        charMap[bone] = cur;
        return { ...prev, [selectedCharId]: charMap };
      });
    },
    [selectedCharId]
  );

  const handleResetCharBoneOverrides = useCallback(() => {
    setManualBoneOverrides((prev) => {
      const next = { ...prev };
      delete next[selectedCharId];
      return next;
    });
  }, [selectedCharId]);

  const handleExportSelected = async (
    restMode: 'reference' | 't-pose',
    includeSeat: boolean
  ) => {
    if (!selectedChar || isExporting) return;
    try {
      setIsExporting(true);
      await exportSingleCharacterGLB(selectedChar, restMode, includeSeat);
      showToast(
        `Berhasil mengunduh ${selectedChar.spec.code} (.GLB Rigged + 6 Animasi)!`
      );
    } catch (err) {
      console.error(err);
      showToast('Gagal mengekspor GLB.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportNewRolesPack = async () => {
    const newChars = characters.filter((c) =>
      NEW_ROLE_CATEGORIES.includes(c.spec.category)
    );
    if (newChars.length === 0 || isExporting) return;
    try {
      setIsExporting(true);
      await exportAllPackGLB(newChars, '15_RallyWorld_NewRoles');
      showToast('Berhasil mengunduh Paket 15 Peran Dunia Reli Baru (.GLB)!');
    } catch (err) {
      console.error(err);
      showToast('Gagal mengekspor paket 15 peran baru GLB.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportCrewPack = async () => {
    const crewChars = characters.filter((c) => c.spec.category === 'rally-crew');
    if (crewChars.length === 0 || isExporting) return;
    try {
      setIsExporting(true);
      await exportAllPackGLB(crewChars, '8_RallyDrivers_And_CoDrivers');
      showToast('Berhasil mengunduh Paket 8 Pembalap & Co-Driver (.GLB)!');
    } catch (err) {
      console.error(err);
      showToast('Gagal mengekspor paket kru GLB.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportAllPack = async () => {
    if (characters.length === 0 || isExporting) return;
    try {
      setIsExporting(true);
      await exportAllPackGLB(characters, 'All50');
      showToast('Berhasil mengunduh Paket Lengkap 50 Karakter Rigged (.GLB)!');
    } catch (err) {
      console.error(err);
      showToast('Gagal mengekspor paket GLB.');
    } finally {
      setIsExporting(false);
    }
  };

  const isOutdoor = envMode === 'rally-world' || envMode === 'finland-stage';

  return (
    <div className="people-assets-root w-screen h-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Top Studio Header Bar */}
      <header className="h-13 px-3 bg-zinc-950/92 backdrop-blur-xl border-b border-zinc-800/80 flex items-center justify-between gap-2 z-30 shrink-0">
        {/* Back + Brand & Polycount Badge */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              title="Kembali ke Menu (Esc)"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium transition cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Menu</span>
            </button>
          )}
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center text-zinc-950 shadow-lg shrink-0">
            <Users className="w-4 h-4 stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-xs sm:text-sm font-bold tracking-tight text-zinc-100 truncate">
                PS1 × Art of Rally Studio
              </h1>
              <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                50 Karakter (+15 Peran Baru)
              </span>
            </div>
            <div className="text-[10px] font-mono text-zinc-400 hidden sm:flex items-center gap-1.5">
              <span>{totalTriangles.toLocaleString()} Tris</span>
              <span>•</span>
              <span>27 Bones</span>
              <span>•</span>
              <span className="text-amber-300">Marshall • Pit • Podium • Flare</span>
            </div>
          </div>
        </div>

        {/* Center Environment & Showcase Switchers */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-xl p-0.5 shrink-0">
            <button
              onClick={() => {
                setInspectSeatsOnly(false);
                setEnvMode('rally-world');
                setLineupFilter('new-roles-15');
                setAnimMode('signature-action');
                if (selectedCharId < 36) setSelectedCharId(36);
                handleTriggerCamera('reference-lineup');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                envMode === 'rally-world'
                  ? 'bg-orange-400 text-zinc-950 font-bold shadow-sm'
                  : 'text-orange-300 hover:bg-orange-500/15'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Dunia Reli (15 Baru)</span>
              <span className="lg:hidden">15 Baru</span>
            </button>

            <button
              onClick={() => {
                setInspectSeatsOnly(false);
                setEnvMode('cockpit-duo');
                setAnimMode('cockpit-attack');
                if (selectedCharId < 21 || selectedCharId > 28) {
                  setSelectedCharId(21);
                }
                handleTriggerCamera('cockpit-onboard');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                envMode === 'cockpit-duo' && !inspectSeatsOnly
                  ? 'bg-emerald-400 text-zinc-950 font-bold shadow-sm'
                  : 'text-emerald-300 hover:bg-emerald-500/15'
              }`}
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>Kokpit</span>
            </button>

            <button
              onClick={() => {
                setInspectSeatsOnly(true);
                setEnvMode('cockpit-duo');
                handleTriggerCamera('cockpit-seats-3q');
              }}
              className={`hidden md:flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium transition ${
                envMode === 'cockpit-duo' && inspectSeatsOnly
                  ? 'bg-rose-500 text-white font-bold shadow-sm'
                  : 'text-rose-300 hover:bg-rose-500/15'
              }`}
            >
              <span>Kursi OMP</span>
            </button>

            <button
              onClick={() => {
                setInspectSeatsOnly(false);
                setEnvMode('studio-reference');
                setLineupFilter('all-50');
                setAnimMode('idle-to-reference');
                setManualRefBlend(null);
                handleTriggerCamera('reference-lineup');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                envMode === 'studio-reference'
                  ? 'bg-zinc-100 text-zinc-950 font-bold shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <LayoutPanelLeft className="w-3.5 h-3.5" />
              <span>Studio 50</span>
            </button>

            <button
              onClick={() => {
                setInspectSeatsOnly(false);
                setEnvMode('finland-stage');
                setLineupFilter('all-50');
                setAnimMode('rally-drama');
                handleTriggerCamera('rally-trackside');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                envMode === 'finland-stage'
                  ? 'bg-amber-400 text-zinc-950 font-bold shadow-sm'
                  : 'text-amber-300 hover:bg-amber-500/15'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              <span>Stage Reli</span>
            </button>
          </div>

          {/* Camera Framing Buttons */}
          <div className="hidden md:flex items-center bg-zinc-900 border border-zinc-800 rounded-xl p-0.5 shrink-0">
            <button
              onClick={() => {
                if (envMode === 'rally-world') {
                  setLineupFilter('new-roles-15');
                }
                handleTriggerCamera(
                  envMode === 'cockpit-duo'
                    ? 'cockpit-onboard'
                    : 'reference-lineup'
                );
              }}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition ${
                cameraPreset === 'reference-lineup' ||
                cameraPreset === 'cockpit-onboard'
                  ? 'bg-zinc-800 text-amber-300 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{envMode === 'cockpit-duo' ? 'Kabin' : 'Semua'}</span>
            </button>
            <button
              onClick={() => handleTriggerCamera('focus-selected')}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition ${
                cameraPreset === 'focus-selected'
                  ? 'bg-zinc-800 text-amber-300 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Fokus #{selectedCharId}</span>
            </button>
          </div>
        </div>

        {/* Right Quick Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setShowBones((v) => !v)}
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition ${
              showBones
                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Bone className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Bone Rig</span>
          </button>

          <button
            disabled={isExporting}
            onClick={
              envMode === 'rally-world' || lineupFilter === 'new-roles-15'
                ? handleExportNewRolesPack
                : envMode === 'cockpit-duo' || lineupFilter === 'rally-crew'
                ? handleExportCrewPack
                : handleExportAllPack
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs shadow transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {envMode === 'rally-world' || lineupFilter === 'new-roles-15'
                ? 'Ekspor 15 Baru .GLB'
                : envMode === 'cockpit-duo' || lineupFilter === 'rally-crew'
                ? 'Ekspor 8 Kru .GLB'
                : 'Ekspor 50 .GLB'}
            </span>
            <span className="sm:hidden">.GLB</span>
          </button>

          <button
            onClick={() => setInspectorOpen((o) => !o)}
            title="Buka/Tutup Panel Inspektor"
            className="p-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
          >
            {inspectorOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0 relative">
        <div className="flex-1 relative min-w-0">
          <RallyCrowdViewport
            styleMode={styleMode}
            ps1PixelScale={ps1PixelScale}
            jitterOverride={jitterOverride}
            envMode={envMode}
            atmosphere={atmosphere}
            activeTeamId={activeTeamId}
            inspectSeatsOnly={inspectSeatsOnly}
            lineupFilter={lineupFilter}
            animMode={animMode}
            manualRefBlend={manualRefBlend}
            ragdollImpulseTrigger={ragdollImpulseTrigger}
            isPlaying={isPlaying}
            animSpeed={animSpeed}
            showBones={showBones}
            showWireframe={showWireframe}
            selectedCharId={selectedCharId}
            selectedBone={selectedBone}
            cameraPreset={cameraPreset}
            cameraTrigger={cameraTrigger}
            manualBoneOverrides={manualBoneOverrides}
            onSelectCharacter={(id) => {
              setInspectSeatsOnly(false);
              handleSelectCharacter(id, false);
            }}
            onCharactersReady={setCharacters}
          />

          {/* Top-Left Live Status Pill & Atmosphere Switcher (Siang / Etape Hujan / Servis Malam) */}
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 z-10 pointer-events-none">
            <div className="bg-zinc-950/78 backdrop-blur-md border border-white/10 text-zinc-200 px-3 py-1.5 rounded-full text-[11px] font-mono shadow-lg flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>
                {envMode === 'rally-world'
                  ? 'Dunia Reli (15 Peran Baru): Marshall 5-4-3-2-1-GO • Service Park • Podium • Flare & Payung'
                  : envMode === 'cockpit-duo' && inspectSeatsOnly
                  ? 'Inspeksi Kursi Monocoque OMP WRC-R: Kurva S-Wing + 6-Point Harness'
                  : envMode === 'cockpit-duo'
                  ? `Kokpit Tim ${activeTeamId}: Pembalap Counter-Steer + Co-Driver Baca Pacenotes`
                  : animMode === 'idle-to-reference'
                  ? 'Studio 50 Aset: 35 Asli + 15 Peran Dunia Reli Baru (Idle ↔ Pose Referensi)'
                  : animMode === 'rally-drama'
                  ? 'Stage Reli Natural: 42 Karakter Tepi Jalan + Mobil Group B Drift'
                  : `Mode Aktif: ${animMode}`}
              </span>
            </div>

            {isOutdoor && (
              <div className="pointer-events-auto flex items-center bg-zinc-950/82 backdrop-blur-md border border-white/12 rounded-full p-0.5 shadow-lg">
                {(
                  [
                    { id: 'daylight', label: 'Siang', Icon: Sun },
                    { id: 'rain-stage', label: 'Hujan', Icon: CloudRain },
                    { id: 'night-service', label: 'Malam', Icon: Moon },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = atmosphere === id;
                  return (
                    <button
                      key={id}
                      onClick={() => setAtmosphere(id)}
                      className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                        active
                          ? id === 'night-service'
                            ? 'bg-indigo-500 text-white font-semibold'
                            : id === 'rain-stage'
                            ? 'bg-sky-500 text-zinc-950 font-semibold'
                            : 'bg-amber-400 text-zinc-950 font-semibold'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Export Toast Notification */}
          {toastMsg && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-zinc-950/95 border border-emerald-400/50 text-emerald-200 px-4 py-2 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-medium z-40">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{toastMsg}</span>
            </div>
          )}
        </div>

        {/* Right Studio Inspector Sidebar */}
        {inspectorOpen && (
          <RigInspectorPanel
            selectedChar={selectedChar}
            allCharacters={characters}
            animMode={animMode}
            onChangeAnimMode={setAnimMode}
            manualRefBlend={manualRefBlend}
            onChangeManualRefBlend={setManualRefBlend}
            onTriggerRagdollGust={() => setRagdollImpulseTrigger((n) => n + 1)}
            isPlaying={isPlaying}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            animSpeed={animSpeed}
            onChangeAnimSpeed={setAnimSpeed}
            showBones={showBones}
            onToggleShowBones={() => setShowBones((b) => !b)}
            showWireframe={showWireframe}
            onToggleWireframe={() => setShowWireframe((w) => !w)}
            styleMode={styleMode}
            onChangeStyleMode={setStyleMode}
            ps1PixelScale={ps1PixelScale}
            onChangePixelScale={setPs1PixelScale}
            jitterOverride={jitterOverride}
            onChangeJitterOverride={setJitterOverride}
            selectedBone={selectedBone}
            onSelectBone={setSelectedBone}
            charBoneOverride={manualBoneOverrides[selectedCharId] ?? {}}
            onChangeBoneAxis={handleChangeBoneAxis}
            onResetCharBoneOverrides={handleResetCharBoneOverrides}
            onExportSelected={handleExportSelected}
            onExportNewRolesPack={handleExportNewRolesPack}
            onExportCrewPack={handleExportCrewPack}
            onExportAllPack={handleExportAllPack}
            isExporting={isExporting}
          />
        )}
      </div>

      {/* Bottom 50-Character Lineup, Zone Switcher & Filter Strip */}
      <CharacterLineupBar
        characters={characters}
        selectedCharId={selectedCharId}
        envMode={envMode}
        activeTeamId={activeTeamId}
        onChangeTeamId={handleChangeTeamId}
        lineupFilter={lineupFilter}
        onChangeFilter={handleChangeFilter}
        onSelectChar={handleSelectCharacter}
      />
    </div>
  );
}

export default PeopleAssetsApp;
