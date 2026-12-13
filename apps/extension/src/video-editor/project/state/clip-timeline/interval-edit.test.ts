import { expect, it } from 'vitest';
import {
  createVideoProjectFromRecording,
  createVideoProjectTrack,
} from '../../../../features/video/project/factories/creation';
import { createTextClip } from '../../../../features/video/project/factories/overlay-clip';
import { isHydratableVideoProject } from '../../../../features/video/project/validation/root';
import { VideoTrackKind } from '../../../../features/video/project/types';
import { describeIntervalEdit } from './interval-edit';

function fixture() {
  const project = createVideoProjectFromRecording({
    recordingId: 'original',
    filename: 'original.webm',
    mimeType: 'video/webm',
    duration: 10,
    width: 640,
    height: 360,
    hasAudio: true,
    size: 100,
  });
  const upper = createVideoProjectTrack('Unrelated', -1, VideoTrackKind.PRIMARY);
  project.tracks.push(upper);
  const title = (time: number, duration: number) => ({
    ...createTextClip(project.tracks[0]!.id, project.width, project.height, time),
    duration,
  });
  const unrelated = { ...title(9, 1), trackId: upper.id };
  project.clips.push(unrelated);
  return { project, title, unrelated };
}

it('closes the union of disjoint and overlapping intervals once on linked tracks only', () => {
  const { project, title, unrelated } = fixture();
  const clips = [title(1, 2), title(2, 2), title(6, 1)];
  project.clips.push(...clips);
  const plan = describeIntervalEdit(
    project,
    {
      kind: 'clip-group',
      clipIds: clips.map((clip) => clip.id),
      anchorClipId: clips[0]!.id,
    },
    'ripple',
    0
  )!;
  expect(plan.ranges).toEqual([
    { startTime: 1, endTime: 4 },
    { startTime: 6, endTime: 7 },
  ]);
  const next = plan.prepare()!;
  expect(next.clips.find((clip) => clip.id === unrelated.id)).toEqual(unrelated);
  for (const type of ['VIDEO', 'AUDIO']) {
    expect(next.clips.filter((clip) => clip.type === type)).toMatchObject([
      { startTime: 0, duration: 1, sourceStart: 0 },
      { startTime: 1, duration: 2, sourceStart: 4 },
      { startTime: 3, duration: 3, sourceStart: 7 },
    ]);
  }
  expect(isHydratableVideoProject(next)).toBe(true);
});

it('overwrites only the target interval and preserves the clocks outside the replacement', () => {
  const { project, title } = fixture();
  const moving = title(10, 2);
  project.clips.push(moving);
  project.duration = 12;
  const plan = describeIntervalEdit(project, { kind: 'clip', clipId: moving.id }, 'overwrite', 3)!;
  expect(plan.rows).toHaveLength(2);
  const next = plan.prepare()!;
  expect(next.clips.find((clip) => clip.id === moving.id)?.startTime).toBe(3);
  for (const type of ['VIDEO', 'AUDIO']) {
    expect(next.clips.filter((clip) => clip.type === type)).toMatchObject([
      { startTime: 0, duration: 3, sourceStart: 0 },
      { startTime: 5, duration: 5, sourceStart: 5 },
    ]);
  }
  expect(project.clips).toHaveLength(4);
});

it('rejects a subframe remnant or locked participant without modifying the source', () => {
  const { project, title } = fixture();
  const clip = title(0.01, 2);
  project.clips.push(clip);
  const selection = { kind: 'clip' as const, clipId: clip.id };
  expect(describeIntervalEdit(project, selection, 'ripple', 0)!.prepare()).toBeNull();
  project.tracks[1]!.locked = true;
  expect(describeIntervalEdit(project, selection, 'overwrite', 3)!.prepare()).toBeNull();
  expect(project.clips).toHaveLength(4);
});
