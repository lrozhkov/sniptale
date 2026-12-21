import { useMemo, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
import {
  focusIntervalSpeed,
  type QuickEditFocusKey,
} from '../features/video/project/motion/focus-keyframes';
import { translate } from '../platform/i18n';

type Edge = keyof KeySpeed;

export interface SpeedInterval {
  name: string;
  from: number;
  to: number;
  speed: KeySpeed;
  commit(speed: KeySpeed): void;
  close(): void;
}

const percentage = (n: number) => Math.round(n * 100) + '%';
const y = (speed: number) => 54 - 22 * speed;

/** The derivative of the cubic position curve is a quadratic Bézier. */
export function KeySpeedGraph({
  interval,
  wide = false,
}: {
  interval: SpeedInterval;
  wide?: boolean;
}) {
  const graph = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!wide) graph.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [wide]);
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
        className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 touch-none
          cursor-ns-resize place-items-center rounded-full hover:bg-current/10 focus-visible:ring-1"
        style={{ left: initial ? '0%' : '100%', top: y(value) }}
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
          pointer.current = { id: e.pointerId, edge, interval, origin: e.clientY, scale: 22 };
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
      >
        <span className="size-2.5 rounded-full border-2 border-current bg-[var(--sniptale-color-surface-panel)]" />
      </button>
    );
  }
  const close = (
    <button
      type="button"
      title={translate('gallery.videoReview.closeSpeedGraph')}
      className="ml-auto grid size-6 shrink-0 place-items-center rounded hover:bg-current/10"
      aria-label={translate('gallery.videoReview.closeSpeedGraph')}
      onClick={interval.close}
    >
      <X size={14} />
    </button>
  );
  const left = (
    <span>
      {translate('gallery.videoReview.keySpeedStart')} {percentage(start)}
    </span>
  );
  const right = (
    <span>
      {translate('gallery.videoReview.keySpeedEnd')} {percentage(end)}
    </span>
  );
  return (
    <section
      ref={graph}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (pointer.current) finish();
        else interval.close();
      }}
      aria-label={label}
      data-ui="key-speed-graph"
      className={
        'flex min-w-0 text-xs tabular-nums ' +
        (wide ? 'w-full items-center gap-3 px-3' : 'flex-col px-2 py-1')
      }
    >
      <div className={'flex min-w-0 ' + (wide ? 'w-28 flex-col gap-1' : 'items-center gap-2')}>
        <span className="min-w-0 truncate font-medium">{interval.name}</span>
        <span className="shrink-0 opacity-70">
          {interval.from.toFixed(1)} – {interval.to.toFixed(1)}
        </span>
        {!wide && <span className="ml-auto">{close}</span>}
      </div>
      {wide && left}
      <div className={'relative mx-3 h-16 ' + (wide ? 'flex-1' : '')}>
        <svg
          viewBox="0 0 200 64"
          aria-hidden="true"
          preserveAspectRatio="none"
          className="size-full"
        >
          <path stroke="currentColor" opacity=".14" d="M0 10H200M0 54H200" />
          <path stroke="currentColor" strokeDasharray="3 3" opacity=".35" d="M0 32H200" />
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
      </div>
      {wide ? (
        <>
          {right}
          {close}
        </>
      ) : (
        <div className="flex justify-between gap-1">
          {left}
          {right}
        </div>
      )}
    </section>
  );
}

/** Gallery presents the graph on the timeline. Native uses the inline editor. */
export function FocusSpeedControl({
  keys,
  index,
  from,
  to,
  onChange,
  show,
}: {
  keys: readonly QuickEditFocusKey[];
  index: number;
  from: number | null;
  to: number | null;
  onChange(speed: KeySpeed): void;
  show?: ((interval: SpeedInterval) => () => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const commit = useRef(onChange);
  commit.current = onChange;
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
            close: () => setOpen(false),
            commit: (v) => commit.current(v),
          }
        : null,
    [from, to, start, end, label]
  );
  useLayoutEffect(() => {
    if (open && show && interval) return show(interval);
  }, [open, show, interval]);
  if (!interval || !key) return null;
  return (
    <>
      <button
        type="button"
        className="w-full rounded py-1 hover:bg-current/10 aria-expanded:bg-[var(--sniptale-color-surface-active)]"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && !show && <KeySpeedGraph interval={interval} />}
    </>
  );
}
