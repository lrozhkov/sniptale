import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { ReviewHistoryIssue } from './feedback';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import {
  HistoryFilters,
  hasActiveHistoryFilters,
  queryHistory,
  historySelectableKey,
  type HistoryFamily,
  type HistoryFilterValues,
} from './action-history-filters';
import { reviewActionAudioTarget } from '../../features/video/review/action-audio';
import type {
  ReviewActionAudioTarget,
  ReviewActionAudioSetting,
  ReviewActionAudioPatch,
} from '../../features/video/review/advanced/action-audio';
import { ActionAudioFields } from '../../ui/action-audio/fields';
import { reviewActionAudioSection } from './action-audio-section';
import { isReviewKey } from '../../features/video/review/key-animation';
import {
  REVIEW_KEY_DEFAULT,
  type ReviewKeyAnimation,
  type ReviewKeyPatch,
} from '../../features/video/project/action-feedback/key-animation';
import { reviewKeySections } from './key-animation-fields';
import { KeyboardShortcutSampleContext } from '../../ui/keyboard-feedback/fields';
import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronDown, RefreshCw, Keyboard, Mouse, RotateCcw } from 'lucide-react';
import { translate, useAppLocale } from '../../platform/i18n';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { RecordingTelemetryCapabilities } from '../../features/video/project/types';
import { reviewHistoryCaptureStatus, reviewHistoryCaptureLabel } from './action-history-coverage';
import { isReviewClick } from '../../features/video/review/click-animation';
import {
  REVIEW_CLICK_DEFAULT,
  type ReviewClickAnimation,
  type ReviewClickStyle,
} from '../../features/video/review/advanced/click-animation';
import { reviewClickSections } from './click-animation-fields';
import { HistorySelection, HistorySelectionSummary, ReviewHistoryRow } from './action-history-list';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import './action-history.css';

type ReviewActionHistoryStatus = {
  initialLoading?: boolean | undefined;
  failed?: boolean | undefined;
  incomplete?: boolean | undefined;
  retry?: (() => void) | undefined;
};

/** Search and selection belong to this inspector, independently of recorded project facts. */
type ReviewActionHistoryProps = {
  family?: HistoryFamily | undefined;
  historyStatus?: ReviewActionHistoryStatus | null | undefined;
  captureCapabilities?: RecordingTelemetryCapabilities | null | undefined;
  markers: readonly ReviewTelemetryMarker[];
  animations: readonly ReviewClickAnimation[];
  keyAnimations?: readonly ReviewKeyAnimation[];
  actionAudio?: readonly ReviewActionAudioSetting[];
  onAdd?: (() => void) | undefined;
  canAdd?: boolean | undefined;
  onAudioChange?(
    targets: readonly ReviewActionAudioTarget[],
    patch: ReviewActionAudioPatch | null
  ): void;
  onAudition?: Parameters<typeof ActionAudioFields>[0]['onAudition'];
  onStopAudition?: (() => void) | undefined;
  onKeyChange?(ids: readonly string[], patch: ReviewKeyPatch | null): void;
  activeRef?: ReviewTelemetryMarker['ref'] | undefined;
  busy: boolean;
  onSelect(marker: ReviewTelemetryMarker): void;
  onOpenItem?:
    | ((marker: ReviewTelemetryMarker, trigger: HTMLElement, keyboard: boolean) => void)
    | undefined;
  onChange(ids: readonly string[], patch: Partial<ReviewClickStyle> | null): void;
};
export const ReviewActionHistory = memo(function ReviewActionHistory(
  props: ReviewActionHistoryProps
) {
  useAppLocale();
  const [filters, setFilters] = useState<HistoryFilterValues>({
    query: '',
    targetType: 'all',
    element: '',
    type: 'all',
    status: 'all',
    longer: 0,
  });
  const [count, setCount] = useState(50);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [editing, setEditing] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useInspectorDisclosure(
    'history:filters:' + (props.family ?? 'all'),
    false
  );
  const list = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const restoration = useRef<{ top: number; pending: boolean }>({ top: 0, pending: false });
  const settings = useMemo(
    () => new Map(props.animations.map((item) => [item.id, item])),
    [props.animations]
  );
  const keySettings = useMemo(
    () => new Map((props.keyAnimations ?? []).map((item) => [item.id, item])),
    [props.keyAnimations]
  );
  const { ids, filtered, matching, checked, elementMarkers, visibleCount, normalizedFilters } =
    queryHistory(props.markers, settings, filters, selected, keySettings, props.family);
  const { selectedKeys, keyIds, keySample, clickIds, gestureIds, audioTargets, clickNoPoint } =
    historyPresentationTargets(props.markers, ids);
  const hidden = ids.length - checked;
  const hasActiveFilters = hasActiveHistoryFilters(normalizedFilters);
  const showToolbar = visibleCount > 0 || hasActiveFilters;
  const showSelection = visibleCount > 0 || ids.length > 0;
  const archiveNotice =
    visibleCount > 0 &&
    props.historyStatus &&
    (props.historyStatus.failed || props.historyStatus.incomplete) ? (
      <HistoryArchiveNotice status={props.historyStatus} />
    ) : null;
  const changeView = (next: boolean) => {
    const scroll = list.current;
    if (next) restoration.current.top = scroll?.scrollTop ?? 0;
    restoration.current.pending = true;
    setEditing(next);
  };
  useLayoutEffect(() => {
    if (!restoration.current.pending) return;
    restoration.current.pending = false;
    navigation.current?.querySelector('button')?.focus({ preventScroll: true });
    const scroll = list.current;
    if (scroll) scroll.scrollTop = editing ? 0 : restoration.current.top;
  }, [editing]);
  return (
    <fieldset
      disabled={props.busy}
      className="review-history-root m-0 border-0 p-0"
      data-ui="gallery.videoReview.actionHistory"
    >
      {editing ? (
        <div className="review-history-settings space-y-3">
          <HistoryBatchHeader
            navigation={navigation}
            count={ids.length}
            hidden={hidden}
            onBack={() => changeView(false)}
          />
          {archiveNotice}
          {clickNoPoint ? (
            <p role="status" className="review-inspector-notice">
              {translate('gallery.videoReview.clickNoPoint')}
            </p>
          ) : null}
          <HistoryAnimationFields
            clickIds={clickIds}
            gestureIds={gestureIds}
            keyIds={keyIds}
            keySample={keySample}
            settings={settings}
            keySettings={keySettings}
            audioTargets={audioTargets}
            {...props}
          />
        </div>
      ) : (
        <>
          {showToolbar ? (
            <div className="review-history-toolbar space-y-2">
              <HistoryFilters
                family={props.family}
                expanded={filtersExpanded}
                onToggle={() => setFiltersExpanded(!filtersExpanded)}
                markers={props.markers}
                elementMarkers={elementMarkers}
                value={filters}
                onChange={(patch) => {
                  setFilters((current) => ({ ...current, ...patch }));
                  setCount(50);
                }}
              />
              {showSelection ? (
                <HistorySelection
                  count={ids.length}
                  hidden={hidden}
                  matching={matching.size}
                  checked={checked}
                  navigationRef={navigation}
                  onToggle={(value) =>
                    setSelected((current) =>
                      value
                        ? [...new Set([...current, ...matching])]
                        : current.filter((id) => !matching.has(id))
                    )
                  }
                  onClear={() => setSelected([])}
                  onConfigure={() => changeView(true)}
                />
              ) : null}
            </div>
          ) : null}
          <div
            ref={list}
            className="review-history-results"
            data-ui="gallery.videoReview.historyResults"
          >
            {archiveNotice}
            {!filtered.length ? (
              <HistoryEmptyState
                family={props.family}
                searched={visibleCount > 0}
                capabilities={props.captureCapabilities}
                status={props.historyStatus}
                onAdd={props.onAdd}
                canAdd={props.canAdd}
              />
            ) : (
              <ol className="space-y-1" aria-label={translate('gallery.videoReview.telemetry')}>
                {filtered.slice(0, count).map((marker) => (
                  <ReviewHistoryRow
                    key={`${marker.ref.kind}:${marker.ref.id}`}
                    marker={marker}
                    keyStyle={isReviewKey(marker) ? keySettings.get(marker.ref.id) : undefined}
                    style={isReviewClick(marker) ? settings.get(marker.ref.id) : undefined}
                    selected={selectedKeys.has(historySelectableKey(marker) ?? '')}
                    active={
                      props.activeRef?.kind === marker.ref.kind &&
                      props.activeRef.id === marker.ref.id
                    }
                    onSelect={(trigger, keyboard) => {
                      if (props.onOpenItem) props.onOpenItem(marker, trigger, keyboard);
                      else props.onSelect(marker);
                    }}
                    onCheck={(value) => {
                      const key = historySelectableKey(marker);
                      if (key === null) return;
                      setSelected((current) =>
                        value ? [...new Set([...current, key])] : current.filter((id) => id !== key)
                      );
                    }}
                  />
                ))}
              </ol>
            )}
            {count < filtered.length ? (
              <ReviewButton
                leadingIcon={ChevronDown}
                className={`${reviewTextButtonClassName} review-history-more mt-1`}
                label={translate('gallery.videoReview.historyMore')}
                onClick={() => setCount((value) => value + 50)}
              />
            ) : null}
          </div>
        </>
      )}
    </fieldset>
  );
});

function historyPresentationTargets(
  markers: readonly ReviewTelemetryMarker[],
  ids: readonly string[]
) {
  const selectedKeys = new Set(ids);
  const selected = markers.filter((marker) => selectedKeys.has(historySelectableKey(marker) ?? ''));
  const keys = selected.filter(isReviewKey);
  const clickIds: string[] = [];
  const gestureIds: string[] = [];
  for (const marker of selected) {
    if (!isReviewClick(marker)) continue;
    const { gesture, focusPoint, ref } = marker;
    if (gesture && (gesture.type !== 'click' || gesture.completion !== 'released')) {
      if (focusPoint || gesture.path?.length) gestureIds.push(ref.id);
    } else if (focusPoint) clickIds.push(ref.id);
  }
  return {
    selectedKeys,
    keyIds: keys.map((marker) => marker.ref.id),
    keySample: keys.length === 1 ? keys[0]?.target : undefined,
    clickNoPoint:
      selected.length > 0 &&
      !clickIds.length &&
      !gestureIds.length &&
      selected.every(isReviewClick),
    clickIds,
    gestureIds,
    audioTargets: selected
      .map(reviewActionAudioTarget)
      .filter((target): target is ReviewActionAudioTarget => target !== null),
  };
}

/** Batch scope and return navigation stay visible independently of animation field groups. */
function HistoryBatchHeader({
  navigation,
  count,
  hidden,
  onBack,
}: {
  navigation: RefObject<HTMLDivElement | null>;
  count: number;
  hidden: number;
  onBack(): void;
}) {
  return (
    <div
      ref={navigation}
      className="review-history-navigation grid-cols-[auto_minmax(0,1fr)] items-center pr-2"
    >
      <EditorBackButton
        label={translate('gallery.videoReview.historyBack')}
        showLabel
        onBack={onBack}
      />
      <HistorySelectionSummary count={count} hidden={hidden} />
    </div>
  );
}

/** Clicks, gestures and keys share audio, but have distinct visual controls. */
function HistoryAnimationFields(props: {
  keySettings: ReadonlyMap<string, ReviewKeyAnimation>;
  clickIds: readonly string[];
  gestureIds: readonly string[];
  keyIds: readonly string[];
  keySample: string | undefined;
  settings: ReadonlyMap<string, ReviewClickAnimation>;
  keyAnimations?: readonly ReviewKeyAnimation[];
  audioTargets: readonly ReviewActionAudioTarget[];
  actionAudio?: readonly ReviewActionAudioSetting[];
  busy: boolean;
  onAudioChange?(
    targets: readonly ReviewActionAudioTarget[],
    patch: ReviewActionAudioPatch | null
  ): void;
  onAudition?: Parameters<typeof ActionAudioFields>[0]['onAudition'];
  onStopAudition?: (() => void) | undefined;
  onChange(ids: readonly string[], patch: Partial<ReviewClickStyle> | null): void;
  onKeyChange?(ids: readonly string[], patch: ReviewKeyPatch | null): void;
}) {
  const { clickIds, gestureIds, settings } = props;
  const pointerIds = [...clickIds, ...gestureIds];
  const pointerSections = (ids: readonly string[], gesture: boolean) =>
    ids.length
      ? reviewClickSections({
          values: ids.map((id) => settings.get(id) ?? REVIEW_CLICK_DEFAULT),
          gesture,
          onChange: (patch) => props.onChange(ids, patch),
        })
      : [];
  const keySections = props.keyIds.length
    ? reviewKeySections({
        values: props.keyIds.map((id) => props.keySettings.get(id) ?? REVIEW_KEY_DEFAULT),
        onChange: (patch) => props.onKeyChange?.(props.keyIds, patch),
      })
    : [];
  const groups = [
    {
      id: 'click',
      label: translate('gallery.videoReview.historyClicks'),
      fields: pointerSections(clickIds, false),
    },
    {
      id: 'gesture',
      label: translate('gallery.videoReview.gestureFeedback'),
      fields: pointerSections(gestureIds, true),
    },
    { id: 'key', label: translate('gallery.videoReview.historyKeys'), fields: keySections },
  ].filter((group) => group.fields.length);
  const mixed = groups.length > 1;
  const sections = [
    ...groups.flatMap(({ id, label, fields }) =>
      fields
        .filter((section) => section.id !== 'actions')
        .map((section) => ({
          ...section,
          id: `${id}:${section.id}`,
          label: mixed ? `${label} · ${section.label}` : section.label,
        }))
    ),
    ...(props.onAudioChange && props.audioTargets.length
      ? [
          reviewActionAudioSection(
            <ActionAudioFields
              targets={props.audioTargets}
              settings={props.actionAudio ?? []}
              busy={props.busy}
              onChange={props.onAudioChange}
              onAudition={props.onAudition}
              onStopAudition={props.onStopAudition}
            />
          ),
        ]
      : []),
  ];
  if (pointerIds.length || props.keyIds.length)
    sections.push(
      reviewInspectorActions(
        <ReviewButton
          selectionAction="reset"
          label={translate('gallery.videoReview.selectionReset')}
          disabled={props.busy}
          className={`${reviewTextButtonClassName} !w-full justify-start`}
          onClick={() => {
            if (pointerIds.length) props.onChange(pointerIds, null);
            if (props.keyIds.length) props.onKeyChange?.(props.keyIds, null);
          }}
        >
          <RotateCcw size={15} aria-hidden="true" />
          <span>{translate('gallery.videoReview.selectionReset')}</span>
        </ReviewButton>
      )
    );
  const disclosureIcons = new Set<(typeof sections)[number]['icon']>();
  const displayedSections = sections.map((section) => {
    if (!mixed) return section;
    if (disclosureIcons.has(section.icon)) return { ...section, disclosureIcon: null };
    disclosureIcons.add(section.icon);
    return section;
  });
  return (
    <div
      className="min-w-0"
      data-ui={
        pointerIds.length
          ? 'gallery.videoReview.clickFields'
          : props.keyIds.length
            ? 'gallery.videoReview.keyFields'
            : 'gallery.videoReview.historyAudioFields'
      }
    >
      <KeyboardShortcutSampleContext value={props.keySample}>
        <ReviewInspectorSections
          sections={displayedSections}
          secondColumnFrom={keySections.length ? 'key:display' : 'gesture:animation'}
        />
      </KeyboardShortcutSampleContext>
    </div>
  );
}

/** Archive errors stay visible even when manual or partial events are already listed. */
function HistoryArchiveNotice({ status }: { status: ReviewActionHistoryStatus }) {
  if (status.failed) return <ReviewHistoryIssue retry={status.retry} />;
  return (
    <div className="review-history-notice" role="status" data-history-state="incomplete">
      <span className="min-w-0 flex-1">
        {translate('gallery.videoReview.recordingHistoryIncomplete')}
      </span>
      {status.retry ? (
        <ReviewButton
          leadingIcon={RefreshCw}
          className={reviewTextButtonClassName}
          label={translate('gallery.videoReview.retry')}
          onClick={status.retry}
        />
      ) : null}
    </div>
  );
}

/** Empty search results, archive states and capture coverage communicate different facts. */
function HistoryEmptyState(props: {
  family: HistoryFamily | undefined;
  searched: boolean;
  capabilities: RecordingTelemetryCapabilities | null | undefined;
  status: ReviewActionHistoryStatus | null | undefined;
  onAdd: (() => void) | undefined;
  canAdd: boolean | undefined;
}) {
  if (props.searched) {
    return (
      <p
        role="status"
        className="px-2 py-1 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
      >
        {translate('gallery.videoReview.historyEmpty')}
      </p>
    );
  }
  const addLabel =
    props.family === 'keyboard'
      ? translate('gallery.videoReview.insertKeyPress')
      : translate('gallery.videoReview.insertMouseClick');
  const addButton =
    !props.status?.initialLoading && props.onAdd && props.family ? (
      <ReviewButton
        data-ui={
          props.family === 'keyboard'
            ? 'gallery.videoReview.addKeyPress'
            : 'gallery.videoReview.addMousePress'
        }
        className={reviewTextButtonClassName}
        label={addLabel}
        disabled={props.canAdd === false}
        onClick={props.onAdd}
      >
        {props.family === 'keyboard' ? (
          <Keyboard size={14} aria-hidden="true" />
        ) : (
          <Mouse size={14} aria-hidden="true" />
        )}
        <span>{addLabel}</span>
      </ReviewButton>
    ) : null;
  if (props.status?.initialLoading) {
    return (
      <div className="review-history-empty" data-ui="gallery.videoReview.historyEmpty">
        <p role="status" data-history-state="loading">
          {translate('gallery.videoReview.recordingHistoryLoading')}
        </p>
      </div>
    );
  }
  if (props.status?.failed || props.status?.incomplete) {
    return (
      <div className="review-history-empty" data-ui="gallery.videoReview.historyEmpty">
        <HistoryArchiveNotice status={props.status} />
        {addButton && <div className="review-history-empty-actions">{addButton}</div>}
      </div>
    );
  }
  const families = props.family ? ([props.family] as const) : (['keyboard', 'mouse'] as const);
  const showKeyboardNote =
    props.family === 'keyboard' &&
    props.capabilities?.coverage === 'document' &&
    reviewHistoryCaptureStatus(props.capabilities, 'keyboard') !== 'unavailable';
  return (
    <div className="review-history-empty" data-ui="gallery.videoReview.historyEmpty">
      <div
        role="status"
        className="flex flex-col gap-1"
        data-ui="gallery.videoReview.historyCoverage"
      >
        {families.map((itemFamily) => {
          const status = reviewHistoryCaptureStatus(props.capabilities, itemFamily);
          const statusText = translate(reviewHistoryCaptureLabel(status));
          const prefix =
            itemFamily === 'keyboard'
              ? translate('gallery.videoReview.historyKeyboard')
              : translate('gallery.videoReview.historyMouse');
          return (
            <span
              key={itemFamily}
              data-history-coverage-family={itemFamily}
              data-history-coverage={status}
            >
              {props.family ? statusText : `${prefix} · ${statusText}`}
            </span>
          );
        })}
        {showKeyboardNote ? (
          <span className="review-history-empty-note" data-history-coverage-note="document">
            {translate('gallery.videoReview.historyKeyboardCoverage')}
          </span>
        ) : null}
      </div>
      {addButton ? <div className="review-history-empty-actions">{addButton}</div> : null}
    </div>
  );
}
