import React, { useId } from 'react';

interface KoraLogoProps {
  size?: number;
  variant?: 'badge' | 'mark' | 'hero';
  className?: string;
}

const K_UNIFIED_PATH =
  'M33.5,26H38.5Q42,26 42,29.5V49.5L62.8,27.3Q64.1,26 65.8,26H74.2C77.3,26 78.7,29.6 76.6,31.8L54.4,53.5L76.8,76.3C78.9,78.5 77.4,82 74.3,82H65.8Q64.1,82 62.8,80.7L46.5,62L42,66.8V78.5Q42,82 38.5,82H33.5Q30,82 30,78.5V29.5Q30,26 33.5,26Z';

/**
 * Unified Kora Studio brand mark: a single unbroken geometric "K" on Obsidian & Sapphire glass.
 */
export const KoraLogo: React.FC<KoraLogoProps> = ({
  size = 28,
  variant = 'badge',
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `kora-bg-${uid}`;
  const haloId = `kora-halo-${uid}`;
  const rimId = `kora-rim-${uid}`;
  const kGradId = `kora-k-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 108 108"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="18" y1="8" x2="92" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0D1833" />
          <stop offset="0.55" stopColor="#050A18" />
          <stop offset="1" stopColor="#020409" />
        </linearGradient>
        <radialGradient id={haloId} cx="50%" cy="54%" r="54%">
          <stop offset="0" stopColor="#3B9EFF" stopOpacity="0.28" />
          <stop offset="0.65" stopColor="#2563EB" stopOpacity="0.08" />
          <stop offset="1" stopColor="#020409" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rimId} x1="54" y1="6" x2="54" y2="102" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.42" />
          <stop offset="0.5" stopColor="#7CC4FF" stopOpacity="0.16" />
          <stop offset="1" stopColor="#3B9EFF" stopOpacity="0.38" />
        </linearGradient>
        <linearGradient id={kGradId} x1="30" y1="26" x2="78" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F4FAFF" />
          <stop offset="0.48" stopColor="#73C2FF" />
          <stop offset="1" stopColor="#2F80FF" />
        </linearGradient>
      </defs>

      {variant !== 'mark' && (
        <>
          <rect x="6" y="6" width="96" height="96" rx="26" fill={`url(#${bgId})`} />
          <rect x="6" y="6" width="96" height="96" rx="26" fill={`url(#${haloId})`} />
          {variant === 'hero' && (
            <ellipse cx="54" cy="22" rx="34" ry="11" fill="#FFFFFF" fillOpacity="0.08" />
          )}
          <rect
            x="6.75"
            y="6.75"
            width="94.5"
            height="94.5"
            rx="25.25"
            stroke={`url(#${rimId})`}
            strokeWidth="1.5"
          />
        </>
      )}

      <path d={K_UNIFIED_PATH} fill={`url(#${kGradId})`} />
    </svg>
  );
};
