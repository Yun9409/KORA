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

  if (!open) return null;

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
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-[#222632] bg-white dark:bg-[#12141A] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-[#1E222B] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              팩 보관함
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              필요한 팩만 장착해 홈 데크를 구성하세요 · {mountedCount}/{cartridges.length} 장착됨
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Single-line Tab Strip */}
        <div className="flex items-center gap-1 px-5 pt-3 border-b border-slate-100 dark:border-[#1B1F28] shrink-0">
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
                className={`min-h-[40px] px-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#3B9EFF] text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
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
            <div className="divide-y divide-slate-100 dark:divide-[#1E222B]">
              {cartridges.map((pack) => (
                <div
                  key={pack.id}
                  className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: `${pack.accent}1F`,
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
                          className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-[#262B36] text-slate-500 hover:text-[#3B9EFF] flex items-center justify-center"
                          title="팩 내보내기 (.kpack.json)"
                          aria-label={`${pack.name} 내보내기`}
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCartridge(pack.id)}
                          className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-[#262B36] text-slate-500 hover:text-rose-500 flex items-center justify-center"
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
                      className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        pack.mounted
                          ? 'border border-slate-200 dark:border-[#2A303D] bg-slate-100 dark:bg-[#1B1F29] text-slate-700 dark:text-slate-200 hover:border-rose-400 hover:text-rose-500'
                          : 'bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white'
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
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#3B9EFF]"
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
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:border-[#3B9EFF]"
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
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#3B9EFF]"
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
                        className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center transition-colors ${
                          icon === opt.key
                            ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF]'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-500 dark:text-slate-400'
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
                        className={`w-7 h-7 rounded-full transition-transform ${
                          accent === hex
                            ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#12141A] ring-slate-900 dark:ring-white scale-105'
                            : ''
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
                className="w-full h-12 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Globe className="w-4 h-4" />
                팩 만들고 장착하기
              </button>
            </form>
          )}

          {tab === 'import' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#2C3240] bg-slate-50 dark:bg-[#161922] p-6 text-center space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-[#3B9EFF]/15 text-[#3B9EFF] flex items-center justify-center">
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
                  className="min-h-[44px] px-5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {importing ? (
                    <FolderPlus className="w-4 h-4 animate-pulse" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  {importing ? '팩 분석 중...' : '파일 선택 (.zip / .kpack.json)'}
                </button>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-[#161922] border border-slate-200/80 dark:border-[#232734] p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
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
      </div>
    </div>
  );
};
