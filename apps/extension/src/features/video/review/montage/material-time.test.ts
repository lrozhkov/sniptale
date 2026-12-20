import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { planReviewCaptions, reviewCaptionsAt } from '../caption-plan';
import { exportReviewSubtitles } from '../subtitle-export';
import { createReviewCaptionSettings, mergeReviewTextFragments } from '../text-document';
import type { ReviewTextFragment } from '../text-types';
import { parseReviewTextDocument } from '../text-validation';
import { buildReviewTimeMap } from '../timeline';
import { sequenceSpeechClocks } from './audio';
import { planSequenceEdit } from './history';
import { originalSpeechRanges, speechPieces, speechRange, speechSampleAt } from './material-time';
import { projectSequenceVisuals } from './materials';
import { sequenceFixture } from './test-support';

function assembly() {
  const sequence = sequenceFixture();
  const source = { ...sequence.sources[0]!, id: 'B', mediaId: 'b', assetId: 'bb', duration: 4 };
  let id = 0;
  return planSequenceEdit(
    sequence,
    { kind: 'insert', time: 6, source, trackId: 'screen', ripple: true, newTrack: false },
    () => 'id-' + ++id
  )!.after;
}
const phrase: ReviewTextFragment = {
  id: 'a',
  text: 'One',
  originalText: 'One',
  start: 5,
  end: 7,
  showInVideo: true,
  alignment: 'manual',
  timeDomain: 'source',
  origin: { kind: 'original', occurrenceId: 'first', start: 5, end: 7 },
  revision: 0,
  timingRevision: 0,
};
const text = { version: 1 as const, fragments: [phrase] };
const content = { ...createQuickEditAdvancedContent(), text };
const segments = buildReviewTimeMap(16, []);

it('projects recognition on both sides of an insertion and keeps the accepted text native', () => {
  const sequence = assembly();
  const fragment = projectSequenceVisuals(sequence, content).text!.fragments[0]!;
  expect(speechRange(fragment)).toEqual({ start: 5, end: 11 });
  expect(speechSampleAt(fragment, 6, 'end')).toBe(6);
  expect(speechSampleAt(fragment, 6)).toBeUndefined();
  expect(speechSampleAt(fragment, 9)).toBeUndefined();
  expect(speechSampleAt(fragment, 10.5)).toBe(6.5);
  expect(originalSpeechRanges(fragment.materialTime!, { start: 5, end: 11 })).toEqual([
    { start: 5, end: 7 },
  ]);
  expect(originalSpeechRanges(fragment.materialTime!, { start: 6, end: 10 })).toEqual([]);
  expect(projectSequenceVisuals(sequence, content, true).text).toBe(text);
  expect(parseReviewTextDocument({ version: 1, fragments: [fragment] })).toEqual(text);
  const fragments = [fragment];
  const settings = { ...createReviewCaptionSettings(), enabled: true };
  const plan = planReviewCaptions({
    document: { version: 1, fragments },
    settings,
    segments,
    output: { width: 640, height: 360 },
    measure: (t) => t.length * 8,
  });
  expect([5.5, 6, 9, 10.5, 11].map((at) => reviewCaptionsAt(plan, at).length)).toEqual([
    1, 0, 0, 1, 0,
  ]);
  for (const format of ['srt', 'vtt'] as const) {
    const output = exportReviewSubtitles({
      fragments,
      ids: ['a'],
      segments,
      format,
      language: null,
      onlyShown: true,
      normalizeOverlaps: false,
      mainOffset: 1,
    });
    expect(output).toMatchObject({ ok: true, count: 2 });
    if (output.ok) {
      expect(output.text).toMatch(/00:00:06[,.]000 --> 00:00:07[,.]000/);
      expect(output.text).toMatch(/00:00:11[,.]000 --> 00:00:12[,.]000/);
    }
  }
});
it('keeps muted samples, skips holds, maps speed and hides removed occurrences without moving them to B', () => {
  const sequence = assembly();
  const first = sequence.tracks[0]!.clips[0]!;
  first.rate = 2;
  first.holds = [
    {
      id: 'hold',
      at: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 1 / 30,
      shiftCamera: false,
      shiftAudio: true,
    },
  ];
  first.audio = { muted: true };
  const parts = sequenceSpeechClocks(sequence).get('first')!.segments;
  expect(speechPieces({ start: 1, end: 3 }, parts).ranges).toEqual([
    { start: 0.5, end: 1 },
    { start: 2, end: 2.5 },
  ]);
  expect(originalSpeechRanges(parts, { start: 1, end: 2 })).toEqual([]);
  first.holds = [{ ...first.holds[0]!, shiftAudio: false }];
  const continuous = sequenceSpeechClocks(sequence).get('first')!.segments;
  expect(speechPieces({ start: 1, end: 3 }, continuous).ranges).toEqual([{ start: 0.5, end: 1.5 }]);
  const onlyB = {
    ...sequence,
    tracks: sequence.tracks.map((track) => ({
      ...track,
      clips: track.clips.filter((item) => item.sourceId !== 'A'),
    })),
  };
  const hidden = projectSequenceVisuals(onlyB, content).text!.fragments[0]!;
  expect(speechRange(hidden)).toBeUndefined();
  expect(hidden.materialTime).toEqual([]);
  expect(projectSequenceVisuals(assembly(), content).text!.fragments[0]?.materialTime).toHaveLength(
    2
  );
});
it('refuses to merge speech across insertions of a shared recording', () => {
  const second = {
    ...phrase,
    id: 'b',
    start: 7,
    end: 9,
    origin: { ...phrase.origin!, occurrenceId: 'second', start: 7, end: 9 },
  };
  expect(mergeReviewTextFragments({ version: 1, fragments: [phrase, second] }, 'a', 'b').ok).toBe(
    false
  );
});
