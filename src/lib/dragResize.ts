export function startHorizontalResize(
  e: { preventDefault: () => void; clientX: number },
  initialWidth: number,
  direction: 1 | -1,
  onWidth: (nextWidth: number) => void,
): void {
  e.preventDefault();
  const startX = e.clientX;
  const onMove = (ev: MouseEvent) => onWidth(initialWidth + (ev.clientX - startX) * direction);
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}
