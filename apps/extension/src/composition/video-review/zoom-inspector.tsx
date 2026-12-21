import { FocusSpeedControl, type SpeedInterval } from '../../ui/key-speed';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { SpatialMotionFields } from '../../ui/focus-appearance/spatial';
import { BorderAppearanceFields } from '../../ui/focus-appearance/border';
import { ReviewCameraFollowSettings } from './cursor-path-editor';
import {
  resolveCameraFollowPolicy,
  type CameraFollowSettings,
} from '../../features/video/project/camera/cursor-policy';
import { cameraPresetKeys } from '../../features/video/project/motion/virtual-camera';
import {
  CameraFields,
  CameraPresetField,
  computeCameraPoseDiff,
  type CameraPoseDiff,
  type CameraPoseFieldId,
} from '../../ui/focus-appearance/camera-fields';
import { ReviewSpatialInspector, type ReviewSpatialPreciseReveal } from './spatial-inspector';
import {
  CameraCompositionControls,
  CameraFollowTargetControls,
} from '../../ui/camera-composition-controls';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  DEFAULT_CURSOR_COMPOSITION,
} from '../../features/video/project/motion/spatial';
import {
  blurStrength,
  defaultMotionBlur,
  type MotionBlurSetting,
} from '../../features/video/project/motion/blur';
import {
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ReviewSpatialToolContext } from './spatial-controls';
import type { SpatialTool } from './spatial-gesture';
import { ReviewIntervalMap } from './interval-timing';
import {
  ReviewPlaybackPresentationClockContext,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import { reviewFocusSourceRange } from '../../features/video/review/focus-edits';
import {
  reviewInspectorActions,
  ReviewInspectorSections,
  ReviewInspectorColumns,
} from './inspector-sections';
import { quickEditFocusType } from '../../features/video/review/advanced/focus-layout';
import { ReviewBorderAnimation, type BorderAnimationPhase } from './border-inspector';
import {
  SpotlightAppearanceFields,
  SpotlightRevealFields,
  type SpotlightAppearancePatch,
} from '../../ui/focus-appearance/spotlight';
import type { ReactNode } from 'react';
import {
  DraftNumericRow as ReviewNumberRow,
  PreviewNumericRow as ReviewPreviewNumberRow,
} from '../../ui/compact-inspector-controls/numeric-preview';
import { translate } from '../../platform/i18n';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import type {
  QuickEditZoomLinkEasing,
  QuickEditZoomRegion,
  QuickEditZoomTransition,
} from '../../features/video/review/advanced/types';
import {
  fitQuickEditZoomTransitions,
  type QuickEditZoomRegionPatch,
} from '../../features/video/review/advanced/zoom';
import {
  Link2,
  ChevronLeft,
  ChevronRight,
  Diamond,
  Trash2,
  Copy,
  CornerDownRight,
  RotateCcw,
  Scan,
  Waves,
  Waypoints,
} from 'lucide-react';
import { SegmentedRow, ToggleField } from '../../ui/compact-inspector-controls';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import {
  recoverUnreachableFocusKey,
  type QuickEditFocusKeyEasing,
} from '../../features/video/review/advanced/focus-keyframes';
import {
  ReviewFocusKeyTransitionControl,
  ReviewFocusPointsSection,
  projectFocusOverviewKeys,
  resolveEditableFocusTarget,
  resolveFocusOverviewKeyNavigation,
} from './focus-keyframe-panel';
import { InspectorKeyframePanel } from './inspector-keyframe-panel';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { focusKeyBoundaryKind, resolveFocusKeyLabel } from './keyframe-markers';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import {
  ReviewButton,
  ReviewInterval,
  ReviewDetails,
  reviewTimeLabel,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
  reviewDeleteButtonClassName,
} from './controls';

const subscribeEmptyClock = () => () => {};

function readAcceptedResultTime(clock: ReviewPlaybackPresentationClock | null): number | null {
  if (!clock || !clock.readResult) return null;
  const resultTime = clock.readResult();
  return resultTime !== null && Number.isFinite(resultTime) ? resultTime : null;
}

/** Subscribes to the accepted result clock only for 3D Keys overview when no key is selected. */
function ReviewCameraOverviewKeyframePanel(props: {
  region: QuickEditZoomRegion;
  segments: Parameters<typeof projectFocusOverviewKeys>[1];
  hasKeys: boolean;
  busy?: boolean | undefined;
  canAddKey?: boolean | undefined;
  onSelectKey?: ((keyId: string) => void) | undefined;
  onAddKey?: (() => void) | undefined;
}) {
  const { region, segments } = props;
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const subscribe = useCallback(
    (listener: () => void) => (clock ? clock.subscribe(listener) : subscribeEmptyClock()),
    [clock]
  );
  const getSnapshot = useCallback(() => readAcceptedResultTime(clock), [clock]);
  const currentResultTime = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const projectedKeys = useMemo(
    () => projectFocusOverviewKeys(region, segments),
    [region, segments]
  );
  const { prevKey, nextKey } = resolveFocusOverviewKeyNavigation(projectedKeys, currentResultTime);
  const timeText = currentResultTime === null ? '—' : reviewTimeLabel(currentResultTime);
  return (
    <InspectorKeyframePanel
      timeText={timeText}
      primaryDataUi="gallery.videoReview.cameraPoseKey"
      deleteDataUi="gallery.videoReview.focusInspectorDeleteKey"
      onKey={false}
      hasKeys={props.hasKeys}
      canPrevious={Boolean(prevKey && props.onSelectKey)}
      onPrevious={prevKey && props.onSelectKey ? () => props.onSelectKey!(prevKey.id) : undefined}
      canNext={Boolean(nextKey && props.onSelectKey)}
      onNext={nextKey && props.onSelectKey ? () => props.onSelectKey!(nextKey.id) : undefined}
      canAdd={!props.busy && Boolean(props.canAddKey) && Boolean(props.onAddKey)}
      onAdd={props.onAddKey}
      showDelete={false}
      canDelete={false}
      scope={{
        kind: 'fixed',
        label: translate('gallery.videoReview.keyframeScope'),
        value: translate('gallery.videoReview.keyframeWholePose'),
      }}
      contentsLabel={translate('gallery.videoReview.keyframeContents')}
      contentsEmptyText={translate('gallery.videoReview.keyframeNoKeys')}
    />
  );
}

const focusCurveLabels: Record<QuickEditZoomTransition['type'], Parameters<typeof translate>[0]> = {
  none: 'gallery.videoReview.focusCurveNone',
  linear: 'gallery.videoReview.focusCurveLinear',
  'ease-in-out': 'gallery.videoReview.transitionSmooth',
};

/** One transition phase: direct segments for the curve plus a duration row in seconds. */
function ZoomTransitionSection(props: {
  label: string;
  disclosureLabel?: string | undefined;
  level?: 'section' | 'group' | undefined;
  preferenceId: string;
  value: QuickEditZoomTransition;
  max: number;
  onChange(next: QuickEditZoomTransition): void;
  onPreview?(next: QuickEditZoomTransition | null): void;
  previewValue?: QuickEditZoomTransition | undefined;
  children?: ReactNode;
}) {
  return (
    <ReviewDetails
      label={props.disclosureLabel ?? props.label}
      level={props.level ?? 'group'}
      preferenceId={props.preferenceId}
      initiallyOpen
    >
      <fieldset
        aria-label={props.label}
        className="review-inspector-phase min-w-0 sniptale-parameter-stack"
      >
        {props.children}
        <SegmentedRow<QuickEditZoomTransition['type']>
          columns={3}
          ariaLabel={translate('gallery.videoReview.focusCurveType')}
          label={translate('gallery.videoReview.focusCurveType')}
          value={props.value.type}
          options={(['none', 'linear', 'ease-in-out'] as const).map((type) => ({
            value: type,
            label: translate(focusCurveLabels[type]),
          }))}
          onChange={(type) => props.onChange({ ...props.value, type })}
        />
        <ReviewPreviewNumberRow
          label={translate('gallery.videoReview.focusPhaseDuration')}
          unit="s"
          min={0}
          max={props.max}
          step={0.1}
          precision={2}
          scrubEnabled={false}
          stepperPlacement="sides"
          disabled={props.value.type === 'none'}
          value={props.value.duration}
          previewValue={props.previewValue?.duration}
          onPreview={(duration) =>
            props.onPreview?.(duration === null ? null : { ...props.value, duration })
          }
          onChange={(duration) => props.onChange({ ...props.value, duration })}
        />
      </fieldset>
    </ReviewDetails>
  );
}

/** Inspector form for the selected zoom region; edits clamp into the persisted contract. */
export function ReviewZoomInspector(props: {
  connections?: PhaseLinks;
  region: QuickEditZoomRegion;
  selectedKeyId?: string | null | undefined;
  busy?: boolean | undefined;
  canAddKey?: boolean | undefined;
  onSelectKey?(keyId: string): void;
  onClearKey?: (() => void) | undefined;
  onAddKey?(): void;
  onAddKeyAtPhase?: ((phase: number) => void) | undefined;
  onDeleteKey?(keyId: string): void;
  onRecoverKey?(keyId: string): void;
  speedGraph?: { show(interval: SpeedInterval): () => void } | undefined;
  onChangeKeySpeed?(keyId: string, speed: SpeedInterval['speed']): void;
  onChangeKeyTransition?(keyId: string, transition: QuickEditFocusKeyEasing): void;
  onChangeKeyMotionBlur?(keyId: string, motionBlur: MotionBlurSetting): void;
  spatialTool?: SpatialTool | undefined;
  onSpatialToolChange?(tool: SpatialTool): void;
  cameraFollowDefaults?: CameraFollowSettings | undefined;
  cursorPath?: CursorFocusPath | undefined;
  cursorAvailable?: boolean | undefined;
  cursorPending?: boolean | undefined;
  spatialPreview?: QuickEditZoomRegion;
  conflictSuppressed?: boolean;
  onPreview?(patch: QuickEditZoomRegionPatch | null): void;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onReset(): void;
  onDelete(): void;
  onDuplicate?: (() => void) | undefined;
  preview?: ReactNode;
}) {
  const { region, onChange } = props;
  const zoom = !region.border && !region.spotlight && region.effect !== '3d';
  const hasKeys = Boolean(region.keys?.length);
  const [localTool, setLocalTool] = useState<SpatialTool>(
    region.effect === '3d' ? 'tilt' : 'position'
  );
  const [depthPreciseReveal, setDepthPreciseReveal] = useState<ReviewSpatialPreciseReveal | null>(
    null
  );
  const depthPreciseRevealSeqRef = useRef(0);
  const handleDepthPreciseRevealHandled = useCallback((seq: number) => {
    setDepthPreciseReveal((current) => (current?.seq === seq ? null : current));
  }, []);
  const [cameraRevealRequest, setCameraRevealRequest] = useState<{
    field: CameraPoseFieldId;
    seq: number;
  } | null>(null);
  const tool = props.spatialTool ?? localTool;
  const onTool = props.onSpatialToolChange ?? setLocalTool;
  const handleRevealCameraField = useCallback(
    (field: CameraPoseFieldId) => {
      setCameraRevealRequest((current) => ({ field, seq: (current?.seq ?? 0) + 1 }));
      if (field === 'rotateX' || field === 'rotateY') {
        if (tool !== 'tilt') onTool('tilt');
        return;
      }
      if (field === 'rotateZ') {
        if (tool !== 'rotation') onTool('rotation');
        return;
      }
      if (field === 'depthX' || field === 'depthY' || field === 'depthWidth') {
        const preciseField = field === 'depthX' ? 'x' : field === 'depthY' ? 'y' : 'width';
        const seq = ++depthPreciseRevealSeqRef.current;
        setDepthPreciseReveal({ field: preciseField, seq });
      }
    },
    [tool, onTool]
  );
  const pointsListRef = useRef<HTMLDivElement>(null);
  const lastSelectedKeyIdRef = useRef<string | null>(null);
  const overviewHeadingId = useId();
  const settingsHeadingId = `${overviewHeadingId}-properties`;
  const trajectoryHeadingId = `${overviewHeadingId}-trajectory`;
  const animationHeadingId = `${overviewHeadingId}-animation`;
  const map = useContext(ReviewIntervalMap);
  const target = resolveEditableFocusTarget(region, props.selectedKeyId, map ?? undefined);
  if (target.selectedKey) lastSelectedKeyIdRef.current = target.selectedKey.id;
  const restorePointFocus = useCallback(() => {
    const id = lastSelectedKeyIdRef.current;
    if (!id || !pointsListRef.current) return null;
    return (
      [...pointsListRef.current.querySelectorAll<HTMLElement>('[data-focus-key-row]')].find(
        (node) => node.dataset['focusKeyRow'] === id
      ) ?? null
    );
  }, []);
  const previewTarget = resolveEditableFocusTarget(
    props.spatialPreview ?? region,
    props.selectedKeyId,
    map ?? undefined
  );
  const changeTarget = (patch: QuickEditZoomRegionPatch) => {
    const adapted = target.toRegionPatch(patch);
    if (adapted) onChange(adapted);
  };
  const previewTargetPatch = props.onPreview
    ? (patch: QuickEditZoomRegionPatch | null) => {
        if (patch === null) {
          props.onPreview?.(null);
          return;
        }
        const adapted = target.toRegionPatch(patch);
        if (adapted) props.onPreview?.(adapted);
      }
    : undefined;
  const sourceRange = region.sourceAnchor ?? (map ? reviewFocusSourceRange(region, map) : null);
  const following = region.followCursor ?? props.cursorPath?.mode === 'follow';
  const cursorAvailable =
    props.cursorAvailable ??
    props.cursorPath?.segments.some(
      (segment) =>
        segment.keys.length > 0 &&
        segment.end >= (sourceRange?.start ?? region.start) &&
        segment.start <= (sourceRange?.end ?? region.end)
    ) ??
    false;
  const keys = region.keys ?? [];
  const hasAuthoredStart = keys.some((key) => focusKeyBoundaryKind(key) === 'start');
  const hasAuthoredEnd = keys.some((key) => focusKeyBoundaryKind(key) === 'end');
  const prevKey = target.selectedIndex > 0 ? region.keys?.[target.selectedIndex - 1] : undefined;
  const nextFocusKey =
    target.selectedKey && !target.isTerminal ? region.keys?.[target.selectedIndex + 1] : undefined;
  const selectedKey = target.selectedKey;
  const selectedBoundary = selectedKey ? focusKeyBoundaryKind(selectedKey) : null;
  const hasOutgoingSegment =
    selectedKey !== null &&
    !target.isTerminal &&
    selectedBoundary !== 'end' &&
    nextFocusKey !== undefined;
  const keyTransitionControl =
    hasOutgoingSegment && props.onChangeKeyTransition ? (
      <ReviewFocusKeyTransitionControl
        selectedKey={selectedKey}
        onChange={(transition) => props.onChangeKeyTransition?.(selectedKey.id, transition)}
      />
    ) : null;
  const keyMotionBlurControl =
    hasOutgoingSegment && zoom && selectedKey.family === 'zoom' && props.onChangeKeyMotionBlur ? (
      <ReviewMotionBlurSettings
        phase="key"
        value={selectedKey.motionBlur}
        disabled={selectedKey.transition === 'hold'}
        onChange={(motionBlur) => props.onChangeKeyMotionBlur?.(selectedKey.id, motionBlur)}
      />
    ) : null;
  const canRecoverSelectedKey =
    target.unreachable &&
    target.selectedKey !== null &&
    focusKeyBoundaryKind(target.selectedKey) === null &&
    Boolean(props.onRecoverKey) &&
    recoverUnreachableFocusKey(region, target.selectedKey.id, map ?? undefined) !== null;
  const followControls = (
    <CameraFollowTargetControls
      following={following}
      cursorAvailable={cursorAvailable}
      cursorPending={props.cursorPending}
      onChange={(followCursor) =>
        onChange({
          followCursor,
          ...(followCursor && !region.cursorComposition
            ? {
                cursorComposition: { ...DEFAULT_CURSOR_COMPOSITION, mode: 'off' },
              }
            : {}),
        })
      }
    />
  );
  const cameraFollowPolicyDetails = following ? (
    <ReviewDetails
      preferenceId="gallery.videoReview.cameraFollowPolicy"
      label={translate('videoEditor.sidebar.inspectorMoreDetails')}
    >
      <ReviewCameraFollowSettings
        settings={
          resolveCameraFollowPolicy({
            legacySensitivity: props.cursorPath?.sensitivity ?? 0.5,
            ...(props.cameraFollowDefaults ? { defaults: props.cameraFollowDefaults } : {}),
            ...(region.cameraFollow ? { override: region.cameraFollow } : {}),
          }).settings
        }
        inherited={!region.cameraFollow}
        legacySensitivity={props.cursorPath?.sensitivity ?? 0.5}
        onChange={(cameraFollow) => onChange({ cameraFollow })}
        onReset={() => onChange({ cameraFollow: null })}
      />
    </ReviewDetails>
  ) : null;
  const effectiveCursorComposition = cursorAvailable
    ? region.cursorComposition
    : {
        ...(region.cursorComposition ?? DEFAULT_CURSOR_COMPOSITION),
        mode: 'off' as const,
      };
  const cursorCompositionControls = (
    <div className="sniptale-parameter-stack" aria-busy={props.cursorPending}>
      <fieldset
        disabled={!cursorAvailable}
        className="min-w-0 sniptale-parameter-stack disabled:opacity-60"
      >
        <CameraCompositionControls
          value={effectiveCursorComposition}
          previewValue={cursorAvailable ? props.spatialPreview?.cursorComposition : undefined}
          onChange={(cursorComposition) => {
            if (cursorAvailable) onChange({ cursorComposition });
          }}
          onPreview={(cursorComposition) => {
            if (cursorAvailable)
              props.onPreview?.(cursorComposition ? { cursorComposition } : null);
          }}
        />
      </fieldset>
      {!cursorAvailable && !props.cursorPending ? (
        <p
          role="status"
          data-ui="camera.cursorStatus"
          className="min-w-0 px-2 text-xs/4 text-[var(--sniptale-color-text-muted)] [overflow-wrap:anywhere]"
        >
          {translate('videoEditor.sidebar.cursorFocusUnavailable')}
        </p>
      ) : null}
    </div>
  );
  const bindingField = (
    <InspectorTimingBindingField
      kind="focus"
      itemId={region.id}
      disabled={props.busy || !!region.dormant}
      value={region.binding ?? 'recording'}
      onChange={(binding) => onChange({ binding })}
    />
  );
  const followingComposition =
    region.effect === '3d' &&
    Boolean(cursorAvailable) &&
    !!region.cursorComposition?.mode &&
    region.cursorComposition.mode !== 'off';
  const cameraControlMode: 'manual' | 'cursor' | 'motion' = followingComposition
    ? 'cursor'
    : region.spatialMotion?.enabled
      ? 'motion'
      : 'manual';
  const handleCameraControlMode = (nextMode: 'manual' | 'cursor' | 'motion') => {
    if (nextMode === cameraControlMode) return;
    if (nextMode === 'manual') {
      onChange({
        ...(region.cursorComposition && region.cursorComposition.mode !== 'off'
          ? { cursorComposition: { ...region.cursorComposition, mode: 'off' } }
          : {}),
        ...(region.spatialMotion?.enabled
          ? { spatialMotion: { ...region.spatialMotion, enabled: false } }
          : {}),
      });
      return;
    }
    if (nextMode === 'cursor') {
      if (!cursorAvailable) return;
      const baseComposition = region.cursorComposition ?? DEFAULT_CURSOR_COMPOSITION;
      const targetMode = baseComposition.mode !== 'off' ? baseComposition.mode : 'orbit';
      onChange({
        cursorComposition: { ...baseComposition, mode: targetMode },
        ...(region.spatialMotion?.enabled
          ? { spatialMotion: { ...region.spatialMotion, enabled: false } }
          : {}),
      });
      return;
    }
    const basePose = region.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
    const nextMotion = region.spatialMotion
      ? { ...region.spatialMotion, enabled: true }
      : {
          enabled: true,
          end: { ...basePose, rotateY: -basePose.rotateY || -18 },
          easing: 'ease-in-out' as const,
        };
    onChange({
      ...(region.cursorComposition && region.cursorComposition.mode !== 'off'
        ? { cursorComposition: { ...region.cursorComposition, mode: 'off' } }
        : {}),
      spatialMotion: nextMotion,
    });
  };
  const cursorModeSummary = translate(
    effectiveCursorComposition?.mode === 'orbit'
      ? 'editor.scene.cameraCompositionOrbit'
      : effectiveCursorComposition?.mode === 'left'
        ? 'editor.scene.cameraCompositionLeft'
        : effectiveCursorComposition?.mode === 'right'
          ? 'editor.scene.cameraCompositionRight'
          : 'editor.scene.cameraCompositionOff'
  );
  const cameraMotionSummary =
    cameraControlMode === 'cursor'
      ? cursorModeSummary
      : cameraControlMode === 'motion'
        ? translate('gallery.videoReview.cameraControlAutoMotion')
        : translate('gallery.videoReview.cameraControlManual');
  const activeDepth = target.editableRegion.depthOfField;
  const depthModeSummary = translate(
    activeDepth?.enabled
      ? activeDepth.mode === 'depth'
        ? 'gallery.videoReview.depthModeDepth'
        : 'gallery.videoReview.depthModeArea'
      : 'gallery.videoReview.depthModeOff'
  );
  const selectedCameraPoseDiff: CameraPoseDiff | undefined =
    region.effect === '3d' && selectedKey?.family === '3d'
      ? computeCameraPoseDiff(
          selectedKey,
          prevKey?.family === '3d' ? prevKey : null,
          target.selectedIndex === 0
        )
      : undefined;
  const selectedKeyLabel = selectedKey
    ? resolveFocusKeyLabel(region, selectedKey, target.selectedIndex)
    : undefined;
  const selectedKeyTimeText = selectedKey
    ? target.unreachable || target.presentedTime === null
      ? translate('gallery.videoReview.focusKeyHidden')
      : reviewTimeLabel(target.presentedTime)
    : '—';
  const cameraKeyframePanel =
    region.effect === '3d' ? (
      <ReviewCameraOverviewKeyframePanel
        region={region}
        segments={map ?? undefined}
        hasKeys={hasKeys}
        busy={props.busy}
        canAddKey={props.canAddKey}
        onSelectKey={props.onSelectKey}
        onAddKey={props.onAddKey}
      />
    ) : null;
  const cameraSelectedKeyHeader =
    region.effect === '3d' && selectedKey ? (
      <section
        className="review-camera-key-header"
        data-ui="gallery.videoReview.keyframePanel"
        data-camera-key-header="true"
        aria-label={selectedKeyLabel}
      >
        <div className="review-keyframe-toolbar" data-ui="gallery.videoReview.keyframeToolbar">
          <div className="review-keyframe-title-group">
            <span className="review-keyframe-title">{selectedKeyLabel}</span>
            <span className="review-keyframe-time" data-ui="gallery.videoReview.keyframeTime">
              {selectedKeyTimeText}
            </span>
          </div>
          <div
            className="review-keyframe-controls"
            role="group"
            aria-label={translate('gallery.videoReview.focusPoints')}
          >
            <ReviewButton
              data-keyframe-nav="prev"
              className={reviewIconButtonClassName}
              label={translate('gallery.videoReview.focusKeyPrev')}
              disabled={!prevKey || !props.onSelectKey}
              onClick={() => prevKey && props.onSelectKey?.(prevKey.id)}
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </ReviewButton>
            <ReviewButton
              data-ui="gallery.videoReview.cameraPoseKey"
              data-keyframe-action="primary"
              data-keyframe-state="on-key"
              className={reviewIconButtonClassName}
              label={translate('gallery.videoReview.focusAddKey')}
              aria-pressed
              aria-description={selectedKeyLabel}
              disabled={Boolean(props.busy) || !props.canAddKey || !props.onAddKey}
              onClick={() => props.onAddKey?.()}
            >
              <Diamond size={14} fill="currentColor" aria-hidden="true" />
            </ReviewButton>
            <ReviewButton
              data-keyframe-nav="next"
              className={reviewIconButtonClassName}
              label={translate('gallery.videoReview.focusKeyNext')}
              disabled={!nextFocusKey || !props.onSelectKey}
              onClick={() => nextFocusKey && props.onSelectKey?.(nextFocusKey.id)}
            >
              <ChevronRight size={15} aria-hidden="true" />
            </ReviewButton>
            {props.onDeleteKey && selectedBoundary === null ? (
              <ReviewButton
                data-ui="gallery.videoReview.focusInspectorDeleteKey"
                data-keyframe-action="delete"
                className={`${reviewIconButtonClassName} review-inspector-danger`}
                label={translate('gallery.videoReview.focusDeleteKey')}
                disabled={Boolean(props.busy)}
                onClick={() => props.onDeleteKey?.(selectedKey.id)}
              >
                <Trash2 size={14} aria-hidden="true" />
              </ReviewButton>
            ) : null}
          </div>
        </div>
        {selectedCameraPoseDiff && selectedCameraPoseDiff.summary.length > 0 ? (
          <div
            className="review-keyframe-chips"
            role="group"
            aria-label={translate('gallery.videoReview.keyframeContents')}
            data-ui="focus.camera.poseSummary"
            data-first-key={selectedCameraPoseDiff.isFirstKey ? 'true' : 'false'}
          >
            {selectedCameraPoseDiff.summary.map((item) => (
              <button
                key={item.id}
                type="button"
                className="review-keyframe-chip"
                title={`${item.label}: ${item.valueText}`}
                data-ui="focus.camera.changedField"
                data-camera-field={item.id}
                onClick={() => handleRevealCameraField(item.id)}
              >
                <span className="review-keyframe-chip-label">{item.label}</span>
                <span className="review-keyframe-chip-value">{item.valueText}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>
    ) : null;
  const cameraControlModeRow =
    region.effect === '3d' && !hasKeys ? (
      <div
        className="sniptale-parameter-stack"
        data-ui="gallery.videoReview.cameraControl"
        aria-busy={props.cursorPending}
      >
        <SegmentedRow<'manual' | 'cursor' | 'motion'>
          columns={3}
          ariaLabel={translate('gallery.videoReview.cameraControlMode')}
          value={cameraControlMode}
          options={[
            { value: 'manual', label: translate('gallery.videoReview.cameraControlManual') },
            {
              value: 'cursor',
              label: translate('gallery.videoReview.cameraControlCursor'),
              disabled: !cursorAvailable,
            },
            {
              value: 'motion',
              label: translate('gallery.videoReview.cameraControlAutoMotion'),
            },
          ]}
          onChange={handleCameraControlMode}
        />
        {!cursorAvailable && !props.cursorPending ? (
          <p
            role="status"
            data-ui="camera.cursorStatus"
            className="min-w-0 px-2 text-xs/4 text-[var(--sniptale-color-text-muted)] [overflow-wrap:anywhere]"
          >
            {translate('videoEditor.sidebar.cursorFocusUnavailable')}
          </p>
        ) : null}
      </div>
    ) : null;
  const cameraMotionControls =
    region.effect === '3d' && !hasKeys ? (
      cameraControlMode === 'cursor' ? (
        cursorCompositionControls
      ) : cameraControlMode === 'motion' ? (
        <div
          className="review-camera-animation-group sniptale-parameter-stack"
          data-ui="gallery.videoReview.cameraAnimation"
        >
          <SpatialMotionFields
            perspective={region.perspective}
            value={region.spatialMotion}
            onChange={(spatialMotion) => onChange({ spatialMotion })}
            onPreview={(spatialMotion) =>
              props.onPreview?.(spatialMotion ? { spatialMotion } : null)
            }
          />
        </div>
      ) : (
        <div
          className="review-camera-animation-group sniptale-parameter-stack"
          data-ui="gallery.videoReview.cameraAnimation"
        >
          <CameraPresetField
            disabled={Boolean(props.busy) || !region.perspective}
            onPreset={(preset) => {
              if (region.perspective && !hasKeys)
                onChange({
                  keys: cameraPresetKeys(region.perspective, preset, region.depthOfField),
                });
            }}
          />
        </div>
      )
    ) : null;
  const settingsContent = (
    <div className="sniptale-parameter-stack">
      {bindingField}
      {zoom ? (
        <>
          {followControls}
          {cameraFollowPolicyDetails}
        </>
      ) : region.spotlight?.effect === 'magnify' ? (
        <CameraFollowTargetControls
          following={following}
          cursorAvailable={cursorAvailable}
          showUnavailableStatus={false}
          onChange={(followCursor) => onChange({ followCursor })}
        />
      ) : region.effect === '3d' ? (
        cursorCompositionControls
      ) : null}
    </div>
  );
  const fittedRegion = fitQuickEditZoomTransitions(region);
  const fittedPreviewRegion = props.spatialPreview
    ? fitQuickEditZoomTransitions(props.spatialPreview)
    : undefined;
  const animationLabel = translate('videoEditor.sidebar.inspectorGroupAnimation');
  const transitionLabel = translate('gallery.videoReview.focusKeyTransition');
  const animationContent = region.border ? (
    <ReviewBorderAnimation
      onPreview={props.onPreview}
      region={fittedRegion}
      previewRegion={fittedPreviewRegion}
      onChange={onChange}
    />
  ) : (
    <ReviewZoomAnimation
      connections={props.connections}
      region={region}
      previewRegion={props.spatialPreview}
      onPreview={props.onPreview}
      onChange={onChange}
    />
  );
  const allAnimationContent = region.border ? (
    <ReviewBorderAnimation
      onPreview={props.onPreview}
      region={fittedRegion}
      previewRegion={fittedPreviewRegion}
      standalone
      onChange={onChange}
    />
  ) : (
    <ReviewZoomAnimation
      connections={props.connections}
      region={region}
      previewRegion={props.spatialPreview}
      standalone
      onPreview={props.onPreview}
      onChange={onChange}
    />
  );
  const overviewZoomPhases: readonly ('enter' | 'exit')[] = [
    ...(!hasAuthoredStart ? (['enter'] as const) : []),
    ...(!hasAuthoredEnd ? (['exit'] as const) : []),
  ];
  const overviewBorderPhases: readonly BorderAnimationPhase[] = [
    ...(!hasAuthoredStart ? (['enter'] as const) : []),
    'hold',
    ...(!hasAuthoredEnd ? (['exit'] as const) : []),
  ];
  const keyedOverviewAnimation = region.border ? (
    <ReviewBorderAnimation
      onPreview={props.onPreview}
      region={fittedRegion}
      previewRegion={fittedPreviewRegion}
      phases={overviewBorderPhases}
      grouped
      onChange={onChange}
    />
  ) : overviewZoomPhases.length > 0 ? (
    <ReviewZoomAnimation
      connections={props.connections}
      region={region}
      previewRegion={props.spatialPreview}
      phases={overviewZoomPhases}
      grouped
      onPreview={props.onPreview}
      onChange={onChange}
    />
  ) : null;
  const drawerBoundaryAnimation =
    selectedBoundary === 'start' || selectedBoundary === 'end' ? (
      region.border ? (
        <ReviewBorderAnimation
          onPreview={props.onPreview}
          region={fittedRegion}
          previewRegion={fittedPreviewRegion}
          phases={[selectedBoundary === 'start' ? 'enter' : 'exit']}
          standalone
          onChange={onChange}
        />
      ) : (
        <ReviewZoomPhaseSection
          connections={props.connections}
          phase={selectedBoundary === 'start' ? 'enter' : 'exit'}
          region={region}
          previewRegion={props.spatialPreview}
          standalone
          onPreview={props.onPreview}
          onChange={onChange}
        />
      )
    ) : null;
  const drawerSegmentAnimation =
    keyTransitionControl || keyMotionBlurControl ? (
      <ReviewDetails
        level="section"
        preferenceId="gallery.videoReview.focusKeyTransition"
        label={`${animationLabel} · ${transitionLabel}`}
        initiallyOpen
      >
        <fieldset
          aria-label={transitionLabel}
          data-ui="gallery.videoReview.focusKeySegmentAnimation"
          className="review-inspector-phase min-w-0 sniptale-parameter-stack"
        >
          {keyTransitionControl}
          {hasOutgoingSegment &&
            region.keys &&
            props.speedGraph &&
            props.onChangeKeySpeed &&
            !props.busy && (
              <FocusSpeedControl
                key={selectedKey.id}
                keys={region.keys}
                index={target.selectedIndex}
                from={target.presentedTime}
                to={resolveQuickEditFocusKeyPresentedTime(
                  region,
                  nextFocusKey.at,
                  map ?? undefined
                )}
                show={props.speedGraph.show}
                onChange={(speed) => props.onChangeKeySpeed?.(selectedKey.id, speed)}
              />
            )}
          {keyMotionBlurControl}
        </fieldset>
      </ReviewDetails>
    ) : null;
  return (
    <ReviewSpatialToolContext.Provider
      value={{ tool, onTool, resetTarget: null, contextualToolbar: region.effect === '3d' }}
    >
      <div data-ui="gallery.videoReview.zoomInspector" className="min-w-0 space-y-3">
        <ReviewInterval
          start={sourceRange?.start ?? region.start}
          end={sourceRange?.end ?? region.end}
          timeBasis={sourceRange ? 'source' : 'result'}
        />
        {props.conflictSuppressed ? (
          <p
            role="status"
            data-ui="gallery.videoReview.focusConflict"
            className="rounded border border-[var(--sniptale-color-border-soft)]
              bg-[var(--sniptale-color-surface-hover)] p-2 text-xs text-[var(--sniptale-color-text-secondary)]"
          >
            {translate(
              region.effect === '3d'
                ? 'gallery.videoReview.focus3dConflict'
                : 'gallery.videoReview.focusOverlapConflict'
            )}
          </p>
        ) : null}
        {hasKeys ? (
          <>
            <ReviewInspectorSections
              sections={[
                {
                  id: 'points',
                  label: translate('gallery.videoReview.focusPoints'),
                  icon: Waypoints,
                  content: (
                    <div className="sniptale-parameter-stack">
                      <section
                        className="review-focus-overview-group sniptale-parameter-stack"
                        aria-labelledby={settingsHeadingId}
                      >
                        <h3 id={settingsHeadingId} className="review-focus-overview-heading">
                          {translate('gallery.videoReview.properties')}
                        </h3>
                        {settingsContent}
                      </section>
                      <section
                        className="review-focus-overview-group sniptale-parameter-stack"
                        aria-labelledby={trajectoryHeadingId}
                      >
                        <h3 id={trajectoryHeadingId} className="review-focus-overview-heading">
                          {translate('gallery.videoReview.focusTrajectory')}
                        </h3>
                        {region.effect === '3d' && !target.selectedKey ? cameraKeyframePanel : null}
                        <div ref={pointsListRef}>
                          <ReviewFocusPointsSection
                            region={region}
                            selectedKeyId={props.selectedKeyId}
                            segments={map ?? undefined}
                            canAddKey={props.canAddKey ?? false}
                            showAddAction={region.effect !== '3d'}
                            showSelectedActions={false}
                            listLabelledBy={trajectoryHeadingId}
                            onSelectKey={(keyId) => props.onSelectKey?.(keyId)}
                            onAddKey={() => props.onAddKey?.()}
                            onAddKeyAtPhase={props.onAddKeyAtPhase}
                            onDeleteKey={(keyId) => props.onDeleteKey?.(keyId)}
                            onRecoverKey={(keyId) => props.onRecoverKey?.(keyId)}
                          />
                        </div>
                      </section>
                      {keyedOverviewAnimation ? (
                        <section
                          data-ui="gallery.videoReview.focusOverviewAnimation"
                          className="review-focus-overview-group sniptale-parameter-stack"
                          aria-labelledby={animationHeadingId}
                        >
                          <h3 id={animationHeadingId} className="review-focus-overview-heading">
                            {animationLabel}
                          </h3>
                          {keyedOverviewAnimation}
                        </section>
                      ) : null}
                    </div>
                  ),
                },
                reviewInspectorActions(
                  <ReviewFocusActions
                    region={region}
                    showReset={false}
                    onReset={props.onReset}
                    onDelete={props.onDelete}
                    onDuplicate={props.onDuplicate}
                  />
                ),
              ]}
            />
            {target.selectedKey ? (
              <ReviewInspectorDetailDrawer
                key={region.id}
                title={resolveFocusKeyLabel(region, target.selectedKey, target.selectedIndex)}
                onBack={() => props.onClearKey?.()}
                {...(region.effect !== '3d' && prevKey && props.onSelectKey
                  ? { previous: () => props.onSelectKey!(prevKey.id) }
                  : {})}
                {...(region.effect !== '3d' && nextFocusKey && props.onSelectKey
                  ? { next: () => props.onSelectKey!(nextFocusKey.id) }
                  : {})}
                restoreFocus={restorePointFocus}
              >
                <fieldset
                  disabled={props.busy}
                  className="review-focus-point-form min-w-0 space-y-3"
                >
                  {target.unreachable ? (
                    <div
                      role="status"
                      data-ui="gallery.videoReview.focusKeyHiddenNotice"
                      className="review-inspector-notice space-y-2"
                    >
                      <p>{translate('gallery.videoReview.focusKeyHiddenNotice')}</p>
                      {canRecoverSelectedKey ? (
                        <ReviewButton
                          data-ui="gallery.videoReview.focusKeyRecover"
                          label={translate('gallery.videoReview.focusKeyRecover')}
                          className={`${reviewTextButtonClassName} !w-full justify-start`}
                          onClick={() => props.onRecoverKey?.(target.selectedKey!.id)}
                        >
                          <CornerDownRight size={14} aria-hidden="true" />
                          <span>{translate('gallery.videoReview.focusKeyRecover')}</span>
                        </ReviewButton>
                      ) : null}
                    </div>
                  ) : null}
                  {region.effect === '3d' ? cameraSelectedKeyHeader : null}
                  {zoom ? (
                    <ReviewFocusFraming preview={props.preview}>
                      <ReviewZoomPositionFields
                        region={target.editableRegion}
                        previewRegion={previewTarget.editableRegion}
                        tool={tool}
                        followCursor={following}
                        hasKeys
                        onChange={changeTarget}
                        onPreview={previewTargetPatch}
                      />
                    </ReviewFocusFraming>
                  ) : (
                    <ReviewFocusFraming
                      preview={
                        region.spotlight || region.border || region.effect === '3d'
                          ? undefined
                          : props.preview
                      }
                    >
                      <ReviewFocusParameters
                        region={target.editableRegion}
                        previewRegion={previewTarget.editableRegion}
                        tool={tool}
                        onTool={onTool}
                        followCursor={following}
                        cursorAvailable={cursorAvailable}
                        focusPreview={props.preview}
                        depthModeSummary={depthModeSummary}
                        cameraRevealRequest={cameraRevealRequest}
                        depthPreciseReveal={depthPreciseReveal}
                        onDepthPreciseRevealHandled={handleDepthPreciseRevealHandled}
                        onRevealCameraField={handleRevealCameraField}
                        onChange={changeTarget}
                        onPreview={previewTargetPatch}
                        onGlobalChange={onChange}
                        hasKeys
                      />
                    </ReviewFocusFraming>
                  )}
                  {drawerBoundaryAnimation}
                  {drawerSegmentAnimation}
                  <div className="sniptale-parameter-stack">
                    <ReviewButton
                      label={translate('gallery.videoReview.zoomResetPosition')}
                      className={`${reviewTextButtonClassName} !w-full justify-start`}
                      onClick={props.onReset}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      <span>{translate('gallery.videoReview.zoomResetPosition')}</span>
                    </ReviewButton>
                    {region.effect !== '3d' && props.onDeleteKey && selectedBoundary === null ? (
                      <ReviewButton
                        data-ui="gallery.videoReview.focusInspectorDeleteKey"
                        label={translate('gallery.videoReview.focusDeleteKey')}
                        className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                        onClick={() => props.onDeleteKey?.(target.selectedKey!.id)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                        <span>{translate('gallery.videoReview.focusDeleteKey')}</span>
                      </ReviewButton>
                    ) : null}
                  </div>
                </fieldset>
              </ReviewInspectorDetailDrawer>
            ) : null}
          </>
        ) : (
          <ReviewInspectorSections
            sections={[
              {
                id: 'framing',
                label: translate(
                  region.effect === '3d'
                    ? 'gallery.videoReview.cameraTab'
                    : 'gallery.videoReview.zoomPreview'
                ),
                icon: Scan,
                content: zoom ? (
                  <ReviewFocusFraming preview={props.preview}>
                    <ReviewZoomPositionFields
                      region={target.editableRegion}
                      previewRegion={previewTarget.editableRegion}
                      tool={tool}
                      followCursor={following}
                      hasKeys={false}
                      onChange={changeTarget}
                      onPreview={previewTargetPatch}
                      placement={followControls}
                    />
                    {cameraFollowPolicyDetails}
                    {bindingField}
                  </ReviewFocusFraming>
                ) : (
                  <ReviewFocusFraming
                    preview={
                      region.spotlight || region.border || region.effect === '3d'
                        ? undefined
                        : props.preview
                    }
                  >
                    <ReviewFocusParameters
                      region={target.editableRegion}
                      previewRegion={previewTarget.editableRegion}
                      tool={tool}
                      onTool={onTool}
                      followCursor={following}
                      cursorAvailable={cursorAvailable}
                      cursorComposition={cursorCompositionControls}
                      cursorModeSummary={cursorModeSummary}
                      cameraControlModeRow={cameraControlModeRow}
                      cameraMotionControls={cameraMotionControls}
                      cameraMotionSummary={cameraMotionSummary}
                      depthModeSummary={depthModeSummary}
                      bindingControl={region.effect === '3d' ? bindingField : undefined}
                      focusPreview={props.preview}
                      cameraRevealRequest={cameraRevealRequest}
                      depthPreciseReveal={depthPreciseReveal}
                      onDepthPreciseRevealHandled={handleDepthPreciseRevealHandled}
                      onChange={changeTarget}
                      onPreview={previewTargetPatch}
                      onGlobalChange={onChange}
                      hasKeys={false}
                    />
                    {region.effect !== '3d' ? bindingField : null}
                  </ReviewFocusFraming>
                ),
              },
              ...(region.effect === '3d'
                ? props.onSelectKey || props.onAddKey
                  ? [
                      {
                        id: 'points',
                        label: translate('gallery.videoReview.focusPoints'),
                        icon: Waypoints,
                        content: cameraKeyframePanel,
                      },
                    ]
                  : []
                : props.onSelectKey
                  ? [
                      {
                        id: 'points',
                        label: translate('gallery.videoReview.focusPoints'),
                        icon: Waypoints,
                        content: (
                          <ReviewFocusPointsSection
                            region={region}
                            selectedKeyId={props.selectedKeyId}
                            segments={map ?? undefined}
                            canAddKey={props.canAddKey ?? false}
                            onSelectKey={props.onSelectKey}
                            onAddKey={() => props.onAddKey?.()}
                            onAddKeyAtPhase={props.onAddKeyAtPhase}
                            onDeleteKey={(keyId) => props.onDeleteKey?.(keyId)}
                            onRecoverKey={(keyId) => props.onRecoverKey?.(keyId)}
                          />
                        ),
                      },
                    ]
                  : []),
              {
                id: 'animation',
                label: animationLabel,
                icon: Waves,
                content: animationContent,
                allContent: allAnimationContent,
              },
              reviewInspectorActions(
                <ReviewFocusActions
                  region={region}
                  onReset={props.onReset}
                  onDelete={props.onDelete}
                  onDuplicate={props.onDuplicate}
                />
              ),
            ]}
          />
        )}
      </div>
    </ReviewSpatialToolContext.Provider>
  );
}

function ReviewFocusFraming(props: { preview?: ReactNode; children: ReactNode }) {
  return (
    <div className="review-focus-framing sniptale-parameter-stack">
      {props.preview ? <div className="review-focus-preview-group">{props.preview}</div> : null}
      {props.children}
    </div>
  );
}

type FocusParameterProps = {
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  tool: SpatialTool;
  onTool?: ((tool: SpatialTool) => void) | undefined;
  followCursor?: boolean;
  cursorAvailable?: boolean;
  cursorComposition?: ReactNode;
  cursorModeSummary?: string | undefined;
  cameraControlModeRow?: ReactNode;
  cameraMotionControls?: ReactNode;
  cameraMotionSummary?: string | undefined;
  depthModeSummary?: string | undefined;
  bindingControl?: ReactNode;
  focusPreview?: ReactNode;
  cameraRevealRequest?: { field: CameraPoseFieldId; seq: number } | null | undefined;
  depthPreciseReveal?: ReviewSpatialPreciseReveal | null | undefined;
  onDepthPreciseRevealHandled?: ((seq: number) => void) | undefined;
  onRevealCameraField?: ((field: CameraPoseFieldId) => void) | undefined;
  hasKeys?: boolean;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  onGlobalChange?(patch: QuickEditZoomRegionPatch): void;
};

/** Selected focus kind and disposable tool choose their precise parameter surface. */
function ReviewFocusParameters(props: FocusParameterProps) {
  const { region, onChange } = props;
  const onGlobalChange = props.onGlobalChange ?? onChange;
  if (region.effect === '3d') {
    const followingComposition =
      Boolean(props.cursorAvailable) &&
      !!region.cursorComposition?.mode &&
      region.cursorComposition.mode !== 'off';
    const previewSurface = props.focusPreview ? (
      <div className="review-focus-preview-group review-camera-preview-group">
        {props.focusPreview}
      </div>
    ) : null;
    if (followingComposition && !props.hasKeys)
      return (
        <div
          className="sniptale-parameter-stack"
          data-ui="gallery.videoReview.cameraAutoComposition"
        >
          {previewSurface}
          <div className="review-camera-group sniptale-parameter-stack" data-camera-group="motion">
            {props.cameraControlModeRow}
            {props.cursorComposition}
            {props.bindingControl}
          </div>
        </div>
      );
    const activeTool = props.tool === 'position' ? 'tilt' : props.tool;
    return (
      <CameraFields
        layout="gallery"
        value={region.perspective}
        preview={props.previewRegion?.perspective}
        keyed={!!props.hasKeys}
        manualFocus={region.depthOfField?.enabled}
        previewSurface={previewSurface}
        previewGroup={activeTool === 'focus' ? 'lens' : 'pose'}
        showRowMarks={false}
        showPoseSummary={false}
        revealRequest={props.cameraRevealRequest}
        onRevealField={props.onRevealCameraField}
        onChange={(perspective) => onChange({ perspective })}
        onPreview={(perspective) => props.onPreview?.(perspective ? { perspective } : null)}
        orientationControls={
          <ReviewSpatialInspector
            section="orientation"
            tool={activeTool}
            onTool={props.onTool}
            region={region}
            previewRegion={props.previewRegion}
            onChange={onChange}
            onPreview={props.onPreview}
          />
        }
        opticsControls={
          <ReviewSpatialInspector
            section="optics"
            tool={activeTool}
            region={region}
            previewRegion={props.previewRegion}
            onChange={onChange}
            onPreview={props.onPreview}
          />
        }
        depthControls={
          <ReviewSpatialInspector
            section="focus"
            tool={activeTool}
            onTool={props.onTool}
            region={region}
            previewRegion={props.previewRegion}
            revealPrecise={props.depthPreciseReveal}
            onRevealPreciseHandled={props.onDepthPreciseRevealHandled}
            onChange={onChange}
            onPreview={props.onPreview}
          />
        }
        lensSummary={props.depthModeSummary}
        cursor={props.hasKeys ? null : props.cameraControlModeRow}
        cursorSummary={props.hasKeys ? undefined : props.cursorModeSummary}
        motionControls={props.hasKeys ? null : props.cameraMotionControls}
        motionSummary={props.hasKeys ? undefined : props.cameraMotionSummary}
        bindingControl={props.hasKeys ? null : props.bindingControl}
      />
    );
  }
  if (region.border)
    return (
      <BorderAppearanceFields
        value={region.border}
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        renderStroke={(choice) => (
          <div className="review-focus-preview-group">
            {props.focusPreview}
            {choice}
          </div>
        )}
        onChange={(patch) =>
          onChange({
            border: {
              ...region.border!,
              ...patch,
              area: { ...region.border!.area, ...patch.area },
            },
          })
        }
        onPreview={(patch) =>
          props.onPreview?.(
            patch
              ? {
                  border: {
                    ...region.border!,
                    ...patch,
                    area: { ...region.border!.area, ...patch.area },
                  },
                }
              : null
          )
        }
      />
    );
  if (region.spotlight) {
    const spotlight = region.spotlight;
    const lensPlacement =
      spotlight.effect === 'magnify' ? (
        props.hasKeys ? (
          props.followCursor ? (
            <p
              role="status"
              data-ui="gallery.videoReview.focusFollowManualNotice"
              className="review-inspector-notice"
            >
              {translate('gallery.videoReview.focusFollowManualNotice')}
            </p>
          ) : undefined
        ) : (
          <>
            <CameraFollowTargetControls
              following={props.followCursor ?? false}
              cursorAvailable={props.cursorAvailable ?? false}
              showUnavailableStatus={false}
              onChange={(followCursor) => onGlobalChange({ followCursor })}
            />
            {props.followCursor ? (
              <p
                role="status"
                data-ui="gallery.videoReview.focusFollowManualNotice"
                className="review-inspector-notice"
              >
                {translate('gallery.videoReview.focusFollowManualNotice')}
              </p>
            ) : null}
          </>
        )
      ) : undefined;
    return (
      <SpotlightAppearanceFields
        value={spotlight}
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.preciseArea"
        onChange={(patch) => onChange(reviewSpotlightPatch(spotlight, patch))}
        onPreview={(patch) =>
          props.onPreview?.(patch ? reviewSpotlightPatch(spotlight, patch) : null)
        }
        framing={{
          renderChoice: (choice) => (
            <div
              className={
                spotlight.effect === 'magnify'
                  ? 'review-focus-preview-group review-lens-shape'
                  : 'review-focus-preview-group'
              }
            >
              {props.focusPreview}
              {choice}
            </div>
          ),
          lensPlacement,
        }}
      />
    );
  }
  return <ReviewZoomPositionFields {...props} />;
}

/** Position edits share the existing transient transaction with the preview. */
function ReviewZoomPositionFields(props: FocusParameterProps & { placement?: ReactNode }) {
  const { region, onChange } = props;
  return (
    <>
      <ReviewPreviewNumberRow
        enterBehavior="blur"
        label={translate('gallery.videoReview.zoomScale')}
        unit="x"
        min={1}
        max={4}
        step={0.1}
        precision={2}
        rangePresentation="field"
        scrubStep={0.05}
        value={region.transform.scale}
        previewValue={props.previewRegion?.transform.scale}
        onPreview={(scale) => {
          props.onPreview?.(scale === null ? null : { scale });
        }}
        onChange={(scale) => onChange({ scale })}
      />
      {props.placement}
      {props.followCursor ? (
        <p
          role="status"
          data-ui="gallery.videoReview.focusFollowManualNotice"
          className="review-inspector-notice"
        >
          {translate('gallery.videoReview.focusFollowManualNotice')}
        </p>
      ) : null}
      {!props.followCursor || props.hasKeys ? (
        <ReviewDetails
          preferenceId="gallery.videoReview.precisePosition"
          label={translate('gallery.videoReview.precisePosition')}
        >
          <ReviewPreviewNumberRow
            enterBehavior="blur"
            label={translate('gallery.videoReview.zoomFocusX')}
            unit="%"
            min={0}
            max={100}
            step={1}
            precision={1}
            value={region.transform.centerX * 100}
            previewValue={
              props.previewRegion ? props.previewRegion.transform.centerX * 100 : undefined
            }
            onPreview={(value) =>
              props.onPreview?.(value === null ? null : { centerX: value / 100 })
            }
            onChange={(value) => onChange({ centerX: value / 100 })}
          />
          <ReviewPreviewNumberRow
            enterBehavior="blur"
            label={translate('gallery.videoReview.zoomFocusY')}
            unit="%"
            min={0}
            max={100}
            step={1}
            precision={1}
            value={region.transform.centerY * 100}
            previewValue={
              props.previewRegion ? props.previewRegion.transform.centerY * 100 : undefined
            }
            onPreview={(value) =>
              props.onPreview?.(value === null ? null : { centerY: value / 100 })
            }
            onChange={(value) => onChange({ centerY: value / 100 })}
          />
        </ReviewDetails>
      ) : null}
    </>
  );
}

/** Selected Focus actions share one size, availability policy and presentation. */
function ReviewFocusActions(props: {
  region: QuickEditZoomRegion;
  showReset?: boolean | undefined;
  resetDisabled?: boolean | undefined;
  onReset(): void;
  onDelete(): void;
  onDuplicate?: (() => void) | undefined;
}) {
  const { region } = props;
  return (
    <>
      {props.showReset !== false ? (
        <ReviewButton
          selectionAction="reset"
          label={translate('gallery.videoReview.zoomResetPosition')}
          title={
            props.resetDisabled ? translate('gallery.videoReview.focusSelectKeyNotice') : undefined
          }
          disabled={!!props.resetDisabled}
          className={`${reviewTextButtonClassName} !w-full justify-start`}
          onClick={props.onReset}
        >
          <RotateCcw size={15} aria-hidden="true" />
          <span>{translate('gallery.videoReview.zoomResetPosition')}</span>
        </ReviewButton>
      ) : null}
      {props.onDuplicate ? (
        <ReviewButton
          selectionAction="duplicate"
          label={translate('gallery.videoReview.focusDuplicate')}
          title={
            region.dormant ? translate('gallery.videoReview.focusDuplicateDormant') : undefined
          }
          disabled={!!region.dormant}
          className={`${reviewTextButtonClassName} !w-full justify-start`}
          onClick={props.onDuplicate}
        >
          <Copy size={15} aria-hidden="true" />
          <span>{translate('gallery.videoReview.focusDuplicate')}</span>
        </ReviewButton>
      ) : null}
      <ReviewButton
        selectionAction="delete"
        label={translate('gallery.videoReview.zoomDelete')}
        className={`${reviewDeleteButtonClassName} !w-full justify-start`}
        onClick={props.onDelete}
      >
        <Trash2 size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.zoomDelete')}</span>
      </ReviewButton>
    </>
  );
}

/** One entrance or exit phase with its source-clock duration budget and reveal/blur controls. */
type PhaseLinks = Partial<Record<'enter' | 'exit', { duration: number; open(): void } | undefined>>;
function ReviewZoomPhaseSection(props: {
  connections?: PhaseLinks | undefined;
  phase: 'enter' | 'exit';
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  standalone?: boolean | undefined;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
}) {
  const { phase, onChange } = props;
  const connection = props.connections?.[phase];
  if (connection) {
    const caption = translate(
      phase === 'enter' ? 'gallery.videoReview.incomingLink' : 'gallery.videoReview.outgoingLink'
    );
    const duration =
      reviewTimeLabel(connection.duration) +
      (connection.duration < 60 ? ' ' + translate('common.units.seconds') : '');
    return (
      <ReviewButton
        data-ui="gallery.videoReview.openTransition"
        label={caption + ' · ' + duration}
        className={reviewTextButtonClassName + ' !w-full min-w-0 justify-start [&>span]:w-full'}
        onClick={connection.open}
      >
        <Link2 size={15} />
        <span className="truncate">{caption}</span>
        <span className="ml-auto tabular-nums">{duration}</span>
        <ChevronRight size={14} />
      </ReviewButton>
    );
  }
  const region = fitQuickEditZoomTransitions(props.region);
  const preview = fitQuickEditZoomTransitions(props.previewRegion ?? region);
  const interval = region.sourceAnchor ?? region;
  const duration = interval.end - interval.start;
  const otherPhase = phase === 'enter' ? 'exit' : 'enter';
  const revealKey = phase === 'enter' ? 'reveal' : 'exitReveal';
  const phaseLabel = translate(
    phase === 'enter'
      ? 'gallery.videoReview.zoomTransitionIn'
      : 'gallery.videoReview.zoomTransitionOut'
  );
  const disclosureLabel = props.standalone
    ? `${translate('videoEditor.sidebar.inspectorGroupAnimation')} · ${phaseLabel}`
    : phaseLabel;
  return (
    <ZoomTransitionSection
      label={phaseLabel}
      disclosureLabel={disclosureLabel}
      level={props.standalone ? 'section' : 'group'}
      preferenceId={`gallery.videoReview.${region.spotlight ? 'spotlight' : 'zoom'}.${phase}`}
      value={region[phase]}
      previewValue={preview[phase]}
      onPreview={(next) => props.onPreview?.(next === null ? null : { [phase]: next })}
      max={Math.min(60, Math.max(0, duration - preview[otherPhase].duration))}
      onChange={(next) => onChange({ [phase]: next })}
    >
      {region.spotlight ? (
        <SpotlightRevealFields
          value={region.spotlight[revealKey]}
          phase={phase}
          onChange={(reveal) => {
            if (reveal !== 'none')
              onChange({ spotlight: { ...region.spotlight!, [revealKey]: reveal } });
          }}
        />
      ) : quickEditFocusType(region) === 'zoom' ? (
        <ReviewMotionBlurSettings
          phase={phase}
          value={region.motionBlur?.[phase]}
          onChange={(next) =>
            onChange({
              motionBlur: {
                ...region.motionBlur,
                [phase]: next,
              },
            })
          }
        />
      ) : null}
    </ZoomTransitionSection>
  );
}

/** Owns the coupled phase controls and their source-clock duration budget. */
function ReviewZoomAnimation(props: {
  connections?: PhaseLinks | undefined;
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  phases?: readonly ('enter' | 'exit')[] | undefined;
  standalone?: boolean | undefined;
  grouped?: boolean | undefined;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
}) {
  const phases = props.phases ?? (['enter', 'exit'] as const);
  if (phases.length === 0) return null;
  const standalone = Boolean(props.standalone && !props.grouped);
  const sections = phases.map((phase) => (
    <ReviewZoomPhaseSection
      connections={props.connections}
      key={phase}
      phase={phase}
      region={props.region}
      previewRegion={props.previewRegion}
      standalone={standalone}
      onPreview={props.onPreview}
      onChange={props.onChange}
    />
  ));
  return !standalone && !props.grouped && phases.length > 1 ? (
    <ReviewInspectorColumns>{sections}</ReviewInspectorColumns>
  ) : (
    <>{sections}</>
  );
}

/**
 * Selected gap link: easing on the outgoing region, the derived gap duration, and the
 * explicit remove control — selecting a connected gap never silently unlinks it.
 */
export function ReviewZoomLinkInspector(props: {
  link: { source: QuickEditZoomRegion; target: QuickEditZoomRegion };
  onChange(patch: QuickEditZoomRegionPatch): void;
  onRemove(): void;
}) {
  const gap = props.link.target.start - props.link.source.end;
  const map = useContext(ReviewIntervalMap);
  const source =
    props.link.source.sourceAnchor ?? (map ? reviewFocusSourceRange(props.link.source, map) : null);
  const target =
    props.link.target.sourceAnchor ?? (map ? reviewFocusSourceRange(props.link.target, map) : null);
  return (
    <div data-ui="gallery.videoReview.zoomLinkInspector" className="min-w-0 space-y-3">
      <ReviewInterval
        start={source && target ? source.end : props.link.source.end}
        end={source && target ? target.start : props.link.target.start}
        timeBasis={source && target ? 'source' : 'result'}
      />
      <div className="review-focus-framing sniptale-parameter-stack">
        <SegmentedRow<QuickEditZoomLinkEasing>
          columns={2}
          ariaLabel={translate('gallery.videoReview.focusCurveType')}
          label={translate('gallery.videoReview.focusCurveType')}
          value={props.link.source.linkEasing ?? 'ease-in-out'}
          options={(['ease-in-out', 'linear'] as const).map((easing) => ({
            value: easing,
            label: translate(focusCurveLabels[easing]),
          }))}
          onChange={(linkEasing) => props.onChange({ linkEasing })}
        />
        <InspectorParameterRow
          dataUi="gallery.videoReview.zoomLinkDuration"
          label={translate('gallery.videoReview.zoomLinkDuration')}
        >
          <span className="text-right text-xs tabular-nums text-[var(--sniptale-color-text-primary)]">
            {reviewTimeLabel(gap)}
          </span>
        </InspectorParameterRow>
        {quickEditFocusType(props.link.source) === 'zoom' ? (
          <ReviewMotionBlurSettings
            phase="link"
            value={props.link.source.motionBlur?.link}
            onChange={(next) =>
              props.onChange({
                motionBlur: {
                  ...props.link.source.motionBlur,
                  link: next,
                },
              })
            }
          />
        ) : null}
      </div>
      <ReviewInspectorSections
        sections={[
          reviewInspectorActions(
            <ReviewButton
              selectionAction="delete"
              label={translate('gallery.videoReview.zoomLinkRemove')}
              className={`${reviewDeleteButtonClassName} !w-full justify-start`}
              onClick={props.onRemove}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>{translate('gallery.videoReview.zoomLinkRemove')}</span>
            </ReviewButton>
          ),
        ]}
      />
    </div>
  );
}

/** Blur is independent of easing and keeps its strength when disabled. */
function ReviewMotionBlurSettings(props: {
  phase: 'enter' | 'exit' | 'link' | 'key';
  value: MotionBlurSetting | undefined;
  disabled?: boolean | undefined;
  onChange(next: MotionBlurSetting): void;
}) {
  const value = props.value ?? defaultMotionBlur;
  const disabled = Boolean(props.disabled);
  return (
    <div
      className="sniptale-parameter-stack"
      data-ui="gallery.videoReview.motionBlurSettings"
      data-phase={props.phase}
    >
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.motionBlur')}
        disabled={disabled}
        value={value.enabled}
        onChange={(enabled) => {
          if (!disabled) props.onChange({ ...value, enabled });
        }}
      />
      {value.enabled ? (
        <div className="sniptale-parameter-dependents">
          <ReviewNumberRow
            label={translate('gallery.videoReview.motionBlurStrength')}
            rangePresentation="field"
            unit="%"
            min={blurStrength.min * 100}
            max={blurStrength.max * 100}
            step={blurStrength.step * 100}
            disabled={disabled}
            value={value.strength * 100}
            onChange={(strength) => {
              if (!disabled) props.onChange({ ...value, strength: strength / 100 });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function reviewSpotlightPatch(
  value: NonNullable<QuickEditZoomRegion['spotlight']>,
  patch: SpotlightAppearancePatch
): QuickEditZoomRegionPatch {
  return { spotlight: { ...value, ...patch, area: { ...value.area, ...patch.area } } };
}
