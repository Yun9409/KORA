import React from 'react';
import { isNativeAndroidApp } from '../utils/nativeBridge';

export type LiquidGlassRefractMode = 'svg' | 'css';

/**
 * Detects whether SVG `backdrop-filter: url(#...)` refraction is safe & supported.
 * Android Capacitor WebView, iOS WKWebView/Safari, Firefox, and reduced-motion
 * environments automatically fall back to crisp multi-layer CSS frosted glass.
 */
export function detectLiquidGlassRefractionSupport(): LiquidGlassRefractMode {
  if (typeof window === 'undefined' || typeof CSS === 'undefined') {
    return 'css';
  }
  if (isNativeAndroidApp()) {
    return 'css';
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android|; wv\)|iPhone|iPad|iPod|Firefox\//i.test(ua)) {
    return 'css';
  }
  if (/Safari\//i.test(ua) && !/Chrome|Chromium|Edg\//i.test(ua)) {
    return 'css';
  }
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return 'css';
  }
  try {
    if (!CSS.supports('backdrop-filter', 'url(#kora-liquid-refract)')) {
      return 'css';
    }
  } catch {
    return 'css';
  }
  return 'svg';
}

const BEZEL_DISPLACEMENT_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">',
  '<defs>',
  '<linearGradient id="lx" x1="0%" y1="0%" x2="100%" y2="0%">',
  '<stop offset="0%" stop-color="#e08080" stop-opacity="0.95"/>',
  '<stop offset="100%" stop-color="#808080" stop-opacity="0"/>',
  '</linearGradient>',
  '<linearGradient id="rx" x1="0%" y1="0%" x2="100%" y2="0%">',
  '<stop offset="0%" stop-color="#808080" stop-opacity="0"/>',
  '<stop offset="100%" stop-color="#208080" stop-opacity="0.95"/>',
  '</linearGradient>',
  '<linearGradient id="ty" x1="0%" y1="0%" x2="0%" y2="100%">',
  '<stop offset="0%" stop-color="#80e080" stop-opacity="0.95"/>',
  '<stop offset="100%" stop-color="#808080" stop-opacity="0"/>',
  '</linearGradient>',
  '<linearGradient id="by" x1="0%" y1="0%" x2="0%" y2="100%">',
  '<stop offset="0%" stop-color="#808080" stop-opacity="0"/>',
  '<stop offset="100%" stop-color="#802080" stop-opacity="0.95"/>',
  '</linearGradient>',
  '</defs>',
  '<rect width="128" height="128" fill="#808080"/>',
  '<rect x="0" y="0" width="18" height="128" fill="url(#lx)"/>',
  '<rect x="110" y="0" width="18" height="128" fill="url(#rx)"/>',
  '<rect x="0" y="0" width="128" height="18" fill="url(#ty)"/>',
  '<rect x="0" y="110" width="128" height="18" fill="url(#by)"/>',
  '</svg>',
].join('');

const BEZEL_DISPLACEMENT_URI = `data:image/svg+xml;utf8,${encodeURIComponent(BEZEL_DISPLACEMENT_SVG)}`;

/**
 * Global hidden SVG filter definitions for Desktop Chromium edge-bezel lens refraction.
 * Renders nothing on Android WebView or when Liquid Glass is disabled.
 */
export const LiquidGlassDefs: React.FC<{ enabled: boolean }> = React.memo(({ enabled }) => {
  if (!enabled || detectLiquidGlassRefractionSupport() !== 'svg') {
    return null;
  }

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      style={{
        position: 'fixed',
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      <defs>
        <filter
          id="kora-liquid-refract"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={BEZEL_DISPLACEMENT_URI}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="lensMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="lensMap"
            scale={12}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        <filter
          id="kora-liquid-refract-pill"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={BEZEL_DISPLACEMENT_URI}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="lensMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="lensMap"
            scale={8}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
});

LiquidGlassDefs.displayName = 'LiquidGlassDefs';

export interface LiquidGlassClassOptions {
  tier?: 1 | 2;
  interactive?: boolean;
  pill?: boolean;
  dark?: boolean;
  className?: string;
}

/**
 * Maps a UI element role onto KORA's global Tier 1 / Tier 2 Liquid Glass classes.
 */
export function liquidGlassClass({
  tier = 2,
  interactive = false,
  pill = false,
  dark = false,
  className = '',
}: LiquidGlassClassOptions = {}): string {
  const tokens: string[] = [];

  if (dark) {
    tokens.push('kora-glass-dark');
  } else if (pill) {
    tokens.push('kora-glass-pill');
  } else if (tier === 1) {
    tokens.push(interactive ? 'kora-surface-interactive kora-liquid-t1' : 'kora-liquid-t1');
  } else {
    tokens.push(interactive ? 'kora-surface-interactive' : 'kora-surface');
  }

  if (interactive && !tokens.includes('kora-surface-interactive')) {
    tokens.push('kora-press');
  }

  if (className) {
    tokens.push(className);
  }

  return tokens.join(' ');
}

export interface LiquidGlassProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'header' | 'aside' | 'nav';
  tier?: 1 | 2;
  interactive?: boolean;
  pill?: boolean;
  dark?: boolean;
}

/**
 * Lightweight polymorphic Liquid Glass surface wrapper backed by KORA CSS tokens.
 */
export const LiquidGlass: React.FC<LiquidGlassProps> = ({
  as = 'div',
  tier = 2,
  interactive = false,
  pill = false,
  dark = false,
  className = '',
  children,
  ...rest
}) => {
  const classes = liquidGlassClass({ tier, interactive, pill, dark, className });
  return React.createElement(as, { className: classes, ...rest }, children);
};
