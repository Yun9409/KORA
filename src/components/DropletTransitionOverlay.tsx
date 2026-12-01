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
 * Home-only GPU-composited water droplet drop + concentric refractive ripple overlay.
 * Uses pure CSS @keyframes (transform3d + opacity only, zero box-shadow re-rasterization)
 * so Android WebView renders silky-smooth 60-120fps ripples even while React mounts the target view.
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
      <div
        className="absolute"
        style={{
          left: event.x,
          top: event.y,
        }}
      >
        {/* 1. Glossy Translucent Water Droplet Falling onto Tapped Surface */}
        <svg
          width="26"
          height="34"
          viewBox="0 0 26 34"
          fill="none"
          className="kora-drop-svg absolute -left-[13px] -top-[28px] overflow-visible"
        >
          <defs>
            <radialGradient id={`kdrop-${event.id}`} cx="34%" cy="32%" r="70%">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
              <stop offset="44%" stopColor={event.accent} stopOpacity="0.62" />
              <stop offset="100%" stopColor={event.accent} stopOpacity="0.12" />
            </radialGradient>
          </defs>
          <path
            d="M13 1.5C13 1.5 22.5 13.5 22.5 21.2C22.5 26.723 18.247 31.2 13 31.2C7.753 31.2 3.5 26.723 3.5 21.2C3.5 13.5 13 1.5 13 1.5Z"
            fill={`url(#kdrop-${event.id})`}
            stroke="rgba(255,255,255,0.92)"
            strokeWidth="1.2"
          />
          <ellipse
            cx="9.8"
            cy="19.2"
            rx="2.2"
            ry="4.0"
            transform="rotate(-14 9.8 19.2)"
            fill="rgba(255,255,255,0.94)"
          />
        </svg>

        {/* 2. Surface Impact Caustic Light Bloom */}
        <div
          className="kora-drop-flash absolute -left-16 -top-16 w-32 h-32 rounded-full"
          style={{
            background: `radial-gradient(circle, rgba(255,255,255,0.75) 0%, ${event.accent}4D 38%, transparent 72%)`,
          }}
        />

        {/* 3. Three Staggered GPU-Cached Concentric Glass Ripples (Pure Radial Gradients, Zero Box-Shadow Lag) */}
        {[
          { delay: '120ms', dur: '460ms', end: 3.8, peak: 0.92, inner: '60%', mid: '65%', outer: '71%' },
          { delay: '185ms', dur: '490ms', end: 3.1, peak: 0.72, inner: '61%', mid: '65.5%', outer: '70.5%' },
          { delay: '250ms', dur: '510ms', end: 2.35, peak: 0.48, inner: '62%', mid: '66%', outer: '70%' },
        ].map((ring, idx) => (
          <div
            key={idx}
            className="kora-ripple-ring absolute -left-[130px] -top-[130px] w-[260px] h-[260px] rounded-full"
            style={
              {
                '--ring-delay': ring.delay,
                '--ring-dur': ring.dur,
                '--ring-end': ring.end,
                '--ring-peak': ring.peak,
                background: `radial-gradient(circle, transparent ${ring.inner}, ${event.accent}44 ${ring.mid}, rgba(255,255,255,0.82) calc(${ring.mid} + 1.4%), ${event.accent}38 ${ring.outer}, transparent calc(${ring.outer} + 3.5%))`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
};
