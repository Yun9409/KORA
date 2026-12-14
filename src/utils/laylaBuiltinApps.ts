import {
  deleteLaylaMiniAppData,
  loadLaylaBundleFromIdb,
  saveLaylaBundleToIdb,
  type LaylaAppMetadata,
  type LaylaMiniAppBundle,
} from './laylaMiniAppStore';
import type { CartridgeIconKey, KoraCartridge } from '../types/cartridge';

export const BUILTIN_MANIFEST_VERSION = 'orig-v2';

export const LEGACY_REMOVED_LAYLA_STUB_IDS = [
  'pack-layla-sd',
  'pack-layla-upscaler',
  'pack-layla-tags-manager',
  'pack-layla-ltm',
  'pack-layla-roleplay',
  'pack-layla-python',
] as const;

export interface LaylaBuiltinAppDef {
  id: string;
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  version: string;
  icon: CartridgeIconKey;
  accent: string;
  mountedByDefault: boolean;
  basePath: string;
  entryAssetPath: string;
  iconAssetUrl?: string;
}

export interface LaylaBuiltinManifestFileEntry {
  path: string;
  size: number;
}

export interface LaylaBuiltinManifestAppEntry {
  id: string;
  slug: string;
  basePath: string;
  entryPath: string;
  iconPath?: string;
  appJsonPath?: string;
  title: string;
  tagline?: string;
  description?: string;
  version?: string;
  fileCount: number;
  totalBytes: number;
  files: LaylaBuiltinManifestFileEntry[];
}

export interface LaylaBuiltinManifest {
  version: number;
  apps: LaylaBuiltinManifestAppEntry[];
}

export const LAYLA_BUILTIN_APPS: LaylaBuiltinAppDef[] = [
  {
    id: 'pack-layla-llm-ltm',
    slug: 'llm-based-long-term-memory',
    name: 'LLM-based Long-term Memory',
    subtitle: '대화 기록 요약 · 지식 그래프 LTM 추출',
    description:
      'Uses LLM to process long-term memory instead of the built-in Layla models.',
    version: '7.3.0',
    icon: 'constellation',
    accent: '#8B5CF6',
    mountedByDefault: false,
    basePath: './layla-builtin-apps/llm-based-long-term-memory',
    entryAssetPath: './layla-builtin-apps/llm-based-long-term-memory/index.html',
    iconAssetUrl: './layla-builtin-apps/llm-based-long-term-memory/icon.jpg',
  },
  {
    id: 'pack-layla-lorebook-workstation',
    slug: 'lorebook-workstation',
    name: 'Lorebook Workstation',
    subtitle: '트리거 테스트 · AI 로어북 빌더',
    description:
      'Trigger-based lore book editor with live Trigger Lab, AI builder, library import, and Layla/SillyTavern JSON export.',
    version: '1.9.5',
    icon: 'book',
    accent: '#F59E0B',
    mountedByDefault: false,
    basePath: './layla-builtin-apps/lorebook-workstation',
    entryAssetPath: './layla-builtin-apps/lorebook-workstation/index.html',
    iconAssetUrl: './layla-builtin-apps/lorebook-workstation/icon.png',
  },
  {
    id: 'pack-layla-sillytavern-lorebook',
    slug: 'sillytavern-lorebook-studio',
    name: 'SillyTavern Lorebook Studio',
    subtitle: '세계관 기반 SillyTavern 로어북 제작',
    description:
      'Develop a world premise into focused lore entries, refine the canon with guided questions, and export SillyTavern World Info JSON.',
    version: '1.2.0',
    icon: 'book',
    accent: '#EAB308',
    mountedByDefault: false,
    basePath: './layla-builtin-apps/sillytavern-lorebook-studio',
    entryAssetPath: './layla-builtin-apps/sillytavern-lorebook-studio/index.html',
    iconAssetUrl: './layla-builtin-apps/sillytavern-lorebook-studio/icon.jpg',
  },
  {
    id: 'pack-layla-parallax',
    slug: 'parallax',
    name: 'Parallax',
    subtitle: '사진 2.5D 깊이 추정 · 패럴랙스 씬 빌더',
    description:
      'Pick a photo with one clear subject. Parallax cuts the character out, estimates depth, and builds a 2.5D scene.',
    version: '1.0.0',
    icon: 'globe',
    accent: '#0EA5E9',
    mountedByDefault: false,
    basePath: './layla-builtin-apps/parallax',
    entryAssetPath: './layla-builtin-apps/parallax/index.html',
    iconAssetUrl: './layla-builtin-apps/parallax/icon.jpg',
  },
];

export const LAYLA_BUILTIN_CARTRIDGES: KoraCartridge[] = LAYLA_BUILTIN_APPS.map((app) => ({
  id: app.id,
  name: app.name,
  subtitle: app.subtitle,
  description: app.description,
  version: app.version,
  author: 'Layla Mini-App',
  kind: 'custom_webapp',
  miniAppFormat: 'layla',
  icon: app.icon,
  accent: app.accent,
  iconAssetUrl: app.iconAssetUrl,
  mounted: app.mountedByDefault,
  builtin: false,
  entryPath: 'index.html',
  createdAt: 'builtin',
}));

export function getBuiltinLaylaAppDef(packId: string): LaylaBuiltinAppDef | undefined {
  return LAYLA_BUILTIN_APPS.find((a) => a.id === packId);
}

export function isVerifiedBuiltinLaylaApp(packId: string): boolean {
  return LAYLA_BUILTIN_APPS.some((a) => a.id === packId);
}

let cachedManifestPromise: Promise<LaylaBuiltinManifest | null> | null = null;

export async function loadBuiltinLaylaManifest(): Promise<LaylaBuiltinManifest | null> {
  if (!cachedManifestPromise) {
    cachedManifestPromise = (async () => {
      try {
        const res = await fetch('./layla-builtin-apps/manifest.json');
        if (!res.ok) return null;
        const data = (await res.json()) as LaylaBuiltinManifest;
        if (!data || !Array.isArray(data.apps)) return null;
        return data;
      } catch {
        return null;
      }
    })();
  }
  const result = await cachedManifestPromise;
  if (!result) {
    cachedManifestPromise = null;
  }
  return result;
}

export async function loadBuiltinLaylaBundle(
  packId: string
): Promise<LaylaMiniAppBundle | null> {
  const def = getBuiltinLaylaAppDef(packId);
  if (!def) return null;

  const manifest = await loadBuiltinLaylaManifest();
  const manifestEntry = manifest?.apps.find((a) => a.id === packId);
  const basePath = (manifestEntry?.basePath || def.basePath).replace(/\/+$/, '');
  const entryPath = manifestEntry?.entryPath || 'index.html';
  const entryUrl = `${basePath}/${entryPath}`;

  const htmlRes = await fetch(entryUrl);
  if (!htmlRes.ok) {
    throw new Error(`기본 Layla 미니앱(${def.name})을 불러오지 못했습니다 (HTTP ${htmlRes.status}).`);
  }
  const entryHtml = await htmlRes.text();

  let metadata: LaylaAppMetadata = {
    title: manifestEntry?.title || def.name,
    tagline: manifestEntry?.tagline || def.subtitle,
    description: manifestEntry?.description || def.description,
    iconUri: def.iconAssetUrl,
  };

  try {
    const appJsonPath = manifestEntry?.appJsonPath || 'app.json';
    const appJsonRes = await fetch(`${basePath}/${appJsonPath}`);
    if (appJsonRes.ok) {
      const parsed = (await appJsonRes.json()) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        metadata = {
          title:
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim()
              : metadata.title,
          tagline:
            typeof parsed.tagline === 'string' ? parsed.tagline.trim() : metadata.tagline,
          description:
            typeof parsed.description === 'string'
              ? parsed.description.trim()
              : metadata.description,
          iconUri: def.iconAssetUrl || (typeof parsed.iconUri === 'string' ? parsed.iconUri.trim() : undefined),
          backgroundImgUri:
            typeof parsed.backgroundImgUri === 'string'
              ? parsed.backgroundImgUri.trim()
              : undefined,
        };
      }
    }
  } catch {
    // Keep fallback metadata from manifest / static def
  }

  const bundle: LaylaMiniAppBundle = {
    packId: def.id,
    slug: def.slug,
    metadata,
    entryType: 'html',
    entryPath,
    entryHtml,
    bundledPaths: manifestEntry?.files.map((f) => f.path) || [],
    staticBasePath: basePath,
    manifestVersion: BUILTIN_MANIFEST_VERSION,
    files: {},
    updatedAt: new Date().toISOString(),
  };

  try {
    await saveLaylaBundleToIdb(bundle);
  } catch {
    // Non-fatal if IndexedDB is unavailable in restricted contexts
  }

  return bundle;
}

let syncPromise: Promise<void> | null = null;

export function syncBuiltinLaylaBundlesToIdb(): Promise<void> {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    for (const staleId of LEGACY_REMOVED_LAYLA_STUB_IDS) {
      await deleteLaylaMiniAppData(staleId).catch(() => undefined);
    }
    for (const app of LAYLA_BUILTIN_APPS) {
      try {
        const existing = await loadLaylaBundleFromIdb(app.id);
        if (
          !existing ||
          existing.manifestVersion !== BUILTIN_MANIFEST_VERSION ||
          existing.staticBasePath !== app.basePath
        ) {
          await loadBuiltinLaylaBundle(app.id);
        }
      } catch {
        // Ignore individual fetch errors during background sync; CustomPackRunner retries on open
      }
    }
  })().finally(() => {
    syncPromise = null;
  });
  return syncPromise;
}
