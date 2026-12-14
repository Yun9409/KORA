import type { LaylaBundledFile, LaylaMiniAppBundle } from './laylaMiniAppStore';
import type { CartridgeIconKey, KoraCartridge } from '../types/cartridge';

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
  entryAssetPath: string;
  iconAssetUrl?: string;
}

export const LAYLA_BUILTIN_APPS: LaylaBuiltinAppDef[] = [
  {
    id: 'pack-layla-sd',
    slug: 'sd',
    name: 'Layla SD Studio',
    subtitle: 'Local Dream / SDAPI 기본 이미지 생성',
    description:
      'KORA의 기본 이미지 백엔드(sd / Local Dream)와 설정이 실시간 동기화되는 이미지 생성 미니앱입니다.',
    version: '1.0.0',
    icon: 'sparkles',
    accent: '#3B9EFF',
    mountedByDefault: true,
    entryAssetPath: './layla-apps/sd/index.html',
  },
  {
    id: 'pack-layla-upscaler',
    slug: 'upscaler',
    name: '이미지 업스케일러',
    subtitle: '고해상도 2x/4x 업스케일 · 갤러리 저장',
    description:
      '이미지 파일을 2배/4배 선명하게 확대하거나 img2img 리파인 후 KORA 통합 갤러리에 바로 저장합니다.',
    version: '1.0.0',
    icon: 'image',
    accent: '#06B6D4',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/upscaler/index.html',
  },
  {
    id: 'pack-layla-tags-manager',
    slug: 'local-dream-tags-manager',
    name: 'Danbooru 태그 사전',
    subtitle: '태그 검색 · 자동완성 · 프롬프트 빌더',
    description:
      'KORA Danbooru 한/영 태그 사전과 연동해 태그 검색·자동완성·사용자 태그 편집을 제공합니다.',
    version: '1.0.0',
    icon: 'wand',
    accent: '#EC4899',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/local-dream-tags-manager/index.html',
  },
  {
    id: 'pack-layla-llm-ltm',
    slug: 'llm-based-long-term-memory',
    name: 'LLM 장기기억 생성기',
    subtitle: '대화 기록 요약 · 지식 그래프 LTM 추출',
    description:
      '캐릭터 대화 기록을 슬라이딩 윈도우로 분석해 핵심 장기기억과 관계 그래프를 추출·저장합니다.',
    version: '7.3.0',
    icon: 'constellation',
    accent: '#8B5CF6',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/llm-based-long-term-memory/index.html',
    iconAssetUrl: './layla-apps/llm-based-long-term-memory/icon.jpg',
  },
  {
    id: 'pack-layla-ltm',
    slug: 'long-term-memory',
    name: 'Layla LTM 매니저',
    subtitle: '캐릭터 장기기억 조회 · 고정 · 편집',
    description:
      'KORA LTM 저장소의 캐릭터별 장기기억을 조회·랭킹 확인·생성·수정·삭제합니다.',
    version: '1.0.0',
    icon: 'constellation',
    accent: '#7C3AED',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/long-term-memory/index.html',
  },
  {
    id: 'pack-layla-lorebook-workstation',
    slug: 'lorebook-workstation',
    name: 'Lorebook Workstation',
    subtitle: '트리거 테스트 · AI 로어북 빌더',
    description:
      'SillyTavern/Layla 로어북 트리거 검증, 실시간 테스트, AI 공동 편집 및 JSON 내보내기를 지원합니다.',
    version: '1.9.5',
    icon: 'book',
    accent: '#F59E0B',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/lorebook-workstation/index.html',
    iconAssetUrl: './layla-apps/lorebook-workstation/icon.png',
  },
  {
    id: 'pack-layla-sillytavern-lorebook',
    slug: 'sillytavern-lorebook-studio',
    name: 'Lorebook Studio',
    subtitle: '세계관 기반 SillyTavern 로어북 제작',
    description:
      '세계관 설정을 바탕으로 AI와 단계별 질의응답을 거쳐 SillyTavern World Info JSON을 생성합니다.',
    version: '1.2.0',
    icon: 'book',
    accent: '#EAB308',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/sillytavern-lorebook-studio/index.html',
    iconAssetUrl: './layla-apps/sillytavern-lorebook-studio/icon.jpg',
  },
  {
    id: 'pack-layla-roleplay',
    slug: 'roleplay',
    name: 'Layla 롤플레이',
    subtitle: '시나리오 프리셋 · 캐릭터 1:1 스트리밍',
    description:
      'KORA 캐릭터 카드·페르소나·로컬/API LLM과 연결해 시나리오 기반 롤플레이를 실행합니다.',
    version: '1.0.0',
    icon: 'layers',
    accent: '#10B981',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/roleplay/index.html',
  },
  {
    id: 'pack-layla-parallax',
    slug: 'parallax',
    name: 'Parallax 2.5D',
    subtitle: '캐릭터 포트레이트 · 사진 2.5D 깊이 뷰어',
    description:
      '사진이나 KORA 캐릭터 이미지를 기울기/포인터에 반응하는 2.5D 패럴랙스 씬으로 감상하고 내보냅니다.',
    version: '1.0.0',
    icon: 'globe',
    accent: '#0EA5E9',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/parallax/index.html',
    iconAssetUrl: './layla-apps/parallax/icon.jpg',
  },
  {
    id: 'pack-layla-python',
    slug: 'python',
    name: 'Layla 스크립트 콘솔',
    subtitle: '샌드박스 스크립트 · SQLite DB · 파일 API',
    description:
      'window.layla.db / saveFile / readFile / chat API를 즉시 테스트하고 자동화 스크립트를 실행합니다.',
    version: '1.0.0',
    icon: 'terminal',
    accent: '#6366F1',
    mountedByDefault: false,
    entryAssetPath: './layla-apps/python/index.html',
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

export async function loadBuiltinLaylaBundle(
  packId: string
): Promise<LaylaMiniAppBundle | null> {
  const def = getBuiltinLaylaAppDef(packId);
  if (!def) return null;
  const res = await fetch(def.entryAssetPath);
  if (!res.ok) {
    throw new Error(`기본 Layla 미니앱(${def.name})을 불러오지 못했습니다 (HTTP ${res.status}).`);
  }
  const entryHtml = await res.text();
  const files: Record<string, LaylaBundledFile> = {};
  return {
    packId: def.id,
    slug: def.slug,
    metadata: {
      title: def.name,
      tagline: def.subtitle,
      description: def.description,
      iconUri: def.iconAssetUrl,
    },
    entryType: 'html',
    entryPath: 'index.html',
    entryHtml,
    bundledPaths: [],
    files,
    updatedAt: new Date().toISOString(),
  };
}
