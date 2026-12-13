import { resolveVideoProjectCameraPlacement } from '../project/camera/placement';
import { MAX_CAMERA_PROJECT_PHASE_UNITS } from '../project/camera/transition-phase';
import {
  getOrderedCameraHiddenRanges,
  MAX_CAMERA_HIDDEN_RANGES,
  MAX_RETAINED_CAMERA_HIDDEN_RANGES,
} from '../project/camera/visibility';
import type {
  VideoProject,
  VideoProjectAsset,
  VideoProjectVideoClip,
} from '../project/types/model';
import type { VideoProjectTrack } from '../project/types/layout';
import { isVideoProjectAsset } from '../project/validation/assets';
import { isVideoProjectTrack } from '../project/validation/tracks';
import {
  getProjectedWebcamPhase,
  getProjectedWebcamHoldPositions,
  type QuickEditWebcam,
  type QuickEditWebcamPlacement,
  type QuickEditWebcamPosition,
} from './advanced/webcam';
import { reviewProjectSegmentTiming, type ReviewProjectTimelinePlan } from './project-timeline';
import { usesIndependentReviewCameraTime } from './timeline';
import { projectReviewWebcam } from './timeline-placement';
import type { ReviewTimeSegment } from './time-segment';

/** Admitted camera media and the translated camera track supplied by the workflow. */
export interface ReviewProjectCameraResource {
  reviewAssetId: string;
  asset: VideoProjectAsset;
  track: VideoProjectTrack;
}

/** Ordered result intervals need the neighbours to reproduce a phase paused in a gap. */
function placementIntervals<T extends { start: number; end: number }>(
  intervals: readonly T[],
  clip: { startTime: number; duration: number }
) {
  const end = clip.startTime + clip.duration;
  let low = 0;
  let high = intervals.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (intervals[mid]!.end <= clip.startTime) low = mid + 1;
    else high = mid;
  }
  const from = Math.max(0, low - 1);
  while (low < intervals.length && intervals[low]!.start < end) low++;
  return intervals.slice(from, low + 1);
}

/** Preserve authored main-source settings independently of decoder coverage. */
export function planReviewProjectCamera(args: {
  operationId: string;
  webcam: QuickEditWebcam | undefined;
  resource: ReviewProjectCameraResource | undefined;
  applied: boolean;
  scene: { width: number; height: number };
  timeline: ReviewProjectTimelinePlan;
  segments: readonly ReviewTimeSegment[];
}): {
  assets: VideoProjectAsset[];
  tracks: VideoProjectTrack[];
  clips: VideoProjectVideoClip[];
} | null {
  const { resource } = args;
  const webcam = projectReviewWebcam(args.webcam, args.segments);
  if (!webcam) return resource ? null : { assets: [], tracks: [], clips: [] };
  if (
    !resource ||
    resource.reviewAssetId !== webcam.assetId ||
    !/^project-asset:\S{1,242}$/u.test(resource.reviewAssetId) ||
    !isVideoProjectAsset(resource.asset) ||
    resource.asset.type !== 'VIDEO' ||
    !resource.asset.id ||
    resource.asset.source.kind !== 'project-asset' ||
    resource.asset.source.projectAssetId !==
      resource.reviewAssetId.slice('project-asset:'.length) ||
    !Number.isInteger(resource.asset.metadata.width) ||
    resource.asset.metadata.width <= 0 ||
    !Number.isInteger(resource.asset.metadata.height) ||
    resource.asset.metadata.height <= 0 ||
    resource.asset.metadata.duration === null ||
    resource.asset.metadata.duration <= 0 ||
    !resource.asset.metadata.mimeType.startsWith('video/') ||
    !isVideoProjectTrack(resource.track) ||
    !resource.track.id ||
    resource.track.kind !== 'PRIMARY' ||
    resource.track.role !== 'CAMERA' ||
    resource.track.isRoot ||
    resource.track.locked
  )
    return null;
  const phaseUnits = (positions: readonly QuickEditWebcamPosition[]) =>
    positions.reduce((total, position) => {
      const phase = getProjectedWebcamPhase(position);
      return phase && phase.duration > 0 && position.transition.type !== 'none'
        ? total + 1 + phase.slices.length
        : total;
    }, 0);
  const detached = usesIndependentReviewCameraTime(args.segments);
  const timing = detached
    ? args.segments
        .filter((part) => part.kind !== 'cut')
        .map((part) => ({
          ...reviewProjectSegmentTiming(part, args.timeline.source.duration),
          groupId: null,
        }))
    : args.timeline.videoClips;
  const positionsByClip = timing.map((clip) =>
    clip.playbackWindow?.holdAt === undefined
      ? webcam.positions
      : (getProjectedWebcamHoldPositions(webcam, clip.startTime) ?? webcam.positions)
  );
  const layoutUnits = phaseUnits(webcam.positions);
  const projectedUnits = positionsByClip.reduce(
    (total, positions) =>
      total + (positions === webcam.positions ? layoutUnits : phaseUnits(positions)),
    0
  );
  const hiddenRanges = getOrderedCameraHiddenRanges(webcam.hiddenRanges);
  const hiddenRangeCount = hiddenRanges.length;
  if (hiddenRangeCount > MAX_RETAINED_CAMERA_HIDDEN_RANGES) return null;
  const hiddenUnits =
    hiddenRangeCount > MAX_CAMERA_HIDDEN_RANGES ? hiddenRangeCount * timing.length : 0;
  const local = projectedUnits + hiddenUnits > MAX_CAMERA_PROJECT_PHASE_UNITS;
  if (local && webcam.timeDomain !== 'result') return null;
  const rangesByClip = timing.map((clip) =>
    local && hiddenUnits ? placementIntervals(hiddenRanges, clip) : hiddenRanges
  );
  const slicesFor = (
    slices: NonNullable<ReturnType<typeof getProjectedWebcamPhase>>['slices'],
    index: number
  ) => (local ? placementIntervals(slices, timing[index]!) : slices);
  if (local) {
    let remaining = MAX_CAMERA_PROJECT_PHASE_UNITS;
    for (const [index, positions] of positionsByClip.entries()) {
      const ranges = rangesByClip[index]!;
      if (ranges.length > MAX_CAMERA_HIDDEN_RANGES) remaining -= ranges.length;
      for (const position of positions) {
        const phase = getProjectedWebcamPhase(position);
        if (phase && phase.duration > 0 && position.transition.type !== 'none')
          remaining -= 1 + slicesFor(phase.slices, index).length;
      }
      if (remaining < 0) return null;
    }
  }
  const transform = (placement: QuickEditWebcamPlacement) => ({
    x: placement.x * args.scene.width,
    y: placement.y * args.scene.height,
    width: placement.width * args.scene.width,
    height: placement.height * args.scene.height,
    rotation: 0,
    opacity: 1,
  });
  const pose = (position: QuickEditWebcamPosition) => ({
    transform: transform(position.placement),
    ...(position.screenBehavior ? { cameraScreenBehavior: position.screenBehavior } : {}),
    ...(position.splitFraming
      ? { cameraSplitFraming: structuredClone(position.splitFraming) }
      : {}),
    ...(position.split !== undefined ? { cameraSplit: position.split } : {}),
    fitMode: 'COVER' as const,
    ...(position.crop ? { crop: structuredClone(position.crop) } : {}),
  });
  const cameraPositions = (positions: readonly QuickEditWebcamPosition[], clipIndex: number) =>
    positions.map((position, index) => {
      const phase = getProjectedWebcamPhase(position);
      const predecessor = phase?.previous;
      return {
        ...pose(position),
        id: position.id,
        sourceTime: position.time,
        transition: {
          kind:
            position.transition.type === 'none'
              ? ('instant' as const)
              : position.transition.type === 'ease-in-out'
                ? ('smooth' as const)
                : ('shrink' as const),
          duration: position.transition.duration,
        },
        ...(phase && phase.duration > 0 && position.transition.type !== 'none'
          ? {
              phase: {
                duration: phase.duration,
                slices: slicesFor(phase.slices, clipIndex).map(({ start, end, offset, rate }) => ({
                  start,
                  end,
                  offset,
                  rate,
                })),
                ...(predecessor && predecessor.id !== positions[index - 1]?.id
                  ? { from: pose(predecessor) }
                  : {}),
              },
            }
          : {}),
      };
    });
  const clips = timing.map((primary, index): VideoProjectVideoClip => {
    const groupId = detached ? null : (primary.groupId ?? `${args.operationId}:group:${index}`);
    return {
      id: `${args.operationId}:camera:${index}`,
      type: 'VIDEO',
      name: resource.asset.name,
      trackId: resource.track.id,
      assetId: resource.asset.id,
      sourceInstanceId: `${args.operationId}:camera-source`,
      startTime: primary.startTime,
      duration: primary.duration,
      sourceStart: primary.sourceStart,
      sourceDuration: primary.sourceDuration,
      playbackRate: primary.playbackRate ?? 1,
      ...(primary.playbackWindow
        ? { playbackWindow: structuredClone(primary.playbackWindow) }
        : {}),
      groupId,
      linkMode: detached ? 'DETACHED' : 'LINKED',
      muted: true,
      volume: 1,
      audioGainStart: 1,
      audioGainEnd: 1,
      volumeEnvelopeStart: 1,
      volumeEnvelopeEnd: 1,
      fadeInMs: 0,
      fadeOutMs: 0,
      transitionIn: 'NONE',
      transitionOut: 'NONE',
      fitMode: 'COVER',
      transform: transform(webcam.placement),
      ...(webcam.shadowDirection ? { cameraShadowDirection: { ...webcam.shadowDirection } } : {}),
      ...(webcam.screenBehavior ? { cameraScreenBehavior: webcam.screenBehavior } : {}),
      ...(webcam.splitFraming ? { cameraSplitFraming: structuredClone(webcam.splitFraming) } : {}),
      ...(webcam.split ? { cameraSplit: webcam.split } : {}),
      cameraTiming: {
        offsetSeconds: webcam.offsetSeconds,
        transitions: 'bounded',
        ...(webcam.timeDomain
          ? {
              timeDomain: webcam.timeDomain,
              layoutClock: {
                time: primary.startTime - (primary.playbackWindow?.offset ?? 0),
                sourceTime: primary.sourceStart,
                rate: primary.playbackRate ?? 1,
              },
            }
          : {}),
      },
      cameraAppearance: structuredClone(webcam.appearance),
      cameraMirrored: webcam.mirrored,
      cameraHiddenRanges: structuredClone(rangesByClip[index]!),
      cameraPositions: cameraPositions(positionsByClip[index]!, index),
      ...(webcam.shadow
        ? {
            shadowIntensity: webcam.shadow.intensity,
            shadowColor: webcam.shadow.color,
            shadowMode: 'BACKDROP',
          }
        : {}),
    };
  });
  return {
    assets: [structuredClone(resource.asset)],
    tracks: [{ ...structuredClone(resource.track), visible: args.applied }],
    clips,
  };
}

/** Admit only the unedited recording sidecar that Gallery does not apply itself. */
export function isNeutralReviewSeedCamera(
  seed: VideoProject,
  clip: VideoProjectVideoClip,
  primary: VideoProjectVideoClip
): boolean {
  const asset = seed.assets.find((entry) => entry.id === clip.assetId);
  const main = seed.assets.find((entry) => entry.id === primary.assetId);
  const track = seed.tracks.find((entry) => entry.id === clip.trackId);
  if (
    !asset ||
    asset.recordingPart?.role !== 'camera' ||
    asset.recordingPart.recordingId !== main?.recordingPart?.recordingId ||
    track?.role !== 'CAMERA' ||
    !track.visible ||
    track.locked ||
    track.isRoot
  )
    return false;
  const placement = resolveVideoProjectCameraPlacement({
    placement: 'BOTTOM_RIGHT',
    projectHeight: seed.height,
    projectWidth: seed.width,
    sourceHeight: asset.metadata.height,
    sourceWidth: asset.metadata.width,
  });
  const allowed = new Set([
    'id',
    'trackId',
    'type',
    'name',
    'groupId',
    'linkMode',
    'startTime',
    'duration',
    'muted',
    'volume',
    'audioGainStart',
    'audioGainEnd',
    'volumeEnvelopeStart',
    'volumeEnvelopeEnd',
    'fadeInMs',
    'fadeOutMs',
    'transitionIn',
    'transitionOut',
    'assetId',
    'sourceInstanceId',
    'sourceStart',
    'sourceDuration',
    'playbackRate',
    'fitMode',
    'fitScalePercent',
    'windowCornerRadius',
    'shadowIntensity',
    'shadowColor',
    'shadowMode',
    'transform',
  ]);
  return (
    Object.keys(clip).every((key) => allowed.has(key)) &&
    clip.startTime === 0 &&
    clip.sourceStart === 0 &&
    clip.duration === Math.min(primary.duration, asset.metadata.duration ?? 0) &&
    clip.sourceDuration === clip.duration &&
    (clip.playbackRate ?? 1) === 1 &&
    clip.groupId === primary.groupId &&
    clip.linkMode === (clip.groupId ? 'LINKED' : 'DETACHED') &&
    clip.muted &&
    clip.volume === 1 &&
    clip.audioGainStart === 1 &&
    clip.audioGainEnd === 1 &&
    clip.volumeEnvelopeStart === 1 &&
    clip.volumeEnvelopeEnd === 1 &&
    clip.fadeInMs === 0 &&
    clip.fadeOutMs === 0 &&
    clip.transitionIn === 'NONE' &&
    clip.transitionOut === 'NONE' &&
    clip.fitMode === 'SOURCE_100' &&
    clip.fitScalePercent === 100 &&
    clip.windowCornerRadius === undefined &&
    clip.shadowColor === undefined &&
    clip.shadowIntensity === 0 &&
    clip.shadowMode === 'BACKDROP' &&
    clip.transform.x === placement.x &&
    clip.transform.y === placement.y &&
    clip.transform.width === placement.width &&
    clip.transform.height === placement.height &&
    clip.transform.rotation === 0 &&
    clip.transform.opacity === 1
  );
}
