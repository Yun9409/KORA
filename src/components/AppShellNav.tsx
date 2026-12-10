import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Home,
  Images,
  LayoutGrid,
  MessageSquare,
  PackagePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab } from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { useI18n } from '../utils/i18n';
import {
  getLocalEngineActivitySnapshot,
  subscribeLocalEngineActivity,
  type LocalEngineActivitySnapshot,
} from '../utils/onDeviceLifecycle';
import { CartridgeIcon } from './CartridgeIcon';
import { KoraLogo } from './KoraLogo';

export function isCartridgeTabActive(
  pack: KoraCartridge,
  activeTab: AppTab,
  activePackId: string | null
): boolean {
  switch (pack.kind) {
    case 'builtin_risu':
      return activeTab === 'risu';
    case 'builtin_chat':
      return activeTab === 'chat';
    case 'builtin_image':
      return activeTab === 'image';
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
    case 'custom_endpoint':
    case 'custom_webapp':
      return activeTab === 'pack' && activePackId === pack.id;
    default:
      return false;
  }
}

interface EngineStatusBadgeProps {
  onOpenSettings: () => void;
}

/**
 * Isolated local-engine activity indicator that subscribes directly without re-rendering App.
 */
export const EngineStatusBadge: React.FC<EngineStatusBadgeProps> = memo(
  ({ onOpenSettings }) => {
    const [activity, setActivity] = useState<LocalEngineActivitySnapshot>(() =>
      getLocalEngineActivitySnapshot()
    );

    useEffect(() => {
      return subscribeLocalEngineActivity((snap) => setActivity(snap));
    }, []);

    if (!activity.busy) return null;

    return (
      <button
        type="button"
        onClick={onOpenSettings}
        className="kora-badge-accent kora-press min-h-[34px] px-2.5 max-w-[170px] sm:max-w-[220px] whitespace-nowrap shrink-0"
        title={activity.label || '로컬 엔진 실행 중'}
      >
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-400" />
        </span>
        <span className="truncate text-[11px] font-semibold">
          {activity.label || '실행 중'}
        </span>
      </button>
    );
  }
);

interface DesktopSideRailProps {
  activeTab: AppTab;
  activePackId: string | null;
  mountedPacks: KoraCartridge[];
  hidden?: boolean;
  onSelectTab: (tab: AppTab) => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
}

export const DesktopSideRail: React.FC<DesktopSideRailProps> = memo(
  ({
    activeTab,
    activePackId,
    mountedPacks,
    hidden = false,
    onSelectTab,
    onLaunchCartridge,
    onOpenVault,
    onOpenSettings,
  }) => {
    const { t } = useI18n();
    const [expanded, setExpanded] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
    );

    if (hidden) return null;

    const settingsActive = activeTab === 'settings' || activeTab === 'models';

    return (
      <aside
        aria-label="주 내비게이션"
        className={`kora-rail hidden md:flex flex-col shrink-0 z-20 pt-[var(--safe-top)] pb-[var(--safe-bottom)] transition-[width] duration-200 ease-out ${
          expanded ? 'w-[216px]' : 'w-[68px]'
        }`}
      >
        {/* Rail Header: Brand + Collapse Toggle */}
        <div
          className={`h-[52px] flex items-center shrink-0 border-b border-slate-200/70 dark:border-white/[0.08] ${
            expanded ? 'justify-between px-3.5' : 'justify-center px-2'
          }`}
        >
          {expanded && (
            <button
              type="button"
              onClick={() => onSelectTab('home')}
              className="flex items-center gap-2.5 min-w-0 min-h-[40px] rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <KoraLogo size={26} variant="badge" className="shrink-0" />
              <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {t('brand')}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="kora-press min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]"
            aria-label={expanded ? '사이드바 접기' : '사이드바 펼치기'}
            title={expanded ? '사이드바 접기' : '사이드바 펼치기'}
          >
            {expanded ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Scrollable Workspace Links */}
        <nav className="no-scrollbar flex-1 overflow-y-auto px-2 py-2.5 space-y-1">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            aria-current={activeTab === 'home' ? 'page' : undefined}
            title={expanded ? undefined : t('nav.home')}
            className={`kora-press w-full min-h-[44px] rounded-xl flex items-center gap-3 transition-colors ${
              expanded ? 'px-3 justify-start' : 'px-0 justify-center'
            } ${
              activeTab === 'home'
                ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold border border-indigo-500/25'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <Home className="w-[18px] h-[18px] shrink-0" />
            {expanded && (
              <span className="text-[13px] truncate">{t('nav.home')}</span>
            )}
          </button>

          {mountedPacks.length > 0 && (
            <div className="my-2 border-t border-slate-200/70 dark:border-white/[0.06]" />
          )}

          {mountedPacks.map((pack) => {
            const active = isCartridgeTabActive(pack, activeTab, activePackId);
            return (
              <button
                key={pack.id}
                type="button"
                onClick={() => onLaunchCartridge(pack)}
                aria-current={active ? 'page' : undefined}
                title={expanded ? undefined : pack.name}
                className={`kora-press w-full min-h-[44px] rounded-xl flex items-center gap-3 transition-colors ${
                  expanded ? 'px-3 justify-start' : 'px-0 justify-center'
                } ${
                  active
                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold border border-indigo-500/25'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                <CartridgeIcon
                  icon={pack.icon}
                  className="w-[18px] h-[18px] shrink-0"
                />
                {expanded && (
                  <span className="text-[13px] truncate">{pack.name}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Pinned Footer: Apps Manager & Settings */}
        <div className="shrink-0 px-2 py-2.5 border-t border-slate-200/70 dark:border-white/[0.08] space-y-1">
          <button
            type="button"
            onClick={onOpenVault}
            title={expanded ? undefined : t('nav.apps')}
            className={`kora-press w-full min-h-[44px] rounded-xl flex items-center gap-3 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] transition-colors ${
              expanded ? 'px-3 justify-start' : 'px-0 justify-center'
            }`}
          >
            <PackagePlus className="w-[18px] h-[18px] shrink-0" />
            {expanded && (
              <span className="text-[13px] truncate">{t('nav.apps')}</span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-current={settingsActive ? 'page' : undefined}
            title={expanded ? undefined : t('nav.settings')}
            className={`kora-press w-full min-h-[44px] rounded-xl flex items-center gap-3 transition-colors ${
              expanded ? 'px-3 justify-start' : 'px-0 justify-center'
            } ${
              settingsActive
                ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold border border-indigo-500/25'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <Settings className="w-[18px] h-[18px] shrink-0" />
            {expanded && (
              <span className="text-[13px] truncate">{t('nav.settings')}</span>
            )}
          </button>
        </div>
      </aside>
    );
  }
);

interface MobileBottomNavProps {
  activeTab: AppTab;
  hasRisuMounted: boolean;
  moreOpen: boolean;
  hidden?: boolean;
  onSelectTab: (tab: AppTab) => void;
  onToggleMore: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = memo(
  ({
    activeTab,
    hasRisuMounted,
    moreOpen,
    hidden = false,
    onSelectTab,
    onToggleMore,
  }) => {
    const { t } = useI18n();

    if (hidden) return null;

    const primaryChatTab: AppTab = hasRisuMounted ? 'risu' : 'chat';
    const primaryChatLabel = hasRisuMounted ? t('app.risu') : t('app.chat');
    const isPrimaryChatActive = activeTab === primaryChatTab;
    const isMoreSectionActive =
      moreOpen ||
      (activeTab !== 'home' &&
        activeTab !== primaryChatTab &&
        activeTab !== 'workshop' &&
        activeTab !== 'image');

    const items: Array<{
      id: string;
      label: string;
      active: boolean;
      icon: React.ReactNode;
      onClick: () => void;
    }> = [
      {
        id: 'home',
        label: t('nav.home'),
        active: activeTab === 'home' && !moreOpen,
        icon: <Home className="w-[19px] h-[19px]" />,
        onClick: () => onSelectTab('home'),
      },
      {
        id: 'primary-chat',
        label: primaryChatLabel,
        active: isPrimaryChatActive && !moreOpen,
        icon: <MessageSquare className="w-[19px] h-[19px]" />,
        onClick: () => onSelectTab(primaryChatTab),
      },
      {
        id: 'workshop',
        label: t('app.workshop'),
        active: activeTab === 'workshop' && !moreOpen,
        icon: <BookOpen className="w-[19px] h-[19px]" />,
        onClick: () => onSelectTab('workshop'),
      },
      {
        id: 'image',
        label: t('app.image'),
        active: activeTab === 'image' && !moreOpen,
        icon: <Images className="w-[19px] h-[19px]" />,
        onClick: () => onSelectTab('image'),
      },
      {
        id: 'more',
        label: t('nav.more'),
        active: isMoreSectionActive,
        icon: <LayoutGrid className="w-[19px] h-[19px]" />,
        onClick: onToggleMore,
      },
    ];

    return (
      <nav
        aria-label="하단 내비게이션"
        className="kora-bottom-nav md:hidden shrink-0 z-30 pb-[var(--safe-bottom)] pl-[var(--safe-left)] pr-[var(--safe-right)]"
      >
        <div className="grid grid-cols-5 items-center min-h-[56px] px-1">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.active && item.id !== 'more' ? 'page' : undefined}
              aria-expanded={item.id === 'more' ? moreOpen : undefined}
              className={`kora-press min-h-[48px] px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                item.active
                  ? 'text-[var(--kora-accent-text)] font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span
                className={`px-2.5 py-0.5 rounded-full transition-colors ${
                  item.active ? 'bg-[var(--kora-accent-soft)]' : ''
                }`}
              >
                {item.icon}
              </span>
              <span className="text-[10px] leading-tight truncate max-w-full">
                {item.label}
              </span>
            </button>
          ))}
        </div>
      </nav>
    );
  }
);

interface MoreNavSheetProps {
  open: boolean;
  activeTab: AppTab;
  activePackId: string | null;
  cartridges: KoraCartridge[];
  hasRisuMounted: boolean;
  onClose: () => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
}

export const MoreNavSheet: React.FC<MoreNavSheetProps> = memo(
  ({
    open,
    activeTab,
    activePackId,
    cartridges,
    hasRisuMounted,
    onClose,
    onLaunchCartridge,
    onOpenVault,
    onOpenSettings,
  }) => {
    const { t } = useI18n();
    useOverlayBackHandler(open, onClose);

    const primaryKinds = useMemo(() => {
      const set = new Set<string>(['builtin_workshop', 'builtin_image']);
      set.add(hasRisuMounted ? 'builtin_risu' : 'builtin_chat');
      return set;
    }, [hasRisuMounted]);

    const secondaryCartridges = useMemo(
      () => cartridges.filter((c) => !primaryKinds.has(c.kind)),
      [cartridges, primaryKinds]
    );

    const settingsActive = activeTab === 'settings' || activeTab === 'models';

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            key="more-nav-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center md:hidden"
          >
            <motion.div
              key="more-nav-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
              className="kora-sheet w-full rounded-t-3xl max-h-[82dvh] flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
            >
              {/* Grab handle */}
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" />
              </div>

              {/* Sheet Header */}
              <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-200/70 dark:border-white/[0.08] shrink-0">
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('nav.more')}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="닫기"
                  className="kora-press touch-target -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 3-Column App Grid */}
              <div className="overflow-y-auto px-4 py-4">
                <div className="grid grid-cols-3 gap-2.5">
                  {secondaryCartridges.map((pack) => {
                    const active = isCartridgeTabActive(
                      pack,
                      activeTab,
                      activePackId
                    );
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onLaunchCartridge(pack);
                        }}
                        style={
                          { '--pack-accent': pack.accent } as React.CSSProperties
                        }
                        className={`kora-press min-h-[76px] p-3 rounded-2xl border flex flex-col items-center justify-center gap-2 text-center transition-colors ${
                          active
                            ? 'bg-[var(--kora-accent-soft)] border-indigo-500/40 text-[var(--kora-accent-text)]'
                            : 'kora-glass-tile text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="kora-module-icon-box w-9 h-9 rounded-xl border flex items-center justify-center shrink-0">
                          <CartridgeIcon
                            icon={pack.icon}
                            className="w-[18px] h-[18px]"
                          />
                        </div>
                        <span className="text-xs font-semibold truncate max-w-full">
                          {pack.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-4 pt-2 border-t border-slate-200/70 dark:border-white/[0.08] grid grid-cols-2 gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenVault();
                  }}
                  className="kora-btn-glass min-h-[46px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2"
                >
                  <PackagePlus className="w-4 h-4 text-[var(--kora-accent-text)]" />
                  {t('nav.apps')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className={`min-h-[46px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 ${
                    settingsActive
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <Settings className="w-4 h-4" />
                  {t('nav.settings')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
