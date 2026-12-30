// @vitest-environment jsdom
import { sequenceFocusSample } from './sequence-focus-preview';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { linkSequenceContent } from '../../features/video/review/montage/links';
import { spatialFocus, createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import type { LoadedReview } from './use-session';
import type { useReviewAdvanced } from './use-advanced';
import {
  useSequenceVisualPreview,
  useSequenceResource,
  ReviewSequenceContext,
} from './use-sequence';
import { SequencePoster } from './sequence-posters';
import { useSequenceWaveforms } from './sequence-waveform';
import { useSequenceStyles } from './use-sequence-styles';
import { useReviewSourceStyles } from './use-source-styles';

const decode = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/video-review/freeze-frame', () => ({ readReviewFreezeFrame: decode }));

function model() {
  const initial = sequenceFixture();
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  const state = {
    document: { sequence: initial, edits: [] },
    snapshot: { workspace: { source: initial.sources[0], advanced: { ui } } },
  };
  const release = vi.fn();
  const bind = vi.fn(() => ({ read: vi.fn(async () => ({ file: 'A' })), release }));
  const commitSequence = vi.fn();
  const loaded = {
    session: { getSnapshot: () => state, subscribe: () => () => {}, commitSequence },
    sequenceMedia: { bind },
    snapshot: state.snapshot,
    source: initial.sources[0],
  } as unknown as LoadedReview;
  return { loaded, bind, release, state, commitSequence };
}

it('resizes the preview without reopening the source or changing the clip crop', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const { loaded, state, bind, release } = model();
  const crop = { x: 0, y: 0, width: 1, height: 144 / 1080 };
  state.document.sequence.tracks[0]!.clips[0]!.framing = { crop };
  const advanced = createQuickEditAdvancedContent();
  let view!: ReturnType<typeof useSequenceResource>;
  function Screen() {
    view = useSequenceResource(loaded);
    return null;
  }
  const render = async (width: number, height: number) => {
    Object.assign(state.document, { advancedContent: { ...advanced, canvas: { width, height } } });
    await act(async () => root.render(<Screen />));
    expect(view.resource.source).toMatchObject({ width, height, duration: 12 });
    expect(view.montage!.canvas).toEqual({ width, height });
    const sample = view.montage!.projection.frameAt(1).layers[0]!;
    expect(sample.clip.framing?.crop).toEqual(crop);
    expect(sample.source).toMatchObject({ width: 1920, height: 1080 });
    await view.montage!.media.read(sample.source.id, new AbortController().signal);
  };
  try {
    await render(1920, 1080);
    const original = view.montage!.media;
    await render(1080, 1920);
    expect(view.montage!.media).toBe(original);
    await render(1920, 1080);
    expect(loaded.source).toMatchObject({ width: 1920, height: 1080 });
    expect(bind).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(release).toHaveBeenCalledOnce();
});

it('retains thumbnails and peak windows across mute and layout until file bytes change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe() {
        this.callback(
          [{ isIntersecting: true, intersectionRect: { width: 50 } } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      disconnect() {}
    }
  );
  const canvas = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ fillRect: vi.fn() } as unknown as CanvasRenderingContext2D);
  decode
    .mockReset()
    .mockImplementation((_file, _at, _duration, _signal, paint) =>
      paint({ displayWidth: 16, displayHeight: 9, draw: vi.fn() })
    );
  const { loaded, bind, release, state } = model();
  const host = document.createElement('div');
  const root = createRoot(host);
  const empty = new Map();
  let waveform: unknown;
  function Row() {
    const track = state.document.sequence.tracks[0]!;
    waveform = useSequenceWaveforms(empty, track, 12, false).get('original');
    return <SequencePoster clip={track.clips[0]!} />;
  }
  function Screen() {
    const { montage } = useSequenceResource(loaded);
    return (
      <ReviewSequenceContext.Provider value={montage}>
        <Row />
      </ReviewSequenceContext.Provider>
    );
  }
  const render = async () => act(async () => root.render(<Screen />));
  try {
    await render();
    const first = waveform;
    expect(first).toBeTruthy();
    expect(host.querySelector('canvas')?.hidden).toBe(false);
    const sequence = structuredClone(state.document.sequence);
    const track = sequence.tracks[0]!;
    state.document.sequence = {
      ...sequence,
      tracks: [{ ...track, audio: { ...track.audio, muted: true } }],
    };
    await render();
    expect.soft(waveform === first).toBe(true);
    state.document.sequence = {
      ...sequence,
      tracks: [{ ...track, position: { ...track.position, layout: { kind: 'window' } } }],
    };
    await render();
    expect.soft(waveform === first).toBe(true);
    expect.soft(decode).toHaveBeenCalledOnce();
    expect.soft(bind).toHaveBeenCalledOnce();
    expect.soft(release).not.toHaveBeenCalled();
    state.document.sequence = {
      ...sequence,
      sources: [{ ...sequence.sources[0]!, assetId: 'replacement' }],
    };
    await render();
    expect(waveform === first).toBe(false);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    canvas.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])(
  'keeps a style gesture pending until local admission settles (accepted=%s)',
  async (accepted) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    const { loaded, state, commitSequence } = model();
    const pending = Promise.withResolvers<void>();
    commitSequence.mockReturnValue(pending.promise);
    const fail = vi.fn();
    const track = {
      ...state.document.sequence.tracks[0]!,
      styles: [{ id: 'one', start: 2, end: 4, appearance: {} }],
    };
    state.document.sequence = { ...state.document.sequence, tracks: [track] };
    let move!: ReturnType<typeof useReviewSourceStyles>['moveOrResize'];
    function Screen() {
      const advanced = createQuickEditAdvancedState();
      advanced.ui.mode = 'advanced';
      const base = { advanced, readCurrentContent: () => advanced } as unknown as ReturnType<
        typeof useReviewAdvanced
      >;
      const { styleState } = useSequenceStyles(loaded.session, base, track, fail);
      move = useReviewSourceStyles({
        advancedState: styleState,
        advanced: styleState.advanced,
        session: loaded.session,
        backgroundImport: { pending: false, failed: false },
        sourceDuration: 12,
        edits: [],
        time: 1,
        selection: { kind: 'none' },
        canEdit: () => true,
      } as unknown as Parameters<typeof useReviewSourceStyles>[0]).moveOrResize;
      return null;
    }
    try {
      await act(async () => root.render(<Screen />));
      const done = vi.fn();
      const result = Promise.resolve(move('one', { start: 3, end: 5 }, 'move')).then(done);
      await Promise.resolve();
      expect(commitSequence).toHaveBeenCalledOnce();
      expect.soft(done).not.toHaveBeenCalled();
      if (accepted) pending.resolve();
      else pending.reject(new Error('stale'));
      await result;
      expect(done).toHaveBeenCalledWith(accepted);
      expect(fail).toHaveBeenCalledTimes(accepted ? 0 : 1);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it.each(['3D', 'shape', '3D deletion'])(
  'projects the pending edit (%s) and restores the saved interval on cancellation',
  (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { loaded, state } = model();
    state.snapshot.workspace.advanced.ui.tracks.zoom = true;
    const base = createQuickEditAdvancedContent();
    const camera = spatialFocus(createQuickEditZoomRegion({ id: 'turn', at: 2, duration: 2 }));
    state.snapshot.workspace.advanced.ui.tracks.annotationEffects = true;
    const shape = createReviewRectangle(2, 4, 0);
    const content = {
      ...base,
      zoom: { enabled: true, regions: [camera] },
      annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
    };
    const track = state.document.sequence.tracks[0]!;
    Object.assign(state.document, {
      advancedContent: content,
      sequence: linkSequenceContent(
        { ...state.document.sequence, tracks: [track, { ...track, id: 'B', clips: [] }] },
        base,
        content,
        track.id
      ),
    });
    const moved = { ...content.zoom, regions: [{ ...camera, start: 6, end: 8 }] };
    const graphics = { ...content.annotationEffects, shapeClips: [{ ...shape, start: 6, end: 8 }] };
    const root = createRoot(document.createElement('div'));
    let intervals: number[] = [];
    function Camera({ pending }: { pending: boolean }) {
      const preview = useSequenceVisualPreview(
        pending && kind === '3D deletion'
          ? { ...content.zoom, regions: [] }
          : pending && kind === '3D'
            ? moved
            : undefined,
        pending && kind === 'shape' ? graphics : undefined
      )!;
      intervals = [3, 7].filter((t) =>
        preview.projection
          .frameAt(t)
          .layers.some((layer) =>
            layer.bindings.some(
              (binding) => binding.owner.id === (kind === 'shape' ? shape.id : camera.id)
            )
          )
      );
      return null;
    }
    function Screen({ pending }: { pending: boolean }) {
      const { montage } = useSequenceResource(loaded);
      return (
        <ReviewSequenceContext.Provider value={montage}>
          <Camera pending={pending} />
        </ReviewSequenceContext.Provider>
      );
    }
    try {
      act(() => root.render(<Screen pending />));
      expect(intervals).toEqual(kind === '3D deletion' ? [] : [7]);
      act(() => root.render(<Screen pending={false} />));
      expect(intervals).toEqual([3]);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it('previews a new 3D region only on its captured video before autosave', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { loaded, state } = model();
  state.snapshot.workspace.advanced.ui.tracks.zoom = true;
  const first = state.document.sequence.tracks[0]!;
  const second = {
    ...first,
    id: 'B',
    clips: [{ ...first.clips[0]!, id: 'clip-B', occurrenceId: 'second' }],
  };
  state.document.sequence = { ...state.document.sequence, tracks: [first, second] };
  Object.assign(state.document, { advancedContent: createQuickEditAdvancedContent() });
  const region = spatialFocus(createQuickEditZoomRegion({ id: 'turn', at: 2, duration: 2 }));
  const zoom = { enabled: true, regions: [region] };
  const owners = new Map([[region.id, second.id]]);
  let layers: string[] = [];
  let miniClip: string | undefined;
  function Camera({ pending }: { pending: boolean }) {
    const preview = useSequenceVisualPreview(
      pending ? zoom : undefined,
      undefined,
      pending ? owners : undefined
    )!;
    miniClip = sequenceFocusSample(preview, region, 3, false)?.sample.clip.id;
    layers = preview.projection
      .frameAt(3)
      .layers.filter((layer) => layer.bindings.some((entry) => entry.owner.id === region.id))
      .map((layer) => layer.trackId);
    return null;
  }
  function Screen({ pending }: { pending: boolean }) {
    const { montage } = useSequenceResource(loaded);
    return (
      <ReviewSequenceContext.Provider value={montage}>
        <Camera pending={pending} />
      </ReviewSequenceContext.Provider>
    );
  }
  const root = createRoot(document.createElement('div'));
  try {
    act(() => root.render(<Screen pending />));
    expect(layers).toEqual(['B']);
    expect(miniClip).toBe('clip-B');
    act(() => root.render(<Screen pending={false} />));
    expect(layers).toEqual([]);
    expect(second.clips[0]?.bindings).toBeUndefined();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
