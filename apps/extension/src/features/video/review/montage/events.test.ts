import { expect, it } from 'vitest';
import { planReviewActionEdits } from '../action-edits';
import type { ReviewTelemetryMarker } from '../telemetry-types';
import { editSequence } from './commands';
import {
  canvasEvents,
  eventInRun,
  eventOnTimeline,
  needsSequenceEventProjection,
  sequenceEventId,
  sequenceEventRuns,
  sourceWindow,
} from './events';
import { sequenceFixture } from './test-support';

const original = sequenceFixture();
const source = original.sources[0]!;
const track = original.tracks[0]!;
const clip = { ...track.clips[0]!, occurrenceId: 'initial-occurrence' };
const sequence = { ...original, tracks: [{ ...track, clips: [clip] }] };
const click = (start: number): ReviewTelemetryMarker => ({
  ref: { kind: 'action', id: 'recorded' },
  eventType: 'CLICK',
  start,
  end: start,
});
const insert = {
  kind: 'insert',
  time: 6,
  newTrack: false,
  trackId: 'screen',
  ripple: true,
  source: { ...source, id: 'B', assetId: 'asset-B', mediaId: 'media-B', duration: 4 },
} as const;

it('keeps identity through a neutral split and reuses the physical key after A → B → A', () => {
  let id = 0;
  const allocate = () => String(++id);
  const neutral = editSequence(
    sequence,
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 6 },
    allocate
  );
  expect(needsSequenceEventProjection(neutral)).toBe(false);
  expect(sequenceEventRuns(neutral).runs).toHaveLength(1);
  const montage = editSequence(sequence, insert, allocate);
  expect(needsSequenceEventProjection(montage)).toBe(true);
  const { runs } = sequenceEventRuns(montage);
  expect(runs.map((run) => [run.sourceId, run.start, run.end])).toEqual([
    ['A', 0, 6],
    ['B', 6, 10],
    ['A', 10, 16],
  ]);
  expect(eventInRun(runs[0]!, click(6))).toBeUndefined();
  expect(eventInRun(runs[2]!, click(5.99))).toBeUndefined();
  const marker = eventOnTimeline(runs[2]!, click(6))!;
  expect(marker).toMatchObject({
    start: 10,
    end: 10,
    ref: click(6).ref,
    timeDomain: 'result',
    sequenceEvent: {
      sourceStart: 6,
      sourceEnd: 6,
      sourceId: 'A',
      trackId: 'screen',
      clipId: montage.tracks[0]!.clips[2]!.id,
    },
  });
  const action = planReviewActionEdits({
    marker,
    duration: 16,
    edits: [],
    regions: [],
    boundaries: [],
    snapToKeyframes: false,
  });
  expect(action.range).toMatchObject({ start: 10, end: 12 });
  expect(action.focus).toMatchObject({ start: 10, end: 12 });
  expect(eventOnTimeline(runs[2]!, click(7))?.start).toBe(11);
  const manual = click(7);
  expect(canvasEvents(montage, [marker, manual])).toEqual([manual]);
  expect(canvasEvents(undefined, [marker, manual])).toEqual([marker, manual]);
});

it('preserves independent occurrence identities and bounded override keys on repeat', () => {
  const next = sequenceEventId('next', 'recorded');
  expect(next).not.toBe('recorded');
  expect(sequenceEventId('next', 'recorded')).toBe(next);
  expect(sequenceEventId('other', 'recorded')).not.toBe(next);
  expect(sequenceEventId('n'.repeat(250), 'recorded').length).toBeLessThanOrEqual(256);
});

it('maps speed, holds and physical correction in both directions without phantom freeze events', () => {
  const hold = {
    id: 'pause',
    at: 3,
    frameTime: 2.99,
    frameDuration: 0.04,
    duration: 1,
    shiftCamera: false,
    shiftAudio: false,
  };
  const { runs } = sequenceEventRuns({
    ...sequence,
    tracks: [{ ...track, clips: [{ ...clip, rate: 2, syncOffset: 1, holds: [hold] }] }],
  });
  expect(runs).toHaveLength(1);
  const run = runs[0]!;
  expect(run.start).toBe(0.5);
  expect(eventOnTimeline(run, click(1))?.start).toBe(1);
  expect(eventOnTimeline(run, click(2))?.start).toBe(2.5);
  expect(sourceWindow(run, { start: 1.75, end: 2.4 })).toEqual({ start: 2, end: 2 });
  expect(sourceWindow(run, { start: 3, end: 4 })).toEqual({ start: 3, end: 5 });
  expect(sourceWindow(run, { start: 0, end: 0.5 })).toBeUndefined();
  expect(eventOnTimeline(run, click(11))).toBeUndefined();
});
