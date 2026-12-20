// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { editSequence } from '../../features/video/review/montage/commands';
import { linkSequenceContent, retargetVisual } from '../../features/video/review/montage/links';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMaterial } from '../../workflows/video-review/sequence-media';
import { ReviewSequenceContext } from './use-sequence';
import { sequenceFocusSample, useSequenceFocusPreview } from './sequence-focus-preview';

let serial = 0;
const next = () => 'unique-' + ++serial;
const first = sequenceFixture();
const source = first.sources[0]!;
const other = { ...source, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
const region = {
  ...createQuickEditZoomRegion({ id: 'selected', at: 6, duration: 4, endMax: 16 }),
  timeDomain: 'result' as const,
};
const initial = createQuickEditAdvancedContent();
const content = { ...initial, zoom: { enabled: true, regions: [region] } };
const insert = { kind: 'insert', time: 6, source: other } as const;
const montage = editSequence(
  first,
  { ...insert, trackId: 'screen', ripple: true, newTrack: false },
  next
);
const media = { read: vi.fn<() => Promise<ReviewSequenceMaterial>>() };

it('keeps the selected end key on its own side of a seam and follows a moved focus in overlapping footage', () => {
  const attached = linkSequenceContent(montage, initial, content);
  const joined = prepareSequenceExecution(attached, source, media, content);
  expect(sequenceFocusSample(joined, region, 6, false)?.sample.source.id).toBe('B');
  expect(sequenceFocusSample(joined, region, 10, false)?.sample.source.id).toBe('B');
  expect(sequenceFocusSample(joined, region, 10, true)).toBeUndefined();
  const stacked = editSequence(
    first,
    { ...insert, trackId: 'other', ripple: false, newTrack: true },
    next
  );
  const anchored = linkSequenceContent(stacked, initial, content);
  const sample = (sequence: typeof first) =>
    sequenceFocusSample(
      prepareSequenceExecution(sequence, source, media, content),
      region,
      8,
      false
    );
  expect(sample(anchored)?.sample.source.id).toBe('A');
  const moved = retargetVisual(
    anchored,
    { kind: 'target', family: 'focus', itemId: region.id, toTrackId: 'other' },
    next
  );
  expect(sample(moved)?.sample.address.sourceTime).toBe(2);
  expect(sample(moved)?.sample.source.id).toBe('B');
  const hidden = {
    ...moved,
    tracks: moved.tracks.map((track) =>
      track.id === 'other' ? { ...track, visible: false } : track
    ),
  };
  expect(sample(hidden)).toBeUndefined();
});

it('uses the physical address after rate, hold and sync corrections', () => {
  const tracks = montage.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) =>
      clip.sourceId !== 'B'
        ? clip
        : {
            ...clip,
            rate: 2 as const,
            syncOffset: 0.25,
            holds: [
              {
                id: 'hold',
                at: 2,
                frameTime: 2,
                frameDuration: 0.04,
                duration: 1,
                shiftAudio: false,
                shiftCamera: false,
              },
            ],
          }
    ),
  }));
  const execution = prepareSequenceExecution({ ...montage, tracks }, source, media);
  const at = (time: number) =>
    sequenceFocusSample(execution, region, time, true)?.sample.address.sourceTime;
  expect(at(6)).toBeUndefined();
  expect(at(6.5)).toBe(0.75);
  expect(at(7.5)).toBe(1.75);
  expect(at(8.5)).toBe(2.75);
});

it('reads each selected material once and publishes the resumed A without waiting on stale B', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const stale = Promise.withResolvers<ReviewSequenceMaterial>();
  const original = { source, file: new File([], 'A'), url: 'blob:A' } as ReviewSequenceMaterial;
  const read = vi.fn(async (id: string, _signal: AbortSignal) =>
    id === 'B' ? stale.promise : original
  );
  const execution = prepareSequenceExecution(montage, source, { read });
  const root = createRoot(document.createElement('div'));
  let selected: ReturnType<typeof useSequenceFocusPreview>;
  function Inspect({ time }: { time: number }) {
    selected = useSequenceFocusPreview(region, time, true);
    return null;
  }
  const render = async (time: number) => {
    await act(async () =>
      root.render(
        <ReviewSequenceContext.Provider value={execution}>
          <Inspect time={time} />
        </ReviewSequenceContext.Provider>
      )
    );
    return selected;
  };
  try {
    expect((await render(7))?.material).toBeUndefined();
    expect((await render(8))?.material).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    const resumed = await render(10);
    expect(resumed?.material).toBe(original);
    expect(resumed?.frame?.sample.address.sourceTime).toBe(6);
    expect(read.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => stale.resolve({ ...original, source: other, url: 'blob:B' }));
    expect((await render(11))?.material).toBe(original);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRejectedValueOnce(new Error('missing'));
    const missing = await render(8);
    expect(missing?.material).toBeUndefined();
    expect(missing?.failed).toBe(true);
    await act(async () => missing?.retry());
    expect((await render(8))?.material?.source).toEqual(other);
    expect((await render(8))?.failed).toBe(false);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(read.mock.calls.at(-1)![1].aborted).toBe(true);
});
