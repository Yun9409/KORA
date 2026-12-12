import { unzlibSync } from 'fflate';
import type {
  ExtractedImageLora,
  ExtractedImageMeta,
  ExtractedImageModel,
  ExtractedImageSourceFormat,
  GeneratedImageItem,
} from '../types/studio';
import {
  detectComfyWorkflowControls,
  type ComfyApiGraphLike,
} from './comfyWorkflowControls';

export type {
  ExtractedImageLora,
  ExtractedImageMeta,
  ExtractedImageModel,
  ExtractedImageSourceFormat,
};

const EMPTY_META: ExtractedImageMeta = {
  hasMetadata: false,
  sourceFormat: 'unknown',
  positivePrompt: '',
  negativePrompt: '',
  models: [],
  loras: [],
};

const PNG_TEXT_KEYS = new Set([
  'parameters',
  'prompt',
  'workflow',
  'description',
  'comment',
  'software',
  'source',
  'title',
  'generation_data',
  'usercomment',
  'xml:com.adobe.xmp',
]);

const PLACEHOLDER_PROMPTS = new Set([
  'Nightmare 생성 이미지',
  'Nightmare 생성 영상',
  'WebUI 생성 이미지',
  'WebUI 생성 영상',
  'WebUI 저장 이미지',
  'WebUI 브라우저에서 생성됨',
  '가져온 이미지',
  '가져온 영상',
]);

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const latin1Decoder = new TextDecoder('latin1', { fatal: false });

function createEmptyMeta(width?: number, height?: number): ExtractedImageMeta {
  return {
    ...EMPTY_META,
    models: [],
    loras: [],
    ...(width && width > 0 ? { width } : {}),
    ...(height && height > 0 ? { height } : {}),
  };
}

function isPlaceholderOrFilenamePrompt(prompt: string, fileName?: string): boolean {
  const trimmed = (prompt || '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_PROMPTS.has(trimmed)) return true;
  if (/원본\s*다운로드\s*\([^)]+\)$/.test(trimmed)) return true;
  const cleanFile = (fileName || '').trim();
  if (cleanFile && trimmed.toLowerCase() === cleanFile.toLowerCase()) return true;
  if (/^[^,\n\r]+\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov|m4v)$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function decodeBase64DataUrlBytes(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const bin = atob(match[1].replace(/\s+/g, ''));
    if (bin.length < 12) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

// ============================================================================
// Container Readers: PNG, JPEG, WebP, EXIF/TIFF, XMP
// ============================================================================

interface RawContainerMetadata {
  textChunks: Record<string, string>;
  extraTexts: string[];
  width?: number;
  height?: number;
}

function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isWebpBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 16 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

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

function readUint16(bytes: Uint8Array, offset: number, le: boolean): number {
  return le
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(bytes: Uint8Array, offset: number, le: boolean): number {
  return le ? readUint32LE(bytes, offset) : readUint32BE(bytes, offset);
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  const len = bytes.length - (bytes.length % 2);
  let out = '';
  for (let i = 0; i < len; i += 2) {
    const code = littleEndian
      ? bytes[i] | (bytes[i + 1] << 8)
      : (bytes[i] << 8) | bytes[i + 1];
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.replace(/\0+$/, '');
}

function decodeExifUserComment(raw: Uint8Array, tiffLittleEndian: boolean): string {
  if (raw.length === 0) return '';
  if (raw.length >= 8) {
    const prefix = latin1Decoder.decode(raw.subarray(0, 8));
    const payload = raw.subarray(8);
    if (prefix.startsWith('ASCII\0')) {
      return utf8Decoder.decode(payload).replace(/\0+$/g, '').trim();
    }
    if (prefix.startsWith('UNICODE\0')) {
      if (payload.length >= 2) {
        // Auto-detect UTF-16BE vs UTF-16LE from BOM or zero-byte stride
        if (payload[0] === 0xfe && payload[1] === 0xff) {
          return decodeUtf16(payload.subarray(2), false).trim();
        }
        if (payload[0] === 0xff && payload[1] === 0xfe) {
          return decodeUtf16(payload.subarray(2), true).trim();
        }
        let evenZeros = 0;
        let oddZeros = 0;
        const sampleLen = Math.min(payload.length, 64);
        for (let i = 0; i + 1 < sampleLen; i += 2) {
          if (payload[i] === 0) evenZeros += 1;
          if (payload[i + 1] === 0) oddZeros += 1;
        }
        const le =
          oddZeros > evenZeros
            ? true
            : evenZeros > oddZeros
              ? false
              : tiffLittleEndian;
        return decodeUtf16(payload, le).trim();
      }
      return '';
    }
    if (prefix.startsWith('JIS\0')) {
      try {
        return new TextDecoder('shift-jis', { fatal: false })
          .decode(payload)
          .replace(/\0+$/g, '')
          .trim();
      } catch {
        return utf8Decoder.decode(payload).replace(/\0+$/g, '').trim();
      }
    }
  }
  return utf8Decoder.decode(raw).replace(/\0+$/g, '').trim();
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function ingestCandidateText(
  rawText: string,
  out: RawContainerMetadata,
  hintKey?: string
): void {
  const trimmed = rawText.replace(/\0+$/g, '').trim();
  if (!trimmed) return;

  const lowerHint = (hintKey || '').toLowerCase();
  if (lowerHint === 'prompt' && !out.textChunks.prompt && trimmed.startsWith('{')) {
    out.textChunks.prompt = trimmed;
    return;
  }
  if (lowerHint === 'workflow' && !out.textChunks.workflow && trimmed.startsWith('{')) {
    out.textChunks.workflow = trimmed;
    return;
  }
  if (lowerHint === 'parameters' && !out.textChunks.parameters) {
    out.textChunks.parameters = trimmed;
    return;
  }

  // ComfyUI WebP EXIF tags commonly prefix values with "Prompt:{...}" or "Workflow:{...}"
  if (/^prompt\s*:\s*\{/i.test(trimmed)) {
    const jsonPart = trimmed.replace(/^prompt\s*:\s*/i, '').trim();
    if (!out.textChunks.prompt) out.textChunks.prompt = jsonPart;
    return;
  }
  if (/^workflow\s*:\s*\{/i.test(trimmed)) {
    const jsonPart = trimmed.replace(/^workflow\s*:\s*/i, '').trim();
    if (!out.textChunks.workflow) out.textChunks.workflow = jsonPart;
    return;
  }

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj && typeof obj === 'object') {
        if (typeof obj.prompt === 'object' && obj.prompt !== null && !out.textChunks.prompt) {
          out.textChunks.prompt = JSON.stringify(obj.prompt);
        } else if (looksLikeComfyApiGraph(obj) && !out.textChunks.prompt) {
          out.textChunks.prompt = trimmed;
        } else if (Array.isArray(obj.nodes) && !out.textChunks.workflow) {
          out.textChunks.workflow = trimmed;
        } else if (('uc' in obj || 'steps' in obj || 'scale' in obj) && !out.textChunks.comment) {
          out.textChunks.comment = trimmed;
        }
      }
    } catch {
      // Fall through to extraTexts
    }
  }

  if (
    !out.textChunks.parameters &&
    (/(?:^|\r?\n)Negative prompt:/i.test(trimmed) ||
      /\r?\n(?=Steps:\s*\d|Sampler:|CFG scale:|Model:|Seed:)/i.test(trimmed))
  ) {
    out.textChunks.parameters = trimmed;
    return;
  }

  out.extraTexts.push(trimmed);
}

function parseXmpXml(xmlText: string, out: RawContainerMetadata): void {
  if (!xmlText || !xmlText.includes('<')) return;
  const tagPatterns = [
    /<exif:UserComment[^>]*>([\s\S]*?)<\/exif:UserComment>/gi,
    /<dc:description[^>]*>([\s\S]*?)<\/dc:description>/gi,
    /<tiff:ImageDescription[^>]*>([\s\S]*?)<\/tiff:ImageDescription>/gi,
    /<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi,
  ];
  for (const re of tagPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(xmlText)) !== null) {
      const inner = m[1].replace(/<[^>]+>/g, '').trim();
      if (inner) {
        ingestCandidateText(unescapeXmlEntities(inner), out);
      }
    }
  }
  const attrPatterns: Array<[RegExp, string]> = [
    [/\b(?:exif:UserComment|tiff:ImageDescription|parameters)="([^"]+)"/gi, 'parameters'],
    [/\bprompt="([^"]+)"/gi, 'prompt'],
    [/\bworkflow="([^"]+)"/gi, 'workflow'],
  ];
  for (const [re, hint] of attrPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(xmlText)) !== null) {
      const val = unescapeXmlEntities(m[1]);
      if (val) ingestCandidateText(val, out, hint);
    }
  }
}

function parseTiffExifPayload(rawExif: Uint8Array, out: RawContainerMetadata): void {
  let tiff = rawExif;
  if (
    tiff.length >= 6 &&
    tiff[0] === 0x45 &&
    tiff[1] === 0x78 &&
    tiff[2] === 0x69 &&
    tiff[3] === 0x66 &&
    tiff[4] === 0x00 &&
    tiff[5] === 0x00
  ) {
    tiff = tiff.subarray(6);
  }
  if (tiff.length < 8) return;

  let le: boolean;
  if (tiff[0] === 0x49 && tiff[1] === 0x49) {
    le = true;
  } else if (tiff[0] === 0x4d && tiff[1] === 0x4d) {
    le = false;
  } else {
    return;
  }
  if (readUint16(tiff, 2, le) !== 42) return;

  const ifd0Offset = readUint32(tiff, 4, le);
  const visitedIfds = new Set<number>();

  const TYPE_SIZES: Record<number, number> = {
    1: 1,
    2: 1,
    3: 2,
    4: 4,
    5: 8,
    7: 1,
    9: 4,
    10: 8,
  };

  const readIfd = (ifdOffset: number) => {
    if (ifdOffset < 8 || ifdOffset + 2 > tiff.length || visitedIfds.has(ifdOffset)) return;
    visitedIfds.add(ifdOffset);
    const entryCount = readUint16(tiff, ifdOffset, le);
    for (let i = 0; i < entryCount; i += 1) {
      const entryOff = ifdOffset + 2 + i * 12;
      if (entryOff + 12 > tiff.length) break;
      const tag = readUint16(tiff, entryOff, le);
      const type = readUint16(tiff, entryOff + 2, le);
      const count = readUint32(tiff, entryOff + 4, le);
      const valueOrOffset = readUint32(tiff, entryOff + 8, le);

      // ExifSubIFD pointer (0x8769)
      if (tag === 0x8769 && valueOrOffset > 0 && valueOrOffset < tiff.length) {
        readIfd(valueOrOffset);
        continue;
      }

      if (
        tag !== 0x9286 && // UserComment
        tag !== 0x010e && // ImageDescription
        tag !== 0x010f && // Make
        tag !== 0x0110 && // Model
        tag !== 0x0131 // Software
      ) {
        continue;
      }

      const unitSize = TYPE_SIZES[type] || 1;
      const totalBytes = count * unitSize;
      if (totalBytes <= 0 || totalBytes > tiff.length) continue;

      let slice: Uint8Array;
      if (totalBytes <= 4) {
        slice = tiff.subarray(entryOff + 8, entryOff + 8 + totalBytes);
      } else {
        if (valueOrOffset + totalBytes > tiff.length) continue;
        slice = tiff.subarray(valueOrOffset, valueOrOffset + totalBytes);
      }

      if (tag === 0x9286) {
        const text = decodeExifUserComment(slice, le);
        if (text) ingestCandidateText(text, out);
      } else {
        const text = utf8Decoder.decode(slice).replace(/\0+$/g, '').trim();
        if (!text) continue;
        if (tag === 0x0131 && !out.textChunks.software) {
          out.textChunks.software = text;
        }
        ingestCandidateText(text, out);
      }
    }
  };

  readIfd(ifd0Offset);
}

function parsePngContainer(bytes: Uint8Array): RawContainerMetadata {
  const out: RawContainerMetadata = { textChunks: {}, extraTexts: [] };
  let offset = 8;

  while (offset + 8 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;
    if (type === 'IEND') break;

    if (type === 'IHDR' && length >= 8) {
      out.width = readUint32BE(bytes, dataStart);
      out.height = readUint32BE(bytes, dataStart + 4);
    } else if (type === 'tEXt' && length > 0) {
      const chunk = bytes.subarray(dataStart, dataEnd);
      const nullIdx = chunk.indexOf(0);
      if (nullIdx > 0) {
        const key = utf8Decoder.decode(chunk.subarray(0, nullIdx)).trim().toLowerCase();
        if (key !== 'chara' && key !== 'ccv3') {
          const val = utf8Decoder.decode(chunk.subarray(nullIdx + 1));
          if (PNG_TEXT_KEYS.has(key)) {
            out.textChunks[key] = val;
          } else if (key === 'xml:com.adobe.xmp' || val.includes('<x:xmpmeta')) {
            parseXmpXml(val, out);
          } else {
            ingestCandidateText(val, out, key);
          }
        }
      }
    } else if (type === 'zTXt' && length > 2) {
      const chunk = bytes.subarray(dataStart, dataEnd);
      const nullIdx = chunk.indexOf(0);
      if (nullIdx > 0 && nullIdx + 2 <= chunk.length) {
        const key = utf8Decoder.decode(chunk.subarray(0, nullIdx)).trim().toLowerCase();
        const compMethod = chunk[nullIdx + 1];
        if (compMethod === 0 && key !== 'chara' && key !== 'ccv3') {
          try {
            const val = utf8Decoder.decode(unzlibSync(chunk.subarray(nullIdx + 2)));
            if (PNG_TEXT_KEYS.has(key)) {
              out.textChunks[key] = val;
            } else {
              ingestCandidateText(val, out, key);
            }
          } catch {
            // Ignore corrupt zTXt chunk
          }
        }
      }
    } else if (type === 'iTXt' && length > 4) {
      const chunk = bytes.subarray(dataStart, dataEnd);
      const keyEnd = chunk.indexOf(0);
      if (keyEnd > 0 && keyEnd + 2 < chunk.length) {
        const key = utf8Decoder.decode(chunk.subarray(0, keyEnd)).trim().toLowerCase();
        const compressionFlag = chunk[keyEnd + 1];
        const compressionMethod = chunk[keyEnd + 2];
        if (
          (compressionFlag === 0 || (compressionFlag === 1 && compressionMethod === 0)) &&
          key !== 'chara' &&
          key !== 'ccv3'
        ) {
          const langEnd = chunk.indexOf(0, keyEnd + 3);
          if (langEnd >= 0) {
            const transEnd = chunk.indexOf(0, langEnd + 1);
            if (transEnd >= 0) {
              const payload = chunk.subarray(transEnd + 1);
              try {
                const decodedBytes =
                  compressionFlag === 1 ? unzlibSync(payload) : payload;
                const val = utf8Decoder.decode(decodedBytes);
                if (key === 'xml:com.adobe.xmp') {
                  parseXmpXml(val, out);
                } else if (PNG_TEXT_KEYS.has(key)) {
                  out.textChunks[key] = val;
                } else {
                  ingestCandidateText(val, out, key);
                }
              } catch {
                // Ignore corrupt compressed iTXt chunk
              }
            }
          }
        }
      }
    }

    offset = dataEnd + 4;
  }

  return out;
}

function parseJpegContainer(bytes: Uint8Array): RawContainerMetadata {
  const out: RawContainerMetadata = { textChunks: {}, extraTexts: [] };
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;

    // SOS (0xDA) or EOI (0xD9) -> image scan starts / ends
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) break;
    const segData = bytes.subarray(offset + 2, offset + segLen);

    if (marker === 0xe1) {
      // APP1: EXIF or XMP
      if (
        segData.length >= 6 &&
        segData[0] === 0x45 &&
        segData[1] === 0x78 &&
        segData[2] === 0x69 &&
        segData[3] === 0x66 &&
        segData[4] === 0x00 &&
        segData[5] === 0x00
      ) {
        parseTiffExifPayload(segData, out);
      } else {
        const xmpHeader = 'http://ns.adobe.com/xap/1.0/\0';
        if (segData.length > xmpHeader.length) {
          const head = latin1Decoder.decode(segData.subarray(0, xmpHeader.length));
          if (head === xmpHeader) {
            const xml = utf8Decoder.decode(segData.subarray(xmpHeader.length));
            parseXmpXml(xml, out);
          }
        }
      }
    } else if (marker === 0xfe) {
      // COM comment segment
      const comment = utf8Decoder.decode(segData).replace(/\0+$/g, '').trim();
      if (comment) ingestCandidateText(comment, out);
    } else if ((marker === 0xc0 || marker === 0xc2) && segData.length >= 5) {
      // SOF0 / SOF2 dimensions
      out.height = (segData[1] << 8) | segData[2];
      out.width = (segData[3] << 8) | segData[4];
    }

    offset += segLen;
  }

  return out;
}

function parseWebpContainer(bytes: Uint8Array): RawContainerMetadata {
  const out: RawContainerMetadata = { textChunks: {}, extraTexts: [] };
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = readUint32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkSize);
    if (dataStart > bytes.length) break;

    const payload = bytes.subarray(dataStart, dataEnd);
    if (chunkId === 'EXIF') {
      parseTiffExifPayload(payload, out);
    } else if (chunkId === 'XMP ') {
      const xml = utf8Decoder.decode(payload);
      parseXmpXml(xml, out);
    } else if (chunkId === 'VP8X' && payload.length >= 10) {
      const wMinus1 = payload[4] | (payload[5] << 8) | (payload[6] << 16);
      const hMinus1 = payload[7] | (payload[8] << 8) | (payload[9] << 16);
      out.width = wMinus1 + 1;
      out.height = hMinus1 + 1;
    }

    // RIFF chunks are padded to even byte boundary
    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  return out;
}

// ============================================================================
// Structured Format Parsers: ComfyUI, A1111/Forge, NovelAI
// ============================================================================

function looksLikeComfyApiGraph(obj: unknown): obj is ComfyApiGraphLike {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const values = Object.values(obj as Record<string, unknown>);
  if (values.length === 0) return false;
  let validCount = 0;
  for (const v of values) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      typeof (v as { class_type?: unknown }).class_type === 'string' &&
      typeof (v as { inputs?: unknown }).inputs === 'object'
    ) {
      validCount += 1;
    }
  }
  return validCount > 0;
}

function parseComfyApiGraphMetadata(
  graph: ComfyApiGraphLike,
  fallbackWidth?: number,
  fallbackHeight?: number
): ExtractedImageMeta | null {
  const controls = detectComfyWorkflowControls(graph);

  const models: ExtractedImageModel[] = [];
  const seenModels = new Set<string>();
  for (const mNode of controls.modelNodes) {
    for (const field of mNode.fields) {
      const val = field.defaultValue.trim();
      if (!val || val.toLowerCase() === 'none') continue;
      const sig = `${field.role}:${val}`;
      if (seenModels.has(sig)) continue;
      seenModels.add(sig);
      models.push({
        name: val,
        role: field.role,
        nodeId: mNode.nodeId,
        inputKey: field.inputKey,
        classType: mNode.classType,
      });
    }
  }

  const primaryModelEntry =
    models.find((m) => m.role === 'checkpoint') ||
    models.find((m) => m.role === 'unet') ||
    models.find((m) => m.role === 'model') ||
    models[0];

  const loras: ExtractedImageLora[] = [];
  for (const lNode of controls.loraNodes) {
    if (lNode.kind === 'power_lora') {
      for (const slot of lNode.slots) {
        const name = slot.lora.trim();
        if (!slot.on || !name || name.toLowerCase() === 'none') continue;
        loras.push({
          name,
          strength: slot.strength,
          ...(slot.strengthTwo !== undefined ? { strengthClip: slot.strengthTwo } : {}),
          enabled: true,
        });
      }
    } else if (lNode.kind === 'stack_lora') {
      for (const slot of lNode.slots) {
        const name = slot.defaultLora.trim();
        if (!slot.defaultEnabled || !name || name.toLowerCase() === 'none') continue;
        loras.push({
          name,
          strength: slot.defaultStrength,
          ...(slot.defaultStrengthClip !== undefined
            ? { strengthClip: slot.defaultStrengthClip }
            : {}),
          enabled: true,
        });
      }
    } else if (lNode.kind === 'single_lora') {
      const name = lNode.defaultLora.trim();
      if (lNode.defaultEnabled && name && name.toLowerCase() !== 'none') {
        loras.push({
          name,
          strength: lNode.defaultStrength,
          ...(lNode.defaultStrengthClip !== undefined
            ? { strengthClip: lNode.defaultStrengthClip }
            : {}),
          enabled: true,
        });
      }
    }
  }

  const resolvePrimitiveNumber = (
    val: unknown,
    visited = new Set<string>(),
    depth = 0
  ): number | undefined => {
    if (depth > 8) return undefined;
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (!Array.isArray(val) || val.length === 0) return undefined;
    const nodeId = String(val[0]);
    if (visited.has(nodeId)) return undefined;
    visited.add(nodeId);
    const node = graph[nodeId];
    if (!node?.inputs) return undefined;
    for (const key of [
      'value',
      'number',
      'int',
      'float',
      'seed',
      'noise_seed',
      'steps',
      'cfg',
      'guidance',
      'width',
      'height',
    ]) {
      if (key in node.inputs) {
        const resolved = resolvePrimitiveNumber(node.inputs[key], visited, depth + 1);
        if (resolved !== undefined) return resolved;
      }
    }
    return undefined;
  };

  const resolvePrimitiveString = (
    val: unknown,
    visited = new Set<string>(),
    depth = 0
  ): string | undefined => {
    if (depth > 8) return undefined;
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (!Array.isArray(val) || val.length === 0) return undefined;
    const nodeId = String(val[0]);
    if (visited.has(nodeId)) return undefined;
    visited.add(nodeId);
    const node = graph[nodeId];
    if (!node?.inputs) return undefined;
    for (const key of ['sampler_name', 'scheduler', 'value', 'string', 'text']) {
      if (key in node.inputs) {
        const resolved = resolvePrimitiveString(node.inputs[key], visited, depth + 1);
        if (resolved) return resolved;
      }
    }
    return undefined;
  };

  const resolveNodeText = (
    ref: unknown,
    visited = new Set<string>(),
    depth = 0
  ): string => {
    if (depth > 12 || !Array.isArray(ref) || ref.length === 0) return '';
    const nodeId = String(ref[0]);
    if (visited.has(nodeId)) return '';
    visited.add(nodeId);
    const node = graph[nodeId];
    const inputs = node?.inputs;
    if (!inputs || typeof inputs !== 'object') return '';

    const directParts: string[] = [];
    for (const key of ['text', 'text_g', 'text_l', 'clip_l', 't5xxl', 'prompt', 'string', 'value']) {
      const val = inputs[key];
      if (typeof val === 'string' && val.trim()) {
        directParts.push(val.trim());
      } else if (Array.isArray(val)) {
        const nested = resolveNodeText(val, visited, depth + 1);
        if (nested) directParts.push(nested);
      }
    }
    if (directParts.length > 0) {
      return Array.from(new Set(directParts)).join(', ');
    }

    // String concatenation nodes (text_a / text_b / string_a / string_b)
    const concatParts: string[] = [];
    for (const key of ['text_a', 'text_b', 'string_a', 'string_b', 'part1', 'part2']) {
      const val = inputs[key];
      if (typeof val === 'string' && val.trim()) {
        concatParts.push(val.trim());
      } else if (Array.isArray(val)) {
        const nested = resolveNodeText(val, visited, depth + 1);
        if (nested) concatParts.push(nested);
      }
    }
    if (concatParts.length > 0) {
      return concatParts.join(', ');
    }

    for (const key of [
      'conditioning',
      'conditioning_1',
      'conditioning_2',
      'conditioning_to',
      'conditioning_from',
      'positive',
      'guider',
      'basic_guider',
      'cfg_guider',
    ]) {
      if (Array.isArray(inputs[key])) {
        const nested = resolveNodeText(inputs[key], visited, depth + 1);
        if (nested) return nested;
      }
    }
    return '';
  };

  let positive = '';
  let negative = '';
  let seed: number | undefined;
  let steps: number | undefined;
  let cfgScale: number | undefined;
  let sampler: string | undefined;
  let scheduler: string | undefined;
  let width: number | undefined;
  let height: number | undefined;

  const inspectSamplerAncestors = (ref: unknown, visited = new Set<string>(), depth = 0) => {
    if (depth > 8 || !Array.isArray(ref) || ref.length === 0) return;
    const nodeId = String(ref[0]);
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const node = graph[nodeId];
    if (!node?.inputs) return;
    const inputs = node.inputs;

    if (seed === undefined) {
      const rawSeed = resolvePrimitiveNumber(inputs.noise_seed ?? inputs.seed);
      if (rawSeed !== undefined && rawSeed >= 0) seed = Math.floor(rawSeed);
    }
    if (steps === undefined) {
      const rawSteps = resolvePrimitiveNumber(inputs.steps);
      if (rawSteps !== undefined && rawSteps > 0) steps = Math.round(rawSteps);
    }
    if (cfgScale === undefined) {
      const rawCfg = resolvePrimitiveNumber(inputs.cfg ?? inputs.guidance);
      if (rawCfg !== undefined && rawCfg >= 0) cfgScale = rawCfg;
    }
    if (!sampler) {
      sampler = resolvePrimitiveString(inputs.sampler_name);
    }
    if (!scheduler) {
      scheduler = resolvePrimitiveString(inputs.scheduler);
    }
    if (!positive && (inputs.positive || inputs.conditioning)) {
      positive = resolveNodeText(inputs.positive || inputs.conditioning);
    }
    if (!negative && inputs.negative) {
      negative = resolveNodeText(inputs.negative);
    }

    for (const key of ['noise', 'guider', 'sampler', 'sigmas', 'latent_image', 'samples', 'conditioning']) {
      if (Array.isArray(inputs[key])) {
        inspectSamplerAncestors(inputs[key], visited, depth + 1);
      }
    }
  };

  for (const node of Object.values(graph)) {
    const inputs = node?.inputs;
    if (!inputs || typeof inputs !== 'object') continue;
    const ct = (node.class_type || '').toLowerCase();

    if (
      ct.includes('sampler') ||
      ct.includes('guider') ||
      ct.includes('detailer') ||
      ('positive' in inputs && ('seed' in inputs || 'noise_seed' in inputs || 'steps' in inputs))
    ) {
      if (seed === undefined) {
        const s = resolvePrimitiveNumber(inputs.seed ?? inputs.noise_seed);
        if (s !== undefined && s >= 0) seed = Math.floor(s);
      }
      if (steps === undefined) {
        const st = resolvePrimitiveNumber(inputs.steps);
        if (st !== undefined && st > 0) steps = Math.round(st);
      }
      if (cfgScale === undefined) {
        const c = resolvePrimitiveNumber(inputs.cfg ?? inputs.guidance);
        if (c !== undefined && c >= 0) cfgScale = c;
      }
      if (!sampler) {
        sampler = resolvePrimitiveString(inputs.sampler_name);
      }
      if (!scheduler) {
        scheduler = resolvePrimitiveString(inputs.scheduler);
      }
      if (!positive && (inputs.positive || (ct.includes('guider') && inputs.conditioning))) {
        positive = resolveNodeText(inputs.positive || inputs.conditioning);
      }
      if (!negative && inputs.negative) {
        negative = resolveNodeText(inputs.negative);
      }
      for (const linkKey of ['noise', 'guider', 'sampler', 'sigmas', 'latent_image']) {
        if (Array.isArray(inputs[linkKey])) {
          inspectSamplerAncestors(inputs[linkKey]);
        }
      }
    }

    if (ct.includes('fluxguidance') && cfgScale === undefined) {
      const g = resolvePrimitiveNumber(inputs.guidance);
      if (g !== undefined && g >= 0) cfgScale = g;
    }

    if (
      (ct.includes('emptylatent') || ct.includes('emptysd3') || ct.includes('emptyflux')) &&
      (width === undefined || height === undefined)
    ) {
      const w = resolvePrimitiveNumber(inputs.width);
      const h = resolvePrimitiveNumber(inputs.height);
      if (w && w >= 64) width = Math.round(w);
      if (h && h >= 64) height = Math.round(h);
    }
  }

  // Fallback: first non-negative CLIPTextEncode node
  if (!positive) {
    for (const node of Object.values(graph)) {
      const ct = (node?.class_type || '').toLowerCase();
      const title = (node?._meta?.title || '').toLowerCase();
      if (!ct.includes('textencode') && !ct.includes('cliptext')) continue;
      if (title.includes('neg') || title.includes('부정')) continue;
      const txt = resolvePrimitiveString(node?.inputs?.text);
      if (txt) {
        positive = txt;
        break;
      }
    }
  }

  if (!positive && !primaryModelEntry && loras.length === 0) {
    return null;
  }

  return {
    hasMetadata: true,
    sourceFormat: 'comfyui',
    positivePrompt: positive,
    negativePrompt: negative,
    ...(primaryModelEntry ? { model: primaryModelEntry.name } : {}),
    models,
    loras,
    width: width ?? fallbackWidth,
    height: height ?? fallbackHeight,
    ...(steps !== undefined ? { steps } : {}),
    ...(cfgScale !== undefined ? { cfgScale } : {}),
    ...(sampler ? { sampler } : {}),
    ...(scheduler ? { scheduler } : {}),
    ...(seed !== undefined ? { seed } : {}),
  };
}

function parseComfyUiGraphFallback(
  rawWorkflow: string,
  fallbackWidth?: number,
  fallbackHeight?: number
): ExtractedImageMeta | null {
  try {
    const parsed = JSON.parse(rawWorkflow) as {
      nodes?: Array<{
        type?: string;
        title?: string;
        widgets_values?: unknown[];
      }>;
    };
    if (!parsed || !Array.isArray(parsed.nodes)) return null;

    const models: ExtractedImageModel[] = [];
    const loras: ExtractedImageLora[] = [];
    let positive = '';
    let negative = '';
    let steps: number | undefined;
    let cfgScale: number | undefined;
    let sampler: string | undefined;
    let scheduler: string | undefined;
    let seed: number | undefined;
    let width: number | undefined;
    let height: number | undefined;

    for (const node of parsed.nodes) {
      const type = (node.type || '').toLowerCase();
      const title = (node.title || '').toLowerCase();
      const wv = Array.isArray(node.widgets_values) ? node.widgets_values : [];

      if (type.includes('checkpointloader') && typeof wv[0] === 'string' && wv[0].trim()) {
        models.push({ name: wv[0].trim(), role: 'checkpoint', classType: node.type });
      } else if (type.includes('unetloader') && typeof wv[0] === 'string' && wv[0].trim()) {
        models.push({ name: wv[0].trim(), role: 'unet', classType: node.type });
      } else if (type.includes('vaeloader') && typeof wv[0] === 'string' && wv[0].trim()) {
        models.push({ name: wv[0].trim(), role: 'vae', classType: node.type });
      } else if (type.includes('loraloader') && typeof wv[0] === 'string' && wv[0].trim()) {
        const strength = typeof wv[1] === 'number' ? wv[1] : 1;
        const strengthClip = typeof wv[2] === 'number' ? wv[2] : undefined;
        if (strength !== 0 && wv[0].trim().toLowerCase() !== 'none') {
          loras.push({ name: wv[0].trim(), strength, strengthClip, enabled: true });
        }
      } else if (type.includes('power lora loader')) {
        for (const item of wv) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const slot = item as { on?: unknown; lora?: unknown; strength?: unknown; strengthTwo?: unknown };
            if (slot.on && typeof slot.lora === 'string' && slot.lora.trim() && slot.lora !== 'None') {
              loras.push({
                name: slot.lora.trim(),
                strength: typeof slot.strength === 'number' ? slot.strength : 1,
                ...(typeof slot.strengthTwo === 'number' ? { strengthClip: slot.strengthTwo } : {}),
                enabled: true,
              });
            }
          }
        }
      } else if (type.includes('cliptextencode') && typeof wv[0] === 'string' && wv[0].trim()) {
        if (title.includes('neg') || title.includes('부정')) {
          if (!negative) negative = wv[0].trim();
        } else if (!positive) {
          positive = wv[0].trim();
        }
      } else if (type.includes('ksampler') && wv.length >= 6) {
        if (typeof wv[0] === 'number' && seed === undefined) seed = Math.floor(wv[0]);
        for (const val of wv) {
          if (typeof val === 'number' && val > 0 && val <= 150 && Number.isInteger(val) && steps === undefined) {
            steps = val;
          }
        }
        if (typeof wv[3] === 'number' && cfgScale === undefined) cfgScale = wv[3];
        if (typeof wv[4] === 'string' && !sampler) sampler = wv[4];
        if (typeof wv[5] === 'string' && !scheduler) scheduler = wv[5];
      } else if (type.includes('emptylatent') && typeof wv[0] === 'number' && typeof wv[1] === 'number') {
        width = Math.round(wv[0]);
        height = Math.round(wv[1]);
      }
    }

    const primaryModel = models.find((m) => m.role === 'checkpoint' || m.role === 'unet') || models[0];
    if (!positive && !primaryModel && loras.length === 0) return null;

    return {
      hasMetadata: true,
      sourceFormat: 'comfyui',
      positivePrompt: positive,
      negativePrompt: negative,
      ...(primaryModel ? { model: primaryModel.name } : {}),
      models,
      loras,
      width: width ?? fallbackWidth,
      height: height ?? fallbackHeight,
      ...(steps !== undefined ? { steps } : {}),
      ...(cfgScale !== undefined ? { cfgScale } : {}),
      ...(sampler ? { sampler } : {}),
      ...(scheduler ? { scheduler } : {}),
      ...(seed !== undefined ? { seed } : {}),
    };
  } catch {
    return null;
  }
}

function stripLoraTagsFromPrompt(prompt: string): string {
  return prompt
    .replace(/<lora:[^>]+>/gi, '')
    .replace(/\s*,\s*(?:,\s*)+/g, ', ')
    .replace(/^\s*,\s*|\s*,\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseA1111Parameters(
  rawParameters: string,
  fallbackWidth?: number,
  fallbackHeight?: number
): ExtractedImageMeta | null {
  const raw = rawParameters.trim();
  if (!raw) return null;

  const paramMatch =
    /\r?\n(?=(?:Steps|Sampler|Schedule type|CFG scale|Distilled CFG Scale|Seed|Size|Model|Model hash|Lora hashes):)/i.exec(
      raw
    );
  const header = paramMatch ? raw.slice(0, paramMatch.index) : raw;
  const paramTail = paramMatch ? raw.slice(paramMatch.index).trim() : '';

  const negMatch = /(?:^|\r?\n)Negative prompt:\s*/i.exec(header);
  const rawPositive = (negMatch ? header.slice(0, negMatch.index) : header).trim();
  const negative = negMatch
    ? header.slice(negMatch.index + negMatch[0].length).trim()
    : '';

  if (!rawPositive && !paramTail) return null;

  // Parse inline `<lora:name:weight>` or `<lora:name:modelWt:clipWt>`
  const loras: ExtractedImageLora[] = [];
  const loraIndexByKey = new Map<string, number>();
  const loraTagRe = /<lora:([^:>]+):(-?\d+(?:\.\d+)?)(?::(-?\d+(?:\.\d+)?))?>/gi;
  let m: RegExpExecArray | null;
  while ((m = loraTagRe.exec(rawPositive)) !== null) {
    const name = m[1].trim();
    const strength = Number(m[2]);
    const strengthClip = m[3] !== undefined ? Number(m[3]) : undefined;
    if (!name) continue;
    const key = name.toLowerCase();
    const entry: ExtractedImageLora = {
      name,
      strength: Number.isFinite(strength) ? strength : 1,
      ...(strengthClip !== undefined && Number.isFinite(strengthClip)
        ? { strengthClip }
        : {}),
      enabled: strength !== 0,
    };
    const existingIdx = loraIndexByKey.get(key);
    if (existingIdx !== undefined) {
      loras[existingIdx] = entry;
    } else {
      loraIndexByKey.set(key, loras.length);
      loras.push(entry);
    }
  }

  // Parse `Lora hashes: "name1: hash1, name2: hash2"` or `Hashes: {"lora:name": "hash"}`
  const loraHashesMatch = /\bLora hashes:\s*"([^"]+)"/i.exec(paramTail);
  if (loraHashesMatch) {
    for (const part of loraHashesMatch[1].split(',')) {
      const colonIdx = part.indexOf(':');
      if (colonIdx <= 0) continue;
      const name = part.slice(0, colonIdx).trim();
      const hash = part.slice(colonIdx + 1).trim();
      if (!name) continue;
      const existingIdx = loraIndexByKey.get(name.toLowerCase());
      if (existingIdx !== undefined) {
        loras[existingIdx].hash = hash;
      } else {
        loraIndexByKey.set(name.toLowerCase(), loras.length);
        loras.push({ name, strength: 1, enabled: true, hash });
      }
    }
  }

  const hashesJsonMatch = /\bHashes:\s*(\{[^}]+\})/i.exec(paramTail);
  if (hashesJsonMatch) {
    try {
      const parsedHashes = JSON.parse(hashesJsonMatch[1]) as Record<string, string>;
      for (const [k, v] of Object.entries(parsedHashes)) {
        if (!/^lora:/i.test(k)) continue;
        const name = k.replace(/^lora:/i, '').trim();
        if (!name) continue;
        const existingIdx = loraIndexByKey.get(name.toLowerCase());
        if (existingIdx !== undefined) {
          loras[existingIdx].hash = loras[existingIdx].hash || String(v);
        } else {
          loraIndexByKey.set(name.toLowerCase(), loras.length);
          loras.push({ name, strength: 1, enabled: true, hash: String(v) });
        }
      }
    } catch {
      // Ignore malformed Hashes JSON
    }
  }

  const pickTailField = (label: string): string | undefined => {
    const re = new RegExp(`(?:^|,\\s*|\\n)${label}:\\s*([^,\\r\\n]+)`, 'i');
    const match = re.exec(paramTail);
    return match?.[1]?.trim() || undefined;
  };

  const stepsStr = pickTailField('Steps');
  const sampler = pickTailField('Sampler');
  const scheduler = pickTailField('Schedule type') || pickTailField('Scheduler');
  const cfgStr = pickTailField('CFG scale');
  const seedStr = pickTailField('Seed');
  const sizeStr = pickTailField('Size');
  const model = pickTailField('Model');

  const steps = stepsStr && Number.isFinite(Number(stepsStr)) ? Math.round(Number(stepsStr)) : undefined;
  const cfgScale = cfgStr && Number.isFinite(Number(cfgStr)) ? Number(cfgStr) : undefined;
  const seed = seedStr && Number.isFinite(Number(seedStr)) && Number(seedStr) >= 0 ? Math.floor(Number(seedStr)) : undefined;

  let width = fallbackWidth;
  let height = fallbackHeight;
  if (sizeStr) {
    const sizeMatch = /^(\d+)\s*x\s*(\d+)$/i.exec(sizeStr);
    if (sizeMatch) {
      width = Number(sizeMatch[1]);
      height = Number(sizeMatch[2]);
    }
  }

  const cleanPositive = stripLoraTagsFromPrompt(rawPositive);
  const models: ExtractedImageModel[] = model
    ? [{ name: model, role: 'checkpoint' }]
    : [];

  return {
    hasMetadata: true,
    sourceFormat: 'a1111',
    positivePrompt: cleanPositive || rawPositive,
    ...(rawPositive && rawPositive !== cleanPositive ? { rawPositivePrompt: rawPositive } : {}),
    negativePrompt: negative,
    ...(model ? { model } : {}),
    models,
    loras,
    ...(width && width > 0 ? { width } : {}),
    ...(height && height > 0 ? { height } : {}),
    ...(steps !== undefined ? { steps } : {}),
    ...(cfgScale !== undefined ? { cfgScale } : {}),
    ...(sampler ? { sampler } : {}),
    ...(scheduler ? { scheduler } : {}),
    ...(seed !== undefined ? { seed } : {}),
  };
}

function parseNovelAiMetadata(
  textChunks: Record<string, string>,
  fallbackWidth?: number,
  fallbackHeight?: number
): ExtractedImageMeta | null {
  const desc = (textChunks.description || '').trim();
  let commentObj: Record<string, unknown> | null = null;
  if (textChunks.comment) {
    try {
      const parsed = JSON.parse(textChunks.comment);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        commentObj = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed NovelAI Comment JSON
    }
  }

  if (!desc && !commentObj) return null;

  const v4Pos = (commentObj?.v4_prompt as { caption?: { base_caption?: string } } | undefined)
    ?.caption?.base_caption;
  const v4Neg = (
    commentObj?.v4_negative_prompt as { caption?: { base_caption?: string } } | undefined
  )?.caption?.base_caption;

  const positive =
    desc ||
    (typeof commentObj?.prompt === 'string' ? commentObj.prompt.trim() : '') ||
    (typeof v4Pos === 'string' ? v4Pos.trim() : '');
  const negative =
    (typeof commentObj?.uc === 'string' ? commentObj.uc.trim() : '') ||
    (typeof v4Neg === 'string' ? v4Neg.trim() : '');

  if (!positive) return null;

  const model =
    (typeof commentObj?.model === 'string' && commentObj.model.trim()) ||
    textChunks.source?.trim() ||
    textChunks.software?.trim() ||
    undefined;

  const steps =
    typeof commentObj?.steps === 'number' && Number.isFinite(commentObj.steps)
      ? Math.round(commentObj.steps)
      : undefined;
  const cfgScale =
    typeof commentObj?.scale === 'number' && Number.isFinite(commentObj.scale)
      ? commentObj.scale
      : undefined;
  const sampler =
    typeof commentObj?.sampler === 'string' && commentObj.sampler.trim()
      ? commentObj.sampler.trim()
      : undefined;
  const scheduler =
    typeof commentObj?.noise_schedule === 'string' && commentObj.noise_schedule.trim()
      ? commentObj.noise_schedule.trim()
      : undefined;
  const seed =
    typeof commentObj?.seed === 'number' &&
    Number.isFinite(commentObj.seed) &&
    commentObj.seed >= 0
      ? Math.floor(commentObj.seed)
      : undefined;
  const width =
    typeof commentObj?.width === 'number' && commentObj.width > 0
      ? Math.round(commentObj.width)
      : fallbackWidth;
  const height =
    typeof commentObj?.height === 'number' && commentObj.height > 0
      ? Math.round(commentObj.height)
      : fallbackHeight;

  return {
    hasMetadata: true,
    sourceFormat: 'novelai',
    positivePrompt: positive,
    negativePrompt: negative,
    ...(model ? { model } : {}),
    models: model ? [{ name: model, role: 'model' }] : [],
    loras: [],
    ...(width && width > 0 ? { width } : {}),
    ...(height && height > 0 ? { height } : {}),
    ...(steps !== undefined ? { steps } : {}),
    ...(cfgScale !== undefined ? { cfgScale } : {}),
    ...(sampler ? { sampler } : {}),
    ...(scheduler ? { scheduler } : {}),
    ...(seed !== undefined ? { seed } : {}),
  };
}

function resolveStructuredMetadata(container: RawContainerMetadata): ExtractedImageMeta {
  const { textChunks, extraTexts, width, height } = container;

  // 1. ComfyUI `prompt` API graph JSON
  if (textChunks.prompt) {
    try {
      const parsed = JSON.parse(textChunks.prompt) as unknown;
      const candidateGraph =
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (parsed as { prompt?: unknown }).prompt &&
        looksLikeComfyApiGraph((parsed as { prompt?: unknown }).prompt)
          ? ((parsed as { prompt: ComfyApiGraphLike }).prompt)
          : looksLikeComfyApiGraph(parsed)
            ? parsed
            : null;
      if (candidateGraph) {
        const meta = parseComfyApiGraphMetadata(candidateGraph, width, height);
        if (meta) return meta;
      }
    } catch {
      // Ignore malformed ComfyUI prompt JSON
    }
  }

  // 2. A1111 / Forge / Nightmare `parameters`
  if (textChunks.parameters) {
    const meta = parseA1111Parameters(textChunks.parameters, width, height);
    if (meta) return meta;
  }

  // 3. NovelAI `Description` / `Comment`
  if (textChunks.description || textChunks.comment) {
    const meta = parseNovelAiMetadata(textChunks, width, height);
    if (meta) return meta;
  }

  // 4. ComfyUI `workflow` LiteGraph UI JSON fallback
  if (textChunks.workflow) {
    const meta = parseComfyUiGraphFallback(textChunks.workflow, width, height);
    if (meta) return meta;
  }

  // 5. Fallback scan across any EXIF/XMP extra texts
  for (const txt of extraTexts) {
    if (txt.startsWith('{')) {
      try {
        const obj = JSON.parse(txt) as unknown;
        if (looksLikeComfyApiGraph(obj)) {
          const meta = parseComfyApiGraphMetadata(obj, width, height);
          if (meta) return meta;
        }
      } catch {
        // Ignore
      }
    }
    if (/(?:Steps|Sampler|CFG scale|Negative prompt):/i.test(txt)) {
      const meta = parseA1111Parameters(txt, width, height);
      if (meta) return meta;
    }
  }

  return createEmptyMeta(width, height);
}

// ============================================================================
// Public API
// ============================================================================

export function extractImageMetadataFromBytes(bytes: Uint8Array): ExtractedImageMeta {
  try {
    if (isPngBytes(bytes)) {
      return resolveStructuredMetadata(parsePngContainer(bytes));
    }
    if (isJpegBytes(bytes)) {
      return resolveStructuredMetadata(parseJpegContainer(bytes));
    }
    if (isWebpBytes(bytes)) {
      return resolveStructuredMetadata(parseWebpContainer(bytes));
    }
    return createEmptyMeta();
  } catch {
    return createEmptyMeta();
  }
}

export function extractImageMetadataFromDataUrl(dataUrl?: string): ExtractedImageMeta | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const bytes = decodeBase64DataUrlBytes(dataUrl);
  if (!bytes) return null;
  return extractImageMetadataFromBytes(bytes);
}

export async function extractImageMetadata(
  input: File | Blob | ArrayBuffer | Uint8Array | string
): Promise<ExtractedImageMeta> {
  try {
    if (typeof input === 'string') {
      return extractImageMetadataFromDataUrl(input) || createEmptyMeta();
    }
    if (input instanceof Uint8Array) {
      return extractImageMetadataFromBytes(input);
    }
    if (input instanceof ArrayBuffer) {
      return extractImageMetadataFromBytes(new Uint8Array(input));
    }
    if (typeof Blob !== 'undefined' && input instanceof Blob) {
      const buf = await input.arrayBuffer();
      return extractImageMetadataFromBytes(new Uint8Array(buf));
    }
    return createEmptyMeta();
  } catch {
    return createEmptyMeta();
  }
}

export function buildExtractedMetaFromGalleryItem(
  item?: Partial<GeneratedImageItem> | null
): ExtractedImageMeta {
  if (!item) return createEmptyMeta();

  const binaryMeta = extractImageMetadataFromDataUrl(item.dataUrl);
  const rawPrompt = (item.prompt || '').trim();
  const rawNegative = (item.negativePrompt || '').trim();
  const hasStructuredItemPrompt = !isPlaceholderOrFilenamePrompt(rawPrompt, item.fileName);

  if (binaryMeta?.hasMetadata) {
    if (hasStructuredItemPrompt && !binaryMeta.positivePrompt) {
      return {
        ...binaryMeta,
        positivePrompt: rawPrompt,
        negativePrompt: binaryMeta.negativePrompt || rawNegative,
      };
    }
    return binaryMeta;
  }

  if (!hasStructuredItemPrompt) {
    return createEmptyMeta(item.width, item.height);
  }

  // Parse `<lora:name:wt>` tokens if the saved prompt came from A1111/Forge/SDAPI
  const parsedFromPrompt = parseA1111Parameters(rawPrompt, item.width, item.height);
  const loras = parsedFromPrompt?.loras || [];
  const cleanPositive = parsedFromPrompt?.positivePrompt || rawPrompt;
  const modelName = (item.model || '').trim();
  const isGenericModel =
    !modelName ||
    modelName === '가져온 이미지' ||
    modelName === '가져온 영상';

  const sourceFormat: ExtractedImageSourceFormat =
    item.backend === 'comfyui'
      ? 'comfyui'
      : item.backend === 'novelai'
        ? 'novelai'
        : 'a1111';

  return {
    hasMetadata: true,
    sourceFormat,
    positivePrompt: cleanPositive,
    ...(rawPrompt !== cleanPositive ? { rawPositivePrompt: rawPrompt } : {}),
    negativePrompt: rawNegative,
    ...(!isGenericModel ? { model: modelName } : {}),
    models: !isGenericModel ? [{ name: modelName, role: 'model' }] : [],
    loras,
    ...(item.width && item.width > 0 ? { width: item.width } : {}),
    ...(item.height && item.height > 0 ? { height: item.height } : {}),
    ...(item.steps && item.steps > 0 ? { steps: item.steps } : {}),
    ...(item.cfgScale && item.cfgScale > 0 ? { cfgScale: item.cfgScale } : {}),
    ...(item.sampler && item.sampler !== 'import' ? { sampler: item.sampler } : {}),
    ...(typeof item.seed === 'number' && Number.isFinite(item.seed) && item.seed > 0
      ? { seed: Math.floor(item.seed) }
      : {}),
  };
}
