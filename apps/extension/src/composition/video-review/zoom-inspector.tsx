import { InspectorGroupReset } from '../../ui/compact-inspector-controls/disclosure';
import { FocusSpeedControl } from '../../ui/key-speed';
import type { KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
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
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CURSOR_COMPOSITION,
  hasCursorComposition,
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
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  ReviewPlaybackPresentationClockContext,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import {
  projectReviewFocus,
  reviewFocusSourceRange,
} from '../../features/video/review/focus-edits';
import {
  reviewInspectorActions,
  ReviewInspectorSections,
  ReviewInspectorColumns,
  useAllInspectorSections,
} from './inspector-sections';
import { quickEditFocusType } from '../../features/video/review/advanced/focus-layout';
import { ReviewBorderAnimation, type BorderAnimationPhase } from './border-inspector';
import {
  SpotlightAppearanceFields,
  SpotlightRevealFields,
  type SpotlightAppearancePatch,
} from '../../ui/focus-appearance/spotlight';
import type { ComponentProps, ReactNode } from 'react';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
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
  Camera,
  Clock3,
  Link2,
  ChevronLeft,
  ChevronRight,
  Diamond,
  DiamondPlus,
  Move,
  Trash2,
  Copy,
  CornerDownRight,
  RotateCcw,
  Scan,
  TrendingUp,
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
import { bubblePointHistory } from './keyboard-context';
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
      embedded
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
  motionBlur?: ReactNode;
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
        {props.value.type !== 'none' ? (
          <ReviewPreviewNumberRow
            label={translate('gallery.videoReview.focusPhaseDuration')}
            unit="s"
            min={0}
            max={props.max}
            step={0.1}
            precision={2}
            scrubEnabled={false}
            stepperPlacement="sides"
            value={props.value.duration}
            previewValue={props.previewValue?.duration}
            onPreview={(duration) =>
              props.onPreview?.(duration === null ? null : { ...props.value, duration })
            }
            onChange={(duration) => props.onChange({ ...props.value, duration })}
          />
        ) : null}
        {props.motionBlur}
      </fieldset>
    </ReviewDetails>
  );
}

/** Show the result clock. The timeline commit owns anchoring, conflict checks and history. */
function CameraTiming(
  props: Pick<
    Parameters<typeof ReviewZoomInspector>[0],
    'region' | 'timingMap' | 'timingLocked' | 'timingDuration' | 'timingGaps' | 'onCommitTiming'
  >
) {
  const { region, timingMap: map, timingGaps, onCommitTiming } = props;
  const showAll = useAllInspectorSections();
  const slices = useMemo(() => projectReviewFocus([region], map), [region, map]);
  const start = slices[0]?.start ?? region.start;
  const end = slices.at(-1)?.end ?? region.end;
  const duration = end - start;
  const totalDuration = props.timingDuration ?? map?.at(-1)?.resultEnd ?? 0;
  let minStart = 0;
  let maxEnd = Math.min(totalDuration, map?.at(-1)?.resultEnd ?? totalDuration);
  // Trimming a linked clip can split its visual anchor without adding a track gap.
  let crossesGap = slices.some((slice, i) => i > 0 && slice.start > slices[i - 1]!.end + 1e-6);
  for (const gap of timingGaps ?? []) {
    if (gap.end <= start) minStart = Math.max(minStart, gap.end);
    else if (gap.start >= end) maxEnd = Math.min(maxEnd, gap.start);
    else crossesGap = true;
  }
  const blocked = Boolean(
    props.timingLocked ||
    region.dormant ||
    !onCommitTiming ||
    (!map?.length && (region.sourceAnchor || region.visualAnchor)) ||
    !slices.length ||
    duration <= 0 ||
    crossesGap ||
    start < minStart ||
    end > maxEnd
  );
  const minDuration = Math.min(0.01, duration);
  const commit = (from: number, to: number, edge: 'start' | 'end' | 'move') => {
    if (blocked || !(from >= minStart && to <= maxEnd && to > from)) return;
    if (start === from && end === to) return;
    onCommitTiming?.({ start: from, end: to }, edge);
  };
  return (
    <ReviewDetails
      label={translate('gallery.videoReview.interval')}
      level={showAll ? 'section' : 'group'}
      preferenceId="gallery.videoReview.cameraTime"
      initiallyOpen
    >
      <div className="sniptale-parameter-stack">
        {crossesGap && (
          <p role="status" className="review-inspector-notice">
            {translate('gallery.videoReview.focusTimingGap')}
          </p>
        )}
        <ReviewInspectorColumns>
          <ReviewNumberRow
            enterBehavior="blur"
            stepperPlacement="sides"
            label={translate('gallery.videoReview.rangeStart')}
            disabled={blocked}
            unit="s"
            min={minStart}
            max={Math.max(minStart, maxEnd - duration)}
            step={0.01}
            precision={3}
            value={start}
            onChange={(next) => commit(next, Math.min(next + duration, maxEnd), 'move')}
          />
          <ReviewNumberRow
            enterBehavior="blur"
            stepperPlacement="sides"
            label={translate('gallery.videoReview.zoomTransitionDuration')}
            disabled={blocked}
            unit="s"
            min={minDuration}
            max={Math.max(minDuration, maxEnd - start)}
            step={0.1}
            precision={3}
            value={duration}
            onChange={(next) => commit(start, Math.min(start + next, maxEnd), 'end')}
          />
        </ReviewInspectorColumns>
      </div>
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
  onChangeKeySpeed?(keyId: string, speed: KeySpeed): void;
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
  timingLocked?: boolean | undefined;
  timingDuration?: number | undefined;
  timingGaps?: readonly { start: number; end: number }[] | undefined;
  timingMap?: readonly ReviewTimeSegment[] | undefined;
  onCommitTiming?:
    | ((range: Pick<QuickEditZoomRegion, 'start' | 'end'>, edge: 'start' | 'end' | 'move') => void)
    | undefined;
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
  const cameraRevealSeqRef = useRef(0);
  const handleCameraRevealHandled = useCallback((seq: number) => {
    setCameraRevealRequest((current) => (current?.seq === seq ? null : current));
  }, []);
  const tool = props.spatialTool ?? localTool;
  const onTool = props.onSpatialToolChange ?? setLocalTool;
  const [keySection, setKeySection] = useState('framing');
  const handleKeySectionChange = useCallback((next: string) => {
    setKeySection(next);
    setCameraRevealRequest(null);
  }, []);
  const handleRevealCameraField = useCallback(
    (field: CameraPoseFieldId) => {
      setKeySection(
        ['targetX', 'targetY', 'distance', 'x', 'y', 'z'].includes(field) ? 'position' : 'framing'
      );
      const seq = ++cameraRevealSeqRef.current;
      setCameraRevealRequest({ field, seq });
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
  const map = useContext(ReviewIntervalMap) ?? props.timingMap;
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
      selectedKey.transition === 'hold' ? (
        <p role="status" className="review-inspector-notice">
          {translate('gallery.videoReview.motionBlurHoldHint')}
        </p>
      ) : (
        <ReviewMotionBlurSettings
          phase="key"
          value={selectedKey.motionBlur}
          onChange={(motionBlur) => props.onChangeKeyMotionBlur?.(selectedKey.id, motionBlur)}
        />
      )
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
      dataUi="cameraFollow.settings"
      actions={
        <InspectorGroupReset
          label={translate('videoEditor.sidebar.cameraResetPolicy')}
          disabled={!region.cameraFollow}
          onClick={() => onChange({ cameraFollow: null })}
        />
      }
      label={translate(
        region.cameraFollow
          ? 'videoEditor.sidebar.cameraOverride'
          : 'videoEditor.sidebar.cameraInherited'
      )}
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
  const changedCameraFields = selectedCameraPoseDiff?.summary.filter(
    ({ group }) => activeDepth?.enabled || (group !== 'depth' && group !== 'depthPrecise')
  );
  const selectedKeyLabel = selectedKey
    ? resolveFocusKeyLabel(region, selectedKey, target.selectedIndex)
    : undefined;
  const selectedKeyTimeText = selectedKey
    ? target.unreachable || target.presentedTime === null
      ? translate('gallery.videoReview.focusKeyHidden')
      : focusLinkDurationLabel(target.presentedTime)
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
  const canAddCameraKeyAtPlayhead = Boolean(props.canAddKey && props.onAddKey);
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
            <span className="sr-only">{selectedKeyLabel}</span>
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
              data-keyframe-state={canAddCameraKeyAtPlayhead ? 'between' : 'on-key'}
              className={reviewIconButtonClassName}
              label={
                canAddCameraKeyAtPlayhead
                  ? translate('gallery.videoReview.focusAddKey')
                  : (selectedKeyLabel ?? translate('gallery.videoReview.focusPoints'))
              }
              aria-pressed={!canAddCameraKeyAtPlayhead}
              {...(canAddCameraKeyAtPlayhead && selectedKeyLabel
                ? { 'aria-description': selectedKeyLabel }
                : {})}
              disabled={Boolean(props.busy) || !canAddCameraKeyAtPlayhead}
              {...(canAddCameraKeyAtPlayhead ? { onClick: () => props.onAddKey?.() } : {})}
            >
              {canAddCameraKeyAtPlayhead ? (
                <DiamondPlus size={14} aria-hidden="true" />
              ) : (
                <Diamond size={14} fill="currentColor" aria-hidden="true" />
              )}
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
            {props.onDeleteKey ? (
              <ReviewButton
                data-ui="gallery.videoReview.focusInspectorDeleteKey"
                data-keyframe-action="delete"
                className={`${reviewIconButtonClassName} review-inspector-danger`}
                label={translate('gallery.videoReview.focusDeleteKey')}
                disabled={Boolean(props.busy) || selectedBoundary !== null}
                onClick={() => props.onDeleteKey?.(selectedKey.id)}
              >
                <Trash2 size={14} aria-hidden="true" />
              </ReviewButton>
            ) : null}
          </div>
        </div>
        {changedCameraFields?.length ? (
          <div
            className="review-keyframe-chips"
            role="group"
            aria-label={translate('gallery.videoReview.keyframeContents')}
            data-ui="focus.camera.poseSummary"
            data-first-key={selectedCameraPoseDiff?.isFirstKey ? 'true' : 'false'}
          >
            {changedCameraFields.map((item) => (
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
          label={translate('gallery.videoReview.styleFamilyMode')}
          ariaLabel={translate('gallery.videoReview.cameraControlMode')}
          value={cameraControlMode}
          options={[
            { value: 'manual', label: translate('gallery.videoReview.cameraControlManual') },
            {
              value: 'cursor',
              label: translate('gallery.videoReview.cameraControlCursor'),
              disabled: !cursorAvailable,
              ...(!cursorAvailable &&
              !props.cursorPending &&
              !hasCursorComposition(region.cursorComposition)
                ? { description: translate('videoEditor.sidebar.cursorFocusUnavailable') }
                : {}),
            },
            {
              value: 'motion',
              label: translate('gallery.videoReview.cameraControlAutoMotion'),
            },
          ]}
          onChange={handleCameraControlMode}
        />
        {!cursorAvailable &&
        !props.cursorPending &&
        hasCursorComposition(region.cursorComposition) ? (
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
            controlledByMode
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
  const lensFollowControls =
    region.spotlight?.effect === 'magnify' ? (
      <CameraFollowTargetControls
        following={following}
        cursorAvailable={cursorAvailable}
        cursorPending={props.cursorPending}
        onChange={(followCursor) => onChange({ followCursor })}
      />
    ) : null;
  const settingsContent = (
    <div className="sniptale-parameter-stack">
      {zoom && followControls}
      {zoom && cameraFollowPolicyDetails}
      {lensFollowControls}
      {bindingField}
      {region.effect === '3d' ? cursorCompositionControls : null}
    </div>
  );
  const fittedRegion = fitQuickEditZoomTransitions(region);
  const fittedPreviewRegion = props.spatialPreview
    ? fitQuickEditZoomTransitions(props.spatialPreview)
    : undefined;
  const animationLabel = translate('videoEditor.sidebar.inspectorGroupAnimation');
  const nextFocusKeyLabel = nextFocusKey
    ? resolveFocusKeyLabel(region, nextFocusKey, target.selectedIndex + 1)
    : null;
  const transitionLabel = nextFocusKeyLabel
    ? translate('gallery.videoReview.focusKeyTransitionTo').replace('{target}', nextFocusKeyLabel)
    : translate('gallery.videoReview.focusKeyTransition');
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
          <ReviewInspectorColumns>
            <div className="sniptale-parameter-stack">
              {keyTransitionControl}
              {keyMotionBlurControl}
            </div>
            {hasOutgoingSegment && region.keys && props.onChangeKeySpeed && !props.busy && (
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
                onChange={(speed) => props.onChangeKeySpeed?.(selectedKey.id, speed)}
              />
            )}
          </ReviewInspectorColumns>
        </fieldset>
      </ReviewDetails>
    ) : null;
  const showTimingSection = region.effect === '3d' || Boolean(props.onCommitTiming);
  const cameraTimeContent = showTimingSection ? (
    <CameraTiming
      key={region.id}
      region={region}
      timingMap={map}
      timingLocked={props.busy || props.timingLocked}
      timingDuration={props.timingDuration}
      timingGaps={props.timingGaps}
      onCommitTiming={props.onCommitTiming}
    />
  ) : null;
  const timingSections = cameraTimeContent
    ? [
        {
          id: 'time',
          label: translate('videoEditor.sidebar.inspectorGroupTiming'),
          icon: Clock3,
          content: cameraTimeContent,
          allContent: cameraTimeContent,
        },
      ]
    : [];
  const keyAnimation =
    drawerBoundaryAnimation || drawerSegmentAnimation ? (
      <ReviewInspectorColumns>
        {drawerBoundaryAnimation}
        {drawerSegmentAnimation}
      </ReviewInspectorColumns>
    ) : null;
  const showAll = useAllInspectorSections();
  const autoFraming = followingComposition && !hasKeys;
  const cameraMotionGroups =
    region.effect === '3d' ? (
      <>
        {!(autoFraming && showAll) && (
          <ReviewDetails
            label={translate('gallery.videoReview.cameraMotionGroup')}
            level={showAll ? 'section' : 'group'}
            preferenceId="gallery.videoReview.cameraMotion"
            initiallyOpen
          >
            <div className="sniptale-parameter-stack" data-camera-group="motion">
              {cameraControlModeRow}
              {cameraMotionControls}
              {bindingField}
            </div>
          </ReviewDetails>
        )}
        {props.onSelectKey || props.onAddKey ? (
          <ReviewDetails
            label={translate('gallery.videoReview.focusPoints')}
            level={showAll ? 'section' : 'group'}
            preferenceId="gallery.videoReview.cameraKeys"
            initiallyOpen
          >
            {cameraKeyframePanel}
          </ReviewDetails>
        ) : null}
      </>
    ) : null;
  const sharedFocusParameterProps = {
    region: target.editableRegion,
    previewRegion: previewTarget.editableRegion,
    tool,
    onTool,
    followCursor: following,
    cursorAvailable,
    cursorComposition: cursorCompositionControls,
    cursorModeSummary,
    cameraControlModeRow,
    cameraMotionControls,
    cameraMotionSummary,
    depthModeSummary,
    cameraRevealRequest,
    onCameraRevealHandled: handleCameraRevealHandled,
    depthPreciseReveal,
    onDepthPreciseRevealHandled: handleDepthPreciseRevealHandled,
    onChange: changeTarget,
    onPreview: previewTargetPatch,
    bindingControl: bindingField,
    lensFollowControls,
  };
  // Key editing and the base pose share the same fields and section order.
  const cameraFields = (section: 'camera' | 'position') => (
    <ReviewFocusFraming>
      <ReviewFocusParameters
        {...sharedFocusParameterProps}
        focusPreview={props.preview}
        cameraSection={section}
        onRevealCameraField={handleRevealCameraField}
        hasKeys={hasKeys}
      />
    </ReviewFocusFraming>
  );
  const cameraSections =
    region.effect === '3d'
      ? (
          [
            ['framing', translate('gallery.videoReview.cameraTab'), Camera, 'camera'],
            ['position', translate('videoEditor.sidebar.cameraPosition'), Move, 'position'],
          ] as const
        )
          .filter(([id]) => !autoFraming || id !== 'position')
          .map(([id, label, icon, section]) => {
            const content = cameraFields(section);
            return { id, label, icon, content, allContent: content };
          })
      : [];
  return (
    <ReviewSpatialToolContext.Provider
      value={{ tool, onTool, resetTarget: null, contextualToolbar: region.effect === '3d' }}
    >
      <div data-ui="gallery.videoReview.zoomInspector" className="min-w-0 space-y-3">
        {!showTimingSection ? (
          <ReviewInterval
            start={sourceRange?.start ?? region.start}
            end={sourceRange?.end ?? region.end}
            timeBasis={sourceRange ? 'source' : 'result'}
          />
        ) : null}
        {props.conflictSuppressed ? (
          <p
            role="status"
            data-ui="gallery.videoReview.focusConflict"
            className="review-inspector-notice"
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
                    <ReviewInspectorColumns>
                      <section
                        className="review-focus-overview-group sniptale-panel-section sniptale-parameter-stack"
                        aria-labelledby={settingsHeadingId}
                      >
                        <h3 id={settingsHeadingId} className="review-focus-overview-heading">
                          {translate('gallery.videoReview.properties')}
                        </h3>
                        {settingsContent}
                      </section>
                      <section
                        className="review-focus-overview-group sniptale-panel-section sniptale-parameter-stack"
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
                          className="review-focus-overview-group sniptale-panel-section sniptale-parameter-stack"
                          aria-labelledby={animationHeadingId}
                        >
                          <h3 id={animationHeadingId} className="review-focus-overview-heading">
                            {animationLabel}
                          </h3>
                          {keyedOverviewAnimation}
                        </section>
                      ) : null}
                    </ReviewInspectorColumns>
                  ),
                },
                ...timingSections,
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
                bubbleShortcut={bubblePointHistory}
                key={region.id}
                hasSections={region.effect === '3d'}
                title={resolveFocusKeyLabel(region, target.selectedKey, target.selectedIndex)}
                onBack={() => props.onClearKey?.()}
                {...(region.effect !== '3d' && prevKey && props.onSelectKey
                  ? { previous: () => props.onSelectKey!(prevKey.id) }
                  : {})}
                {...(region.effect !== '3d' && nextFocusKey && props.onSelectKey
                  ? { next: () => props.onSelectKey!(nextFocusKey.id) }
                  : {})}
                titleActions={
                  <>
                    <ReviewButton
                      label={translate('gallery.videoReview.zoomResetPosition')}
                      className={reviewIconButtonClassName}
                      disabled={Boolean(props.busy)}
                      onClick={props.onReset}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                    </ReviewButton>
                    {region.effect !== '3d' && props.onDeleteKey ? (
                      <ReviewButton
                        data-ui="gallery.videoReview.focusInspectorDeleteKey"
                        label={translate('gallery.videoReview.focusDeleteKey')}
                        className={`${reviewIconButtonClassName} review-inspector-danger`}
                        disabled={Boolean(props.busy) || selectedBoundary !== null}
                        onClick={() => props.onDeleteKey?.(target.selectedKey!.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </ReviewButton>
                    ) : null}
                  </>
                }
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
                          className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
                          onClick={() => props.onRecoverKey?.(target.selectedKey!.id)}
                        >
                          <CornerDownRight size={14} aria-hidden="true" />
                          <span>{translate('gallery.videoReview.focusKeyRecover')}</span>
                        </ReviewButton>
                      ) : null}
                    </div>
                  ) : null}
                  {region.effect === '3d' ? (
                    <>
                      {cameraSelectedKeyHeader}
                      <ReviewInspectorSections
                        secondColumnFrom="position"
                        selection={{ id: keySection, onChange: handleKeySectionChange }}
                        sections={[
                          ...cameraSections,
                          ...(keyAnimation
                            ? [
                                {
                                  id: 'motion',
                                  label: animationLabel,
                                  icon: TrendingUp,
                                  content: keyAnimation,
                                  allContent: keyAnimation,
                                },
                              ]
                            : []),
                        ]}
                      />
                    </>
                  ) : zoom ? (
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
                    <ReviewFocusFraming preview={props.preview}>
                      <ReviewFocusParameters
                        region={target.editableRegion}
                        previewRegion={previewTarget.editableRegion}
                        tool={tool}
                        onTool={onTool}
                        followCursor={following}
                        cursorAvailable={cursorAvailable}
                        depthModeSummary={depthModeSummary}
                        cameraRevealRequest={cameraRevealRequest}
                        onCameraRevealHandled={handleCameraRevealHandled}
                        depthPreciseReveal={depthPreciseReveal}
                        onDepthPreciseRevealHandled={handleDepthPreciseRevealHandled}
                        onRevealCameraField={handleRevealCameraField}
                        onChange={changeTarget}
                        onPreview={previewTargetPatch}
                        hasKeys
                      />
                    </ReviewFocusFraming>
                  )}
                  {region.effect !== '3d' && drawerBoundaryAnimation}
                  {region.effect !== '3d' && drawerSegmentAnimation}
                </fieldset>
              </ReviewInspectorDetailDrawer>
            ) : null}
          </>
        ) : region.effect === '3d' ? (
          <ReviewInspectorSections
            sections={[
              ...cameraSections,
              {
                id: 'motion',
                label: translate('videoEditor.sidebar.inspectorGroupMotion'),
                icon: TrendingUp,
                content: (
                  <ReviewInspectorColumns>
                    <div className="sniptale-parameter-stack">{cameraMotionGroups}</div>
                    {animationContent}
                  </ReviewInspectorColumns>
                ),
                allContent: (
                  <>
                    {cameraMotionGroups}
                    {allAnimationContent}
                  </>
                ),
              },
              ...timingSections,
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
        ) : (
          <ReviewInspectorSections
            sections={[
              {
                id: 'framing',
                label: translate('gallery.videoReview.zoomPreview'),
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
                      bindingControl={bindingField}
                    />
                    {cameraFollowPolicyDetails}
                  </ReviewFocusFraming>
                ) : (
                  <ReviewFocusFraming preview={props.preview}>
                    <ReviewFocusParameters {...sharedFocusParameterProps} hasKeys={false} />
                  </ReviewFocusFraming>
                ),
              },
              ...(props.onSelectKey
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
              ...timingSections,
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
  if (props.preview) {
    return (
      <div className="review-focus-framing sniptale-inspector-columns">
        <div className="review-focus-preview-group min-w-0">{props.preview}</div>
        <div className="sniptale-parameter-stack min-w-0">{props.children}</div>
      </div>
    );
  }
  return <div className="review-focus-framing sniptale-parameter-stack">{props.children}</div>;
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
  cameraSection?: 'all' | 'camera' | 'position' | undefined;
  cameraRevealRequest?: { field: CameraPoseFieldId; seq: number } | null | undefined;
  onCameraRevealHandled?: ((seq: number) => void) | undefined;
  depthPreciseReveal?: ReviewSpatialPreciseReveal | null | undefined;
  onDepthPreciseRevealHandled?: ((seq: number) => void) | undefined;
  onRevealCameraField?: ((field: CameraPoseFieldId) => void) | undefined;
  hasKeys?: boolean;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  lensFollowControls?: ReactNode;
};

/** Camera groups share preferences across camera objects, including edits opened from a key. */
function GalleryCameraFields(props: ComponentProps<typeof CameraFields>) {
  const spatial = useContext(ReviewSpatialToolContext);
  const [focusTarget, setFocusTarget] = useState<HTMLDivElement | null>(null);
  const hasFocus =
    props.manualFocus || Boolean(props.value?.camera?.blur) || spatial?.tool === 'focus';
  const groups = {
    pose: useInspectorDisclosure('camera:pose', true),
    lens: useInspectorDisclosure('camera:lens', true),
    focus: useInspectorDisclosure('camera:focus', Boolean(props.previewSurface) || hasFocus),
    target: useInspectorDisclosure('camera:target', true),
    eye: useInspectorDisclosure('camera:eye', true),
    motion: useInspectorDisclosure('camera:motion', true),
  };
  const fields = <CameraFields {...props} groups={groups} />;
  if (!spatial || !props.previewSurface) return fields;
  return (
    <ReviewSpatialToolContext.Provider value={{ ...spatial, focusTarget, setFocusTarget }}>
      {fields}
    </ReviewSpatialToolContext.Provider>
  );
}

/** Selected focus kind and disposable tool choose their precise parameter surface. */
function ReviewFocusParameters(props: FocusParameterProps) {
  const { region, onChange } = props;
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
    if (followingComposition && !props.hasKeys && props.cameraSection !== 'position')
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
    const cameraSection = props.cameraSection ?? 'all';
    const inlineMotion = cameraSection === 'all' && !props.hasKeys;
    return (
      <GalleryCameraFields
        layout="gallery"
        section={cameraSection}
        value={region.perspective}
        preview={props.previewRegion?.perspective}
        keyed={!!props.hasKeys}
        manualFocus={region.depthOfField?.enabled}
        previewSurface={cameraSection === 'position' ? undefined : previewSurface}
        focusActions={
          previewSurface ? (
            <InspectorGroupReset
              label={translate('gallery.videoReview.spatialResetFocus')}
              disabled={!region.depthOfField}
              onClick={() => onChange({ depthOfField: { ...DEFAULT_CAMERA_DEPTH } })}
            />
          ) : null
        }
        showRowMarks={false}
        showPoseSummary={false}
        revealRequest={props.cameraRevealRequest}
        onRevealHandled={props.onCameraRevealHandled}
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
        cursor={inlineMotion ? props.cameraControlModeRow : null}
        cursorSummary={inlineMotion ? props.cursorModeSummary : undefined}
        motionControls={inlineMotion ? props.cameraMotionControls : null}
        motionSummary={inlineMotion ? props.cameraMotionSummary : undefined}
        bindingControl={inlineMotion ? props.bindingControl : null}
      />
    );
  }
  if (region.border)
    return (
      <BorderAppearanceFields
        value={region.border}
        bindingControl={props.bindingControl}
        enterEnabled={region.enter.type !== 'none'}
        exitEnabled={region.exit.type !== 'none'}
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        renderStroke={(choice) => choice}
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
        <>
          {props.lensFollowControls}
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
      ) : undefined;
    return (
      <SpotlightAppearanceFields
        value={spotlight}
        bindingControl={props.bindingControl}
        Details={ReviewDetails}
        preferenceId={
          spotlight.effect === 'magnify'
            ? 'gallery.videoReview.lensPrecisePosition'
            : 'gallery.videoReview.preciseArea'
        }
        onChange={(patch) => onChange(reviewSpotlightPatch(spotlight, patch))}
        onPreview={(patch) =>
          props.onPreview?.(patch ? reviewSpotlightPatch(spotlight, patch) : null)
        }
        framing={{
          renderChoice: (choice) =>
            spotlight.effect === 'magnify' ? (
              <div className="review-lens-shape">{choice}</div>
            ) : (
              choice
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
      {props.bindingControl}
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
    const duration = focusLinkDurationLabel(connection.duration);
    return (
      <ReviewButton
        data-ui="gallery.videoReview.openTransition"
        label={caption + ' · ' + duration}
        className={reviewTextButtonClassName + ' !w-full min-w-0 justify-start [&>span]:w-full'}
        onClick={connection.open}
      >
        <Link2 size={15} aria-hidden="true" />
        <span className="truncate">{caption}</span>
        <span className="ml-auto tabular-nums">{duration}</span>
        <ChevronRight size={14} aria-hidden="true" />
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
      motionBlur={
        quickEditFocusType(region) === 'zoom' ? (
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
        ) : null
      }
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

function focusLinkDurationLabel(duration: number) {
  const value = reviewTimeLabel(duration);
  return value.includes(':')
    ? value
    : translate('gallery.videoReview.intervalSeconds').replace('{value}', value);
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
          <output
            className="block w-full whitespace-nowrap text-right text-[13px] font-normal tabular-nums
            text-[var(--sniptale-color-text-primary)]"
            aria-label={translate('gallery.videoReview.zoomLinkDuration')}
          >
            {focusLinkDurationLabel(gap)}
          </output>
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
  onChange(next: MotionBlurSetting): void;
}) {
  const value = props.value ?? defaultMotionBlur;
  return (
    <div
      className="sniptale-parameter-stack"
      data-ui="gallery.videoReview.motionBlurSettings"
      data-phase={props.phase}
    >
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.focusBlur')}
        description={translate('gallery.videoReview.motionBlur')}
        value={value.enabled}
        onChange={(enabled) => props.onChange({ ...value, enabled })}
      />
      {value.enabled ? (
        <ReviewNumberRow
          label={translate('gallery.videoReview.motionBlurStrength')}
          rangePresentation="field"
          unit="%"
          min={blurStrength.min * 100}
          max={blurStrength.max * 100}
          step={blurStrength.step * 100}
          value={value.strength * 100}
          onChange={(strength) => props.onChange({ ...value, strength: strength / 100 })}
        />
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
