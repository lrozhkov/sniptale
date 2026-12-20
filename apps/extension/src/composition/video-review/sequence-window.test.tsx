// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import type { Controls } from './use-sequence-controls';
import {
  SequenceWindowHandles,
  SequenceWindowProvider,
  SequenceWindowPlane,
} from './sequence-window';
import { ReviewSequenceContext, ReviewSequencePaint } from './use-sequence';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewFocusArea } from './focus-area';

let handle: ComponentProps<typeof ReviewFocusArea>;
vi.mock('./focus-area', () => ({
  ReviewFocusArea: (props: typeof handle) => {
    handle = props;
    return <button>{props.label}</button>;
  },
}));

it('places handles on the rendered point, preserves other previews and excludes hidden frames', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const base = sequenceFixture();
  const layer = base.tracks[0]!;
  const position = { ...layer.position, layout: { kind: 'window' as const } };
  const key = {
    ...position,
    id: 'key',
    time: 4,
    transition: { type: 'none' as const, duration: 0 },
  };
  const track: SequenceTrack = { ...layer, position, positions: [key] };
  const point = track.positions[0]!;
  const area = { ...point.placement, x: 0.25 };
  const paint = vi.fn(),
    apply = vi.fn();
  const frame = {
    sequence: { ...base, tracks: [{ ...track, positions: [{ ...point, placement: area }] }] },
  } as unknown as ReviewSequenceExecution;
  function show(
    time: number,
    t = track,
    width = 640,
    value = time < 4 ? t.position : t.positions[0]!
  ) {
    const controls = { sequence: { ...base, tracks: [t] }, apply, time } as unknown as Controls;
    act(() =>
      root.render(
        <ReviewSequenceContext.Provider value={frame}>
          <SequenceWindowProvider>
            <SequenceWindowPlane width={width} height={360} />
            <ReviewSequencePaint.Provider value={paint}>
              <SequenceWindowHandles controls={controls} track={t} value={value} />
            </ReviewSequencePaint.Provider>
          </SequenceWindowProvider>
        </ReviewSequenceContext.Provider>
      )
    );
  }
  const button = () => host.querySelector('[data-review-window-plane] button');
  try {
    show(2, track, 0);
    expect(button()).toBeNull();
    show(2);
    expect(button()).toBeTruthy();
    handle.onChange(area);
    expect(apply).toHaveBeenLastCalledWith(
      { kind: 'position', trackId: track.id, value: { ...position, placement: area } },
      undefined,
      { track, placement: area }
    );
    show(5);
    expect(handle.area).toEqual(area);
    const moved = { ...area, y: 0.4 };
    handle.onPreview?.(moved);
    const draft = paint.mock.lastCall![0];
    expect(draft).toEqual({ track, keyId: point.id, placement: moved });
    handle.onPreview?.(null);
    const clear = paint.mock.lastCall![0];
    expect(clear(draft)).toBeUndefined();
    expect(clear(area)).toBe(area);
    handle.onChange(moved);
    expect(apply).toHaveBeenLastCalledWith(
      { kind: 'position', trackId: track.id, value: { ...point, placement: moved } },
      undefined,
      draft
    );
    show(5, track, 640, position);
    expect(button()).toBeNull();
    show(5, { ...track, locked: true });
    expect(button()).toBeNull();
    show(5, { ...track, hidden: [{ start: 4, end: 7 }] });
    expect(button()).toBeNull();
    show(6, { ...track, visible: false });
    expect(button()).toBeNull();
    show(16);
    expect(button()).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
