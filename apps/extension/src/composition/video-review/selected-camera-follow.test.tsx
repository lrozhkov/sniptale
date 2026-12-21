// @vitest-environment jsdom
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import * as cursorProjection from '../../features/video/review/advanced/cursor-focus-path';
import { ReviewSelectedProperties } from './selected-properties';
import { ReviewZoomPreview } from './zoom-preview';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';

const preview = vi.hoisted(() => vi.fn());
const transient = vi.hoisted(() => ({ previewing: false }));
vi.mock('./zoom-preview', () => ({
  ReviewZoomPreview: (props: unknown) => {
    preview(props);
    return null;
  },
}));
vi.mock('./use-zoom-preview-source', () => ({ useZoomPreviewSource: () => null }));
vi.mock('./advanced-panels', () => ({
  ReviewAdvancedPanels: (props: {
    advanced: ReturnType<typeof createQuickEditAdvancedState>;
    zoomPreview(region: unknown, previewing?: boolean): unknown;
  }) => props.zoomPreview(props.advanced.zoom.regions[0], transient.previewing),
}));

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  preview.mockClear();
  transient.previewing = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { followCursor: true, playing: false },
  { followCursor: false, playing: false },
  { followCursor: undefined, playing: false },
  { followCursor: true, playing: true },
  { followCursor: true, playing: false, type: 'spotlight' },
  { followCursor: true, playing: false, type: 'border' },
  { followCursor: true, playing: true, type: 'link' },
  { followCursor: undefined, playing: false, previewing: true },
])(
  'maps the selected camera preview through edits and local policy $followCursor, playing=$playing',
  ({ followCursor, playing, type, previewing = false }) => {
    transient.previewing = previewing;
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks.zoom = true;
    advanced.zoom.enabled = true;
    advanced.cursorFocusPath = {
      version: 1,
      smoothing: 0.5,
      sensitivity: 0.5,
      mode: 'follow',
      gapPolicy: 'hold',
      segments: [],
    };
    advanced.cursorFocusPath.segments = [
      {
        id: 'path',
        binding: { kind: 'project' },
        start: 0,
        end: 8,
        keys: [
          {
            id: 'key',
            time: 1,
            x: 0.2,
            y: 0.3,
            anchor: 'manual',
            authored: true,
            interpolation: 'smooth',
          },
        ],
      },
    ];
    const region = {
      ...createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 2, endMax: 8 }),
      ...(followCursor === undefined ? {} : { followCursor }),
      ...(type === 'spotlight' ? { spotlight: createQuickEditSpotlight() } : {}),
      ...(type === 'border' ? { border: createQuickEditBorder() } : {}),
    };
    advanced.zoom.regions = [region];
    const props = {
      advanced,
      selection: { kind: type === 'link' ? 'zoom-link' : 'zoom', id: region.id },
      busy: false,
      resource: {
        file: null,
        telemetry: { cursorTrack: null, actionEvents: [], signals: [] },
        source: { duration: 8, width: 640, height: 360 },
        session: {
          getSnapshot: () => ({
            document: { edits: [{ id: 'speed', kind: 'speed', start: 0, end: 8, rate: 2 }] },
          }),
        },
      },
      editing: { exporter: { phase: 'idle', index: null } },
      zoom: {
        previewChanges: { read: () => null, subscribe: () => () => {} },
        previewRegion: (item: typeof region) => item,
        revision: () => 'revision',
        changeAtRevision: vi.fn(),
        previewAtRevision: vi.fn(),
      },
      ...(playing
        ? { playback: { camera: region.transform }, ...(type === 'link' ? {} : { focusTime: 1.5 }) }
        : {}),
      toSourceTime: (time: number) => time * 2,
    } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
    const resolvePath = vi.spyOn(cursorProjection, 'resolveReviewCursorFocusPath');
    const root = createRoot(document.createElement('div'));
    dispose = () => act(() => root.unmount());
    act(() => root.render(<ReviewSelectedProperties {...props} />));
    resolvePath.mockClear();
    act(() => root.render(<ReviewSelectedProperties {...props} />));
    expect(resolvePath).not.toHaveBeenCalled();
    const selected = preview.mock.lastCall![0] as ComponentProps<typeof ReviewZoomPreview>;
    expect(selected.previewing).toBe(previewing);
    expect(selected.cursorFollowing).toBe(
      type === 'spotlight' || type === 'border' ? false : (followCursor ?? true)
    );
    expect(selected.focus?.regions[0]?.cursorFocus?.path.mode).toBe(
      followCursor === false ? undefined : 'follow'
    );
    if (followCursor === false) expect(selected.focus?.regions[0]?.cursorFocus).toBeUndefined();
    else expect(selected.focus?.regions[0]?.cursorFocus?.timeMap?.[0]).toMatchObject({ rate: 2 });
    expect(selected.focus?.time).toBe(playing && type !== 'link' ? 1.5 : 1);
    expect(advanced.cursorFocusPath.mode).toBe('follow');
    preview.mockClear();
    act(() => root.render(<ReviewSelectedProperties {...props} selection={{ kind: 'none' }} />));
    expect(preview).not.toHaveBeenCalled();
  }
);

import { ReviewSequenceContext } from './use-sequence';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { linkSequenceContent } from '../../features/video/review/montage/links';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';

it('uses the portrait insertion at local time in the selected camera, including live transport', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const initial = sequenceFixture();
  const original = initial.sources[0]!;
  const source = {
    ...original,
    id: 'B',
    assetId: 'other',
    mediaId: 'media-B',
    width: 540,
    height: 960,
    duration: 4,
  };
  let n = 0;
  const sequence = editSequence(
    initial,
    { kind: 'insert', time: 6, trackId: 'screen', ripple: true, newTrack: false, source },
    () => String(++n)
  );
  const before = createQuickEditAdvancedState();
  const region = {
    ...createQuickEditZoomRegion({ id: 'B-only', at: 7, duration: 2, endMax: 16 }),
    timeDomain: 'result' as const,
  };
  const advanced = { ...before, zoom: { enabled: true, regions: [region] } };
  advanced.ui.mode = 'advanced';
  const file = new File([], 'B.webm');
  const read = vi.fn(async () => ({
    file,
    source,
    url: 'blob:B',
    history: async () => ({ telemetry: null, historyProject: null }),
    index: async (): Promise<never> => {
      throw Error('unnecessary index');
    },
  }));
  const mapped = linkSequenceContent(sequence, before, advanced);
  const execution = prepareSequenceExecution(mapped, original, { read }, advanced);
  const props = {
    advanced,
    selection: { kind: 'zoom', id: region.id },
    resource: {
      file: new File([], 'A.webm'),
      source: { ...original, duration: 16 },
      telemetry: null,
      session: { getSnapshot: () => ({ document: { edits: [], sequence: mapped } }) },
    },
    editing: { exporter: { phase: 'idle', index: null } },
    zoom: {
      selection: region.id,
      previewRegion: (item: typeof region) => item,
      revision: () => 'rev',
    },
    toSourceTime: (time: number) => time,
  } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
  const root = createRoot(document.createElement('div'));
  dispose = () => act(() => root.unmount());
  const render = async (time?: number) => {
    const playback =
      time === undefined
        ? undefined
        : {
            video: document.createElement('video'),
            camera: region.transform,
            source: { url: 'blob:A', time, seekRevision: 3 },
          };
    await act(async () =>
      root.render(
        <ReviewSequenceContext.Provider value={execution}>
          <ReviewSelectedProperties
            {...props}
            {...(time === undefined ? {} : { playback, focusTime: time })}
          />
        </ReviewSequenceContext.Provider>
      )
    );
    return preview.mock.lastCall![0] as ComponentProps<typeof ReviewZoomPreview>;
  };
  expect(await render()).toMatchObject({ source: { width: 540, height: 960 }, sourceTime: 2 });
  expect(await render(7.5)).toMatchObject({
    playback: { source: { url: 'blob:B', time: 1.5, seekRevision: 3 } },
  });
  expect(await render(7.8)).toMatchObject({
    playback: { source: { url: 'blob:B', time: expect.closeTo(1.8) } },
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]).toEqual(['B', expect.any(AbortSignal)]);
});
