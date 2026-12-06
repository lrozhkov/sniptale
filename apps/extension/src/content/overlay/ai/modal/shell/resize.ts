import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { AI_DRAWER_EDGE_GAP } from './dock';

const DEFAULT_WIDTH = 460;
const MIN_WIDTH = 360;
const MAX_WIDTH = 760;
const KEYBOARD_STEP = 24;

let rememberedDrawerWidth: number | null = null;

export function getInitialAIDrawerWidth(): number {
  return rememberedDrawerWidth ?? DEFAULT_WIDTH;
}

export function resetAIDrawerWidthForTests(): void {
  rememberedDrawerWidth = null;
}

export function resolveAIDrawerAvailableWidth(args: {
  viewportWidth: number;
  rightInset?: number;
  uiScale?: number;
}): number {
  const safeScale =
    args.uiScale !== undefined && Number.isFinite(args.uiScale) && args.uiScale > 0
      ? args.uiScale
      : 1;
  const safeRightInset = Math.max(AI_DRAWER_EDGE_GAP, args.rightInset ?? AI_DRAWER_EDGE_GAP);
  const effectiveViewportWidth =
    (args.viewportWidth > 0
      ? args.viewportWidth
      : DEFAULT_WIDTH + safeRightInset + AI_DRAWER_EDGE_GAP) / safeScale;
  return Math.max(
    0,
    Math.min(MAX_WIDTH, effectiveViewportWidth - safeRightInset - AI_DRAWER_EDGE_GAP)
  );
}

/** Local right-anchored drawer width. Cancellation restores the width from before the gesture. */
export function useAIDrawerResize(
  drawerRef: RefObject<HTMLElement | null>,
  open: boolean,
  uiScale = 1,
  rightInset = AI_DRAWER_EDGE_GAP,
  preferredWidth?: number,
  onPreferredWidthChange?: (nextWidth: number) => void
) {
  const safeScale = Number.isFinite(uiScale) && uiScale > 0 ? uiScale : 1;
  const initialWidth = preferredWidth ?? getInitialAIDrawerWidth();
  const [width, setWidth] = useState(initialWidth);
  const [ariaWidth, setAriaWidth] = useState(initialWidth);
  const [maxWidth, setMaxWidth] = useState(MAX_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const widthRef = useRef(width);
  const preferredWidthRef = useRef(initialWidth);
  if (preferredWidth !== undefined) {
    preferredWidthRef.current = preferredWidth;
  }
  const onPreferredWidthChangeRef = useRef(onPreferredWidthChange);
  onPreferredWidthChangeRef.current = onPreferredWidthChange;
  const gestureRef = useRef<{
    pointerId: number;
    origin: number;
    startX: number;
    target: HTMLElement;
  } | null>(null);

  const availableWidth = useCallback(
    () =>
      resolveAIDrawerAvailableWidth({
        viewportWidth: window.innerWidth,
        rightInset,
        uiScale: safeScale,
      }),
    [rightInset, safeScale]
  );

  const updateWidth = useCallback(
    (next: number, persist = true) => {
      const maximum = availableWidth();
      const minimum = Math.min(MIN_WIDTH, maximum);
      const bounded = Math.round(Math.min(maximum, Math.max(minimum, next)));
      widthRef.current = bounded;
      if (persist) {
        rememberedDrawerWidth = bounded;
        preferredWidthRef.current = bounded;
        onPreferredWidthChangeRef.current?.(bounded);
      }
      setWidth(bounded);
      setMaxWidth(Math.round(maximum));
    },
    [availableWidth]
  );

  const releaseCapture = useCallback(
    (gesture: { pointerId: number; target: HTMLElement } | null) => {
      if (gesture?.target.hasPointerCapture?.(gesture.pointerId)) {
        gesture.target.releasePointerCapture(gesture.pointerId);
      }
    },
    []
  );

  const cancelResize = useCallback(() => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    setIsResizing(false);
    releaseCapture(gesture);
    if (!gesture) return;
    updateWidth(gesture.origin, true);
  }, [releaseCapture, updateWidth]);

  const cancelResizeRef = useRef(cancelResize);
  cancelResizeRef.current = cancelResize;

  useLayoutEffect(() => {
    if (!open) return;
    updateWidth(preferredWidthRef.current, false);
    const boundedMax = Math.round(availableWidth());
    setAriaWidth(Math.min(boundedMax, drawerRef.current?.offsetWidth || widthRef.current));
  }, [open, drawerRef, width, availableWidth, updateWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      updateWidth(preferredWidthRef.current, false);
      const boundedMax = Math.round(availableWidth());
      setAriaWidth(Math.min(boundedMax, drawerRef.current?.offsetWidth || widthRef.current));
    };
    const drawer = drawerRef.current;
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (drawer) {
      resizeObserver?.observe(drawer);
    }
    window.addEventListener('resize', measure);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open, drawerRef, availableWidth, updateWidth]);

  useLayoutEffect(() => {
    if (!open) {
      cancelResizeRef.current();
    }
  }, [open]);

  useLayoutEffect(
    () => () => {
      const activeGesture = gestureRef.current;
      gestureRef.current = null;
      setIsResizing(false);
      releaseCapture(activeGesture);
    },
    [releaseCapture]
  );

  return {
    width,
    ariaWidth,
    isResizing,
    minWidth: Math.round(Math.min(MIN_WIDTH, maxWidth)),
    maxWidth,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || gestureRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const origin = drawerRef.current?.offsetWidth || widthRef.current;
      gestureRef.current = {
        pointerId: event.pointerId,
        origin,
        startX: event.clientX,
        target: event.currentTarget,
      };
      setIsResizing(true);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const deltaX = (event.clientX - gesture.startX) / safeScale;
      // Right-anchored drawer: dragging left increases width.
      updateWidth(gesture.origin - deltaX, true);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      gestureRef.current = null;
      setIsResizing(false);
      releaseCapture(gesture);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      if (gestureRef.current?.pointerId === event.pointerId) cancelResize();
    },
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      if (gestureRef.current?.pointerId === event.pointerId) cancelResize();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const currentWidth = drawerRef.current?.offsetWidth || widthRef.current;
      const next =
        event.key === 'ArrowLeft'
          ? currentWidth + KEYBOARD_STEP
          : event.key === 'ArrowRight'
            ? currentWidth - KEYBOARD_STEP
            : event.key === 'Home'
              ? MIN_WIDTH
              : event.key === 'End'
                ? availableWidth()
                : null;
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      updateWidth(next, true);
    },
  };
}
