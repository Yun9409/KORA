import React, { useMemo } from 'react';
import type { ChatTextColorSettings } from '../types/studio';

export const DEFAULT_CHAT_TEXT_COLORS: ChatTextColorSettings = {
  enabled: true,
  plainColor: '',
  asteriskColor: '#8B95A7',
  asteriskItalic: true,
  doubleQuoteColor: '#7DD3FC',
  singleQuoteColor: '#FCD34D',
  boldColor: '',
  applyToUserMessages: true,
};

export interface ChatColorPresetItem {
  id: string;
  label: string;
  desc: string;
  colors: Omit<ChatTextColorSettings, 'enabled' | 'applyToUserMessages'>;
}

export const CHAT_COLOR_PRESETS: ChatColorPresetItem[] = [
  {
    id: 'risu_classic',
    label: 'RisuAI 클래식',
    desc: '대사 하늘빛 · 속마음 앰버 · *지문* 슬레이트',
    colors: {
      plainColor: '',
      asteriskColor: '#8B95A7',
      asteriskItalic: true,
      doubleQuoteColor: '#7DD3FC',
      singleQuoteColor: '#FCD34D',
      boldColor: '#F8FAFC',
    },
  },
  {
    id: 'risu_mono',
    label: 'RisuAI 모노 소프트',
    desc: '대사 순백 · 속마음 라벤더 · *지문* 은회색',
    colors: {
      plainColor: '#D4D8E2',
      asteriskColor: '#94A3B8',
      asteriskItalic: true,
      doubleQuoteColor: '#FFFFFF',
      singleQuoteColor: '#C4B5FD',
      boldColor: '#F1F5F9',
    },
  },
  {
    id: 'risu_warm',
    label: '웜 노블 (야간 독서)',
    desc: '대사 로즈코랄 · 속마음 골드 · *지문* 웜그레이',
    colors: {
      plainColor: '#E2DDD5',
      asteriskColor: '#9E9589',
      asteriskItalic: true,
      doubleQuoteColor: '#FDA4AF',
      singleQuoteColor: '#FDE68A',
      boldColor: '#FFF7ED',
    },
  },
  {
    id: 'risu_light',
    label: '라이트 노블 (밝은 테마)',
    desc: '대사 딥블루 · 속마음 앰버브라운 · *지문* 쿨그레이',
    colors: {
      plainColor: '#1E293B',
      asteriskColor: '#64748B',
      asteriskItalic: true,
      doubleQuoteColor: '#0284C7',
      singleQuoteColor: '#B45309',
      boldColor: '#0F172A',
    },
  },
];

type TokenKind = 'plain' | 'bold' | 'asterisk' | 'doubleQuote' | 'singleQuote';

interface FormattedToken {
  kind: TokenKind;
  text: string;
}

/**
 * Tokenizes roleplay/chat text in RisuAI style:
 * - **bold** (bold emphasis)
 * - *narration / action* (asterisk)
 * - "dialogue" / “dialogue” / 「dialogue」 (doubleQuote)
 * - 'thought' / ‘thought’ / 『thought』 (singleQuote, avoiding English contractions like don't / I'm)
 * - plain text
 */
function tokenizeChatText(input: string): FormattedToken[] {
  const tokens: FormattedToken[] = [];
  const len = input.length;
  let i = 0;
  let plainBuf = '';

  const flushPlain = () => {
    if (plainBuf) {
      tokens.push({ kind: 'plain', text: plainBuf });
      plainBuf = '';
    }
  };

  const isAsciiWord = (ch: string | undefined): boolean =>
    Boolean(ch && /[A-Za-z0-9]/.test(ch));

  while (i < len) {
    const ch = input[i];

    // 1. **bold**
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes('\n\n')) {
        flushPlain();
        tokens.push({ kind: 'bold', text: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // 2. *asterisk*
    if (ch === '*' && input[i + 1] !== '*' && input[i + 1] !== ' ' && input[i + 1] !== '\n') {
      let end = -1;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (input[j] === '*' && input[j - 1] !== ' ') {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        flushPlain();
        tokens.push({ kind: 'asterisk', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // 3. Double quotes: "...", “...”, 「...」
    if (ch === '"' || ch === '“' || ch === '「') {
      const closer = ch === '"' ? '"' : ch === '“' ? '”' : '」';
      let end = -1;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (input[j] === closer) {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        flushPlain();
        tokens.push({ kind: 'doubleQuote', text: input.slice(i, end + 1) });
        i = end + 1;
        continue;
      }
    }

    // 4. Single quotes: '...', ‘...’, 『...』 (skip contractions like don't / I'm)
    if (ch === "'" || ch === '‘' || ch === '『') {
      const prev = i > 0 ? input[i - 1] : undefined;
      const isContractionOpen = ch === "'" && isAsciiWord(prev);
      if (!isContractionOpen) {
        const closer = ch === "'" ? "'" : ch === '‘' ? '’' : '』';
        let end = -1;
        for (let j = i + 1; j < len; j++) {
          if (input[j] === '\n') break;
          if (input[j] === closer) {
            const next = j + 1 < len ? input[j + 1] : undefined;
            if (closer === "'" && isAsciiWord(input[j - 1]) && isAsciiWord(next)) {
              continue;
            }
            end = j;
            break;
          }
        }
        if (end > i + 1) {
          flushPlain();
          tokens.push({ kind: 'singleQuote', text: input.slice(i, end + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    plainBuf += ch;
    i += 1;
  }

  flushPlain();
  return tokens;
}

interface ChatFormattedTextProps {
  text: string;
  colors?: ChatTextColorSettings;
  theme?: 'dark' | 'light' | 'system';
  isUser?: boolean;
  className?: string;
}

export const ChatFormattedText: React.FC<ChatFormattedTextProps> = ({
  text,
  colors,
  theme = 'dark',
  isUser = false,
  className,
}) => {
  const cfg = colors || DEFAULT_CHAT_TEXT_COLORS;
  const active = cfg.enabled && (!isUser || cfg.applyToUserMessages);

  const tokens = useMemo(() => {
    if (!active) return null;
    return tokenizeChatText(text);
  }, [active, text]);

  if (!active || !tokens) {
    return <span className={className}>{text}</span>;
  }

  // Provide clean light-mode optical fallback if the user hasn't customized colors away from dark defaults
  const resolvedDark =
    theme === 'dark'
      ? true
      : theme === 'light'
        ? false
        : typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isLight = !resolvedDark;
  const resolvedPlain = cfg.plainColor.trim() || undefined;
  const resolvedAsterisk =
    cfg.asteriskColor.trim() || (isLight ? '#64748B' : '#8B95A7');
  const resolvedDoubleQuote =
    isLight && cfg.doubleQuoteColor.toUpperCase() === '#7DD3FC'
      ? '#0284C7'
      : cfg.doubleQuoteColor.trim() || (isLight ? '#0284C7' : '#7DD3FC');
  const resolvedSingleQuote =
    isLight && cfg.singleQuoteColor.toUpperCase() === '#FCD34D'
      ? '#B45309'
      : cfg.singleQuoteColor.trim() || (isLight ? '#B45309' : '#FCD34D');
  const resolvedBold = cfg.boldColor?.trim() || undefined;

  return (
    <span className={className} style={resolvedPlain ? { color: resolvedPlain } : undefined}>
      {tokens.map((tok, idx) => {
        switch (tok.kind) {
          case 'asterisk':
            return (
              <span
                key={idx}
                className={cfg.asteriskItalic ? 'italic' : undefined}
                style={{ color: resolvedAsterisk }}
              >
                {tok.text}
              </span>
            );
          case 'bold':
            return (
              <strong
                key={idx}
                className="font-semibold"
                style={resolvedBold ? { color: resolvedBold } : undefined}
              >
                {tok.text}
              </strong>
            );
          case 'doubleQuote':
            return (
              <span
                key={idx}
                className="font-medium"
                style={{ color: resolvedDoubleQuote }}
              >
                {tok.text}
              </span>
            );
          case 'singleQuote':
            return (
              <span key={idx} style={{ color: resolvedSingleQuote }}>
                {tok.text}
              </span>
            );
          default:
            return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
        }
      })}
    </span>
  );
};
