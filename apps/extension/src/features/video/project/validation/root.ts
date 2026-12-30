import { usesCameraLens, usesFocusSpeed } from '../motion/focus-keyframes';
import { nativeRectanglePoseFits, usesGraphicPose } from '../motion/rectangle';
import { videoSourceStyleImageIds } from '../scene/source-styles';
import { CAMERA_SPLIT_FRAMING_PROJECT_VERSION } from '../camera/split';
import { MAX_CAMERA_HIDDEN_RANGES } from '../camera/visibility';
import {
  parseVideoProjectSourceInteractionDocuments,
  hasAnchoredSourceInteractionContent,
  hasResultSourceInteractionContent,
  hasValidVideoProjectSourceInteractionReferences,
} from '../source-interaction-documents';
import { CAMERA_PHASE_PROJECT_SCHEMA_VERSION } from '../camera/transition-phase';
import {
  MAX_INTERACTION_PROJECTION_WORK_STEPS,
  MAX_PROJECTED_INTERACTION_SLICES,
  reviewInteractionWorkFitsSegments,
} from '../../review/interaction-timeline';
import { getVideoClipInteractionRate, getVideoClipInteractionTime } from '../timeline/rate';
import {
  parseVideoProjectTransition,
  hasValidInactiveTransitions,
  hasValidVideoProjectTransitionReferences,
} from '../transition/contract';
import { requiresExtendedBorderSchema } from '../scene/focus-appearance';
import { mapProjectTimeToSourcePoint } from '../timeline/source-time';
import { hasValidVideoProjectCursorSourceObservations } from '../cursor-source-observations';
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
  FOCUS_KEYS_PROJECT_VERSION,
  SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION,
} from '../types/model';
import { sourceVoiceoverProjectionFits } from '../source-voiceover-projection';
import {
  parseVideoProjectSourceVoiceoverDocuments,
  hasValidVideoProjectSourceVoiceoverReferences,
} from '../source-voiceover';
import {
  parseVideoProjectSourceAudioDocuments,
  hasValidVideoProjectSourceAudioReferences,
} from '../source-audio';
import {
  parseVideoProjectCompositionJoins,
  hasValidVideoProjectCompositionJoinReferences,
} from '../scene/joins';
import {
  parseVideoProjectBookendPresets,
  hasValidVideoProjectBookendReferences,
} from '../scene/bookend-presets';
import { parseVideoProjectSceneEdges } from '../scene/edge-fades';
import {
  parseVideoProjectCommentDocuments,
  hasValidVideoProjectCommentReferences,
} from '../comments/validation';
import {
  getVideoProjectWatermarkAsset,
  parseQuickEditWatermark,
  parseVideoProjectWatermarkSource,
} from '../scene/watermark';
import { parseSceneBackgroundSettings } from '../scene/background-settings';
import {
  parseVideoProjectTextDocuments,
  hasValidVideoProjectTextReferences,
} from '../text/validation';
import { parseVideoProjectActionFeedback } from '../action-feedback/validation';
import { parseCursorFocusPath } from '../cursor-focus-path/validation';
import { parseCameraFollowSettings } from '../camera/cursor-policy';
import { resolveVideoProjectActionOccurrences } from '../action-occurrences';
import type { VideoProject, VideoProjectClip, VideoProjectSourceTimeAnchor } from '../types/index';
import {
  VideoProjectClipType,
  VideoProjectSourceKind,
  VideoSceneBackgroundKind,
  VideoTimelinePlacementMode,
} from '../types/index';
import { isVideoProjectAsset } from './assets';
import { isVideoProjectClipCollection } from './clips';
import {
  isActionEvent,
  isVideoProjectActionPresentation,
  isCursorTrack,
  isMotionRegion,
} from './interaction';
import { isObjectTrack, isUtilityLanes } from './optional-branches';
import {
  MAX_VIDEO_PROJECT_DIMENSION,
  MAX_VIDEO_PROJECT_DURATION_SECONDS,
  MAX_VIDEO_PROJECT_FPS,
  MAX_VIDEO_PROJECT_ITEMS,
  isBoundedNumber,
  isBoundedArray,
  isColorString,
  isEnumValue,
  isFiniteNumber,
  isNonNegativeNumber,
  isNullable,
  isPositiveNumber,
  isRecord,
  isString,
} from './primitives';
import { isVideoProjectTrack } from './tracks';
import {
  hasValidEffectProjectReferences,
  isEffectProjectBranches,
  isEffectProjectMetadataBranches,
} from './effect-instances';

/** Project metadata before retained effect asset bytes are hydrated. */
export type VideoProjectMetadata = Omit<VideoProject, 'effectSnapshots'> & {
  effectSnapshots?: (Omit<NonNullable<VideoProject['effectSnapshots']>[number], 'assets'> & {
    assets: Omit<NonNullable<VideoProject['effectSnapshots']>[number]['assets'][number], 'blob'>[];
  })[];
};

function isProjectSource(value: unknown): boolean {
  if (!isRecord(value) || !isEnumValue(value['kind'], VideoProjectSourceKind)) {
    return false;
  }
  if (value['kind'] === VideoProjectSourceKind.RECORDING) {
    return isString(value['recordingId']);
  }
  if (value['kind'] === VideoProjectSourceKind.SCENARIO) {
    return isString(value['scenarioProjectId']);
  }
  return true;
}

function isActionEventCollection(value: unknown, feedback: unknown): boolean {
  const streamed = new Set(
    Array.isArray(feedback)
      ? feedback.flatMap((group: unknown) =>
          isRecord(group) && group['events'] !== undefined
            ? [JSON.stringify([group['recordingId'], group['sourceInstanceId']])]
            : []
        )
      : []
  );
  if (!Array.isArray(value)) return false;
  let authoredCount = 0;
  return value.every((event) => {
    if (!isActionEvent(event) || !isRecord(event) || !isRecord(event['anchor'])) return false;
    // Captured source facts retain the source telemetry collection admission.
    if (event['anchor']['kind'] === 'recording-source')
      return !streamed.has(
        JSON.stringify([event['anchor']['recordingId'], event['anchor']['sourceInstanceId']])
      );
    authoredCount += 1;
    return authoredCount <= MAX_VIDEO_PROJECT_ITEMS;
  });
}

function isTransition(value: unknown): boolean {
  return parseVideoProjectTransition(value) !== null;
}

/** Minimum schema for present clip fields, independent of later shape admission. */
function minimumClipSchemaVersion(value: unknown): number {
  if (!isRecord(value)) return 2;
  if (usesGraphicPose(value)) return GRAPHIC_POSE_PROJECT_VERSION;
  if (
    isRecord(value['title']) &&
    (value['title']['parent'] !== undefined || value['title']['clipToBox'] !== undefined)
  )
    return SHAPE_PARENT_PROJECT_VERSION;
  if (value['rectangle'] !== undefined && value['shapeType'] !== 'RECTANGLE')
    return GRAPHIC_KEYS_PROJECT_VERSION;
  if (value['beatMarkers'] !== undefined) return BEAT_MARKERS_PROJECT_VERSION;
  if (value['gainPoints'] !== undefined) return GAIN_POINTS_PROJECT_VERSION;
  if (isRecord(value['rectangle']) && value['rectangle']['live'] !== undefined)
    return LIVE_REGION_PROJECT_VERSION;
  if (value['rectangle'] !== undefined) return RECTANGLE_PROJECT_VERSION;
  if (value['title'] !== undefined || value['animationClock'] !== undefined) return 61;
  if (value['sourceStyles'] !== undefined) return DISABLED_TIMELINE_EDITS_PROJECT_VERSION;
  const cameraTiming = value['cameraTiming'];
  if (isRecord(cameraTiming) && cameraTiming['timeDomain'] === 'result') {
    const positions = value['cameraPositions'];
    const visibility = value['cameraHiddenRanges'];
    if (
      (Array.isArray(visibility) && visibility.length > MAX_CAMERA_HIDDEN_RANGES) ||
      (Array.isArray(positions) &&
        positions.some(
          (position: unknown) => isRecord(position) && position['phase'] !== undefined
        ))
    )
      return CAMERA_PHASE_PROJECT_SCHEMA_VERSION;
    return 56;
  }
  if (value['sourceInteractionTiming'] !== undefined) return 56;
  if (value['audioProcessing'] !== undefined) return 53;
  if (value['sourceFilters'] !== undefined) return 52;
  if (value['transcript'] !== undefined) return 44;
  if (value['playbackWindow'] !== undefined) return 43;
  if (value['attachment'] !== undefined || value['sourceRange'] !== undefined) return 38;
  if (value['rememberedWindowLayout'] !== undefined) return 36;
  if (value['rememberedWindowHeader'] !== undefined || value['rememberedSourceCrop'] !== undefined)
    return 35;
  if (value['cameraTiming'] !== undefined) return 32;
  if (value['durationMode'] !== undefined) return 30;
  if (
    (value['type'] === 'VIDEO' || value['type'] === 'AUDIO') &&
    typeof value['playbackRate'] === 'number' &&
    value['playbackRate'] < 0.1
  )
    return 27;
  if (value['windowCornerRadius'] !== undefined) return 15;
  if (value['sourceCrop'] !== undefined) return 13;
  if (value['cameraHiddenRanges'] !== undefined) return 12;
  if (
    Array.isArray(value['cameraPositions']) &&
    value['cameraPositions'].some(
      (position: unknown) => isRecord(position) && position['crop'] !== undefined
    )
  )
    return 11;
  if (isRecord(value['cameraAppearance']) && value['cameraAppearance']['shape'] === 'circle')
    return 10;
  if (value['shadowColor'] !== undefined) return 9;
  if (value['cameraMirrored'] !== undefined) return 8;
  if (value['originalAudioMute'] !== undefined) return 6;
  return 2;
}

/** Minimum schema for motion fields. Shape admission remains with the motion parser. */
function minimumMotionSchemaVersion(value: unknown): number {
  if (!isRecord(value)) return 2;
  if (usesFocusSpeed(value)) return FOCUS_SPEED_PROJECT_VERSION;
  if (usesCameraLens(value)) return VIRTUAL_CAMERA_PROJECT_VERSION;
  if (
    value['overlapPolicy'] !== undefined ||
    value['keys'] !== undefined ||
    (isRecord(value['sourceBinding']) && value['sourceBinding']['linkedEdits'] !== undefined)
  )
    return FOCUS_KEYS_PROJECT_VERSION;
  if (value['effect'] !== undefined || value['spatialMotion'] !== undefined) return 55;
  if (value['cursorComposition'] !== undefined) return 51;
  if (requiresExtendedBorderSchema(value['border'])) return 48;
  if (value['spotlightTarget'] === 'source-scene') return 39;
  if (
    (isRecord(value['focusArea']) && value['focusArea']['axes'] !== undefined) ||
    (isRecord(value['sourceBinding']) &&
      (value['sourceBinding']['unresolvedLinkTo'] !== undefined ||
        value['sourceBinding']['dormant'] !== undefined ||
        value['sourceBinding']['phaseProjection'] !== undefined ||
        value['sourceBinding']['coordinateSpace'] !== undefined)) ||
    (isRecord(value['phaseTransitions']) && value['phaseTransitions']['link'] !== undefined)
  )
    return 34;
  if (value['spotlight'] !== undefined || value['spotlightTarget'] !== undefined) return 22;
  if (value['border'] !== undefined || value['borderTarget'] !== undefined) return 21;
  if (
    value['perspective'] !== undefined ||
    value['depthOfField'] !== undefined ||
    value['spatialReference'] !== undefined
  )
    return 19;
  if (value['phaseTransitions'] !== undefined) return 18;
  if (value['motionBlur'] !== undefined) return 17;
  if (value['cameraFollow'] !== undefined) return 4;
  return 2;
}

/** Refuse fields that the declared reader version does not support. */
function isProjectSchemaCompatible(
  value: Record<string, unknown>,
  interactions: readonly import('../types').VideoProjectSourceInteractionDocument[] | null
): boolean {
  const version = value['version'];
  const clips = value['clips'];
  const resultDocs = (interactions ?? []).filter(hasResultSourceInteractionContent);
  let hasOrigins = true;
  if (Array.isArray(clips)) {
    if (clips.length > MAX_VIDEO_PROJECT_ITEMS) {
      hasOrigins = false;
    } else if (resultDocs.length > 0) {
      const missingOriginBindings = new Set<string>();
      for (const clip of clips) {
        if (
          isRecord(clip) &&
          clip['type'] === 'VIDEO' &&
          typeof clip['assetId'] === 'string' &&
          typeof clip['sourceInstanceId'] === 'string' &&
          clip['sourceInteractionTiming'] === undefined
        ) {
          missingOriginBindings.add(JSON.stringify([clip['assetId'], clip['sourceInstanceId']]));
        }
      }
      hasOrigins = resultDocs.every(
        (document) =>
          !missingOriginBindings.has(
            JSON.stringify([document.binding.assetId, document.binding.sourceInstanceId])
          )
      );
    }
  }
  return (
    hasOrigins &&
    isBoundedNumber(version, 2, GRAPHIC_POSE_PROJECT_VERSION) &&
    Number.isInteger(version) &&
    (version >= DISABLED_TIMELINE_EDITS_PROJECT_VERSION ||
      !Array.isArray(clips) ||
      clips.every((clip: unknown) => !isRecord(clip) || clip['disabledFreezes'] === undefined)) &&
    (version >= DISABLED_TIMELINE_EDITS_PROJECT_VERSION ||
      !Array.isArray(value['compositionJoins']) ||
      value['compositionJoins'].every(
        (join: unknown) =>
          !isRecord(join) ||
          (join['disabled'] === undefined &&
            join['point'] === undefined &&
            join['scope'] === undefined)
      )) &&
    (version >= SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION ||
      !Array.isArray(value['sourceVoiceoverDocuments']) ||
      value['sourceVoiceoverDocuments'].every(
        (document: unknown) => !isRecord(document) || document['playbackClock'] === undefined
      )) &&
    (version >= 54 || value['sourceInteractionDocuments'] === undefined) &&
    (version >= 56 || !(interactions ?? []).some(hasResultSourceInteractionContent)) &&
    (version >= 57 || !(interactions ?? []).some(hasAnchoredSourceInteractionContent)) &&
    (version >= 54 ||
      !Array.isArray(value['actionEvents']) ||
      value['actionEvents'].every(
        (event: unknown) =>
          !isRecord(event) || !isRecord(event['anchor']) || event['anchor']['kind'] !== 'source'
      )) &&
    (version >= 54 ||
      !isRecord(value['cursorFocusPath']) ||
      !Array.isArray(value['cursorFocusPath']['segments']) ||
      value['cursorFocusPath']['segments'].every(
        (segment: unknown) =>
          !isRecord(segment) ||
          !isRecord(segment['binding']) ||
          segment['binding']['kind'] !== 'source'
      )) &&
    (version >= BEAT_MARKERS_PROJECT_VERSION ||
      !Array.isArray(value['sourceVoiceoverDocuments']) ||
      value['sourceVoiceoverDocuments'].every(
        (d: unknown) =>
          !isRecord(d) || !isRecord(d['take']) || d['take']['beatMarkers'] === undefined
      )) &&
    (version >= GAIN_POINTS_PROJECT_VERSION ||
      !Array.isArray(value['sourceVoiceoverDocuments']) ||
      value['sourceVoiceoverDocuments'].every(
        (document: unknown) =>
          !isRecord(document) ||
          !isRecord(document['take']) ||
          document['take']['gainPoints'] === undefined
      )) &&
    (version >= 53 ||
      !Array.isArray(value['sourceVoiceoverDocuments']) ||
      value['sourceVoiceoverDocuments'].every(
        (document: unknown) =>
          !isRecord(document) ||
          !isRecord(document['take']) ||
          document['take']['audioProcessing'] === undefined
      )) &&
    (version >= 51 ||
      !isRecord(value['sceneBackground']) ||
      value['sceneBackground']['motion'] === undefined) &&
    (!Array.isArray(value['motionRegions']) ||
      value['motionRegions'].every(
        (region: unknown) => version >= minimumMotionSchemaVersion(region)
      )) &&
    (version >= 50 ||
      !Array.isArray(value['actionFeedback']) ||
      value['actionFeedback'].every(
        (group: unknown) => !isRecord(group) || group['events'] === undefined
      )) &&
    (version >= 49 ||
      !isRecord(value['cursorTrack']) ||
      !Array.isArray(value['cursorTrack']['sourceObservations']) ||
      value['cursorTrack']['sourceObservations'].every(
        (group: unknown) => !isRecord(group) || group['trajectory'] === undefined
      )) &&
    (version >= 47 ||
      !Array.isArray(value['clips']) ||
      value['clips'].every(
        (clip: unknown) => !isRecord(clip) || clip['cameraShadowDirection'] === undefined
      )) &&
    (version >= 46 ||
      !Array.isArray(value['clips']) ||
      value['clips'].every(
        (clip: unknown) =>
          !isRecord(clip) ||
          (clip['cameraScreenBehavior'] === undefined &&
            (!Array.isArray(clip['cameraPositions']) ||
              clip['cameraPositions'].every(
                (position: unknown) =>
                  !isRecord(position) || position['cameraScreenBehavior'] === undefined
              )))
      )) &&
    (version >= 45 ||
      !Array.isArray(value['textDocuments']) ||
      value['textDocuments'].every(
        (entry: unknown) => !isRecord(entry) || entry['resultEndLimits'] === undefined
      )) &&
    (version >= 42 || value['watermarkSource'] === undefined) &&
    (version >= 41 ||
      !isRecord(value['bookendPresets']) ||
      [value['bookendPresets']['intro'], value['bookendPresets']['outro']].every(
        (slot: unknown) => !isRecord(slot) || slot['edgeControl'] === undefined
      )) &&
    (version >= 40 ||
      !Array.isArray(value['compositionJoins']) ||
      value['compositionJoins'].every(
        (join: unknown) => !isRecord(join) || join['sampling'] === undefined
      )) &&
    (version >= 37 ||
      !isRecord(value['sceneBackground']) ||
      value['sceneBackground']['zoomBehavior'] === undefined) &&
    (version >= 36 ||
      (value['watermarkEnabled'] === undefined &&
        (!isRecord(value['sceneBackground']) ||
          (value['sceneBackground']['enabled'] === undefined &&
            value['sceneBackground']['rememberedBlur'] === undefined)))) &&
    (version >= 35 || value['rememberedCanvas'] === undefined) &&
    (version >= 33 ||
      !isRecord(value['cursorTrack']) ||
      value['cursorTrack']['sourceObservations'] === undefined) &&
    (version >= 31 ||
      (value['sourceVoiceoverDocuments'] === undefined &&
        (!Array.isArray(value['sourceAudioDocuments']) ||
          value['sourceAudioDocuments'].every(
            (entry: unknown) => !isRecord(entry) || entry['speech'] === undefined
          )))) &&
    (version >= 29 ||
      !Array.isArray(value['textDocuments']) ||
      value['textDocuments'].every(
        (entry: unknown) => !isRecord(entry) || entry['durationMode'] === undefined
      )) &&
    (version >= 28 || value['sourceAudioDocuments'] === undefined) &&
    (version >= 26 ||
      (value['compositionJoins'] === undefined &&
        (!isRecord(value['bookendPresets']) ||
          (value['bookendPresets']['introTransition'] === undefined &&
            value['bookendPresets']['outroTransition'] === undefined)))) &&
    (version >= 25 || value['bookendPresets'] === undefined) &&
    (version >= 24 || value['sceneEdges'] === undefined) &&
    (version >= 23 || value['commentDocuments'] === undefined) &&
    (version >= 20 || value['watermark'] === undefined) &&
    (version >= 3 ||
      (value['cursorFocusPath'] === undefined && value['actionFeedback'] === undefined)) &&
    (version >= 4 || value['cameraFollowDefaults'] === undefined) &&
    (version >= 16 ||
      !isRecord(value['sceneBackground']) ||
      value['sceneBackground']['blur'] === undefined) &&
    (version >= 14 ||
      !isRecord(value['sceneBackground']) ||
      (value['sceneBackground']['remembered'] === undefined &&
        value['sceneBackground']['imageFit'] === undefined)) &&
    (version >= 5 || value['textDocuments'] === undefined) &&
    (version >= TRACK_PROCESSING_PROJECT_VERSION ||
      !Array.isArray(value['tracks']) ||
      value['tracks'].every(
        (track: unknown) => !isRecord(track) || track['audioProcessing'] === undefined
      )) &&
    (version >= TRACK_MIX_PROJECT_VERSION ||
      !Array.isArray(value['tracks']) ||
      value['tracks'].every(
        (track: unknown) => !isRecord(track) || track['audioMode'] === undefined
      )) &&
    (version >= 7 ||
      !Array.isArray(value['tracks']) ||
      value['tracks'].every(
        (track: unknown) => !isRecord(track) || track['audioVolume'] === undefined
      )) &&
    (!Array.isArray(value['clips']) ||
      value['clips'].every((clip: unknown) => version >= minimumClipSchemaVersion(clip)))
  );
}

function anchoredSourceInteractionsFitClips(
  documents: readonly import('../types').VideoProjectSourceInteractionDocument[],
  clips: readonly VideoProjectClip[]
): boolean {
  if (!documents.some(hasAnchoredSourceInteractionContent)) return true;
  const clipsBySourceInstance = new Map<
    string,
    Extract<VideoProjectClip, { type: typeof VideoProjectClipType.VIDEO }>[]
  >();
  for (const clip of clips) {
    if (clip.type !== VideoProjectClipType.VIDEO || !clip.sourceInstanceId) continue;
    const group = clipsBySourceInstance.get(clip.sourceInstanceId);
    if (group) group.push(clip);
    else clipsBySourceInstance.set(clip.sourceInstanceId, [clip]);
  }
  const budget = {
    remainingWorkSteps: MAX_INTERACTION_PROJECTION_WORK_STEPS,
    remainingProjectedSlices: MAX_PROJECTED_INTERACTION_SLICES,
  };
  for (const document of documents) {
    if (!hasAnchoredSourceInteractionContent(document)) continue;
    const instanceClips = clipsBySourceInstance.get(document.binding.sourceInstanceId);
    if (!instanceClips?.length) continue;
    for (const clip of instanceClips) {
      if (clip.assetId !== document.binding.assetId || clip.sourceInteractionTiming === undefined) {
        return false;
      }
    }
    const segments = [...instanceClips]
      .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
      .map((clip) => ({
        sourceStart: getVideoClipInteractionTime(clip, clip.startTime),
        sourceEnd: getVideoClipInteractionTime(clip, clip.startTime + clip.duration),
        resultStart: clip.startTime,
        resultEnd: clip.startTime + clip.duration,
        kind: 'keep' as const,
        rate: getVideoClipInteractionRate(clip),
      }));
    if (!reviewInteractionWorkFitsSegments(document.timeline, segments, { budget })) return false;
  }
  return true;
}

function isHydratableProjectShape(value: unknown, effectMode: 'native' | 'metadata'): boolean {
  if (!isRecord(value)) return false;
  const allowVisualAnchors = typeof value['version'] === 'number' && value['version'] >= 57;
  const sourceInteractions = parseVideoProjectSourceInteractionDocuments(
    value['sourceInteractionDocuments'],
    {
      allowVisualAnchors,
      allowCursorAppearance: typeof value['version'] === 'number' && value['version'] >= 61,
    }
  );
  if (!isProjectSchemaCompatible(value, sourceInteractions) || sourceInteractions === null) {
    return false;
  }
  const sourceVoiceover =
    value['sourceVoiceoverDocuments'] === undefined
      ? []
      : parseVideoProjectSourceVoiceoverDocuments(value['sourceVoiceoverDocuments']);
  if (!sourceVoiceover) return false;
  return (
    (value['cameraFollowDefaults'] === undefined ||
      parseCameraFollowSettings(value['cameraFollowDefaults']) !== null) &&
    isString(value['id']) &&
    (value['textDocuments'] === undefined ||
      parseVideoProjectTextDocuments(value['textDocuments']) !== null) &&
    (value['commentDocuments'] === undefined ||
      parseVideoProjectCommentDocuments(value['commentDocuments']) !== null) &&
    (value['sourceAudioDocuments'] === undefined ||
      parseVideoProjectSourceAudioDocuments(value['sourceAudioDocuments']) !== null) &&
    isString(value['name']) &&
    isProjectSource(value['source']) &&
    isNullable(value['baseRecordingId'], isString) &&
    isPositiveNumber(value['width']) &&
    value['width'] <= MAX_VIDEO_PROJECT_DIMENSION &&
    isPositiveNumber(value['height']) &&
    value['height'] <= MAX_VIDEO_PROJECT_DIMENSION &&
    (value['rememberedCanvas'] === undefined ||
      (isRecord(value['rememberedCanvas']) &&
        isPositiveNumber(value['rememberedCanvas']['width']) &&
        value['rememberedCanvas']['width'] <= MAX_VIDEO_PROJECT_DIMENSION &&
        isPositiveNumber(value['rememberedCanvas']['height']) &&
        value['rememberedCanvas']['height'] <= MAX_VIDEO_PROJECT_DIMENSION)) &&
    isPositiveNumber(value['fps']) &&
    value['fps'] <= MAX_VIDEO_PROJECT_FPS &&
    (value['videoEffectsBypassed'] === undefined ||
      typeof value['videoEffectsBypassed'] === 'boolean') &&
    isColorString(value['backgroundColor']) &&
    isEnumValue(value['timelinePlacementMode'], VideoTimelinePlacementMode) &&
    isNonNegativeNumber(value['duration']) &&
    value['duration'] <= MAX_VIDEO_PROJECT_DURATION_SECONDS &&
    isFiniteNumber(value['createdAt']) &&
    isFiniteNumber(value['updatedAt']) &&
    isBoundedArray(value['assets'], isVideoProjectAsset) &&
    isBoundedArray(value['tracks'], isVideoProjectTrack) &&
    isVideoProjectClipCollection(
      value['clips'],
      typeof value['version'] === 'number' &&
        value['version'] >= CAMERA_SPLIT_FRAMING_PROJECT_VERSION
    ) &&
    nativeGraphicPosesFit(value['clips'], { width: value['width'], height: value['height'] }) &&
    disabledFreezesFitSources(
      value['clips'] as readonly VideoProjectClip[],
      value['assets'] as VideoProject['assets']
    ) &&
    anchoredSourceInteractionsFitClips(
      sourceInteractions,
      value['clips'] as readonly VideoProjectClip[]
    ) &&
    sourceVoiceoverProjectionFits(sourceVoiceover, value['clips'] as readonly VideoProjectClip[]) &&
    isNullable(value['cursorTrack'], isCursorTrack) &&
    parseVideoProjectActionFeedback(value['actionFeedback']) !== null &&
    (value['cursorFocusPath'] === undefined ||
      parseCursorFocusPath(value['cursorFocusPath']) !== null) &&
    isActionEventCollection(value['actionEvents'], value['actionFeedback']) &&
    (value['actionPresentation'] === undefined ||
      isVideoProjectActionPresentation(value['actionPresentation'])) &&
    (value['watermarkSource'] === undefined ||
      parseVideoProjectWatermarkSource(value['watermarkSource']) !== null) &&
    (value['watermarkEnabled'] === undefined || value['watermarkEnabled'] === false) &&
    (value['watermark'] === undefined || parseQuickEditWatermark(value['watermark']) !== null) &&
    (value['bookendPresets'] === undefined ||
      parseVideoProjectBookendPresets(value['bookendPresets']) !== null) &&
    (value['compositionJoins'] === undefined ||
      parseVideoProjectCompositionJoins(value['compositionJoins']) !== null) &&
    (value['sceneEdges'] === undefined ||
      parseVideoProjectSceneEdges(value['sceneEdges']) !== null) &&
    (value['sceneBackground'] === undefined ||
      parseSceneBackgroundSettings(value['sceneBackground']) !== null) &&
    (value['transitions'] === undefined || isBoundedArray(value['transitions'], isTransition)) &&
    (value['inactiveTransitions'] === undefined ||
      (isBoundedNumber(
        value['version'],
        DISABLED_TIMELINE_EDITS_PROJECT_VERSION,
        GRAPHIC_POSE_PROJECT_VERSION
      ) &&
        isBoundedArray(value['inactiveTransitions'], isTransition) &&
        hasValidInactiveTransitions(value as unknown as VideoProject))) &&
    !Object.hasOwn(value, 'templateInstances') &&
    (effectMode === 'native'
      ? isEffectProjectBranches(value['effectSnapshots'], value['effectInstances'])
      : isEffectProjectMetadataBranches(value['effectSnapshots'], value['effectInstances'])) &&
    (value['objectTracks'] === undefined || isBoundedArray(value['objectTracks'], isObjectTrack)) &&
    (value['utilityLanes'] === undefined ||
      isUtilityLanes(value['utilityLanes'], value['version'])) &&
    (value['motionRegions'] === undefined || isBoundedArray(value['motionRegions'], isMotionRegion))
  );
}

function nativeGraphicPosesFit(
  clips: readonly VideoProjectClip[],
  plane: { width: number; height: number }
) {
  return clips.every((clip) => clip.type !== 'SHAPE' || nativeRectanglePoseFits(clip, plane));
}

function disabledFreezesFitSources(
  clips: readonly VideoProjectClip[],
  assets: VideoProject['assets']
): boolean {
  let durations: Map<string, number | null> | undefined;
  for (const clip of clips) {
    if (clip.type !== 'VIDEO' || !clip.disabledFreezes) continue;
    durations ??= new Map(assets.map((asset) => [asset.id, asset.metadata.duration]));
    const duration = durations.get(clip.assetId);
    if (
      !duration ||
      clip.disabledFreezes.some((hold) => hold.sourceTime > duration || hold.frameTime >= duration)
    )
      return false;
  }
  return true;
}

function hasValidVideoProjectBaseReferences(project: VideoProject): boolean {
  const assetIds = new Set(project.assets.map((asset) => asset.id));
  const trackIds = new Set(project.tracks.map((track) => track.id));
  const occurrences = resolveVideoProjectActionOccurrences(project);

  return (
    project.clips.every((clip) => hasValidClipReferences(clip, assetIds, trackIds)) &&
    hasValidSceneBackgroundReferences(project, assetIds) &&
    (!project.watermark?.image || getVideoProjectWatermarkAsset(project) !== undefined) &&
    hasValidVideoProjectBookendReferences(project) &&
    hasValidVideoProjectCompositionJoinReferences(project) &&
    hasValidVideoProjectTransitionReferences(project) &&
    (project.motionRegions ?? []).every(
      (region) =>
        ((region.borderTarget !== 'window' &&
          region.spotlightTarget !== 'window' &&
          region.spotlightTarget !== 'scene' &&
          region.spotlightTarget !== 'source-scene' &&
          region.sourceBinding?.coordinateSpace !== 'source-window') ||
          project.clips.some(
            (clip) => clip.type === 'VIDEO' && clip.id === region.sourceBinding?.clipId
          )) &&
        (region.targetAction === null ||
          occurrences.some(
            (occurrence) =>
              occurrence.eventId === region.targetAction?.eventId &&
              occurrence.clipId === region.targetAction.clipId
          ))
    ) &&
    (project.cursorFocusPath?.segments ?? []).every((segment) => {
      const binding = segment.binding;
      return (
        binding.kind !== 'source' ||
        (project.assets.some((asset) => asset.id === binding.assetId) &&
          project.clips.every(
            (clip) =>
              clip.type !== 'VIDEO' ||
              clip.sourceInstanceId !== binding.sourceInstanceId ||
              clip.assetId === binding.assetId
          ))
      );
    }) &&
    hasValidInteractionAnchorReferences(project) &&
    hasValidVideoProjectCursorSourceObservations(project)
  );
}

function hasValidInteractionAnchorReferences(project: VideoProject): boolean {
  if (
    project.actionFeedback?.some(
      (group) =>
        group.events &&
        !project.clips.some((clip) => {
          if (clip.type !== 'VIDEO' || clip.sourceInstanceId !== group.sourceInstanceId)
            return false;
          const asset = project.assets.find((entry) => entry.id === clip.assetId);
          return asset?.source.kind === 'recording'
            ? asset.source.recordingId === group.recordingId
            : asset?.source.kind === 'project-asset' &&
                asset.source.originRecordingId === group.recordingId;
        })
    )
  )
    return false;
  if (
    project.cursorTrack?.samples.some(
      (sample) => sample.sourceAnchor && sample.timeBasis === 'project'
    )
  )
    return false;
  const factKeys = new Set<string>();
  for (const event of project.actionEvents) {
    const anchor = event.anchor;
    if (anchor.kind === 'project') continue;
    const key = JSON.stringify([
      anchor.kind,
      anchor.kind === 'source' ? anchor.assetId : anchor.recordingId,
      anchor.sourceInstanceId,
      anchor.sourceEventId,
    ]);
    if (factKeys.has(key)) return false;
    factKeys.add(key);
    if (
      !project.clips.some((clip) => {
        if (clip.type !== 'VIDEO' || clip.sourceInstanceId !== anchor.sourceInstanceId)
          return false;
        const asset = project.assets.find((item) => item.id === clip.assetId);
        if (anchor.kind === 'source') return clip.assetId === anchor.assetId;
        return asset?.source.kind === 'recording'
          ? asset.source.recordingId === anchor.recordingId
          : asset?.source.kind === 'project-asset' &&
              asset.source.originRecordingId === anchor.recordingId;
      })
    )
      return false;
  }
  const anchors =
    project.cursorTrack?.samples.flatMap((sample) =>
      sample.sourceAnchor ? [{ anchor: sample.sourceAnchor, time: sample.time }] : []
    ) ?? [];
  return anchors.every(({ anchor, time }) =>
    hasValidInteractionAnchorReference(project, anchor, time)
  );
}

function hasValidInteractionAnchorReference(
  project: VideoProject,
  anchor: VideoProjectSourceTimeAnchor,
  time: number
): boolean {
  const clip = project.clips.find((item) => item.id === anchor.sourceClipId);
  if (!clip || clip.type !== VideoProjectClipType.VIDEO) {
    return false;
  }

  const asset = project.assets.find((item) => item.id === clip.assetId);
  const matchesRecording = Boolean(
    asset &&
    ((asset.source.kind === 'recording' && asset.source.recordingId === anchor.recordingId) ||
      (asset.source.kind === 'project-asset' &&
        asset.source.originRecordingId === anchor.recordingId))
  );
  const projected = clip.playbackWindow ? mapProjectTimeToSourcePoint([clip], time, clip.id) : null;
  return (
    matchesRecording &&
    anchor.sourceTime >= clip.sourceStart &&
    anchor.sourceTime <= clip.sourceStart + clip.sourceDuration &&
    (clip.playbackWindow
      ? projected !== null && Math.abs(projected.sourceTime - anchor.sourceTime) <= 0.000_001
      : Math.abs(
          clip.startTime + (anchor.sourceTime - clip.sourceStart) / (clip.playbackRate ?? 1) - time
        ) <= 0.000_001)
  );
}

function hasValidReferences(project: VideoProject): boolean {
  return (
    hasValidVideoProjectBaseReferences(project) &&
    project.clips.every(
      (clip) =>
        clip.type !== VideoProjectClipType.AUDIO ||
        (clip.transcript?.replacements ?? []).every((replacement) => {
          const asset = project.assets.find((entry) => entry.id === replacement.assetId);
          return (
            asset?.type === VideoProjectClipType.AUDIO &&
            (asset.metadata.duration === null ||
              replacement.duration <= asset.metadata.duration + 1e-7)
          );
        })
    ) &&
    hasValidEffectProjectReferences(project) &&
    hasValidVideoProjectSourceAudioReferences(project) &&
    hasValidVideoProjectSourceVoiceoverReferences(project) &&
    hasValidVideoProjectSourceInteractionReferences(project) &&
    hasValidVideoProjectTextReferences(project) &&
    hasValidVideoProjectCommentReferences(project)
  );
}

function hasValidSceneBackgroundReferences(
  project: VideoProject,
  assetIds: ReadonlySet<string>
): boolean {
  const background = project.sceneBackground;
  let imageIds: Set<string> | undefined;
  for (const clip of project.clips) {
    if (clip.type !== 'VIDEO' || (!clip.sourceStyles && !clip.disabledFreezes)) continue;
    imageIds ??= new Set(
      project.assets.filter((asset) => asset.type === 'IMAGE').map((asset) => asset.id)
    );
    for (const id of videoSourceStyleImageIds(clip)) if (!imageIds.has(id)) return false;
  }
  return (
    (background?.kind !== VideoSceneBackgroundKind.IMAGE || assetIds.has(background.assetId)) &&
    (!background?.remembered?.image || assetIds.has(background.remembered.image.assetId))
  );
}

function hasValidClipReferences(
  clip: VideoProjectClip,
  assetIds: ReadonlySet<string>,
  trackIds: ReadonlySet<string>
): boolean {
  if (!trackIds.has(clip.trackId)) {
    return false;
  }
  if ('assetId' in clip && !assetIds.has(clip.assetId)) {
    return false;
  }
  return !(
    clip.type === VideoProjectClipType.SHAPE &&
    clip.embeddedAsset &&
    !assetIds.has(clip.embeddedAsset.assetId)
  );
}

export function isHydratableVideoProject(value: unknown): value is VideoProject {
  return isHydratableProjectShape(value, 'native');
}

/** Admit project metadata shape before byte hydration and full native reference checks. */
export function isHydratableVideoProjectMetadata(value: unknown): value is VideoProjectMetadata {
  return isHydratableProjectShape(value, 'metadata');
}

export function parseHydratableVideoProject(value: unknown): VideoProject | null {
  return isHydratableVideoProject(value) ? value : null;
}

export function isExportReadyVideoProject(value: unknown): value is VideoProject {
  return isHydratableVideoProject(value) && hasValidReferences(value);
}

export function assertExportReadyVideoProject(value: unknown): asserts value is VideoProject {
  if (!isExportReadyVideoProject(value)) {
    throw new Error('Invalid video project payload');
  }
}

export function isValidVideoProject(value: unknown): value is VideoProject {
  return isExportReadyVideoProject(value);
}
