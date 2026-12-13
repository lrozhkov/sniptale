import { createGlTransitionSelection } from '../../../../features/video/project/transition/gl-catalog';
import { expect, it } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectTrack,
} from '../../../../features/video/project/factories/creation';
import { createVideoClipFromAsset } from '../../../../features/video/project/factories/clip';
import { VideoTrackKind, VideoTransitionEasing } from '../../../../features/video/project/types';
import { TRACK_ROW_HEIGHT } from '../interaction-state/helpers';
import {
  buildTimelineTrackLayoutModel,
  resolveTrackIdFromClientY,
  resolveTrackPlacementFromClientY,
} from './layout';
import { createTimelineZoneAsset } from './zones/test-support';

it('gives each occupied lane its own row under the track header', () => {
  const project = createOverlappingTransitionProject();
  const trackId = project.tracks[0]!.id;
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: {},
    tracks: project.tracks,
  });
  const primaryLayout = layoutModel.layoutByTrackId.get(trackId);
  const audioLayout = layoutModel.layoutByTrackId.get(project.tracks[1]!.id);

  expect(primaryLayout?.transitionRowCount).toBe(0);
  expect(primaryLayout?.logicalRows).toBe(3);
  expect(primaryLayout?.logicalLaneMetrics.size).toBe(3);
  expect(primaryLayout?.rowHeight).toBe(3 * TRACK_ROW_HEIGHT);
  expect(primaryLayout?.junctionZones).toEqual([]);
  expect(audioLayout?.rowHeight).toBe(TRACK_ROW_HEIGHT);
});

it('maps vertical clip drag against mixed track centers', () => {
  const project = createOverlappingTransitionProject();
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: { [project.tracks[0]!.id]: 2 },
    tracks: project.tracks,
  });
  const originalLayout = layoutModel.layoutByTrackId.get(project.tracks[0]!.id)!;
  const targetLayout = layoutModel.layoutByTrackId.get(project.tracks[1]!.id)!;

  expect(
    resolveTrackIdFromClientY({
      currentClientY: 20 + targetLayout.center - originalLayout.center,
      layoutModel,
      originalClientY: 20,
      originalTrackId: project.tracks[0]!.id,
    })
  ).toBe(project.tracks[1]!.id);
});

it('uses quarter-step track height multipliers for row geometry', () => {
  const project = createOverlappingTransitionProject();
  const trackId = project.tracks[1]!.id;
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: { [trackId]: 1.25 },
    tracks: project.tracks,
  });

  expect(layoutModel.layoutByTrackId.get(trackId)?.clipRowHeight).toBe(
    Math.round(TRACK_ROW_HEIGHT * 1.25)
  );
});

it('keeps vertical clip drag on the canonical lane of the containing physical track', () => {
  const project = createOverlappingTransitionProject();
  const trackId = project.tracks[0]!.id;
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: {},
    tracks: project.tracks,
  });

  expect(
    resolveTrackPlacementFromClientY({
      currentClientY: 30,
      layoutModel,
      originalClientY: 20,
      originalTrackId: trackId,
    })
  ).toEqual({ timelineLaneId: 'line-1', trackId });
});

it('ignores empty persisted logical lines during vertical placement', () => {
  const project = createOverlappingTransitionProject();
  const trackId = project.tracks[1]!.id;
  project.tracks[1] = {
    ...project.tracks[1]!,
    logicalLanes: [{ id: 'line-1' }, { id: 'line-2' }],
  };
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: {},
    tracks: project.tracks,
  });
  const targetLayout = layoutModel.layoutByTrackId.get(trackId)!;

  expect(
    resolveTrackPlacementFromClientY({
      currentClientY: targetLayout.top + 10,
      layoutModel,
      originalClientY: targetLayout.top + 10,
      originalTrackId: trackId,
    })
  ).toEqual({ timelineLaneId: 'line-1', trackId });
});

it('maps vertical clip drag below a row to the next physical track', () => {
  const project = createEmptyVideoProject('Single track lane drag', 1280, 720);
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const trackId = project.tracks[0]!.id;
  const nextTrackId = project.tracks[1]!.id;
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: {},
    tracks: project.tracks,
  });
  const targetLayout = layoutModel.layoutByTrackId.get(trackId)!;

  expect(
    resolveTrackPlacementFromClientY({
      currentClientY: targetLayout.top + targetLayout.rowHeight + 10,
      layoutModel,
      originalClientY: targetLayout.top + 10,
      originalTrackId: trackId,
    })
  ).toEqual({ timelineLaneId: 'line-1', trackId: nextTrackId });
});

it('does not extend persisted logical lanes during a long vertical drag', () => {
  const project = createEmptyVideoProject('Multi-line placement drag', 1280, 720);
  const trackId = project.tracks[0]!.id;
  project.tracks[0] = {
    ...project.tracks[0]!,
    logicalLanes: [{ id: 'line-1' }, { id: 'line-2' }],
  };
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    trackHeightByTrackId: {},
    tracks: project.tracks,
  });

  expect(
    resolveTrackPlacementFromClientY({
      currentClientY: 180,
      layoutModel,
      originalClientY: 60,
      originalTimelineLaneId: 'line-2',
      originalTrackId: trackId,
    })
  ).toEqual({ timelineLaneId: 'line-1', trackId: project.tracks.at(-1)!.id });
});

function createOverlappingTransitionProject() {
  const project = createEmptyVideoProject('Stacked transitions', 1280, 720);
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const trackId = project.tracks[0]!.id;
  const asset = createTimelineZoneAsset('asset-layout');
  const clips = [
    createClip(trackId, asset, 'clip-a', 0, 5),
    createClip(trackId, asset, 'clip-b', 4, 3),
    createClip(trackId, asset, 'clip-c', 0, 5.5),
    createClip(trackId, asset, 'clip-d', 4.25, 2),
    createClip(trackId, asset, 'clip-e', 4.8, 2),
    createClip(trackId, asset, 'clip-f', 5.5, 2),
  ];

  return {
    ...project,
    assets: [asset],
    clips,
    transitions: [
      createTransition('transition-a', 'clip-a', 'clip-b'),
      createTransition('transition-b', 'clip-c', 'clip-d'),
      createTransition('transition-c', 'clip-e', 'clip-f'),
    ],
  };
}

function createClip(
  trackId: string,
  asset: ReturnType<typeof createTimelineZoneAsset>,
  id: string,
  startTime: number,
  duration: number
) {
  const clip = createVideoClipFromAsset(trackId, asset, 1280, 720, startTime);

  clip.id = id;
  clip.duration = duration;
  clip.timelineLaneId =
    id === 'clip-a' || id === 'clip-b'
      ? 'line-1'
      : id === 'clip-c' || id === 'clip-d'
        ? 'line-2'
        : 'line-3';
  return clip;
}

function createTransition(id: string, leadingClipId: string, trailingClipId: string) {
  return {
    duration: 1,
    easing: VideoTransitionEasing.LINEAR,
    id,
    kind: 'gl' as const,
    selection: createGlTransitionSelection('Fade')!,
    leadingClipId,

    trailingClipId,
  };
}

it('targets only occupied rows with stable IDs when legacy lane numbers skip', () => {
  const project = createOverlappingTransitionProject();
  const trackId = project.tracks[0]!.id;
  project.clips = project.clips.filter((clip) => clip.timelineLaneId !== 'line-2');
  const layoutModel = buildTimelineTrackLayoutModel({
    project,
    tracks: project.tracks,
    trackHeightByTrackId: {},
  });
  const move = (delta: number) =>
    resolveTrackPlacementFromClientY({
      currentClientY: 400 + delta,
      originalClientY: 400,
      originalTrackId: trackId,
      originalTimelineLaneId: 'line-3',
      layoutModel,
    });
  expect(move(0)).toEqual({ trackId, timelineLaneId: 'line-3' });
  expect(move(-TRACK_ROW_HEIGHT)).toEqual({ trackId, timelineLaneId: 'line-1' });
  expect(move(TRACK_ROW_HEIGHT)?.trackId).toBe(project.tracks[1]!.id);
});
