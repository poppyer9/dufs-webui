import { useEffect } from "react";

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
