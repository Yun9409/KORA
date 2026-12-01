import type { LocaleEmulatorConfig, LocaleProfile } from '../types/studio';
import { isNativeAndroidApp, KoraOnDevice } from './nativeBridge';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb';

export const BUILTIN_LOCALE_PROFILES: LocaleProfile[] = [
  {
    id: 'jp-cp932',
    name: '일본어 (Windows CP932 · JST)',
    description: '일본 서브컬쳐 MV/MZ 게임 기본 권장 프로필 (ja-JP · Shift-JIS · Asia/Tokyo)',
    locale: 'ja-JP',
    timezone: 'Asia/Tokyo',
    tzOffsetMinutes: -540,
    charset: 'MS932',
    fontFallback: 'jp',
    spoofNavigator: true,
    spoofTimezone: true,
    transcodeFiles: true,
    builtin: true,
  },
  {
    id: 'cn-gbk',
    name: '중국어 간체 (GBK · CST)',
    description: '중국 간체 MV/MZ 게임용 (zh-CN · GBK · Asia/Shanghai)',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    tzOffsetMinutes: -480,
    charset: 'GBK',
    fontFallback: 'sc',
    spoofNavigator: true,
    spoofTimezone: true,
    transcodeFiles: true,
    builtin: true,
  },
  {
    id: 'tw-big5',
    name: '중국어 번체 (Big5 · Taipei)',
    description: '대만/홍콩 번체 MV/MZ 게임용 (zh-TW · Big5 · Asia/Taipei)',
    locale: 'zh-TW',
    timezone: 'Asia/Taipei',
    tzOffsetMinutes: -480,
    charset: 'Big5',
    fontFallback: 'tc',
    spoofNavigator: true,
    spoofTimezone: true,
    transcodeFiles: true,
    builtin: true,
  },
  {
    id: 'en-us',
    name: '영어 (en-US · UTF-8)',
    description: '영문판 게임 로케일 고정 (en-US · UTF-8 · America/New_York)',
    locale: 'en-US',
    timezone: 'America/New_York',
    tzOffsetMinutes: 300,
    charset: 'UTF-8',
    fontFallback: 'en',
    spoofNavigator: true,
    spoofTimezone: false,
    transcodeFiles: false,
    builtin: true,
  },
  {
    id: 'kr-cp949',
    name: '한국어 (CP949/EUC-KR · KST)',
    description: '한국어 윈도우 인코딩 구형 게임 호환 (ko-KR · EUC-KR · Asia/Seoul)',
    locale: 'ko-KR',
    timezone: 'Asia/Seoul',
    tzOffsetMinutes: -540,
    charset: 'EUC-KR',
    fontFallback: 'kr',
    spoofNavigator: true,
    spoofTimezone: false,
    transcodeFiles: true,
    builtin: true,
  },
];

export const DEFAULT_LOCALE_EMULATOR_CONFIG: LocaleEmulatorConfig = {
  enabled: true,
  defaultProfileId: 'jp-cp932',
  gameOverrides: {},
  profiles: BUILTIN_LOCALE_PROFILES,
};

function mergeLocaleConfig(
  raw: Partial<LocaleEmulatorConfig> | null
): LocaleEmulatorConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_LOCALE_EMULATOR_CONFIG,
      profiles: BUILTIN_LOCALE_PROFILES.map((p) => ({ ...p })),
    };
  }
  const savedProfiles = Array.isArray(raw.profiles) ? raw.profiles : [];
  const mergedProfiles: LocaleProfile[] = [];
  const seen = new Set<string>();
  for (const b of BUILTIN_LOCALE_PROFILES) {
    const existing = savedProfiles.find((p) => p?.id === b.id);
    mergedProfiles.push(existing ? { ...b, ...existing, builtin: true } : { ...b });
    seen.add(b.id);
  }
  for (const custom of savedProfiles) {
    if (!custom?.id || seen.has(custom.id)) continue;
    seen.add(custom.id);
    mergedProfiles.push({ ...custom, builtin: false });
  }
  return {
    enabled: raw.enabled !== false,
    defaultProfileId:
      typeof raw.defaultProfileId === 'string' && raw.defaultProfileId
        ? raw.defaultProfileId
        : 'jp-cp932',
    gameOverrides:
      raw.gameOverrides && typeof raw.gameOverrides === 'object'
        ? { ...raw.gameOverrides }
        : {},
    profiles: mergedProfiles,
  };
}

export async function loadLocaleEmulatorConfig(): Promise<LocaleEmulatorConfig> {
  const saved = await idbGetValue<Partial<LocaleEmulatorConfig>>(
    PERSIST_KEYS.LOCALE_EMULATOR
  );
  const merged = mergeLocaleConfig(saved);
  void syncLocaleConfigToNative(merged);
  return merged;
}

export function saveLocaleEmulatorConfig(config: LocaleEmulatorConfig): void {
  schedulePersistedWrite(PERSIST_KEYS.LOCALE_EMULATOR, config, 60);
  void syncLocaleConfigToNative(config);
}

export function resolveEffectiveLocaleProfile(
  config: LocaleEmulatorConfig,
  gameId?: string
): LocaleProfile | null {
  if (!config.enabled) return null;
  const overrideId = gameId ? config.gameOverrides[gameId] : undefined;
  if (overrideId === 'off') return null;
  const targetId = overrideId || config.defaultProfileId;
  if (!targetId || targetId === 'off') return null;
  return config.profiles.find((p) => p.id === targetId) || null;
}

export async function syncLocaleConfigToNative(
  config: LocaleEmulatorConfig
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await KoraOnDevice.saveLocaleConfig({
      configJson: JSON.stringify(config),
    });
  } catch {
    // Ignore on web or older native builds
  }
}
