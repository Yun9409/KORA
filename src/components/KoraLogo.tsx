import React from 'react';

interface KoraLogoProps {
  size?: number;
  variant?: 'badge' | 'mark' | 'hero';
  className?: string;
}

const LEFT_WING_PATH =
  'M18.2,37.2 C27.8,41.3 42.2,48.2 49.6,60.6 L49.6,67.8 C39.2,69.0 28.5,64.5 23.5,54.4 C21.0,49.4 19.2,42.6 18.2,37.2 Z';
const RIGHT_WING_PATH =
  'M89.8,37.2 C80.2,41.3 65.8,48.2 58.4,60.6 L58.4,67.8 C68.8,69.0 79.5,64.5 84.5,54.4 C87.0,49.4 88.8,42.6 89.8,37.2 Z';
const LEFT_FOLD_PATH =
  'M35.8,52.5 C40.4,54.5 45.4,59.4 49.2,64.5 C44.0,64.3 39.7,61.4 36.8,56.5 C35.9,55.0 35.5,53.5 35.8,52.5 Z';
const RIGHT_FOLD_PATH =
  'M72.2,52.5 C67.6,54.5 62.6,59.4 58.8,64.5 C64.0,64.3 68.3,61.4 71.2,56.5 C72.1,55.0 72.5,53.5 72.2,52.5 Z';
const KNOT_PATH =
  'M50.8,59.4 C52.4,59.9 55.6,59.9 57.2,59.4 C58.3,59.1 59.0,60.5 59.0,64.5 C59.0,68.5 58.3,70.0 57.1,69.8 C55.5,69.4 52.5,69.4 50.9,69.8 C49.7,70.0 49.0,68.5 49.0,64.5 C49.0,60.5 49.7,59.1 50.8,59.4 Z';

/**
 * Rona AI brand emblem: sky-blue badge with white ribbon and right-wing cyan halo ring.
 */
export const KoraLogo: React.FC<KoraLogoProps> = ({
  size = 28,
  variant = 'badge',
  className = '',
}) => {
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
      {variant !== 'mark' && (
        <rect x="4" y="4" width="100" height="100" rx="24" fill="#28B4F1" />
      )}

      <path
        d={LEFT_WING_PATH}
        fill="#FFFFFF"
        stroke="#378AD3"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d={RIGHT_WING_PATH}
        fill="#FFFFFF"
        stroke="#378AD3"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path d={LEFT_FOLD_PATH} fill="#DCEFFD" />
      <path d={RIGHT_FOLD_PATH} fill="#DCEFFD" />
      <circle
        cx="80.6"
        cy="46.2"
        r="2.5"
        stroke="#28B4F1"
        strokeWidth="1.45"
        fill="none"
      />
      <path
        d={KNOT_PATH}
        fill="#FFFFFF"
        stroke="#378AD3"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
};
