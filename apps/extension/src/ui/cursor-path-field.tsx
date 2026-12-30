import { formatNumber } from '../platform/i18n';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  cursorMotionSegment,
  type CursorMotion,
  type CursorMotionPoint,
} from '../features/video/project/cursor-motion';

type Point = Pick<CursorMotionPoint, 'x' | 'y'>;
type Drag = {
  source: CursorMotion;
  pointer: number;
  point: CursorMotionPoint;
  left: number;
  top: number;
  width: number;
  height: number;
};
const coordinate = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
const xy = (p: Point) => `${100 * p.x} ${100 * p.y}`;

// A hold jumps to the next position. Only authored points have interactive handles.
function pathFor(motion: CursorMotion) {
  const { keys } = cursorMotionSegment(motion);
  return keys
    .map((p, index) => {
      const prev = keys[index - 1];
      if (!prev || prev.interpolation === 'hold') return 'M' + xy(p);
      if (!prev.outgoing && !p.incoming) return 'L' + xy(p);
      return `C${xy(prev.outgoing ?? prev)} ${xy(p.incoming ?? p)} ${xy(p)}`;
    })
    .join(' ');
}

/** One direct manipulation surface for the authored cursor points and the preview path. */
export function CursorPathField({
  motion,
  disabled,
  label,
  name,
  onSelect,
  onChange,
}: {
  motion: CursorMotion;
  disabled: boolean;
  label: string;
  name(index: number): string;
  onSelect(index: number): void;
  onChange(id: string, value: Point): void;
}) {
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [draft, setDraft] = useState<CursorMotionPoint | null>(null);
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    suppressClick.current = true;
    setDraft(null);
  }
  useLayoutEffect(() => {
    cancel();
  }, [motion, disabled]);
  const current =
    draft && drag.current?.source === motion && !disabled
      ? { ...motion, points: motion.points.map((p) => (p.id === draft.id ? draft : p)) }
      : motion;
  const read = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId || disabled || d.source !== motion) return null;
    const dx = event.clientX - d.left,
      dy = event.clientY - d.top;
    if (dx || dy) suppressClick.current = true;
    return {
      ...d.point,
      x: dx ? coordinate(d.point.x + dx / d.width) : d.point.x,
      y: dy ? coordinate(d.point.y + dy / d.height) : d.point.y,
    };
  };
  return (
    <div
      data-ui="gallery.videoReview.cursorMotionPathSchematic"
      role="group"
      aria-label={label}
      className={[
        'relative min-w-0 rounded-[var(--sniptale-control-radius)]',
        'border border-[var(--sniptale-color-field-border)] bg-[var(--sniptale-color-field)]',
        'p-3 text-[var(--sniptale-color-accent)]',
      ].join(' ')}
    >
      <div className="relative aspect-video w-full max-h-40 min-h-20">
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
          fill="none"
        >
          <path
            d="M50 0V100 M0 50H100"
            stroke="var(--sniptale-color-border-soft)"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={pathFor(current)}
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {current.points.map((point, index) => {
          const title =
            name(index) +
            ' · X ' +
            formatNumber(point.x * 100, { maximumFractionDigits: 1 }) +
            '%, Y ' +
            formatNumber(point.y * 100, { maximumFractionDigits: 1 }) +
            '%';
          return (
            <button
              type="button"
              key={point.id}
              aria-label={title}
              title={title}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
              disabled={disabled}
              style={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}
              className={[
                'absolute grid size-6 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full',
                'enabled:cursor-grab hover:z-10 focus-visible:z-10 active:cursor-grabbing',
              ].join(' ')}
              onPointerDown={(event) => {
                if (disabled || event.button !== 0 || drag.current) return;
                const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
                if (!bounds?.width || !bounds.height) return;
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
                suppressClick.current = false;
                drag.current = {
                  source: motion,
                  pointer: event.pointerId,
                  point,
                  left: event.clientX,
                  top: event.clientY,
                  width: bounds.width,
                  height: bounds.height,
                };
              }}
              onPointerMove={(event) => {
                const next = read(event);
                if (next) setDraft(next);
              }}
              onPointerUp={(event) => {
                const original = drag.current?.point;
                const next = read(event);
                if (!next || !original) return;
                drag.current = null;
                setDraft(null);
                if (next.x !== original.x || next.y !== original.y)
                  onChange(next.id, { x: next.x, y: next.y });
              }}
              onLostPointerCapture={(event) => {
                if (drag.current?.pointer === event.pointerId) cancel();
              }}
              onPointerCancel={(event) => {
                if (drag.current?.pointer === event.pointerId) cancel();
              }}
              onBlur={cancel}
              onClick={(event) => {
                if (!event.detail || !suppressClick.current) onSelect(index);
                suppressClick.current = false;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && drag.current) {
                  event.preventDefault();
                  event.stopPropagation();
                  cancel();
                  return;
                }
                if (disabled || drag.current || event.altKey || event.metaKey || event.ctrlKey)
                  return;
                const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
                const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
                if (!dx && !dy) return;
                event.preventDefault();
                event.stopPropagation();
                const step = event.shiftKey ? 0.1 : 0.01;
                const x = dx ? coordinate(point.x + dx * step) : point.x;
                const y = dy ? coordinate(point.y + dy * step) : point.y;
                if (x !== point.x || y !== point.y) onChange(point.id, { x, y });
              }}
            >
              <span
                className={
                  index === 0
                    ? 'size-3 rounded-full border-2 border-current bg-[var(--sniptale-color-surface-panel)]'
                    : 'size-3 rounded-full border-2 border-[var(--sniptale-color-surface-panel)] bg-current'
                }
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
