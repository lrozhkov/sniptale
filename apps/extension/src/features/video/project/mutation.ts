import { usesCameraLens, usesFocusSpeed } from './motion/focus-keyframes';
import { usesGraphicPose } from './motion/rectangle';
import { CAMERA_SPLIT_FRAMING_PROJECT_VERSION, usesCameraSplitFraming } from './camera/split';
import { MAX_CAMERA_HIDDEN_RANGES } from './camera/visibility';
import {
  hasAnchoredSourceInteractionContent,
  usesExtendedCursor,
  hasResultSourceInteractionContent,
} from './source-interaction-documents';
import { requiresExtendedBorderSchema } from './scene/focus-appearance';
import { CAMERA_PHASE_PROJECT_SCHEMA_VERSION } from './camera/transition-phase';
import {
  DISABLED_TIMELINE_EDITS_PROJECT_VERSION,
  RECTANGLE_PROJECT_VERSION,
  LIVE_REGION_PROJECT_VERSION,
  TRACK_MIX_PROJECT_VERSION,
  GAIN_POINTS_PROJECT_VERSION,
  BEAT_MARKERS_PROJECT_VERSION,
  SHAPE_PARENT_PROJECT_VERSION,
  GRAPHIC_POSE_PROJECT_VERSION,
  MOTION_VISIBILITY_PROJECT_VERSION,
  FOCUS_SPEED_PROJECT_VERSION,
  VIRTUAL_CAMERA_PROJECT_VERSION,
  GRAPHIC_KEYS_PROJECT_VERSION,
  TRACK_PROCESSING_PROJECT_VERSION,
  FOCUS_KEYS_PROJECT_VERSION,
  SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION,
} from './types/model';
import type { VideoProject } from './types/index';

/**
 * Returns the canonical mutation timestamp for video-project updates.
 */
export function getVideoProjectMutationTimestamp(): number {
  return Date.now();
}

type MutationPatch = Omit<Partial<VideoProject>, 'updatedAt'>;

function getMutationSchemaVersion(
  project: VideoProject,
  patch: MutationPatch
): VideoProject['version'] {
  const requirements: VideoProject['version'][] = [
    patch.inactiveTransitions || project.inactiveTransitions
      ? DISABLED_TIMELINE_EDITS_PROJECT_VERSION
      : 2,
    (patch.sourceInteractionDocuments ?? project.sourceInteractionDocuments)?.some(
      usesExtendedCursor
    )
      ? 61
      : 2,
    (patch.compositionJoins ?? project.compositionJoins)?.some(
      (join) => join.disabled || join.scope || join.point
    )
      ? DISABLED_TIMELINE_EDITS_PROJECT_VERSION
      : 2,
    (patch.sceneBackground ?? project.sceneBackground)?.motion !== undefined ? 51 : 2,
    project.version,
    (patch.utilityLanes ?? project.utilityLanes)?.camera.hiddenFamily
      ? MOTION_VISIBILITY_PROJECT_VERSION
      : 2,
    (patch.sourceVoiceoverDocuments ?? project.sourceVoiceoverDocuments)?.some(
      (d) => d.take.beatMarkers !== undefined
    )
      ? BEAT_MARKERS_PROJECT_VERSION
      : 2,
    (patch.sourceVoiceoverDocuments ?? project.sourceVoiceoverDocuments)?.some(
      (d) => d.take.gainPoints !== undefined
    )
      ? GAIN_POINTS_PROJECT_VERSION
      : 2,
    (patch.tracks ?? project.tracks).some((track) => track.audioProcessing !== undefined)
      ? TRACK_PROCESSING_PROJECT_VERSION
      : 2,
    (patch.tracks ?? project.tracks).some((track) => track.audioMode !== undefined)
      ? TRACK_MIX_PROJECT_VERSION
      : 2,
    motionSchemaRequirement(patch.motionRegions ?? project.motionRegions),
    clipSchemaRequirement(patch.clips ?? project.clips),
    projectSchemaRequirement(project, patch),
  ];
  return requirements.reduce(
    (version, required) => (required > version ? required : version),
    project.version
  );
}

function motionSchemaRequirement(regions: VideoProject['motionRegions']): VideoProject['version'] {
  if (regions?.some(usesFocusSpeed)) return FOCUS_SPEED_PROJECT_VERSION;
  if (regions?.some(usesCameraLens)) return VIRTUAL_CAMERA_PROJECT_VERSION;
  if (
    regions?.some(
      (region) =>
        region.overlapPolicy !== undefined ||
        region.keys !== undefined ||
        region.sourceBinding?.linkedEdits
    )
  )
    return FOCUS_KEYS_PROJECT_VERSION;
  if (regions?.some((region) => region.effect === '3d')) return 55;
  if (regions?.some((region) => region.cursorComposition !== undefined)) return 51;
  if (regions?.some((region) => requiresExtendedBorderSchema(region.border))) return 48;
  if (regions?.some((region) => region.spotlightTarget === 'source-scene')) return 39;
  if (
    regions?.some(
      (region) =>
        region.focusArea?.axes !== undefined ||
        region.phaseTransitions?.link !== undefined ||
        region.sourceBinding?.unresolvedLinkTo !== undefined ||
        region.sourceBinding?.dormant !== undefined ||
        region.sourceBinding?.phaseProjection !== undefined ||
        region.sourceBinding?.coordinateSpace !== undefined
    )
  )
    return 34;
  if (
    regions?.some(
      (region) => region.spotlight !== undefined || region.spotlightTarget !== undefined
    )
  )
    return 22;
  if (regions?.some((region) => region.border !== undefined || region.borderTarget !== undefined))
    return 21;
  if (
    regions?.some(
      (region) =>
        region.perspective !== undefined ||
        region.depthOfField !== undefined ||
        region.spatialReference !== undefined
    )
  )
    return 19;
  if (regions?.some((region) => region.phaseTransitions !== undefined)) return 18;
  if (regions?.some((region) => region.motionBlur !== undefined)) return 17;
  if (regions?.some((region) => region.cameraFollow !== undefined)) return 4;
  return 2;
}

function clipSchemaRequirement(clips: VideoProject['clips']): VideoProject['version'] {
  if (clips.some(usesGraphicPose)) return GRAPHIC_POSE_PROJECT_VERSION;
  if (clips.some((c) => c.type === 'TEXT' && (c.title?.parent || c.title?.clipToBox)))
    return SHAPE_PARENT_PROJECT_VERSION;
  if (clips.some((c) => c.type === 'SHAPE' && c.rectangle && c.shapeType !== 'RECTANGLE'))
    return GRAPHIC_KEYS_PROJECT_VERSION;
  if (clips.some((c) => c.type === 'AUDIO' && c.beatMarkers !== undefined))
    return BEAT_MARKERS_PROJECT_VERSION;
  if (clips.some((c) => c.type === 'AUDIO' && c.gainPoints !== undefined))
    return GAIN_POINTS_PROJECT_VERSION;

  if (clips.some((c) => c.type === 'SHAPE' && c.rectangle?.live))
    return LIVE_REGION_PROJECT_VERSION;
  if (clips.some((clip) => clip.type === 'SHAPE' && clip.rectangle))
    return RECTANGLE_PROJECT_VERSION;
  if (
    clips.some(
      (clip) =>
        (clip.type === 'TEXT' && clip.title) || (clip.type === 'EFFECT' && clip.animationClock)
    )
  )
    return 61;
  if (clips.some((clip) => clip.type === 'VIDEO' && (clip.disabledFreezes || clip.sourceStyles)))
    return DISABLED_TIMELINE_EDITS_PROJECT_VERSION;
  if (clips.some(usesCameraSplitFraming)) return CAMERA_SPLIT_FRAMING_PROJECT_VERSION;
  if (
    clips.some(
      (clip) =>
        clip.type === 'VIDEO' &&
        clip.cameraTiming?.timeDomain === 'result' &&
        ((clip.cameraHiddenRanges?.length ?? 0) > MAX_CAMERA_HIDDEN_RANGES ||
          clip.cameraPositions?.some((position) => position.phase !== undefined))
    )
  )
    return CAMERA_PHASE_PROJECT_SCHEMA_VERSION;
  if (
    clips.some(
      (clip) =>
        clip.type === 'VIDEO' &&
        (clip.cameraTiming?.timeDomain === 'result' || clip.sourceInteractionTiming !== undefined)
    )
  )
    return 56;
  if (
    clips.some(
      (clip) =>
        (clip.type === 'VIDEO' || clip.type === 'AUDIO') && clip.audioProcessing !== undefined
    )
  )
    return 53;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.sourceFilters !== undefined)) return 52;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraShadowDirection !== undefined))
    return 47;
  if (
    clips.some(
      (clip) =>
        clip.type === 'VIDEO' &&
        (clip.cameraScreenBehavior !== undefined ||
          clip.cameraPositions?.some((position) => position.cameraScreenBehavior !== undefined))
    )
  )
    return 46;
  if (clips.some((clip) => clip.type === 'AUDIO' && clip.transcript !== undefined)) return 44;
  if (clips.some((clip) => clip.playbackWindow !== undefined)) return 43;
  if (
    clips.some(
      (clip) =>
        clip.type === 'EFFECT' && (clip.attachment !== undefined || clip.sourceRange !== undefined)
    )
  )
    return 38;
  if (
    clips.some(
      (clip) =>
        (clip.type === 'VIDEO' || clip.type === 'IMAGE') &&
        clip.rememberedWindowLayout !== undefined
    )
  )
    return 36;
  if (
    clips.some(
      (clip) =>
        (clip.type === 'VIDEO' || clip.type === 'IMAGE') &&
        (clip.rememberedWindowHeader !== undefined || clip.rememberedSourceCrop !== undefined)
    )
  )
    return 35;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraTiming !== undefined)) return 32;
  if (clips.some((clip) => clip.type === 'AUDIO' && clip.durationMode !== undefined)) return 30;
  if (
    clips.some(
      (clip) => (clip.type === 'VIDEO' || clip.type === 'AUDIO') && (clip.playbackRate ?? 1) < 0.1
    )
  )
    return 27;
  if (
    clips.some(
      (clip) =>
        (clip.type === 'VIDEO' || clip.type === 'IMAGE') && clip.windowCornerRadius !== undefined
    )
  )
    return 15;
  if (
    clips.some(
      (clip) => (clip.type === 'VIDEO' || clip.type === 'IMAGE') && clip.sourceCrop !== undefined
    )
  )
    return 13;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraHiddenRanges !== undefined))
    return 12;
  if (
    clips.some(
      (clip) =>
        clip.type === 'VIDEO' &&
        clip.cameraPositions?.some((position) => position.crop !== undefined)
    )
  )
    return 11;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraAppearance?.shape === 'circle'))
    return 10;
  if (
    clips.some(
      (clip) => (clip.type === 'VIDEO' || clip.type === 'IMAGE') && clip.shadowColor !== undefined
    )
  )
    return 9;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraMirrored !== undefined)) return 8;
  if (clips.some((clip) => clip.type === 'VIDEO' && clip.cameraTiming !== undefined)) return 32;
  if (clips.some((clip) => clip.type === 'AUDIO' && clip.originalAudioMute !== undefined)) return 6;
  return 2;
}

function projectSchemaRequirement(
  project: VideoProject,
  patch: MutationPatch
): VideoProject['version'] {
  if (
    (patch.sourceVoiceoverDocuments ?? project.sourceVoiceoverDocuments)?.some(
      (document) => document.playbackClock !== undefined
    )
  )
    return SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION;
  const sourceInteractions = patch.sourceInteractionDocuments ?? project.sourceInteractionDocuments;
  if (sourceInteractions?.some(hasAnchoredSourceInteractionContent)) return 57;
  if (sourceInteractions?.some(hasResultSourceInteractionContent)) return 56;
  if (
    (patch.actionEvents ?? project.actionEvents).some((event) => event.anchor.kind === 'source') ||
    (patch.cursorFocusPath ?? project.cursorFocusPath)?.segments.some(
      (segment) => segment.binding.kind === 'source'
    )
  )
    return 54;
  if (sourceInteractions !== undefined) return 54;
  if (
    (patch.sourceVoiceoverDocuments ?? project.sourceVoiceoverDocuments)?.some(
      (document) => document.take.audioProcessing !== undefined
    )
  )
    return 53;
  if ((patch.actionFeedback ?? project.actionFeedback)?.some((group) => group.events !== undefined))
    return 50;
  if (
    (patch.cursorTrack ?? project.cursorTrack)?.sourceObservations?.some(
      (group) => group.trajectory !== undefined
    )
  )
    return 49;
  if (
    (patch.textDocuments ?? project.textDocuments)?.some(
      (entry) => entry.resultEndLimits !== undefined
    )
  )
    return 45;
  if (patch.watermarkSource !== undefined || project.watermarkSource !== undefined) return 42;
  const bookends = patch.bookendPresets ?? project.bookendPresets;
  if (bookends?.intro.edgeControl !== undefined || bookends?.outro.edgeControl !== undefined)
    return 41;
  if (
    (patch.compositionJoins ?? project.compositionJoins)?.some(
      (join) => join.sampling !== undefined
    )
  )
    return 40;
  const sceneBackground = patch.sceneBackground ?? project.sceneBackground;
  if (sceneBackground?.motion !== undefined) return 51;
  if (sceneBackground?.zoomBehavior !== undefined) return 37;
  if (
    project.watermarkEnabled !== undefined ||
    patch.watermarkEnabled !== undefined ||
    sceneBackground?.enabled !== undefined ||
    sceneBackground?.rememberedBlur !== undefined
  )
    return 36;
  if ((patch.rememberedCanvas ?? project.rememberedCanvas) !== undefined) return 35;
  if ((patch.cursorTrack ?? project.cursorTrack)?.sourceObservations !== undefined) return 33;
  if (
    project.sourceVoiceoverDocuments !== undefined ||
    patch.sourceVoiceoverDocuments !== undefined ||
    (patch.sourceAudioDocuments ?? project.sourceAudioDocuments)?.some(
      (document) => document.speech !== undefined
    )
  )
    return 31;
  if (
    (patch.textDocuments ?? project.textDocuments)?.some(
      (entry) => entry.durationMode !== undefined
    )
  )
    return 29;
  if (project.sourceAudioDocuments !== undefined || patch.sourceAudioDocuments !== undefined)
    return 28;
  const presets = patch.bookendPresets ?? project.bookendPresets;
  if (
    project.compositionJoins !== undefined ||
    patch.compositionJoins !== undefined ||
    presets?.introTransition !== undefined ||
    presets?.outroTransition !== undefined
  )
    return 26;
  if (project.bookendPresets !== undefined || patch.bookendPresets !== undefined) return 25;
  if (project.sceneEdges !== undefined || patch.sceneEdges !== undefined) return 24;
  if (project.commentDocuments !== undefined || patch.commentDocuments !== undefined) return 23;
  if (project.watermark !== undefined || patch.watermark !== undefined) return 20;
  const background = patch.sceneBackground ?? project.sceneBackground;
  if (background?.blur !== undefined) return 16;
  if (
    background?.remembered !== undefined ||
    (background?.kind === 'image' && background.imageFit !== undefined)
  )
    return 14;
  if ((patch.tracks ?? project.tracks).some((track) => track.audioVolume !== undefined)) return 7;
  if (project.textDocuments !== undefined || patch.textDocuments !== undefined) return 5;
  if (project.cameraFollowDefaults !== undefined || patch.cameraFollowDefaults !== undefined)
    return 4;
  if (
    project.cursorFocusPath !== undefined ||
    project.actionFeedback !== undefined ||
    patch.cursorFocusPath !== undefined ||
    patch.actionFeedback !== undefined
  )
    return 3;
  return 2;
}

/** Applies a project patch while retaining the schema and the sole mutation timestamp owner. */
export function applyVideoProjectMutationPatch(
  project: VideoProject,
  patch: Omit<Partial<VideoProject>, 'updatedAt'>
): VideoProject {
  if (patch.clips?.some((clip) => clip.type === 'TEXT' && clip.title?.parent)) {
    const ids = new Set(patch.clips.map((clip) => clip.id));
    const removed = new Set(
      project.clips
        .filter((clip) => clip.type === 'SHAPE' && !ids.has(clip.id))
        .map((clip) => clip.id)
    );
    if (removed.size)
      patch = {
        ...patch,
        clips: patch.clips.map((clip) => {
          if (clip.type !== 'TEXT' || !clip.title?.parent || !removed.has(clip.title.parent.id))
            return clip;
          const { parent: _, ...title } = clip.title;
          return { ...clip, title: { ...title, clipToBox: true as const } };
        }),
      };
  }
  return {
    ...project,
    ...patch,
    version: getMutationSchemaVersion(project, patch),
    updatedAt: getVideoProjectMutationTimestamp(),
  };
}

export function applyVideoProjectClipsPatch(
  project: VideoProject,
  clips: VideoProject['clips']
): VideoProject {
  return applyVideoProjectMutationPatch(project, { clips });
}
