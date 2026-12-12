import React from 'react';
import type { CharacterAvatarPosition } from '../types/studio';

export function normalizeAvatarPosition(
  pos?: CharacterAvatarPosition | null
): { x: number; y: number; scale: number } {
  const clamp = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
  return {
    x: typeof pos?.x === 'number' ? clamp(pos.x, 0, 100) : 50,
    y: typeof pos?.y === 'number' ? clamp(pos.y, 0, 100) : 50,
    scale: typeof pos?.scale === 'number' ? clamp(pos.scale, 1, 2.5) : 1,
  };
}

export function getAvatarImageStyle(
  pos?: CharacterAvatarPosition | null
): React.CSSProperties {
  const { x, y, scale } = normalizeAvatarPosition(pos);
  const style: React.CSSProperties = {
    objectPosition: `${x}% ${y}%`,
  };
  if (scale > 1.001) {
    style.transform = `scale(${scale})`;
    style.transformOrigin = `${x}% ${y}%`;
  }
  return style;
}

interface CharacterAvatarProps {
  src: string;
  alt: string;
  position?: CharacterAvatarPosition | null;
  className?: string;
  imgClassName?: string;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
}

/**
 * Overflow-clipped 1:1 character avatar container applying focal object-position and zoom.
 */
export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  src,
  alt,
  position,
  className = '',
  imgClassName = '',
  referrerPolicy = 'no-referrer',
}) => {
  return (
    <div className={`overflow-hidden ${className}`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy={referrerPolicy}
        style={getAvatarImageStyle(position)}
        className={`w-full h-full object-cover ${imgClassName}`}
      />
    </div>
  );
};
