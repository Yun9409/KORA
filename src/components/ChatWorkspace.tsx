import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FastForward,
  Image as ImageIcon,
  Layers,
  Plus,
  Send,
  Settings2,
  Sliders,
  Square,
  Trash2,
  Upload,
  User,
  X,
  Database,
  Check,
  AlertCircle,
  RefreshCw,
  RotateCcw,
  Edit3,
} from 'lucide-react';
import type {
  CharacterCard,
  CharxAsset,
  ChatMessage,
  EngineSettings,
  LocalModel,
  LorebookEntry,
  PresetToggle,
  RisuPreset,
  UserPersona,
} from '../types/studio';
import {
  applyRegexScripts,
  parseCharacterFile,
  parseRisuPresetFile,
} from '../utils/fileParsers';
import { retrieveLocalContext } from '../utils/localRag';
import { sendLocalLlmChat, testLocalLlmConnection } from '../utils/localBackends';
import { evaluateRisuCbs, processRisuDisplayContent } from '../utils/risuRenderer';
import {
  parseMultiSelectIndices,
  toggleMultiSelectIndex,
} from '../utils/risupCodec';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { RisuMessageView } from './RisuMessageView';
import { CollapsibleBlock } from './CollapsibleBlock';

interface ChatWorkspaceProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSelectChar: (id: string) => void;
  onAddCharacter: (card: CharacterCard) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  onDeleteCharacter: (id: string) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  onUpdatePreset: (preset: RisuPreset) => void;
  onDeletePreset: (id: string) => void;
  messagesByChar: Record<string, ChatMessage[]>;
  onUpdateMessages: (charId: string, messages: ChatMessage[]) => void;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  models: LocalModel[];
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenModelsApp: () => void;
  onOpenSettingsApp: () => void;
}

function isImageAsset(asset: CharxAsset): boolean {
  return (
    asset.type.toLowerCase().startsWith('image') ||
    asset.dataUrl.startsWith('data:image/')
  );
}

function isAudioAsset(asset: CharxAsset): boolean {
  return (
    asset.type.toLowerCase().startsWith('audio') ||
    asset.dataUrl.startsWith('data:audio/')
  );
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  characters,
  activeCharId,
  onSelectChar,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  messagesByChar,
  onUpdateMessages,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  models,
  settings,
  onUpdateSettings,
  onOpenModelsApp,
  onOpenSettingsApp,
}) => {
  const activeChar =
    characters.find((c) => c.id === activeCharId) || characters[0];
  const activePreset =
    presets.find((p) => p.id === activePresetId) || presets[0];
  const activePersona =
    personas.find((p) => p.id === activePersonaId) || personas[0];
  const effectiveUserName =
    activePersona?.name?.trim() || settings.userPersonaName || '사용자';
  const isNative = isNativeAndroidApp();

  const localLlms = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const activeLocalModel = useMemo(
    () => localLlms.find((m) => m.id === settings.activeLocalModelId) || null,
    [localLlms, settings.activeLocalModelId]
  );

  const messages = useMemo(
    () => messagesByChar[activeChar?.id || ''] || [],
    [messagesByChar, activeChar?.id]
  );

  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [charDrawerOpen, setCharDrawerOpen] = useState(false);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [personaModalOpen, setPersonaModalOpen] = useState(false);
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [personaFormName, setPersonaFormName] = useState('');
  const [personaFormMemo, setPersonaFormMemo] = useState('');
  const [personaFormDesc, setPersonaFormDesc] = useState('');
  const [startingLocalLlm, setStartingLocalLlm] = useState(false);
  const [presetTab, setPresetTab] = useState<'toggles' | 'module' | 'regex' | 'compiled'>('toggles');
  const [presetFilter, setPresetFilter] = useState('');
  const [charConfigOpen, setCharConfigOpen] = useState(false);
  const [charConfigBlocks, setCharConfigBlocks] = useState({
    session: true,
    profile: false,
    prompts: false,
    lorebook: true,
  });
  const [loreSearch, setLoreSearch] = useState('');
  const [expandedLoreIds, setExpandedLoreIds] = useState<Record<string, boolean>>({});
  const [assetsModalOpen, setAssetsModalOpen] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [previewAsset, setPreviewAsset] = useState<CharxAsset | null>(null);
  const [charxEnabled, setCharxEnabled] = useState(true);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [refreshingModels, setRefreshingModels] = useState(false);

  const sendingLockRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const generationRunIdRef = useRef(0);
  const charFileInputRef = useRef<HTMLInputElement>(null);
  const presetFileInputRef = useRef<HTMLInputElement>(null);
  const charxFileInputRef = useRef<HTMLInputElement>(null);

  const allRegexScripts = useMemo(() => {
    const presetRx = activePreset?.regexScripts || [];
    const charRx = charxEnabled ? activeChar?.regexScripts || [] : [];
    return [...presetRx, ...charRx];
  }, [activePreset, activeChar, charxEnabled]);

  // Live merged key->value map for CBS evaluation (preset toggles + CharX module toggles)
  const mergedToggleValues = useMemo(() => {
    const map: Record<string, string> = {};
    if (activePreset?.toggleValues) {
      Object.assign(map, activePreset.toggleValues);
    }
    for (const t of activePreset?.toggles || []) {
      if (t.kind === 'divider' || t.kind === 'group' || t.kind === 'caption') continue;
      if (t.kind === 'select' || t.kind === 'text' || t.kind === 'number') {
        map[t.key] = t.value ?? '0';
      } else {
        map[t.key] = t.enabled ? '1' : '0';
      }
    }
    if (charxEnabled && activeChar) {
      if (activeChar.moduleToggleValues) {
        Object.assign(map, activeChar.moduleToggleValues);
      }
      for (const mt of activeChar.moduleToggles || []) {
        if (mt.kind === 'divider' || mt.kind === 'group' || mt.kind === 'caption') continue;
        if (mt.kind === 'select' || mt.kind === 'text' || mt.kind === 'number') {
          map[mt.key] = mt.value ?? '0';
        } else {
          map[mt.key] = mt.enabled ? '1' : '0';
        }
      }
    }
    for (const [k, v] of Object.entries({ ...map })) {
      if (!k.startsWith('toggle_')) map[`toggle_${k}`] = v;
    }
    return map;
  }, [activePreset, activeChar, charxEnabled]);

  const ragHits = useMemo(() => {
    if (!activeChar) return [];
    const recentCombined = [
      inputText,
      ...messages.slice(-3).map((m) => m.content),
    ].join(' ');
    return retrieveLocalContext(recentCombined, activeChar.lorebook, messages);
  }, [activeChar, inputText, messages]);

  const compiledSystemPrompt = useMemo(() => {
    if (!activeChar) return '';
    const cbsVars: Record<string, string> = {
      ...(activeChar.risuVars || {}),
      ...mergedToggleValues,
    };
    const evalPromptCbs = (raw: string) =>
      evaluateRisuCbs(raw, {
        charName: activeChar.name,
        userName: effectiveUserName,
        assets: activeChar.assets,
        vars: { ...cbsVars },
        messageIndex: Math.max(0, messages.length - 1),
        lastMessageId: Math.max(0, messages.length - 1),
        role: 'system',
      }).trim();

    // If this preset has authentic RisuAI promptBlocks (e.g. from .risup), evaluate them with live CBS toggles!
    const evaluatedBlocks = (activePreset?.promptBlocks || [])
      .filter((b) => b.enabled && b.content.trim())
      .map((b) => evalPromptCbs(b.content))
      .filter(Boolean);

    const activeToggles = (activePreset?.toggles || [])
      .filter((t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption')
      .filter((t) => {
        if (t.kind === 'select') return Boolean(t.value && t.value !== '0');
        if (t.kind === 'text' || t.kind === 'number') return Boolean((t.value || '').trim());
        return t.enabled;
      })
      .map((t) => {
        if (t.kind === 'select' && t.options) {
          const picked = parseMultiSelectIndices(t.value || '0', t.options.length)
            .map((idxStr) => t.options?.[Number(idxStr)] || idxStr)
            .join(', ');
          return `- [${t.label}] ${picked}`;
        }
        if (t.kind === 'text' || t.kind === 'number') {
          return `- [${t.label}] ${t.value || ''}`;
        }
        return `- [${t.label}] ${t.promptSnippet}`;
      })
      .join('\n');

    const loreSection = ragHits
      .map((h) => `[${h.source === 'lorebook' ? '로어북' : '장기기억'}: ${h.title}]\n${evalPromptCbs(h.content)}`)
      .join('\n\n');

    // Persona block: ONLY name + description are sent to LLM; memo is NEVER included!
    const personaDesc = activePersona?.description?.trim()
      ? evalPromptCbs(activePersona.description)
      : '';
    const personaBlock = `[사용자 페르소나]\n이름: ${effectiveUserName}${
      personaDesc ? `\n${personaDesc}` : ''
    }`;

    const blocks = [
      evaluatedBlocks.length > 0
        ? evaluatedBlocks.join('\n\n')
        : evalPromptCbs(activePreset?.systemTemplate || ''),
      evalPromptCbs(activeChar.systemPrompt),
      personaBlock,
      `[캐릭터 이름] ${activeChar.name}`,
      activeChar.description ? `[캐릭터 설명]\n${evalPromptCbs(activeChar.description)}` : '',
      activeChar.personality ? `[성격] ${evalPromptCbs(activeChar.personality)}` : '',
      activeChar.scenario ? `[시나리오] ${evalPromptCbs(activeChar.scenario)}` : '',
      activeChar.responseLang ? `[응답 언어] ${activeChar.responseLang}` : '',
      evaluatedBlocks.length === 0 && activeToggles ? `[활성화된 RisuP 설정]\n${activeToggles}` : '',
      loreSection ? `[로컬 RAG 검색 컨텍스트]\n${loreSection}` : '',
      evalPromptCbs(activePreset?.postHistory || ''),
      evalPromptCbs(activeChar.postHistoryInstructions || ''),
    ].filter(Boolean);

    return blocks.join('\n\n');
  }, [activeChar, activePreset, activePersona, effectiveUserName, ragHits, mergedToggleValues, messages.length]);

  const handleImportCharacter = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const card = await parseCharacterFile(file);
      onAddCharacter(card);
      onSelectChar(card.id);
      setImportNotice(
        `${card.name} (${card.spec.toUpperCase()} · 로어북 ${card.lorebook.length} · 정규식 ${card.regexScripts.length} · 에셋 ${card.assets.length}개${card.backgroundHTML ? ' · 커스텀 UI' : ''}) 불러오기 완료`
      );
      setTimeout(() => setImportNotice(null), 5000);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : '캐릭터 카드 파싱 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const preset = await parseRisuPresetFile(file);
      onAddPreset(preset);
      onSelectPreset(preset.id);
      setImportNotice(`프리셋 "${preset.name}" 가져오기 완료 (토글 ${preset.toggles.length}개)`);
      setTimeout(() => setImportNotice(null), 4500);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : '프리셋 파싱 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportCharxModule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChar) return;
    try {
      const parsed = await parseCharacterFile(file);
      const mergedBg = [activeChar.backgroundHTML || '', parsed.backgroundHTML || '']
        .filter(Boolean)
        .join('\n');
      const merged: CharacterCard = {
        ...activeChar,
        lorebook: [...activeChar.lorebook, ...parsed.lorebook],
        regexScripts: [...activeChar.regexScripts, ...parsed.regexScripts],
        assets: [...activeChar.assets, ...parsed.assets],
        backgroundHTML: mergedBg || activeChar.backgroundHTML,
        moduleToggles: [
          ...(activeChar.moduleToggles || []),
          ...(parsed.moduleToggles || []),
        ],
        moduleToggleValues: {
          ...(activeChar.moduleToggleValues || {}),
          ...(parsed.moduleToggleValues || {}),
        },
      };
      onUpdateCharacter(merged);
      setCharxEnabled(true);
      setImportNotice(
        `모듈 병합 완료 · 로어북 +${parsed.lorebook.length}, 정규식 +${parsed.regexScripts.length}, 에셋 +${parsed.assets.length}${parsed.moduleToggles?.length ? `, 모듈 설정 +${parsed.moduleToggles.length}` : ''}`
      );
      setTimeout(() => setImportNotice(null), 5000);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'CharX 모듈 로드 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleSwipeGreeting = (delta: number) => {
    if (!activeChar || messages.length === 0) return;
    const allGreetings = [activeChar.firstMessage, ...activeChar.alternateGreetings].filter(Boolean);
    if (allGreetings.length <= 1) return;
    const firstMsg = messages[0];
    const currIdx = firstMsg.greetingIndex ?? 0;
    const nextIdx = (currIdx + delta + allGreetings.length) % allGreetings.length;
    const updated = [...messages];
    updated[0] = {
      ...firstMsg,
      content: allGreetings[nextIdx],
      greetingIndex: nextIdx,
    };
    onUpdateMessages(activeChar.id, updated);
  };

  const handleStopGeneration = () => {
    generationRunIdRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    sendingLockRef.current = false;
    setIsSending(false);
    setImportNotice('생성을 중단했습니다.');
    setTimeout(() => setImportNotice(null), 2500);
  };

  const runCompletionForHistory = async (
    historyToSend: ChatMessage[],
    options?: { appendToLastAssistant?: boolean }
  ) => {
    if (!activeChar || sendingLockRef.current) return;
    sendingLockRef.current = true;
    const runId = ++generationRunIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setChatError(null);
    setIsSending(true);

    try {
      const apiMessages = historyToSend.slice(-14).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      if (options?.appendToLastAssistant) {
        apiMessages.push({
          role: 'user',
          content:
            '[이어서 작성] 직전 응답이 끝난 지점부터 문맥과 문체를 자연스럽게 이어서 계속 작성하세요. 이미 작성한 문장을 반복하지 마세요.',
        });
      }

      const localRes = await sendLocalLlmChat(
        settings,
        compiledSystemPrompt,
        apiMessages,
        controller.signal
      );

      // Discard late result if user pressed Stop Generation
      if (runId !== generationRunIdRef.current || controller.signal.aborted) {
        return;
      }

      const postProcessed = applyRegexScripts(
        localRes.text,
        allRegexScripts,
        'editoutput'
      );

      if (options?.appendToLastAssistant && historyToSend.length > 0) {
        const lastIdx = historyToSend.length - 1;
        const lastMsg = historyToSend[lastIdx];
        if (lastMsg.role === 'assistant') {
          const glue =
            lastMsg.content.endsWith('\n') || postProcessed.startsWith('\n')
              ? ''
              : '\n';
          const updated = [...historyToSend];
          updated[lastIdx] = {
            ...lastMsg,
            content: `${lastMsg.content}${glue}${postProcessed}`,
            modelUsed: localRes.model,
          };
          onUpdateMessages(activeChar.id, updated);
          return;
        }
      }

      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        content: postProcessed,
        createdAt: new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        modelUsed: localRes.model,
      };

      onUpdateMessages(activeChar.id, [...historyToSend, assistantMsg]);
    } catch (err) {
      if (
        runId !== generationRunIdRef.current ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      const msg =
        err instanceof Error ? err.message : '응답 생성 중 오류가 발생했습니다.';
      setChatError(msg);
    } finally {
      if (runId === generationRunIdRef.current) {
        abortControllerRef.current = null;
        sendingLockRef.current = false;
        setIsSending(false);
      }
    }
  };

  const handleSend = async () => {
    if (!inputText.trim() || !activeChar || isSending || sendingLockRef.current) return;
    const processedInput = applyRegexScripts(inputText.trim(), allRegexScripts, 'editinput');
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: processedInput,
      createdAt: new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    const nextHistory = [...messages, userMsg];
    onUpdateMessages(activeChar.id, nextHistory);
    setInputText('');
    await runCompletionForHistory(nextHistory);
  };

  const handleDeleteMessage = (msgId: string) => {
    if (!activeChar) return;
    onUpdateMessages(
      activeChar.id,
      messages.filter((m) => m.id !== msgId)
    );
  };

  const handleRegenerateLast = async () => {
    if (!activeChar || isSending || sendingLockRef.current || messages.length < 2) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'assistant') return;
    const trimmed = messages.slice(0, -1);
    onUpdateMessages(activeChar.id, trimmed);
    await runCompletionForHistory(trimmed);
  };

  const handleContinueLast = async () => {
    if (!activeChar || isSending || sendingLockRef.current || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'assistant') {
      await runCompletionForHistory(messages);
      return;
    }
    await runCompletionForHistory(messages, { appendToLastAssistant: true });
  };

  const handleLoadLocalModel = async (model: LocalModel) => {
    if (!model.filePath || startingLocalLlm) return;
    if (!isNative) {
      setChatError('온디바이스 로컬 모델(.gguf / .litertlm)은 Android APK에서 실행됩니다.');
      return;
    }
    setStartingLocalLlm(true);
    setChatError(null);
    try {
      const isLiteRt =
        model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
      if (isLiteRt) {
        const res = await KoraOnDevice.loadLiteRtModel({
          modelPath: model.filePath,
          backend: settings.liteRtBackend,
          maxTokens: settings.contextSize,
          threads: settings.nThreads,
        });
        onUpdateSettings({
          activeLlmRuntime: 'litert_native',
          activeLocalModelId: model.id,
          llmModelName: res.modelName,
          useBuiltInFreeChat: false,
        });
        setImportNotice(
          `LiteRT-LM 로드 완료: ${res.modelName} (${res.backend})${
            res.fallbackNote ? ` · ${res.fallbackNote}` : ''
          }`
        );
      } else {
        const res = await KoraOnDevice.startLlamaServer({
          modelPath: model.filePath,
          contextSize: settings.contextSize,
          threads: settings.nThreads,
        });
        onUpdateSettings({
          activeLlmRuntime: 'llama_native',
          activeLocalModelId: model.id,
          llmModelName: res.modelName,
          useBuiltInFreeChat: false,
        });
        setImportNotice(`내장 llama.cpp 실행 완료: ${res.modelName} (127.0.0.1:${res.port})`);
      }
      setTimeout(() => setImportNotice(null), 4000);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : '로컬 모델 로드 실패');
    } finally {
      setStartingLocalLlm(false);
    }
  };

  const handleAddLorebookEntry = () => {
    if (!activeChar) return;
    const newEntry: LorebookEntry = {
      id: `lore-${Date.now()}`,
      name: '새 로어북 항목',
      keys: [],
      content: '',
      enabled: true,
      insertionOrder: 100,
      constant: false,
      alwaysActive: false,
    };
    onUpdateCharacter({
      ...activeChar,
      lorebook: [newEntry, ...activeChar.lorebook],
    });
    setExpandedLoreIds((prev) => ({ ...prev, [newEntry.id]: true }));
  };

  const handleUpdateLorebookEntry = (
    entryId: string,
    patch: Partial<LorebookEntry>
  ) => {
    if (!activeChar) return;
    onUpdateCharacter({
      ...activeChar,
      lorebook: activeChar.lorebook.map((l) =>
        l.id === entryId ? { ...l, ...patch } : l
      ),
    });
  };

  const handleDeleteLorebookEntry = (entryId: string) => {
    if (!activeChar) return;
    onUpdateCharacter({
      ...activeChar,
      lorebook: activeChar.lorebook.filter((l) => l.id !== entryId),
    });
  };

  const openNewPersonaForm = () => {
    setEditingPersonaId('__new__');
    setPersonaFormName('');
    setPersonaFormMemo('');
    setPersonaFormDesc('');
  };

  const openEditPersonaForm = (p: UserPersona) => {
    setEditingPersonaId(p.id);
    setPersonaFormName(p.name);
    setPersonaFormMemo(p.memo);
    setPersonaFormDesc(p.description);
  };

  const handleSavePersonaForm = () => {
    const trimmedName = personaFormName.trim();
    if (!trimmedName) return;
    const nowLabel = new Date().toISOString().slice(0, 10);
    if (editingPersonaId === '__new__') {
      const created: UserPersona = {
        id: `persona-${Date.now()}`,
        name: trimmedName,
        memo: personaFormMemo.trim(),
        description: personaFormDesc.trim(),
        updatedAt: nowLabel,
      };
      onAddPersona(created);
      onUpdateSettings({ userPersonaName: created.name });
    } else if (editingPersonaId) {
      const updated: UserPersona = {
        id: editingPersonaId,
        name: trimmedName,
        memo: personaFormMemo.trim(),
        description: personaFormDesc.trim(),
        updatedAt: nowLabel,
      };
      onUpdatePersona(updated);
      if (activePersona?.id === updated.id) {
        onUpdateSettings({ userPersonaName: updated.name });
      }
    }
    setEditingPersonaId(null);
  };

  const updatePresetToggleField = (
    toggleId: string,
    patch: Partial<PresetToggle>,
    isCharModule = false
  ) => {
    if (isCharModule) {
      if (!activeChar) return;
      const nextList = (activeChar.moduleToggles || []).map((t) =>
        t.id === toggleId ? { ...t, ...patch } : t
      );
      const nextVals: Record<string, string> = { ...(activeChar.moduleToggleValues || {}) };
      const changed = nextList.find((t) => t.id === toggleId);
      if (changed) {
        if (changed.kind === 'select' || changed.kind === 'text' || changed.kind === 'number') {
          nextVals[changed.key] = changed.value ?? '0';
        } else {
          nextVals[changed.key] = changed.enabled ? '1' : '0';
        }
      }
      onUpdateCharacter({
        ...activeChar,
        moduleToggles: nextList,
        moduleToggleValues: nextVals,
      });
      return;
    }

    if (!activePreset) return;
    const nextList = activePreset.toggles.map((t) =>
      t.id === toggleId ? { ...t, ...patch } : t
    );
    const nextVals: Record<string, string> = { ...(activePreset.toggleValues || {}) };
    const changed = nextList.find((t) => t.id === toggleId);
    if (changed) {
      if (changed.kind === 'select' || changed.kind === 'text' || changed.kind === 'number') {
        nextVals[changed.key] = changed.value ?? '0';
      } else {
        nextVals[changed.key] = changed.enabled ? '1' : '0';
      }
    }
    onUpdatePreset({
      ...activePreset,
      toggles: nextList,
      toggleValues: nextVals,
    });
  };

  const toggleRegexScript = (scriptId: string, isCharScript: boolean) => {
    if (isCharScript && activeChar) {
      onUpdateCharacter({
        ...activeChar,
        regexScripts: activeChar.regexScripts.map((r) =>
          r.id === scriptId ? { ...r, enabled: !r.enabled } : r
        ),
      });
    } else if (activePreset) {
      onUpdatePreset({
        ...activePreset,
        regexScripts: activePreset.regexScripts.map((r) =>
          r.id === scriptId ? { ...r, enabled: !r.enabled } : r
        ),
      });
    }
  };

  const interactivePresetToggleCount = (activePreset?.toggles || []).filter(
    (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
  ).length;
  const interactiveModuleToggleCount = (activeChar?.moduleToggles || []).filter(
    (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
  ).length;
  const activeToggleCount = (activePreset?.toggles || []).filter(
    (t) =>
      t.kind !== 'divider' &&
      t.kind !== 'group' &&
      t.kind !== 'caption' &&
      (t.kind === 'select' ? Boolean(t.value && t.value !== '0') : t.enabled)
  ).length;
  const activeRegexCount = allRegexScripts.filter((r) => r.enabled).length;

  const renderToggleControlList = (list: PresetToggle[], isCharModule: boolean) => {
    const q = presetFilter.trim().toLowerCase();
    const filtered = q
      ? list.filter((t) =>
          `${t.label} ${t.key} ${t.group} ${(t.options || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
      : list;

    if (filtered.length === 0) {
      return (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-[#262B36]">
          {q ? '검색 결과와 일치하는 설정이 없습니다.' : '표시할 설정 항목이 없습니다.'}
        </div>
      );
    }

    return filtered.map((toggle) => {
      if (toggle.kind === 'divider' || toggle.kind === 'group') {
        return (
          <div
            key={toggle.id}
            className="pt-2.5 pb-1 px-1 flex items-center gap-2 border-b border-slate-200/80 dark:border-[#232732]"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#3B9EFF] shrink-0" />
            <span className="text-xs font-bold tracking-wide text-slate-700 dark:text-slate-200">
              {toggle.label}
            </span>
          </div>
        );
      }

      if (toggle.kind === 'caption') {
        return (
          <div
            key={toggle.id}
            className="px-3.5 py-2.5 rounded-xl bg-slate-100/80 dark:bg-[#161920] border border-slate-200 dark:border-[#252A35] text-xs text-slate-600 dark:text-slate-400 leading-relaxed"
          >
            {toggle.label}
          </div>
        );
      }

      if (toggle.kind === 'select' && toggle.options && toggle.options.length > 0) {
        const curVal = toggle.value ?? '0';
        const isMulti = Boolean(toggle.multiSelect);
        const selectedIndices = parseMultiSelectIndices(curVal, toggle.options.length);

        return (
          <div
            key={toggle.id}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/50 dark:bg-[#161920] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {toggle.label}
                </p>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {toggle.group} · {toggle.key}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updatePresetToggleField(
                    toggle.id,
                    { multiSelect: !isMulti },
                    isCharModule
                  )
                }
                className={`px-2 py-1 rounded-lg text-[10px] font-mono font-semibold border transition-colors shrink-0 ${
                  isMulti
                    ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF]'
                    : 'border-slate-300 dark:border-[#2A303D] text-slate-500 dark:text-slate-400 hover:border-[#3B9EFF]/50'
                }`}
                title="여러 옵션을 동시에 선택하는 다중선택 모드 전환"
              >
                {isMulti ? '다중선택 ON' : '다중선택'}
              </button>
            </div>

            {!isMulti ? (
              <select
                value={selectedIndices[0] ?? '0'}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  const optLabel = toggle.options?.[Number(nextVal)] || nextVal;
                  updatePresetToggleField(
                    toggle.id,
                    {
                      value: nextVal,
                      enabled: nextVal !== '0',
                      promptSnippet: `${toggle.label}: ${optLabel}`,
                    },
                    isCharModule
                  );
                }}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#111318] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              >
                {toggle.options.map((opt, oIdx) => (
                  <option key={`${toggle.id}-opt-${oIdx}`} value={String(oIdx)}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {toggle.options.map((opt, oIdx) => {
                  const idxStr = String(oIdx);
                  const active = selectedIndices.includes(idxStr);
                  return (
                    <button
                      key={`${toggle.id}-mopt-${oIdx}`}
                      type="button"
                      onClick={() => {
                        const nextVal = toggleMultiSelectIndex(
                          curVal,
                          idxStr,
                          toggle.options || []
                        );
                        updatePresetToggleField(
                          toggle.id,
                          {
                            value: nextVal,
                            enabled: nextVal !== '0',
                          },
                          isCharModule
                        );
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                        active
                          ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF] font-medium'
                          : 'bg-white dark:bg-[#111318] border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-slate-400'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      }

      if (toggle.kind === 'text' || toggle.kind === 'number') {
        return (
          <div
            key={toggle.id}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/50 dark:bg-[#161920] space-y-2"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {toggle.label}
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {toggle.group} · {toggle.key}
              </p>
            </div>
            <input
              type={toggle.kind === 'number' ? 'number' : 'text'}
              value={toggle.value ?? ''}
              onChange={(e) =>
                updatePresetToggleField(
                  toggle.id,
                  {
                    value: e.target.value,
                    enabled: Boolean(e.target.value.trim()),
                    promptSnippet: e.target.value,
                  },
                  isCharModule
                )
              }
              placeholder={`${toggle.label} 입력...`}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#111318] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
            />
          </div>
        );
      }

      return (
        <div
          key={toggle.id}
          className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/50 dark:bg-[#161920]"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {toggle.label}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {toggle.group} · {toggle.key}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={toggle.enabled}
            onClick={() =>
              updatePresetToggleField(
                toggle.id,
                { enabled: !toggle.enabled, value: !toggle.enabled ? '1' : '0' },
                isCharModule
              )
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              toggle.enabled ? 'bg-[#3B9EFF]' : 'bg-slate-300 dark:bg-[#2C313E]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                toggle.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      );
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* Hidden file inputs — omit accept so Android picker never grays out .charx / .risup / .risum */}
      <input
        ref={charFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportCharacter}
      />
      <input
        ref={presetFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportPreset}
      />
      <input
        ref={charxFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportCharxModule}
      />

      {/* Left Character & Card Rail (Desktop fixed, Mobile slide-over) */}
      <aside
        className={`${
          charDrawerOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-80 shadow-2xl'
            : 'hidden'
        } lg:static lg:z-auto lg:flex lg:w-76 lg:shrink-0 flex-col border-r border-slate-200 dark:border-[#222630] bg-white dark:bg-[#111318]`}
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200 dark:border-[#222630]">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              캐릭터 카드
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ST v2/v3 · CharX · JSON
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => charFileInputRef.current?.click()}
              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#3B9EFF] text-white text-xs font-medium hover:bg-[#2B8EF0] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              카드 가져오기
            </button>
            <button
              type="button"
              onClick={() => setCharDrawerOpen(false)}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1B1E25]"
              aria-label="캐릭터 목록 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {characters.map((card) => {
            const isSelected = card.id === activeChar?.id;
            return (
              <div
                key={card.id}
                onClick={() => {
                  onSelectChar(card.id);
                  setCharDrawerOpen(false);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    onSelectChar(card.id);
                    setCharDrawerOpen(false);
                  }
                }}
                className={`group flex items-start gap-3 p-2.5 rounded-xl cursor-pointer transition-colors border ${
                  isSelected
                    ? 'bg-[#3B9EFF]/10 border-[#3B9EFF]/40 dark:bg-[#192231] dark:border-[#3B9EFF]/50'
                    : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-[#181B22]'
                }`}
              >
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-200 dark:bg-[#1E222B] shrink-0 flex items-center justify-center">
                  {card.avatar ? (
                    <img
                      src={card.avatar}
                      alt={card.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {card.name}
                    </p>
                    {characters.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCharacter(card.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-500 transition-opacity"
                        aria-label="캐릭터 삭제"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {card.subtitle}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1 truncate">
                    {card.spec === 'charx'
                      ? 'CharX'
                      : card.spec === 'chara_card_v3'
                        ? 'ST v3'
                        : 'ST v2'}{' '}
                    · 로어북 {card.lorebook.length} · 정규식 {card.regexScripts.length}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Active Preset & Local RAG Summary */}
        <div className="p-3 border-t border-slate-200 dark:border-[#222630] space-y-2 bg-slate-50/70 dark:bg-[#0E1015]">
          <button
            type="button"
            onClick={() => setPresetModalOpen(true)}
            className="w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#151820] hover:border-[#3B9EFF]/50 transition-colors text-left"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activePreset?.name || 'RisuP 프리셋 선택'}
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                토글 {activeToggleCount} · 정규식 {activeRegexCount}
              </p>
            </div>
            <Sliders className="w-4 h-4 text-[#3B9EFF] shrink-0 ml-2" />
          </button>

          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1">
            <span className="flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#3B9EFF]" />
              로컬 RAG 컨텍스트
            </span>
            <span className="font-mono tabular-nums">
              {ragHits.length}개 항목 활성화
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {charDrawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setCharDrawerOpen(false)}
        />
      )}

      {/* Main Chat Column */}
      <div className="flex flex-1 flex-col min-w-0 bg-[#F6F7F9] dark:bg-[#0B0C0F]">
        {/* Chat Sub-header */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-200 dark:border-[#1E222B] bg-white/85 dark:bg-[#111318]/90 backdrop-blur-md">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setCharDrawerOpen(true)}
              className="lg:hidden min-h-[38px] min-w-[38px] shrink-0 flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#262B36] text-slate-700 dark:text-slate-200"
              aria-label="캐릭터 목록 열기"
            >
              <BookOpen className="w-4 h-4" />
            </button>
            {activeChar && (
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <img
                  src={activeChar.avatar}
                  alt={activeChar.name}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-lg object-cover shrink-0 bg-slate-200 dark:bg-[#1E222B]"
                />
                <div className="min-w-0 flex-1">
                  <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeChar.name}
                  </h1>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {settings.activeLlmRuntime === 'litert_native'
                      ? `[LiteRT ${settings.liteRtBackend.toUpperCase()}] ${activeLocalModel?.fileName || settings.llmModelName || '모델 선택 필요'}`
                      : settings.activeLlmRuntime === 'llama_native'
                        ? `[llama.cpp] ${activeLocalModel?.fileName || settings.llmModelName || '모델 선택 필요'}`
                        : settings.llmBaseUrl.trim()
                          ? `${settings.llmModelName || '모델 선택 필요'} · ${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]}`
                          : '모델 미연결'}
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full sm:w-auto shrink-0">
            {/* Unified Active Model Selector: ALL real local (.gguf / .litertlm) + connected API models */}
            <div className="flex items-center gap-1 min-w-0 flex-1 sm:flex-none">
              <select
                value={
                  (settings.activeLlmRuntime === 'llama_native' ||
                    settings.activeLlmRuntime === 'litert_native') &&
                  settings.activeLocalModelId &&
                  localLlms.some((m) => m.id === settings.activeLocalModelId)
                    ? `local::${settings.activeLocalModelId}`
                    : settings.llmBaseUrl.trim() && settings.llmModelName.trim()
                      ? `api::${settings.llmModelName}`
                      : ''
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  if (val === '__open_models__') {
                    onOpenModelsApp();
                    return;
                  }
                  if (val === '__open_settings__') {
                    onOpenSettingsApp();
                    return;
                  }
                  if (val.startsWith('local::')) {
                    const modelId = val.slice('local::'.length);
                    const found = localLlms.find((m) => m.id === modelId);
                    if (found) void handleLoadLocalModel(found);
                  } else if (val.startsWith('api::')) {
                    const modelName = val.slice('api::'.length);
                    onUpdateSettings({
                      activeLlmRuntime: 'api',
                      useBuiltInFreeChat: false,
                      llmModelName: modelName,
                    });
                  }
                }}
                disabled={startingLocalLlm}
                aria-label="활성 채팅 모델 선택"
                className="h-9 flex-1 sm:flex-none min-w-0 max-w-full sm:max-w-[220px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#161920] font-mono text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
              >
                {localLlms.length === 0 &&
                  (!settings.llmBaseUrl.trim() ||
                    (settings.llmFetchedModels.length === 0 &&
                      !settings.llmModelName.trim())) && (
                    <option value="">모델 없음 — 연결 필요</option>
                  )}
                {(localLlms.length > 0 ||
                  (settings.llmBaseUrl.trim() &&
                    (settings.llmFetchedModels.length > 0 ||
                      settings.llmModelName.trim()))) &&
                  !(
                    (settings.activeLlmRuntime === 'llama_native' ||
                      settings.activeLlmRuntime === 'litert_native') &&
                    settings.activeLocalModelId &&
                    localLlms.some((m) => m.id === settings.activeLocalModelId)
                  ) &&
                  !(settings.llmBaseUrl.trim() && settings.llmModelName.trim()) && (
                    <option value="">채팅 모델 선택...</option>
                  )}
                {localLlms.length > 0 && (
                  <optgroup label="내 기기 로컬 LLM (.gguf / .litertlm)">
                    {localLlms.map((lm) => {
                      const isLite =
                        lm.format === 'LITERT' ||
                        /\.(litertlm|task)$/i.test(lm.fileName);
                      return (
                        <option key={lm.id} value={`local::${lm.id}`}>
                          [{isLite ? 'LiteRT' : 'GGUF'}] {lm.fileName}
                        </option>
                      );
                    })}
                  </optgroup>
                )}
                {Boolean(settings.llmBaseUrl.trim()) &&
                  (settings.llmFetchedModels.length > 0 ||
                    Boolean(settings.llmModelName.trim())) && (
                    <optgroup label="연결된 API 모델">
                      {settings.llmModelName &&
                        !settings.llmFetchedModels.includes(settings.llmModelName) && (
                          <option value={`api::${settings.llmModelName}`}>
                            [API] {settings.llmModelName}
                          </option>
                        )}
                      {settings.llmFetchedModels.map((m) => (
                        <option key={m} value={`api::${m}`}>
                          [API] {m}
                        </option>
                      ))}
                    </optgroup>
                  )}
                <optgroup label="모델 추가 / 설정">
                  <option value="__open_models__">+ 로컬 모델 스캔·로드 열기</option>
                  <option value="__open_settings__">+ API 연결 설정 열기</option>
                </optgroup>
              </select>
              {settings.llmBaseUrl.trim() && (
                <button
                  type="button"
                  disabled={refreshingModels || startingLocalLlm}
                  onClick={async () => {
                    setRefreshingModels(true);
                    setChatError(null);
                    try {
                      const res = await testLocalLlmConnection(
                        settings.llmBaseUrl,
                        settings.llmAccessToken
                      );
                      if (res.ok && res.models) {
                        onUpdateSettings({
                          llmFetchedModels: res.models,
                          activeLlmRuntime: 'api',
                          useBuiltInFreeChat: false,
                          ...(res.models[0] && !res.models.includes(settings.llmModelName)
                            ? { llmModelName: res.models[0] }
                            : {}),
                        });
                        setImportNotice(
                          `API 모델 ${res.models.length}개를 불러왔습니다.`
                        );
                        setTimeout(() => setImportNotice(null), 3500);
                      } else {
                        setChatError(res.message);
                      }
                    } finally {
                      setRefreshingModels(false);
                    }
                  }}
                  className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#161920] text-slate-500 hover:text-[#3B9EFF]"
                  title="API 엔드포인트에서 모델 목록 새로고침"
                  aria-label="모델 목록 새로고침"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      refreshingModels || startingLocalLlm ? 'animate-spin' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {/* Multi-Persona Switcher Button */}
            <button
              type="button"
              onClick={() => {
                setEditingPersonaId(null);
                setPersonaModalOpen(true);
              }}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]/60 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="내 페르소나 선택 및 관리"
            >
              <User className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              <span className="max-w-[84px] truncate">{effectiveUserName}</span>
            </button>

            {activeChar && activeChar.assets.length > 0 && (
              <button
                type="button"
                onClick={() => setAssetsModalOpen(true)}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]/60 transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#3B9EFF]" />
                에셋 {activeChar.assets.length}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ renderRisuCustomUi: !settings.renderRisuCustomUi })
              }
              className={`hidden md:flex min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors items-center whitespace-nowrap shrink-0 ${
                settings.renderRisuCustomUi
                  ? 'border-[#3B9EFF]/50 bg-[#3B9EFF]/10 text-[#3B9EFF]'
                  : 'border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-slate-500 dark:text-slate-400'
              }`}
              title="RisuAI 카드 전용 HTML/CSS UI 및 에셋 렌더링 전환"
            >
              {settings.renderRisuCustomUi ? '리수 UI ON' : '원문 텍스트'}
            </button>

            <button
              type="button"
              onClick={() => setPresetModalOpen(true)}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]/60 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5 text-[#3B9EFF]" />
              RisuP · CharX
            </button>

            <button
              type="button"
              onClick={() => setCharConfigOpen(true)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#161920] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]/60 transition-colors"
              aria-label="캐릭터 카드 상세 설정"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Notices */}
        {importNotice && (
          <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{importNotice}</span>
          </div>
        )}
        {chatError && (
          <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{chatError}</span>
            </div>
            <button
              type="button"
              onClick={() => setChatError(null)}
              className="text-rose-500 hover:underline shrink-0"
            >
              닫기
            </button>
          </div>
        )}

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-5 space-y-5">
          <div className="max-w-4xl mx-auto space-y-5">
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const processed = processRisuDisplayContent(
                msg.content,
                activeChar,
                allRegexScripts,
                effectiveUserName,
                {
                  messageIndex: idx,
                  lastMessageId: Math.max(0, messages.length - 1),
                  role: isUser ? 'user' : 'char',
                  toggleValues: mergedToggleValues,
                }
              );
              const useRisuFrame =
                !isUser && settings.renderRisuCustomUi && processed.hasRichUiOrAssets;
              const altCount =
                idx === 0 && activeChar
                  ? 1 + activeChar.alternateGreetings.length
                  : 1;

              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && activeChar && (
                    <img
                      src={activeChar.avatar}
                      alt={activeChar.name}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-xl object-cover shrink-0 mt-0.5 bg-slate-200 dark:bg-[#1E222B]"
                    />
                  )}

                  <div
                    className={`${
                      useRisuFrame ? 'w-full max-w-[96%] sm:max-w-[92%]' : 'max-w-[85%] sm:max-w-[78%]'
                    } space-y-1.5 ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {!isUser && activeChar && (
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {activeChar.name}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px]">{msg.createdAt}</span>
                        {msg.modelUsed && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px] truncate max-w-[160px]">
                              {msg.modelUsed}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    <div
                      className={`rounded-2xl text-[15px] leading-relaxed overflow-hidden ${
                        isUser
                          ? 'px-4 py-3 bg-[#3B9EFF] text-white whitespace-pre-wrap'
                          : useRisuFrame
                            ? 'p-1.5 sm:p-2 bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#232732] text-slate-800 dark:text-slate-100'
                            : 'px-4 py-3 bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#232732] text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {useRisuFrame ? (
                        <RisuMessageView
                          html={processed.html}
                          backgroundHTML={processed.backgroundHtml}
                          theme={settings.theme}
                        />
                      ) : (
                        <div className="whitespace-pre-wrap">
                          {isUser ? msg.content : processed.plainText}
                        </div>
                      )}
                    </div>

                    {/* Message actions: greeting swipe, regenerate, continue, delete */}
                    <div
                      className={`flex flex-wrap items-center gap-3 px-1 ${
                        isUser ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {!isUser && idx === 0 && altCount > 1 && (
                        <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <button
                            type="button"
                            onClick={() => handleSwipeGreeting(-1)}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#1E222B]"
                            aria-label="이전 인사말"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span>
                            {(msg.greetingIndex ?? 0) + 1} / {altCount}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSwipeGreeting(1)}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#1E222B]"
                            aria-label="다음 인사말"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {!isUser && idx === messages.length - 1 && idx > 0 && (
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void handleRegenerateLast()}
                          className="min-h-[32px] text-xs text-slate-500 hover:text-[#3B9EFF] transition-colors flex items-center gap-1 disabled:opacity-40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          재생성
                        </button>
                      )}
                      {!isUser && idx === messages.length - 1 && (
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void handleContinueLast()}
                          className="min-h-[32px] text-xs text-slate-500 hover:text-[#3B9EFF] transition-colors flex items-center gap-1 disabled:opacity-40"
                        >
                          <FastForward className="w-3.5 h-3.5" />
                          이어서 작성
                        </button>
                      )}
                      {isUser && idx === messages.length - 1 && (
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void runCompletionForHistory(messages)}
                          className="min-h-[32px] text-xs text-[#3B9EFF] hover:underline transition-colors flex items-center gap-1 disabled:opacity-40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          답변 생성
                        </button>
                      )}
                      {idx > 0 && (
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => handleDeleteMessage(msg.id)}
                          className="min-h-[32px] text-xs text-slate-400 hover:text-rose-500 transition-colors flex items-center gap-1 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          삭제
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#14161C] text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-2.5">
                  <RefreshCw className="w-3.5 h-3.5 text-[#3B9EFF] animate-spin shrink-0" />
                  <span>
                    {settings.activeLlmRuntime === 'litert_native'
                      ? 'LiteRT-LM 온디바이스 응답 생성 중...'
                      : settings.activeLlmRuntime === 'llama_native'
                        ? 'llama.cpp 로컬 응답 생성 중...'
                        : '응답 생성 중...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleStopGeneration}
                  className="min-h-[32px] px-2.5 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-500/20 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  생성 중단
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Composer */}
        <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-[#1E222B] bg-white dark:bg-[#111318]">
          <div className="max-w-3xl mx-auto flex items-end gap-2">
            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              rows={1}
              placeholder={`${activeChar?.name || '캐릭터'}에게 메시지 입력... (Shift+Enter 줄바꿈)`}
              className="flex-1 min-h-[44px] max-h-32 resize-none rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#3B9EFF]"
            />
            {isSending ? (
              <button
                type="button"
                onClick={handleStopGeneration}
                className="min-h-[44px] min-w-[48px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-medium text-sm flex items-center justify-center gap-1.5 transition-colors shrink-0"
                aria-label="생성 중단"
              >
                <Square className="w-4 h-4 fill-current" />
                <span className="hidden sm:inline">중단</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!inputText.trim()}
                className="min-h-[44px] min-w-[48px] px-4 rounded-xl bg-[#3B9EFF] text-white font-medium text-sm flex items-center justify-center gap-1.5 hover:bg-[#2B8EF0] disabled:opacity-45 transition-colors shrink-0"
                aria-label="전송"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">전송</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* RisuP Preset & CharX Module Engine Modal (Inspired by Layla Preset Engine) */}
      {presetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#222630]">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  프리셋 & CharX 모듈 엔진
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  RisuAI 프리셋 (.risup / .risupreset / .json) · CharX 로어북 & 정규식 자동 저장
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPresetModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Preset & CharX Import Selectors */}
            <div className="px-5 py-4 space-y-3 border-b border-slate-200 dark:border-[#222630] bg-slate-50/70 dark:bg-[#0E1015]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 w-16 shrink-0">
                  프리셋
                </span>
                <select
                  value={activePreset?.id || ''}
                  onChange={(e) => onSelectPreset(e.target.value)}
                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[180px] h-10 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100"
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => presetFileInputRef.current?.click()}
                  className="h-10 px-3.5 rounded-lg bg-[#3B9EFF] text-white text-xs font-medium hover:bg-[#2B8EF0] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  .risup 가져오기
                </button>
                {presets.length > 1 && activePreset && (
                  <button
                    type="button"
                    onClick={() => onDeletePreset(activePreset.id)}
                    className="h-10 px-3 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-medium hover:bg-rose-500/10"
                  >
                    삭제
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 w-16 shrink-0">
                  CharX
                </span>
                <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[180px] h-10 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] flex items-center justify-between text-xs text-slate-700 dark:text-slate-200">
                  <span className="truncate">
                    {activeChar?.name} 모듈 (로어북 {activeChar?.lorebook.length ?? 0} · 정규식{' '}
                    {activeChar?.regexScripts.length ?? 0})
                  </span>
                  <button
                    type="button"
                    onClick={() => setCharxEnabled((v) => !v)}
                    className={`ml-2 px-2 py-0.5 rounded text-[11px] font-semibold ${
                      charxEnabled
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : 'bg-slate-500/15 text-slate-400'
                    }`}
                  >
                    {charxEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => charxFileInputRef.current?.click()}
                  className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-white dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  .charx 병합
                </button>
              </div>
            </div>

            {/* Sub Tabs */}
            <div className="flex items-center gap-1 px-5 pt-3 border-b border-slate-200 dark:border-[#222630] overflow-x-auto">
              {[
                {
                  id: 'toggles' as const,
                  label: `프리셋 설정 (${interactivePresetToggleCount})`,
                },
                ...(interactiveModuleToggleCount > 0
                  ? [
                      {
                        id: 'module' as const,
                        label: `CharX 모듈 (${interactiveModuleToggleCount})`,
                      },
                    ]
                  : []),
                {
                  id: 'regex' as const,
                  label: `정규식 (${activeRegexCount}/${allRegexScripts.length})`,
                },
                {
                  id: 'compiled' as const,
                  label: `컴파일된 프롬프트`,
                },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPresetTab(t.id)}
                  className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    presetTab === t.id
                      ? 'border-[#3B9EFF] text-[#3B9EFF]'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {presetTab !== 'compiled' && (
                <input
                  type="text"
                  value={presetFilter}
                  onChange={(e) => setPresetFilter(e.target.value)}
                  placeholder="설정 이름, 드롭다운 옵션, 정규식 패턴, 키로 검색..."
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
              )}

              {presetTab === 'toggles' &&
                renderToggleControlList(activePreset?.toggles || [], false)}

              {presetTab === 'module' &&
                renderToggleControlList(activeChar?.moduleToggles || [], true)}

              {presetTab === 'regex' && (
                <>
                  <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#161920] border border-slate-200 dark:border-[#252A35] text-xs text-slate-600 dark:text-slate-400 font-mono">
                    엔벨로프 가드 활성: editoutput 단계에서 &lt;send_image&gt;, &lt;reply&gt;, &lt;dream_state&gt; 태그는 자동 보호됩니다.
                  </div>
                  {allRegexScripts
                    .filter(
                      (r) =>
                        !presetFilter ||
                        `${r.name} ${r.pattern}`
                          .toLowerCase()
                          .includes(presetFilter.toLowerCase())
                    )
                    .map((script) => {
                      const isCharScript = Boolean(
                        activeChar?.regexScripts.some((cr) => cr.id === script.id)
                      );
                      return (
                        <div
                          key={script.id}
                          className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/50 dark:bg-[#161920]"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {script.name}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              [{script.phase}] /{script.pattern}/{script.flags}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={script.enabled}
                            onClick={() => toggleRegexScript(script.id, isCharScript)}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                              script.enabled ? 'bg-[#3B9EFF]' : 'bg-slate-300 dark:bg-[#2C313E]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                script.enabled ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                </>
              )}

              {presetTab === 'compiled' && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    현재 캐릭터 카드 + 활성화된 RisuP 토글 + 로컬 RAG 로어북이 결합되어 LLM에 전달되는 최종 시스템 프롬프트입니다.
                  </p>
                  <pre className="p-4 rounded-xl bg-slate-100 dark:bg-[#0B0C0F] border border-slate-200 dark:border-[#222630] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed max-h-[380px] overflow-y-auto">
                    {compiledSystemPrompt}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Character Card & RisuAI-style Collapsible Settings + Full Lorebook Editor Modal */}
      {charConfigOpen && activeChar && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#F6F7F9] dark:bg-[#0E1015] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeChar.name} · 캐릭터 설정
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  로어북 {activeChar.lorebook.length}개 · 정규식 {activeChar.regexScripts.length}개 · 에셋 {activeChar.assets.length}개
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const allOpen = Object.values(charConfigBlocks).every(Boolean);
                    const next = !allOpen;
                    setCharConfigBlocks({
                      session: next,
                      profile: next,
                      prompts: next,
                      lorebook: next,
                    });
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap"
                >
                  {Object.values(charConfigBlocks).every(Boolean) ? (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5" />
                      모두 접기
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5" />
                      모두 펼치기
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setCharConfigOpen(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029]"
                  aria-label="닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
              {/* Block 1: Session & Risu UI */}
              <CollapsibleBlock
                title="세션 · 리수 UI · 응답 언어"
                subtitle={`${activeChar.responseLang} · 리수 UI ${settings.renderRisuCustomUi ? 'ON' : 'OFF'}`}
                open={charConfigBlocks.session}
                onOpenChange={(v) =>
                  setCharConfigBlocks((p) => ({ ...p, session: v }))
                }
              >
                <div className="space-y-4 pt-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        리수 커스텀 UI · 에셋 렌더링
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        에셋 {activeChar.assets.length}개 ·{' '}
                        {activeChar.backgroundHTML ? '전용 CSS 포함' : '기본 스타일'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.renderRisuCustomUi}
                      onClick={() =>
                        onUpdateSettings({
                          renderRisuCustomUi: !settings.renderRisuCustomUi,
                        })
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        settings.renderRisuCustomUi
                          ? 'bg-[#3B9EFF]'
                          : 'bg-slate-300 dark:bg-[#2C313E]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          settings.renderRisuCustomUi ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                      응답 언어
                    </p>
                    <div className="grid grid-cols-4 gap-2">
                      {(['한국어', 'English', '日本語', '简体中文'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() =>
                            onUpdateCharacter({ ...activeChar, responseLang: lang })
                          }
                          className={`h-10 rounded-lg text-xs font-medium border transition-colors ${
                            activeChar.responseLang === lang
                              ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                              : 'border-slate-200 dark:border-[#262B36] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </CollapsibleBlock>

              {/* Block 2: Character Description / Personality / Scenario */}
              <CollapsibleBlock
                title="캐릭터 설명 · 성격 · 시나리오"
                subtitle={activeChar.name}
                open={charConfigBlocks.profile}
                onOpenChange={(v) =>
                  setCharConfigBlocks((p) => ({ ...p, profile: v }))
                }
              >
                <div className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      캐릭터 설명 (Description)
                    </label>
                    <textarea
                      value={activeChar.description}
                      onChange={(e) =>
                        onUpdateCharacter({ ...activeChar, description: e.target.value })
                      }
                      rows={5}
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      성격 (Personality)
                    </label>
                    <textarea
                      value={activeChar.personality}
                      onChange={(e) =>
                        onUpdateCharacter({ ...activeChar, personality: e.target.value })
                      }
                      rows={2}
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      시나리오 (Scenario)
                    </label>
                    <textarea
                      value={activeChar.scenario}
                      onChange={(e) =>
                        onUpdateCharacter({ ...activeChar, scenario: e.target.value })
                      }
                      rows={3}
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </CollapsibleBlock>

              {/* Block 3: System Prompt & Post-History */}
              <CollapsibleBlock
                title="시스템 프롬프트 · 후처리 지시문"
                subtitle={
                  activeChar.systemPrompt
                    ? `${activeChar.systemPrompt.length}자`
                    : '비어 있음'
                }
                open={charConfigBlocks.prompts}
                onOpenChange={(v) =>
                  setCharConfigBlocks((p) => ({ ...p, prompts: v }))
                }
              >
                <div className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      시스템 프롬프트 (System Prompt)
                    </label>
                    <textarea
                      value={activeChar.systemPrompt}
                      onChange={(e) =>
                        onUpdateCharacter({ ...activeChar, systemPrompt: e.target.value })
                      }
                      rows={4}
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      대화 후 지시문 (Post-History Instructions)
                    </label>
                    <textarea
                      value={activeChar.postHistoryInstructions}
                      onChange={(e) =>
                        onUpdateCharacter({
                          ...activeChar,
                          postHistoryInstructions: e.target.value,
                        })
                      }
                      rows={3}
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </CollapsibleBlock>

              {/* Block 4: Full RisuAI-style Lorebook Viewer & Editor */}
              <CollapsibleBlock
                title={`로어북 관리 (${activeChar.lorebook.filter((l) => l.enabled).length}/${activeChar.lorebook.length})`}
                subtitle="항목을 눌러 본문·키워드를 펼쳐보고 바로 수정할 수 있습니다"
                open={charConfigBlocks.lorebook}
                onOpenChange={(v) =>
                  setCharConfigBlocks((p) => ({ ...p, lorebook: v }))
                }
                headerRight={
                  <button
                    type="button"
                    onClick={handleAddLorebookEntry}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    추가
                  </button>
                }
              >
                <div className="space-y-2.5 pt-2">
                  {activeChar.lorebook.length > 0 && (
                    <input
                      type="text"
                      value={loreSearch}
                      onChange={(e) => setLoreSearch(e.target.value)}
                      placeholder="로어북 이름, 키워드, 본문으로 검색..."
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                    />
                  )}

                  {activeChar.lorebook.length === 0 ? (
                    <div className="p-5 text-center rounded-xl border border-dashed border-slate-200 dark:border-[#262B36] text-xs text-slate-500 dark:text-slate-400">
                      등록된 로어북 항목이 없습니다. 우측 상단 [+ 추가] 또는 .charx 카드 불러오기로 추가하세요.
                    </div>
                  ) : (
                    activeChar.lorebook
                      .filter((entry) => {
                        const q = loreSearch.trim().toLowerCase();
                        if (!q) return true;
                        return `${entry.name} ${entry.keys.join(' ')} ${entry.content}`
                          .toLowerCase()
                          .includes(q);
                      })
                      .map((entry) => {
                        const expanded = Boolean(expandedLoreIds[entry.id]);
                        return (
                          <div
                            key={entry.id}
                            className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] overflow-hidden"
                          >
                            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedLoreIds((prev) => ({
                                    ...prev,
                                    [entry.id]: !prev[entry.id],
                                  }))
                                }
                                className="flex-1 min-w-0 flex items-center gap-2 text-left"
                              >
                                <ChevronDown
                                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                    expanded ? 'rotate-180' : ''
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {entry.name || '(제목 없음)'}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    {entry.alwaysActive || entry.constant || entry.keys.length === 0
                                      ? '상시 활성'
                                      : `키워드: ${entry.keys.join(', ')}`}{' '}
                                    · 순서 {entry.insertionOrder}
                                  </p>
                                </div>
                              </button>

                              <button
                                type="button"
                                role="switch"
                                aria-checked={entry.enabled}
                                aria-label={`${entry.name} 활성화 전환`}
                                onClick={() =>
                                  handleUpdateLorebookEntry(entry.id, {
                                    enabled: !entry.enabled,
                                  })
                                }
                                className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition-colors ${
                                  entry.enabled
                                    ? 'bg-[#3B9EFF]'
                                    : 'bg-slate-300 dark:bg-[#2C313E]'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                    entry.enabled ? 'translate-x-5' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </div>

                            {expanded && (
                              <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 dark:border-[#232732] space-y-2.5 bg-white dark:bg-[#111318]">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  <div className="sm:col-span-2">
                                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                      항목 이름
                                    </label>
                                    <input
                                      type="text"
                                      value={entry.name}
                                      onChange={(e) =>
                                        handleUpdateLorebookEntry(entry.id, {
                                          name: e.target.value,
                                        })
                                      }
                                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                      삽입 순서
                                    </label>
                                    <input
                                      type="number"
                                      value={entry.insertionOrder}
                                      onChange={(e) =>
                                        handleUpdateLorebookEntry(entry.id, {
                                          insertionOrder: Number(e.target.value) || 0,
                                        })
                                      }
                                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                                    />
                                  </div>
                                </div>

                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                      트리거 키워드 (쉼표로 구분)
                                    </label>
                                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(entry.alwaysActive || entry.constant)}
                                        onChange={(e) =>
                                          handleUpdateLorebookEntry(entry.id, {
                                            constant: e.target.checked,
                                            alwaysActive: e.target.checked,
                                          })
                                        }
                                        className="accent-[#3B9EFF]"
                                      />
                                      상시 활성
                                    </label>
                                  </div>
                                  <input
                                    type="text"
                                    value={entry.keys.join(', ')}
                                    onChange={(e) =>
                                      handleUpdateLorebookEntry(entry.id, {
                                        keys: e.target.value
                                          .split(',')
                                          .map((k) => k.trim())
                                          .filter(Boolean),
                                      })
                                    }
                                    placeholder="예: 호그와트, 맥고나걸, 대연회장"
                                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                                  />
                                </div>

                                <div>
                                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                    로어북 본문 내용
                                  </label>
                                  <textarea
                                    rows={6}
                                    value={entry.content}
                                    onChange={(e) =>
                                      handleUpdateLorebookEntry(entry.id, {
                                        content: e.target.value,
                                      })
                                    }
                                    placeholder="키워드가 대화에 등장할 때 프롬프트에 주입할 세계관·설정 내용을 입력하세요..."
                                    className="w-full rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                                  />
                                </div>

                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteLorebookEntry(entry.id)}
                                    className="min-h-[32px] px-2.5 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10 flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    이 로어북 삭제
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
              </CollapsibleBlock>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Persona Picker & Editor Modal (Name + Memo shown in list; Memo NEVER sent to LLM) */}
      {personaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#222630]">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  내 페르소나 선택 · 관리
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  같은 이름의 페르소나도 메모로 구분할 수 있습니다. 메모는 LLM에 전달되지 않습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPersonaModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {editingPersonaId ? (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {editingPersonaId === '__new__' ? '새 페르소나 추가' : '페르소나 수정'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingPersonaId(null)}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      목록으로
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      이름 (LLM에 {'{{user}}'}로 전달)
                    </label>
                    <input
                      type="text"
                      value={personaFormName}
                      onChange={(e) => setPersonaFormName(e.target.value)}
                      placeholder="예: 민준"
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      메모 (목록 구분용 · LLM에 전달되지 않음)
                    </label>
                    <input
                      type="text"
                      value={personaFormMemo}
                      onChange={(e) => setPersonaFormMemo(e.target.value)}
                      placeholder="예: 호그와트 슬리데린 편입생 버전"
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      내용 (LLM에 전달되는 페르소나 설정)
                    </label>
                    <textarea
                      rows={5}
                      value={personaFormDesc}
                      onChange={(e) => setPersonaFormDesc(e.target.value)}
                      placeholder="외모, 성격, 배경, 말투 등 캐릭터가 알아야 할 나의 정보를 입력하세요..."
                      className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingPersonaId(null)}
                      className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-[#262B36] text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={!personaFormName.trim()}
                      onClick={handleSavePersonaForm}
                      className="flex-1 h-10 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold disabled:opacity-40"
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      저장된 페르소나 ({personas.length}개)
                    </span>
                    <button
                      type="button"
                      onClick={openNewPersonaForm}
                      className="h-9 px-3 rounded-lg bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      새 페르소나 추가
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {personas.map((p) => {
                      const selected = p.id === activePersona?.id;
                      return (
                        <div
                          key={p.id}
                          onClick={() => {
                            onSelectPersona(p.id);
                            onUpdateSettings({ userPersonaName: p.name });
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              onSelectPersona(p.id);
                              onUpdateSettings({ userPersonaName: p.name });
                            }
                          }}
                          className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                            selected
                              ? 'bg-[#3B9EFF]/10 border-[#3B9EFF]'
                              : 'bg-slate-50/70 dark:bg-[#161920] border-slate-200 dark:border-[#232732] hover:border-[#3B9EFF]/50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  {p.name}
                                </p>
                                {p.memo && (
                                  <span className="text-xs text-[#3B9EFF] bg-[#3B9EFF]/10 px-2 py-0.5 rounded-md">
                                    {p.memo}
                                  </span>
                                )}
                                {selected && (
                                  <span className="text-[10px] font-semibold text-emerald-500 flex items-center gap-0.5">
                                    <Check className="w-3 h-3" /> 사용 중
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2">
                                {p.description || '(LLM 전달 내용 없음 — 이름만 전달됨)'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditPersonaForm(p);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#3B9EFF] hover:bg-slate-200/60 dark:hover:bg-[#222733]"
                                aria-label="페르소나 수정"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {personas.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeletePersona(p.id);
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                                  aria-label="페르소나 삭제"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Embedded CharX / PNG / risum Asset Preview Gallery Modal + Lightbox */}
      {assetsModalOpen && activeChar && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-3xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#222630]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeChar.name} · 에셋 미리보기 ({activeChar.assets.length}개)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  이미지를 누르면 원본 비율로 크게 미리볼 수 있습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewAsset(null);
                  setAssetsModalOpen(false);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C2029]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activeChar.assets.length > 6 && (
              <div className="px-4 pt-3">
                <input
                  type="text"
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                  placeholder="에셋 이름 또는 별칭 검색..."
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {activeChar.assets
                .filter((a) => {
                  const q = assetSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${a.alias || ''} ${a.name}`.toLowerCase().includes(q);
                })
                .map((asset, i) => {
                  const img = isImageAsset(asset);
                  const audio = !img && isAudioAsset(asset);
                  return (
                    <div
                      key={`${asset.name}-${asset.alias || i}`}
                      className="rounded-xl overflow-hidden border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] flex flex-col"
                    >
                      {img ? (
                        <button
                          type="button"
                          onClick={() => setPreviewAsset(asset)}
                          className="w-full h-36 bg-slate-200 dark:bg-[#1D212B] overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
                        >
                          <img
                            src={asset.dataUrl}
                            alt={asset.alias || asset.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain hover:scale-105 transition-transform"
                          />
                        </button>
                      ) : audio ? (
                        <div className="h-36 flex items-center justify-center p-2">
                          <audio src={asset.dataUrl} controls className="w-full" />
                        </div>
                      ) : (
                        <video
                          src={asset.dataUrl}
                          controls
                          muted
                          className="w-full h-36 object-contain bg-black"
                        />
                      )}
                      <div className="p-2">
                        <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {asset.alias || asset.name}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400 truncate">
                          {asset.name}
                        </p>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Full-Size Asset Lightbox */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-xs p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="max-w-3xl w-full max-h-[90dvh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between gap-2 text-white">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">
                  {previewAsset.alias || previewAsset.name}
                </p>
                <p className="text-xs font-mono text-slate-300 truncate">
                  {`{{img::${previewAsset.alias || previewAsset.name}}}`} · {previewAsset.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
                aria-label="미리보기 닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={previewAsset.dataUrl}
              alt={previewAsset.alias || previewAsset.name}
              referrerPolicy="no-referrer"
              className="max-h-[76dvh] max-w-full rounded-xl object-contain bg-black/40"
            />
          </div>
        </div>
      )}
    </div>
  );
};
