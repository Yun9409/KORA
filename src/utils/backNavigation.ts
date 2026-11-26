import { useEffect, useRef } from 'react';

type CloseCallback = () => void;

interface BackEntry {
  id: symbol;
  onClose: CloseCallback;
}

const overlayStack: BackEntry[] = [];

export function pushOverlayBackHandler(onClose: CloseCallback): () => void {
  const id = Symbol('kora-overlay');
  overlayStack.push({ id, onClose });
  return () => {
    const idx = overlayStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
  };
}

export function consumeTopOverlayBackHandler(): boolean {
  if (overlayStack.length === 0) return false;
  const top = overlayStack.pop();
  if (!top) return false;
  top.onClose();
  return true;
}

/**
 * Registers an open modal, drawer, lightbox, or inline editor on the LIFO Android Back stack.
 * When the user presses Android Back (or Escape), the topmost open overlay closes first.
 */
export function useOverlayBackHandler(isOpen: boolean, onClose: CloseCallback): void {
  const latestCloseRef = useRef<CloseCallback>(onClose);
  latestCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const remove = pushOverlayBackHandler(() => {
      latestCloseRef.current();
    });
    return remove;
  }, [isOpen]);
}
