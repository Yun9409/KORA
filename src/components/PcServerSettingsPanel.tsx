import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff, Loader2, Plus, Power, RefreshCw, Save, Server, Sparkles, X } from 'lucide-react';
import type { RonaServerModelItem, RonaServerModelsCatalog } from '../sdk/ronaSdkTypes';
import type { ActiveLoraItem, EngineSettings } from '../types/studio';
import { NumericInput } from './NumericInput';
import {
  describePcServerStatus,
  fetchPcServerModels,
  fetchPcServerPresets,
  hasPcServerConfigured,
  isPcServerImage,
  isPcServerLlm,
  savePcServerPresets,
  setPcServerCtxHint,
  testPcServerConnection,
  unloadPcServerEngine,
  type PcServerLlmPreset,
  type PcServerPresetsPayload,
  type PcServerSdPreset,
} from '../utils/pcServerClient';

interface PcServerSettingsPanelProps {
  mode: 'llm' | 'image';
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

type FieldKind = 'select' | 'number' | 'float' | 'bool' | 'text' | 'lines' | 'ngl' | 'model';

interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  opts?: Array<[string, string]>;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  numeric?: boolean;
  cats?: string[];
  chips?: Array<[string, string | number]>;
  recKey?: 'threads' | 'threads_batch';
}

interface SectionDef {
  title: string;
  fields: FieldDef[];
}

const KV_TYPES: Array<[string, string]> = ['f32', 'f16', 'bf16', 'q8_0', 'q4_0', 'q4_1', 'q5_0', 'q5_1', 'iq4_nl', 'f8_e4m3'].map((v) => [v, v]);

const LLM_SECTIONS: SectionDef[] = [
  {
    title: '오프로드 · 메모리 배치',
    fields: [
      { key: 'fit', label: '자동 적합 (--fit)', kind: 'select', opts: [['on', '켬'], ['off', '끔']], hint: 'VRAM에 맞게 레이어와 컨텍스트를 자동 조정합니다.' },
      { key: 'fit_ctx', label: '최소 컨텍스트 하한 (--fitc)', kind: 'number', min: 256 },
      { key: 'n_gpu_layers', label: 'GPU 레이어 수 (-ngl)', kind: 'ngl', hint: 'auto 또는 0~999' },
      { key: 'cpu_moe', label: 'MoE 전문가 전체를 CPU로 (--cpu-moe)', kind: 'bool' },
      { key: 'n_cpu_moe', label: 'MoE 앞쪽 N개 레이어만 CPU로 (--n-cpu-moe)', kind: 'number', min: 0, max: 999 },
      {
        key: 'override_tensor',
        label: '텐서 단위 배치 (--override-tensor)',
        kind: 'lines',
        hint: '한 줄에 하나. 예: .ffn_.*_exps.=CPU',
        chips: [
          ['MoE 전문가 → CPU', '.ffn_.*_exps.=CPU'],
          ['FFN 전체 → CPU', '.ffn_.*=CPU'],
        ],
      },
      { key: 'kv_offload', label: 'KV 캐시를 GPU에 배치', kind: 'bool', hint: '끄면 KV 캐시가 시스템 메모리로 이동합니다.' },
      { key: 'load_mode', label: '로딩 방식', kind: 'select', opts: [['mmap', 'mmap'], ['no-mmap', 'no-mmap'], ['mlock', 'mlock']] },
      { key: 'split_mode', label: '멀티 GPU 분할 (--split-mode)', kind: 'select', opts: [['layer', 'layer'], ['row', 'row'], ['tensor', 'tensor'], ['none', 'none']] },
      { key: 'main_gpu', label: '주 GPU 번호 (--main-gpu)', kind: 'number', min: 0, max: 63 },
    ],
  },
  {
    title: '어텐션 · KV 캐시',
    fields: [
      { key: 'flash_attn', label: 'Flash Attention', kind: 'select', opts: [['auto', '자동'], ['on', '켬'], ['off', '끔']] },
      { key: 'cache_type_k', label: 'K 캐시 양자화', kind: 'select', opts: KV_TYPES },
      { key: 'cache_type_v', label: 'V 캐시 양자화', kind: 'select', opts: KV_TYPES, hint: 'V 캐시를 양자화하면 Flash Attention이 필요합니다.' },
      { key: 'swa_full', label: 'SWA 전체 확장 (--swa-full)', kind: 'bool' },
    ],
  },
  {
    title: '컨텍스트 · 배치 · 스레드',
    fields: [
      {
        key: 'ctx_size',
        label: '컨텍스트 길이 (--ctx-size)',
        kind: 'number',
        min: 256,
        chips: [['2K', 2048], ['4K', 4096], ['8K', 8192], ['16K', 16384], ['32K', 32768], ['64K', 65536], ['128K', 131072], ['256K', 262144]],
      },
      { key: 'batch_size', label: '배치 크기 (--batch-size)', kind: 'number', min: 1 },
      { key: 'ubatch_size', label: '마이크로배치 (--ubatch-size)', kind: 'number', min: 1, chips: [['256 (8GB 권장)', 256], ['512', 512]] },
      { key: 'parallel', label: '병렬 슬롯 (--parallel)', kind: 'number', min: 1, max: 64 },
      { key: 'threads', label: 'CPU 스레드 (--threads)', kind: 'number', min: 0, hint: '0이면 자동', recKey: 'threads' },
      { key: 'threads_batch', label: '배치 스레드 (--threads-batch)', kind: 'number', min: 0, hint: '0이면 자동', recKey: 'threads_batch' },
      { key: 'prio', label: '프로세스 우선순위 (--prio)', kind: 'select', opts: [['-1', '낮음'], ['0', '보통'], ['1', '중간'], ['2', '높음'], ['3', '실시간']], numeric: true },
    ],
  },
  {
    title: 'MTP · 투기적 디코딩',
    fields: [
      { key: 'speculative_mode', label: '방식', kind: 'select', opts: [['none', '사용 안 함'], ['draft-mtp', 'draft-mtp'], ['draft-model', '드래프트 모델']] },
      { key: 'draft_model_id', label: '드래프트 · MTP 모델', kind: 'model', cats: ['draft_mtp', 'llm'], hint: '드래프트 폴더와 LLM 폴더의 GGUF에서 고릅니다.' },
      { key: 'spec_draft_n_max', label: '최대 초안 토큰 (--spec-draft-n-max)', kind: 'number', min: 1, max: 256 },
      { key: 'spec_draft_p_min', label: '최소 확률 (--spec-draft-p-min)', kind: 'float', min: 0, max: 1 },
    ],
  },
  {
    title: '템플릿 · 샘플링 · 고급',
    fields: [
      { key: 'jinja', label: 'Jinja 템플릿 (--jinja)', kind: 'bool' },
      { key: 'enable_thinking', label: '추론(Thinking) 모드', kind: 'select', opts: [['auto', '모델 기본'], ['on', '켬'], ['off', '끔']] },
      { key: 'temperature', label: 'temperature', kind: 'float', min: 0, max: 5 },
      { key: 'top_p', label: 'top_p', kind: 'float', min: 0, max: 1 },
      { key: 'top_k', label: 'top_k', kind: 'number', min: 0 },
      { key: 'min_p', label: 'min_p', kind: 'float', min: 0, max: 1 },
      { key: 'repeat_penalty', label: 'repeat_penalty', kind: 'float', min: 0, max: 5 },
      { key: 'presence_penalty', label: 'presence_penalty', kind: 'float', min: -5, max: 5 },
      { key: 'frequency_penalty', label: 'frequency_penalty', kind: 'float', min: -5, max: 5 },
      { key: 'seed', label: 'seed', kind: 'number', min: -1, hint: '-1이면 매번 무작위' },
      { key: 'max_tokens', label: 'max_tokens', kind: 'number', min: -1, hint: '-1이면 제한 없음' },
      { key: 'extra_args', label: '추가 CLI 인자', kind: 'text', hint: '현재 llama-server가 지원하는 옵션만 전달됩니다.' },
    ],
  },
];

const SD_SECTIONS: SectionDef[] = [
  {
    title: '메모리 · 속도 (8GB VRAM 최적화)',
    fields: [
      { key: 'flash_attn', label: 'Flash Attention', kind: 'bool' },
      { key: 'offload_to_cpu', label: '가중치 CPU 오프로드 (--offload-to-cpu)', kind: 'bool' },
      { key: 'clip_on_cpu', label: '텍스트 인코더(CLIP) CPU 유지', kind: 'bool' },
      { key: 'vae_on_cpu', label: 'VAE CPU 유지', kind: 'bool' },
      { key: 'vae_tiling', label: 'VAE 타일링 (--vae-tiling)', kind: 'bool' },
      { key: 'vae_tile_size', label: 'VAE 타일 크기(px)', kind: 'number', min: 0, max: 4096 },
      { key: 'weight_type', label: '가중치 양자화 타입 (--type)', kind: 'text', hint: '비우면 모델 기본값. 예: q8_0, q4_0, f16' },
      { key: 'threads', label: 'CPU 스레드', kind: 'number', min: 0, hint: '0이면 자동', recKey: 'threads' },
      { key: 'extra_args', label: '추가 CLI 인자', kind: 'text' },
    ],
  },
];

const V_CACHE_FA_FREE = ['f16', 'f32', 'bf16'];

function applyLlmGuards(preset: PcServerLlmPreset): { preset: PcServerLlmPreset; notes: string[] } {
  const p: PcServerLlmPreset = { ...preset };
  const notes: string[] = [];
  if (!V_CACHE_FA_FREE.includes(p.cache_type_v) && p.flash_attn === 'off') {
    p.flash_attn = 'on';
    notes.push('V 캐시 양자화는 Flash Attention이 필요해 Flash Attention을 자동으로 켰습니다.');
  }
  if (p.speculative_mode === 'draft-mtp') {
    if (p.parallel !== 1) {
      p.parallel = 1;
      notes.push('MTP 투기적 디코딩 사용 시 병렬 슬롯을 1로 고정합니다.');
    }
    notes.push('MTP 투기적 디코딩을 켜면 추가 VRAM이 필요합니다.');
  }
  return { preset: p, notes };
}

const inputCls = 'kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100';
const numCls = 'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';
const tileCls = 'rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-2.5';
const labelCls = 'text-[11px] font-semibold text-slate-600 dark:text-slate-300';
const hintCls = 'text-[10.5px] text-slate-500 dark:text-slate-400 break-words';
const btnCls =
  'kora-btn-glass min-h-[36px] px-3 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';
const btnPrimaryCls =
  'kora-btn-primary min-h-[36px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';
const chipCls =
  'kora-btn-glass min-h-[28px] px-2.5 rounded-full text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap';

function fmtBytes(n: number): string {
  if (!n) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i >= 3 ? 2 : 0)} ${u[i]}`;
}

interface PresetFormProps {
  sections: SectionDef[];
  values: Record<string, unknown>;
  catalog: RonaServerModelsCatalog | null;
  rec?: { recommendedThreads: number; recommendedThreadsBatch: number } | null;
  onChange: (key: string, value: unknown) => void;
}

const PresetForm: React.FC<PresetFormProps> = ({ sections, values, catalog, rec, onChange }) => (
  <div className="space-y-3">
    {sections.map((sec) => (
      <div key={sec.title} className="space-y-2">
        <p className="text-[11.5px] font-bold text-[var(--kora-accent-text)]">{sec.title}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {sec.fields.map((f) => {
            const cur = values[f.key];
            let control: React.ReactNode;
            if (f.kind === 'bool') {
              return (
                <label key={f.key} className="kora-glass-tile flex items-center justify-between gap-3 px-3 py-2 rounded-xl min-w-0 cursor-pointer">
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100 break-words">{f.label}</span>
                    {f.hint && <span className={hintCls}>{f.hint}</span>}
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(cur)}
                    onChange={(e) => onChange(f.key, e.target.checked)}
                    className="accent-[#3B9EFF] w-4 h-4 shrink-0"
                  />
                </label>
              );
            }
            if (f.kind === 'select') {
              control = (
                <select
                  value={String(cur)}
                  onChange={(e) => onChange(f.key, f.numeric ? Number(e.target.value) : e.target.value)}
                  className={inputCls}
                >
                  {(f.opts || []).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              );
            } else if (f.kind === 'number' || f.kind === 'float') {
              control = (
                <NumericInput
                  value={typeof cur === 'number' ? cur : 0}
                  min={f.min}
                  max={f.max}
                  allowFloat={f.kind === 'float'}
                  allowMinusOne={f.min === -1}
                  allowNegative={(f.min ?? 0) < 0}
                  commitOnBlurOnly
                  ariaLabel={f.label}
                  onChange={(n) => onChange(f.key, n)}
                  className={numCls}
                />
              );
            } else if (f.kind === 'ngl') {
              control = (
                <input
                  type="text"
                  defaultValue={cur === 'auto' ? 'auto' : String(cur)}
                  key={`ngl-${String(cur)}`}
                  placeholder="auto"
                  autoCapitalize="none"
                  onBlur={(e) => {
                    const t = e.target.value.trim().toLowerCase();
                    onChange(f.key, t === '' || t === 'auto' ? 'auto' : Math.max(0, Math.min(999, Math.round(Number(t)) || 0)));
                  }}
                  className={numCls}
                />
              );
            } else if (f.kind === 'lines') {
              const arr = Array.isArray(cur) ? (cur as string[]) : [];
              control = (
                <textarea
                  key={`lines-${arr.join('|')}`}
                  defaultValue={arr.join('\n')}
                  rows={3}
                  spellCheck={false}
                  onBlur={(e) =>
                    onChange(
                      f.key,
                      e.target.value
                        .split(/\r?\n/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                  }
                  className="kora-input w-full px-3 py-2 rounded-xl text-[11px] font-mono text-slate-900 dark:text-slate-100 resize-y"
                />
              );
            } else if (f.kind === 'model') {
              const models = (catalog?.models || []).filter((m) => (f.cats || []).includes(m.category));
              control = (
                <select value={String(cur || '')} onChange={(e) => onChange(f.key, e.target.value)} className={inputCls}>
                  <option value="">선택 안 함</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({fmtBytes(m.sizeBytes)})
                    </option>
                  ))}
                </select>
              );
            } else {
              control = (
                <input
                  type="text"
                  value={String(cur ?? '')}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={inputCls}
                />
              );
            }
            const chips: Array<[string, string | number]> = [...(f.chips || [])];
            return (
              <div key={f.key} className="space-y-1 min-w-0">
                <label className={labelCls}>{f.label}</label>
                {control}
                {(chips.length > 0 || (f.recKey && rec)) && (
                  <div className="flex flex-wrap gap-1.5">
                    {chips.map(([text, val]) => (
                      <button
                        key={text}
                        type="button"
                        className={chipCls}
                        onClick={() => {
                          if (f.kind === 'lines') {
                            const arr = Array.isArray(cur) ? [...(cur as string[])] : [];
                            if (!arr.includes(String(val))) arr.push(String(val));
                            onChange(f.key, arr);
                          } else {
                            onChange(f.key, val);
                          }
                        }}
                      >
                        {text}
                      </button>
                    ))}
                    {f.recKey && rec && (
                      <button
                        type="button"
                        className={chipCls}
                        onClick={() => onChange(f.key, f.recKey === 'threads' ? rec.recommendedThreads : rec.recommendedThreadsBatch)}
                      >
                        이 PC 권장 {f.recKey === 'threads' ? rec.recommendedThreads : rec.recommendedThreadsBatch}
                      </button>
                    )}
                  </div>
                )}
                {f.hint && <p className={hintCls}>{f.hint}</p>}
              </div>
            );
          })}
        </div>
      </div>
    ))}
  </div>
);

export const PcServerSettingsPanel: React.FC<PcServerSettingsPanelProps> = ({ mode, settings, onUpdateSettings }) => {
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [catalog, setCatalog] = useState<RonaServerModelsCatalog | null>(null);
  const [presets, setPresets] = useState<PcServerPresetsPayload | null>(null);
  const [llmDraft, setLlmDraft] = useState<PcServerLlmPreset | null>(null);
  const [sdDraft, setSdDraft] = useState<PcServerSdPreset | null>(null);
  const [guardNotes, setGuardNotes] = useState<string[]>([]);
  const [loraPick, setLoraPick] = useState('');

  const configured = hasPcServerConfigured(settings);
  const llmModelId = settings.pcServerLlmModelId || '';
  const sdModelId = settings.pcServerSdModelId || '';

  const llmModels = useMemo(() => (catalog?.models || []).filter((m) => m.category === 'llm'), [catalog]);
  const imageModels = useMemo(
    () => (catalog?.models || []).filter((m) => m.category === 'checkpoints' || m.category === 'diffusion_models'),
    [catalog]
  );
  const byCat = useCallback((cats: string[]) => (catalog?.models || []).filter((m) => cats.includes(m.category)), [catalog]);

  const loadAll = useCallback(
    async (rescan = false) => {
      if (!hasPcServerConfigured(settings)) return;
      const [cat, pre] = await Promise.all([fetchPcServerModels(settings, rescan), fetchPcServerPresets(settings)]);
      setCatalog(cat);
      setPresets(pre);
      setPcServerCtxHint('__default__', pre.llm_default.ctx_size);
      for (const [id, p] of Object.entries(pre.llm)) setPcServerCtxHint(id, p.ctx_size);
    },
    [settings]
  );

  useEffect(() => {
    if (!configured) return;
    let alive = true;
    void loadAll()
      .catch(() => undefined)
      .finally(() => {
        if (!alive) return;
      });
    return () => {
      alive = false;
    };
    // 주소·토큰이 바뀔 때마다 다시 불러오지 않고, 처음 열릴 때만 시도합니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, configured]);

  // 프리셋 편집 초안: 모델이나 서버 프리셋이 바뀌면 새로 채웁니다.
  useEffect(() => {
    if (!presets || mode !== 'llm') return;
    const src = (llmModelId && presets.llm[llmModelId]) || presets.llm_default;
    const g = applyLlmGuards(src);
    setLlmDraft(g.preset);
    setGuardNotes(g.notes);
  }, [presets, llmModelId, mode]);

  useEffect(() => {
    if (!presets || mode !== 'image') return;
    setSdDraft((presets.sd[sdModelId] || presets.sd_default) as PcServerSdPreset);
  }, [presets, sdModelId, mode]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleProbe = () =>
    run('probe', async () => {
      const res = await testPcServerConnection(settings);
      setProbe({ ok: res.ok, text: res.message });
      if (res.ok) await loadAll();
    });

  const handleRescan = () =>
    run('rescan', async () => {
      await loadAll(true);
      setNotice({ kind: 'ok', text: '서버의 모델 폴더를 다시 읽었습니다.' });
    });

  const handleUnload = () =>
    run('unload', async () => {
      await unloadPcServerEngine(settings);
      setNotice({ kind: 'ok', text: '서버의 LLM과 이미지 엔진을 모두 종료하고 VRAM을 반환했습니다.' });
    });

  const rec = presets?.cpu ?? null;

  const saveLlm = () =>
    run('save-llm', async () => {
      if (!llmDraft) return;
      const g = applyLlmGuards(llmDraft);
      const body = llmModelId ? { llm: { [llmModelId]: g.preset } } : { llm_default: g.preset };
      const out = await savePcServerPresets(settings, body);
      setPresets(out);
      const w = out.warnings?.[llmModelId || 'llm_default'] || [];
      setNotice({ kind: w.length ? 'warn' : 'ok', text: `서버에 저장했습니다.${w.length ? ` ${w.join(' ')}` : ''}` });
    });

  const saveSd = () =>
    run('save-sd', async () => {
      if (!sdDraft) return;
      const body = sdModelId ? { sd: { [sdModelId]: sdDraft } } : { sd_default: sdDraft };
      const out = await savePcServerPresets(settings, body);
      setPresets(out);
      setNotice({ kind: 'ok', text: '서버에 저장했습니다.' });
    });

  const resetLlmPreset = () =>
    run('del-llm', async () => {
      if (!llmModelId) return;
      const out = await savePcServerPresets(settings, { llm: { [llmModelId]: null } });
      setPresets(out);
      setNotice({ kind: 'ok', text: '이 모델의 저장된 설정을 지웠습니다. 기본 설정이 적용됩니다.' });
    });

  const changeLlm = (key: string, value: unknown) => {
    setLlmDraft((prev) => {
      if (!prev) return prev;
      const g = applyLlmGuards({ ...prev, [key]: value } as PcServerLlmPreset);
      setGuardNotes(g.notes);
      return g.preset;
    });
  };

  const changeSd = (key: string, value: unknown) => setSdDraft((prev) => (prev ? ({ ...prev, [key]: value } as PcServerSdPreset) : prev));

  const addLora = (id: string) => {
    const m = byCat(['loras']).find((x) => x.id === id);
    if (!m) return;
    const cur = settings.activeLoras || [];
    if (cur.some((l) => l.filePath === m.id)) return;
    const item: ActiveLoraItem = {
      id: `lora-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: m.displayName,
      weight: 1,
      filePath: m.id,
      enabled: true,
    };
    onUpdateSettings({ activeLoras: [...cur, item] });
    setLoraPick('');
  };

  const modelSelect = (
    value: string,
    list: RonaServerModelItem[],
    onPick: (m: RonaServerModelItem | null) => void,
    emptyLabel: string
  ) => (
    <select
      value={value}
      onChange={(e) => onPick(list.find((m) => m.id === e.target.value) || null)}
      className={inputCls}
    >
      <option value="">{emptyLabel}</option>
      {list.map((m) => (
        <option key={m.id} value={m.id}>
          {m.displayName} ({fmtBytes(m.sizeBytes)})
        </option>
      ))}
    </select>
  );

  const active = mode === 'llm' ? isPcServerLlm(settings) : isPcServerImage(settings);

  return (
    <div className="space-y-3">
      {/* 연결 */}
      <div className={tileCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Server className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">PC 서버 연결</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
              }`}
            >
              {active ? '사용 중' : '대기'}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="min-w-0 space-y-1">
            <label className={labelCls}>서버 주소</label>
            <input
              type="text"
              inputMode="url"
              value={settings.pcServerBaseUrl || ''}
              onChange={(e) => onUpdateSettings({ pcServerBaseUrl: e.target.value })}
              placeholder="예: 192.168.0.10:8787"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={numCls}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <label className={labelCls}>API 토큰</label>
            <div className="flex items-center gap-1.5">
              <input
                type={showToken ? 'text' : 'password'}
                value={settings.pcServerAccessToken || ''}
                onChange={(e) => onUpdateSettings({ pcServerAccessToken: e.target.value })}
                placeholder="서버 콘솔에 표시된 토큰"
                autoComplete="off"
                spellCheck={false}
                className={`${numCls} min-w-0 flex-1`}
              />
              <button type="button" onClick={() => setShowToken((v) => !v)} className={`${btnCls} w-10 px-0`} aria-label="토큰 표시 전환">
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleProbe()} className={btnPrimaryCls}>
            {busy === 'probe' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            연결 확인
          </button>
          <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleRescan()} className={btnCls}>
            {busy === 'rescan' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            폴더 재스캔
          </button>
          <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleUnload()} className={`${btnCls} text-rose-500`}>
            {busy === 'unload' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
            VRAM 해제
          </button>
        </div>
        {probe && (
          <div
            className={`rounded-xl px-3 py-2 text-[11.5px] break-words border ${
              probe.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
            }`}
          >
            {probe.text}
          </div>
        )}
        {notice && (
          <div
            className={`rounded-xl px-3 py-2 text-[11.5px] break-words border flex items-start gap-2 ${
              notice.kind === 'err'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                : notice.kind === 'warn'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {notice.kind === 'err' && <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
            <span className="min-w-0">{notice.text}</span>
          </div>
        )}
        <p className={hintCls}>
          LAN 또는 Tailscale 주소를 입력하세요. Server 모드에서는 이 기기의 온디바이스 엔진을 전혀 올리지 않습니다.
        </p>
      </div>

      {mode === 'llm' && (
        <>
          <div className={tileCls}>
            <div className="space-y-1 min-w-0">
              <label className={labelCls}>PC 서버 LLM 모델</label>
              {modelSelect(
                llmModelId,
                llmModels,
                (m) => onUpdateSettings({ pcServerLlmModelId: m?.id || '', pcServerLlmModelLabel: m?.displayName || '' }),
                llmModels.length ? '서버 기본 모델 (첫 번째)' : '연결 확인 후 모델 목록이 표시됩니다'
              )}
              <p className={hintCls}>채팅 요청이 오면 서버가 모델을 자동으로 올리고, 설정한 시간 동안 쓰지 않으면 VRAM을 돌려줍니다.</p>
            </div>
          </div>

          {llmDraft ? (
            <div className={tileCls}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  모델별 상세 설정 · {llmModelId ? llmModels.find((m) => m.id === llmModelId)?.displayName || '선택한 모델' : '기본값'}
                </span>
                {llmModelId && presets?.llm[llmModelId] && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => void resetLlmPreset()} className={`${btnCls} text-rose-500`}>
                    <X className="w-3.5 h-3.5" />
                    저장된 설정 삭제
                  </button>
                )}
              </div>
              {guardNotes.map((n) => (
                <div key={n} className="rounded-xl px-3 py-2 text-[11.5px] bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 break-words">
                  {n}
                </div>
              ))}
              <PresetForm
                sections={LLM_SECTIONS}
                values={llmDraft as unknown as Record<string, unknown>}
                catalog={catalog}
                rec={rec}
                onChange={changeLlm}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!presets?.recommended || Boolean(busy)}
                  onClick={() => {
                    if (!presets?.recommended) return;
                    const g = applyLlmGuards(presets.recommended.llm);
                    setLlmDraft(g.preset);
                    setGuardNotes(g.notes);
                    setNotice({ kind: 'ok', text: '8GB VRAM 추천값을 채웠습니다. [서버에 저장]을 눌러야 적용됩니다.' });
                  }}
                  className={btnCls}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  8GB VRAM 추천 프리셋
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void saveLlm()} className={btnPrimaryCls}>
                  {busy === 'save-llm' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  서버에 저장
                </button>
              </div>
            </div>
          ) : (
            configured && <p className={hintCls}>[연결 확인]을 누르면 서버의 모델별 상세 설정을 불러옵니다.</p>
          )}
        </>
      )}

      {mode === 'image' && (
        <>
          <div className={tileCls}>
            <div className="space-y-1 min-w-0">
              <label className={labelCls}>이미지 모델 (체크포인트 · 디퓨전)</label>
              {modelSelect(
                sdModelId,
                imageModels,
                (m) => onUpdateSettings({ pcServerSdModelId: m?.id || '', pcServerSdModelLabel: m?.displayName || '' }),
                imageModels.length ? '모델을 선택해 주세요' : '연결 확인 후 모델 목록이 표시됩니다'
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className={labelCls}>VAE</label>
                {modelSelect(settings.pcServerSdVaeId || '', byCat(['vae']), (m) => onUpdateSettings({ pcServerSdVaeId: m?.id || '' }), '모델 내장 VAE')}
              </div>
              <div className="space-y-1 min-w-0">
                <label className={labelCls}>텍스트 인코더 CLIP-L</label>
                {modelSelect(settings.pcServerSdClipLId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdClipLId: m?.id || '' }), '사용 안 함')}
              </div>
              <div className="space-y-1 min-w-0">
                <label className={labelCls}>텍스트 인코더 CLIP-G</label>
                {modelSelect(settings.pcServerSdClipGId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdClipGId: m?.id || '' }), '사용 안 함')}
              </div>
              <div className="space-y-1 min-w-0">
                <label className={labelCls}>텍스트 인코더 T5-XXL</label>
                {modelSelect(settings.pcServerSdT5xxlId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdT5xxlId: m?.id || '' }), '사용 안 함')}
              </div>
              <div className="space-y-1 min-w-0 sm:col-span-2">
                <label className={labelCls}>텍스트 인코더 LLM</label>
                {modelSelect(
                  settings.pcServerSdLlmEncoderId || '',
                  byCat(['text_encoders', 'llm']),
                  (m) => onUpdateSettings({ pcServerSdLlmEncoderId: m?.id || '' }),
                  '사용 안 함'
                )}
              </div>
            </div>
          </div>

          <div className={tileCls}>
            <label className={labelCls}>LoRA</label>
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                {modelSelect(loraPick, byCat(['loras']), (m) => setLoraPick(m?.id || ''), 'LoRA를 선택해 추가')}
              </div>
              <button type="button" disabled={!loraPick} onClick={() => addLora(loraPick)} className={`${btnCls} w-10 px-0`} aria-label="LoRA 추가">
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            {(settings.activeLoras || []).length > 0 && (
              <div className="space-y-1.5">
                {(settings.activeLoras || []).map((l) => (
                  <div key={l.id} className="kora-glass-tile flex items-center gap-2 px-2.5 py-1.5 rounded-xl min-w-0">
                    <input
                      type="checkbox"
                      checked={l.enabled !== false}
                      onChange={(e) =>
                        onUpdateSettings({
                          activeLoras: (settings.activeLoras || []).map((x) => (x.id === l.id ? { ...x, enabled: e.target.checked } : x)),
                        })
                      }
                      className="accent-[#3B9EFF] w-4 h-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1 truncate text-xs text-slate-800 dark:text-slate-100">{l.name}</span>
                    <div className="w-20 shrink-0">
                      <NumericInput
                        value={l.weight}
                        min={-2}
                        max={2}
                        allowFloat
                        allowNegative
                        commitOnBlurOnly
                        ariaLabel={`${l.name} 가중치`}
                        onChange={(n) =>
                          onUpdateSettings({
                            activeLoras: (settings.activeLoras || []).map((x) => (x.id === l.id ? { ...x, weight: n } : x)),
                          })
                        }
                        className={`${numCls} h-8`}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ activeLoras: (settings.activeLoras || []).filter((x) => x.id !== l.id) })}
                      className="shrink-0 text-slate-400 hover:text-rose-500"
                      aria-label="LoRA 제거"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {sdDraft ? (
            <div className={tileCls}>
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                모델별 이미지 설정 · {sdModelId ? imageModels.find((m) => m.id === sdModelId)?.displayName || '선택한 모델' : '기본값'}
              </span>
              <PresetForm
                sections={SD_SECTIONS}
                values={sdDraft as unknown as Record<string, unknown>}
                catalog={catalog}
                rec={rec}
                onChange={changeSd}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!presets?.recommended || Boolean(busy)}
                  onClick={() => {
                    if (!presets?.recommended) return;
                    setSdDraft(presets.recommended.sd);
                    setNotice({ kind: 'ok', text: '8GB VRAM 추천값을 채웠습니다. [서버에 저장]을 눌러야 적용됩니다.' });
                  }}
                  className={btnCls}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  8GB VRAM 추천 프리셋
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void saveSd()} className={btnPrimaryCls}>
                  {busy === 'save-sd' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  서버에 저장
                </button>
              </div>
            </div>
          ) : (
            configured && <p className={hintCls}>[연결 확인]을 누르면 서버의 이미지 설정을 불러옵니다.</p>
          )}
        </>
      )}
    </div>
  );
};

export { describePcServerStatus };
