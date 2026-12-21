// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { reviewRecordingWindow } from '../../features/video/review/telemetry';
import type { SequenceEventContext } from '../../workflows/video-review/sequence-events';
import { useSequenceEvents } from './use-sequence-events';

it('keeps stale A out of B and permits a retry after the current archive fails', async () => {
  const sequence = sequenceFixture();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const context = (key: string): SequenceEventContext => ({
    sequence,
    media: {
      read: async () => {
        if (key === 'A') {
          started.resolve();
          await gate.promise;
        }
        if (key === 'B' && !available) throw new Error('archive-unavailable');
        return {
          source: sequence.sources[0]!,
          file: new File([], key),
          url: key,
          index: async () => {
            throw new Error('unexpected index read');
          },
          history: async () => ({
            historyProject: null,
            telemetry: {
              recordingId: key,
              createdAt: 1,
              updatedAt: 1,
              captureMode: null,
              viewport: null,
              signals: [],
              cursorTrack: null,
              actionEvents: [
                {
                  id: key,
                  kind: 'CLICK',
                  time: 4,
                  duration: 0.1,
                  label: key,
                  preset: 'NONE',
                  point: null,
                  data: {},
                },
              ],
            },
          }),
        };
      },
    },
  });
  let available = false;
  const a = context('A'),
    b = context('B');
  const root = createRoot(document.createElement('div'));
  let current: ReturnType<typeof useSequenceEvents>;
  function Probe({ value }: { value: SequenceEventContext }) {
    current = useSequenceEvents(value, { start: 0, end: 12 }, 12, 5, false);
    return null;
  }
  try {
    await act(async () => root.render(<Probe value={a} />));
    await started.promise;
    expect(current?.pending).toBe(true);
    await act(async () => root.render(<Probe value={b} />));
    expect(current?.failed).toBe(true);
    expect(current?.telemetry).toBeNull();
    available = true;
    await act(async () => current?.retry());
    expect(current?.telemetry?.recordingId).toBe('B');
    await act(async () => gate.resolve());
    expect(current?.telemetry?.recordingId).toBe('B');
    expect(reviewRecordingWindow(current?.telemetry ?? null)?.markers).toMatchObject([
      { sequenceEvent: { ref: { kind: 'action', id: 'B' } } },
    ]);
  } finally {
    gate.resolve();
    await act(async () => root.unmount());
  }
});

it('keeps the available actions if a material disappears and restores the missing actions on retry', async () => {
  const first = sequenceFixture(12);
  const source = {
    ...first.sources[0]!,
    id: 'B',
    duration: 4,
    mediaId: 'media-B',
    assetId: 'asset-B',
  };
  const sequence = editSequence(
    first,
    { kind: 'insert', trackId: 'screen', source, time: 6, ripple: true, newTrack: false },
    () => crypto.randomUUID()
  );
  let missing = true;
  const context: SequenceEventContext = {
    sequence,
    media: {
      read: async (id) => {
        if (missing && id === 'B')
          throw Object.assign(new Error('B'), { name: 'ReviewSequenceMediaUnavailable' });
        return {
          source: id === 'A' ? first.sources[0]! : source,
          file: new File([], id),
          url: id,
          index: async () => {
            throw new Error('unexpected index read');
          },
          history: async () => ({
            historyProject: null,
            telemetry: {
              recordingId: id,
              createdAt: 1,
              updatedAt: 1,
              captureMode: null,
              viewport: null,
              signals: [],
              cursorTrack: null,
              actionEvents: [
                {
                  id,
                  kind: 'CLICK',
                  time: id === 'A' ? 7 : 1,
                  duration: 0.1,
                  label: id,
                  preset: 'NONE',
                  point: null,
                  data: {},
                },
              ],
            },
          }),
        };
      },
    },
  };
  const root = createRoot(document.createElement('div'));
  let current: ReturnType<typeof useSequenceEvents>;
  function Probe() {
    current = useSequenceEvents(context, { start: 0, end: 16 }, 16, 5, false);
    return null;
  }
  const markers = () =>
    reviewRecordingWindow(current?.telemetry ?? null)?.markers.map((marker) => marker.start);
  try {
    await act(async () => root.render(<Probe />));
    expect(markers()).toEqual([11]);
    expect(current?.incomplete).toBe(true);
    expect(current?.failed).toBe(false);
    missing = false;
    await act(async () => current?.retry());
    expect(markers()).toEqual([7, 11]);
    expect(current?.incomplete).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([false, true])(
  'retains the timeline across pages with separate cursor %s',
  async (cursor) => {
    const sequence = sequenceFixture(90);
    let reads = 0;
    const context: SequenceEventContext = {
      sequence,
      media: {
        read: async () => {
          reads++;
          return {
            source: sequence.sources[0]!,
            file: new File([], 'A'),
            url: 'A',
            index: async () => {
              throw new Error('unexpected index read');
            },
            history: async () => ({
              historyProject: null,
              telemetry: {
                recordingId: 'A',
                createdAt: 1,
                updatedAt: 1,
                captureMode: null,
                viewport: null,
                signals: [],
                cursorTrack: cursor
                  ? {
                      captureMode: 'separate',
                      skin: {
                        animationPreset: 'NONE',
                        color: '#fff',
                        hidden: false,
                        preset: 'ARROW',
                        scale: 1,
                        shadow: false,
                      },
                      samples: [],
                    }
                  : null,
                actionEvents: [
                  {
                    id: 'cl',
                    kind: 'CLICK',
                    time: 4,
                    duration: 0.1,
                    label: 'A',
                    preset: 'NONE',
                    point: null,
                    data: {},
                  },
                ],
              },
            }),
          };
        },
      },
    };
    const root = createRoot(document.createElement('div'));
    let current: ReturnType<typeof useSequenceEvents>;
    function Probe({ time }: { time: number }) {
      current = useSequenceEvents(context, { start: 0, end: 90 }, 90, time, false);
      return null;
    }
    try {
      await act(async () => root.render(<Probe time={5} />));
      expect(reviewRecordingWindow(current?.telemetry ?? null)?.markers).toHaveLength(1);
      await act(async () => root.render(<Probe time={15} />));
      expect(reviewRecordingWindow(current?.telemetry ?? null)?.markers).toHaveLength(1);
      // One stable actions request plus one cursor request per visible page, if recorded.
      expect(reads).toBe(cursor ? 3 : 1);
    } finally {
      await act(async () => root.unmount());
    }
  }
);
