import { planReviewCutTransitions } from '../cuts';
import { joinWindows } from '../montage/appearance';
import { previousInstant } from '../montage/clock';
import { effectiveSequence, sequenceOutput, sequencePacketCuts } from '../montage/output';
import type { ReviewSequence } from '../montage/model';
import type { SequenceAudioMix } from '../montage/audio';
import { reviewFocusTrack } from './focus-layout';
import {
  firstGainPointAfter,
  MAX_AUDIO_GAIN_POINTS,
  type AudioGainPoint,
} from '../../audio/source-envelope';
import { placementProcessing } from '../../audio/effects/catalog';
import {
  originalSpeechApplied,
  originalSpeechProcessing,
  speechProcessing,
} from '../speech-enhancement';
import { hasReviewWebcamAnchors } from '../webcam-anchors';
import {
  projectReviewAnnotationEffect,
  projectReviewAnnotationTextClip,
} from '../annotation-effects/timing';
import { hasSourceImageFilters } from '../../../image-filters/contract';
import {
  usesPreviousGraphicsSwitch,
  reviewTrackEnabled,
  reviewTrackOutputVisible,
} from './track-controls';
import { resolveCameraFollowPolicy } from '../../project/camera/cursor-policy';
import { windowHeaderGeometry } from '@sniptale/runtime-contracts/window-header';
import {
  deriveReviewCursorFocusPath,
  hasReviewCursorObservationsInInterval,
  resolveReviewCursorFocusPath,
} from './cursor-focus-path';
import {
  isQuickEditCursorMotionPathInherited,
  type ReviewCursorRecordedFacts,
} from './cursor-appearance';
import { resolvePresentationSettings } from './presentation';
import { resolveOriginalSourceAudio, resolveSequenceOriginalAudio } from './original-audio-mutes';
import { projectReviewVoiceover } from '../voiceover-edits';
import { projectReviewFocus } from '../focus-edits';
import { projectQuickEditSourceStyles, sequenceCanvasContent } from './source-style';
import {
  projectReviewCursorMotions,
  projectReviewCursorPath,
  withReviewCursorMotionPath,
  projectReviewWebcam,
} from '../timeline-placement';
import { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS } from '../document';
import { hasVisibleSpeedRamp, reviewVisibleEditBoundaries } from '../timeline';
import type { ReviewDocument, ReviewEdit, ReviewSource } from '../types';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
  QuickEditAudioClip,
  ReviewAudioRole,
  QuickEditBackgroundSettings,
  QuickEditCanvasSize,
  QuickEditOriginalAudio,
  QuickEditZoomRegion,
} from './types';

interface QuickEditEffectiveFeatures {
  mode: 'basic' | 'advanced';
  /** Track toggles control both visibility and application; original audio is independent. */
  actionsTrackVisible: boolean;
  zoomTrackVisible: boolean;
  audioTrackVisible: boolean;
  textTrackVisible: boolean;
  originalAudioTrackVisible: boolean;
  voiceoverTrackVisible: boolean;
  musicTrackVisible: boolean;
  webcamTrackVisible: boolean;
  annotationEffectsTrackVisible: boolean;
  /** Visibility of editing handles in advanced mode. */
  overlaysVisible: boolean;
  /** Advanced effects are suppressed while the editor is in basic mode. */
  actionsApplied: boolean;
  actionAudioApplied: boolean;
  hasAudioSolo: boolean;
  webcamApplied: boolean;
  watermarkApplied: boolean;
  captionsApplied: boolean;
  annotationEffectsApplied: boolean;
  presentationApplied: boolean;
  zoomApplied: boolean;
  backgroundApplied: boolean;
  originalAudioApplied: boolean;
  voiceoverApplied: boolean;
  musicApplied: boolean;
}

/**
 * Single derivation from editor mode to effective features: basic mode temporarily
 * suppresses advanced presentation without mutating any persisted state.
 */
export function resolveQuickEditEffectiveFeatures(
  state: QuickEditAdvancedState
): QuickEditEffectiveFeatures {
  return effectiveFeatures(state);
}

function projectedMix(state: QuickEditAdvancedState) {
  const advanced = state.ui.mode === 'advanced';
  const timeline = state.audioTimeline ?? state.audio.voiceoverSegments;
  const last = state.audio.voiceoverSegments?.at(-1);
  const authored = state.audio.speechEnhancement?.length
    ? state.audio.voiceover.map((clip) => ({ ...clip, speechOwner: clip.id }))
    : state.audio.voiceover;
  const voiceover =
    advanced &&
    reviewTrackEnabled(state.ui, 'voiceover') &&
    reviewTrackOutputVisible(state, 'voiceover')
      ? projectReviewVoiceover(authored, timeline).filter((clip) => !clip.dormant)
      : [];
  const music =
    advanced && reviewTrackEnabled(state.ui, 'music') && reviewTrackOutputVisible(state, 'music')
      ? projectReviewVoiceover(state.audio.music, timeline, 'fill').filter(
          (clip) => !clip.dormant && (!last || clip.timelineStart < last.resultEnd)
        )
      : [];
  return { voiceover, music };
}

export function reviewBeatGuides(state: QuickEditAdvancedState) {
  const mix = projectedMix(state);
  return [...mix.music, ...mix.voiceover].filter((clip) => clip.beatMarkers?.length);
}

function effectiveFeatures(
  state: QuickEditAdvancedState,
  mix?: ReturnType<typeof projectedMix>,
  sequence?: ReviewSequence
): QuickEditEffectiveFeatures {
  const advanced = state.ui.mode === 'advanced';
  const zoomApplied = advanced && state.ui.tracks.zoom && state.zoom.enabled;
  const lane = state.annotationEffects;
  const graphics = advanced && state.ui.tracks.annotationEffects !== false && !!lane?.enabled;
  const liveGraphics = usesPreviousGraphicsSwitch(state) ? zoomApplied : graphics;
  const actionsApplied =
    advanced &&
    state.actionsEnabled !== false &&
    ((reviewTrackEnabled(state.ui, 'keyboard') && reviewTrackOutputVisible(state, 'keyboard')) ||
      (reviewTrackEnabled(state.ui, 'mouse') && reviewTrackOutputVisible(state, 'mouse')));
  const modes = state.audio.roleModes;
  let hasAudioSolo = false;
  if (advanced && modes && Object.values(modes).includes('solo')) {
    const applied = mix ?? projectedMix(state);
    hasAudioSolo =
      !!sequence?.sounds.some(
        ({ lane }) =>
          modes[lane] === 'solo' &&
          reviewTrackEnabled(state.ui, lane) &&
          reviewTrackOutputVisible(state, lane)
      ) ||
      (modes.voiceover === 'solo' && applied.voiceover.length > 0) ||
      applied.music.some((clip) => modes[clip.role ?? 'music'] === 'solo');
  }
  return {
    mode: state.ui.mode,
    actionsTrackVisible: advanced,
    zoomTrackVisible: advanced && state.ui.tracks.zoom,
    audioTrackVisible: advanced && state.ui.tracks.audio,
    textTrackVisible: advanced && reviewTrackEnabled(state.ui, 'text'),
    originalAudioTrackVisible: reviewTrackEnabled(state.ui, 'originalAudio'),
    voiceoverTrackVisible: advanced && reviewTrackEnabled(state.ui, 'voiceover'),
    musicTrackVisible: advanced && reviewTrackEnabled(state.ui, 'music'),
    webcamTrackVisible: !!state.webcam && state.ui.tracks.webcam !== false,
    webcamApplied: advanced && !!state.webcam?.enabled && state.ui.tracks.webcam !== false,
    annotationEffectsTrackVisible: advanced && state.ui.tracks.annotationEffects !== false,
    annotationEffectsApplied:
      (advanced && !!lane?.canvasGraphics?.enabled && lane.canvasGraphics.visible) ||
      !!lane?.shapeClips?.some(
        (clip) => clip.enabled && (clip.sourceX === undefined ? graphics : liveGraphics)
      ) ||
      (graphics &&
        (lane.instances.some((instance) => instance.enabled) ||
          !!lane.textClips?.some((clip) => clip.enabled && clip.text.trim()))),
    watermarkApplied:
      advanced &&
      (state.watermark?.mode === 'text' ||
        (state.watermark?.mode === 'image' && !!state.watermark.image)),
    captionsApplied:
      advanced &&
      reviewTrackEnabled(state.ui, 'text') &&
      !!state.captions?.enabled &&
      !!state.text?.fragments.some((fragment) => fragment.showInVideo && fragment.text.trim()),
    presentationApplied: advanced && hasPresentationEffects(state),
    actionsApplied,
    hasAudioSolo,
    actionAudioApplied: actionsApplied && !hasAudioSolo,
    overlaysVisible: advanced && state.ui.overlaysVisible,
    zoomApplied,
    backgroundApplied: advanced && state.background.enabled,
    originalAudioApplied: reviewTrackEnabled(state.ui, 'originalAudio'),
    voiceoverApplied:
      advanced &&
      reviewTrackEnabled(state.ui, 'voiceover') &&
      reviewTrackOutputVisible(state, 'voiceover'),
    musicApplied:
      advanced && reviewTrackEnabled(state.ui, 'music') && reviewTrackOutputVisible(state, 'music'),
  };
}

/**
 * Applied configuration for stage, mixer, and exporter: every render/audio branch
 * consumes this instead of interpreting stored settings independently.
 */
interface QuickEditEffectiveState extends QuickEditEffectiveFeatures {
  sequenceMix?: SequenceAudioMix;
  sourceFilters?: QuickEditAdvancedState['sourceFilters'];
  sourceStyles?: QuickEditAdvancedState['sourceStyles'];
  zoomRegions: readonly QuickEditZoomRegion[];
  background: QuickEditBackgroundSettings;
  canvas: QuickEditCanvasSize | undefined;
  windowHeader: QuickEditAdvancedState['windowHeader'];
  webcam: QuickEditAdvancedState['webcam'];
  watermark: QuickEditAdvancedState['watermark'];
  captions: QuickEditAdvancedState['captions'];
  text: QuickEditAdvancedState['text'];
  presentation: QuickEditAdvancedState['presentation'];
  annotationEffects: QuickEditAdvancedState['annotationEffects'];
  cursorAppearance?: QuickEditAdvancedState['cursorAppearance'];
  cursorMotions?: QuickEditAdvancedState['cursorMotions'];
  recordedCursor?: ReviewCursorRecordedFacts | null | undefined;
  originalAudio: QuickEditOriginalAudio;
  voiceover: readonly QuickEditAudioClip[];
  music: readonly QuickEditAudioClip[];
}

type CursorFactsInput = {
  facts: ReviewCursorRecordedFacts | null;
  source: { width: number; height: number; duration: number };
};
interface CursorRegionCache {
  key: string;
  facts: ReviewCursorRecordedFacts | null | undefined;
  paths: ReturnType<typeof createCursorPaths>;
  project(region: QuickEditZoomRegion): QuickEditZoomRegion;
}
const cursorRegions = new WeakMap<
  QuickEditAdvancedState | ReviewCursorRecordedFacts,
  CursorRegionCache[]
>();

export function visibleReviewGraphics(
  lane: QuickEditAdvancedState['annotationEffects'],
  annotations: boolean,
  previousView?: boolean
): QuickEditAdvancedState['annotationEffects'] {
  if (!lane) return undefined;
  const show = annotations && lane.enabled;
  const canvas = lane.canvasGraphics;
  if (canvas) {
    const visible = (item: { graphicTrack?: string | null }, local: boolean) =>
      item.graphicTrack === null ? canvas.enabled && canvas.visible : local;
    if (!show && !previousView && !(canvas.enabled && canvas.visible)) return undefined;
    return {
      ...lane,
      enabled: true,
      instances: lane.instances.filter((item) => visible(item, show)),
      ...(lane.textClips
        ? { textClips: lane.textClips.filter((item) => visible(item, show)) }
        : {}),
      ...(lane.shapeClips
        ? {
            shapeClips: lane.shapeClips.filter((item) =>
              visible(item, item.sourceX === undefined ? show : (previousView ?? show))
            ),
          }
        : {}),
    };
  }
  if (previousView === undefined || previousView === show) return show ? lane : undefined;
  const shapes = lane.shapeClips?.filter((clip) => (clip.sourceX !== undefined) === previousView);
  if (!show)
    return shapes?.length ? { enabled: true, instances: [], shapeClips: shapes } : undefined;
  const { shapeClips: _, ...rest } = lane;
  return shapes?.length ? { ...rest, shapeClips: shapes } : rest;
}

/** Keep the authored order, including links, when the two rows share the motion renderer. */
export function appliedReviewMotion(state: QuickEditAdvancedState) {
  const regions = state.zoom.regions;
  const view = state.ui.tracks.zoom && state.zoom.enabled;
  const graphics = usesPreviousGraphicsSwitch(state)
    ? view
    : state.ui.tracks.annotationEffects !== false && state.annotationEffects?.enabled !== false;
  if (state.ui.mode !== 'advanced' || (!view && !graphics)) return [];
  if (view && graphics) return regions;
  return regions.filter(
    (region) => reviewFocusTrack(region) === (view ? 'zoom' : 'annotationEffects')
  );
}

/** Derives the applied configuration without mutating the stored document. */
export function resolveQuickEditEffectiveState(
  state: QuickEditAdvancedState,
  cursorFacts?: CursorFactsInput,
  sequence?: ReviewSequence
): QuickEditEffectiveState {
  if (sequence) state = sequenceCanvasContent(state);
  const advanced = state.ui.mode === 'advanced';
  const mix = projectedMix(state);
  const features = effectiveFeatures(state, mix, sequence);
  const segments = state.audio.voiceoverSegments;
  const focusTimeline = state.focusTimeline ?? segments;
  const audioTimeline = state.audioTimeline ?? segments;
  const roleVolume = (role: ReviewAudioRole) => {
    const mode = state.audio.roleModes?.[role];
    return mode === 'mute' || (features.hasAudioSolo && mode !== 'solo')
      ? 0
      : (state.audio.laneVolumes?.[role] ?? 1);
  };
  const applyMix = (
    placement: QuickEditAudioClip & { speechOwner?: string },
    role: ReviewAudioRole
  ) => {
    const { speechOwner, ...clip } = placement;
    const master = roleVolume(role);
    const manual = placementProcessing(clip.audioProcessing, state.audio.roleProcessing?.[role]);
    const audioProcessing =
      role === 'voiceover'
        ? speechProcessing(
            manual,
            state.audio.speechEnhancement,
            'voiceover',
            speechOwner ?? clip.id,
            {
              start: clip.sourceOffset,
              end: clip.sourceOffset + clip.duration * (clip.playbackRate ?? 1),
            }
          )
        : manual;
    return {
      ...clip,
      volume: clip.volume * master,
      ...(audioProcessing ? { audioProcessing } : {}),
    };
  };
  const webcam = state.webcam;
  const anchoredCamera = webcam && hasReviewWebcamAnchors(webcam);
  const cameraTimeline = state.cameraTimeline ?? (anchoredCamera ? undefined : segments);
  const resultDuration = segments ? (segments.at(-1)?.resultEnd ?? 0) : Infinity;
  const visible = features.annotationEffectsApplied
    ? visibleReviewGraphics(
        state.annotationEffects,
        features.annotationEffectsTrackVisible,
        usesPreviousGraphicsSwitch(state) ? features.zoomApplied : undefined
      )
    : undefined;
  const annotationEffects =
    visible &&
    (visible?.instances.some(
      (instance) =>
        instance.enabled &&
        (!instance.visualAnchor ||
          !segments ||
          projectReviewAnnotationEffect(instance, segments).slices.length)
    ) ||
      visible?.shapeClips?.some(
        (clip) =>
          clip.enabled &&
          (clip.visualAnchor
            ? !segments || projectReviewAnnotationTextClip(clip, segments).slices.length > 0
            : clip.start < resultDuration)
      ) ||
      visible?.textClips?.some(
        (clip) =>
          clip.enabled &&
          clip.text.trim() &&
          (clip.visualAnchor
            ? !segments || projectReviewAnnotationTextClip(clip, segments).slices.length > 0
            : clip.start < resultDuration)
      ))
      ? visible
      : undefined;
  const cursorTrackActive =
    advanced && state.cursorMotionEnabled !== false && state.ui.tracks.cursorMotion !== false;
  const sources =
    sequence && resolveSequenceOriginalAudio(state.audio, features.voiceoverApplied, audioTimeline);
  const originalAudio = {
    ...(sources?.original ??
      originalSpeechProcessing(
        resolveOriginalSourceAudio(state.audio, features.voiceoverApplied, audioTimeline),
        state.audio.speechEnhancement
      )),
    ...(!features.originalAudioApplied || features.hasAudioSolo ? { muted: true } : {}),
  };
  const laneMaster = (role: 'music' | 'voiceover', enabled: boolean) => {
    const audioProcessing = state.audio.roleProcessing?.[role];
    const volume = roleVolume(role);
    return {
      muted: !enabled || volume === 0,
      volume,
      ...(audioProcessing ? { audioProcessing } : {}),
    };
  };
  return {
    ...features,
    ...(sequence
      ? {
          sequenceMix: {
            mode: features.mode,
            original: originalAudio,
            ...(state.audio.speechEnhancement
              ? { speechEnhancement: state.audio.speechEnhancement }
              : {}),
            ...(sources?.occurrences?.length ? { occurrences: sources.occurrences } : {}),
            voiceover: laneMaster('voiceover', features.voiceoverApplied),
            music: laneMaster('music', features.musicApplied),
          },
        }
      : {}),
    ...(state.sourceFilters ? { sourceFilters: state.sourceFilters } : {}),
    ...(advanced && state.sourceStyles?.length ? { sourceStyles: state.sourceStyles } : {}),
    ...(cursorTrackActive && state.cursorAppearance
      ? { cursorAppearance: state.cursorAppearance }
      : {}),
    cursorMotions: cursorTrackActive
      ? usesResultCursorClock(state)
        ? projectReviewCursorMotions(state.cursorMotions, focusTimeline)
        : state.cursorMotions
      : undefined,
    ...(cursorTrackActive && cursorFacts?.facts ? { recordedCursor: cursorFacts.facts } : {}),
    zoomRegions: resolveCursorRegions(state, features, cursorFacts),
    background: advanced ? state.background : { enabled: false },
    canvas: advanced ? state.canvas : undefined,
    windowHeader: advanced ? state.windowHeader : undefined,
    webcam:
      features.webcamApplied && (!anchoredCamera || cameraTimeline)
        ? projectReviewWebcam(webcam, cameraTimeline)
        : undefined,
    watermark: features.watermarkApplied ? state.watermark : undefined,
    captions: features.captionsApplied ? state.captions : undefined,
    text: features.captionsApplied ? state.text : undefined,
    annotationEffects,
    presentation:
      features.presentationApplied && state.presentation
        ? resolvePresentationSettings(state.presentation)
        : undefined,
    originalAudio,
    voiceover: mix.voiceover.map((clip) => applyMix(clip, 'voiceover')),
    music: mix.music.map((clip) => applyMix(clip, clip.role ?? 'music')),
  };
}

/** Legacy source clocks remain unchanged until inserted time or authored result motion needs projection. */
function usesResultCursorClock(state: QuickEditAdvancedState) {
  return (
    !!(state.focusTimeline ?? state.audio.voiceoverSegments)?.some(
      (segment) => segment.kind === 'freeze'
    ) ||
    !!(
      state.cursorMotionEnabled !== false &&
      state.ui.tracks.cursorMotion !== false &&
      state.cursorMotions?.some((motion) => motion.timeDomain === 'result')
    )
  );
}

function resolveCursorRegions(
  state: QuickEditAdvancedState,
  features: QuickEditEffectiveFeatures,
  cursorFacts: CursorFactsInput | undefined
) {
  const advanced = state.ui.mode === 'advanced';
  const focusTimeline = state.focusTimeline ?? state.audio.voiceoverSegments;
  const applied = appliedReviewMotion(state);
  const needsCursor = applied.some((region) =>
    region.effect === '3d'
      ? (region.cursorComposition?.mode ?? 'off') !== 'off'
      : (region.followCursor ?? state.cursorFocusPath?.mode === 'follow')
  );
  const manualCursorMotions =
    state.cursorMotionEnabled !== false && state.ui.tracks.cursorMotion !== false
      ? state.cursorMotions?.filter((motion) => !isQuickEditCursorMotionPathInherited(motion))
      : undefined;
  const key = JSON.stringify({
    needsCursor,
    cursorMotions: manualCursorMotions,
    defaults: state.cameraFollowDefaults,
    applied: features.zoomApplied,
    path: state.cursorFocusPath,
    timeMap: focusTimeline,
    source: cursorFacts?.source,
    background: advanced
      ? {
          enabled: state.background.enabled,
          zoomBehavior: state.background.zoomBehavior,
          ...(state.background.enabled
            ? {
                padding: state.background.layout.padding,
                cornerRadius: state.background.layout.cornerRadius,
              }
            : {}),
        }
      : undefined,
    canvas: advanced ? state.canvas : undefined,
    header:
      advanced && state.windowHeader
        ? cursorFacts
          ? windowHeaderGeometry(state.windowHeader, cursorFacts.source)
          : { kind: state.windowHeader.kind, style: state.windowHeader.style }
        : undefined,
  });
  // Camera contexts consume geometry only. Visible paint and header content use the current state.
  // Immutable source facts survive unrelated settings snapshots; the signature owns invalidation.
  const owner = cursorFacts?.facts ?? state;
  const cached = cursorRegions.get(owner) ?? [];
  const previous = cached.find((entry) => entry.key === key && entry.facts === cursorFacts?.facts);
  const pathKey = JSON.stringify({
    timeMap: usesResultCursorClock(state) ? focusTimeline : undefined,
    needsCursor,
    source: cursorFacts?.source,
    segments: state.cursorFocusPath?.segments,
    cursorMotions: manualCursorMotions,
  });
  const paths =
    previous?.paths ??
    cached.find((entry) => entry.paths.key === pathKey && entry.facts === cursorFacts?.facts)
      ?.paths ??
    createCursorPaths(state, cursorFacts, needsCursor, pathKey);
  const project = previous?.project ?? createCursorRegionProjection(state, cursorFacts, paths);
  if (!previous) {
    cached.push({ key, facts: cursorFacts?.facts, paths, project });
    if (cached.length > 4) cached.shift();
    cursorRegions.set(owner, cached);
  }
  return projectReviewFocus(applied, focusTimeline).map(project);
}

/** Source-clock observations do not depend on scene geometry, policy or the edit clock. */
function createCursorPaths(
  state: QuickEditAdvancedState,
  cursorFacts: CursorFactsInput | undefined,
  needsCursor: boolean,
  key: string
) {
  const basePath = needsCursor
    ? cursorFacts
      ? resolveReviewCursorFocusPath(cursorFacts.facts, cursorFacts.source, state.cursorFocusPath)
      : state.cursorFocusPath
    : undefined;
  const resultClock = usesResultCursorClock(state);
  const focusTimeline = state.focusTimeline ?? state.audio.voiceoverSegments;
  // Inherited-path Gallery clips follow recorded observations; dormant manual points must not override camera follow.
  const manualPathMotions =
    needsCursor && state.cursorMotionEnabled !== false && state.ui.tracks.cursorMotion !== false
      ? state.cursorMotions?.filter((motion) => !isQuickEditCursorMotionPathInherited(motion))
      : undefined;
  const motions = manualPathMotions
    ? resultClock
      ? projectReviewCursorMotions(manualPathMotions, focusTimeline)
      : manualPathMotions
    : undefined;
  const cursorPath = withReviewCursorMotionPath(
    resultClock ? projectReviewCursorPath(basePath, focusTimeline) : basePath,
    motions
  );
  const observed =
    cursorFacts && cursorPath
      ? deriveReviewCursorFocusPath(cursorFacts.facts, cursorFacts.source, true)
      : undefined;
  return {
    key,
    cursorPath,
    observed: withReviewCursorMotionPath(
      resultClock ? projectReviewCursorPath(observed, focusTimeline) : observed,
      motions
    ),
  };
}

/** A neighboring overlay edit does not replace native facts or unchanged camera plan receivers. */
function createCursorRegionProjection(
  state: QuickEditAdvancedState,
  cursorFacts: CursorFactsInput | undefined,
  { cursorPath: retainedPath, observed }: ReturnType<typeof createCursorPaths>
): CursorRegionCache['project'] {
  const advanced = state.ui.mode === 'advanced';
  const cursorPath =
    retainedPath && state.cursorFocusPath
      ? { ...state.cursorFocusPath, segments: retainedPath.segments }
      : retainedPath;
  const focusTimeline = state.focusTimeline ?? state.audio.voiceoverSegments;
  const timeMap = focusTimeline
    ? usesResultCursorClock(state)
      ? [
          {
            kind: 'keep' as const,
            rate: 1,
            sourceStart: 0,
            resultStart: 0,
            sourceEnd: focusTimeline.at(-1)?.resultEnd ?? 0,
            resultEnd: focusTimeline.at(-1)?.resultEnd ?? 0,
          },
        ]
      : focusTimeline
    : undefined;
  const projected = new Map<string, QuickEditZoomRegion>();
  return (input) => {
    const signature = JSON.stringify(input);
    const previous = projected.get(signature);
    if (previous) {
      projected.delete(signature);
      projected.set(signature, previous);
      return previous;
    }
    const region = input;
    const result: QuickEditZoomRegion =
      cursorPath &&
      (region.effect === '3d'
        ? (region.cursorComposition?.mode ?? 'off') !== 'off' &&
          hasReviewCursorObservationsInInterval(
            {
              path: cursorPath,
              ...(observed ? { observed } : {}),
              ...(timeMap ? { timeMap } : {}),
            },
            region.start,
            region.end
          )
        : (region.followCursor ?? cursorPath.mode === 'follow'))
        ? {
            ...region,
            cursorFocus: {
              policy: resolveCameraFollowPolicy({
                ...(state.cameraFollowDefaults ? { defaults: state.cameraFollowDefaults } : {}),
                ...(region.cameraFollow ? { override: region.cameraFollow } : {}),
                legacySensitivity: cursorPath.sensitivity,
              }),
              path: { ...cursorPath, mode: 'follow' },
              ...(cursorFacts
                ? {
                    scene: {
                      source: cursorFacts.source,
                      background: advanced ? state.background : { enabled: false as const },
                      ...(advanced && state.canvas ? { canvas: state.canvas } : {}),
                      ...(advanced && state.windowHeader
                        ? { windowHeader: state.windowHeader }
                        : {}),
                    },
                  }
                : {}),
              ...(cursorFacts && state.windowHeader
                ? {
                    sourceFrame: {
                      headerHeight: windowHeaderGeometry(state.windowHeader, cursorFacts.source)
                        .height,
                      height: cursorFacts.source.height,
                    },
                  }
                : {}),
              ...(observed ? { observed } : {}),
              ...(timeMap ? { timeMap } : {}),
            },
          }
        : region;
    projected.set(signature, result);
    if (projected.size > 128) projected.delete(projected.keys().next().value ?? '');
    return result;
  };
}

export type QuickEditExportReason =
  | 'source-filters'
  | 'source-style'
  | 'canvas'
  | 'window-header'
  | 'webcam'
  | 'watermark'
  | 'captions'
  | 'cursor-motion'
  | 'annotation-effects'
  | 'privacy-disabled'
  | 'caption-layout'
  | 'font-unavailable'
  | 'camera-follow'
  | 'presentation'
  | 'canvas-size'
  | 'precise-edits'
  | 'freeze-frame'
  | 'cut-transition'
  | 'source-transition'
  | 'transition-frames'
  | 'zoom'
  | 'background'
  | 'comments'
  | 'key-animations'
  | 'click-animations'
  | 'voiceover'
  | 'music'
  | 'action-audio'
  | 'action-audio-limit'
  | 'action-audio-resource'
  | 'original-audio'
  | 'audio-encoder'
  | 'video-encoder'
  | 'asset-missing';

export type QuickEditExportPlan =
  | { kind: 'unavailable'; reasons: readonly QuickEditExportReason[] }
  | {
      kind: 'ready';
      video: 'copy' | 'render';
      audio: 'copy' | 'process';
      /** Verified exclusions on the physical file for a sequence packet copy. */
      packetEdits?: ReviewEdit[];
      reasons: readonly QuickEditExportReason[];
    };

export type QuickEditSimpleEditConflict =
  | 'hidden-freeze'
  | 'hidden-cut-transition'
  | 'hidden-advanced-item';

/** True when persisted edits include Advanced-only freezes, standalone transitions, or cut transitions. */
export function hasSuppressedAdvancedEdits(edits: readonly ReviewEdit[] | undefined): boolean {
  if (!edits?.length) return false;
  return edits.some(
    (edit) =>
      edit.kind === 'freeze' ||
      edit.kind === 'transition' ||
      (edit.kind === 'cut' && !!edit.transition)
  );
}

/**
 * Projects persisted edits for the active workspace mode without mutating stored history:
 * basic mode suppresses freezes, standalone transitions, and cut transitions while preserving
 * input identity when none are present or when in advanced mode.
 */
export function resolveQuickEditEffectiveEdits(
  edits: readonly ReviewEdit[],
  mode: 'basic' | 'advanced'
): readonly ReviewEdit[] {
  if (mode === 'advanced' || !hasSuppressedAdvancedEdits(edits)) return edits;
  const projected: ReviewEdit[] = [];
  for (const edit of edits) {
    if (edit.kind === 'freeze' || edit.kind === 'transition') continue;
    if (edit.kind === 'cut' && edit.transition) {
      const { transition: _transition, ...cut } = edit;
      projected.push(cut);
      continue;
    }
    projected.push(edit);
  }
  return projected;
}

/**
 * Refuses only destructive Simple-mode mutations that would silently wipe hidden Advanced edits
 * or authored result-time Advanced items:
 * - adding or resizing a cut so it covers a hidden freeze (dropping freeze-anchored items),
 * - deleting a cut that carries a hidden cut transition, or
 * - any edit whose canonical replay drops existing authored result-time Advanced items
 *   or shortens result-domain audio.
 */
export function resolveQuickEditSimpleEditConflict(args: {
  mode: 'basic' | 'advanced';
  edits: readonly ReviewEdit[];
  before: ReviewEdit | null;
  after: ReviewEdit | null;
  document?: ReviewDocument | undefined;
  source?: ReviewSource | undefined;
}): QuickEditSimpleEditConflict | null {
  if (args.mode === 'advanced') return null;
  if (args.after === null && args.before?.kind === 'cut' && args.before.transition) {
    return 'hidden-cut-transition';
  }
  if (
    args.after?.kind === 'cut' &&
    args.edits.some(
      (edit) =>
        edit.kind === 'freeze' && args.after!.start <= edit.start && edit.start < args.after!.end
    )
  ) {
    return 'hidden-freeze';
  }
  if (args.document && args.source) {
    const next = replayProspectiveReviewEdit(args.document, args.before, args.after, args.source);
    if (next && hasRemovedAuthoredResultItems(args.document.advancedContent, next.advancedContent))
      return 'hidden-advanced-item';
  }
  return null;
}

/** Validates an ordered multi-edit plan in Simple mode before any commit is issued. */
export function resolveQuickEditSimpleEditPlanConflict(args: {
  mode: 'basic' | 'advanced';
  document: ReviewDocument;
  source: ReviewSource;
  operations: readonly { before: ReviewEdit | null; after: ReviewEdit | null }[];
}): QuickEditSimpleEditConflict | null {
  if (args.mode === 'advanced') return null;
  let current = args.document;
  for (const step of args.operations) {
    const conflict = resolveQuickEditSimpleEditConflict({
      mode: args.mode,
      edits: current.edits,
      before: step.before,
      after: step.after,
      document: current,
      source: args.source,
    });
    if (conflict) return conflict;
    const next = replayProspectiveReviewEdit(current, step.before, step.after, args.source);
    if (next) current = next;
  }
  return null;
}

function replayProspectiveReviewEdit(
  document: ReviewDocument,
  before: ReviewEdit | null,
  after: ReviewEdit | null,
  source: ReviewSource
): ReviewDocument | null {
  try {
    return applyReviewOperation(
      document,
      {
        id: 'prospective-edit',
        at: 0,
        target: 'edit',
        before,
        after,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      source
    );
  } catch {
    return null;
  }
}

function hasRemovedKey<T>(
  before: readonly T[] | undefined,
  after: readonly T[] | undefined,
  key: (item: T) => string
): boolean {
  if (!before?.length) return false;
  const retained = new Set((after ?? []).map(key));
  return before.some((item) => !retained.has(key(item)));
}

const RESULT_AUDIO_DURATION_TOLERANCE = 1e-6;

function hasRemovedOrShortenedResultAudio(
  before: readonly QuickEditAudioClip[],
  after: readonly QuickEditAudioClip[]
): boolean {
  const resultClips = before.filter((clip) => clip.timeDomain === 'result');
  if (!resultClips.length) return false;
  const retained = new Map(after.map((clip) => [clip.id, clip]));
  return resultClips.some((clip) => {
    const next = retained.get(clip.id);
    return !next || next.duration < clip.duration - RESULT_AUDIO_DURATION_TOLERANCE;
  });
}

function hasRemovedAuthoredResultItems(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent
): boolean {
  return (
    hasRemovedOrShortenedResultAudio(before.audio.music, after.audio.music) ||
    hasRemovedOrShortenedResultAudio(before.audio.voiceover, after.audio.voiceover) ||
    hasRemovedKey(
      before.annotationEffects?.instances.filter((item) => item.timeDomain === 'result'),
      after.annotationEffects?.instances,
      (item) => item.id
    ) ||
    hasRemovedKey(
      before.annotationEffects?.shapeClips,
      after.annotationEffects?.shapeClips,
      (clip) => clip.id
    ) ||
    hasRemovedKey(
      before.annotationEffects?.textClips,
      after.annotationEffects?.textClips,
      (clip) => clip.id
    ) ||
    hasRemovedKey(
      before.cursorMotions?.filter((motion) => motion.timeDomain === 'result'),
      after.cursorMotions,
      (motion) => motion.id
    ) ||
    (before.webcam?.timeDomain === 'result' &&
      (hasRemovedKey(before.webcam.hiddenRanges, after.webcam?.hiddenRanges, (item) => item.id) ||
        hasRemovedKey(before.webcam.positions, after.webcam?.positions, (item) => item.id))) ||
    hasRemovedKey(
      before.interactionTimeline?.presses.filter((item) => item.timeDomain === 'result'),
      after.interactionTimeline?.presses,
      (item) => item.id
    ) ||
    hasRemovedKey(
      before.interactionTimeline?.overrides.filter((item) => item.timeDomain === 'result'),
      after.interactionTimeline?.overrides,
      (item) => `${item.ref.kind}:${item.ref.id}`
    ) ||
    hasRemovedKey(
      before.text?.fragments.filter((fragment) => fragment.timeDomain === 'result'),
      after.text?.fragments,
      (fragment) => fragment.id
    ) ||
    hasRemovedKey(before.zoom.regions, after.zoom.regions, (region) => region.id)
  );
}

function hasOccurrenceAudioRanges(sequence?: ReviewSequence, mix?: SequenceAudioMix) {
  if (!sequence || !mix?.occurrences?.length) return false;
  const affected = new Set(
    mix.occurrences.filter((item) => item.ranges.length).map((item) => item.occurrenceId)
  );
  return sequence.tracks.some((track) =>
    track.clips.some(
      (clip) => !clip.cut && !clip.audio?.detached && affected.has(clip.occurrenceId)
    )
  );
}

type PrivacyTimeline = { duration: number; edits: readonly ReviewEdit[] };
type PrivacyTarget = number | { start: number; end: number };

function privacyIntersects(target: PrivacyTarget, start: number, end: number) {
  return (
    start < end &&
    (typeof target === 'number'
      ? start <= target && target < end
      : start < target.end && end > target.start)
  );
}

/** A dissolve or GL transition reads the opposite endpoint outside the output interval.
 * Only material-bound graphics use a sequence clip's time. Slipped and cross-track
 * items stay on the project clock, as in prepareTrackBindings. */
function borrowedPrivacyTimes(
  target: PrivacyTarget,
  sequence: ReviewSequence | undefined,
  timeline: PrivacyTimeline | undefined
) {
  const shared: number[] = [];
  const local = new Map<string, number[]>();
  if (sequence) {
    for (const track of sequence.tracks) {
      if (!track.visible || !track.joins.length) continue;
      for (const { join, left, right, start, end } of joinWindows(track)) {
        if (join.settings.type === 'fade-black') continue;
        const seam = right.start;
        const collect = (clip: typeof left, time: number) => {
          for (const link of clip.bindings ?? []) {
            if (
              link.kind !== 'shape' ||
              link.time !== 'material' ||
              link.timingOffset ||
              (link.positionTrackId && link.positionTrackId !== track.id)
            )
              continue;
            const times = local.get(link.itemId) ?? [];
            times.push(time);
            local.set(link.itemId, times);
          }
        };
        if (privacyIntersects(target, start, seam)) collect(right, seam);
        if (privacyIntersects(target, seam, end)) collect(left, previousInstant(seam));
      }
    }
  } else if (
    timeline?.edits.some(
      (edit) => edit.kind === 'transition' || (edit.kind === 'cut' && edit.transition)
    )
  ) {
    for (const plan of planReviewCutTransitions(timeline.duration, timeline.edits)) {
      if (plan.type === 'fade-black') continue;
      // createReviewFragment clips physical cuts to its own retained footage. Standalone
      // transitions retain their full phase and can straddle the requested interval.
      if (typeof target !== 'number' && plan.sourceSplit === undefined && !plan.standaloneSplice)
        continue;
      const { seam, before, after } = plan;
      if (privacyIntersects(target, seam - before, seam)) shared.push(seam);
      if (seam > 0 && privacyIntersects(target, seam, seam + after))
        shared.push(previousInstant(seam));
    }
  }
  return { shared, local };
}

/** Apply the same visibility rule to packets, decoded exports and sparse frame requests.
 * A point denotes one actual main-video sample. A span is a half-open result interval. */
export function reviewPrivacyOutput(
  {
    advanced,
    effective,
    sequence,
    timeline,
  }: {
    advanced: QuickEditAdvancedState;
    effective: Pick<QuickEditEffectiveState, 'annotationEffects'>;
    sequence: ReviewSequence | undefined;
    timeline?: PrivacyTimeline | undefined;
  },
  target?: PrivacyTarget
): 'clear' | 'protected' | 'disabled' {
  const areas = advanced.annotationEffects?.shapeClips?.filter((clip) => clip.privacy);
  if (!areas?.length) return 'clear';
  const borrowed =
    target === undefined ? undefined : borrowedPrivacyTimes(target, sequence, timeline);
  const privacy = areas.filter((clip) =>
    projectReviewAnnotationTextClip(clip, advanced.focusTimeline).slices.some(({ start, end }) => {
      if (target === undefined || privacyIntersects(target, start, end)) return true;
      const includes = (time: number) => start <= time && time < end;
      return borrowed?.shared.some(includes) || borrowed?.local.get(clip.id)?.some(includes);
    })
  );
  if (privacy.length) {
    const shown = new Set(
      effective.annotationEffects?.shapeClips?.filter((clip) => clip.enabled).map((clip) => clip.id)
    );
    const tracks = sequence?.tracks;
    if (tracks) {
      // The material can move to another track after insertion. Follow the actual position binding.
      const hidden = new Set(
        tracks
          .filter((track) => !track.visible || track.hiddenLanes?.includes('annotationEffects'))
          .map((track) => track.id)
      );
      for (const track of tracks) {
        for (const owner of [track, ...track.clips])
          for (const link of owner.bindings ?? [])
            if (link.kind === 'shape' && hidden.has(link.positionTrackId ?? track.id))
              shown.delete(link.itemId);
      }
    }
    if (privacy.some((clip) => !shown.has(clip.id))) return 'disabled';
    return 'protected';
  }
  return 'clear';
}

/**
 * Export decisions follow effective track enablement and stored content. Visual
 * changes route to the frame renderer; audio-only changes require audio encoding.
 */
export function resolveQuickEditExportPlan(args: {
  document: Pick<ReviewDocument, 'edits' | 'canvasComments' | 'sequence'>;
  sequenceCanvasChanged?: boolean;
  /** True only when the edits were generated by selecting part of a sequence. */
  sequenceFragment?: boolean;
  /** Half-open interval on the untrimmed result clock, after any packet snapping. */
  outputRange?: { start: number; end: number } | undefined;
  /** Untrimmed transition clock for frames borrowed across a selection boundary. */
  privacyTimeline?: PrivacyTimeline | undefined;
  advanced: QuickEditAdvancedState;
  /** Capability hint; undefined defers the authoritative check to the exporter. */
  audioProcessingAvailable?: boolean;
  originalAudioPresent?: boolean;
  /** Full-source alternate audio clock can also affect a fragment without a Freeze. */
  originalAudioTimelineIndependent?: boolean;
  /** Actual composed audio presence; undefined defers bookend track discovery to the writer. */
  presentationAudioPresent?: boolean;
  /** Actual retained main-time cues, resolved from immutable normalized telemetry. */
  actionAudioPresent?: boolean;
  /** The current mix still matches the locally reduced peaks. */
  peakReductionApplied?: boolean;
  /** True when separable recorded cursor observations are available for track appearance overrides. */
  recordedCursorAvailable?: boolean;
  videoRenderAvailable?: boolean;
  videoCopyBoundaries?: readonly number[];
}): QuickEditExportPlan {
  const effectiveEdits = resolveQuickEditEffectiveEdits(args.document.edits, args.advanced.ui.mode);
  const variableSpeed = hasVisibleSpeedRamp(effectiveEdits);
  const preciseEdits =
    args.videoCopyBoundaries !== undefined &&
    reviewVisibleEditBoundaries(effectiveEdits).some(
      (time) => !args.videoCopyBoundaries!.some((boundary) => Math.abs(boundary - time) < 0.000001)
    );
  const sequence =
    args.document.sequence && effectiveSequence(args.document.sequence, args.advanced.ui.mode);
  const output =
    sequence && sequenceOutput(sequence, args.videoCopyBoundaries, args.advanced.audio);
  const packetEdits =
    output &&
    sequencePacketCuts(
      output,
      args.document.edits,
      args.sequenceFragment && args.videoCopyBoundaries
        ? { sourceDuration: sequence?.sources[0]?.duration, boundaries: args.videoCopyBoundaries }
        : undefined
    );
  const needsFrames = output && (packetEdits === null || args.sequenceCanvasChanged);
  const visual: QuickEditExportReason[] =
    variableSpeed || preciseEdits || needsFrames ? ['precise-edits'] : [];
  if (effectiveEdits.some((edit) => edit.kind === 'cut' && edit.transition))
    visual.push('cut-transition');
  if (effectiveEdits.some((edit) => edit.kind === 'transition')) visual.push('source-transition');
  if (
    effectiveEdits.some(
      (edit) =>
        edit.kind === 'freeze' &&
        !effectiveEdits.some(
          (cut) => cut.kind === 'cut' && cut.start <= edit.start && edit.start < cut.end
        )
    )
  )
    visual.push('freeze-frame');
  const effective = resolveQuickEditEffectiveState(args.advanced, undefined, sequence);
  const features = effective;
  const audio: QuickEditExportReason[] = [];
  if (features.presentationApplied) {
    visual.push('presentation');
    const presentation = effective.presentation!;
    if (
      presentation.intro.mode !== 'none' ||
      presentation.outro.mode !== 'none' ||
      presentation.audioFade ||
      presentation.fadeIn.audioFade ||
      presentation.fadeOut.audioFade
    )
      audio.push('presentation');
  }
  if (features.voiceoverApplied && effective.voiceover.length > 0) audio.push('voiceover');
  if (features.musicApplied && effective.music.length > 0) audio.push('music');
  if (features.actionAudioApplied && args.actionAudioPresent) audio.push('action-audio');
  if (
    (variableSpeed && args.originalAudioPresent !== false) ||
    ((args.advanced.audio.normalization === 'tutorial-v1' || args.peakReductionApplied) &&
      (sequence
        ? sequence.sources.some((source) => source.hasAudio)
        : args.originalAudioPresent !== false)) ||
    (args.originalAudioPresent !== false &&
      (args.originalAudioTimelineIndependent ??
        effectiveEdits.some(
          (edit) =>
            edit.kind === 'freeze' &&
            edit.shiftAudio === false &&
            !effectiveEdits.some(
              (cut) => cut.kind === 'cut' && cut.start < edit.start && edit.start < cut.end
            )
        ))) ||
    originalSpeechApplied(
      args.advanced.audio.speechEnhancement,
      sequence,
      args.originalAudioPresent !== false
    ) ||
    (effective.originalAudio.audioProcessing !== undefined &&
      !effective.originalAudio.audioProcessing.bypassed &&
      (effective.originalAudio.audioProcessing.denoise?.enabled ||
        (effective.originalAudio.audioProcessing.pitch?.enabled &&
          effective.originalAudio.audioProcessing.pitch.semitones !== 0) ||
        effective.originalAudio.audioProcessing.effects.some(
          (effect) => effect.enabled && effect.wet > 0
        ))) ||
    effective.originalAudio.muted ||
    hasOccurrenceAudioRanges(sequence, effective.sequenceMix) ||
    args.advanced.audio.original.volume !== 1 ||
    effective.originalAudio.ranges?.some(
      (range) =>
        !args.advanced.audio.voiceoverSegments ||
        args.advanced.audio.voiceoverSegments.some(
          (part) =>
            part.kind !== 'cut' && range.start < part.sourceEnd && range.end > part.sourceStart
        )
    )
  )
    audio.push('original-audio');
  const mouseApplied =
    features.actionsApplied &&
    reviewTrackEnabled(args.advanced.ui, 'mouse') &&
    reviewTrackOutputVisible(args.advanced, 'mouse');
  const keyboardApplied =
    features.actionsApplied &&
    reviewTrackEnabled(args.advanced.ui, 'keyboard') &&
    reviewTrackOutputVisible(args.advanced, 'keyboard');
  if (mouseApplied && args.advanced.clickAnimations?.some((item) => item.effect !== 'off'))
    visual.push('click-animations');
  if (keyboardApplied && args.advanced.keyAnimations?.some((item) => item.enabled))
    visual.push('key-animations');
  if (effective.sourceFilters && hasSourceImageFilters(effective.sourceFilters))
    visual.push('source-filters');
  if (
    effective.sourceStyles?.length &&
    (!args.advanced.audio.voiceoverSegments ||
      projectQuickEditSourceStyles(effective.sourceStyles, args.advanced.audio.voiceoverSegments)
        .length > 0)
  )
    visual.push('source-style');
  if (effective.canvas) visual.push('canvas');
  if (effective.windowHeader) visual.push('window-header');
  if (effective.webcam) visual.push('webcam');
  if (features.watermarkApplied) visual.push('watermark');
  if (features.captionsApplied) visual.push('captions');
  if (
    effective.cursorMotions?.some((m) => m.enabled) ||
    (args.recordedCursorAvailable === true &&
      effective.cursorAppearance !== undefined &&
      effective.cursorAppearance.mode !== 'inherit')
  )
    visual.push('cursor-motion');
  const privacy = reviewPrivacyOutput(
    { advanced: args.advanced, effective, sequence, timeline: args.privacyTimeline },
    args.outputRange
  );
  if (privacy === 'disabled') return { kind: 'unavailable', reasons: ['privacy-disabled'] };
  const lane = effective.annotationEffects;
  if (
    lane &&
    (privacy === 'protected' ||
      lane.instances.some((clip) => clip.enabled) ||
      lane.textClips?.some((clip) => clip.enabled && clip.text.trim()) ||
      lane.shapeClips?.some((clip) => clip.enabled && !clip.privacy))
  )
    visual.push('annotation-effects');
  if (effective.zoomRegions.length > 0) visual.push('zoom');
  if (features.backgroundApplied) visual.push('background');
  if (
    output &&
    (output.mix || (!output.native && (visual.length || audio.length))) &&
    (args.originalAudioPresent || sequence?.sources.some((item) => item.hasAudio))
  )
    audio.push('original-audio');
  if (visual.length) {
    if (args.videoRenderAvailable === false)
      return { kind: 'unavailable', reasons: ['video-encoder', ...audio] };
    if (
      audioEncoderRequired(audio, args.presentationAudioPresent) &&
      args.audioProcessingAvailable === false
    )
      return { kind: 'unavailable', reasons: ['audio-encoder'] };
    return {
      kind: 'ready',
      video: 'render',
      audio: audio.length ? 'process' : 'copy',
      reasons: [...new Set([...visual, ...audio])],
    };
  }
  if (
    audio.length &&
    audioEncoderRequired(audio, args.presentationAudioPresent) &&
    args.audioProcessingAvailable === false
  )
    return { kind: 'unavailable', reasons: ['audio-encoder'] };
  return {
    kind: 'ready',
    video: 'copy',
    audio: audio.length ? 'process' : 'copy',
    reasons: audio,
    ...(packetEdits ? { packetEdits } : {}),
  };
}

/** Non-empty advanced content worth a "saved and temporarily not applied" hint. */
export function hasSuppressedAdvancedFeatures(
  state: QuickEditAdvancedState,
  edits?: readonly ReviewEdit[]
): boolean {
  return (
    hasSuppressedAdvancedEdits(edits) ||
    hasPresentationEffects(state) ||
    !!state.keyAnimations?.some((item) => item.enabled) ||
    !!state.clickAnimations?.some((item) => item.effect !== 'off') ||
    !!state.actionAudio?.some((item) => item.enabled && item.presetId && item.volume > 0) ||
    !!state.cursorMotions?.length ||
    (!!state.cursorAppearance && state.cursorAppearance.mode !== 'inherit') ||
    !!state.canvas ||
    !!state.windowHeader ||
    !!state.sourceStyles?.length ||
    !!state.webcam?.enabled ||
    !!state.annotationEffects?.instances.length ||
    !!state.annotationEffects?.shapeClips?.length ||
    !!state.annotationEffects?.textClips?.length ||
    (!!state.captions?.enabled &&
      !!state.text?.fragments.some((fragment) => fragment.showInVideo && fragment.text.trim())) ||
    state.watermark?.mode === 'text' ||
    (state.watermark?.mode === 'image' && !!state.watermark.image) ||
    state.zoom.regions.length > 0 ||
    state.background.enabled ||
    state.audio.voiceover.length > 0 ||
    state.audio.music.length > 0
  );
}

function hasPresentationEffects(state: QuickEditAdvancedState): boolean {
  const settings = state.presentation ? resolvePresentationSettings(state.presentation) : undefined;
  return (
    !!settings &&
    ((settings.fadeIn.enabled && settings.fadeIn.duration > 0) ||
      (settings.fadeOut.enabled && settings.fadeOut.duration > 0) ||
      settings.intro.mode !== 'none' ||
      settings.outro.mode !== 'none')
  );
}

function audioEncoderRequired(
  reasons: readonly QuickEditExportReason[],
  presentationAudioPresent: boolean | undefined
): boolean {
  return (
    reasons.some((reason) => reason !== 'presentation') ||
    (reasons.includes('presentation') && presentationAudioPresent === true)
  );
}

/** One-shot edit. Only the resulting file-time points survive later voice edits. */
export function musicGainPoints(
  state: QuickEditAdvancedState,
  id: string,
  options: { underVoice: number; attack?: number; release?: number; resultEnd: number }
): AudioGainPoint[] {
  const { underVoice, attack = 0.15, release = 0.35 } = options;
  if (
    !Number.isFinite(underVoice) ||
    underVoice < 0 ||
    underVoice >= 1 ||
    ![attack, release].every((n) => Number.isFinite(n) && n >= 0.01 && n <= 10)
  )
    throw Error('invalid-ducking');
  const clip = state.audio.music.find((c) => c.id === id);
  if (!clip || clip.dormant || clip.muted || !clip.volume || (clip.role ?? 'music') !== 'music')
    return [];
  const mix = projectedMix(state);
  const features = effectiveFeatures(state, mix);
  for (const role of ['music', 'voiceover'] as const) {
    const mode = state.audio.roleModes?.[role];
    if (
      mode === 'mute' ||
      (features.hasAudioSolo && mode !== 'solo') ||
      state.audio.laneVolumes?.[role] === 0
    )
      return [];
  }
  if (!features.musicApplied) return [];
  const speech: { timelineStart: number; duration: number }[] = [];
  for (const voice of mix.voiceover
    .flatMap(audibleVoiceIntervals)
    .sort((a, b) => a.timelineStart - b.timelineStart)) {
    const last = speech.at(-1);
    if (last && voice.timelineStart <= last.timelineStart + last.duration)
      last.duration = Math.max(
        last.duration,
        voice.timelineStart - last.timelineStart + voice.duration
      );
    else speech.push({ timelineStart: voice.timelineStart, duration: voice.duration });
  }
  const music = projectReviewVoiceover(
    [clip],
    state.audioTimeline ?? state.audio.voiceoverSegments,
    'fill'
  ).sort((a, b) => a.timelineStart - b.timelineStart);
  const spans: { start: number; end: number }[] = [];
  let i = 0;
  for (const slice of music) {
    const from = slice.timelineStart,
      to = Math.min(options.resultEnd, from + slice.duration),
      rate = slice.playbackRate ?? 1;
    while (i < speech.length && speech[i]!.timelineStart + speech[i]!.duration <= from) i++;
    for (let j = i; j < speech.length; j++) {
      const voice = speech[j]!;
      if (voice.timelineStart >= to) break;
      const start = Math.max(from, voice.timelineStart),
        end = Math.min(to, voice.timelineStart + voice.duration);
      if (end > start)
        spans.push({
          start: slice.sourceOffset + (start - from) * rate,
          end: slice.sourceOffset + (end - from) * rate,
        });
    }
  }
  const merged: typeof spans = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && span.start - attack <= last.end + release) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  const points: AudioGainPoint[] = [];
  for (const { start, end } of merged) {
    if (start > 0) points.push({ at: Math.max(0, start - attack), gain: 1 });
    points.push({ at: start, gain: underVoice }, { at: end, gain: underVoice });
    if (end < 86400) points.push({ at: Math.min(86400, end + release), gain: 1 });
  }
  if (points.length > MAX_AUDIO_GAIN_POINTS) throw Error('too-many-gain-points');
  return points;
}

/** A linear segment is silent throughout only if both endpoints are zero. */
function audibleVoiceIntervals(
  voice: QuickEditAudioClip
): { timelineStart: number; duration: number }[] {
  if (voice.muted || voice.volume <= 0) return [];
  const { gainPoints: points, sourceOffset, playbackRate = 1, duration, timelineStart } = voice;
  if (!points?.length) return [{ timelineStart, duration }];
  const spans: { timelineStart: number; duration: number }[] = [];
  let start = 0;
  for (let i = firstGainPointAfter(points, sourceOffset); i < points.length; i++) {
    const left = i > 0 ? points[i - 1] : undefined;
    const right = points[i]!;
    const end = Math.min(duration, (right.at - sourceOffset) / playbackRate);
    if (end > start && (left?.gain || right.gain))
      spans.push({ timelineStart: timelineStart + start, duration: end - start });
    if (end >= duration) return spans;
    start = end;
  }
  if (duration > start && points[points.length - 1]?.gain)
    spans.push({ timelineStart: timelineStart + start, duration: duration - start });
  return spans;
}
