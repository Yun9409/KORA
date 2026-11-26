import React, { useEffect, useState } from 'react';

interface NumericInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  allowMinusOne?: boolean;
  allowFloat?: boolean;
  fallbackOnEmpty?: number;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

/**
 * Unrestricted numeric input that lets users freely select-all, clear to "",
 * type "-", "-1", or decimals without fighting cursor position or snapping mid-typing.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  allowMinusOne = false,
  allowFloat = false,
  fallbackOnEmpty = 0,
  placeholder,
  className = '',
  ariaLabel,
}) => {
  const [draft, setDraft] = useState<string>(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const clampValue = (n: number): number => {
    if (allowMinusOne && n === -1) return -1;
    let res = allowFloat ? n : Math.trunc(n);
    if (min !== undefined && res < min) res = min;
    if (max !== undefined && res > max) res = max;
    return res;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Allow empty string, '-', '.', '-.', or valid numeric text while editing
    if (
      raw === '' ||
      raw === '-' ||
      (allowFloat && (raw === '.' || raw === '-.' || /^-?\d*\.\d*$/.test(raw))) ||
      /^-?\d+$/.test(raw)
    ) {
      setDraft(raw);
      if (raw !== '' && raw !== '-' && raw !== '.' && raw !== '-.') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          if (allowMinusOne && parsed === -1) {
            onChange(-1);
          } else if (
            (min === undefined || parsed >= min) &&
            (max === undefined || parsed <= max)
          ) {
            onChange(allowFloat ? parsed : Math.trunc(parsed));
          }
        }
      }
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      const next = allowMinusOne && fallbackOnEmpty === -1 ? -1 : clampValue(fallbackOnEmpty);
      onChange(next);
      setDraft(String(next));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = clampValue(parsed);
    onChange(clamped);
    setDraft(String(clamped));
  };

  return (
    <input
      type="text"
      inputMode={allowFloat ? 'decimal' : 'numeric'}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};
