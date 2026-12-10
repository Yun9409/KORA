import React, { useId } from 'react';

interface KoraLogoProps {
  size?: number;
  variant?: 'badge' | 'mark' | 'hero';
  className?: string;
}

const PILLAR_PATH =
  'M31.5,26 H37.5 A3.5,3.5 0 0 1 41,29.5 V78.5 A3.5,3.5 0 0 1 37.5,82 H31.5 A3.5,3.5 0 0 1 28,78.5 V29.5 A3.5,3.5 0 0 1 31.5,26 Z';
const UPPER_FACET_PATH =
  'M46.4,49.5 L66.5,27.2 A3.5,3.5 0 0 1 69.1,26 H77.2 C79.9,26 81.3,29.2 79.4,31.2 L59.4,51.2 A3.5,3.5 0 0 1 56.9,52.2 H48.2 C45.8,52.2 44.7,51.4 46.4,49.5 Z';
const LOWER_FACET_PATH =
  'M46.4,58.5 L66.5,80.8 A3.5,3.5 0 0 0 69.1,82 H77.2 C79.9,82 81.3,78.8 79.4,76.8 L59.4,56.8 A3.5,3.5 0 0 0 56.9,55.8 H48.2 C45.8,55.8 44.7,56.6 46.4,58.5 Z';

/**
 * KORA Prism-Core geometric brand emblem: 3-facet matte obsidian & indigo/cyan prism mark.
 */
export const KoraLogo: React.FC<KoraLogoProps> = ({
  size = 28,
  variant = 'badge',
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `kora-bg-${uid}`;
  const upperId = `kora-upper-${uid}`;
  const lowerId = `kora-lower-${uid}`;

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
        <linearGradient id={bgId} x1="12" y1="8" x2="96" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#121622" />
          <stop offset="1" stopColor="#090B10" />
        </linearGradient>
        <linearGradient id={upperId} x1="46" y1="52" x2="80" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#38BDF8" />
          <stop offset="1" stopColor="#6366F1" />
        </linearGradient>
        <linearGradient id={lowerId} x1="46" y1="56" x2="80" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6366F1" />
          <stop offset="1" stopColor="#4338CA" />
        </linearGradient>
      </defs>

      {variant !== 'mark' && (
        <>
          <rect x="4" y="4" width="100" height="100" rx="24" fill={`url(#${bgId})`} />
          <rect
            x="4.5"
            y="4.5"
            width="99"
            height="99"
            rx="23.5"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth={variant === 'hero' ? '1.25' : '1'}
          />
        </>
      )}

      <path d={PILLAR_PATH} fill="#F8FAFC" />
      <path d={UPPER_FACET_PATH} fill={`url(#${upperId})`} />
      <path d={LOWER_FACET_PATH} fill={`url(#${lowerId})`} />
    </svg>
  );
};
