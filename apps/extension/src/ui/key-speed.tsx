import { type CSSProperties, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { InspectorCurve, InspectorParameterRow } from './compact-inspector-controls/layout';
import type { KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
import {
  focusIntervalSpeed,
  type QuickEditFocusKey,
} from '../features/video/project/motion/focus-keyframes';
import { translate } from '../platform/i18n';

type Edge = keyof KeySpeed;

interface SpeedInterval {
  name: string;
  from: number;
  to: number;
  speed: KeySpeed;
  commit(speed: KeySpeed): void;
}

const percentage = (n: number) => Math.round(n * 100) + '%';
// Leave 6px at either end of the plot for the shared slider hit targets.
const y = (speed: number) => 38 - 16 * speed;

/** The derivative of the cubic position curve is a quadratic Bézier. */
export function KeySpeedGraph({ interval }: { interval: SpeedInterval }) {
  const pointer = useRef<{
    id: number;
    edge: Edge;
    interval: SpeedInterval;
    origin: number;
    scale: number;
  } | null>(null);
  const [preview, setPreview] = useState<{ owner: SpeedInterval; speed: KeySpeed }>();
  const speed = preview?.owner === interval ? preview.speed : interval.speed;
  const { start, end } = speed;
  function change(edge: Edge, value: number) {
    const limit = 2 - interval.speed[edge === 'start' ? 'end' : 'start'];
    return {
      ...interval.speed,
      [edge]: Math.min(limit, Math.max(0, Math.round(value * 100) / 100)),
    };
  }
  function finish(next?: KeySpeed) {
    pointer.current = null;
    setPreview(undefined);
    if (next && (next.start !== interval.speed.start || next.end !== interval.speed.end))
      interval.commit(next);
  }
  const label = translate('gallery.videoReview.keySpeedGraph');
  function handle(edge: Edge) {
    const initial = edge === 'start';
    const name = translate(
      initial ? 'gallery.videoReview.keySpeedStart' : 'gallery.videoReview.keySpeedEnd'
    );
    const max = 2 - interval.speed[initial ? 'end' : 'start'];
    const value = speed[edge];
    return (
      <button
        type="button"
        role="slider"
        aria-orientation="vertical"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={Math.round(max * 100)}
        aria-valuenow={Math.round(value * 100)}
        aria-valuetext={percentage(value)}
        title={name + ' · ' + percentage(value)}
        style={
          {
            left: initial ? '0%' : '100%',
            '--curve-level': y(value) / 44,
            cursor: 'ns-resize',
          } as CSSProperties
        }
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.01 : 0.05;
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? max
                : e.key === 'ArrowUp' || e.key === 'ArrowRight'
                  ? value + step
                  : e.key === 'ArrowDown' || e.key === 'ArrowLeft'
                    ? value - step
                    : null;
          if (next === null) return;
          e.preventDefault();
          e.stopPropagation();
          if (!pointer.current) finish(change(edge, next));
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || pointer.current) return;
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = { id: e.pointerId, edge, interval, origin: e.clientY, scale: 16 };
        }}
        onPointerMove={(e) => {
          const drag = pointer.current;
          if (!drag || drag.id !== e.pointerId || drag.interval !== interval) return;
          setPreview({
            owner: interval,
            speed: change(edge, interval.speed[edge] + (drag.origin - e.clientY) / drag.scale),
          });
        }}
        onPointerUp={(e) => {
          const drag = pointer.current;
          if (!drag || drag.id !== e.pointerId) return;
          finish(
            drag.interval === interval && drag.origin !== e.clientY
              ? change(edge, interval.speed[edge] + (drag.origin - e.clientY) / drag.scale)
              : undefined
          );
        }}
        onLostPointerCapture={() => finish()}
        onPointerCancel={() => finish()}
        onBlur={() => finish()}
      />
    );
  }
  return (
    <InspectorParameterRow
      label={translate('gallery.videoReview.rampSpeed')}
      dataUi="key-speed-graph"
    >
      <div
        className="min-w-0 w-full text-xs tabular-nums"
        title={`${interval.name} · ${interval.from.toFixed(1)} – ${interval.to.toFixed(1)}`}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !pointer.current) return;
          e.preventDefault();
          e.stopPropagation();
          finish();
        }}
      >
        <InspectorCurve label={label}>
          <svg viewBox="0 0 200 44" aria-hidden="true" preserveAspectRatio="none">
            <path stroke="currentColor" opacity=".14" d="M0 6H200M0 38H200" />
            <path stroke="currentColor" strokeDasharray="3 3" opacity=".35" d="M0 22H200" />
            <path
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              d={`M0 ${y(start)} Q100 ${y(3 - start - end)} 200 ${y(end)}`}
            />
          </svg>
          {handle('start')}
          {handle('end')}
        </InspectorCurve>
        <div className="flex justify-between gap-1 text-[var(--sniptale-color-text-secondary)]">
          <span>{percentage(start)}</span>
          <span>{percentage(end)}</span>
        </div>
      </div>
    </InspectorParameterRow>
  );
}

/** Only a continuous, mapped span has an editable speed curve. */
export function FocusSpeedControl({
  keys,
  index,
  from,
  to,
  onChange,
}: {
  keys: readonly QuickEditFocusKey[];
  index: number;
  from: number | null;
  to: number | null;
  onChange(speed: KeySpeed): void;
}) {
  const commit = useRef(onChange);
  useLayoutEffect(() => {
    commit.current = onChange;
  }, [onChange]);
  const label = translate('gallery.videoReview.keySpeedGraph');
  const key = keys[index];
  const value = focusIntervalSpeed(keys, index);
  const start = value?.start,
    end = value?.end;
  const interval = useMemo<SpeedInterval | null>(
    () =>
      from !== null && to !== null && to > from && start !== undefined && end !== undefined
        ? {
            name: label,
            from,
            to,
            speed: { start, end },
            commit: (v) => commit.current(v),
          }
        : null,
    [from, to, start, end, label]
  );
  return interval && key ? <KeySpeedGraph key={key.id} interval={interval} /> : null;
}
