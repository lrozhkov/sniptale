import { reviewFocusTypeTrack } from '../../features/video/review/advanced/focus-layout';
import { graphicKinds } from '@sniptale/runtime-contracts/video/rectangle';
import { graphicIcons, graphicName, isPrivacyTool, type GraphicTool } from './graphic-kind';
import { sceneCreation, story, StructureOpen, useStructure } from './project-structure';
import { reviewAgentHint, useReviewInbox } from './review-inbox';
import type { ReviewInspectorNavigation } from './inspector-navigation';
import {
  memo,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Box, ChevronRight, Palette, Scan, Shapes, Type } from 'lucide-react';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import { ReviewTrackHeightButton } from './track-row';
import { reviewOriginalAudioPlacementIssue } from './range-placement';
import type { ReviewFocusType } from './zoom-editor';
import type { ReviewBeforeAction } from './note-transitions';
import type { useReviewAudio } from './use-review-audio';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  hasSuppressedAdvancedFeatures,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import type {
  QuickEditAdvancedState,
  QuickEditTrack,
} from '../../features/video/review/advanced/types';
import type { ReviewAnchor, ReviewEdit } from '../../features/video/review/types';
import {
  reviewIconButtonClassName,
  reviewCompactTrackButtonClassName,
  reviewTextButtonClassName,
  ReviewButton,
  ReviewToolGroup,
} from './controls';
import { ReviewIssue } from './feedback';
import {
  EffectCatalogPreview,
  EffectCatalogPreviewProvider,
} from '../../ui/effect-catalog-preview';
import type {
  EffectBundleCatalogDocumentEntry,
  EffectBundleCatalogEntry,
} from '../../features/video/project/effect-bundle/catalog';
import { ReviewPresetField } from './preset-drawer';
import { reviewTrackToolButtons, reviewTimelineShortcutTarget } from './keyboard-context';
import {
  ReviewTrackControlsAddMenu,
  ReviewTrackControlsMenu,
  type TrackMenuCommand,
} from './track-controls-menu';
import { ReviewTimelineTools } from './edit-actions';
import { clipCommands } from './sequence-clip';
import { ReviewSequencePositionButton } from './sequence-position';
import { addVideoTrack } from './use-sequence-controls';
import { ReviewSequenceInsertButton, SequenceControlsContext } from './sequence-controls';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import {
  Columns2,
  Film,
  Flag,
  GalleryHorizontal,
  LayoutGrid,
  SquarePlus,
  Pin,
  ChevronsDownUp,
  PanelLeft,
  PanelLeftOpen,
  PinOff,
  ChevronsUpDown,
  Bot,
  CircleCheck,
  Settings2,
  ZoomIn,
  ScanEye,
  FoldVertical,
  UnfoldVertical,
  RotateCcw,
  AudioLines,
  ScanSearch,
  Sparkles,
  RectangleHorizontal,
  PanelsTopLeft,
  Volume2,
  Info,
  LoaderCircle,
  LockKeyhole,
} from 'lucide-react';
import type { useReviewEdits } from './use-edits';

const plain = reviewIconButtonClassName;

type Editing = ReturnType<typeof useReviewEdits>;

/** Annotation choice belongs to the disposable placement tool, before any resource acquisition. */
export type ReviewAnnotationTool = {
  active: boolean;
  available?: boolean;
  hint?: string | undefined;
  value: string;
  options: readonly {
    value: string;
    label: string;
    preview?: { catalog: EffectBundleCatalogEntry; document: EffectBundleCatalogDocumentEntry };
  }[];
  phase: 'loading' | 'ready' | 'failed';
  pending: boolean;
  onToggle(anchor: HTMLElement): void;
  onChoose(value: string): void;
  onDismiss?(): void;
  cancellation?: RefObject<(() => void) | null> | undefined;
  addRegion?: (() => void) | undefined;
  addShape?: ((kind: GraphicTool) => void) | undefined;
  privacyAvailable?: boolean | undefined;
  addText?: (() => void) | undefined;
  textAvailable?: boolean | undefined;
  onReload(): void;
};

type ReviewSourceStyleTool = {
  available: boolean;
  hint?: string | undefined;
  onAdd(): void;
};

type ToolbarProps = {
  selectedTrack?: QuickEditTrack | null;
  trackHasActions?: boolean;
  trackTools?: ReactNode;
  beforeAction?: ReviewBeforeAction | undefined;
  sourceStyleTool?: ReviewSourceStyleTool | undefined;
  canvasGraphics?: boolean;
  annotationTool?: ReviewAnnotationTool;
  focusTool?: {
    active: boolean;
    available: boolean;
    hint?: string | undefined;
    type?: ReviewFocusType;
    availableFor?(type: ReviewFocusType): boolean;
    onType?(type: ReviewFocusType): void;
    onToggle(type?: ReviewFocusType): void;
  };
  originalAudioEditor?: ReturnType<typeof useReviewAudio>;
  originalInsertionRange?: Extract<ReviewAnchor, { kind: 'range' }> | null;
  onAddOriginal?(): void;
  editing: {
    mode: 'cut' | 'speed' | null;
    rate: Editing['rate'];
    audio: Editing['audio'];
    exporter: { index: ReviewMediaIndex | null; phase: 'idle' | 'exporting' | 'publishing' };
    setCutting(cutting: false): void;
    canApply: Editing['canApply'];
    toggle(kind: NonNullable<Parameters<Editing['toggle']>[0]>): void;
    changeRate(rate: Editing['rate']): void;
    changeAudio(audio: Editing['audio']): void;
  };
  rulerRange?: ReviewAnchor | undefined;
  placementHints?: Partial<Record<Parameters<Editing['canApply']>[0], string | undefined>>;
  selectedObject?: boolean;
  busy: boolean;
  composerBusy: boolean;
  selection: ReviewAnchor;
  edits: readonly ReviewEdit[];
  advanced: QuickEditAdvancedState;
  setMode(mode: 'basic' | 'advanced'): void;
  telemetryAvailable: boolean;
  setTrackVisibility(track: 'actions' | 'zoom' | 'audio', visible: boolean): void;
};

function syncReviewTrackToolShortcuts(container: HTMLDivElement | null) {
  if (!container) return;
  const tools = reviewTrackToolButtons(container);
  tools.forEach((button, index) => {
    const shortcut = String(index + 1);
    if (button.getAttribute('aria-keyshortcuts') !== shortcut)
      button.setAttribute('aria-keyshortcuts', shortcut);
  });
  for (const button of container.querySelectorAll<HTMLButtonElement>(
    'button[data-review-track-tool][aria-keyshortcuts]'
  )) {
    if (!tools.includes(button)) button.removeAttribute('aria-keyshortcuts');
  }
}

/** Tools, comment entry, fragment export, and the advanced shell share one quiet toolbar. */
export function ReviewTimelineToolbar(props: ToolbarProps) {
  const sequence = useContext(SequenceControlsContext);
  const clip = sequence?.clip;
  const position = sequence?.focus.positionId !== undefined;
  const styleLane = !!sequence?.focus.styleLane && props.advanced.ui.mode === 'advanced';
  const selectingTime = !!sequence?.range && !clip && !position;
  const clipTools =
    sequence && clip && sequence.track && !clip.cut && !sequence.focus.leftId
      ? clipCommands({ controls: sequence, clip, track: sequence.track })
      : undefined;
  const sound = clipTools?.audioAction;
  const SoundIcon = sound?.icon;
  const hasVideoTrack = !sequence || !!sequence.track;
  const trackTools = !sequence || (!styleLane && !clip && !position && !selectingTime);

  const busy = props.busy || props.composerBusy || props.editing.exporter.phase !== 'idle';
  const admit = props.beforeAction ?? ((action: () => void) => action());
  const advanced = props.advanced;
  const track = props.selectedTrack === undefined ? 'source' : props.selectedTrack;
  const features = resolveQuickEditEffectiveFeatures(advanced);
  const locked =
    track &&
    track !== 'actions' &&
    (track === 'annotationEffects' && props.canvasGraphics
      ? advanced.annotationEffects?.canvasGraphics?.locked
      : advanced.ui.lockedTracks?.[track] ||
        (track === 'annotationEffects' && sequence?.track?.locked));
  const annotation =
    !locked &&
    track === 'annotationEffects' &&
    (props.canvasGraphics || features.annotationEffectsTrackVisible)
      ? props.annotationTool
      : undefined;
  const editingToolsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    syncReviewTrackToolShortcuts(editingToolsRef.current);
  });
  useLayoutEffect(() => {
    const container = editingToolsRef.current;
    if (!container) return;
    const observer = new MutationObserver(() => syncReviewTrackToolShortcuts(container));
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div
        ref={editingToolsRef}
        className="flex min-w-max flex-1 flex-nowrap items-center justify-start gap-0.5"
        data-ui="gallery.videoReview.editingTools"
      >
        {locked ? (
          <TrackToolHint track={track} locked />
        ) : (
          <>
            {sequence && track === 'source' ? (
              advanced.ui.mode === 'advanced' ||
              !sequence.sequence.tracks.some((layer) => layer.clips.some((item) => !item.cut)) ? (
                <ReviewSequenceInsertButton
                  resource={sequence.resource}
                  controls={sequence}
                  show={trackTools || (!!clipTools && !clipTools.group)}
                  disabled={busy}
                />
              ) : null
            ) : track === 'source' ||
              track === 'zoom' ||
              track === 'originalAudio' ||
              track === 'annotationEffects' ? (
              <ReviewTimelineTools
                showPointer={false}
                sourceTools={track === 'source'}
                showTransition={advanced.ui.mode === 'advanced'}
                mode={
                  props.focusTool?.active
                    ? 'focus'
                    : props.annotationTool?.active
                      ? 'annotation'
                      : props.originalAudioEditor?.originalTool
                        ? 'audio'
                        : props.editing.mode
                }
                available={sequence?.cuts ? !sequence.cuts.blocked : !!props.editing.exporter.index}
                cutHint={props.placementHints?.cut}
                speedHint={props.placementHints?.speed}
                transitionHint={props.placementHints?.transition}
                transitionAvailable={
                  !props.placementHints?.transition &&
                  props.editing.canApply('transition', props.selection)
                }
                cutAvailable={
                  !props.placementHints?.cut && props.editing.canApply('cut', props.selection)
                }
                speedAvailable={
                  !props.placementHints?.speed && props.editing.canApply('speed', props.selection)
                }
                busy={busy}
                rate={props.editing.rate}
                audio={props.editing.audio}
                onPointer={() => admit(() => props.editing.setCutting(false))}
                onToggle={(kind) => props.editing.toggle(kind)}
                onRate={(rate) => admit(() => props.editing.changeRate(rate))}
                onAudio={(audio) => admit(() => props.editing.changeAudio(audio))}
              />
            ) : (
              (props.trackTools ?? (
                <TrackToolHint track={track} available={props.trackHasActions} />
              ))
            )}
            {hasVideoTrack && track === 'source' && (trackTools || (clipTools && !clipTools.group))
              ? props.trackTools
              : null}
            {track === 'source' && sound && SoundIcon && advanced.ui.mode === 'advanced' && (
              <ReviewButton
                trackTool
                data-ui="gallery.videoReview.sequenceClipAudio"
                label={sound.label}
                toolbarLabel={sound.label}
                className={plain}
                disabled={busy || sound.disabled}
                onClick={() => sound.run()}
              >
                <SoundIcon size={16} aria-hidden />
              </ReviewButton>
            )}
            {hasVideoTrack &&
            (styleLane || trackTools || selectingTime) &&
            track === 'source' &&
            advanced.ui.mode === 'advanced' &&
            props.sourceStyleTool ? (
              <ReviewButton
                trackTool
                data-ui="gallery.videoReview.sourceStyleAdd"
                label={translate('gallery.videoReview.overlayStyle')}
                toolbarLabel={translate('gallery.videoReview.overlayStyle')}
                toolbarPriority={5}
                title={props.sourceStyleTool.hint ?? translate('gallery.videoReview.overlayStyle')}
                className={plain}
                disabled={busy || !props.sourceStyleTool.available}
                onClick={() => props.sourceStyleTool!.onAdd()}
              >
                <Palette size={16} aria-hidden="true" />
              </ReviewButton>
            ) : null}
            {sequence &&
            (trackTools || position) &&
            track === 'source' &&
            advanced.ui.mode === 'advanced' ? (
              <ReviewSequencePositionButton controls={sequence} blocked={busy} />
            ) : null}
            {annotation ? (
              <ReviewAnnotationToolControl
                canvasGraphics={!!props.canvasGraphics}
                focus={props.canvasGraphics ? undefined : props.focusTool}
                tool={annotation}
                busy={busy}
              />
            ) : null}
            {track === 'zoom' && features.zoomTrackVisible && props.focusTool ? (
              <>
                <ReviewFocusToolControl tool={props.focusTool} busy={busy} />
              </>
            ) : null}
            {track === 'originalAudio' &&
            props.originalAudioEditor &&
            features.originalAudioTrackVisible ? (
              <ReviewOriginalAudioTool
                props={props}
                editor={props.originalAudioEditor}
                busy={busy}
                admit={admit}
              />
            ) : null}
          </>
        )}
      </div>
      {annotation && <AnnotationCatalogFeedback tool={annotation} busy={busy} />}
    </>
  );
}

/** Workspace mode changes leave advanced content intact. */
export function ReviewModeControl(props: {
  advanced: QuickEditAdvancedState;
  edits?: readonly ReviewEdit[];
  busy: boolean;
  compact?: boolean;
  setMode(mode: 'basic' | 'advanced'): void;
}) {
  const advanced = props.advanced.ui.mode === 'advanced';
  const suppressed = !advanced && hasSuppressedAdvancedFeatures(props.advanced, props.edits);
  const buttonClassName = props.compact ? reviewCompactTrackButtonClassName : plain;
  return (
    <ReviewButton
      label={translate('gallery.videoReview.advancedEditing')}
      toolbarPriority={5}
      toolbarLabel={props.compact ? undefined : translate('gallery.videoReview.advancedEditing')}
      title={translate(
        suppressed
          ? 'gallery.videoReview.advancedSuppressedHint'
          : 'gallery.videoReview.advancedEditingHint'
      )}
      data-suppressed-advanced={suppressed ? 'true' : undefined}
      aria-pressed={advanced}
      disabled={props.busy}
      className={`${buttonClassName} ${props.compact ? '!h-6 !min-h-6 !w-6 !px-1' : '!w-auto gap-2'} ${
        suppressed ? '!border-[var(--sniptale-color-accent)]' : ''
      }`}
      onClick={() => props.setMode(advanced ? 'basic' : 'advanced')}
    >
      <PanelsTopLeft size={props.compact ? 14 : 16} className="shrink-0" aria-hidden="true" />
      {suppressed ? (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sniptale-color-accent)]"
          aria-hidden="true"
        />
      ) : null}
    </ReviewButton>
  );
}

function TimelineActions({
  advanced = false,
  busy,
  tracks = [],
}: {
  busy: boolean;
  advanced?: boolean;
  tracks?: (TrackMenuCommand | undefined)[];
}) {
  const m = useStructure();
  const sequence = useContext(SequenceControlsContext);
  const allowVideoTrack = advanced && sequence;
  if (!m && !tracks.length && !allowVideoTrack) return null;
  const items: (TrackMenuCommand | undefined)[] = [];
  if (m) {
    const create = sceneCreation(m);
    items.push(
      {
        section: story('title'),
        label: create.label,
        icon: create.split ? Columns2 : SquarePlus,
        disabled: create.disabled,
        run: create.run,
      },
      {
        label: story('add'),
        shortcut: 'M',
        icon: Flag,
        disabled: m.busy,
        run: () => m.addMarker(true),
      },
      m.addTask && {
        label: translate('gallery.videoReview.addComment'),
        shortcut: 'N',
        icon: CircleCheck,
        disabled: m.busy,
        run: m.addTask,
      },
      {
        section: story('display'),
        label: story('points'),
        icon: Flag,
        checked: !m.pointsHidden,
        run: () => m.hidePoints(!m.pointsHidden),
      }
    );
    if (m.scenes.length) {
      items.push(
        {
          label: story('strip'),
          icon: GalleryHorizontal,
          checked: !m.hidden,
          run: () => m.hide(!m.hidden),
        },
        { label: story('board'), icon: LayoutGrid, run: () => m.storyboard(true) }
      );
    }
  }
  const commands = tracks.filter((item): item is TrackMenuCommand => !!item);
  if (allowVideoTrack) {
    commands.unshift({
      label: translate('gallery.videoReview.sequenceAddTrack'),
      icon: Film,
      disabled: sequence.blocked || sequence.timingPending,
      run: () => addVideoTrack(sequence),
    });
  }
  if (commands[0]) commands[0] = { ...commands[0], section: story('tracks') };
  return <ReviewTrackControlsMenu busy={busy} items={[...items, ...commands]} />;
}

/** Compact lane switches live in the sticky gutter beside the time ruler. */
export function ReviewTrackControls(props: {
  width?: { compact: boolean; onToggle(): void };
  density?: { compact: boolean; onToggle(): void };
  settings?: {
    active: boolean;
    toggle(): void;
    layout?: {
      actionsCollapsed: boolean;
      splitMusic: boolean;
      toggleActions(): void;
      toggleMusic(): void;
      reset(): void;
    };
  };
  disclosure?: { collapsed: boolean; toggle(): void };
  excludedTracks?: readonly TrackMenuCommand[];
  webcam?: { available: boolean; enabled: boolean; toggle(): void } | undefined;
  advanced: QuickEditAdvancedState;
  telemetryAvailable: boolean;
  busy: boolean;
  setMode(mode: 'basic' | 'advanced'): void;
  setTrackVisibility(track: 'actions' | 'zoom' | 'audio', visible: boolean): void;
}) {
  const advanced = resolveQuickEditEffectiveFeatures(props.advanced).mode === 'advanced';
  const compactWidth = advanced && !!props.width?.compact;
  const layout = props.settings?.active ? props.settings.layout : undefined;
  const collapsed = props.disclosure?.collapsed ?? false;
  const excludedCount = props.excludedTracks?.length ?? 0;
  const hasExcludedTracks = excludedCount > 0;
  const controlsRef = useRef<HTMLFieldSetElement>(null);
  const mountedRef = useRef(true);
  const pendingSettingsFocus = useRef(false);
  const pendingAddTrigger = useRef<HTMLButtonElement | null>(null);
  const pendingAddUnbound = useRef(false);
  const pendingAddInFlight = useRef(0);
  const pendingAddSettled = useRef(false);
  const pendingAddEpoch = useRef(0);
  const [addSettlementTick, setAddSettlementTick] = useState(0);
  const prevBusy = useRef(props.busy);
  const prevExcludedCount = useRef(excludedCount);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!advanced || compactWidth || collapsed) return;
    const onPointerDown = (event: PointerEvent) => {
      const trigger = pendingAddTrigger.current;
      if (!trigger) return;
      if (trigger.getAttribute('aria-expanded') === 'true') return;
      if (isComposedEventWithinElement(event, trigger)) return;
      pendingAddTrigger.current = null;
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [advanced, compactWidth, collapsed]);
  useLayoutEffect(() => {
    if (!advanced || compactWidth || !pendingSettingsFocus.current) return;
    pendingSettingsFocus.current = false;
    controlsRef.current
      ?.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')
      ?.focus({ preventScroll: true });
  }, [advanced, compactWidth]);
  useLayoutEffect(() => {
    const wasBusy = prevBusy.current;
    const previousExcludedCount = prevExcludedCount.current;
    prevBusy.current = props.busy;
    prevExcludedCount.current = excludedCount;
    if (!advanced || compactWidth || collapsed) {
      pendingAddEpoch.current += 1;
      pendingAddInFlight.current = 0;
      pendingAddUnbound.current = false;
      pendingAddSettled.current = false;
      pendingAddTrigger.current = null;
      return;
    }
    const hasPendingAdd =
      pendingAddUnbound.current || pendingAddInFlight.current > 0 || pendingAddSettled.current;
    if (!hasPendingAdd || props.busy) return;
    const settledBusy = wasBusy && !props.busy;
    const excludedRemoved = excludedCount < previousExcludedCount;
    const settledPromises = pendingAddInFlight.current === 0 && pendingAddSettled.current;
    const settledUnbound =
      pendingAddInFlight.current === 0 &&
      pendingAddUnbound.current &&
      (settledBusy || !hasExcludedTracks || excludedRemoved);
    if (!settledPromises && !settledUnbound && !settledBusy) return;
    const trigger = pendingAddTrigger.current;
    if (pendingAddInFlight.current === 0) {
      pendingAddUnbound.current = false;
      pendingAddSettled.current = false;
      pendingAddTrigger.current = null;
    }
    const addButton = controlsRef.current?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.trackControlsAdd"]'
    );
    if (addButton?.getAttribute('aria-expanded') === 'true') return;
    const rootNode = controlsRef.current?.getRootNode();
    const active = rootNode instanceof ShadowRoot ? rootNode.activeElement : document.activeElement;
    const focusLost =
      active === null || active === document.body || active === document.documentElement;
    const triggerOwnsFocus = trigger !== null && active === trigger;
    if (trigger !== null && (focusLost || triggerOwnsFocus)) {
      const target = hasExcludedTracks
        ? '[data-ui="gallery.videoReview.trackControlsAdd"]'
        : '[data-ui="gallery.videoReview.trackSettings"]';
      const next = controlsRef.current?.querySelector<HTMLButtonElement>(target);
      if (next && next !== active) next.focus({ preventScroll: true });
    }
  }, [
    advanced,
    compactWidth,
    collapsed,
    props.busy,
    hasExcludedTracks,
    excludedCount,
    addSettlementTick,
  ]);
  if (!advanced) return <TimelineActions busy={props.busy} />;
  const disclosureLabel = translate(
    collapsed ? 'gallery.videoReview.expandTracks' : 'gallery.videoReview.collapseTracks'
  );
  const DisclosureIcon = collapsed ? PinOff : Pin;
  const actions = props.settings?.layout;
  const FoldIcon = actions?.actionsCollapsed ? UnfoldVertical : FoldVertical;
  const HeightIcon = props.density?.compact ? ChevronsUpDown : ChevronsDownUp;
  const compactButton = `${reviewCompactTrackButtonClassName} !h-6 !min-h-6 !w-6 !px-1`;
  const widthButton = props.width ? (
    <ReviewButton
      data-ui="gallery.videoReview.trackListWidth"
      label={translate(
        compactWidth
          ? 'gallery.videoReview.normalTrackListWidth'
          : 'gallery.videoReview.compactTrackListWidth'
      )}
      aria-expanded={!compactWidth}
      disabled={!!layout}
      className={compactButton}
      onClick={props.width.onToggle}
    >
      {compactWidth ? <PanelLeftOpen size={14} aria-hidden /> : <PanelLeft size={14} aria-hidden />}
    </ReviewButton>
  ) : null;
  return (
    <fieldset
      ref={controlsRef}
      disabled={props.busy}
      data-ui="gallery.videoReview.trackControls"
      className="flex w-full min-w-0 items-center gap-px"
    >
      {widthButton}
      {compactWidth ? (
        <TimelineActions
          advanced
          busy={props.busy}
          tracks={[
            props.disclosure && {
              label: disclosureLabel,
              icon: DisclosureIcon,
              run: props.disclosure.toggle,
            },
            props.density && {
              label: translate(
                props.density.compact
                  ? 'gallery.videoReview.normalTrackHeight'
                  : 'gallery.videoReview.compactTrackHeight'
              ),
              icon: HeightIcon,
              run: props.density.onToggle,
            },
            actions && {
              label: translate(
                actions.actionsCollapsed
                  ? 'gallery.videoReview.expandActions'
                  : 'gallery.videoReview.foldActions'
              ),
              icon: FoldIcon,
              run: actions.toggleActions,
            },
            {
              label: translate('gallery.videoReview.trackSettings'),
              icon: Settings2,
              disabled: !props.settings,
              restoreFocus: false,
              run: () => {
                pendingSettingsFocus.current = true;
                props.settings?.toggle();
              },
            },
            ...(!collapsed && props.excludedTracks
              ? props.excludedTracks.map((item, index) =>
                  index ? item : { ...item, section: translate('gallery.videoReview.enableTrack') }
                )
              : []),
          ]}
        />
      ) : (
        <>
          {props.density ? (
            <div className="flex w-[26px] shrink-0 items-center justify-center">
              <ReviewTrackHeightButton {...props.density} />
            </div>
          ) : null}
          <ReviewButton
            data-ui="gallery.videoReview.trackSettings"
            label={translate('gallery.videoReview.trackSettings')}
            aria-pressed={props.settings?.active ?? false}
            className={compactButton}
            onClick={props.settings?.toggle}
          >
            <Settings2 size={14} aria-hidden />
          </ReviewButton>
          {props.disclosure ? (
            <ReviewButton
              label={disclosureLabel}
              aria-expanded={!collapsed}
              aria-pressed={collapsed}
              className={compactButton}
              onClick={props.disclosure.toggle}
            >
              <DisclosureIcon size={14} aria-hidden />
            </ReviewButton>
          ) : null}
          {actions && (
            <ReviewButton
              className={compactButton}
              label={translate(
                actions.actionsCollapsed
                  ? 'gallery.videoReview.expandActions'
                  : 'gallery.videoReview.foldActions'
              )}
              aria-pressed={actions.actionsCollapsed}
              onClick={actions.toggleActions}
            >
              <FoldIcon size={15} aria-hidden />
            </ReviewButton>
          )}
          {layout ? (
            <>
              <ReviewButton
                className={compactButton}
                label={translate(
                  layout.splitMusic
                    ? 'gallery.videoReview.mergeMusicRoles'
                    : 'gallery.videoReview.splitMusicRoles'
                )}
                aria-pressed={layout.splitMusic}
                onClick={layout.toggleMusic}
              >
                <AudioLines size={15} aria-hidden />
              </ReviewButton>
              <ReviewButton
                className={compactButton}
                label={translate('gallery.videoReview.resetLayout')}
                onClick={layout.reset}
              >
                <RotateCcw size={15} aria-hidden />
              </ReviewButton>
            </>
          ) : hasExcludedTracks ? (
            <ReviewTrackControlsAddMenu
              busy={props.busy}
              disabled={collapsed}
              items={props.excludedTracks!}
              onItemActivate={(trigger) => {
                const epoch = pendingAddEpoch.current;
                pendingAddTrigger.current = trigger;
                pendingAddUnbound.current = true;
                pendingAddSettled.current = false;
                return (settlement) => {
                  if (epoch !== pendingAddEpoch.current) return;
                  pendingAddUnbound.current = false;
                  pendingAddInFlight.current += 1;
                  const onSettled = () => {
                    if (epoch !== pendingAddEpoch.current) return;
                    pendingAddInFlight.current = Math.max(0, pendingAddInFlight.current - 1);
                    if (pendingAddInFlight.current === 0) {
                      pendingAddSettled.current = true;
                      if (mountedRef.current) setAddSettlementTick((tick) => tick + 1);
                    }
                  };
                  void Promise.resolve(settlement).then(onSettled, onSettled);
                };
              }}
              onFocusOwner={(trigger) => {
                if (pendingAddInFlight.current > 0 && trigger) {
                  pendingAddTrigger.current = trigger;
                }
              }}
              onDismiss={(reason) => {
                pendingAddUnbound.current = false;
                if (reason === 'outside-pointer' || reason === 'tab') {
                  pendingAddTrigger.current = null;
                }
                if (pendingAddInFlight.current === 0) {
                  pendingAddSettled.current = false;
                  pendingAddTrigger.current = null;
                }
              }}
            />
          ) : null}
          <TimelineActions advanced busy={props.busy} />
        </>
      )}
    </fieldset>
  );
}

/** Focus commands use the latest committed receiver; each tool group has scalar inputs. */
function ReviewFocusToolControl({
  graphics = false,
  tool,
  busy,
}: {
  graphics?: boolean;
  tool: NonNullable<ToolbarProps['focusTool']>;
  busy: boolean;
}) {
  const receiver = useRef(tool.onToggle);
  useLayoutEffect(() => {
    receiver.current = tool.onToggle;
  }, [tool.onToggle]);
  const onToggle = useCallback((type: ReviewFocusType) => receiver.current(type), []);
  return (
    <ReviewFocusToolPresentation
      graphics={graphics}
      busy={busy}
      activeType={tool.active ? (tool.type ?? 'zoom') : null}
      hint={tool.hint}
      zoomAvailable={!graphics && (tool.availableFor?.('zoom') ?? tool.available)}
      spotlightAvailable={graphics && (tool.availableFor?.('spotlight') ?? tool.available)}
      lensAvailable={!graphics && (tool.availableFor?.('lens') ?? tool.available)}
      spatialAvailable={!graphics && (tool.availableFor?.('3d') ?? tool.available)}
      borderAvailable={graphics && (tool.availableFor?.('border') ?? tool.available)}
      onToggle={onToggle}
    />
  );
}

const focusOptions = [
  {
    type: 'zoom',
    available: 'zoomAvailable',
    label: 'gallery.videoReview.zoomRegionLabel',
    icon: ZoomIn,
  },
  {
    type: 'lens',
    available: 'lensAvailable',
    label: 'gallery.videoReview.focusLens',
    icon: ScanSearch,
  },
  { type: '3d', available: 'spatialAvailable', label: 'gallery.videoReview.focus3d', icon: Box },
  {
    type: 'border',
    available: 'borderAvailable',
    label: 'gallery.videoReview.focusBorder',
    icon: RectangleHorizontal,
  },
  {
    type: 'spotlight',
    available: 'spotlightAvailable',
    label: 'gallery.videoReview.focusSpotlight',
    icon: ScanEye,
  },
] as const;

const ReviewFocusToolPresentation = memo(function ReviewFocusToolPresentation(props: {
  graphics: boolean;
  busy: boolean;
  activeType: ReviewFocusType | null;
  hint: string | undefined;
  zoomAvailable: boolean;
  spotlightAvailable: boolean;
  lensAvailable: boolean;
  spatialAvailable: boolean;
  borderAvailable: boolean;
  onToggle(type: ReviewFocusType): void;
}) {
  useAppLocale();
  return (
    <div className="flex shrink-0 items-center gap-0.5" data-ui="gallery.videoReview.focusTools">
      {focusOptions
        .filter(
          ({ type }) =>
            reviewFocusTypeTrack(type) === (props.graphics ? 'annotationEffects' : 'zoom')
        )
        .map(({ type, available, label, icon: Icon }) => (
          <ReviewButton
            key={type}
            trackTool
            label={translate(label)}
            toolbarLabel={translate(label)}
            title={
              props[available] && !(props.busy && props.hint)
                ? translate(label)
                : (props.hint ?? translate('gallery.videoReview.placement_occupied'))
            }
            aria-pressed={props.activeType === type}
            className={plain}
            disabled={props.busy || !props[available]}
            onClick={() => props.onToggle(type)}
          >
            <Icon size={16} aria-hidden="true" />
          </ReviewButton>
        ))}
    </div>
  );
});

function LiftRegionTool({ tool, busy }: { tool: ReviewAnnotationTool; busy: boolean }) {
  if (!tool.addRegion) return null;
  const label = translate('gallery.videoReview.fragmentTool');
  return (
    <ReviewButton
      trackTool
      label={label}
      title={translate('gallery.videoReview.fragmentHint')}
      toolbarLabel={label}
      className={plain}
      disabled={busy || tool.pending || tool.textAvailable === false}
      onClick={(event) => {
        // The toolbar button is disabled during the write. Keep shortcuts on the timeline.
        reviewTimelineShortcutTarget(event.currentTarget)
          ?.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')
          ?.focus({ preventScroll: true });
        tool.addRegion?.();
      }}
    >
      <Scan size={16} aria-hidden />
    </ReviewButton>
  );
}

function ReviewAnnotationToolControl(props: {
  canvasGraphics: boolean;
  focus: ToolbarProps['focusTool'];
  tool: ReviewAnnotationTool;
  busy: boolean;
}) {
  const { tool, busy } = props;
  const label = translate('gallery.videoReview.annotationEffectsAdd');
  const loading = tool.pending || tool.phase === 'loading';
  const kinds: readonly GraphicTool[] = props.canvasGraphics
    ? graphicKinds
    : [...graphicKinds, 'blur', 'cover'];
  const shapes = kinds.map((value) => ({
    value,
    label: graphicName(value),
    disabled:
      (isPrivacyTool(value)
        ? (tool.privacyAvailable ?? tool.textAvailable)
        : tool.textAvailable) === false,
  }));
  return (
    <div className="flex items-center gap-0.5">
      {tool.addText && (
        <ReviewButton
          trackTool
          label={translate('gallery.videoReview.annotationTextAdd')}
          toolbarLabel={translate('gallery.videoReview.annotationTextAdd')}
          className={plain}
          disabled={busy || tool.pending || tool.textAvailable === false}
          onClick={tool.addText}
        >
          <Type size={16} aria-hidden />
        </ReviewButton>
      )}
      {tool.addShape && (
        <ReviewPresetField
          label={translate('gallery.videoReview.shapeType')}
          value={null}
          options={shapes}
          disabled={busy || tool.pending || shapes.every((option) => option.disabled)}
          onChange={({ value }) => tool.addShape?.(value)}
          renderPreview={({ value }) => {
            const Icon = graphicIcons[value];
            return <Icon size={22} aria-hidden />;
          }}
          renderTrigger={(trigger) => (
            <ReviewButton
              {...trigger}
              trackTool
              label={translate('gallery.videoReview.shapeAdd')}
              toolbarLabel={translate('gallery.videoReview.shapeType')}
              className={plain}
            >
              <Shapes size={16} aria-hidden />
              <ChevronRight
                size={12}
                aria-hidden
                className="order-last [[data-caption-hidden]_&]:hidden"
              />
            </ReviewButton>
          )}
        />
      )}
      {props.focus && <ReviewFocusToolControl graphics tool={props.focus} busy={busy} />}
      <LiftRegionTool tool={tool} busy={busy} />
      <ReviewPresetField
        label={label}
        title={translate('gallery.videoReview.annotationEffectsChoose')}
        value={null}
        options={tool.options}
        disabled={busy || tool.pending || tool.phase !== 'ready'}
        onOpen={tool.onToggle}
        onDismiss={tool.onDismiss}
        cancellation={tool.cancellation}
        onChange={({ value }) => tool.onChoose(value)}
        PreviewProvider={EffectCatalogPreviewProvider}
        renderTrigger={(trigger) => (
          <ReviewButton
            {...trigger}
            trackTool
            disabled={trigger.disabled || tool.available === false}
            data-ui="gallery.videoReview.annotationType"
            label={label}
            title={tool.hint ?? label}
            aria-busy={loading}
            toolbarLabel={label}
            className={plain}
          >
            {loading ? (
              <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden />
            ) : (
              <Sparkles size={16} aria-hidden />
            )}
            <ChevronRight
              size={12}
              aria-hidden
              className="order-last [[data-caption-hidden]_&]:hidden"
            />
          </ReviewButton>
        )}
        renderPreview={({ preview }) => (
          <span className="review-preset-sample review-preset-annotation" aria-hidden>
            <Sparkles size={22} />
            {preview && <EffectCatalogPreview {...preview} expanded />}
          </span>
        )}
      />
    </div>
  );
}

function AnnotationCatalogFeedback({ tool, busy }: { tool: ReviewAnnotationTool; busy: boolean }) {
  const failed = tool.phase === 'failed';
  const empty = tool.phase === 'ready' && !tool.options.length;
  return (
    <>
      {tool.pending || tool.phase === 'loading' ? (
        <span role="status" className="sr-only !m-0">
          {translate(
            tool.pending
              ? 'gallery.videoReview.annotationEffectsAdding'
              : 'gallery.videoReview.annotationEffectsLoading'
          )}
        </span>
      ) : null}
      {failed || empty ? (
        <ReviewIssue
          id="annotationCatalog"
          tone={failed ? 'error' : 'warning'}
          actions={
            <ReviewButton
              label={translate('gallery.videoReview.retry')}
              className={reviewTextButtonClassName}
              disabled={busy || tool.pending}
              onClick={() => tool.onReload()}
            />
          }
        >
          {translate(
            failed
              ? 'gallery.videoReview.annotationEffectsCatalogFailed'
              : 'gallery.videoReview.annotationEffectsCatalogEmpty'
          )}
        </ReviewIssue>
      ) : null}
    </>
  );
}

function TrackToolHint({
  track,
  locked,
  available,
}: {
  track: QuickEditTrack | null;
  locked?: boolean;
  available?: boolean | undefined;
}) {
  const Icon = locked ? LockKeyhole : Info;
  const label = translate(
    locked
      ? 'gallery.videoReview.trackEditBlocked'
      : track === null
        ? 'gallery.videoReview.noTrackSelected'
        : available === false
          ? 'gallery.videoReview.noTrackActions'
          : 'gallery.videoReview.trackActionsHint'
  );
  return (
    <span
      data-ui="gallery.videoReview.trackToolHint"
      className="grid size-8 place-items-center text-[var(--sniptale-color-text-secondary)]"
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={16} aria-hidden />
    </span>
  );
}

/** Explicit inspector destinations share the timeline utility strip in either mode. */
export function ReviewInspectorToolbarNavigation(props: {
  navigation: Pick<ReviewInspectorNavigation, 'shown' | 'setSection'>;
  advanced: boolean;
  busy: boolean;
}) {
  const navigation = props.navigation;
  const value = useReviewInbox();
  const structure = useContext(StructureOpen);
  if (structure !== undefined) return null;
  const jobs = value?.session.getSnapshot().snapshot.workspace.advanced.ui.review?.jobs;
  const waiting = jobs?.some((item) => item.state === 'question');
  return (
    <>
      <ReviewButton
        label={
          value?.connection ? reviewAgentHint(value) : translate('gallery.videoReview.comments')
        }
        toolbarLabel={translate('gallery.videoReview.comments')}
        toolbarPriority={3}
        className={reviewIconButtonClassName}
        aria-pressed={navigation.shown === 'comments'}
        disabled={props.busy}
        onClick={() => navigation.setSection('comments')}
      >
        {value?.connection ? (
          <span
            className="review-bot"
            data-working={jobs?.some((item) => item.state === 'working')}
            data-question={waiting && navigation.shown !== 'comments'}
          >
            <Bot size={16} aria-hidden="true" />
          </span>
        ) : (
          <CircleCheck size={16} aria-hidden="true" />
        )}
      </ReviewButton>
    </>
  );
}

/** Volume range admission and its gain choice are one original-audio operation. */
function ReviewOriginalAudioTool({
  props,
  editor,
  busy,
}: {
  props: Pick<
    ToolbarProps,
    | 'editing'
    | 'rulerRange'
    | 'edits'
    | 'advanced'
    | 'selection'
    | 'selectedObject'
    | 'originalInsertionRange'
    | 'onAddOriginal'
  >;
  editor: ReturnType<typeof useReviewAudio>;
  busy: boolean;
  admit: ReviewBeforeAction;
}) {
  const controls = useContext(SequenceControlsContext);
  const sourceAudioReady = controls
    ? !!editor.sequenceAudio && !editor.sequenceAudio.track.locked
    : !!props.editing.exporter.index?.audioCodec;
  const audioRange = props.originalInsertionRange ?? props.rulerRange;
  const volumeIssue =
    audioRange && editor
      ? reviewOriginalAudioPlacementIssue({
          range: audioRange,
          edits: props.edits,
          available:
            !!props.originalInsertionRange && editor.canAddOriginal(props.originalInsertionRange),
          ranges: props.advanced.audio.original.ranges,
        })
      : null;
  const volumeHint = !sourceAudioReady
    ? translate('gallery.videoReview.originalAudioUnavailable')
    : volumeIssue
      ? translate(`gallery.videoReview.placement_${volumeIssue}`)
      : undefined;
  return (
    <ReviewToolGroup
      active={editor.originalTool && sourceAudioReady}
      label={translate('gallery.videoReview.volume')}
    >
      <ReviewButton
        trackTool
        label={translate('gallery.videoReview.originalAudioRange')}
        toolbarLabel={translate('gallery.videoReview.volume')}
        title={volumeHint ?? translate('gallery.videoReview.originalAudioRange')}
        className={plain}
        disabled={busy || !sourceAudioReady || !!volumeHint || !props.originalInsertionRange}
        onClick={() => props.onAddOriginal?.()}
      >
        <Volume2 size={16} aria-hidden="true" />
      </ReviewButton>
    </ReviewToolGroup>
  );
}
