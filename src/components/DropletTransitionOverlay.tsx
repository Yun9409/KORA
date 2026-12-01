import React from 'react';

export interface DropletLaunchEvent {
  id: number;
  x: number;
  y: number;
  accent: string;
}

interface DropletTransitionOverlayProps {
  event: DropletLaunchEvent | null;
}

/**
 * Home-only silky touch-triggered liquid ripple overlay (no falling droplet).
 * Finger touch directly initiates soft, feathered concentric water waves on the GPU
 * compositor thread while a whisper-light glass veil bridges the screen transition seamlessly.
 */
export const DropletTransitionOverlay: React.FC<DropletTransitionOverlayProps> = ({
  event,
}) => {
  if (!event) return null;

  return (
    <div
      key={event.id}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none overflow-hidden contain-strict"
    >
      {/* Subtle luminous water-veil bridging outgoing Home & incoming screen */}
      <div
        className="kora-transition-veil absolute inset-0"
        style={{
          background: `radial-gradient(circle 680px at ${event.x}px ${event.y}px, ${event.accent}38 0%, rgba(255,255,255,0.12) 48%, transparent 100%)`,
        }}
      />

      {/* Exact Finger Touch Anchor */}
      <div
        className="absolute"
        style={{
          left: event.x,
          top: event.y,
        }}
      >
        {/* 1. Soft Water-Surface Touch Glow Bloom */}
        <div
          className="kora-touch-shimmer absolute -left-24 -top-24 w-48 h-48 rounded-full"
          style={{
            background: `radial-gradient(circle, rgba(255,255,255,0.52) 0%, ${event.accent}36 38%, transparent 74%)`,
          }}
        />

        {/* 2. Three Feathered, Silky Concentric Liquid Ripples (0ms start, GPU-composited) */}
        {[
          { delay: '0ms', dur: '660ms', end: 4.3, peak: 0.78 },
          { delay: '95ms', dur: '690ms', end: 3.4, peak: 0.56 },
          { delay: '195ms', dur: '710ms', end: 2.5, peak: 0.36 },
        ].map((ring, idx) => (
          <div
            key={idx}
            className="kora-ripple-ring absolute -left-[140px] -top-[140px] w-[280px] h-[280px] rounded-full"
            style={
              {
                '--ring-delay': ring.delay,
                '--ring-dur': ring.dur,
                '--ring-end': ring.end,
                '--ring-peak': ring.peak,
                background: `radial-gradient(circle, transparent 48%, ${event.accent}1C 57%, rgba(255,255,255,0.62) 63.5%, ${event.accent}34 67.5%, transparent 76%)`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
};
