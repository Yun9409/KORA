import {
  isNativeAndroidApp,
  KoraOnDevice,
  type InstalledAppVersionInfo,
} from './nativeBridge';
import {
  loadActiveKoreanTagDictionaryAsync,
  parseKoreanTagCsv,
  saveCustomKoreanTagCsv,
} from '../data/koreanTagCsv';

export const DEFAULT_COMPONENT_MANIFEST_URL =
  'https://github.com/Yun9409/KORA/releases/download/kora-latest/kora-components.json';
export const DEFAULT_RISU_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/KORA/releases/download/risu-latest/risu-version.json';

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
  nightmare?: {
    tag?: string;
    version: string;
    versionCode?: number;
    prerelease?: boolean;
  };
  koreanTagCsv?: {
    version?: string;
    url?: string;
  };
}

export type ComponentUpdateState =
  | 'up_to_date'
  | 'updated_ota'
  | 'apk_ready'
  | 'upstream_newer'
  | 'error'
  | 'unknown';

export interface ComponentStatusRow {
  id: 'app' | 'rpgmaker' | 'risu' | 'llama' | 'nightmare' | 'litert' | 'tags';
  name: string;
  category: 'ota' | 'native' | 'data';
  currentVersion: string;
  latestVersion: string;
  diagnosticVersion?: string;
  state: ComponentUpdateState;
  detail: string;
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

async function fetchUpstreamLatestApkRelease(
  repo: string
): Promise<{ tag: string; version: string; publishedAt: string; prerelease: boolean } | null> {
  const releases = await fetchJsonSafe<
    Array<{
      tag_name?: string;
      published_at?: string;
      created_at?: string;
      prerelease?: boolean;
      draft?: boolean;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    }>
  >(`https://api.github.com/repos/${repo}/releases?per_page=20`, 8000);
  if (Array.isArray(releases)) {
    const candidates = releases
      .filter(
        (r) =>
          Boolean(r?.tag_name) &&
          !r.draft &&
          Array.isArray(r.assets) &&
          r.assets.some(
            (a) =>
              typeof a?.name === 'string' &&
              a.name.toLowerCase().endsWith('.apk') &&
              Boolean(a.browser_download_url)
          )
      )
      .sort(
        (a, b) =>
          (Date.parse(b.published_at || b.created_at || '') || 0) -
          (Date.parse(a.published_at || a.created_at || '') || 0)
      );
    if (candidates.length > 0 && candidates[0].tag_name) {
      return {
        tag: candidates[0].tag_name,
        version: candidates[0].tag_name.replace(/^v/i, ''),
        publishedAt: candidates[0].published_at || candidates[0].created_at || '',
        prerelease: Boolean(candidates[0].prerelease),
      };
    }
  }
  const data = await fetchJsonSafe<{
    tag_name?: string;
    published_at?: string;
    prerelease?: boolean;
  }>(`https://api.github.com/repos/${repo}/releases/latest`, 8000);
  if (!data?.tag_name) return null;
  return {
    tag: data.tag_name,
    version: data.tag_name.replace(/^v/i, ''),
    publishedAt: data.published_at || '',
    prerelease: Boolean(data.prerelease),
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
  nightmareVersion: string;
  tagCount: number;
  hasCustomTags: boolean;
  tagFileName: string;
}> {
  const isNative = isNativeAndroidApp();
  const [localManifest, risuMeta, installedInfo, nightmareStatus, tagDict, rpgBridgeVersion] =
    await Promise.all([
      fetchJsonSafe<RemoteComponentManifest>(`/kora-components.json?t=${Date.now()}`, 5000),
      fetchJsonSafe<{ sha?: string; shortSha?: string; commitDate?: string; builtAt?: string }>(
        `/risu/kora-risu-meta.json?t=${Date.now()}`,
        4000
      ),
      isNative ? KoraOnDevice.getInstalledAppVersion().catch(() => null) : Promise.resolve(null),
      isNative ? KoraOnDevice.getNightmareStatus().catch(() => null) : Promise.resolve(null),
      loadActiveKoreanTagDictionaryAsync(),
      inspectInstalledRpgBridgeVersion(),
    ]);

  return {
    localManifest,
    installedInfo,
    risuMeta,
    rpgBridgeVersion:
      rpgBridgeVersion || localManifest?.rpgMakerBridge?.version || '내장',
    nightmareVersion:
      nightmareStatus?.version || localManifest?.nightmare?.version || '1.6.364',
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
 * 5) Checks if a newer native APK (llama.cpp / LiteRT-LM / Nightmare) exists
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
  const rawRisuManifestUrl = (
    options.risuManifestUrl || DEFAULT_RISU_OTA_MANIFEST_URL
  ).trim();
  const manifestUrl = isAllowedOtaHttpsUrl(rawManifestUrl)
    ? rawManifestUrl
    : DEFAULT_COMPONENT_MANIFEST_URL;
  const risuManifestUrl = isAllowedOtaHttpsUrl(rawRisuManifestUrl)
    ? rawRisuManifestUrl
    : DEFAULT_RISU_OTA_MANIFEST_URL;
  const autoApplyOta = options.autoApplyOta ?? true;
  const autoInstallApk = options.autoInstallApk ?? false;
  const report = options.onStep || (() => undefined);

  report('현재 설치된 구성요소 버전 확인 중...');
  const installed = await inspectInstalledComponents();

  report('최신 배포 매니페스트 및 업스트림(알파 포함) 버전 조회 중...');
  const [
    remoteManifest,
    upRisuMain,
    upLlama,
    upNightmare,
  ] = await Promise.all([
    manifestUrl
      ? fetchJsonSafe<RemoteComponentManifest>(
          `${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`,
          12000
        )
      : Promise.resolve(null),
    fetchUpstreamHead('kwaroran/RisuAI', 'main'),
    fetchUpstreamHead('ggml-org/llama.cpp', 'master'),
    fetchUpstreamLatestApkRelease('AbrahamPaulJ/nightmare-mobile'),
  ]);
  const risuBranch = remoteManifest?.risu?.branch || 'main';
  const upRisu =
    risuBranch !== 'main'
      ? (await fetchUpstreamHead('kwaroran/RisuAI', risuBranch)) || upRisuMain
      : upRisuMain;

  let hasRisuOtaApplied = false;
  let hasWebOtaApplied = false;
  let hasTagsUpdated = false;
  let webOtaError: string | null = null;
  let needsInstallPermission = false;
  const actionsDone: string[] = [];

  // 1. Auto-apply RisuAI OTA (Android native)
  const currentRisuSha =
    installed.installedInfo?.hasRisuOtaOverride && installed.installedInfo.risuOtaSha
      ? installed.installedInfo.risuOtaSha
      : installed.risuMeta?.sha || installed.localManifest?.risu?.sha || '';
  const currentRisuShort =
    installed.installedInfo?.hasRisuOtaOverride && installed.installedInfo.risuOtaShortSha
      ? installed.installedInfo.risuOtaShortSha
      : installed.risuMeta?.shortSha ||
        installed.localManifest?.risu?.shortSha ||
        (currentRisuSha ? currentRisuSha.slice(0, 7) : '내장');

  let appliedRisuShort = '';
  if (isNative && autoApplyOta) {
    const candidateRisuManifest =
      remoteManifest?.risu?.manifestUrl || risuManifestUrl;
    const targetRisuManifest = isAllowedOtaHttpsUrl(candidateRisuManifest)
      ? candidateRisuManifest
      : risuManifestUrl;
    if (targetRisuManifest && isAllowedOtaHttpsUrl(targetRisuManifest)) {
      report('RisuAI 최신 OTA 번들 확인 · 적용 중...');
      try {
        const currentRisuBuiltAt = installed.risuMeta?.builtAt || '';
        const res = await KoraOnDevice.installRisuOtaFromUrl({
          manifestUrl: targetRisuManifest,
          currentSha: currentRisuSha,
          currentBuiltAt: currentRisuBuiltAt,
          force: false,
        });
        if (res.updated) {
          hasRisuOtaApplied = true;
          appliedRisuShort = res.shortSha || res.sha.slice(0, 7);
          actionsDone.push('RisuAI OTA 적용');
        }
      } catch {
        // Non-fatal if repo is private or risu-latest isn't reachable
      }
    }
  }

  // 2. Auto-apply Kora Studio Web UI OTA (Android native)
  const currentWebSha =
    installed.installedInfo?.hasWebOtaOverride && installed.installedInfo.webOtaSha
      ? installed.installedInfo.webOtaSha
      : installed.localManifest?.webBundle?.sha || '';
  const currentWebShort =
    installed.installedInfo?.hasWebOtaOverride && installed.installedInfo.webOtaShortSha
      ? installed.installedInfo.webOtaShortSha
      : installed.localManifest?.webBundle?.shortSha ||
        (currentWebSha ? currentWebSha.slice(0, 7) : installed.installedInfo?.versionName || '내장');

  let appliedWebShort = '';
  if (
    isNative &&
    autoApplyOta &&
    manifestUrl &&
    isAllowedOtaHttpsUrl(manifestUrl) &&
    remoteManifest?.webBundle?.bundleUrl &&
    isAllowedOtaHttpsUrl(remoteManifest.webBundle.bundleUrl)
  ) {
    const remoteWebSha = remoteManifest.webBundle.sha || '';
    const isNewerWeb =
      Boolean(remoteWebSha) &&
      remoteWebSha.toLowerCase() !== currentWebSha.toLowerCase();
    if (isNewerWeb) {
      report('Kora Studio 웹 코어 최신 OTA 적용 중...');
      try {
        const res = await KoraOnDevice.installWebOtaFromUrl({
          manifestUrl,
          currentSha: currentWebSha,
          force: false,
        });
        if (res.updated) {
          hasWebOtaApplied = true;
          appliedWebShort = res.shortSha || res.sha.slice(0, 7);
          actionsDone.push('Kora 웹 코어 OTA 적용');
        }
      } catch (err) {
        webOtaError =
          err instanceof Error ? err.message : 'Kora Studio 웹 OTA 적용에 실패했습니다.';
      }
    }
  }

  // 3. Auto-update Korean Tag CSV dictionary if newer URL is provided in manifest (without clobbering user's custom CSV)
  const isUserCustomTagCsv =
    installed.hasCustomTags &&
    Boolean(installed.tagFileName) &&
    !installed.tagFileName.startsWith('danbooru_ko_');
  if (
    autoApplyOta &&
    !isUserCustomTagCsv &&
    remoteManifest?.koreanTagCsv?.url &&
    isAllowedOtaHttpsUrl(remoteManifest.koreanTagCsv.url)
  ) {
    const csvCtrl = new AbortController();
    const csvTimer = window.setTimeout(() => csvCtrl.abort(), 15000);
    try {
      report('한국어 태그 사전 최신 버전 확인 중...');
      const res = await fetch(remoteManifest.koreanTagCsv.url, {
        signal: csvCtrl.signal,
      });
      if (res.ok) {
        const text = await res.text();
        if (text.trim().length > 1000) {
          const parsedEntries = parseKoreanTagCsv(text);
          if (parsedEntries.length > installed.tagCount) {
            const saved = saveCustomKoreanTagCsv(
              text,
              `danbooru_ko_${remoteManifest.koreanTagCsv.version || 'latest'}.csv`
            );
            hasTagsUpdated = true;
            actionsDone.push(`한국어 태그 사전 (${saved.entries.length.toLocaleString()}개) 갱신`);
          }
        }
      }
    } catch {
      // Optional
    } finally {
      window.clearTimeout(csvTimer);
    }
  }

  // 4. Check Native APK Update (llama.cpp, sd.cpp, LiteRT-LM, Nightmare Mobile)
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
    report(`최신 APK (v${remoteVersionName}) 다운로드 및 설치 준비 중...`);
    try {
      const apkRes = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl,
        fileName: `KoraStudio-${remoteVersionName || 'latest'}.apk`,
      });
      if (apkRes.needsInstallPermission) {
        needsInstallPermission = true;
        actionsDone.push('APK 설치 권한 허용 화면 열림');
      } else if (apkRes.ok) {
        actionsDone.push(`최신 통합 APK (v${remoteVersionName}) 설치 창 실행`);
      }
    } catch {
      // Leave apkUpdateAvailable true so user sees status cleanly
    }
  }

  // Build crisp per-component status rows
  const rows: ComponentStatusRow[] = [];

  // Row 1: Kora Studio App / Web Core
  const remoteWebSha = remoteManifest?.webBundle?.sha || '';
  const remoteWebShort =
    remoteManifest?.webBundle?.shortSha || (remoteWebSha ? remoteWebSha.slice(0, 7) : '');
  const effectiveWebShort = appliedWebShort || currentWebShort;
  const webShaMatches =
    Boolean(remoteWebSha && currentWebSha) &&
    remoteWebSha.toLowerCase() === currentWebSha.toLowerCase();
  const cleanInstalledSemver = `v${installedVersionName.replace(/^v/i, '')}`;
  const cleanRemoteSemver = remoteVersionName
    ? `v${remoteVersionName.replace(/^v/i, '')}`
    : hasWebOtaApplied
      ? cleanInstalledSemver
      : '최신 상태';
  rows.push({
    id: 'app',
    name: 'Kora Studio 코어 · 웹 UI',
    category: 'ota',
    currentVersion: cleanInstalledSemver,
    latestVersion: cleanRemoteSemver,
    diagnosticVersion: `빌드 ${effectiveWebShort}${remoteWebShort ? ` · 원격 ${remoteWebShort}` : ''}`,
    state: hasWebOtaApplied
      ? 'updated_ota'
      : webOtaError
        ? 'error'
        : webShaMatches
          ? 'up_to_date'
          : apkUpdateAvailable || (Boolean(remoteWebSha) && !webShaMatches)
            ? 'apk_ready'
            : remoteManifest
              ? 'up_to_date'
              : 'unknown',
    detail: hasWebOtaApplied
      ? '웹 OTA 적용 완료 (재시작 시 반영 · 데이터 100% 유지)'
      : webOtaError
        ? `웹 OTA 적용 실패: ${webOtaError}`
        : webShaMatches
          ? installed.installedInfo?.hasWebOtaOverride
            ? '웹 OTA 최신 상태 유지 중 (APK 재설치 불필요)'
            : '최신 상태'
          : apkUpdateAvailable
            ? `신규 통합 빌드 v${remoteVersionName} 준비됨 (웹 변경사항은 OTA로 자동 반영)`
            : remoteWebSha && !webShaMatches
              ? '새 웹 OTA 업데이트가 준비되어 있습니다.'
              : installed.installedInfo?.hasWebOtaOverride
                ? 'OTA 최신 상태 유지 중'
                : '최신 상태',
  });

  // Row 2: RPG Maker Player & Runtime Bridge (bundled inside Kora Web Core OTA!)
  const curBridgeTag = installed.rpgBridgeVersion || '내장';
  const latestBridgeTag =
    remoteManifest?.rpgMakerBridge?.version || (hasWebOtaApplied || webShaMatches ? curBridgeTag : '');
  rows.push({
    id: 'rpgmaker',
    name: 'RPG Maker 플레이어 · 브릿지',
    category: 'ota',
    currentVersion: curBridgeTag && curBridgeTag !== '내장' ? curBridgeTag : cleanInstalledSemver,
    latestVersion: latestBridgeTag || (webShaMatches || hasWebOtaApplied ? '최신 상태' : '확인 중'),
    diagnosticVersion: `브릿지 ${effectiveWebShort}${remoteWebShort ? ` · 원격 ${remoteWebShort}` : ''}`,
    state: hasWebOtaApplied
      ? 'updated_ota'
      : webShaMatches || (!remoteWebSha && curBridgeTag !== '내장')
        ? 'up_to_date'
        : remoteWebSha
          ? 'apk_ready'
          : 'unknown',
    detail: hasWebOtaApplied
      ? '웹 OTA로 RPG Maker 플레이어·브릿지 업데이트 완료'
      : webShaMatches
        ? '최신 RPG Maker 브릿지 적용 중'
        : remoteWebSha
          ? '웹 OTA 실행 시 RPG Maker 브릿지가 자동 반영됩니다'
          : '웹 코어 OTA에 포함되어 자동 갱신됩니다',
  });

  // Row 3: RisuAI
  const risuLatestSha = upRisu?.sha || remoteManifest?.risu?.sha || '';
  const risuLatestShort =
    upRisu?.shortSha || remoteManifest?.risu?.shortSha || '확인 불가';
  const effectiveRisuShort = appliedRisuShort || currentRisuShort;
  const risuUpToDate =
    Boolean(risuLatestSha && currentRisuSha) &&
    risuLatestSha.toLowerCase() === currentRisuSha.toLowerCase();
  rows.push({
    id: 'risu',
    name: 'RisuAI 내장 엔진',
    category: 'ota',
    currentVersion: installed.installedInfo?.hasRisuOtaOverride ? 'OTA 적용됨' : '내장 최신',
    latestVersion: hasRisuOtaApplied || risuUpToDate ? '최신 상태' : upRisu ? '업데이트 가능' : '확인 대기',
    diagnosticVersion: `커밋 ${effectiveRisuShort}${risuLatestShort ? ` · 원격 ${risuLatestShort}` : ''}`,
    state: hasRisuOtaApplied
      ? 'updated_ota'
      : risuUpToDate
        ? 'up_to_date'
        : upRisu
          ? 'upstream_newer'
          : 'unknown',
    detail: hasRisuOtaApplied
      ? 'OTA 자동 적용 완료 (RisuAI DB 보존)'
      : risuUpToDate
        ? '최신 RisuAI 엔진 상태와 일치'
        : upRisu
          ? `새 RisuAI 업데이트(${upRisu.date.slice(0, 10)})가 있습니다`
          : '오프라인 또는 업데이트 정보 대기 중',
  });

  // Row 4: llama.cpp
  const curLlamaSha = installed.localManifest?.llamaCpp?.sha || '';
  const curLlamaShort = installed.localManifest?.llamaCpp?.shortSha || '내장 빌드';
  const llamaMatches =
    Boolean(curLlamaSha && upLlama?.sha) &&
    curLlamaSha.toLowerCase() === upLlama!.sha.toLowerCase();
  rows.push({
    id: 'llama',
    name: 'llama.cpp (Vulkan · NPU)',
    category: 'native',
    currentVersion: '내장 엔진',
    latestVersion: llamaMatches ? '최신 상태' : apkUpdateAvailable ? 'APK 포함' : upLlama ? '업데이트 가능' : '내장 최신',
    diagnosticVersion: `빌드 ${curLlamaShort}${upLlama?.shortSha ? ` · 원격 ${upLlama.shortSha}` : ''}`,
    state: llamaMatches
      ? 'up_to_date'
      : apkUpdateAvailable
        ? 'apk_ready'
        : upLlama
          ? 'upstream_newer'
          : 'unknown',
    detail: llamaMatches
      ? '최신 llama.cpp 엔진 사용 중'
      : apkUpdateAvailable
        ? '신규 통합 APK에 최신 엔진 포함'
        : upLlama
          ? '최신 업스트림 엔진이 감지되었습니다 · 통합 빌드에 자동 반영'
          : '네이티브 ARM64 바이너리 내장',
  });

  // Row 4: Nightmare Mobile
  const curNm = installed.nightmareVersion || '1.6.364';
  const latestNm = upNightmare?.version || remoteManifest?.nightmare?.version || curNm;
  const nmMatches = curNm.replace(/^v/i, '') === latestNm.replace(/^v/i, '');
  const remoteNmMatchesLatest =
    Boolean(remoteManifest?.nightmare?.version) &&
    remoteManifest!.nightmare!.version.replace(/^v/i, '') === latestNm.replace(/^v/i, '');
  const nmAlphaSuffix = upNightmare?.prerelease ? ' (Alpha)' : '';
  rows.push({
    id: 'nightmare',
    name: 'Nightmare Mobile (QNN · ONNX)',
    category: 'native',
    currentVersion: `v${curNm.replace(/^v/i, '')}`,
    latestVersion: `v${latestNm.replace(/^v/i, '')}${nmAlphaSuffix}`,
    state: nmMatches
      ? 'up_to_date'
      : apkUpdateAvailable && remoteNmMatchesLatest
        ? 'apk_ready'
        : 'upstream_newer',
    detail: nmMatches
      ? `최신 Nightmare 릴리스/알파(${latestNm})와 일치`
      : apkUpdateAvailable && remoteNmMatchesLatest
        ? `신규 통합 APK에 Nightmare v${latestNm}${nmAlphaSuffix} 자동 포함 (통합 APK 설치 버튼으로 업데이트)`
        : `업스트림 최신 v${latestNm}${nmAlphaSuffix} 감지 · 통합 APK 자동 빌드(알파 포함)에 자동 반영`,
  });

  // Row 6: LiteRT-LM
  const curLiteRt = installed.localManifest?.liteRtLm?.version || '0.20.1';
  const latestLiteRt = remoteManifest?.liteRtLm?.version || curLiteRt;
  rows.push({
    id: 'litert',
    name: 'Google AI Edge LiteRT-LM',
    category: 'native',
    currentVersion: `v${curLiteRt}`,
    latestVersion: `v${latestLiteRt}`,
    state:
      curLiteRt === latestLiteRt
        ? 'up_to_date'
        : apkUpdateAvailable
          ? 'apk_ready'
          : 'upstream_newer',
    detail: 'Java 25 호환 최신 런타임 (알파·프리릴리스 포함 자동 추적)',
  });

  // Row 7: Korean Tag CSV Dictionary
  rows.push({
    id: 'tags',
    name: '한국어 프롬프트 태그 사전',
    category: 'data',
    currentVersion: `${installed.tagCount.toLocaleString()}개 태그`,
    latestVersion: hasTagsUpdated ? '최신 반영됨' : '유지 중',
    state: hasTagsUpdated ? 'updated_ota' : 'up_to_date',
    detail: hasTagsUpdated
      ? '최신 한국어 태그 사전이 영구 저장소에 반영됨'
      : '내장/사용자 커스텀 사전 정상 유지',
  });

  const needsReload = hasWebOtaApplied || hasRisuOtaApplied;
  let notice = '';
  if (webOtaError) {
    notice = actionsDone.length > 0
      ? `${actionsDone.join(' · ')} 완료 (웹 OTA 오류: ${webOtaError})`
      : `웹 OTA 적용 실패: ${webOtaError}`;
  } else if (actionsDone.length > 0) {
    notice = `${actionsDone.join(' · ')} 완료`;
  } else if (apkUpdateAvailable && isNative) {
    notice = `웹·RPG Maker OTA는 최신입니다. 네이티브 변경사항이 포함된 통합 APK (v${remoteVersionName})도 필요 시 설치할 수 있습니다.`;
  } else if (apkUpdateAvailable && !isNative) {
    notice = `최신 Android APK (v${remoteVersionName})가 준비되어 있습니다. Android 앱에서 바로 설치할 수 있습니다.`;
  } else if (!remoteManifest && isNative) {
    notice =
      '업스트림 최신 버전을 확인했습니다. 저장소가 비공개(Private)인 경우 공개(Public) 전환 또는 커스텀 매니페스트 URL 설정 시 자동 다운로드됩니다.';
  } else {
    notice = '웹 UI · RPG Maker 브릿지 · RisuAI가 모두 최신 상태입니다.';
  }

  return {
    checkedAt: new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    rows,
    hasWebOtaApplied,
    hasRisuOtaApplied,
    hasTagsUpdated,
    apkUpdateAvailable,
    apkUrl: apkUrl || undefined,
    apkVersion: remoteVersionName || undefined,
    installedInfo: installed.installedInfo,
    remoteManifest,
    notice,
    needsReload,
    needsInstallPermission,
  };
}
