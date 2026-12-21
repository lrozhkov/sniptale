import { isCameraMotionRegion } from './normalization';
import {
  VideoMotionFocusMode,
  type VideoProject,
  type VideoProjectMotionRegion,
  type VideoProjectVideoClip,
} from '../types';

type Timeline = Pick<VideoProject, 'motionRegions' | 'clips'>;
type Region = VideoProjectMotionRegion;
const cache = new WeakMap<Timeline, ReadonlySet<string>>();

/** Suppression is derived from immutable placements. Keep all slices of one copy together. */
export function suppressedMotionCopies(project: Timeline): ReadonlySet<string> {
  const known = cache.get(project);
  if (known) return known;
  const suppressed = new Set<string>();
  const regions = project.motionRegions ?? [];
  const copies = new Map<string, Region[]>();
  const accepted: Region[] = [];
  for (const region of regions) {
    if (region.duration <= 0 || region.sourceBinding?.dormant || !isCameraMotionRegion(region))
      continue;
    if (!region.overlapPolicy) {
      accepted.push(region);
      continue;
    }
    const binding = region.sourceBinding;
    const clip = project.clips.find((item) => item.id === binding?.clipId);
    const group =
      clip?.type === 'VIDEO' && binding?.animationGroupId
        ? JSON.stringify([
            clip.trackId,
            clip.assetId,
            clip.sourceInstanceId ?? clip.id,
            binding.animationGroupId,
          ])
        : region.id;
    const parts = copies.get(group) ?? [];
    parts.push(region);
    copies.set(group, parts);
  }
  if (copies.size) {
    const timeline = { clips: project.clips, motionRegions: accepted };
    for (const parts of copies.values()) {
      const blocked = parts.some((part) =>
        accepted.some((other) => {
          const end = part.startTime + part.duration;
          if (end <= other.startTime && other.incomingConnection) {
            const source = connectionSource(timeline, other);
            if (
              source &&
              end > source.startTime + source.duration &&
              (other.sourceBinding?.coordinateSpace !== 'source-window' ||
                motionWindowConnectionClips(project, source, other)?.some(
                  (clip) => clip.id === part.sourceBinding?.clipId
                ))
            )
              return true;
          }
          if (end <= other.startTime || part.startTime >= other.startTime + other.duration)
            return false;
          return (
            other.sourceBinding?.coordinateSpace !== 'source-window' ||
            part.sourceBinding?.coordinateSpace !== 'source-window' ||
            part.sourceBinding.clipId === other.sourceBinding.clipId
          );
        })
      );
      if (blocked) for (const part of parts) suppressed.add(part.id);
      else accepted.push(...parts);
    }
  }
  cache.set(project, suppressed);
  return suppressed;
}

function visibleTimeline(project: Timeline, destination: Region) {
  if (!isCameraMotionRegion(destination)) return project;
  const suppressed = suppressedMotionCopies(project);
  if (suppressed.has(destination.id)) return null;
  return suppressed.size
    ? {
        clips: project.clips,
        motionRegions: project.motionRegions!.filter((part) => !suppressed.has(part.id)),
      }
    : project;
}

export function resolveMotionConnectionSource(project: Timeline, destination: Region) {
  const active = visibleTimeline(project, destination);
  return active ? connectionSource(active, destination) : null;
}
export function resolveMotionConnectionCandidate(project: Timeline, destination: Region) {
  const active = visibleTimeline(project, destination);
  return active ? candidate(active, destination) : null;
}

/** Resolves a connection against current neighbours, never a second persisted timeline. */
function connectionSource(
  project: Pick<VideoProject, 'motionRegions' | 'clips'>,
  destination: VideoProjectMotionRegion
): VideoProjectMotionRegion | null {
  if (!destination.incomingConnection) return null;
  const previous = candidate(project, destination);
  const authoredSource = project.motionRegions?.find(
    (region) => region.id === destination.incomingConnection?.fromRegionId
  );
  const sourceGroup = authoredSource?.sourceBinding?.animationGroupId;
  const matchesSource =
    previous &&
    (previous.id === destination.incomingConnection.fromRegionId ||
      (sourceGroup && previous.sourceBinding?.animationGroupId === sourceGroup));
  return previous && matchesSource ? previous : null;
}

/** Nearest compatible held state; the UI can offer it before a connection is authored. */
function candidate(
  project: Pick<VideoProject, 'motionRegions' | 'clips'>,
  destination: VideoProjectMotionRegion
): VideoProjectMotionRegion | null {
  if (destination.duration <= 0 || !isConnectableMotionState(destination)) return null;
  let previous: VideoProjectMotionRegion | null = null;
  for (const region of project.motionRegions ?? []) {
    if (
      !hasSameMotionConnectionTarget(project, region, destination) ||
      region.duration <= 0 ||
      region.id === destination.id ||
      region.startTime > destination.startTime
    )
      continue;
    if (!previous || region.startTime > previous.startTime) previous = region;
  }
  return previous &&
    previous.startTime + previous.duration <= destination.startTime &&
    isConnectableMotionState(previous)
    ? previous
    : null;
}

function hasSameMotionConnectionTarget(
  project: Pick<VideoProject, 'clips'>,
  source: VideoProjectMotionRegion,
  destination: VideoProjectMotionRegion
): boolean {
  const spatial = source.effect === '3d' || destination.effect === '3d';
  if (spatial && source.effect !== destination.effect) return false;
  if (source.spotlight && destination.spotlight) {
    return (
      source.spotlightTarget === destination.spotlightTarget &&
      (source.spotlightTarget === 'viewport' ||
        (source.sourceBinding?.coordinateSpace === 'source-window' ||
        destination.sourceBinding?.coordinateSpace === 'source-window'
          ? motionWindowConnectionClips(project, source, destination) !== null
          : source.sourceBinding !== undefined &&
            source.sourceBinding.clipId === destination.sourceBinding?.clipId))
    );
  }
  if (!spatial && (!isCameraMotionRegion(source) || !isCameraMotionRegion(destination)))
    return false;
  const sourceWindow = source.sourceBinding?.coordinateSpace === 'source-window';
  const targetWindow = destination.sourceBinding?.coordinateSpace === 'source-window';
  return sourceWindow || targetWindow
    ? sourceWindow &&
        targetWindow &&
        motionWindowConnectionClips(project, source, destination) !== null
    : true;
}

/** Split authoring parts share only their own compatible incoming and outgoing connections. */
export function resolveMotionConnectionEdges(
  project: Pick<VideoProject, 'clips' | 'motionRegions'>,
  region: VideoProjectMotionRegion
) {
  const group = region.sourceBinding?.animationGroupId;
  const sameKind = (item: VideoProjectMotionRegion) =>
    region.effect === '3d'
      ? item.effect === '3d'
      : region.spotlight
        ? item.spotlight !== undefined && item.spotlightTarget === region.spotlightTarget
        : isCameraMotionRegion(item);
  const parts = group
    ? (project.motionRegions ?? [])
        .filter(sameKind)
        .filter((item) => item.duration > 0 && item.sourceBinding?.animationGroupId === group)
        .toSorted((a, b) => (a.animation?.start ?? 0) - (b.animation?.start ?? 0))
    : [region];
  const first = parts[0] ?? region,
    last = parts.at(-1) ?? region;
  return {
    connectedIn: resolveMotionConnectionSource(project, first) !== null,
    connectedOut: (project.motionRegions ?? [])
      .filter(sameKind)
      .some((item) => resolveMotionConnectionSource(project, item)?.id === last.id),
  };
}

/** Resolve the visible clip without crossing an independent instance, timeline gap, overlap, or layout change. */
export function resolveMotionConnectionVideo(
  project: Pick<VideoProject, 'clips'>,
  source: VideoProjectMotionRegion,
  destination: VideoProjectMotionRegion,
  time: number
): VideoProjectVideoClip | null {
  return (
    motionWindowConnectionClips(project, source, destination)?.find(
      (clip) => time >= clip.startTime && time < clip.startTime + clip.duration
    ) ?? null
  );
}

export function motionWindowConnectionClips(
  project: Pick<VideoProject, 'clips'>,
  source: VideoProjectMotionRegion,
  destination: VideoProjectMotionRegion
): VideoProjectVideoClip[] | null {
  if (
    source.sourceBinding?.coordinateSpace !== 'source-window' ||
    destination.sourceBinding?.coordinateSpace !== 'source-window'
  )
    return null;
  const first = project.clips.find((clip) => clip.id === source.sourceBinding?.clipId);
  const last = project.clips.find((clip) => clip.id === destination.sourceBinding?.clipId);
  if (first?.type !== 'VIDEO' || last?.type !== 'VIDEO') return null;
  if (first.id === last.id) return [first];
  if (
    !first.sourceInstanceId ||
    first.sourceInstanceId !== last.sourceInstanceId ||
    first.trackId !== last.trackId ||
    first.assetId !== last.assetId
  )
    return null;
  const geometry = (clip: VideoProjectVideoClip) =>
    JSON.stringify({
      transform: clip.transform,
      crop: clip.sourceCrop,
      fit: clip.fitMode,
      header: clip.windowHeader,
      corner: clip.windowCornerRadius,
    });
  const expected = geometry(first);
  const chain = project.clips
    .filter(
      (clip): clip is VideoProjectVideoClip =>
        clip.type === 'VIDEO' &&
        clip.duration > 0 &&
        clip.trackId === first.trackId &&
        clip.assetId === first.assetId &&
        clip.sourceInstanceId === first.sourceInstanceId &&
        clip.startTime < last.startTime + last.duration &&
        clip.startTime + clip.duration > first.startTime
    )
    .toSorted((a, b) => a.startTime - b.startTime);
  if (
    chain[0]?.id !== first.id ||
    chain.at(-1)?.id !== last.id ||
    chain.some((clip) => geometry(clip) !== expected)
  )
    return null;
  for (let index = 1; index < chain.length; index++) {
    const previous = chain[index - 1]!,
      current = chain[index]!;
    if (Math.abs(previous.startTime + previous.duration - current.startTime) > 1e-6) return null;
  }
  return chain;
}

function isConnectableMotionState(region: VideoProjectMotionRegion): boolean {
  return (
    region.effect === '3d' ||
    Boolean(region.spotlight) ||
    (isCameraMotionRegion(region) &&
      (region.focusMode === VideoMotionFocusMode.MANUAL ||
        region.focusMode === VideoMotionFocusMode.MANUAL_AREA ||
        region.focusMode === VideoMotionFocusMode.ACTION ||
        (region.focusMode === VideoMotionFocusMode.CURSOR &&
          region.sourceBinding?.coordinateSpace === 'source-window')))
  );
}
