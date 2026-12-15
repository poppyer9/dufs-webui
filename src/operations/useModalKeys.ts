import { useEffect, type RefObject } from "react";

export function useModalKeys(options: {
  onEscape?: () => void;
  onEnter?: () => void;
  disabled?: boolean;
}): void {
  const { onEscape, onEnter, disabled = false } = options;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onEscape) {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) onEscape();
      } else if (e.key === "Enter" && onEnter) {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) onEnter();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [disabled, onEnter, onEscape]);
}

export function useOutsideDismiss(
  menuRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  ignoreRef?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target) || ignoreRef?.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onPointerDown, true);
    return () => window.removeEventListener("mousedown", onPointerDown, true);
  }, [ignoreRef, menuRef, onClose]);
}

export function clampPopoverPosition(
  x: number,
  y: number,
  menuWidth: number,
  maxMenuHeight: number,
): { left: number; top: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  return {
    left: Math.max(8, Math.min(x, vw - menuWidth)),
    top: Math.max(8, Math.min(y, vh - maxMenuHeight)),
  };
}
