// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import type { Controls } from './use-sequence-controls';
import {
  CompositionTargets,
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
    projection: { frameAt: () => ({ layers: [] }) },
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
      {
        kind: 'composition',
        value: expect.objectContaining({
          initial: { items: [{ id: track.id, position: { ...position, placement: area } }] },
        }),
      },
      undefined,
      expect.objectContaining({ track, placement: area })
    );
    show(5);
    expect(handle.area).toEqual(area);
    const moved = { ...area, y: 0.4 };
    handle.onPreview?.(moved);
    const draft = paint.mock.lastCall![0];
    expect(draft).toMatchObject({ track, keyId: point.id, placement: moved });
    handle.onPreview?.(null);
    const clear = paint.mock.lastCall![0];
    expect(clear(draft)).toBeUndefined();
    expect(clear(area)).toBe(area);
    handle.onChange(moved);
    expect(apply).toHaveBeenLastCalledWith(
      {
        kind: 'composition',
        value: expect.objectContaining({
          points: [
            expect.objectContaining({
              id: point.id,
              items: [{ id: track.id, position: { ...position, placement: moved } }],
            }),
          ],
        }),
      },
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

it('places the interaction plane on the displayed video inside the stage', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <SequenceWindowProvider>
          <SequenceWindowPlane x={80} y={45} width={480} height={270} time={2} />
        </SequenceWindowProvider>
      )
    );
    const plane = host.querySelector<HTMLElement>('[data-review-window-plane]')!;
    expect([plane.style.left, plane.style.top, plane.style.width, plane.style.height]).toEqual([
      '80px',
      '45px',
      '480px',
      '270px',
    ]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('outlines the published circular cell including its offset within the video', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const base = sequenceFixture();
  const track = base.tracks[0]!;
  const sequence: typeof base = { ...base, tracks: [track, { ...track, id: 'other' }] };
  const controls = { sequence, track, time: 7 } as Controls;
  const frameAt = vi.fn(() => ({
    layers: [
      {
        trackId: track.id,
        clip: track.clips[0],
        opacity: 1,
        source: base.sources[0],
        placement: { x: 0.25, y: 0, width: 0.5, height: 0.5 },
        crop: { zoom: 1, panX: 0, panY: 0 },
        element: { fit: 'cover' },
        appearance: track.appearance,
        decoration: { appearance: { shape: 'circle', roundness: 0 } },
      },
    ],
  }));
  const execution = {
    sequence,
    canvas: { width: 800, height: 400 },
    projection: { frameAt },
  } as unknown as ReviewSequenceExecution;
  try {
    act(() =>
      root.render(
        <ReviewSequenceContext.Provider value={execution}>
          <SequenceWindowProvider>
            <SequenceWindowPlane x={80} y={45} width={480} height={240} time={2} />
            <CompositionTargets controls={controls} />
          </SequenceWindowProvider>
        </ReviewSequenceContext.Provider>
      )
    );
    expect(frameAt).toHaveBeenCalledWith(2);
    const cell = host.querySelector<HTMLButtonElement>('[data-review-window-plane] button')!;
    expect(cell.style.left).toBe('37.5%');
    expect(cell.style.width).toBe('25%');
    expect(cell.style.height).toBe('50%');
    expect(cell.querySelector('polygon')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
