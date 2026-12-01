import React from 'react';
import { AnimatePresence, motion } from 'motion/react';

export interface DropletLaunchEvent {
  id: number;
  x: number;
  y: number;
  accent: string;
}

interface DropletTransitionOverlayProps {
  event: DropletLaunchEvent | null;
}

const MICRO_DROPLETS = [
  { dx: -26, dy: -22, size: 5.5, delay: 0.125 },
  { dx: 28, dy: -16, size: 4.5, delay: 0.135 },
  { dx: -20, dy: 24, size: 4.5, delay: 0.14 },
  { dx: 24, dy: 20, size: 5.5, delay: 0.13 },
];

/**
 * Home-only liquid droplet drop + concentric glass ripple transition.
 * A glossy water droplet falls onto the tapped Home card coordinate,
 * then radiates refractive glass ripples outward as the target feature opens.
 */
export const DropletTransitionOverlay: React.FC<DropletTransitionOverlayProps> = ({
  event,
}) => {
  return (
    <AnimatePresence>
      {event && (
        <div
          key={event.id}
          aria-hidden="true"
          className="fixed inset-0 z-[70] pointer-events-none overflow-hidden"
        >
          {/* Origin Anchor at Exact Tap/Click Point */}
          <div
            className="absolute"
            style={{ left: event.x, top: event.y }}
          >
            {/* 1. Translucent Glossy Water Droplet Dropping into Surface */}
            <motion.svg
              width="28"
              height="36"
              viewBox="0 0 28 36"
              fill="none"
              className="absolute -left-[14px] -top-[28px] overflow-visible"
              initial={{ y: -56, scaleX: 0.78, scaleY: 1.24, opacity: 0 }}
              animate={{
                y: [-56, -12, 6, 10],
                scaleX: [0.78, 0.88, 1.38, 1.65],
                scaleY: [1.24, 1.15, 0.42, 0.14],
                opacity: [0, 0.98, 0.9, 0],
              }}
              transition={{
                duration: 0.21,
                times: [0, 0.56, 0.84, 1],
                ease: [0.45, 0.04, 0.85, 0.3],
              }}
            >
              <defs>
                <radialGradient
                  id={`drop-body-${event.id}`}
                  cx="36%"
                  cy="34%"
                  r="68%"
                >
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
                  <stop offset="42%" stopColor={event.accent} stopOpacity="0.62" />
                  <stop offset="100%" stopColor={event.accent} stopOpacity="0.16" />
                </radialGradient>
              </defs>
              <path
                d="M14 2C14 2 24 14.5 24 22.5C24 28.299 19.523 33 14 33C8.477 33 4 28.299 4 22.5C4 14.5 14 2 14 2Z"
                fill={`url(#drop-body-${event.id})`}
                stroke="rgba(255,255,255,0.85)"
                strokeWidth="1.25"
              />
              {/* Crisp curved glass specular highlight */}
              <ellipse
                cx="10.8"
                cy="20.5"
                rx="2.3"
                ry="4.2"
                transform="rotate(-14 10.8 20.5)"
                fill="rgba(255,255,255,0.88)"
              />
            </motion.svg>

            {/* 2. Surface Impact Caustic Bloom */}
            <motion.div
              className="absolute -left-16 -top-16 w-32 h-32 rounded-full"
              style={{
                background: `radial-gradient(circle, rgba(255,255,255,0.62) 0%, ${event.accent}52 38%, transparent 72%)`,
              }}
              initial={{ scale: 0.15, opacity: 0 }}
              animate={{ scale: [0.15, 1.35, 2.2], opacity: [0, 0.85, 0] }}
              transition={{
                delay: 0.125,
                duration: 0.34,
                ease: [0.16, 1, 0.3, 1],
              }}
            />

            {/* 3. Subtle Micro Splash Beads on Impact */}
            {MICRO_DROPLETS.map((bead, i) => (
              <motion.span
                key={i}
                className="absolute rounded-full"
                style={{
                  width: bead.size,
                  height: bead.size,
                  left: -bead.size / 2,
                  top: -bead.size / 2,
                  background: `radial-gradient(circle at 35% 35%, #FFFFFF, ${event.accent}AA)`,
                  boxShadow: 'inset 0 0.5px 0.5px rgba(255,255,255,0.9)',
                }}
                initial={{ x: 0, y: 0, scale: 0.3, opacity: 0 }}
                animate={{
                  x: [0, bead.dx * 0.72, bead.dx],
                  y: [0, bead.dy * 0.72, bead.dy + 6],
                  scale: [0.4, 1, 0.25],
                  opacity: [0, 0.9, 0],
                }}
                transition={{
                  delay: bead.delay,
                  duration: 0.24,
                  ease: [0.16, 1, 0.3, 1],
                }}
              />
            ))}

            {/* 4. Concentric Refractive Liquid Ripples (파형 확산) */}
            {[
              { delay: 0.12, duration: 0.46, maxScale: 10.5, borderWidth: 2, opacity: 0.88 },
              { delay: 0.18, duration: 0.50, maxScale: 9.2, borderWidth: 1.5, opacity: 0.65 },
              { delay: 0.24, duration: 0.52, maxScale: 7.4, borderWidth: 1, opacity: 0.44 },
            ].map((ring, idx) => (
              <motion.div
                key={idx}
                className="absolute -left-16 -top-16 w-32 h-32 rounded-full"
                style={{
                  border: `${ring.borderWidth}px solid rgba(255, 255, 255, 0.75)`,
                  boxShadow: `0 0 18px ${event.accent}66, inset 0 0 14px rgba(255, 255, 255, 0.32), inset 0 0 22px ${event.accent}33`,
                }}
                initial={{ scale: 0.14, opacity: 0 }}
                animate={{
                  scale: [0.14, ring.maxScale * 0.45, ring.maxScale],
                  opacity: [0, ring.opacity, 0],
                }}
                transition={{
                  delay: ring.delay,
                  duration: ring.duration,
                  times: [0, 0.28, 1],
                  ease: [0.16, 1, 0.3, 1],
                }}
              />
            ))}

            {/* 5. Expanding Translucent Glass Wave Wash */}
            <motion.div
              className="absolute -left-24 -top-24 w-48 h-48 rounded-full"
              style={{
                background: `radial-gradient(circle, transparent 42%, ${event.accent}24 68%, rgba(255,255,255,0.22) 82%, transparent 100%)`,
              }}
              initial={{ scale: 0.18, opacity: 0 }}
              animate={{
                scale: [0.18, 8.8],
                opacity: [0, 0.72, 0],
              }}
              transition={{
                delay: 0.13,
                duration: 0.48,
                ease: [0.16, 1, 0.3, 1],
              }}
            />
          </div>
        </div>
      )}
    </AnimatePresence>
  );
};
