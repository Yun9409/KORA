import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  Minus,
  Network,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  Upload,
  AlertCircle,
  BookOpen,
  Check,
  FolderOpen,
  ListOrdered,
  Square,
  X,
} from 'lucide-react';
import type {
  CustomTagEntry,
  EngineSettings,
  GalleryItem,
  ImageGenConfig,
  LocalModel,
  MediaQueueJob,
  VideoGenConfig,
  WorkflowEdge,
  WorkflowNode,
} from '../types/studio';
import {
  DANBOORU_KR_DICTIONARY,
  GENERATED_ASSETS,
  SAMPLER_LIST,
  SCHEDULER_LIST,
} from '../data/defaults';
import {
  buildComfyApiWorkflow,
  buildComfyVideoWorkflow,
  combinePromptWithPrefix,
  COMFY_WORKFLOW_PRESETS,
  detectMissingComfyNodes,
  generateWithComfyUI,
  generateWithForge,
  installComfyCustomNode,
  sendLocalLlmChat,
  testComfyConnection,
  testForgeConnection,
} from '../utils/localBackends';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';

const CUSTOM_TAG_DICT_KEY = 'kora_custom_tag_dict_v1';

function loadCustomTagDict(): CustomTagEntry[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TAG_DICT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomTagEntry =>
        Boolean(item) && typeof item.ko === 'string' && typeof item.en === 'string'
    );
  } catch {
    return [];
  }
}

function parseTagDictionaryText(rawText: string): CustomTagEntry[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const results: CustomTagEntry[] = [];
  const hasHangul = (s: string) => /[가-힣]/.test(s);

  // Try JSON first
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const row of parsed) {
          if (row && typeof row === 'object') {
            const obj = row as Record<string, unknown>;
            const ko = String(obj.ko ?? obj.kr ?? obj.korean ?? obj.kor ?? '').trim();
            const en = String(obj.en ?? obj.tag ?? obj.english ?? obj.eng ?? '').trim();
            if (ko && en) results.push({ ko, en });
          }
        }
        if (results.length > 0) return results;
      } else if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v !== 'string') continue;
          const a = k.trim();
          const b = v.trim();
          if (!a || !b) continue;
          if (hasHangul(a) && !hasHangul(b)) results.push({ ko: a, en: b });
          else if (hasHangul(b) && !hasHangul(a)) results.push({ ko: b, en: a });
          else results.push({ ko: a, en: b });
        }
        if (results.length > 0) return results;
      }
    } catch {
      // Fall through to line-based parser
    }
  }

  // CSV / TSV / TXT ("한국어, english_tag" or "english_tag, 한국어" or "key=val")
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#') || clean.startsWith('//')) continue;
    let parts: string[] = [];
    if (clean.includes('\t')) parts = clean.split('\t');
    else if (clean.includes('|')) parts = clean.split('|');
    else if (clean.includes('=')) parts = clean.split('=');
    else if (clean.includes(':')) parts = clean.split(':');
    else parts = clean.split(',');

    if (parts.length < 2) continue;
    const first = parts[0].trim().replace(/^["']|["']$/g, '');
    const second = parts.slice(1).join(',').trim().replace(/^["']|["']$/g, '');
    if (!first || !second) continue;
    // Skip CSV header rows
    if (
      /^(ko|kr|korean|한국어|태그)$/i.test(first) &&
      /^(en|eng|english|tag|영어|영문)$/i.test(second)
    ) {
      continue;
    }
    if (hasHangul(first) && !hasHangul(second)) {
      results.push({ ko: first, en: second });
    } else if (hasHangul(second) && !hasHangul(first)) {
      results.push({ ko: second, en: first });
    } else {
      results.push({ ko: first, en: second });
    }
  }
  return results;
}

function getParentDir(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx > 0 ? filePath.slice(0, idx) : '';
}

interface MediaStudioProps {
  mode: 'image' | 'video';
  models: LocalModel[];
  onUpdateModel?: (model: LocalModel) => void;
  imageConfig: ImageGenConfig;
  videoConfig: VideoGenConfig;
  onUpdateImageConfig: (patch: Partial<ImageGenConfig>) => void;
  onUpdateVideoConfig: (patch: Partial<VideoGenConfig>) => void;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  onUpdateNodes: (nodes: WorkflowNode[]) => void;
  queue: MediaQueueJob[];
  onAddQueueJob: (job: MediaQueueJob) => void;
  onUpdateQueueJob: (id: string, patch: Partial<MediaQueueJob>) => void;
  onClearQueue: () => void;
  galleryItems: GalleryItem[];
  onAddGalleryItem: (item: GalleryItem) => void;
  onToggleGalleryFavorite: (id: string) => void;
  onDeleteGalleryItem: (id: string) => void;
  onClearGallery: () => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onSwitchToVideoWithImage: (dataUrl: string) => void;
  onOpenModelsTab: () => void;
}

const SIZE_PRESETS = [
  { label: '1024×1024', w: 1024, h: 1024 },
  { label: '768×1024', w: 768, h: 1024 },
  { label: '1024×768', w: 1024, h: 768 },
  { label: '1536×1536', w: 1536, h: 1536 },
  { label: '2048×2048', w: 2048, h: 2048 },
  { label: '1152×2048', w: 1152, h: 2048 },
  { label: '2048×1152', w: 2048, h: 1152 },
];

export const MediaStudio: React.FC<MediaStudioProps> = ({
  mode,
  models,
  onUpdateModel,
  imageConfig,
  videoConfig,
  onUpdateImageConfig,
  onUpdateVideoConfig,
  nodes,
  edges,
  onUpdateNodes,
  queue,
  onAddQueueJob,
  onUpdateQueueJob,
  onClearQueue,
  galleryItems,
  onAddGalleryItem,
  onToggleGalleryFavorite,
  onDeleteGalleryItem,
  onClearGallery,
  settings,
  onUpdateSettings,
  onSwitchToVideoWithImage,
  onOpenModelsTab,
}) => {
  const isNative = isNativeAndroidApp();
  const [viewMode, setViewMode] = useState<'default' | 'node' | 'gallery'>('default');
  const [galleryFilter, setGalleryFilter] = useState<'all' | 'image' | 'video' | 'favorite'>('all');
  const [gallerySearch, setGallerySearch] = useState('');
  const [selectedGalleryItem, setSelectedGalleryItem] = useState<GalleryItem | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    dit: true,
    loras: true,
    sampling: true,
    hires: false,
    advanced: false,
    slg: false,
    controlnet: false,
    pulid: false,
    vae: true,
  });
  const [selectedNodeId, setSelectedNodeId] = useState<string>(nodes[0]?.id || '');
  const [draggingNode, setDraggingNode] = useState<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isNativeSdRunning, setIsNativeSdRunning] = useState(false);
  const [sdLiveLog, setSdLiveLog] = useState('');
  const [customTagDict, setCustomTagDict] = useState<CustomTagEntry[]>(() => loadCustomTagDict());
  const [showTagDictModal, setShowTagDictModal] = useState(false);
  const [newTagKo, setNewTagKo] = useState('');
  const [newTagEn, setNewTagEn] = useState('');
  const [tagDictSearch, setTagDictSearch] = useState('');
  const [statusBanner, setStatusBanner] = useState<{
    type: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [syncingBackend, setSyncingBackend] = useState(false);
  const [installingNodeType, setInstallingNodeType] = useState<string | null>(null);
  const [copiedCloneCmd, setCopiedCloneCmd] = useState<string | null>(null);
  const [pickingDitSlot, setPickingDitSlot] = useState<'vae' | 'clipL' | 't5xxl' | 'clipG' | null>(null);
  const [showAddLoraBox, setShowAddLoraBox] = useState(false);
  const [customLoraInput, setCustomLoraInput] = useState('');
  const [selectedServerLora, setSelectedServerLora] = useState('');

  const img2imgInputRef = useRef<HTMLInputElement>(null);
  const controlNetInputRef = useRef<HTMLInputElement>(null);
  const videoImgInputRef = useRef<HTMLInputElement>(null);
  const comfyJsonInputRef = useRef<HTMLInputElement>(null);
  const ditComponentFileRef = useRef<HTMLInputElement>(null);
  const loraFileInputRef = useRef<HTMLInputElement>(null);
  const galleryImportInputRef = useRef<HTMLInputElement>(null);
  const tagDictFileRef = useRef<HTMLInputElement>(null);

  const saveCustomTagDict = (next: CustomTagEntry[]) => {
    setCustomTagDict(next);
    try {
      localStorage.setItem(CUSTOM_TAG_DICT_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota error
    }
  };

  const handleUploadTagDictFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseTagDictionaryText(text);
      if (parsed.length === 0) {
        setStatusBanner({
          type: 'error',
          text: `"${file.name}"에서 유효한 태그 쌍을 찾지 못했습니다. CSV/TXT (한국어, english_tag) 또는 JSON 형식을 사용하세요.`,
        });
        return;
      }
      const map = new Map<string, CustomTagEntry>();
      for (const item of customTagDict) {
        map.set(`${item.ko.toLowerCase()}::${item.en.toLowerCase()}`, item);
      }
      for (const item of parsed) {
        map.set(`${item.ko.toLowerCase()}::${item.en.toLowerCase()}`, item);
      }
      const merged = Array.from(map.values());
      saveCustomTagDict(merged);
      setStatusBanner({
        type: 'success',
        text: `커스텀 태그 사전 "${file.name}"에서 ${parsed.length}개 항목을 불러왔습니다 (총 ${merged.length}개).`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: `태그 사전 읽기 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handlePickDitFile = async (slot: 'vae' | 'clipL' | 't5xxl' | 'clipG') => {
    if (isNative) {
      try {
        const picked = await KoraOnDevice.pickModelFile();
        if (picked?.path) {
          if (mode === 'image') {
            onUpdateImageConfig({
              ditComponents: { ...imageConfig.ditComponents, [slot]: picked.path },
            });
          } else {
            onUpdateVideoConfig({
              ditComponents: { ...videoConfig.ditComponents, [slot]: picked.path },
            });
          }
          setStatusBanner({
            type: 'success',
            text: `${slot.toUpperCase()} 파일 경로 연결됨: ${picked.path}`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!/cancel/i.test(msg)) {
          setStatusBanner({ type: 'error', text: `파일 선택 오류: ${msg || '취소됨'}` });
        }
      }
      return;
    }
    setPickingDitSlot(slot);
    ditComponentFileRef.current?.click();
  };

  const handleBindCurrentModelFile = async () => {
    const target = mode === 'image' ? selectedImageModel : selectedVideoModel;
    if (!target || !onUpdateModel) return;
    if (!isNative) {
      onOpenModelsTab();
      return;
    }
    try {
      const picked = await KoraOnDevice.pickModelFile();
      if (picked?.path) {
        onUpdateModel({
          ...target,
          filePath: picked.path,
          fileName: picked.name || target.fileName,
          sizeMB: picked.sizeBytes
            ? Math.max(1, Math.round(picked.sizeBytes / (1024 * 1024)))
            : target.sizeMB,
        });
        setStatusBanner({
          type: 'success',
          text: `"${target.name}" 모델에 실제 기기 파일이 연결되었습니다: ${picked.path}`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel/i.test(msg)) {
        setStatusBanner({ type: 'error', text: `모델 파일 연결 실패: ${msg || '알 수 없는 오류'}` });
      }
    }
  };

  const handleCancelNativeSd = async () => {
    if (!isNative) return;
    try {
      await KoraOnDevice.cancelSdGenerate();
      setIsNativeSdRunning(false);
      setStatusBanner({ type: 'info', text: '온디바이스 sd.cpp 이미지 생성을 중단했습니다.' });
    } catch {
      // Ignore
    }
  };

  const imageModels = useMemo(
    () => models.filter((m) => m.category === 'image'),
    [models]
  );
  const videoModels = useMemo(
    () => models.filter((m) => m.category === 'video'),
    [models]
  );
  const loraModels = useMemo(
    () => models.filter((m) => m.category === 'lora'),
    [models]
  );

  const selectedImageModel =
    imageModels.find((m) => m.id === imageConfig.modelId) || imageModels[0];
  const selectedVideoModel =
    videoModels.find((m) => m.id === videoConfig.modelId) || videoModels[0];

  const activeComfyWorkflow = useMemo(
    () =>
      mode === 'image'
        ? buildComfyApiWorkflow(imageConfig, selectedImageModel)
        : buildComfyVideoWorkflow(videoConfig, selectedVideoModel),
    [mode, imageConfig, videoConfig, selectedImageModel, selectedVideoModel]
  );

  const missingComfyNodes = useMemo(
    () => detectMissingComfyNodes(activeComfyWorkflow, settings.comfyInstalledNodes),
    [activeComfyWorkflow, settings.comfyInstalledNodes]
  );

  const comfyPresetsForMode = useMemo(
    () => COMFY_WORKFLOW_PRESETS.filter((p) => p.category === mode),
    [mode]
  );

  const handleSyncMediaServer = async () => {
    setSyncingBackend(true);
    setStatusBanner(null);
    try {
      if (settings.mediaBackend === 'forge') {
        const res = await testForgeConnection(settings.forgeUrl, settings.forgeAccessToken);
        if (res.ok) {
          onUpdateSettings({
            forgeFetchedModels: res.models || [],
            forgeFetchedLoras: res.loras || [],
          });
          setStatusBanner({ type: 'success', text: res.message });
        } else {
          setStatusBanner({ type: 'error', text: res.message });
        }
      } else if (settings.mediaBackend === 'comfyui') {
        const res = await testComfyConnection(settings.comfyUrl, settings.comfyAccessToken);
        if (res.ok) {
          onUpdateSettings({
            comfyFetchedModels: res.models || [],
            comfyFetchedLoras: res.loras || [],
            comfyFetchedVaes: res.vaes || [],
            comfyFetchedClips: res.clips || [],
            comfyInstalledNodes: res.installedNodes || [],
            comfyManagerAvailable: Boolean(res.managerAvailable),
          });
          setStatusBanner({ type: 'success', text: res.message });
        } else {
          setStatusBanner({ type: 'error', text: res.message });
        }
      }
    } finally {
      setSyncingBackend(false);
    }
  };

  const handleUploadComfyJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text); // Validate JSON
      onUpdateImageConfig({
        comfyWorkflowPresetId: 'custom_json',
        customComfyWorkflowJson: text,
      });
      setStatusBanner({
        type: 'success',
        text: `커스텀 ComfyUI API 워크플로우 "${file.name}"를 불러왔습니다. 프롬프트·시드·스텝·해상도가 자동 주입됩니다.`,
      });
    } catch {
      setStatusBanner({
        type: 'error',
        text: '올바른 ComfyUI API 형식의 JSON 파일이 아닙니다 (ComfyUI에서 Save (API Format)으로 내보낸 JSON을 사용하세요).',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleInstallMissingNode = async (classType: string, repoUrl: string) => {
    setInstallingNodeType(classType);
    try {
      const res = await installComfyCustomNode(
        settings.comfyUrl,
        repoUrl,
        settings.comfyAccessToken
      );
      setStatusBanner({
        type: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } finally {
      setInstallingNodeType(null);
    }
  };

  const toggleSection = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  // Live Danbooru + User Custom Tag Dictionary Korean/English autocomplete
  const tagSuggestions = useMemo(() => {
    if (!settings.tagAutocomplete || mode !== 'image') return [];
    const lastToken = imageConfig.prompt.split(',').pop()?.trim().toLowerCase() || '';
    if (lastToken.length < 1) return [];
    const seen = new Set<string>();
    const combined: Array<{ tag: string; kr: string; isCustom?: boolean }> = [];
    for (const item of customTagDict) {
      const k = item.en.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        combined.push({ tag: item.en, kr: item.ko, isCustom: true });
      }
    }
    for (const item of DANBOORU_KR_DICTIONARY) {
      const k = item.tag.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        combined.push({ tag: item.tag, kr: item.kr, isCustom: false });
      }
    }
    return combined
      .filter(
        (item) =>
          item.tag.toLowerCase().includes(lastToken) ||
          item.kr.toLowerCase().includes(lastToken)
      )
      .slice(0, 6);
  }, [imageConfig.prompt, settings.tagAutocomplete, mode, customTagDict]);

  const applyTagSuggestion = (tag: string) => {
    const parts = imageConfig.prompt.split(',');
    parts[parts.length - 1] = ` ${tag}`;
    const cleaned = parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join(', ');
    onUpdateImageConfig({ prompt: `${cleaned}, ` });
  };

  const handleImageFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'img2img' | 'controlnet' | 'video_i2v'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (target === 'img2img') {
        onUpdateImageConfig({ img2imgDataUrl: dataUrl });
      } else if (target === 'controlnet') {
        onUpdateImageConfig({
          controlNet: { ...imageConfig.controlNet, enabled: true, imageDataUrl: dataUrl },
        });
      } else {
        onUpdateVideoConfig({ mode: 'i2v', sourceImageDataUrl: dataUrl });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const applyOfflineDictionary = (rawPrompt: string): { result: string; matchedCount: number } => {
    let converted = rawPrompt;
    let matchedCount = 0;
    const allEntries: Array<{ ko: string; en: string }> = [
      ...customTagDict,
      ...DANBOORU_KR_DICTIONARY.map((d) => ({ ko: d.kr, en: d.tag })),
    ].sort((a, b) => b.ko.length - a.ko.length);

    for (const entry of allEntries) {
      if (entry.ko && converted.includes(entry.ko)) {
        converted = converted.split(entry.ko).join(entry.en);
        matchedCount += 1;
      }
    }
    const cleaned = converted
      .split(/[,\n]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .join(', ');
    return { result: cleaned, matchedCount };
  };

  const hasConnectedLlm = Boolean(!settings.useBuiltInFreeChat && settings.llmBaseUrl.trim());

  const handleEnhancePrompt = async () => {
    const prompt = mode === 'image' ? imageConfig.prompt : videoConfig.prompt;
    if (!prompt.trim() || isEnhancing) return;
    setIsEnhancing(true);
    setStatusBanner(null);
    const style = mode === 'image' ? imageConfig.tagStyle : 'cinematic';

    try {
      // 1. If user has a connected LLM (embedded llama.cpp, OpenRouter, Ollama, LM Studio), use it!
      if (hasConnectedLlm) {
        const matchedCustom = customTagDict
          .filter((entry) => entry.ko && prompt.includes(entry.ko))
          .slice(0, 30);
        const dictHint =
          matchedCustom.length > 0
            ? `\n사용자의 커스텀 태그 사전 매핑을 반드시 우선 반영하세요:\n${matchedCustom
                .map((e) => `- "${e.ko}" -> "${e.en}"`)
                .join('\n')}`
            : '';

        const styleRule =
          style === 'danbooru'
            ? 'Convert the user prompt into clean comma-separated English Danbooru image tags (lowercase, underscores or spaces as appropriate, e.g. 1girl, silver hair, glowing eyes, moonlight).'
            : style === 'natural'
              ? 'Convert the user prompt into vivid, natural English prose suitable for Flux/Krea/Qwen-Image diffusion models.'
              : 'Convert the user prompt into a cinematic English visual description with lighting, camera angle, and motion cues.';

        const systemInstruction = `You are a diffusion prompt translator and tag organizer. ${styleRule} Preserve any existing English tags and LoRA syntax (<lora:...>). Output ONLY the final English prompt with no explanations, markdown, or quotes.${dictHint}`;

        try {
          const llmRes = await sendLocalLlmChat(settings, systemInstruction, [
            { role: 'user', content: prompt },
          ]);
          const cleaned = llmRes.text
            .replace(/^```[a-z]*\s*/i, '')
            .replace(/```$/i, '')
            .replace(/^["']|["']$/g, '')
            .trim();
          if (cleaned) {
            if (mode === 'image') onUpdateImageConfig({ prompt: cleaned });
            else onUpdateVideoConfig({ prompt: cleaned });
            setStatusBanner({
              type: 'success',
              text: `연결된 LLM (${llmRes.model || settings.llmModelName})으로 한→영 태그를 정리했습니다.${
                matchedCustom.length > 0 ? ` (커스텀 사전 ${matchedCustom.length}개 반영)` : ''
              }`,
            });
            return;
          }
        } catch (llmErr) {
          // Fall back to offline tag dictionary and explain honestly
          const fallback = applyOfflineDictionary(prompt);
          if (mode === 'image') onUpdateImageConfig({ prompt: fallback.result });
          else onUpdateVideoConfig({ prompt: fallback.result });
          setStatusBanner({
            type: 'info',
            text: `LLM 호출 실패(${llmErr instanceof Error ? llmErr.message : '응답 없음'}) → 커스텀/내장 태그 사전으로 ${fallback.matchedCount}개 항목을 치환했습니다.`,
          });
          return;
        }
      }

      // 2. If running on native Android without LLM connected, apply custom + built-in tag dictionary
      if (isNative) {
        const offline = applyOfflineDictionary(prompt);
        if (mode === 'image') onUpdateImageConfig({ prompt: offline.result });
        else onUpdateVideoConfig({ prompt: offline.result });
        setStatusBanner({
          type: offline.matchedCount > 0 ? 'success' : 'info',
          text:
            offline.matchedCount > 0
              ? `태그 사전(커스텀 ${customTagDict.length}개 + 내장)으로 ${offline.matchedCount}개 한국어 태그를 변환했습니다. 문장 단위 AI 번역은 설정/채팅에서 LLM을 연결하세요.`
              : `사전에 일치하는 한국어 태그가 없습니다. [태그 사전]에 CSV/TXT/JSON 사전을 올리거나 설정에서 LLM(내장 llama.cpp · OpenRouter)을 연결하세요.`,
        });
        return;
      }

      // 3. Web preview mode fallback to backend endpoint, or offline dictionary
      const res = await fetch('/api/prompt/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, style }),
      });
      const data = (await res.json()) as { enhanced?: string; error?: string };
      if (!res.ok) throw new Error(data.error || '프롬프트 변환 실패');
      if (data.enhanced) {
        if (mode === 'image') onUpdateImageConfig({ prompt: data.enhanced });
        else onUpdateVideoConfig({ prompt: data.enhanced });
        setStatusBanner({ type: 'success', text: '프롬프트를 영문 확산 태그로 정리했습니다.' });
      }
    } catch (err) {
      const offline = applyOfflineDictionary(prompt);
      if (offline.matchedCount > 0) {
        if (mode === 'image') onUpdateImageConfig({ prompt: offline.result });
        else onUpdateVideoConfig({ prompt: offline.result });
        setStatusBanner({
          type: 'info',
          text: `사전 치환 완료(${offline.matchedCount}개). (${err instanceof Error ? err.message : 'LLM 미연결'})`,
        });
      } else {
        setStatusBanner({
          type: 'error',
          text: err instanceof Error ? err.message : '프롬프트 보정 오류',
        });
      }
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleRunGeneration = async () => {
    setStatusBanner(null);
    const activeSeed =
      mode === 'image'
        ? imageConfig.seedLocked && imageConfig.seed >= 0
          ? imageConfig.seed
          : Math.floor(Math.random() * 2147483647)
        : videoConfig.seedLocked && videoConfig.seed >= 0
          ? videoConfig.seed
          : Math.floor(Math.random() * 2147483647);

    const jobId = `job-${Date.now()}`;
    const totalSteps = mode === 'image' ? imageConfig.steps : videoConfig.steps;
    const modelName =
      mode === 'image'
        ? selectedImageModel?.name || '로컬 이미지 모델'
        : selectedVideoModel?.name || '로컬 비디오 모델';

    const fullPromptText =
      mode === 'image'
        ? combinePromptWithPrefix(imageConfig.promptPrefix, imageConfig.prompt)
        : combinePromptWithPrefix(videoConfig.promptPrefix, videoConfig.prompt);

    const newJob: MediaQueueJob = {
      id: jobId,
      type: mode,
      prompt: fullPromptText,
      modelName,
      backend: settings.mediaBackend === 'sdcpp_lan' ? 'sd.cpp' : settings.mediaBackend,
      status: 'running',
      currentStep: 1,
      totalSteps,
      width: mode === 'image' ? imageConfig.width : videoConfig.width,
      height: mode === 'image' ? imageConfig.height : videoConfig.height,
      seed: activeSeed,
      createdAt: new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    onAddQueueJob(newJob);

    const recordToUnifiedGallery = (
      mediaUrl: string | undefined,
      finalSeed: number,
      backendTag: GalleryItem['backend']
    ) => {
      if (!mediaUrl) return;
      const activeLoras = (mode === 'image' ? imageConfig.loras : videoConfig.loras)
        .filter((l) => l.enabled)
        .map((l) => ({ name: l.name, fileName: l.fileName, weight: l.weight }));
      onAddGalleryItem({
        id: `gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: mode,
        mediaUrl,
        prompt: fullPromptText,
        negativePrompt:
          mode === 'image'
            ? combinePromptWithPrefix(imageConfig.negativePrefix, imageConfig.negativePrompt)
            : videoConfig.negativePrompt,
        modelName,
        backend: backendTag,
        width: mode === 'image' ? imageConfig.width : videoConfig.width,
        height: mode === 'image' ? imageConfig.height : videoConfig.height,
        steps: totalSteps,
        cfgScale: mode === 'image' ? imageConfig.cfgScale : videoConfig.cfgScale,
        seed: finalSeed,
        sampler: mode === 'image' ? imageConfig.sampler : videoConfig.sampler,
        loras: activeLoras,
        favorite: false,
        createdAt: new Date().toLocaleString('ko-KR', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        }),
        timestamp: Date.now(),
      });
    };

    try {
      if (mode === 'image' && settings.mediaBackend === 'forge') {
        const result = await generateWithForge(
          settings.forgeUrl,
          { ...imageConfig, seed: activeSeed },
          selectedImageModel,
          settings.forgeAccessToken
        );
        onUpdateQueueJob(jobId, {
          status: 'completed',
          currentStep: totalSteps,
          resultUrl: result.imageUrl,
          seed: result.seed,
        });
        recordToUnifiedGallery(result.imageUrl, result.seed, 'forge');
        setStatusBanner({
          type: 'success',
          text: `Forge 로컬 생성 완료 · 통합 갤러리에 저장됨 (Seed: ${result.seed})`,
        });
      } else if (settings.mediaBackend === 'comfyui') {
        const workflow =
          mode === 'image'
            ? buildComfyApiWorkflow({ ...imageConfig, seed: activeSeed }, selectedImageModel)
            : buildComfyVideoWorkflow({ ...videoConfig, seed: activeSeed }, selectedVideoModel);
        const result = await generateWithComfyUI(
          settings.comfyUrl,
          workflow,
          (progress) => {
            onUpdateQueueJob(jobId, {
              currentStep: progress.step,
              totalSteps: progress.totalSteps || totalSteps,
            });
          },
          settings.comfyAccessToken
        );
        onUpdateQueueJob(jobId, {
          status: 'completed',
          currentStep: totalSteps,
          resultUrl: result.mediaUrl,
        });
        recordToUnifiedGallery(result.mediaUrl, activeSeed, 'comfyui');
        setStatusBanner({
          type: 'success',
          text: `ComfyUI 워크플로우 완료 · 통합 갤러리에 저장됨 (Prompt ID: ${result.promptId.slice(0, 8)})`,
        });
      } else if (isNative && settings.mediaBackend === 'sdcpp_lan') {
        // Standalone embedded Android native sd.cpp binary execution
        if (mode === 'video') {
          throw new Error(
            'Wan 2.2 · MiniMax H3 같은 대형 비디오 생성 모델은 모바일 온디바이스 RAM 한계로 인해 PC ComfyUI API 백엔드로 실행해야 합니다. 상단 백엔드를 "PC ComfyUI API"로 전환하세요.'
          );
        }
        const modelPath = selectedImageModel?.filePath?.trim() || '';
        if (!modelPath) {
          throw new Error(
            `"${modelName}" 모델에 실제 기기 파일(.safetensors / .gguf)이 연결되어 있지 않습니다. 왼쪽 모델 카드의 [모델 파일 연결] 버튼이나 모델 허브의 [기기 모델 자동 스캔]으로 실제 파일을 지정하세요.`
          );
        }

        const dit = imageConfig.ditComponents;
        const activeLoras = imageConfig.loras.filter((l) => l.enabled);
        let promptWithLoras = fullPromptText;
        let loraDir = '';
        for (const lora of activeLoras) {
          if (lora.fileName.includes('/') && !loraDir) {
            loraDir = getParentDir(lora.fileName);
          }
          const baseName = lora.fileName.split(/[\\/]/).pop() || lora.fileName;
          const stem = baseName.replace(/\.(safetensors|ckpt|pt|gguf)$/i, '');
          const token = `<lora:${stem}:${lora.weight}>`;
          if (!promptWithLoras.includes(`<lora:${stem}:`)) {
            promptWithLoras = `${promptWithLoras}, ${token}`;
          }
        }
        if (!loraDir && activeLoras.length > 0) {
          loraDir = getParentDir(modelPath);
        }

        const useDiffusionModel = Boolean(
          dit.vae.trim() ||
            dit.t5xxl.trim() ||
            dit.clipL.trim() ||
            dit.clipG.trim() ||
            /flux|qwen|sd3|dit|wan/i.test(selectedImageModel?.baseArch || '')
        );

        const negativeCombined = combinePromptWithPrefix(
          imageConfig.negativePrefix,
          imageConfig.negativePrompt
        );

        setIsNativeSdRunning(true);
        setSdLiveLog('내장 sd.cpp 엔진을 초기화하는 중...');
        const listener = await KoraOnDevice.addListener('sdProgress', (ev) => {
          if (ev.line) setSdLiveLog(ev.line);
          if (typeof ev.step === 'number' && ev.step > 0) {
            onUpdateQueueJob(jobId, {
              currentStep: ev.step,
              totalSteps: ev.totalSteps || totalSteps,
            });
          }
        });

        try {
          const sdRes = await KoraOnDevice.runSdGenerate({
            modelPath,
            useDiffusionModel,
            vaePath: dit.vae.trim() || undefined,
            clipLPath: dit.clipL.trim() || undefined,
            clipGPath: dit.clipG.trim() || undefined,
            t5xxlPath: dit.t5xxl.trim() || undefined,
            loraDir: loraDir || undefined,
            prompt: promptWithLoras,
            negativePrompt: negativeCombined || undefined,
            width: imageConfig.width,
            height: imageConfig.height,
            steps: imageConfig.steps,
            cfgScale: imageConfig.cfgScale,
            seed: activeSeed,
            sampler: imageConfig.sampler,
            vaeTiling:
              imageConfig.vaeTiling.enabled === 'on' ||
              (imageConfig.vaeTiling.enabled === 'default' &&
                (imageConfig.width >= 1024 || imageConfig.height >= 1024)),
            clipOnCpu: dit.clipOnCpu,
            offloadToCpu: settings.lowVramMode || dit.clipOnCpu,
            initImageDataUrl: imageConfig.img2imgDataUrl || undefined,
            strength: imageConfig.denoisingStrength,
            threads: Math.max(2, settings.nThreads || 4),
          });
          onUpdateQueueJob(jobId, {
            status: 'completed',
            currentStep: totalSteps,
            resultUrl: sdRes.imageDataUrl,
            seed: activeSeed,
          });
          recordToUnifiedGallery(sdRes.imageDataUrl, activeSeed, 'sd.cpp');
          setStatusBanner({
            type: 'success',
            text: `내장 온디바이스 sd.cpp 생성 완료 · 통합 갤러리에 저장됨 (Seed: ${activeSeed})`,
          });
        } finally {
          await listener.remove().catch(() => {});
          setIsNativeSdRunning(false);
        }
      } else {
        // Direct LAN sd.cpp bridge POST (for web preview or remote LAN bridge)
        const targetUrl = `${settings.sdcppLanUrl.replace(/\/+$/, '')}/generate`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const res = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(settings.lanApiToken
                ? { Authorization: `Bearer ${settings.lanApiToken}` }
                : {}),
            },
            body: JSON.stringify({
              mode,
              model: modelName,
              prompt: fullPromptText,
              config: mode === 'image' ? imageConfig : videoConfig,
            }),
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as { url?: string; image?: string };
          const resultUrl =
            data.url || (data.image ? `data:image/png;base64,${data.image}` : undefined);
          onUpdateQueueJob(jobId, {
            status: 'completed',
            currentStep: totalSteps,
            resultUrl,
          });
          recordToUnifiedGallery(resultUrl, activeSeed, 'sd.cpp');
          setStatusBanner({
            type: 'success',
            text: '로컬 sd.cpp 생성 완료 · 통합 갤러리에 저장됨',
          });
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '로컬 생성 백엔드에 연결할 수 없습니다.';
      onUpdateQueueJob(jobId, {
        status: 'error',
        errorMessage: msg,
      });
      setStatusBanner({
        type: 'error',
        text:
          isNative && settings.mediaBackend === 'sdcpp_lan'
            ? `내장 sd.cpp 생성 오류: ${msg}`
            : `${settings.mediaBackend.toUpperCase()} 로컬 엔드포인트 연결 실패: ${msg}. 설정 탭에서 Forge(--api --cors-allow-origins=*) 또는 ComfyUI(--enable-cors-header) 실행 주소를 확인하거나 아래 ComfyUI JSON을 내보내세요.`,
      });
    }
  };

  const handleImportGalleryFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    files.forEach((file) => {
      const isVideo = file.type.startsWith('video/');
      const reader = new FileReader();
      reader.onload = () => {
        const mediaUrl = String(reader.result || '');
        if (!mediaUrl) return;
        onAddGalleryItem({
          id: `gal-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: isVideo ? 'video' : 'image',
          mediaUrl,
          prompt: file.name.replace(/\.[^.]+$/, ''),
          modelName: '로컬 가져온 파일',
          backend: 'imported',
          width: 0,
          height: 0,
          seed: -1,
          favorite: false,
          createdAt: new Date().toLocaleString('ko-KR', {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          }),
          timestamp: Date.now(),
        });
      };
      reader.readAsDataURL(file);
    });
    setStatusBanner({
      type: 'success',
      text: `${files.length}개 결과물을 통합 갤러리에 추가했습니다.`,
    });
    e.target.value = '';
  };

  const handleReuseGalleryParams = (item: GalleryItem) => {
    if (item.type === 'image') {
      onUpdateImageConfig({
        prompt: item.prompt,
        ...(item.negativePrompt ? { negativePrompt: item.negativePrompt } : {}),
        ...(item.width >= 256 ? { width: Math.min(2048, item.width) } : {}),
        ...(item.height >= 256 ? { height: Math.min(2048, item.height) } : {}),
        ...(item.seed >= 0 ? { seed: item.seed, seedLocked: true } : {}),
        ...(item.steps ? { steps: item.steps } : {}),
        ...(item.cfgScale ? { cfgScale: item.cfgScale } : {}),
      });
    } else {
      onUpdateVideoConfig({
        prompt: item.prompt,
        ...(item.negativePrompt ? { negativePrompt: item.negativePrompt } : {}),
        ...(item.width >= 384 ? { width: Math.min(2048, item.width) } : {}),
        ...(item.height >= 384 ? { height: Math.min(2048, item.height) } : {}),
        ...(item.seed >= 0 ? { seed: item.seed, seedLocked: true } : {}),
      });
    }
    setSelectedGalleryItem(null);
    setViewMode('default');
    setStatusBanner({
      type: 'success',
      text: '갤러리 항목의 프롬프트와 시드 설정을 현재 패널에 불러왔습니다.',
    });
  };

  const handleCopyComfyJson = () => {
    const wf =
      mode === 'image'
        ? buildComfyApiWorkflow(imageConfig, selectedImageModel)
        : buildComfyVideoWorkflow(videoConfig, selectedVideoModel);
    navigator.clipboard?.writeText(JSON.stringify(wf, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  };

  const handleAddNode = () => {
    const newId = `node-${Date.now()}`;
    const added: WorkflowNode = {
      id: newId,
      type: 'lora',
      title: '추가 LoRA / 어댑터',
      subtitle: '커스텀 가중치 노드',
      x: 340 + (nodes.length % 4) * 40,
      y: 380,
      accent: '#EC4899',
      inputs: ['model'],
      outputs: ['model'],
      params: { strength: 0.8, enabled: true },
    };
    onUpdateNodes([...nodes, added]);
    setSelectedNodeId(newId);
  };

  const completedJobs = queue.filter((j) => j.status === 'completed' && j.resultUrl);
  const runningCount = queue.filter((j) => j.status === 'running' || j.status === 'waiting').length;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || nodes[0];

  const filteredGalleryItems = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    return galleryItems.filter((item) => {
      if (galleryFilter === 'image' && item.type !== 'image') return false;
      if (galleryFilter === 'video' && item.type !== 'video') return false;
      if (galleryFilter === 'favorite' && !item.favorite) return false;
      if (q) {
        const hay = `${item.prompt} ${item.modelName} ${item.seed} ${item.backend}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [galleryItems, galleryFilter, gallerySearch]);

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={img2imgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleImageFileUpload(e, 'img2img')}
      />
      <input
        ref={controlNetInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleImageFileUpload(e, 'controlnet')}
      />
      <input
        ref={videoImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleImageFileUpload(e, 'video_i2v')}
      />
      <input
        ref={comfyJsonInputRef}
        type="file"
        className="hidden"
        onChange={handleUploadComfyJson}
      />
      <input
        ref={ditComponentFileRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && pickingDitSlot) {
            if (mode === 'image') {
              onUpdateImageConfig({
                ditComponents: {
                  ...imageConfig.ditComponents,
                  [pickingDitSlot]: f.name,
                },
              });
            } else {
              onUpdateVideoConfig({
                ditComponents: {
                  ...videoConfig.ditComponents,
                  [pickingDitSlot]: f.name,
                },
              });
            }
          }
          setPickingDitSlot(null);
          e.target.value = '';
        }}
      />
      <input
        ref={tagDictFileRef}
        type="file"
        className="hidden"
        onChange={handleUploadTagDictFile}
      />

      <input
        ref={galleryImportInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={handleImportGalleryFiles}
      />

      {/* Top Sub-bar: Mode switch (기본 / 노드 그래프 / 통합 갤러리) + Local Engine Selector + Queue */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-200 dark:border-[#1E222B] bg-white/90 dark:bg-[#111318]/90 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0 max-w-full overflow-x-auto">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#181B22] border border-slate-200 dark:border-[#242934] shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('default')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'default'
                  ? 'bg-white dark:bg-[#232834] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 shrink-0" />
              기본 패널
            </button>
            <button
              type="button"
              onClick={() => setViewMode('node')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'node'
                  ? 'bg-white dark:bg-[#232834] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Network className="w-3.5 h-3.5 shrink-0" />
              노드 그래프
            </button>
            <button
              type="button"
              onClick={() => setViewMode('gallery')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'gallery'
                  ? 'bg-white dark:bg-[#232834] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0 text-[#3B9EFF]" />
              통합 갤러리 ({galleryItems.length})
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>{mode === 'image' ? '온디바이스 이미지 생성' : '로컬 비디오 생성'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {mode === 'image' ? selectedImageModel?.engine : selectedVideoModel?.engine}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
          <select
            value={settings.mediaBackend}
            onChange={(e) =>
              onUpdateSettings({
                mediaBackend: e.target.value as EngineSettings['mediaBackend'],
              })
            }
            aria-label="로컬 생성 백엔드 선택"
            className="flex-1 sm:flex-none min-w-[140px] h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-800 dark:text-slate-200"
          >
            <option value="sdcpp_lan">내장 온디바이스 sd.cpp (단독 실행)</option>
            <option value="forge">PC Forge API (7860)</option>
            <option value="comfyui">PC ComfyUI API (8188)</option>
          </select>

          <button
            type="button"
            onClick={handleCopyComfyJson}
            className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
            ComfyUI JSON
          </button>

          <button
            type="button"
            onClick={() => setShowQueueDrawer((v) => !v)}
            className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ListOrdered className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            대기열 ({runningCount}/{queue.length})
          </button>
        </div>
      </div>

      {/* Status Notice */}
      {statusBanner && (
        <div
          className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            statusBanner.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : statusBanner.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-[#3B9EFF]/10 border-[#3B9EFF]/30 text-[#3B9EFF]'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="shrink-0 underline"
          >
            닫기
          </button>
        </div>
      )}

      {/* VIEW MODE 1: DEFAULT PANEL (Local Dream + ComfyChair Parity) */}
      {viewMode === 'default' ? (
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-7xl mx-auto p-4 lg:p-6 pb-24 md:pb-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Controls Column (7 cols on lg) */}
            <div className="lg:col-span-7 space-y-5">
              {/* MODEL CARD */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    등록된 로컬 모델
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenModelsTab}
                    className="text-xs font-medium text-[#3B9EFF] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    모델 추가 · 변환
                  </button>
                </div>

                {mode === 'image' ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-3">
                      <img
                        src={selectedImageModel?.thumbnail || GENERATED_ASSETS.previewCabin}
                        alt={selectedImageModel?.name || '모델 미리보기'}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl object-cover shrink-0 bg-slate-200 dark:bg-[#1D212B]"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <select
                          value={imageConfig.modelId}
                          onChange={(e) => {
                            const mdl = imageModels.find((m) => m.id === e.target.value);
                            onUpdateImageConfig({
                              modelId: e.target.value,
                              ...(mdl?.turboLora
                                ? { steps: mdl.turboLora.steps, cfgScale: 1 }
                                : {}),
                            });
                          }}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#181B22] text-sm font-semibold text-slate-900 dark:text-slate-100"
                        >
                          {imageModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({(m.sizeMB / 1024).toFixed(2)} GB){m.filePath ? ' · 파일연결됨' : ''}
                            </option>
                          ))}
                        </select>
                        {selectedImageModel && (
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {selectedImageModel.format} · {selectedImageModel.engine} ·{' '}
                            {selectedImageModel.baseArch} · {selectedImageModel.quantization}
                            {selectedImageModel.turboLora
                              ? ` · ${selectedImageModel.turboLora.steps}스텝 터보`
                              : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    {isNative && settings.mediaBackend === 'sdcpp_lan' && selectedImageModel && (
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-[11px] ${
                          selectedImageModel.filePath
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <span className="font-mono truncate flex-1 min-w-0">
                          {selectedImageModel.filePath
                            ? `연결된 파일: ${selectedImageModel.filePath}`
                            : '온디바이스 실행을 위해 기기의 .safetensors / .gguf 파일을 연결하세요.'}
                        </span>
                        <button
                          type="button"
                          onClick={handleBindCurrentModelFile}
                          className="h-7 px-2.5 rounded-lg bg-[#3B9EFF] text-white font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <FolderOpen className="w-3 h-3" />
                          {selectedImageModel.filePath ? '파일 변경' : '모델 파일 연결'}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateVideoConfig({ mode: 't2v' })}
                        className={`flex-1 h-10 rounded-xl text-xs font-semibold border transition-colors ${
                          videoConfig.mode === 't2v'
                            ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Text to Video (T2V)
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateVideoConfig({ mode: 'i2v' })}
                        className={`flex-1 h-10 rounded-xl text-xs font-semibold border transition-colors ${
                          videoConfig.mode === 'i2v'
                            ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Image to Video (I2V)
                      </button>
                    </div>

                    <select
                      value={videoConfig.modelId}
                      onChange={(e) => onUpdateVideoConfig({ modelId: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#181B22] text-sm font-semibold text-slate-900 dark:text-slate-100"
                    >
                      {videoModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({(m.sizeMB / 1024).toFixed(2)} GB)
                        </option>
                      ))}
                      <option value="minimax-h3-local">MiniMax H3 (오디오 포함 · ComfyUI)</option>
                      <option value="wan22-14b-i2v">Wan 2.2 14B Q4_K_M (I2V · ComfyUI)</option>
                      <option value="neodragon-fast">Neodragon Fast (2초 초고속)</option>
                    </select>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Wan 2.2 Turbo는 균형 잡힌 품질, MiniMax H3는 사운드/음성 동시 생성, Neodragon은 모바일 초고속 프리뷰에 적합합니다.
                    </p>
                  </div>
                )}
                {/* Forge Server Checkpoint Dropdown (when Forge backend selected) */}
                {settings.mediaBackend === 'forge' && mode === 'image' && (
                  <div className="pt-3 border-t border-slate-100 dark:border-[#20242E] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Forge 서버 체크포인트 ({settings.forgeFetchedModels.length}개)
                      </span>
                      <button
                        type="button"
                        disabled={syncingBackend}
                        onClick={handleSyncMediaServer}
                        className="text-xs text-[#3B9EFF] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingBackend ? 'animate-spin' : ''}`} />
                        모델 목록 불러오기
                      </button>
                    </div>
                    <select
                      value={imageConfig.selectedServerModel}
                      onChange={(e) =>
                        onUpdateImageConfig({ selectedServerModel: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="">로컬 모델 파일명 사용 ({selectedImageModel?.fileName})</option>
                      {settings.forgeFetchedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* ComfyUI Workflow Preset + Server Model Dropdown + Missing Node Detector (ComfyChair Style) */}
                {settings.mediaBackend === 'comfyui' && (
                  <div className="pt-3 border-t border-slate-100 dark:border-[#20242E] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        ComfyUI 워크플로우 · 서버 모델 · 누락 노드 진단
                      </span>
                      <div className="flex items-center gap-2">
                        {mode === 'image' && (
                          <button
                            type="button"
                            onClick={() => comfyJsonInputRef.current?.click()}
                            className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                          >
                            .json 불러오기
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={syncingBackend}
                          onClick={handleSyncMediaServer}
                          className="h-7 px-2.5 rounded-lg bg-[#3B9EFF]/15 text-[#3B9EFF] text-[11px] font-semibold flex items-center gap-1"
                        >
                          <RefreshCw className={`w-3 h-3 ${syncingBackend ? 'animate-spin' : ''}`} />
                          PC 노드·모델 스캔
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          워크플로우 템플릿 (ComfyChair)
                        </label>
                        <select
                          value={
                            mode === 'image'
                              ? imageConfig.comfyWorkflowPresetId
                              : videoConfig.comfyWorkflowPresetId
                          }
                          onChange={(e) =>
                            mode === 'image'
                              ? onUpdateImageConfig({ comfyWorkflowPresetId: e.target.value })
                              : onUpdateVideoConfig({ comfyWorkflowPresetId: e.target.value })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100"
                        >
                          {comfyPresetsForMode.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                          {mode === 'image' && imageConfig.customComfyWorkflowJson && (
                            <option value="custom_json">업로드된 커스텀 API JSON 워크플로우</option>
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          PC ComfyUI 서버 모델 ({settings.comfyFetchedModels.length}개)
                        </label>
                        <select
                          value={
                            mode === 'image'
                              ? imageConfig.selectedServerModel
                              : videoConfig.selectedServerModel
                          }
                          onChange={(e) =>
                            mode === 'image'
                              ? onUpdateImageConfig({ selectedServerModel: e.target.value })
                              : onUpdateVideoConfig({ selectedServerModel: e.target.value })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="">
                            로컬 파일명 사용 (
                            {mode === 'image'
                              ? selectedImageModel?.fileName
                              : selectedVideoModel?.fileName}
                            )
                          </option>
                          {settings.comfyFetchedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Missing Node Diagnostics & ComfyUI-Manager Remote Install */}
                    {settings.comfyInstalledNodes.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        [PC 노드·모델 스캔]을 누르면 PC ComfyUI의 <code className="font-mono">/object_info</code>를 조회해 현재 워크플로우의 누락 노드를 자동 진단하고 ComfyUI-Manager로 설치할 수 있습니다.
                      </p>
                    ) : missingComfyNodes.length === 0 ? (
                      <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          현재 워크플로우의 모든 필수 노드({Object.keys(activeComfyWorkflow).length}개)가 PC ComfyUI에 설치되어 있습니다.
                        </span>
                      </div>
                    ) : (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                        <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                          누락된 커스텀 노드 {missingComfyNodes.length}개 감지됨
                        </p>
                        {missingComfyNodes.map((node) => (
                          <div
                            key={node.classType}
                            className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-white/80 dark:bg-[#12141A] border border-amber-500/20 text-[11px]"
                          >
                            <div className="min-w-0">
                              <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {node.classType}
                              </p>
                              <p className="text-slate-500 truncate">{node.packageName}</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={installingNodeType === node.classType}
                                onClick={() =>
                                  handleInstallMissingNode(node.classType, node.repoUrl)
                                }
                                className="h-7 px-2.5 rounded-md bg-[#3B9EFF] text-white font-semibold hover:bg-[#2B8EF0]"
                              >
                                {installingNodeType === node.classType
                                  ? '설치 요청 중...'
                                  : 'Manager로 설치'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(node.gitCloneCmd);
                                  setCopiedCloneCmd(node.classType);
                                  setTimeout(() => setCopiedCloneCmd(null), 2000);
                                }}
                                className="h-7 px-2 rounded-md border border-slate-200 dark:border-[#262B36] text-slate-700 dark:text-slate-300 font-mono"
                              >
                                {copiedCloneCmd === node.classType ? '복사됨' : 'git clone'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* DIT SEPARATE TEXT ENCODER & VAE COMPONENT SLOTS */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleSection('dit')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-[#181B22] transition-colors"
                >
                  <div className="min-w-0">
                    <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      DiT 분리 컴포넌트 · Text Encoder (CLIP / T5 / LLM) & VAE
                    </h2>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      VAE: {(mode === 'image' ? imageConfig.ditComponents.vae : videoConfig.ditComponents.vae) || '내장'} · TE:{' '}
                      {(mode === 'image' ? imageConfig.ditComponents.t5xxl : videoConfig.ditComponents.t5xxl) || '내장'}
                    </p>
                  </div>
                  {openSections.dit ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {openSections.dit && (() => {
                  const dit =
                    mode === 'image' ? imageConfig.ditComponents : videoConfig.ditComponents;
                  const updateDit = (patch: Partial<ImageGenConfig['ditComponents']>) => {
                    if (mode === 'image') {
                      onUpdateImageConfig({ ditComponents: { ...dit, ...patch } });
                    } else {
                      onUpdateVideoConfig({ ditComponents: { ...dit, ...patch } });
                    }
                  };

                  return (
                    <div className="px-4 pb-4 pt-1 space-y-3 border-t border-slate-100 dark:border-[#20242E]">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Flux 2 · Krea 2 · MOSS · Qwen Image · Wan 2.2 같은 대형 DiT 모델은 확산 본체만 분리되어 있어 <strong>Text Encoder와 VAE를 따로 지정</strong>해야 합니다. 한 번 등록한 공용 인코더/VAE를 여러 모델이 공유하면 모바일 용량 중복을 막을 수 있습니다.
                      </p>

                      {/* 1-click architecture presets */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          {
                            label: 'Flux 2 / Krea 2',
                            val: {
                              vae: 'ae.safetensors',
                              clipL: 'clip_l.safetensors',
                              t5xxl: 't5xxl_fp8_e4m3fn.safetensors',
                              clipG: '',
                            },
                          },
                          {
                            label: 'MOSS / Qwen Image',
                            val: {
                              vae: 'qwen_image_vae.safetensors',
                              clipL: '',
                              t5xxl: 'qwen2.5_vl_7b_q4_k_m.gguf',
                              clipG: '',
                            },
                          },
                          {
                            label: 'Wan 2.2 Video',
                            val: {
                              vae: 'wan_2.1_vae.safetensors',
                              clipL: '',
                              t5xxl: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
                              clipG: '',
                            },
                          },
                          {
                            label: '단일 체크포인트 (내장)',
                            val: { vae: '', clipL: '', t5xxl: '', clipG: '' },
                          },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => updateDit(preset.val)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {/* VAE */}
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            VAE (--vae)
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={dit.vae}
                              onChange={(e) => updateDit({ vae: e.target.value })}
                              placeholder="예: ae.safetensors"
                              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => handlePickDitFile('vae')}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] shrink-0"
                            >
                              파일
                            </button>
                          </div>
                          {settings.comfyFetchedVaes.length > 0 && (
                            <select
                              value={settings.comfyFetchedVaes.includes(dit.vae) ? dit.vae : ''}
                              onChange={(e) => e.target.value && updateDit({ vae: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-[11px] text-slate-700 dark:text-slate-300"
                            >
                              <option value="">ComfyUI 서버 VAE 선택 ({settings.comfyFetchedVaes.length}개)</option>
                              {settings.comfyFetchedVaes.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        {/* Text Encoder 2 / T5-XXL / LLM */}
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Text Encoder 2 · T5-XXL / Qwen-VL (--t5xxl)
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={dit.t5xxl}
                              onChange={(e) => updateDit({ t5xxl: e.target.value })}
                              placeholder="예: t5xxl_fp8_e4m3fn.safetensors / .gguf"
                              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => handlePickDitFile('t5xxl')}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] shrink-0"
                            >
                              파일
                            </button>
                          </div>
                          {settings.comfyFetchedClips.length > 0 && (
                            <select
                              value={settings.comfyFetchedClips.includes(dit.t5xxl) ? dit.t5xxl : ''}
                              onChange={(e) => e.target.value && updateDit({ t5xxl: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-[11px] text-slate-700 dark:text-slate-300"
                            >
                              <option value="">ComfyUI 서버 T5/LLM 선택 ({settings.comfyFetchedClips.length}개)</option>
                              {settings.comfyFetchedClips.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        {/* Text Encoder 1 / CLIP-L */}
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Text Encoder 1 · CLIP-L (--clip_l)
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={dit.clipL}
                              onChange={(e) => updateDit({ clipL: e.target.value })}
                              placeholder="예: clip_l.safetensors"
                              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => handlePickDitFile('clipL')}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] shrink-0"
                            >
                              파일
                            </button>
                          </div>
                          {settings.comfyFetchedClips.length > 0 && (
                            <select
                              value={settings.comfyFetchedClips.includes(dit.clipL) ? dit.clipL : ''}
                              onChange={(e) => e.target.value && updateDit({ clipL: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-[11px] text-slate-700 dark:text-slate-300"
                            >
                              <option value="">ComfyUI 서버 CLIP 선택 ({settings.comfyFetchedClips.length}개)</option>
                              {settings.comfyFetchedClips.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        {/* Optional CLIP-G */}
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            CLIP-G (선택 · SDXL / SD3.5)
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={dit.clipG}
                              onChange={(e) => updateDit({ clipG: e.target.value })}
                              placeholder="비워두면 미사용"
                              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => handlePickDitFile('clipG')}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] shrink-0"
                            >
                              파일
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* CPU offload & Shared pool flags */}
                      <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-600 dark:text-slate-300">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dit.clipOnCpu}
                            onChange={(e) => updateDit({ clipOnCpu: e.target.checked })}
                            className="accent-[#3B9EFF]"
                          />
                          <span>Text Encoder CPU 오프로딩 (--clip-on-cpu)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dit.useSharedPool}
                            onChange={(e) => updateDit({ useSharedPool: e.target.checked })}
                            className="accent-[#3B9EFF]"
                          />
                          <span>공용 베이스 풀 공유 (중복 용량 절약)</span>
                        </label>
                      </div>

                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100/80 dark:bg-[#101218] px-2.5 py-1.5 rounded-lg truncate">
                        sd-cli --diffusion-model &quot;
                        {mode === 'image'
                          ? imageConfig.selectedServerModel || selectedImageModel?.fileName
                          : videoConfig.selectedServerModel || selectedVideoModel?.fileName}
                        &quot;
                        {dit.vae ? ` --vae "${dit.vae}"` : ''}
                        {dit.clipL ? ` --clip_l "${dit.clipL}"` : ''}
                        {dit.t5xxl ? ` --t5xxl "${dit.t5xxl}"` : ''}
                        {dit.clipG ? ` --clip_g "${dit.clipG}"` : ''}
                        {dit.clipOnCpu ? ' --clip-on-cpu' : ''}
                      </p>
                    </div>
                  );
                })()}
              </section>

              {/* PROMPT SECTION (With Prompt Prefix & Negative Prefix) */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    프롬프트 및 자동 프리픽스
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    {mode === 'image' && (
                      <select
                        value={imageConfig.tagStyle}
                        onChange={(e) =>
                          onUpdateImageConfig({
                            tagStyle: e.target.value as ImageGenConfig['tagStyle'],
                          })
                        }
                        className="flex-1 sm:flex-none min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#181B22] text-xs text-slate-700 dark:text-slate-200"
                      >
                        <option value="danbooru">danbooru</option>
                        <option value="natural">자연어 (Flux/Krea)</option>
                        <option value="cinematic">시네마틱</option>
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowTagDictModal(true)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#181B22] text-slate-700 dark:text-slate-200 text-xs font-medium hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                      태그 사전 ({customTagDict.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleEnhancePrompt}
                      disabled={isEnhancing}
                      title={
                        hasConnectedLlm
                          ? `연결된 LLM(${settings.llmModelName}) + 태그 사전으로 정리`
                          : '커스텀/내장 태그 사전으로 정리 (LLM 연결 시 AI 문장 번역)'
                      }
                      className="h-8 px-2.5 rounded-lg border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-medium hover:bg-[#3B9EFF]/20 flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      {isEnhancing
                        ? '변환 중...'
                        : hasConnectedLlm
                          ? '한→영 정리 (LLM)'
                          : '한→영 정리 (사전)'}
                    </button>
                  </div>
                </div>

                {/* Positive Prompt Prefix */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      프롬프트 프리픽스 (생성 시 맨 앞에 자동 결합)
                    </label>
                    <div className="flex flex-wrap items-center gap-1">
                      {(mode === 'image'
                        ? [
                            { label: '고품질 태그', val: 'masterpiece, best quality, absurdres,' },
                            { label: '실사 35mm', val: 'photorealistic, 35mm film, natural lighting, 8k,' },
                            { label: '애니메이션', val: 'masterpiece, anime style, crisp lineart, vibrant lighting,' },
                            { label: '비우기', val: '' },
                          ]
                        : [
                            { label: '시네마틱 모션', val: 'cinematic motion, smooth camera, high temporal consistency,' },
                            { label: '비우기', val: '' },
                          ]
                      ).map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() =>
                            mode === 'image'
                              ? onUpdateImageConfig({ promptPrefix: chip.val })
                              : onUpdateVideoConfig({ promptPrefix: chip.val })
                          }
                          className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-[#262B36] text-[10px] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={mode === 'image' ? imageConfig.promptPrefix : videoConfig.promptPrefix}
                    onChange={(e) =>
                      mode === 'image'
                        ? onUpdateImageConfig({ promptPrefix: e.target.value })
                        : onUpdateVideoConfig({ promptPrefix: e.target.value })
                    }
                    placeholder="예: masterpiece, best quality, newest, absurdres,"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>

                <textarea
                  value={mode === 'image' ? imageConfig.prompt : videoConfig.prompt}
                  onChange={(e) =>
                    mode === 'image'
                      ? onUpdateImageConfig({ prompt: e.target.value })
                      : onUpdateVideoConfig({ prompt: e.target.value })
                  }
                  rows={3}
                  placeholder="생성할 장면을 한국어 또는 영문 Danbooru 태그로 입력하세요..."
                  className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />

                {/* Tag Autocomplete Bar */}
                {tagSuggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {tagSuggestions.map((s) => (
                      <button
                        key={s.tag}
                        type="button"
                        onClick={() => applyTagSuggestion(s.tag)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1B1F29] hover:bg-[#3B9EFF]/15 text-xs text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <span className="font-mono">{s.tag}</span>
                        <span className="text-slate-400 ml-1.5">{s.kr}</span>
                      </button>
                    ))}
                  </div>
                )}

                {mode === 'image' && (
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      네거티브 프리픽스 (선택)
                    </label>
                    <input
                      type="text"
                      value={imageConfig.negativePrefix}
                      onChange={(e) =>
                        onUpdateImageConfig({ negativePrefix: e.target.value })
                      }
                      placeholder="예: worst quality, low quality, bad anatomy,"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                    />
                  </div>
                )}

                <textarea
                  value={
                    mode === 'image'
                      ? imageConfig.negativePrompt
                      : videoConfig.negativePrompt
                  }
                  onChange={(e) =>
                    mode === 'image'
                      ? onUpdateImageConfig({ negativePrompt: e.target.value })
                      : onUpdateVideoConfig({ negativePrompt: e.target.value })
                  }
                  rows={2}
                  placeholder="네거티브 프롬프트 (피하고 싶은 요소)..."
                  className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                />

                {(mode === 'image' ? imageConfig.promptPrefix : videoConfig.promptPrefix)
                  .trim() && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate bg-slate-100/80 dark:bg-[#101218] px-2.5 py-1.5 rounded-lg">
                    최종 전송:{' '}
                    {combinePromptWithPrefix(
                      mode === 'image' ? imageConfig.promptPrefix : videoConfig.promptPrefix,
                      mode === 'image' ? imageConfig.prompt : videoConfig.prompt
                    )}
                  </p>
                )}
              </section>

              {/* CORE PARAMETERS */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-4">
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  기본 파라미터
                </h2>

                {mode === 'image' && (
                  <div className="flex flex-wrap gap-1.5">
                    {SIZE_PRESETS.map((sz) => {
                      const active =
                        imageConfig.width === sz.w && imageConfig.height === sz.h;
                      return (
                        <button
                          key={sz.label}
                          type="button"
                          onClick={() =>
                            onUpdateImageConfig({ width: sz.w, height: sz.h })
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono tabular-nums border transition-colors ${
                            active
                              ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF] font-semibold'
                              : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-slate-400'
                          }`}
                        >
                          {sz.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Width & Height sliders with - / + buttons (up to 2048px) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">너비 (최대 2048px)</span>
                      <span className="font-mono tabular-nums text-[#3B9EFF] font-semibold">
                        {mode === 'image' ? imageConfig.width : videoConfig.width}px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({
                                width: Math.max(256, imageConfig.width - 64),
                              })
                            : onUpdateVideoConfig({
                                width: Math.max(384, videoConfig.width - 64),
                              })
                        }
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
                        aria-label="너비 감소"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        min={mode === 'image' ? 256 : 384}
                        max={2048}
                        step={64}
                        value={mode === 'image' ? imageConfig.width : videoConfig.width}
                        onChange={(e) =>
                          mode === 'image'
                            ? onUpdateImageConfig({ width: Number(e.target.value) })
                            : onUpdateVideoConfig({ width: Number(e.target.value) })
                        }
                        className="studio-slider flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({
                                width: Math.min(2048, imageConfig.width + 64),
                              })
                            : onUpdateVideoConfig({
                                width: Math.min(2048, videoConfig.width + 64),
                              })
                        }
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
                        aria-label="너비 증가"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">높이 (최대 2048px)</span>
                      <span className="font-mono tabular-nums text-[#3B9EFF] font-semibold">
                        {mode === 'image' ? imageConfig.height : videoConfig.height}px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({
                                height: Math.max(256, imageConfig.height - 64),
                              })
                            : onUpdateVideoConfig({
                                height: Math.max(384, videoConfig.height - 64),
                              })
                        }
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
                        aria-label="높이 감소"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        min={mode === 'image' ? 256 : 384}
                        max={2048}
                        step={64}
                        value={mode === 'image' ? imageConfig.height : videoConfig.height}
                        onChange={(e) =>
                          mode === 'image'
                            ? onUpdateImageConfig({ height: Number(e.target.value) })
                            : onUpdateVideoConfig({ height: Number(e.target.value) })
                        }
                        className="studio-slider flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({
                                height: Math.min(2048, imageConfig.height + 64),
                              })
                            : onUpdateVideoConfig({
                                height: Math.min(2048, videoConfig.height + 64),
                              })
                        }
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
                        aria-label="높이 증가"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Steps / CFG / Seed / Video Frames */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Steps (터보 4~8)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={mode === 'image' ? imageConfig.steps : videoConfig.steps}
                      onChange={(e) =>
                        mode === 'image'
                          ? onUpdateImageConfig({ steps: Number(e.target.value) || 4 })
                          : onUpdateVideoConfig({ steps: Number(e.target.value) || 8 })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      CFG Scale
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={20}
                      value={mode === 'image' ? imageConfig.cfgScale : videoConfig.cfgScale}
                      onChange={(e) =>
                        mode === 'image'
                          ? onUpdateImageConfig({ cfgScale: Number(e.target.value) || 1 })
                          : onUpdateVideoConfig({ cfgScale: Number(e.target.value) || 1 })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Seed
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={mode === 'image' ? imageConfig.seed : videoConfig.seed}
                        onChange={(e) =>
                          mode === 'image'
                            ? onUpdateImageConfig({ seed: Number(e.target.value) })
                            : onUpdateVideoConfig({ seed: Number(e.target.value) })
                        }
                        className="flex-1 min-w-0 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({ seedLocked: !imageConfig.seedLocked })
                            : onUpdateVideoConfig({ seedLocked: !videoConfig.seedLocked })
                        }
                        className="h-10 w-10 rounded-xl border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300"
                        aria-label="시드 고정 토글"
                      >
                        {(mode === 'image' ? imageConfig.seedLocked : videoConfig.seedLocked) ? (
                          <Lock className="w-4 h-4 text-[#3B9EFF]" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const rnd = Math.floor(Math.random() * 2147483647);
                          if (mode === 'image') onUpdateImageConfig({ seed: rnd });
                          else onUpdateVideoConfig({ seed: rnd });
                        }}
                        className="h-10 w-10 rounded-xl border border-slate-200 dark:border-[#262B36] flex items-center justify-center text-slate-600 dark:text-slate-300"
                        aria-label="랜덤 시드"
                      >
                        <Shuffle className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {mode === 'video' && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        프레임 길이
                      </label>
                      <input
                        type="number"
                        min={16}
                        max={240}
                        value={videoConfig.lengthFrames}
                        onChange={(e) =>
                          onUpdateVideoConfig({ lengthFrames: Number(e.target.value) || 81 })
                        }
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        FPS
                      </label>
                      <input
                        type="number"
                        min={8}
                        max={30}
                        value={videoConfig.fps}
                        onChange={(e) =>
                          onUpdateVideoConfig({ fps: Number(e.target.value) || 16 })
                        }
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1 flex flex-col justify-between gap-1">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        오디오 동시 생성
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateVideoConfig({ withAudio: !videoConfig.withAudio })
                        }
                        className={`h-10 rounded-xl text-xs font-semibold border transition-colors ${
                          videoConfig.withAudio
                            ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF]'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-500'
                        }`}
                      >
                        {videoConfig.withAudio ? '오디오 켬' : '무음'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Source Image Upload (img2img or I2V) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {mode === 'image' ? '소스 이미지 (img2img)' : '시작 프레임 이미지 (I2V)'}
                    </span>
                    {(mode === 'image'
                      ? imageConfig.img2imgDataUrl
                      : videoConfig.sourceImageDataUrl) && (
                      <button
                        type="button"
                        onClick={() =>
                          mode === 'image'
                            ? onUpdateImageConfig({ img2imgDataUrl: null })
                            : onUpdateVideoConfig({ sourceImageDataUrl: null })
                        }
                        className="text-xs text-rose-500 hover:underline"
                      >
                        제거
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      mode === 'image'
                        ? img2imgInputRef.current?.click()
                        : videoImgInputRef.current?.click()
                    }
                    className="w-full min-h-[52px] px-4 py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-[#2D3342] hover:border-[#3B9EFF] flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <Upload className="w-4 h-4 text-[#3B9EFF]" />
                      {(mode === 'image'
                        ? imageConfig.img2imgDataUrl
                        : videoConfig.sourceImageDataUrl)
                        ? '소스 이미지 로드됨 (탭하여 변경)'
                        : '이미지 선택'}
                    </span>
                    {(mode === 'image'
                      ? imageConfig.img2imgDataUrl
                      : videoConfig.sourceImageDataUrl) && (
                      <img
                        src={
                          (mode === 'image'
                            ? imageConfig.img2imgDataUrl
                            : videoConfig.sourceImageDataUrl) || ''
                        }
                        alt="소스 미리보기"
                        className="w-9 h-9 rounded-lg object-cover"
                      />
                    )}
                  </button>
                </div>

                {/* Live Preview & Auto Upscale */}
                {mode === 'image' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#171A21] cursor-pointer">
                      <div>
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                          생성 중 미리보기 표시
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          매 단계마다 대략적 프리뷰 갱신
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={imageConfig.livePreview}
                        onChange={(e) =>
                          onUpdateImageConfig({ livePreview: e.target.checked })
                        }
                        className="accent-[#3B9EFF] w-4 h-4"
                      />
                    </label>
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#171A21] cursor-pointer">
                      <div>
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                          자동 업스케일
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {imageConfig.upscaler}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={imageConfig.autoUpscale}
                        onChange={(e) =>
                          onUpdateImageConfig({ autoUpscale: e.target.checked })
                        }
                        className="accent-[#3B9EFF] w-4 h-4"
                      />
                    </label>
                  </div>
                )}
              </section>

              {/* COLLAPSIBLE DETAILED SECTIONS (Local Dream & Layla full parity) */}
              <div className="space-y-2.5">
                {/* 1. LORAS (Image & Video unified multi-LoRA stack + Add button) */}
                {(() => {
                  const currentLoras = mode === 'image' ? imageConfig.loras : videoConfig.loras;
                  const setCurrentLoras = (next: typeof currentLoras) =>
                    mode === 'image'
                      ? onUpdateImageConfig({ loras: next })
                      : onUpdateVideoConfig({ loras: next });

                  const serverLoraList =
                    settings.mediaBackend === 'comfyui'
                      ? settings.comfyFetchedLoras
                      : settings.mediaBackend === 'forge'
                        ? settings.forgeFetchedLoras
                        : [...settings.comfyFetchedLoras, ...settings.forgeFetchedLoras];

                  const addLoraByName = (rawName: string, displayName?: string) => {
                    const fileName = rawName.trim();
                    if (!fileName) return;
                    if (currentLoras.some((l) => l.fileName.toLowerCase() === fileName.toLowerCase())) {
                      setStatusBanner({
                        type: 'info',
                        text: `이미 스택에 추가된 LoRA입니다: ${fileName}`,
                      });
                      return;
                    }
                    const cleanLabel =
                      displayName?.trim() ||
                      fileName.replace(/\.(safetensors|ckpt|pt|gguf)$/i, '').split(/[\\/]/).pop() ||
                      fileName;
                    setCurrentLoras([
                      ...currentLoras,
                      {
                        id: `lora-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        name: cleanLabel,
                        fileName,
                        weight: 0.85,
                        enabled: true,
                      },
                    ]);
                    setStatusBanner({
                      type: 'success',
                      text: `LoRA "${cleanLabel}" 추가됨 (가중치 0.85)`,
                    });
                  };

                  return (
                    <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                      <input
                        ref={loraFileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const pickedFiles = Array.from(e.target.files || []);
                          if (pickedFiles.length > 0) {
                            const toAdd = pickedFiles
                              .filter(
                                (f) =>
                                  !currentLoras.some(
                                    (l) => l.fileName.toLowerCase() === f.name.toLowerCase()
                                  )
                              )
                              .map((f, idx) => ({
                                id: `lora-${Date.now()}-${idx}`,
                                name: f.name.replace(/\.(safetensors|ckpt|pt|gguf)$/i, ''),
                                fileName: f.name,
                                weight: 0.85,
                                enabled: true,
                              }));
                            if (toAdd.length > 0) {
                              setCurrentLoras([...currentLoras, ...toAdd]);
                              setStatusBanner({
                                type: 'success',
                                text: `로컬 LoRA ${toAdd.length}개가 스택에 추가되었습니다.`,
                              });
                            }
                          }
                          e.target.value = '';
                        }}
                      />

                      <div className="px-4 py-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSection('loras')}
                          className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                        >
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            LoRA 어댑터 스택 ({currentLoras.filter((l) => l.enabled).length}/{currentLoras.length}개 활성)
                          </span>
                          {openSections.loras ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenSections((prev) => ({ ...prev, loras: true }));
                            setShowAddLoraBox((v) => !v);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[#3B9EFF]/12 border border-[#3B9EFF]/40 text-[#3B9EFF] text-[11px] font-semibold hover:bg-[#3B9EFF]/20 flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          LoRA 추가
                        </button>
                      </div>

                      {openSections.loras && (
                        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 dark:border-[#20242E] pt-3">
                          {/* Add LoRA Drawer */}
                          {showAddLoraBox && (
                            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#111318] border border-[#3B9EFF]/35 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-[#3B9EFF]">
                                  새 LoRA 추가 (로컬 파일 · 서버 목록 · 직접 입력)
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (isNative) {
                                      try {
                                        const picked = await KoraOnDevice.pickModelFile();
                                        if (picked?.path) {
                                          addLoraByName(picked.path, picked.name.replace(/\.(safetensors|ckpt|pt|gguf)$/i, ''));
                                        }
                                      } catch {
                                        // User cancelled
                                      }
                                    } else {
                                      loraFileInputRef.current?.click();
                                    }
                                  }}
                                  className="h-8 px-2.5 rounded-lg bg-[#3B9EFF] text-white text-[11px] font-medium hover:bg-[#2B8EF0] flex items-center gap-1"
                                >
                                  <Upload className="w-3 h-3" />
                                  파일 선택 (.safetensors)
                                </button>
                              </div>

                              {serverLoraList.length > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={selectedServerLora}
                                    onChange={(e) => setSelectedServerLora(e.target.value)}
                                    className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-xs font-mono text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="">
                                      연결된 서버 LoRA 선택 ({serverLoraList.length}개)...
                                    </option>
                                    {serverLoraList.map((sl) => (
                                      <option key={sl} value={sl}>
                                        {sl}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!selectedServerLora}
                                    onClick={() => {
                                      addLoraByName(selectedServerLora);
                                      setSelectedServerLora('');
                                    }}
                                    className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-[#252B38] text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
                                  >
                                    + 추가
                                  </button>
                                </div>
                              )}

                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={customLoraInput}
                                  onChange={(e) => setCustomLoraInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && customLoraInput.trim()) {
                                      e.preventDefault();
                                      addLoraByName(customLoraInput);
                                      setCustomLoraInput('');
                                    }
                                  }}
                                  placeholder="LoRA 파일명 직접 입력 (예: detail_tweaker_xl.safetensors)"
                                  className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                                />
                                <button
                                  type="button"
                                  disabled={!customLoraInput.trim()}
                                  onClick={() => {
                                    addLoraByName(customLoraInput);
                                    setCustomLoraInput('');
                                  }}
                                  className="h-9 px-3 rounded-lg bg-[#3B9EFF] text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
                                >
                                  추가
                                </button>
                              </div>
                            </div>
                          )}

                          {currentLoras.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-2">
                              적용된 LoRA가 없습니다. 위의 &quot;+ LoRA 추가&quot; 버튼을 눌러 원하는 LoRA를 추가하세요.
                            </p>
                          ) : (
                            currentLoras.map((lora) => (
                              <div
                                key={lora.id}
                                className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={lora.enabled}
                                      onChange={() =>
                                        setCurrentLoras(
                                          currentLoras.map((l) =>
                                            l.id === lora.id
                                              ? { ...l, enabled: !l.enabled }
                                              : l
                                          )
                                        )
                                      }
                                      className="accent-[#3B9EFF] shrink-0"
                                    />
                                    <div className="min-w-0">
                                      <span className="block truncate">{lora.name}</span>
                                      <span className="block text-[10px] font-mono text-slate-400 truncate">
                                        {lora.fileName}
                                      </span>
                                    </div>
                                  </label>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <input
                                      type="number"
                                      min={-10}
                                      max={10}
                                      step={0.05}
                                      value={lora.weight}
                                      onChange={(e) => {
                                        const parsed = Number(e.target.value);
                                        if (Number.isNaN(parsed)) return;
                                        const clamped = Math.max(-10, Math.min(10, parsed));
                                        setCurrentLoras(
                                          currentLoras.map((l) =>
                                            l.id === lora.id ? { ...l, weight: clamped } : l
                                          )
                                        );
                                      }}
                                      aria-label={`${lora.name} 강도 직접 입력`}
                                      title="슬라이더(-5~+5) 또는 직접 입력(-10~+10)"
                                      className="w-16 h-7 px-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#12141A] font-mono text-xs text-right text-[#3B9EFF] tabular-nums focus:outline-none focus:border-[#3B9EFF]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCurrentLoras(
                                          currentLoras.filter((l) => l.id !== lora.id)
                                        )
                                      }
                                      className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                                      aria-label={`${lora.name} 삭제`}
                                      title="스택에서 제거"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] font-mono text-slate-400 shrink-0">-5</span>
                                  <input
                                    type="range"
                                    min={-5}
                                    max={5}
                                    step={0.05}
                                    value={Math.max(-5, Math.min(5, lora.weight))}
                                    onChange={(e) =>
                                      setCurrentLoras(
                                        currentLoras.map((l) =>
                                          l.id === lora.id
                                            ? { ...l, weight: Number(e.target.value) }
                                            : l
                                        )
                                      )
                                    }
                                    className="studio-slider flex-1 min-w-0"
                                  />
                                  <span className="text-[10px] font-mono text-slate-400 shrink-0">+5</span>
                                </div>
                              </div>
                            ))
                          )}

                          {/* Quick-add buttons for registered Hub/Local LoRA models */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {loraModels
                              .filter(
                                (lm) =>
                                  !currentLoras.some(
                                    (l) => l.fileName.toLowerCase() === lm.fileName.toLowerCase()
                                  )
                              )
                              .map((lm) => (
                                <button
                                  key={lm.id}
                                  type="button"
                                  onClick={() => addLoraByName(lm.fileName, lm.name)}
                                  className="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-[#2E3442] text-xs text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                                >
                                  + {lm.name}
                                </button>
                              ))}
                            <button
                              type="button"
                              onClick={async () => {
                                if (isNative) {
                                  try {
                                    const picked = await KoraOnDevice.pickModelFile();
                                    if (picked?.path) {
                                      addLoraByName(picked.path, picked.name.replace(/\.(safetensors|ckpt|pt|gguf)$/i, ''));
                                    }
                                  } catch {
                                    // User cancelled
                                  }
                                } else {
                                  loraFileInputRef.current?.click();
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-dashed border-[#3B9EFF]/50 text-xs text-[#3B9EFF] hover:bg-[#3B9EFF]/10 flex items-center gap-1"
                            >
                              <Upload className="w-3 h-3" />
                              다른 LoRA 파일 불러오기
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 2. SAMPLING (Samplers & Schedulers) */}
                <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleSection('sampling')}
                    className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-[#181B22]"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      샘플링 · {mode === 'image' ? imageConfig.sampler : videoConfig.sampler} /{' '}
                      {mode === 'image' ? imageConfig.scheduler : videoConfig.scheduler}
                    </span>
                    {openSections.sampling ? (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    )}
                  </button>
                  {openSections.sampling && (
                    <div className="px-4 pb-4 space-y-4 border-t border-slate-100 dark:border-[#20242E] pt-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                          샘플러
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {SAMPLER_LIST.map((sp) => {
                            const active =
                              (mode === 'image'
                                ? imageConfig.sampler
                                : videoConfig.sampler) === sp;
                            return (
                              <button
                                key={sp}
                                type="button"
                                onClick={() =>
                                  mode === 'image'
                                    ? onUpdateImageConfig({ sampler: sp })
                                    : onUpdateVideoConfig({ sampler: sp })
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                                  active
                                    ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF] font-semibold'
                                    : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-slate-400'
                                }`}
                              >
                                {sp}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                          스케줄러
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {SCHEDULER_LIST.map((sc) => {
                            const active =
                              (mode === 'image'
                                ? imageConfig.scheduler
                                : videoConfig.scheduler) === sc;
                            return (
                              <button
                                key={sc}
                                type="button"
                                onClick={() =>
                                  mode === 'image'
                                    ? onUpdateImageConfig({ scheduler: sc })
                                    : onUpdateVideoConfig({ scheduler: sc })
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                                  active
                                    ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF] font-semibold'
                                    : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-slate-400'
                                }`}
                              >
                                {sc}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. HIRES FIX & ADVANCED SAMPLING */}
                {mode === 'image' && (
                  <>
                    <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleSection('advanced')}
                        className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-[#181B22]"
                      >
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          고급 샘플링 (Advanced Sampling · Hires Fix · SLG)
                        </span>
                        {openSections.advanced ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      {openSections.advanced && (
                        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 dark:border-[#20242E] pt-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {(
                              [
                                ['imageCfgScale', 'Image CFG scale'],
                                ['distilledGuidance', 'Distilled guidance (Flux)'],
                                ['eta', 'Eta'],
                                ['flowShift', 'Flow shift'],
                                ['timestepShift', 'Timestep shift'],
                                ['customSigmas', 'Custom sigmas (쉼표 구분)'],
                              ] as const
                            ).map(([field, label]) => (
                              <div key={field}>
                                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                  {label}
                                </label>
                                <input
                                  type="text"
                                  placeholder="기본값"
                                  value={imageConfig.advancedSampling[field]}
                                  onChange={(e) =>
                                    onUpdateImageConfig({
                                      advancedSampling: {
                                        ...imageConfig.advancedSampling,
                                        [field]: e.target.value,
                                      },
                                    })
                                  }
                                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            ))}
                          </div>

                          <div>
                            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                              Extra sampling arguments
                            </label>
                            <input
                              type="text"
                              placeholder="예: --clip-on-cpu --diffusion-fa"
                              value={imageConfig.advancedSampling.extraArgs}
                              onChange={(e) =>
                                onUpdateImageConfig({
                                  advancedSampling: {
                                    ...imageConfig.advancedSampling,
                                    extraArgs: e.target.value,
                                  },
                                })
                              }
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-[#20242E]">
                            <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                              <span className="text-xs font-medium text-slate-800 dark:text-slate-100">
                                Hires Fix ({imageConfig.hiresFix.scale}x)
                              </span>
                              <input
                                type="checkbox"
                                checked={imageConfig.hiresFix.enabled}
                                onChange={(e) =>
                                  onUpdateImageConfig({
                                    hiresFix: {
                                      ...imageConfig.hiresFix,
                                      enabled: e.target.checked,
                                    },
                                  })
                                }
                                className="accent-[#3B9EFF]"
                              />
                            </label>
                            <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                              <span className="text-xs font-medium text-slate-800 dark:text-slate-100">
                                Skip Layer Guidance (SLG)
                              </span>
                              <input
                                type="checkbox"
                                checked={imageConfig.skipLayerGuidance.enabled}
                                onChange={(e) =>
                                  onUpdateImageConfig({
                                    skipLayerGuidance: {
                                      ...imageConfig.skipLayerGuidance,
                                      enabled: e.target.checked,
                                    },
                                  })
                                }
                                className="accent-[#3B9EFF]"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4. CONTROLNET & PULID */}
                    <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleSection('pulid')}
                        className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-[#181B22]"
                      >
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          ControlNet · IP-Adapter · PuLID
                        </span>
                        {openSections.pulid ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      {openSections.pulid && (
                        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 dark:border-[#20242E] pt-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                PuLID ID Embedding
                              </label>
                              <input
                                type="text"
                                placeholder="설정되지 않음"
                                value={imageConfig.pulid.idEmbedding}
                                onChange={(e) =>
                                  onUpdateImageConfig({
                                    pulid: {
                                      ...imageConfig.pulid,
                                      idEmbedding: e.target.value,
                                    },
                                  })
                                }
                                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                PuLID Weight
                              </label>
                              <input
                                type="text"
                                placeholder="기본값 (0.8)"
                                value={imageConfig.pulid.weight}
                                onChange={(e) =>
                                  onUpdateImageConfig({
                                    pulid: { ...imageConfig.pulid, weight: e.target.value },
                                  })
                                }
                                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-xs text-slate-600 dark:text-slate-300">
                              ControlNet 참조 이미지 ({imageConfig.controlNet.preprocessor})
                            </span>
                            <button
                              type="button"
                              onClick={() => controlNetInputRef.current?.click()}
                              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs text-[#3B9EFF] hover:bg-[#3B9EFF]/10 whitespace-nowrap shrink-0"
                            >
                              {imageConfig.controlNet.imageDataUrl ? '이미지 변경' : '이미지 로드'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 5. VAE TILING (Critical for 8-10GB mobile devices!) */}
                    <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleSection('vae')}
                        className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-[#181B22]"
                      >
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          VAE Tiling (모바일 VRAM 절감 핵심)
                        </span>
                        {openSections.vae ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      {openSections.vae && (
                        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 dark:border-[#20242E] pt-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                                Enabled
                              </p>
                              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                                {(['default', 'on', 'off'] as const).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      onUpdateImageConfig({
                                        vaeTiling: { ...imageConfig.vaeTiling, enabled: opt },
                                      })
                                    }
                                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                                      imageConfig.vaeTiling.enabled === opt
                                        ? 'bg-[#3B9EFF] text-white'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {opt === 'default' ? '기본값' : opt === 'on' ? '켬' : '끔'}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                                Temporal tiling
                              </p>
                              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                                {(['default', 'on', 'off'] as const).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      onUpdateImageConfig({
                                        vaeTiling: {
                                          ...imageConfig.vaeTiling,
                                          temporalTiling: opt,
                                        },
                                      })
                                    }
                                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                                      imageConfig.vaeTiling.temporalTiling === opt
                                        ? 'bg-[#3B9EFF] text-white'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {opt === 'default' ? '기본값' : opt === 'on' ? '켬' : '끔'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {(
                              [
                                ['overlap', 'Overlap'],
                                ['relativeTileWidth', 'Rel tile width'],
                                ['relativeTileHeight', 'Rel tile height'],
                                ['extraArgs', 'Extra tiling args'],
                              ] as const
                            ).map(([field, label]) => (
                              <div key={field}>
                                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                  {label}
                                </label>
                                <input
                                  type="text"
                                  placeholder="기본값"
                                  value={imageConfig.vaeTiling[field]}
                                  onChange={(e) =>
                                    onUpdateImageConfig({
                                      vaeTiling: {
                                        ...imageConfig.vaeTiling,
                                        [field]: e.target.value,
                                      },
                                    })
                                  }
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* PRIMARY GENERATE CTA */}
              {isNativeSdRunning && (
                <div className="p-3 rounded-xl bg-[#3B9EFF]/10 border border-[#3B9EFF]/35 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#3B9EFF]">
                      내장 sd.cpp 생성 실행 중...
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelNativeSd}
                      className="h-7 px-2.5 rounded-lg bg-rose-500 text-white text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      생성 중단
                    </button>
                  </div>
                  {sdLiveLog && (
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                      {sdLiveLog}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={isNativeSdRunning}
                onClick={handleRunGeneration}
                className="w-full h-12 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] disabled:opacity-50 active:scale-[0.99] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all shadow-lg shadow-[#3B9EFF]/15"
              >
                {mode === 'image' ? (
                  <ImageIcon className="w-4 h-4" />
                ) : (
                  <Film className="w-4 h-4" />
                )}
                {isNativeSdRunning
                  ? '내장 sd.cpp 생성 진행 중...'
                  : settings.mediaBackend === 'forge'
                    ? 'Forge 로컬 API로 생성 실행'
                    : settings.mediaBackend === 'comfyui'
                      ? 'ComfyUI 로컬 워크플로우 실행'
                      : isNative
                        ? '내장 온디바이스 sd.cpp로 생성 실행'
                        : 'sd.cpp 온디바이스 / LAN 생성 실행'}
              </button>
            </div>

            {/* Right Column: Live Result Canvas + Gallery + Queue (5 cols on lg) */}
            <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-4">
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    생성 결과 미리보기
                  </h2>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {mode === 'image'
                      ? `${imageConfig.width}×${imageConfig.height}`
                      : `${videoConfig.width}×${videoConfig.height} · ${videoConfig.lengthFrames}f`}
                  </span>
                </div>

                {completedJobs[0]?.resultUrl ? (
                  <div className="space-y-3">
                    <div className="rounded-xl overflow-hidden bg-black/40 border border-slate-200 dark:border-[#232732]">
                      {completedJobs[0].type === 'video' ? (
                        <video
                          src={completedJobs[0].resultUrl}
                          controls
                          loop
                          className="w-full max-h-[420px] object-contain"
                        />
                      ) : (
                        <img
                          src={completedJobs[0].resultUrl}
                          alt="생성 결과"
                          referrerPolicy="no-referrer"
                          className="w-full max-h-[420px] object-contain"
                        />
                      )}
                    </div>
                    {/* ComfyChair-style instant action bar */}
                    <div className="flex flex-wrap items-center gap-2">
                      {completedJobs[0].type === 'image' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateImageConfig({
                                img2imgDataUrl: completedJobs[0].resultUrl || null,
                              })
                            }
                            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]"
                          >
                            이 이미지 편집 (img2img)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSwitchToVideoWithImage(completedJobs[0].resultUrl || '')
                            }
                            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]"
                          >
                            비디오로 애니메이트 (I2V)
                          </button>
                        </>
                      )}
                      <a
                        href={completedJobs[0].resultUrl}
                        download={`kora-${completedJobs[0].id}.${
                          completedJobs[0].type === 'video' ? 'mp4' : 'png'
                        }`}
                        className="h-9 px-3 rounded-lg bg-[#3B9EFF]/15 text-[#3B9EFF] text-xs font-medium flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        저장
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#262B36] bg-slate-50/70 dark:bg-[#0E1015] p-8 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-[#191D26] mx-auto flex items-center justify-center text-slate-400">
                      {mode === 'image' ? (
                        <ImageIcon className="w-6 h-6" />
                      ) : (
                        <Film className="w-6 h-6" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                        로컬 엔진 생성 결과가 여기에 표시됩니다
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        등록된 .safetensors / .gguf / .qnn 모델을 로컬 Forge ({settings.forgeUrl}) 또는 ComfyUI ({settings.comfyUrl})로 즉시 전송해 생성합니다.
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {/* Unified Gallery Quick Preview Strip */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    통합 갤러리 (이미지 · 비디오 {galleryItems.length}개)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setViewMode('gallery')}
                    className="text-xs font-medium text-[#3B9EFF] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    전체 보기
                  </button>
                </div>

                {galleryItems.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    생성 완료된 이미지와 비디오가 통합 갤러리에 자동 저장됩니다.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {galleryItems.slice(0, 6).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedGalleryItem(item)}
                        className="group relative aspect-square rounded-xl overflow-hidden border border-slate-200 dark:border-[#252A35] bg-slate-900"
                      >
                        {item.type === 'video' ? (
                          <video
                            src={item.mediaUrl}
                            muted
                            playsInline
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={item.mediaUrl}
                            alt={item.prompt}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        )}
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono font-semibold text-white">
                          {item.type === 'video' ? 'VID' : 'IMG'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Queue Summary Card */}
              <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    생성 대기열 및 최근 기록
                  </h3>
                  {queue.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearQueue}
                      className="text-xs text-rose-500 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      비우기
                    </button>
                  )}
                </div>

                {queue.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                    대기 중인 작업이 없습니다. 생성 버튼을 누르면 ComfyUI / Forge 대기열로 등록됩니다.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {queue.map((job) => (
                      <div
                        key={job.id}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#252A35] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {job.prompt.slice(0, 42)}
                          </span>
                          <span
                            className={`font-mono text-[11px] shrink-0 ${
                              job.status === 'completed'
                                ? 'text-emerald-500'
                                : job.status === 'error'
                                  ? 'text-rose-500'
                                  : 'text-[#3B9EFF]'
                            }`}
                          >
                            {job.status === 'completed'
                              ? '완료'
                              : job.status === 'error'
                                ? '연결 오류'
                                : `Step ${job.currentStep}/${job.totalSteps}`}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {job.backend} · {job.modelName} · {job.width}×{job.height}
                        </p>
                        {job.errorMessage && (
                          <p className="text-[11px] text-rose-500 line-clamp-2">
                            {job.errorMessage}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      ) : viewMode === 'gallery' ? (
        /* VIEW MODE 3: UNIFIED GALLERY (Images + Videos persisted in IndexedDB) */
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-7xl mx-auto p-4 lg:p-6 pb-24 md:pb-6 space-y-4">
            <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    통합 결과물 갤러리 (이미지 · 비디오)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Forge · ComfyUI · 온디바이스 sd.cpp에서 생성한 모든 이미지와 비디오를 한곳에 자동 보관합니다.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => galleryImportInputRef.current?.click()}
                    className="h-9 px-3 rounded-lg bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    파일 추가
                  </button>
                  {galleryItems.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearGallery}
                      className="h-9 px-3 rounded-lg border border-rose-500/35 text-rose-500 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      전체 비우기
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', `전체 (${galleryItems.length})`],
                      ['image', `이미지 (${galleryItems.filter((i) => i.type === 'image').length})`],
                      ['video', `비디오 (${galleryItems.filter((i) => i.type === 'video').length})`],
                      ['favorite', `즐겨찾기 (${galleryItems.filter((i) => i.favorite).length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setGalleryFilter(id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                        galleryFilter === id
                          ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF]'
                          : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={gallerySearch}
                    onChange={(e) => setGallerySearch(e.target.value)}
                    placeholder="프롬프트, 모델명, 시드 검색..."
                    className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>
              </div>
            </div>

            {filteredGalleryItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#262B36] bg-white/60 dark:bg-[#12141A] p-10 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#1B1F29] mx-auto flex items-center justify-center text-slate-400">
                  <LayoutGrid className="w-6 h-6" />
                </div>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {galleryItems.length === 0
                    ? '아직 저장된 생성 결과물이 없습니다'
                    : '필터 조건에 맞는 결과물이 없습니다'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  이미지나 비디오를 생성하면 이곳에 자동으로 모이며, 상단 [파일 추가]로 기기에 있는 결과물도 함께 모아볼 수 있습니다.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {filteredGalleryItems.map((item) => (
                  <div
                    key={item.id}
                    className="group rounded-2xl overflow-hidden bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] flex flex-col"
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedGalleryItem(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setSelectedGalleryItem(item);
                      }}
                      className="relative aspect-square bg-slate-900 overflow-hidden cursor-pointer"
                    >
                      {item.type === 'video' ? (
                        <video
                          src={item.mediaUrl}
                          muted
                          loop
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={item.mediaUrl}
                          alt={item.prompt}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      )}
                      <div className="absolute top-2 left-2 flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-mono font-semibold text-white">
                          {item.type === 'video' ? '비디오' : '이미지'}
                        </span>
                        {item.width > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-black/60 text-[10px] font-mono text-slate-200 tabular-nums">
                            {item.width}×{item.height}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleGalleryFavorite(item.id);
                        }}
                        aria-label="즐겨찾기"
                        className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 flex items-center justify-center text-white hover:bg-black/80"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            item.favorite ? 'fill-amber-400 text-amber-400' : 'text-slate-200'
                          }`}
                        />
                      </button>
                    </div>
                    <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                      <p className="text-xs text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                        {item.prompt || '(프롬프트 없음)'}
                      </p>
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500 dark:text-slate-400 pt-1">
                        <span className="truncate">{item.modelName}</span>
                        <span className="shrink-0">{item.createdAt}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* VIEW MODE 2: INTERACTIVE NODE GRAPH CANVAS (Nightmare + ComfyChair Style) */
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          <div
            className="relative flex-1 overflow-auto bg-[#0D0F14] select-none min-h-[420px]"
            style={{
              backgroundImage:
                'radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
            onPointerMove={(e) => {
              if (!draggingNode) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const x = Math.max(16, e.clientX - rect.left + e.currentTarget.scrollLeft - draggingNode.offsetX);
              const y = Math.max(16, e.clientY - rect.top + e.currentTarget.scrollTop - draggingNode.offsetY);
              onUpdateNodes(
                nodes.map((n) => (n.id === draggingNode.id ? { ...n, x, y } : n))
              );
            }}
            onPointerUp={() => setDraggingNode(null)}
            onPointerLeave={() => setDraggingNode(null)}
          >
            <div className="relative w-[1380px] h-[640px]">
              {/* SVG Edges */}
              <svg className="absolute inset-0 w-full h-full pointer-events-none">
                {edges.map((edge) => {
                  const from = nodes.find((n) => n.id === edge.fromNode);
                  const to = nodes.find((n) => n.id === edge.toNode);
                  if (!from || !to) return null;
                  const x1 = from.x + 220;
                  const y1 = from.y + 58;
                  const x2 = to.x;
                  const y2 = to.y + 58;
                  const cx = (x1 + x2) / 2;
                  return (
                    <path
                      key={edge.id}
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={from.accent}
                      strokeOpacity={0.65}
                      strokeWidth={2}
                    />
                  );
                })}
              </svg>

              {/* Draggable Nodes */}
              {nodes.map((node) => {
                const isSelected = node.id === selectedNodeId;
                return (
                  <div
                    key={node.id}
                    style={{ left: node.x, top: node.y }}
                    onPointerDown={(e) => {
                      setSelectedNodeId(node.id);
                      const rect = e.currentTarget.getBoundingClientRect();
                      setDraggingNode({
                        id: node.id,
                        offsetX: e.clientX - rect.left,
                        offsetY: e.clientY - rect.top,
                      });
                    }}
                    className={`absolute w-[220px] rounded-xl bg-[#161922] border transition-shadow cursor-grab active:cursor-grabbing ${
                      isSelected
                        ? 'border-[#3B9EFF] shadow-lg shadow-[#3B9EFF]/20'
                        : 'border-[#2A303E]'
                    }`}
                  >
                    <div
                      className="px-3 py-2 rounded-t-xl border-b border-[#252A36] flex items-center justify-between"
                      style={{ backgroundColor: `${node.accent}1A` }}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-100 truncate">
                          {node.title}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400 truncate">
                          {node.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="p-3 space-y-1.5 text-[11px] font-mono text-slate-300">
                      <div className="flex justify-between text-slate-400">
                        <span>IN: {node.inputs.join(', ') || '—'}</span>
                        <span>OUT: {node.outputs.join(', ') || '—'}</span>
                      </div>
                      {Object.entries(node.params).map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between">
                          <span className="text-slate-400">{k}</span>
                          <span className="text-slate-100">{String(v)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Floating Bottom Canvas Controls (Nightmare style) */}
            <div className="sticky bottom-3 left-3 right-3 mx-3 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-[#141720]/95 backdrop-blur-md border border-[#262C3A] text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleAddNode}
                  className="h-9 px-3 rounded-xl border border-[#2E3545] text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  노드 추가
                </button>
                <button
                  type="button"
                  onClick={handleRunGeneration}
                  className="h-9 px-4 rounded-xl bg-[#3B9EFF] text-white font-semibold hover:bg-[#2B8EF0] flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  워크플로우 실행
                </button>
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                백엔드: {settings.mediaBackend.toUpperCase()} · 노드 {nodes.length}개 · 연결 {edges.length}개
              </div>
            </div>
          </div>

          {/* Right Node Inspector */}
          {selectedNode && (
            <aside className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 space-y-4 overflow-y-auto shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedNode.title}
                </h3>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {selectedNode.subtitle}
                </p>
              </div>
              <div className="space-y-3">
                {Object.entries(selectedNode.params).map(([key, val]) => (
                  <div key={key}>
                    <label className="block text-xs font-mono text-slate-500 dark:text-slate-400 mb-1">
                      {key}
                    </label>
                    {typeof val === 'boolean' ? (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateNodes(
                            nodes.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, params: { ...n.params, [key]: !val } }
                                : n
                            )
                          )
                        }
                        className={`h-9 px-3 rounded-lg text-xs font-medium border ${
                          val
                            ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF]'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-500'
                        }`}
                      >
                        {val ? '활성 (true)' : '비활성 (false)'}
                      </button>
                    ) : (
                      <input
                        type={typeof val === 'number' ? 'number' : 'text'}
                        value={val}
                        onChange={(e) =>
                          onUpdateNodes(
                            nodes.map((n) =>
                              n.id === selectedNode.id
                                ? {
                                    ...n,
                                    params: {
                                      ...n.params,
                                      [key]:
                                        typeof val === 'number'
                                          ? Number(e.target.value)
                                          : e.target.value,
                                    },
                                  }
                                : n
                            )
                          )
                        }
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-[#222630] flex gap-2">
                <button
                  type="button"
                  onClick={handleCopyComfyJson}
                  className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  ComfyUI JSON 복사
                </button>
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Queue Drawer Modal on mobile/desktop */}
      {showQueueDrawer && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                생성 대기열 ({queue.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowQueueDrawer(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                닫기
              </button>
            </div>
            {queue.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                등록된 대기열 작업이 없습니다.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {queue.map((q) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] text-xs space-y-1"
                  >
                    <div className="flex justify-between font-medium">
                      <span className="truncate">{q.modelName}</span>
                      <span className="font-mono text-[#3B9EFF]">{q.status}</span>
                    </div>
                    <p className="text-slate-500 truncate">{q.prompt}</p>
                  </div>
                ))}
              </div>
            )}
            {queue.length > 0 && (
              <button
                type="button"
                onClick={onClearQueue}
                className="w-full h-10 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-semibold hover:bg-rose-500/10"
              >
                대기열 전체 비우기
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unified Gallery Detail Lightbox Modal */}
      {selectedGalleryItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSelectedGalleryItem(null)}
        >
          <div
            className="w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-[#222630]">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedGalleryItem.modelName} ·{' '}
                  {selectedGalleryItem.type === 'video' ? '비디오' : '이미지'}
                </h3>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {selectedGalleryItem.backend}
                  {selectedGalleryItem.width > 0
                    ? ` · ${selectedGalleryItem.width}×${selectedGalleryItem.height}`
                    : ''}
                  {selectedGalleryItem.seed >= 0 ? ` · Seed ${selectedGalleryItem.seed}` : ''} ·{' '}
                  {selectedGalleryItem.createdAt}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onToggleGalleryFavorite(selectedGalleryItem.id);
                    setSelectedGalleryItem((prev) =>
                      prev ? { ...prev, favorite: !prev.favorite } : null
                    );
                  }}
                  className="h-9 w-9 rounded-lg border border-slate-200 dark:border-[#262B36] flex items-center justify-center"
                  aria-label="즐겨찾기 토글"
                >
                  <Star
                    className={`w-4 h-4 ${
                      selectedGalleryItem.favorite
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-slate-400'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGalleryItem(null)}
                  className="h-9 w-9 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029] flex items-center justify-center"
                  aria-label="닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center border border-slate-200 dark:border-[#232732]">
                {selectedGalleryItem.type === 'video' ? (
                  <video
                    src={selectedGalleryItem.mediaUrl}
                    controls
                    autoPlay
                    loop
                    className="w-full max-h-[55dvh] object-contain"
                  />
                ) : (
                  <img
                    src={selectedGalleryItem.mediaUrl}
                    alt={selectedGalleryItem.prompt}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[55dvh] object-contain"
                  />
                )}
              </div>

              <div className="space-y-2 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-1">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    프롬프트
                  </p>
                  <p className="text-slate-800 dark:text-slate-100 leading-relaxed break-words">
                    {selectedGalleryItem.prompt || '(없음)'}
                  </p>
                </div>

                {selectedGalleryItem.loras && selectedGalleryItem.loras.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedGalleryItem.loras.map((l) => (
                      <span
                        key={`${l.fileName}-${l.weight}`}
                        className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1B1F29] font-mono text-[11px] text-slate-700 dark:text-slate-300"
                      >
                        LoRA: {l.name} ({l.weight})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={selectedGalleryItem.mediaUrl}
                  download={`kora-${selectedGalleryItem.id}.${
                    selectedGalleryItem.type === 'video' ? 'mp4' : 'png'
                  }`}
                  className="h-9 px-3.5 rounded-lg bg-[#3B9EFF] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  저장
                </a>
                <button
                  type="button"
                  onClick={() => handleReuseGalleryParams(selectedGalleryItem)}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] whitespace-nowrap"
                >
                  프롬프트 · 시드 재사용
                </button>
                {selectedGalleryItem.type === 'image' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateImageConfig({ img2imgDataUrl: selectedGalleryItem.mediaUrl });
                        setSelectedGalleryItem(null);
                        setViewMode('default');
                      }}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] whitespace-nowrap"
                    >
                      img2img 편집
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchToVideoWithImage(selectedGalleryItem.mediaUrl);
                        setSelectedGalleryItem(null);
                        setViewMode('default');
                      }}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] whitespace-nowrap"
                    >
                      비디오로 애니메이트 (I2V)
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeleteGalleryItem(selectedGalleryItem.id);
                    setSelectedGalleryItem(null);
                  }}
                  className="h-9 px-3 rounded-lg border border-rose-500/35 text-rose-500 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1 whitespace-nowrap ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  삭제
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Custom Tag Dictionary Upload & Editor Modal */}
      {showTagDictModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowTagDictModal(false)}
        >
          <div
            className="w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200 dark:border-[#222630]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  커스텀 태그 사전 관리 ({customTagDict.length}개)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {hasConnectedLlm
                    ? `현재 LLM(${settings.llmModelName}) 연결됨 · 한→영 정리 시 LLM이 아래 사전을 우선 참조합니다.`
                    : '현재 LLM 미연결 · 한→영 정리 시 이 커스텀 사전 + 내장 Danbooru 사전으로 변환합니다.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTagDictModal(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029]"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
              {/* Upload CSV / TXT / JSON */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    태그 사전 파일 업로드 (.csv / .txt / .json)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    예: <code className="font-mono">은발, silver hair</code> 또는{' '}
                    <code className="font-mono">silver hair, 은발</code> 형식 자동 인식
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => tagDictFileRef.current?.click()}
                    className="h-9 px-3 rounded-lg bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    사전 파일 올리기
                  </button>
                  {customTagDict.length > 0 && (
                    <button
                      type="button"
                      onClick={() => saveCustomTagDict([])}
                      className="h-9 px-2.5 rounded-lg border border-rose-500/35 text-rose-500 text-xs font-medium hover:bg-rose-500/10"
                    >
                      전체 삭제
                    </button>
                  )}
                </div>
              </div>

              {/* Manual quick add */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newTagKo}
                  onChange={(e) => setNewTagKo(e.target.value)}
                  placeholder="한국어 (예: 붉은 눈)"
                  className="sm:col-span-5 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newTagEn}
                  onChange={(e) => setNewTagEn(e.target.value)}
                  placeholder="영문 태그 (예: red eyes)"
                  className="sm:col-span-5 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!newTagKo.trim() || !newTagEn.trim()}
                  onClick={() => {
                    const ko = newTagKo.trim();
                    const en = newTagEn.trim();
                    if (!ko || !en) return;
                    saveCustomTagDict([{ ko, en }, ...customTagDict]);
                    setNewTagKo('');
                    setNewTagEn('');
                  }}
                  className="sm:col-span-2 h-9 rounded-lg bg-slate-900 dark:bg-[#3B9EFF] text-white text-xs font-semibold disabled:opacity-40"
                >
                  + 추가
                </button>
              </div>

              {/* Search & List */}
              {customTagDict.length > 0 && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={tagDictSearch}
                    onChange={(e) => setTagDictSearch(e.target.value)}
                    placeholder="등록된 태그 검색..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100"
                  />
                  <div className="max-h-60 overflow-y-auto space-y-1.5">
                    {customTagDict
                      .filter((entry) => {
                        const q = tagDictSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          entry.ko.toLowerCase().includes(q) ||
                          entry.en.toLowerCase().includes(q)
                        );
                      })
                      .slice(0, 100)
                      .map((entry, idx) => (
                        <div
                          key={`${entry.ko}-${entry.en}-${idx}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#242934] text-xs"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                              {entry.ko}
                            </span>
                            <span className="text-slate-400">→</span>
                            <span className="font-mono text-[#3B9EFF] truncate">
                              {entry.en}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              saveCustomTagDict(
                                customTagDict.filter(
                                  (item) => !(item.ko === entry.ko && item.en === entry.en)
                                )
                              )
                            }
                            className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                            aria-label="삭제"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
