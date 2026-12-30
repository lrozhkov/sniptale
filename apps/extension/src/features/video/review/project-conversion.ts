import { reviewSegmentSourceTime } from './time-segment';
import {
  reviewTrackEnabled,
  reviewTrackOutputVisible,
  usesPreviousGraphicsSwitch,
} from './advanced/track-controls';
import {
  motionRegionFamily,
  usesCameraLens,
  usesFocusSpeed,
} from '../project/motion/focus-keyframes';
import { planReviewCutTransitions, reviewStandaloneTransitionPlacements } from './cuts';
import { usesGraphicPose } from '../project/motion/rectangle';
import {
  CAMERA_SPLIT_FRAMING_PROJECT_VERSION,
  usesCameraSplitFraming,
} from '../project/camera/split';
import { projectReviewInteractionTimeline } from './interaction-timeline';
import {
  hasAnchoredSourceInteractionContent,
  usesExtendedCursor,
  hasResultSourceInteractionContent,
  type VideoProjectSourceInteractionDocument,
} from '../project/source-interaction-documents';
import { CAMERA_PHASE_PROJECT_SCHEMA_VERSION } from '../project/camera/transition-phase';
import {
  DISABLED_TIMELINE_EDITS_PROJECT_VERSION,
  RECTANGLE_PROJECT_VERSION,
  LIVE_REGION_PROJECT_VERSION,
  TRACK_MIX_PROJECT_VERSION,
  GAIN_POINTS_PROJECT_VERSION,
  BEAT_MARKERS_PROJECT_VERSION,
  SHAPE_PARENT_PROJECT_VERSION,
  GRAPHIC_POSE_PROJECT_VERSION,
  FOCUS_SPEED_PROJECT_VERSION,
  VIRTUAL_CAMERA_PROJECT_VERSION,
  GRAPHIC_KEYS_PROJECT_VERSION,
  TRACK_PROCESSING_PROJECT_VERSION,
  SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION,
} from '../project/types/model';
import { MAX_CAMERA_HIDDEN_RANGES } from '../project/camera/visibility';
import {
  planReviewProjectPresentation,
  type ReviewProjectBookendResource,
} from './project-presentation';
import type { VideoProjectCompositionJoin } from '../project/scene/joins-types';
import { planReviewProjectAnnotations } from './project-annotations';
import type { VideoProjectEffectSnapshot } from '../project/effect-instance/types';
import { planReviewProjectMotion } from './project-motion';
import { materializeVideoProjectCursorSourceObservations } from '../project/cursor-source-observations';
import { planReviewProjectCursor } from './project-cursor';
import { applyRecordingReviewInteractions } from './standalone-interactions';
import {
  bindReviewSourceStyles,
  planReviewProjectScene,
  type ReviewProjectSceneImageResource,
} from './project-scene';
import { loadQuickEditAdvancedState } from './advanced/validation';
import {
  appliedReviewMotion,
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
} from './advanced/effective';
import { buildReviewAudioTimeMap, buildReviewCameraTimeMap, buildReviewTimeMap } from './timeline';
import type {
  VideoProject,
  VideoProjectAudioClip,
  VideoProjectVideoClip,
} from '../project/types/model';
import { isExportReadyVideoProject } from '../project/validation/root';
import { isPlaybackRate } from '../project/validation/primitives';
import { getVideoProjectActionPresentation } from '../project/action-presentation';
import { recordingIdForProjectAsset } from '../project/source-interactions';
import type { QuickEditAdvancedContent, QuickEditUiState } from './advanced/types';
import type { ReviewDocument, ReviewSource } from './types';
import { parseReviewDocumentBaseline } from './validation';
import {
  planReviewProjectAudio,
  type ReviewProjectAudioIssue,
  type ReviewProjectAudioResources,
} from './project-audio';
import {
  planReviewProjectTimeline,
  ReviewProjectTimelineError,
  type ReviewProjectTimelinePlan,
} from './project-timeline';
import { planReviewProjectDocuments } from './project-documents';
import {
  planReviewProjectCamera,
  isNeutralReviewSeedCamera,
  type ReviewProjectCameraResource,
} from './project-camera';

type ReviewProjectConversionIssue =
  | ReviewProjectAudioIssue
  | {
      kind:
        | 'invalid-seed'
        | 'invalid-document'
        | 'changed-source'
        | 'scene-resources'
        | 'camera-resources'
        | 'unmapped-content'
        | 'source-transition'
        | 'interaction-source'
        | 'native-rate'
        | 'native-admission';
      field?: string;
    };

/** Prepared is a pure domain result; the workflow still owns resource admission and publication. */
type ReviewProjectConversionPlan =
  | { status: 'blocked'; issues: ReviewProjectConversionIssue[] }
  | { status: 'prepared'; project: VideoProject; timeline: ReviewProjectTimelinePlan };

/** Scene settings retain their reader version independently of clip and interaction conversion. */
function minimumConvertedSceneSchemaVersion(
  scene: Extract<ReturnType<typeof planReviewProjectScene>, { status: 'prepared' }>
): VideoProject['version'] {
  if (scene.video.sourceFilters !== undefined) return 52;
  const background = scene.scene.sceneBackground;
  if (background?.motion !== undefined) return 51;
  if (background?.zoomBehavior !== undefined) return 37;
  if (
    scene.video.rememberedWindowLayout ||
    scene.scene.watermarkEnabled === false ||
    background?.enabled !== undefined ||
    background?.rememberedBlur !== undefined
  )
    return 36;
  if (
    scene.video.rememberedWindowHeader ||
    scene.video.rememberedSourceCrop ||
    scene.scene.rememberedCanvas
  )
    return 35;
  return 26;
}

/** Builds a detached core conversion and refuses every currently unmapped authored branch. */
export function planReviewProjectConversion(args: {
  seed: VideoProject;
  name: string;
  source: ReviewSource;
  document: ReviewDocument;
  externalAudio?: ReviewProjectAudioResources;
  camera?: ReviewProjectCameraResource;
  imageAssets?: readonly ReviewProjectSceneImageResource[];
  bookendAssets?: readonly ReviewProjectBookendResource[];
  annotationSnapshots?: readonly VideoProjectEffectSnapshot[];
  shapeNames?: Parameters<typeof planReviewProjectAnnotations>[0]['shapeNames'];
  ui: QuickEditUiState;
}): ReviewProjectConversionPlan {
  const blocked = (...issues: ReviewProjectConversionIssue[]): ReviewProjectConversionPlan => ({
    status: 'blocked',
    issues,
  });
  const source = sourceTemplates(args.seed);
  if (!source) return blocked({ kind: 'invalid-seed' });
  const asset = args.seed.assets.find((asset) => asset.id === source.video.assetId)!;
  if (
    asset.metadata.width !== args.source.width ||
    asset.metadata.height !== args.source.height ||
    asset.metadata.duration !== args.source.duration ||
    asset.metadata.mimeType !== args.source.mimeType ||
    asset.metadata.size !== args.source.size ||
    args.seed.width !== args.source.width ||
    args.seed.height !== args.source.height
  )
    return blocked({ kind: 'changed-source' });
  const document = parseReviewDocumentBaseline(args.document, args.source.duration);
  if (!document) return blocked({ kind: 'invalid-document' });
  const advanced = loadQuickEditAdvancedState({ ...document.advancedContent, ui: args.ui });
  if (!advanced) return blocked({ kind: 'invalid-document', field: 'ui' });
  if (advanced.ui.mode === 'advanced' && usesPreviousGraphicsSwitch(advanced))
    return blocked({ kind: 'unmapped-content', field: 'zoom' });
  const application = resolveQuickEditEffectiveFeatures(advanced);
  const edits = resolveQuickEditEffectiveEdits(document.edits, args.ui.mode);
  const pending = pendingContent(document.advancedContent);
  const scene = planReviewProjectScene({
    content: document.advancedContent,
    ui: args.ui,
    source: args.source,
    ...(args.imageAssets ? { imageAssets: args.imageAssets } : {}),
  });
  if (scene.status === 'blocked')
    pending.push(
      ...scene.fields.map((field) => ({
        kind:
          field === 'scene-assets' ? ('scene-resources' as const) : ('unmapped-content' as const),
        field,
      }))
    );
  const recordingId = recordingIdForProjectAsset(asset);
  const hasFeedback =
    document.advancedContent.actionAudio !== undefined ||
    document.advancedContent.clickAnimations !== undefined ||
    document.advancedContent.keyAnimations !== undefined ||
    document.advancedContent.interactionTimeline !== undefined;
  if (!recordingId && hasFeedback) {
    const inputs = document.advancedContent.interactionTimeline;
    const ids = new Set([
      ...(inputs?.presses ?? []).map((press) => press.id),
      ...(inputs?.overrides ?? []).flatMap((override) =>
        override.source ? [override.source.id] : []
      ),
    ]);
    const content = document.advancedContent;
    if (
      (content.actionAudio ?? []).some(
        (setting) => setting.ref.kind !== 'action' || !ids.has(setting.ref.id)
      ) ||
      (content.clickAnimations ?? []).some((style) => !ids.has(style.id)) ||
      (content.keyAnimations ?? []).some((style) => !ids.has(style.id)) ||
      (inputs?.overrides ?? []).some(
        (override) => override.ref.kind !== 'action' || !ids.has(override.ref.id)
      )
    )
      pending.push({ kind: 'interaction-source' });
  }
  if (
    document.advancedContent.cursorFocusPath?.segments.some(
      (segment) =>
        segment.binding.kind === 'recording-source' && segment.binding.recordingId !== recordingId
    )
  )
    pending.push({ kind: 'interaction-source', field: 'cursorFocusPath' });
  if (pending.length) return blocked(...pending);
  if (scene.status !== 'prepared') return blocked({ kind: 'native-admission' });
  let timeline: ReviewProjectTimelinePlan;
  try {
    timeline = planReviewProjectTimeline({
      operationId: args.seed.id,
      source: args.source,
      edits,
      video: source.video,
      ...(source.audio ? { audio: source.audio } : {}),
    });
  } catch (error) {
    if (error instanceof ReviewProjectTimelineError)
      return blocked({
        kind: error.reason === 'invalid-input' ? 'invalid-seed' : 'native-admission',
        field: error.reason,
      });
    throw error;
  }
  const activeHolds = new Set(timeline.slices.map(({ segment }) => segment.freezeId));
  for (const edit of document.edits) {
    if (edit.kind !== 'freeze' || activeHolds.has(edit.id)) continue;
    // Prefer the incoming slice at a speed boundary. Keep covered points dormant on the
    // nearest following slice, or the final slice when the source ends with a cut.
    const owner =
      timeline.videoClips.find(
        (clip) => !clip.playbackWindow && clip.sourceStart + clip.sourceDuration > edit.start
      ) ?? timeline.videoClips.at(-1)!;
    owner.disabledFreezes ??= [];
    owner.disabledFreezes.push({
      id: edit.id,
      sourceTime: edit.start,
      duration: edit.duration,
      frameTime: edit.frameTime,
      frameDuration: edit.frameDuration,
      ...(edit.shiftCamera !== undefined ? { shiftCamera: edit.shiftCamera } : {}),
      ...(edit.shiftAudio !== undefined ? { shiftAudio: edit.shiftAudio } : {}),
    });
  }
  const cutTransitions = new Map(
    document.edits.flatMap((edit) =>
      edit.kind === 'cut' && edit.transition ? [[edit.id, edit.transition] as const] : []
    )
  );
  const standalone = document.edits.filter((edit) => edit.kind === 'transition');
  const compositionJoins: VideoProjectCompositionJoin[] =
    cutTransitions.size || standalone.length
      ? timeline.cuts.map((cut) => {
          const clipId = cut.incomingClipId && cut.outgoingClipId ? cut.incomingClipId : undefined;
          const authored = cutTransitions.get(cut.edit.id);
          const transition = authored && structuredClone(authored);
          if (transition) delete transition.scope;
          const recipe = {
            id: `${args.seed.id}:cut:${cut.edit.id}`,
            sampling: 'cut' as const,
            sourceRange: {
              assetId: asset.id,
              sourceInstanceId: timeline.sourceInstanceId,
              start: cut.edit.start,
              end: cut.edit.end,
            },
            ...(transition ? { transition } : {}),
            ...(authored?.scope ? { scope: authored.scope } : {}),
            ...(authored && !cut.edit.transition ? { disabled: true as const } : {}),
          };
          return clipId ? { ...recipe, clipId, edge: 'start' as const } : recipe;
        })
      : [];
  if (standalone.length) {
    const hidden = args.ui.mode === 'basic';
    const plans = hidden
      ? planReviewCutTransitions(args.source.duration, document.edits)
      : timeline.transitions;
    const segments = hidden
      ? buildReviewTimeMap(args.source.duration, document.edits)
      : timeline.slices.map((slice) => slice.segment);
    const visible = new Map(plans.map((plan) => [plan.id, plan]));
    const retained = standalone.some((edit) => !visible.has(edit.id))
      ? new Map(
          reviewStandaloneTransitionPlacements(
            args.source.duration,
            document.edits,
            buildReviewTimeMap(args.source.duration, document.edits)
          ).map((plan) => [plan.id, plan])
        )
      : undefined;
    for (const edit of standalone) {
      const plan = visible.get(edit.id) ?? retained?.get(edit.id);
      if (!plan) return blocked({ kind: 'unmapped-content', field: 'presentation-joins' });
      const segment =
        segments.find((part) => part.resultStart <= plan.seam && plan.seam < part.resultEnd) ??
        segments.findLast((part) => part.kind !== 'cut')!;
      const freezeId = hidden ? segment.freezeId : undefined;
      const sourceTime =
        segment.kind === 'freeze'
          ? segment.sourceStart
          : reviewSegmentSourceTime(segment, plan.seam);
      const owner = hidden
        ? timeline.videoClips.find((clip) =>
            freezeId
              ? clip.disabledFreezes?.some((hold) => hold.id === freezeId)
              : sourceTime >= clip.sourceStart &&
                sourceTime < clip.sourceStart + clip.sourceDuration
          )
        : timeline.videoClips[segments.indexOf(segment)];
      const target = owner ?? timeline.videoClips.at(-1)!;
      const elapsed = Math.max(0, plan.seam - segment.resultStart);
      const { scope, ...effect } = edit.effect;
      compositionJoins.push({
        id: `${args.seed.id}:transition:${edit.id}`,
        sampling: 'cut',
        clipId: target.id,
        edge: 'start',
        point:
          segment.kind === 'freeze'
            ? { clock: 'hold', time: elapsed, ...(freezeId ? { freezeId } : {}) }
            : {
                clock:
                  plan.standaloneSplice && plan.sourceSplit === undefined ? 'splice' : 'source',
                time: sourceTime,
                ...(retained?.has(edit.id) ? { authoredSplit: edit.split } : {}),
              },
        transition: { ...structuredClone(effect), before: plan.before, after: plan.after },
        ...(scope ? { scope } : {}),
        ...(hidden || !visible.has(edit.id) ? { disabled: true } : {}),
      });
    }
  }
  if (timeline.videoClips.some((clip) => !isPlaybackRate(clip.playbackRate)))
    return blocked({ kind: 'native-rate' });
  const cursor = source.cursorTrack;
  for (const group of cursor?.sourceObservations ?? [])
    group.sourceInstanceId = timeline.sourceInstanceId;
  const documents = planReviewProjectDocuments({
    timeline,
    annotations: document.annotations,
    canvasComments: document.canvasComments,
    ...(document.advancedContent.text ? { text: document.advancedContent.text } : {}),
    ...(document.advancedContent.captions
      ? { captions: { ...document.advancedContent.captions, enabled: application.captionsApplied } }
      : {}),
  });
  const segments = buildReviewTimeMap(args.source.duration, edits);
  if (document.advancedContent.sourceStyles?.length) {
    // Removed footage keeps its local settings. The destination clips apply their
    // own trims and rates when projecting the windows onto the montage.
    bindReviewSourceStyles(
      timeline,
      document.advancedContent,
      buildReviewTimeMap(
        args.source.duration,
        document.edits.filter((edit) => edit.kind === 'freeze')
      ),
      args.imageAssets ?? [],
      args.ui.mode === 'basic'
    );
  }
  const audioTimeline = buildReviewAudioTimeMap(args.source.duration, edits, segments);
  const externalAudio = planReviewProjectAudio({
    operationId: args.seed.id,
    audio: document.advancedContent.audio,
    ...(audioTimeline ? { audioTimeline } : {}),
    application,
    source: {
      binding: { kind: 'source', assetId: asset.id, sourceInstanceId: timeline.sourceInstanceId },
      reference: segments,
    },
    textDocumentIds: documents.textDocumentIds,
    mainDuration: timeline.duration,
    originalAudioTarget: {
      assetId: asset.id,
      sourceInstanceId: (timeline.audioClips[0] ?? timeline.videoClips[0])!.sourceInstanceId!,
    },
    ...(args.externalAudio ? { resources: args.externalAudio } : {}),
  });
  if (externalAudio.status === 'blocked') return blocked(...externalAudio.issues);
  if (
    externalAudio.assets.some((asset) => args.seed.assets.some((entry) => entry.id === asset.id)) ||
    externalAudio.tracks.some((track) => args.seed.tracks.some((entry) => entry.id === track.id))
  )
    return blocked({ kind: 'audio-resources', field: 'seed-identity' });
  if (
    scene.assets.some((asset) =>
      [...args.seed.assets, ...externalAudio.assets].some((entry) => entry.id === asset.id)
    )
  )
    return blocked({ kind: 'scene-resources', field: 'identity' });
  const camera = planReviewProjectCamera({
    operationId: args.seed.id,
    webcam: document.advancedContent.webcam,
    resource: args.camera,
    applied: application.webcamApplied,
    scene: scene.scene,
    timeline,
    segments: document.advancedContent.webcam
      ? buildReviewCameraTimeMap(args.source.duration, edits)
      : segments,
  });
  if (!camera) return blocked({ kind: 'camera-resources' });
  const seedTracks = args.seed.tracks.filter((track) => track.role !== 'CAMERA');
  if (
    camera.assets.some((entry) =>
      [...args.seed.assets, ...externalAudio.assets, ...scene.assets].some(
        (asset) => asset.id === entry.id
      )
    ) ||
    camera.tracks.some((entry) =>
      [...args.seed.tracks, ...externalAudio.tracks].some((track) => track.id === entry.id)
    ) ||
    camera.clips.some((entry) =>
      [...timeline.videoClips, ...timeline.audioClips, ...externalAudio.clips].some(
        (clip) => clip.id === entry.id
      )
    )
  )
    return blocked({ kind: 'camera-resources', field: 'identity' });
  if (camera.clips[0]?.linkMode === 'LINKED') {
    timeline.videoClips = timeline.videoClips.map((clip, index) => ({
      ...clip,
      groupId: camera.clips[index]!.groupId,
      linkMode: 'LINKED',
    }));
  }
  const cameraSourceInstanceId = camera.clips[0]?.sourceInstanceId;
  if (cameraSourceInstanceId)
    for (const clip of timeline.videoClips) {
      for (const hold of clip.disabledFreezes ?? [])
        if (hold.shiftCamera !== false) hold.cameraSourceInstanceId = cameraSourceInstanceId;
    }
  const annotations = planReviewProjectAnnotations({
    operationId: args.seed.id,
    annotations: document.advancedContent.annotationEffects,
    shapeNames: args.shapeNames,
    snapshots: args.annotationSnapshots ?? [],
    disabledFreezes: timeline.videoClips.flatMap((clip) => clip.disabledFreezes ?? []),
    segments,
    source: { ...args.source, assetId: asset.id, sourceInstanceId: timeline.sourceInstanceId },
    scene: { width: scene.scene.width, height: scene.scene.height },
    visible: application.annotationEffectsTrackVisible,
    tracks: [...seedTracks, ...externalAudio.tracks, ...camera.tracks],
  });
  if (!annotations) return blocked({ kind: 'unmapped-content', field: 'annotationEffects' });
  const authored = document.advancedContent;
  const projectedInteractionTimeline = authored.interactionTimeline
    ? projectReviewInteractionTimeline(authored.interactionTimeline, segments)
    : { presses: [], overrides: [] };
  if (projectedInteractionTimeline === null)
    return blocked({ kind: 'unmapped-content', field: 'interactionTimeline' });
  const keyboardEnabled =
    args.ui.mode === 'advanced' &&
    reviewTrackEnabled(args.ui, 'keyboard') &&
    reviewTrackOutputVisible(advanced, 'keyboard');
  const mouseEnabled =
    args.ui.mode === 'advanced' &&
    reviewTrackEnabled(args.ui, 'mouse') &&
    reviewTrackOutputVisible(advanced, 'mouse');
  const hasRecordedFeedback = Boolean(
    recordingId &&
    (hasFeedback || args.seed.actionEvents.length || args.seed.actionFeedback?.length)
  );
  const sourceInteractionDocuments: VideoProjectSourceInteractionDocument[] =
    authored.cursorAppearance !== undefined ||
    authored.cursorMotions !== undefined ||
    authored.cursorMotionEnabled !== undefined ||
    authored.interactionTimeline !== undefined ||
    (!recordingId && hasFeedback) ||
    (hasRecordedFeedback && keyboardEnabled !== mouseEnabled)
      ? [
          {
            id: `${args.seed.id}:source-input`,
            binding: { assetId: asset.id, sourceInstanceId: timeline.sourceInstanceId },
            ...(!recordingId
              ? {
                  feedback: {
                    settings: structuredClone(authored.actionAudio ?? []),
                    ...(authored.clickAnimations
                      ? { gestureStyles: structuredClone(authored.clickAnimations) }
                      : {}),
                    ...(authored.keyAnimations
                      ? { keyStyles: structuredClone(authored.keyAnimations) }
                      : {}),
                  },
                }
              : {}),
            ...(authored.cursorAppearance
              ? { cursorAppearance: structuredClone(authored.cursorAppearance) }
              : {}),
            cursorMotions: structuredClone(
              (
                (edits.some((edit) => edit.kind === 'freeze') ||
                authored.cursorMotions?.some((motion) => motion.visualAnchor)
                  ? projectReviewCursorMotions(authored.cursorMotions, segments)
                  : authored.cursorMotions) ?? []
              ).map(({ binding: _binding, ...motion }) => motion)
            ),
            cursorEnabled:
              args.ui.mode === 'advanced' &&
              authored.cursorMotionEnabled !== false &&
              args.ui.tracks.cursorMotion !== false,
            timeline: structuredClone(projectedInteractionTimeline),
            keyboardEnabled,
            mouseEnabled,
          },
        ]
      : [];
  const hasResultInteractions = sourceInteractionDocuments.some(hasResultSourceInteractionContent);
  if (hasResultInteractions)
    timeline.videoClips = timeline.videoClips.map((clip) => ({
      ...clip,
      sourceInteractionTiming: {
        time: clip.startTime - (clip.playbackWindow?.offset ?? 0),
        sourceTime: clip.sourceStart,
        rate: clip.playbackRate ?? 1,
      },
    }));
  const original = document.advancedContent.audio.original;
  const sourceMutes = (original.mutes ?? []).flatMap((mute) =>
    mute.kind === 'range'
      ? [{ id: mute.id, start: mute.start, end: mute.end, volume: mute.volume }]
      : []
  );
  const originalAudioEnabled = application.originalAudioApplied && !original.muted;
  const master = <T extends VideoProjectVideoClip | VideoProjectAudioClip>(clip: T) => ({
    ...clip,
    ...(original.audioProcessing && (clip.type === 'AUDIO' || timeline.audioClips.length === 0)
      ? { audioProcessing: structuredClone(original.audioProcessing) }
      : {}),
    volume: original.volume,
    audioGainStart: original.volume,
    audioGainEnd: original.volume,
    muted: clip.muted || (clip.type === 'VIDEO' && !originalAudioEnabled),
  });
  const hasAudioProcessing =
    original.audioProcessing !== undefined ||
    externalAudio.clips.some((clip) => clip.audioProcessing !== undefined) ||
    externalAudio.sourceVoiceoverDocuments.some(
      (document) => document.take.audioProcessing !== undefined
    );
  const hasAnchoredInteractions = sourceInteractionDocuments.some(
    hasAnchoredSourceInteractionContent
  );
  const hasRetainedCameraData = camera.clips.some(
    (clip) =>
      (clip.cameraHiddenRanges?.length ?? 0) > MAX_CAMERA_HIDDEN_RANGES ||
      clip.cameraPositions?.some((position) => position.phase)
  );
  const contentVersion = hasRetainedCameraData
    ? CAMERA_PHASE_PROJECT_SCHEMA_VERSION
    : hasAnchoredInteractions
      ? 57
      : hasResultInteractions ||
          camera.clips.some((clip) => clip.cameraTiming?.timeDomain === 'result')
        ? 56
        : sourceInteractionDocuments.length
          ? 54
          : hasAudioProcessing
            ? 53
            : camera.clips.some((clip) => clip.cameraShadowDirection !== undefined)
              ? 47
              : camera.clips.some(
                    (clip) =>
                      clip.cameraScreenBehavior !== undefined ||
                      clip.cameraPositions?.some(
                        (position) => position.cameraScreenBehavior !== undefined
                      )
                  )
                ? 46
                : externalAudio.clips.some((clip) => clip.transcript !== undefined)
                  ? 44
                  : compositionJoins.length
                    ? 40
                    : annotations.clips.length
                      ? 38
                      : cursor?.sourceObservations
                        ? 33
                        : camera.clips.length
                          ? 32
                          : externalAudio.sourceVoiceoverDocuments.length ||
                              externalAudio.originalSpeech !== undefined
                            ? 31
                            : externalAudio.clips.length
                              ? 30
                              : documents.textDocuments.some(
                                    (entry) => entry.durationMode !== undefined
                                  )
                                ? 29
                                : original.ranges?.length || sourceMutes.length
                                  ? 28
                                  : timeline.videoClips.some(
                                        (clip) => (clip.playbackRate ?? 1) < 0.1
                                      )
                                    ? 27
                                    : 26;
  const versionWithSplitFraming = camera.clips.some(usesCameraSplitFraming)
    ? CAMERA_SPLIT_FRAMING_PROJECT_VERSION
    : contentVersion;
  const sceneVersion = minimumConvertedSceneSchemaVersion(scene);
  const compositionVersion =
    sceneVersion > versionWithSplitFraming ? sceneVersion : versionWithSplitFraming;
  const compositionVersionWithPlaybackClock = externalAudio.sourceVoiceoverDocuments.some(
    (document) => document.playbackClock !== undefined
  )
    ? SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION
    : compositionVersion;
  const minimumVersion =
    (timeline.videoClips.some((clip) => clip.playbackWindow) ||
      annotations.clips.some((clip) => clip.playbackWindow)) &&
    compositionVersionWithPlaybackClock < 43
      ? 43
      : compositionVersionWithPlaybackClock;
  const previousVersion = authored.zoom.regions.some(usesFocusSpeed)
    ? FOCUS_SPEED_PROJECT_VERSION
    : annotations.clips.some((c) => c.type === 'TEXT' && (c.title?.parent || c.title?.clipToBox))
      ? SHAPE_PARENT_PROJECT_VERSION
      : authored.zoom.regions.some(usesCameraLens)
        ? VIRTUAL_CAMERA_PROJECT_VERSION
        : annotations.clips.some((c) => c.type === 'SHAPE' && c.shapeType !== 'RECTANGLE')
          ? GRAPHIC_KEYS_PROJECT_VERSION
          : externalAudio.clips.some((c) => c.beatMarkers !== undefined) ||
              externalAudio.sourceVoiceoverDocuments.some((d) => d.take.beatMarkers !== undefined)
            ? BEAT_MARKERS_PROJECT_VERSION
            : externalAudio.clips.some((c) => c.gainPoints !== undefined) ||
                externalAudio.sourceVoiceoverDocuments.some((d) => d.take.gainPoints !== undefined)
              ? GAIN_POINTS_PROJECT_VERSION
              : externalAudio.tracks.some((track) => track.audioProcessing !== undefined)
                ? TRACK_PROCESSING_PROJECT_VERSION
                : externalAudio.tracks.some((track) => track.audioMode !== undefined)
                  ? TRACK_MIX_PROJECT_VERSION
                  : annotations.clips.some((c) => c.type === 'SHAPE' && c.rectangle?.live)
                    ? LIVE_REGION_PROJECT_VERSION
                    : annotations.clips.some((clip) => clip.type === 'SHAPE')
                      ? RECTANGLE_PROJECT_VERSION
                      : annotations.clips.some(
                            (clip) => clip.type === 'TEXT' || clip.animationClock
                          ) ||
                          sourceInteractionDocuments.some(usesExtendedCursor) ||
                          compositionJoins.some(
                            (join) => join.disabled || join.scope || join.point
                          ) ||
                          timeline.videoClips.some(
                            (clip) => clip.disabledFreezes || clip.sourceStyles
                          )
                        ? DISABLED_TIMELINE_EDITS_PROJECT_VERSION
                        : minimumVersion;
  const requiredVersion = annotations.clips.some(usesGraphicPose)
    ? GRAPHIC_POSE_PROJECT_VERSION
    : previousVersion;
  let project: VideoProject = {
    ...structuredClone(args.seed),
    version: args.seed.version > requiredVersion ? args.seed.version : requiredVersion,
    name: args.name,
    cursorTrack: cursor,
    ...(sourceInteractionDocuments.length ? { sourceInteractionDocuments } : {}),
    duration: timeline.duration,
    ...(compositionJoins.length ? { compositionJoins } : {}),
    backgroundColor: '#00000000',
    ...scene.scene,
    assets: [
      ...structuredClone(args.seed.assets),
      ...externalAudio.assets,
      ...scene.assets,
      ...camera.assets,
    ],
    tracks: [
      ...seedTracks.map((track) => ({
        ...structuredClone(track),
        ...(track.id === source.audio?.trackId
          ? { visible: track.visible && originalAudioEnabled }
          : {}),
      })),
      ...externalAudio.tracks,
      ...camera.tracks,
      ...annotations.tracks,
    ],
    effectSnapshots: annotations.snapshots,
    effectInstances: annotations.instances,
    clips: [
      ...timeline.videoClips.map((clip) => ({ ...master(clip), ...scene.video })),
      ...timeline.audioClips.map(master),
      ...externalAudio.clips,
      ...camera.clips,
      ...annotations.clips,
    ],
    ...(original.ranges?.length || sourceMutes.length || externalAudio.originalSpeech !== undefined
      ? {
          sourceAudioDocuments: [
            {
              id: `${args.seed.id}:source-audio`,
              binding: {
                kind: 'source' as const,
                assetId: asset.id,
                sourceInstanceId: (timeline.audioClips[0] ?? timeline.videoClips[0])!
                  .sourceInstanceId!,
              },
              ranges: structuredClone(original.ranges ?? []),
              mutes: sourceMutes,
              ...(externalAudio.originalSpeech === undefined
                ? {}
                : { speech: externalAudio.originalSpeech }),
            },
          ],
        }
      : {}),
    ...(externalAudio.sourceVoiceoverDocuments.length
      ? { sourceVoiceoverDocuments: externalAudio.sourceVoiceoverDocuments }
      : {}),
    textDocuments: documents.textDocuments,
    commentDocuments: documents.commentDocuments,
    ...projectRecordingFeedback({
      seed: args.seed,
      content: document.advancedContent,
      recordingId,
      sourceInstanceId: timeline.sourceInstanceId,
      hasFeedback,
      actionsApplied: application.actionsApplied,
    }),
    ...(document.advancedContent.cameraFollowDefaults === undefined
      ? {}
      : {
          cameraFollowDefaults: structuredClone(document.advancedContent.cameraFollowDefaults),
        }),
  };
  if (document.advancedContent.cursorFocusPath && !recordingId) {
    project.cursorFocusPath = {
      ...structuredClone(document.advancedContent.cursorFocusPath),
      segments: document.advancedContent.cursorFocusPath.segments.map((segment) => ({
        ...structuredClone(segment),
        binding: { kind: 'source', assetId: asset.id, sourceInstanceId: timeline.sourceInstanceId },
      })),
    };
    if (project.version < 54) project.version = 54;
  }
  project.cursorTrack = materializeVideoProjectCursorSourceObservations(project);
  if (document.advancedContent.cursorFocusPath && recordingId) {
    const { actionsEnabled: _enabled, ...content } = document.advancedContent;
    project = applyRecordingReviewInteractions(project, recordingId, content);
  }
  const appliedMotion = appliedReviewMotion(advanced);
  const mixed = appliedMotion.length > 0 && appliedMotion.length !== advanced.zoom.regions.length;
  const motion = planReviewProjectMotion(
    project,
    document.advancedContent,
    mixed ? motionRegionFamily(appliedMotion[0]!) : appliedMotion.length > 0,
    segments
  );
  if (!motion) return blocked({ kind: 'unmapped-content', field: 'zoom' });
  project = motion;
  const presentation = planReviewProjectPresentation({
    project,
    settings: document.advancedContent.presentation,
    applied: application.presentationApplied,
    resources: args.bookendAssets ?? [],
  });
  if (presentation.status === 'blocked')
    return blocked({ kind: 'unmapped-content', field: presentation.field });
  project = presentation.project;
  if (!isExportReadyVideoProject(project)) return blocked({ kind: 'native-admission' });
  return { status: 'prepared', project, timeline };
}

function projectRecordingFeedback(args: {
  seed: VideoProject;
  content: QuickEditAdvancedContent;
  recordingId: ReturnType<typeof recordingIdForProjectAsset>;
  sourceInstanceId: string;
  hasFeedback: boolean;
  actionsApplied: boolean;
}): Pick<VideoProject, 'actionEvents' | 'actionPresentation'> &
  Partial<Pick<VideoProject, 'actionFeedback'>> {
  return {
    actionEvents: args.seed.actionEvents.map((event) => ({
      ...structuredClone(event),
      anchor:
        event.anchor.kind === 'recording-source'
          ? { ...structuredClone(event.anchor), sourceInstanceId: args.sourceInstanceId }
          : structuredClone(event.anchor),
    })),
    ...(args.recordingId &&
    (args.hasFeedback || args.seed.actionEvents.length || args.seed.actionFeedback?.length)
      ? {
          actionFeedback: [
            {
              ...structuredClone(args.seed.actionFeedback?.[0] ?? {}),
              recordingId: args.recordingId,
              sourceInstanceId: args.sourceInstanceId,
              signals: structuredClone(args.seed.actionFeedback?.[0]?.signals ?? []),
              settings: structuredClone(args.content.actionAudio ?? []),
              ...(args.content.clickAnimations === undefined
                ? {}
                : {
                    gestureStyles: structuredClone(args.content.clickAnimations),
                  }),
              ...(args.content.keyAnimations === undefined
                ? {}
                : {
                    keyStyles: structuredClone(args.content.keyAnimations),
                  }),
            },
          ],
        }
      : {}),
    actionPresentation: {
      ...getVideoProjectActionPresentation(args.seed),
      enabled: args.actionsApplied,
    },
  };
}

function sourceTemplates(seed: VideoProject): {
  video: VideoProjectVideoClip;
  audio?: VideoProjectAudioClip;
  cursorTrack: VideoProject['cursorTrack'];
} | null {
  if (
    // Raw recording facts use their own strict admission below, without the legacy 5000-key limit.
    !isExportReadyVideoProject({ ...seed, cursorTrack: null }) ||
    seed.motionRegions?.length ||
    seed.effectInstances?.length ||
    seed.effectSnapshots?.length ||
    seed.objectTracks?.length ||
    seed.transitions?.length ||
    seed.sourceAudioDocuments?.length ||
    seed.textDocuments?.length ||
    seed.commentDocuments?.length ||
    seed.sourceVoiceoverDocuments?.length ||
    seed.sourceInteractionDocuments?.length ||
    seed.cursorFocusPath ||
    seed.watermark ||
    seed.sceneEdges ||
    seed.bookendPresets ||
    seed.compositionJoins?.length
  )
    return null;
  const videos = seed.clips.filter((clip) => clip.type === 'VIDEO');
  const audio = seed.clips.filter((clip) => clip.type === 'AUDIO');
  const mainVideos = videos.filter(
    (clip) => !seed.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA')
  );
  const video = mainVideos[0];
  if (
    !video ||
    mainVideos.length !== 1 ||
    videos.some((clip) => clip !== video && !isNeutralReviewSeedCamera(seed, clip, video)) ||
    audio.length > 1 ||
    seed.clips.length !== videos.length + audio.length ||
    (audio[0] && audio[0].assetId !== video.assetId)
  )
    return null;
  const asset = seed.assets.find((asset) => asset.id === video.assetId)!;
  const recordingId = recordingIdForProjectAsset(asset);
  if (
    seed.actionEvents.some(
      (event) =>
        event.anchor.kind !== 'recording-source' ||
        !recordingId ||
        event.anchor.recordingId !== recordingId ||
        event.anchor.sourceInstanceId !== video.sourceInstanceId
    ) ||
    (seed.actionFeedback?.length ?? 0) > 1 ||
    seed.actionFeedback?.some(
      (group) =>
        !recordingId ||
        group.recordingId !== recordingId ||
        group.sourceInstanceId !== video.sourceInstanceId ||
        group.settings.length > 0 ||
        Boolean(group.gestureStyles?.length) ||
        Boolean(group.keyStyles?.length)
    )
  )
    return null;
  const cursor = planReviewProjectCursor({
    seed,
    video,
    recordingId,
    sourceInstanceId: video.sourceInstanceId ?? video.id,
  });
  if (cursor.status !== 'prepared') return null;
  return { video, cursorTrack: cursor.track, ...(audio[0] ? { audio: audio[0] } : {}) };
}

function pendingContent(content: QuickEditAdvancedContent): ReviewProjectConversionIssue[] {
  // Every source field requires a deliberate mapping or a neutral-state check during implementation.
  const pending: Record<keyof QuickEditAdvancedContent, boolean> = {
    schemaVersion: false,
    text: false,
    captions: false,
    actionsEnabled: false,
    interactionTimeline: false,
    zoom: false,
    background: false,
    audio: false,
    sourceFilters: false,
    sourceStyles: false,
    canvas: false,
    windowHeader: false,
    webcam: false,
    watermark: false,
    annotationEffects: false,
    presentation: false,
    cameraFollowDefaults: false,
    cursorFocusPath: false,
    cursorAppearance: false,
    cursorMotions: false,
    cursorMotionEnabled: false,

    actionAudio: false,
    clickAnimations: false,
    keyAnimations: false,
  };
  return Object.keys(content).flatMap((field) =>
    pending[field as keyof QuickEditAdvancedContent] !== false
      ? [{ kind: 'unmapped-content' as const, field }]
      : []
  );
}
import { projectReviewCursorMotions } from './timeline-placement';
