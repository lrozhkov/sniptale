// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { useSequenceSelection } from './use-sequence-selection';

it('keeps the style lane active when a timeline seek clears the selected item', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const sequence = sequenceFixture();
  let current!: ReturnType<typeof useSequenceSelection>;
  function Probe() {
    current = useSequenceSelection(sequence);
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    act(() => current.select('screen', 'a1'));
    act(() => {
      current.selectStyleLane('screen');
      current.clear('item');
    });
    expect(current).toMatchObject({ trackId: 'screen', styleLane: true, clipId: undefined });
    act(() => current.select('screen'));
    expect(current.styleLane).toBe(false);
    act(() => current.selectStyleLane('screen'));
    act(() => current.clear());
    expect(current.styleLane).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('restores only the same clip through undo and redo', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let current!: ReturnType<typeof useSequenceSelection>;
  function Probe({ sequence }: { sequence: ReviewSequence }) {
    current = useSequenceSelection(sequence);
    return null;
  }
  const original = sequenceFixture();
  const first = original.tracks[0]!;
  const empty = { ...first, clips: [] };
  const sibling = { ...first, id: 'B', clips: [{ ...first.clips[0]!, id: 'b' }] };
  const update = (tracks: ReviewSequence['tracks']) =>
    act(async () => root.render(<Probe sequence={{ ...original, tracks }} />));
  try {
    await update([first, sibling]);
    act(() => current.select(first.id, 'a1'));
    await update([empty, sibling]);
    expect(current).toMatchObject({ trackId: first.id, clipId: undefined });
    await update([first, sibling]);
    expect(current).toMatchObject({ trackId: first.id, clipId: 'a1' });
    await update([sibling, { ...first, id: 'moved' }]);
    expect(current).toMatchObject({ trackId: 'moved', clipId: 'a1' });
    await update([sibling]);
    expect(current.clipId).toBeUndefined();
    act(() => current.select('B', 'b'));
    await update([first, sibling]);
    expect(current).toMatchObject({ trackId: 'B', clipId: 'b' });
    act(() => current.clear());
    expect(current).toMatchObject({ trackId: 'B', clipId: undefined });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
