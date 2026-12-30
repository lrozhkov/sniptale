import { GraphicsLayers, type ReorderLayers } from './graphics-layers';
import { useReviewRemoval } from './review-removal';
import { useCallback, useMemo, useState, useRef, useLayoutEffect, useContext } from 'react';
import { ReviewProjectSources, TrackItemBody } from './project-sources';
import { PendingFocusOwners, videoItemOwner } from './sequence-rows';
import { SequenceControlsContext } from './sequence-controls';
import { SequenceSoundSelection } from './sequence-audio';
import {
  ChevronDown,
  ChevronRight,
  Film,
  Layers,
  Mic,
  MousePointerClick,
  Music,
  Palette,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
import type { LoadedReview } from './use-session';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import type { useReviewAudio } from './use-review-audio';
import { HistoryCheckbox } from './action-history-list';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
} from './controls';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditPlanConflict,
} from '../../features/video/review/advanced/effective';
import { buildReviewAudioTimeMap } from '../../features/video/review/timeline';
import { createReviewEditDeleteOperation } from '../../features/video/review/document';
import { simpleEditConflictMessageKey } from './use-edits';
import { reviewTrackItems, removeReviewTrackItems, type ReviewTrackItem } from './track-items';
import { reviewSelectionIcon } from './selected-properties';
import type { ReviewInspectorNavigation } from './inspector-navigation';
import { ReviewSearchField } from './search-field';
import './action-history.css';
import './track-items.css';

type CollectionCommands = {
  session: LoadedReview['session'];
  open(selection: ReviewSelection, done: () => void): void;
  canStart(): boolean;
  run(action: () => Promise<unknown>): Promise<unknown>;
  flushAnnotations(): Promise<void>;
  drainAdvanced?: (() => Promise<void>) | undefined;
  flushAdvanced(): Promise<void>;
  setMessage?: ((message: string | null) => void) | undefined;
};

const EMPTY_MARKERS = [] as const;

function fallbackTrackItemIcon(track: QuickEditTrack, styleLane: boolean | undefined) {
  if (styleLane) return Palette;
  if (track === 'source') return Film;
  if (track === 'originalAudio') return Volume2;
  if (track === 'voiceover') return Mic;
  if (track === 'music') return Music;
  if (track === 'annotationEffects') return Layers;
  return MousePointerClick;
}

/** Track collections share History row/checkbox styling and keep batch choice separate from opening. */
export function ReviewTrackItemsInspector(props: {
  track: QuickEditTrack;
  reorderLayers?: ReorderLayers | undefined;
  readGraphicPose?: () => Parameters<typeof removeReviewTrackItems>[5];
  styleLane?: boolean;
  canvasGraphics?: boolean;
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  selection: ReviewSelection;
  snapshots: readonly ReviewAnnotationEffectSnapshot[] | undefined;
  busy: boolean;
  commands: CollectionCommands;
  resource: LoadedReview;
  audio: Pick<ReturnType<typeof useReviewAudio>, 'assets' | 'speechTrack' | 'removeOriginal'>;
  navigation: ReviewInspectorNavigation;
}) {
  const { document, advanced, selection, snapshots, commands, track, resource, navigation } = props;
  const locale = useAppLocale();
  const sequence = track === 'source' && !props.styleLane ? document.sequence : undefined;
  const pendingOwners = useContext(PendingFocusOwners);
  const controls = useContext(SequenceControlsContext);
  const soundSelection = useContext(SequenceSoundSelection);
  const activeSequence = controls?.cuts?.sequence ?? document.sequence;
  const styles = props.styleLane ? controls?.track?.styles : undefined;
  const video = controls?.track?.id;
  const selectLabel = translate('gallery.videoReview.trackItemsSelect');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
  const [limit, setLimit] = useState(50);
  const list = useRef<HTMLUListElement>(null);
  // Resolve overlap only among regions owned by the inspected video.
  const saved = document.sequence;
  const global = track === 'annotationEffects' && !!props.canvasGraphics;
  const content = useMemo(() => {
    if (global) return { ...advanced, zoom: { ...advanced.zoom, regions: [] } };
    if (!saved || !video || (track !== 'zoom' && track !== 'annotationEffects')) return advanced;
    const regions = advanced.zoom.regions.filter(
      (region) => videoItemOwner(saved, 'focus', region.id, pendingOwners) === video
    );
    return { ...advanced, zoom: { ...advanced.zoom, regions } };
  }, [advanced, saved, video, track, pendingOwners, global]);
  const rows = useMemo<ReviewTrackItem[]>(
    () =>
      styles
        ? styles.map(({ id, start, end, appearance }, index) => ({
            id,
            start,
            end,
            removable: false,
            label: translate('gallery.videoReview.overlayStyle', locale) + ' ' + (index + 1),
            detail: [
              appearance.windowHeader !== undefined &&
                translate('gallery.videoReview.styleHeader', locale),
              appearance.sourceFilters !== undefined &&
                translate('videoEditor.sidebar.sourceFiltersEnabled', locale),
            ]
              .filter(Boolean)
              .join(' · '),
            selection: { kind: 'source-style' as const, id },
            timelineKey: 'source-style:' + id,
          }))
        : reviewTrackItems({
            track,
            document: {
              ...document,
              ...(activeSequence ? { sequence: activeSequence } : {}),
              advancedContent: content,
            },
            source: resource.source,
            filename: resource.filename,
            assets: props.audio.assets,
            snapshots: snapshots ?? [],
            locale,
          }).filter((row) => {
            if (sequence && row.id === 'source' && !row.removable) return false;
            const graphics = advanced.annotationEffects;
            if (row.selection.kind === 'annotation-effect') {
              const item =
                graphics?.shapeClips?.find((item) => item.id === row.id) ??
                graphics?.textClips?.find((item) => item.id === row.id) ??
                graphics?.instances.find((item) => item.id === row.id);
              if (global || item?.graphicTrack === null)
                return global && item?.graphicTrack === null;
            }
            if (!document.sequence || !video) return true;
            const kind =
              row.selection.kind === 'cursor-motion'
                ? 'cursor'
                : row.selection.kind === 'annotation-effect'
                  ? graphics?.textClips?.some((item) => item.id === row.id)
                    ? 'label'
                    : graphics?.shapeClips?.some((item) => item.id === row.id)
                      ? 'shape'
                      : 'effect'
                  : undefined;
            return !kind || videoItemOwner(document.sequence, kind, row.id) === video;
          }),
    [
      styles,
      global,
      content,
      video,
      sequence,
      activeSequence,
      track,
      document,
      snapshots,
      advanced,
      resource.source,
      resource.filename,
      props.audio.assets,
      locale,
    ]
  );
  // Motion, annotation, and sequence sound IDs belong to separate namespaces on the same row.
  const keyOf = useCallback(
    (row: ReviewTrackItem) =>
      track === 'zoom' ||
      track === 'annotationEffects' ||
      track === 'voiceover' ||
      track === 'music'
        ? row.timelineKey!
        : row.id,
    [track]
  );
  const locked = global
    ? !!advanced.annotationEffects?.canvasGraphics?.locked
    : !!advanced.ui.lockedTracks?.[track] ||
      (track === 'originalAudio' && !!props.audio.speechTrack?.locked) ||
      (track === 'annotationEffects' && !!controls?.track?.locked);
  const available = useMemo(
    () => new Set(rows.filter((row) => row.removable).map(keyOf)),
    [rows, keyOf]
  );
  const checked = useMemo(() => selected.filter((id) => available.has(id)), [selected, available]);
  const gainSelected =
    track === 'originalAudio' &&
    !!props.audio.speechTrack?.gains.some((gain) => checked.includes(gain.id));
  const mixedGains = gainSelected && checked.length > 1;
  const needle = query.trim().toLocaleLowerCase(locale);
  const filtered = useMemo(
    () =>
      rows.filter((row) =>
        `${row.label} ${row.detail} ${reviewTimeLabel(row.start)}`
          .toLocaleLowerCase(locale)
          .includes(needle)
      ),
    [rows, needle, locale]
  );
  const matching = useMemo(
    () => filtered.filter((row) => row.removable).map(keyOf),
    [filtered, keyOf]
  );
  const count = matching.filter((id) => checked.includes(id)).length;
  const hidden = checked.length - count;
  const disabled = props.busy || pending;
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (navigation.shown !== 'track' && navigation.shown !== 'speech') return;
    const active = list.current?.querySelector<HTMLElement>('[data-active]');
    (active ?? previous.current)?.scrollIntoView?.({ block: 'nearest' });
    previous.current = null;
  }, [navigation.shown, track, controls?.clip?.id]);
  const open = (row: ReviewTrackItem, trigger: HTMLElement, keyboard: boolean) => {
    if (row.sequenceSound) {
      if (!soundSelection) return;
      soundSelection.open(row.sequenceSound);
      requestAnimationFrame(() => {
        if (!row.timelineKey) return;
        const target = window.document.querySelector<HTMLElement>(
          `[data-review-removal-key="${CSS.escape(row.timelineKey)}"]`
        );
        target?.scrollIntoView({ block: 'nearest', inline: 'center' });
      });
      return;
    }
    if (row.selection.kind === 'none') return;
    commands.open(row.selection, () => {
      if (navigation.openFromList) navigation.openFromList(trigger, { keyboard });
      else navigation.setSection('selected');
      // Selection renders before the scroll target is inspected; no synthetic click mutates the item.
      requestAnimationFrame(() => {
        if (!row.timelineKey) return;
        const target = window.document.querySelector<HTMLElement>(
          [
            `[data-review-removal-key="${CSS.escape(row.timelineKey)}"]`,
            `[data-review-action-key="${CSS.escape(row.timelineKey)}"]`,
          ].join(',')
        );
        target?.scrollIntoView({ block: 'nearest', inline: 'center' });
      });
    });
  };
  const openCommand = useRef(open);
  useLayoutEffect(() => {
    openCommand.current = open;
  });
  const openRow = useCallback(
    (row: ReviewTrackItem, trigger: HTMLElement, keyboard: boolean) =>
      openCommand.current(row, trigger, keyboard),
    []
  );
  const toggleRow = useCallback((id: string, value: boolean) => {
    setSelected((current) =>
      value ? [...new Set([...current, id])] : current.filter((key) => key !== id)
    );
  }, []);
  const requestRemoval = useReviewRemoval();
  const remove = () =>
    requestRemoval(
      rows.filter((row) => checked.includes(keyOf(row))).map((row) => row.selection),
      (valid) => void executeRemoval(valid)
    );
  const executeRemoval = async (valid: () => boolean) => {
    if (locked || disabled || !checked.length || !commands.canStart()) return;
    // Gain edits belong to the sequence track, while mute ranges live in advanced content.
    if (gainSelected) {
      if (!mixedGains && valid()) props.audio.removeOriginal(checked[0]!);
      return;
    }
    const ids = new Set(checked);
    setPending(true);
    try {
      await commands.run(async () => {
        await commands.flushAnnotations();
        await (commands.drainAdvanced ? commands.drainAdvanced() : commands.flushAdvanced());
        if (!valid()) return;
        if (track === 'source') {
          const snapshot = commands.session.getSnapshot();
          const currentDocument = snapshot.document;
          const activeMode = snapshot.snapshot?.workspace?.advanced?.ui?.mode ?? advanced.ui.mode;
          const source = snapshot.snapshot?.workspace?.source ?? resource.source;
          const edits = checked
            .map((id) => currentDocument.edits.find((item) => item.id === id))
            .filter((item): item is NonNullable<typeof item> => !!item);
          const operations = edits.map((before) => ({ before, after: null }));
          const conflict = resolveQuickEditSimpleEditPlanConflict({
            mode: activeMode,
            document: currentDocument,
            source,
            operations,
          });
          if (conflict) {
            commands.setMessage?.(translate(simpleEditConflictMessageKey(conflict)));
            return;
          }
          const operation = createReviewEditDeleteOperation({
            id: crypto.randomUUID(),
            at: Date.now(),
            edits,
          });
          if (!operation) return;
          await commands.session.commit(operation);
          const removedIds = new Set(edits.map((item) => item.id));
          setSelected((current) => current.filter((id) => !removedIds.has(id)));
        } else {
          const snapshot = commands.session.getSnapshot();
          const currentDocument = snapshot.document;
          const before = currentDocument.advancedContent;
          const duration = resource.source.duration;
          const mode = snapshot.snapshot?.workspace.advanced.ui.mode ?? advanced.ui.mode;
          const audioTimeline =
            track === 'originalAudio'
              ? buildReviewAudioTimeMap(
                  duration,
                  resolveQuickEditEffectiveEdits(currentDocument.edits, mode)
                )
              : undefined;
          const selectedRows = rows.filter((row) => ids.has(keyOf(row)));
          let after = before;
          if (track === 'zoom' || track === 'annotationEffects') {
            for (const kind of ['annotation-effect', 'zoom'] as const) {
              const targets = new Set(
                selectedRows.filter((row) => row.selection.kind === kind).map((row) => row.id)
              );
              if (targets.size)
                after = removeReviewTrackItems(
                  after,
                  kind === 'zoom' ? 'zoom' : 'annotationEffects',
                  targets,
                  duration,
                  undefined,
                  kind === 'annotation-effect' ? props.readGraphicPose?.() : undefined
                );
            }
          } else {
            after = removeReviewTrackItems(
              before,
              track,
              new Set(selectedRows.map((row) => row.id)),
              duration,
              audioTimeline
            );
          }
          if (before !== after) {
            await commands.session.commit({
              id: crypto.randomUUID(),
              at: Date.now(),
              target: 'advancedContent',
              before,
              after,
            });
            setSelected((current) => current.filter((id) => !ids.has(id)));
          }
        }
      });
    } finally {
      setPending(false);
    }
  };
  const activeSelection = selection;
  const iconLookups = useMemo(() => {
    const graphics = advanced.annotationEffects;
    return {
      edits:
        track === 'source' ? new Map(document.edits.map((item) => [item.id, item])) : undefined,
      zoomRegions:
        track === 'zoom' || track === 'annotationEffects'
          ? new Map(content.zoom.regions.map((item) => [item.id, item]))
          : undefined,
      textClips:
        track === 'annotationEffects'
          ? new Set(graphics?.textClips?.map((item) => item.id))
          : undefined,
      effectInstances:
        track === 'annotationEffects'
          ? new Set(graphics?.instances.map((item) => item.id))
          : undefined,
    };
  }, [track, document.edits, content.zoom.regions, advanced.annotationEffects]);
  const itemRows = useMemo(
    () =>
      filtered.slice(0, limit).map((row) => {
        const actionable =
          row.selection.kind !== 'none' || (!!row.sequenceSound && !!soundSelection);
        const selectable = !locked && row.removable;
        const active = row.sequenceSound
          ? soundSelection?.id === row.sequenceSound.id
          : actionable && JSON.stringify(row.selection) === JSON.stringify(activeSelection);
        const RowIcon =
          reviewSelectionIcon({
            selection: row.selection,
            markers: EMPTY_MARKERS,
            advanced,
            track,
            editing: {
              selected:
                row.selection.kind === 'edit' ? (iconLookups.edits?.get(row.id) ?? null) : null,
            },
            ...(row.selection.kind === 'zoom'
              ? { zoomRegion: iconLookups.zoomRegions?.get(row.id) }
              : {}),
            ...(row.selection.kind === 'annotation-effect'
              ? {
                  annotation: {
                    shapeKind: row.privacyMode,
                    isTextClip: iconLookups.textClips?.has(row.id),
                    isEffectInstance: iconLookups.effectInstances?.has(row.id),
                  },
                }
              : {}),
          }) ?? fallbackTrackItemIcon(track, props.styleLane);
        const content = (
          <TrackItemBody
            label={row.label}
            time={
              reviewTimeLabel(row.start) +
              (row.end > row.start ? ' – ' + reviewTimeLabel(row.end) : '')
            }
            detail={row.detail}
            status={row.inactive ? translate('gallery.videoReview.trackItemInactive') : undefined}
          />
        );
        return (
          <li
            key={keyOf(row)}
            className="review-history-row"
            data-static={!actionable || undefined}
            data-active={active || undefined}
            data-selected={checked.includes(keyOf(row)) || undefined}
            data-track-item={row.id}
          >
            <span
              className="review-list-row-lead"
              data-selectable={selectable || undefined}
              aria-hidden={!selectable || undefined}
            >
              <RowIcon size={16} aria-hidden="true" className="review-list-row-icon" />
              {selectable ? (
                <HistoryCheckbox
                  label={[selectLabel, row.label, reviewTimeLabel(row.start)].join(' ')}
                  checked={checked.includes(keyOf(row))}
                  onChange={(value) => toggleRow(keyOf(row), value)}
                />
              ) : null}
            </span>
            {actionable ? (
              <button
                type="button"
                className="review-track-items-open"
                aria-current={active || undefined}
                onClick={(event) => openRow(row, event.currentTarget, event.detail === 0)}
              >
                {content}
                <ChevronRight size={16} aria-hidden="true" className="review-list-row-chevron" />
              </button>
            ) : (
              <div className="review-track-items-static">{content}</div>
            )}
          </li>
        );
      }),
    [
      locked,
      track,
      props.styleLane,
      advanced,
      iconLookups,
      filtered,
      limit,
      checked,
      activeSelection,
      soundSelection,
      selectLabel,
      openRow,
      toggleRow,
      keyOf,
    ]
  );
  if (props.reorderLayers)
    return (
      <GraphicsLayers
        key={video}
        rows={rows}
        disabled={disabled}
        locked={locked || (!global && !!controls?.track?.locked)}
        onOpen={openRow}
        onReorder={props.reorderLayers}
      />
    );
  const effectiveSequence = sequence ? (controls?.cuts?.sequence ?? sequence) : undefined;
  const showToolbar = rows.length > 0 || !!effectiveSequence?.sources.length || query.length > 0;
  const showSelection = (!locked && matching.length > 0) || checked.length > 0;
  return (
    <fieldset
      disabled={disabled}
      className="review-track-items"
      data-ui="gallery.videoReview.trackItems"
      data-track={track}
    >
      {showToolbar ? (
        <div className="review-track-items-toolbar" data-query={query !== '' || undefined}>
          <ReviewSearchField
            label={translate('gallery.videoReview.trackItemsSearch')}
            query={query}
            onChange={(query) => {
              setQuery(query);
              setLimit(50);
            }}
          />
          {showSelection ? (
            <div className="review-history-selection" data-empty={!checked.length || undefined}>
              <HistoryCheckbox
                label={translate('gallery.videoReview.trackItemsSelectAll')}
                checked={!!matching.length && count === matching.length}
                mixed={count > 0 && count < matching.length}
                disabled={locked || disabled || !matching.length}
                onChange={(value) =>
                  setSelected(
                    value
                      ? [...new Set([...checked, ...matching])]
                      : checked.filter((id) => !matching.includes(id))
                  )
                }
              />
              <span className="min-w-0 flex-1 text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
                {translate('gallery.videoReview.historySelected')}:{' '}
                {formatNumber(checked.length, {}, locale)}
                {hidden > 0
                  ? ` · ${translate('gallery.videoReview.historyHiddenSelected')}: ${formatNumber(hidden, {}, locale)}`
                  : ''}
              </span>
              {checked.length ? (
                <>
                  <ReviewButton
                    label={translate('gallery.videoReview.trackItemsClearSelection')}
                    className={reviewIconButtonClassName}
                    onClick={() => setSelected([])}
                  >
                    <X size={15} aria-hidden="true" />
                  </ReviewButton>
                  <ReviewButton
                    label={translate('gallery.videoReview.trackItemsDeleteSelected')}
                    className={reviewDeleteButtonClassName}
                    disabled={locked || mixedGains}
                    title={
                      mixedGains ? translate('gallery.videoReview.trackItemsOneGain') : undefined
                    }
                    onClick={() => void remove()}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </ReviewButton>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {mixedGains && (
        <p role="status" className="text-xs">
          {translate('gallery.videoReview.trackItemsOneGain')}
        </p>
      )}
      <ul
        ref={list}
        className="review-track-items-results"
        aria-label={translate('gallery.videoReview.trackItemsList')}
      >
        {effectiveSequence && (
          <ReviewProjectSources
            trackId={video}
            sequence={effectiveSequence}
            controls={controls}
            onOpen={navigation.openFromList}
            locale={locale}
            needle={needle}
            showEmpty={!filtered.length}
          />
        )}
        {itemRows}
        {!effectiveSequence && !filtered.length ? (
          <li className="review-track-items-empty" role="status">
            {translate(
              rows.length
                ? 'gallery.videoReview.trackItemsNoMatches'
                : 'gallery.videoReview.trackItemsEmpty'
            )}
          </li>
        ) : null}
      </ul>
      {filtered.length > limit ? (
        <ReviewButton
          leadingIcon={ChevronDown}
          className={reviewTextButtonClassName}
          label={translate('gallery.videoReview.trackItemsMore')}
          onClick={() => setLimit(limit + 50)}
        />
      ) : null}
    </fieldset>
  );
}
