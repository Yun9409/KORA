import React, { memo, useEffect, useState } from 'react';
import {
  Cpu,
  Home,
  Monitor,
  Moon,
  PackagePlus,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, AppThemeMode, MlKitGenAiSettings } from '../types/studio';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import {
  subscribeMlKitCapabilities,
  type MlKitCapabilitiesSnapshot,
} from '../utils/mlKitGenAiService';
import { isNativeAndroidApp } from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { useI18n } from '../utils/i18n';
import { CartridgeIcon } from './CartridgeIcon';
import { type SettingsSectionTab } from './EngineSettingsView';
import { KoraLogo } from './KoraLogo';

export interface WorkspaceBadgeMeta {
  bg: string;
  meta: string;
}

export function getWorkspaceBadgeMeta(
  kind: KoraCartridge['kind'],
  fallbackAccent?: string
): WorkspaceBadgeMeta {
  switch (kind) {
    case 'builtin_risu':
      return { bg: '#4285F4', meta: '캐릭터 채팅' };
    case 'builtin_aicore':
      return { bg: '#0284C7', meta: '온디바이스 AI' };
    case 'builtin_model_hub':
      return { bg: '#EC4899', meta: 'HF · Civitai' };
    case 'builtin_presets':
      return { bg: '#0D9488', meta: '프롬프트 · 샘플링' };
    case 'builtin_agents':
      return { bg: '#7C3AED', meta: '에이전트 · 스킬' };
    case 'builtin_chat':
      return { bg: '#EA4335', meta: '1:1 대화' };
    case 'builtin_sd_studio':
      return { bg: '#29B6F6', meta: '이미지 생성' };
    case 'builtin_image':
      return { bg: '#1A73E8', meta: '보관함' };
    case 'builtin_webui':
      return { bg: '#00897B', meta: '원격 WebUI' };
    case 'builtin_workshop':
      return { bg: '#E5A00D', meta: '캐릭터 제작' };
    case 'builtin_group':
      return { bg: '#1E8E3E', meta: '다중 대화' };
    case 'builtin_ltm':
      return { bg: '#8430CE', meta: '기억 그래프' };
    case 'builtin_rpgmaker':
      return { bg: '#188038', meta: '플레이어' };
    case 'builtin_locale':
      return { bg: '#D93025', meta: '인코딩 복구' };
    case 'builtin_media':
      return { bg: '#E11D48', meta: '미디어 · 자막' };
    default:
      return { bg: fallbackAccent || '#4285F4', meta: '커스텀 앱' };
  }
}

export function isCartridgeTabActive(
  pack: KoraCartridge,
  activeTab: AppTab,
  activePackId: string | null
): boolean {
  switch (pack.kind) {
    case 'builtin_risu':
      return activeTab === 'risu';
    case 'builtin_aicore':
      return activeTab === 'aicore';
    case 'builtin_model_hub':
      return activeTab === 'model_hub';
    case 'builtin_presets':
      return activeTab === 'presets';
    case 'builtin_agents':
      return activeTab === 'agents';
    case 'builtin_chat':
      return activeTab === 'chat';
    case 'builtin_image':
      return activeTab === 'image';
    case 'builtin_sd_studio':
      return activeTab === 'sd_studio';
    case 'builtin_webui':
      return activeTab === 'webui';
    case 'builtin_workshop':
      return activeTab === 'workshop';
    case 'builtin_group':
      return activeTab === 'group';
    case 'builtin_ltm':
      return activeTab === 'ltm';
    case 'builtin_rpgmaker':
      return activeTab === 'rpgmaker';
    case 'builtin_locale':
      return activeTab === 'locale';
    case 'builtin_media':
      return activeTab === 'media';
    case 'custom_endpoint':
    case 'custom_webapp':
      return activeTab === 'pack' && activePackId === pack.id;
    default:
      return false;
  }
}

interface NavigationDrawerProps {
  open: boolean;
  activeTab: AppTab;
  activePackId: string | null;
  cartridges: KoraCartridge[];
  theme: AppThemeMode;
  mlKitGenAi?: MlKitGenAiSettings;
  presetSummary?: string;
  onClose: () => void;
  onSelectHome: () => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onOpenSettings: (section: SettingsSectionTab) => void;
  onOpenVault: () => void;
  onCycleTheme: () => void;
}

/**
 * Google AI Edge Gallery inspired Material 3 slide-over navigation drawer.
 */
export const NavigationDrawer: React.FC<NavigationDrawerProps> = memo(
  ({
    open,
    activeTab,
    activePackId,
    cartridges,
    theme,
    mlKitGenAi,
    presetSummary,
    onClose,
    onSelectHome,
    onLaunchCartridge,
    onOpenSettings,
    onOpenVault,
    onCycleTheme,
  }) => {
    const { t } = useI18n();
    useOverlayBackHandler(open, onClose);
    const [mlKitSnap, setMlKitSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
    useEffect(() => subscribeMlKitCapabilities(setMlKitSnap), []);

    const aiCoreCfg = mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
    const aiCoreEnabledCount =
      aiCoreCfg.enabled === false ? 0 : Math.max(0, 10 - (aiCoreCfg.disabledFeatures || []).length);
    const aiCoreReadyCount = mlKitSnap?.checked
      ? Object.values(mlKitSnap.features).filter((f) => f.status === 'available').length
      : 0;
    const aiCoreDrawerSubtitle =
      aiCoreCfg.enabled === false
        ? '온디바이스 AI · 꺼짐'
        : isNativeAndroidApp() && mlKitSnap?.checked
          ? `활성 ${aiCoreEnabledCount}/10 · 준비 ${aiCoreReadyCount}개`
          : `활성 ${aiCoreEnabledCount}/10 · 온디바이스`;

    const themeLabel =
      theme === 'system'
        ? t('theme.system')
        : theme === 'light'
          ? t('theme.light')
          : t('theme.dark');

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            key="kora-nav-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/55 flex"
          >
            <motion.aside
              key="kora-nav-drawer"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
              aria-label="전체 메뉴"
              className="kora-drawer w-[312px] max-w-[86vw] h-full flex flex-col pt-[var(--safe-top)] pb-[max(1.25rem,var(--safe-bottom))]"
            >
              {/* Drawer Header */}
              <div className="h-[56px] px-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <KoraLogo size={26} variant="badge" className="shrink-0" />
                  <span className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-[#E3E3E3]">
                    {t('brand')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="메뉴 닫기"
                  className="kora-press touch-target -mr-1.5 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#C4C7C5] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/[0.06]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pb-4 space-y-5">
                {/* 2-Column Utility Tiles (Edge Gallery Drawer Style) */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings('general');
                    }}
                    className="kora-press kora-glass-tile rounded-2xl p-3 text-left flex flex-col gap-2.5 transition-colors"
                  >
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: '#4285F4' }}
                    >
                      <Settings className="w-[18px] h-[18px]" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        {t('nav.settings')}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] line-clamp-2 leading-snug">
                        앱 환경 및 API 관리
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings('ai_engine');
                    }}
                    className="kora-press kora-glass-tile rounded-2xl p-3 text-left flex flex-col gap-2.5 transition-colors"
                  >
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: '#1E8E3E' }}
                    >
                      <Cpu className="w-[18px] h-[18px]" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        모델
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] line-clamp-2 leading-snug">
                        로컬 모델 및 허브 관리
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenVault();
                    }}
                    className="kora-press kora-glass-tile rounded-2xl p-3 text-left flex flex-col gap-2.5 transition-colors"
                  >
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: '#EA4335' }}
                    >
                      <PackagePlus className="w-[18px] h-[18px]" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        {t('nav.apps')}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] line-clamp-2 leading-snug">
                        워크스페이스 추가·관리
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={onCycleTheme}
                    className="kora-press kora-glass-tile rounded-2xl p-3 text-left flex flex-col gap-2.5 transition-colors"
                  >
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: '#E5A00D' }}
                    >
                      {theme === 'system' ? (
                        <Monitor className="w-[18px] h-[18px]" />
                      ) : theme === 'light' ? (
                        <Sun className="w-[18px] h-[18px]" />
                      ) : (
                        <Moon className="w-[18px] h-[18px]" />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        테마
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] truncate">
                        {themeLabel}
                      </p>
                    </div>
                  </button>
                </div>

                {/* All Workspaces */}
                <div className="space-y-1.5">
                  <p className="px-2 text-[11px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    {t('nav.workspace')}
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectHome();
                    }}
                    aria-current={activeTab === 'home' ? 'page' : undefined}
                    className={`kora-press w-full min-h-[48px] px-3 py-2 rounded-2xl flex items-center gap-3 text-left transition-colors ${
                      activeTab === 'home'
                        ? 'kora-glass-pill bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                        : 'text-slate-800 dark:text-[#E3E3E3] hover:bg-[var(--kora-surface-1)]'
                    }`}
                  >
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: '#5F6368' }}
                    >
                      <Home className="w-[18px] h-[18px]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold truncate">{t('nav.home')}</p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] truncate">
                        전체 워크스페이스 보기
                      </p>
                    </div>
                  </button>

                  {cartridges.map((pack) => {
                    const active = isCartridgeTabActive(pack, activeTab, activePackId);
                    const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onLaunchCartridge(pack);
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={`kora-press w-full min-h-[48px] px-3 py-2 rounded-2xl flex items-center gap-3 text-left transition-colors ${
                          active
                            ? 'kora-glass-pill bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                            : 'text-slate-800 dark:text-[#E3E3E3] hover:bg-[var(--kora-surface-1)]'
                        }`}
                      >
                        <span
                          className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                          style={{ backgroundColor: badge.bg }}
                        >
                          <CartridgeIcon icon={pack.icon} className="w-[18px] h-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold truncate">{pack.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] truncate tabular-nums">
                            {pack.kind === 'builtin_aicore'
                              ? aiCoreDrawerSubtitle
                              : pack.kind === 'builtin_presets' && presetSummary
                                ? presetSummary
                                : pack.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
