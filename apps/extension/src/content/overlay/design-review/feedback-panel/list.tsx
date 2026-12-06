import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Trash2 } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import type { ReviewSessionEntry } from '../../../application/design-review-session/runtime';
import { translate } from '../../../../platform/i18n';
import type { BrowserDomAnnotationRecord } from '../../../parser/page-preparation/annotations';
import { getDesignReviewActionOption, getDesignReviewActionTone } from '../action-catalog';
import { isDesignReviewRecordFromCurrentOrigin } from '../records';
import { FeedbackEvidenceText, FeedbackPreview } from './preview';
import type { FeedbackActionFilter, FeedbackStatusFilter } from './filter';
import { buildFeedbackListItems, filterFeedbackListItems, type FeedbackListItem } from './items';
import { InlineFeedbackDeleteConfirmation, restoreFeedbackFocus } from '../delete-confirmation';

export const FEEDBACK_ROW_HEIGHT = 56;
export const FEEDBACK_PREVIEW_DELAY_MS = 180;
const FEEDBACK_OVERSCAN = 4;
const DEFAULT_VIEWPORT_HEIGHT = 448;

function getElementLabel(record: BrowserDomAnnotationRecord): string {
  const selectorTag = record.evidence.targetSelector.match(/^[a-z][a-z0-9-]*/iu)?.[0] ?? 'element';
  const tag = selectorTag.toUpperCase();
  const name = record.evidence.targetText.trim().replace(/\s+/gu, ' ').slice(0, 42);
  return name ? `${tag} · ${name}` : tag;
}

function getRecordSummary(record: BrowserDomAnnotationRecord): string {
  if (record.comment) return record.comment;
  if (record.propertyChanges.length > 0) {
    return `${translate('content.designReview.panelPropertiesChanged')}: ${record.propertyChanges.length}`;
  }
  return translate('content.designReview.panelNoComment');
}

function computeVisibleRange(
  total: number,
  scrollTop: number,
  viewportHeight: number
): { start: number; end: number } {
  if (total === 0) return { start: 0, end: 0 };
  const effectiveHeight = viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT_HEIGHT;
  const firstVisible = Math.floor(Math.max(0, scrollTop) / FEEDBACK_ROW_HEIGHT);
  const visibleCount = Math.max(1, Math.ceil(effectiveHeight / FEEDBACK_ROW_HEIGHT));
  return {
    start: Math.max(0, firstVisible - FEEDBACK_OVERSCAN),
    end: Math.min(total, firstVisible + visibleCount + FEEDBACK_OVERSCAN),
  };
}

interface FeedbackRowProps {
  item: FeedbackListItem;
  index: number;
  selected: boolean;
  pending: boolean;
  canDelete: boolean;
  confirming: boolean;
  onRequestDelete: (key: string | null) => void;
  onOpen: (item: FeedbackListItem) => void;
  onDelete: (item: FeedbackListItem, index: number) => void;
  onPreviewSchedule: (item: FeedbackListItem, anchor: HTMLElement) => void;
  onPreviewDismiss: () => void;
}

const FeedbackRow = memo(function FeedbackRow(props: FeedbackRowProps) {
  const { item, index, selected, pending, canDelete, confirming } = props;
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreDeleteRef = useRef(false);
  useLayoutEffect(() => {
    if (!confirming && restoreDeleteRef.current) {
      restoreDeleteRef.current = false;
      const trigger = deleteTriggerRef.current;
      const row = trigger?.closest('[data-ui="content.design-review.feedback-item"]');
      restoreFeedbackFocus(
        row?.querySelector<HTMLButtonElement>('[data-feedback-row-open]') ?? null
      );
      restoreFeedbackFocus(trigger);
    }
  }, [confirming]);
  const { record, action, otherPage, unavailable } = item;
  const option = getDesignReviewActionOption(action);
  const Icon = option.icon;
  const cssCount = record.propertyChanges.length;
  const showCssCount = cssCount > 0 && isDesignReviewRecordFromCurrentOrigin(record);

  const handleMouseEnter = (event: MouseEvent<HTMLDivElement>) => {
    if (!confirming) props.onPreviewSchedule(item, event.currentTarget);
  };
  const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (!confirming) props.onPreviewSchedule(item, event.currentTarget);
  };

  return (
    <div
      className="sniptale-feedback-row group/feedback-item flex h-14 w-full items-center text-left"
      data-annotation-id={record.annotationId}
      data-index={index}
      data-selected={selected ? 'true' : undefined}
      data-ui="content.design-review.feedback-item"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={props.onPreviewDismiss}
      onFocus={handleFocus}
      onBlur={props.onPreviewDismiss}
    >
      {confirming ? (
        <InlineFeedbackDeleteConfirmation
          compact
          marker={record.markerNumber}
          disabled={pending}
          onCancel={() => {
            restoreDeleteRef.current = true;
            props.onRequestDelete(null);
          }}
          onConfirm={() => props.onDelete(item, index)}
        />
      ) : (
        <>
          <button
            type="button"
            data-feedback-row-open="true"
            aria-current={selected ? 'true' : undefined}
            className="sniptale-feedback-row-open min-w-0 flex-1 rounded-[6px] px-2 py-1.5 text-left outline-none"
            disabled={pending}
            onClick={(event) => {
              event.stopPropagation();
              props.onOpen(item);
            }}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Icon className={`shrink-0 ${getDesignReviewActionTone(action)}`} size={14} />
              <span
                className={[
                  'min-w-0 truncate text-[12px] leading-4 font-medium',
                  'text-[var(--sniptale-color-text-primary)]',
                ].join(' ')}
              >
                {record.markerNumber !== undefined ? (
                  <span className="tabular-nums text-[var(--sniptale-color-text-dim)]">
                    #{record.markerNumber} ·{' '}
                  </span>
                ) : null}
                {translate(option.labelKey)}
              </span>
              {showCssCount || otherPage || unavailable ? (
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  {showCssCount ? (
                    <span
                      className="sniptale-feedback-meta-chip tabular-nums"
                      data-ui="content.design-review.feedback-meta-css"
                    >
                      CSS {cssCount}
                    </span>
                  ) : null}
                  {otherPage ? (
                    <span
                      className="sniptale-feedback-meta-chip"
                      data-ui="content.design-review.feedback-meta-other-page"
                    >
                      {translate('content.designReview.feedbackBadgeOtherPage')}
                    </span>
                  ) : unavailable ? (
                    <span
                      className="sniptale-feedback-meta-chip"
                      data-ui="content.design-review.feedback-meta-unavailable"
                    >
                      {translate('content.designReview.feedbackBadgeUnavailable')}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </span>
            <span
              className={[
                'sniptale-design-review-authored-text mt-1 block truncate pl-[20px] text-[12px] leading-4',
                'text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
              data-ui="content.design-review.feedback-summary"
            >
              <FeedbackEvidenceText record={record} text={getRecordSummary(record)} />
            </span>
          </button>
          {canDelete ? (
            <ContentToolbarButton
              ref={deleteTriggerRef}
              type="button"
              aria-expanded={confirming}
              className={[
                'sniptale-feedback-icon-button mr-1 inline-flex h-7 w-7 shrink-0',
                'items-center justify-center rounded-[6px]',
                'invisible group-hover/feedback-item:visible group-focus-within/feedback-item:visible',
                'opacity-0 group-hover/feedback-item:opacity-100',
                'group-focus-within/feedback-item:opacity-100 focus-visible:opacity-100',
              ].join(' ')}
              aria-label={translate('content.designReview.panelDelete')}
              title={translate('content.designReview.panelDelete')}
              disabled={pending}
              onClick={(event) => {
                event.stopPropagation();
                props.onPreviewDismiss();
                props.onRequestDelete(item.key);
              }}
            >
              <Trash2 size={15} />
            </ContentToolbarButton>
          ) : null}
        </>
      )}
    </div>
  );
});

type PendingFocusIntent =
  | { kind: 'keyboard'; index: number }
  | {
      kind: 'delete';
      index: number;
      deletedKey: string;
      inFlight: boolean;
    };

function getDeepActiveElement(container: HTMLElement): Element | null {
  const root = container.getRootNode();
  if (root instanceof ShadowRoot && root.activeElement) {
    return root.activeElement;
  }
  const docActive = container.ownerDocument.activeElement;
  if (docActive?.shadowRoot?.activeElement) {
    return docActive.shadowRoot.activeElement;
  }
  return docActive;
}

function isFocusInsideOrLost(container: HTMLElement, target: EventTarget | null): boolean {
  if (!(target instanceof Element) || !target.isConnected) return true;
  return (
    target === container ||
    container.contains(target) ||
    target === container.ownerDocument.body ||
    target === container.ownerDocument.documentElement
  );
}

function focusDeleteEmptyFallback(list: HTMLDivElement | null): void {
  if (!list) return;
  const panel = list.closest<HTMLElement>('[data-ui="content.design-review.feedback-panel"]');
  const footerButton = panel?.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.feedback-footer"] button:not(:disabled)'
  );
  if (footerButton) {
    footerButton.focus({ preventScroll: true });
    return;
  }
  list.focus({ preventScroll: true });
}

export function FeedbackList(props: {
  filter: FeedbackActionFilter;
  statusFilter?: FeedbackStatusFilter;
  onOpenRecord: (annotationId: number) => boolean;
  query: string;
  records: BrowserDomAnnotationRecord[];
  entries?: ReviewSessionEntry[];
  items?: readonly FeedbackListItem[];
  totalCount?: number;
  activeKey?: string | null;
  onOpenEntry?: (id: string) => boolean | Promise<boolean> | void;
  onDeleteEntry?: (id: string) => boolean | Promise<boolean | void> | void;
  onResetFilters?: () => void;
  pending?: boolean;
}) {
  const { onOpenRecord, onOpenEntry, onDeleteEntry } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFocusRef = useRef<PendingFocusIntent | null>(null);
  const openRequestIdRef = useRef(0);
  const viewportHeightRef = useRef(DEFAULT_VIEWPORT_HEIGHT);
  const [focusRestoreTick, setFocusRestoreTick] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [hovered, setHovered] = useState<{
    item: FeedbackListItem;
    anchor: HTMLElement;
  } | null>(null);

  const builtItems = useMemo(
    () => (props.items ? null : buildFeedbackListItems(props.records, props.entries)),
    [props.items, props.records, props.entries]
  );
  const visibleItems = useMemo(
    () =>
      props.items
        ? (props.items as FeedbackListItem[])
        : filterFeedbackListItems(builtItems ?? [], {
            filter: props.filter,
            statusFilter: props.statusFilter ?? 'all',
            query: props.query,
          }),
    [props.items, builtItems, props.filter, props.statusFilter, props.query]
  );
  const totalCount = props.totalCount ?? (builtItems ? builtItems.length : visibleItems.length);
  const effectiveSelectedKey = props.activeKey !== undefined ? props.activeKey : selectedKey;

  const [range, setRange] = useState<{ start: number; end: number }>(() =>
    computeVisibleRange(visibleItems.length, 0, DEFAULT_VIEWPORT_HEIGHT)
  );

  const syncRange = useCallback((scrollTop: number, viewportHeight: number, total: number) => {
    const next = computeVisibleRange(total, scrollTop, viewportHeight);
    const container = listRef.current;
    if (container) {
      const active = getDeepActiveElement(container);
      if (active instanceof HTMLElement && container.contains(active)) {
        const row = active.closest<HTMLElement>('[data-ui="content.design-review.feedback-item"]');
        if (row) {
          const focusedIndex = Number(row.dataset['index']);
          if (
            Number.isInteger(focusedIndex) &&
            (focusedIndex < next.start || focusedIndex >= next.end)
          ) {
            container.focus({ preventScroll: true });
          }
        }
      }
    }
    setRange((current) =>
      current.start === next.start && current.end === next.end ? current : next
    );
  }, []);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const dismissPreview = useCallback(() => {
    clearHoverTimer();
    setHovered((current) => (current === null ? current : null));
  }, [clearHoverTimer]);

  const schedulePreview = useCallback(
    (item: FeedbackListItem, anchor: HTMLElement) => {
      clearHoverTimer();
      hoverTimerRef.current = setTimeout(() => {
        hoverTimerRef.current = null;
        setHovered({ item, anchor });
      }, FEEDBACK_PREVIEW_DELAY_MS);
    },
    [clearHoverTimer]
  );

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  // Reset scroll to the first match when active filter or query criteria change.
  const filterSignature = `${props.filter}\u0000${props.statusFilter ?? 'all'}\u0000${props.query}`;
  const previousFilterSignatureRef = useRef(filterSignature);
  useLayoutEffect(() => {
    if (previousFilterSignatureRef.current === filterSignature) return;
    previousFilterSignatureRef.current = filterSignature;
    setConfirmingKey(null);
    const container = listRef.current;
    if (!container) return;
    if (container.scrollTop !== 0) {
      container.scrollTop = 0;
    }
    syncRange(0, viewportHeightRef.current, visibleItems.length);
  }, [filterSignature, syncRange, visibleItems.length]);

  // Track list viewport height and keep scroll position + range stable on length changes (delete/Undo).
  useLayoutEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const measure = () => {
      const height = container.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
      viewportHeightRef.current = height;
      const maxScroll = Math.max(0, visibleItems.length * FEEDBACK_ROW_HEIGHT - height);
      if (container.scrollTop > maxScroll) {
        container.scrollTop = maxScroll;
      }
      syncRange(container.scrollTop, height, visibleItems.length);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [visibleItems.length, syncRange]);

  // Cancel pending focus restoration if the user intentionally moves focus outside the list.
  useEffect(() => {
    const ownerDocument = listRef.current?.ownerDocument ?? document;
    const handleFocusIn = (event: globalThis.FocusEvent) => {
      if (!pendingFocusRef.current) return;
      const container = listRef.current;
      if (!container) return;
      const target =
        typeof event.composedPath === 'function'
          ? (event.composedPath()[0] ?? event.target)
          : event.target;
      if (!isFocusInsideOrLost(container, target)) {
        pendingFocusRef.current = null;
      }
    };
    ownerDocument.addEventListener('focusin', handleFocusIn, true);
    return () => ownerDocument.removeEventListener('focusin', handleFocusIn, true);
  }, []);

  // Restore focus inside the list after keyboard navigation or settled row deletion.
  useLayoutEffect(() => {
    const intent = pendingFocusRef.current;
    if (!intent) return;
    const container = listRef.current;
    if (!container || !isFocusInsideOrLost(container, getDeepActiveElement(container))) {
      pendingFocusRef.current = null;
      return;
    }
    if (intent.kind === 'keyboard') {
      if (visibleItems.length === 0) {
        pendingFocusRef.current = null;
        return;
      }
      const clampedIndex = Math.min(Math.max(0, intent.index), visibleItems.length - 1);
      const button = container.querySelector<HTMLButtonElement>(
        `[data-index="${clampedIndex}"] [data-feedback-row-open="true"]`
      );
      if (button && !button.disabled) {
        pendingFocusRef.current = null;
        button.focus({ preventScroll: true });
      }
      return;
    }

    if (props.pending || intent.inFlight) return;

    if (visibleItems.length === 0) {
      pendingFocusRef.current = null;
      focusDeleteEmptyFallback(container);
      return;
    }

    const restoredIndex = visibleItems.findIndex((item) => item.key === intent.deletedKey);
    const targetIndex =
      restoredIndex !== -1
        ? restoredIndex
        : Math.min(Math.max(0, intent.index), visibleItems.length - 1);
    const button = container.querySelector<HTMLButtonElement>(
      `[data-index="${targetIndex}"] [data-feedback-row-open="true"]`
    );
    if (button && !button.disabled) {
      pendingFocusRef.current = null;
      button.focus({ preventScroll: true });
      return;
    }

    const itemTop = targetIndex * FEEDBACK_ROW_HEIGHT;
    const itemBottom = itemTop + FEEDBACK_ROW_HEIGHT;
    const viewHeight = viewportHeightRef.current;
    if (itemTop < container.scrollTop) {
      container.scrollTop = itemTop;
      syncRange(itemTop, viewHeight, visibleItems.length);
    } else if (itemBottom > container.scrollTop + viewHeight) {
      const nextScroll = itemBottom - viewHeight;
      container.scrollTop = nextScroll;
      syncRange(nextScroll, viewHeight, visibleItems.length);
    }
  }, [visibleItems, range.start, range.end, props.pending, focusRestoreTick, syncRange]);

  // Clear active highlight if the selected record was removed.
  useEffect(() => {
    if (selectedKey && !visibleItems.some((item) => item.key === selectedKey)) {
      setSelectedKey(null);
    }
  }, [selectedKey, visibleItems]);

  const handleOpen = useCallback(
    (item: FeedbackListItem) => {
      dismissPreview();
      const requestId = ++openRequestIdRef.current;
      if (item.entry && onOpenEntry) {
        const result = onOpenEntry(item.entry.id);
        if (result && typeof (result as Promise<boolean>).then === 'function') {
          void (result as Promise<boolean>).then(
            (opened) => {
              if (openRequestIdRef.current === requestId && opened === true) {
                setSelectedKey(item.key);
              }
            },
            () => undefined
          );
        } else if (result === true) {
          setSelectedKey(item.key);
        }
        return;
      }
      if (onOpenRecord(item.record.annotationId)) {
        setSelectedKey(item.key);
      }
    },
    [dismissPreview, onOpenEntry, onOpenRecord]
  );

  const handleDelete = useCallback(
    (item: FeedbackListItem, index: number) => {
      dismissPreview();
      setConfirmingKey(null);
      if (!item.entry || !onDeleteEntry || props.pending) return;
      const intent: PendingFocusIntent = {
        kind: 'delete',
        index,
        deletedKey: item.key,
        inFlight: false,
      };
      pendingFocusRef.current = intent;
      const result = onDeleteEntry(item.entry.id);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        intent.inFlight = true;
        void (result as Promise<boolean | void>).then(
          () => {
            if (pendingFocusRef.current === intent) {
              intent.inFlight = false;
              setFocusRestoreTick((tick) => tick + 1);
            }
          },
          () => {
            if (pendingFocusRef.current === intent) {
              intent.inFlight = false;
              setFocusRestoreTick((tick) => tick + 1);
            }
          }
        );
      }
    },
    [dismissPreview, onDeleteEntry, props.pending]
  );

  const handleScroll = useCallback(() => {
    dismissPreview();
    const container = listRef.current;
    if (!container) return;
    syncRange(container.scrollTop, viewportHeightRef.current, visibleItems.length);
  }, [dismissPreview, syncRange, visibleItems.length]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }
      if (visibleItems.length === 0) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const container = listRef.current;
      const row = target?.closest<HTMLElement>('[data-ui="content.design-review.feedback-item"]');

      let nextIndex: number;
      if (row) {
        const currentIndex = Number(row.dataset['index']);
        if (!Number.isInteger(currentIndex)) return;
        nextIndex =
          event.key === 'ArrowDown'
            ? Math.min(visibleItems.length - 1, currentIndex + 1)
            : event.key === 'ArrowUp'
              ? Math.max(0, currentIndex - 1)
              : event.key === 'Home'
                ? 0
                : visibleItems.length - 1;
        if (nextIndex === currentIndex) return;
      } else if (target === container && container) {
        const viewHeight = viewportHeightRef.current;
        const firstVisible = Math.min(
          visibleItems.length - 1,
          Math.floor(Math.max(0, container.scrollTop) / FEEDBACK_ROW_HEIGHT)
        );
        const lastVisible = Math.min(
          visibleItems.length - 1,
          Math.max(
            firstVisible,
            Math.ceil((container.scrollTop + viewHeight) / FEEDBACK_ROW_HEIGHT) - 1
          )
        );
        nextIndex =
          event.key === 'ArrowDown'
            ? firstVisible
            : event.key === 'ArrowUp'
              ? lastVisible
              : event.key === 'Home'
                ? 0
                : visibleItems.length - 1;
      } else {
        return;
      }

      event.preventDefault();
      if (container) {
        const itemTop = nextIndex * FEEDBACK_ROW_HEIGHT;
        const itemBottom = itemTop + FEEDBACK_ROW_HEIGHT;
        const viewHeight = viewportHeightRef.current;
        if (itemTop < container.scrollTop) {
          container.scrollTop = itemTop;
          syncRange(itemTop, viewHeight, visibleItems.length);
        } else if (itemBottom > container.scrollTop + viewHeight) {
          const nextScroll = itemBottom - viewHeight;
          container.scrollTop = nextScroll;
          syncRange(nextScroll, viewHeight, visibleItems.length);
        }
      }
      const directButton = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-index="${nextIndex}"] [data-feedback-row-open="true"]`
      );
      if (directButton && !directButton.disabled) {
        directButton.focus({ preventScroll: true });
      } else {
        pendingFocusRef.current = { kind: 'keyboard', index: nextIndex };
      }
    },
    [syncRange, visibleItems.length]
  );

  const clampedStart = Math.min(range.start, visibleItems.length);
  const clampedEnd = Math.min(range.end, visibleItems.length);
  const windowedItems = visibleItems.slice(clampedStart, clampedEnd);
  useEffect(() => {
    if (
      confirmingKey &&
      !visibleItems.slice(clampedStart, clampedEnd).some((item) => item.key === confirmingKey)
    ) {
      setConfirmingKey(null);
    }
  }, [confirmingKey, visibleItems, clampedStart, clampedEnd]);
  const topSpacerHeight = clampedStart * FEEDBACK_ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (visibleItems.length - clampedEnd) * FEEDBACK_ROW_HEIGHT);
  const activeHovered =
    hovered && !confirmingKey && visibleItems.some((item) => item.key === hovered.item.key)
      ? hovered
      : null;

  return (
    <div
      ref={listRef}
      tabIndex={-1}
      data-ui="content.design-review.feedback-list"
      className="sniptale-feedback-list min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 outline-none"
      onScroll={handleScroll}
      onKeyDown={handleKeyDown}
    >
      {visibleItems.length === 0 ? (
        <div
          className={[
            'flex flex-col items-center gap-2 px-3 py-8 text-center text-xs',
            'text-[var(--sniptale-color-text-dim)]',
          ].join(' ')}
        >
          <span>
            {totalCount === 0
              ? translate('content.designReview.panelEmpty')
              : translate('content.designReview.panelNoResults')}
          </span>
          {totalCount > 0 && props.onResetFilters ? (
            <button
              type="button"
              data-ui="content.design-review.feedback-reset-filters"
              className={[
                'rounded-[6px] border border-[color:var(--sniptale-color-border-soft)]',
                'bg-[var(--sniptale-color-surface-input)] px-2.5 py-1 text-[11px] font-medium',
                'text-[var(--sniptale-color-text-primary)]',
                'hover:bg-[var(--sniptale-color-surface-hover)]',
              ].join(' ')}
              onClick={props.onResetFilters}
            >
              {translate('content.designReview.feedbackClearFilter')}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {topSpacerHeight > 0 ? (
            <div aria-hidden="true" style={{ height: topSpacerHeight }} />
          ) : null}
          {windowedItems.map((item, offset) => (
            <FeedbackRow
              key={item.key}
              item={item}
              index={clampedStart + offset}
              selected={effectiveSelectedKey === item.key}
              pending={props.pending ?? false}
              canDelete={Boolean(item.entry && onDeleteEntry)}
              confirming={confirmingKey === item.key}
              onRequestDelete={setConfirmingKey}
              onOpen={handleOpen}
              onDelete={handleDelete}
              onPreviewSchedule={schedulePreview}
              onPreviewDismiss={dismissPreview}
            />
          ))}
          {bottomSpacerHeight > 0 ? (
            <div aria-hidden="true" style={{ height: bottomSpacerHeight }} />
          ) : null}
        </>
      )}
      {activeHovered ? (
        <FeedbackPreview
          record={activeHovered.item.record}
          {...(activeHovered.item.entry?.preview
            ? { preview: activeHovered.item.entry.preview }
            : {})}
          unavailable={activeHovered.item.unavailable}
          anchor={activeHovered.anchor}
          summary={getRecordSummary(activeHovered.item.record)}
          label={getElementLabel(activeHovered.item.record)}
        />
      ) : null}
    </div>
  );
}
