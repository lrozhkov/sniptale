import type { VideoPreviewRenderer } from '../../../features/video/preview/preferences';
import { resolveVideoProjectActionOccurrences } from '../../../features/video/project/action-occurrences';
import { createSha256Digest } from '@sniptale/platform/security/digest';

import { resolveVideoProjectActionPresentations } from '../../../features/video/project/action-presentation';
import type { VideoProject } from '../../../features/video/project/types';
import { isTextSourceClip } from '../../../features/video/project/text/projection';

interface VideoPreviewSegmentRange {
  endFrame: number;
  startFrame: number;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Blob) return { byteLength: value.size, mimeType: value.type };
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) result[key] = canonicalize(entry);
  }
  return result;
}

function projectVideoPreviewRenderState(project: VideoProject): unknown {
  const { createdAt: _createdAt, name: _name, updatedAt: _updatedAt, ...renderState } = project;
  return {
    ...renderState,
    // Older derived frames can include the excluded picture at a retained source boundary.
    sourceSamplingVersion: 2,
    assets: project.assets.map(({ createdAt, metadata, name: _assetName, ...asset }) => ({
      ...asset,
      createdAt,
      metadata: {
        duration: metadata.duration,
        hasAudio: metadata.hasAudio,
        height: metadata.height,
        mimeType: metadata.mimeType,
        size: metadata.size,
        width: metadata.width,
      },
    })),
    clips: project.clips.map(({ name: _clipName, ...clip }) => clip),
    effectSnapshots: project.effectSnapshots?.map((snapshot) => ({
      assets: snapshot.assets.map(({ id, kind, mimeType, sha256 }) => ({
        id,
        kind,
        mimeType,
        sha256,
      })),
      documentId: snapshot.documentId,
      id: snapshot.id,
      kind: snapshot.kind,
      schemaVersion: snapshot.schemaVersion,
      sha256: snapshot.sha256,
    })),
    tracks: project.tracks.map(({ name: _trackName, ...track }) => track),
  };
}

function overlapsRange(
  startTime: number,
  duration: number,
  rangeStart: number,
  rangeEnd: number
): boolean {
  return startTime < rangeEnd && startTime + Math.max(0, duration) > rangeStart;
}

function selectTemporalSamples<const Sample extends { time: number }>(
  samples: readonly Sample[],
  rangeStart: number,
  rangeEnd: number
): Sample[] {
  if (samples.length === 0) return [];
  const sorted = [...samples].sort((left, right) => left.time - right.time);
  let predecessor: Sample | null = null;
  let successor: Sample | null = null;
  const selected: Sample[] = [];
  for (const sample of sorted) {
    if (sample.time < rangeStart) predecessor = sample;
    else if (sample.time <= rangeEnd) selected.push(sample);
    else if (!successor) successor = sample;
  }
  return [...(predecessor ? [predecessor] : []), ...selected, ...(successor ? [successor] : [])];
}

function selectSegmentDependencies(
  project: VideoProject,
  rangeStart: number,
  rangeEnd: number,
  motionRegions: NonNullable<VideoProject['motionRegions']>
) {
  const occurrences = resolveVideoProjectActionOccurrences(project);
  const targetClipIds = new Set(
    motionRegions.flatMap((region) => {
      const target = region.targetAction;
      return target?.clipId &&
        occurrences.some((item) => item.eventId === target.eventId && item.clipId === target.clipId)
        ? [target.clipId]
        : [];
    })
  );
  const clips = project.clips.filter(
    (clip) =>
      overlapsRange(clip.startTime, clip.duration, rangeStart, rangeEnd) ||
      targetClipIds.has(clip.id)
  );
  const clipIds = new Set(clips.map((clip) => clip.id));
  const transitions = (project.transitions ?? []).filter(
    (transition) => clipIds.has(transition.leadingClipId) || clipIds.has(transition.trailingClipId)
  );
  const transitionIds = new Set(transitions.map((transition) => transition.id));
  const effectInstances = (project.effectInstances ?? []).filter((instance) => {
    if (!overlapsRange(instance.startTime, instance.duration, rangeStart, rangeEnd)) return false;
    if (instance.target.kind === 'clip') return clipIds.has(instance.target.clipId);
    if (instance.target.kind === 'transition') {
      return transitionIds.has(instance.target.transitionId);
    }
    return true;
  });
  const assetIds = new Set<string>();
  for (const clip of clips) {
    if ('assetId' in clip) assetIds.add(clip.assetId);
    if (clip.type === 'SHAPE' && clip.embeddedAsset) assetIds.add(clip.embeddedAsset.assetId);
  }
  if (project.sceneBackground?.kind === 'image') assetIds.add(project.sceneBackground.assetId);
  return {
    assetIds,
    clipIds,
    effectInstances,
    snapshotIds: new Set(effectInstances.map((instance) => instance.snapshotId)),
    transitions,
  };
}

function selectSegmentActionEvents(
  project: VideoProject,
  motionRegions: NonNullable<VideoProject['motionRegions']>,
  rangeStart: number,
  rangeEnd: number
) {
  const targetedActionIds = new Set(
    motionRegions
      .map(({ targetAction }) => targetAction?.eventId)
      .filter((id): id is string => typeof id === 'string')
  );
  const presentations = resolveVideoProjectActionPresentations(project).filter((item) =>
    item.renderIntervals.some((interval) =>
      overlapsRange(interval.start, interval.end - interval.start, rangeStart, rangeEnd)
    )
  );
  const visibleIds = new Set(presentations.map((item) => item.event.id));
  return {
    events: project.actionEvents.filter(
      (event) => targetedActionIds.has(event.id) || visibleIds.has(event.id)
    ),
    // Resolved admission and timing depend on run neighbours and suppression leaders
    // that may be outside this segment; their unrelated visual fields do not.
    renderStates: presentations.map((item) => ({
      eventId: item.event.id,
      enabled: item.enabled,
      preset: item.preset,
      point: item.point,
      duration: item.duration,
      animationStart: item.animationStart,
      renderKind: item.renderKind,
      intervals: item.renderIntervals
        .filter((interval) =>
          overlapsRange(interval.start, interval.end - interval.start, rangeStart, rangeEnd)
        )
        .map((interval) => ({
          clipId: interval.clipId,
          start: Math.max(rangeStart, interval.start),
          end: Math.min(rangeEnd, interval.end),
        })),
    })),
  };
}

function projectVideoPreviewSegmentRenderState(
  project: VideoProject,
  range: VideoPreviewSegmentRange
): unknown {
  const rangeStart = range.startFrame / Math.max(1, project.fps);
  const rangeEnd = range.endFrame / Math.max(1, project.fps);
  const fullState = projectVideoPreviewRenderState(project) as Record<string, unknown>;
  if (project.compositionJoins?.some(({ transition }) => transition)) return fullState;
  const motionRegions = (project.motionRegions ?? []).filter((region) =>
    overlapsRange(region.startTime, region.duration, rangeStart, rangeEnd)
  );
  const selected = selectSegmentDependencies(project, rangeStart, rangeEnd, motionRegions);
  const actions = selectSegmentActionEvents(project, motionRegions, rangeStart, rangeEnd);

  return {
    ...fullState,
    // Whole-phrase ranges can stay fixed while source slips change projected word blocks and slots.
    captionSourcePlacements: project.clips.flatMap((clip) => {
      if (
        (clip.type !== 'VIDEO' && clip.type !== 'AUDIO') ||
        !project.textDocuments?.some(
          (entry) => entry.captions?.enabled && isTextSourceClip(clip, entry.binding)
        )
      )
        return [];
      return [
        {
          assetId: clip.assetId,
          sourceInstanceId: clip.sourceInstanceId ?? clip.id,
          startTime: clip.startTime,
          duration: clip.duration,
          sourceStart: clip.sourceStart,
          sourceDuration: clip.sourceDuration,
          playbackRate: clip.playbackRate ?? 1,
        },
      ];
    }),
    actionEvents: actions.events,
    actionRenderStates: actions.renderStates,
    assets: (fullState['assets'] as Array<{ id: string }>).filter((asset) =>
      selected.assetIds.has(asset.id)
    ),
    clips: (fullState['clips'] as Array<{ id: string }>).filter((clip) =>
      selected.clipIds.has(clip.id)
    ),
    cursorTrack: project.cursorTrack
      ? {
          ...project.cursorTrack,
          samples: selectTemporalSamples(project.cursorTrack.samples, rangeStart, rangeEnd),
        }
      : null,
    effectInstances: selected.effectInstances,
    effectSnapshots: (fullState['effectSnapshots'] as Array<{ id: string }> | undefined)?.filter(
      (snapshot) => selected.snapshotIds.has(snapshot.id)
    ),
    motionRegions,
    objectTracks: (project.objectTracks ?? []).map((track) => ({
      ...track,
      correctionAnchors: track.correctionAnchors
        ? selectTemporalSamples(track.correctionAnchors, rangeStart, rangeEnd)
        : undefined,
      samples: selectTemporalSamples(track.samples, rangeStart, rangeEnd),
    })),
    transitions: selected.transitions,
  };
}

export function createVideoPreviewRenderIdentity(
  project: VideoProject,
  renderer: VideoPreviewRenderer = 'gpu',
  sourceTimelineFps = project.fps
): string {
  return JSON.stringify(
    canonicalize({
      renderer,
      project: projectVideoPreviewRenderState(project),
      sourceTimelineFps: sourceTimelineFps === project.fps ? undefined : sourceTimelineFps,
    })
  );
}

export async function createVideoPreviewRenderRevision(
  project: VideoProject,
  renderer: VideoPreviewRenderer = 'gpu',
  sourceTimelineFps = project.fps
): Promise<string> {
  return createSha256Digest(createVideoPreviewRenderIdentity(project, renderer, sourceTimelineFps));
}

export async function createVideoPreviewSegmentRevision(
  project: VideoProject,
  range: VideoPreviewSegmentRange,
  renderer: VideoPreviewRenderer = 'gpu'
): Promise<string> {
  return createSha256Digest(
    JSON.stringify(
      canonicalize({ renderer, project: projectVideoPreviewSegmentRenderState(project, range) })
    )
  );
}
