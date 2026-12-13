import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from '../../../../features/video/project/factories/creation';
import { splitProjectClipsAtTimeWithResult } from './split';
import { planRippleTrim, planRollEdit } from './edit-point';

function fixture() {
  const original = createVideoProjectFromRecording({
    recordingId: 'original',
    filename: 'original.webm',
    mimeType: 'video/webm',
    duration: 6,
    width: 640,
    height: 360,
    hasAudio: true,
    size: 100,
  });
  const result = splitProjectClipsAtTimeWithResult(original, original.clips[0]!.id, 3)!;
  const project = result.project;
  const [left, right] = project.clips.filter((clip) => clip.type === 'VIDEO');
  return { project, left: left!, right: right! };
}

it.each([2, 4])(
  'rolls both linked edges to %i without changing the outside source clocks',
  (time) => {
    const { project, left, right } = fixture();
    for (const edge of ['start', 'end'] as const) {
      const plan = planRollEdit(project, edge === 'start' ? right : left, edge, time)!;
      expect(plan.delta).toBe(time - 3);
      for (const clip of plan.next!.clips) {
        expect(clip.startTime).toBe(clip.startTime === 0 ? 0 : time);
        expect(clip.duration).toBe(clip.startTime === 0 ? time : 6 - time);
        expect(clip).toMatchObject({ sourceStart: clip.startTime, sourceDuration: clip.duration });
      }
    }
    expect(left.duration).toBe(3);
    expect(right.startTime).toBe(3);
  }
);

it.each(['start', 'end'] as const)('closes the trimmed %s once on linked tails', (edge) => {
  const { project, left } = fixture();
  const plan = planRippleTrim(project, left, edge, edge === 'start' ? 1 : 2)!;
  expect(plan.delta).toBe(-1);
  expect(plan.next.clips.map((clip) => clip.startTime)).toEqual([0, 2, 0, 2]);
  for (const clip of plan.next.clips.filter((item) => item.startTime === 0)) {
    expect(clip).toMatchObject({ sourceStart: edge === 'start' ? 1 : 0, duration: 2 });
  }
});

it('refuses partial rolls, gaps and changes to locked linked members', () => {
  const { project, left, right } = fixture();
  expect(planRollEdit(project, left, 'end', 0.001)?.next).toBeNull();
  right.startTime += 1;
  expect(planRollEdit(project, left, 'end', 2)).toBeNull();
  right.startTime -= 1;
  right.sourceStart = 0;
  expect(planRollEdit(project, left, 'end', 2)?.next).toBeNull();
  project.tracks[1]!.locked = true;
  expect(planRippleTrim(project, left, 'end', 2)).toBeNull();
  expect(planRollEdit(project, left, 'end', 4)?.next).toBeNull();
});
