import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  HardDrive,
  RefreshCw,
  Sparkles,
  Thermometer,
  Trash2,
} from 'lucide-react';
import {
  formatFreedMemory,
  formatRamGb,
  getThermalStatusText,
  useHardwareMetrics,
} from '../utils/hardwareMonitor';

interface DeviceHardwareBarProps {
  /** 'compact' = sleek inline monitor strip for RAM-heavy workspaces; 'card' = detailed expandable telemetry card */
  variant?: 'compact' | 'card';
  /** Dark surface styling for overlays like the in-game RPG Maker quick drawer */
  darkSurface?: boolean;
  /** Optional callback after memory cleanup finishes */
  onAfterClean?: () => void;
  className?: string;
}

function getRamToneClass(percent: number): string {
  if (percent >= 86) return 'text-rose-600 dark:text-rose-400';
  if (percent >= 72) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

function getRamBarColorClass(percent: number): string {
  if (percent >= 86) return 'bg-rose-500';
  if (percent >= 72) return 'bg-amber-500';
  return 'bg-[#3B9EFF]';
}

function getTempToneClass(tempC: number, thermalStatus: number, isChip: boolean): string {
  if (thermalStatus >= 3 || (isChip ? tempC >= 68 : tempC >= 43)) {
    return 'text-rose-600 dark:text-rose-400';
  }
  if (thermalStatus >= 2 || (isChip ? tempC >= 55 : tempC >= 38)) {
    return 'text-amber-600 dark:text-amber-400';
  }
  return 'text-sky-600 dark:text-sky-300';
}

function shortTempSourceBadge(
  source: 'chip' | 'skin' | 'battery' | 'other' | 'none',
  label: string
): string {
  if (source === 'chip') {
    const lower = label.toLowerCase();
    if (lower.includes('gpu') || lower.includes('g3d')) return 'GPU';
    if (lower.includes('cpu') || lower.includes('big') || lower.includes('cpuss')) return 'CPU';
    return '칩';
  }
  if (source === 'skin') return '보드';
  if (source === 'battery') return '배터리';
  return '온도';
}

export const DeviceHardwareBar: React.FC<DeviceHardwareBarProps> = ({
  variant = 'compact',
  darkSurface = false,
  onAfterClean,
  className = '',
}) => {
  const { metrics, cleaning, lastClean, refresh, cleanMemory, openSystemCleaner } = useHardwareMetrics();
  const [sensorsOpen, setSensorsOpen] = useState(false);

  const showCleanBadge = useMemo(() => {
    if (!lastClean) return false;
    return Date.now() - lastClean.at < 12000;
  }, [lastClean, metrics?.updatedAt]);

  const activeEngines = useMemo(() => {
    const list: string[] = [];
    if (metrics?.llamaRunning) list.push(metrics.llamaLoadedModel || 'llama.cpp');
    if (metrics?.liteRtLoaded) list.push(metrics.liteRtLoadedModel || 'LiteRT-LM');
    if (metrics?.sdRunning) list.push(metrics.sdLoadedModel || 'SD.cpp');
    return list;
  }, [metrics]);

  const handleClean = async () => {
    await cleanMemory();
    onAfterClean?.();
  };

  const totalRamGB = metrics?.totalRamGB ?? 0;
  const usedRamGB = metrics?.usedRamGB ?? 0;
  const freeRamGB = metrics?.freeRamGB ?? 0;
  const ramPercent = metrics?.ramUsagePercent ?? 0;
  const primaryTempC = metrics?.primaryTempC ?? -1;
  const primarySource = metrics?.primaryTempSource ?? 'none';
  const thermalStatus = metrics?.thermalStatus ?? 0;
  const sensors = metrics?.thermalSensors ?? [];
  const chipSensors = sensors.filter((s) => s.category === 'chip');
  const otherSensors = sensors.filter((s) => s.category !== 'chip');
  const isChipTemp = primarySource === 'chip';
  const tempBadgeLabel = shortTempSourceBadge(primarySource, metrics?.primaryTempLabel || '');
  const isAndroid14Plus = (metrics?.androidSdkInt ?? 0) >= 34;

  const surfaceCls = darkSurface
    ? 'bg-white/[0.07] border border-white/12 text-slate-100'
    : 'kora-surface text-slate-800 dark:text-slate-100';

  const tileCls = darkSurface
    ? 'bg-black/25 border border-white/10'
    : 'kora-glass-tile';

  if (variant === 'card') {
    return (
      <div className={`${surfaceCls} rounded-2xl p-3.5 space-y-3 ${className}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="w-4 h-4 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-bold tracking-tight">
              실시간 RAM · 기기 온도 모니터
            </span>
            {activeEngines.length > 0 && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-lg bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7AC4FF] truncate max-w-[160px]">
                실행 중: {activeEngines[0]}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void refresh()}
              className={`min-h-[32px] min-w-[32px] rounded-xl flex items-center justify-center transition-colors ${
                darkSurface
                  ? 'bg-white/10 hover:bg-white/15 text-slate-200'
                  : 'kora-btn-glass text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF]'
              }`}
              aria-label="하드웨어 수치 새로고침"
              title="새로고침"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={cleaning}
              onClick={() => void handleClean()}
              className="kora-press min-h-[32px] px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/14 hover:bg-emerald-500/22 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              {cleaning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{cleaning ? '정리 중...' : '메모리 정리'}</span>
            </button>
          </div>
        </div>

        {/* Clean Result Toast Banner */}
        {showCleanBadge && lastClean && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/14 border border-emerald-500/30 text-[11px] text-emerald-700 dark:text-emerald-300 space-y-1.5 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>
                  메모리 정리 완료
                  {lastClean.freedMB > 0 ? ` · ${formatFreedMemory(lastClean.freedMB)} 확보` : ''}
                  {lastClean.usedRootKill && lastClean.sweptAppsCount > 0
                    ? ` · 기타 앱 ${lastClean.sweptAppsCount}개 강제 종료`
                    : lastClean.sweptAppsCount > 0
                      ? ` · 기타 앱 ${lastClean.sweptAppsCount}개 정리 요청`
                      : ''}
                  {lastClean.stoppedEngines.length > 0
                    ? ` · 해제: ${lastClean.stoppedEngines.join(', ')}`
                    : ''}
                </span>
              </div>
              {lastClean.osRestrictedOtherApps && (
                <button
                  type="button"
                  onClick={() => void openSystemCleaner()}
                  className="kora-press px-2 py-1 rounded-lg bg-emerald-600/18 hover:bg-emerald-600/28 border border-emerald-500/35 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span>기기 메모리 관리 열기</span>
                </button>
              )}
            </div>
            {lastClean.osRestrictedOtherApps && (
              <p className="text-[10px] opacity-85">
                Android 14+ 보안 정책상 타 앱 강제 종료는 기기 기본 메모리 관리(디바이스 케어)에서 1탭으로 완료할 수 있습니다.
              </p>
            )}
          </div>
        )}

        {/* RAM & Thermal Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Actual RAM Usage */}
          <div className={`${tileCls} rounded-xl p-3 space-y-2`}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                실제 RAM · 사용 가능 메모리
              </span>
              <span className={`font-mono font-bold tabular-nums ${getRamToneClass(ramPercent)}`}>
                {totalRamGB > 0 ? `${ramPercent}%` : '확인 불가'}
              </span>
            </div>

            {totalRamGB > 0 ? (
              <>
                <div className="h-2 w-full rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getRamBarColorClass(ramPercent)}`}
                    style={{ width: `${Math.min(100, Math.max(3, ramPercent))}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>
                    사용 <strong className="text-slate-900 dark:text-white">{formatRamGb(usedRamGB)}</strong> /{' '}
                    {formatRamGb(totalRamGB)} GB
                  </span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    사용 가능 {formatRamGb(freeRamGB)} GB
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums">
                  {typeof metrics?.appRamMB === 'number' && metrics.appRamMB > 0 && (
                    <span className="text-[#1A7FE8] dark:text-[#7AC4FF]">
                      Kora 앱: {formatFreedMemory(metrics.appRamMB)}
                    </span>
                  )}
                  {typeof metrics?.kernelAvailGB === 'number' && metrics.kernelAvailGB > 0 && (
                    <span className="text-slate-500 dark:text-slate-400">
                      커널 즉시 가용 {formatRamGb(metrics.kernelAvailGB)} GB
                    </span>
                  )}
                </div>
                {metrics?.isNative && isAndroid14Plus && (
                  <button
                    type="button"
                    onClick={() => void openSystemCleaner()}
                    className="w-full text-[10px] text-slate-500 dark:text-slate-400 hover:text-[#1A7FE8] dark:hover:text-[#7AC4FF] flex items-center justify-between pt-0.5 transition-colors"
                  >
                    <span>타 앱까지 완전히 비우기 (기기 기본 메모리 관리)</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </button>
                )}
              </>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Android 앱에서 실제 기기 RAM 사용량이 실시간으로 표시됩니다.
              </p>
            )}
          </div>

          {/* Chip-First Temperature Sensors */}
          <div className={`${tileCls} rounded-xl p-3 space-y-2`}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Thermometer className="w-3.5 h-3.5 text-sky-500" />
                {isChipTemp ? '칩(SoC) 온도' : '기기 온도 센서'}
              </span>
              {primaryTempC > 0 ? (
                <span
                  className={`font-mono font-bold tabular-nums ${getTempToneClass(
                    primaryTempC,
                    thermalStatus,
                    isChipTemp
                  )}`}
                >
                  {primaryTempC.toFixed(1)}°C
                </span>
              ) : (
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {metrics?.isNative ? getThermalStatusText(thermalStatus) : 'Android 전용'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
              <span className="truncate">
                {metrics?.primaryTempLabel
                  ? `대표: ${metrics.primaryTempLabel}`
                  : metrics?.isNative
                    ? `열 상태: ${getThermalStatusText(thermalStatus)}`
                    : '칩/센서 대기 중'}
              </span>
              {metrics?.isNative && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900/6 dark:bg-white/8 text-slate-600 dark:text-slate-300 shrink-0">
                  발열: {getThermalStatusText(thermalStatus)}
                  {metrics.thermalHeadroom >= 0
                    ? ` (${Math.round(metrics.thermalHeadroom * 100)}%)`
                    : ''}
                </span>
              )}
            </div>

            {sensors.length > 0 && (
              <button
                type="button"
                onClick={() => setSensorsOpen((v) => !v)}
                className="w-full text-[11px] text-[#1A7FE8] dark:text-[#7AC4FF] hover:underline flex items-center justify-between pt-0.5"
              >
                <span>
                  감지된 온도 센서 {sensors.length}개{' '}
                  {chipSensors.length > 0 ? `(칩 ${chipSensors.length}개)` : '(칩 센서 OS 제한 · 배터리 표시)'}
                </span>
                {sensorsOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Full Expandable Device Temperature Sensors List */}
        {sensorsOpen && sensors.length > 0 && (
          <div className={`${tileCls} rounded-xl p-3 space-y-2`}>
            {chipSensors.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-300">
                  칩 · SoC · CPU · GPU 센서 ({chipSensors.length})
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {chipSensors.map((s) => (
                    <div
                      key={`chip-${s.name}`}
                      className="px-2 py-1.5 rounded-lg bg-slate-900/5 dark:bg-white/[0.05] flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums"
                    >
                      <span className="truncate text-slate-600 dark:text-slate-300" title={s.label}>
                        {s.name}
                      </span>
                      <span
                        className={`font-bold shrink-0 ${getTempToneClass(s.tempC, thermalStatus, true)}`}
                      >
                        {s.tempC.toFixed(1)}°C
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {otherSensors.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  보드 · 스킨 · 배터리 센서 ({otherSensors.length})
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {otherSensors.map((s) => (
                    <div
                      key={`other-${s.name}`}
                      className="px-2 py-1.5 rounded-lg bg-slate-900/5 dark:bg-white/[0.05] flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums"
                    >
                      <span className="truncate text-slate-600 dark:text-slate-300" title={s.label}>
                        {s.category === 'battery' ? '배터리' : s.name}
                      </span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                        {s.tempC.toFixed(1)}°C
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Compact single-row toolbar variant for RAM-heavy workspaces (1:1 Chat, Group Chat, Image Studio, Local Models, RPG Maker)
  return (
    <div className={`space-y-1.5 ${className}`}>
      <div
        className={`${surfaceCls} rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 flex-nowrap`}
      >
        {/* Left: Single-row Live RAM + Chip Temperature (clickable to expand details & sensors) */}
        <button
          type="button"
          onClick={() => setSensorsOpen((v) => !v)}
          className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden text-left"
          title="탭하여 Kora 앱 메모리 및 기기 온도 센서 상세 보기"
        >
          {/* Real RAM Usage */}
          <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0">
            <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            {totalRamGB > 0 ? (
              <>
                <strong className={darkSurface ? 'text-white' : 'text-slate-900 dark:text-white'}>
                  {usedRamGB.toFixed(1)}
                </strong>
                <span className={darkSurface ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'}>
                  /{totalRamGB.toFixed(1)}G
                </span>
                <span className={`font-bold ${getRamToneClass(ramPercent)}`}>
                  {ramPercent}%
                </span>
              </>
            ) : (
              <span className={darkSurface ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}>
                RAM {metrics?.appRamMB ? `${formatFreedMemory(metrics.appRamMB)}` : '--'}
              </span>
            )}
          </span>

          {/* Kora App Own RAM Footprint (visible on wider screens) */}
          {typeof metrics?.appRamMB === 'number' && metrics.appRamMB > 0 && (
            <span className="hidden sm:inline-flex items-center text-[10px] font-mono tabular-nums text-[#1A7FE8] dark:text-[#7AC4FF] whitespace-nowrap shrink-0">
              앱 {formatFreedMemory(metrics.appRamMB)}
            </span>
          )}

          {/* Chip-Prioritized Temperature */}
          <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums whitespace-nowrap min-w-0 truncate">
            <Thermometer
              className={`w-3.5 h-3.5 shrink-0 ${
                primaryTempC > 0
                  ? getTempToneClass(primaryTempC, thermalStatus, isChipTemp)
                  : 'text-slate-400'
              }`}
            />
            {primaryTempC > 0 ? (
              <span
                className={`font-semibold truncate ${getTempToneClass(
                  primaryTempC,
                  thermalStatus,
                  isChipTemp
                )}`}
              >
                {tempBadgeLabel} {primaryTempC.toFixed(1)}°C
              </span>
            ) : (
              <span className={`truncate ${darkSurface ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`}>
                {metrics?.isNative ? getThermalStatusText(thermalStatus) : '센서'}
              </span>
            )}
            <span className="text-[10px] opacity-65 flex items-center shrink-0">
              {sensorsOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </span>
          </span>
        </button>

        {/* Right: 1-Tap Memory Cleanup Button (strictly pinned on the same row) */}
        <button
          type="button"
          disabled={cleaning}
          onClick={() => void handleClean()}
          className={`kora-press h-7 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
            darkSurface
              ? 'border-emerald-400/35 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200'
              : 'border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/22 text-emerald-700 dark:text-emerald-300'
          }`}
          title="실행 중인 로컬 모델 언로드 + 캐시·GC 메모리 정리"
        >
          {cleaning ? (
            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
          ) : (
            <Trash2 className="w-3 h-3 shrink-0" />
          )}
          <span>{cleaning ? '정리 중' : '메모리 정리'}</span>
        </button>
      </div>

      {/* Slim Cleanup Feedback Row (separate from single-row bar so alignment never breaks) */}
      {showCleanBadge && lastClean && (
        <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/14 border border-emerald-500/28 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 tabular-nums">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-3 h-3 shrink-0" />
            <span className="truncate">
              정리 완료
              {lastClean.freedMB > 0 ? ` · ${formatFreedMemory(lastClean.freedMB)} 확보` : ''}
              {lastClean.usedRootKill && lastClean.sweptAppsCount > 0
                ? ` · 타 앱 ${lastClean.sweptAppsCount}개 종료`
                : lastClean.sweptAppsCount > 0
                  ? ` · 타 앱 ${lastClean.sweptAppsCount}개 정리`
                  : ''}
              {lastClean.stoppedEngines.length > 0
                ? ` · 해제: ${lastClean.stoppedEngines.join(', ')}`
                : ''}
            </span>
          </div>
          {lastClean.osRestrictedOtherApps && (
            <button
              type="button"
              onClick={() => void openSystemCleaner()}
              className="kora-press px-2 py-0.5 rounded-md bg-emerald-600/18 hover:bg-emerald-600/28 border border-emerald-500/35 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              <span>기기 정리</span>
            </button>
          )}
        </div>
      )}

      {/* Inline Expandable Sensor & RAM Breakdown Drawer */}
      {sensorsOpen && (
        <div className={`${tileCls} rounded-xl p-2.5 space-y-2 text-[11px]`}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono tabular-nums">
            <span className={darkSurface ? 'text-slate-200' : 'text-slate-700 dark:text-slate-200'}>
              {totalRamGB > 0
                ? `사용 ${formatRamGb(usedRamGB)} / ${formatRamGb(totalRamGB)} GB · 사용 가능 ${formatRamGb(freeRamGB)} GB`
                : '브라우저 미리보기 모드 (실제 RAM/센서는 Android 기기에서 표시)'}
            </span>
            {typeof metrics?.appRamMB === 'number' && metrics.appRamMB > 0 && (
              <span className="text-[10px] text-[#1A7FE8] dark:text-[#7AC4FF] font-semibold">
                Kora 앱: {formatFreedMemory(metrics.appRamMB)}
              </span>
            )}
          </div>

          {totalRamGB > 0 &&
            (typeof metrics?.kernelAvailGB === 'number' || typeof metrics?.reclaimableCacheGB === 'number') && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span>
                  {typeof metrics.kernelAvailGB === 'number' && metrics.kernelAvailGB > 0
                    ? `커널 즉시 가용 ${formatRamGb(metrics.kernelAvailGB)} GB`
                    : ''}
                  {typeof metrics.reclaimableCacheGB === 'number' && metrics.reclaimableCacheGB > 0
                    ? ` · 회수 가능 캐시 ${formatRamGb(metrics.reclaimableCacheGB)} GB`
                    : ''}
                </span>
                {metrics.isNative && isAndroid14Plus && (
                  <button
                    type="button"
                    onClick={() => void openSystemCleaner()}
                    className="kora-press px-2 py-0.5 rounded-md border border-slate-400/35 hover:border-[#3B9EFF]/60 text-[10px] font-sans font-semibold text-[#1A7FE8] dark:text-[#7AC4FF] flex items-center gap-1 whitespace-nowrap"
                  >
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    <span>기기 메모리 관리</span>
                  </button>
                )}
              </div>
            )}

          {activeEngines.length > 0 && (
            <p className="text-[10px] font-mono text-[#1A7FE8] dark:text-[#7AC4FF]">
              활성 로컬 엔진: {activeEngines.join(' · ')}
            </p>
          )}

          {sensors.length > 0 ? (
            <div className="space-y-1.5">
              {chipSensors.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold text-sky-600 dark:text-sky-300">
                    칩 / SoC / CPU / GPU 센서
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {chipSensors.slice(0, 12).map((s) => (
                      <span
                        key={`c-${s.name}`}
                        className={`px-2 py-0.5 rounded-md font-mono tabular-nums text-[10px] ${
                          darkSurface
                            ? 'bg-white/10 text-slate-100'
                            : 'bg-slate-900/6 dark:bg-white/8 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {s.name}:{' '}
                        <strong className={getTempToneClass(s.tempC, thermalStatus, true)}>
                          {s.tempC.toFixed(1)}°C
                        </strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {otherSensors.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    기타 · 보드 · 배터리 센서
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {otherSensors.slice(0, 10).map((s) => (
                      <span
                        key={`o-${s.name}`}
                        className={`px-2 py-0.5 rounded-md font-mono tabular-nums text-[10px] ${
                          darkSurface
                            ? 'bg-white/8 text-slate-200'
                            : 'bg-slate-900/5 dark:bg-white/6 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {s.category === 'battery' ? '배터리' : s.name}: {s.tempC.toFixed(1)}°C
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              {metrics?.isNative
                ? `기기 발열 상태: ${getThermalStatusText(thermalStatus)} (새 APK 설치 시 칩 온도 센서 세부 수치가 표시됩니다)`
                : 'Android 기기에서 CPU/GPU/SoC 온도 센서 목록이 표시됩니다.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
