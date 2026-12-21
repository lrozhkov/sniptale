// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as scenePlans from '../../features/video/review/advanced/scene';
import { ReviewZoomPreview } from './zoom-preview';
import { usePreparedZoomCamera, type ZoomPreviewProps } from './zoom-preview-camera';
import type { ZoomPreviewFrame } from './use-zoom-preview-source';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const background = createQuickEditAdvancedState().background;

const region = (overrides?: Partial<QuickEditZoomRegion>): QuickEditZoomRegion => ({
  id: 'zoom-1',
  start: 2,
  end: 4,
  transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
  ...overrides,
});

const frame: ZoomPreviewFrame = {
  image: document.createElement('canvas'),
  width: 640,
  height: 360,
};

function renderPreview(args: {
  cursorFollowing?: boolean;
  focus?: ComponentProps<typeof ReviewZoomPreview>['focus'];
  region?: QuickEditZoomRegion;
  spatialEdit?: ComponentProps<typeof ReviewZoomPreview>['spatialEdit'];
  sourceTime?: number | null;
  loadFrame?: (sourceTime: number, signal: AbortSignal) => Promise<ZoomPreviewFrame>;
  onInteract?: (time: number) => void;
  onChange?: (patch: QuickEditZoomRegionPatch) => void;
  onPreview?: (patch: QuickEditZoomRegionPatch | null) => void;
}) {
  const onChange = args.onChange ?? vi.fn();
  const loadFrame = args.loadFrame === undefined ? vi.fn(async () => frame) : vi.fn(args.loadFrame);
  act(() => {
    root.render(
      <ReviewZoomPreview
        region={args.region ?? region()}
        focus={args.focus}
        cursorFollowing={args.cursorFollowing ?? false}
        {...(args.spatialEdit ? { spatialEdit: args.spatialEdit } : {})}
        background={background}
        source={{ width: 640, height: 360 }}
        sourceTime={args.sourceTime === undefined ? 3 : args.sourceTime}
        loadFrame={loadFrame}
        onInteract={args.onInteract}
        onChange={onChange}
        onPreview={args.onPreview}
      />
    );
  });
  const section = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomPreview"]')!;
  const canvas = () => host.querySelector<HTMLCanvasElement>('canvas')!;
  return { onChange, loadFrame, section, canvas };
}

it('keeps one loading delay across camera preparation and frame decoding', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
  const authored = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const request = Promise.withResolvers<ZoomPreviewFrame>();
  const view = renderPreview({
    region: authored,
    focus: { regions: [authored], time: 3 },
    loadFrame: () => request.promise,
  });
  const preview = view.section();
  const spinner = () =>
    preview.querySelector('[data-ui="gallery.videoReview.previewLoadingOverlay"]');
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(view.loadFrame).not.toHaveBeenCalled();
  expect(spinner()).toBeNull();
  await act(async () => {
    const current = [...ticks.values()];
    ticks.clear();
    current.forEach((callback) => callback(150));
    await vi.advanceTimersByTimeAsync(99);
  });
  expect(view.loadFrame).toHaveBeenCalledOnce();
  expect(view.section()).toBe(preview);
  expect(spinner()).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(spinner()).not.toBeNull();
  await act(async () => request.resolve(frame));
  expect(preview.dataset['status']).toBe('ready');
  expect(spinner()).toBeNull();
});

it('admits only the latest follow-camera plan after the inspector has a paint opportunity', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let tickId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++tickId, callback);
    return tickId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => ticks.delete(id));
  const plan = vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
  const authored = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const loadFrame = vi.fn(async () => frame);
  const show = (current: QuickEditZoomRegion) =>
    act(() =>
      root.render(
        <ReviewZoomPreview
          region={current}
          focus={{ regions: [current], time: 3 }}
          background={background}
          source={{ width: 640, height: 360 }}
          sourceTime={3}
          loadFrame={loadFrame}
          onChange={vi.fn()}
        />
      )
    );
  show(authored);
  expect(plan).not.toHaveBeenCalled();
  const latest = { ...authored, transform: { ...authored.transform, scale: 1.3 } };
  show(latest);
  act(() => {
    const current = [...ticks.values()];
    ticks.clear();
    current.forEach((callback) => callback(0));
  });
  expect(plan).not.toHaveBeenCalled();
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(plan).toHaveBeenCalled();
  expect(plan.mock.calls.every((call) => call[1] === latest)).toBe(true);
  expect(
    host.querySelector('[data-ui="gallery.videoReview.zoomPreview"]')?.getAttribute('data-status')
  ).toBe('ready');
});

it('retains the completed follow preview disabled until another selection is admitted', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const plan = vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
  const first = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const loadFrame = vi.fn(async () => frame);
  const change = vi.fn();
  const show = (selected: QuickEditZoomRegion) =>
    act(() =>
      root.render(
        <ReviewZoomPreview
          region={selected}
          focus={{ regions: [selected], time: 3 }}
          background={background}
          source={{ width: 640, height: 360 }}
          sourceTime={3}
          loadFrame={loadFrame}
          onChange={(patch) => change(selected.id, patch)}
        />
      )
    );
  const admit = async () => {
    act(() => {
      const current = [...ticks.values()];
      ticks.clear();
      current.forEach((callback) => callback(0));
    });
    await act(async () => vi.runOnlyPendingTimersAsync());
  };
  show(first);
  await admit();
  const canvas = host.querySelector('canvas');
  expect(canvas).not.toBeNull();
  const calls = plan.mock.calls.length;
  show({ ...first, transform: { ...first.transform, scale: 1.7 } });
  expect(plan).toHaveBeenCalledTimes(calls);
  expect(host.querySelector('canvas')).toBe(canvas);
  expect(canvas?.getAttribute('tabindex')).toBe('-1');
  await admit();
  expect(host.querySelector('canvas')).toBe(canvas);
  expect(loadFrame).toHaveBeenCalledOnce();
  show({ ...first, id: 'other-selection' });
  expect(host.querySelector('canvas')).toBe(canvas);
  expect(canvas?.getAttribute('tabindex')).toBe('-1');
  act(() =>
    canvas?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(change).not.toHaveBeenCalled();
  await admit();
  expect(host.querySelector('canvas')).not.toBe(canvas);
  expect(host.querySelector('canvas')).not.toBeNull();
  act(() =>
    host
      .querySelector('canvas')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0]).toBe('other-selection');
});

it('cancels follow planning before admission when its preview unmounts', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const plan = vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
  const selected = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  renderPreview({ region: selected, focus: { regions: [selected], time: 3 } });
  expect(plan).not.toHaveBeenCalled();
  act(() => {
    const current = [...ticks.values()];
    ticks.clear();
    current.forEach((callback) => callback(0));
  });
  act(() => root.render(null));
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(plan).not.toHaveBeenCalled();
  expect(host.childElementCount).toBe(0);
});

it('reports a failed admitted plan and retries without authoring a camera change', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const plan = vi
    .spyOn(scenePlans, 'resolveReviewSceneCameraPlan')
    .mockImplementationOnce(() => {
      throw new Error('Plan unavailable');
    })
    .mockReturnValue(null);
  const selected = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const view = renderPreview({ region: selected, focus: { regions: [selected], time: 3 } });
  const admit = async () => {
    act(() => {
      const current = [...ticks.values()];
      ticks.clear();
      current.forEach((callback) => callback(0));
    });
    await act(async () => vi.runOnlyPendingTimersAsync());
  };
  await admit();
  expect(view.section().getAttribute('data-status')).toBe('failed');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(plan).toHaveBeenCalledOnce();
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  expect(plan).toHaveBeenCalledOnce();
  await admit();
  expect(view.section().getAttribute('data-status')).toBe('ready');
  expect(view.onChange).not.toHaveBeenCalled();
});

it('retains the completed follow plan throughout numeric drafts and prepares only the released value', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const plan = vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
  const authored = region({
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const loadFrame = vi.fn(async () => frame);
  const change = vi.fn();
  const show = (value: QuickEditZoomRegion, previewing: boolean) =>
    act(() =>
      root.render(
        <>
          <output>{value.transform.scale}</output>
          <ReviewZoomPreview
            region={value}
            cursorFollowing
            previewing={previewing}
            focus={{ regions: [value], time: 3 }}
            background={background}
            source={{ width: 640, height: 360 }}
            sourceTime={3}
            loadFrame={loadFrame}
            onChange={change}
          />
        </>
      )
    );
  const admit = async () => {
    act(() => {
      const current = [...ticks.values()];
      ticks.clear();
      current.forEach((callback) => callback(0));
    });
    await act(async () => vi.runOnlyPendingTimersAsync());
  };
  show(authored, false);
  await admit();
  const canvas = host.querySelector('canvas');
  const initialPlans = plan.mock.calls.length;
  expect(initialPlans).toBeGreaterThan(0);
  let latest = authored;
  for (const scale of [1.1, 1.2, 1.3]) {
    latest = { ...authored, transform: { ...authored.transform, scale } };
    show(latest, true);
    expect(host.querySelector('output')?.textContent).toBe(String(scale));
    await admit();
    expect(plan).toHaveBeenCalledTimes(initialPlans);
    expect(host.querySelector('canvas')).toBe(canvas);
  }
  show(latest, false);
  expect(plan).toHaveBeenCalledTimes(initialPlans);
  await admit();
  expect(plan.mock.calls.slice(initialPlans).every((call) => call[1] === latest)).toBe(true);
  expect(plan.mock.calls.length).toBeGreaterThan(initialPlans);
  expect(change).not.toHaveBeenCalled();
});

it('admits simple selection lifetimes after paint, keeps only latest props, and isolates source changes', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const crop = vi.spyOn(scenePlans, 'quickEditCropCamera');
  const loadFrame = vi.fn(async () => frame);
  let current: ReturnType<typeof usePreparedZoomCamera>;
  function Probe(props: ZoomPreviewProps) {
    current = usePreparedZoomCamera(props);
    return null;
  }
  const show = (selected: QuickEditZoomRegion, loader = loadFrame, width = 640) =>
    act(() =>
      root.render(
        <Probe
          region={selected}
          background={background}
          source={{ width, height: 360 }}
          sourceTime={3}
          loadFrame={loader}
          onChange={vi.fn()}
        />
      )
    );
  const paint = () =>
    act(() => {
      const callbacks = [...ticks.values()];
      ticks.clear();
      callbacks.forEach((callback) => callback(0));
    });
  const admit = async () => {
    paint();
    await act(async () => vi.runOnlyPendingTimersAsync());
  };
  const first = region();
  show(first);
  expect(current!.value).toBeNull();
  expect(crop).not.toHaveBeenCalled();
  paint();
  expect(crop).not.toHaveBeenCalled();
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(current!.value?.snapshot.region).toBe(first);
  const admitted = current!.value;
  const calls = crop.mock.calls.length;
  show(region({ id: 'superseded' }));
  const latest = region({ id: 'latest', transform: { ...first.transform, scale: 1.4 } });
  show(latest);
  expect(current!.value?.snapshot).toBe(admitted?.snapshot);
  expect(current!.pending).toBe(true);
  expect(crop).toHaveBeenCalledTimes(calls);
  await admit();
  expect(current!.value?.snapshot.region).toBe(latest);
  const edited = { ...latest, transform: { ...latest.transform, scale: 1.6 } };
  show(edited);
  expect(current!.pending).toBe(false);
  expect(current!.value?.snapshot.region).toBe(edited);
  const failedSelection = { ...edited, id: 'failed-selection' };
  crop.mockImplementationOnce(() => {
    throw new Error('Current preview unavailable');
  });
  show(failedSelection);
  await admit();
  expect(current!.failed).toBe(true);
  expect(current!.pending).toBe(true);
  expect(current!.value?.snapshot.region.id).toBe('latest');
  act(() => current!.retry());
  await admit();
  expect(current!.failed).toBe(false);
  expect(current!.value?.snapshot.region).toBe(failedSelection);
  show(edited, loadFrame, 800);
  expect(current!.value).toBeNull();
  await admit();
  expect(current!.value?.snapshot.source.width).toBe(800);
  const replacement = vi.fn(async () => frame);
  show(edited, replacement, 800);
  expect(current!.value).toBeNull();
  const beforeCancel = crop.mock.calls.length;
  paint();
  act(() => root.render(null));
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(crop).toHaveBeenCalledTimes(beforeCancel);
});

it('keeps a manual zoom draft interactive beside an automatic 3D camera', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const automatic = region({
    id: 'automatic-3d',
    start: 6,
    end: 8,
    effect: '3d',
    cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.6 },
    cursorFocus: {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [],
      },
    },
  });
  const loadFrame = vi.fn(async () => frame);
  let current: ReturnType<typeof usePreparedZoomCamera>;
  function Probe(props: ZoomPreviewProps) {
    current = usePreparedZoomCamera(props);
    return null;
  }
  const show = (selected: QuickEditZoomRegion) =>
    act(() =>
      root.render(
        <Probe
          region={selected}
          focus={{ regions: [selected, automatic], time: 3 }}
          cursorFollowing={false}
          previewing
          background={background}
          source={{ width: 640, height: 360 }}
          sourceTime={3}
          loadFrame={loadFrame}
          onChange={vi.fn()}
        />
      )
    );
  const selected = region();
  show(selected);
  act(() => {
    const callbacks = [...ticks.values()];
    ticks.clear();
    callbacks.forEach((callback) => callback(0));
  });
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(current!.pending).toBe(false);
  const edited = { ...selected, transform: { ...selected.transform, centerX: 0.7 } };
  show(edited);
  expect(current!.pending).toBe(false);
  expect(current!.value?.snapshot.region).toBe(edited);
  expect(current!.value?.camera.centerX).toBeCloseTo(0.7);
});

it('uses the selected Zoom pose for paused preview and preserves live playback', async () => {
  vi.useFakeTimers();
  const ticks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => ticks.delete(key));
  const loadFrame = vi.fn(async () => frame);
  let current: ReturnType<typeof usePreparedZoomCamera>;
  function Probe(props: ZoomPreviewProps) {
    current = usePreparedZoomCamera(props);
    return null;
  }
  const keyedRegion = (
    k2Transform: QuickEditZoomRegion['transform'],
    materializedTransform?: QuickEditZoomRegion['transform']
  ): QuickEditZoomRegion =>
    region({
      transform: materializedTransform ?? { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      keys: [
        {
          id: 'k1',
          at: 0.25,
          family: 'zoom',
          transition: 'linear',
          transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
        },
        {
          id: 'k2',
          at: 0.75,
          family: 'zoom',
          transform: k2Transform,
        },
      ],
    });
  const show = (args: {
    selected: QuickEditZoomRegion;
    effective: QuickEditZoomRegion;
    selectedKeyId?: string | undefined;
    time: number;
    playback?: ZoomPreviewProps['playback'];
  }) =>
    act(() =>
      root.render(
        <Probe
          region={args.selected}
          selectedKeyId={args.selectedKeyId}
          focus={{ regions: [args.effective], time: args.time }}
          playback={args.playback}
          background={background}
          source={{ width: 640, height: 360 }}
          sourceTime={args.time}
          loadFrame={loadFrame}
          onChange={vi.fn()}
        />
      )
    );
  const baselineEffective = keyedRegion({ scale: 1.5, centerX: 0.5, centerY: 0.5 });
  const draftPose = { scale: 2.4, centerX: 0.35, centerY: 0.45 };
  const draftSelected = keyedRegion(draftPose, draftPose);
  show({
    selected: draftSelected,
    effective: baselineEffective,
    selectedKeyId: 'k2',
    time: 2.5,
  });
  act(() => {
    const callbacks = [...ticks.values()];
    ticks.clear();
    callbacks.forEach((callback) => callback(0));
  });
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(current!.pending).toBe(false);
  expect(current!.value?.camera).toMatchObject(draftPose);

  const committedPose = { scale: 2.2, centerX: 0.3, centerY: 0.4 };
  const committedEffective = keyedRegion(committedPose);
  const committedSelected = keyedRegion(committedPose, committedPose);
  show({
    selected: committedSelected,
    effective: committedEffective,
    selectedKeyId: 'k2',
    time: 2.5,
  });
  expect(current!.pending).toBe(false);
  expect(current!.value?.camera).toMatchObject(committedPose);

  show({
    selected: committedEffective,
    effective: committedEffective,
    selectedKeyId: undefined,
    time: 3,
  });
  expect(current!.pending).toBe(false);
  expect(current!.value?.camera.scale).toBeCloseTo(1.85);
  expect(current!.value?.camera.centerX).toBeCloseTo((0.25 + 0.16) / 2 / 1.85 + 0.5 / 1.85);

  const playbackCamera = { scale: 1.9, centerX: 0.6, centerY: 0.4 };
  show({
    selected: committedSelected,
    effective: committedEffective,
    selectedKeyId: 'k2',
    time: 2.5,
    playback: { video: document.createElement('video'), camera: playbackCamera },
  });
  expect(current!.value?.camera).toEqual(playbackCamera);
});
