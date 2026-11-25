import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeRisuHtml } from '../utils/risuRenderer';

interface RisuMessageViewProps {
  html: string;
  backgroundHTML?: string;
  theme: 'dark' | 'light';
}

/**
 * Renders RisuAI custom card UI (HTML + CSS + embedded CharX/PNG/risum assets)
 * inside a script-disabled sandboxed iframe (`allow-same-origin` ONLY, zero JS execution).
 */
export const RisuMessageView: React.FC<RisuMessageViewProps> = ({
  html,
  backgroundHTML,
  theme,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>(120);

  // Extract only sanitized <style> blocks from card backgroundHTML for message styling
  const cardStyles = useMemo(() => {
    if (!backgroundHTML?.trim()) return '';
    const sanitizedBg = sanitizeRisuHtml(backgroundHTML);
    const styleMatches = sanitizedBg.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi);
    return styleMatches ? styleMatches.join('\n') : '';
  }, [backgroundHTML]);

  const hasCardStyles = Boolean(cardStyles.trim());

  const srcDoc = useMemo(() => {
    const isDark = theme === 'dark';
    const textColor = isDark ? '#ECEFF4' : '#1E293B';
    const mutedColor = isDark ? '#94A3B8' : '#64748B';
    const surfaceBg = isDark ? '#1A1E28' : '#F1F5F9';
    const borderColor = isDark ? '#2B3242' : '#CBD5E1';

    return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    color-scheme: ${isDark ? 'dark' : 'light'};
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    min-height: 100%;
    background: transparent;
    color: ${textColor};
    font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Noto Sans KR", system-ui, sans-serif;
    font-size: 15px;
    line-height: 1.65;
    word-break: keep-all;
    overflow-wrap: break-word;
    overflow: hidden;
  }
  img, video {
    max-width: 100%;
    height: auto;
    border-radius: 10px;
    display: block;
  }
  p { margin: 0 0 0.7em 0; }
  p:last-child { margin-bottom: 0; }
  .kora-asset-card {
    margin: 8px 0 12px 0;
    padding: 0;
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid ${borderColor};
    background: ${surfaceBg};
    max-width: 100%;
  }
  .kora-asset-portrait {
    max-width: 300px;
  }
  .kora-asset-bg img {
    width: 100%;
    max-height: 280px;
    object-fit: cover;
    border-radius: 0;
  }
  .kora-asset-portrait img {
    width: 100%;
    max-height: 360px;
    object-fit: cover;
    border-radius: 0;
  }
  .kora-asset-card figcaption {
    font-size: 11px;
    color: ${mutedColor};
    padding: 6px 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .kora-asset-img {
    margin: 8px 0;
    max-height: 360px;
    object-fit: contain;
  }
  .kora-asset-audio {
    width: 100%;
    margin: 6px 0;
    height: 36px;
  }
  .kora-sfx-wrap {
    margin: 6px 0;
  }
  .kora-sfx {
    display: inline-block;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: #3B9EFF;
    background: rgba(59, 158, 255, 0.12);
    border: 1px solid rgba(59, 158, 255, 0.28);
    border-radius: 8px;
    padding: 2px 9px;
  }
  .kora-cue-wrap {
    margin: 6px 0;
  }
  .kora-cue {
    display: inline-block;
    font-size: 11px;
    font-weight: 600;
    color: ${mutedColor};
    background: ${surfaceBg};
    border: 1px solid ${borderColor};
    border-radius: 8px;
    padding: 2px 8px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0;
    font-size: 13px;
  }
  th, td {
    border: 1px solid ${borderColor};
    padding: 6px 8px;
    text-align: left;
  }
  details {
    border: 1px solid ${borderColor};
    border-radius: 10px;
    padding: 6px 10px;
    margin: 8px 0;
    background: ${surfaceBg};
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    font-size: 13px;
  }
</style>
${cardStyles}
<style>
  /* Post-card layout guard: keep text, grids, and headers cleanly inside decorative card borders */
  html, body {
    overflow: hidden !important;
    max-width: 100%;
  }
  #kora-risu-root {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 100%;
    padding: ${hasCardStyles ? '28px 30px' : '2px 4px'};
    overflow-x: hidden;
    word-break: keep-all;
    overflow-wrap: anywhere;
  }
  #kora-risu-root > * {
    max-width: 100%;
  }
  @media (max-width: 520px) {
    #kora-risu-root {
      padding: ${hasCardStyles ? '22px 18px' : '2px 2px'};
    }
  }
</style>
</head>
<body>
  <div id="kora-risu-root" class="chattext risu-chat">${html}</div>
</body>
</html>`;
  }, [html, cardStyles, hasCardStyles, theme]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let rafId: number | null = null;
    let disposed = false;

    const measureNow = () => {
      if (disposed) return;
      try {
        const doc = iframe.contentDocument;
        const root = doc?.getElementById('kora-risu-root');
        if (!doc || !root) return;
        const measured = Math.ceil(
          Math.max(
            root.getBoundingClientRect().height,
            root.scrollHeight,
            doc.body ? doc.body.scrollHeight : 0,
            doc.documentElement ? doc.documentElement.scrollHeight : 0
          )
        );
        if (measured > 16) {
          const clamped = Math.min(measured + 28, 24000);
          setHeight((prev) => (Math.abs(clamped - prev) >= 2 ? clamped : prev));
        }
      } catch {
        // Ignore cross-frame timing edge cases
      }
    };

    const scheduleSync = () => {
      if (disposed) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureNow();
      });
    };

    const attach = () => {
      if (disposed) return;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      resizeObserver = null;
      mutationObserver = null;

      scheduleSync();
      try {
        const doc = iframe.contentDocument;
        const root = doc?.getElementById('kora-risu-root');
        if (!doc || !root) return;

        const imgs = Array.from(doc.querySelectorAll('img'));
        imgs.forEach((img) => {
          img.addEventListener('load', scheduleSync, { once: true });
          img.addEventListener('error', scheduleSync, { once: true });
          if (typeof img.decode === 'function') {
            img.decode().then(() => scheduleSync()).catch(() => {});
          }
        });
        if (doc.fonts?.ready) {
          doc.fonts.ready.then(() => scheduleSync()).catch(() => {});
        }
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => scheduleSync());
          resizeObserver.observe(root);
          if (doc.body) resizeObserver.observe(doc.body);
        }
        if (typeof MutationObserver !== 'undefined') {
          mutationObserver = new MutationObserver(() => scheduleSync());
          mutationObserver.observe(root, {
            attributes: true,
            childList: true,
            subtree: true,
          });
        }
      } catch {
        // Ignore
      }
    };

    iframe.addEventListener('load', attach);
    const t1 = window.setTimeout(attach, 120);
    const t2 = window.setTimeout(scheduleSync, 450);
    const t3 = window.setTimeout(scheduleSync, 1000);
    const t4 = window.setTimeout(scheduleSync, 2000);

    return () => {
      disposed = true;
      iframe.removeEventListener('load', attach);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [srcDoc]);

  return (
    <iframe
      ref={iframeRef}
      title="RisuAI 카드 메시지 뷰"
      sandbox="allow-same-origin"
      scrolling="no"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full border-0 bg-transparent block overflow-hidden"
    />
  );
};
