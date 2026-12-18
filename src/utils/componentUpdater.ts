import {
  isNativeAndroidApp,
  KoraOnDevice,
  type InstalledAppVersionInfo,
} from './nativeBridge';
import {
  loadActiveKoreanTagDictionaryAsync,
  resetKoreanTagDictionary,
  saveCustomKoreanTagCsv,
} from '../data/koreanTagCsv';
import { cleanSemver, compareSemver } from '../sdk/ronaExtensionStore';
import type { RonaOtaModuleCatalogEntry } from '../sdk/ronaSdkTypes';

export const DEFAULT_TAGS_KR_REPO = 'Yun9409/rona-data-tags-kr';
const TAGS_KR_META_STORAGE_KEY = 'rona_data_tags_kr_installed_v1';

export interface RonaTagDataPackageMeta {
  id: 'rona-data-tags-kr';
  name: string;
  installed: boolean;
  version: string;
  count: number;
  fileName: string;
  updatedAt: string;
}

export interface RonaTagDataRemoteRelease {
  version: string;
  downloadUrl: string;
  fileName: string;
  publishedAt?: string;
}

export function getInstalledTagDataPackage(): RonaTagDataPackageMeta | null {
  try {
    const raw = window.localStorage.getItem(TAGS_KR_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RonaTagDataPackageMeta>;
    if (!parsed || !parsed.installed) return null;
    return {
      id: 'rona-data-tags-kr',
      name: '한국어 태그 사전',
      installed: true,
      version: cleanSemver(parsed.version || '1.0.0'),
      count: typeof parsed.count === 'number' ? parsed.count : 0,
      fileName: parsed.fileName || 'danbooru-tags-kr.csv',
      updatedAt: parsed.updatedAt || '',
    };
  } catch {
    return null;
  }
}

export async function fetchLatestTagDataRelease(): Promise<RonaTagDataRemoteRelease> {
  const fallback: RonaTagDataRemoteRelease = {
    version: '1.0.0',
    downloadUrl:
      'https://github.com/Yun9409/rona-data-tags-kr/releases/download/v1.0.0/danbooru-tags-kr-2026-11-10.csv',
    fileName: 'danbooru-tags-kr-2026-11-10.csv',
  };
  const rel = await fetchJsonSafe<{
    tag_name?: string;
    published_at?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  }>(`https://api.github.com/repos/${DEFAULT_TAGS_KR_REPO}/releases/latest`, 10000);
  if (!rel?.tag_name) return fallback;
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const csvAsset =
    assets.find((a) => /^danbooru-tags-kr.*\.csv$/i.test(a.name || '')) ||
    assets.find((a) => /\.csv$/i.test(a.name || ''));
  const url = csvAsset?.browser_download_url || fallback.downloadUrl;
  if (!isAllowedOtaHttpsUrl(url)) return fallback;
  return {
    version: cleanSemver(rel.tag_name),
    downloadUrl: url,
    fileName: csvAsset?.name || fallback.fileName,
    publishedAt: rel.published_at,
  };
}

export async function installOrUpdateTagDataPackage(
  release?: RonaTagDataRemoteRelease
): Promise<RonaTagDataPackageMeta> {
  const target = release || (await fetchLatestTagDataRelease());
  if (!isAllowedOtaHttpsUrl(target.downloadUrl)) {
    throw new Error('허용되지 않은 태그 사전 주소입니다.');
  }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(target.downloadUrl, { signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`태그 사전 다운로드 실패 (${res.status})`);
    }
    const text = await res.text();
    if (!text || text.trim().length < 200) {
      throw new Error('태그 사전 파일이 비어 있습니다.');
    }
    const saved = saveCustomKoreanTagCsv(text, `danbooru_ko_v${target.version}.csv`);
    const meta: RonaTagDataPackageMeta = {
      id: 'rona-data-tags-kr',
      name: '한국어 태그 사전',
      installed: true,
      version: cleanSemver(target.version),
      count: saved.entries.length,
      fileName: target.fileName,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(TAGS_KR_META_STORAGE_KEY, JSON.stringify(meta));
    return meta;
  } finally {
    window.clearTimeout(timer);
  }
}

export function uninstallTagDataPackage(): void {
  resetKoreanTagDictionary();
  try {
    window.localStorage.removeItem(TAGS_KR_META_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasTagDataPackageUpdate(
  installed: RonaTagDataPackageMeta | null,
  remote: RonaTagDataRemoteRelease | null
): boolean {
  if (!installed || !remote) return false;
  return compareSemver(remote.version, installed.version) > 0;
}

export const DEFAULT_COMPONENT_MANIFEST_URL =
  'https://github.com/Yun9409/RONA-AI/releases/download/kora-latest/kora-components.json';
export const DEFAULT_RISU_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json';

const TRUSTED_OTA_HOSTS = new Set<string>([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function isAllowedOtaHttpsUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (TRUSTED_OTA_HOSTS.has(host) || host.endsWith('.githubusercontent.com')) {
      return true;
    }
    try {
      const defHost = new URL(DEFAULT_COMPONENT_MANIFEST_URL).hostname.toLowerCase();
      if (host === defHost) return true;
    } catch {
      // ignore
    }
    return false;
  } catch {
    return false;
  }
}

export interface RemoteComponentManifest {
  appVersion?: string;
  versionCode?: number;
  builtAt?: string;
  apkUrl?: string;
  webBundle?: {
    sha: string;
    shortSha: string;
    builtAt: string;
    bundleUrl: string;
  };
  rpgMakerBridge?: {
    version?: string;
  };
  risu?: {
    branch?: string;
    channel?: string;
    sha: string;
    shortSha: string;
    commitDate: string;
    commitMessage: string;
    manifestUrl?: string;
    bundleUrl?: string;
  };
  llamaCpp?: {
    sha: string;
    shortSha: string;
    commitDate?: string;
    commitMessage?: string;
  };
  liteRtLm?: {
    version: string;
  };
  koreanTagCsv?: {
    version?: string;
    url?: string;
  };
}

export type ComponentUpdateState =
  | 'up_to_date'
  | 'updated_ota'
  | 'ota_available'
  | 'apk_ready'
  | 'upstream_newer'
  | 'error'
  | 'unknown';

export interface ComponentStatusRow {
  id: string;
  name: string;
  category: 'ota' | 'native' | 'data' | 'module';
  currentVersion: string;
  latestVersion: string;
  diagnosticVersion?: string;
  state: ComponentUpdateState;
  detail: string;
  moduleId?: string;
  moduleInstalled?: boolean;
  moduleEnabled?: boolean;
  canOneTapModuleOta?: boolean;
  otaModuleEntry?: RonaOtaModuleCatalogEntry;
}

export interface ComponentUpdateSummary {
  checkedAt: string;
  rows: ComponentStatusRow[];
  hasWebOtaApplied: boolean;
  hasRisuOtaApplied: boolean;
  hasTagsUpdated: boolean;
  apkUpdateAvailable: boolean;
  apkUrl?: string;
  apkVersion?: string;
  installedInfo: InstalledAppVersionInfo | null;
  remoteManifest: RemoteComponentManifest | null;
  notice: string;
  needsReload: boolean;
  needsInstallPermission?: boolean;
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const raw = (await res.text()).replace(/^\uFEFF/, '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[')) {
      return null;
    }
    return JSON.parse(raw) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchUpstreamHead(
  repo: string,
  branch: string
): Promise<{ sha: string; shortSha: string; date: string; message: string } | null> {
  const data = await fetchJsonSafe<{
    sha?: string;
    commit?: { message?: string; committer?: { date?: string } };
  }>(`https://api.github.com/repos/${repo}/commits/${branch}`, 8000);
  if (!data?.sha) return null;
  return {
    sha: data.sha,
    shortSha: data.sha.slice(0, 7),
    date: data.commit?.committer?.date || '',
    message: (data.commit?.message || '').split('\n')[0],
  };
}

async function inspectInstalledRpgBridgeVersion(): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`/kora-rpgmaker-bridge.js?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return '';
    const text = await res.text();
    const match = text.match(/BRIDGE_BUILD_TAG\s*=\s*['"]([^'"]+)['"]/);
    return match?.[1] || '';
  } catch {
    return '';
  } finally {
    window.clearTimeout(timer);
  }
}

export async function inspectInstalledComponents(): Promise<{
  localManifest: RemoteComponentManifest | null;
  installedInfo: InstalledAppVersionInfo | null;
  risuMeta: { sha?: string; shortSha?: string; commitDate?: string; builtAt?: string } | null;
  rpgBridgeVersion: string;
  tagCount: number;
  hasCustomTags: boolean;
  tagFileName: string;
}> {
  const isNative = isNativeAndroidApp();
  const [localManifest, risuMeta, installedInfo, tagDict, rpgBridgeVersion] =
    await Promise.all([
      fetchJsonSafe<RemoteComponentManifest>(`/kora-components.json?t=${Date.now()}`, 5000),
      fetchJsonSafe<{ sha?: string; shortSha?: string; commitDate?: string; builtAt?: string }>(
        `/risu/kora-risu-meta.json?t=${Date.now()}`,
        4000
      ),
      isNative ? KoraOnDevice.getInstalledAppVersion().catch(() => null) : Promise.resolve(null),
      loadActiveKoreanTagDictionaryAsync(),
      inspectInstalledRpgBridgeVersion(),
    ]);

  return {
    localManifest,
    installedInfo,
    risuMeta,
    rpgBridgeVersion:
      rpgBridgeVersion || localManifest?.rpgMakerBridge?.version || '내장',
    tagCount: tagDict.meta.count,
    hasCustomTags: Boolean(tagDict.meta.isCustom),
    tagFileName: tagDict.meta.fileName || '',
  };
}

/**
 * Single-button component auto-updater:
 * 1) Inspects installed versions & fetches latest release manifest + upstream GitHub versions.
 * 2) Auto-applies RisuAI same-origin OTA (Android) without touching RisuAI DB.
 * 3) Auto-applies Kora Studio Web UI & RPG Maker Bridge OTA (Android) without touching App Data.
 * 4) Auto-updates Korean Danbooru tag CSV if a newer version is published in the manifest.
 * 5) Checks if a newer native APK (llama.cpp / LiteRT-LM) exists
 *    so the user can optionally install it when native engines change.
 */
export async function runOneClickComponentUpdate(options: {
  manifestUrl?: string;
  risuManifestUrl?: string;
  autoApplyOta?: boolean;
  autoInstallApk?: boolean;
  onStep?: (msg: string) => void;
}): Promise<ComponentUpdateSummary> {
  const isNative = isNativeAndroidApp();
  const rawManifestUrl = (
    options.manifestUrl || DEFAULT_COMPONENT_MANIFEST_URL
  ).trim();
  const manifestUrl = isAllowedOtaHttpsUrl(rawManifestUrl)
    ? rawManifestUrl
    : DEFAULT_COMPONENT_MANIFEST_URL;
  const autoInstallApk = options.autoInstallApk ?? false;
  const report = options.onStep || (() => undefined);

  report('현재 앱 버전 확인 중...');
  const installed = await inspectInstalledComponents();

  report('최신 APK 버전 확인 중...');
  const remoteManifest = manifestUrl
    ? await fetchJsonSafe<RemoteComponentManifest>(
        `${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`,
        12000
      )
    : null;

  let needsInstallPermission = false;
  const installedVersionCode =
    installed.installedInfo?.versionCode || installed.localManifest?.versionCode || 0;
  const installedVersionName =
    installed.installedInfo?.versionName || installed.localManifest?.appVersion || '1.0';
  const remoteVersionCode = remoteManifest?.versionCode || 0;
  const remoteVersionName = remoteManifest?.appVersion || '';
  const rawApkUrl = remoteManifest?.apkUrl || '';
  const apkUrl = isAllowedOtaHttpsUrl(rawApkUrl) ? rawApkUrl : '';
  const apkUpdateAvailable =
    Boolean(apkUrl) &&
    remoteVersionCode > 0 &&
    (installedVersionCode === 0 || remoteVersionCode > installedVersionCode);

  if (isNative && autoInstallApk && apkUpdateAvailable && apkUrl) {
    report(`새 APK (v${remoteVersionName}) 설치 준비 중...`);
    try {
      const apkRes = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl,
        fileName: `RonaAI-${remoteVersionName || 'latest'}.apk`,
      });
      if (apkRes.needsInstallPermission) {
        needsInstallPermission = true;
      }
    } catch {
      // Leave apkUpdateAvailable true so user can retry
    }
  }

  const cleanInstalledSemver = `v${installedVersionName.replace(/^v/i, '')}`;
  const cleanRemoteSemver = remoteVersionName
    ? `v${remoteVersionName.replace(/^v/i, '')}`
    : cleanInstalledSemver;

  const rows: ComponentStatusRow[] = [
    {
      id: 'apk',
      name: 'Rona AI 앱 (APK)',
      category: 'native',
      currentVersion: cleanInstalledSemver,
      latestVersion: remoteManifest ? cleanRemoteSemver : '확인 불가',
      state: !remoteManifest
        ? 'unknown'
        : apkUpdateAvailable
          ? 'apk_ready'
          : 'up_to_date',
      detail: !remoteManifest
        ? '네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
        : apkUpdateAvailable
          ? '새 버전의 앱 설치 파일이 준비되어 있습니다.'
          : '현재 최신 앱 버전을 사용 중입니다.',
    },
  ];

  const notice = !remoteManifest
    ? '최신 APK 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
    : apkUpdateAvailable
      ? `새 버전(${cleanRemoteSemver})을 설치할 수 있습니다.`
      : `현재 최신 버전(${cleanInstalledSemver})입니다.`;

  return {
    checkedAt: new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    rows,
    hasWebOtaApplied: false,
    hasRisuOtaApplied: false,
    hasTagsUpdated: false,
    apkUpdateAvailable,
    apkUrl: apkUrl || undefined,
    apkVersion: remoteVersionName || undefined,
    installedInfo: installed.installedInfo,
    remoteManifest,
    notice,
    needsReload: false,
    needsInstallPermission,
  };
}
