import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { reviewRecordingWindow } from '../../features/video/review/telemetry';
import { createSequenceEvents, sequenceHistory } from './sequence-events';
import { createReviewRecordingHistoryProject } from './recording-review';
import fixture from '../../features/video/project/recording-events/fixtures.json';
import { isRecordingEventsDescriptor } from '../../features/video/project/recording-events/records';

const { read, dispose } = vi.hoisted(() => ({ read: vi.fn(), dispose: vi.fn() }));
vi.mock('./recording-review', async (load) => ({
  ...(await load<typeof import('./recording-review')>()),
  createReviewRecordingHistorySource: () => ({ read, dispose, covers: () => true }),
}));
const signal = new AbortController().signal;
const sequence = sequenceFixture(90);
const a = sequence.sources[0]!;
const material = {
  url: 'blob:source',
  file: new File([], 'source.webm'),
  index: async () => {
    throw new Error('unexpected index read');
  },
};
const telemetry = {
  createdAt: 1,
  updatedAt: 1,
  recordingId: 'A',
  captureMode: null,
  viewport: null,
  signals: [],
  cursorTrack: null,
  actionEvents: [
    {
      id: 'cl',
      kind: 'CLICK' as const,
      time: 7,
      duration: 0.1,
      label: 'click',
      preset: 'NONE' as const,
      point: null,
      data: {},
    },
  ],
};

it('projects only events owned by each occurrence and keeps repeated A separate', async () => {
  let id = 0;
  const allocate = () => String(++id);
  const b = { ...a, id: 'B', duration: 4, mediaId: 'media-B', assetId: 'asset-B' };
  const insert = {
    kind: 'insert',
    source: b,
    time: 6,
    ripple: true,
    trackId: 'screen',
    newTrack: false,
  } as const;
  const first = editSequence(sequence, insert, allocate);
  const later = editSequence(first, { ...insert, source: a, time: 94 }, allocate);
  const media = {
    read: vi.fn(async (id: string) => ({
      ...material,
      source: id === 'A' ? a : b,
      history: async () => ({ telemetry: id === 'A' ? telemetry : null, historyProject: null }),
    })),
  };
  const data = await sequenceHistory({ media, sequence: later }, { start: 0, end: 184 }, signal);
  const markers = reviewRecordingWindow(data)?.markers;
  expect(markers?.map((item) => item.start)).toEqual([11, 101]);
  expect(markers?.[0]?.ref.id).not.toEqual(markers?.[1]?.ref.id);
  expect(markers?.[0]?.sequenceEvent).toMatchObject({
    sourceId: 'A',
    sourceStart: 7,
    ref: { id: 'cl' },
  });
  expect(media.read.mock.calls.map(([id]) => id)).toEqual(['A', 'B']);
  expect(telemetry.actionEvents[0]?.time).toBe(7);
});

it('bounds archive reads and merges duplicate records across archive pages', async () => {
  if (!isRecordingEventsDescriptor(fixture.descriptor)) throw new Error('Invalid archive fixture');
  const archived = {
    ...telemetry,
    recordingId: fixture.recordingId,
    recordingEvents: fixture.descriptor,
  };
  const historyProject = createReviewRecordingHistoryProject(archived, a, 'recording.webm');
  read.mockResolvedValue({ telemetry: archived, project: historyProject });
  const media = {
    read: async () => ({
      ...material,
      source: a,
      history: async () => ({ telemetry: archived, historyProject }),
    }),
  };
  const data = await sequenceHistory({ media, sequence }, { start: 0, end: 90 }, signal);
  expect(read.mock.calls.map(([, window]) => window)).toEqual([
    { start: 0, end: 31 },
    { start: 29, end: 61 },
    { start: 59, end: 90 },
  ]);
  expect(reviewRecordingWindow(data)?.markers).toHaveLength(1);
  expect(dispose).toHaveBeenCalledOnce();
});

it('cannot publish a late archive window after cancellation and retries failed history', async () => {
  const ready = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const history = vi.fn(async () => {
    ready.resolve();
    await gate.promise;
    return { telemetry, historyProject: null };
  });
  const context = { sequence, media: { read: async () => ({ ...material, source: a, history }) } };
  const events = createSequenceEvents();
  const window = { start: 5, end: 8 };
  const controller = new AbortController();
  const stale = events.read(context, 'A', 6, window, true, controller.signal);
  await ready.promise;
  controller.abort();
  gate.resolve();
  await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
  history.mockRejectedValueOnce(new Error('archive-unavailable'));
  await expect(events.read(context, 'A', 6, window, true, signal)).rejects.toThrow(
    'archive-unavailable'
  );
  expect(await events.read(context, 'A', 6, window, true, signal)).toEqual(telemetry);
  events.dispose();
  await expect(events.read(context, 'A', 6, window, true, signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});
