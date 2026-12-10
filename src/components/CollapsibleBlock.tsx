import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface CollapsibleBlockProps {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  /** Optional controlled open state (overrides internal state when provided) */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const CollapsibleBlock: React.FC<CollapsibleBlockProps> = ({
  title,
  subtitle,
  defaultOpen = true,
  open,
  onOpenChange,
  headerRight,
  children,
  className = '',
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = open !== undefined ? open : internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <section className={`kora-surface rounded-2xl overflow-hidden ${className}`}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 min-h-[54px] transition-colors hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-lg"
        >
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          <span className="kora-btn-glass w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-300 shrink-0">
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ease-out ${
                isOpen ? 'rotate-180 text-indigo-500 dark:text-indigo-400' : ''
              }`}
            />
          </span>
        </button>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="content"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="px-4 pb-4 pt-1 border-t border-slate-200/70 dark:border-white/[0.06]"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
