// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { useSequenceAudition, useSequenceAuditionPlayback } from './use-sequence-audio';

it('restores playback range after comparison and cancels solo on a new edit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const sequence = sequenceFixture();
  const gain = { id: 'volume', start: 2, end: 4, volume: 0.5, fadeIn: 0, fadeOut: 0 };
  sequence.tracks[0]!.gains = [gain];
  let range: unknown = null;
  let playing = false;
  let changed!: () => void;
  const transport = {
    pause() {
      playing = false;
    },
    setRange(value: unknown) {
      range = value;
    },
    getStatusSnapshot: () => ({ range, playing, mode: playing ? 'playing' : 'paused' }),
    async toggle() {
      playing = true;
    },
    subscribeStatus(fn: () => void) {
      changed = fn;
      return () => {};
    },
  } as unknown as Parameters<typeof useSequenceAudition>[1];
  let result!: ReturnType<typeof useSequenceAudition>;
  function Player({ edited = false }) {
    result = useSequenceAudition(edited ? undefined : sequence, transport);
    useSequenceAuditionPlayback(result, 12, transport);
    return null;
  }
  const target = { id: 'screen', start: 2, end: 4, gainId: 'volume' };
  try {
    await act(async () => root.render(<Player />));
    await act(async () => result.controls!.toggle({ ...target, mode: 'before' }));
    expect(result.mix?.tracks[0]?.gains).toEqual([]);
    expect(range).toMatchObject({ start: 1, end: 5 });
    expect(playing).toBe(true);
    await act(async () => {
      playing = false;
      changed();
    });
    expect(range).toBeNull();
    expect(result.mix?.tracks[0]?.gains).toEqual([gain]);
    await act(async () => result.controls!.toggle({ ...target, mode: 'after' }));
    expect(result.mix).toBe(sequence);
    await act(async () => result.controls!.toggle({ ...target, mode: 'track' }));
    expect(result.solo).toBe(true);
    expect(result.mix?.tracks).toEqual(sequence.tracks);
    await act(async () => root.render(<Player edited />));
    expect(result.request).toBeUndefined();
    expect(playing).toBe(false);
    expect(range).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
