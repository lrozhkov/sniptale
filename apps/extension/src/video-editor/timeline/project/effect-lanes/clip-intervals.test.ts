import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from '../../../../features/video/project/factories/creation';
import { createVideoProjectMotionRegion } from '../../../../features/video/project/motion';
import { bindMotionRegionToClip } from '../../../../features/video/project/motion/source-binding';
import { clipIntervals } from './clip-intervals';
import { buildTimelineTrackLayoutModel } from '../tracks/layout';

it('projects only exposed styles and bound motions through rate, trim and hold clocks', () => {
  const project = createVideoProjectFromRecording({
    recordingId: 'video',
    filename: 'clip.webm',
    width: 320,
    height: 180,
    duration: 12,
    mimeType: 'video/webm',
    size: 10,
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  Object.assign(clip, {
    startTime: 5,
    duration: 3,
    sourceStart: 2,
    sourceDuration: 8,
    playbackRate: 2,
    playbackWindow: { offset: 1, extent: 4 },
  });
  clip.sourceStyles = [
    { id: 'hidden', start: 0, end: 3 },
    { id: 'shown', start: 3, end: 6 },
  ];
  const region = bindMotionRegionToClip(
    { ...createVideoProjectMotionRegion(project, 6), duration: 4 },
    clip
  );
  project.motionRegions = [
    region,
    createVideoProjectMotionRegion(project, 6),
    { ...region, sourceBinding: { ...region.sourceBinding!, dormant: true } },
  ];
  const rows = clipIntervals(project).get(clip.id)!;
  expect(rows).toMatchObject([
    { kind: 'motion', start: 6, end: 8 },
    { id: 'shown', start: 5, end: 6 },
  ]);
  const model = buildTimelineTrackLayoutModel({
    project,
    tracks: project.tracks,
    trackHeightByTrackId: {},
    expandedFx: new Map([[clip.trackId, rows]]),
  });
  expect(model.layoutByTrackId.get(clip.trackId)?.fxRows).toEqual([[region.id], ['shown']]);
  clip.playbackWindow = { offset: 1, holdAt: 0, extent: 4 };
  expect(clipIntervals(project).get(clip.id)?.slice(1)).toMatchObject([
    { id: 'hidden', start: 5, end: 7 },
    { id: 'shown', start: 7, end: 8 },
  ]);
});
