import { PendingFocusOwners, videoItemOwner } from './sequence-rows';
import { graphicIcons, graphicName, isPrivacyTool, type GraphicTool } from './graphic-kind';
import { TransitionScopeField } from '../../ui/presentation-join-fields';
import {
  REVIEW_TRANSITION_MIN_SIDE,
  reviewCutPortionSeconds,
} from '../../features/video/review/transition-edit';
import {
  ReviewTransitionEffectParameters,
  ReviewTransitionPresetField,
} from './transition-preset-fields';
import { createRecordingCursorAvailabilityReader } from '../../workflows/video-review/cursor-trajectory';
import {
  sameCursorAvailabilitySource,
  type CursorAvailabilityInterval,
} from '../../features/video/project/cursor-trajectory/availability';
import {
  projectReviewFocus,
  reviewFocusSourceRange,
} from '../../features/video/review/focus-edits';
import {
  projectReviewCursorMotions,
  projectReviewCursorPath,
  withReviewCursorMotionPath as withCursorMotionPath,
} from '../../features/video/review/timeline-placement';
import {
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from '../../features/video/review/time-segment';
import { isReviewSpeedRate } from '../../features/video/review/speed';
import { SpeedRampInspector, speedMotion, storedMotion } from './speed-ramp';
import { useReviewRecordingHistory } from './use-recording-history';
import {
  hasReviewCursorObservationsInInterval,
  resolveReviewCursorFocusPath,
} from '../../features/video/review/advanced/cursor-focus-path';
import { ReviewTextPhrase } from './speech-phrase';
import { ReviewTextVoiceForm } from './text-voice-panel';
import { ReviewTextRewriteForm } from './text-rewrite-panel';
import { useReviewTextFormMode } from './text-voice-focus';
import type { ReviewTextVoiceAccess } from './use-text-voice';
import { reviewTextRecordingMaximum, type useReviewText } from './use-review-text';
import { reviewInspectorActions, ReviewInspectorSections } from './inspector-sections';
import type { ReviewSpeechFlushRegistration } from './speech-edit-guard';
import { ReviewSpeechPanel } from './speech-panel';
import type { ReviewBeforeAction } from './note-transitions';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import {
  isQuickEditSourceStyleFamilyInherited,
  projectQuickEditSourceStyles,
  resolveQuickEditSourceAppearanceAtTime,
} from '../../features/video/review/advanced/source-style';
import { SequenceControlsContext } from './sequence-controls';
import { inheritedAppearance } from './sequence-styles';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { NumericRow, ToggleField } from '../../ui/compact-inspector-controls';
import type {
  ReviewEdit,
  ReviewSelection,
  ReviewTransitionSettings,
} from '../../features/video/review/types';
import { reviewSelectFieldClassName } from './controls';
import { ReviewOriginalAudioInspector } from './original-audio-inspector';
import { planReviewActionEdits } from '../../features/video/review/action-edits';
import { reviewActionLane } from '../../features/video/review/action-lanes';
import type {
  QuickEditTrack,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import { getCurrentLocale, translate } from '../../platform/i18n';
import { resolveEffectLocaleText } from '@sniptale/runtime-contracts/effect-controls';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { LoadedReview } from './use-session';
import type { useReviewAudio } from './use-review-audio';
import type { useReviewEdits } from './use-edits';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import { ReviewFreezeDuration } from './edit-actions';
import type { useReviewZoomEditor } from './zoom-editor';
import {
  Trash2,
  Volume2,
  WandSparkles,
  type LucideIcon,
  MousePointer2,
  Focus,
  Shapes,
  Captions,
  Webcam,
  Keyboard,
  Mouse,
  ZoomIn,
  Box,
  RectangleHorizontal,
  Search,
  ScanEye,
  Link2,
  Mic,
  Music,
  Snowflake,
  Scissors,
  Gauge,
  Blend,
  Palette,
  PictureInPicture2,
  SquareDashedMousePointer,
  Type,
  VideoOff,
} from 'lucide-react';
import {
  evaluateQuickEditCameraAtTime,
  sampleQuickEditWindow,
} from '../../features/video/review/advanced/scene';
import { SequenceStyleActions } from './sequence-style-actions';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { ReviewSourceStyleInspector } from './source-style-inspector';
import type { ReviewSourceStyleEditor } from './use-source-styles';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  reviewDeleteButtonClassName,
  reviewEventLabel,
  reviewTextButtonClassName,
} from './controls';
import { ReviewActionProperties } from './action-properties';
import { ReviewAudioInspectorSection } from './audio-editor';
import { ReviewAdvancedPanels } from './advanced-panels';
import { ReviewZoomPreview } from './zoom-preview';
import { resolveReviewFocusSampleTime } from './keyframe-markers';
import { resolveEditableFocusTarget } from './focus-keyframe-panel';
import { useZoomPreviewSource } from './use-zoom-preview-source';
import { useSequenceFocusPreview } from './sequence-focus-preview';
import { ReviewWebcamInspector } from './webcam-inspector';
import type { useReviewWebcamEditor } from './webcam-editor';

type EditController = Pick<
  ReturnType<typeof useReviewEdits>,
  | 'selected'
  | 'canApply'
  | 'apply'
  | 'remove'
  | 'changeSelectedRate'
  | 'changeSelectedAudio'
  | 'changeSelectedFreezeDuration'
  | 'changeSelectedFreezeShift'
  | 'changeSelectedTransition'
>;

/** Stable parameter commands name their edit; a replaced selection cannot receive an old field value. */
export function createReviewInspectorEditCommands(read: () => EditController) {
  const selected = (id: string) => {
    const current = read();
    return current.selected?.id === id ? current : null;
  };
  return {
    canApply: (...args: Parameters<EditController['canApply']>) => read().canApply(...args),
    apply: (...args: Parameters<EditController['apply']>) => read().apply(...args),
    remove: (id: string) => selected(id)?.remove(),
    changeRate: (id: string, ...args: Parameters<EditController['changeSelectedRate']>) =>
      selected(id)?.changeSelectedRate(...args),
    changeAudio: (id: string, value: Parameters<EditController['changeSelectedAudio']>[0]) =>
      selected(id)?.changeSelectedAudio(value),
    changeFreezeDuration: (id: string, value: number) =>
      selected(id)?.changeSelectedFreezeDuration(value),
    changeFreezeShift: (
      id: string,
      ...args: Parameters<EditController['changeSelectedFreezeShift']>
    ) => selected(id)?.changeSelectedFreezeShift(...args),
    changeTransition: (id: string, value: ReviewTransitionSettings | null) =>
      selected(id)?.changeSelectedTransition(value),
  };
}
export type ReviewInspectorEditCommands = ReturnType<typeof createReviewInspectorEditCommands>;

type SelectedPropertiesProps = {
  playing?: boolean | undefined;
  registerSpeechFlush?: (owner: ReviewSpeechFlushRegistration) => () => void;
  beforeSpeechAction?: ReviewBeforeAction;
  flushAdvanced?: () => Promise<void>;
  onSelectText?(id: string): void;
  webcam?: ReturnType<typeof useReviewWebcamEditor>;
  webcamRange?: { start: number; end: number } | undefined;
  selection: ReviewSelection;
  advanced: QuickEditAdvancedState;
  editing: {
    selected: ReviewEdit | null;
    commands: ReviewInspectorEditCommands;
    exporter: { index: ReviewMediaIndex | null; phase: 'idle' | 'exporting' | 'publishing' };
  };
  zoom: ReturnType<typeof useReviewZoomEditor>;
  sourceStyles?: ReviewSourceStyleEditor | undefined;
  busy: boolean;
  interactionEditor?: import('./interaction-editor').ReviewInteractionEditor | undefined;
  markers: readonly ReviewTelemetryMarker[];
  onOpenHistory?(): void;
  onActionAudio?: Parameters<typeof ReviewActionProperties>[0]['onActionAudio'];
  onActionAudioAudition?: Parameters<typeof ReviewActionProperties>[0]['onAudition'];
  onStopActionAudioAudition?: (() => void) | undefined;
  onKeyAnimation?(
    ids: readonly string[],
    patch:
      | import('../../features/video/project/action-feedback/key-animation').ReviewKeyPatch
      | null
  ): void;
  onClickAnimation?(
    ids: readonly string[],
    patch: Partial<
      import('../../features/video/review/advanced/click-animation').ReviewClickStyle
    > | null
  ): void;
  onFocus(region: QuickEditZoomRegion): void;
  onPreviewFrame?(time: number): void;
  onPreviewResultFrame?(time: number): void;
  focusTime?: number | undefined;
  mainVideo?: HTMLVideoElement | undefined;
  playback?: ComponentProps<typeof ReviewZoomPreview>['playback'];
  toSourceTime(time: number): number | null;
  resource: LoadedReview;
  audio: Pick<
    ReturnType<typeof useReviewAudio>,
    | 'selected'
    | 'selectedOriginal'
    | 'patchClip'
    | 'removeClip'
    | 'patchOriginal'
    | 'removeOriginal'
  >;
};

/** Selected-object properties share the selection owner, separately from session actions. */
export function ReviewSelectedProperties(props: SelectedPropertiesProps) {
  const { advanced, zoom, busy, editing, resource, audio, selection } = props;
  const marker =
    selection.kind === 'telemetry'
      ? props.markers.find(
          (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
        )
      : undefined;
  const rawEdits = resource.session.getSnapshot().document.edits;
  const edits = useMemo(
    () => resolveQuickEditEffectiveEdits(rawEdits, advanced.ui.mode),
    [rawEdits, advanced.ui.mode]
  );
  const plan = marker
    ? planReviewActionEdits({
        marker,
        duration: resource.source.duration,
        edits,
        regions: advanced.zoom.regions,
        boundaries: editing.exporter.index?.boundaries,
        snapToKeyframes: advanced.ui.mode !== 'advanced',
      })
    : null;
  // Material anchors are projected onto the whole result before key selection.
  const segments = useMemo(
    () => advanced.focusTimeline ?? buildReviewTimeMap(resource.source.duration, edits),
    [advanced.focusTimeline, resource.source.duration, edits]
  );
  const cameraSelected = selection.kind === 'zoom' || selection.kind === 'zoom-link';
  const selectedKeyId = selection.kind === 'zoom' ? selection.keyId : undefined;
  const selectedRegion = cameraSelected
    ? advanced.zoom.regions.find((region) => region.id === zoom.selection)
    : undefined;
  const middle = selectedRegion
    ? resolveReviewFocusSampleTime(selectedRegion, selectedKeyId, segments)
    : 0;
  const montage = useSequenceFocusPreview(selectedRegion, middle, false);
  const frame = montage?.frame;
  const sample = frame?.sample;
  const miniSource = sample?.source ?? resource.source;
  const miniSourceTime = montage
    ? (sample?.address.sourceTime ?? null)
    : selectedRegion
      ? props.toSourceTime(middle)
      : 0;
  const miniHistory = montage
    ? (montage.history?.historyProject ?? undefined)
    : resource.historyProject;
  const miniTelemetry = montage ? (montage.history?.telemetry ?? null) : resource.telemetry;
  const miniSegments = frame?.run?.segments ?? segments;
  const previewLoader = useZoomPreviewSource(
    montage ? (montage.material?.file ?? null) : resource.file
  );
  const miniNeedsCursor =
    selectedRegion?.effect === '3d'
      ? (zoom.previewRegion(selectedRegion).cursorComposition?.mode ?? 'off') !== 'off'
      : !!selectedRegion &&
        (selectedRegion.followCursor ?? advanced.cursorFocusPath?.mode === 'follow');
  const selectedHistory = useReviewRecordingHistory(
    {
      source: miniSource,
      telemetry: miniTelemetry,
      ...(miniNeedsCursor && miniHistory ? { historyProject: miniHistory } : {}),
    },
    miniSourceTime ?? 0,
    selection
  );
  const cursorPath = useMemo(
    () =>
      cameraSelected
        ? withCursorMotionPath(
            resolveReviewCursorFocusPath(
              selectedHistory.telemetry ?? null,
              miniSource,
              advanced.cursorFocusPath
            ),
            advanced.cursorMotionEnabled !== false && advanced.ui.tracks.cursorMotion !== false
              ? advanced.cursorMotions
              : undefined
          )
        : undefined,
    [
      cameraSelected,
      selectedHistory.telemetry,
      miniSource,
      advanced.cursorFocusPath,
      advanced.cursorMotions,
      advanced.ui.tracks.cursorMotion,
      advanced.cursorMotionEnabled,
    ]
  );
  const sourceStyleSlices = useMemo(
    () =>
      projectQuickEditSourceStyles(
        advanced.ui.mode === 'advanced' ? advanced.sourceStyles : undefined,
        segments,
        {
          background: advanced.background,
          windowHeader: advanced.windowHeader,
          sourceFilters: advanced.sourceFilters,
        }
      ),
    [
      advanced.ui.mode,
      advanced.sourceStyles,
      segments,
      advanced.background,
      advanced.windowHeader,
      advanced.sourceFilters,
    ]
  );
  const regionId = selectedRegion?.id,
    start = selectedRegion?.start,
    end = selectedRegion?.end;
  const anchorStart = selectedRegion?.sourceAnchor?.start,
    anchorEnd = selectedRegion?.sourceAnchor?.end;
  const sourceInterval = useMemo(() => {
    if (!regionId || start === undefined || end === undefined) return null;
    const range =
      anchorStart !== undefined && anchorEnd !== undefined
        ? { start: anchorStart, end: anchorEnd }
        : reviewFocusSourceRange({ start, end }, miniSegments);
    return range ? { startTime: range.start, duration: range.end - range.start } : null;
  }, [regionId, start, end, anchorStart, anchorEnd, miniSegments]);
  const inlineCursorPath = useMemo(
    () =>
      cameraSelected
        ? resolveReviewCursorFocusPath(
            miniTelemetry?.cursorTrajectory ? null : miniTelemetry,
            miniSource,
            advanced.cursorFocusPath
          )
        : undefined,
    [cameraSelected, miniTelemetry, miniSource, advanced.cursorFocusPath]
  );
  const enabledCursorMotions =
    advanced.cursorMotionEnabled !== false && advanced.ui.tracks.cursorMotion !== false
      ? advanced.cursorMotions
      : undefined;
  const spatialCursor = useMemo(
    () =>
      selectedRegion?.effect === '3d'
        ? spatialCursorAvailability(
            selectedRegion,
            miniSegments,
            inlineCursorPath,
            enabledCursorMotions
          )
        : null,
    [selectedRegion, miniSegments, inlineCursorPath, enabledCursorMotions]
  );
  const cursor = useSelectedCursorAvailability(
    miniHistory,
    spatialCursor?.intervals ?? (sourceInterval ? [sourceInterval] : []),
    spatialCursor?.inline ??
      cursorPathIntersects(
        sourceInterval,
        withCursorMotionPath(inlineCursorPath, enabledCursorMotions)
      ),
    regionId
  );
  const selectedSourceStyle =
    selection.kind === 'source-style' &&
    advanced.ui.mode === 'advanced' &&
    props.sourceStyles &&
    props.sourceStyles.selected &&
    props.sourceStyles.selected.id === selection.id
      ? { editor: props.sourceStyles, style: props.sourceStyles.selected }
      : null;
  return (
    <>
      <fieldset disabled={busy || editing.exporter.phase !== 'idle'} className="min-w-0 space-y-3">
        {(selection.kind === 'webcam' ||
          selection.kind === 'webcam-position' ||
          selection.kind === 'webcam-hidden') &&
        advanced.ui.mode === 'advanced' &&
        props.webcam ? (
          <ReviewWebcamInspector editor={props.webcam} range={props.webcamRange} />
        ) : selection.kind === 'telemetry' ? (
          <ReviewActionProperties
            interactionEditor={props.interactionEditor}
            marker={marker}
            actionAudio={advanced.actionAudio}
            onActionAudio={props.onActionAudio}
            onAudition={props.onActionAudioAudition}
            onStopAudition={props.onStopActionAudioAudition}
            keyAnimations={advanced.keyAnimations}
            onKeyAnimation={props.onKeyAnimation}
            animations={advanced.clickAnimations}
            onOpenHistory={props.onOpenHistory}
            onClickAnimation={props.onClickAnimation}
            plan={plan}
            busy={busy || editing.exporter.phase !== 'idle'}
            onEdit={(kind) => {
              if (plan && !plan.removed) void editing.commands.apply(kind, plan.range);
            }}
            onFocus={() => {
              if (plan?.focus) props.onFocus(plan.focus);
            }}
          />
        ) : selection.kind === 'original-audio' ? (
          <SelectedOriginalAudio audio={audio} resource={resource} advanced={advanced} />
        ) : selection.kind === 'audio' && advanced.ui.mode === 'advanced' ? (
          <>
            {selection.lane === 'voiceover' &&
            audio.selected?.lane === 'voiceover' &&
            props.beforeSpeechAction &&
            props.flushAdvanced &&
            props.registerSpeechFlush ? (
              <ReviewSpeechPanel
                key={audio.selected.clip.id}
                session={resource.session}
                target={{ kind: 'voiceover', clipId: audio.selected.clip.id }}
                beforeAction={props.beforeSpeechAction}
                flushAdvanced={props.flushAdvanced}
                registerSpeechFlush={props.registerSpeechFlush}
                mainVideo={props.mainVideo}
                resultTime={props.focusTime}
                {...(props.onPreviewFrame ? { onJump: props.onPreviewFrame } : {})}
                renderSections={(recognition, applying) => (
                  <ReviewAudioInspectorSection
                    playing={props.playing}
                    resultTime={props.focusTime}
                    advanced={advanced}
                    audio={audio}
                    busy={busy || applying}
                    recognition={recognition}
                  />
                )}
                {...(props.onSelectText ? { onSelectText: props.onSelectText } : {})}
              />
            ) : (
              <ReviewAudioInspectorSection
                playing={props.playing}
                resultTime={props.focusTime}
                advanced={advanced}
                audio={audio}
                busy={busy}
              />
            )}
          </>
        ) : selectedSourceStyle ? (
          <SelectedSourceStyle
            time={props.focusTime}
            key={selectedSourceStyle.style.id}
            style={selectedSourceStyle.style}
            advanced={advanced}
            sourceStyles={selectedSourceStyle.editor}
            resource={resource}
            busy={busy || editing.exporter.phase !== 'idle'}
          />
        ) : selection.kind === 'edit' && editing.selected ? (
          <SelectedEdit editing={editing} advanced={advanced} busy={busy} segments={segments} />
        ) : selection.kind === 'zoom' || selection.kind === 'zoom-link' ? (
          <ReviewAdvancedPanels
            advanced={advanced}
            {...(cursorPath ? { cursorPath } : {})}
            cursorAvailable={cursor.available}
            cursorPending={cursor.pending}
            focusTime={props.focusTime ?? middle}
            busy={busy || editing.exporter.phase !== 'idle'}
            zoom={zoom}
            zoomPreview={(region, previewing = false) => (
              <SelectedFocusPreview
                model={props}
                region={region}
                previewing={previewing}
                selectedKeyId={selectedKeyId}
                selected={montage}
                selectedHistory={selectedHistory}
                needsCursor={miniNeedsCursor}
                miniSourceTime={miniSourceTime}
                previewLoader={previewLoader}
                segments={segments}
                sourceStyleSlices={sourceStyleSlices}
                cursorAvailable={cursor.available}
              />
            )}
          />
        ) : null}
      </fieldset>
    </>
  );
}

const noPreviewTicks = () => () => {};
const noResultTime = () => null;

/** Only the visible miniature follows playback. Controls stay attached to the selected key. */
function SelectedFocusPreview({
  model: props,
  region,
  previewing,
  selectedKeyId,
  selected,
  selectedHistory,
  needsCursor,
  miniSourceTime,
  previewLoader,
  segments,
  sourceStyleSlices,
  cursorAvailable,
}: {
  model: SelectedPropertiesProps;
  region: QuickEditZoomRegion;
  previewing: boolean;
  selectedKeyId: string | undefined;
  selected: ReturnType<typeof useSequenceFocusPreview>;
  selectedHistory: ReturnType<typeof useReviewRecordingHistory>;
  needsCursor: boolean;
  miniSourceTime: number | null;
  previewLoader: ReturnType<typeof useZoomPreviewSource>;
  segments: readonly ReviewTimeSegment[];
  sourceStyleSlices: ReturnType<typeof projectQuickEditSourceStyles>;
  cursorAvailable: boolean;
}) {
  const { zoom, advanced, resource, editing, busy } = props;
  const target = resolveEditableFocusTarget(region, selectedKeyId, segments);
  const previewTarget = resolveEditableFocusTarget(
    previewing ? zoom.previewRegion(region) : region,
    selectedKeyId,
    segments
  );
  const targetTime = resolveReviewFocusSampleTime(region, selectedKeyId, segments);
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const live = props.playback && clock?.readResult ? clock : null;
  const resultTime = useSyncExternalStore(
    live?.subscribe ?? noPreviewTicks,
    live?.readResult ?? noResultTime
  );
  const sampleTime = props.playback ? (resultTime ?? props.focusTime ?? targetTime) : targetTime;
  const active = useSequenceFocusPreview(
    props.playback && selected ? region : undefined,
    sampleTime,
    true,
    selected
  );
  const montage = active ?? selected;
  const frame = montage?.frame;
  const sample = frame?.sample;
  const miniSource = sample?.source ?? resource.source;
  // The key stays pinned for editing. A playing camera can be many archive blocks away.
  const sourceTime = montage ? sample?.address.sourceTime : live?.read();
  const followLive = !!props.playback && needsCursor && sourceTime !== undefined;
  const recording = montage ? montage.history : resource;
  const history = useReviewRecordingHistory(
    {
      source: miniSource,
      telemetry: followLive ? (recording?.telemetry ?? null) : null,
      ...(followLive && recording?.historyProject
        ? { historyProject: recording.historyProject }
        : {}),
    },
    sourceTime ?? 0,
    props.selection
  );
  const facts = followLive
    ? history.cameraTelemetry
    : montage && montage.material !== selected?.material
      ? (montage.history?.telemetry ?? null)
      : selectedHistory.telemetry;
  const appearance =
    sample?.appearance ??
    resolveQuickEditSourceAppearanceAtTime(advanced, sourceStyleSlices, sampleTime);
  const baseRevision = zoom.revision(region);
  const spatialRevision = selectedKeyId ? `${baseRevision}::key:${selectedKeyId}` : baseRevision;
  const staleSelectedKey = Boolean(selectedKeyId) && !target.selectedKey;
  const poseBlocked = target.unreachable || target.requiresKeySelection || staleSelectedKey;
  const hasCursor = cursorAvailable;
  const background = sampleQuickEditWindow(appearance.background, sampleTime);
  const canvas = frame?.canvas ?? advanced.canvas;
  const timeline = frame?.run?.segments ?? segments;
  const pendingOwners = useContext(PendingFocusOwners);
  const regions = useMemo(
    () =>
      selectedReviewCameraRegions(
        props,
        facts,
        previewing,
        miniSource,
        timeline,
        region.id,
        pendingOwners
      ),
    [props, facts, previewing, miniSource, timeline, region.id, pendingOwners]
  );
  let playback = props.playback;
  if (playback && (montage || live)) {
    const camera = evaluateQuickEditCameraAtTime(regions, sampleTime, {
      source: miniSource,
      canvas,
      background,
      windowHeader: appearance.windowHeader,
    });
    if (!montage) {
      playback = {
        ...playback,
        camera,
        ...(playback.source &&
          sourceTime !== undefined && { source: { ...playback.source, time: sourceTime } }),
      };
    } else if (montage.material && sample) {
      const source = {
        url: montage.material.url,
        time: sample.address.sourceTime,
        segmentStart: sample.segment.sourceStart - (sample.clip.syncOffset ?? 0),
        seekRevision: playback.source?.seekRevision ?? 0,
      };
      playback = { video: playback.video, camera, source };
    } else playback = undefined;
  }
  return (
    <ReviewZoomPreview
      media={montage}
      disabled={
        busy ||
        editing.exporter.phase !== 'idle' ||
        selectedHistory.pending ||
        (!!montage && !montage.material) ||
        poseBlocked
      }
      region={selectedPreviewComposition(previewTarget.editableRegion, hasCursor)}
      selectedKeyId={selectedKeyId}
      previewing={previewing}
      cursorFollowing={
        !region.spotlight &&
        !region.border &&
        region.effect !== '3d' &&
        (region.followCursor ?? advanced.cursorFocusPath?.mode === 'follow')
      }
      spatialEdit={{
        region: selectedPreviewComposition(target.editableRegion, hasCursor),
        revision: spatialRevision,
        enabled: advanced.zoom.enabled && !poseBlocked,
        axis: zoom.spatialAxis,
        onAxis: zoom.setSpatialAxis,
        onCommit: (revision, patch) => {
          if (revision !== spatialRevision) return;
          const adapted = target.toRegionPatch(patch);
          if (adapted) zoom.changeAtRevision(region.id, baseRevision, adapted);
        },
      }}
      focus={{ regions, time: sampleTime }}
      background={background}
      sourceFilters={appearance.sourceFilters}
      source={miniSource}
      canvas={canvas}
      windowHeader={appearance.windowHeader}
      sourceTime={
        target.unreachable || (montage && props.playback)
          ? null
          : montage
            ? miniSourceTime
            : props.toSourceTime(targetTime)
      }
      onInteract={
        poseBlocked || (!props.onPreviewResultFrame && !props.onPreviewFrame)
          ? undefined
          : (sourceTime) => {
              if (props.onPreviewResultFrame) props.onPreviewResultFrame(targetTime);
              else props.onPreviewFrame?.(montage ? targetTime : sourceTime);
            }
      }
      loadFrame={previewLoader}
      playback={playback}
      onChange={(patch) => {
        const adapted = target.toRegionPatch(patch);
        if (adapted) zoom.change(region.id, adapted);
      }}
      onPreview={(patch) => {
        if (patch === null) {
          zoom.preview(region.id, null);
          return;
        }
        const adapted = target.toRegionPatch(patch);
        if (adapted) zoom.preview(region.id, adapted);
      }}
    />
  );
}

function selectedPreviewComposition(region: QuickEditZoomRegion, hasCursor: boolean) {
  if (region.effect !== '3d' || hasCursor || !region.cursorComposition) return region;
  return { ...region, cursorComposition: { ...region.cursorComposition, mode: 'off' as const } };
}

/** The selected preview consumes the source/time-mapped camera policy shared with export. */
function selectedReviewCameraRegions(
  props: SelectedPropertiesProps,
  facts: LoadedReview['telemetry'],
  previewing: boolean,
  source: LoadedReview['source'],
  focusTimeline: readonly ReviewTimeSegment[],
  selectedId: string,
  pendingOwners?: ReadonlyMap<string, string>
) {
  const { advanced, zoom } = props;
  const sequence = props.resource.session.getSnapshot().document.sequence;
  const trackId = sequence && videoItemOwner(sequence, 'focus', selectedId, pendingOwners);
  const items = sequence
    ? advanced.zoom.regions.filter(
        (item) => videoItemOwner(sequence, 'focus', item.id, pendingOwners) === trackId
      )
    : advanced.zoom.regions;
  const regions = previewing ? items.map((region) => zoom.previewRegion(region)) : items;
  return resolveQuickEditEffectiveState(
    {
      ...advanced,
      zoom: { ...advanced.zoom, regions },
      focusTimeline,
    },
    { facts, source }
  ).zoomRegions;
}

function overlapsSelected(
  resource: LoadedReview,
  interval: { start: number; end: number },
  kind: 'cut' | 'speed',
  mutedOnly = false
) {
  return resource.session
    .getSnapshot()
    .document.edits.some(
      (edit) =>
        edit.kind === kind &&
        (!mutedOnly || (edit.kind === 'speed' && edit.audio === 'mute')) &&
        edit.start < interval.end &&
        edit.end > interval.start
    );
}

function SelectedOriginalAudio(
  props: Pick<SelectedPropertiesProps, 'audio' | 'resource' | 'advanced'>
) {
  const { audio, resource, advanced } = props;
  const selected = audio.selectedOriginal;
  return (
    <ReviewOriginalAudioInspector
      audio={audio}
      duration={resource.source.duration}
      originalMuted={advanced.audio.original.muted}
      speedMuted={!!selected && overlapsSelected(resource, selected, 'speed', true)}
    />
  );
}

function SelectedSourceStyle(props: {
  time?: number | undefined;
  style: NonNullable<ReviewSourceStyleEditor['selected']>;
  advanced: QuickEditAdvancedState;
  sourceStyles: ReviewSourceStyleEditor;
  resource: LoadedReview;
  busy: boolean;
}) {
  const { style, advanced, sourceStyles, resource, busy } = props;
  const styleId = style.id;
  const controls = useContext(SequenceControlsContext);
  const track = controls?.track;
  const stored = track?.styles.find((item) => item.id === styleId);
  const time = controls?.time ?? style.start;
  const base = track
    ? inheritedAppearance(track, time >= style.start && time < style.end ? time : style.start)
    : advanced;
  const disabled =
    busy ||
    !!track?.locked ||
    !!controls?.blocked ||
    !!controls?.styleLocked ||
    !!advanced.ui.lockedTracks?.style ||
    !!advanced.ui.lockedTracks?.source;
  const inheritBackground = isQuickEditSourceStyleFamilyInherited(style, 'background');
  const inheritHeader = isQuickEditSourceStyleFamilyInherited(style, 'windowHeader');
  const inheritFilters = isQuickEditSourceStyleFamilyInherited(style, 'sourceFilters');
  const windowHeader = inheritHeader ? base.windowHeader : style.windowHeader;
  const sourceFilters = inheritFilters ? base.sourceFilters : style.sourceFilters;
  const headerIdentity = `${resource.snapshot?.workspace.aggregateId ?? 'source'}:source-style:${styleId}`;
  return (
    <div className="space-y-3" data-ui="gallery.videoReview.selectedSourceStyle">
      <ReviewSourceStyleInspector
        videoOnly
        time={props.time}
        background={base.background}
        windowHeader={windowHeader}
        headerIdentity={headerIdentity}
        sourceFilters={sourceFilters}
        inheritance={{
          background: inheritBackground,
          windowHeader: inheritHeader,
          sourceFilters: inheritFilters,
          onChange: (family, inherit) => {
            if (!disabled) {
              if (track) sourceStyles.setFamilyInherited(styleId, family, inherit, base);
              else sourceStyles.setFamilyInherited(styleId, family, inherit);
            }
          },
        }}
        transitions={{
          enter: style.enter,
          exit: style.exit,
          onChange: (edge, value) => {
            if (!disabled) sourceStyles.updateTransition(styleId, edge, value);
          },
        }}
        binding={
          track && stored && controls ? (
            <InspectorTimingBindingField
              value={stored.binding}
              disabled={disabled}
              onChange={(binding) =>
                controls.apply({
                  kind: 'style',
                  trackId: track.id,
                  style: { ...stored, binding },
                  replace: false,
                })
              }
            />
          ) : undefined
        }
        actions={
          <>
            <SequenceStyleActions
              id={styleId}
              disabled={disabled}
              select={(id) => sourceStyles.select(id)}
            />
            <ReviewButton
              selectionAction="delete"
              label={translate('gallery.videoReview.deleteSelected')}
              className={`${reviewDeleteButtonClassName} !w-full justify-start`}
              disabled={disabled}
              onClick={() => {
                if (!disabled) sourceStyles.remove(styleId);
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>{translate('gallery.videoReview.deleteSelected')}</span>
            </ReviewButton>
          </>
        }
        disabled={disabled}
        pending={false}
        onWindowHeaderChange={(header) => {
          if (!disabled && !inheritHeader) sourceStyles.updateWindowHeader(styleId, header);
        }}
        onSourceFiltersChange={(filters) => {
          if (!disabled && !inheritFilters) sourceStyles.updateSourceFilters(styleId, filters);
        }}
      />
    </div>
  );
}

function SelectedEdit(
  props: Pick<SelectedPropertiesProps, 'editing' | 'advanced' | 'busy'> & {
    segments: readonly ReviewTimeSegment[];
  }
) {
  const { editing } = props;
  const busy = props.busy || editing.exporter.phase !== 'idle';
  const advancedMode = props.advanced.ui.mode === 'advanced';
  const selected = editing.selected!;
  if (!advancedMode && (selected.kind === 'freeze' || selected.kind === 'transition')) return null;
  if (selected.kind === 'freeze')
    return (
      <div className="space-y-3">
        <div className="sniptale-parameter-stack">
          <ReviewFreezeDuration
            key={selected.id}
            duration={selected.duration}
            disabled={busy}
            onChange={(value) => {
              void editing.commands.changeFreezeDuration(selected.id, value);
            }}
          />
          <ToggleField
            presentation="segments"
            label={translate('gallery.videoReview.freezeShiftCamera')}
            value={selected.shiftCamera !== false}
            disabled={busy}
            onChange={(value) =>
              void editing.commands.changeFreezeShift(selected.id, 'camera', value)
            }
          />
          <ToggleField
            presentation="segments"
            label={translate('gallery.videoReview.freezeShiftAudio')}
            value={selected.shiftAudio !== false}
            disabled={busy}
            onChange={(value) =>
              void editing.commands.changeFreezeShift(selected.id, 'audio', value)
            }
          />
        </div>
        <ReviewInspectorSections
          sections={[
            reviewInspectorActions(
              <ReviewButton
                selectionAction="delete"
                label={translate('gallery.videoReview.deleteSelected')}
                className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                disabled={busy}
                onClick={() => void editing.commands.remove(selected.id)}
              >
                <Trash2 size={15} aria-hidden />
                <span>{translate('gallery.videoReview.deleteSelected')}</span>
              </ReviewButton>
            ),
          ]}
        />
      </div>
    );
  const first = props.segments.find(
    (part) => part.sourceEnd > selected.start || part.sourceStart === selected.start
  );
  const holds = props.segments.flatMap((part) =>
    part.kind === 'freeze' && part.sourceStart >= selected.start && part.sourceStart < selected.end
      ? [{ at: part.sourceStart, duration: part.resultEnd - part.resultStart }]
      : []
  );
  const primarySection =
    selected.kind === 'speed'
      ? {
          id: 'speed',
          label: translate('gallery.videoReview.speedMode'),
          icon: Gauge,
          content: (
            <SpeedRampInspector
              key={JSON.stringify([
                selected.id,
                selected.start,
                selected.end,
                selected.rate,
                selected.ramp,
              ])}
              id={selected.id}
              sourceAxis
              motion={speedMotion(
                { sourceStart: selected.start, sourceEnd: selected.end },
                selected.rate,
                selected.ramp
              )}
              start={first?.resultStart ?? selected.start}
              extent={selected.end - selected.start}
              holds={holds}
              holdSeconds={holds.reduce((n, h) => n + h.duration, 0)}
              disabled={busy}
              audio={selected.audio}
              audible={!!editing.exporter.index?.audioCodec}
              onChange={(next) =>
                editing.commands.changeRate(
                  selected.id,
                  next.profile.rate,
                  isReviewSpeedRate(next.profile.rate) ? storedMotion(next) : next.store()
                )
              }
              onAudio={(value) => editing.commands.changeAudio(selected.id, value)}
            />
          ),
        }
      : advancedMode
        ? {
            id: 'transition',
            label: translate(
              selected.kind === 'transition'
                ? 'gallery.videoReview.transitionMode'
                : 'gallery.videoReview.cutTransition'
            ),
            icon: Blend,
            content: (
              <CutTransitionFields
                key={selected.id}
                edit={selected}
                disabled={busy}
                onChange={(value) => editing.commands.changeTransition(selected.id, value)}
              />
            ),
          }
        : null;
  return (
    <div className="space-y-3">
      <ReviewInterval start={selected.start} end={selected.end} />
      <ReviewInspectorSections
        sections={[
          ...(primarySection ? [primarySection] : []),
          reviewInspectorActions(
            <ReviewButton
              selectionAction="delete"
              label={translate('gallery.videoReview.deleteSelected')}
              className={`${reviewDeleteButtonClassName} !w-full justify-start`}
              disabled={busy}
              onClick={() => void editing.commands.remove(selected.id)}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>{translate('gallery.videoReview.deleteSelected')}</span>
            </ReviewButton>
          ),
        ]}
      />
    </div>
  );
}

function authoredTransition(
  edit: Extract<ReviewEdit, { kind: 'cut' | 'transition' }>
): ReviewTransitionSettings | null {
  return edit.kind === 'cut'
    ? (edit.transition ?? null)
    : { ...edit.effect, before: edit.split - edit.start, after: edit.end - edit.split };
}

/** One local gesture draft; the existing edit command remains the only durable writer. */
function CutTransitionFields(props: {
  edit: Extract<ReviewEdit, { kind: 'cut' | 'transition' }>;
  disabled: boolean;
  onChange(value: ReviewTransitionSettings | null): Promise<boolean> | undefined;
}) {
  const settings = useMemo(() => authoredTransition(props.edit), [props.edit]);
  return (
    <ReviewJoinFields
      value={settings}
      standalone={props.edit.kind === 'transition'}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  );
}

export function ReviewJoinFields(props: {
  value: ReviewTransitionSettings | null;
  disabled: boolean;
  standalone?: boolean;
  onChange(value: ReviewTransitionSettings | null): Promise<boolean> | undefined;
}) {
  const standalone = props.standalone;
  const [draft, setDraft] = useState(props.value);
  const [saving, setSaving] = useState(false);
  const disabled = saving || props.disabled;
  const pending = useRef(false);
  const accepted = useRef(props.value);
  useEffect(() => {
    accepted.current = props.value;
    setDraft(props.value);
  }, [props.value]);
  const commit = async (value: ReviewTransitionSettings | null) => {
    if (pending.current) return;
    const next = value && value.before + value.after > 0 ? value : null;
    if (JSON.stringify(next) === JSON.stringify(accepted.current)) return;
    pending.current = true;
    setSaving(true);
    setDraft(next);
    try {
      if (await props.onChange(next)) accepted.current = next;
      else setDraft(accepted.current);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const total = draft ? draft.before + draft.after : 0;
  const change = (field: 'total' | 'before' | 'after', value: number) => {
    if (!draft) return null;
    if (standalone && field !== 'total') {
      const portion = Math.max(
        REVIEW_TRANSITION_MIN_SIDE,
        Math.min(total - REVIEW_TRANSITION_MIN_SIDE, value)
      );
      const before = field === 'before' ? portion : total - portion;
      return { ...draft, before, after: total - before };
    }
    const next =
      field === 'total'
        ? {
            ...draft,
            before: total > 0 ? (value * draft.before) / total : value / 2,
            after: total > 0 ? (value * draft.after) / total : value / 2,
          }
        : { ...draft, [field]: value };
    return next;
  };
  const timingField = (current: ReviewTransitionSettings, field: 'total' | 'before' | 'after') => (
    <NumericRow
      appearance="plain"
      className="w-full"
      label={translate(
        field === 'total'
          ? 'gallery.videoReview.zoomTransitionDuration'
          : field === 'before'
            ? 'gallery.videoReview.cutTransitionBefore'
            : 'gallery.videoReview.cutTransitionAfter'
      )}
      value={field === 'total' ? total : current[field]}
      disabled={disabled}
      min={standalone ? REVIEW_TRANSITION_MIN_SIDE : 0}
      max={
        standalone
          ? Math.max(REVIEW_TRANSITION_MIN_SIDE, total - REVIEW_TRANSITION_MIN_SIDE)
          : field === 'total'
            ? reviewCutPortionSeconds.max
            : reviewCutPortionSeconds.max - current[field === 'before' ? 'after' : 'before']
      }
      unit="s"
      step={reviewCutPortionSeconds.step}
      precision={3}
      onPreviewValue={(value) => setDraft(change(field, value))}
      onCancelValue={() => setDraft(accepted.current)}
      onCommitValue={(value) => void commit(change(field, value))}
    />
  );
  const sides = draft ? (
    <>
      {timingField(draft, 'before')}
      {timingField(draft, 'after')}
    </>
  ) : null;
  return (
    <fieldset
      disabled={disabled}
      aria-busy={saving}
      className="min-w-0 sniptale-parameter-stack"
      data-ui="gallery.videoReview.cutTransition"
    >
      <ReviewTransitionPresetField
        label={translate(
          standalone ? 'gallery.videoReview.transitionMode' : 'gallery.videoReview.cutTransition'
        )}
        value={draft}
        allowNone={!standalone}
        disabled={disabled}
        onChange={(choice) => {
          if (!choice) {
            void commit(null);
            return;
          }
          const timing = {
            before: draft?.before ?? reviewCutPortionSeconds.initial,
            after: draft?.after ?? reviewCutPortionSeconds.initial,
            ...(draft?.scope ? { scope: draft.scope } : {}),
          };
          void commit({ ...timing, ...choice });
        }}
      />
      {draft ? (
        <>
          <TransitionScopeField
            className={reviewSelectFieldClassName}
            scope={draft.scope}
            onChange={(scope) => {
              const { scope: _scope, ...settings } = draft;
              void commit(scope === 'video' ? { ...settings, scope } : settings);
            }}
          />
          <ReviewTransitionEffectParameters
            value={draft}
            disabled={disabled}
            timing={standalone ? sides : timingField(draft, 'total')}
            onChange={(choice) => {
              const timing = {
                before: draft.before,
                after: draft.after,
                ...(draft.scope ? { scope: draft.scope } : {}),
              };
              void commit({ ...timing, ...choice });
            }}
          />
          {!standalone && (
            <ReviewDetails
              label={translate('gallery.videoReview.presentationJoinTiming')}
              preferenceId="cut.transition.timing"
            >
              {sides}
            </ReviewDetails>
          )}
        </>
      ) : null}
    </fieldset>
  );
}

type ReviewAnnotationSelectionMeta = {
  isLive?: boolean;
  shapeKind?: GraphicTool | undefined;
  isTextClip?: boolean | undefined;
  isEffectInstance?: boolean | undefined;
  documentLabel?: Parameters<typeof resolveEffectLocaleText>[0] | undefined;
  locale?: string | undefined;
};

/** Header glyphs follow the selected timeline object's visible kind. */
export function reviewSelectionIcon(
  state: Pick<SelectedPropertiesProps, 'selection' | 'markers' | 'advanced'> & {
    editing: Pick<SelectedPropertiesProps['editing'], 'selected'>;
    annotation?: ReviewAnnotationSelectionMeta | undefined;
    track?: QuickEditTrack | undefined;
    zoomRegion?: QuickEditZoomRegion | undefined;
  }
): LucideIcon | undefined {
  const selection = state.selection;
  switch (selection.kind) {
    case 'cursor-motion':
      return MousePointer2;
    case 'cursor-focus':
      return Focus;
    case 'annotation-effect':
      if (state.annotation && isPrivacyTool(state.annotation.shapeKind))
        return graphicIcons[state.annotation.shapeKind];
      return state.annotation?.isTextClip
        ? Type
        : state.annotation?.isEffectInstance
          ? SquareDashedMousePointer
          : Shapes;
    case 'text':
      return Captions;
    case 'webcam':
      return Webcam;
    case 'webcam-position':
      return PictureInPicture2;
    case 'webcam-hidden':
      return VideoOff;
    case 'telemetry': {
      const marker = state.markers.length
        ? state.markers.find(
            (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
          )
        : undefined;
      if (marker) return reviewActionLane(marker) === 0 ? Keyboard : Mouse;
      return state.track === 'keyboard' ? Keyboard : Mouse;
    }
    case 'zoom': {
      const region =
        'zoomRegion' in state
          ? state.zoomRegion
          : state.advanced.zoom.regions.find((item) => item.id === selection.id);
      return region?.effect === '3d'
        ? Box
        : region?.border
          ? RectangleHorizontal
          : region?.spotlight?.effect === 'magnify'
            ? Search
            : region?.spotlight
              ? ScanEye
              : ZoomIn;
    }
    case 'zoom-link':
      return Link2;
    case 'original-audio':
      return Volume2;
    case 'audio':
      return selection.lane === 'voiceover' ? Mic : Music;
    case 'source-style':
      return Palette;
    case 'edit':
      return state.editing.selected?.kind === 'freeze'
        ? Snowflake
        : state.editing.selected?.kind === 'cut'
          ? Scissors
          : state.editing.selected?.kind === 'transition'
            ? Blend
            : Gauge;
    case 'annotation':
    case 'none':
      return undefined;
  }
}

export function reviewSelectionLabel(
  state: Pick<SelectedPropertiesProps, 'selection' | 'markers' | 'advanced'> & {
    editing: Pick<SelectedPropertiesProps['editing'], 'selected'>;
    annotation?: ReviewAnnotationSelectionMeta | undefined;
  }
): string | undefined {
  const selection = state.selection;
  if (selection.kind === 'cursor-motion') return translate('gallery.videoReview.cursorMotionTrack');
  if (selection.kind === 'cursor-focus')
    return translate('videoEditor.sidebar.cursorFocusPathTitle');
  if (selection.kind === 'annotation-effect') {
    if (state.annotation?.isLive) return translate('gallery.videoReview.liftRegion');
    if (state.annotation?.shapeKind) return graphicName(state.annotation.shapeKind);
    if (state.annotation?.isTextClip) return translate('gallery.videoReview.annotationText');
    const localized = state.annotation?.documentLabel
      ? resolveEffectLocaleText(
          state.annotation.documentLabel,
          state.annotation.locale ?? getCurrentLocale()
        ).trim()
      : '';
    return localized || translate('gallery.videoReview.annotationName');
  }
  if (selection.kind === 'text') return translate('gallery.videoReview.textFragment');
  if (
    selection.kind === 'webcam' ||
    selection.kind === 'webcam-position' ||
    selection.kind === 'webcam-hidden'
  )
    return translate('gallery.videoReview.webcam');
  if (selection.kind === 'telemetry') {
    const marker = state.markers.find(
      (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
    );
    return reviewEventLabel(marker?.eventType ?? '');
  }
  if (selection.kind === 'zoom') {
    const region = state.advanced.zoom.regions.find((item) => item.id === selection.id);
    return translate(
      region?.effect === '3d'
        ? 'gallery.videoReview.focus3d'
        : region?.border
          ? 'gallery.videoReview.focusBorder'
          : region?.spotlight?.effect === 'magnify'
            ? 'gallery.videoReview.focusLens'
            : region?.spotlight
              ? 'gallery.videoReview.focusSpotlight'
              : 'gallery.videoReview.zoomRegionLabel'
    );
  }
  if (selection.kind === 'zoom-link') return translate('gallery.videoReview.zoomLinkSettings');
  if (selection.kind === 'original-audio')
    return translate('gallery.videoReview.originalAudioRange');
  if (selection.kind === 'audio')
    return translate(
      selection.lane === 'voiceover'
        ? 'gallery.videoReview.audioVoiceover'
        : 'gallery.videoReview.audioMusic'
    );
  if (selection.kind === 'source-style') return translate('gallery.videoReview.overlayStyle');
  if (selection.kind === 'edit' && state.editing.selected)
    return translate(
      state.editing.selected.kind === 'freeze'
        ? 'gallery.videoReview.freezeFrame'
        : state.editing.selected.kind === 'cut'
          ? 'gallery.videoReview.cutLabel'
          : state.editing.selected.kind === 'transition'
            ? 'gallery.videoReview.transitionMode'
            : 'gallery.videoReview.speedMode'
    );
  return undefined;
}

/** Text selection owns only its fragment form; existing media inspectors keep their routing. */
export function ReviewSelectedTextProperties(props: {
  editor: ReturnType<typeof useReviewText>;
  id: string;
  busy: boolean;
  voice?: ReviewTextVoiceAccess | undefined;
}) {
  const voiceMode = useReviewTextFormMode<HTMLFieldSetElement>(props.id);
  const fragment = props.editor.document.fragments.find((entry) => entry.id === props.id);
  if (!fragment) return null;
  if (voiceMode.ids && props.voice)
    return voiceMode.kind === 'rewrite' ? (
      <ReviewTextRewriteForm
        access={props.voice}
        ids={voiceMode.ids}
        wholeDocument={false}
        disabled={props.busy}
        onClose={voiceMode.close}
      />
    ) : (
      <ReviewTextVoiceForm
        access={props.voice}
        ids={voiceMode.ids}
        recordingMaximum={reviewTextRecordingMaximum(props.editor, props.id)}
        disabled={props.busy}
        onClose={voiceMode.close}
      />
    );
  const limit =
    fragment.timeDomain === 'source'
      ? props.editor.projection.duration
      : props.editor.projection.resultDuration;
  return (
    <fieldset ref={voiceMode.root} disabled={props.busy} className="min-w-0 space-y-3">
      <ReviewTextPhrase
        inspector
        key={fragment.id}
        fragment={fragment}
        editor={props.editor}
        expanded
        busy={props.busy}
        focus={props.editor.createdId === fragment.id}
        limit={limit}
        onJump={() => props.editor.jump(fragment)}
        actions={
          props.voice && (
            <>
              <ReviewButton
                data-text-voice-trigger="selected"
                label={translate('gallery.videoReview.speechGenerate')}
                className={`${reviewTextButtonClassName} !w-8 !px-0`}
                disabled={props.busy || !fragment.text.trim()}
                onClick={() => voiceMode.open([fragment.id], 'selected')}
              >
                <Volume2 size={14} />
              </ReviewButton>
              <ReviewButton
                data-text-voice-trigger="rewrite:selected"
                label={translate('gallery.videoReview.textRewriteTitle')}
                className={`${reviewTextButtonClassName} !w-8 !px-0`}
                disabled={props.busy}
                onClick={() => voiceMode.open([fragment.id], 'rewrite:selected', 'rewrite')}
              >
                <WandSparkles size={14} />
              </ReviewButton>
            </>
          )
        }
      />
      <ReviewInspectorSections
        sections={[
          reviewInspectorActions(
            <ReviewButton
              selectionAction="delete"
              label={translate('gallery.videoReview.textFragmentDelete')}
              className={`${reviewDeleteButtonClassName} !w-full justify-start`}
              onClick={() => props.editor.remove([fragment.id])}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>{translate('gallery.videoReview.textFragmentDelete')}</span>
            </ReviewButton>
          ),
        ]}
      />
    </fieldset>
  );
}

type SelectedCursorPath = ReturnType<typeof resolveReviewCursorFocusPath> | undefined;

function cursorPathIntersects(
  interval: CursorAvailabilityInterval | null,
  path: SelectedCursorPath
): boolean {
  return (
    !!interval &&
    !!path?.segments.some(
      (segment) =>
        segment.keys.length > 0 &&
        segment.end >= interval.startTime &&
        segment.start <= interval.startTime + interval.duration
    )
  );
}

function spatialCursorAvailability(
  region: QuickEditZoomRegion,
  segments: readonly ReviewTimeSegment[],
  inlinePath: SelectedCursorPath,
  motions: QuickEditAdvancedState['cursorMotions']
) {
  const slices = projectReviewFocus([region], segments);
  const resultClock =
    segments.some((part) => part.kind === 'freeze') ||
    motions?.some((motion) => motion.timeDomain === 'result') === true;
  const path = resultClock
    ? withCursorMotionPath(
        projectReviewCursorPath(inlinePath, segments),
        projectReviewCursorMotions(motions, segments)
      )
    : withCursorMotionPath(inlinePath, motions);
  const inline =
    !!path &&
    slices.some(({ start, end }) =>
      hasReviewCursorObservationsInInterval(
        { path, ...(resultClock ? {} : { timeMap: segments }) },
        start,
        end
      )
    );
  const intervals = slices.flatMap((slice) =>
    segments.flatMap((part) => {
      if (part.kind === 'cut') return [];
      const start = Math.max(slice.start, part.resultStart);
      const end = Math.min(slice.end, part.resultEnd);
      if (end <= start) return [];
      if (part.kind === 'freeze')
        // Native cursor observations use integer microseconds. A hold samples one source frame.
        return [{ startTime: part.frameTime ?? part.sourceStart, duration: 1e-6 }];
      return [
        {
          startTime: reviewSegmentSourceTime(part, start),
          duration: reviewSegmentSourceTime(part, end) - reviewSegmentSourceTime(part, start),
        },
      ];
    })
  );
  return { intervals, inline };
}

/** The selected spans own admission; the playhead supplies only mini render facts. */
function useSelectedCursorAvailability(
  project: LoadedReview['historyProject'],
  intervals: readonly CursorAvailabilityInterval[],
  inline: boolean,
  selectionId: string | undefined
) {
  const retained = useRef({ project, intervals, selectionId });
  const previous = retained.current;
  if (
    !sameCursorAvailabilitySource(previous.project, project) ||
    previous.selectionId !== selectionId ||
    previous.intervals.length !== intervals.length ||
    previous.intervals.some((interval, index) => {
      const next = intervals[index]!;
      return (
        interval.startTime !== next.startTime ||
        interval.duration !== next.duration ||
        interval.sourceBinding?.clipId !== next.sourceBinding?.clipId
      );
    })
  )
    retained.current = { project, intervals, selectionId };
  const query = retained.current;
  const reader = useMemo(() => createRecordingCursorAvailabilityReader(), []);
  const [completed, setCompleted] = useState<{ query: typeof query; available: boolean } | null>(
    null
  );
  useEffect(() => {
    const { project, intervals } = query;
    if (!project || !intervals.length) return;
    const controller = new AbortController();
    const find = async () => {
      for (const interval of intervals) {
        controller.signal.throwIfAborted();
        if (await reader.available(project, interval, controller.signal)) return true;
      }
      return false;
    };
    const publish = (available: boolean) => {
      if (!controller.signal.aborted) setCompleted({ query, available });
    };
    void find().then(publish, () => publish(false));
    return () => {
      controller.abort();
      reader.clear();
    };
  }, [query, reader]);
  const ready = completed?.query === query;
  return {
    available: inline || (ready && completed.available),
    pending: !inline && !!project && intervals.length > 0 && !ready,
  };
}
