import { useCallback, useEffect, useState } from 'react';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type CleanupMemoryResult,
  type DeviceHardwareMetrics,
  type OnDeviceEngineStatus,
  type ThermalSensorReading,
} from './nativeBridge';
import {
  cancelLocalLlmIdleUnload,
  unloadAllLocalLlm,
} from './onDeviceLifecycle';

export interface HardwareMonitorSnapshot extends DeviceHardwareMetrics {
  isNative: boolean;
  updatedAt: number;
  hasChipSensor: boolean;
  sensorApiAvailable: boolean;
}

export interface MemoryCleanupSummary {
  freedMB: number;
  stoppedEngines: string[];
  sweptAppsCount: number;
  osRestrictedOtherApps: boolean;
  usedRootKill: boolean;
  at: number;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let currentSnapshot: HardwareMonitorSnapshot | null = null;
let cleaningInProgress = false;
let lastCleanupSummary: MemoryCleanupSummary | null = null;
let pollTimer: number | null = null;
let pollInFlight = false;
let hardwareMethodUnsupported = false;

function notifyAll() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber render error
    }
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeMetricsFromRaw(
  raw: Partial<DeviceHardwareMetrics & OnDeviceEngineStatus>,
  isNative: boolean
): HardwareMonitorSnapshot {
  const totalRamGB = Math.max(0, Number(raw.totalRamGB || 0));
  const freeRamGB = Math.max(0, Math.min(totalRamGB || 999, Number(raw.freeRamGB || 0)));
  const rawUsed =
    typeof raw.usedRamGB === 'number' && Number.isFinite(raw.usedRamGB)
      ? raw.usedRamGB
      : Math.max(0, totalRamGB - freeRamGB);
  const usedRamGB = round2(Math.max(0, totalRamGB > 0 ? Math.min(totalRamGB, rawUsed) : rawUsed));
  const ramUsagePercent =
    typeof raw.ramUsagePercent === 'number' && Number.isFinite(raw.ramUsagePercent)
      ? Math.max(0, Math.min(100, Math.round(raw.ramUsagePercent)))
      : totalRamGB > 0
        ? Math.max(0, Math.min(100, Math.round((usedRamGB / totalRamGB) * 100)))
        : 0;

  const thermalStatus = typeof raw.thermalStatus === 'number' ? raw.thermalStatus : 0;
  const batteryTempC =
    typeof raw.batteryTempC === 'number' && Number.isFinite(raw.batteryTempC)
      ? raw.batteryTempC
      : -1;
  const maxPlausibleTemp =
    thermalStatus <= 1
      ? Math.min(82, batteryTempC > 0 ? batteryTempC + 36 : 82)
      : thermalStatus === 2
        ? 88
        : 95;
  const isBogusZone = (name: string) =>
    /bcl|step|trip|limit|alarm|crit|virtual|test|lmh|ibat|vbat|vph|socd|sdr/i.test(name);

  const thermalSensors: ThermalSensorReading[] = Array.isArray(raw.thermalSensors)
    ? raw.thermalSensors.filter(
        (s): s is ThermalSensorReading =>
          Boolean(
            s &&
              typeof s.tempC === 'number' &&
              Number.isFinite(s.tempC) &&
              s.tempC >= 10 &&
              (s.category === 'battery'
                ? s.tempC <= 75
                : s.tempC <= maxPlausibleTemp && !isBogusZone(s.name || ''))
          )
      )
    : [];

  const validChipSensors = thermalSensors.filter((s) => s.category === 'chip');
  const chosenChipSensor =
    validChipSensors.length >= 3 ? validChipSensors[1] : validChipSensors[0];
  const rawChipC =
    typeof raw.chipTempC === 'number' &&
    Number.isFinite(raw.chipTempC) &&
    raw.chipTempC >= 10 &&
    raw.chipTempC <= maxPlausibleTemp
      ? raw.chipTempC
      : -1;
  const chipTempC = chosenChipSensor ? chosenChipSensor.tempC : rawChipC;
  const bestNonBatt = thermalSensors.find((s) => s.category !== 'battery');
  const rawPrimaryC =
    typeof raw.primaryTempC === 'number' &&
    Number.isFinite(raw.primaryTempC) &&
    raw.primaryTempC >= 10 &&
    (raw.primaryTempSource === 'battery'
      ? raw.primaryTempC <= 75
      : raw.primaryTempC <= maxPlausibleTemp)
      ? raw.primaryTempC
      : -1;
  const primaryTempC =
    chosenChipSensor?.tempC ??
    (chipTempC > 0
      ? chipTempC
      : bestNonBatt?.tempC ?? (rawPrimaryC > 0 ? rawPrimaryC : batteryTempC > 0 ? batteryTempC : -1));
  const primaryTempSource: DeviceHardwareMetrics['primaryTempSource'] = chosenChipSensor
    ? 'chip'
    : chipTempC > 0
      ? 'chip'
      : bestNonBatt
        ? bestNonBatt.category
        : rawPrimaryC > 0 && raw.primaryTempSource
          ? raw.primaryTempSource
          : batteryTempC > 0
            ? 'battery'
            : 'none';
  const primaryTempLabel =
    chosenChipSensor?.label ||
    (chipTempC > 0 ? raw.chipTempLabel || '칩/SoC' : bestNonBatt?.label || (primaryTempSource === 'battery' ? '배터리' : raw.primaryTempLabel || ''));

  return {
    isNative,
    updatedAt: Date.now(),
    totalRamGB: round2(totalRamGB),
    usedRamGB,
    freeRamGB: round2(freeRamGB),
    kernelAvailGB:
      typeof raw.kernelAvailGB === 'number' && Number.isFinite(raw.kernelAvailGB)
        ? round2(Math.max(0, raw.kernelAvailGB))
        : undefined,
    amAvailGB:
      typeof raw.amAvailGB === 'number' && Number.isFinite(raw.amAvailGB)
        ? round2(Math.max(0, raw.amAvailGB))
        : undefined,
    reclaimableCacheGB:
      typeof raw.reclaimableCacheGB === 'number' && Number.isFinite(raw.reclaimableCacheGB)
        ? round2(Math.max(0, raw.reclaimableCacheGB))
        : undefined,
    ramUsagePercent,
    appRamMB: typeof raw.appRamMB === 'number' ? Math.max(0, Math.round(raw.appRamMB)) : undefined,
    lowMemory: Boolean(raw.lowMemory),
    androidSdkInt: typeof raw.androidSdkInt === 'number' ? raw.androidSdkInt : undefined,
    cpuCores: Number(raw.cpuCores || navigator.hardwareConcurrency || 0),
    primaryTempC,
    primaryTempLabel,
    primaryTempSource,
    chipTempC,
    chipTempLabel: chosenChipSensor?.label || raw.chipTempLabel || '',
    batteryTempC,
    thermalStatus,
    thermalHeadroom: typeof raw.thermalHeadroom === 'number' ? raw.thermalHeadroom : -1,
    thermalSensors,
    hasChipSensor: chipTempC > 0 || validChipSensors.length > 0,
    sensorApiAvailable:
      primaryTempC > 0 || thermalSensors.length > 0 || typeof raw.thermalStatus === 'number',
    llamaRunning: Boolean(raw.llamaRunning),
    llamaLoadedModel: raw.llamaLoadedModel || '',
    liteRtLoaded: Boolean(raw.liteRtLoaded),
    liteRtLoadedModel: raw.liteRtLoadedModel || '',
    sdRunning: Boolean(raw.sdRunning),
    sdLoadedModel: raw.sdLoadedModel || '',
  };
}

function buildWebPreviewSnapshot(): HardwareMonitorSnapshot {
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number; totalJSHeapSize: number };
  };
  const nav = navigator as Navigator & { deviceMemory?: number };
  const totalRamGB = typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : 0;
  const appRamMB = perf.memory
    ? Math.max(1, Math.round(perf.memory.usedJSHeapSize / (1024 * 1024)))
    : undefined;
  const usedRamGB = perf.memory ? round2(perf.memory.usedJSHeapSize / (1024 * 1024 * 1024)) : 0;
  const freeRamGB = totalRamGB > 0 ? round2(Math.max(0, totalRamGB - usedRamGB)) : 0;
  const ramUsagePercent =
    totalRamGB > 0 ? Math.min(100, Math.max(0, Math.round((usedRamGB / totalRamGB) * 100))) : 0;

  return {
    isNative: false,
    updatedAt: Date.now(),
    totalRamGB,
    usedRamGB,
    freeRamGB,
    ramUsagePercent,
    appRamMB,
    lowMemory: false,
    cpuCores: navigator.hardwareConcurrency || 0,
    primaryTempC: -1,
    primaryTempLabel: '',
    primaryTempSource: 'none',
    chipTempC: -1,
    chipTempLabel: '',
    batteryTempC: -1,
    thermalStatus: 0,
    thermalHeadroom: -1,
    thermalSensors: [],
    hasChipSensor: false,
    sensorApiAvailable: false,
    llamaRunning: false,
    llamaLoadedModel: '',
    liteRtLoaded: false,
    liteRtLoadedModel: '',
    sdRunning: false,
    sdLoadedModel: '',
  };
}

export async function refreshHardwareMetricsNow(): Promise<HardwareMonitorSnapshot> {
  if (pollInFlight && currentSnapshot) return currentSnapshot;
  pollInFlight = true;
  try {
    if (!isNativeAndroidApp()) {
      currentSnapshot = buildWebPreviewSnapshot();
      notifyAll();
      return currentSnapshot;
    }

    if (!hardwareMethodUnsupported) {
      try {
        const res = await KoraOnDevice.getHardwareMetrics();
        currentSnapshot = normalizeMetricsFromRaw(res, true);
        notifyAll();
        return currentSnapshot;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (/not implemented|unimplemented/i.test(msg)) {
          hardwareMethodUnsupported = true;
        }
      }
    }

    // Backward-compatible fallback for APKs updated via Web OTA before native APK reinstall
    const status = await KoraOnDevice.getEngineStatus();
    currentSnapshot = normalizeMetricsFromRaw(status, true);
    notifyAll();
    return currentSnapshot;
  } catch {
    if (!currentSnapshot) {
      currentSnapshot = buildWebPreviewSnapshot();
      notifyAll();
    }
    return currentSnapshot;
  } finally {
    pollInFlight = false;
  }
}

export async function cleanDeviceMemoryNow(): Promise<MemoryCleanupSummary> {
  if (cleaningInProgress) {
    return (
      lastCleanupSummary || {
        freedMB: 0,
        stoppedEngines: [],
        sweptAppsCount: 0,
        osRestrictedOtherApps: false,
        usedRootKill: false,
        at: Date.now(),
      }
    );
  }
  cleaningInProgress = true;
  notifyAll();
  cancelLocalLlmIdleUnload();

  // Notify React views (App.tsx, dormant RisuAI iframe, inactive character assets) to release RAM before GC
  try {
    window.dispatchEvent(new CustomEvent('kora:memory-cleanup'));
  } catch {
    // Ignore event dispatch failure
  }

  try {
    if (!isNativeAndroidApp()) {
      const snap = buildWebPreviewSnapshot();
      currentSnapshot = snap;
      const summary: MemoryCleanupSummary = {
        freedMB: 0,
        stoppedEngines: [],
        sweptAppsCount: 0,
        osRestrictedOtherApps: false,
        usedRootKill: false,
        at: Date.now(),
      };
      lastCleanupSummary = summary;
      return summary;
    }

    try {
      const res: CleanupMemoryResult = await KoraOnDevice.cleanupDeviceMemory();
      currentSnapshot = normalizeMetricsFromRaw(res, true);
      const summary: MemoryCleanupSummary = {
        freedMB: Math.max(0, Math.round(res.freedMB || 0)),
        stoppedEngines: Array.isArray(res.stoppedEngines) ? res.stoppedEngines : [],
        sweptAppsCount: Math.max(0, Math.round(res.sweptAppsCount || 0)),
        osRestrictedOtherApps: Boolean(res.osRestrictedOtherApps),
        usedRootKill: Boolean(res.usedRootKill),
        at: Date.now(),
      };
      lastCleanupSummary = summary;
      return summary;
    } catch {
      // Fallback path for older APK before native reinstall: stop local servers + clear app cache
      const before = await KoraOnDevice.getEngineStatus().catch(() => null);
      const stoppedEngines: string[] = [];
      if (before?.llamaRunning) stoppedEngines.push(before.llamaLoadedModel || 'llama.cpp');
      if (before?.liteRtLoaded) stoppedEngines.push(before.liteRtLoadedModel || 'LiteRT-LM');
      if (before?.sdRunning) stoppedEngines.push(before.sdLoadedModel || 'SD.cpp');

      await Promise.all([
        unloadAllLocalLlm(),
        KoraOnDevice.stopSdServer().catch(() => null),
        KoraOnDevice.clearAppCache().catch(() => null),
      ]);
      await new Promise((r) => window.setTimeout(r, 250));
      const after = await KoraOnDevice.getEngineStatus().catch(() => null);
      if (after) {
        currentSnapshot = normalizeMetricsFromRaw(after, true);
      }
      const beforeFree = before?.freeRamGB || 0;
      const afterFree = after?.freeRamGB || 0;
      const freedMB = Math.max(0, Math.round((afterFree - beforeFree) * 1024));
      const summary: MemoryCleanupSummary = {
        freedMB,
        stoppedEngines,
        sweptAppsCount: 0,
        osRestrictedOtherApps: false,
        usedRootKill: false,
        at: Date.now(),
      };
      lastCleanupSummary = summary;
      return summary;
    }
  } finally {
    cleaningInProgress = false;
    notifyAll();
  }
}

export async function openSystemMemoryCleanerNow(): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await KoraOnDevice.openSystemMemoryCleaner();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

function ensurePollingStarted() {
  if (pollTimer !== null) return;
  void refreshHardwareMetricsNow();
  pollTimer = window.setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (listeners.size === 0) return;
    void refreshHardwareMetricsNow();
  }, 3000);
}

function maybeStopPolling() {
  if (listeners.size > 0) return;
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function formatRamGb(gb: number): string {
  if (!Number.isFinite(gb) || gb <= 0) return '0.0';
  return gb >= 10 ? gb.toFixed(1) : gb.toFixed(2);
}

export function formatFreedMemory(freedMB: number): string {
  if (freedMB >= 1024) {
    return `${(freedMB / 1024).toFixed(2)} GB`;
  }
  return `${Math.max(0, Math.round(freedMB))} MB`;
}

export function getThermalStatusText(status: number): string {
  switch (status) {
    case 0:
      return '정상';
    case 1:
      return '약간 따뜻함';
    case 2:
      return '발열 주의';
    case 3:
      return '발열 높음';
    case 4:
      return '과열 경고';
    case 5:
    case 6:
      return '위험 과열';
    default:
      return '정상';
  }
}

export function useHardwareMetrics() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    ensurePollingStarted();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshHardwareMetricsNow();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      listeners.delete(listener);
      document.removeEventListener('visibilitychange', onVis);
      maybeStopPolling();
    };
  }, []);

  const refresh = useCallback(() => refreshHardwareMetricsNow(), []);
  const cleanMemory = useCallback(() => cleanDeviceMemoryNow(), []);
  const openSystemCleaner = useCallback(() => openSystemMemoryCleanerNow(), []);

  return {
    metrics: currentSnapshot,
    cleaning: cleaningInProgress,
    lastClean: lastCleanupSummary,
    refresh,
    cleanMemory,
    openSystemCleaner,
  };
}
