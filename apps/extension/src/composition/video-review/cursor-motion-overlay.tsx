import { translate } from '../../platform/i18n';
import { visibleCursorPoint, type CursorVisibility } from './cursor-visibility';
import { useId, useEffect, useRef, useState } from 'react';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import { sampleCursorFocusSegment } from '../../features/video/project/cursor-focus-path/evaluator';
import {
  projectQuickEditPoint,
  invertQuickEditProjection,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import { resolveCursorMotionPointName } from './keyframe-markers';

/** Handles use the same presented plane and inverse projection as content editing. */
export function ReviewCursorMotionOverlay(props: {
  path: CursorFocusPath;
  selectedKeyId?: string;
  onSelect?(id: string, time: number): void;
  onChange(path: CursorFocusPath): void;
  output: { width: number; height: number };
  video: { x: number; y: number; width: number; height: number };
  visibility?: CursorVisibility | undefined;
  projection?: QuickEditHomography | undefined;
}) {
  const maskId = useId();
  const { visibility } = props;
  const [draft, setDraft] = useState<CursorFocusPath | null>(null);
  const gesture = useRef<{
    pointer: number;
    id: string;
    before: CursorFocusPath;
    after: CursorFocusPath;
  } | null>(null);
  const cancel = () => {
    gesture.current = null;
    setDraft(null);
  };
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
    };
  }, []);
  const path = draft ?? props.path;
  const segment = path.segments[0];
  if (!segment) return null;
  const point = (p: { x: number; y: number }) => {
    const v = {
      x: props.video.x + p.x * props.video.width,
      y: props.video.y + p.y * props.video.height,
    };
    return props.projection ? projectQuickEditPoint(props.projection, v) : v;
  };
  const visible = (p: { x: number; y: number }) => !visibility || visibleCursorPoint(visibility, p);
  const editable = (id: string) => {
    const key = segment.keys.find((key) => key.id === id);
    const p = key && point(key);
    return p && visible(p);
  };
  const points = (list: readonly { x: number; y: number }[]) =>
    list.map(({ x, y }) => `${x},${y}`).join(' ');
  const samples = sampleCursorFocusSegment(segment, path.smoothing).map(point);
  return (
    <svg
      data-ui="gallery.videoReview.cursorMotionPath"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
      viewBox={`0 0 ${props.output.width} ${props.output.height}`}
      aria-label={translate('gallery.videoReview.cursorMotionTrack')}
      onPointerMove={(e) => {
        const d = gesture.current;
        if (!d || d.pointer !== e.pointerId) return;
        e.stopPropagation();
        const bounds = e.currentTarget.getBoundingClientRect();
        if (!bounds.width || !bounds.height || !editable(d.id)) return;
        const screen = {
          x: ((e.clientX - bounds.left) * props.output.width) / bounds.width,
          y: ((e.clientY - bounds.top) * props.output.height) / bounds.height,
        };
        const inverse = props.projection && invertQuickEditProjection(props.projection);
        if (!visible(screen) || (props.projection && !inverse)) return;
        const p = inverse ? projectQuickEditPoint(inverse, screen) : screen;
        if (!p) return;
        const x = Math.max(0, Math.min(1, (p.x - props.video.x) / props.video.width));
        const y = Math.max(0, Math.min(1, (p.y - props.video.y) / props.video.height));
        const projected = point({ x, y });
        if (!projected || !visible(projected)) return;
        d.after = {
          ...d.before,
          segments: d.before.segments.map((s) => ({
            ...s,
            keys: s.keys.map((k) => (k.id === d.id ? { ...k, x, y } : k)),
          })),
        };
        setDraft(d.after);
      }}
      onPointerUp={(e) => {
        const d = gesture.current;
        if (!d || d.pointer !== e.pointerId) return;
        e.stopPropagation();
        cancel();
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
        if (d.after !== d.before && editable(d.id)) props.onChange(d.after);
      }}
      onPointerCancel={cancel}
    >
      {visibility && (
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x={0}
            y={0}
            width={props.output.width}
            height={props.output.height}
          >
            <polygon points={points(visibility.window)} fill="white" />
            {visibility.covers.map((cover, index) => (
              <polygon key={index} points={points(cover)} fill="black" />
            ))}
          </mask>
        </defs>
      )}
      <polyline
        mask={visibility ? `url(#${maskId})` : undefined}
        points={samples.every((p) => p !== null) ? points(samples) : ''}
        fill="none"
        stroke="var(--sniptale-color-canvas-selection)"
        strokeWidth={2}
        strokeDasharray="5 4"
      />
      {segment.keys.map((key, index) => {
        const p = point(key);
        if (!p || !visible(p)) return null;
        const { boundary, label } = resolveCursorMotionPointName(index, segment.keys.length);
        return (
          <g key={key.id}>
            <circle
              data-cursor-motion-point={key.id}
              className="pointer-events-auto cursor-grab active:cursor-grabbing"
              cx={p.x}
              cy={p.y}
              r={11}
              fill="transparent"
              role="button"
              tabIndex={0}
              aria-label={label}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  props.onSelect?.(key.id, key.time);
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                props.onSelect?.(key.id, key.time);
                gesture.current = {
                  pointer: e.pointerId,
                  id: key.id,
                  before: props.path,
                  after: props.path,
                };
                e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
              }}
            >
              <title>{label}</title>
            </circle>
            <circle
              className="pointer-events-none"
              cx={p.x}
              cy={p.y}
              r={key.id === props.selectedKeyId ? 9 : 8}
              fill={
                key.id === props.selectedKeyId ? 'var(--sniptale-color-canvas-selection)' : '#fff'
              }
              stroke="var(--sniptale-color-canvas-selection)"
              strokeWidth={1.25}
            />
            {boundary === 'start' ? (
              <polygon
                points={`${p.x - 2.5},${p.y - 3.5} ${p.x - 2.5},${p.y + 3.5} ${p.x + 3.5},${p.y}`}
                fill={
                  key.id === props.selectedKeyId ? '#fff' : 'var(--sniptale-color-canvas-selection)'
                }
                aria-hidden="true"
                className="pointer-events-none"
              />
            ) : boundary === 'end' ? (
              <rect
                x={p.x - 3}
                y={p.y - 3}
                width={6}
                height={6}
                rx={1}
                fill={
                  key.id === props.selectedKeyId ? '#fff' : 'var(--sniptale-color-canvas-selection)'
                }
                aria-hidden="true"
                className="pointer-events-none"
              />
            ) : (
              <text
                x={p.x}
                y={p.y + 3.5}
                fontSize={10}
                textAnchor="middle"
                fill={
                  key.id === props.selectedKeyId ? '#fff' : 'var(--sniptale-color-canvas-selection)'
                }
                aria-hidden="true"
                className="pointer-events-none select-none"
              >
                {index}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
