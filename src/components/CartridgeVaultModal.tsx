import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  FolderPlus,
  Globe,
  Package,
  Plus,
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
import { CartridgeIcon } from './CartridgeIcon';

interface CartridgeVaultModalProps {
  open: boolean;
  cartridges: KoraCartridge[];
  onClose: () => void;
  onToggleMount: (id: string) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
}

type VaultTab = 'shelf' | 'create' | 'import';

const ACCENT_SWATCHES = [
  '#3B9EFF',
  '#8B5CF6',
  '#10B981',
  '#0EA5E9',
  '#F59E0B',
  '#EC4899',
  '#64748B',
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
}) => {
  const [tab, setTab] = useState<VaultTab>('shelf');
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [icon, setIcon] = useState<CartridgeIconKey>('globe');
  const [accent, setAccent] = useState('#10B981');
  const [openInNativeBrowser, setOpenInNativeBrowser] = useState(true);
  const [desktopMode, setDesktopMode] = useState(true);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
      setErrorMsg('연결할 엔드포인트 주소를 입력해 주세요.');
      return;
    }

    const hostLabel = normalized.replace(/^https?:\/\//, '').split('/')[0];
    const pack: KoraCartridge = {
      id: `pack-ep-${Date.now()}`,
      name: cleanName,
      subtitle: subtitle.trim() || hostLabel,
      version: '1.0',
      author: '사용자',
      kind: 'custom_endpoint',
      icon,
      accent,
      mounted: true,
      builtin: false,
      endpointUrl: normalized,
      openInNativeBrowser,
      desktopMode,
      createdAt: new Date().toISOString().slice(0, 10),
    };

    onAddCartridge(pack);
    setName('');
    setSubtitle('');
    setEndpointUrl('');
    setNotice(`"${pack.name}" 팩을 데크에 장착했습니다.`);
    setTab('shelf');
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
                  팩 보관함
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  필요한 팩만 장착해 홈 데크를 구성하세요 · {mountedCount}/{cartridges.length} 장착됨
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
                  { id: 'shelf', label: '보유 팩' },
                  { id: 'create', label: '웹UI 팩 추가' },
                  { id: 'import', label: '파일 불러오기' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setErrorMsg(null);
                    }}
                    className={`relative z-0 min-h-[36px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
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
                    {item.label}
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
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                          style={{
                            backgroundColor: `${pack.accent}1A`,
                            borderColor: `${pack.accent}33`,
                            color: pack.accent,
                          }}
                        >
                          <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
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
                            <button
                              type="button"
                              onClick={() => void exportCartridgeToFile(pack)}
                              className="kora-press min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-white/[0.09] bg-slate-50 dark:bg-white/[0.03] text-slate-500 dark:text-slate-400 hover:text-[#3B9EFF] flex items-center justify-center"
                              title="팩 내보내기 (.kpack.json)"
                              aria-label={`${pack.name} 내보내기`}
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteCartridge(pack.id)}
                              className="kora-press min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-white/[0.09] bg-slate-50 dark:bg-white/[0.03] text-slate-500 dark:text-slate-400 hover:text-rose-500 flex items-center justify-center"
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
                          className={`kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                            pack.mounted
                              ? 'border border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 hover:border-rose-400 hover:text-rose-500'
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
                </div>
              )}

              {tab === 'create' && (
                <form onSubmit={handleCreateEndpointPack} className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    ComfyUI, Forge Neo, SillyTavern 또는 사설 웹앱 주소를 나만의 카트리지 팩으로 등록하세요.
                    <code className="font-mono mx-1">http://</code>나{' '}
                    <code className="font-mono">https://</code> 없이 IP·포트나 도메인만 입력해도 자동 연결됩니다.
                  </p>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      팩 이름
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
                    팩 만들고 장착하기
                  </button>
                </form>
              )}

              {tab === 'import' && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/[0.14] bg-slate-50/70 dark:bg-white/[0.02] p-6 text-center space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/25 text-[#3B9EFF] flex items-center justify-center">
                      <Package className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        로컬 팩 파일 불러오기
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        별도 서버 없이 기기에 저장된 <code className="font-mono">.zip</code> 미니앱 번들이나{' '}
                        <code className="font-mono">.kpack.json</code> 팩 파일을 바로 장착합니다.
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
                      className="kora-btn-primary min-h-[44px] px-5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      {importing ? (
                        <FolderPlus className="w-4 h-4 animate-pulse" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      {importing ? '팩 분석 중...' : '파일 선택 (.zip / .kpack.json)'}
                    </button>
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-white/[0.025] border border-slate-200/80 dark:border-white/[0.07] p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      로컬 팩 규격 (kora-pack.json)
                    </p>
                    <pre className="text-[11px] font-mono overflow-x-auto text-slate-600 dark:text-slate-400 leading-relaxed">{`{
  "schema": "kora-pack-v1",
  "name": "미니앱 이름",
  "subtitle": "한 줄 설명",
  "kind": "custom_webapp",
  "entry": "index.html",
  "accent": "#3B9EFF"
}`}</pre>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      ZIP 안에 <code className="font-mono">index.html</code>만 있어도 자동 인식되며,
                      내부 CSS/JS/이미지는 오프라인 실행용으로 자동 패키징됩니다.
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
