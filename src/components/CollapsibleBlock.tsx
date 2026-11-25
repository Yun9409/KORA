import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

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
    <section
      className={`rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] overflow-hidden ${className}`}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 min-h-[52px]">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF] rounded-lg"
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
          <ChevronDown
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </div>

      {isOpen && (
        <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-[#1D212B]">
          {children}
        </div>
      )}
    </section>
  );
};
