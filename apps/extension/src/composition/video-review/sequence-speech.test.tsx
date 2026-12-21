// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
import { originalAudition, useSequenceSpeech } from './sequence-speech';

it('keeps the single input compact and changes the audition bytes when picking another occurrence', async () => {
  const sequence = sequenceFixture(6);
  const track = sequence.tracks[0]!;
  const second = { ...sequence.sources[0]!, id: 'B', mediaId: 'b', assetId: 'bb' };
  const files = new Map([
    ['A', new Blob(['A'])],
    ['B', new Blob(['B'])],
  ]);
  const media = { read: async (id: string) => ({ file: files.get(id) }) };
  let value = { sequence, media } as unknown as ReviewSequenceExecution;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const mounted: { current?: ReturnType<typeof useSequenceSpeech> } = {};
  function Receiver() {
    mounted.current = useSequenceSpeech();
    return null;
  }
  const show = () =>
    root.render(
      <ReviewSequenceContext.Provider value={value}>
        <Receiver />
      </ReviewSequenceContext.Provider>
    );
  await act(async () => show());
  expect(mounted.current?.original?.file).toBe(files.get('A'));
  expect(mounted.current!.selector).toBeNull();
  const b = { ...track.clips[0]!, id: 'b', occurrenceId: 'second', sourceId: 'B', start: 6 };
  value = {
    ...value,
    sequence: {
      ...sequence,
      sources: [...sequence.sources, second],
      tracks: [{ ...track, clips: [...track.clips, b] }],
    },
  };
  await act(async () => show());
  const selector = mounted.current!.selector!;
  expect(selector.props.options).toHaveLength(2);
  await act(async () => selector.props.onChange('second'));
  expect(mounted.current?.original?.file).toBe(files.get('B'));
  const window = originalAudition(mounted.current, { start: 7, end: 9 }, () => 0);
  expect(window?.start()).toBe(1);
  expect(window?.end).toBe(3);
  let playhead = 7.5;
  const follow = originalAudition(mounted.current, undefined, () => playhead);
  expect(follow?.start()).toBe(1.5);
  playhead = 5;
  expect(follow?.start()).toBe(0);
  expect(originalAudition(undefined, undefined, () => playhead)?.start()).toBe(5);
  expect(originalAudition(mounted.current, { start: 2, end: 4 }, () => 0)).toBeUndefined();
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
