import { strToU8, zipSync } from 'fflate';
import type { CharacterCard, LorebookCategory, LorebookEntry } from '../types/studio';

const VALID_LOREBOOK_CATEGORIES = new Set<LorebookCategory>([
  'character',
  'location',
  'faction',
  'event',
  'rule',
  'general',
]);

function coerceLorebookCategory(raw: unknown): LorebookCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase() as LorebookCategory;
  return VALID_LOREBOOK_CATEGORIES.has(normalized) ? normalized : undefined;
}
import { downloadBlobCrossPlatform } from './nativeFileDownload';

function buildCharacterCardV2Payload(card: CharacterCard) {
  const entries = (card.lorebook || []).map((entry, idx) => ({
    id: idx + 1,
    keys: entry.keys || [],
    secondary_keys: entry.secondaryKeys || [],
    comment: entry.name || `항목 ${idx + 1}`,
    content: entry.content || '',
    constant: Boolean(entry.alwaysActive || entry.constant),
    selective: Boolean(entry.selective),
    insertion_order: Number.isFinite(entry.insertionOrder)
      ? entry.insertionOrder
      : (idx + 1) * 10,
    enabled: entry.enabled !== false,
    position: 'before_char',
    use_regex: Boolean(entry.useRegex),
    case_sensitive: Boolean(entry.caseSensitive),
    ...(entry.folder ? { folder: entry.folder } : {}),
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.aliases && entry.aliases.length > 0 ? { aliases: entry.aliases } : {}),
    extensions: {
      probability: entry.activationPercent ?? 100,
      ...(entry.category ? { category: entry.category } : {}),
      ...(entry.aliases && entry.aliases.length > 0 ? { aliases: entry.aliases } : {}),
    },
  }));

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: card.name || '새 캐릭터',
      ...(card.nickname ? { nickname: card.nickname } : {}),
      description: card.description || '',
      personality: card.personality || '',
      scenario: card.scenario || '',
      first_mes: card.firstMessage || '',
      mes_example: card.mesExample || '',
      creator_notes: card.creatorNotes || card.subtitle || '',
      system_prompt: card.systemPrompt || '',
      post_history_instructions: card.postHistoryInstructions || '',
      alternate_greetings: card.alternateGreetings || [],
      tags: card.tags || [],
      creator: card.creator || 'Kora Studio',
      character_version: card.version || '1.0',
      character_book:
        entries.length > 0
          ? {
              name: `${card.name || '캐릭터'} 로어북`,
              scan_depth: card.loreSettings?.scanDepth ?? 4,
              token_budget: card.loreSettings?.tokenBudget ?? 1024,
              recursive_scanning: card.loreSettings?.recursiveScanning ?? true,
              extensions: {
                full_word_matching: Boolean(card.loreSettings?.fullWordMatching),
              },
              entries,
            }
          : undefined,
      extensions: {
        ...(card.depthPrompt?.prompt
          ? {
              depth_prompt: {
                prompt: card.depthPrompt.prompt,
                depth: card.depthPrompt.depth ?? 4,
                role: 'system',
              },
            }
          : {}),
        risuai: {
          customScripts: (card.regexScripts || []).map((r) => ({
            comment: r.name,
            type: r.phase,
            in: r.pattern,
            out: r.replacement,
            flag: r.flags || 'g',
            ableFlag: r.enabled,
            disabled: !r.enabled,
          })),
          backgroundHTML: card.backgroundHTML || '',
          additionalText: card.additionalText || '',
          defaultVariables: card.defaultVariables || '',
          replaceGlobalNote: card.replaceGlobalNote || '',
          ...(card.customModuleToggle ? { customModuleToggle: card.customModuleToggle } : {}),
          ...(card.largePortrait ? { largePortrait: true } : {}),
          ...(card.removedQuotes ? { removedQuotes: true } : {}),
        },
        ...(card.subtitle || card.visualAppearance || (card.visualOutfits && card.visualOutfits.length > 0) || card.activeOutfitId
          ? {
              kora_visual: {
                subtitle: card.subtitle || '',
                visualAppearance: card.visualAppearance || '',
                visualOutfits: card.visualOutfits || [],
                activeOutfitId: card.activeOutfitId || '',
              },
            }
          : {}),
      },
    },
  };
}

function triggerBlobDownload(
  blob: Blob,
  fileName: string
): Promise<{ savedOnNative: boolean; displayPath?: string }> {
  return downloadBlobCrossPlatform(blob, fileName, 'KoraStudio');
}

function safeFileSlug(name: string, fallback: string): string {
  const cleaned = (name || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return cleaned || fallback;
}

export async function exportCharacterCardJson(card: CharacterCard): Promise<void> {
  const payload = buildCharacterCardV2Payload(card);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  await triggerBlobDownload(blob, `${safeFileSlug(card.name, 'character')}.json`);
}

function decodeDataUrlToBytes(
  dataUrl?: string
): { bytes: Uint8Array; ext: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const rawSubtype = mime.split('/')[1] || 'png';
  const ext = rawSubtype.replace('jpeg', 'jpg').replace(/\+xml$/, '') || 'png';
  try {
    const bin = atob(match[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return { bytes, ext };
  } catch {
    return null;
  }
}

export async function buildCharacterCardCharxBlob(
  card: CharacterCard
): Promise<Blob> {
  const v2 = buildCharacterCardV2Payload(card);
  const zipEntries: Record<string, Uint8Array> = {};
  const charxAssets: Array<{
    type: string;
    uri: string;
    name: string;
    ext: string;
  }> = [];
  const risuAdditionalAssets: Array<[string, string, string]> = [];

  let avatarDecoded = decodeDataUrlToBytes(card.avatar);
  if (!avatarDecoded && card.avatar && !card.avatar.startsWith('data:')) {
    try {
      const resp = await fetch(card.avatar);
      if (resp.ok) {
        const ab = await resp.arrayBuffer();
        const bytes = new Uint8Array(ab);
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        const isPng =
          bytes.length >= 4 &&
          bytes[0] === 0x89 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x4e &&
          bytes[3] === 0x47;
        const isJpeg =
          bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        const isWebp =
          bytes.length >= 12 &&
          bytes[0] === 0x52 &&
          bytes[1] === 0x49 &&
          bytes[2] === 0x46 &&
          bytes[3] === 0x46 &&
          bytes[8] === 0x57 &&
          bytes[9] === 0x45 &&
          bytes[10] === 0x42 &&
          bytes[11] === 0x50;
        const isGif =
          bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
        const hasValidMagic = isPng || isJpeg || isWebp || isGif;
        if (hasValidMagic && !ct.includes('svg')) {
          const ext = isJpeg
            ? 'jpg'
            : isWebp
              ? 'webp'
              : isGif
                ? 'gif'
                : 'png';
          avatarDecoded = { bytes, ext };
        }
      }
    } catch {
      // Ignore unreachable avatar URL
    }
  }
  if (avatarDecoded) {
    const relPath = `assets/icon/main.${avatarDecoded.ext}`;
    zipEntries[relPath] = avatarDecoded.bytes;
    charxAssets.push({
      type: 'icon',
      uri: `embeded://${relPath}`,
      name: 'main',
      ext: avatarDecoded.ext,
    });
  }

  const usedAssetNames = new Set<string>();
  for (let i = 0; i < (card.assets || []).length; i += 1) {
    const asset = card.assets[i];
    const decoded = decodeDataUrlToBytes(asset?.dataUrl);
    if (!decoded) continue;
    const ext = (asset.ext || decoded.ext || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
    const rawStem = (asset.name || '').split('/').pop()?.replace(/\.[^.]+$/, '') || '';
    const logicalName = (asset.alias || rawStem || `asset_${i + 1}`).trim();
    const baseName = safeFileSlug(logicalName, `asset_${i + 1}`);
    let uniqueSlug = baseName;
    let suffix = 1;
    while (usedAssetNames.has(`${uniqueSlug}.${ext}`)) {
      uniqueSlug = `${baseName}_${suffix++}`;
    }
    usedAssetNames.add(`${uniqueSlug}.${ext}`);
    const relPath = `assets/other/${uniqueSlug}.${ext}`;
    zipEntries[relPath] = decoded.bytes;
    const uri = `embeded://${relPath}`;
    charxAssets.push({
      type: asset.type?.startsWith('image/') ? 'x-risu-asset' : 'other',
      uri,
      name: logicalName || uniqueSlug,
      ext,
    });
    risuAdditionalAssets.push([logicalName || uniqueSlug, uri, ext]);
  }

  const cardJson = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      ...v2.data,
      assets: charxAssets,
      extensions: {
        ...v2.data.extensions,
        risuai: {
          ...v2.data.extensions.risuai,
          ...(risuAdditionalAssets.length > 0
            ? { additionalAssets: risuAdditionalAssets }
            : {}),
        },
      },
    },
  };

  zipEntries['card.json'] = strToU8(JSON.stringify(cardJson, null, 2));
  const zipped = zipSync(zipEntries, { level: 0 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy.buffer], { type: 'application/zip' });
}

export async function exportCharacterCardCharx(
  card: CharacterCard
): Promise<void> {
  const blob = await buildCharacterCardCharxBlob(card);
  await downloadBlobCrossPlatform(
    blob,
    `${safeFileSlug(card.name, 'character')}.charx`,
    'KoraStudio'
  );
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createPngTextChunk(keyword: string, value: string): Uint8Array {
  const enc = new TextEncoder();
  const keyBytes = enc.encode(keyword);
  const valBytes = enc.encode(value);
  const data = new Uint8Array(keyBytes.length + 1 + valBytes.length);
  data.set(keyBytes, 0);
  data[keyBytes.length] = 0;
  data.set(valBytes, keyBytes.length + 1);

  const typeBytes = enc.encode('tEXt');
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  const crcVal = crc32(crcInput);

  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crcVal, false);
  return chunk;
}

function injectPngTextChunks(
  pngBytes: Uint8Array,
  chunks: Array<{ keyword: string; value: string }>
): Uint8Array {
  // Verify PNG signature
  if (
    pngBytes.length < 24 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    throw new Error('유효한 PNG 데이터가 아닙니다.');
  }

  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= pngBytes.length) {
    const view = new DataView(
      pngBytes.buffer,
      pngBytes.byteOffset + offset,
      pngBytes.byteLength - offset
    );
    const length = view.getUint32(0, false);
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );
    const totalLen = 12 + length;
    if (offset + totalLen > pngBytes.length) break;

    // Strip any old chara/ccv3 tEXt chunk to avoid duplicates
    let skip = false;
    if (type === 'tEXt') {
      const chunkData = pngBytes.subarray(offset + 8, offset + 8 + length);
      const zeroIdx = chunkData.indexOf(0);
      if (zeroIdx > 0) {
        const key = new TextDecoder()
          .decode(chunkData.subarray(0, zeroIdx))
          .toLowerCase();
        if (key === 'chara' || key === 'ccv3') {
          skip = true;
        }
      }
    }

    if (type === 'IEND' && !inserted) {
      for (const ch of chunks) {
        parts.push(createPngTextChunk(ch.keyword, ch.value));
      }
      inserted = true;
    }

    if (!skip) {
      parts.push(pngBytes.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
  }

  const totalSize = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

async function renderCardBasePngBytes(card: CharacterCard): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas를 초기화할 수 없습니다.');

  if (card.avatar && card.avatar.trim()) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('이미지 로드 실패'));
        el.src = card.avatar;
      });
      const natW = Math.max(1, img.naturalWidth || 512);
      const natH = Math.max(1, img.naturalHeight || 768);
      const scale = Math.min(1, 1024 / natW, 1536 / natH);
      canvas.width = Math.max(256, Math.round(natW * scale));
      canvas.height = Math.max(256, Math.round(natH * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } catch {
      // Fallback to clean typographic portrait card
      drawPlaceholderPortrait(ctx, canvas.width, canvas.height, card.name);
    }
  } else {
    drawPlaceholderPortrait(ctx, canvas.width, canvas.height, card.name);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) throw new Error('PNG 생성에 실패했습니다.');
  return new Uint8Array(await blob.arrayBuffer());
}

function drawPlaceholderPortrait(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  name: string
) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#141925');
  grad.addColorStop(1, '#0B0D12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#3B9EFF';
  ctx.fillRect(0, 0, w, 10);

  const initial = (name || 'K').trim().slice(0, 2).toUpperCase();
  ctx.fillStyle = 'rgba(59, 158, 255, 0.14)';
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.42, 110, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ECEFF4';
  ctx.font = '700 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initial, w / 2, h * 0.43);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 28px sans-serif';
  ctx.fillText((name || 'Character').slice(0, 22), w / 2, h * 0.66);
}

/**
 * Exports a real Character Card PNG containing embedded `chara` (V2) tEXt metadata
 * directly importable into RisuAI, SillyTavern, and Kora Studio.
 */
export async function exportCharacterCardPng(card: CharacterCard): Promise<void> {
  const basePng = await renderCardBasePngBytes(card);
  const payload = buildCharacterCardV2Payload(card);
  const b64 = utf8ToBase64(JSON.stringify(payload));
  const embedded = injectPngTextChunks(basePng, [{ keyword: 'chara', value: b64 }]);
  const safeBytes = new Uint8Array(embedded.byteLength);
  safeBytes.set(embedded);
  const blob = new Blob([safeBytes.buffer], { type: 'image/png' });
  await triggerBlobDownload(blob, `${safeFileSlug(card.name, 'character')}.png`);
}

/**
 * Exports standalone Lorebook JSON compatible with SillyTavern World Info & RisuAI lorebook import.
 */
export async function exportLorebookJson(
  entries: LorebookEntry[],
  bookName: string
): Promise<void> {
  const mapEntries: Record<string, unknown> = {};
  entries.forEach((entry, idx) => {
    mapEntries[String(idx)] = {
      uid: idx,
      key: entry.keys || [],
      keysecondary: entry.secondaryKeys || [],
      comment: entry.name || `로어북 ${idx + 1}`,
      content: entry.content || '',
      constant: Boolean(entry.alwaysActive || entry.constant),
      selective: Boolean(entry.selective),
      order: entry.insertionOrder ?? (idx + 1) * 10,
      disable: entry.enabled === false,
      use_regex: Boolean(entry.useRegex),
      case_sensitive: Boolean(entry.caseSensitive),
      ...(entry.folder ? { folder: entry.folder } : {}),
      ...(entry.category ? { category: entry.category } : {}),
      ...(entry.aliases && entry.aliases.length > 0 ? { aliases: entry.aliases } : {}),
      probability: entry.activationPercent ?? 100,
    };
  });

  const payload = {
    name: `${bookName || '캐릭터'} 로어북`,
    entries: mapEntries,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  await triggerBlobDownload(blob, `${safeFileSlug(bookName, 'lorebook')}-lorebook.json`);
}

/**
 * Parses standalone Lorebook JSON (SillyTavern World Info object, RisuAI lorebook array, or character_book).
 */
export function parseLorebookJsonText(rawText: string): LorebookEntry[] {
  const parsed = JSON.parse(rawText) as Record<string, unknown> | unknown[];

  const rawList: Array<Record<string, unknown>> = [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        rawList.push(item as Record<string, unknown>);
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    const candidate =
      (parsed.entries as unknown) ??
      ((parsed.data as Record<string, unknown> | undefined)?.character_book as Record<
        string,
        unknown
      > | undefined)?.entries ??
      (parsed.lorebook as unknown);

    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        if (item && typeof item === 'object') {
          rawList.push(item as Record<string, unknown>);
        }
      }
    } else if (candidate && typeof candidate === 'object') {
      for (const val of Object.values(candidate as Record<string, unknown>)) {
        if (val && typeof val === 'object') {
          rawList.push(val as Record<string, unknown>);
        }
      }
    }
  }

  return rawList
    .map((item, idx): LorebookEntry => {
      const rawKeys = item.keys ?? item.key ?? [];
      const keys = Array.isArray(rawKeys)
        ? rawKeys.map((k) => String(k).trim()).filter(Boolean)
        : typeof rawKeys === 'string'
          ? rawKeys
              .split(',')
              .map((k) => k.trim())
              .filter(Boolean)
          : [];
      const rawSec = item.secondary_keys ?? item.keysecondary ?? item.secondaryKeys ?? [];
      const secondaryKeys = Array.isArray(rawSec)
        ? rawSec.map((k) => String(k).trim()).filter(Boolean)
        : [];
      const content = String(item.content ?? '').trim();
      const name = String(
        item.comment ?? item.name ?? keys[0] ?? `로어북 항목 ${idx + 1}`
      ).trim();
      const disabled = Boolean(item.disable);
      const enabled =
        typeof item.enabled === 'boolean' ? item.enabled : !disabled;
      const alwaysActive = Boolean(item.alwaysActive ?? item.constant);
      const orderNum = Number(
        item.insertionOrder ?? item.insertion_order ?? item.order ?? (idx + 1) * 10
      );

      const probRaw = Number(
        item.probability ??
          item.activationPercent ??
          (item.extensions as Record<string, unknown> | undefined)?.probability
      );

      const rawAliases =
        item.aliases ??
        (item.extensions as Record<string, unknown> | undefined)?.aliases ??
        [];
      const aliases = Array.isArray(rawAliases)
        ? rawAliases.map((a) => String(a).trim()).filter(Boolean)
        : typeof rawAliases === 'string'
          ? rawAliases
              .split(',')
              .map((a) => a.trim())
              .filter(Boolean)
          : [];
      const category = coerceLorebookCategory(
        item.category ??
          (item.extensions as Record<string, unknown> | undefined)?.category
      );

      return {
        id: `lore-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        name,
        keys,
        ...(aliases.length > 0 ? { aliases } : {}),
        ...(category ? { category } : {}),
        secondaryKeys,
        content,
        enabled,
        alwaysActive,
        constant: alwaysActive,
        selective: Boolean(item.selective),
        caseSensitive: Boolean(item.caseSensitive ?? item.case_sensitive),
        useRegex: Boolean(item.useRegex ?? item.use_regex),
        ...(Number.isFinite(probRaw) ? { activationPercent: probRaw } : {}),
        ...(typeof item.folder === 'string' && item.folder.trim()
          ? { folder: item.folder.trim() }
          : {}),
        insertionOrder: Number.isFinite(orderNum) ? orderNum : (idx + 1) * 10,
      };
    })
    .filter((entry) => entry.content.length > 0 || entry.keys.length > 0);
}
