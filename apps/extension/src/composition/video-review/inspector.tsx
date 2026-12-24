import { StructurePanel, ExportChapters } from './structure-panel';
import { StructureOpen } from './project-structure';
import { useContext } from 'react';
import { InboxMenu, InboxName, ReviewInbox, useReviewInbox } from './review-inbox';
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
  ArrowLeft,
  Settings,
  List,
  PanelLeft,
  type LucideIcon,
  ChevronsDownUp,
  ChevronsUpDown,
  Pencil,
  Trash2,
  Copy,
  Plus,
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
export function ReviewInspector(props: {
  recording?: ReactNode;
  beforeAction?: ReviewBeforeAction | undefined;
  filename: string;
  project?: ReactNode;
  trackItems?: ReactNode;
  trackWorkspace?: ReactNode;
  trackHeader?: ReactNode;
  trackReveal?: ReactNode;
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
  message: string | null;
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
  saveStatus?: 'saving' | 'saved' | 'failed';
  onRetry?(): void;
}) {
  const structureRequested = useContext(StructureOpen);
  const { shown, scroll } = props.navigation;
  const inbox = useReviewInbox();
  const [history, setHistory] = useState(false);
  const enhanced = !!inbox && (!!inbox.connection || history);
  useEffect(() => {
    if (inbox?.connection || shown !== 'comments') setHistory(false);
  }, [inbox?.connection, shown]);
  const focusOwner = useFloatingFocusOwner();
  const [presentation, setPresentation] = useState<'all' | 'sections'>('sections');
  const togglePresentation = useCallback(
    () => setPresentation((current) => (current === 'all' ? 'sections' : 'all')),
    []
  );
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
  const structureOpen = !!structureRequested && !recordingShown;
  const structureId = useId();
  const taskTab = structureRequested === null && !recordingShown && shown === 'comments';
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
    if (props.editingId || shown !== 'comments') {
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
  }, [props.editingId, props.busy, props.annotations, shown]);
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
          {(structureOpen || taskTab) && <ReviewInspectorStatus {...props} />}
          {!recordingShown && (
            <StructurePanel
              id={structureId}
              taskName={<InboxName />}
              taskActions={actionMenu}
              heightButton={<InspectorHeightButton {...props} />}
            />
          )}
          <div
            {...(taskTab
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
                      sectionCount.scope === selectionScope && sectionCount.count > 1
                    }
                    presentation={presentation}
                    onPresentationChange={togglePresentation}
                  />
                  <ReviewInspectorStatus {...props} />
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
                      {props.trackWorkspace}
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
                  <ReviewInspectorPresentation value={presentation} section="history">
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
                      onSectionCountChange={shown === 'selected' ? onSectionCountChange : undefined}
                      headerSectionSlot={selectedVisible ? headerSectionHost : null}
                    >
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
                      ) : shown === 'history' ? null : shown === 'export' ? (
                        <section data-ui="gallery.videoReview.exportSection" className="space-y-3">
                          {props.actions}
                          <ExportChapters />
                        </section>
                      ) : shown === 'text' ? (
                        props.trackWorkspace ? null : (
                          props.textDocument
                        )
                      ) : shown === 'speech' ? (
                        props.speech
                      ) : shown === 'scene' ? (
                        props.scene
                      ) : shown === 'selected' ? (
                        <ReviewTrackWorkspaceVisibleContext value={selectedVisible}>
                          <ReviewInspectorSectionNavigationVariantContext value="track">
                            {props.children}
                          </ReviewInspectorSectionNavigationVariantContext>
                        </ReviewTrackWorkspaceVisibleContext>
                      ) : enhanced ? null : (
                        <ReviewNotes {...props} />
                      )}
                    </ReviewInspectorPresentation>
                  )}
                </ReviewInspectorActionTrayContext>
              </div>
              {enhanced && inbox && !recordingShown && (
                <ReviewInbox
                  value={inbox}
                  exit={() => setHistory(false)}
                  selectedId={props.selectedId}
                  onHover={props.onHover}
                  onSelect={props.onPickNote ?? props.onSelect}
                  onSeek={props.onSeek}
                />
              )}
              {!enhanced && !recordingShown && shown === 'comments' ? (
                <div
                  data-ui="gallery.videoReview.notesFooter"
                  className="shrink-0 border-t border-[var(--sniptale-color-border-soft)] pt-2"
                >
                  <ReviewButton
                    label={translate(
                      props.rangeSelected
                        ? 'gallery.videoReview.commentRange'
                        : 'gallery.videoReview.addComment'
                    )}
                    disabled={props.busy || !!props.recording}
                    className={`${reviewTextButtonClassName} !w-full justify-center`}
                    data-ui="gallery.videoReview.feedAddComment"
                    onPointerDown={(event) => {
                      if (event.button === 0) event.preventDefault();
                    }}
                    onClick={() => props.onAdd()}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>
                      {translate(
                        props.rangeSelected
                          ? 'gallery.videoReview.commentRange'
                          : 'gallery.videoReview.addComment'
                      )}
                    </span>
                  </ReviewButton>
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
                    showReports={shown === 'comments'}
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
  props: Parameters<typeof ReviewInspector>[0] & { showReports: boolean; history: () => void }
) {
  if (!props.showReports) return null;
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
  const HeaderIcon = settings
    ? Settings
    : props.section === 'selected'
      ? props.selectionIcon
      : undefined;
  const showBack = !showTrackHeader && !settings && props.section !== 'project';
  const headingText =
    ['track', 'speech', 'text', 'history'].includes(props.section) && props.trackTitle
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
          <ContentToolbarButton
            ref={props.backButtonRef}
            type="button"
            tone="utility"
            size="compact"
            dataUi="gallery.videoReview.inspectorBack"
            title={props.backLabel ?? translate('gallery.videoReview.aboutProject')}
            aria-label={props.backLabel ?? translate('gallery.videoReview.aboutProject')}
            disabled={props.busy}
            onClick={props.onProject}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </ContentToolbarButton>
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
              {HeaderIcon && (
                <HeaderIcon
                  size={18}
                  className="review-inspector-header-icon shrink-0 text-[var(--sniptale-color-text-secondary)]"
                  aria-hidden="true"
                />
              )}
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
      {(props.section === 'selected' && props.hasMultipleSections) ||
      (settings && props.hasProjectSections) ? (
        <InspectorPresentationButton
          presentation={props.presentation}
          recording={props.recording}
          beforeAction={props.beforeAction}
          onPresentationChange={props.onPresentationChange}
        />
      ) : null}
      {props.actionMenu}
      {!props.settingsAvailable ? (
        <ContentToolbarButton
          type="button"
          tone="close"
          className="review-inspector-close"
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
    <ContentToolbarButton
      type="button"
      tone="utility"
      size="compact"
      dataUi="gallery.videoReview.inspectorPresentation"
      title={translate(
        props.presentation === 'all'
          ? 'scenario.editor.inspectorShowSections'
          : 'scenario.editor.inspectorShowAll'
      )}
      aria-pressed={props.presentation === 'all'}
      disabled={!!props.recording}
      onClick={() =>
        (props.beforeAction ?? ((action) => action()))(() => props.onPresentationChange())
      }
    >
      {props.presentation === 'all' ? (
        <PanelLeft size={16} aria-hidden="true" />
      ) : (
        <List size={16} aria-hidden="true" />
      )}
    </ContentToolbarButton>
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

/** Save recovery and feedback stay visible above the inspector's scrollable settings. */
function ReviewInspectorStatus(
  props: Pick<
    Parameters<typeof ReviewInspector>[0],
    'saveStatus' | 'busy' | 'onRetry' | 'message' | 'recovery' | 'recording'
  >
) {
  return (
    <>
      {props.saveStatus === 'failed' ? (
        <div
          className="flex items-center gap-2 text-xs text-[var(--sniptale-color-text-muted)]"
          role="status"
        >
          <span>{props.message ?? translate('gallery.videoReview.saveFailed')}</span>
          <ReviewButton
            label={translate('gallery.videoReview.retry')}
            disabled={props.busy || !!props.recording}
            onClick={props.onRetry}
          />
        </div>
      ) : props.message ? (
        <p role="status" className="text-sm">
          {props.message}
        </p>
      ) : null}
      {props.recovery}
    </>
  );
}
