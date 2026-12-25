import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { createPortal } from 'react-dom';
import {
  ReviewSelectionCommandSlotsContext,
  ReviewCommandMenuContext,
  type ReviewSelectionCommand,
} from './selection-command-slots';
import type { InspectorDisclosureProps } from '../../ui/compact-inspector-controls/shared';
import { ContentToolbarGroup } from '@sniptale/ui/content-toolbar';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import { isValidElement, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  useOverflowHintScope,
  useOverflowTitle,
} from '../../ui/compact-inspector-controls/overflow-hint';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import {
  ReviewIntervalMap,
  ReviewIntervalHintContext,
  reviewIntervalDuration,
} from './interval-timing';
import { Clock3, Volume2, VolumeX } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { reviewPrimaryModifierAriaKey } from './keyboard-context';

import {
  getControlPrimaryButtonClassName,
  getControlSecondaryButtonClassName,
} from '@sniptale/ui/control-language';

/** Timeline objects share one calm track-tinted surface and thin border across states. */
export function reviewTimelineItemTone(
  selected: boolean,
  kind: 'neutral' | 'cut' | 'speed' | 'focus' | 'transition' | 'style' = 'neutral'
): string {
  const tone = kind === 'neutral' ? '' : ` review-timeline-item-${kind}`;
  return `review-timeline-item${tone}${selected ? ' review-timeline-item-selected' : ''}`;
}

/** Consistent visible grips and hit areas across editable timeline lanes. */
export const reviewTimelineResizeHandleClassName =
  'review-timeline-resize-handle absolute inset-y-0 z-10 flex w-[10px] max-w-[34%] items-center justify-center ' +
  '!cursor-ew-resize disabled:!cursor-default [&_*]:!cursor-[inherit]';

const iconButtonBase =
  '!h-8 !w-8 !min-h-8 !shadow-none !border !border-solid !border-transparent ' +
  '!bg-transparent !text-[var(--sniptale-color-text-secondary)] ' +
  'enabled:hover:!text-[var(--sniptale-color-text-primary)] ' +
  'disabled:!text-[var(--sniptale-color-text-muted)] disabled:!bg-transparent disabled:opacity-40';

const iconSelection =
  ' aria-pressed:!text-[var(--sniptale-color-accent)] ' +
  'enabled:aria-pressed:hover:!text-[var(--sniptale-color-accent-emphasis)]';

/** Selected tools use an accent icon; hover brightens ordinary commands without a frame. */
export const reviewIconButtonClassName = iconButtonBase + iconSelection;

/** Compact lane toggles brighten their icon while retaining a quiet border. */
export const reviewCompactTrackButtonClassName =
  'review-track-compact ' + iconButtonBase + iconSelection;

/** Compact view-preference toggles stay neutral when active while preserving aria-pressed. */
export const reviewNeutralCompactTrackButtonClassName =
  'review-track-compact review-track-compact-neutral ' + iconButtonBase;

/** Lane status highlights suppression; aria-pressed still reports whether the lane is enabled. */
export const reviewTrackStatusButtonClassName =
  'review-track-status ' +
  iconButtonBase +
  ' enabled:aria-[pressed=false]:!text-[var(--sniptale-color-accent)] ' +
  'enabled:aria-[pressed=false]:hover:!text-[var(--sniptale-color-accent-emphasis)]';

/** Labelled commands share the transparent timeline-button states without a fixed icon width. */
export const reviewTextButtonClassName =
  reviewIconButtonClassName + ' !w-auto gap-2 !text-xs [&_svg]:shrink-0';

/** Keeps a timeline tool and its contextual values on one surface without disabling its options. */
export function ReviewToolGroup({
  active,
  label,
  children,
}: {
  active: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <ContentToolbarGroup
      dataUi="gallery.videoReview.toolGroup"
      className="review-tool-group"
      data-active={active ? 'true' : undefined}
      role={active ? 'group' : undefined}
      aria-label={active ? label : undefined}
    >
      {children}
    </ContentToolbarGroup>
  );
}

/** Reversible delete actions keep the same geometry with a distinct danger tone. */
export const reviewDeleteButtonClassName =
  reviewTextButtonClassName +
  ' review-inspector-danger enabled:hover:!text-[var(--sniptale-color-danger)] ' +
  'enabled:hover:!border-transparent';

/** Source placement and playback duration remain distinct without adding inspector rows. */
export function ReviewInterval({
  start,
  end,
  timeBasis = 'source',
  duration = end - start,
  resultDuration,
}: {
  start: number;
  end: number;
  timeBasis?: 'source' | 'result';
  duration?: number;
  resultDuration?: number;
}) {
  const map = useContext(ReviewIntervalMap);
  const locale = useAppLocale();
  const format = (value: number) => formatNumber(value, { maximumFractionDigits: 2 }, locale);
  const seconds = (value: number) =>
    translate('gallery.videoReview.intervalSeconds').replace(
      '{value}',
      value > 0 && value < 0.005 ? `<${format(0.01)}` : format(Math.max(0, value))
    );
  const result =
    resultDuration ?? (timeBasis === 'source' ? reviewIntervalDuration(start, end, map) : duration);
  const originalLabel = seconds(duration);
  const resultLabel = seconds(result);
  const changed = start !== end && originalLabel !== resultLabel;
  const range =
    start === end ? reviewTimeLabel(start) : `${reviewTimeLabel(start)} – ${reviewTimeLabel(end)}`;
  const rangeLabel = translate(
    timeBasis === 'source'
      ? 'gallery.videoReview.sourceInterval'
      : 'gallery.videoReview.resultInterval'
  );
  const rangeTitle = `${rangeLabel}: ${range}`;
  const hintOwner = useContext(ReviewIntervalHintContext);
  const hintIdentity = useRef({});
  const hintText = [
    rangeTitle,
    ...(start !== end
      ? [
          `${translate('gallery.videoReview.intervalDuration')}: ${originalLabel}`,
          ...(changed
            ? [`${translate('gallery.videoReview.resultDuration')}: ${resultLabel}`]
            : []),
        ]
      : []),
  ].join('\n');
  useLayoutEffect(() => {
    if (!hintOwner?.title.current) return;
    const identity = hintIdentity.current;
    hintOwner.active = identity;
    const title = hintOwner.title.current;
    title.title = hintText;
    return () => {
      if (hintOwner.active !== identity) return;
      hintOwner.active = null;
      title.removeAttribute('title');
    };
  }, [hintOwner, hintText]);
  if (hintOwner) return null;
  return (
    <div
      className="review-interval min-h-8 min-w-0 gap-x-2 gap-y-1 border-b
      border-[var(--sniptale-color-border-soft)] px-2 pt-0.5 pb-2 text-[13px] tabular-nums"
      data-ui="gallery.videoReview.interval"
    >
      <span className="shrink-0 font-normal text-[var(--sniptale-color-text-secondary)]">
        {translate(
          start === end ? 'gallery.videoReview.timePosition' : 'gallery.videoReview.interval'
        )}
      </span>
      <span
        data-ui="gallery.videoReview.intervalValues"
        className="flex min-w-0 items-center gap-2"
      >
        <span
          data-ui="gallery.videoReview.intervalRange"
          className="min-w-0 text-right text-[var(--sniptale-color-text-secondary)]"
          title={rangeTitle}
        >
          {range}
        </span>
        {start !== end ? (
          <span
            data-ui="gallery.videoReview.intervalDuration"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[var(--sniptale-color-text-primary)]"
          >
            <span aria-hidden="true" className="mr-1 text-[var(--sniptale-color-text-muted)]">
              ·
            </span>
            <Clock3
              size={12}
              aria-hidden="true"
              className="text-[var(--sniptale-color-text-muted)]"
            />
            <span title={translate('gallery.videoReview.intervalDuration')}>{originalLabel}</span>
            {changed ? (
              <span
                data-ui="gallery.videoReview.intervalResult"
                title={translate('gallery.videoReview.resultDuration')}
              >
                <span aria-hidden="true" className="text-[var(--sniptale-color-text-muted)]">
                  {' '}
                  →{' '}
                </span>
                <span className="font-medium">{resultLabel}</span>
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </div>
  );
}

const clampIntervalValue = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export function ClipIntervalStrip({
  start,
  end,
  totalDuration,
  minStart = 0,
  maxEnd,
  minDuration = 0.01,
  disabled,
  onMove,
  onTrimStart,
  onTrimEnd,
}: {
  start: number;
  end: number;
  totalDuration: number;
  minStart?: number | undefined;
  maxEnd: number;
  minDuration?: number | undefined;
  disabled: boolean;
  onMove?: ((time: number) => void) | undefined;
  onTrimStart?: ((start: number) => void) | undefined;
  onTrimEnd?: ((end: number) => void) | undefined;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    edge: 'start' | 'end';
    originX: number;
    width: number;
    start: number;
    end: number;
    scale: number;
    latest?: { start: number; end: number };
    cleanup?: () => void;
  } | null>(null);
  const [preview, setPreview] = useState<{ start: number; end: number } | null>(null);
  const shownStart = preview?.start ?? start;
  const shownEnd = preview?.end ?? end;
  const duration = Math.max(0, shownEnd - shownStart);
  const scale = Math.max(10, totalDuration, shownEnd);
  const fromPct = clampIntervalValue((shownStart / scale) * 100, 0, 100);
  const toPct = clampIntervalValue((shownEnd / scale) * 100, fromPct, 100);
  const interactive = !disabled && (!!onMove || !!onTrimStart || !!onTrimEnd);

  const finishDrag = (commit: boolean) => {
    const active = drag.current;
    drag.current = null;
    if (!active) return;
    active.cleanup?.();
    const latest = active.latest;
    setPreview(null);
    if (!commit || !latest) return;
    if (active.edge === 'start' && latest.start !== active.start) {
      if (onMove) onMove(latest.start);
      else onTrimStart?.(latest.start);
    }
    if (active.edge === 'end' && latest.end !== active.end) onTrimEnd?.(latest.end);
  };

  useEffect(() => () => drag.current?.cleanup?.(), []);

  const computeNext = (
    edge: 'start' | 'end',
    proposed: number,
    baseStart: number,
    baseEnd: number
  ) => {
    // Only intermediate steps snap to hundredths. A media boundary can fall between them.
    const clampStep = (min: number, max: number) => {
      if (proposed <= min) return min;
      if (proposed >= max) return max;
      if (proposed === (edge === 'start' ? baseStart : baseEnd)) return proposed;
      return clampIntervalValue(Math.round(proposed * 100) / 100, min, max);
    };
    const minLength = Math.min(minDuration, Math.max(0.001, baseEnd - baseStart));
    if (edge === 'start') {
      if (onMove) {
        const nextStart = clampStep(minStart, Math.max(minStart, totalDuration));
        return { start: nextStart, end: nextStart + (baseEnd - baseStart) };
      }
      const maxStart = Math.max(minStart, baseEnd - minLength);
      const nextStart = clampStep(minStart, maxStart);
      return { start: nextStart, end: baseEnd };
    }
    const minEnd = baseStart + minLength;
    const nextEnd = clampStep(minEnd, Math.max(minEnd, maxEnd));
    return { start: baseStart, end: nextEnd };
  };

  return (
    <div className="min-w-0 space-y-1.5">
      <div
        className={[
          'flex min-h-5 items-center justify-between gap-2',
          'text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        <span>{formatPreciseTime(shownStart)}</span>
        <strong
          className="shrink-0 font-semibold text-[var(--sniptale-color-text-primary)]"
          title={translate('gallery.videoReview.zoomTransitionDuration')}
        >
          {formatNumber(duration, { maximumFractionDigits: 2 })}{' '}
          {translate('gallery.videoReview.sequenceSeconds')}
        </strong>
        <span>{formatPreciseTime(shownEnd)}</span>
      </div>
      <div
        ref={trackRef}
        className="relative isolate mx-2 h-6 select-none"
        style={{
          backgroundImage:
            'repeating-linear-gradient(90deg, var(--sniptale-color-border-soft) 0 1px, transparent 1px 5%)',
          backgroundPosition: 'center',
          backgroundSize: '100% 10px',
          backgroundRepeat: 'no-repeat',
        }}
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-2.5 bottom-2.5 rounded-full bg-[var(--sniptale-color-border-soft)]"
        />
        <div
          aria-hidden="true"
          className="absolute top-2.5 bottom-2.5 rounded-full bg-[var(--sniptale-color-accent)]"
          style={{ left: `${fromPct}%`, width: `${Math.max(0, toPct - fromPct)}%` }}
        />
        {interactive &&
          [onMove || onTrimStart ? ('start' as const) : null, onTrimEnd ? ('end' as const) : null]
            .filter((edge): edge is 'start' | 'end' => edge !== null)
            .map((edge) => {
              const isEnd = edge === 'end';
              const value = isEnd ? shownEnd : shownStart;
              const minLength = Math.min(minDuration, Math.max(0.001, shownEnd - shownStart));
              const min = isEnd ? shownStart + minLength : minStart;
              const max = isEnd
                ? Math.max(min, maxEnd)
                : onMove
                  ? Math.max(minStart, totalDuration)
                  : Math.max(minStart, shownEnd - minLength);
              const posPct = isEnd ? toPct : fromPct;
              return (
                <button
                  key={edge}
                  type="button"
                  role="slider"
                  aria-label={translate(
                    isEnd
                      ? 'gallery.videoReview.rangeEnd'
                      : onMove
                        ? 'gallery.videoReview.sequenceMove'
                        : 'gallery.videoReview.rangeStart'
                  )}
                  aria-valuemin={min}
                  aria-valuemax={max}
                  aria-valuenow={value}
                  aria-valuetext={formatPreciseTime(value)}
                  disabled={disabled}
                  style={{ left: `${posPct}%` }}
                  className={[
                    'absolute inset-y-0 w-4 cursor-ew-resize touch-none rounded-[var(--sniptale-radius-sm)]',
                    isEnd ? 'translate-x-0' : '-translate-x-full',
                    'hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-accent)_14%,transparent)]',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
                    'focus-visible:outline-[var(--sniptale-color-accent)]',
                  ].join(' ')}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || disabled || drag.current) return;
                    const target = event.currentTarget;
                    const pointerId = event.pointerId;
                    target.setPointerCapture(pointerId);
                    const onEscape = (keyEvent: globalThis.KeyboardEvent) => {
                      if (keyEvent.key !== 'Escape') return;
                      keyEvent.preventDefault();
                      keyEvent.stopPropagation();
                      finishDrag(false);
                    };
                    document.addEventListener('keydown', onEscape, true);
                    drag.current = {
                      edge,
                      originX: event.clientX,
                      width: trackRef.current?.clientWidth || 1,
                      start: shownStart,
                      end: shownEnd,
                      scale,
                      cleanup: () => {
                        document.removeEventListener('keydown', onEscape, true);
                        if (target.hasPointerCapture(pointerId))
                          target.releasePointerCapture(pointerId);
                      },
                    };
                  }}
                  onPointerMove={(event) => {
                    const active = drag.current;
                    if (!active || active.edge !== edge) return;
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const delta = ((event.clientX - active.originX) * active.scale) / active.width;
                    const base = isEnd ? active.end : active.start;
                    const next = computeNext(edge, base + delta, active.start, active.end);
                    if (active.latest?.start === next.start && active.latest.end === next.end)
                      return;
                    active.latest = next;
                    setPreview(next);
                  }}
                  onPointerUp={() => finishDrag(true)}
                  onPointerCancel={() => finishDrag(false)}
                  onLostPointerCapture={() => finishDrag(false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && drag.current) {
                      event.preventDefault();
                      event.stopPropagation();
                      finishDrag(false);
                      return;
                    }
                    const step = event.shiftKey ? 1 : 0.01;
                    const nextMap: Record<string, number> = {
                      ArrowLeft: value - step,
                      ArrowRight: value + step,
                      Home: min,
                      End: max,
                    };
                    const proposed = nextMap[event.key];
                    if (proposed === undefined) return;
                    event.preventDefault();
                    const next = computeNext(edge, proposed, shownStart, shownEnd);
                    if (isEnd) onTrimEnd?.(next.end);
                    else if (onMove) onMove(next.start);
                    else onTrimStart?.(next.start);
                  }}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      'absolute top-[3px] bottom-[3px] w-[6px] rounded-[3px] bg-[var(--sniptale-color-accent)]',
                      isEnd ? 'left-0' : 'right-0',
                    ].join(' ')}
                  />
                </button>
              );
            })}
      </div>
    </div>
  );
}

/** Inline parameter selectors use the same geometry and typography as numeric rows. */
export const reviewSelectFieldClassName = 'w-full min-w-0';

function hasVisibleButtonText(node: ReactNode): boolean {
  if (typeof node === 'string') return node.trim().length > 0;
  if (typeof node === 'number') return true;
  if (Array.isArray(node)) return node.some(hasVisibleButtonText);
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return node.props.children !== undefined && hasVisibleButtonText(node.props.children);
  }
  return false;
}

/** Same control language as the gallery inspector, with a stable accessible label. */
export function ReviewButton({
  selectionAction,
  trackTool = false,
  label,
  primary = false,
  chrome = false,
  toolbarLabel,
  toolbarPriority = 6,
  children,
  className = '',
  title,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  selectionAction?: ReviewSelectionCommand;
  /** Marks an active-lane timeline tool slot for numbered 1–9 keyboard activation. */
  trackTool?: boolean;
  primary?: boolean;
  chrome?: boolean;
  toolbarLabel?: string | undefined;
  /** Lower priorities lose their caption first when the toolbar runs out of space. */
  toolbarPriority?: number;
}) {
  const press = useCommandPress(props);
  const actionSlots = useContext(ReviewSelectionCommandSlotsContext);
  const menuItem = useContext(ReviewCommandMenuContext);
  const useOverflow = useOverflowHintScope();
  const visibleText =
    toolbarLabel === undefined && (children === undefined || hasVisibleButtonText(children));
  const overflowTitle = useOverflowTitle<HTMLSpanElement>(label, {
    enabled: useOverflow && visibleText && title === undefined,
    matchDescendantsSelector: 'span',
  });
  const resolvedTitle =
    title !== undefined ? title : useOverflow && visibleText ? overflowTitle.title : label;
  const tone = primary
    ? getControlPrimaryButtonClassName()
    : getControlSecondaryButtonClassName({ density: 'compact' });
  const shortcut =
    props['aria-keyshortcuts'] ??
    (selectionAction === 'duplicate'
      ? reviewPrimaryModifierAriaKey('D')
      : selectionAction === 'delete'
        ? `Delete Backspace ${reviewPrimaryModifierAriaKey('Backspace')}`
        : undefined);
  const button = (
    <button
      type="button"
      title={resolvedTitle}
      aria-label={label}
      role={menuItem ? 'menuitem' : undefined}
      data-review-toolbar-button={toolbarLabel === undefined ? undefined : ''}
      data-toolbar-priority={toolbarLabel === undefined ? undefined : toolbarPriority}
      data-review-track-tool={trackTool ? '' : undefined}
      {...props}
      {...press.props}
      aria-keyshortcuts={shortcut}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
      data-command-chrome={chrome ? 'true' : undefined}
      data-command-primary={primary ? 'true' : undefined}
      data-selection-action={selectionAction}
      className={`review-command ${tone}
      !h-8 !min-h-8 !rounded-[var(--sniptale-radius-sm)]
      !px-2 outline-none focus-visible:outline focus-visible:outline-1
      focus-visible:outline-offset-[-1px]
      focus-visible:outline-[var(--sniptale-color-field-focus)] ${className}`}
    >
      <span ref={overflowTitle.ref} className="review-command-content sniptale-command-content">
        {children ?? label}
        {toolbarLabel !== undefined ? (
          <span data-review-toolbar-label aria-hidden="true">
            {toolbarLabel}
          </span>
        ) : null}
      </span>
    </button>
  );
  const host = selectionAction && actionSlots?.[selectionAction];
  return host ? createPortal(button, host) : button;
}

/** Source timecode shared by timeline, selection labels and the comment feed. */
export function reviewTimeLabel(time: number): string {
  const tenths = Math.max(0, Math.round(time * 10));
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1);
  return minutes ? `${minutes}:${seconds.padStart(4, '0')}` : seconds;
}

/** Recorded event identifiers are metadata; the timeline uses product language. */
export function reviewEventLabel(kind: string): string {
  const keys = {
    CLICK: 'gallery.videoReview.eventClick',
    DOUBLE_CLICK: 'gallery.videoReview.eventDoubleClick',
    SCROLL: 'gallery.videoReview.eventScroll',
    WHEEL: 'gallery.videoReview.eventWheel',
    HOLD: 'gallery.videoReview.eventHold',
    PRESS_UNRESOLVED: 'gallery.videoReview.eventIncompletePress',
    DRAG: 'gallery.videoReview.eventDrag',
    SELECTION: 'gallery.videoReview.eventSelection',
    NATIVE_DRAG: 'gallery.videoReview.eventNativeDrag',
    'cursor-gap': 'gallery.videoReview.eventCursorGap',
    KEY: 'gallery.videoReview.eventKey',
    KEY_HOLD: 'gallery.videoReview.eventKeyHold',
    KEY_MODIFIERS: 'gallery.videoReview.eventKeyModifiers',
    PAUSE: 'gallery.videoReview.eventPause',
    CALLOUT: 'gallery.videoReview.eventCallout',
    typing: 'gallery.videoReview.eventTyping',
    'cursor-idle': 'gallery.videoReview.eventCursorIdle',
    cursor: 'gallery.videoReview.eventCursor',
  } as const;
  return translate(
    Object.hasOwn(keys, kind) ? keys[kind as keyof typeof keys] : 'gallery.videoReview.telemetry'
  );
}

/** DOM button identity is displayed only when capture actually recorded it. */
export function reviewMouseButtonLabel(button: number | undefined): string {
  if (button === undefined || !Number.isInteger(button) || button < 0 || button > 31) return '';
  const labels = [
    'gallery.videoReview.historyButtonLeft',
    'gallery.videoReview.historyButtonMiddle',
    'gallery.videoReview.historyButtonRight',
    'gallery.videoReview.historyButtonBack',
    'gallery.videoReview.historyButtonForward',
  ] as const;
  return button < labels.length
    ? translate(labels[button]!)
    : translate('gallery.videoReview.historyButtonOther').replace(
        '{number}',
        formatNumber(button + 1)
      );
}

/** Shared mute toggle + volume numeric field row; callers own volume contract and precision. */
export function ReviewMuteVolumeRow({
  muted,
  disabled,
  onToggleMute,
  children,
}: {
  muted: boolean;
  disabled?: boolean | undefined;
  onToggleMute: () => void;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-1.5">
      <ReviewButton
        className={`${reviewIconButtonClassName} !h-7 !min-h-7 !w-7 !px-0`}
        label={translate(muted ? 'gallery.preview.player.unmute' : 'gallery.preview.player.mute')}
        aria-pressed={muted}
        disabled={disabled}
        onClick={onToggleMute}
      >
        {muted ? (
          <VolumeX size={15} aria-hidden="true" />
        ) : (
          <Volume2 size={15} aria-hidden="true" />
        )}
      </ReviewButton>
      <div className={muted ? 'min-w-0 opacity-60' : 'min-w-0'}>{children}</div>
    </div>
  );
}

/** Rare numeric adjustments stay keyboard-accessible behind a native disclosure. */
export function ReviewDetails(props: InspectorDisclosureProps) {
  const [open, setOpen] = useInspectorDisclosure(props.preferenceId, props.initiallyOpen ?? false);
  return (
    <InspectorDisclosureView
      {...props}
      open={open}
      onOpenChange={setOpen}
      dataUi="gallery.videoReview.disclosure"
      bodyClassName="review-inspector-section-body"
    />
  );
}
