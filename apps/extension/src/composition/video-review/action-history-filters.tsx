import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SlidersHorizontal } from 'lucide-react';
import { NumericRow, SelectField } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import { reviewActionLane } from '../../features/video/review/action-lanes';
import { isReviewClick } from '../../features/video/review/click-animation';
import { isReviewKey } from '../../features/video/review/key-animation';
import { reviewActionAudioTarget } from '../../features/video/review/action-audio';
import { reviewActionAudioRefKey } from '../../features/video/review/advanced/action-audio';

/** Disposable checkbox identity stays distinct for recorded action and normalized signal IDs. */
export function historySelectableKey(marker: ReviewTelemetryMarker): string | null {
  const target = reviewActionAudioTarget(marker);
  return target ? reviewActionAudioRefKey(target.ref) : null;
}
import type { ReviewClickAnimation } from '../../features/video/review/advanced/click-animation';
import type { ReviewKeyAnimation } from '../../features/video/project/action-feedback/key-animation';
import { reviewEventLabel, reviewMouseButtonLabel, reviewSelectFieldClassName } from './controls';
import { ReviewSearchField } from './search-field';

export type HistoryFamily = 'keyboard' | 'mouse';

export interface HistoryFilterValues {
  query: string;
  targetType: string;
  element?: string;
  type: string;
  status: string;
  longer: number;
  button?: string;
}

/** Recorded cursor trajectory stays hidden; single-track views keep only their own family. */
export function isVisibleHistoryMarker(
  marker: Pick<ReviewTelemetryMarker, 'eventType' | 'ref'>,
  family?: HistoryFamily | undefined
): boolean {
  const lane = reviewActionLane(marker);
  if (lane === null || lane === 2) return false;
  if (family === 'keyboard') return lane === 0;
  if (family === 'mouse') return lane === 1;
  return true;
}

export function hasActiveHistoryFilters(value: HistoryFilterValues): boolean {
  return (
    value.query.length > 0 ||
    Boolean(value.element) ||
    value.targetType !== 'all' ||
    value.type !== 'all' ||
    value.status !== 'all' ||
    value.longer > 0 ||
    (value.button ?? 'all') !== 'all'
  );
}

function normalizeHistoryType(type: string, family?: HistoryFamily | undefined): string {
  if (type === 'all' || type === 'cursor-family') return 'all';
  if (type === 'clicks') return family === 'keyboard' ? 'all' : type;
  if (type === 'keyboard' || type === 'mouse') return family ? 'all' : type;
  const lane = reviewActionLane({ eventType: type, ref: { kind: 'action', id: '' } });
  if (lane === 2) return 'all';
  if (family === 'keyboard' && lane !== 0) return 'all';
  if (family === 'mouse' && lane !== 1) return 'all';
  return type;
}

/** Event capabilities normalize hidden criteria in both presentation and actual queries. */
function historyFilterState(
  markers: readonly ReviewTelemetryMarker[],
  value: HistoryFilterValues,
  family?: HistoryFamily | undefined
) {
  const visible = markers.filter((marker) => isVisibleHistoryMarker(marker, family));
  const type = normalizeHistoryType(value.type, family);
  const matching = visible.filter((marker) => matchesHistoryType(marker, type));
  const all = type === 'all';
  const target =
    family !== 'keyboard' &&
    ((all && visible.some(historyHasTarget)) ||
      type === 'clicks' ||
      matching.some(historyHasTarget));
  const targetType = target ? value.targetType : 'all';
  const targets = matching.filter(
    (marker) =>
      targetType === 'all' ||
      (historyHasTarget(marker) && (marker.targetSemantics?.kind ?? 'unknown') === targetType)
  );
  const element =
    target && targets.some((marker) => historyHasTarget(marker) && marker.target === value.element)
      ? (value.element ?? '')
      : '';
  const scoped = element
    ? targets.filter((marker) => historyHasTarget(marker) && marker.target === element)
    : targets;
  const animation =
    all ||
    type === 'clicks' ||
    scoped.some((marker) => isReviewClick(marker) || isReviewKey(marker));
  const selectable = all || scoped.some((marker) => historySelectableKey(marker) !== null);
  const status =
    value.status === 'selected'
      ? selectable
        ? value.status
        : 'all'
      : animation
        ? value.status
        : 'all';
  const capabilities = {
    target,
    button: family !== 'keyboard' && matching.some((marker) => marker.mouseButton !== undefined),
    animation,
    selectable,
    duration:
      status === 'all' &&
      scoped.some(
        (marker) =>
          (!isReviewClick(marker) || !!marker.gesture) &&
          !isReviewKey(marker) &&
          marker.end > marker.start
      ),
  };
  return {
    visible,
    capabilities,
    value: {
      ...value,
      type,
      targetType,
      button: capabilities.button ? (value.button ?? 'all') : 'all',
      element,
      status,
      longer: capabilities.duration ? value.longer : 0,
    },
  };
}

/** Controlled search/filter presentation; the history owner retains values across settings navigation. */
export function HistoryFilters({
  family,
  expanded,
  onToggle,
  markers,
  elementMarkers,
  value,
  onChange,
}: {
  family?: HistoryFamily | undefined;
  markers: readonly ReviewTelemetryMarker[];
  elementMarkers: readonly ReviewTelemetryMarker[];
  value: HistoryFilterValues;
  expanded: boolean;
  onToggle(): void;
  onChange(patch: Partial<HistoryFilterValues>): void;
}) {
  const normalized = historyFilterState(markers, value, family).value;
  const { query, type, status, longer, targetType, element } = normalized;
  const active =
    !!query.trim() ||
    !!element ||
    targetType !== 'all' ||
    type !== 'all' ||
    status !== 'all' ||
    longer > 0 ||
    normalized.button !== 'all';
  return (
    <>
      <div
        className={[
          'flex min-w-0 items-center gap-1.5',
          '[&>.sniptale-inspector-search]:min-w-0 [&>.sniptale-inspector-search]:flex-1',
        ].join(' ')}
      >
        <ReviewSearchField
          label={translate('gallery.videoReview.historySearch')}
          query={query}
          onChange={(query) => onChange({ query })}
        />
        <ContentToolbarButton
          type="button"
          tone="utility"
          size="compact"
          aria-label={translate('gallery.videoReview.historyFilters')}
          title={translate('gallery.videoReview.historyFilters')}
          aria-expanded={expanded}
          active={expanded}
          aria-description={
            active ? translate('gallery.videoReview.historyFiltersActive') : undefined
          }
          className="review-history-filter-toggle shrink-0"
          onClick={onToggle}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          {active ? <span className="review-history-filter-dot" aria-hidden="true" /> : null}
        </ContentToolbarButton>
      </div>
      <div hidden={!expanded}>
        <HistoryFilterFields
          family={family}
          markers={markers}
          elementMarkers={elementMarkers}
          value={normalized}
          onChange={(patch) =>
            onChange(historyFilterState(markers, { ...normalized, ...patch }, family).value)
          }
        />
      </div>
    </>
  );
}

/** Derives matching events and eligible selection without changing recorded facts or stored selection. */
export function queryHistory(
  markers: readonly ReviewTelemetryMarker[],
  settings: ReadonlyMap<string, ReviewClickAnimation>,
  filters: HistoryFilterValues,
  selected: readonly string[],
  keyAnimations: ReadonlyMap<string, ReviewKeyAnimation>,
  family?: HistoryFamily | undefined
) {
  const state = historyFilterState(markers, filters, family);
  const visible = state.visible;
  const normalized = state.value;
  const eligible = new Set(
    visible.map(historySelectableKey).filter((key): key is string => key !== null)
  );
  const ids = selected.filter((id) => eligible.has(id));
  const selectedIds = new Set(ids);
  const needle = normalized.query.trim().toLocaleLowerCase();
  const elementMarkers = visible.filter((marker) => {
    const animated = isReviewClick(marker)
      ? settings.has(marker.ref.id) && settings.get(marker.ref.id)?.effect !== 'off'
      : isReviewKey(marker) && !!keyAnimations.get(marker.ref.id)?.enabled;
    const statusMatches =
      normalized.status === 'all' ||
      (normalized.status === 'animated'
        ? animated
        : selectedIds.has(historySelectableKey(marker) ?? ''));
    return (
      statusMatches &&
      matchesRecordedMetadata(marker, { ...normalized, element: '', longer: 0 }, needle)
    );
  });
  const filtered = elementMarkers.filter((marker) =>
    matchesRecordedMetadata(marker, normalized, needle)
  );
  const matching = new Set(
    filtered.map(historySelectableKey).filter((key): key is string => key !== null)
  );
  const checked = ids.filter((id) => matching.has(id)).length;
  return {
    ids,
    filtered,
    matching,
    checked,
    elementMarkers,
    visibleCount: visible.length,
    normalizedFilters: normalized,
  };
}

function matchesRecordedMetadata(
  marker: ReviewTelemetryMarker,
  filters: HistoryFilterValues,
  needle: string
) {
  const targetMatches =
    filters.targetType === 'all' ||
    (historyHasTarget(marker) &&
      (marker.targetSemantics?.kind ?? 'unknown') === filters.targetType);
  return (
    matchesHistoryType(marker, filters.type) &&
    ((filters.button ?? 'all') === 'all' || String(marker.mouseButton) === filters.button) &&
    targetMatches &&
    (!filters.element || (historyHasTarget(marker) && marker.target === filters.element)) &&
    (!filters.longer || marker.end - marker.start > filters.longer) &&
    historySearchText(marker).includes(needle)
  );
}

function historyHasTarget(marker: ReviewTelemetryMarker) {
  return isReviewClick(marker) || marker.gesture !== undefined;
}

function matchesHistoryType(marker: ReviewTelemetryMarker, type: string) {
  if (type === 'all') return true;
  if (type === 'clicks') return marker.eventType === 'CLICK' || marker.eventType === 'DOUBLE_CLICK';
  if (type === 'keyboard') return reviewActionLane(marker) === 0;
  if (type === 'mouse') return reviewActionLane(marker) === 1;
  return marker.eventType === type;
}

function historySearchText(marker: ReviewTelemetryMarker): string {
  const targetLabel = historyHasTarget(marker)
    ? translate(`gallery.videoReview.target_${marker.targetSemantics?.kind ?? 'unknown'}`)
    : '';
  const searchable =
    `${reviewEventLabel(marker.eventType)} ${marker.target ?? ''} ${targetLabel}`.toLocaleLowerCase();
  return searchable;
}

/** Expanded criteria share one controlled value with the persistent history owner. */
function HistoryFilterFields({
  family,
  markers,
  elementMarkers,
  value,
  onChange,
}: {
  family?: HistoryFamily | undefined;
  markers: readonly ReviewTelemetryMarker[];
  elementMarkers: readonly ReviewTelemetryMarker[];
  value: HistoryFilterValues;
  onChange(patch: Partial<HistoryFilterValues>): void;
}) {
  const { capabilities, visible } = historyFilterState(markers, value, family);
  const { type, targetType, longer, status, element = '' } = value;
  const elements = Array.from(
    new Set([
      ...elementMarkers
        .filter(historyHasTarget)
        .flatMap((marker) => (marker.target ? [marker.target] : [])),
      ...(element ? [element] : []),
    ])
  );
  const typeOptions = [
    { value: 'all', label: translate('gallery.videoReview.historyAll') },
    ...(family !== 'keyboard'
      ? [{ value: 'clicks', label: translate('gallery.videoReview.historyClicks') }]
      : []),
    ...(!family
      ? [
          { value: 'keyboard', label: translate('gallery.videoReview.historyKeyboard') },
          { value: 'mouse', label: translate('gallery.videoReview.historyMouse') },
        ]
      : []),
    ...Array.from(
      new Set(
        visible
          .filter((marker) => !matchesHistoryType(marker, 'clicks'))
          .map((marker) => marker.eventType)
      )
    ).map((item) => ({ value: item, label: reviewEventLabel(item) })),
  ];
  if (type !== 'all' && !typeOptions.some((option) => option.value === type))
    typeOptions.push({ value: type, label: reviewEventLabel(type) });
  return (
    <div className="review-history-filters sniptale-parameter-stack">
      {typeOptions.length > 1 ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.historyType')}
          value={type}
          options={typeOptions}
          onChange={(value) => {
            onChange({ type: value });
          }}
        />
      ) : null}
      {capabilities.button ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.historyButton')}
          value={value.button ?? 'all'}
          options={[
            { value: 'all', label: translate('gallery.videoReview.historyAll') },
            ...Array.from(
              new Set(
                visible.flatMap((marker) =>
                  marker.mouseButton === undefined ? [] : [marker.mouseButton]
                )
              )
            )
              .sort((a, b) => a - b)
              .map((button) => ({
                value: String(button),
                label: reviewMouseButtonLabel(button),
              })),
          ]}
          onChange={(button) => onChange({ button })}
        />
      ) : null}
      {capabilities.target ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.targetType')}
          value={targetType}
          options={[
            { value: 'all', label: translate('gallery.videoReview.targetAll') },
            ...Array.from(
              new Set(
                visible
                  .filter(historyHasTarget)
                  .map((marker) => marker.targetSemantics?.kind ?? 'unknown')
              )
            ).map((kind) => ({
              value: kind,
              label: translate(`gallery.videoReview.target_${kind}`),
            })),
          ]}
          onChange={(value) => onChange({ targetType: value })}
        />
      ) : null}
      {capabilities.target && elements.length > 0 ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.historyElement')}
          value={element}
          options={[
            { value: '', label: translate('gallery.videoReview.targetAll') },
            ...elements.map((value) => ({ value, label: value })),
          ]}
          onChange={(element) => onChange({ element })}
        />
      ) : null}
      {capabilities.duration ? (
        <NumericRow
          appearance="plain"
          label={translate('gallery.videoReview.historyLonger')}
          value={longer}
          min={0}
          max={86400}
          step={0.1}
          precision={1}
          unit="s"
          enterBehavior="blur"
          onPreviewValue={(value) => onChange({ longer: value })}
          onCommitValue={(value) => {
            onChange({ longer: value });
          }}
        />
      ) : null}
      {capabilities.animation || capabilities.selectable ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.historyStatus')}
          value={status}
          options={[
            { value: 'all', label: translate('gallery.videoReview.historyAll') },
            ...(capabilities.animation
              ? [{ value: 'animated', label: translate('gallery.videoReview.historyAnimatedOnly') }]
              : []),
            { value: 'selected', label: translate('gallery.videoReview.historySelectedOnly') },
          ]}
          onChange={(value) => {
            onChange({ status: value });
          }}
        />
      ) : null}
    </div>
  );
}
