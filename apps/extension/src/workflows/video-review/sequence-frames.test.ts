import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { captureTrackRange } from '../../features/video/review/montage/composition-media';
import { spatialFocus, createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { trimClip, rollTrim } from '../../features/video/review/montage/clips';
import {
  acquireSequenceFrame,
  planSequenceFrame,
  prepareSequenceExecution,
  previewClipResize,
} from './sequence-frames';
import type { ReviewSequenceMaterial } from './sequence-media';
import { resolvePreviewSourceRequest, type PreviewSourceLease } from '../video/preview-source';

const initial = sequenceFixture();
const a = initial.sources[0]!;
const b = { ...a, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
let serial = 0;
const id = () => String(++serial);
const signal = new AbortController().signal;
const sequence = editSequence(
  initial,
  { kind: 'insert', trackId: 'screen', source: b, time: 6, ripple: true, newTrack: false },
  id
);
const media = {
  read: async (sourceId: string) => ({ url: 'blob:' + sourceId }) as ReviewSequenceMaterial,
};

it('previews the outgoing clip at a stretched seam without changing the saved frame', async () => {
  const execution = prepareSequenceExecution(sequence, a, media);
  const track = sequence.tracks[0]!;
  const original = track.clips[0]!;
  const clip = { ...original, rate: 2 };
  const draft = previewClipResize(execution, { trackId: track.id, clip, edge: 'end' });
  const { frame } = await planSequenceFrame(draft.execution, draft.time, signal);
  expect(frame.layers[0]?.address.sourceTime).toBeCloseTo(6, 4);
  expect(execution.projection.frameAt(3).layers[0]?.address.sourceTime).toBeCloseTo(3);
  const seam = previewClipResize(execution, { trackId: track.id, clip: original, edge: 'end' });
  const outgoing = await planSequenceFrame(seam.execution, seam.time, signal);
  expect(outgoing.frame.layers[0]?.source.id).toBe('A');
  expect(execution.projection.frameAt(6).layers[0]?.source.id).toBe('B');
});

it('keeps the normal scene as sole graphics owner until a layer composition is required', () => {
  const original = {
    ...initial,
    tracks: initial.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, occurrenceId: 'initial-occurrence' })),
    })),
  };
  expect(prepareSequenceExecution(original, a, media).layerContext).toBeUndefined();
  expect(prepareSequenceExecution(initial, a, media).layerContext?.eventsOnly).toBe(true);
  const snapshots = [] as const;
  const input = prepareSequenceExecution(sequence, a, media, undefined, snapshots);
  expect(input.layerContext).toMatchObject({ sequence, media, snapshots, eventsOnly: false });
  expect(input.layerContext?.snapshots).toBe(snapshots);
});

it('reads each cut in the file clock and keeps repeated A occurrences independent', async () => {
  const edited = editSequence(
    sequence,
    { kind: 'insert', trackId: 'screen', source: a, time: 16, ripple: true, newTrack: false },
    id
  );
  const input = prepareSequenceExecution(edited, a, media);
  const samples = await Promise.all(
    [0, 5.99, 6, 9, 10, 16, 28].map(
      async (time) => (await planSequenceFrame(input, time, signal)).demands[0]!
    )
  );
  expect(samples.slice(0, 6).map((item) => [item.url, item.time])).toEqual([
    ['blob:A', 0],
    ['blob:A', 5.99],
    ['blob:B', 0],
    ['blob:B', 3],
    ['blob:A', 6],
    ['blob:A', 0],
  ]);
  expect(samples[0]!.cursor).not.toBe(samples[5]!.cursor);
  expect(samples.at(-1)!.time).toBeLessThan(12);
  await expect(planSequenceFrame(input, 28.1, signal)).rejects.toThrow();
});

it('keeps the fixed left endpoint out of the following interval, even across files', async () => {
  const [left, right] = sequence.tracks[0]!.clips;
  const joined = editSequence(
    sequence,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: left!.id,
      rightId: right!.id,
      settings: { type: 'dissolve', before: 0.25, after: 0.25 },
    },
    id
  );
  const input = prepareSequenceExecution(joined, a, media);
  const before = await planSequenceFrame(input, 5.5, signal);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const prefetch = vi.fn(() => {
    started.resolve();
    return gate.promise;
  });
  const source = { sourceWidth: 1, sourceHeight: 1, draw: vi.fn() };
  const drawing = { draw: async () => ({ source, release: vi.fn() }), dispose: vi.fn() };
  const provider = {
    prefetch,
    acquire: async () => ({
      bindings: new Map([
        [left!.id, { source, url: 'blob:A', timestamp: 5, nextTimestamp: 6, target: 5.5 }],
      ]),
      release: vi.fn(),
    }),
  };
  (await acquireSequenceFrame(input, drawing, provider, 5.5, signal)).release();
  expect(prefetch).not.toHaveBeenCalled();
  (await acquireSequenceFrame(input, drawing, provider, 5.5, signal, {}, 60, a)).release();
  await started.promise;
  expect(prefetch).toHaveBeenCalledOnce();
  expect(prefetch).toHaveBeenCalledWith(
    [expect.objectContaining({ url: 'blob:B', time: 0 })],
    expect.any(AbortSignal),
    5.75
  );
  gate.reject(new Error('optional frame unavailable'));
  const across = await planSequenceFrame(input, 5.9, signal);
  const after = await planSequenceFrame(input, 6.5, signal);
  expect(across.demands.map((d) => d.cursor)).toEqual([
    before.demands[0]!.cursor,
    after.demands[0]!.cursor,
  ]);
  expect(across.demands[0]!.cursor).not.toBe(across.demands[1]!.cursor);
  expect(across.demands).toMatchObject([
    { url: 'blob:A', time: 5.9 },
    { url: 'blob:B', time: 0 },
  ]);
  expect((await planSequenceFrame(input, 6, signal)).demands).toMatchObject([
    { url: 'blob:A', endpoint: 'retained-end', time: 6 },
    { url: 'blob:B', time: 0 },
  ]);
});

it('shares a paused decoder identity only for the unchanged source plane', async () => {
  const input = prepareSequenceExecution(sequence, a, media);
  const source = { sourceWidth: 1, sourceHeight: 1, draw: vi.fn() };
  const sampleIdentity = {};
  const release = vi.fn();
  for (const output of [source, { ...source }]) {
    const lease = await acquireSequenceFrame(
      input,
      { draw: async () => ({ source: output, release: vi.fn() }), dispose: vi.fn() },
      {
        acquire: async ([demand], _, options) => {
          expect(options?.sampleIdentity).toBe(true);
          return {
            bindings: new Map([
              [
                demand!.id,
                {
                  source,
                  sampleIdentity,
                  url: 'blob:A',
                  timestamp: 1,
                  nextTimestamp: 2,
                  target: 1,
                },
              ],
            ]),
            release,
          };
        },
      },
      1,
      signal,
      { sampleIdentity: true }
    );
    expect(lease.bindings.get('source')!.sampleIdentity).toBe(
      output === source ? sampleIdentity : undefined
    );
    lease.release();
  }
  expect(release).toHaveBeenCalledTimes(2);
});

it('lets current A publish while B loads and releases the late B lease without drawing it', async () => {
  const input = prepareSequenceExecution(sequence, a, media);
  const release = vi.fn();
  const drawn = vi.fn();
  const start = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<PreviewSourceLease>();
  const controller = new AbortController();
  const drawing = {
    draw: vi.fn(async () => ({
      source: { sourceWidth: 1, sourceHeight: 1, draw: vi.fn() },
      release: drawn,
    })),
    dispose: vi.fn(),
  };
  const future = acquireSequenceFrame(
    input,
    drawing,
    {
      acquire: async () => {
        start.resolve();
        return gate.promise;
      },
    },
    6,
    controller.signal
  );
  await start.promise;
  const phases: string[] = [];
  const current = await acquireSequenceFrame(
    input,
    drawing,
    {
      acquire: async (demands) => ({
        bindings: new Map(
          demands.map((entry) => [
            entry.id,
            {
              source: { sourceWidth: 1, sourceHeight: 1, draw: vi.fn() },
              url: entry.url,
              timestamp: 1,
              nextTimestamp: 2,
              target: 1,
            },
          ])
        ),
        release,
      }),
    },
    1,
    signal,
    undefined,
    30,
    undefined,
    {
      filter: vi.fn(),
      measure(phase, read) {
        phases.push(phase);
        return read();
      },
    }
  );
  expect(phases).toEqual(['sequenceDecode', 'sequenceDraw']);
  expect(current.bindings.get('source')?.target).toBe(1);
  current.release();
  current.release();
  expect(drawn).toHaveBeenCalledOnce();
  controller.abort();
  gate.resolve({ bindings: new Map(), release });
  await expect(future).rejects.toMatchObject({ name: 'AbortError' });
  expect(release).toHaveBeenCalledTimes(2);
  expect(drawing.draw).toHaveBeenCalledOnce();
  expect(drawing.draw).toHaveBeenCalledWith(
    expect.anything(),
    input.canvas,
    expect.any(Map),
    signal,
    input.layerContext,
    30,
    undefined,
    expect.objectContaining({ measure: expect.any(Function) }),
    false
  );
});

it('starts a pointer-selected fragment on the same encoded tick as the complete film', async () => {
  const input = prepareSequenceExecution(sequence, a, media);
  const frames = await Promise.all(
    [5.9999992, 5.9999998, 6, 9.9999992, 9.9999998, 10].map((time) =>
      planSequenceFrame(input, time, signal)
    )
  );
  expect(frames.map((f) => f.demands[0]!.url)).toEqual([
    'blob:A',
    'blob:B',
    'blob:B',
    'blob:B',
    'blob:A',
    'blob:A',
  ]);
  expect(frames[1]!.demands).toEqual(frames[2]!.demands);
  expect(frames[4]!.demands).toEqual(frames[5]!.demands);
});

it('assigns the first encoded microsecond of a pointer seam to its incoming clip', async () => {
  const edited = editSequence(
    initial,
    {
      kind: 'insert',
      trackId: 'screen',
      source: b,
      time: 6.000000235702585,
      ripple: true,
      newTrack: false,
    },
    id
  );
  const input = prepareSequenceExecution(edited, a, media);
  const frames = await Promise.all(
    [5.999999, 6, 9.999999, 10].map((time) => planSequenceFrame(input, time, signal))
  );
  expect(frames.map((f) => f.demands[0]!.url)).toEqual(['blob:A', 'blob:B', 'blob:B', 'blob:A']);
  expect(frames[1]!.demands[0]!.time).toBe(0);
});

it('samples adjusted physical frames without moving keys or emitting stale endpoints', async () => {
  const [left, right] = sequence.tracks[0]!.clips;
  const joined = editSequence(
    sequence,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: left!.id,
      rightId: right!.id,
      settings: { type: 'dissolve', before: 0.25, after: 0.25 },
    },
    id
  );
  const sync = { kind: 'sync', trackId: 'screen', clipId: left!.id, seconds: 1 } as const;
  const input = prepareSequenceExecution(editSequence(joined, sync, id), a, media);
  expect((await planSequenceFrame(input, 0, signal)).demands).toEqual([]);
  expect((await planSequenceFrame(input, 1, signal)).demands).toMatchObject([
    { url: 'blob:A', time: 0, rangeStart: 0, rangeEnd: 5 },
  ]);
  expect((await planSequenceFrame(input, 6, signal)).demands).toMatchObject([
    { url: 'blob:A', endpoint: 'retained-end', time: 5, rangeEnd: 5 },
    { url: 'blob:B', time: 0 },
  ]);
  const delayed = prepareSequenceExecution(
    editSequence(joined, { ...sync, clipId: right!.id }, id),
    a,
    media
  );
  expect((await planSequenceFrame(delayed, 5.9, signal)).demands).toMatchObject([
    { url: 'blob:A', time: 5.9 },
  ]);
  expect((await planSequenceFrame(delayed, 6, signal)).demands).toEqual([]);
});

const unavailable = Object.assign(new Error('missing source'), {
  name: 'ReviewSequenceMediaUnavailable',
});
const absentB = {
  read: async (sourceId: string) => {
    if (sourceId === 'B') throw unavailable;
    return media.read(sourceId);
  },
};

it('keeps surviving layers live, refuses missing originals in export and preserves cancellation', async () => {
  const layered = editSequence(
    initial,
    { kind: 'insert', trackId: 'other', source: b, time: 0, ripple: false, newTrack: true },
    id
  );
  const strict = prepareSequenceExecution(layered, a, absentB);
  const live = { ...strict, live: true };
  expect(strict.projection.frameAt(2).layers).toHaveLength(2);
  const current = await planSequenceFrame(live, 2, signal);
  expect(current.frame.layers.map((layer) => layer.source.id)).toEqual(['A']);
  expect(current.demands).toMatchObject([{ url: 'blob:A', time: 2 }]);
  await expect(planSequenceFrame(strict, 2, signal)).rejects.toBe(unavailable);
  const failure = new DOMException('Session closed', 'AbortError');
  await expect(
    planSequenceFrame(
      {
        ...live,
        media: {
          read: async () => {
            throw failure;
          },
        },
      },
      2,
      signal
    )
  ).rejects.toBe(failure);
});

it('cancels the blend with the missing neighbour only and never extends A past its edge', async () => {
  const [left, right] = sequence.tracks[0]!.clips;
  const joined = editSequence(
    sequence,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: left!.id,
      rightId: right!.id,
      settings: { type: 'dissolve', before: 0.25, after: 0.25 },
    },
    id
  );
  const input = { ...prepareSequenceExecution(joined, a, absentB), live: true };
  const before = await planSequenceFrame(input, 5.9, signal);
  expect(before.frame.layers).toMatchObject([{ join: null, source: { id: 'A' } }]);
  expect(before.demands).toMatchObject([{ url: 'blob:A', time: 5.9 }]);
  const onEdge = await planSequenceFrame(input, 6, signal);
  expect(onEdge.frame.layers).toEqual([]);
  expect(onEdge.demands).toEqual([]);
  expect((await planSequenceFrame(input, 10, signal)).demands).toMatchObject([
    { url: 'blob:A', time: 6 },
  ]);
});

it('holds the outgoing frame only for a paused camera endpoint', async () => {
  const execution = prepareSequenceExecution(sequence, a, media);
  const focusPreview = spatialFocus(createQuickEditZoomRegion({ id: 'turn', at: 2, duration: 4 }));
  const paused = {
    ...execution,
    live: true,
    layerContext: { ...execution.layerContext!, focusPreview },
  };
  expect((await planSequenceFrame(paused, 6, signal)).demands[0]?.url).toBe('blob:A');
  expect((await planSequenceFrame(paused, 6.001, signal)).demands[0]?.url).toBe('blob:B');
  expect((await planSequenceFrame(execution, 6, signal)).demands[0]?.url).toBe('blob:B');
});

it('plans both sides of a shifted multi-file selection in live preview and export', async () => {
  const [left, right] = sequence.tracks[0]!.clips;
  const joined = editSequence(
    sequence,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: left!.id,
      rightId: right!.id,
      settings: { type: 'dissolve', before: 0.25, after: 0.25 },
    },
    id
  );
  const fragment = captureTrackRange(joined.tracks[0]!, { start: 5, end: 11 })!;
  const input = prepareSequenceExecution(
    { ...joined, composition: { initial: { items: [{ id: 'screen', fragment }] }, points: [] } },
    a,
    media
  );
  for (const live of [true, false]) {
    const plan = await planSequenceFrame({ ...input, live }, 1, signal);
    expect(plan.demands).toMatchObject([
      { url: 'blob:A', endpoint: 'retained-end', time: 6 },
      { url: 'blob:B', time: 0 },
    ]);
    expect((await planSequenceFrame({ ...input, live }, 5, signal)).demands).toMatchObject([
      { url: 'blob:A', time: 6 },
    ]);
  }
});

it('holds the last included container tick inside the second clip of a montage', async () => {
  const track = sequence.tracks[0]!;
  for (const syncOffset of [0, 0.2]) {
    const clips = track.clips.map((clip) =>
      clip.sourceId === b.id ? { ...clip, syncOffset } : clip
    );
    const fragment = captureTrackRange({ ...track, clips }, { start: 5, end: 7 })!;
    const composition = { initial: { items: [{ id: 'screen', fragment }] }, points: [] };
    const input = prepareSequenceExecution({ ...sequence, composition }, a, media);
    for (const live of [true, false]) {
      const plan = await planSequenceFrame({ ...input, live }, 2, signal);
      const request = resolvePreviewSourceRequest(plan.demands[0]!, b.duration, undefined, 25);
      expect(request.decodeTime).toBeCloseTo(0.96 - syncOffset, 9);
      expect(request.retainedEnd).toBe(1 - syncOffset);
    }
  }
});

it('keeps the incoming tick of a fractional seam when a montage moves, loops or stretches', async () => {
  const edited = editSequence(
    initial,
    {
      kind: 'insert',
      trackId: 'screen',
      source: b,
      time: 6.00000024,
      ripple: true,
      newTrack: false,
    },
    id
  );
  const captured = captureTrackRange(edited.tracks[0]!, { start: 5, end: 13 })!;
  for (const mode of ['hold', 'repeat', 'fit'] as const) {
    const fragment = { ...captured, mode };
    const composition = { initial: { items: [{ id: 'screen', fragment }] }, points: [] };
    const input = prepareSequenceExecution({ ...edited, composition }, a, media);
    const seam = mode === 'repeat' ? 9 : mode === 'fit' ? 2 : 1;
    for (const live of [true, false]) {
      const at = async (time: number) =>
        (await planSequenceFrame({ ...input, live }, time, signal)).demands[0]!;
      expect((await at(seam - 0.000001)).url).toBe('blob:A');
      expect(await at(seam)).toMatchObject({ url: 'blob:B', time: 0 });
    }
  }
});

it('limits only the playing composite and restores full pixels on pause and export', async () => {
  const full = { width: 1920, height: 1080 };
  const input = prepareSequenceExecution(sequence, full, media);
  const source = { sourceWidth: 1920, sourceHeight: 1080, draw: vi.fn() };
  const draw = vi.fn(async () => ({ source, release: vi.fn() }));
  const drawing = { draw, dispose: vi.fn() };
  const provider: Parameters<typeof acquireSequenceFrame>[2] = {
    acquire: async (demands) => ({
      bindings: new Map(
        demands.map((entry) => [
          entry.id,
          { source, url: entry.url, timestamp: 1, nextTimestamp: 2, target: 1 },
        ])
      ),
      release: vi.fn(),
    }),
  };
  const live = { ...input, live: true };
  (
    await acquireSequenceFrame(
      live,
      drawing,
      provider,
      1,
      signal,
      undefined,
      60,
      {
        width: 800,
        height: 450,
      },
      undefined,
      true
    )
  ).release();
  (await acquireSequenceFrame(live, drawing, provider, 1, signal)).release();
  (await acquireSequenceFrame(input, drawing, provider, 1, signal)).release();
  for (const [index, size] of [{ width: 800, height: 450 }, full, full].entries()) {
    expect(draw).toHaveBeenNthCalledWith(
      index + 1,
      expect.anything(),
      size,
      expect.any(Map),
      signal,
      input.layerContext,
      index === 0 ? 60 : 30,
      index === 0 ? full : undefined,
      undefined,
      index === 0
    );
  }
  expect(input.canvas).toEqual(full);
});

it('composes the portrait source in the new canvas and preserves the legacy outer frame', () => {
  const canvas = { width: 1080, height: 1920 };
  const doc = { ...createQuickEditAdvancedContent(), canvas };
  const project = { ...sequence, sources: [a, { ...b, ...canvas }] };
  const current = prepareSequenceExecution(project, a, media, doc);
  expect(current.canvas).toEqual(canvas);
  expect(current.projection.frameAt(7).layers[0]?.source).toMatchObject(canvas);
  const legacy = { ...project };
  delete legacy.canvasLayout;
  const original = { width: a.width, height: a.height };
  expect(prepareSequenceExecution(legacy, a, media, doc).canvas).toEqual(original);
  const cropped = { ...doc, canvas: { ...canvas, crop: { x: 0, y: 0, width: 0.3, height: 1 } } };
  expect(prepareSequenceExecution(project, a, media, cropped).canvas).toEqual(original);
});

it('retains the lower decode demand below a trimmed opaque display', async () => {
  const track = initial.tracks[0]!;
  const top = {
    ...track.clips[0]!,
    sourceId: b.id,
    id: 'header',
    occurrenceId: 'top',
    framing: { fit: 'cover' as const, crop: { x: 0, y: 0, width: 1, height: 0.2 } },
  };
  const execution = prepareSequenceExecution(
    {
      ...initial,
      sources: [a, { ...b, mimeType: 'video/mp4; codecs="avc1.42001E"' }],
      tracks: [track, { ...track, id: 'above', clips: [top] }],
    },
    a,
    media
  );
  const { frame, demands } = await planSequenceFrame(execution, 1, signal);
  expect(frame.layers.map((item) => item.source.id)).toEqual([a.id, b.id]);
  expect(demands).toHaveLength(2);
});

it('requests the same ramp sample in a stretch preview and the accepted sequence', async () => {
  const base = sequenceFixture(3);
  const track = base.tracks[0]!;
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, inSeconds: 1, outSeconds: 0, curve: 'smooth' },
    { mode: 'speed', rate: 2 }
  ).store();
  const clip = { ...track.clips[0]!, rate: 2, ramp };
  const execution = prepareSequenceExecution(base, a, media);
  const draft = previewClipResize(execution, { trackId: track.id, clip, edge: 'end' });
  const accepted = prepareSequenceExecution(
    { ...base, tracks: [{ ...track, clips: [clip] }] },
    a,
    media
  );
  for (const owner of [draft.execution, accepted]) {
    const { frame, demands } = await planSequenceFrame(owner, 0.5, signal);
    expect(frame.layers[0]!.address.sourceTime).toBe(0.59375);
    expect(demands[0]!.time).toBe(0.59375);
    expect(owner.projection.duration).toBe(1.75);
  }
  expect(execution.projection.frameAt(0.5).layers[0]!.address.sourceTime).toBe(0.5);
});

it('previews each trim beyond the parent as a new normal-speed piece and keeps the ramp sample', async () => {
  const track = initial.tracks[0]!;
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'speed', rate: 4 }
  );
  const original = {
    ...track.clips[0]!,
    start: 2,
    sourceStart: 2,
    sourceEnd: 10,
    rate: 4,
    ramp: motion.store(),
  };
  const base = { ...initial, tracks: [{ ...track, clips: [original] }] };
  const execution = prepareSequenceExecution(base, a, media);
  for (const [edge, sourceTime] of [
    ['end', 11],
    ['start', 1],
  ] as const) {
    const clip = trimClip(original, edge, sourceTime);
    const draft = previewClipResize(execution, { trackId: track.id, clip, edge });
    const accepted = editSequence(
      base,
      { kind: 'trim', trackId: track.id, clipId: original.id, edge, sourceTime },
      id
    );
    const saved = prepareSequenceExecution(accepted, a, media);
    for (const result of [draft.execution, saved]) {
      const { frame } = await planSequenceFrame(result, draft.time, signal);
      expect(frame.layers[0]!.address.sourceTime).toBeCloseTo(sourceTime, 4);
      expect(result.projection.frameAt(2.2).layers[0]!.address.sourceTime).toBeCloseTo(2.3125, 10);
      expect(result.sequence.tracks[0]!.clips.map((c) => c.rate)).toEqual(
        edge === 'end' ? [4, 1] : [1, 4]
      );
    }
  }
  // With the incoming clip active the outgoing ramp is the secondary trim.
  const incoming = {
    ...track.clips[0]!,
    id: 'incoming',
    occurrenceId: 'next',
    start: 4.45,
    sourceStart: 0,
    sourceEnd: 3,
  };
  const row = { ...track, clips: [original, incoming] };
  const roll = rollTrim(row, incoming, 'start', 1, original.id);
  const draft = previewClipResize(prepareSequenceExecution({ ...base, tracks: [row] }, a, media), {
    trackId: row.id,
    clip: roll.changed,
    partner: roll.other,
    edge: 'start',
  });
  expect(draft.execution.sequence.tracks[0]!.clips.map((c) => c.rate)).toEqual([4, 1, 1]);
  expect(draft.execution.projection.frameAt(5).layers[0]!.address.sourceTime).toBeCloseTo(10.55, 8);
  expect(execution.sequence.tracks[0]!.clips).toEqual([original]);
});
