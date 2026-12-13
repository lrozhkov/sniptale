import { it, expect } from 'vitest';
import { createReviewAnnotationTextClip } from '../../review/annotation-effects/text-animation';
import { resolveReviewAnnotationTextTime } from '../../review/annotation-effects/timing';
import { fixture } from '../../review/project-conversion.test-support';
import { planReviewProjectConversion } from '../../review/project-conversion';
import { buildReviewTimeMap } from '../../review/timeline';
import { hydrateVideoProject } from '../hydration';
import { sliceClipPlaybackWindow } from '../timeline/rate';
import { animatedTitleSample, validAnimatedTitleWork } from './animated-title';

function transferred() {
  const input = fixture();
  input.document.edits.push(
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
    {
      id: 'fast',
      kind: 'speed',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    }
  );
  const title = createReviewAnnotationTextClip('t', 'Титр', 0, 9, 0);
  title.transform.rotation = 0.25;
  title.visualAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 0, end: 1, offset: 2, rate: 1, freezeId: 'hold', sourceTime: 2 },
    { start: 2, end: 8, offset: 3, rate: 1 },
  ];
  input.document.advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [title],
  };
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  const clips = project.clips.filter((c) => c.type === 'TEXT');
  return { clips, title, segments: buildReviewTimeMap(8, input.document.edits) };
}
const plane = { width: 640, height: 360 };
it('retains the Gallery clock through a freeze, cut, speed and Native split', () => {
  const { clips, title, segments } = transferred();
  for (const time of [0, 1.9, 2, 2.4, 3.8, 4, 4.3, 4.9, 5, 6.99, 7]) {
    const expected = resolveReviewAnnotationTextTime(title, time, segments);
    const samples = clips.map((c) => animatedTitleSample(c, time, plane)).filter((s) => s !== null);
    expect(samples, time.toString()).toHaveLength(expected ? 1 : 0);
    if (!expected) continue;
    expect(samples[0]!.time).toBeCloseTo(expected.elapsed, 8);
    expect(samples[0]!.document.transform.rotation).toBeCloseTo(0.25, 8);
  }
  expect(clips).toHaveLength(1);
  const fast = clips[0]!;
  const tail = {
    ...fast,
    startTime: fast.startTime + 4.25,
    duration: fast.duration - 4.25,
    playbackWindow: sliceClipPlaybackWindow(fast, 4.25),
  };
  expect(animatedTitleSample(tail, 4.75, plane)?.time).toBeCloseTo(6.5, 8);
  expect(
    animatedTitleSample({ ...tail, title: { ...tail.title!, enabled: false } }, 4.75, plane)
  ).toBeNull();
});
it('limits simultaneous paint work independently of the number of cuts', () => {
  const { clips } = transferred();
  const copies = Array.from({ length: 500 }, () => ({ ...clips[0]!, text: 'x'.repeat(4096) }));
  expect(validAnimatedTitleWork(copies)).toBe(false);
  expect(validAnimatedTitleWork(copies.map((c, i) => ({ ...c, startTime: i * 9 })))).toBe(true);
});
