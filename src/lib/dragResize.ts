export function startHorizontalDrag(
  e: { preventDefault: () => void; clientX: number },
  onDelta: (dx: number) => void,
  onEnd?: () => void,
): void {
  e.preventDefault();
  const startX = e.clientX;
  const onMove = (ev: MouseEvent) => onDelta(ev.clientX - startX);
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    onEnd?.();
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}

export function startHorizontalResize(
  e: { preventDefault: () => void; clientX: number },
  initialWidth: number,
  direction: 1 | -1,
  onWidth: (nextWidth: number) => void,
): void {
  startHorizontalDrag(e, (dx) => onWidth(initialWidth + dx * direction));
}
