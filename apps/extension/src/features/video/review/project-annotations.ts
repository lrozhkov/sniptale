import { liveValues } from '../project/motion/live-region';
import { graphicTypes } from '@sniptale/runtime-contracts/video/rectangle';
import { rectangleTransform } from '../project/motion/rectangle';
import type { VideoProjectShapeClip } from '../project/types';
import { localAnimationClock } from '../project/effect-instance/timing';
import { DEFAULT_VIDEO_TEXT_STYLE } from '../project/defaults';
import type { VideoProjectTextClip, VideoProjectDisabledFreeze } from '../project/types';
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
  projectReviewAnnotationTextClip,
  resolveReviewAnnotationPhaseTiming,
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

/** Materializes authored annotations as ordinary Native hosts without acquiring resources. */
export function planReviewProjectAnnotations(args: {
  operationId: string;
  annotations: ReviewAnnotationEffects | undefined;
  shapeNames?: Record<keyof typeof graphicTypes, string> | undefined;
  snapshots: readonly VideoProjectEffectSnapshot[];
  disabledFreezes?: readonly VideoProjectDisabledFreeze[];
  segments: readonly ReviewTimeSegment[];
  source: { width: number; height: number; assetId: string; sourceInstanceId: string };
  scene: { width: number; height: number };
  visible: boolean;
  tracks: VideoProject['tracks'];
}): {
  clips: (VideoProjectEffectClip | VideoProjectTextClip | VideoProjectShapeClip)[];
  instances: VideoProjectEffectInstance[];
  snapshots: VideoProjectEffectSnapshot[];
  tracks: VideoProjectTrack[];
} | null {
  const result = {
    clips: [] as (VideoProjectEffectClip | VideoProjectTextClip | VideoProjectShapeClip)[],
    instances: [] as VideoProjectEffectInstance[],
    snapshots: [] as VideoProjectEffectSnapshot[],
    tracks: [] as VideoProjectTrack[],
  };
  const annotations = args.annotations;
  if (!annotations) return result;
  // Native shape conversion cannot preserve protection ahead of secondary sampling.
  if (annotations.shapeClips?.some((clip) => clip.privacy)) return null;
  const firstOrder = Math.min(0, ...args.tracks.map((track) => track.order)) - 1;
  const ordered = [
    ...annotations.instances,
    ...(annotations.textClips ?? []),
    ...(annotations.shapeClips ?? []),
  ].sort((a, b) => a.order - b.order);
  const shapeIds = new Map<string, string>();
  for (const [index, item] of ordered.entries()) {
    if ('kind' in item) shapeIds.set(item.id, `${args.operationId}:shape:${index}:0`);
  }
  for (const [index, annotation] of ordered.entries()) {
    if ('text' in annotation || 'kind' in annotation) {
      const projection = projectReviewAnnotationTextClip(annotation, args.segments);
      const dormant = !projection.slices.length;
      const start = projection.slices[0]?.start ?? args.segments.at(-1)?.resultEnd ?? 0;
      const duration = dormant ? projection.duration : projection.slices.at(-1)!.end - start;
      const trackId =
        'text' in annotation
          ? `${args.operationId}:title:${index}`
          : `${args.operationId}:shape:${index}`;
      const name =
        'text' in annotation
          ? annotation.text.slice(0, 64) || annotation.id
          : (args.shapeNames?.[annotation.kind] ??
            annotation.kind[0]!.toUpperCase() + annotation.kind.slice(1));
      result.tracks.push({
        id: trackId,
        name,
        kind: 'PRIMARY',
        order: firstOrder - index,
        visible: args.visible && annotations.enabled,
        locked: false,
      });
      const placement = {
        id: `${trackId}:0`,
        trackId,
        name,
        startTime: start,
        ...(annotation.visualAnchor && !dormant
          ? { animationClock: localAnimationClock(projection, start) }
          : {}),
        duration,
        playbackWindow: { offset: 0, extent: duration },
        muted: true,
        groupId: null,
        linkMode: 'DETACHED',
        volume: 1,
        volumeEnvelopeStart: 1,
        volumeEnvelopeEnd: 1,
        fadeInMs: 0,
        fadeOutMs: 0,
        transitionIn: 'NONE',
        transitionOut: 'NONE',
      } as const;
      if ('kind' in annotation) {
        const { id, enabled, fullFrame, keys, fill, radius } = annotation;
        const live = liveValues(annotation);
        result.clips.push({
          ...placement,
          type: 'SHAPE',
          shapeType: graphicTypes[annotation.kind],
          rectangle: {
            ...(live
              ? {
                  live: {
                    ...live,
                    assetId: args.source.assetId,
                    sourceInstanceId: args.source.sourceInstanceId,
                  },
                }
              : {}),
            id,
            enabled,
            fullFrame,
            duration: projection.duration,
            ...(annotation.outer ? { outer: { ...annotation.outer } } : {}),
            ...(annotation.headSize !== undefined ? { headSize: annotation.headSize } : {}),
            ...(keys ? { keys: structuredClone(keys) } : {}),
            ...(dormant ? { dormant: true } : {}),
          },
          style: {
            fillColor: fill,
            borderRadius: radius,
            strokeWidth: annotation.strokeWidth ?? 0,
            strokeColor: annotation.strokeWidth === undefined ? '#00000000' : fill,
          },
          transform: rectangleTransform(annotation, args.scene),
        });
        continue;
      }
      const plane = annotation.attachment === 'content' ? args.source : args.scene;
      const { x, y, width, height, rotation } = annotation.transform;
      const { id, enabled, fontSize, color, appearance, entrance, loop, exit, parent } = annotation;
      const parentId = parent && shapeIds.get(parent.id);
      if (parent && !parentId) throw new Error('missing-shape-parent');
      result.clips.push({
        ...placement,
        type: 'TEXT',
        text: annotation.text,
        style: { ...DEFAULT_VIDEO_TEXT_STYLE },
        title: structuredClone({
          id,
          enabled,
          fontSize,
          ...(parentId && parent
            ? { parent: { ...parent, id: parentId } }
            : annotation.clipToBox
              ? { clipToBox: true as const }
              : {}),
          color,
          ...(appearance ? { appearance } : {}),
          ...(annotation.motionRotation !== undefined
            ? { motionRotation: annotation.motionRotation }
            : {}),
          entrance,
          loop,
          exit,
          duration: projection.duration,
          offset: 0,
          rate: 1,
          ...(dormant ? { dormant: true as const } : {}),
        }),
        attachment:
          annotation.attachment === 'content'
            ? {
                kind: 'source',
                assetId: args.source.assetId,
                sourceInstanceId: args.source.sourceInstanceId,
              }
            : { kind: 'viewport' },
        transform: {
          x: x * plane.width,
          y: y * plane.height,
          width: width * plane.width,
          height: height * plane.height,
          rotation: (rotation * 180) / Math.PI,
          opacity: 1,
        },
      });
      continue;
    }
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
    const hostLength = dormant
      ? annotation.end - annotation.start
      : projection.slices.at(-1)!.end - defaultStart;
    const clock =
      annotation.visualAnchor || phaseTiming
        ? localAnimationClock(
            dormant
              ? {
                  duration: hostLength,
                  slices: [
                    {
                      start: defaultStart,
                      end: defaultStart + hostLength,
                      offset: 0,
                      sourceStart: annotation.start,
                      sourceEnd: annotation.end,
                    },
                  ],
                }
              : projection,
            defaultStart
          )
        : undefined;
    const placement: PlannedAnnotationPlacement = clock
      ? {
          startTime: defaultStart,
          hostDuration: hostLength,
          duration: documentDuration,
          sourceStart: 0,
          playbackRate: 1,
          playbackWindow: { offset: 0, extent: hostLength },
        }
      : planIntrinsicAnnotationPlacement({
          startTime: defaultStart,
          hostDuration: hostLength,
          offset: 0,
          rate: 1,
          documentDuration,
        });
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
    const id = `${trackId}:0`;
    const { startTime, duration, playbackRate, sourceStart, hostDuration, playbackWindow } =
      placement;
    result.instances.push({
      id,
      kind: 'standalone',
      target: { kind: 'scene' },
      snapshotId: snapshot.id,
      controls: structuredClone(annotation.controls),
      ...(annotation.phaseTempo ? { phaseTempo: { ...annotation.phaseTempo } } : {}),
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
    const moving = annotation.visualAnchor?.filter((span) => !span.freezeId);
    const sourceInterval = moving?.length
      ? { start: moving[0]!.start, end: moving.at(-1)!.end }
      : (annotation.timeDomain !== 'result' && !annotation.visualAnchor) || dormant
        ? { start: annotation.start, end: annotation.end }
        : undefined;
    result.clips.push({
      id: `${id}:host`,
      effectInstanceId: id,
      trackId,
      name,
      type: 'EFFECT',
      ...(clock ? { animationClock: clock } : {}),
      ...(!sourceInterval
        ? {}
        : {
            sourceRange: {
              assetId: args.source.assetId,
              sourceInstanceId: args.source.sourceInstanceId,
              ...sourceInterval,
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
  const pending = new Map(args.disabledFreezes?.map((hold) => [hold.id, hold]));
  for (const [index, annotation] of ordered.entries()) {
    // A disabled hold has no result interval. Preserve its slices with the insertion
    // itself so moving the source before restoring it cannot invalidate the clock.
    if (pending.size && annotation.visualAnchor) {
      const byHold = new Map<string, NonNullable<typeof annotation.visualAnchor>>();
      for (const span of annotation.visualAnchor) {
        if (!span.freezeId || !pending.has(span.freezeId)) continue;
        const spans = byHold.get(span.freezeId) ?? [];
        spans.push(span);
        byHold.set(span.freezeId, spans);
      }
      for (const [id, visualAnchor] of byHold) {
        const hold = pending.get(id)!;
        const clock = projectReviewAnnotationEffect({ ...annotation, visualAnchor }, [
          {
            kind: 'freeze',
            freezeId: id,
            sourceStart: hold.sourceTime,
            sourceEnd: hold.sourceTime,
            resultStart: 0,
            resultEnd: hold.duration,
            rate: 0,
          },
        ]);
        if (!clock.slices.length) continue;
        const clipId = result.clips[index]!.id;
        hold.annotations ??= [];
        hold.annotations.push({ clipId, clock });
      }
    }
  }
  return result;
}
