import React, { useId } from 'react';

interface KoraLogoProps {
  size?: number;
  variant?: 'badge' | 'mark' | 'hero';
  className?: string;
}

/**
 * Unified Kora Studio brand mark ("Kora Prism K") matching the Obsidian & Sapphire Liquid Glass palette.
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
  const pillarId = `kora-pillar-${uid}`;
  const lowerId = `kora-lower-${uid}`;
  const upperId = `kora-upper-${uid}`;
  const sparkId = `kora-spark-${uid}`;

  const kPrism = (
    <>
      {/* Left beveled obsidian-ice vertical pillar */}
      <rect
        x="29"
        y="26"
        width="12.5"
        height="56"
        rx="4.2"
        fill={`url(#${pillarId})`}
      />
      {/* Lower violet-sapphire prism wing */}
      <path
        d="M64.5 82H76C78.2 82 79.3 79.35 77.75 77.8L54.2 54.25C53.2 53.25 51.55 53.25 50.55 54.25L45.5 59.3C44.5 60.3 44.5 61.95 45.5 62.95L63.4 81.35C63.75 81.75 64.1 82 64.5 82Z"
        fill={`url(#${lowerId})`}
      />
      {/* Upper ice-cyan to sapphire prism blade */}
      <path
        d="M64.5 26H76C78.2 26 79.3 28.65 77.75 30.2L54.2 53.75C53.2 54.75 51.55 54.75 50.55 53.75L45.5 48.7C44.5 47.7 44.5 46.05 45.5 45.05L63.4 26.65C63.75 26.25 64.1 26 64.5 26Z"
        fill={`url(#${upperId})`}
      />
      {/* Subtle 4-point neural star spark nestled in right prism aperture */}
      <path
        d="M78 48.5L79.3 52.7L83.5 54L79.3 55.3L78 59.5L76.7 55.3L72.5 54L76.7 52.7Z"
        fill={`url(#${sparkId})`}
      />
    </>
  );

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
        <linearGradient id={bgId} x1="16" y1="8" x2="94" y2="102" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#102042" />
          <stop offset="0.52" stopColor="#060C1D" />
          <stop offset="1" stopColor="#020409" />
        </linearGradient>
        <radialGradient id={haloId} cx="50%" cy="54%" r="54%">
          <stop offset="0" stopColor="#3B9EFF" stopOpacity="0.34" />
          <stop offset="0.55" stopColor="#7C6BFF" stopOpacity="0.14" />
          <stop offset="1" stopColor="#020409" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rimId} x1="54" y1="6" x2="54" y2="102" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="0.45" stopColor="#7CC4FF" stopOpacity="0.18" />
          <stop offset="1" stopColor="#3B9EFF" stopOpacity="0.42" />
        </linearGradient>
        <linearGradient id={pillarId} x1="35" y1="26" x2="35" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F0FAFF" />
          <stop offset="0.5" stopColor="#80CEFF" />
          <stop offset="1" stopColor="#2D7EF4" />
        </linearGradient>
        <linearGradient id={lowerId} x1="46" y1="53" x2="77" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4F9EFF" />
          <stop offset="0.55" stopColor="#5F7BFF" />
          <stop offset="1" stopColor="#8B68FF" />
        </linearGradient>
        <linearGradient id={upperId} x1="76" y1="26" x2="46" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#A6F2FF" />
          <stop offset="0.5" stopColor="#4DA8FF" />
          <stop offset="1" stopColor="#2673EC" />
        </linearGradient>
        <linearGradient id={sparkId} x1="72.5" y1="48.5" x2="83.5" y2="59.5" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#7CD8FF" />
        </linearGradient>
      </defs>

      {variant !== 'mark' && (
        <>
          <rect x="6" y="6" width="96" height="96" rx="26" fill={`url(#${bgId})`} />
          <rect x="6" y="6" width="96" height="96" rx="26" fill={`url(#${haloId})`} />
          {variant === 'hero' && (
            <ellipse cx="54" cy="22" rx="34" ry="12" fill="#FFFFFF" fillOpacity="0.09" />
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

      {kPrism}
    </svg>
  );
};
