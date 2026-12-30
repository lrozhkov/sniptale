import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { HistoryCheckbox } from './action-history-list';
import { TextDocument } from '../../ui/text-document';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  EyeOff,
  ListChecks,
  LocateFixed,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Volume2,
  WandSparkles,
  Pencil,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import { ReviewTextSubtitlesForm } from './text-subtitles-panel';
import { ReviewTextVoiceForm } from './text-voice-panel';
import { ReviewTextRewriteForm } from './text-rewrite-panel';
import { useReviewTextFormMode } from './text-voice-focus';
import type { ReviewTextVoiceAccess } from './use-text-voice';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { ReviewSearchField } from './search-field';
import {
  reviewTextRecordingMaximum,
  queryReviewText,
  type ReviewTextFilters,
  type useReviewText,
} from './use-review-text';
import {
  reviewVoiceTextStatus,
  type ReviewTextFragment,
  type ReviewVoiceTextSnapshot,
} from '../../features/video/review/text-document';
import {
  ReviewTextFragmentDrawer,
  ReviewTextFragmentEditorContent,
  type FragmentVoiceStatus,
} from './text-fragment-drawer';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import { reviewTextJumpInterval, type ReviewTextSelection } from './speech-phrase';
import { useReviewTrackListVisible } from './track-workspace';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import {
  ReviewAddButton,
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import './text-panel.css';

const buttonClass = `${reviewTextButtonClassName} !h-auto min-h-8! whitespace-normal text-left`;
const SPLIT_BREAKPOINT_PX = 524;

const emptyTextFilters: ReviewTextFilters = {
  query: '',
  origin: 'all',
  voice: 'all',
  visibility: 'all',
};
const textOrigins = [
  { value: 'all', messageKey: 'gallery.videoReview.textFragmentAll' },
  { value: 'manual', messageKey: 'gallery.videoReview.textFragmentManual' },
  { value: 'original', messageKey: 'gallery.videoReview.textFragmentOriginal' },
  { value: 'voiceover', messageKey: 'gallery.videoReview.textFragmentVoiceover' },
] as const;
const textVoices = [
  { value: 'all', messageKey: 'gallery.videoReview.textFragmentAll' },
  { value: 'none', messageKey: 'gallery.videoReview.textFragmentVoiceNone' },
  { value: 'current', messageKey: 'gallery.videoReview.textFragmentVoiceCurrent' },
  { value: 'changed', messageKey: 'gallery.videoReview.textFragmentVoiceChanged' },
] as const;
const textVisibility = [
  { value: 'all', messageKey: 'gallery.videoReview.textFragmentAll' },
  { value: 'shown', messageKey: 'gallery.videoReview.textFragmentShown' },
  { value: 'hidden', messageKey: 'gallery.videoReview.textFragmentHidden' },
] as const;

type DrawerReturnTarget =
  | { kind: 'row'; id: string }
  | { kind: 'document-edit'; id: string }
  | { kind: 'document-phrase'; id: string }
  | { kind: 'add' };

/** The one track document pairs Document and List views with a single detail editor or drawer. */
type TextDocumentPanelProps = {
  editor: ReturnType<typeof useReviewText>;
  snapshots: readonly ReviewVoiceTextSnapshot[];
  busy: boolean;
  voice?: ReviewTextVoiceAccess | undefined;
  subtitleMainOffset?: number | null;
  onPlay?: ((fragment: ReviewTextFragment) => void) | undefined;
  canCut?: ((ids: readonly string[]) => boolean) | undefined;
  onCut?: ((ids: readonly string[]) => void) | undefined;
};

export function ReviewTextDocumentPanel(props: TextDocumentPanelProps) {
  const locale = useAppLocale();
  const [listView, setListView] = useInspectorDisclosure('track:text:list-view', false);
  const view = listView ? 'list' : 'document';
  const [wideAvailable, setWide] = useState(false);
  const [phraseSelection, setPhraseSelection] = useState<{
    fragmentId: string;
    start: number;
    end: number;
  } | null>(null);
  const listVisible = useReviewTrackListVisible();
  const voiceMode = useReviewTextFormMode<HTMLElement>();
  const list = useReviewTextDocumentList(props, view);
  const {
    filters,
    setFilters,
    showFilters,
    setShowFilters,
    setSelected,
    batch,
    setBatch,
    limit,
    setLimit,
    fragments,
    query,
    filtered,
  } = list;

  useLayoutEffect(() => {
    if (!listVisible) return;
    const node = voiceMode.root.current;
    if (!node) return;
    const measure = () => {
      const width = node.getBoundingClientRect().width || node.clientWidth;
      if (width > 0) setWide(width >= SPLIT_BREAKPOINT_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [listVisible, voiceMode.root]);

  const voiceStatusById = useMemo(() => {
    const byId = new Map(fragments.map((fragment) => [fragment.id, fragment]));
    const statuses = new Map<string, FragmentVoiceStatus>();
    for (const snapshot of props.snapshots) {
      const state = reviewVoiceTextStatus(byId.get(snapshot.textId), snapshot);
      const current = statuses.get(snapshot.textId);
      if (state === 'text-changed' || state === 'timing-changed') {
        statuses.set(snapshot.textId, 'changed');
      } else if (state === 'current' && current !== 'changed') {
        statuses.set(snapshot.textId, 'current');
      }
    }
    return statuses;
  }, [fragments, props.snapshots]);

  const wide = wideAvailable && fragments.length > 0;
  const openedIndex = list.opened
    ? fragments.findIndex((fragment) => fragment.id === list.opened)
    : -1;
  const openedFragment = fragments[openedIndex];
  const stepList = useMemo(() => {
    if (!openedFragment) return query.found;
    if (query.found.some((item) => item.id === openedFragment.id)) return query.found;
    const matches = new Set(query.found.map((item) => item.id));
    return fragments.filter((item) => item.id === openedFragment.id || matches.has(item.id));
  }, [fragments, openedFragment, query.found]);
  const stepIndex = openedFragment
    ? stepList.findIndex((item) => item.id === openedFragment.id)
    : -1;
  const stepTo = (target: ReviewTextFragment | undefined, nextIndex: number) => {
    if (!target) return;
    props.editor.endTyping();
    returnPhraseOp.current = null;
    if (view === 'list' && nextIndex >= limit) {
      setLimit(Math.ceil((nextIndex + 1) / 50) * 50);
    }
    list.step(target.id);
  };
  const onPrevious =
    stepIndex > 0 ? () => stepTo(stepList[stepIndex - 1], stepIndex - 1) : undefined;
  const onNext =
    stepIndex >= 0 && stepIndex < stepList.length - 1
      ? () => stepTo(stepList[stepIndex + 1], stepIndex + 1)
      : undefined;

  const returnPhraseOp = useRef<{ fragmentId: string; kind: 'voice' | 'rewrite' } | null>(null);
  const openFragmentOperation = (fragment: ReviewTextFragment, kind: 'voice' | 'rewrite') => {
    props.editor.endTyping();
    list.clearFocus();
    returnPhraseOp.current = { fragmentId: fragment.id, kind };
    voiceMode.open(
      [fragment.id],
      kind === 'voice' ? `fragment:${fragment.id}` : `rewrite:${fragment.id}`,
      kind,
      false,
      fragment.id
    );
  };

  const form = reviewTextDocumentForm(props, voiceMode);
  const { clearReturnKey } = voiceMode;
  const openedFragmentId = openedFragment?.id ?? null;
  useEffect(() => {
    setPhraseSelection((current) =>
      current && current.fragmentId === openedFragmentId ? current : null
    );
  }, [openedFragmentId]);
  const openedTextSelection =
    openedFragment && phraseSelection?.fragmentId === openedFragment.id
      ? { start: phraseSelection.start, end: phraseSelection.end }
      : undefined;
  const onOpenedTextSelectionChange = useCallback(
    (selection: ReviewTextSelection) => {
      if (!openedFragmentId) return;
      setPhraseSelection((current) =>
        current &&
        current.fragmentId === openedFragmentId &&
        current.start === selection.start &&
        current.end === selection.end
          ? current
          : { fragmentId: openedFragmentId, start: selection.start, end: selection.end }
      );
    },
    [openedFragmentId]
  );
  const onOperationTriggerRef = useCallback(
    (kind: 'voice' | 'rewrite', node: HTMLButtonElement | null) => {
      const pending = returnPhraseOp.current;
      if (
        form ||
        !pending ||
        !node ||
        pending.kind !== kind ||
        openedFragmentId !== pending.fragmentId ||
        !node.isConnected ||
        node.disabled ||
        node.closest('[inert],[hidden],[aria-hidden="true"]')
      ) {
        return;
      }
      node.focus({ preventScroll: true });
      if (node.ownerDocument.activeElement === node) {
        returnPhraseOp.current = null;
        clearReturnKey();
      }
    },
    [clearReturnKey, form, openedFragmentId]
  );
  const restoreOperationFocus = useCallback(() => {
    const resolved = voiceMode.restoreFocus();
    if (resolved && returnPhraseOp.current) {
      const expected =
        returnPhraseOp.current.kind === 'voice'
          ? `fragment:${returnPhraseOp.current.fragmentId}`
          : `rewrite:${returnPhraseOp.current.fragmentId}`;
      if (resolved.dataset['textVoiceTrigger'] === expected) {
        returnPhraseOp.current = null;
      }
    }
    return resolved;
  }, [voiceMode]);
  const sourceFragmentIndex = voiceMode.sourceFragmentId
    ? fragments.findIndex((fragment) => fragment.id === voiceMode.sourceFragmentId)
    : -1;
  const operationParentTitle =
    sourceFragmentIndex >= 0
      ? `${translate('gallery.videoReview.textFragment')} ${formatNumber(sourceFragmentIndex + 1, {}, locale)}`
      : translate('gallery.videoReview.subtitlesTitle');

  const countLabel = translate('gallery.videoReview.textFragmentCount')
    .replace('{found}', String(query.found.length))
    .replace('{total}', String(fragments.length));
  const compactCount = filtered
    ? `${query.found.length.toLocaleString(locale)} / ${fragments.length.toLocaleString(locale)}`
    : fragments.length.toLocaleString(locale);

  const restoreDrawerFocus = () => {
    const container = voiceMode.root.current;
    if (!container) return null;
    const target = list.returnTarget.current;
    if (target?.kind === 'row') {
      const rowOpen = [...container.querySelectorAll<HTMLElement>('[data-text-open]')].find(
        (node) => node.dataset['textOpen'] === target.id
      );
      if (rowOpen) return rowOpen;
    }
    if (target?.kind === 'document-phrase') {
      const phraseNode = [...container.querySelectorAll<HTMLElement>('[data-text-phrase-id]')].find(
        (node) => node.dataset['textPhraseId'] === target.id
      );
      if (phraseNode) return phraseNode;
    }
    if (target?.kind === 'document-edit') {
      const editButton = container.querySelector<HTMLElement>('[data-text-document-edit]');
      if (editButton && !(editButton instanceof HTMLButtonElement && editButton.disabled)) {
        return editButton;
      }
      const phraseNode = [...container.querySelectorAll<HTMLElement>('[data-text-phrase-id]')].find(
        (node) => node.dataset['textPhraseId'] === target.id
      );
      if (phraseNode) return phraseNode;
    }
    if (target?.kind === 'add' && openedFragment) {
      const rowOpen = [...container.querySelectorAll<HTMLElement>('[data-text-open]')].find(
        (node) => node.dataset['textOpen'] === openedFragment.id
      );
      if (rowOpen) return rowOpen;
    }
    if (openedFragment) {
      if (view === 'document') {
        const phraseNode = [
          ...container.querySelectorAll<HTMLElement>('[data-text-phrase-id]'),
        ].find((node) => node.dataset['textPhraseId'] === openedFragment.id);
        if (phraseNode) return phraseNode;
      } else {
        const rowOpen = [...container.querySelectorAll<HTMLElement>('[data-text-open]')].find(
          (node) => node.dataset['textOpen'] === openedFragment.id
        );
        if (rowOpen) return rowOpen;
      }
    }
    return (
      container.querySelector<HTMLElement>('[data-text-add-trigger]:not(:disabled)') ??
      container.querySelector<HTMLElement>(
        'button:not(:disabled), input:not(:disabled):not([type="checkbox"])'
      )
    );
  };

  const handleAdd = () => {
    returnPhraseOp.current = null;
    list.returnTarget.current = { kind: 'add' };
    setFilters(emptyTextFilters);
    props.editor.add(false);
  };

  const bodyRef = useRef<HTMLDivElement>(null);
  const errorMessage = textDocumentErrorMessage(props.editor.error);
  const showDocumentBar = view === 'document' && (query.eligible.length > 0 || query.hidden > 0);
  const showListBatchBar = view === 'list' && batch && fragments.length > 0;
  const hasSelectionBar = showDocumentBar || showListBatchBar;
  const splitSelectionSummary = query.eligible.length >= 2 ? textSelectionSummary(query) : '';
  const prevShowDocumentBar = useRef(showDocumentBar);

  useLayoutEffect(() => {
    const appeared = !prevShowDocumentBar.current && showDocumentBar;
    prevShowDocumentBar.current = showDocumentBar;
    if (!appeared || view !== 'document' || !list.selected.length) return;
    const body = bodyRef.current;
    if (!body) return;
    const activeId = list.selected[list.selected.length - 1];
    if (!activeId) return;
    const target = [...body.querySelectorAll<HTMLElement>('[data-text-phrase-id]')].find(
      (node) => node.dataset['textPhraseId'] === activeId
    );
    if (!target) return;
    const bodyRect = body.getBoundingClientRect();
    const phraseRect = target.getBoundingClientRect();
    if (phraseRect.bottom > bodyRect.bottom) {
      const overflow = Math.ceil(phraseRect.bottom - bodyRect.bottom + 8);
      const maxShift = Math.max(0, Math.floor(phraseRect.top - bodyRect.top));
      const delta = Math.min(overflow, maxShift);
      if (delta > 0) body.scrollTop += delta;
    }
  }, [showDocumentBar, view, list.selected]);

  const nextFragment = fragments[openedIndex + 1];
  const fragmentEditorProps = openedFragment
    ? ({
        fragment: openedFragment,
        next:
          filtered && nextFragment && !query.found.includes(nextFragment)
            ? 'filtered'
            : nextFragment,
        editor: props.editor,
        busy: props.busy,
        voice: props.voice,
        voiceStatus: voiceStatusById.get(openedFragment.id) ?? 'none',
        errorMessage,
        focus: list.focusRequest?.id === openedFragment.id,
        focusRevision: list.focusRequest?.revision,
        textSelection: openedTextSelection,
        onTextSelectionChange: onOpenedTextSelectionChange,
        onOpenOperation: (kind: 'voice' | 'rewrite') => openFragmentOperation(openedFragment, kind),
        onOperationTriggerRef,
      } satisfies React.ComponentProps<typeof ReviewTextFragmentEditorContent>)
    : null;
  return (
    <section
      ref={voiceMode.root}
      data-ui="gallery.videoReview.textDocument"
      data-layout={wide ? 'split' : 'single'}
      className="review-text-panel isolate"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="review-text-master">
        {(fragments.length > 0 || filtered) && (
          <div className="review-text-chrome">
            <div className="review-text-search-row">
              <ReviewSearchField
                query={filters.query}
                label={translate('gallery.videoReview.textFragmentSearch')}
                onChange={(query) => {
                  setFilters((current) => ({ ...current, query }));
                  setLimit(50);
                }}
              />
              <ContentToolbarButton
                type="button"
                tone="utility"
                size="compact"
                active={showFilters}
                className="review-history-filter-toggle"
                aria-description={
                  filtered ? translate('gallery.videoReview.historyFiltersActive') : undefined
                }
                aria-expanded={showFilters}
                aria-label={translate('gallery.videoReview.textFragmentFilters')}
                title={translate('gallery.videoReview.textFragmentFilters')}
                onClick={() => {
                  if (!showFilters && bodyRef.current) bodyRef.current.scrollTop = 0;
                  setShowFilters(!showFilters);
                }}
              >
                <SlidersHorizontal size={16} aria-hidden="true" />
                {filtered ? (
                  <span className="review-history-filter-dot" aria-hidden="true" />
                ) : null}
              </ContentToolbarButton>
              <TextDocumentCommands
                props={props}
                mode={voiceMode}
                fragments={fragments}
                onAdd={handleAdd}
              />
            </div>
            <div data-ui="text-document.commands" className="review-text-view-strip">
              <SegmentedRow
                columns={2}
                ariaLabel={translate('gallery.videoReview.textView')}
                value={view}
                options={[
                  { value: 'document', label: translate('gallery.videoReview.textViewDocument') },
                  { value: 'list', label: translate('gallery.videoReview.textViewList') },
                ]}
                onChange={(value: 'document' | 'list') => {
                  props.editor.endTyping();
                  setListView(value === 'list');
                }}
              />
              <span
                className="review-text-count"
                aria-label={countLabel}
                title={countLabel}
                aria-live="polite"
              >
                {compactCount}
              </span>
              {view === 'list' && (
                <ContentToolbarButton
                  type="button"
                  tone="utility"
                  size="compact"
                  active={batch}
                  aria-pressed={batch}
                  aria-label={translate('gallery.videoReview.speechBatch')}
                  title={translate('gallery.videoReview.speechBatch')}
                  disabled={props.busy || !fragments.length}
                  onClick={() => setBatch((value) => !value)}
                >
                  <ListChecks size={16} aria-hidden="true" />
                </ContentToolbarButton>
              )}
            </div>
          </div>
        )}

        <div ref={bodyRef} className="review-text-body">
          {showFilters && (fragments.length > 0 || filtered) && (
            <TextDocumentFilters
              filters={filters}
              showReset={filtered && query.found.length > 0}
              onChange={setFilters}
              onReset={() => setFilters(emptyTextFilters)}
            />
          )}
          {errorMessage && !openedFragment && (
            <p role="alert" className="review-text-form-alert">
              {errorMessage}
            </p>
          )}
          {!query.found.length && (
            <div className="review-text-empty">
              <p>
                {translate(
                  fragments.length === 0
                    ? 'gallery.videoReview.textEmptyTrack'
                    : 'gallery.videoReview.textFragmentEmpty'
                )}
              </p>
              {filtered ? (
                <ReviewButton
                  label={translate('gallery.videoReview.textFragmentResetFilters')}
                  leadingIcon={RotateCcw}
                  className={buttonClass}
                  onClick={() => setFilters(emptyTextFilters)}
                >
                  {translate('gallery.videoReview.textFragmentResetFilters')}
                </ReviewButton>
              ) : (
                props.editor.projection.resultDuration > 0 && (
                  <ReviewAddButton
                    data-text-add-trigger=""
                    label={translate('gallery.videoReview.textFragmentAdd')}
                    disabled={props.busy}
                    onClick={handleAdd}
                  />
                )
              )}
            </div>
          )}
          {view === 'document' && query.found.length > 0 && (
            <div className="review-text-document-surface">
              <TextDocument
                appearance="track"
                keyboardMode="roving"
                label={translate('gallery.videoReview.textViewDocument')}
                phrases={query.found.map((fragment) => ({
                  id: fragment.id,
                  text: fragment.text || translate('gallery.videoReview.speechText'),
                }))}
                selectedIds={list.selected}
                onSelection={(ids) => {
                  setSelected(ids);
                  if (wide && ids.length === 1 && ids[0]) {
                    list.syncOpened(ids[0]);
                  }
                }}
                onActivate={(id) => {
                  const fragment = fragments.find((item) => item.id === id);
                  if (fragment) props.editor.jump(fragment);
                }}
                onEdit={(id) => {
                  returnPhraseOp.current = null;
                  list.open(id, { kind: 'document-phrase', id });
                }}
              />
            </div>
          )}
          {view === 'list' && query.found.length > 0 && (
            <div className="review-text-list" data-ui="gallery.videoReview.textList">
              {query.found.slice(0, limit).map((fragment) => {
                const index = fragments.findIndex((item) => item.id === fragment.id);
                const playhead = props.editor.playhead(fragment);
                return (
                  <ReviewTextListRow
                    key={fragment.id}
                    fragment={fragment}
                    index={index}
                    batch={batch}
                    selected={list.selected.includes(fragment.id)}
                    active={list.opened === fragment.id}
                    playing={playhead >= fragment.start && playhead < fragment.end}
                    voiceStatus={voiceStatusById.get(fragment.id) ?? 'none'}
                    busy={props.busy}
                    onOpen={() => {
                      returnPhraseOp.current = null;
                      list.open(fragment.id, { kind: 'row', id: fragment.id });
                    }}
                    onSelect={() => list.toggleSelected(fragment.id)}
                    onJump={() => props.editor.jump(fragment)}
                  />
                );
              })}
            </div>
          )}
          {view === 'list' && query.found.length > limit && (
            <ReviewButton
              label={translate('gallery.videoReview.textFragmentMore')}
              leadingIcon={ChevronDown}
              className={buttonClass}
              onClick={() => setLimit((current) => current + 50)}
            >
              {translate('gallery.videoReview.textFragmentMore')}
            </ReviewButton>
          )}
        </div>

        {(showDocumentBar || showListBatchBar) && (
          <footer className="review-text-selection-bar">
            {showDocumentBar ? (
              <TextDocumentContext props={props} list={list} mode={voiceMode} wide={wide} />
            ) : (
              <TextDocumentBatchActions
                setSelected={setSelected}
                query={query}
                busy={props.busy}
                remove={props.editor.remove}
                onVoice={props.voice ? (ids) => voiceMode.open(ids, 'batch') : undefined}
                onRewrite={
                  props.voice ? (ids) => voiceMode.open(ids, 'rewrite:batch', 'rewrite') : undefined
                }
                onSubtitles={(ids) => voiceMode.open(ids, 'subtitles:batch', 'subtitles')}
              />
            )}
          </footer>
        )}
      </div>

      {wide && (
        <aside className="review-text-detail-pane" data-ui="gallery.videoReview.textSplitDetail">
          {openedFragment ? (
            <>
              <header className="review-text-detail-header">
                <h3 className="review-text-detail-title">
                  {translate('gallery.videoReview.textFragment')}{' '}
                  {formatNumber(openedIndex + 1, {}, locale)}
                </h3>
                <div
                  className="review-detail-nav"
                  role="group"
                  aria-label={translate('gallery.videoReview.textTrack')}
                >
                  <ContentToolbarButton
                    type="button"
                    tone="utility"
                    size="compact"
                    className="review-detail-nav-button"
                    aria-label={translate('gallery.videoReview.textFragmentPrevious')}
                    title={translate('gallery.videoReview.textFragmentPrevious')}
                    disabled={!onPrevious}
                    onClick={onPrevious}
                  >
                    <ChevronLeft size={18} aria-hidden="true" />
                  </ContentToolbarButton>
                  <ContentToolbarButton
                    type="button"
                    tone="utility"
                    size="compact"
                    className="review-detail-nav-button"
                    aria-label={translate('gallery.videoReview.textFragmentNext')}
                    title={translate('gallery.videoReview.textFragmentNext')}
                    disabled={!onNext}
                    onClick={onNext}
                  >
                    <ChevronRight size={18} aria-hidden="true" />
                  </ContentToolbarButton>
                  <ContentToolbarButton
                    type="button"
                    tone="utility"
                    size="compact"
                    aria-label={translate('gallery.videoReview.textPhraseBack')}
                    title={translate('gallery.videoReview.textPhraseBack')}
                    onClick={() => {
                      props.editor.endTyping();
                      returnPhraseOp.current = null;
                      const target = restoreDrawerFocus();
                      list.close();
                      target?.focus({ preventScroll: true });
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </ContentToolbarButton>
                </div>
              </header>
              <div className="review-text-detail-scroll">
                {fragmentEditorProps && (
                  <ReviewTextFragmentEditorContent {...fragmentEditorProps} />
                )}
              </div>
            </>
          ) : query.eligible.length >= 2 ? (
            <div className="review-text-detail-empty">
              {!hasSelectionBar && (
                <p className="review-text-detail-count" role="status">
                  {splitSelectionSummary}
                </p>
              )}
              <div
                className="review-text-detail-empty-actions"
                role="group"
                aria-label={splitSelectionSummary}
              >
                {props.voice && (
                  <ReviewButton
                    data-text-voice-trigger="split:voice"
                    label={translate('gallery.videoReview.speechGenerateSelected')}
                    className={buttonClass}
                    disabled={props.busy}
                    onClick={() => voiceMode.open(query.eligible, 'split:voice')}
                  >
                    <Volume2 size={14} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.speechGenerateSelected')}</span>
                  </ReviewButton>
                )}
                {props.voice && (
                  <ReviewButton
                    data-text-voice-trigger="split:rewrite"
                    label={translate('gallery.videoReview.textRewriteSelected')}
                    className={buttonClass}
                    disabled={props.busy}
                    onClick={() => voiceMode.open(query.eligible, 'split:rewrite', 'rewrite')}
                  >
                    <WandSparkles size={14} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.textRewriteSelected')}</span>
                  </ReviewButton>
                )}
                <ReviewButton
                  data-text-voice-trigger="split:subtitles"
                  label={translate('gallery.videoReview.subtitlesSelected')}
                  className={buttonClass}
                  disabled={props.busy}
                  onClick={() => voiceMode.open(query.eligible, 'split:subtitles', 'subtitles')}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>{translate('gallery.videoReview.subtitlesSelected')}</span>
                </ReviewButton>
                <ReviewButton
                  label={translate('gallery.videoReview.textFragmentDelete')}
                  className={reviewDeleteButtonClassName}
                  disabled={props.busy}
                  onClick={() => props.editor.remove(query.eligible)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>{translate('gallery.videoReview.textFragmentDelete')}</span>
                </ReviewButton>
              </div>
            </div>
          ) : null}
        </aside>
      )}

      {listVisible && form ? (
        <ReviewInspectorDetailDrawer
          dataUi="gallery.videoReview.textOperationDrawer"
          parentTitle={operationParentTitle}
          backLabel={translate('gallery.videoReview.textVoiceBack')}
          title={translate(
            voiceMode.kind === 'voice'
              ? 'gallery.videoReview.speechSynthesis'
              : voiceMode.kind === 'rewrite'
                ? 'gallery.videoReview.textRewriteTitle'
                : 'gallery.videoReview.subtitlesFileTitle'
          )}
          onBack={() => {
            if (voiceMode.kind === 'voice' && props.voice?.context) {
              props.voice.context.beforeAction(voiceMode.close);
            } else {
              voiceMode.close();
            }
          }}
          onRelease={voiceMode.close}
          restoreFocus={restoreOperationFocus}
          restoreOnRemoval
        >
          {form}
        </ReviewInspectorDetailDrawer>
      ) : listVisible && !wide && fragmentEditorProps ? (
        <ReviewTextFragmentDrawer
          {...fragmentEditorProps}
          index={openedIndex}
          onPrevious={onPrevious}
          onNext={onNext}
          onClose={() => {
            returnPhraseOp.current = null;
            list.close();
          }}
          restoreFocus={restoreDrawerFocus}
        />
      ) : null}
    </section>
  );
}

/** Compact two-line list row with full-width title, trailing chevron, and separate seek/time. */
function ReviewTextListRow({
  fragment,
  index,
  batch,
  selected,
  active,
  playing,
  voiceStatus,
  busy,
  onOpen,
  onSelect,
  onJump,
}: {
  fragment: ReviewTextFragment;
  index: number;
  batch: boolean;
  selected: boolean;
  active: boolean;
  playing: boolean;
  voiceStatus: FragmentVoiceStatus;
  busy: boolean;
  onOpen(): void;
  onSelect(): void;
  onJump(): void;
}) {
  const descriptionId = useId();
  const editDescriptionId = `${descriptionId}-edit`;
  const jumpDescriptionId = `${descriptionId}-jump`;
  const { interval, available } = reviewTextJumpInterval(fragment);
  const jumpDescription = `${index + 1} · ${interval}`;
  const exactText = fragment.text || translate('gallery.videoReview.speechText');
  const badges: string[] = [];
  if (!fragment.showInVideo) badges.push(translate('gallery.videoReview.textFragmentHidden'));
  if (voiceStatus !== 'none') {
    badges.push(
      translate(
        voiceStatus === 'changed'
          ? 'gallery.videoReview.textFragmentVoiceChanged'
          : 'gallery.videoReview.textFragmentVoiceCurrent'
      )
    );
  }
  const displayTitle =
    fragment.text.replace(/\s+/gu, ' ').trim() || translate('gallery.videoReview.speechText');
  return (
    <article
      className="review-text-row"
      data-ui="gallery.videoReview.textPhrase"
      data-text-id={fragment.id}
      data-selected={selected ? 'true' : undefined}
      data-active={active ? 'true' : undefined}
    >
      {batch && (
        <HistoryCheckbox
          label={`${translate('gallery.videoReview.speechSelectPhrase')} ${index + 1}`}
          checked={selected}
          onChange={onSelect}
          className="review-text-row-check"
        />
      )}
      <div className="review-text-row-body">
        <button
          type="button"
          data-text-open={fragment.id}
          className="review-text-row-open"
          disabled={busy}
          title={[exactText, ...badges].join('\n')}
          aria-current={active || undefined}
          aria-describedby={editDescriptionId}
          onClick={onOpen}
        >
          <span className="review-text-row-title-line">
            {playing && (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sniptale-color-accent)]"
              />
            )}
            <span className="review-text-row-title">{displayTitle}</span>
            {!fragment.showInVideo && (
              <EyeOff size={12} aria-hidden="true" className="review-text-row-badge" />
            )}
            {voiceStatus !== 'none' && (
              <Volume2
                size={12}
                aria-hidden="true"
                className="review-text-row-badge"
                data-voice-status={voiceStatus}
              />
            )}
          </span>
          <ChevronRight size={16} aria-hidden="true" className="review-text-row-chevron" />
        </button>
        <span id={editDescriptionId} className="sr-only">
          {[translate('gallery.videoReview.textPhraseEdit'), ...badges].join(' · ')}
        </span>
        <div className="review-text-row-meta">
          <button
            type="button"
            className="review-text-row-jump"
            aria-label={translate('gallery.videoReview.speechJump')}
            aria-describedby={jumpDescriptionId}
            title={`${translate('gallery.videoReview.speechJump')} · ${jumpDescription}`}
            onClick={onJump}
            disabled={!available}
          >
            <span className="tabular-nums">{index + 1}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate tabular-nums">{interval}</span>
            <LocateFixed size={12} aria-hidden="true" />
          </button>
          <span id={jumpDescriptionId} className="sr-only">
            {jumpDescription}
          </span>
        </div>
      </div>
    </article>
  );
}

/** One track-wide operation is rendered inside the inspector drawer. */
function reviewTextDocumentForm(
  props: TextDocumentPanelProps,
  mode: ReturnType<typeof useReviewTextFormMode>
) {
  if (!mode.ids) return null;
  if (mode.kind === 'subtitles')
    return (
      <ReviewTextSubtitlesForm
        embeddedHeader
        document={props.editor.document}
        ids={mode.ids}
        wholeDocument={mode.wholeDocument}
        mainOffset={props.subtitleMainOffset ?? null}
        disabled={props.busy}
        onClose={mode.close}
      />
    );
  if (!props.voice) return null;
  return mode.kind === 'rewrite' ? (
    <ReviewTextRewriteForm
      embeddedHeader
      access={props.voice}
      ids={mode.ids}
      wholeDocument={mode.wholeDocument}
      disabled={props.busy}
      onClose={mode.close}
    />
  ) : (
    <ReviewTextVoiceForm
      embeddedHeader
      access={props.voice}
      ids={mode.ids}
      recordingMaximum={reviewTextRecordingMaximum(props.editor, mode.ids[0])}
      disabled={props.busy}
      onClose={mode.close}
    />
  );
}

/** Validation failure copy does not own list navigation or voice admission. */
function textDocumentErrorMessage(error: ReturnType<typeof useReviewText>['error']) {
  if (!error) return null;
  return translate(
    error === 'gap'
      ? 'gallery.videoReview.textFragmentGap'
      : error === 'alignment'
        ? 'gallery.videoReview.textFragmentSplitHint'
        : 'gallery.videoReview.textFragmentInvalid'
  );
}

/** Filter controls have no selection or audio-job authority. */
function TextDocumentFilters(props: {
  filters: ReviewTextFilters;
  showReset: boolean;
  onChange: React.Dispatch<React.SetStateAction<ReviewTextFilters>>;
  onReset(): void;
}) {
  return (
    <div className="review-text-filters sniptale-parameter-stack">
      {props.showReset && (
        <div className="review-text-filters-header">
          <ReviewButton
            label={translate('gallery.videoReview.textFragmentResetFilters')}
            leadingIcon={RotateCcw}
            className="review-text-filters-reset"
            onClick={props.onReset}
          />
        </div>
      )}
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.textFragmentOrigin')}
        value={props.filters.origin}
        options={textOrigins.map((item) => ({
          ...item,
          label: translate(item.messageKey),
        }))}
        onChange={(value) => {
          const option = textOrigins.find((item) => item.value === value);
          if (option) props.onChange((current) => ({ ...current, origin: option.value }));
        }}
      />
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.speechSynthesis')}
        value={props.filters.voice}
        options={textVoices.map((item) => ({
          ...item,
          label: translate(item.messageKey),
        }))}
        onChange={(value) => {
          const option = textVoices.find((item) => item.value === value);
          if (option) props.onChange((current) => ({ ...current, voice: option.value }));
        }}
      />
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.textFragmentVisibility')}
        value={props.filters.visibility}
        options={textVisibility.map((item) => ({
          ...item,
          label: translate(item.messageKey),
        }))}
        onChange={(value) => {
          const option = textVisibility.find((item) => item.value === value);
          if (option) props.onChange((current) => ({ ...current, visibility: option.value }));
        }}
      />
    </div>
  );
}

/** The document alone owns filtering, batch scope, the single open detail editor and paging. */
function useReviewTextDocumentList(props: TextDocumentPanelProps, view: 'document' | 'list') {
  const [filters, setFilters] = useState<ReviewTextFilters>(emptyTextFilters);
  const [showFilters, setShowFilters] = useInspectorDisclosure('track:text:filters', false);
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: string; revision: number } | null>(null);
  const [limit, setLimit] = useState(50);
  const returnTarget = useRef<DrawerReturnTarget | null>(null);
  const consumedCreation = useRef(props.editor.createdId);
  const fragments = props.editor.document.fragments;
  const query = queryReviewText(fragments, props.snapshots, filters, selected);
  const filtered =
    filters.query !== '' ||
    filters.origin !== 'all' ||
    filters.voice !== 'all' ||
    filters.visibility !== 'all';
  useEffect(() => {
    const id = props.editor.createdId;
    if (!id || id === consumedCreation.current) return;
    const index = fragments.findIndex((fragment) => fragment.id === id);
    if (index < 0) return;
    consumedCreation.current = id;
    if (props.editor.selectedId === id) return;
    setOpened(id);
    setFocusRequest((current) => ({ id, revision: (current?.revision ?? 0) + 1 }));
    if (view === 'document') setSelected([id]);
  }, [props.editor.createdId, props.editor.selectedId, fragments, view]);
  useEffect(() => {
    const ids = new Set(fragments.map((fragment) => fragment.id));
    setSelected((current) => {
      const kept = current.filter((id) => ids.has(id));
      return kept.length === current.length ? current : kept;
    });
    setOpened((current) => (current && !ids.has(current) ? null : current));
  }, [fragments]);
  return {
    filters,
    setFilters,
    showFilters,
    setShowFilters,
    selected,
    setSelected,
    batch,
    setBatch,
    opened,
    focusRequest,
    returnTarget,
    open: (id: string, target?: DrawerReturnTarget) => {
      if (target) returnTarget.current = target;
      setOpened(id);
      setFocusRequest((current) => ({ id, revision: (current?.revision ?? 0) + 1 }));
    },
    syncOpened: (id: string) => {
      returnTarget.current = { kind: 'document-phrase', id };
      setOpened(id);
      setFocusRequest(null);
    },
    clearFocus: () => setFocusRequest(null),
    step: (id: string) => {
      setOpened(id);
      setFocusRequest(null);
      if (!batch) setSelected([id]);
      if (returnTarget.current?.kind === 'row') {
        returnTarget.current = { kind: 'row', id };
      } else if (returnTarget.current?.kind === 'document-edit') {
        returnTarget.current = { kind: 'document-edit', id };
      } else if (returnTarget.current?.kind === 'document-phrase') {
        returnTarget.current = { kind: 'document-phrase', id };
      }
    },
    close: () => {
      setOpened(null);
      setFocusRequest(null);
    },
    toggleSelected: (id: string) =>
      setSelected((current) =>
        current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
      ),
    limit,
    setLimit,
    fragments,
    query,
    filtered,
  };
}

function textSelectionSummary(
  query: ReturnType<typeof queryReviewText>,
  label = translate('gallery.videoReview.speechBatchSelected').replace(
    '{count}',
    String(query.eligible.length)
  )
) {
  if (!query.hidden) return label;
  const hidden = translate('gallery.videoReview.textSelectionHiddenCount').replace(
    '{count}',
    String(query.hidden)
  );
  return `${label} · ${hidden}`;
}

/** Bulk actions live in the bottom contextual bar so the list above never shifts. */
function TextDocumentBatchActions(props: {
  setSelected: React.Dispatch<React.SetStateAction<string[]>>;
  query: ReturnType<typeof queryReviewText>;
  busy: boolean;
  remove(ids: readonly string[]): void;
  onVoice?: ((ids: readonly string[]) => void) | undefined;
  onRewrite?: ((ids: readonly string[]) => void) | undefined;
  onSubtitles(ids: readonly string[]): void;
}) {
  const { query } = props;
  const summary = textSelectionSummary(query);
  return (
    <div className="review-text-bar-stack" data-ui="text-document.batch">
      <div className="review-text-bar-meta">
        <span className="review-text-bar-count" role="status" title={summary}>
          {summary}
        </span>
        <div className="review-text-bar-meta-actions">
          <ReviewButton
            label={translate('gallery.videoReview.textFragmentSelectFound')}
            className="review-text-bar-link"
            disabled={!query.found.length}
            onClick={() =>
              props.setSelected((current) => [
                ...new Set([...current, ...query.found.map((fragment) => fragment.id)]),
              ])
            }
          >
            {translate('gallery.videoReview.textFragmentSelectFound')}
          </ReviewButton>
          <ReviewButton
            label={translate('gallery.videoReview.speechDeselectAll')}
            className={`${reviewTextButtonClassName} !w-7 !h-7 !min-h-7 !px-0`}
            disabled={!query.eligible.length && query.hidden === 0}
            onClick={() => props.setSelected([])}
          >
            <X size={14} aria-hidden="true" />
          </ReviewButton>
        </div>
      </div>
      <div className="review-text-bar-actions">
        {props.onVoice && (
          <ReviewButton
            data-text-voice-trigger="batch"
            label={translate('gallery.videoReview.speechGenerateSelected')}
            className={`${reviewTextButtonClassName} !w-8 !px-0`}
            disabled={props.busy || !query.eligible.length}
            onClick={() => props.onVoice?.(query.eligible)}
          >
            <Volume2 size={14} aria-hidden="true" />
          </ReviewButton>
        )}
        {props.onRewrite && (
          <ReviewButton
            data-text-voice-trigger="rewrite:batch"
            label={translate('gallery.videoReview.textRewriteSelected')}
            className={`${reviewTextButtonClassName} !w-8 !px-0`}
            disabled={props.busy || !query.eligible.length}
            onClick={() => props.onRewrite?.(query.eligible)}
          >
            <WandSparkles size={14} aria-hidden="true" />
          </ReviewButton>
        )}
        <ReviewButton
          data-text-voice-trigger="subtitles:batch"
          label={translate('gallery.videoReview.subtitlesSelected')}
          className={`${reviewTextButtonClassName} !w-8 !px-0`}
          disabled={props.busy || !query.eligible.length}
          onClick={() => props.onSubtitles(query.eligible)}
        >
          <Download size={14} aria-hidden="true" />
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.textFragmentDelete')}
          className={`${reviewDeleteButtonClassName} ml-auto !w-8 !px-0`}
          disabled={props.busy || !query.eligible.length}
          onClick={() => props.remove(query.eligible)}
        >
          <Trash2 size={14} aria-hidden="true" />
        </ReviewButton>
      </div>
    </div>
  );
}

function TextDocumentCommands({
  props,
  mode,
  fragments,
  onAdd,
}: {
  props: TextDocumentPanelProps;
  mode: ReturnType<typeof useReviewTextFormMode>;
  fragments: ReviewTextFragment[];
  onAdd(): void;
}) {
  return (
    <div className="review-text-document-commands flex shrink-0 items-center gap-1">
      <ReviewButton
        data-text-voice-trigger="subtitles:all"
        label={translate('gallery.videoReview.subtitlesDownload')}
        className={`${reviewTextButtonClassName} !w-8 !px-0`}
        disabled={props.busy || !fragments.length}
        onClick={() =>
          mode.open(
            fragments.map((fragment) => fragment.id),
            'subtitles:all',
            'subtitles',
            true
          )
        }
      >
        <Download size={14} />
      </ReviewButton>
      {props.voice && (
        <ReviewButton
          data-text-voice-trigger="rewrite:all"
          label={translate('gallery.videoReview.textRewriteAll')}
          className={`${reviewTextButtonClassName} !w-8 !px-0`}
          disabled={props.busy || !fragments.length}
          onClick={() =>
            mode.open(
              fragments.map((entry) => entry.id),
              'rewrite:all',
              'rewrite',
              true
            )
          }
        >
          <WandSparkles size={14} />
        </ReviewButton>
      )}
      <ReviewButton
        data-text-add-trigger=""
        label={translate('gallery.videoReview.textFragmentAdd')}
        className={`${reviewTextButtonClassName} !w-8 !px-0`}
        disabled={props.busy || props.editor.projection.resultDuration <= 0}
        onClick={onAdd}
      >
        <InspectorAddIcon />
      </ReviewButton>
    </div>
  );
}

/** One contextual bottom bar keeps prose free of repeated controls and top jumps. */
function TextDocumentContext({
  props,
  list,
  mode,
  wide,
}: {
  props: TextDocumentPanelProps;
  list: ReturnType<typeof useReviewTextDocumentList>;
  mode: ReturnType<typeof useReviewTextFormMode>;
  wide: boolean;
}) {
  const ids = list.query.eligible;
  const active = list.query.found.find((fragment) => fragment.id === ids[0]);
  const activeIndex = active
    ? list.fragments.findIndex((fragment) => fragment.id === active.id)
    : -1;
  const open = (kind: 'voice' | 'rewrite' | 'subtitles') => {
    props.editor.endTyping();
    mode.open(ids, `document:${kind}`, kind);
  };
  const summary = textSelectionSummary(
    list.query,
    ids.length === 1 && active && activeIndex >= 0
      ? `#${activeIndex + 1} · ${reviewTextJumpInterval(active).interval}`
      : undefined
  );
  const selection = (
    <div className="review-text-bar-meta">
      <span className="review-text-bar-count" role="status" title={summary}>
        {summary}
      </span>
      <ReviewButton
        label={translate('gallery.videoReview.speechDeselectAll')}
        className={`${reviewTextButtonClassName} !w-7 !h-7 !min-h-7 !px-0`}
        onClick={() => list.setSelected([])}
      >
        <X size={14} aria-hidden="true" />
      </ReviewButton>
    </div>
  );
  if (!ids.length) return selection;
  return (
    <div
      data-ui="text-document.actions"
      data-selected-count={ids.length}
      className="review-text-bar-stack"
    >
      {selection}
      <div className="review-text-bar-actions">
        {ids.length === 1 && !wide && (
          <ReviewButton
            data-text-document-edit=""
            label={translate('gallery.videoReview.textPhraseEdit')}
            className="review-text-bar-edit"
            disabled={props.busy || !active}
            onClick={() => {
              if (active) list.open(active.id, { kind: 'document-edit', id: active.id });
            }}
          >
            <Pencil size={14} aria-hidden="true" />
            <span>{translate('gallery.videoReview.textPhraseEditShort')}</span>
          </ReviewButton>
        )}
        {props.onPlay && (
          <ReviewButton
            label={translate('gallery.videoReview.textPlayFromHere')}
            className={`${reviewTextButtonClassName} !w-8 !px-0`}
            disabled={props.busy || !active}
            onClick={() => {
              if (active) props.onPlay?.(active);
            }}
          >
            <Play size={14} aria-hidden="true" />
          </ReviewButton>
        )}
        {props.onCut && (
          <ReviewButton
            label={translate('gallery.videoReview.textCut')}
            className={`${reviewTextButtonClassName} !w-8 !px-0`}
            disabled={props.busy || !props.canCut?.(ids)}
            onClick={() => props.onCut?.(ids)}
          >
            <Scissors size={14} aria-hidden="true" />
          </ReviewButton>
        )}
        {props.voice && (
          <>
            <ReviewButton
              data-text-voice-trigger="document:voice"
              label={translate('gallery.videoReview.speechGenerateSelected')}
              className={`${reviewTextButtonClassName} !w-8 !px-0`}
              disabled={props.busy || !active || (ids.length === 1 && !active.text.trim())}
              onClick={() => open('voice')}
            >
              <Volume2 size={14} aria-hidden="true" />
            </ReviewButton>
            <ReviewButton
              data-text-voice-trigger="document:rewrite"
              label={translate('gallery.videoReview.textRewriteSelected')}
              className={`${reviewTextButtonClassName} !w-8 !px-0`}
              disabled={props.busy || !active}
              onClick={() => open('rewrite')}
            >
              <WandSparkles size={14} aria-hidden="true" />
            </ReviewButton>
          </>
        )}
        <ReviewButton
          data-text-voice-trigger="document:subtitles"
          label={translate('gallery.videoReview.subtitlesSelected')}
          className={`${reviewTextButtonClassName} !w-8 !px-0`}
          disabled={props.busy || !active}
          onClick={() => open('subtitles')}
        >
          <Download size={14} aria-hidden="true" />
        </ReviewButton>
        {ids.length >= 2 && (
          <ReviewButton
            label={translate('gallery.videoReview.textFragmentDelete')}
            className={`${reviewDeleteButtonClassName} ml-auto !w-8 !px-0`}
            disabled={props.busy}
            onClick={() => props.editor.remove(ids)}
          >
            <Trash2 size={14} aria-hidden="true" />
          </ReviewButton>
        )}
      </div>
    </div>
  );
}
