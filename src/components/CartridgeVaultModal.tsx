import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  ExternalLink,
  FolderPlus,
  Gamepad2,
  Globe,
  Package,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CartridgeIconKey, KoraCartridge } from '../types/cartridge';
import {
  exportCartridgeToFile,
  importCartridgeFile,
} from '../utils/cartridgeStore';
import { normalizeUrl } from '../utils/localBackends';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type ComponentUpdateProgress,
  type PcRuntimeStatus,
} from '../utils/nativeBridge';
import { CartridgeIcon } from './CartridgeIcon';

interface CartridgeVaultModalProps {
  open: boolean;
  cartridges: KoraCartridge[];
  onClose: () => void;
  onToggleMount: (id: string) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
  onRestoreBuiltinLayla?: () => void;
}

type VaultTab = 'shelf' | 'create' | 'import';

const ACCENT_SWATCHES = [
  '#388BFF',
  '#10DFA0',
  '#FACC15',
  '#FF4757',
  '#F238EC',
  '#7268FF',
  '#78E028',
  '#0CD4F0',
  '#FF7024',
  '#F448A4',
];

const ICON_OPTIONS: Array<{ key: CartridgeIconKey; label: string }> = [
  { key: 'globe', label: '웹' },
  { key: 'sparkles', label: '생성' },
  { key: 'layers', label: '채팅' },
  { key: 'image', label: '이미지' },
  { key: 'book', label: '공방' },
  { key: 'wand', label: '도구' },
  { key: 'terminal', label: '터미널' },
  { key: 'box', label: '팩' },
];

export const CartridgeVaultModal: React.FC<CartridgeVaultModalProps> = ({
  open,
  cartridges,
  onClose,
  onToggleMount,
  onAddCartridge,
  onDeleteCartridge,
  onRestoreBuiltinLayla,
}) => {
  const [tab, setTab] = useState<VaultTab>('shelf');
  const [editingPackId, setEditingPackId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [icon, setIcon] = useState<CartridgeIconKey>('globe');
  const [accent, setAccent] = useState('#0CD4F0');
  const [openInNativeBrowser, setOpenInNativeBrowser] = useState(true);
  const [desktopMode, setDesktopMode] = useState(true);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAndroid = isNativeAndroidApp();
  const [pcRuntime, setPcRuntime] = useState<PcRuntimeStatus | null>(null);
  const [pcRuntimeLoading, setPcRuntimeLoading] = useState(false);
  const [pcDownloading, setPcDownloading] = useState(false);
  const [pcProgress, setPcProgress] = useState<ComponentUpdateProgress | null>(null);

  const refreshPcRuntime = useCallback(async () => {
    if (!isAndroid) return;
    setPcRuntimeLoading(true);
    try {
      const res = await KoraOnDevice.getPcRuntimeStatus();
      setPcRuntime(res);
    } catch {
      // ignore on unsupported WebView
    } finally {
      setPcRuntimeLoading(false);
    }
  }, [isAndroid]);

  useEffect(() => {
    if (open && isAndroid) {
      void refreshPcRuntime();
    }
  }, [open, isAndroid, refreshPcRuntime]);

  useEffect(() => {
    if (!pcDownloading || !isAndroid) return;
    const timer = window.setInterval(() => {
      KoraOnDevice.getComponentUpdateProgress()
        .then((p) => setPcProgress(p))
        .catch(() => {});
    }, 500);
    return () => window.clearInterval(timer);
  }, [pcDownloading, isAndroid]);

  const handleInstallPcRuntime = async () => {
    if (!isAndroid) return;
    const releasesUrl =
      pcRuntime?.releasesUrl || 'https://github.com/utkarshdalal/GameNative/releases';
    const downloadUrl = pcRuntime?.downloadUrl || '';
    if (!downloadUrl.toLowerCase().endsWith('.apk')) {
      window.open(releasesUrl, '_blank', 'noopener,noreferrer');
      setNotice(
        'GameNative GitHub 릴리스 페이지를 열었습니다. 최신 APK를 설치한 뒤 [상태 새로고침]을 눌러 주세요.'
      );
      return;
    }
    setErrorMsg(null);
    setNotice(null);
    setPcDownloading(true);
    setPcProgress({
      active: true,
      stage: 'downloading',
      component: 'GameNative (PC 게임 런타임)',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: (pcRuntime?.approxSizeMb || 120) * 1024 * 1024,
      message: 'GameNative APK 다운로드 준비 중...',
    });
    try {
      const apkFileName =
        downloadUrl.split('/').pop()?.split('?')[0]?.trim() ||
        'gamenative-latest.apk';
      const res = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl: downloadUrl,
        fileName: apkFileName.endsWith('.apk') ? apkFileName : 'gamenative-latest.apk',
        componentName: pcRuntime?.recommendedVersion || 'GameNative',
      });
      if (res.needsInstallPermission) {
        setNotice('알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.');
      } else {
        setNotice('GameNative 설치 화면이 열렸습니다. 설치 완료 후 [상태 새로고침]을 눌러 주세요.');
      }
      window.setTimeout(() => void refreshPcRuntime(), 2500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GameNative APK 다운로드에 실패했습니다.');
    } finally {
      setPcDownloading(false);
    }
  };

  useOverlayBackHandler(open, onClose);

  const mountedCount = cartridges.filter((c) => c.mounted).length;

  const handleCreateEndpointPack = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const cleanName = name.trim();
    const normalized = normalizeUrl(endpointUrl);
    if (!cleanName) {
      setErrorMsg('팩 이름을 입력해 주세요.');
      return;
    }
    if (!normalized) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 엔드포인트 주소를 입력해 주세요.');
      return;
    }
    try {
      if (typeof window !== 'undefined' && new URL(normalized).origin === window.location.origin) {
        setErrorMsg('앱 내부 오리진은 외부 엔드포인트 팩으로 등록할 수 없습니다.');
        return;
      }
    } catch {
      setErrorMsg('올바른 엔드포인트 주소를 입력해 주세요.');
      return;
    }

    const hostLabel = normalized.replace(/^https?:\/\//, '').split('/')[0];
    const existingPack = editingPackId
      ? cartridges.find((c) => c.id === editingPackId && !c.builtin)
      : undefined;
    const pack: KoraCartridge = {
      id: existingPack ? existingPack.id : `pack-ep-${Date.now()}`,
      name: cleanName,
      subtitle: subtitle.trim() || hostLabel,
      version: existingPack?.version || '1.0',
      author: existingPack?.author || '사용자',
      kind: 'custom_endpoint',
      icon,
      accent,
      mounted: existingPack ? existingPack.mounted : true,
      builtin: false,
      endpointUrl: normalized,
      openInNativeBrowser,
      desktopMode,
      createdAt: existingPack?.createdAt || new Date().toISOString().slice(0, 10),
    };

    onAddCartridge(pack);
    setEditingPackId(null);
    setName('');
    setSubtitle('');
    setEndpointUrl('');
    setNotice(
      existingPack
        ? `"${pack.name}" 팩 설정을 수정했습니다.`
        : `"${pack.name}" 팩을 데크에 장착했습니다.`
    );
    setTab('shelf');
  };

  const handleStartEditPack = (pack: KoraCartridge) => {
    if (pack.builtin) return;
    setEditingPackId(pack.id);
    setName(pack.name);
    setSubtitle(pack.subtitle || '');
    setEndpointUrl(pack.endpointUrl || '');
    setIcon(pack.icon);
    setAccent(pack.accent);
    setOpenInNativeBrowser(pack.openInNativeBrowser ?? true);
    setDesktopMode(pack.desktopMode ?? true);
    setErrorMsg(null);
    setNotice(null);
    setTab('create');
  };

  const handlePickPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await importCartridgeFile(file);
      onAddCartridge(res.cartridge);
      setNotice(res.notice);
      setTab('shelf');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '팩 파일을 불러오지 못했습니다.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="vault-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={onClose}
        >
          <motion.div
            key="vault-sheet"
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="kora-glass-modal w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile grab handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200/80 dark:border-white/[0.07] shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  앱 관리
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {mountedCount}/{cartridges.length} 사용 중
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="kora-press min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Single-line Liquid Glass Tab Strip */}
            <div className="flex items-center gap-1 px-5 py-2.5 border-b border-slate-200/70 dark:border-white/[0.07] shrink-0">
              {(
                [
                  { id: 'shelf', label: '설치된 앱' },
                  { id: 'create', label: '웹 추가' },
                  { id: 'import', label: '파일 가져오기' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      if (item.id !== 'create') setEditingPackId(null);
                      setErrorMsg(null);
                    }}
                    className={`relative z-0 min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="vault-tab-indicator"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="kora-glass-pill absolute inset-0 rounded-xl -z-10"
                      />
                    )}
                    {item.id === 'create' && editingPackId ? '팩 수정' : item.label}
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 pt-4 pb-[max(1.25rem,var(--safe-bottom))] space-y-3">
              {notice && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                  {notice}
                </p>
              )}
              {errorMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                  {errorMsg}
                </p>
              )}

              {tab === 'shelf' && (
                <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {cartridges.map((pack) => (
                    <div
                      key={pack.id}
                      className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="kora-module-icon-box w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border overflow-hidden">
                          {pack.iconDataUrl || pack.iconAssetUrl ? (
                            <img
                              src={pack.iconDataUrl || pack.iconAssetUrl}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {pack.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {pack.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!pack.builtin && (
                          <>
                            {pack.kind === 'custom_endpoint' && (
                              <button
                                type="button"
                                onClick={() => handleStartEditPack(pack)}
                                className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center justify-center"
                                title="팩 설정 수정"
                                aria-label={`${pack.name} 수정`}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void exportCartridgeToFile(pack).catch((err) =>
                                  setErrorMsg(
                                    err instanceof Error
                                      ? err.message
                                      : '팩 내보내기에 실패했습니다.'
                                  )
                                )
                              }
                              className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center justify-center"
                              title="팩 내보내기 (.kpack.json)"
                              aria-label={`${pack.name} 내보내기`}
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteCartridge(pack.id)}
                              className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-rose-500 flex items-center justify-center"
                              title="팩 삭제"
                              aria-label={`${pack.name} 삭제`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => onToggleMount(pack.id)}
                          className={`kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
                            pack.mounted
                              ? 'kora-btn-glass text-slate-700 dark:text-slate-200 hover:!border-rose-400 hover:text-rose-500'
                              : 'kora-btn-primary'
                          }`}
                        >
                          {pack.mounted ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              장착됨
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              장착
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ))}

                  {onRestoreBuiltinLayla && (
                    <div className="pt-3 flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        기본 내장 Layla 미니앱 10종 (삭제한 앱 복원)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreBuiltinLayla();
                          setNotice('기본 Layla 미니앱 10종을 보관함에 복원했습니다.');
                        }}
                        className="kora-btn-glass kora-press min-h-[34px] px-3 rounded-xl text-xs font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] whitespace-nowrap"
                      >
                        기본 Layla 10종 복원
                      </button>
                    </div>
                  )}

                  {/* Optional Native Runtime Modules (Zero Bloat Unless Explicitly Installed) */}
                  <div className="pt-4 mt-2 border-t border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        선택형 네이티브 런타임 모듈
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        미설치 시 KORA 용량 0 MB
                      </span>
                    </div>

                    <div className="kora-glass-tile rounded-2xl p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="kora-module-icon-box w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border text-amber-500">
                            <Gamepad2 className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              GameNative PC 런타임 (Windows .exe)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Download/KoraPcGames 연동 · 실시간 치트 &amp; 한글 IME 브리지 지원
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            pcRuntime?.installed
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-200/80 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {pcRuntime?.installed
                            ? `설치됨${pcRuntime.versionName ? ` · ${pcRuntime.versionName}` : ''}`
                            : '미설치 · 0 MB'}
                        </span>
                      </div>

                      {pcDownloading && pcProgress && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                            <span className="truncate">{pcProgress.message || '다운로드 중...'}</span>
                            <span>
                              {pcProgress.percent}% (
                              {Math.round((pcProgress.downloadedBytes || 0) / (1024 * 1024))} /{' '}
                              {Math.round((pcProgress.totalBytes || 0) / (1024 * 1024)) ||
                                pcRuntime?.approxSizeMb ||
                                120}{' '}
                              MB)
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[#3B9EFF] transition-all duration-300"
                              style={{ width: `${Math.min(100, Math.max(2, pcProgress.percent || 0))}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {isAndroid ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {!pcRuntime?.installed ? (
                            <>
                              <button
                                type="button"
                                disabled={pcDownloading}
                                onClick={() => void handleInstallPcRuntime()}
                                className="kora-btn-primary kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {pcDownloading
                                    ? 'GameNative 다운로드 중...'
                                    : `GameNative 설치 (~${pcRuntime?.approxSizeMb || 120} MB)`}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  window.open(
                                    pcRuntime?.releasesUrl ||
                                      'https://github.com/utkarshdalal/GameNative/releases',
                                    '_blank',
                                    'noopener,noreferrer'
                                  )
                                }
                                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                <span>GitHub 릴리스</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  void KoraOnDevice.openPcRuntimeApp({
                                    packageName: pcRuntime.packageName,
                                    startOverlay: true,
                                  }).catch((e) =>
                                    setErrorMsg(e instanceof Error ? e.message : String(e))
                                  )
                                }
                                className="kora-btn-primary kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                <span>GameNative 열기</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void KoraOnDevice.uninstallPcRuntime({
                                    packageName: pcRuntime.packageName,
                                  })
                                    .then(() => {
                                      setNotice('제거 확인 후 [상태 새로고침]을 눌러 주세요.');
                                      window.setTimeout(() => void refreshPcRuntime(), 2500);
                                    })
                                    .catch((e) =>
                                      setErrorMsg(e instanceof Error ? e.message : String(e))
                                    )
                                }
                                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1.5"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span>제거 (용량 회수)</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={pcRuntimeLoading}
                            onClick={() => void refreshPcRuntime()}
                            className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${pcRuntimeLoading ? 'animate-spin' : ''}`} />
                            <span>상태 새로고침</span>
                          </button>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Android 기기에서 선택 설치 및 제거가 가능합니다.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'create' && (
                <form onSubmit={handleCreateEndpointPack} className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    외부 WebUI 주소를 모듈로 등록합니다. 프로토콜 없이 IP:포트만 입력해도 연결됩니다.
                  </p>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      모듈 이름
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="예: 내 PC ComfyUI"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      엔드포인트 주소
                    </label>
                    <input
                      type="text"
                      inputMode="url"
                      value={endpointUrl}
                      onChange={(e) => setEndpointUrl(e.target.value)}
                      placeholder="100.119.78.6:8188 또는 comfy.example.com"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      간단한 설명 (선택)
                    </label>
                    <input
                      type="text"
                      value={subtitle}
                      onChange={(e) => setSubtitle(e.target.value)}
                      placeholder="예: 집 PC 워크플로우 생성기"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        아이콘
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {ICON_OPTIONS.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setIcon(opt.key)}
                            className={`kora-press min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center ${
                              icon === opt.key
                                ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF]'
                                : 'border-slate-200 dark:border-white/[0.09] text-slate-500 dark:text-slate-400'
                            }`}
                            title={opt.label}
                            aria-label={opt.label}
                          >
                            <CartridgeIcon icon={opt.key} className="w-4 h-4" />
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        슬롯 색상
                      </span>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {ACCENT_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setAccent(hex)}
                            className={`kora-press w-7 h-7 rounded-full ${
                              accent === hex
                                ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#131620] ring-slate-900 dark:ring-white scale-105'
                                : 'opacity-80 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: hex }}
                            aria-label={`색상 ${hex}`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={openInNativeBrowser}
                        onChange={(e) => setOpenInNativeBrowser(e.target.checked)}
                        className="accent-[#3B9EFF]"
                      />
                      전용 브라우저로 열기 (원본 자동저장)
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={desktopMode}
                        onChange={(e) => setDesktopMode(e.target.checked)}
                        className="accent-[#3B9EFF]"
                      />
                      PC 화면 비율
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="kora-btn-primary w-full h-12 rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <Globe className="w-4 h-4" />
                    {editingPackId ? '팩 수정 저장' : '팩 만들고 장착하기'}
                  </button>
                </form>
              )}

              {tab === 'import' && (
                <div className="space-y-4">
                  <div className="kora-glass-tile rounded-2xl !border-dashed p-6 text-center space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/25 text-[#3B9EFF] flex items-center justify-center">
                      <Package className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        모듈 파일 가져오기
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        로컬 <code className="font-mono">.zip</code> 또는 <code className="font-mono">.kpack.json</code> 파일을 추가합니다.
                      </p>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".zip,.json,.kpack.json"
                      onChange={(e) => void handlePickPackFile(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => fileInputRef.current?.click()}
                      className="kora-btn-primary min-h-[44px] px-5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {importing ? (
                        <FolderPlus className="w-4 h-4 animate-pulse" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      {importing ? '팩 분석 중...' : '파일 선택 (.zip / .kpack.json)'}
                    </button>
                  </div>

                  <div className="kora-glass-tile rounded-xl p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      지원 포맷: KORA 팩 · Layla 미니앱 (.zip)
                    </p>
                    <pre className="text-[11px] font-mono overflow-x-auto text-slate-600 dark:text-slate-400 leading-relaxed">{`{
  "schema": "kora-pack-v1",
  "name": "미니앱 이름",
  "subtitle": "한 줄 설명",
  "kind": "custom_webapp",
  "entry": "index.html",
  "accent": "#3B9EFF"
}`}</pre>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      <code className="font-mono">app.json</code> + <code className="font-mono">index.html</code>(또는 <code className="font-mono">index.url</code> · 백그라운드 <code className="font-mono">task.js</code>) 구조의 Layla 미니앱 <code className="font-mono">.zip</code>(최대 1GB)도 자동 인식해 <code className="font-mono">window.layla</code> SDK 브릿지로 실행합니다.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
