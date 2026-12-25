import { useEffect, useRef, useState } from 'react';

function getViewportContentWidth(viewport: HTMLDivElement) {
  const computedStyle = window.getComputedStyle(viewport);
  const paddingLeft = Number.parseFloat(computedStyle.paddingLeft) || 0;
  const paddingRight = Number.parseFloat(computedStyle.paddingRight) || 0;

  return Math.max(0, viewport.clientWidth - paddingLeft - paddingRight);
}

function createScrollPosition() {
  let top = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => top,
    publish(value: number) {
      if (value === top) return;
      top = value;
      listeners.forEach((notify) => notify());
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
}

export function useGalleryViewportState(viewportMounted = true) {
  const [scroll] = useState(createScrollPosition);
  const [viewportHeight, setViewportHeight] = useState(720);
  const [gridWidth, setGridWidth] = useState(1200);

  const gridViewportRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mediaImportInputRef = useRef<HTMLInputElement | null>(null);
  const mediaImportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const webSnapshotImportInputRef = useRef<HTMLInputElement | null>(null);
  const webSnapshotImportTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const viewport = gridViewportRef.current;
    if (!viewportMounted || !viewport) {
      return undefined;
    }

    const updateMeasurements = () => {
      setGridWidth(getViewportContentWidth(viewport));
      setViewportHeight(viewport.clientHeight);
      scroll.publish(viewport.scrollTop);
    };

    let scrollFrame: number | null = null;
    const updateScroll = () => {
      if (scrollFrame !== null) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        scroll.publish(viewport.scrollTop);
      });
    };

    updateMeasurements();
    const observer = new ResizeObserver(updateMeasurements);
    observer.observe(viewport);
    viewport.addEventListener('scroll', updateScroll, { passive: true });

    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', updateScroll);
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
    };
  }, [viewportMounted, scroll]);

  return {
    subscribeScroll: scroll.subscribe,
    gridViewportRef,
    gridWidth,
    importInputRef,
    importTriggerRef,
    mediaImportInputRef,
    mediaImportTriggerRef,
    webSnapshotImport: {
      inputRef: webSnapshotImportInputRef,
      triggerRef: webSnapshotImportTriggerRef,
    },
    get scrollTop() {
      return scroll.read();
    },
    viewportHeight,
  };
}
