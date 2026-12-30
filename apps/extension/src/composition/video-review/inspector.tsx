import {
  InspectorDisclosurePreferences,
  useInspectorDisclosure,
} from '../inspector-disclosures/state';
import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { WorkspaceInspectorPresentationButton } from '../../ui/workspace-panel-header';
import { StructurePanel, ExportChapters } from './structure-panel';
import { StructureOpen } from './project-structure';
import { Activity, useContext } from 'react';
import { InboxMenu, InboxName, ReviewInbox, useReviewInbox, useInboxEntry } from './review-inbox';
import { ReviewTrackHeaderSectionSlotContext } from './track-workspace';
import { ReviewPresetDrawerHost } from './preset-drawer';
import { ReviewInspectorActionMenu } from './inspector-action-menu';
import {
  ReviewInspectorSectionNavigationVariantContext,
  ReviewTrackWorkspaceVisibleContext,
} from './inspector-section-navigation';
import { ReviewIntervalHintContext, type ReviewIntervalHintOwner } from './interval-timing';
import type { ReviewInspectorNavigation } from './inspector-navigation';
import { InspectorAside } from '../../ui/compact-inspector-controls/layout';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import {
  OverflowHintScope,
  TextWithOverflowHint,
} from '../../ui/compact-inspector-controls/overflow-hint';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../frame-annotation-controls/popover/hooks';
import type { ReviewBeforeAction } from './note-transitions';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  ReviewInspectorPresentation,
  ReviewInspectorActionTrayContext,
  ReviewInspectorActionTray,
} from './inspector-sections';
import '../../ui/compact-inspector-controls/inspector-surface.css';
import './inspector.css';
import './field-surfaces.css';
import {
  Settings,
  List,
  type LucideIcon,
  ChevronsDownUp,
  ChevronsUpDown,
  Pencil,
  Trash2,
  Copy,
  Share,
  FileText,
  Rows3,
  CircleCheck,
  History,
  Info,
  Mic,
  AudioLines,
  MousePointer2,
  FileDown,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useId,
  type AnimationEvent as ReactAnimationEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { translate } from '../../platform/i18n';
import type { ReviewAnnotation } from '../../features/video/review/types';
import {
  ReviewButton,
  ReviewHeadingIcon,
  ReviewAddButton,
  reviewTimeLabel,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
} from './controls';

type InspectorSection =
  | 'project'
  | 'track'
  | 'scene'
  | 'selected'
  | 'comments'
  | 'export'
  | 'history'
  | 'editHistory'
  | 'preview'
  | 'speech'
  | 'text'
  | 'recording';

/** Fixed-open action inspector, with navigation separate from editing the current field. */
export function ReviewInspector(props: Parameters<typeof ReviewInspectorBody>[0]) {
  return (
    <InspectorDisclosurePreferences scope="gallery:inspector">
      <ReviewInspectorBody {...props} />
    </InspectorDisclosurePreferences>
  );
}

function ReviewInspectorBody(props: {
  recording?: ReactNode;
  recordingTitle?: string | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  filename: string;
  project?: ReactNode;
  trackItems?: ReactNode;
  trackWorkspace?: ReactNode;
  trackHeader?: ReactNode;
  trackReveal?: ReactNode;
  templates?: ReactNode;
  trackTitle?: string;
  historyTitle?: string | undefined;
  onProject?: (() => void) | undefined;
  backLabel?: string | undefined;
  onRenameProject?: ((name: string) => Promise<void>) | undefined;
  annotations: readonly ReviewAnnotation[];
  selectedId: string | null;
  busy: boolean;
  fullHeight?: boolean;
  resizeHandle?: ReactNode;
  onToggleHeight?(): void;
  recovery?: ReactNode;
  scene?: ReactNode;
  preview?: ReactNode;
  hasProjectSections?: boolean;
  speech?: ReactNode;
  textDocument?: ReactNode;
  actionHistory?: ReactNode;
  editHistory?: ReactNode;
  selectionLabel?: string | undefined;
  selectionIcon?: LucideIcon | undefined;
  selectionPreferenceScope?: string;
  listScope?: string | undefined;
  selectionScopeKey?: string | undefined;
  presetDrawerScope?: string;
  onBack(): void;
  onClose?(): void;
  rangeSelected?: boolean;
  onAdd(): void;
  onSelect(value: ReviewAnnotation): void;
  onPickNote?: (value: ReviewAnnotation) => void;
  onSeek?: ((value: ReviewAnnotation) => void) | undefined;
  onHover(value: ReviewAnnotation | null): void;
  onEdit(value: ReviewAnnotation): void;
  onDelete(value: ReviewAnnotation): void;
  onReport(action: 'copy' | 'download'): void;
  children: ReactNode;
  actions?: ReactNode;
  composer?: ReactNode;
  editingId?: string | undefined;
  navigation: ReviewInspectorNavigation;
  settingsAvailable?: boolean;
}) {
  const structureRequested = useContext(StructureOpen);
  const { shown, scroll } = props.navigation;
  const inbox = useReviewInbox();
  const [history, setHistory] = useState(false);
  const restoreReportFocus = useRef(false);
  const exitHistory = () => {
    restoreReportFocus.current = true;
    setHistory(false);
  };
  const connected = useInboxEntry(inbox, structureRequested);
  const enhanced = !!inbox && (connected || history);
  useEffect(() => {
    if (inbox?.connection || shown !== 'comments') setHistory(false);
  }, [inbox?.connection, shown]);
  const focusOwner = useFloatingFocusOwner();
  const [showAll, setShowAll] = useInspectorDisclosure('show-all', false);
  const presentation = showAll ? 'all' : 'sections';
  const togglePresentation = () => setShowAll(!showAll);
  const [trackSectionCount, setTrackSectionCount] = useState(0);
  const [historySectionCount, setHistorySectionCount] = useState(0);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [presentation, scroll]);
  const previewHost = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const [actionTrayHost, setActionTrayHost] = useState<HTMLDivElement | null>(null);
  const [headerSectionHost, setHeaderSectionHost] = useState<HTMLSpanElement | null>(null);
  const selectionScope = props.selectionPreferenceScope ?? props.selectionLabel ?? '';
  const effectiveSelectionScopeKey =
    props.selectionScopeKey ?? props.presetDrawerScope ?? selectionScope;
  const [navTransition, setNavTransition] = useState<'forward' | 'back' | null>(null);
  const activeListOrigin = useRef<{
    trigger: HTMLElement;
    scrollContainer: HTMLElement | null;
    scrollTop: number;
    listScope: string | undefined;
    selectionScopeKey: string;
  } | null>(null);
  const [sectionCount, setSectionCount] = useState({ scope: selectionScope, count: 0 });
  const onSectionCountChange = useCallback(
    (count: number) => {
      setSectionCount((current) =>
        current.scope === selectionScope && current.count === count
          ? current
          : { scope: selectionScope, count }
      );
    },
    [selectionScope]
  );
  const hintOwner = useRef<ReviewIntervalHintOwner>({
    title: { current: null },
    active: null,
  }).current;
  const recordingShown = !!props.recording && props.navigation.recordingShown;
  const structureId = useId();
  const taskLabel = translate(
    props.rangeSelected ? 'gallery.videoReview.commentRange' : 'gallery.videoReview.addComment'
  );
  const taskTab = structureRequested === null && !recordingShown && shown === 'comments';
  const inlineTasks = showAll && !enhanced && !props.recording && (!!structureRequested || taskTab);
  const structureOpen = (!!structureRequested && !recordingShown) || inlineTasks;
  const addTask = (
    <ReviewAddButton
      label={taskLabel}
      disabled={props.busy || !!props.recording}
      data-ui="gallery.videoReview.feedAddComment"
      onPointerDown={(event) => {
        if (event.button === 0) event.preventDefault();
      }}
      onClick={() => props.onAdd()}
    />
  );
  const actionMenu = (
    <ReviewInspectorActionMenu
      onHost={setActionTrayHost}
      disabled={props.busy || !!props.recording}
      scope={`${shown}:${props.selectionLabel ?? ''}`}
    />
  );
  const hasTrackWorkspace = !!props.trackWorkspace;
  const trackWorkspaceVisible =
    !recordingShown && ['track', 'history', 'speech', 'text', 'project'].includes(shown);
  const selectedVisible = !recordingShown && shown === 'selected';
  const pendingPointerBackFocus = useRef<Pick<
    ActiveListOrigin,
    'trigger' | 'listScope' | 'selectionScopeKey'
  > | null>(null);
  const previousNav = useRef({
    shown,
    recordingShown,
    listScope: props.listScope,
    selectionScopeKey: effectiveSelectionScopeKey,
  });
  useLayoutEffect(() => {
    const prev = previousNav.current;
    previousNav.current = {
      shown,
      recordingShown,
      listScope: props.listScope,
      selectionScopeKey: effectiveSelectionScopeKey,
    };
    const listOpen = props.navigation.consumeListOpen?.() ?? null;
    pendingPointerBackFocus.current = null;
    if (recordingShown || prev.recordingShown) {
      if (recordingShown) setNavTransition(null);
      if (shown === 'preview' || prev.shown === 'preview') activeListOrigin.current = null;
      return;
    }
    const sameListScope = prev.listScope === props.listScope;
    if (
      shown === 'selected' &&
      isListSection(prev.shown, hasTrackWorkspace) &&
      listOpen &&
      sameListScope
    ) {
      activeListOrigin.current = {
        trigger: listOpen.trigger,
        scrollContainer: listOpen.scrollContainer,
        scrollTop: listOpen.scrollTop,
        listScope: props.listScope,
        selectionScopeKey: effectiveSelectionScopeKey,
      };
      setNavTransition(prefersReducedMotion() ? null : 'forward');
      if (listOpen.keyboard) {
        if (
          !isFocusOutsideInspector(inspectorRef.current) &&
          isControlFocusable(backButtonRef.current)
        ) {
          restoreFloatingFocus(backButtonRef.current, focusOwner, { mode: 'keyboard' });
        }
      } else {
        pendingPointerBackFocus.current = {
          trigger: listOpen.trigger,
          listScope: props.listScope,
          selectionScopeKey: effectiveSelectionScopeKey,
        };
      }
      return;
    }
    if (shown === 'preview') {
      const keepOrigin =
        (prev.shown === 'selected' || prev.shown === 'preview') &&
        sameListScope &&
        hasValidListOrigin(activeListOrigin.current, props.listScope, effectiveSelectionScopeKey);
      if (!keepOrigin) {
        activeListOrigin.current = null;
      }
      setNavTransition(null);
      return;
    }
    if (shown === 'selected') {
      const keepOrigin =
        (prev.shown === 'selected' || prev.shown === 'preview') &&
        sameListScope &&
        hasValidListOrigin(activeListOrigin.current, props.listScope, effectiveSelectionScopeKey);
      if (!keepOrigin) {
        activeListOrigin.current = null;
        setNavTransition(null);
      } else if (prev.shown === 'preview') {
        setNavTransition(null);
      }
      return;
    }
    if (prev.shown === 'selected' && isListSection(shown, hasTrackWorkspace) && sameListScope) {
      const origin = activeListOrigin.current;
      activeListOrigin.current = null;
      if (hasValidListOrigin(origin, props.listScope, prev.selectionScopeKey)) {
        setNavTransition(prefersReducedMotion() ? null : 'back');
        if (origin.scrollContainer?.isConnected) {
          origin.scrollContainer.scrollTop = origin.scrollTop;
        }
        if (!isFocusOutsideInspector(inspectorRef.current)) {
          if (isControlFocusable(origin.trigger)) {
            restoreFloatingFocus(origin.trigger, focusOwner);
          } else if (inspectorRef.current) {
            restoreFloatingFocus(findAvailableListSearch(inspectorRef.current), focusOwner);
          }
        }
      } else {
        setNavTransition(null);
      }
      return;
    }
    if (!sameListScope || prev.shown !== shown) {
      activeListOrigin.current = null;
      setNavTransition(null);
    }
  }, [
    shown,
    recordingShown,
    hasTrackWorkspace,
    props.listScope,
    effectiveSelectionScopeKey,
    props.navigation,
    focusOwner,
  ]);
  useEffect(() => {
    const pending = pendingPointerBackFocus.current;
    if (!pending) return;
    pendingPointerBackFocus.current = null;
    if (
      recordingShown ||
      shown !== 'selected' ||
      pending.listScope !== props.listScope ||
      pending.selectionScopeKey !== effectiveSelectionScopeKey ||
      !hasValidListOrigin(activeListOrigin.current, props.listScope, effectiveSelectionScopeKey)
    ) {
      return;
    }
    if (
      shouldFocusBackAfterPointerOpen(inspectorRef.current, pending.trigger) &&
      isControlFocusable(backButtonRef.current)
    ) {
      restoreFloatingFocus(backButtonRef.current, focusOwner, { mode: 'pointer' });
    }
  }, [shown, recordingShown, props.listScope, effectiveSelectionScopeKey, focusOwner]);
  const clearForwardTransition = useCallback((event: ReactAnimationEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) {
      setNavTransition((current) => (current === 'forward' ? null : current));
    }
  }, []);
  const clearBackTransition = useCallback((event: ReactAnimationEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) {
      setNavTransition((current) => (current === 'back' ? null : current));
    }
  }, []);
  useEffect(() => {
    const inspector = inspectorRef.current;
    if (!inspector) return;
    const onAnimationCancel = (event: AnimationEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.hasAttribute('data-nav-body') || target.closest('aside') !== inspector) return;
      const direction = target.dataset['navTransition'];
      if (direction !== 'forward' && direction !== 'back') return;
      if (event.animationName !== NAV_TRANSITION_BODY_ANIMATIONS[direction]) return;
      setNavTransition((current) => (current === direction ? null : current));
    };
    inspector.addEventListener('animationcancel', onAnimationCancel);
    return () => {
      pendingPointerBackFocus.current = null;
      inspector.removeEventListener('animationcancel', onAnimationCancel);
    };
  }, []);
  useEffect(() => {
    if (shown === 'preview') previewHost.current?.focus({ preventScroll: true });
  }, [shown]);
  const previousEditingId = useRef<string | undefined>(props.editingId);
  const pendingNoteFocusId = useRef<string | null>(null);
  useLayoutEffect(() => {
    const prev = previousEditingId.current;
    previousEditingId.current = props.editingId;
    if (props.editingId || (!inlineTasks && shown !== 'comments')) {
      pendingNoteFocusId.current = null;
      return;
    }
    if (prev && !props.editingId) {
      pendingNoteFocusId.current = prev;
    }
    if (!pendingNoteFocusId.current || props.busy) return;
    const inspector = inspectorRef.current;
    if (!inspector) return;
    const closedId = pendingNoteFocusId.current;
    pendingNoteFocusId.current = null;
    if (!isNeutralFocus(inspector, getActiveElement(inspector))) return;
    const row = [...inspector.querySelectorAll<HTMLButtonElement>('button[data-note-row]')].find(
      (button) => button.dataset['noteRow'] === closedId
    );
    if (isControlFocusable(row ?? null)) {
      row!.focus({ preventScroll: true });
      return;
    }
    const feedAdd = inspector.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.feedAddComment"]'
    );
    if (isControlFocusable(feedAdd)) {
      feedAdd.focus({ preventScroll: true });
    }
  }, [props.editingId, props.busy, props.annotations, shown, inlineTasks]);
  return (
    <OverflowHintScope>
      <ReviewIntervalHintContext value={hintOwner}>
        {props.resizeHandle}
        <InspectorAside
          ref={inspectorRef}
          onKeyDownCapture={keepNumericAltInEditor}
          onKeyUpCapture={keepNumericAltInEditor}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.defaultPrevented || event.repeat) return;
            if (
              event.key !== 'Escape' ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return;
            if (
              recordingShown ||
              !(event.target instanceof Node) ||
              !inspectorRef.current?.contains(event.target) ||
              inspectorRef.current.querySelector('.review-preset-host > *') ||
              shouldIgnoreEscapeForBack(event.target)
            )
              return;
            if (shown === 'preview') {
              event.preventDefault();
              event.stopPropagation();
              props.navigation.closePreview();
              return;
            }
            if (
              shown === 'selected' &&
              !props.busy &&
              props.onProject &&
              hasValidListOrigin(
                activeListOrigin.current,
                props.listScope,
                effectiveSelectionScopeKey
              )
            ) {
              event.preventDefault();
              event.stopPropagation();
              props.onProject();
            }
          }}
          data-ui="gallery.videoReview.inspector"
          data-full-height={props.fullHeight || undefined}
          className={`sniptale-inspector-fields sniptale-scroll-compact-children relative flex min-h-0 flex-col gap-2
        p-3 [--sniptale-compact-font-size:12px] ${
          props.fullHeight ? 'col-start-2 row-start-1 row-span-2' : ''
        }`}
        >
          {(structureOpen || taskTab) && props.recovery}
          {!recordingShown && (
            <StructurePanel
              id={structureId}
              all={showAll}
              presentationButton={
                <InspectorPresentationButton
                  presentation={presentation}
                  recording={props.recording}
                  beforeAction={props.beforeAction}
                  onPresentationChange={togglePresentation}
                />
              }
              separateInbox={enhanced}
              onHistoryBack={history && !inbox?.connection ? exitHistory : undefined}
              taskName={<InboxName />}
              taskList={
                inlineTasks ? (
                  <StructureTaskList
                    active={taskTab}
                    selectedId={props.selectedId}
                    editingId={props.editingId}
                    busy={props.busy}
                    reports={
                      <ReviewInspectorFooter
                        {...props}
                        showReports
                        restoreFocus={restoreReportFocus}
                        history={() => {
                          structureRequested?.(null);
                          setHistory(true);
                        }}
                      />
                    }
                  >
                    {!props.composer && addTask}
                    <ReviewNotes {...props} />
                  </StructureTaskList>
                ) : null
              }
              taskActions={actionMenu}
              heightButton={<InspectorHeightButton {...props} />}
            />
          )}
          <div
            {...(taskTab && !showAll && !enhanced
              ? {
                  id: structureId + '-tasks',
                  role: 'tabpanel',
                  'aria-labelledby': structureId + '-tasks-tab',
                }
              : {})}
            className={structureOpen ? 'hidden' : 'contents'}
            inert={!!structureOpen}
          >
            <ReviewPresetDrawerHost
              scope={JSON.stringify([
                shown,
                props.presetDrawerScope ?? selectionScope,
                recordingShown,
              ])}
              detailParentTitle={shown === 'selected' ? props.selectionLabel : undefined}
              headerActions={<InspectorHeightButton {...props} />}
              sectionHeaderActions={
                <InspectorPresentationButton
                  presentation={presentation}
                  recording={props.recording}
                  beforeAction={props.beforeAction}
                  onPresentationChange={togglePresentation}
                />
              }
            >
              {!taskTab && (
                <div>
                  <ReviewInspectorHeader
                    {...props}
                    onBack={props.onBack}
                    backButtonRef={backButtonRef}
                    navTransition={navTransition}
                    actionMenu={actionMenu}
                    hintOwner={hintOwner}
                    onSectionSlot={setHeaderSectionHost}
                    section={recordingShown ? 'recording' : shown}
                    hasMultipleSections={
                      props.trackWorkspace && trackWorkspaceVisible
                        ? trackSectionCount > 1
                        : shown === 'history'
                          ? historySectionCount > 1
                          : sectionCount.scope === selectionScope && sectionCount.count > 1
                    }
                    presentation={presentation}
                    onPresentationChange={togglePresentation}
                  />
                  {props.recovery}
                </div>
              )}
              {props.trackWorkspace ? (
                <div
                  inert={!!props.recording}
                  hidden={!trackWorkspaceVisible}
                  style={{ display: trackWorkspaceVisible ? undefined : 'none' }}
                  data-nav-body=""
                  data-nav-transition={
                    navTransition === 'back' && isListSection(shown, true) ? 'back' : undefined
                  }
                  onAnimationEnd={clearBackTransition}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <ReviewTrackWorkspaceVisibleContext value={trackWorkspaceVisible}>
                    <ReviewInspectorActionTrayContext
                      value={trackWorkspaceVisible ? actionTrayHost : null}
                    >
                      <ReviewInspectorPresentation
                        value={presentation}
                        section="track"
                        onSectionCountChange={setTrackSectionCount}
                      >
                        {props.trackWorkspace}
                      </ReviewInspectorPresentation>
                    </ReviewInspectorActionTrayContext>
                  </ReviewTrackWorkspaceVisibleContext>
                </div>
              ) : null}
              {!props.trackWorkspace ? (
                <div
                  inert={!!props.recording}
                  hidden={recordingShown || shown !== 'history'}
                  data-nav-body=""
                  data-nav-transition={
                    navTransition === 'back' && shown === 'history' ? 'back' : undefined
                  }
                  onAnimationEnd={clearBackTransition}
                  className="review-history-host min-h-0 flex-1"
                >
                  <ReviewInspectorPresentation
                    value={presentation}
                    section="history"
                    onSectionCountChange={setHistorySectionCount}
                  >
                    {props.actionHistory}
                  </ReviewInspectorPresentation>
                </div>
              ) : null}
              {!props.trackWorkspace && props.trackItems ? (
                <div
                  inert={!!props.recording}
                  hidden={recordingShown || (shown !== 'track' && shown !== 'speech')}
                  data-nav-body=""
                  data-nav-transition={
                    navTransition === 'back' && (shown === 'track' || shown === 'speech')
                      ? 'back'
                      : undefined
                  }
                  onAnimationEnd={clearBackTransition}
                  className="review-track-items-host"
                >
                  {props.trackItems}
                  {shown === 'speech' ? props.speech : null}
                </div>
              ) : null}
              <div
                inert={!!props.recording}
                hidden={
                  recordingShown ||
                  (enhanced && shown === 'comments') ||
                  (!!props.trackWorkspace &&
                    ['track', 'history', 'speech', 'text', 'project'].includes(shown)) ||
                  shown === 'history' ||
                  (!!props.trackItems && (shown === 'track' || shown === 'speech'))
                }
                data-nav-body=""
                data-nav-transition={
                  navTransition === 'forward' && shown === 'selected' ? 'forward' : undefined
                }
                onAnimationEnd={clearForwardTransition}
                ref={scroll}
                className="review-inspector-scroll min-h-0 flex-1 space-y-2 overflow-y-auto"
              >
                <ReviewInspectorActionTrayContext
                  value={
                    !recordingShown &&
                    (!props.trackWorkspace ||
                      !['track', 'history', 'speech', 'text', 'project'].includes(shown))
                      ? actionTrayHost
                      : null
                  }
                >
                  {shown === 'editHistory' ? (
                    props.editHistory
                  ) : (
                    <ReviewInspectorPresentation
                      value={presentation}
                      section={shown}
                      selectionScope={props.selectionPreferenceScope}
                      onSectionCountChange={onSectionCountChange}
                      headerSectionSlot={selectedVisible ? headerSectionHost : null}
                    >
                      {(shown === 'export' ||
                        (shown === 'preview' && props.navigation.context === 'export')) && (
                        <Activity mode={shown === 'export' ? 'visible' : 'hidden'}>
                          <section
                            data-ui="gallery.videoReview.exportSection"
                            className="space-y-3"
                          >
                            {props.actions}
                            <ExportChapters />
                          </section>
                        </Activity>
                      )}
                      {shown === 'preview' ? (
                        <div
                          ref={previewHost}
                          tabIndex={-1}
                          className="flex h-full min-h-0 flex-col"
                          aria-label={translate('gallery.videoReview.projectSettings')}
                          data-ui="gallery.videoReview.previewInspector"
                        >
                          <ReviewTrackHeaderSectionSlotContext value={headerSectionHost}>
                            {props.preview}
                          </ReviewTrackHeaderSectionSlotContext>
                        </div>
                      ) : shown === 'project' ? (
                        props.project
                      ) : shown === 'history' || shown === 'export' ? null : shown === 'text' ? (
                        props.trackWorkspace ? null : (
                          props.textDocument
                        )
                      ) : shown === 'speech' ? (
                        props.trackWorkspace || props.trackItems ? null : (
                          props.speech
                        )
                      ) : shown === 'scene' ? (
                        props.scene
                      ) : shown === 'selected' ? (
                        <ReviewTrackWorkspaceVisibleContext value={selectedVisible}>
                          <ReviewInspectorSectionNavigationVariantContext value="track">
                            {props.children}
                          </ReviewInspectorSectionNavigationVariantContext>
                        </ReviewTrackWorkspaceVisibleContext>
                      ) : enhanced || inlineTasks ? null : (
                        <ReviewNotes {...props} />
                      )}
                    </ReviewInspectorPresentation>
                  )}
                </ReviewInspectorActionTrayContext>
              </div>
              {enhanced && inbox && !recordingShown && (
                <ReviewInbox
                  value={inbox}
                  exit={exitHistory}
                  selectedId={props.selectedId}
                  onHover={props.onHover}
                  onSelect={props.onPickNote ?? props.onSelect}
                  onSeek={props.onSeek}
                />
              )}
              {!enhanced && !inlineTasks && !recordingShown && shown === 'comments' ? (
                <div
                  data-ui="gallery.videoReview.notesFooter"
                  className="shrink-0 border-t border-[var(--sniptale-color-border-soft)] pt-2"
                >
                  {addTask}
                </div>
              ) : null}
              {props.recording ? (
                <div
                  hidden={!recordingShown}
                  className="review-inspector-scroll min-h-0 flex-1 overflow-y-auto"
                  data-ui="gallery.videoReview.recordingTab"
                >
                  {props.recording}
                </div>
              ) : (
                <ReviewInspectorActionTrayContext
                  value={shown === 'comments' ? actionTrayHost : null}
                >
                  <ReviewInspectorFooter
                    {...props}
                    history={() => setHistory(true)}
                    restoreFocus={history ? undefined : restoreReportFocus}
                    showReports={!inlineTasks && shown === 'comments'}
                  />
                </ReviewInspectorActionTrayContext>
              )}
            </ReviewPresetDrawerHost>
          </div>
        </InspectorAside>
      </ReviewIntervalHintContext>
    </OverflowHintScope>
  );
}

const NAV_TRANSITION_BODY_ANIMATIONS = {
  forward: 'review-inspector-nav-forward',
  back: 'review-inspector-nav-back',
} as const;

type ActiveListOrigin = {
  trigger: HTMLElement;
  scrollContainer: HTMLElement | null;
  scrollTop: number;
  listScope: string | undefined;
  selectionScopeKey: string;
};

function isListSection(
  section: InspectorSection,
  hasTrackWorkspace: boolean
): section is 'track' | 'history' | 'speech' | 'project' {
  return (
    section === 'track' ||
    section === 'history' ||
    section === 'speech' ||
    (hasTrackWorkspace && section === 'project')
  );
}

function hasValidListOrigin(
  origin: ActiveListOrigin | null,
  listScope: string | undefined,
  selectionScopeKey: string
): origin is ActiveListOrigin {
  return (
    origin !== null &&
    origin.listScope === listScope &&
    origin.selectionScopeKey === selectionScopeKey
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isControlFocusable(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if (element.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
  if (element.closest('fieldset:disabled')) return false;
  if (
    (element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement) &&
    element.disabled
  ) {
    return false;
  }
  return true;
}

function getActiveElement(inspector: HTMLElement): Element | null {
  const doc = inspector.ownerDocument;
  const root = inspector.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : doc.activeElement;
}

function isNeutralFocus(inspector: HTMLElement, active: Element | null): boolean {
  const doc = inspector.ownerDocument;
  return !active || active === doc.body || active === doc.documentElement;
}

function isFocusOutsideInspector(inspector: HTMLElement | null): boolean {
  if (!inspector) return false;
  const active = getActiveElement(inspector);
  if (isNeutralFocus(inspector, active)) return false;
  return !inspector.contains(active);
}

function shouldFocusBackAfterPointerOpen(
  inspector: HTMLElement | null,
  trigger: HTMLElement
): boolean {
  if (!inspector) return false;
  const active = getActiveElement(inspector);
  return isNeutralFocus(inspector, active) || (active !== null && trigger.contains(active));
}

function findAvailableListSearch(root: HTMLElement): HTMLElement | null {
  const candidates = root.querySelectorAll<HTMLElement>(
    [
      'input[type="search"]',
      '[data-ui="gallery.videoReview.trackItems"] input:not([type="checkbox"])',
      '[data-ui="gallery.videoReview.actionHistory"] input:not([type="checkbox"])',
    ].join(',')
  );
  for (const candidate of candidates) {
    if (isControlFocusable(candidate)) return candidate;
  }
  return null;
}

function shouldIgnoreEscapeForBack(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.closest(
      [
        'textarea',
        'select',
        '[contenteditable]:not([contenteditable="false"])',
        '[role="dialog"]',
        '[role="menu"]',
        '[role="listbox"]',
        '[role="combobox"]',
        '[role="textbox"]',
        '[role="spinbutton"]',
        '[data-ui="gallery.videoReview.inspectorActionMenu"]',
        '.review-preset-host',
        '.review-preset-drawer',
      ].join(',')
    ) !== null
  ) {
    return true;
  }
  if (
    target instanceof HTMLInputElement &&
    !['button', 'submit', 'reset', 'checkbox', 'radio', 'range'].includes(target.type)
  ) {
    return true;
  }
  return target.getAttribute('aria-expanded') === 'true';
}

// Chromium can treat an unconsumed Alt press as a request to activate its menu.
function keepNumericAltInEditor(event: KeyboardEvent<HTMLElement>) {
  const input = event.target;
  if (
    event.key === 'Alt' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    input instanceof HTMLInputElement &&
    input.type === 'text' &&
    !input.readOnly &&
    input.matches(':focus:enabled') &&
    input.closest('.sniptale-numeric-value, .sniptale-inspector-numeric')
  ) {
    event.preventDefault();
  }
}

/** Saved timeline comments with hover, select, and row actions. */
function ReviewAnnotationList(props: {
  annotations: readonly ReviewAnnotation[];
  selectedId: string | null;
  editingId?: string | undefined;
  composer?: ReactNode;
  busy: boolean;
  onSelect(value: ReviewAnnotation): void;
  onSeek?: ((value: ReviewAnnotation) => void) | undefined;
  onHover(value: ReviewAnnotation | null): void;
  onEdit(value: ReviewAnnotation): void;
  onDelete(value: ReviewAnnotation): void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const keepComposerFocusOnPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button === 0 && props.composer) event.preventDefault();
  };
  return (
    <ol ref={list} tabIndex={-1} className="review-inspector-list space-y-2">
      {props.annotations.map((annotation) => (
        <li
          key={annotation.id}
          data-selected={props.selectedId === annotation.id}
          data-editing={props.editingId === annotation.id}
          className="review-note-card group relative"
          onMouseEnter={() => props.onHover(annotation)}
          onMouseLeave={() => props.onHover(null)}
        >
          {props.editingId === annotation.id ? (
            props.composer
          ) : (
            <>
              <div className="review-note-header">
                <div className="review-note-anchor min-w-0">
                  {annotation.anchor.kind === 'project' || annotation.anchor.kind === 'element' ? (
                    <span className="review-note-anchor-label">
                      {translate(
                        annotation.anchor.kind === 'project'
                          ? 'gallery.videoReview.generalNote'
                          : 'gallery.videoReview.elementNote'
                      )}
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-ui="gallery.videoReview.noteTimestamp"
                      title={translate('gallery.videoReview.seekComment')}
                      disabled={props.busy}
                      className="review-note-timestamp text-xs tabular-nums"
                      onPointerDown={keepComposerFocusOnPointerDown}
                      onClick={(event) => {
                        event.stopPropagation();
                        (props.onSeek ?? props.onSelect)(annotation);
                      }}
                    >
                      {annotation.anchor.kind === 'point'
                        ? reviewTimeLabel(annotation.anchor.time)
                        : `${reviewTimeLabel(annotation.anchor.start)}–${reviewTimeLabel(annotation.anchor.end)}`}
                    </button>
                  )}
                </div>
                <div className="review-inspector-row-actions flex shrink-0 items-center justify-end gap-1">
                  <ReviewButton
                    label={translate('gallery.videoReview.editComment')}
                    disabled={props.busy}
                    className={reviewIconButtonClassName}
                    onPointerDown={keepComposerFocusOnPointerDown}
                    onClick={() => props.onEdit(annotation)}
                  >
                    <Pencil size={16} />
                  </ReviewButton>
                  <ReviewButton
                    label={translate('gallery.videoReview.deleteSelected')}
                    disabled={props.busy}
                    className={reviewIconButtonClassName}
                    data-note-delete
                    onPointerDown={keepComposerFocusOnPointerDown}
                    onClick={(event) => {
                      // Busy disables this action before its row disappears.
                      if (event.currentTarget.ownerDocument.activeElement === event.currentTarget)
                        list.current?.focus({ preventScroll: true });
                      props.onDelete(annotation);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </ReviewButton>
                </div>
              </div>
              <button
                type="button"
                data-note-row={annotation.id}
                className="review-note-body"
                aria-pressed={props.selectedId === annotation.id}
                onPointerDown={keepComposerFocusOnPointerDown}
                onClick={() => props.onSelect(annotation)}
                onDoubleClick={() => props.onEdit(annotation)}
              >
                <span className="review-note-text">{annotation.text}</span>
              </button>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Note reports use the same header command menu as the selected-object inspectors. */
function ReviewInspectorFooter(
  props: Parameters<typeof ReviewInspector>[0] & {
    showReports: boolean;
    history: () => void;
    restoreFocus: RefObject<boolean> | undefined;
  }
) {
  const host = useContext(ReviewInspectorActionTrayContext);
  const { restoreFocus, showReports } = props;
  useLayoutEffect(() => {
    if (!showReports || !host || !restoreFocus?.current) return;
    restoreFocus.current = false;
    host
      .closest('.review-inspector-action-menu-root')
      ?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
      ?.focus();
  }, [host, restoreFocus, showReports]);
  if (!showReports) return null;
  return (
    <ReviewInspectorActionTray>
      {props.showReports ? (
        <div className="review-inspector-actions" data-ui="gallery.videoReview.reportActions">
          <InboxMenu history={props.history} />
          <ReviewButton
            label={translate('gallery.videoReview.copyReport')}
            disabled={props.busy}
            className={`${reviewTextButtonClassName} justify-start`}
            onClick={() => props.onReport('copy')}
          >
            <Copy size={15} aria-hidden="true" />
            <span>{translate('gallery.videoReview.copyReport')}</span>
          </ReviewButton>
          <ReviewButton
            label={translate('gallery.videoReview.downloadReport')}
            disabled={props.busy}
            className={`${reviewTextButtonClassName} justify-start`}
            onClick={() => props.onReport('download')}
          >
            <FileDown size={15} aria-hidden="true" />
            <span>{translate('gallery.videoReview.downloadReport')}</span>
          </ReviewButton>
        </div>
      ) : null}
    </ReviewInspectorActionTray>
  );
}

/** Keep the local report menu and note controls together when the timeline opens a task. */
function StructureTaskList(props: {
  active: boolean;
  selectedId: string | null;
  editingId: string | undefined;
  busy: boolean;
  reports: ReactNode;
  children: ReactNode;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useInspectorDisclosure('structure:tasks', false);
  const [reveal, setReveal] = useState(props.active || !!props.editingId);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (props.active || props.editingId) setReveal(true);
  }, [props.active, props.selectedId, props.editingId]);
  useLayoutEffect(() => {
    if (!props.active || !reveal || props.editingId) return;
    const target =
      content.current?.querySelector('[data-selected=true]') ??
      content.current?.querySelector('button');
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [props.active, props.selectedId, props.editingId, reveal]);
  return (
    <InspectorDisclosureView
      level="section"
      label={translate('gallery.videoReview.comments')}
      open={reveal || expanded}
      onOpenChange={(open) => {
        setReveal(false);
        setExpanded(open);
      }}
      actions={
        <ReviewInspectorActionMenu onHost={setHost} scope="structure:tasks" disabled={props.busy} />
      }
      dataUi="gallery.videoReview.disclosure"
      bodyClassName="review-inspector-section-body"
    >
      <div ref={content} className="sniptale-parameter-stack">
        {props.children}
      </div>
      {host && (
        <ReviewInspectorActionTrayContext value={host}>
          {props.reports}
        </ReviewInspectorActionTrayContext>
      )}
    </InspectorDisclosureView>
  );
}

/** The note feed owns empty state, row actions, and bottom new-note composition. */
function ReviewNotes(props: Parameters<typeof ReviewInspector>[0]) {
  return (
    <>
      {!props.annotations.length && !props.composer ? (
        <p className="text-sm text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.commentsEmpty')}
        </p>
      ) : null}
      <ReviewAnnotationList
        editingId={props.editingId}
        composer={props.composer}
        annotations={props.annotations}
        selectedId={props.selectedId}
        busy={props.busy}
        onSelect={props.onSelect}
        onSeek={props.onSeek}
        onHover={props.onHover}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
      />
      {!props.annotations.some((note) => note.id === props.editingId) && props.composer ? (
        <div className="review-note-card" data-editing="true" data-new-note="true">
          {props.composer}
        </div>
      ) : null}
    </>
  );
}

const inspectorSectionLabels = {
  project: 'gallery.videoReview.aboutProject',
  track: 'gallery.videoReview.trackItemsList',
  scene: 'gallery.videoReview.scene',
  selected: 'gallery.videoReview.inspector',
  comments: 'gallery.videoReview.comments',
  export: 'gallery.videoReview.exportSection',
  history: 'gallery.videoReview.telemetry',
  editHistory: 'gallery.videoReview.editHistoryTitle',
  preview: 'gallery.videoReview.settingsHeading',
  speech: 'gallery.videoReview.audioOriginal',
  text: 'gallery.videoReview.textTrack',
  recording: 'gallery.videoReview.recordVoiceover',
} as const;

const inspectorSectionIcons: Record<InspectorSection, LucideIcon> = {
  project: Info,
  track: List,
  scene: Rows3,
  selected: MousePointer2,
  comments: CircleCheck,
  export: Share,
  history: History,
  editHistory: History,
  preview: Settings,
  speech: AudioLines,
  text: FileText,
  recording: Mic,
};

/** The header close action leaves through the host’s guarded exit. */
function ReviewInspectorHeader(
  props: Parameters<typeof ReviewInspector>[0] & {
    hintOwner: ReviewIntervalHintOwner;
    onSectionSlot?: ((node: HTMLSpanElement | null) => void) | undefined;
    section: InspectorSection;
    actionMenu: ReactNode;
    hasMultipleSections: boolean;
    presentation: 'all' | 'sections';
    onPresentationChange(): void;
    backButtonRef: RefObject<HTMLButtonElement | null>;
    navTransition: 'forward' | 'back' | null;
  }
) {
  const showTrackHeader =
    ['track', 'speech', 'text', 'history', 'project'].includes(props.section) &&
    Boolean(props.trackHeader);
  const settings = props.section === 'preview';
  const sectionHeading = settings || props.section === 'selected';
  const HeaderIcon =
    props.section === 'selected' && props.selectionIcon
      ? props.selectionIcon
      : props.section === 'recording' && props.recordingTitle
        ? AudioLines
        : inspectorSectionIcons[props.section];
  const showBack = !showTrackHeader && !settings && props.section !== 'project';
  const headingText =
    props.section === 'recording' && props.recordingTitle
      ? props.recordingTitle
      : ['track', 'speech', 'text', 'history'].includes(props.section) && props.trackTitle
        ? props.trackTitle
        : props.section === 'history' && props.historyTitle
          ? props.historyTitle
          : props.section === 'track'
            ? props.trackTitle
            : props.section === 'selected'
              ? props.selectionLabel
              : translate(inspectorSectionLabels[props.section]);
  return (
    <header className="review-inspector-header flex shrink-0 items-center gap-1">
      <div
        className="review-inspector-header-lead flex min-w-0 flex-1 items-center gap-1"
        data-nav-transition={props.navTransition ?? undefined}
      >
        {showBack ? (
          <EditorBackButton
            ref={props.backButtonRef}
            data-ui="gallery.videoReview.inspectorBack"
            label={props.backLabel ?? translate('gallery.videoReview.aboutProject')}
            disabled={props.busy}
            onBack={() => props.onProject?.()}
          />
        ) : null}
        {showTrackHeader ? (
          <div className="min-w-0 flex-1">{props.trackHeader}</div>
        ) : (
          <div className="min-w-0 flex-1">
            <h2
              ref={props.hintOwner.title}
              className={
                sectionHeading
                  ? 'review-track-heading flex min-w-0 items-center gap-2 text-sm font-semibold'
                  : 'flex min-w-0 items-center gap-2 text-sm font-semibold'
              }
            >
              <ReviewHeadingIcon icon={HeaderIcon} />
              <TextWithOverflowHint
                className={sectionHeading ? 'review-track-heading-title truncate' : 'truncate'}
                text={headingText ?? ''}
              />
              {props.section === 'comments' && <InboxName />}
              {sectionHeading && props.onSectionSlot ? (
                <span
                  ref={props.onSectionSlot}
                  className="review-track-heading-slot"
                  data-ui={
                    settings
                      ? 'gallery.videoReview.settingsHeadingSectionSlot'
                      : 'gallery.videoReview.selectedHeadingSectionSlot'
                  }
                />
              ) : null}
            </h2>
          </div>
        )}
      </div>

      {showTrackHeader || props.section === 'selected' ? props.trackReveal : null}
      {!props.settingsAvailable ? (
        <ContentToolbarButton
          type="button"
          tone="close"
          size="compact"
          title={translate('common.actions.close')}
          disabled={props.busy || !!props.recording}
          onPointerDown={(event) => {
            if (event.button === 0) event.preventDefault();
          }}
          onClick={props.onClose ?? props.onBack}
        >
          <X size={16} aria-hidden="true" />
        </ContentToolbarButton>
      ) : null}
      {props.templates}
      {props.actionMenu}
      {(props.section !== 'recording' && props.hasMultipleSections) ||
      (settings && props.hasProjectSections) ? (
        <InspectorPresentationButton
          presentation={props.presentation}
          recording={props.recording}
          beforeAction={props.beforeAction}
          onPresentationChange={props.onPresentationChange}
        />
      ) : null}
      <InspectorHeightButton {...props} />
    </header>
  );
}

function InspectorPresentationButton(
  props: Pick<Parameters<typeof ReviewInspector>[0], 'beforeAction' | 'recording'> & {
    presentation: 'all' | 'sections';
    onPresentationChange(): void;
  }
) {
  return (
    <WorkspaceInspectorPresentationButton
      all={props.presentation === 'all'}
      dataUi="gallery.videoReview.inspectorPresentation"
      label={translate(
        props.presentation === 'all'
          ? 'scenario.editor.inspectorShowSections'
          : 'scenario.editor.inspectorShowAll'
      )}
      disabled={!!props.recording}
      onClick={() =>
        (props.beforeAction ?? ((action) => action()))(() => props.onPresentationChange())
      }
    />
  );
}

export function InspectorHeightButton(
  props: Pick<Parameters<typeof ReviewInspector>[0], 'fullHeight' | 'recording' | 'onToggleHeight'>
) {
  return (
    <ContentToolbarButton
      type="button"
      tone="utility"
      size="compact"
      className="review-inspector-height"
      title={translate(
        props.fullHeight ? 'videoEditor.app.panelRestoreHeight' : 'videoEditor.app.panelFullHeight'
      )}
      aria-pressed={!!props.fullHeight}
      disabled={!!props.recording}
      onClick={props.onToggleHeight}
    >
      {props.fullHeight ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
    </ContentToolbarButton>
  );
}
