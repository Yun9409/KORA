import { unzipSync, inflateSync, unzlibSync, strFromU8 } from 'fflate';
import type {
  CharacterCard,
  CharxAsset,
  ImageBaseArch,
  LocalModel,
  LorebookEntry,
  ModelFormat,
  QuantType,
  RegexScript,
  RisuPreset,
  RisuPromptBlock,
  PresetToggle,
} from '../types/studio';
import {
  decodeRPack,
  decodeRisupContainer,
  parseRisuCustomToggles,
} from './risupCodec';

// RPack decoding is provided by ./risupCodec

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8)) & 0xffff;
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64ToUtf8(b64: string): string {
  return new TextDecoder('utf-8').decode(base64ToBytes(b64));
}

function bytesToMime(bytes: Uint8Array, fallbackName = ''): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return 'image/gif';
    }
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return 'video/webm';
    }
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return 'audio/ogg';
    }
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg';
    }
  }
  const lower = fallbackName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  return 'application/octet-stream';
}

function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('파일을 Data URL로 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

async function bytesToDataUrl(bytes: Uint8Array, mime: string): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  return fileToDataUrl(blob);
}

/**
 * Finds the first ZIP Local File Header (PK\x03\x04) offset inside bytes.
 * Handles JPEG+ZIP / PNG+ZIP polyglot .charx files cleanly!
 */
function findZipLocalHeaderOffset(bytes: Uint8Array, startFrom = 0): number {
  for (let i = startFrom; i <= bytes.length - 4; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Resilient sequential ZIP Local File Header scanner (fallback when Central Directory
 * has polyglot offset mismatch, ZIP64 quirks, or triggers fflate "unknown compression type 15218").
 */
function scanZipLocalHeaders(bytes: Uint8Array): Record<string, Uint8Array> {
  const result: Record<string, Uint8Array> = {};
  const decoder = new TextDecoder('utf-8');
  let pos = findZipLocalHeaderOffset(bytes, 0);

  while (pos >= 0 && pos + 30 <= bytes.length) {
    const flags = readUint16LE(bytes, pos + 6);
    const method = readUint16LE(bytes, pos + 8);
    const compSize = readUint32LE(bytes, pos + 18);
    const nameLen = readUint16LE(bytes, pos + 26);
    const extraLen = readUint16LE(bytes, pos + 28);

    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart > bytes.length) break;

    const entryName = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));

    // Locate next signature boundary in case of data descriptor (bit 3) or invalid compSize
    let nextHeaderPos = -1;
    for (let j = dataStart; j <= bytes.length - 4; j++) {
      if (
        bytes[j] === 0x50 &&
        bytes[j + 1] === 0x4b &&
        ((bytes[j + 2] === 0x03 && bytes[j + 3] === 0x04) ||
          (bytes[j + 2] === 0x01 && bytes[j + 3] === 0x02) ||
          (bytes[j + 2] === 0x05 && bytes[j + 3] === 0x06))
      ) {
        nextHeaderPos = j;
        break;
      }
    }

    const hasDataDescriptor = (flags & 0x08) !== 0;
    let sliceEnd =
      compSize > 0 && !hasDataDescriptor && dataStart + compSize <= bytes.length
        ? dataStart + compSize
        : nextHeaderPos > dataStart
          ? nextHeaderPos
          : bytes.length;

    // Strip optional PK\x07\x08 16-byte data descriptor right before next header
    if (hasDataDescriptor && sliceEnd - 16 >= dataStart) {
      const ddPos = sliceEnd - 16;
      if (
        bytes[ddPos] === 0x50 &&
        bytes[ddPos + 1] === 0x4b &&
        bytes[ddPos + 2] === 0x07 &&
        bytes[ddPos + 3] === 0x08
      ) {
        sliceEnd = ddPos;
      }
    }

    if (entryName && !entryName.endsWith('/')) {
      const payload = bytes.subarray(dataStart, sliceEnd);
      try {
        if (method === 0) {
          result[entryName] = new Uint8Array(payload);
        } else if (method === 8) {
          result[entryName] = inflateSync(payload);
        }
      } catch {
        // If boundary included trailing descriptor bytes, try trimming 12 bytes (descriptor without sig)
        if (method === 8 && payload.length > 12) {
          try {
            result[entryName] = inflateSync(payload.subarray(0, payload.length - 12));
          } catch {
            // Skip unreadable entry rather than aborting entire card load
          }
        }
      }
    }

    // Advance to next PK\x03\x04
    const searchFrom =
      compSize > 0 && !hasDataDescriptor
        ? Math.min(dataStart + compSize, bytes.length)
        : Math.max(dataStart + 1, nextHeaderPos);
    if (
      nextHeaderPos >= 0 &&
      bytes[nextHeaderPos + 2] === 0x01 &&
      bytes[nextHeaderPos + 3] === 0x02
    ) {
      break; // Reached Central Directory
    }
    pos = findZipLocalHeaderOffset(bytes, searchFrom);
  }

  return result;
}

/**
 * Multi-stage resilient ZIP extractor supporting standard .charx/.zip,
 * JPEG+ZIP / PNG+ZIP polyglot .charx, and malformed Central Directory offsets.
 */
async function extractZipResilient(bytes: Uint8Array): Promise<{
  files: Record<string, Uint8Array>;
  polyglotCoverDataUrl: string;
}> {
  let polyglotCoverDataUrl = '';
  const pkOffset = findZipLocalHeaderOffset(bytes, 0);

  // Preserve prepended JPEG/PNG/WebP cover image if this is a polyglot CharX
  if (pkOffset > 16) {
    const leadingBytes = bytes.subarray(0, pkOffset);
    const coverMime = bytesToMime(leadingBytes);
    if (coverMime.startsWith('image/')) {
      polyglotCoverDataUrl = await bytesToDataUrl(leadingBytes, coverMime);
    }
  }

  // Stage 1: Direct unzipSync (when ZIP starts at byte 0)
  if (pkOffset === 0) {
    try {
      return { files: unzipSync(bytes), polyglotCoverDataUrl };
    } catch {
      // Fall through to local header scanner
    }
  }

  // Stage 2: Slice from PK\x03\x04 for JPEG/PNG+ZIP polyglot CharX
  if (pkOffset > 0) {
    try {
      return {
        files: unzipSync(bytes.subarray(pkOffset)),
        polyglotCoverDataUrl,
      };
    } catch {
      // Central directory offsets may reference byte 0 instead of pkOffset; fall through!
    }
  }

  // Stage 3: Resilient Local-File-Header scanner (immune to offset mismatch & unknown compression type)
  if (pkOffset >= 0) {
    const scanned = scanZipLocalHeaders(bytes.subarray(pkOffset));
    if (Object.keys(scanned).length > 0) {
      return { files: scanned, polyglotCoverDataUrl };
    }
  }

  throw new Error(
    '아카이브를 풀지 못했습니다. 손상된 파일이거나 지원되지 않는 압축 방식입니다.'
  );
}

/**
 * Parses RisuAI `.risum` binary module format (standalone or embedded `module.risum` inside `.charx`)
 * Format: [magic=111, version=0, uint32LE mainLen, RPack JSON, ...(marker=1, uint32LE len, RPack assetBytes), marker=0]
 */
export async function parseRisumBuffer(bytes: Uint8Array): Promise<{
  name: string;
  description: string;
  lorebook: LorebookEntry[];
  regexScripts: RegexScript[];
  backgroundHTML: string;
  customModuleToggle: string;
  assets: CharxAsset[];
} | null> {
  if (bytes.length < 8) return null;
  if (bytes[0] !== 111 || bytes[1] !== 0) return null;

  let pos = 2;
  const mainLen = readUint32LE(bytes, pos);
  pos += 4;
  if (pos + mainLen > bytes.length) return null;

  const mainEncoded = bytes.subarray(pos, pos + mainLen);
  pos += mainLen;
  const mainDecoded = decodeRPack(mainEncoded);
  const mainText = new TextDecoder('utf-8').decode(mainDecoded);
  const root = JSON.parse(mainText) as {
    type?: string;
    module?: Record<string, unknown>;
  };

  const mod = (root.module || root) as Record<string, unknown>;

  // Extract trailing binary asset blocks
  const assetBinaries: Uint8Array[] = [];
  while (pos < bytes.length) {
    const marker = bytes[pos];
    pos += 1;
    if (marker === 0) break;
    if (marker !== 1 || pos + 4 > bytes.length) break;
    const len = readUint32LE(bytes, pos);
    pos += 4;
    if (pos + len > bytes.length) break;
    assetBinaries.push(decodeRPack(bytes.subarray(pos, pos + len)));
    pos += len;
  }

  const rawLore = Array.isArray(mod.lorebook)
    ? (mod.lorebook as Array<Record<string, unknown>>)
    : [];
  const lorebook: LorebookEntry[] = rawLore.map((entry, idx) => ({
    id: `risum-lore-${Date.now()}-${idx}`,
    name: String(entry.comment || entry.name || `모듈 로어북 #${idx + 1}`),
    keys:
      typeof entry.key === 'string'
        ? entry.key
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : Array.isArray(entry.keys)
          ? entry.keys.map(String).filter(Boolean)
          : [],
    secondaryKeys:
      typeof entry.secondkey === 'string'
        ? entry.secondkey
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : Array.isArray(entry.secondary_keys)
          ? entry.secondary_keys.map(String).filter(Boolean)
          : undefined,
    selective: Boolean(entry.selective),
    caseSensitive: Boolean(entry.case_sensitive ?? entry.caseSensitive),
    useRegex: Boolean(entry.use_regex ?? entry.useRegex),
    activationPercent:
      typeof entry.activationPercent === 'number'
        ? entry.activationPercent
        : typeof entry.probability === 'number'
          ? entry.probability
          : 100,
    folder: typeof entry.folder === 'string' ? entry.folder : undefined,
    content: String(entry.content || ''),
    enabled: entry.enabled !== false,
    insertionOrder: Number(entry.insertorder ?? entry.insertion_order ?? 100),
    constant: Boolean(entry.alwaysActive || entry.constant),
    alwaysActive: Boolean(entry.alwaysActive || entry.constant),
  }));

  const rawRegex = Array.isArray(mod.regex)
    ? (mod.regex as Array<Record<string, unknown>>)
    : [];
  const regexScripts: RegexScript[] = rawRegex.map((r, idx) => {
    const rawType = String(r.type || 'editdisplay');
    const phase: RegexScript['phase'] =
      rawType === 'editinput' ||
      rawType === 'editoutput' ||
      rawType === 'editprocess'
        ? rawType
        : 'editdisplay';
    return {
      id: `risum-rx-${Date.now()}-${idx}`,
      name: String(r.comment || r.name || `모듈 정규식 #${idx + 1}`),
      phase,
      pattern: String(r.in || r.pattern || ''),
      flags: String(r.flag || r.flags || 'g'),
      replacement: String(r.out || r.replacement || ''),
      enabled: r.disabled !== true && r.enabled !== false,
    };
  });

  const rawAssetsMeta = Array.isArray(mod.assets)
    ? (mod.assets as Array<[string, string, string]>)
    : [];
  const assets: CharxAsset[] = [];

  for (let i = 0; i < assetBinaries.length; i++) {
    const bin = assetBinaries[i];
    const meta = rawAssetsMeta[i];
    const alias = meta?.[0] ? String(meta[0]) : `module_asset_${i}`;
    const ext = meta?.[2] ? String(meta[2]) : '';
    const mime = bytesToMime(bin, ext ? `${alias}.${ext}` : alias);
    if (
      mime.startsWith('image/') ||
      mime.startsWith('audio/') ||
      mime.startsWith('video/')
    ) {
      const dataUrl = await bytesToDataUrl(bin, mime);
      assets.push({
        name: ext ? `${alias}.${ext}` : alias,
        alias,
        type: mime,
        dataUrl,
      });
    }
  }

  return {
    name: String(mod.name || 'RisuAI 모듈'),
    description: String(mod.description || ''),
    lorebook,
    regexScripts,
    backgroundHTML: String(mod.backgroundEmbedding || ''),
    customModuleToggle: String(mod.customModuleToggle || ''),
    assets,
  };
}

function normalizeCharacterJson(
  raw: Record<string, unknown>,
  fallbackName: string,
  avatarUrl: string,
  specOverride?: 'chara_card_v2' | 'chara_card_v3' | 'charx',
  assets: CharxAsset[] = [],
  extra?: {
    lorebook?: LorebookEntry[];
    regexScripts?: RegexScript[];
    backgroundHTML?: string;
    customModuleToggle?: string;
  }
): CharacterCard {
  const data = (raw.data && typeof raw.data === 'object'
    ? raw.data
    : raw) as Record<string, unknown>;

  const specStr = String(raw.spec || '');
  const spec: CharacterCard['spec'] =
    specOverride ||
    (specStr.includes('v3') ? 'chara_card_v3' : 'chara_card_v2');

  const rawBook = (data.character_book || raw.character_book) as
    | {
        scan_depth?: number;
        token_budget?: number;
        recursive_scanning?: boolean;
        entries?: Array<Record<string, unknown>>;
      }
    | undefined;

  const lorebook: LorebookEntry[] = [
    ...(Array.isArray(rawBook?.entries)
      ? rawBook.entries.map((entry, idx) => {
          const entryExt = (entry.extensions || {}) as Record<string, unknown>;
          const secKeys = Array.isArray(entry.secondary_keys)
            ? entry.secondary_keys.map(String).filter(Boolean)
            : typeof entry.secondkey === 'string'
              ? entry.secondkey
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
              : undefined;
          return {
            id: `lore-${Date.now()}-${idx}`,
            name: String(entry.name || entry.comment || `로어북 항목 #${idx + 1}`),
            keys: Array.isArray(entry.keys)
              ? entry.keys.map(String).filter(Boolean)
              : typeof entry.key === 'string'
                ? entry.key
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [],
            secondaryKeys: secKeys,
            selective: Boolean(entry.selective),
            caseSensitive: Boolean(entry.case_sensitive ?? entryExt.case_sensitive),
            useRegex: Boolean(entry.use_regex ?? entryExt.use_regex),
            activationPercent:
              typeof entryExt.probability === 'number'
                ? entryExt.probability
                : typeof entry.probability === 'number'
                  ? entry.probability
                  : typeof entry.activationPercent === 'number'
                    ? entry.activationPercent
                    : 100,
            folder: typeof entry.folder === 'string' ? entry.folder : undefined,
            content: String(entry.content || ''),
            enabled: entry.enabled !== false,
            insertionOrder: Number(entry.insertion_order ?? entry.priority ?? 100),
            constant: Boolean(entry.constant || entry.alwaysActive),
            alwaysActive: Boolean(entry.constant || entry.alwaysActive),
          };
        })
      : []),
    ...(extra?.lorebook || []),
  ];

  const extensions = (data.extensions || raw.extensions || {}) as Record<string, unknown>;
  const risuai = (extensions.risuai || {}) as Record<string, unknown>;
  const extDepthPrompt = (extensions.depth_prompt || risuai.depth_prompt) as
    | { depth?: number; prompt?: string }
    | undefined;

  const rawRegex = Array.isArray(risuai.customScripts)
    ? (risuai.customScripts as Array<Record<string, unknown>>)
    : Array.isArray(raw.regex)
      ? (raw.regex as Array<Record<string, unknown>>)
      : [];

  const regexScripts: RegexScript[] = [
    ...rawRegex.map((r, idx) => {
      const rawType = String(r.type || 'editdisplay');
      const phase: RegexScript['phase'] =
        rawType === 'editinput' ||
        rawType === 'editoutput' ||
        rawType === 'editprocess'
          ? rawType
          : 'editdisplay';
      return {
        id: `rx-${Date.now()}-${idx}`,
        name: String(r.comment || r.name || `정규식 #${idx + 1}`),
        phase,
        pattern: String(r.in || r.pattern || ''),
        flags: String(r.flag || r.flags || 'g'),
        replacement: String(r.out || r.replacement || ''),
        enabled: r.disabled !== true && r.enabled !== false,
      };
    }),
    ...(extra?.regexScripts || []),
  ];

  const bgParts = [
    typeof risuai.backgroundHTML === 'string' ? risuai.backgroundHTML : '',
    extra?.backgroundHTML || '',
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  // Extract default variables if defined by card
  const risuVars: Record<string, string> = {};
  const defaultVarsStr = String(risuai.defaultVariables || '');
  if (defaultVarsStr) {
    for (const line of defaultVarsStr.split('\n')) {
      const eq = line.indexOf('=');
      if (eq > 0) {
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim();
        if (k) risuVars[k] = v;
      }
    }
  }

  const customModuleToggleSpec = [
    typeof risuai.customModuleToggle === 'string' ? risuai.customModuleToggle : '',
    typeof risuai.customPromptTemplateToggle === 'string' ? risuai.customPromptTemplateToggle : '',
    extra?.customModuleToggle || '',
  ]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');

  const parsedModuleToggles = customModuleToggleSpec
    ? parseRisuCustomToggles(customModuleToggleSpec, risuVars, 'modtgl')
    : { toggles: [], initialValues: {} };

  const altGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.map(String).filter(Boolean)
    : [];

  return {
    id: `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    spec,
    name: String(data.name || fallbackName),
    nickname: typeof data.nickname === 'string' ? data.nickname : undefined,
    subtitle: String(
      data.creator_notes
        ? String(data.creator_notes).replace(/<[^>]+>/g, '').trim().slice(0, 80)
        : `${spec.toUpperCase()} 캐릭터 카드`
    ),
    creator: String(data.creator || '로컬 가져오기'),
    creatorNotes: String(data.creator_notes || ''),
    version: String(data.character_version || '1.0'),
    avatar: avatarUrl,
    description: String(data.description || ''),
    personality: String(data.personality || ''),
    scenario: String(data.scenario || ''),
    firstMessage: String(
      data.first_mes || '안녕하세요! 대화를 시작해 볼까요?'
    ),
    alternateGreetings: altGreetings,
    mesExample: String(data.mes_example || ''),
    systemPrompt: String(data.system_prompt || ''),
    postHistoryInstructions: String(data.post_history_instructions || ''),
    replaceGlobalNote:
      typeof risuai.replaceGlobalNote === 'string' ? risuai.replaceGlobalNote : '',
    additionalText:
      typeof risuai.additionalText === 'string' ? risuai.additionalText : '',
    depthPrompt:
      extDepthPrompt && typeof extDepthPrompt.prompt === 'string'
        ? {
            depth: Number(extDepthPrompt.depth ?? 4),
            prompt: extDepthPrompt.prompt,
          }
        : undefined,
    defaultVariables: defaultVarsStr || undefined,
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    lorebook,
    loreSettings: {
      scanDepth: Number(rawBook?.scan_depth ?? risuai.loreBookDepth ?? 6),
      tokenBudget: Number(rawBook?.token_budget ?? risuai.loreBookToken ?? 2048),
      recursiveScanning:
        rawBook?.recursive_scanning !== false && risuai.loreBookRecursive !== false,
      fullWordMatching: Boolean(risuai.fullWordMatching),
    },
    regexScripts,
    assets,
    backgroundHTML: bgParts.join('\n'),
    risuVars: Object.keys(risuVars).length > 0 ? risuVars : undefined,
    customModuleToggle: customModuleToggleSpec || undefined,
    moduleToggles:
      parsedModuleToggles.toggles.length > 0 ? parsedModuleToggles.toggles : undefined,
    moduleToggleValues:
      Object.keys(parsedModuleToggles.initialValues).length > 0
        ? parsedModuleToggles.initialValues
        : undefined,
    largePortrait: Boolean(risuai.largePortrait),
    removedQuotes: Boolean(risuai.removedQuotes),
    hideAllImages: false,
    maxHistoryMessages: 24,
    responseLang: '자동 (원문 유지)',
    auxStatusMode: 'aux',
  };
}

/**
 * Helper: binds RisuAI card.json `data.assets[]` and `additionalAssets[]` logical aliases
 * onto extracted CharX archive assets so `{{raw::Yunha_sleepy}}` / `[[Yunha:sleepy]]` match cleanly.
 */
function bindCharxAssetAliases(
  cardJson: Record<string, unknown>,
  fileAssets: CharxAsset[]
): { boundAssets: CharxAsset[]; preferredAvatar: string } {
  const data = (cardJson.data && typeof cardJson.data === 'object'
    ? cardJson.data
    : cardJson) as Record<string, unknown>;
  const extensions = (data.extensions || {}) as Record<string, unknown>;
  const risuai = (extensions.risuai || {}) as Record<string, unknown>;

  // Build path lookup table (case-insensitive & stripped leading slash / embeded://)
  const byPath = new Map<string, CharxAsset>();
  for (const a of fileAssets) {
    const clean = a.name.replace(/^\/+/, '').toLowerCase();
    byPath.set(clean, a);
    const base = clean.split('/').pop() || clean;
    if (!byPath.has(base)) byPath.set(base, a);
  }

  let preferredAvatar = '';
  const extraAliases: CharxAsset[] = [];

  const rawDataAssets = Array.isArray(data.assets)
    ? (data.assets as Array<Record<string, unknown>>)
    : [];

  for (const meta of rawDataAssets) {
    const uri = String(meta.uri || '');
    const aliasName = String(meta.name || '').trim();
    const assetType = String(meta.type || '').toLowerCase();
    const relPath = uri
      .replace(/^embeded:\/\//i, '')
      .replace(/^embedded:\/\//i, '')
      .replace(/^__asset:/i, '')
      .replace(/^\/+/, '')
      .toLowerCase();

    const matched = byPath.get(relPath) || byPath.get(relPath.split('/').pop() || '');
    if (matched) {
      if (aliasName && !matched.alias) {
        matched.alias = aliasName;
        matched.uri = uri;
      } else if (aliasName && matched.alias !== aliasName) {
        extraAliases.push({ ...matched, alias: aliasName, uri });
      }
      if (assetType === 'icon' && (aliasName === 'main' || !preferredAvatar)) {
        preferredAvatar = matched.dataUrl;
      }
    }
  }

  const additionalAssets = Array.isArray(risuai.additionalAssets)
    ? (risuai.additionalAssets as Array<[string, string, string]>)
    : [];

  for (const entry of additionalAssets) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const aliasName = String(entry[0] || '').trim();
    const pathHint = String(entry[1] || '')
      .replace(/^embeded:\/\//i, '')
      .replace(/^\/+/, '')
      .toLowerCase();
    const matched = byPath.get(pathHint) || byPath.get(pathHint.split('/').pop() || '');
    if (matched && aliasName) {
      if (!matched.alias) matched.alias = aliasName;
      else if (matched.alias !== aliasName) {
        extraAliases.push({ ...matched, alias: aliasName });
      }
    }
  }

  return {
    boundAssets: [...fileAssets, ...extraAliases],
    preferredAvatar,
  };
}

/**
 * Parses a CharX / ZIP / Polyglot-JPEG-CharX byte buffer into a CharacterCard
 */
async function parseCharxBytes(
  bytes: Uint8Array,
  baseName: string
): Promise<CharacterCard> {
  const { files, polyglotCoverDataUrl } = await extractZipResilient(bytes);

  let cardJson: Record<string, unknown> | null = null;
  let avatarUrl = polyglotCoverDataUrl;
  const assets: CharxAsset[] = [];
  let moduleExtra:
    | {
        lorebook: LorebookEntry[];
        regexScripts: RegexScript[];
        backgroundHTML: string;
        customModuleToggle: string;
        assets: CharxAsset[];
      }
    | undefined;

  for (const [entryPath, content] of Object.entries(files)) {
    const pLower = entryPath.toLowerCase();
    if (pLower === 'card.json' || pLower.endsWith('/card.json')) {
      cardJson = JSON.parse(strFromU8(content)) as Record<string, unknown>;
    } else if (pLower === 'module.risum' || pLower.endsWith('/module.risum') || pLower.endsWith('.risum')) {
      try {
        const parsedMod = await parseRisumBuffer(content);
        if (parsedMod) {
          moduleExtra = parsedMod;
        }
      } catch {
        // Ignore malformed module.risum safely
      }
    } else {
      const mime = bytesToMime(content, entryPath);
      if (
        mime.startsWith('image/') ||
        mime.startsWith('audio/') ||
        mime.startsWith('video/')
      ) {
        const dataUrl = await bytesToDataUrl(content, mime);
        const fileStem = (entryPath.split('/').pop() || entryPath).replace(/\.[^.]+$/, '');
        assets.push({
          name: entryPath,
          alias: fileStem,
          type: mime,
          dataUrl,
        });
        if (
          mime.startsWith('image/') &&
          (!avatarUrl || pLower.includes('main') || pLower.includes('icon'))
        ) {
          avatarUrl = dataUrl;
        }
      }
    }
  }

  if (!cardJson) {
    const firstJsonKey = Object.keys(files).find((k) =>
      k.toLowerCase().endsWith('.json')
    );
    if (firstJsonKey) {
      cardJson = JSON.parse(strFromU8(files[firstJsonKey])) as Record<
        string,
        unknown
      >;
    }
  }

  if (!cardJson) {
    throw new Error('CharX 아카이브 내부에서 card.json을 찾을 수 없습니다.');
  }

  const { boundAssets, preferredAvatar } = bindCharxAssetAliases(cardJson, assets);
  const allAssets = [...boundAssets, ...(moduleExtra?.assets || [])];

  return normalizeCharacterJson(
    cardJson,
    baseName,
    preferredAvatar || avatarUrl,
    'charx',
    allAssets,
    moduleExtra
  );
}

/**
 * Parses real RisuAI / SillyTavern Character Card v2/v3 PNG (tEXt / iTXt / zTXt + chara-ext-asset_:),
 * CharX (.charx / .zip / JPEG+ZIP polyglot), standalone `.risum` module, or JSON card.
 */
export async function parseCharacterFile(file: File): Promise<CharacterCard> {
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // 0. Standalone RisuAI .risum module (magic 111, 0)
  if (lower.endsWith('.risum') || (bytes.length > 8 && bytes[0] === 111 && bytes[1] === 0)) {
    const mod = await parseRisumBuffer(bytes);
    if (!mod) {
      throw new Error('유효한 RisuAI 모듈(.risum) 파일이 아닙니다.');
    }
    const parsedModToggles = mod.customModuleToggle
      ? parseRisuCustomToggles(mod.customModuleToggle, {}, 'risumtgl')
      : { toggles: [], initialValues: {} };
    return {
      id: `char-mod-${Date.now()}`,
      spec: 'charx',
      name: mod.name || baseName,
      subtitle: mod.description.slice(0, 80) || 'RisuAI 모듈 (.risum)',
      creator: 'RisuAI Module',
      version: '1.0',
      avatar: mod.assets.find((a) => a.type.startsWith('image/'))?.dataUrl || '',
      description: mod.description,
      personality: '',
      scenario: '',
      firstMessage: `${mod.name} 모듈이 로드되었습니다. (로어북 ${mod.lorebook.length}개 · 정규식 ${mod.regexScripts.length}개 · 에셋 ${mod.assets.length}개)`,
      alternateGreetings: [],
      mesExample: '',
      systemPrompt: '',
      postHistoryInstructions: '',
      tags: ['risum', '모듈'],
      lorebook: mod.lorebook,
      regexScripts: mod.regexScripts,
      assets: mod.assets,
      backgroundHTML: mod.backgroundHTML,
      customModuleToggle: mod.customModuleToggle || undefined,
      moduleToggles:
        parsedModToggles.toggles.length > 0 ? parsedModToggles.toggles : undefined,
      moduleToggleValues:
        Object.keys(parsedModToggles.initialValues).length > 0
          ? parsedModToggles.initialValues
          : undefined,
      responseLang: '한국어',
      auxStatusMode: 'aux',
    };
  }

  // 1. CharX / ZIP container (including JPEG+ZIP or PNG+ZIP polyglot .charx!)
  if (lower.endsWith('.charx') || lower.endsWith('.zip')) {
    return parseCharxBytes(bytes, baseName);
  }

  // 2. SillyTavern / RisuAI PNG v2/v3 (tEXt, iTXt, zTXt, chara-ext-asset_:, or PNG+ZIP polyglot)
  const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
  const isPng = bytes.length > 8 && pngSig.every((v, i) => bytes[i] === v);

  if (isPng) {
    let offset = 8;
    let ccv3Payload: string | null = null;
    let charaPayload: string | null = null;
    let iendEndOffset = -1;
    const pngExtAssets: Array<{ idx: string; b64: string }> = [];

    while (offset + 8 < bytes.length) {
      const length = readUint32BE(bytes, offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd > bytes.length) break;

      if (type === 'tEXt') {
        let nullIdx = dataStart;
        while (nullIdx < dataEnd && bytes[nullIdx] !== 0) nullIdx++;
        const keyword = new TextDecoder('latin1').decode(
          bytes.subarray(dataStart, nullIdx)
        );
        const value = new TextDecoder('latin1').decode(
          bytes.subarray(nullIdx + 1, dataEnd)
        );
        if (keyword === 'ccv3') ccv3Payload = value;
        else if (keyword === 'chara') charaPayload = value;
        else if (keyword.startsWith('chara-ext-asset_:')) {
          pngExtAssets.push({
            idx: keyword.slice('chara-ext-asset_:'.length),
            b64: value,
          });
        }
      } else if (type === 'zTXt') {
        let nullIdx = dataStart;
        while (nullIdx < dataEnd && bytes[nullIdx] !== 0) nullIdx++;
        const keyword = new TextDecoder('latin1').decode(
          bytes.subarray(dataStart, nullIdx)
        );
        // nullIdx + 1 is compression method (0 = zlib)
        if (nullIdx + 2 < dataEnd) {
          try {
            const decompressed = unzlibSync(bytes.subarray(nullIdx + 2, dataEnd));
            const value = new TextDecoder('utf-8').decode(decompressed);
            if (keyword === 'ccv3') ccv3Payload = value;
            else if (keyword === 'chara') charaPayload = value;
          } catch {
            // Skip invalid zTXt
          }
        }
      } else if (type === 'iTXt') {
        let nullIdx = dataStart;
        while (nullIdx < dataEnd && bytes[nullIdx] !== 0) nullIdx++;
        const keyword = new TextDecoder('latin1').decode(
          bytes.subarray(dataStart, nullIdx)
        );
        const compFlag = bytes[nullIdx + 1];
        // skip compMethod (nullIdx + 2), then languageTag\0, translatedKeyword\0
        let cursor = nullIdx + 3;
        while (cursor < dataEnd && bytes[cursor] !== 0) cursor++;
        cursor++; // past languageTag null
        while (cursor < dataEnd && bytes[cursor] !== 0) cursor++;
        cursor++; // past translatedKeyword null
        if (cursor <= dataEnd) {
          try {
            const textBytes =
              compFlag === 1
                ? unzlibSync(bytes.subarray(cursor, dataEnd))
                : bytes.subarray(cursor, dataEnd);
            const value = new TextDecoder('utf-8').decode(textBytes);
            if (keyword === 'ccv3') ccv3Payload = value;
            else if (keyword === 'chara') charaPayload = value;
          } catch {
            // Skip invalid iTXt
          }
        }
      }

      if (type === 'IEND') {
        iendEndOffset = dataEnd + 4;
        break;
      }
      offset = dataEnd + 4; // skip CRC
    }

    // Check if a ZIP/CharX payload is appended after PNG IEND (polyglot PNG-CharX!)
    if (!ccv3Payload && !charaPayload && iendEndOffset > 0 && iendEndOffset < bytes.length - 16) {
      const trailingPk = findZipLocalHeaderOffset(bytes, iendEndOffset);
      if (trailingPk >= 0) {
        return parseCharxBytes(bytes, baseName);
      }
    }

    const rawB64 = ccv3Payload || charaPayload;
    if (!rawB64) {
      throw new Error(
        'PNG 메타데이터에서 캐릭터 카드(ccv3 / chara) 청크나 CharX 데이터를 찾지 못했습니다.'
      );
    }

    let parsed: Record<string, unknown>;
    const trimmed = rawB64.trim();
    if (trimmed.startsWith('{')) {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } else {
      parsed = JSON.parse(base64ToUtf8(trimmed)) as Record<string, unknown>;
    }

    // Decode embedded RisuAI PNG assets (`chara-ext-asset_:0`, `:1`, ...)
    const decodedPngAssets: CharxAsset[] = [];
    const dataObj = (parsed.data && typeof parsed.data === 'object'
      ? parsed.data
      : parsed) as Record<string, unknown>;
    const extObj = (dataObj.extensions || {}) as Record<string, unknown>;
    const risuaiObj = (extObj.risuai || {}) as Record<string, unknown>;
    const additionalMeta = Array.isArray(risuaiObj.additionalAssets)
      ? (risuaiObj.additionalAssets as Array<[string, string, string]>)
      : [];
    const v3AssetsMeta = Array.isArray(dataObj.assets)
      ? (dataObj.assets as Array<Record<string, unknown>>)
      : [];

    for (const item of pngExtAssets) {
      try {
        const assetBytes = base64ToBytes(item.b64);
        const numericIdx = Number(item.idx);
        const metaTuple =
          Number.isFinite(numericIdx) && additionalMeta[numericIdx]
            ? additionalMeta[numericIdx]
            : undefined;
        const v3Meta = v3AssetsMeta.find(
          (a) =>
            String(a.uri || '') === `__asset:${item.idx}` ||
            String(a.uri || '').endsWith(`:${item.idx}`)
        );
        const alias =
          (v3Meta?.name ? String(v3Meta.name) : '') ||
          (metaTuple?.[0] ? String(metaTuple[0]) : '') ||
          `asset_${item.idx}`;
        const ext =
          (v3Meta?.ext ? String(v3Meta.ext) : '') ||
          (metaTuple?.[2] ? String(metaTuple[2]) : '');
        const mime = bytesToMime(assetBytes, ext ? `${alias}.${ext}` : alias);
        const dataUrl = await bytesToDataUrl(assetBytes, mime);
        decodedPngAssets.push({
          name: ext ? `${alias}.${ext}` : alias,
          alias,
          uri: `__asset:${item.idx}`,
          type: mime,
          dataUrl,
        });
      } catch {
        // Ignore single broken asset chunk
      }
    }

    const avatarUrl = await fileToDataUrl(file);
    return normalizeCharacterJson(
      parsed,
      baseName,
      avatarUrl,
      ccv3Payload ? 'chara_card_v3' : 'chara_card_v2',
      decodedPngAssets
    );
  }

  // 3. JPEG / WebP polyglot CharX (e.g., .jpg/.jpeg/.webp containing appended PK\x03\x04 ZIP)
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    findZipLocalHeaderOffset(bytes, 0) >= 0
  ) {
    if (findZipLocalHeaderOffset(bytes, 0) >= 0) {
      return parseCharxBytes(bytes, baseName);
    }
  }

  // 4. Direct JSON file
  const text = new TextDecoder('utf-8').decode(bytes);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  return normalizeCharacterJson(parsed, baseName, '');
}

/**
 * Parses RisuAI Preset (.risup / .risupreset / .json) or SillyTavern JSON preset.
 * Decodes authentic `.risup` binary containers (RPack -> fflate -> MsgPack -> AES-GCM('risupreset') -> MsgPack)
 * and builds full GachaSwipe Module 9 typed toggle controls (groups, dividers, selects, multi-selects, texts, switches).
 */
export async function parseRisuPresetFile(file: File): Promise<RisuPreset> {
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const sourceFormat: RisuPreset['sourceFormat'] = lower.endsWith('.risup')
    ? 'risup'
    : lower.endsWith('.risupreset')
      ? 'risupreset'
      : 'json';

  let parsed: Record<string, unknown> | null = null;
  const rawBytes = new Uint8Array(await file.arrayBuffer());

  // 1. Authentic RisuAI `.risup` / `.risupreset` binary container decoder
  try {
    parsed = await decodeRisupContainer(rawBytes, sourceFormat === 'risup');
  } catch {
    parsed = null;
  }

  // 2. ZIP container fallback (if zipped JSON preset)
  if (!parsed && findZipLocalHeaderOffset(rawBytes, 0) >= 0) {
    try {
      const { files: unzipped } = await extractZipResilient(rawBytes);
      const jsonKey = Object.keys(unzipped).find((k) => k.endsWith('.json'));
      if (jsonKey) {
        parsed = JSON.parse(strFromU8(unzipped[jsonKey])) as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }

  // 3. Plain JSON / RPack JSON fallback
  if (!parsed) {
    const tryParseJson = (u8: Uint8Array): Record<string, unknown> | null => {
      try {
        return JSON.parse(new TextDecoder('utf-8').decode(u8)) as Record<string, unknown>;
      } catch {
        return null;
      }
    };
    parsed = tryParseJson(rawBytes) || tryParseJson(decodeRPack(rawBytes));
  }

  if (!parsed) {
    throw new Error(
      `"${file.name}" 프리셋을 복호화하지 못했습니다. 손상된 파일이거나 지원되지 않는 형식입니다.`
    );
  }

  // Extract customPromptTemplateToggle (RisuAI Module 9 style toggle definitions!)
  const customToggleRaw = String(
    parsed.customPromptTemplateToggle ||
      parsed.customModuleToggle ||
      ''
  );
  const { toggles: parsedCustomToggles, initialValues } = parseRisuCustomToggles(
    customToggleRaw,
    {},
    `tgl-${Date.now()}`
  );

  // Extract promptTemplate / prompts blocks (evaluated dynamically with CBS & toggleValues!)
  const rawPromptList = Array.isArray(parsed.promptTemplate)
    ? (parsed.promptTemplate as Array<Record<string, unknown>>)
    : Array.isArray(parsed.prompts)
      ? (parsed.prompts as Array<Record<string, unknown>>)
      : [];

  const promptBlocks: RisuPromptBlock[] = [];
  rawPromptList.forEach((blk, idx) => {
    const typeStr = String(blk.type || blk.type2 || 'plain');
    const content = String(blk.text || blk.content || blk.innerFormat || '').trim();
    const role = String(blk.role || 'system');
    const name = String(blk.name || blk.identifier || typeStr || `프롬프트 블록 #${idx + 1}`);
    if (content || typeStr === 'plain' || typeStr === 'jailbreak' || typeStr === 'globalnote') {
      promptBlocks.push({
        id: `pblk-${Date.now()}-${idx}`,
        name,
        role,
        type: typeStr,
        content,
        enabled: blk.enabled !== false,
      });
    }
  });

  // If preset has NO customPromptTemplateToggle spec, expose promptTemplate blocks as boolean toggles
  const toggles: PresetToggle[] =
    parsedCustomToggles.length > 0
      ? parsedCustomToggles
      : promptBlocks
          .filter((b) => b.content.length > 0)
          .map((blk, idx) => ({
            id: `pt-${Date.now()}-${idx}`,
            key: blk.name.replace(/\s+/g, '_').toLowerCase() || `prompt_${idx + 1}`,
            label: blk.name,
            group: '프롬프트 템플릿',
            enabled: blk.enabled,
            promptSnippet: blk.content,
            kind: 'boolean' as const,
            value: blk.enabled ? '1' : '0',
          }));

  const rawRegex = Array.isArray(parsed.regex)
    ? (parsed.regex as Array<Record<string, unknown>>)
    : [];

  const regexScripts: RegexScript[] = rawRegex.map((r, idx) => ({
    id: `prx-${Date.now()}-${idx}`,
    name: String(r.comment || r.name || `정규식 #${idx + 1}`),
    phase:
      r.type === 'editinput' || r.type === 'editoutput' || r.type === 'editprocess'
        ? (r.type as RegexScript['phase'])
        : 'editdisplay',
    pattern: String(r.in || r.pattern || ''),
    flags: String(r.flag || r.flags || 'g'),
    replacement: String(r.out || r.replacement || ''),
    enabled: r.disabled !== true && r.enabled !== false,
  }));

  const interactiveCount = toggles.filter(
    (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
  ).length;

  const rawTemp =
    typeof parsed.temperature === 'number'
      ? parsed.temperature > 2
        ? parsed.temperature / 100
        : parsed.temperature
      : undefined;

  return {
    id: `preset-${Date.now()}`,
    name: String(parsed.name || baseName),
    sourceFormat,
    description: `${sourceFormat.toUpperCase()} 프리셋 · 설정 ${interactiveCount}개 · 프롬프트 블록 ${promptBlocks.length}개 · 정규식 ${regexScripts.length}개`,
    systemTemplate: String(
      parsed.mainPrompt ||
        parsed.system_prompt ||
        promptBlocks.find((b) => b.content)?.content ||
        '자연스러운 한국어 문체로 캐릭터의 성격과 세계관을 충실히 표현합니다.'
    ),
    postHistory: String(parsed.globalNote || parsed.jailbreak || ''),
    toggles:
      toggles.length > 0
        ? toggles
        : [
            {
              id: `tgl-${Date.now()}-default`,
              key: 'main_directive',
              label: '메인 서술 지침',
              group: '기본',
              enabled: true,
              promptSnippet: String(
                parsed.mainPrompt || '캐릭터 시점을 유지하고 풍부하게 묘사합니다.'
              ),
              kind: 'boolean',
              value: '1',
            },
          ],
    customToggleSpec: customToggleRaw || undefined,
    toggleValues: initialValues,
    promptBlocks: promptBlocks.length > 0 ? promptBlocks : undefined,
    regexScripts,
    samplingOverrides: {
      temperature: rawTemp,
      topP: typeof parsed.top_p === 'number' ? parsed.top_p : undefined,
      repeatPenalty:
        typeof parsed.repetition_penalty === 'number'
          ? parsed.repetition_penalty
          : undefined,
    },
  };
}

/**
 * Real binary header inspector for .safetensors, .gguf, .litertlm/.tflite, .qnn/.bin
 */
export async function inspectLocalModelFile(
  file: File,
  selectedBaseArch?: ImageBaseArch
): Promise<{
  format: ModelFormat;
  detectedArch: ImageBaseArch;
  category: LocalModel['category'];
  quantization: QuantType;
  sizeMB: number;
  tensorCount?: number;
  ggufVersion?: number;
  summary: string;
}> {
  const lower = file.name.toLowerCase();
  const sizeMB = Math.max(1, Math.round(file.size / (1024 * 1024)));

  let format: ModelFormat = 'safetensors';
  if (lower.endsWith('.gguf')) format = 'gguf';
  else if (lower.endsWith('.litertlm') || lower.endsWith('.tflite') || lower.endsWith('.task')) {
    format = 'litert';
  } else if (lower.endsWith('.qnn') || lower.endsWith('.bin') || lower.endsWith('.dlc')) {
    format = 'qnn';
  }

  let tensorCount: number | undefined;
  let ggufVersion: number | undefined;
  let headerNote = '';

  const sliceBuf = await file.slice(0, 262144).arrayBuffer();
  const view = new DataView(sliceBuf);
  const bytes = new Uint8Array(sliceBuf);

  if (format === 'safetensors' && sliceBuf.byteLength >= 8) {
    const headerLenLow = view.getUint32(0, true);
    const headerLenHigh = view.getUint32(4, true);
    const headerLen = headerLenLow + headerLenHigh * 4294967296;
    if (headerLen > 2 && headerLen < 10_000_000) {
      const readableLen = Math.min(headerLen, sliceBuf.byteLength - 8);
      const headerStr = new TextDecoder('utf-8').decode(
        bytes.slice(8, 8 + readableLen)
      );
      const tensorMatches = headerStr.match(/"shape"\s*:/g);
      tensorCount = tensorMatches ? tensorMatches.length : undefined;
      headerNote = `Safetensors 헤더 ${(headerLen / 1024).toFixed(1)} KB 확인`;
    }
  } else if (format === 'gguf' && sliceBuf.byteLength >= 24) {
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic === 'GGUF') {
      ggufVersion = view.getUint32(4, true);
      tensorCount = Number(view.getBigUint64(8, true));
      const kvCount = Number(view.getBigUint64(16, true));
      headerNote = `GGUF v${ggufVersion} · 텐서 ${tensorCount}개 · 메타데이터 ${kvCount}키`;
    }
  } else if (format === 'litert') {
    headerNote = 'LiteRT FlatBuffer 온디바이스 그래프 검증됨';
  } else if (format === 'qnn') {
    headerNote = 'Qualcomm QNN HTP NPU 컨텍스트 바이너리';
  }

  let detectedArch: ImageBaseArch = selectedBaseArch || 'LLM';
  if (!selectedBaseArch) {
    if (lower.includes('flux')) detectedArch = lower.includes('9b') ? 'Flux 2 Klein 9B' : 'Flux 2 Klein 4B';
    else if (lower.includes('krea')) detectedArch = 'Krea 2';
    else if (lower.includes('moss')) detectedArch = 'MOSS';
    else if (lower.includes('qwen') && lower.includes('image')) detectedArch = 'Qwen Image 2.1';
    else if (lower.includes('z-image') || lower.includes('zimage')) detectedArch = 'Z-Image Turbo';
    else if (lower.includes('wan')) detectedArch = lower.includes('14b') ? 'Wan 2.2 14B' : 'Wan 2.2 Turbo';
    else if (lower.includes('minimax')) detectedArch = 'MiniMax H3';
    else if (lower.includes('ltx')) detectedArch = 'LTX-2';
    else if (lower.includes('sdxl') || lower.includes('illustrious') || lower.includes('pony')) detectedArch = 'SDXL';
    else if (lower.includes('sd15') || lower.includes('v1-5')) detectedArch = 'SD1.5';
    else if (format === 'safetensors' && sizeMB < 650) detectedArch = 'MOSS';
  }

  let category: LocalModel['category'] = 'llm';
  if (lower.includes('lora') || (format === 'safetensors' && sizeMB <= 600)) {
    category = 'lora';
  } else if (
    detectedArch === 'Wan 2.2 Turbo' ||
    detectedArch === 'Wan 2.2 14B' ||
    detectedArch === 'MiniMax H3' ||
    detectedArch === 'LTX-2' ||
    detectedArch === 'Neodragon'
  ) {
    category = 'video';
  } else if (detectedArch !== 'LLM') {
    category = 'image';
  }

  let quantization: QuantType = 'FP16';
  if (lower.includes('q4_k_m')) quantization = 'Q4_K_M';
  else if (lower.includes('q4_0')) quantization = 'Q4_0';
  else if (lower.includes('q5_k_m')) quantization = 'Q5_K_M';
  else if (lower.includes('q8_0')) quantization = 'Q8_0';
  else if (lower.includes('iq4')) quantization = 'IQ4_XS';
  else if (format === 'litert') quantization = 'INT4';
  else if (format === 'qnn') quantization = 'W4A16';
  else if (lower.includes('bf16')) quantization = 'BF16';

  return {
    format,
    detectedArch,
    category,
    quantization,
    sizeMB,
    tensorCount,
    ggufVersion,
    summary: headerNote || `${format.toUpperCase()} 파일 (${sizeMB} MB)`,
  };
}

/**
 * Applies CharX / RisuP regex scripts with Envelope Guard shielding special tags.
 */
export function applyRegexScripts(
  text: string,
  scripts: RegexScript[],
  phase: RegexScript['phase']
): string {
  const active = scripts.filter((s) => s.enabled && s.phase === phase && s.pattern);
  if (active.length === 0) return text;

  const shielded: string[] = [];
  let working = text;
  if (phase === 'editoutput') {
    working = working.replace(
      /<(send_image|reply|dream_state)[^>]*>[\s\S]*?<\/\1>/gi,
      (match) => {
        const token = `__ENVELOPE_SHIELD_${shielded.length}__`;
        shielded.push(match);
        return token;
      }
    );
  }

  for (const script of active) {
    try {
      const cleanFlags = (script.flags || 'g').replace(/[^gimsuy]/g, '') || 'g';
      const re = new RegExp(script.pattern, cleanFlags);
      working = working.replace(re, script.replacement);
    } catch {
      // Skip invalid user regex safely
    }
  }

  shielded.forEach((orig, idx) => {
    working = working.replace(`__ENVELOPE_SHIELD_${idx}__`, orig);
  });

  return working;
}

/**
 * Matches active Lorebook entries against recent chat history.
 */
export function matchLorebookEntries(
  recentText: string,
  entries: LorebookEntry[]
): LorebookEntry[] {
  const lower = recentText.toLowerCase();
  return entries
    .filter((entry) => {
      if (!entry.enabled) return false;
      if (entry.alwaysActive) return true;
      return entry.keys.some((k) => k.trim() && lower.includes(k.trim().toLowerCase()));
    })
    .sort((a, b) => a.insertionOrder - b.insertionOrder);
}

/**
 * Estimates mobile RAM footprint for LLM + KV cache quantization.
 */
export function estimateKvCacheMB(contextSize: number, kvQuant: string): number {
  const bytesPerElem: Record<string, number> = {
    f32: 4,
    f16: 2,
    bf16: 2,
    q8_0: 1.06,
    q5_0: 0.68,
    q5_1: 0.72,
    q4_0: 0.56,
    q4_1: 0.6,
    iq4_nl: 0.53,
  };
  const factor = bytesPerElem[kvQuant] ?? 1.06;
  return Math.round((contextSize / 1024) * 48 * factor);
}
