import { animationRuntimeDuration } from '../../../contracts/effect-runtime/animation';
import type { VideoProject, VideoProjectEffectClip, VideoProjectTrack } from '../project/types';
import type {
  VideoProjectEffectInstance,
  VideoProjectEffectSnapshot,
} from '../project/effect-instance/types';
import type { ReviewAnnotationEffects } from './annotation-effects/types';
import {
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
} from './annotation-effects/validation';
import {
  projectReviewAnnotationEffect,
  resolveReviewAnnotationPhaseTiming,
  type ReviewAnnotationPhaseTiming,
} from './annotation-effects/timing';
import type { ReviewTimeSegment } from './time-segment';

const ANNOTATION_TIMING_EPSILON = 1e-7;

interface PlannedAnnotationPlacement {
  startTime: number;
  hostDuration: number;
  duration: number;
  playbackRate: number;
  sourceStart: number;
  playbackWindow?: NonNullable<VideoProjectEffectClip['playbackWindow']>;
}

/** Matches Gallery intrinsic playback and end-frame hold while keeping Native source ranges valid. */
function planIntrinsicAnnotationPlacement(args: {
  startTime: number;
  hostDuration: number;
  offset: number;
  rate: number;
  documentDuration: number;
}): PlannedAnnotationPlacement {
  const { startTime, hostDuration, rate, documentDuration } = args;
  const offset = Math.max(0, args.offset);
  if (offset >= documentDuration) {
    return {
      startTime,
      hostDuration,
      duration: documentDuration,
      playbackRate: 1,
      sourceStart: 0,
      playbackWindow: {
        offset: documentDuration,
        extent: documentDuration + hostDuration,
        holdAt: documentDuration,
      },
    };
  }
  if (offset + hostDuration * rate > documentDuration + ANNOTATION_TIMING_EPSILON) {
    const playDuration = (documentDuration - offset) / rate;
    return {
      startTime,
      hostDuration,
      duration: playDuration,
      playbackRate: rate,
      sourceStart: offset,
      playbackWindow: {
        offset: 0,
        extent: hostDuration,
        holdAt: playDuration,
      },
    };
  }
  return {
    startTime,
    hostDuration,
    duration: hostDuration,
    playbackRate: rate,
    sourceStart: offset,
  };
}

/** Splits one host slice into contiguous Native placements matching Gallery's piecewise phase clock. */
function planPhaseAnnotationPlacements(args: {
  startTime: number;
  hostDuration: number;
  offset: number;
  rate: number;
  documentDuration: number;
  phaseTiming?: ReviewAnnotationPhaseTiming;
}): PlannedAnnotationPlacement[] {
  const { startTime, hostDuration, rate, documentDuration, phaseTiming } = args;
  const enterRate = phaseTiming?.tempo?.enter ?? 1;
  const holdRate = phaseTiming?.tempo?.hold ?? 1;
  const exitRate = phaseTiming?.tempo?.exit ?? 1;
  if (!phaseTiming || (enterRate === 1 && holdRate === 1 && exitRate === 1))
    return [planIntrinsicAnnotationPlacement(args)];
  const sliceStartElapsed = Math.max(0, args.offset);
  const sliceEndElapsed = sliceStartElapsed + hostDuration * rate;
  const enterSpan = phaseTiming.enterEnd;
  const holdSpan = phaseTiming.exitStart - phaseTiming.enterEnd;
  const exitSpan = documentDuration - phaseTiming.exitStart;
  const enterElapsed = enterSpan / enterRate;
  const holdElapsed = holdSpan / holdRate;
  const exitElapsed = exitSpan / exitRate;
  const totalElapsed = enterElapsed + holdElapsed + exitElapsed;
  const phases = [
    { start: 0, end: enterElapsed, docStart: 0, phaseRate: enterRate },
    {
      start: enterElapsed,
      end: enterElapsed + holdElapsed,
      docStart: phaseTiming.enterEnd,
      phaseRate: holdRate,
    },
    {
      start: enterElapsed + holdElapsed,
      end: totalElapsed,
      docStart: phaseTiming.exitStart,
      phaseRate: exitRate,
    },
  ];
  const placements: PlannedAnnotationPlacement[] = [];
  for (const phase of phases) {
    const segStart = Math.max(sliceStartElapsed, phase.start);
    const segEnd = Math.min(sliceEndElapsed, phase.end);
    if (segEnd - segStart <= ANNOTATION_TIMING_EPSILON) continue;
    const segHostDuration = (segEnd - segStart) / rate;
    const segPlaybackRate = rate * phase.phaseRate;
    const segSourceStart = Math.min(
      documentDuration,
      Math.max(0, phase.docStart + (segStart - phase.start) * phase.phaseRate)
    );
    placements.push({
      startTime: startTime + (segStart - sliceStartElapsed) / rate,
      hostDuration: segHostDuration,
      duration: segHostDuration,
      playbackRate: segPlaybackRate,
      sourceStart: segSourceStart,
    });
  }
  const holdStart = Math.max(sliceStartElapsed, totalElapsed);
  if (sliceEndElapsed - holdStart > ANNOTATION_TIMING_EPSILON) {
    const segHostDuration = (sliceEndElapsed - holdStart) / rate;
    placements.push({
      startTime: startTime + (holdStart - sliceStartElapsed) / rate,
      hostDuration: segHostDuration,
      duration: documentDuration,
      playbackRate: 1,
      sourceStart: 0,
      playbackWindow: {
        offset: documentDuration,
        extent: documentDuration + segHostDuration,
        holdAt: documentDuration,
      },
    });
  }
  return placements;
}

/** Materializes authored annotations as ordinary Native hosts without acquiring resources. */
export function planReviewProjectAnnotations(args: {
  operationId: string;
  annotations: ReviewAnnotationEffects | undefined;
  snapshots: readonly VideoProjectEffectSnapshot[];
  segments: readonly ReviewTimeSegment[];
  source: { width: number; height: number; assetId: string; sourceInstanceId: string };
  scene: { width: number; height: number };
  visible: boolean;
  tracks: VideoProject['tracks'];
}): {
  clips: VideoProjectEffectClip[];
  instances: VideoProjectEffectInstance[];
  snapshots: VideoProjectEffectSnapshot[];
  tracks: VideoProjectTrack[];
} | null {
  const result = {
    clips: [] as VideoProjectEffectClip[],
    instances: [] as VideoProjectEffectInstance[],
    snapshots: [] as VideoProjectEffectSnapshot[],
    tracks: [] as VideoProjectTrack[],
  };
  const annotations = args.annotations;
  if (!annotations) return result;
  const firstOrder = Math.min(0, ...args.tracks.map((track) => track.order)) - 1;
  for (const [index, annotation] of annotations.instances.entries()) {
    const snapshot = args.snapshots.find((entry) => entry.id === annotation.snapshotId);
    const document =
      snapshot && readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256);
    if (
      !snapshot ||
      !document ||
      !reviewAnnotationEffectMatchesDocument(annotation, document, snapshot.sha256)
    )
      return null;
    const projection = projectReviewAnnotationEffect(annotation, args.segments);
    const dormant = projection.slices.length === 0;
    const sourceSegment = args.segments.find(
      (segment) => annotation.start >= segment.sourceStart && annotation.start < segment.sourceEnd
    );
    const defaultStart =
      projection.slices[0]?.start ??
      sourceSegment?.resultStart ??
      args.segments.at(-1)?.resultEnd ??
      0;
    const documentDuration = animationRuntimeDuration(document);
    const phaseTiming = resolveReviewAnnotationPhaseTiming(
      document,
      annotation.phaseTempo,
      snapshot.sha256
    );
    const placements = annotation.visualAnchor
      ? projection.slices.flatMap((slice) =>
          planPhaseAnnotationPlacements({
            startTime: slice.start,
            hostDuration: slice.end - slice.start,
            offset: slice.offset,
            rate: slice.rate ?? 1,
            documentDuration,
            ...(phaseTiming ? { phaseTiming } : {}),
          })
        )
      : planPhaseAnnotationPlacements({
          startTime: defaultStart,
          hostDuration: dormant ? annotation.end - annotation.start : projection.duration,
          offset: 0,
          rate: 1,
          documentDuration,
          ...(phaseTiming ? { phaseTiming } : {}),
        });
    if (!placements.length) continue;
    const plane = annotation.attachment === 'content' ? args.source : args.scene;
    const trackId = `${args.operationId}:annotation:${index}`;
    const name = document.label.en ?? document.id;
    result.tracks.push({
      id: trackId,
      name,
      kind: 'PRIMARY',
      order: firstOrder - index,
      visible: args.visible && annotations.enabled,
      locked: false,
    });
    if (!result.snapshots.some((entry) => entry.id === snapshot.id))
      result.snapshots.push(structuredClone(snapshot));
    for (const [slice, placement] of placements.entries()) {
      const id = `${trackId}:${slice}`;
      const { startTime, duration, playbackRate, sourceStart, hostDuration, playbackWindow } =
        placement;
      result.instances.push({
        id,
        kind: 'standalone',
        target: { kind: 'scene' },
        snapshotId: snapshot.id,
        controls: structuredClone(annotation.controls),
        enabled: annotation.enabled,
        startTime,
        duration,
        playbackRate,
        sourceStart,
        ...(annotation.anchors
          ? {
              sceneAnchors: Object.fromEntries(
                Object.entries(annotation.anchors).map(([key, point]) => [
                  key,
                  { x: point.x * plane.width, y: point.y * plane.height },
                ])
              ),
            }
          : {}),
      });
      result.clips.push({
        id: `${id}:host`,
        effectInstanceId: id,
        trackId,
        name,
        type: 'EFFECT',
        ...(annotation.timeDomain === 'result' || annotation.visualAnchor
          ? {}
          : {
              sourceRange: {
                assetId: args.source.assetId,
                sourceInstanceId: args.source.sourceInstanceId,
                start: annotation.start,
                end: annotation.end,
                ...(dormant ? { dormant: true as const } : {}),
              },
            }),
        attachment:
          annotation.attachment === 'content'
            ? {
                kind: 'source',
                assetId: args.source.assetId,
                sourceInstanceId: args.source.sourceInstanceId,
              }
            : { kind: 'viewport' },
        groupId: null,
        linkMode: 'DETACHED',
        startTime,
        duration: hostDuration,
        ...(playbackWindow ? { playbackWindow } : {}),
        muted: true,
        volume: 1,
        volumeEnvelopeStart: 1,
        volumeEnvelopeEnd: 1,
        fadeInMs: 0,
        fadeOutMs: 0,
        transitionIn: 'NONE',
        transitionOut: 'NONE',
        transform: {
          x: annotation.transform.x * plane.width,
          y: annotation.transform.y * plane.height,
          width: annotation.transform.width * plane.width,
          height: annotation.transform.height * plane.height,
          rotation: (annotation.transform.rotation * 180) / Math.PI,
          opacity: 1,
        },
      });
    }
  }
  return result;
}
