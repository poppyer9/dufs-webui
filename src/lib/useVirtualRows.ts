import { useEffect, useState, type RefObject } from "react";

export interface VirtualRowRangeInput {
  totalItems: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
}

export interface VirtualRowRange {
  totalHeight: number;
  startIndex: number;
  endIndex: number;
  offsetTop: number;
}

export function computeVirtualRowRange({
  totalItems,
  rowHeight,
  scrollTop,
  viewportHeight,
  overscan = 6,
}: VirtualRowRangeInput): VirtualRowRange {
  if (totalItems <= 0 || rowHeight <= 0) {
    return { totalHeight: 0, startIndex: 0, endIndex: 0, offsetTop: 0 };
  }
  const totalHeight = totalItems * rowHeight;
  const effectiveHeight = viewportHeight > 0 ? viewportHeight : 720;
  const rawStart = Math.floor(scrollTop / rowHeight) - overscan;
  const startIndex = Math.max(0, rawStart);
  const visibleCount = Math.ceil(effectiveHeight / rowHeight) + overscan * 2;
  const endIndex = Math.min(totalItems, startIndex + visibleCount);
  return {
    totalHeight,
    startIndex,
    endIndex,
    offsetTop: startIndex * rowHeight,
  };
}

export interface VirtualGridRangeInput {
  totalItems: number;
  columns: number;
  rowStride: number;
  paddingTop: number;
  scrollTop: number;
  viewportHeight: number;
  overscanRows?: number;
}

export interface VirtualGridRange {
  totalRows: number;
  totalHeight: number;
  startRow: number;
  endRow: number;
  startIndex: number;
  endIndex: number;
  offsetTop: number;
}

export function computeVirtualGridRange({
  totalItems,
  columns,
  rowStride,
  paddingTop,
  scrollTop,
  viewportHeight,
  overscanRows = 2,
}: VirtualGridRangeInput): VirtualGridRange {
  const safeCols = Math.max(1, columns);
  const totalRows = Math.ceil(totalItems / safeCols);
  if (totalItems <= 0 || rowStride <= 0) {
    return { totalRows: 0, totalHeight: 0, startRow: 0, endRow: 0, startIndex: 0, endIndex: 0, offsetTop: 0 };
  }
  const effectiveHeight = viewportHeight > 0 ? viewportHeight : 720;
  const relScroll = Math.max(0, scrollTop - paddingTop);
  const startRow = Math.max(0, Math.floor(relScroll / rowStride) - overscanRows);
  const visibleRows = Math.ceil(effectiveHeight / rowStride) + overscanRows * 2;
  const endRow = Math.min(totalRows, startRow + visibleRows);
  return {
    totalRows,
    totalHeight: totalRows * rowStride,
    startRow,
    endRow,
    startIndex: startRow * safeCols,
    endIndex: Math.min(totalItems, endRow * safeCols),
    offsetTop: startRow * rowStride,
  };
}

export function useScrollContainerMetrics(ref: RefObject<HTMLElement | null>) {
  const [metrics, setMetrics] = useState({ scrollTop: 0, width: 960, height: 640 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const updateSize = () => {
      setMetrics((prev) => ({
        scrollTop: el.scrollTop,
        width: el.clientWidth || prev.width,
        height: el.clientHeight || prev.height,
      }));
    };

    const onScroll = () => {
      setMetrics((prev) => (prev.scrollTop === el.scrollTop ? prev : { ...prev, scrollTop: el.scrollTop }));
    };

    updateSize();
    el.addEventListener("scroll", onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateSize);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [ref]);

  return metrics;
}
