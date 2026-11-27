import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Download,
  FileJson,
  Play,
  RefreshCw,
  RotateCw,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react';
import type { EngineSettings, GeneratedImageItem } from '../types/studio';
import {
  COMFY_WORKFLOW_TEMPLATES,
  inspectComfyWorkflowOnPc,
  installComfyMissingModelOnPc,
  installComfyMissingNodeOnPc,
  parseComfyWorkflowJson,
  rebootComfyPcServer,
  runComfyWorkflowOnPc,
  type ComfyMissingModelItem,
  type ComfyMissingNodeItem,
  type ComfyWorkflowInspection,
} from '../utils/modelHubAndComfy';

interface ComfyChairPanelProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onImageGenerated: (item: GeneratedImageItem) => void;
  onOpenSettingsApp: () => void;
}

export const ComfyChairPanel: React.FC<ComfyChairPanelProps> = ({
  settings,
  onUpdateSettings,
  onImageGenerated,
  onOpenSettingsApp,
}) => {
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<ComfyWorkflowInspection | null>(null);
  const [fieldOverrides, setFieldOverrides] = useState<Record<string, string | number>>({});
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installingAll, setInstallingAll] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!running) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const parsedLocal = useMemo(
    () => parseComfyWorkflowJson(settings.comfyCustomWorkflowJson || ''),
    [settings.comfyCustomWorkflowJson]
  );

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      onUpdateSettings({ comfyCustomWorkflowJson: text });
      setInspection(null);
      setFieldOverrides({});
      setNotice(`워크플로우 파일(${file.name})을 불러왔습니다. [PC 검사]를 눌러주세요.`);
      setError(null);
    } catch {
      setError('JSON 파일을 읽지 못했습니다.');
    }
  };

  const handleInspectOnPc = async () => {
    setInspecting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await inspectComfyWorkflowOnPc(
        settings,
        settings.comfyCustomWorkflowJson || ''
      );
      setInspection(res);
      if (res.error) {
        setError(res.error);
      } else {
        const initOverrides: Record<string, string | number> = {};
        for (const f of res.editableFields) {
          initOverrides[`${f.nodeId}.${f.inputKey}`] = f.value;
        }
        setFieldOverrides(initOverrides);
        setNotice(
          `PC ComfyUI 검사 완료 (${res.nodeCount}개 노드 · 누락 노드 ${res.missingNodes.length}개 · 누락 모델 ${res.missingModels.length}개${
            res.hasComfyManager ? ' · ComfyUI-Manager 자동설치 가능' : ''
          })`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'PC ComfyUI 서버에 연결하지 못했습니다. 주소와 --listen 옵션을 확인해 주세요.'
      );
    } finally {
      setInspecting(false);
    }
  };

  const handleInstallNode = async (item: ComfyMissingNodeItem) => {
    setInstallingId(`node-${item.classType}`);
    setError(null);
    try {
      const msg = await installComfyMissingNodeOnPc(settings, item);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '커스텀 노드 설치 실패');
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallModel = async (item: ComfyMissingModelItem) => {
    setInstallingId(`model-${item.fileName}`);
    setError(null);
    try {
      const msg = await installComfyMissingModelOnPc(settings, item);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '모델 자동 다운로드 실패');
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallAllMissing = async () => {
    if (!inspection) return;
    setInstallingAll(true);
    setError(null);
    let doneCount = 0;
    const errors: string[] = [];
    try {
      for (const n of inspection.missingNodes) {
        if (!n.installableViaManager) continue;
        try {
          await installComfyMissingNodeOnPc(settings, n);
          doneCount++;
        } catch (err) {
          errors.push(`${n.classType}: ${err instanceof Error ? err.message : '실패'}`);
        }
      }
      for (const m of inspection.missingModels) {
        if (!m.installableViaManager) continue;
        try {
          await installComfyMissingModelOnPc(settings, m);
          doneCount++;
        } catch (err) {
          errors.push(`${m.fileName}: ${err instanceof Error ? err.message : '실패'}`);
        }
      }
      if (errors.length > 0) {
        setError(`일부 항목 실패: ${errors.join(' / ')}`);
      }
      if (doneCount > 0) {
        setNotice(
          `총 ${doneCount}개 누락 노드/모델을 PC ComfyUI-Manager에 자동 설치했습니다. [PC ComfyUI 재시작] 후 다시 검사해 주세요.`
        );
      }
    } finally {
      setInstallingAll(false);
    }
  };

  const handleRebootPc = async () => {
    setRebooting(true);
    setError(null);
    try {
      await rebootComfyPcServer(settings);
      setNotice('PC ComfyUI 재시작을 요청했습니다. 약 10~20초 후 [PC 검사]를 다시 눌러주세요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '재시작 요청 실패');
    } finally {
      setRebooting(false);
    }
  };

  const handleRunOnPc = async () => {
    if (!parsedLocal.apiGraph) {
      setError(
        '실행 가능한 API 형식 워크플로우 JSON이 아닙니다. ComfyUI PC에서 [Workflow → Export (API)]로 저장한 JSON을 불러와 주세요.'
      );
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runComfyWorkflowOnPc(
        settings,
        parsedLocal.apiGraph,
        fieldOverrides,
        ctrl.signal
      );
      const posField = inspection?.editableFields.find((f) => f.kind === 'positive');
      const posVal = posField
        ? String(fieldOverrides[`${posField.nodeId}.${posField.inputKey}`] ?? posField.value)
        : 'ComfyUI PC Workflow';
      onImageGenerated({
        id: `comfy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: res.dataUrl,
        prompt: posVal,
        negativePrompt: '',
        width: settings.imgWidth,
        height: settings.imgHeight,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: 'comfyui',
        createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      });
      setNotice('PC ComfyUI 워크플로우 실행 완료! 결과 이미지가 갤러리에 저장되었습니다.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('PC ComfyUI 실행을 중단했습니다.');
      } else {
        setError(err instanceof Error ? err.message : 'PC ComfyUI 실행 실패');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const inputClass =
    'w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  const autoInstallableCount =
    (inspection?.missingNodes.filter((n) => n.installableViaManager).length || 0) +
    (inspection?.missingModels.filter((m) => m.installableViaManager).length || 0);

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportJsonFile}
      />

      {/* PC Connection & Workflow JSON Loader */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              ComfyChair 스타일 PC ComfyUI 워크플로우 원격 실행
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              JSON 워크플로우를 PC ComfyUI로 전송하기 전에 누락된 커스텀 노드와 모델을 자동 탐지하고 ComfyUI-Manager로 원격 설치합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettingsApp}
            className="text-xs font-medium text-[#3B9EFF] hover:underline whitespace-nowrap"
          >
            ComfyUI 주소 · 인증키 설정
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            value={settings.comfyBaseUrl}
            onChange={(e) => onUpdateSettings({ comfyBaseUrl: e.target.value })}
            placeholder="http://192.168.0.10:8188 (PC LAN 또는 터널 URL)"
            className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileJson className="w-4 h-4 text-[#3B9EFF]" />
            JSON 불러오기
          </button>
        </div>

        {/* Starter templates + 1-tap Default Chat Tool button */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {COMFY_WORKFLOW_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onUpdateSettings({ comfyCustomWorkflowJson: tpl.json });
                  setInspection(null);
                  setFieldOverrides({});
                  setNotice(`'${tpl.label}' 템플릿을 불러왔습니다. [PC 검사]를 눌러주세요.`);
                  setError(null);
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-[#3B9EFF]"
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onUpdateSettings({ imageBackend: 'comfyui' });
              setNotice(
                'ComfyUI (현재 워크플로우)를 기본 이미지 생성 툴로 지정했습니다. 이제 채팅창 [장면 생성]을 누르면 이 워크플로우로 자동 전송됩니다.'
              );
            }}
            className={`min-h-[34px] px-3 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap ${
              settings.imageBackend === 'comfyui'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-[#3B9EFF] hover:bg-[#3B9EFF]/20'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {settings.imageBackend === 'comfyui'
              ? '채팅 기본 생성 툴로 지정됨'
              : '채팅 기본 생성 툴로 지정'}
          </button>
        </div>

        <textarea
          rows={5}
          value={settings.comfyCustomWorkflowJson}
          onChange={(e) => onUpdateSettings({ comfyCustomWorkflowJson: e.target.value })}
          placeholder='ComfyUI에서 [Export (API)]한 워크플로우 JSON을 붙여넣거나 위 버튼으로 불러오세요...'
          spellCheck={false}
          className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
        />

        {parsedLocal.format === 'ui_graph' && (
          <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              일반 UI 그래프 JSON이 감지되었습니다. 누락 노드 탐지는 가능하지만, 원격 이미지 생성까지 실행하려면 PC ComfyUI 설정에서 Dev Mode를 켠 뒤 <strong>Export (API)</strong> 형식 JSON을 사용해 주세요.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={inspecting || !settings.comfyCustomWorkflowJson.trim()}
            onClick={() => void handleInspectOnPc()}
            className="min-h-[44px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Wrench className={`w-4 h-4 ${inspecting ? 'animate-spin' : ''}`} />
            {inspecting ? 'PC 검사 중...' : 'PC 검사 · 누락 탐지'}
          </button>

          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Square className="w-4 h-4 fill-current" />
              PC 실행 중단 ({String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
              {String(elapsedSec % 60).padStart(2, '0')})
            </button>
          ) : (
            <button
              type="button"
              disabled={!parsedLocal.apiGraph}
              onClick={() => void handleRunOnPc()}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              PC ComfyUI에서 실행 (타임아웃 없음)
            </button>
          )}
        </div>

        {notice && (
          <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError(null)} className="text-rose-500 shrink-0">
              닫기
            </button>
          </div>
        )}
      </section>

      {/* Missing Custom Nodes & Missing Models Auto-Installer */}
      {inspection && (inspection.missingNodes.length > 0 || inspection.missingModels.length > 0) && (
        <section className="rounded-2xl border border-amber-500/40 bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                누락된 노드 ({inspection.missingNodes.length}) · 모델 ({inspection.missingModels.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {inspection.hasComfyManager
                  ? 'PC에 ComfyUI-Manager가 감지되었습니다. 원터치로 자동 다운로드 및 설치할 수 있습니다.'
                  : 'PC에 ComfyUI-Manager가 감지되지 않았습니다. 아래 저장소/다운로드 링크를 확인하거나 ComfyUI-Manager를 설치해 주세요.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {autoInstallableCount > 0 && (
                <button
                  type="button"
                  disabled={installingAll}
                  onClick={() => void handleInstallAllMissing()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {installingAll ? '일괄 설치 중...' : `자동 설치 가능 ${autoInstallableCount}개 모두 설치`}
                </button>
              )}
              {inspection.hasComfyManager && (
                <button
                  type="button"
                  disabled={rebooting}
                  onClick={() => void handleRebootPc()}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${rebooting ? 'animate-spin' : ''}`} />
                  PC ComfyUI 재시작
                </button>
              )}
            </div>
          </div>

          {/* Missing Custom Nodes List */}
          {inspection.missingNodes.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                누락 커스텀 노드
              </p>
              {inspection.missingNodes.map((node) => (
                <div
                  key={node.classType}
                  className="p-3 rounded-xl border border-slate-200 dark:border-[#252A36] bg-slate-50 dark:bg-[#161920] flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                      {node.classType}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 truncate">
                      {node.packageName || node.repoUrl || '매칭되는 ComfyUI-Manager 패키지 미발견'}
                    </p>
                  </div>
                  {node.installableViaManager ? (
                    <button
                      type="button"
                      disabled={installingId === `node-${node.classType}`}
                      onClick={() => void handleInstallNode(node)}
                      className="min-h-[34px] px-3 rounded-lg bg-[#3B9EFF] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {installingId === `node-${node.classType}` ? '설치 중...' : 'PC에 자동 설치'}
                    </button>
                  ) : node.repoUrl ? (
                    <span className="text-[11px] font-mono text-[#3B9EFF] truncate max-w-[200px]">
                      {node.repoUrl}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {/* Missing Models List */}
          {inspection.missingModels.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                누락 모델 파일
              </p>
              {inspection.missingModels.map((mod) => (
                <div
                  key={`${mod.nodeId}-${mod.fileName}`}
                  className="p-3 rounded-xl border border-slate-200 dark:border-[#252A36] bg-slate-50 dark:bg-[#161920] flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                      {mod.fileName}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      저장 폴더: models/{mod.targetFolder} ({mod.classType})
                    </p>
                  </div>
                  {mod.installableViaManager ? (
                    <button
                      type="button"
                      disabled={installingId === `model-${mod.fileName}`}
                      onClick={() => void handleInstallModel(mod)}
                      className="min-h-[34px] px-3 rounded-lg bg-[#3B9EFF] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {installingId === `model-${mod.fileName}` ? '받는 중...' : 'PC에 자동 다운로드'}
                    </button>
                  ) : (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">
                      수동 배치 필요
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Auto-extracted Mobile Editable Inputs (ComfyChair-style) */}
      {inspection && inspection.editableFields.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              워크플로우 빠른 파라미터 편집 ({inspection.editableFields.length}개 감지됨)
            </h3>
            <button
              type="button"
              onClick={() => {
                const next = { ...fieldOverrides };
                for (const f of inspection.editableFields) {
                  if (f.kind === 'seed') {
                    next[`${f.nodeId}.${f.inputKey}`] = Math.floor(Math.random() * 2147483647);
                  }
                }
                setFieldOverrides(next);
              }}
              className="text-xs font-medium text-[#3B9EFF] hover:underline flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              시드 무작위
            </button>
          </div>

          <div className="space-y-2.5">
            {inspection.editableFields.map((field) => {
              const compoundKey = `${field.nodeId}.${field.inputKey}`;
              const curVal = fieldOverrides[compoundKey] ?? field.value;
              const isMultiline = field.kind === 'positive' || field.kind === 'negative' || field.kind === 'text';

              return (
                <div key={compoundKey} className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    #{field.nodeId} {field.nodeTitle} · <span className="font-mono text-[#3B9EFF]">{field.inputKey}</span>
                    {field.kind === 'positive' ? ' (긍정 프롬프트)' : field.kind === 'negative' ? ' (네거티브)' : ''}
                  </label>
                  {isMultiline ? (
                    <textarea
                      rows={field.kind === 'positive' ? 3 : 2}
                      value={String(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({ ...prev, [compoundKey]: e.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                    />
                  ) : typeof field.value === 'number' ? (
                    <input
                      type="number"
                      step={field.kind === 'cfg' ? '0.5' : '1'}
                      value={Number(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({
                          ...prev,
                          [compoundKey]: Number(e.target.value),
                        }))
                      }
                      className={inputClass}
                    />
                  ) : (
                    <input
                      type="text"
                      value={String(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({ ...prev, [compoundKey]: e.target.value }))
                      }
                      className={inputClass}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
