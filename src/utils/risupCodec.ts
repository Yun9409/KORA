import { Decompress, Gunzip, Inflate, Unzlib, decompressSync, gunzipSync, inflateSync, unzlibSync } from 'fflate';
import type { PresetToggle } from '../types/studio';

/**
 * Exact 256-byte RPack decode substitution table from PocketRisu / RisuAI
 * (bytes 256..512 of rpack_map.bin)
 */
export const RPACK_DECODE_MAP = new Uint8Array([
  44, 247, 132, 139, 201, 101, 251, 182, 159, 174, 179, 3, 45, 1, 105, 116,
  31, 228, 163, 236, 238, 92, 52, 33, 147, 74, 15, 106, 226, 98, 2, 158,
  34, 156, 253, 60, 252, 113, 199, 198, 173, 89, 103, 5, 112, 109, 138, 68,
  18, 250, 36, 134, 95, 175, 209, 122, 71, 206, 254, 80, 99, 221, 81, 6,
  111, 24, 224, 82, 168, 9, 157, 86, 115, 76, 184, 83, 108, 195, 160, 14,
  25, 207, 62, 13, 126, 7, 50, 104, 70, 234, 72, 249, 153, 46, 171, 164,
  73, 32, 94, 85, 53, 56, 12, 188, 211, 177, 88, 22, 121, 40, 10, 26,
  225, 242, 205, 196, 57, 219, 162, 186, 96, 114, 118, 125, 149, 239, 127, 200,
  192, 222, 55, 148, 191, 181, 20, 129, 146, 37, 69, 172, 231, 245, 102, 167,
  43, 54, 90, 193, 19, 227, 75, 58, 232, 141, 131, 27, 124, 39, 176, 154,
  66, 235, 135, 170, 220, 84, 142, 120, 38, 210, 87, 41, 212, 183, 248, 47,
  143, 137, 117, 240, 65, 119, 194, 30, 255, 216, 21, 17, 229, 4, 151, 23,
  243, 49, 208, 155, 0, 215, 202, 180, 79, 42, 59, 217, 178, 107, 218, 93,
  161, 63, 48, 97, 189, 145, 61, 78, 230, 223, 190, 77, 130, 140, 29, 35,
  16, 152, 100, 244, 133, 51, 123, 144, 67, 187, 169, 136, 241, 214, 165, 28,
  246, 204, 110, 185, 91, 11, 150, 237, 213, 233, 197, 203, 8, 166, 128, 64,
]);

export function decodeRPack(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = RPACK_DECODE_MAP[bytes[i]];
  }
  return out;
}

/**
 * Self-contained MsgPack decoder matching RisuAI / PocketRisu / GachaSwipe Module 9
 */
export function decodeMsgpack(bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  let o = 0;

  const need = (n: number) => {
    if (o + n > bytes.length) {
      throw new Error('MsgPack unexpected EOF');
    }
  };

  const readStr = (len: number): string => {
    need(len);
    const s = decoder.decode(bytes.subarray(o, o + len));
    o += len;
    return s;
  };

  const readBin = (len: number): Uint8Array => {
    need(len);
    const b = bytes.slice(o, o + len);
    o += len;
    return b;
  };

  const MAX_MSGPACK_DEPTH = 64;

  const readArr = (len: number, depth: number): unknown[] => {
    if (len < 0 || len > bytes.length - o) {
      throw new Error('MsgPack array length exceeds buffer');
    }
    const arr: unknown[] = new Array(len);
    for (let i = 0; i < len; i++) arr[i] = read(depth + 1);
    return arr;
  };

  const readMap = (len: number, depth: number): Record<string, unknown> => {
    if (len < 0 || len * 2 > bytes.length - o) {
      throw new Error('MsgPack map length exceeds buffer');
    }
    const m: Record<string, unknown> = {};
    for (let i = 0; i < len; i++) {
      const k = read(depth + 1);
      const keyStr =
        typeof k === 'string' || typeof k === 'number' ? String(k) : JSON.stringify(k);
      const val = read(depth + 1);
      if (keyStr === '__proto__' || keyStr === 'constructor' || keyStr === 'prototype') {
        continue;
      }
      m[keyStr] = val;
    }
    return m;
  };

  function read(depth = 0): unknown {
    if (depth > MAX_MSGPACK_DEPTH) {
      throw new Error('MsgPack maximum nesting depth exceeded');
    }
    need(1);
    const b = bytes[o++];
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 256;
    if ((b & 0xf0) === 0x80) return readMap(b & 0x0f, depth);
    if ((b & 0xf0) === 0x90) return readArr(b & 0x0f, depth);
    if ((b & 0xe0) === 0xa0) return readStr(b & 0x1f);

    switch (b) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4: {
        need(1);
        return readBin(bytes[o++]);
      }
      case 0xc5: {
        need(2);
        const l = view.getUint16(o, false);
        o += 2;
        return readBin(l);
      }
      case 0xc6: {
        need(4);
        const l = view.getUint32(o, false);
        o += 4;
        return readBin(l);
      }
      case 0xc7: {
        need(2);
        const l = bytes[o++];
        o += 1;
        return readBin(l);
      }
      case 0xc8: {
        need(3);
        const l = view.getUint16(o, false);
        o += 3;
        return readBin(l);
      }
      case 0xc9: {
        need(5);
        const l = view.getUint32(o, false);
        o += 5;
        return readBin(l);
      }
      case 0xca: {
        need(4);
        const v = view.getFloat32(o, false);
        o += 4;
        return v;
      }
      case 0xcb: {
        need(8);
        const v = view.getFloat64(o, false);
        o += 8;
        return v;
      }
      case 0xcc: {
        need(1);
        return bytes[o++];
      }
      case 0xcd: {
        need(2);
        const v = view.getUint16(o, false);
        o += 2;
        return v;
      }
      case 0xce: {
        need(4);
        const v = view.getUint32(o, false);
        o += 4;
        return v;
      }
      case 0xcf: {
        need(8);
        const hi = view.getUint32(o, false);
        const lo = view.getUint32(o + 4, false);
        o += 8;
        return hi * 4294967296 + lo;
      }
      case 0xd0: {
        need(1);
        const v = view.getInt8(o);
        o += 1;
        return v;
      }
      case 0xd1: {
        need(2);
        const v = view.getInt16(o, false);
        o += 2;
        return v;
      }
      case 0xd2: {
        need(4);
        const v = view.getInt32(o, false);
        o += 4;
        return v;
      }
      case 0xd3: {
        need(8);
        const hi = view.getInt32(o, false);
        const lo = view.getUint32(o + 4, false);
        o += 8;
        return hi * 4294967296 + lo;
      }
      case 0xd4: {
        need(1);
        o += 1;
        return readBin(1);
      }
      case 0xd5: {
        need(1);
        o += 1;
        return readBin(2);
      }
      case 0xd6: {
        need(1);
        o += 1;
        return readBin(4);
      }
      case 0xd7: {
        need(1);
        o += 1;
        return readBin(8);
      }
      case 0xd8: {
        need(1);
        o += 1;
        return readBin(16);
      }
      case 0xd9: {
        need(1);
        return readStr(bytes[o++]);
      }
      case 0xda: {
        need(2);
        const l = view.getUint16(o, false);
        o += 2;
        return readStr(l);
      }
      case 0xdb: {
        need(4);
        const l = view.getUint32(o, false);
        o += 4;
        return readStr(l);
      }
      case 0xdc: {
        need(2);
        const l = view.getUint16(o, false);
        o += 2;
        return readArr(l, depth);
      }
      case 0xdd: {
        need(4);
        const l = view.getUint32(o, false);
        o += 4;
        return readArr(l, depth);
      }
      case 0xde: {
        need(2);
        const l = view.getUint16(o, false);
        o += 2;
        return readMap(l, depth);
      }
      case 0xdf: {
        need(4);
        const l = view.getUint32(o, false);
        o += 4;
        return readMap(l, depth);
      }
      default:
        throw new Error(`Unsupported MsgPack byte 0x${b.toString(16)}`);
    }
  }

  return read();
}

/**
 * Decrypts RisuAI `.risup` / `.risupreset` AES-GCM inner payload
 * Key = SHA-256('risupreset'), IV = 12 zero bytes (matches PocketRisu `decryptBuffer`)
 */
export async function decryptRisuAesGcm(cipherBytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto를 사용할 수 없는 환경입니다.');
  }
  const keyBytes = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode('risupreset')
  );
  const cryptoKey = await subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const iv = new Uint8Array(12);
  const copy = new Uint8Array(cipherBytes.byteLength);
  copy.set(cipherBytes);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, copy);
  return new Uint8Array(plain);
}

function toUint8Array(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v) && v.every((n) => typeof n === 'number')) {
    return new Uint8Array(v);
  }
  if (v && typeof v === 'object') {
    const rec = v as Record<string, unknown>;
    const keys = Object.keys(rec);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      const out = new Uint8Array(keys.length);
      for (let i = 0; i < keys.length; i++) {
        out[i] = Number(rec[String(i)] || 0);
      }
      return out;
    }
  }
  return null;
}

const MAX_RISUP_DECOMP_BYTES = 16 * 1024 * 1024;
const RISUP_STREAM_SLICE_BYTES = 1024;

export class RisupDecompLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RisupDecompLimitError';
  }
}

function runBoundedStream(
  createStream: (onData: (chunk: Uint8Array) => void) => { push: (data: Uint8Array, final?: boolean) => void },
  bytes: Uint8Array
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = createStream((chunk) => {
    total += chunk.length;
    if (total > MAX_RISUP_DECOMP_BYTES) {
      throw new RisupDecompLimitError('프리셋 압축 해제 크기가 허용 한도를 초과했습니다.');
    }
    chunks.push(chunk);
  });
  for (let off = 0; off < bytes.length; off += RISUP_STREAM_SLICE_BYTES) {
    const end = Math.min(off + RISUP_STREAM_SLICE_BYTES, bytes.length);
    stream.push(bytes.subarray(off, end), end >= bytes.length);
  }
  if (bytes.length === 0) {
    stream.push(bytes, true);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function tryDecompress(bytes: Uint8Array): Uint8Array[] {
  const candidates: Uint8Array[] = [];
  const attempts: Array<() => Uint8Array> = [
    () => runBoundedStream((cb) => new Decompress((c) => cb(c)), bytes),
    () => runBoundedStream((cb) => new Unzlib((c) => cb(c)), bytes),
    () => runBoundedStream((cb) => new Gunzip((c) => cb(c)), bytes),
    () => runBoundedStream((cb) => new Inflate((c) => cb(c)), bytes),
  ];
  for (const fn of attempts) {
    try {
      const out = fn();
      if (out && out.length > 0) {
        candidates.push(out);
        break;
      }
    } catch (err) {
      if (err instanceof RisupDecompLimitError) {
        throw err;
      }
      // Try next decompression format
    }
  }
  if (bytes.length <= MAX_RISUP_DECOMP_BYTES) {
    candidates.push(bytes);
  }
  return candidates;
}

function tryDecodeObject(bytes: Uint8Array): Record<string, unknown> | null {
  // Try UTF-8 JSON first if it looks like JSON
  const firstNonSpace = bytes.find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09);
  if (firstNonSpace === 0x7b) {
    try {
      const obj = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return obj as Record<string, unknown>;
      }
    } catch {
      // Fall through to MsgPack
    }
  }
  try {
    const decoded = decodeMsgpack(bytes);
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      return decoded as Record<string, unknown>;
    }
  } catch {
    // Not MsgPack
  }
  return null;
}

/**
 * Decodes real RisuAI `.risup` and `.risupreset` containers:
 *   `.risup`      : RPack -> decompress (fflate) -> outer MsgPack -> AES-GCM('risupreset') -> inner MsgPack/JSON
 *   `.risupreset` : decompress (fflate) -> outer MsgPack -> AES-GCM('risupreset') -> inner MsgPack/JSON
 */
export async function decodeRisupContainer(
  rawBytes: Uint8Array,
  preferRPack: boolean
): Promise<Record<string, unknown> | null> {
  const byteVariants: Uint8Array[] = preferRPack
    ? [decodeRPack(rawBytes), rawBytes]
    : [rawBytes, decodeRPack(rawBytes)];

  for (const variant of byteVariants) {
    const decompressedList = tryDecompress(variant);
    for (const payload of decompressedList) {
      const outer = tryDecodeObject(payload);
      if (!outer) continue;

      // Case 1: Encrypted RisuAI preset wrapper `{ presetVersion: 2, type: 'preset', preset: <Uint8Array> }`
      const cipherField = outer.preset ?? outer.pres;
      const cipherBytes = toUint8Array(cipherField);
      if (cipherBytes && cipherBytes.length >= 16) {
        try {
          const decrypted = await decryptRisuAesGcm(cipherBytes);
          const innerCandidates = tryDecompress(decrypted);
          for (const innerPayload of innerCandidates) {
            const innerObj = tryDecodeObject(innerPayload);
            if (innerObj) return innerObj;
          }
        } catch (err) {
          if (err instanceof RisupDecompLimitError) {
            throw err;
          }
          // If decryption failed, maybe it's an unencrypted MsgPack blob
          const unencrypted = tryDecodeObject(cipherBytes);
          if (unencrypted) return unencrypted;
        }
      }

      // Case 2: Outer object is already a decrypted preset object (has name / promptTemplate / customPromptTemplateToggle / mainPrompt)
      if (
        typeof outer.customPromptTemplateToggle === 'string' ||
        Array.isArray(outer.promptTemplate) ||
        Array.isArray(outer.prompts) ||
        typeof outer.mainPrompt === 'string' ||
        typeof outer.name === 'string'
      ) {
        return outer;
      }
    }
  }

  return null;
}

export function isZeroNoneOptionLabel(label: string): boolean {
  const s = String(label || '').trim().toLowerCase();
  return (
    s === '없음' ||
    s === '사용 안 함' ||
    s === '사용안함' ||
    s === '비활성화' ||
    s === '비활성' ||
    s === '끄기' ||
    s === 'off' ||
    s === 'none' ||
    s === 'disabled' ||
    s === '기본값' ||
    s === 'default' ||
    s === '-' ||
    s.startsWith('off') ||
    s.startsWith('none') ||
    s.startsWith('끄기') ||
    s.startsWith('사용 안') ||
    s.startsWith('미사용')
  );
}

export function parseMultiSelectIndices(val: string, optCount: number): string[] {
  return String(val || '0')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => {
      if (s === '') return false;
      const n = Number(s);
      return Number.isInteger(n) && n >= 0 && n < optCount;
    });
}

export function toggleMultiSelectIndex(
  currentValue: string,
  clickedIdxRaw: string | number,
  options: string[]
): string {
  const clickedIdx = String(clickedIdxRaw);
  const zeroIsNone = options.length > 0 && isZeroNoneOptionLabel(options[0]);
  const current = parseMultiSelectIndices(currentValue, options.length);

  if (zeroIsNone && clickedIdx === '0') {
    return '0';
  }
  const filtered = current.filter((x) => (zeroIsNone ? x !== '0' : true));
  const pos = filtered.indexOf(clickedIdx);
  if (pos !== -1) {
    filtered.splice(pos, 1);
  } else {
    filtered.push(clickedIdx);
  }
  filtered.sort((a, b) => Number(a) - Number(b));
  return filtered.length > 0 ? filtered.join(',') : '0';
}

/**
 * Parses RisuAI `customPromptTemplateToggle` / `customModuleToggle` line specifications
 * into rich typed PresetToggle controls (matching GachaSwipe Module 9):
 *   =Group Title=group ... ==groupend
 *   =Section Title=divider
 *   =Note=caption
 *   key=Label=select=Opt0,Opt1,Opt2
 *   key=Label=text=default
 *   key=Label=number
 *   key=Label (boolean switch)
 */
export function parseRisuCustomToggles(
  rawStr: string,
  savedValues: Record<string, string> = {},
  idPrefix = 'tgl'
): { toggles: PresetToggle[]; initialValues: Record<string, string> } {
  const toggles: PresetToggle[] = [];
  const initialValues: Record<string, string> = { ...savedValues };
  if (typeof rawStr !== 'string' || !rawStr.trim()) {
    return { toggles, initialValues };
  }

  let currentGroup = '기본 설정';
  const lines = rawStr.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;

    const parts = line.split('=');
    const k = (parts[0] || '').trim();
    const label = (parts[1] || k).trim();
    const type = (parts[2] || '').trim().toLowerCase();
    const optRaw = parts.slice(3).join('=').trim();

    if (type === 'groupend' || k === 'groupend' || label.toLowerCase() === 'groupend') {
      currentGroup = '기본 설정';
      continue;
    }

    if (type === 'group' || type === 'divider') {
      const sectionLabel = label || k || '섹션';
      if (type === 'group') currentGroup = sectionLabel;
      toggles.push({
        id: `${idPrefix}-div-${i}`,
        key: k || `__div_${i}`,
        label: sectionLabel,
        group: sectionLabel,
        enabled: true,
        promptSnippet: '',
        kind: type === 'group' ? 'group' : 'divider',
      });
      continue;
    }

    if (type === 'caption') {
      toggles.push({
        id: `${idPrefix}-cap-${i}`,
        key: k || `__cap_${i}`,
        label: label || optRaw || '안내',
        group: currentGroup,
        enabled: true,
        promptSnippet: optRaw || label,
        kind: 'caption',
      });
      continue;
    }

    if (!k) continue;

    if (
      type === 'select' ||
      type === 'dropdown' ||
      type === 'multiselect' ||
      type === 'multi' ||
      type === 'checkbox' ||
      type === 'check'
    ) {
      const opts = optRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const cur = savedValues[k] !== undefined ? String(savedValues[k]) : '0';
      const hasPlusOpt = opts.some((o) => o.startsWith('+') || o.startsWith('＋'));
      const isExplicitMulti =
        type === 'multiselect' ||
        type === 'multi' ||
        type === 'checkbox' ||
        type === 'check';

      initialValues[k] = cur;
      const selectedIdx = Number(cur.split(',')[0]);
      const selectedLabel =
        Number.isFinite(selectedIdx) && opts[selectedIdx] ? opts[selectedIdx] : cur;

      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: cur !== '0' && cur !== '' && cur !== 'false',
        promptSnippet: `${label}: ${selectedLabel}`,
        kind: 'select',
        options: opts,
        value: cur,
        multiSelect: isExplicitMulti || hasPlusOpt || cur.includes(','),
        hasPlusOption: hasPlusOpt,
      });
    } else if (type === 'text' || type === 'textarea') {
      const curT = savedValues[k] !== undefined ? String(savedValues[k]) : optRaw;
      initialValues[k] = curT;
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: Boolean(curT.trim()),
        promptSnippet: curT,
        kind: 'text',
        value: curT,
      });
    } else if (type === 'number' || type === 'slider') {
      const curN = savedValues[k] !== undefined ? String(savedValues[k]) : optRaw || '0';
      initialValues[k] = curN;
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: curN !== '0' && curN !== '',
        promptSnippet: `${label}: ${curN}`,
        kind: 'number',
        value: curN,
      });
    } else {
      const curB =
        savedValues[k] !== undefined
          ? savedValues[k] === '1' || savedValues[k] === 'true'
          : false;
      initialValues[k] = curB ? '1' : '0';
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: curB,
        promptSnippet: `[${k}] ${label}`,
        kind: 'boolean',
        value: curB ? '1' : '0',
      });
    }
  }

  return { toggles, initialValues };
}
