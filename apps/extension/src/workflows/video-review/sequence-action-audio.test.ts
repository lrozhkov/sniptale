import { expect, it } from 'vitest';
import { iterateReviewActionAudioCues } from '../../features/video/review/action-audio';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceEventId } from '../../features/video/review/montage/events';
import { createSequenceActionAudioSource } from './sequence-action-audio';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const track = initial.tracks[0]!;
const b = { ...source, id: 'B', duration: 4, mediaId: 'media-B', assetId: 'asset-B' };
const click = {
  id: 'cl',
  kind: 'CLICK' as const,
  time: 7,
  duration: 0.1,
  label: 'click',
  preset: 'NONE' as const,
  point: null,
  data: {},
};
const media = {
  read: async (id: string) => ({
    url: 'blob:source',
    file: new File([], 'source.webm'),
    index: async () => {
      throw new Error('unexpected index read');
    },
    source: id === 'A' ? source : b,
    history: async () => ({
      telemetry: {
        createdAt: 1,
        updatedAt: 1,
        recordingId: id,
        captureMode: null,
        viewport: null,
        signals: [],
        cursorTrack: null,
        actionEvents: [id === 'A' ? click : { ...click, time: 0 }],
      },
      historyProject: null,
    }),
  }),
};
const setting = (occurrence: string) => ({
  ref: { kind: 'action' as const, id: sequenceEventId(occurrence, 'cl') },
  enabled: true,
  volume: 0.4,
  presetId: 'mouse-classic-v1' as const,
  offset: 0,
});

it('plays one selected attack per occurrence at a join, leaves B quiet when only A is styled', async () => {
  let id = 0;
  const allocate = () => String(++id);
  const insert = {
    kind: 'insert',
    source: b,
    time: 6,
    ripple: true,
    trackId: 'screen',
    newTrack: false,
  } as const;
  const first = editSequence(initial, insert, allocate);
  const middle = first.tracks[0]!.clips[1]!;
  const joined = editSequence(
    first,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: 'a1',
      rightId: middle.id,
      settings: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
    allocate
  );
  const sequence = editSequence(joined, { ...insert, source, time: 16 }, allocate);
  const repeat = sequence.tracks[0]!.clips.at(-1)!;
  for (const all of [false, true]) {
    const settings = [
      setting('first'),
      setting(repeat.occurrenceId),
      ...(all ? [setting(middle.occurrenceId)] : []),
    ];
    const audio = createSequenceActionAudioSource({
      context: { media, sequence },
      duration: 28,
      settings,
      applied: true,
    })!;
    expect((await audio.admit()).firstCueTime).toBe(all ? 6 : 11);
    const range = { start: 0, end: 28 };
    const cues = [...iterateReviewActionAudioCues(await audio.readWindow(range), range)].flat();
    expect(cues.map((cue) => cue.start)).toEqual(all ? [6, 11, 23] : [11, 23]);
    expect(new Set(cues.map((cue) => cue.id)).size).toBe(cues.length);
    audio.dispose();
    await expect(audio.readWindow(range)).rejects.toMatchObject({ name: 'AbortError' });
  }
});

it('allows live clicks in A across missing B and refuses the same partial archive for output', async () => {
  const sequence = editSequence(
    initial,
    { kind: 'insert', source: b, time: 6, ripple: true, trackId: 'screen', newTrack: false },
    () => crypto.randomUUID()
  );
  const missing = {
    read: async (id: string) => {
      if (id === 'B')
        throw Object.assign(new Error('B'), { name: 'ReviewSequenceMediaUnavailable' });
      return media.read(id);
    },
  };
  const request = {
    context: { sequence, media: missing },
    duration: 16,
    settings: [setting('first')],
    applied: true,
  };
  const active = createSequenceActionAudioSource({ ...request, live: true })!;
  const strict = createSequenceActionAudioSource(request)!;
  try {
    const range = { start: 0, end: 16 };
    const cues = [...iterateReviewActionAudioCues(await active.readWindow(range), range)].flat();
    expect(cues.map((cue) => cue.start)).toEqual([11]);
    await expect(strict.readWindow(range)).rejects.toBeDefined();
  } finally {
    active.dispose();
    strict.dispose();
  }
});

it('projects the original sound once after a hold at the exact click time, including window tails', async () => {
  const hold = {
    id: 'pause',
    at: 7,
    frameTime: 6.99,
    frameDuration: 0.04,
    duration: 1,
    shiftCamera: false,
    shiftAudio: false,
  };
  const clip = { ...track.clips[0]!, rate: 2 as const, holds: [hold] };
  const sequence = { ...initial, tracks: [{ ...track, clips: [clip] }] };
  const audio = createSequenceActionAudioSource({
    context: { media, sequence },
    duration: 7,
    settings: [setting('first')],
    applied: true,
  })!;
  expect((await audio.admit()).firstCueTime).toBe(4.5);
  for (const range of [
    { start: 4, end: 5 },
    { start: 4.51, end: 6 },
  ]) {
    const window = await audio.readWindow(range);
    const cues = [...iterateReviewActionAudioCues(window, range)].flat();
    expect(cues.map((cue) => cue.start)).toEqual([4.5]);
  }
  audio.dispose();
});

it.each([true, false])('plays only the edited manual onset when enabled=%s', async (enabled) => {
  const press = {
    family: 'mouse' as const,
    id: 'manual',
    label: 'Click',
    start: 1,
    end: 1.2,
    timeDomain: 'result' as const,
    x: 0.25,
    y: 0.5,
    button: 0,
  };
  const ref = { kind: 'action' as const, id: press.id };
  const interactionTimeline = {
    presses: [press],
    overrides: [{ ref, start: 2, end: 2.2, enabled, timeDomain: 'result' as const }],
  };
  const audio = createSequenceActionAudioSource({
    context: { sequence: initial, media },
    interactionTimeline,
    duration: 12,
    settings: [{ ...setting('x'), ref }],
    applied: true,
  })!;
  const range = { start: 0, end: 12 };
  const cues = [...iterateReviewActionAudioCues(await audio.readWindow(range), range)].flat();
  expect(cues.map((cue) => cue.start)).toEqual(enabled ? [2] : []);
});
