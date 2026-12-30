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
import { isValidElement, useContext, useLayoutEffect, useRef } from 'react';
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
import { Clock3, Eye, EyeOff, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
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
  'enabled:hover:!bg-[var(--sniptale-color-surface-hover)] ' +
  'enabled:hover:!text-[var(--sniptale-color-text-primary)] ' +
  'disabled:!text-[var(--sniptale-color-text-muted)] disabled:!bg-transparent disabled:opacity-40';

const iconSelection =
  ' aria-pressed:!text-[var(--sniptale-color-accent)] ' +
  'enabled:aria-pressed:hover:!text-[var(--sniptale-color-accent-emphasis)]';

/** Selected tools keep an accent icon over the neutral hover surface. */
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

export function ReviewHeadingIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Icon
      size={18}
      className="review-inspector-header-icon shrink-0 text-[var(--sniptale-color-text-secondary)]"
      aria-hidden="true"
    />
  );
}

/** Use the same command content in lists, menus and empty states. */
export function ReviewAddButton({
  label,
  icon,
  keyframe,
  ...props
}: Omit<Parameters<typeof ReviewButton>[0], 'className' | 'children'> & {
  icon?: ReactNode;
  keyframe?: boolean;
}) {
  return (
    <ReviewButton
      {...props}
      label={label}
      className={
        reviewTextButtonClassName +
        ' review-inspector-parameter-command min-w-0 !w-full !justify-start'
      }
    >
      {icon ?? <InspectorAddIcon keyframe={!!keyframe} />}
      <span>{label}</span>
      {props['aria-keyshortcuts'] && (
        <kbd className="sniptale-shortcut-key">{props['aria-keyshortcuts']}</kbd>
      )}
    </ReviewButton>
  );
}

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
  sourceHint,
  duration = end - start,
  resultDuration,
}: {
  start: number;
  end: number;
  timeBasis?: 'source' | 'result';
  sourceHint?: string;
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
    ...(sourceHint ? [sourceHint] : []),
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
    if (sourceHint) title.setAttribute('aria-description', hintText);
    return () => {
      if (hintOwner.active !== identity) return;
      hintOwner.active = null;
      title.removeAttribute('title');
      if (sourceHint) title.removeAttribute('aria-description');
    };
  }, [hintOwner, hintText, sourceHint]);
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
  leadingIcon: LeadingIcon,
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
  leadingIcon?: LucideIcon;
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
        {LeadingIcon && <LeadingIcon size={16} aria-hidden="true" className="shrink-0" />}
        {children ?? (LeadingIcon ? <span className="truncate">{label}</span> : label)}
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

export function ReviewGraphicVisibilityAction({
  visible,
  disabled,
  onChange,
}: {
  visible: boolean;
  disabled: boolean;
  onChange(visible: boolean): void;
}) {
  return (
    <ReviewButton
      leadingIcon={visible ? EyeOff : Eye}
      className={reviewTextButtonClassName}
      label={translate(
        visible ? 'gallery.videoReview.hideFromVideo' : 'gallery.videoReview.showInVideo'
      )}
      disabled={disabled}
      onClick={() => onChange(!visible)}
    />
  );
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

/** Mute stays available when the mixer is collapsed and never narrows the level field. */
export function ReviewMixerMute({
  muted,
  disabled,
  onToggleMute,
}: {
  muted: boolean;
  disabled?: boolean | undefined;
  onToggleMute: () => void;
}) {
  const Icon = muted ? VolumeX : Volume2;
  return (
    <ReviewButton
      className={`${reviewIconButtonClassName} review-mixer-mute !h-7 !min-h-7 !w-7 !px-0`}
      label={translate(muted ? 'gallery.preview.player.unmute' : 'gallery.preview.player.mute')}
      aria-pressed={muted}
      disabled={disabled}
      onClick={onToggleMute}
    >
      <Icon size={15} aria-hidden="true" />
    </ReviewButton>
  );
}

/** Rare numeric adjustments stay keyboard-accessible behind a native disclosure. */
export function ReviewDetails(
  props: InspectorDisclosureProps & { actions?: ReactNode; dataUi?: string; summary?: ReactNode }
) {
  const [open, setOpen] = useInspectorDisclosure(props.preferenceId, props.initiallyOpen ?? false);
  return (
    <InspectorDisclosureView
      {...props}
      open={open}
      onOpenChange={setOpen}
      {...(props.summary && { summaryLayout: 'inline' as const })}
      dataUi={props.dataUi ?? 'gallery.videoReview.disclosure'}
      bodyClassName="review-inspector-section-body"
    />
  );
}
