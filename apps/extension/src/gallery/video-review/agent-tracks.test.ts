import { expect, it, vi } from 'vitest';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import fixture from '../../features/video/project/recording-events/fixtures.json';
import { isRecordingEventsDescriptor } from '../../features/video/project/recording-events/records';
import { inspectTracks } from './agent-tracks';

it('reads a stable text address and returns detached values', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const catalog = await inspectTracks(state, {
      type: 'tracks.read',
      catalog: { kind: 'audio-effects' },
    });
    expect(catalog.value).toMatchObject({
      maxEffects: 8,
      effects: expect.arrayContaining([
        expect.objectContaining({
          kind: 'eq',
          parameters: expect.arrayContaining([
            expect.objectContaining({ key: 'gain', min: -24, max: 24 }),
          ]),
        }),
      ]),
    });
    expect(JSON.stringify(catalog.value)).not.toContain('sha256');
    const read = (id: string) =>
      inspectTracks(state, { type: 'tracks.read', catalog: { kind: 'objects', id } });
    const id = 'text/fragments/@text-0';
    const { value } = await read(id);
    expect(value).toMatchObject({ id, value: { text: 'Narration 0' } });
    expect(value).toMatchObject({
      properties: expect.arrayContaining([
        expect.objectContaining({ path: ['text'], animation: 'none' }),
      ]),
    });
    if (
      value &&
      typeof value === 'object' &&
      'value' in value &&
      value.value &&
      typeof value.value === 'object'
    )
      Reflect.set(value.value, 'text', 'changed');
    expect(await read(id)).toMatchObject({ value: { value: { text: 'Narration 0' } } });
    await expect(read('text/fragments/0')).rejects.toThrow('missing-item');
  } finally {
    await session.dispose();
  }
});
it('refuses arbitrary references, outside-trim and unretained audio before decoding beats', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const clip = {
      id: 'song',
      assetId: 'project-asset:music',
      sourceOffset: 3,
      duration: 5,
      timelineStart: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    };
    state.document.advancedContent.audio.music = [clip];
    state.snapshot.workspace.advanced.ui.tracks.music = true;
    const retained = vi.fn(async () => false);
    const read = (id: string, start: number) =>
      inspectTracks(
        state,
        { type: 'tracks.read', catalog: { kind: 'beats', id, start } },
        { signal: new AbortController().signal, retained }
      );
    const id = 'audio/music/@song';
    await expect(read('project-asset:music', 4)).rejects.toThrow('missing-item');
    await expect(read(id, 2)).rejects.toThrow('invalid-range');
    await expect(read(id, 8)).rejects.toThrow('invalid-range');
    expect(retained).not.toHaveBeenCalled();
    await expect(read(id, 3)).rejects.toThrow('missing-item');
    expect(retained).toHaveBeenCalledWith(clip.assetId);
  } finally {
    await session.dispose();
  }
});

it('exposes only captured feedback references in the requested source window', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const request = { type: 'tracks.read', catalog: { kind: 'captured', start: 0 } } as const;
    const signal = new AbortController().signal;
    const telemetry: NonNullable<
      import('../../composition/video-review/use-session').LoadedReview['telemetry']
    > = {
      recordingId: 'r',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      actionEvents: [
        {
          id: 'a',
          kind: 'CLICK',
          time: 1,
          duration: 0.25,
          point: { x: 1, y: 2 },
          recordingPoint: { x: 0.5, y: 0.4 },
          label: 'private',
          preset: 'NONE',
          data: { button: 0 },
        },
        {
          id: 'b',
          kind: 'KEY',
          time: 2,
          duration: 0.25,
          point: null,
          label: 'private',
          preset: 'NONE',
          data: { combo: 'Ctrl+S' },
        },
      ],
      signals: [
        {
          id: 'secret',
          kind: 'typing',
          startTime: 1,
          endTime: 2,
          point: null,
          data: { privacy: 'protected' },
        },
      ],
    };
    const read = (start: number) =>
      inspectTracks(state, { ...request, catalog: { kind: 'captured', start } }, undefined, {
        telemetry,
        signal,
      });
    expect((await read(0)).value).toEqual([
      { ref: { kind: 'action', id: 'a' }, family: 'mouse', start: 1, end: 1.25, visual: true },
      { ref: { kind: 'action', id: 'b' }, family: 'keyboard', start: 2, end: 2.25, visual: true },
    ]);
    expect((await read(2)).value).toHaveLength(1);
    telemetry.actionEvents.push({ ...telemetry.actionEvents[0]!, id: 'boundary', time: 16 });
    expect((await read(0)).value).toHaveLength(2);
    expect((await read(16)).value).toMatchObject([{ ref: { id: 'boundary' } }]);
    await expect(
      inspectTracks(state, request, undefined, { signal: AbortSignal.abort(), telemetry })
    ).rejects.toMatchObject({ name: 'AbortError' });
    if (!isRecordingEventsDescriptor(fixture.descriptor)) throw Error('invalid fixture');
    telemetry.recordingEvents = fixture.descriptor;
    await expect(read(0)).rejects.toThrow('history-unavailable');
    expect(
      (await inspectTracks(state, request, undefined, { signal, telemetry: null })).value
    ).toEqual([]);
  } finally {
    await session.dispose();
  }
});

it('reads fractional stretch speed 12/7 from edits, clips, and object addresses', async () => {
  const { createQuickEditAdvancedState } =
    await import('../../features/video/review/advanced/defaults');
  const { reviewAdvancedContentBaseline } = await import('../../features/video/review/document');
  const { createSequence } = await import('../../features/video/review/montage/clips');
  const { planSequenceEdit } = await import('../../features/video/review/montage/history');
  const { isReviewSpeedRate } = await import('../../features/video/review/speed');
  const { createVideoReviewSession } = await import('../../workflows/video-review/session');

  const rate = 12 / 7;
  expect(isReviewSpeedRate(rate)).toBe(false);

  const source = {
    duration: 12,
    width: 640,
    height: 360,
    size: 12,
    mimeType: 'video/webm',
    mediaId: 'recording:stretch-tracks',
    assetId: 'original-local',
    id: 'A',
    hasAudio: true,
  };
  const sequence = createSequence(source, {
    trackId: 'screen',
    clipId: 'clip-1',
    occurrenceId: 'occ-1',
  });
  const stretch = planSequenceEdit(
    sequence,
    {
      kind: 'speed',
      trackIds: ['screen'],
      range: { start: 0, end: 12 },
      rate,
    },
    () => 'stretch-id'
  )!;
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:stretch-tracks',
      sourceAssetId: source.assetId,
      sourceMediaId: source.mediaId,
      formatVersion: 5,
      source: {
        duration: source.duration,
        width: source.width,
        height: source.height,
        size: source.size,
        mimeType: source.mimeType,
      },
      revision: 1,
      cursor: 1,
      baseline: {
        sequence,
        edits: [],
        annotations: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [{ target: 'sequence', action: 'speed', change: stretch.change, id: 'op-1', at: 2 }],
      advanced,
      createdAt: 1,
      updatedAt: 2,
    },
    draft: null,
  });
  try {
    const state = session.getSnapshot();
    const edits = await inspectTracks(state, { type: 'tracks.read', path: ['edits'] });
    expect(edits.value).toEqual([
      expect.objectContaining({
        id: 'clip-1',
        kind: 'speed',
        start: 0,
        end: 12,
        rate,
        audio: 'speed',
      }),
    ]);
    const editRate = await inspectTracks(state, {
      type: 'tracks.read',
      path: ['edits', 0, 'rate'],
    });
    expect(editRate.value).toBe(rate);
    const clips = await inspectTracks(state, { type: 'tracks.read', path: ['clips'] });
    expect(clips.value).toEqual([
      expect.objectContaining({
        id: 'clip-1',
        rate,
        edits: [expect.objectContaining({ id: 'clip-1', kind: 'speed', rate })],
      }),
    ]);
  } finally {
    await session.dispose();
  }
});
