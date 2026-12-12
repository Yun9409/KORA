/**
 * Lightweight Anime.js v4 lifecycle guards for KORA UI micro-animations.
 * Never shares DOM transform targets with motion/react components.
 */

export interface StoppableAnimation {
  pause?: () => void;
  revert?: () => void;
}

export function shouldRunSmoothMotion(smoothMotionEnabled?: boolean): boolean {
  if (smoothMotionEnabled === false) return false;
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
  } catch {
    // Ignore restricted matchMedia
  }
  return true;
}

export function stopAnime(instance: StoppableAnimation | null | undefined): void {
  if (!instance) return;
  try {
    instance.pause?.();
  } catch {
    // Ignore pause errors on unmounted nodes
  }
  try {
    instance.revert?.();
  } catch {
    // Ignore revert errors on unmounted nodes
  }
}
