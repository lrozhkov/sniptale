import { it, expect } from 'vitest';
import { createReviewAnnotationTextClip } from '../../review/annotation-effects/text-animation';
import { resolveReviewAnnotationTextTime } from '../../review/annotation-effects/timing';
import { fixture } from '../../review/project-conversion.test-support';
import { planReviewProjectConversion } from '../../review/project-conversion';
import { buildReviewTimeMap } from '../../review/timeline';
import { hydrateVideoProject } from '../hydration';
import { shapeParent } from '../motion/shape-parent';
import { sliceClipPlaybackWindow } from '../timeline/rate';
import {
  animatedTitleSample,
  attachedTitle,
  reparentTitle,
  validAnimatedTitle,
  validAnimatedTitleWork,
} from './animated-title';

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

it('preserves the visible Gallery title when changing or removing a moving parent', () => {
  const clip = createReviewAnnotationTextClip('label', 'Caption', 0, 3, 0);
  clip.transform = { x: 0.375, y: 0.375, width: 0.25, height: 0.25, rotation: 0 };
  const first = shapeParent('frame', { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: 0 });
  const moved = { x: 0, y: 0, width: 1, height: 1, rotation: 90 };
  const second = shapeParent('card', moved);
  expect(attachedTitle(clip, moved, plane)).toEqual(clip);
  expect(reparentTitle(clip, null)).toEqual(clip);
  const linked = reparentTitle(clip, first)!;
  expect(linked).toEqual({ ...clip, parent: first });
  const visible = {
    ...clip,
    fontSize: clip.fontSize * 2,
    transform: { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: Math.PI / 2 },
  };
  expect(attachedTitle(linked, moved, plane)).toEqual({ ...visible, parent: first });
  expect(reparentTitle(linked, second, moved, plane)).toEqual({ ...visible, parent: second });
  const detached = reparentTitle(linked, null, moved, plane)!;
  expect(detached).toEqual({ ...visible, clipToBox: true });
  expect(reparentTitle(detached, null)).toEqual(detached);
  expect(reparentTitle(detached, second)).toEqual({ ...visible, parent: second });
});

it('refuses unavailable or unsafe parent geometry instead of losing the authored position', () => {
  const clip = createReviewAnnotationTextClip('label', 'Caption', 0, 3, 0);
  const tiny = shapeParent('frame', { x: 0, y: 0, width: 0.1, height: 0.1, rotation: 0 });
  const full = { ...tiny.pose, width: 1, height: 1 };
  expect(reparentTitle({ ...clip, attachment: 'content' }, tiny)).toBeNull();
  const linked = { ...clip, parent: tiny };
  expect(reparentTitle(linked, null)).toBeNull();
  expect(reparentTitle(linked, null, tiny.pose)).toBeNull();
  expect(attachedTitle(linked, full, plane)).toBeNull();
  expect(reparentTitle(linked, null, full, plane)).toBeNull();
  expect(attachedTitle(linked, tiny.pose, plane)).toEqual(linked);
});

it('admits a retained title at the end of its clock and rejects invalid stored settings', () => {
  const clip = transferred().clips[0]!;
  const title = clip.title!;
  expect(
    validAnimatedTitle({ ...title, offset: title.duration, rate: 0, dormant: true }, clip.text)
  ).toBe(true);
  for (const invalid of [
    null,
    { ...title, start: 0 },
    { ...title, duration: 0 },
    { ...title, offset: title.duration + 1 },
    { ...title, rate: -1 },
    { ...title, dormant: false },
    { ...title, color: 'invalid' },
  ])
    expect(validAnimatedTitle(invalid, clip.text)).toBe(false);
  expect(validAnimatedTitle(title, 'x'.repeat(4097))).toBe(false);
});

it('counts only visible title slices, including the frame extended by a hold', () => {
  const clip = transferred().clips[0]!;
  const sliced = {
    ...clip,
    title: { ...clip.title!, duration: 5, offset: 0, rate: 1 },
    startTime: 0,
    duration: 5,
    animationClock: {
      duration: 5,
      slices: [
        { start: 0, end: 1, offset: 0, sourceStart: 0, sourceEnd: 1 },
        { start: 3, end: 5, offset: 3, sourceStart: 3, sourceEnd: 5 },
      ],
    },
    playbackWindow: { offset: 0, extent: 5 },
  };
  const held = { ...sliced, playbackWindow: { ...sliced.playbackWindow, holdAt: 0.5 } };
  const dormant = { ...sliced, title: { ...clip.title!, dormant: true as const } };
  const disabled = { ...held, title: { ...clip.title!, enabled: false } };
  const plain = { ...clip, startTime: 1, duration: 2, text: 'x'.repeat(4096) };
  delete plain.animationClock;
  delete plain.playbackWindow;
  const second = { ...plain, id: 'second' };
  const caption = { ...clip };
  delete caption.title;
  expect(animatedTitleSample(sliced, 2, plane)).toBeNull();
  expect(animatedTitleSample(held, 2, plane)?.time).toBe(0.5);
  expect(animatedTitleSample(dormant, 3, plane)).toBeNull();
  expect(animatedTitleSample(caption, 2, plane)).toBeNull();
  // Two full-length strings consume the entire paint budget in the gap from 1 to 3.
  expect(validAnimatedTitleWork([plain, second, sliced, disabled, dormant, caption])).toBe(true);
  expect(validAnimatedTitleWork([plain, second, held])).toBe(false);
});
