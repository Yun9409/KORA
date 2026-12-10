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

export interface FormattedToken {
  kind: TokenKind;
  text: string;
  openMark?: string;
  closeMark?: string;
  children?: FormattedToken[];
}

const MAX_PARSE_DEPTH = 4;

/**
 * Recursively tokenizes roleplay/chat text in RisuAI style so nested markers
 * (e.g. **bold** inside "dialogue", 'thought' inside **bold**, "dialogue" inside *action*)
 * preserve each configured color and strip markdown asterisks cleanly.
 * - ***bold italic*** (nested bold + asterisk)
 * - **bold** (bold emphasis)
 * - *narration / action* (asterisk)
 * - "dialogue" / “dialogue” / 「dialogue」 (doubleQuote)
 * - 'thought' / ‘thought’ / 『thought』 (singleQuote, avoiding English contractions like don't / I'm)
 * - plain text
 */
export function tokenizeChatText(
  input: string,
  activeKinds: ReadonlySet<TokenKind> = new Set(),
  depth = 0
): FormattedToken[] {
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

  const parseChildren = (inner: string, addedKind: TokenKind): FormattedToken[] => {
    if (!inner || depth >= MAX_PARSE_DEPTH) {
      return inner ? [{ kind: 'plain', text: inner }] : [];
    }
    const nextKinds = new Set(activeKinds);
    nextKinds.add(addedKind);
    return tokenizeChatText(inner, nextKinds, depth + 1);
  };

  while (i < len) {
    const ch = input[i];

    // 0. ***bold + asterisk***
    if (
      !activeKinds.has('bold') &&
      !activeKinds.has('asterisk') &&
      ch === '*' &&
      input[i + 1] === '*' &&
      input[i + 2] === '*' &&
      input[i + 3] !== '*' &&
      input[i + 3] !== ' ' &&
      input[i + 3] !== '\n'
    ) {
      const end = input.indexOf('***', i + 3);
      if (end > i + 3 && !input.slice(i + 3, end).includes('\n\n')) {
        const inner = input.slice(i + 3, end);
        flushPlain();
        const nestedKinds = new Set(activeKinds);
        nestedKinds.add('bold');
        nestedKinds.add('asterisk');
        tokens.push({
          kind: 'bold',
          text: inner,
          children: [
            {
              kind: 'asterisk',
              text: inner,
              children:
                depth + 1 < MAX_PARSE_DEPTH
                  ? tokenizeChatText(inner, nestedKinds, depth + 2)
                  : [{ kind: 'plain', text: inner }],
            },
          ],
        });
        i = end + 3;
        continue;
      }
    }

    // 1. **bold**
    if (
      !activeKinds.has('bold') &&
      ch === '*' &&
      input[i + 1] === '*' &&
      input[i + 2] !== '*' &&
      input[i + 2] !== '\n'
    ) {
      const end = input.indexOf('**', i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes('\n\n')) {
        const inner = input.slice(i + 2, end);
        flushPlain();
        tokens.push({
          kind: 'bold',
          text: inner,
          children: parseChildren(inner, 'bold'),
        });
        i = end + 2;
        continue;
      }
    }

    // 2. *asterisk* (skips nested **...** pairs so *action **bold** end* parses cleanly)
    if (
      !activeKinds.has('asterisk') &&
      ch === '*' &&
      input[i + 1] !== '*' &&
      input[i + 1] !== ' ' &&
      input[i + 1] !== '\n'
    ) {
      let end = -1;
      let inInnerBold = false;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (input[j] === '*' && input[j + 1] === '*') {
          inInnerBold = !inInnerBold;
          j += 1;
          continue;
        }
        if (!inInnerBold && input[j] === '*' && input[j - 1] !== ' ') {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({
          kind: 'asterisk',
          text: inner,
          children: parseChildren(inner, 'asterisk'),
        });
        i = end + 1;
        continue;
      }
    }

    // 3. Double quotes: "...", “...”, 「...」
    if (!activeKinds.has('doubleQuote') && (ch === '"' || ch === '“' || ch === '「')) {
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
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({
          kind: 'doubleQuote',
          text: input.slice(i, end + 1),
          openMark: ch,
          closeMark: closer,
          children: parseChildren(inner, 'doubleQuote'),
        });
        i = end + 1;
        continue;
      }
    }

    // 4. Single quotes: '...', ‘...’, 『...』 (skip contractions like don't / I'm / don’t)
    if (!activeKinds.has('singleQuote') && (ch === "'" || ch === '‘' || ch === '『')) {
      const prev = i > 0 ? input[i - 1] : undefined;
      const isContractionOpen = (ch === "'" || ch === '‘') && isAsciiWord(prev);
      if (!isContractionOpen) {
        const closer = ch === "'" ? "'" : ch === '‘' ? '’' : '』';
        let end = -1;
        for (let j = i + 1; j < len; j++) {
          if (input[j] === '\n') break;
          if (input[j] === closer) {
            const next = j + 1 < len ? input[j + 1] : undefined;
            if ((closer === "'" || closer === '’') && isAsciiWord(input[j - 1]) && isAsciiWord(next)) {
              continue;
            }
            end = j;
            break;
          }
        }
        if (end > i + 1) {
          const inner = input.slice(i + 1, end);
          flushPlain();
          tokens.push({
            kind: 'singleQuote',
            text: input.slice(i, end + 1),
            openMark: ch,
            closeMark: closer,
            children: parseChildren(inner, 'singleQuote'),
          });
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

export const ChatFormattedText: React.FC<ChatFormattedTextProps> = React.memo(({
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

  const renderTokens = (list: FormattedToken[], keyPrefix: string): React.ReactNode =>
    list.map((tok, idx) => {
      const key = `${keyPrefix}-${idx}`;
      const renderedChildren =
        tok.children && tok.children.length > 0 ? renderTokens(tok.children, key) : tok.text;
      switch (tok.kind) {
        case 'asterisk':
          return (
            <span
              key={key}
              className={cfg.asteriskItalic ? 'italic' : undefined}
              style={{ color: resolvedAsterisk }}
            >
              {renderedChildren}
            </span>
          );
        case 'bold':
          return (
            <strong
              key={key}
              className="font-semibold"
              style={resolvedBold ? { color: resolvedBold } : undefined}
            >
              {renderedChildren}
            </strong>
          );
        case 'doubleQuote':
          return (
            <span
              key={key}
              className="font-medium not-italic"
              style={{ color: resolvedDoubleQuote }}
            >
              {tok.openMark}
              {renderedChildren}
              {tok.closeMark}
            </span>
          );
        case 'singleQuote':
          return (
            <span
              key={key}
              className="not-italic"
              style={{ color: resolvedSingleQuote }}
            >
              {tok.openMark}
              {renderedChildren}
              {tok.closeMark}
            </span>
          );
        default:
          return <React.Fragment key={key}>{tok.text}</React.Fragment>;
      }
    });

  return (
    <span className={className} style={resolvedPlain ? { color: resolvedPlain } : undefined}>
      {renderTokens(tokens, 'r')}
    </span>
  );
});
