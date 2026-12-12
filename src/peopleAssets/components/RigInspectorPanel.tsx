import React, { useState } from 'react';
import {
  Bone,
  Box,
  Download,
  Eye,
  Film,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Wind,
} from 'lucide-react';
import {
  AnimationMode,
  BoneName,
  EulerTuple,
  PoseMap,
  RenderStyleMode,
  RiggedCharacterInstance,
} from '../types/character';

interface RigInspectorPanelProps {
  selectedChar: RiggedCharacterInstance | undefined;
  allCharacters: RiggedCharacterInstance[];
  animMode: AnimationMode;
  onChangeAnimMode: (mode: AnimationMode) => void;
  manualRefBlend: number | null;
  onChangeManualRefBlend: (val: number | null) => void;
  onTriggerRagdollGust: () => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  animSpeed: number;
  onChangeAnimSpeed: (v: number) => void;
  showBones: boolean;
  onToggleShowBones: () => void;
  showWireframe: boolean;
  onToggleWireframe: () => void;
  styleMode: RenderStyleMode;
  onChangeStyleMode: (m: RenderStyleMode) => void;
  ps1PixelScale: number;
  onChangePixelScale: (s: number) => void;
  jitterOverride: number | null;
  onChangeJitterOverride: (v: number | null) => void;
  selectedBone: BoneName;
  onSelectBone: (b: BoneName) => void;
  charBoneOverride: PoseMap;
  onChangeBoneAxis: (bone: BoneName, axis: 0 | 1 | 2, rad: number) => void;
  onResetCharBoneOverrides: () => void;
  onExportSelected: (
    restMode: 'reference' | 't-pose',
    includeSeat: boolean
  ) => void;
  onExportNewRolesPack: () => void;
  onExportCrewPack: () => void;
  onExportAllPack: () => void;
  isExporting: boolean;
}

const ANIM_OPTIONS: Array<{
  id: AnimationMode;
  label: string;
  desc: string;
  badge: string;
}> = [
  {
    id: 'cockpit-attack',
    label: 'Aksi Kokpit: Setir Drift + Baca Pacenotes',
    desc: 'Driver putar setir suede & tarik handbrake, Co-Driver baca kertas pacenotes & tunjuk arah!',
    badge: 'Kru Reli',
  },
  {
    id: 'rally-drama',
    label: 'Simulasi Tepi Jalan: Tengok → Flash → Yuhuuu!',
    desc: 'Penonton dekati jalan, tengok mobil, kamera flash & pro drift, lalu sorak "Yuhuuu!"',
    badge: 'Penonton',
  },
  {
    id: 'idle-to-reference',
    label: 'Transisi: Idle ↔ Pose Referensi',
    desc: 'Animasi luwes dari posisi santai ke Pose Referensi / Balap dengan durasi natural tak serentak',
    badge: 'Natural',
  },
  {
    id: 'natural-idle',
    label: 'Idle Santai Natural (Ragdoll Halus)',
    desc: 'Goyang tumpuan kaki, cek setir/buku di garis start, makan snack (#15), duduk kursi lipat (#12)',
    badge: 'Idle',
  },
  {
    id: 'reference-alive',
    label: 'Pose Referensi + Ragdoll Hidup',
    desc: 'Pose referensi + ayunan pegas napas, guncangan kerikil, jubah & angin',
    badge: 'Ref Hidup',
  },
  {
    id: 'signature-action',
    label: 'Aksi Khas 50 Karakter',
    desc: 'Start 5-4-3-2-1-GO, bendera, impact wrench, quick-jack, trofi, sampanye, flare, cowbell & payung!',
    badge: '50 Loop',
  },
  {
    id: 'reference-static',
    label: 'Pose Referensi Statis (1:1)',
    desc: 'Beku 100% akurat untuk inspeksi siluet bahu, helm, harness & proporsi',
    badge: 'Statis',
  },
  {
    id: 'shared-cheer',
    label: 'Sorak Bersama (Tempo Acak Natural)',
    desc: 'Satu rig 24-bone dipakai serentak pada penonton maupun kru balap',
    badge: 'Shared Rig',
  },
  {
    id: 't-pose',
    label: 'T-Pose Berdiri (Bind Pose Standar)',
    desc: 'Posisi berdiri netral dengan bahu bulat rapi tanpa patah, siap ekspor ke engine',
    badge: 'Bind Pose',
  },
];

const BONE_GROUPS: Array<{ title: string; bones: BoneName[] }> = [
  {
    title: 'Ekspresi Wajah (Rahang & Alis)',
    bones: ['Jaw', 'Brow_L', 'Brow_R'],
  },
  {
    title: 'Torso & Kepala / Helm',
    bones: ['Hips', 'Spine', 'Chest', 'Neck', 'Head'],
  },
  {
    title: 'Lengan Kanan (-X / Kiri Layar)',
    bones: ['Shoulder_R', 'UpperArm_R', 'LowerArm_R', 'Hand_R', 'Prop_R'],
  },
  {
    title: 'Lengan Kiri (+X / Kanan Layar + Kertas)',
    bones: ['Shoulder_L', 'UpperArm_L', 'LowerArm_L', 'Hand_L', 'Prop_L'],
  },
  {
    title: 'Kaki & Pedal / Sepatu',
    bones: [
      'UpperLeg_R',
      'LowerLeg_R',
      'Foot_R',
      'UpperLeg_L',
      'LowerLeg_L',
      'Foot_L',
    ],
  },
  {
    title: 'Selendang / Lembar Kertas / Aksesoris',
    bones: ['Accessory_A', 'Accessory_B'],
  },
];

export const RigInspectorPanel: React.FC<RigInspectorPanelProps> = ({
  selectedChar,
  allCharacters,
  animMode,
  onChangeAnimMode,
  manualRefBlend,
  onChangeManualRefBlend,
  onTriggerRagdollGust,
  isPlaying,
  onTogglePlay,
  animSpeed,
  onChangeAnimSpeed,
  showBones,
  onToggleShowBones,
  showWireframe,
  onToggleWireframe,
  styleMode,
  onChangeStyleMode,
  ps1PixelScale,
  onChangePixelScale,
  jitterOverride,
  onChangeJitterOverride,
  selectedBone,
  onSelectBone,
  charBoneOverride,
  onChangeBoneAxis,
  onResetCharBoneOverrides,
  onExportSelected,
  onExportNewRolesPack,
  onExportCrewPack,
  onExportAllPack,
  isExporting,
}) => {
  const [activeTab, setActiveTab] = useState<'anim' | 'bones' | 'style'>('anim');
  const [includeSeatOnExport, setIncludeSeatOnExport] = useState<boolean>(true);

  const totalTris = allCharacters.reduce((s, c) => s + c.triangleCount, 0);
  const currentEuler: EulerTuple = charBoneOverride[selectedBone] ?? [0, 0, 0];
  const radToDeg = (r: number) => Math.round((r * 180) / Math.PI);
  const degToRad = (d: number) => (d * Math.PI) / 180;

  const hasAnyOverride = Object.keys(charBoneOverride).length > 0;

  return (
    <aside className="w-80 sm:w-[355px] bg-zinc-950/92 backdrop-blur-xl border-l border-zinc-800/80 flex flex-col h-full text-zinc-100 shadow-2xl z-20">
      {/* Selected Character Header */}
      <div className="p-3.5 border-b border-zinc-800/80 bg-zinc-900/50">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-7 h-7 rounded-lg flex items-center justify-center font-mono text-xs font-bold text-zinc-950 shadow-inner shrink-0 border border-white/25"
              style={{
                backgroundColor: selectedChar?.spec.jacketColor ?? '#2563eb',
                color:
                  selectedChar?.spec.jacketColor === '#c2f016' ||
                  selectedChar?.spec.jacketColor === '#bedf16' ||
                  selectedChar?.spec.jacketColor === '#f5b800' ||
                  selectedChar?.spec.jacketColor === '#f3f4f6'
                    ? '#09090b'
                    : '#ffffff',
              }}
            >
              #{selectedChar?.spec.id ?? 1}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100 truncate">
                {selectedChar?.spec.nameId ?? 'Memuat Karakter...'}
              </div>
              <div className="text-[11px] text-zinc-400 font-mono flex items-center gap-1.5">
                <span>{selectedChar?.triangleCount ?? 0} Tris</span>
                <span>•</span>
                <span>
                  {selectedChar?.spec.category === 'marshalls'
                    ? 'Marshall'
                    : selectedChar?.spec.category === 'service-park'
                    ? 'Mekanik Pit'
                    : selectedChar?.spec.category === 'podium-crew'
                    ? 'Podium'
                    : selectedChar?.spec.category === 'flare-umbrella-fans'
                    ? 'Suporter'
                    : selectedChar?.spec.crewRole === 'driver'
                    ? 'Pembalap'
                    : selectedChar?.spec.crewRole === 'codriver'
                    ? 'Co-Driver'
                    : selectedChar?.spec.ageGroup === 'kid'
                    ? 'Anak'
                    : selectedChar?.spec.ageGroup === 'elderly'
                    ? 'Lansia'
                    : 'Penonton'}
                </span>
                <span>•</span>
                <span className="text-emerald-400">27 Bones + Face</span>
              </div>
            </div>
          </div>
        </div>

        {/* Quick X-Ray, Wireframe & Ragdoll Gust Buttons */}
        <div className="grid grid-cols-3 gap-1.5 mt-3">
          <button
            onClick={onToggleShowBones}
            className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition border ${
              showBones
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50 shadow-sm'
                : 'bg-zinc-900/80 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
            }`}
          >
            <Bone className="w-3.5 h-3.5" />
            <span>Bone</span>
          </button>
          <button
            onClick={onToggleWireframe}
            className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition border ${
              showWireframe
                ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 shadow-sm'
                : 'bg-zinc-900/80 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>Wire</span>
          </button>
          <button
            onClick={onTriggerRagdollGust}
            title="Uji guncangan fisika pegas Ragdoll!"
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition border bg-sky-500/15 text-sky-300 border-sky-400/40 hover:bg-sky-500/25 active:scale-95"
          >
            <Wind className="w-3.5 h-3.5" />
            <span>Tes Guncang</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="grid grid-cols-3 border-b border-zinc-800/80 bg-zinc-950 text-xs font-medium">
        <button
          onClick={() => setActiveTab('anim')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'anim'
              ? 'border-amber-400 text-amber-300 bg-amber-500/5'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Film className="w-3.5 h-3.5" />
          <span>Animasi</span>
        </button>
        <button
          onClick={() => {
            setActiveTab('bones');
            if (!showBones) onToggleShowBones();
          }}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'bones'
              ? 'border-cyan-400 text-cyan-300 bg-cyan-500/5'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Pose Bone</span>
        </button>
        <button
          onClick={() => setActiveTab('style')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'style'
              ? 'border-emerald-400 text-emerald-300 bg-emerald-500/5'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>PS1 & GLB</span>
        </button>
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {activeTab === 'anim' && (
          <>
            {/* Playback Bar */}
            <div className="flex items-center justify-between gap-2 bg-zinc-900/80 border border-zinc-800 rounded-xl p-2.5">
              <button
                onClick={onTogglePlay}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5 fill-current" />
                    <span>Jeda</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Putar</span>
                  </>
                )}
              </button>
              <div className="flex-1 px-2">
                <div className="flex justify-between text-[10px] font-mono text-zinc-400 mb-0.5">
                  <span>Kecepatan Simulasi</span>
                  <span>{animSpeed.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={1.8}
                  step={0.05}
                  value={animSpeed}
                  onChange={(e) => onChangeAnimSpeed(parseFloat(e.target.value))}
                  className="w-full accent-amber-400 h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                />
              </div>
            </div>

            {/* Interactive Idle <-> Pose Reference Control Card */}
            <div className="bg-gradient-to-br from-amber-500/12 to-cyan-500/10 border border-amber-400/35 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-200">
                  Kontrol Idle → Pose Referensi
                </span>
                <button
                  onClick={() => {
                    onChangeAnimMode('idle-to-reference');
                    onChangeManualRefBlend(null);
                  }}
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-md border transition ${
                    animMode === 'idle-to-reference' && manualRefBlend === null
                      ? 'bg-amber-400 text-zinc-950 border-amber-300 font-bold'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:bg-zinc-800'
                  }`}
                >
                  Auto Natural
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => {
                    onChangeAnimMode('idle-to-reference');
                    onChangeManualRefBlend(0);
                  }}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition ${
                    animMode === 'idle-to-reference' && manualRefBlend === 0
                      ? 'bg-cyan-400/25 border-cyan-400 text-cyan-200'
                      : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  Ke Idle Santai (0%)
                </button>
                <button
                  onClick={() => {
                    onChangeAnimMode('idle-to-reference');
                    onChangeManualRefBlend(1);
                  }}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition ${
                    animMode === 'idle-to-reference' && manualRefBlend === 1
                      ? 'bg-amber-400/25 border-amber-400 text-amber-200'
                      : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  Ke Pose Ref / Balap (100%)
                </button>
              </div>

              <div>
                <div className="flex justify-between text-[10px] font-mono text-zinc-300 mb-0.5">
                  <span>Geser Manual Idle ↔ Ref</span>
                  <span>
                    {manualRefBlend === null
                      ? 'Siklus Acak Otomatis'
                      : `${Math.round(manualRefBlend * 100)}% Ref`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={manualRefBlend ?? 0.5}
                  onChange={(e) => {
                    if (animMode !== 'idle-to-reference') {
                      onChangeAnimMode('idle-to-reference');
                    }
                    onChangeManualRefBlend(parseFloat(e.target.value));
                  }}
                  className="w-full accent-amber-400 h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                />
              </div>
            </div>

            {/* Animation Mode List */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Mode Animasi Kokpit & Penonton
              </div>
              {ANIM_OPTIONS.map((opt) => {
                const active = animMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      onChangeAnimMode(opt.id);
                      if (opt.id === 'idle-to-reference') {
                        onChangeManualRefBlend(null);
                      }
                    }}
                    className={`w-full text-left p-2.5 rounded-xl border transition ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/60 text-zinc-100 shadow-sm'
                        : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                          active
                            ? 'bg-amber-400/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {activeTab === 'bones' && (
          <>
            <div className="bg-cyan-950/30 border border-cyan-500/30 rounded-xl p-2.5 text-[11px] text-cyan-200 leading-relaxed">
              Sendi bahu kini menggunakan <strong>Spherical Socket</strong> mulus tanpa
              tonjolan! Pilih tulang pada <strong>#{selectedChar?.spec.id}</strong> untuk
              memutar sumbu X/Y/Z.
            </div>

            <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block" />
                  <span className="font-mono text-xs font-bold text-yellow-300">
                    {selectedBone}
                  </span>
                </div>
                {hasAnyOverride && (
                  <button
                    onClick={onResetCharBoneOverrides}
                    className="flex items-center gap-1 text-[11px] text-zinc-300 hover:text-white bg-zinc-800 px-2 py-0.5 rounded-md transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Pose</span>
                  </button>
                )}
              </div>

              {(['Pitch (X)', 'Yaw (Y)', 'Roll (Z)'] as const).map((label, axisIdx) => {
                const axis = axisIdx as 0 | 1 | 2;
                const deg = radToDeg(currentEuler[axis]);
                return (
                  <div key={label}>
                    <div className="flex justify-between text-[11px] font-mono text-zinc-400 mb-0.5">
                      <span>{label}</span>
                      <span className="text-cyan-300">{deg}°</span>
                    </div>
                    <input
                      type="range"
                      min={-130}
                      max={130}
                      step={1}
                      value={deg}
                      onChange={(e) =>
                        onChangeBoneAxis(
                          selectedBone,
                          axis,
                          degToRad(parseFloat(e.target.value))
                        )
                      }
                      className="w-full accent-cyan-400 h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>

            <div className="space-y-2.5">
              {BONE_GROUPS.map((grp) => (
                <div key={grp.title}>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                    {grp.title}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {grp.bones.map((bName) => {
                      const isSel = selectedBone === bName;
                      const isEdited = !!charBoneOverride[bName];
                      return (
                        <button
                          key={bName}
                          onClick={() => onSelectBone(bName)}
                          className={`px-2 py-1 rounded-md font-mono text-[11px] border transition ${
                            isSel
                              ? 'bg-yellow-400/20 border-yellow-400 text-yellow-200 font-semibold'
                              : isEdited
                              ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                          }`}
                        >
                          {bName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'style' && (
          <>
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Gaya Visual Shader
              </div>
              {(
                [
                  {
                    id: 'hybrid',
                    title: 'Hybrid: Art of Rally × PS1',
                    desc: 'Facet stylized bersih + tekstur piksel halus & sedikit vertex snap',
                  },
                  {
                    id: 'art-of-rally',
                    title: 'Art of Rally Clean Stylized',
                    desc: 'Shading low-poly tajam tanpa jitter piksel',
                  },
                  {
                    id: 'ps1-retro',
                    title: 'PS1 Retro Autentik (1998)',
                    desc: 'Vertex snapping kuat + Bayer dithering warna 15-bit',
                  },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  onClick={() => {
                    onChangeStyleMode(st.id);
                    onChangeJitterOverride(null);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border transition ${
                    styleMode === st.id
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-zinc-100'
                      : 'bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  <div className="text-xs font-semibold">{st.title}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{st.desc}</div>
                </button>
              ))}
            </div>

            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3 space-y-3">
              <div>
                <div className="flex justify-between text-[11px] font-mono text-zinc-300 mb-1">
                  <span>PS1 Vertex Snap (Jitter)</span>
                  <span>
                    {Math.round(
                      (jitterOverride ??
                        (styleMode === 'ps1-retro'
                          ? 0.78
                          : styleMode === 'hybrid'
                          ? 0.14
                          : 0)) * 100
                    )}
                    %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={
                    jitterOverride ??
                    (styleMode === 'ps1-retro'
                      ? 0.78
                      : styleMode === 'hybrid'
                      ? 0.14
                      : 0)
                  }
                  onChange={(e) => onChangeJitterOverride(parseFloat(e.target.value))}
                  className="w-full accent-emerald-400 h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                />
              </div>

              <div>
                <div className="text-[11px] font-mono text-zinc-300 mb-1.5">
                  Resolusi Piksel Layar
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'HD Tajam', val: 1.0 },
                    { label: 'Retro 360p', val: 0.5 },
                    { label: 'PS1 240p', val: 0.32 },
                  ].map((r) => (
                    <button
                      key={r.label}
                      onClick={() => onChangePixelScale(r.val)}
                      className={`py-1.5 px-2 rounded-lg font-mono text-[11px] border transition ${
                        Math.abs(ps1PixelScale - r.val) < 0.02
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-semibold'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-100">
                  Ekspor Game-Ready (.GLB)
                </span>
                <span className="text-[10px] font-mono text-zinc-400">
                  50 Model • {totalTris.toLocaleString()} Tris
                </span>
              </div>

              {selectedChar?.chairGroup && (
                <label className="flex items-center gap-2 text-[11px] text-zinc-300 bg-zinc-950/70 px-2.5 py-1.5 rounded-lg border border-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSeatOnExport}
                    onChange={(e) => setIncludeSeatOnExport(e.target.checked)}
                    className="accent-emerald-400 rounded"
                  />
                  <span>Sertakan Kursi Bucket / Setir pada #{selectedChar.spec.id}</span>
                </label>
              )}

              <button
                disabled={isExporting}
                onClick={() => onExportSelected('reference', includeSeatOnExport)}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Unduh #{selectedChar?.spec.id} (Pose + 6 Animasi .GLB)
                </span>
              </button>

              <button
                disabled={isExporting}
                onClick={() => onExportSelected('t-pose', false)}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-100 font-medium text-xs border border-zinc-700 transition"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Unduh #{selectedChar?.spec.id} T-Pose Berdiri (.GLB)</span>
              </button>

              <button
                disabled={isExporting}
                onClick={onExportNewRolesPack}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-orange-500/20 hover:bg-orange-500/30 disabled:opacity-50 text-orange-200 font-semibold text-xs border border-orange-400/45 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh 15 Peran Dunia Reli Baru (.GLB)</span>
              </button>

              <button
                disabled={isExporting}
                onClick={onExportCrewPack}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-50 text-cyan-200 font-semibold text-xs border border-cyan-400/40 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Paket 8 Pembalap & Co-Driver (.GLB)</span>
              </button>

              <button
                disabled={isExporting}
                onClick={onExportAllPack}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 text-amber-200 font-semibold text-xs border border-amber-400/40 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Semua 50 Karakter Sekaligus (.GLB)</span>
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
