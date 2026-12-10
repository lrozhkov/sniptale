import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import { readContentUiScaleCompensation } from '@sniptale/ui/floating-interactions/scale';

type FloatingPopoverPosition = { left: number; top: number };
type DragSession = {
  origin: FloatingPopoverPosition;
  pointerId: number;
  startX: number;
  startY: number;
};

const VIEWPORT_MARGIN = 8;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function clampPosition(
  element: HTMLElement | null,
  position: FloatingPopoverPosition
): FloatingPopoverPosition {
  const uiScale = element ? readContentUiScaleCompensation(element) : 1;
  const rect = element?.getBoundingClientRect();
  const width = rect && rect.width > 0 ? rect.width : (element?.offsetWidth ?? 400) * uiScale;
  const height = rect && rect.height > 0 ? rect.height : (element?.offsetHeight ?? 400) * uiScale;
  const margin = VIEWPORT_MARGIN * uiScale;
  return {
    left: clamp(position.left, margin, window.innerWidth - width - margin),
    top: clamp(position.top, margin, window.innerHeight - height - margin),
  };
}

export function useFloatingPopoverDrag(args: {
  basePosition: FloatingPopoverPosition;
  isOpen: boolean;
  popoverRef: RefObject<HTMLDivElement | null>;
  resetKey: string;
}) {
  const [manualPosition, setManualPosition] = useState<FloatingPopoverPosition | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const dragRef = useRef<DragSession | null>(null);

  useEffect(() => {
    dragRef.current = null;
    setIsDragging(false);
    setManualPosition(null);
  }, [args.isOpen, args.resetKey]);

  useEffect(() => {
    if (!args.isOpen || manualPosition === null) return;
    const element = args.popoverRef.current;
    const onResize = () => refresh();
    window.addEventListener('resize', onResize, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined' || !element ? null : new ResizeObserver(onResize);
    if (observer && element) observer.observe(element);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [args.isOpen, args.popoverRef, manualPosition]);

  const effectivePosition = manualPosition
    ? clampPosition(args.popoverRef.current, manualPosition)
    : args.basePosition;

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || (event.target as Element).closest('button')) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        origin: effectivePosition,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
      };
      setIsDragging(true);
    },
    [effectivePosition]
  );
  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      setManualPosition(
        clampPosition(args.popoverRef.current, {
          left: drag.origin.left + event.clientX - drag.startX,
          top: drag.origin.top + event.clientY - drag.startY,
        })
      );
    },
    [args.popoverRef]
  );
  const onPointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
  }, []);

  return {
    isDragging,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    position: effectivePosition,
  };
}

export type FloatingPopoverDrag = ReturnType<typeof useFloatingPopoverDrag>;
