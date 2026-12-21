import { expect, it, vi } from 'vitest';
import {
  createReviewRecordedCursorHistoryCache,
  createReviewRecordingRenderSource,
} from './recording-render';
import { createVideoProjectFromRecording } from '../../features/video/project/factories/creation';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/project/action-feedback/validation';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { attachReviewRecordingWindow } from '../../features/video/review/telemetry';
import { normalizeVideoProjectCursorSkin } from '../../features/video/project/cursor';
import type { RecordingTelemetryEntry } from '../../composition/persistence/recordings/contracts';
const source = { width: 160, height: 90, duration: 1000, mimeType: 'video/mp4', size: 100 };
const project = createVideoProjectFromRecording({
  ...source,
  recordingId: 'recording',
  filename: 'source.mp4',
});
const telemetry: RecordingTelemetryEntry = {
  recordingId: 'recording',
  createdAt: 1,
  updatedAt: 1,
  captureMode: null,
  viewport: null,
  cursorTrack: null,
  signals: [],
  actionEvents: [],
};
function setup(previewRetention = false, archive?: RecordingTelemetryEntry['recordingEvents']) {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.clickAnimations = [
    {
      ...REVIEW_CLICK_DEFAULT,
      id: 'click',
      effect: 'ripple',
      before: 0,
      after: 5,
      offset: 2,
      x: 0.5,
      y: 0.5,
    },
  ];
  const reader = {
    read: vi.fn(
      async (_time: number, _range?: { start: number; end: number }, _signal?: AbortSignal) => ({
        project,
        telemetry: attachReviewRecordingWindow(telemetry, {
          markers: [
            {
              ref: { kind: 'action' as const, id: 'click' },
              eventType: 'CLICK',
              start: 500,
              end: 500,
              focusPoint: { x: 0.5, y: 0.5 },
            },
          ],
        }),
      })
    ),
    covers: () => true,
    dispose: vi.fn(),
  };
  const createReader = vi.fn(() => reader);
  const owner = createReviewRecordingRenderSource(
    {
      project,
      source,
      telemetry: { ...telemetry, ...(archive ? { recordingEvents: archive } : {}) },
      advanced,
      previewRetention,
      edits: [
        {
          id: 'speed',
          kind: 'speed',
          start: 0,
          end: 1000,
          requestedStart: 0,
          requestedEnd: 1000,
          rate: 4,
          audio: 'speed',
        },
      ],
    },
    { createReader }
  );
  return { owner, reader };
}
it('reads authored animation reach on the source clock and schedules it on the result clock', async () => {
  const { owner, reader } = setup();
  const result = await owner.read(500, 125, { width: 160, height: 90, frameDuration: 1 / 30 });
  expect(reader.read).toHaveBeenCalledWith(500, { start: 472, end: 528 }, undefined);
  expect(result.clickCues).toHaveLength(1);
  expect(result.clickCues[0]).toMatchObject({ anchor: 127, start: 127, end: 132 });
  expect(project.actionEvents).toEqual([]);
  owner.dispose();
  expect(reader.dispose).toHaveBeenCalledOnce();
});
it('retains two endpoint windows and refuses a read after cancellation', async () => {
  const { owner, reader } = setup();
  for (const time of [100, 500, 100])
    await owner.read(time, time / 4, { width: 160, height: 90, frameDuration: 1 / 30 });
  expect(reader.read).toHaveBeenCalledTimes(2);
  await owner.read(800, 200, { width: 160, height: 90, frameDuration: 1 / 30 });
  await owner.read(100, 25, { width: 160, height: 90, frameDuration: 1 / 30 });
  expect(reader.read).toHaveBeenCalledTimes(4);
  const signal = AbortSignal.abort();
  await expect(
    owner.read(500, 125, { width: 160, height: 90, frameDuration: 1 / 30 }, signal)
  ).rejects.toThrow();
  owner.dispose();
});
const compactArchive: NonNullable<RecordingTelemetryEntry['recordingEvents']> = {
  format: 'recording-events-v1',
  formatVersion: 1,
  algorithm: 'lossless-v1',
  encoding: 'json-utf8-v1',
  eventStreamId: 'a'.repeat(32),
  streamSha256: 'b'.repeat(64),
  finalized: true,
  state: 'incomplete',
  totalBlocks: 4,
  totalBytes: 8000,
  totalRecords: 24,
};
it('retains a compact advisory archive and its derived scene across distant and repeated samples', async () => {
  const { owner, reader } = setup(true, compactArchive);
  const output = { width: 160, height: 90, frameDuration: 1 / 30 };
  const first = await owner.read(100, 25, output);
  const last = await owner.read(500, 125, output);
  const reverse = await owner.read(100, 25, output);
  expect(reader.read).toHaveBeenCalledExactlyOnceWith(100, { start: 0, end: 1000 }, undefined);
  expect(last.effective).toBe(first.effective);
  expect(reverse.clickCues).toBe(first.clickCues);
  owner.dispose();
});
it('uses bounded coverage rather than rereading each position in an oversized advisory archive', async () => {
  const { owner, reader } = setup(true, { ...compactArchive, totalBlocks: 24 });
  const output = { width: 160, height: 90, frameDuration: 1 / 30 };
  const first = await owner.read(100, 25, output);
  const inside = await owner.read(110, 27.5, output);
  expect(inside.effective).toBe(first.effective);
  expect(reader.read).toHaveBeenCalledExactlyOnceWith(100, { start: 16, end: 184 }, undefined);
  await owner.read(500, 125, output);
  expect(reader.read).toHaveBeenLastCalledWith(500, { start: 416, end: 584 }, undefined);
  owner.dispose();
});
it('propagates a source read failure and releases the history owner', async () => {
  const { owner, reader } = setup();
  reader.read.mockRejectedValueOnce(new Error('source-unavailable'));
  await expect(
    owner.read(500, 125, { width: 160, height: 90, frameDuration: 1 / 30 })
  ).rejects.toThrow('source-unavailable');
  owner.dispose();
  expect(reader.dispose).toHaveBeenCalledOnce();
});

it('caches two distant cursor windows, serializes concurrent reads, and disposes cleanly', async () => {
  let active = false;
  const gate = Promise.withResolvers<void>();
  const reader = {
    read: vi.fn(
      async (time: number, _range?: { start: number; end: number }, signal?: AbortSignal) => {
        if (active) throw new Error('Review recording history read is already active.');
        signal?.throwIfAborted();
        active = true;
        try {
          if (time === 1) await gate.promise;
          return {
            project,
            telemetry: {
              ...telemetry,
              cursorTrack: {
                captureMode: 'separate' as const,
                skin: normalizeVideoProjectCursorSkin(undefined),
                samples: [
                  {
                    id: `s-${time}`,
                    time,
                    x: time < 10 ? 0.2 : 0.8,
                    y: 0.5,
                    visible: true,
                    recordingPoint: { x: time < 10 ? 0.2 : 0.8, y: 0.5 },
                    captureSegment: 0,
                  },
                ],
              },
            },
          };
        } finally {
          active = false;
        }
      }
    ),
    covers: () => true,
    dispose: vi.fn(),
  };
  const cache = createReviewRecordedCursorHistoryCache(
    { project, telemetry, sourceDuration: 100 },
    { createReader: () => reader }
  );
  const pendingA = cache.read(1);
  const pendingB = cache.read(40);
  gate.resolve();
  const [a, b] = await Promise.all([pendingA, pendingB]);
  expect(a?.cursorTrack?.samples[0]?.recordingPoint?.x).toBe(0.2);
  expect(b?.cursorTrack?.samples[0]?.recordingPoint?.x).toBe(0.8);
  expect(reader.read).toHaveBeenCalledTimes(2);

  // Subsequent reads inside both cached endpoint windows reuse cached views without re-reading.
  expect((await cache.read(1.4))?.cursorTrack?.samples[0]?.recordingPoint?.x).toBe(0.2);
  expect((await cache.read(40.4))?.cursorTrack?.samples[0]?.recordingPoint?.x).toBe(0.8);
  expect(reader.read).toHaveBeenCalledTimes(2);

  expect(await cache.read(Number.NaN)).toBeNull();
  await expect(cache.read(80, AbortSignal.abort())).rejects.toThrow();
  cache.dispose();
  expect(reader.dispose).toHaveBeenCalledOnce();
  expect(await cache.read(1)).toBeNull();
});

it('filters hidden mouse/keyboard output in recording render while keeping cursor and siblings', async () => {
  const cursorTrack = {
    captureMode: 'separate' as const,
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [
      {
        id: 'cursor-500',
        time: 500,
        x: 0.4,
        y: 0.6,
        visible: true,
        recordingPoint: { x: 0.4, y: 0.6 },
        captureSegment: 0,
      },
    ],
  };
  const runCase = async (
    configure: (advanced: ReturnType<typeof createQuickEditAdvancedState>) => void
  ) => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks = { ...advanced.ui.tracks, actions: true, keyboard: true, mouse: true };
    advanced.clickAnimations = [
      {
        ...REVIEW_CLICK_DEFAULT,
        id: 'click',
        effect: 'ripple',
        before: 0,
        after: 5,
        offset: 2,
        x: 0.5,
        y: 0.5,
      },
    ];
    advanced.keyAnimations = [
      {
        ...REVIEW_KEY_DEFAULT,
        id: 'key',
        enabled: true,
        before: 0,
        after: 4,
        offset: 0,
      },
    ];
    configure(advanced);
    const before = structuredClone(advanced);
    const reader = {
      read: vi.fn(async () => ({
        project,
        telemetry: attachReviewRecordingWindow(
          { ...telemetry, cursorTrack },
          {
            markers: [
              {
                ref: { kind: 'action' as const, id: 'click' },
                eventType: 'CLICK',
                start: 500,
                end: 500,
                focusPoint: { x: 0.5, y: 0.5 },
              },
              {
                ref: { kind: 'action' as const, id: 'key' },
                eventType: 'KEY',
                start: 500,
                end: 500,
                target: 'Cmd+K',
              },
            ],
          }
        ),
      })),
      covers: () => true,
      dispose: vi.fn(),
    };
    const owner = createReviewRecordingRenderSource(
      {
        project,
        source,
        telemetry: { ...telemetry, cursorTrack },
        advanced,
        edits: [
          {
            id: 'speed',
            kind: 'speed',
            start: 0,
            end: 1000,
            requestedStart: 0,
            requestedEnd: 1000,
            rate: 4,
            audio: 'speed',
          },
        ],
      },
      { createReader: () => reader }
    );
    try {
      const result = await owner.read(500, 125, { width: 160, height: 90, frameDuration: 1 / 30 });
      expect(advanced).toEqual(before);
      expect(result.telemetry.cursorTrack?.samples).toHaveLength(1);
      return result;
    } finally {
      owner.dispose();
    }
  };

  const normal = await runCase(() => undefined);
  expect(normal.clickCues).toHaveLength(1);
  expect(normal.clickCues[0]).toMatchObject({ anchor: 127, start: 127, end: 132 });
  expect(normal.keyCues).toHaveLength(1);
  expect(normal.keyCues[0]).toMatchObject({
    label: 'Cmd+K',
    start: 125,
    end: 129,
    settings: expect.objectContaining({ id: 'key' }),
  });

  const mouseHidden = await runCase((advanced) => {
    advanced.ui.outputVisibility = { mouse: false };
  });
  expect(mouseHidden.clickCues).toEqual([]);
  expect(mouseHidden.keyCues).toHaveLength(1);

  const keyboardHidden = await runCase((advanced) => {
    advanced.ui.outputVisibility = { keyboard: false };
  });
  expect(keyboardHidden.keyCues).toEqual([]);
  expect(keyboardHidden.clickCues).toHaveLength(1);

  const legacyActionsDisabled = await runCase((advanced) => {
    advanced.actionsEnabled = false;
  });
  expect(legacyActionsDisabled.clickCues).toEqual([]);
  expect(legacyActionsDisabled.keyCues).toEqual([]);

  const legacyTracksDisabled = await runCase((advanced) => {
    advanced.ui.tracks = { ...advanced.ui.tracks, actions: false };
    delete advanced.ui.tracks.keyboard;
    delete advanced.ui.tracks.mouse;
  });
  expect(legacyTracksDisabled.clickCues).toEqual([]);
  expect(legacyTracksDisabled.keyCues).toEqual([]);
});
