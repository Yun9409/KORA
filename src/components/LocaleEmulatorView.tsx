import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  FolderSearch,
  Gamepad2,
  Globe,
  Languages,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  LocaleCharset,
  LocaleEmulatorConfig,
  LocaleProfile,
  RpgMakerGameEntry,
} from '../types/studio';
import {
  DEFAULT_LOCALE_EMULATOR_CONFIG,
  loadLocaleEmulatorConfig,
  saveLocaleEmulatorConfig,
} from '../utils/localeEmulatorStore';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { loadRpgMakerLibrary } from '../utils/rpgMakerStore';

interface LocaleEmulatorViewProps {
  onOpenRpgMaker?: () => void;
}

const CHARSET_OPTIONS: Array<{ value: LocaleCharset; label: string }> = [
  { value: 'MS932', label: 'Shift-JIS / CP932 (일본어 Windows)' },
  { value: 'GBK', label: 'GBK / CP936 (중국어 간체)' },
  { value: 'Big5', label: 'Big5 / CP950 (중국어 번체)' },
  { value: 'EUC-KR', label: 'EUC-KR / CP949 (한국어 Windows)' },
  { value: 'UTF-8', label: 'UTF-8 (변환 없음)' },
];

function formatEngineLabel(engine: RpgMakerGameEntry['engine']): string {
  switch (engine) {
    case 'MZ':
      return 'RPG Maker MZ';
    case 'MV':
      return 'RPG Maker MV';
    case 'TYRANO':
      return 'TyranoScript';
    case 'HTML5':
      return 'HTML5 (Electron/NW.js)';
    default:
      return 'RPG Maker MV';
  }
}

export const LocaleEmulatorView: React.FC<LocaleEmulatorViewProps> = ({
  onOpenRpgMaker,
}) => {
  const isAndroid = isNativeAndroidApp();
  const [config, setConfig] = useState<LocaleEmulatorConfig>(
    DEFAULT_LOCALE_EMULATOR_CONFIG
  );
  const [games, setGames] = useState<RpgMakerGameEntry[]>([]);
  const [notice, setNotice] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);

  // Custom profile form
  const [addingProfile, setAddingProfile] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLocale, setNewLocale] = useState('ja-JP');
  const [newTimezone, setNewTimezone] = useState('Asia/Tokyo');
  const [newTzOffset, setNewTzOffset] = useState(-540);
  const [newCharset, setNewCharset] = useState<LocaleCharset>('MS932');
  const [newFont, setNewFont] = useState<LocaleProfile['fontFallback']>('jp');

  // Mojibake filename repair tool state
  const [repairCharset, setRepairCharset] = useState<LocaleCharset>('MS932');
  const [repairPath, setRepairPath] = useState('');
  const [repairBusy, setRepairBusy] = useState(false);
  const [repairPreview, setRepairPreview] = useState<{
    folderPath: string;
    scannedCount: number;
    repairedCount: number;
    samples: Array<{ before: string; after: string }>;
    applied: boolean;
  } | null>(null);

  const loadAll = useCallback(async () => {
    const [cfg, lib] = await Promise.all([
      loadLocaleEmulatorConfig(),
      loadRpgMakerLibrary(),
    ]);
    setConfig(cfg);
    setGames(lib);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateConfig = useCallback(
    (updater: (prev: LocaleEmulatorConfig) => LocaleEmulatorConfig) => {
      setConfig((prev) => {
        const next = updater(prev);
        saveLocaleEmulatorConfig(next);
        return next;
      });
    },
    []
  );

  const handleToggleProfileFlag = (
    id: string,
    key: 'spoofNavigator' | 'spoofTimezone' | 'transcodeFiles'
  ) => {
    updateConfig((prev) => ({
      ...prev,
      profiles: prev.profiles.map((p) =>
        p.id === id ? { ...p, [key]: !p[key] } : p
      ),
    }));
  };

  const handleCreateCustomProfile = () => {
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setNotice({ kind: 'error', text: '새 프로필 이름을 입력해 주세요.' });
      return;
    }
    const created: LocaleProfile = {
      id: `custom-${Date.now()}`,
      name: trimmedName,
      description: `${newLocale} · ${newCharset} · ${newTimezone}`,
      locale: newLocale.trim() || 'ja-JP',
      timezone: newTimezone.trim() || 'Asia/Tokyo',
      tzOffsetMinutes: Number(newTzOffset) || -540,
      charset: newCharset,
      fontFallback: newFont,
      spoofNavigator: true,
      spoofTimezone: true,
      transcodeFiles: newCharset !== 'UTF-8',
      builtin: false,
    };
    updateConfig((prev) => ({
      ...prev,
      profiles: [...prev.profiles, created],
      defaultProfileId: created.id,
    }));
    setNewName('');
    setAddingProfile(false);
    setNotice({
      kind: 'info',
      text: `"${created.name}" 로케일 프로필을 추가하고 기본값으로 설정했습니다.`,
    });
  };

  const handleDeleteProfile = (id: string) => {
    updateConfig((prev) => {
      const nextProfiles = prev.profiles.filter((p) => p.id !== id || p.builtin);
      const nextOverrides: Record<string, string> = {};
      for (const [gid, pid] of Object.entries(prev.gameOverrides)) {
        if (pid !== id) nextOverrides[gid] = pid;
      }
      return {
        ...prev,
        profiles: nextProfiles,
        defaultProfileId:
          prev.defaultProfileId === id ? 'jp-cp932' : prev.defaultProfileId,
        gameOverrides: nextOverrides,
      };
    });
  };

  const handlePickAndPreviewMojibake = async () => {
    if (!isAndroid) return;
    setNotice(null);
    setRepairBusy(true);
    try {
      const res = await KoraOnDevice.pickAndRepairMojibakeFolder({
        sourceCharset: repairCharset,
        dryRun: true,
      });
      setRepairPath(res.folderPath);
      setRepairPreview({
        folderPath: res.folderPath,
        scannedCount: res.scannedCount,
        repairedCount: res.repairedCount,
        samples: res.samples || [],
        applied: false,
      });
      if (res.repairedCount === 0) {
        setNotice({
          kind: 'info',
          text: `${res.scannedCount}개 항목을 검사했으며 깨진 파일명이 발견되지 않았습니다.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('취소')) {
        setNotice({ kind: 'error', text: msg });
      }
    } finally {
      setRepairBusy(false);
    }
  };

  const handleApplyMojibakeRepair = async () => {
    if (!isAndroid || !repairPath.trim()) return;
    setNotice(null);
    setRepairBusy(true);
    try {
      const res = await KoraOnDevice.repairMojibakeFolder({
        path: repairPath.trim(),
        sourceCharset: repairCharset,
        dryRun: false,
      });
      setRepairPreview({
        folderPath: res.folderPath,
        scannedCount: res.scannedCount,
        repairedCount: res.repairedCount,
        samples: res.samples || [],
        applied: true,
      });
      setNotice({
        kind: 'info',
        text: `총 ${res.repairedCount}개의 깨진 파일·폴더명을 정상 복구했습니다.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '파일명 복구 실패',
      });
    } finally {
      setRepairBusy(false);
    }
  };

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-[max(2rem,var(--safe-bottom))] sm:py-7 space-y-5">
        {/* Header Card */}
        <section className="kora-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
                <Languages className="w-5 h-5 text-orange-500 shrink-0" />
                <span>로케일 에뮬레이터</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300/90 leading-relaxed">
                일본어·중국어 서브컬쳐 게임(RPG Maker MV·MZ · TyranoScript · Electron/NW.js HTML5)의 로케일·시간대 위장, Shift-JIS/GBK 자동 변환, 안드로이드 깨진 파일명 복구 모듈
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                적용 범위: 코라 플레이어로 실행되는 웹 기반 빌드(MV · MZ · 티라노 · HTML5)와 기기 저장소 파일명 복구 · 순수 Windows 네이티브 .exe(Unity, 키리키리 등) 직접 실행은 미지원
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  updateConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
                }
                className={`kora-press min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                  config.enabled
                    ? 'kora-btn-primary'
                    : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                <Globe className="w-4 h-4 shrink-0" />
                <span>{config.enabled ? '에뮬레이터 활성' : '에뮬레이터 꺼짐'}</span>
              </button>

              {onOpenRpgMaker && (
                <button
                  type="button"
                  onClick={onOpenRpgMaker}
                  className="kora-btn-glass kora-press min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Gamepad2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>플레이어 열기</span>
                </button>
              )}
            </div>
          </div>

          {notice && (
            <div
              className={`rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 border ${
                notice.kind === 'error'
                  ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-200'
                  : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center shrink-0"
                aria-label="알림 닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Section 1: Locale Profiles */}
        <section className="kora-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                로케일 프로필 관리
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                기본 프로필을 선택하면 코라 스튜디오에서 실행하는 MV · MZ · 티라노 · HTML5 게임에 자동 적용됩니다.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddingProfile((v) => !v)}
              className="kora-btn-glass kora-press min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 text-orange-500 shrink-0" />
              <span>새 프로필</span>
            </button>
          </div>

          {addingProfile && (
            <div className="kora-glass-tile rounded-2xl p-4 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    프로필 이름
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="예: 일본어 커스텀 (JST)"
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    로케일 코드 (BCP 47)
                  </label>
                  <input
                    type="text"
                    value={newLocale}
                    onChange={(e) => setNewLocale(e.target.value)}
                    placeholder="ja-JP"
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    시간대 (IANA TimeZone)
                  </label>
                  <input
                    type="text"
                    value={newTimezone}
                    onChange={(e) => setNewTimezone(e.target.value)}
                    placeholder="Asia/Tokyo"
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    파일/ZIP 문자 인코딩
                  </label>
                  <select
                    value={newCharset}
                    onChange={(e) => setNewCharset(e.target.value as LocaleCharset)}
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {CHARSET_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    UTC 오프셋 (분, 한국/일본 = -540)
                  </label>
                  <input
                    type="number"
                    value={newTzOffset}
                    onChange={(e) => setNewTzOffset(Number(e.target.value))}
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    CJK 폰트 폴백
                  </label>
                  <select
                    value={newFont}
                    onChange={(e) =>
                      setNewFont(e.target.value as LocaleProfile['fontFallback'])
                    }
                    className="kora-input w-full min-h-[42px] rounded-xl px-3 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="jp">일본어 (Noto Sans CJK JP)</option>
                    <option value="sc">중국어 간체 (Noto Sans CJK SC)</option>
                    <option value="tc">중국어 번체 (Noto Sans CJK TC)</option>
                    <option value="kr">한국어 (Noto Sans CJK KR)</option>
                    <option value="en">영문 기본</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddingProfile(false)}
                  className="kora-btn-glass kora-press min-h-[40px] px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleCreateCustomProfile}
                  className="kora-btn-primary kora-press min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap"
                >
                  프로필 저장
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {config.profiles.map((prof) => {
              const isDefault = config.defaultProfileId === prof.id;
              return (
                <div
                  key={prof.id}
                  className={`rounded-2xl p-4 transition-colors ${
                    isDefault
                      ? 'kora-glass-tile !border-[#3B9EFF]/45 bg-[#3B9EFF]/[0.07]'
                      : 'kora-glass-tile'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {prof.name}
                        </span>
                        {isDefault && (
                          <span className="text-xs font-semibold text-[#2B8AEF] dark:text-[#78C2FF]">
                            · 기본 프로필
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {prof.locale} · {prof.charset} · {prof.timezone}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          updateConfig((prev) => ({
                            ...prev,
                            defaultProfileId: prof.id,
                          }))
                        }
                        className={`kora-press min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                          isDefault
                            ? 'kora-btn-primary'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {isDefault && <Check className="w-3.5 h-3.5" />}
                        <span>{isDefault ? '선택됨' : '기본으로 사용'}</span>
                      </button>
                      {!prof.builtin && (
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(prof.id)}
                          className="kora-btn-glass min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-rose-500 flex items-center justify-center shrink-0"
                          aria-label={`${prof.name} 삭제`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-profile capability toggles */}
                  <div className="mt-3 pt-3 border-t border-slate-900/8 dark:border-white/8 flex flex-wrap gap-3 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px] text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={prof.spoofNavigator}
                        onChange={() =>
                          handleToggleProfileFlag(prof.id, 'spoofNavigator')
                        }
                        className="w-4 h-4 accent-orange-500"
                      />
                      <span>언어 환경 위장 (navigator / Intl)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px] text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={prof.spoofTimezone}
                        onChange={() =>
                          handleToggleProfileFlag(prof.id, 'spoofTimezone')
                        }
                        className="w-4 h-4 accent-orange-500"
                      />
                      <span>시간대(TZ) 위장</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px] text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={prof.transcodeFiles}
                        onChange={() =>
                          handleToggleProfileFlag(prof.id, 'transcodeFiles')
                        }
                        className="w-4 h-4 accent-orange-500"
                      />
                      <span>비-UTF8 게임 텍스트 자동 변환</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Per-Game Locale Binding */}
        <section className="kora-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              등록된 게임별 로케일 개별 지정
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              특정 게임만 다른 국가 로케일을 쓰거나 로케일 에뮬레이터를 끌 수 있습니다.
            </p>
          </div>

          {games.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
              쯔꾸르 · 티라노 플레이어에 게임을 추가하면 이곳에서 게임별 로케일을 개별 지정할 수 있습니다.
            </p>
          ) : (
            <div className="divide-y divide-slate-900/8 dark:divide-white/8">
              {games.map((g) => {
                const currentOverride = config.gameOverrides[g.id] || '';
                return (
                  <div
                    key={g.id}
                    className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {g.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {formatEngineLabel(g.engine)}
                        {g.locale ? ` · 게임 원본 로케일 ${g.locale}` : ''}
                      </p>
                    </div>
                    <select
                      value={currentOverride}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateConfig((prev) => {
                          const nextOverrides = { ...prev.gameOverrides };
                          if (!val) delete nextOverrides[g.id];
                          else nextOverrides[g.id] = val;
                          return { ...prev, gameOverrides: nextOverrides };
                        });
                      }}
                      className="kora-input min-h-[42px] sm:w-64 rounded-xl px-3 text-xs font-medium text-slate-900 dark:text-white shrink-0"
                    >
                      <option value="">전역 기본 프로필 사용</option>
                      <option value="off">이 게임에서는 끄기</option>
                      {config.profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 3: Mojibake Filename Repair Tool */}
        <section className="kora-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-orange-500 shrink-0" />
              <span>깨진 파일명(文字化け) 복구 도구</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              일본어·중국어 Windows에서 압축된 게임 폴더를 일반 압축앱으로 풀다가 파일명이 깨져서 이미지/BGM 로딩 오류가 날 때, 원본 코드페이지 기준으로 파일·폴더명을 복구합니다.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <select
              value={repairCharset}
              onChange={(e) => setRepairCharset(e.target.value as LocaleCharset)}
              className="kora-input min-h-[44px] sm:w-72 rounded-xl px-3 text-sm text-slate-900 dark:text-white"
            >
              {CHARSET_OPTIONS.filter((o) => o.value !== 'UTF-8').map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!isAndroid || repairBusy}
              onClick={() => void handlePickAndPreviewMojibake()}
              className="kora-btn-primary kora-press min-h-[44px] px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-45"
            >
              {repairBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FolderSearch className="w-4 h-4 shrink-0" />
              )}
              <span>폴더 선택 후 미리보기 검사</span>
            </button>
          </div>

          {!isAndroid && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              저장소 파일명 직접 복구 도구는 Android APK 환경에서 동작합니다.
            </p>
          )}

          {repairPreview && (
            <div className="kora-glass-tile rounded-2xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    대상 폴더: {repairPreview.folderPath}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    전체 {repairPreview.scannedCount}개 검사 ·{' '}
                    {repairPreview.applied ? '복구 완료' : '복구 대상'}{' '}
                    {repairPreview.repairedCount}개
                  </p>
                </div>
                {!repairPreview.applied && repairPreview.repairedCount > 0 && (
                  <button
                    type="button"
                    disabled={repairBusy}
                    onClick={() => void handleApplyMojibakeRepair()}
                    className="kora-btn-primary kora-press min-h-[40px] px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    실제 복구 실행 ({repairPreview.repairedCount}개)
                  </button>
                )}
              </div>

              {repairPreview.samples.length > 0 && (
                <div className="max-h-52 overflow-y-auto space-y-1.5 text-xs font-mono">
                  {repairPreview.samples.map((s, idx) => (
                    <div
                      key={`${idx}-${s.before}`}
                      className="rounded-xl bg-white/55 dark:bg-white/[0.04] border border-white/60 dark:border-white/[0.08] px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2"
                    >
                      <span className="text-rose-600 dark:text-rose-300 truncate">
                        {s.before}
                      </span>
                      <span className="text-slate-400 shrink-0">→</span>
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                        {s.after}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Honest scope clarification */}
          <div className="kora-glass-tile rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300/90 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
            <span>
              안내: 이 모듈은 코라 스튜디오에서 실행되는 RPG Maker MV/MZ · TyranoScript · Electron/NW.js HTML5 게임의 로케일·시간대·문자 인코딩·CJK 폰트 에뮬레이션과 저장소 내 깨진 일본어/중국어 파일명 복구를 담당합니다. 순수 Windows 네이티브 <code className="font-mono">.exe</code> 바이너리 게임은 별도의 Windows 에뮬레이터(Winlator 등)가 필요합니다.
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
