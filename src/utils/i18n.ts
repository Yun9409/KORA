import { useEffect, useState } from 'react';
import type { AppLanguage, AppThemeMode } from '../types/studio';

export const APP_LANGUAGE_OPTIONS: Array<{
  code: AppLanguage;
  nativeLabel: string;
  koreanLabel: string;
}> = [
  { code: 'ko', nativeLabel: '한국어', koreanLabel: '한국어 (기본)' },
  { code: 'en', nativeLabel: 'English', koreanLabel: '영어' },
  { code: 'ja', nativeLabel: '日本語', koreanLabel: '일본어' },
  { code: 'zh', nativeLabel: '中文', koreanLabel: '중국어' },
  { code: 'fr', nativeLabel: 'Français', koreanLabel: '프랑스어' },
];

export function normalizeAppLanguage(raw?: string): AppLanguage {
  if (raw === 'en' || raw === 'ja' || raw === 'zh' || raw === 'fr' || raw === 'ko') {
    return raw;
  }
  return 'ko';
}

export function resolveEffectiveTheme(mode: AppThemeMode): 'dark' | 'light' {
  if (mode === 'dark' || mode === 'light') return mode;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

let currentAppLanguage: AppLanguage = 'ko';
const listeners = new Set<() => void>();

export function getAppLanguage(): AppLanguage {
  return currentAppLanguage;
}

export function setAppLanguage(lang: AppLanguage): void {
  const next = normalizeAppLanguage(lang);
  if (next === currentAppLanguage) return;
  currentAppLanguage = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  listeners.forEach((fn) => fn());
}

export function useAppLanguage(): AppLanguage {
  const [lang, setLang] = useState<AppLanguage>(currentAppLanguage);
  useEffect(() => {
    const sync = () => setLang(currentAppLanguage);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return lang;
}

export type I18nKey =
  | 'brand'
  | 'nav.home'
  | 'nav.settings'
  | 'nav.back'
  | 'nav.more'
  | 'nav.apps'
  | 'nav.workspace'
  | 'app.home'
  | 'app.risu'
  | 'app.chat'
  | 'app.group'
  | 'app.ltm'
  | 'app.image'
  | 'app.webui'
  | 'app.workshop'
  | 'app.rpgmaker'
  | 'app.locale'
  | 'app.media'
  | 'app.presets'
  | 'app.settings'
  | 'app.pack'
  | 'theme.system'
  | 'theme.light'
  | 'theme.dark'
  | 'theme.switchAria'
  | 'lang.label'
  | 'lang.hint'
  | 'settings.title'
  | 'settings.subtitle'
  | 'settings.collapseAll'
  | 'settings.expandAll'
  | 'settings.tab.inference'
  | 'settings.tab.system'
  | 'settings.tab.advanced'
  | 'settings.tab.general'
  | 'settings.tab.ai_engine'
  | 'settings.tab.image'
  | 'settings.tab.memory_rag'
  | 'settings.tab.data_backup'
  | 'settings.systemPrefs.title'
  | 'settings.themeLabel'
  | 'settings.defaultUserLabel'
  | 'settings.rememberTokensTitle'
  | 'settings.rememberTokensDesc'
  | 'persona.sectionTitle'
  | 'persona.activeLabel'
  | 'persona.newBtn'
  | 'persona.cancelEdit'
  | 'persona.nameLabel'
  | 'persona.namePlaceholder'
  | 'persona.memoLabel'
  | 'persona.memoPlaceholder'
  | 'persona.descLabel'
  | 'persona.descPlaceholder'
  | 'persona.saveNew'
  | 'persona.saveEdit'
  | 'persona.savedList'
  | 'persona.inUse'
  | 'persona.selectBtn'
  | 'persona.editBtn'
  | 'persona.deleteBtn'
  | 'persona.syncedNote'
  | 'loader.idleUnloadLabel'
  | 'loader.idleUnloadDesc'
  | 'loader.idle.0'
  | 'loader.idle.30'
  | 'loader.idle.60'
  | 'loader.idle.180'
  | 'loader.idle.300'
  | 'loader.idle.-1'
  | 'loader.mmprojLabel'
  | 'loader.mmprojAuto'
  | 'loader.mmprojOff'
  | 'loader.mmprojHint'
  | 'loader.maxMemLabel'
  | 'loader.maxMemDesc'
  | 'home.mountedPacks'
  | 'home.edit'
  | 'home.done'
  | 'home.packVault'
  | 'home.system'
  | 'home.deviceStatus';

const TRANSLATIONS: Record<AppLanguage, Record<I18nKey, string>> = {
  ko: {
    brand: 'Rona AI',
    'nav.home': '홈',
    'nav.settings': '설정',
    'nav.back': '이전 화면으로 돌아가기',
    'nav.more': '더보기',
    'nav.apps': '앱 관리',
    'nav.workspace': '워크스페이스',
    'app.home': 'Rona AI',
    'app.risu': 'RisuAI',
    'app.chat': '채팅',
    'app.group': '그룹',
    'app.ltm': '기억',
    'app.image': '갤러리',
    'app.webui': '웹 스튜디오',
    'app.workshop': '공방',
    'app.rpgmaker': '게임',
    'app.locale': '언어 복구',
    'app.media': '미디어',
    'app.presets': '프리셋',
    'app.settings': '설정',
    'app.pack': '앱',
    'theme.system': '시스템',
    'theme.light': '라이트',
    'theme.dark': '다크',
    'theme.switchAria': '테마 전환',
    'lang.label': '앱 언어',
    'lang.hint': 'UI 표시 언어',
    'settings.title': '설정',
    'settings.subtitle': '모델 연결과 앱 환경을 관리합니다',
    'settings.collapseAll': '모두 접기',
    'settings.expandAll': '모두 펼치기',
    'settings.tab.inference': '모델',
    'settings.tab.system': '일반',
    'settings.tab.advanced': '고급',
    'settings.tab.general': '일반',
    'settings.tab.ai_engine': 'AI 엔진',
    'settings.tab.image': '이미지',
    'settings.tab.memory_rag': '기억 · RAG',
    'settings.tab.data_backup': '데이터 · 백업',
    'settings.systemPrefs.title': '기본 설정',
    'settings.themeLabel': '테마',
    'settings.defaultUserLabel': '기본 사용자 이름',
    'settings.rememberTokensTitle': 'API 토큰 기기에 보관',
    'settings.rememberTokensDesc': '해제 시 앱 종료와 함께 키를 삭제합니다.',
    'persona.sectionTitle': '내 페르소나 관리',
    'persona.activeLabel': '현재 사용 중',
    'persona.newBtn': '새 페르소나',
    'persona.cancelEdit': '편집 취소',
    'persona.nameLabel': '페르소나 이름 ({{user}})',
    'persona.namePlaceholder': '예: 지훈, 여행자, 탐정 등',
    'persona.memoLabel': '구분 메모 (UI 표시 전용 · AI 미전송)',
    'persona.memoPlaceholder': '예: 판타지용, 현대극용',
    'persona.descLabel': '외모 · 성격 · 배경 설정',
    'persona.descPlaceholder': '캐릭터가 나를 인식할 때 참고할 외모, 직업, 성격, 배경 등을 입력하세요.',
    'persona.saveNew': '페르소나 추가',
    'persona.saveEdit': '변경사항 저장',
    'persona.savedList': '저장된 페르소나',
    'persona.inUse': '사용 중',
    'persona.selectBtn': '선택',
    'persona.editBtn': '편집',
    'persona.deleteBtn': '삭제',
    'persona.syncedNote': '1:1 · 그룹 채팅 · 장기기억에 자동 연동됩니다.',
    'loader.idleUnloadLabel': '유휴 시 자동 언로드',
    'loader.idleUnloadDesc': '대기 중 RAM을 자동 해제하고 입력 시 다시 로드합니다.',
    'loader.idle.0': '즉시 해제 (요청 완료 직후)',
    'loader.idle.30': '30초 유휴 시 자동 해제',
    'loader.idle.60': '1분 유휴 시 자동 해제 (권장)',
    'loader.idle.180': '3분 유휴 시 자동 해제',
    'loader.idle.300': '5분 유휴 시 자동 해제',
    'loader.idle.-1': '항상 메모리에 유지 (자동 해제 안 함)',
    'loader.mmprojLabel': '비전 프로젝터 (mmproj)',
    'loader.mmprojAuto': '자동 감지 (이미지 요청 시에만 연결)',
    'loader.mmprojOff': '사용 안 함 (텍스트 전용)',
    'loader.mmprojHint': '비전 GGUF 모델에 맞는 mmproj 파일을 자동 연결합니다.',
    'loader.maxMemLabel': '대용량 모델 메모리 최적화',
    'loader.maxMemDesc': '여유 RAM에 맞춰 KV 압축·배치·CPU 폴백을 자동 조정합니다.',
    'home.mountedPacks': '워크스페이스',
    'home.edit': '정렬',
    'home.done': '완료',
    'home.packVault': '앱 관리',
    'home.system': '시스템',
    'home.deviceStatus': '기기 상태',
  },
  en: {
    brand: 'Rona AI',
    'nav.home': 'Home',
    'nav.settings': 'Settings',
    'nav.back': 'Go back',
    'nav.more': 'More',
    'nav.apps': 'Apps',
    'nav.workspace': 'Workspace',
    'app.home': 'Rona AI',
    'app.risu': 'RisuAI',
    'app.chat': 'Chat',
    'app.group': 'Group',
    'app.ltm': 'Memory',
    'app.image': 'Gallery',
    'app.webui': 'Web Studio',
    'app.workshop': 'Workshop',
    'app.rpgmaker': 'Games',
    'app.locale': 'Locale',
    'app.media': 'Media',
    'app.presets': 'Presets',
    'app.settings': 'Settings',
    'app.pack': 'App',
    'theme.system': 'System',
    'theme.light': 'Light',
    'theme.dark': 'Dark',
    'theme.switchAria': 'Switch theme',
    'lang.label': 'App Language',
    'lang.hint': 'Interface display language',
    'settings.title': 'Settings',
    'settings.subtitle': 'Manage models, connections, and preferences',
    'settings.collapseAll': 'Collapse all',
    'settings.expandAll': 'Expand all',
    'settings.tab.inference': 'Models',
    'settings.tab.system': 'General',
    'settings.tab.advanced': 'Advanced',
    'settings.tab.general': 'General',
    'settings.tab.ai_engine': 'AI Engine',
    'settings.tab.image': 'Image',
    'settings.tab.memory_rag': 'Memory · RAG',
    'settings.tab.data_backup': 'Data · Backup',
    'settings.systemPrefs.title': 'General',
    'settings.themeLabel': 'Theme',
    'settings.defaultUserLabel': 'Default User Name',
    'settings.rememberTokensTitle': 'Store API tokens on device',
    'settings.rememberTokensDesc': 'When disabled, API keys are cleared on exit.',
    'persona.sectionTitle': 'My Personas',
    'persona.activeLabel': 'Active',
    'persona.newBtn': 'New Persona',
    'persona.cancelEdit': 'Cancel',
    'persona.nameLabel': 'Persona Name ({{user}})',
    'persona.namePlaceholder': 'e.g. Alex, Traveler, Detective',
    'persona.memoLabel': 'Memo (UI only · never sent to AI)',
    'persona.memoPlaceholder': 'e.g. Fantasy, Sci-Fi, Modern',
    'persona.descLabel': 'Appearance, Personality & Background',
    'persona.descPlaceholder': 'Describe your appearance, role, traits, or background for characters to reference.',
    'persona.saveNew': 'Add Persona',
    'persona.saveEdit': 'Save Changes',
    'persona.savedList': 'Saved Personas',
    'persona.inUse': 'Active',
    'persona.selectBtn': 'Use',
    'persona.editBtn': 'Edit',
    'persona.deleteBtn': 'Delete',
    'persona.syncedNote': 'Synced in real time with 1:1 Chat, Group Chat, and Long-Term Memory (LTM).',
    'loader.idleUnloadLabel': 'Idle Auto-Unload for Local Models',
    'loader.idleUnloadDesc': 'Automatically frees RAM while idle and reloads transparently on your next message or translation.',
    'loader.idle.0': 'Unload immediately after response',
    'loader.idle.30': 'Auto-unload after 30s idle',
    'loader.idle.60': 'Auto-unload after 1 min idle (Recommended)',
    'loader.idle.180': 'Auto-unload after 3 min idle',
    'loader.idle.300': 'Auto-unload after 5 min idle',
    'loader.idle.-1': 'Keep resident in RAM (Never auto-unload)',
    'loader.mmprojLabel': 'Local Vision Projector (mmproj · Image Translation)',
    'loader.mmprojAuto': 'Auto-detect (attach only for Vision/OCR · saves RAM)',
    'loader.mmprojOff': 'Disabled (Text only)',
    'loader.mmprojHint': 'Automatically pairs a matching mmproj-*.gguf with your Vision GGUF model for offline screen image translation.',
    'loader.maxMemLabel': 'Max-Size Model RAM Optimization (Auto OOM Rescue)',
    'loader.maxMemDesc': 'Dynamically optimizes KV quantization, batch caps, partial offload, and CPU mmap fallback to load the largest models safely.',
    'home.mountedPacks': 'Workspace',
    'home.edit': 'Reorder',
    'home.done': 'Done',
    'home.packVault': 'Apps',
    'home.system': 'System',
    'home.deviceStatus': 'Device Status',
  },
  ja: {
    brand: 'Rona AI',
    'nav.home': 'ホーム',
    'nav.settings': '設定',
    'nav.back': '戻る',
    'nav.more': 'その他',
    'nav.apps': 'アプリ管理',
    'nav.workspace': 'ワークスペース',
    'app.home': 'Rona AI',
    'app.risu': 'RisuAI',
    'app.chat': 'チャット',
    'app.group': 'グループ',
    'app.ltm': '記憶',
    'app.image': 'ギャラリー',
    'app.webui': 'Webスタジオ',
    'app.workshop': '工房',
    'app.rpgmaker': 'ゲーム',
    'app.locale': '文字修復',
    'app.media': 'メディア',
    'app.presets': 'プリセット',
    'app.settings': '設定',
    'app.pack': 'アプリ',
    'theme.system': 'システム',
    'theme.light': 'ライト',
    'theme.dark': 'ダーク',
    'theme.switchAria': 'テーマ切替',
    'lang.label': 'アプリ言語',
    'lang.hint': 'UI表示言語',
    'settings.title': '設定',
    'settings.subtitle': 'モデル接続とアプリ環境を管理します',
    'settings.collapseAll': 'すべて折りたたむ',
    'settings.expandAll': 'すべて展開',
    'settings.tab.inference': 'モデル',
    'settings.tab.system': '一般',
    'settings.tab.advanced': '詳細',
    'settings.tab.general': '一般',
    'settings.tab.ai_engine': 'AIエンジン',
    'settings.tab.image': '画像',
    'settings.tab.memory_rag': '記憶 · RAG',
    'settings.tab.data_backup': 'データ · バックアップ',
    'settings.systemPrefs.title': '基本設定',
    'settings.themeLabel': 'テーマ',
    'settings.defaultUserLabel': 'デフォルトユーザー名',
    'settings.rememberTokensTitle': 'APIキーを端末に保存',
    'settings.rememberTokensDesc': 'オフにすると終了時に保存キーを消去します。',
    'persona.sectionTitle': 'マイペルソナ管理',
    'persona.activeLabel': '使用中',
    'persona.newBtn': '新規ペルソナ',
    'persona.cancelEdit': 'キャンセル',
    'persona.nameLabel': 'ペルソナ名 ({{user}})',
    'persona.namePlaceholder': '例：ユウキ、旅人、探偵',
    'persona.memoLabel': '識別メモ（UI表示専用・AI未送信）',
    'persona.memoPlaceholder': '例：ファンタジー用、現代劇用',
    'persona.descLabel': '外見・性格・背景設定',
    'persona.descPlaceholder': 'キャラクターがあなたを認識するための外見、職業、性格、背景を入力してください。',
    'persona.saveNew': 'ペルソナを追加',
    'persona.saveEdit': '変更を保存',
    'persona.savedList': '保存済みペルソナ',
    'persona.inUse': '使用中',
    'persona.selectBtn': '選択',
    'persona.editBtn': '編集',
    'persona.deleteBtn': '削除',
    'persona.syncedNote': '1対1チャット・グループチャット・長期記憶(LTM)とリアルタイム同期されます。',
    'loader.idleUnloadLabel': 'ローカルモデル アイドル時自動アンロード',
    'loader.idleUnloadDesc': '待機中にRAMから自動解放し、次の入力や翻訳時に自動で再ロードします。',
    'loader.idle.0': '応答完了直後に解放',
    'loader.idle.30': '30秒待機で自動解放',
    'loader.idle.60': '1分待機で自動解放（推奨）',
    'loader.idle.180': '3分待機で自動解放',
    'loader.idle.300': '5分待機で自動解放',
    'loader.idle.-1': '常にメモリに保持（自動解放しない）',
    'loader.mmprojLabel': 'ローカルビジョンプロジェクター (mmproj・画像翻訳用)',
    'loader.mmprojAuto': '自動検出（画像翻訳時のみ接続・RAM節約）',
    'loader.mmprojOff': '使用しない（テキスト専用）',
    'loader.mmprojHint': 'ローカル画面画像翻訳(OCR)時にビジョンGGUFモデルと対応するmmproj-*.ggufを自動接続します。',
    'loader.maxMemLabel': '大型モデル最大メモリ最適化（自動OOM復旧）',
    'loader.maxMemDesc': '空きRAMに応じてKV圧縮・バッチ制限・部分オフロード・CPU mmapフォールバックを自動適用し、最大サイズのモデルを安定ロードします。',
    'home.mountedPacks': 'ワークスペース',
    'home.edit': '並び替え',
    'home.done': '完了',
    'home.packVault': 'アプリ管理',
    'home.system': 'システム',
    'home.deviceStatus': '端末ステータス',
  },
  zh: {
    brand: 'Rona AI',
    'nav.home': '主页',
    'nav.settings': '设置',
    'nav.back': '返回',
    'nav.more': '更多',
    'nav.apps': '应用管理',
    'nav.workspace': '工作区',
    'app.home': 'Rona AI',
    'app.risu': 'RisuAI',
    'app.chat': '聊天',
    'app.group': '群聊',
    'app.ltm': '记忆',
    'app.image': '图库',
    'app.webui': 'Web 工作台',
    'app.workshop': '工坊',
    'app.rpgmaker': '游戏',
    'app.locale': '乱码修复',
    'app.media': '媒体',
    'app.presets': '预设',
    'app.settings': '设置',
    'app.pack': '应用',
    'theme.system': '跟随系统',
    'theme.light': '浅色',
    'theme.dark': '深色',
    'theme.switchAria': '切换主题',
    'lang.label': '应用语言',
    'lang.hint': '界面显示语言',
    'settings.title': '设置',
    'settings.subtitle': '管理模型连接与应用环境',
    'settings.collapseAll': '全部折叠',
    'settings.expandAll': '全部展开',
    'settings.tab.inference': '模型',
    'settings.tab.system': '常规',
    'settings.tab.advanced': '高级',
    'settings.tab.general': '常规',
    'settings.tab.ai_engine': 'AI 引擎',
    'settings.tab.image': '图像',
    'settings.tab.memory_rag': '记忆 · RAG',
    'settings.tab.data_backup': '数据 · 备份',
    'settings.systemPrefs.title': '基本设置',
    'settings.themeLabel': '主题',
    'settings.defaultUserLabel': '默认用户名',
    'settings.rememberTokensTitle': '在设备上保存 API 密钥',
    'settings.rememberTokensDesc': '关闭后，退出应用时自动清除密钥。',
    'persona.sectionTitle': '我的人设管理',
    'persona.activeLabel': '当前使用',
    'persona.newBtn': '新建人设',
    'persona.cancelEdit': '取消编辑',
    'persona.nameLabel': '人设名称 ({{user}})',
    'persona.namePlaceholder': '例如：林轩、旅人、侦探',
    'persona.memoLabel': '区分备注（仅界面显示 · 不发送给 AI）',
    'persona.memoPlaceholder': '例如：奇幻世界、现代剧情',
    'persona.descLabel': '外貌 · 性格 · 背景设定',
    'persona.descPlaceholder': '输入供角色参考的外貌、职业、性格与背景信息。',
    'persona.saveNew': '添加人设',
    'persona.saveEdit': '保存修改',
    'persona.savedList': '已保存人设',
    'persona.inUse': '使用中',
    'persona.selectBtn': '选用',
    'persona.editBtn': '编辑',
    'persona.deleteBtn': '删除',
    'persona.syncedNote': '与 1对1 聊天、群聊及长期记忆 (LTM) 实时同步。',
    'loader.idleUnloadLabel': '本地模型空闲自动卸载',
    'loader.idleUnloadDesc': '仅选择或空闲时自动释放内存，再次输入或翻译时自动重新加载。',
    'loader.idle.0': '请求完成后立即释放',
    'loader.idle.30': '空闲 30 秒后自动释放',
    'loader.idle.60': '空闲 1 分钟后自动释放（推荐）',
    'loader.idle.180': '空闲 3 分钟后自动释放',
    'loader.idle.300': '空闲 5 分钟后自动释放',
    'loader.idle.-1': '常驻内存（不自动卸载）',
    'loader.mmprojLabel': '本地视觉投影器 (mmproj · 图像翻译)',
    'loader.mmprojAuto': '自动检测（仅视觉/图像翻译时挂载 · 节省内存）',
    'loader.mmprojOff': '禁用（仅纯文本）',
    'loader.mmprojHint': '本地屏幕图像翻译 (OCR) 时自动将匹配的 mmproj-*.gguf 连接到视觉 GGUF 模型。',
    'loader.maxMemLabel': '超大模型最大内存优化（自动 OOM 恢复）',
    'loader.maxMemDesc': '根据设备可用内存动态启用 KV 压缩、批次限制、部分卸载与 CPU mmap 回退，稳定加载更大模型。',
    'home.mountedPacks': '工作区',
    'home.edit': '排序',
    'home.done': '完成',
    'home.packVault': '应用管理',
    'home.system': '系统',
    'home.deviceStatus': '设备状态',
  },
  fr: {
    brand: 'Rona AI',
    'nav.home': 'Accueil',
    'nav.settings': 'Paramètres',
    'nav.back': 'Retour',
    'nav.more': 'Plus',
    'nav.apps': 'Modules',
    'nav.workspace': 'Espace',
    'app.home': 'Rona AI',
    'app.risu': 'RisuAI',
    'app.chat': 'Chat',
    'app.group': 'Groupe',
    'app.ltm': 'Mémoire',
    'app.image': 'Galerie',
    'app.webui': 'Web Studio',
    'app.workshop': 'Atelier',
    'app.rpgmaker': 'Jeux',
    'app.locale': 'Locale',
    'app.media': 'Médias',
    'app.presets': 'Préréglages',
    'app.settings': 'Paramètres',
    'app.pack': 'Module',
    'theme.system': 'Système',
    'theme.light': 'Clair',
    'theme.dark': 'Sombre',
    'theme.switchAria': 'Changer de thème',
    'lang.label': "Langue de l'application",
    'lang.hint': "Langue d'affichage de l'interface",
    'settings.title': 'Paramètres',
    'settings.subtitle': 'Gérer les modèles, API et préférences',
    'settings.collapseAll': 'Tout réduire',
    'settings.expandAll': 'Tout développer',
    'settings.tab.inference': 'Modèles',
    'settings.tab.system': 'Général',
    'settings.tab.advanced': 'Avancé',
    'settings.tab.general': 'Général',
    'settings.tab.ai_engine': 'Moteur IA',
    'settings.tab.image': 'Image',
    'settings.tab.memory_rag': 'Mémoire · RAG',
    'settings.tab.data_backup': 'Données · Sauvegarde',
    'settings.systemPrefs.title': 'Général',
    'settings.themeLabel': 'Thème',
    'settings.defaultUserLabel': "Nom d'utilisateur par défaut",
    'settings.rememberTokensTitle': "Mémoriser les clés API sur l'appareil",
    'settings.rememberTokensDesc': 'Si désactivé, les clés API sont effacées à la fermeture.',
    'persona.sectionTitle': 'Mes Personas',
    'persona.activeLabel': 'Actif',
    'persona.newBtn': 'Nouveau persona',
    'persona.cancelEdit': 'Annuler',
    'persona.nameLabel': 'Nom du persona ({{user}})',
    'persona.namePlaceholder': 'Ex. : Alex, Voyageur, Détective',
    'persona.memoLabel': 'Mémo (UI uniquement · jamais envoyé à l’IA)',
    'persona.memoPlaceholder': 'Ex. : Fantasy, Moderne',
    'persona.descLabel': 'Apparence, personnalité et contexte',
    'persona.descPlaceholder': 'Décrivez votre apparence, rôle, caractère ou histoire pour les personnages.',
    'persona.saveNew': 'Ajouter le persona',
    'persona.saveEdit': 'Enregistrer',
    'persona.savedList': 'Personas enregistrés',
    'persona.inUse': 'Actif',
    'persona.selectBtn': 'Utiliser',
    'persona.editBtn': 'Modifier',
    'persona.deleteBtn': 'Supprimer',
    'persona.syncedNote': 'Synchronisé en temps réel avec le Chat 1:1, le Chat de Groupe et la Mémoire (LTM).',
    'loader.idleUnloadLabel': 'Déchargement auto. des modèles locaux',
    'loader.idleUnloadDesc': 'Libère la RAM automatiquement en veille et recharge dès le prochain message ou traduction.',
    'loader.idle.0': 'Décharger immédiatement après réponse',
    'loader.idle.30': 'Décharger après 30 s d’inactivité',
    'loader.idle.60': 'Décharger après 1 min (Recommandé)',
    'loader.idle.180': 'Décharger après 3 min d’inactivité',
    'loader.idle.300': 'Décharger après 5 min d’inactivité',
    'loader.idle.-1': 'Garder en RAM (Jamais décharger)',
    'loader.mmprojLabel': 'Projecteur Vision local (mmproj · Traduction d’image)',
    'loader.mmprojAuto': 'Auto-détection (actif seulement en Vision/OCR · économise la RAM)',
    'loader.mmprojOff': 'Désactivé (Texte seul)',
    'loader.mmprojHint': 'Associe automatiquement le fichier mmproj-*.gguf correspondant à votre modèle GGUF Vision pour la traduction d’écran hors ligne.',
    'loader.maxMemLabel': 'Optimisation RAM max. grands modèles (Récupération OOM)',
    'loader.maxMemDesc': 'Adapte automatiquement le cache KV, la taille de lot, le déchargement partiel et le repli CPU mmap pour charger des modèles plus volumineux.',
    'home.mountedPacks': 'Espace',
    'home.edit': 'Trier',
    'home.done': 'Terminé',
    'home.packVault': 'Modules',
    'home.system': 'Système',
    'home.deviceStatus': "État de l'appareil",
  },
};

export function tr(key: I18nKey, lang: AppLanguage = currentAppLanguage): string {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.ko[key] || key;
}

export function useI18n(): {
  lang: AppLanguage;
  t: (key: I18nKey) => string;
} {
  const lang = useAppLanguage();
  return {
    lang,
    t: (key: I18nKey) => tr(key, lang),
  };
}

export type TargetLanguageName = '한국어' | 'English' | '日本語' | '中文' | 'Français';

export function appLanguageToTargetName(lang?: AppLanguage): TargetLanguageName {
  switch (normalizeAppLanguage(lang)) {
    case 'en':
      return 'English';
    case 'ja':
      return '日本語';
    case 'zh':
      return '中文';
    case 'fr':
      return 'Français';
    default:
      return '한국어';
  }
}

export function resolveTranslationTargetLang(
  selected: string | undefined,
  appLang?: AppLanguage
): string {
  const trimmed = (selected || '').trim();
  if (!trimmed || trimmed === 'auto') {
    return appLanguageToTargetName(appLang);
  }
  return trimmed;
}
