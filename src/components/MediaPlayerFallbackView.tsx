import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FileArchive,
  Film,
  FolderOpen,
  Headphones,
  Languages,
  PackagePlus,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { RonaMediaImportZipResult, RonaMediaVaultItem } from '../sdk/ronaSdkTypes';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';

interface MediaPlayerFallbackViewProps {
  onOpenVaultModal?: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '00:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Built-in safety fallback screen for the `media-player` slot when `rona-mod-media`
 * is uninstalled, disabled, or encounters a runtime load error.
 */
export const MediaPlayerFallbackView: React.FC<MediaPlayerFallbackViewProps> = ({
  onOpenVaultModal,
}) => {
  const isNative = isNativeAndroidApp();
  const [items, setItems] = useState<RonaMediaVaultItem[]>([]);
  const [vaultPath, setVaultPath] = useState('rona_vault/media');
  const [charset, setCharset] = useState('auto');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingZipCleanup, setPendingZipCleanup] = useState<RonaMediaImportZipResult | null>(null);
  const cleanupDialogRef = useRef<HTMLDialogElement | null>(null);

  const refreshVault = useCallback(async () => {
    if (!isNative) return;
    setLoading(true);
    try {
      const res = await KoraOnDevice.listMediaVault();
      setItems((res.items as unknown as RonaMediaVaultItem[]) || []);
      if (res.vaultPath) setVaultPath(res.vaultPath);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [isNative]);

  useEffect(() => {
    void refreshVault();
  }, [refreshVault]);

  useEffect(() => {
    const dlg = cleanupDialogRef.current;
    if (!dlg) return;
    if (pendingZipCleanup) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [pendingZipCleanup]);

  const handleImportZip = async () => {
    if (!isNative) {
      setNotice('비공개 ZIP 미디어 보관함 가져오기는 Android 앱에서 동작합니다.');
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const raw = await KoraOnDevice.importMediaVaultZip({ charset });
      if (raw && !raw.cancelled) {
        const res = raw as unknown as RonaMediaImportZipResult;
        await refreshVault();
        if (res.recommendDeleteSourceZip) {
          setPendingZipCleanup(res);
        } else {
          setNotice(`"${res.item?.title || '미디어'}" 가져오기를 완료했습니다.`);
        }
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handlePickFiles = async () => {
    if (!isNative) {
      setNotice('미디어 파일 가져오기는 Android 앱에서 동작합니다.');
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const raw = await KoraOnDevice.pickMediaVaultFiles({ multiple: true });
      if (raw && !raw.cancelled) {
        await refreshVault();
        setNotice('보관함에 미디어 파일을 추가했습니다.');
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDeleteSourceZip = async () => {
    if (!pendingZipCleanup) return;
    try {
      const res = await KoraOnDevice.deleteMediaSourceZip({
        sourceZipToken: pendingZipCleanup.sourceZipToken,
        sourceZipPath: pendingZipCleanup.sourceZipPath,
      });
      setNotice(res.message);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setPendingZipCleanup(null);
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-4 overflow-y-auto px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white/90 p-4 dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Film className="h-5 w-5 text-rose-500" />
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              미디어 보관함 (내장 기본 화면)
            </h2>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            비공개 경로: <code className="rounded bg-zinc-100 px-1.5 py-0.5 dark:bg-zinc-800">{vaultPath}</code>{' '}
            (.nomedia 적용 · MediaStore 비노출)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenVaultModal && (
            <button
              type="button"
              onClick={onOpenVaultModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300"
            >
              <PackagePlus className="h-3.5 w-3.5" />
              rona-mod-media 모듈 관리
            </button>
          )}
          <select
            value={charset}
            onChange={(e) => setCharset(e.target.value)}
            aria-label="ZIP 파일명 인코딩"
            className="rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            <option value="auto">인코딩 자동 (CP949/Shift-JIS)</option>
            <option value="EUC-KR">CP949 (한국어)</option>
            <option value="MS932">Shift-JIS (일본어)</option>
            <option value="UTF-8">UTF-8</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleImportZip()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
          >
            <FileArchive className="h-3.5 w-3.5" />
            ZIP 가져오기
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handlePickFiles()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            파일 추가
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshVault()}
            aria-label="새로고침"
            className="rounded-xl border border-zinc-200 p-2 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-700 dark:text-sky-300">
          {notice}
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 py-16 text-center dark:border-zinc-800">
          <Film className="h-10 w-10 text-zinc-400" />
          <p className="mt-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
            비공개 미디어 보관함이 비어 있습니다
          </p>
          <p className="mt-1 max-w-md text-xs text-zinc-500 dark:text-zinc-400">
            영상·보이스팩 .zip 압축 파일을 가져오면 CP949/Shift-JIS 파일명을 자동 복구하여 일반 갤러리에 노출되지 않는
            비공개 보관함에 저장합니다. 재생목록·자막 엔진 상세 설정은 <code>rona-mod-media</code> 모듈을 활성화해
            사용하세요.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="relative aspect-video w-full bg-zinc-950">
                {item.thumbDataUrl ? (
                  <img
                    src={item.thumbDataUrl}
                    alt={item.title}
                    className="block h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-zinc-500">
                    {item.mediaKind === 'audio' ? (
                      <Headphones className="h-9 w-9 text-sky-400" />
                    ) : (
                      <Film className="h-9 w-9 text-rose-400" />
                    )}
                  </div>
                )}
                <div className="absolute right-2 bottom-2 flex items-center gap-1">
                  {item.hasKoSrt && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-sky-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      <Languages className="h-3 w-3" /> .ko.srt
                    </span>
                  )}
                  <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] text-white">
                    {formatDuration(item.durationSec)}
                  </span>
                </div>
              </div>
              <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                <div>
                  <h3 className="line-clamp-1 text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    {item.title}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {item.trackCount}개 트랙 · {formatBytes(item.totalSizeBytes)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void KoraOnDevice.openMediaPlayer({ itemId: item.id })}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <Play className="h-3.5 w-3.5" />
                    재생
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void KoraOnDevice.openExternalMediaPlayer({ itemId: item.id, trackIndex: 0 })
                    }
                    title="외부 플레이어로 열기"
                    className="rounded-xl border border-zinc-200 p-2 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`"${item.title}" 항목을 보관함에서 삭제하시겠습니까?`)) {
                        void KoraOnDevice.deleteMediaVaultItem({ id: item.id }).then(() =>
                          refreshVault()
                        );
                      }
                    }}
                    title="삭제"
                    className="rounded-xl border border-zinc-200 p-2 text-rose-500 dark:border-zinc-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <dialog
        ref={cleanupDialogRef}
        aria-labelledby="zip-cleanup-title"
        onClose={() => setPendingZipCleanup(null)}
        className="m-auto max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/65"
      >
        <h1 id="zip-cleanup-title" className="text-base font-bold">
          원본 .zip 파일 삭제 권장
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-zinc-300">
          {pendingZipCleanup?.recommendMessage}
        </p>
        {pendingZipCleanup?.sourceZipName && (
          <p className="mt-2 rounded-lg bg-zinc-800 px-3 py-2 font-mono text-xs text-zinc-200">
            {pendingZipCleanup.sourceZipName} (
            {formatBytes(pendingZipCleanup.sourceZipSizeBytes || 0)})
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => setPendingZipCleanup(null)}
            className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-zinc-300"
          >
            나중에 직접 삭제
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDeleteSourceZip()}
            className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
          >
            원본 .zip 삭제
          </button>
        </div>
      </dialog>
    </div>
  );
};
