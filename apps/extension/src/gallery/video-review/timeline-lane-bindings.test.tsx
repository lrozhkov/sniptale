// @vitest-environment jsdom
import { DEFAULT_CAMERA_SPLIT_FRAMING } from '../../features/video/project/camera/split';
import { act, startTransition, Suspense, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { ReviewZoomLane, ReviewAudioLane } from './timeline-lane-bindings';
import type { ReviewZoomTrack } from './zoom-track';
import type { ReviewAudioTrack } from './audio-track';
import { ReviewWebcamTrack } from './webcam-track';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewTimelineMagnets } from './timeline-magnets';
import {
  createQuickEditWebcam,
  moveQuickEditWebcamPosition,
  type QuickEditWebcam,
} from '../../features/video/review/advanced/webcam';
import type { ReviewEdit } from '../../features/video/review/types';
import { createTrackProjection } from './track-projection';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: vi.fn((key: string) => key),
}));

const observed = vi.hoisted(() => ({ zoom: vi.fn(), audio: vi.fn() }));
vi.mock('./zoom-track', () => ({
  ReviewZoomTrack: (props: ComponentProps<typeof ReviewZoomTrack>) => {
    observed.zoom(props);
    return (
      <>
        <button onClick={props.onToggleEnabled}>Toggle</button>
        <button onClick={() => props.onLink?.('first', 'next')}>Link</button>
        <button onClick={() => props.onSelectLink?.('first')}>Inspect link</button>
      </>
    );
  },
}));
vi.mock('./audio-track', () => ({
  ReviewAudioTrack: (props: ComponentProps<typeof ReviewAudioTrack>) => {
    observed.audio(props);
    return (
      <>
        <button onClick={() => props.onSelect('music')}>Select audio</button>
        <button onClick={() => props.onMoveClip('music', 'music', 1.5)}>Move audio</button>
        <button onClick={() => props.onTrimClip('music', 'music', 'end', 2)}>Trim audio</button>
      </>
    );
  },
}));

it.each([false, true])(
  'zoom result-time actions share admitted history commands, direct=%s',
  async (direct) => {
    const host = document.createElement('div'),
      root = createRoot(host);
    const commands = { toggleEnabled: vi.fn(), change: vi.fn(), setLinkSelection: vi.fn() };
    let allowed = false;
    const props = {
      compact: false,
      advanced: createQuickEditAdvancedState(),
      resultDuration: 2,
      outputTime: 1,
      edits: [],
      zoom: commands,
      toOutputTime: (source: number) => source / 2,
      ...(!direct
        ? {
            beforeAction: (action: () => void) => {
              if (allowed) action();
            },
          }
        : {}),
    } as unknown as ComponentProps<typeof ReviewZoomLane>;
    const click = async (label: string) =>
      act(async () =>
        [...host.querySelectorAll('button')].find((node) => node.textContent === label)!.click()
      );
    try {
      await act(async () => root.render(<ReviewZoomLane {...props} />));
      const emptyLane = observed.zoom.mock.lastCall![0] as ComponentProps<typeof ReviewZoomTrack>;
      expect([emptyLane.duration, emptyLane.time, emptyLane.toOutputTime!(4)]).toEqual([
        2,
        null,
        2,
      ]);
      const populated: ComponentProps<typeof ReviewZoomLane> = {
        ...props,
        advanced: {
          ...props.advanced,
          zoom: {
            ...props.advanced.zoom,
            regions: [createQuickEditZoomRegion({ id: 'first', at: 0.25, duration: 1, endMax: 2 })],
          },
        },
      };
      await act(async () => root.render(<ReviewZoomLane {...populated} />));
      const lane = observed.zoom.mock.lastCall![0] as ComponentProps<typeof ReviewZoomTrack>;
      expect([lane.duration, lane.time, lane.toOutputTime!(4)]).toEqual([2, 1, 2]);
      for (const label of ['Toggle', 'Link', 'Inspect link']) await click(label);
      expect(commands.toggleEnabled).toHaveBeenCalledTimes(direct ? 1 : 0);
      if (!direct) {
        expect(commands.change).not.toHaveBeenCalled();
        expect(commands.setLinkSelection).not.toHaveBeenCalled();
        allowed = true;
        for (const label of ['Toggle', 'Link', 'Inspect link']) await click(label);
      }
      expect(commands.change).toHaveBeenCalledWith('first', { linkTo: 'next' });
      expect(commands.setLinkSelection).toHaveBeenCalledWith('first');
    } finally {
      await act(async () => root.unmount());
    }
  }
);

it('audio edits retain their result-time values and the existing lane mutation owner', async () => {
  const host = document.createElement('div'),
    root = createRoot(host);
  const audio = {
    assets: new Map(),
    selectedId: null,
    setSelectedId: vi.fn(),
    moveClip: vi.fn(),
    trimClip: vi.fn(),
    patchClip: vi.fn(),
    setOriginal: vi.fn(),
    toggleLaneMute: vi.fn(),
  };
  const state = createQuickEditAdvancedState().audio;
  const props = {
    audio,
    audioState: state,
    resultDuration: 3,
    edits: [],
    snapTimes: [0, 1, 3],
    busy: false,
    hasOriginalAudio: true,
    showAddedAudio: true,
    onOriginalRange: vi.fn(),
    onSelectSpeed: vi.fn(),
    onImportFile: vi.fn(),
    onRecordVoiceover: vi.fn(),
    selectedEditId: undefined,
  } as unknown as ComponentProps<typeof ReviewAudioLane>;
  try {
    await act(async () => root.render(<ReviewAudioLane {...props} />));
    const lane = observed.audio.mock.lastCall![0] as ComponentProps<typeof ReviewAudioTrack>;
    expect(lane.duration).toBe(3);
    expect(lane.audio).toBe(state);
    expect(lane.originalEditor).toBe(audio);
    for (const button of host.querySelectorAll<HTMLButtonElement>('button'))
      await act(async () => button.click());
    expect(audio.setSelectedId).toHaveBeenCalledWith('music');
    expect(audio.moveClip).toHaveBeenCalledWith('music', 'music', 1.5);
    expect(audio.trimClip).toHaveBeenCalledWith('music', 'music', 'end', 2);

    const clip = {
      id: 'music',
      assetId: 'asset',
      timeDomain: 'result' as const,
      timelineStart: 1.5,
      duration: 1.25,
      sourceOffset: 0.25,
      volume: 0.5,
      muted: false,
      fadeIn: 0.1,
      fadeOut: 0.2,
    };
    lane.onPlaceHeldClip!('music', clip);
    expect(audio.patchClip).not.toHaveBeenCalled();

    const freezePlacement = [{ start: 1.5, end: 2.75, offset: 0, rate: 1 }];
    lane.onPlaceHeldClip!('music', { ...clip, freezePlacement });
    expect(audio.patchClip).toHaveBeenCalledExactlyOnceWith('music', clip.id, {
      timelineStart: 1.5,
      duration: 1.25,
      sourceOffset: 0.25,
      fadeIn: 0.1,
      fadeOut: 0.2,
      freezePlacement,
    });
  } finally {
    await act(async () => root.unmount());
  }
});

// The real webcam track is used here; other lane adapters retain their isolated mocks above.
type WebcamTrackEditor = ComponentProps<typeof ReviewWebcamTrack>['editor'];

function webcamTrackEditor(
  camera: QuickEditWebcam,
  selection: WebcamTrackEditor['selection'],
  callbacks: Pick<
    WebcamTrackEditor,
    'toggle' | 'select' | 'navigate' | 'resizeHidden' | 'movePosition'
  >,
  allowed: boolean
): WebcamTrackEditor {
  return {
    ...callbacks,
    camera,
    selection,
    time: 3,
    sourceTime: 3,
    duration: 12,
    pending: false,
    failed: false,
    candidate: null,
    available: true,
    retry: vi.fn(async () => {}),
    resourceAttempt: 0,
    selectedPosition: undefined,
    hidden: undefined,
    placement: camera.placement,
    cropPlacement: camera.placement,
    splitFraming: DEFAULT_CAMERA_SPLIT_FRAMING,
    previewSource: undefined,
    playing: false,
    setSplitRatio: vi.fn(),
    setScreenPan: vi.fn(),
    screenBehavior: undefined,
    split: null,
    scene: { width: 160, height: 90 },
    crop: {
      zoom: camera.appearance.zoom,
      panX: camera.appearance.panX,
      panY: camera.appearance.panY,
    },
    hideRange: null,
    addPositionTime: 3,
    addHidden: vi.fn(),
    setScreenBehavior: vi.fn(),
    setCrop: vi.fn(),
    setPositionTransition: vi.fn(),
    selectVisible: vi.fn(),
    patch: vi.fn(),
    place: vi.fn(),
    setSplit: vi.fn(),
    addPosition: vi.fn(),
    canHide: () => allowed,
    canResizeHidden: () => allowed,
    hide: vi.fn(),
    remove: vi.fn(),
  };
}

it('keeps actual webcam presentation stable while committed commands and visual invalidation stay live', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const scene = { width: 160, height: 90 };
  const camera = createQuickEditWebcam('camera', scene, scene);
  camera.hiddenRanges = [{ id: 'hidden', start: 2, end: 3 }];
  camera.positions = [
    {
      id: 'anchor',
      time: 5,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  const projection = createTrackProjection(12, []);
  const projected = vi.spyOn(projection.display, 'sourceToDisplay');
  const first = {
    toggle: vi.fn(async () => {}),
    select: vi.fn(),
    navigate: vi.fn(),
    resizeHidden: vi.fn(),
    movePosition: vi.fn(),
  };
  const latest = {
    toggle: vi.fn(async () => {}),
    select: vi.fn(),
    navigate: vi.fn(),
    resizeHidden: vi.fn(),
    movePosition: vi.fn(),
  };
  const abandoned = {
    toggle: vi.fn(async () => {}),
    select: vi.fn(),
    navigate: vi.fn(),
    resizeHidden: vi.fn(),
    movePosition: vi.fn(),
  };
  const suspended = vi.fn();
  const never = new Promise<void>(() => {});
  function Suspend(): never {
    suspended();
    throw never;
  }
  function Probe({
    callbacks,
    selection = { kind: 'none' },
    data = camera,
    map = projection,
    allowed = true,
    suspend = false,
    liveTime = 3,
  }: {
    callbacks: typeof first;
    selection?: WebcamTrackEditor['selection'];
    data?: QuickEditWebcam;
    map?: typeof projection;
    allowed?: boolean;
    suspend?: boolean;
    liveTime?: number;
  }) {
    const editor = {
      ...webcamTrackEditor(data, selection, callbacks, allowed),
      time: liveTime,
      sourceTime: liveTime,
    };
    return (
      <>
        <ReviewWebcamTrack editor={editor} projection={map} beforeAction={(action) => action()} />
        {suspend && <Suspend />}
      </>
    );
  }
  const render = (props: ComponentProps<typeof Probe>) =>
    act(() =>
      root.render(
        <Suspense fallback={null}>
          <Probe {...props} />
        </Suspense>
      )
    );
  const toggle = () =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.webcamApply"]')!;
  const hidden = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.webcamHiddenMarker"]')!;
  const selectHidden = () =>
    act(() => hidden().querySelector<HTMLButtonElement>('button')!.click());
  const position = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.webcamPosition"]')!;
  const end = () => hidden().querySelector<HTMLButtonElement>('[data-edge="end"]')!;
  try {
    render({ callbacks: first, selection: { kind: 'zoom', id: 'first-focus' } });
    expect(projected).toHaveBeenCalled();
    projected.mockClear();
    vi.mocked(translate).mockClear();
    render({ callbacks: latest, selection: { kind: 'zoom', id: 'next-focus' }, liveTime: 8 });
    expect(projected).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();
    act(() => toggle().click());
    selectHidden();
    act(() => position().click());
    expect(latest.navigate).toHaveBeenCalledWith('anchor');
    expect(latest.toggle).toHaveBeenCalledOnce();
    expect(latest.select).toHaveBeenCalledWith({ kind: 'webcam-hidden', id: 'hidden' }, undefined);
    expect(first.toggle).not.toHaveBeenCalled();
    expect(first.select).not.toHaveBeenCalled();
    expect(first.navigate).not.toHaveBeenCalled();
    act(() =>
      startTransition(() =>
        root.render(
          <Suspense fallback={null}>
            <Probe callbacks={abandoned} suspend />
          </Suspense>
        )
      )
    );
    expect(suspended).toHaveBeenCalled();
    act(() => toggle().click());
    selectHidden();
    expect(latest.toggle).toHaveBeenCalledTimes(2);
    expect(abandoned.toggle).not.toHaveBeenCalled();
    expect(abandoned.select).not.toHaveBeenCalled();
    render({
      callbacks: latest,
      selection: { kind: 'webcam-position', id: 'anchor' },
      allowed: false,
    });
    expect(position().getAttribute('aria-pressed')).toBe('true');
    expect(end().disabled).toBe(true);
    const changed = {
      ...camera,
      enabled: false,
      hiddenRanges: [{ id: 'hidden', start: 3, end: 4 }],
    };
    render({
      callbacks: latest,
      data: changed,
      selection: { kind: 'webcam-hidden', id: 'hidden' },
    });
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(hidden().dataset['reviewSnapStart']).toBe('3');
    expect(hidden().className).toContain('review-timeline-item-selected');
    expect(end().disabled).toBe(false);
    const map = createTrackProjection(12, [
      { id: 'cut', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    ]);
    render({ callbacks: latest, data: changed, map });
    expect(hidden().dataset['reviewSnapStart']).toBe(String(map.display.sourceToDisplay(3)));
    expect(position().dataset['reviewSnapStart']).toBe(String(map.display.sourceToDisplay(5)));
    act(() =>
      end().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
    );
    expect(latest.resizeHidden).toHaveBeenCalledWith('hidden', {
      start: 3,
      end: map.display.displayToSource(map.display.sourceToDisplay(4, 'end') + 1 / 30),
    });
    act(() =>
      position().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
    );
    expect(latest.movePosition).toHaveBeenCalledWith(
      'anchor',
      map.display.displayToSource(map.display.sourceToDisplay(5) + 0.1)
    );
  } finally {
    act(() => root.unmount());
    projected.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each([
  'plain',
  'freeze',
  'cut',
  'fractional cut',
  'fractional neighbor',
  'speed seam',
  'speed next to cut',
])('commits the displayed webcam magnet on a %s timeline', (mode) => {
  const freeze = mode === 'freeze';
  const fractional = mode === 'fractional cut';
  const fractionalNeighbor = mode === 'fractional neighbor';
  const cut = mode === 'cut' || fractional || fractionalNeighbor;
  const cutStart = fractional ? 3.0004 : fractionalNeighbor ? 3.0002 : 3;
  const adjacentEdits = mode === 'speed next to cut';
  const speed = mode === 'speed seam';
  const speedEnd = adjacentEdits ? 49 / 30 : 92 / 30;
  const editStart = adjacentEdits ? speedEnd : speed ? 1 : cutStart;
  const editEnd = adjacentEdits ? 74 / 30 : speed ? speedEnd : 5;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const scene = { width: 160, height: 90 };
  const camera = createQuickEditWebcam('camera', scene, scene);
  camera.timeDomain = 'result';
  camera.hiddenRanges = [{ id: 'hide', start: cut ? 2 : 7, end: cut ? cutStart : 8 }];
  camera.positions = [
    {
      id: 'anchor',
      time: freeze ? 10 : fractional ? 6 : cut ? 1 : 5,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  if (mode === 'plain' || fractionalNeighbor)
    camera.positions.push({
      ...camera.positions[0]!,
      id: 'next',
      time: fractionalNeighbor ? 3.0014 : 8,
    });
  const edits: ReviewEdit[] = [];
  if (freeze)
    edits.push({
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    });
  if (speed || adjacentEdits)
    edits.push({
      id: 'speed',
      kind: 'speed',
      start: 1,
      end: speedEnd,
      requestedStart: 1,
      requestedEnd: speedEnd,
      rate: 2,
      audio: 'speed',
    });
  if (cut || adjacentEdits) {
    const start = adjacentEdits ? editStart : cutStart;
    edits.push({
      id: 'cut',
      kind: 'cut',
      start,
      end: editEnd,
      requestedStart: start,
      requestedEnd: editEnd,
    });
  }
  const projection = createTrackProjection(12, edits);
  const editStartDisplay = projection.display.sourceToDisplay(editStart);
  const editEndDisplay = projection.display.sourceToDisplay(editEnd, 'end');
  const callbacks = {
    toggle: vi.fn(async () => {}),
    select: vi.fn(),
    navigate: vi.fn(),
    resizeHidden: vi.fn(),
    movePosition: vi.fn<(id: string, time: number) => number | null>(() => null),
  };
  try {
    act(() =>
      root.render(
        <ReviewTimelineMagnets sourceTime={projection.display.displayToSource}>
          <div data-ui="gallery.videoReview.timePlane">
            {freeze ? (
              <div data-source-end data-review-snap-start="1" data-review-snap-end="2" />
            ) : null}
            {fractional || speed || adjacentEdits ? (
              <div
                data-edit-boundary
                data-review-snap-domain="display"
                data-review-snap-start={editStartDisplay}
                data-review-snap-end={editEndDisplay}
              />
            ) : null}
            <ReviewWebcamTrack
              editor={{
                ...webcamTrackEditor(camera, { kind: 'none' }, callbacks, true),
                duration: projection.resultDuration,
              }}
              projection={projection}
            />
          </div>
        </ReviewTimelineMagnets>
      )
    );
    const marker = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    const hidden = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.webcamHiddenMarker"]'
    )!;
    Object.defineProperty(hidden, 'getClientRects', { value: () => ({ length: 1 }) });
    vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 12, 24));
    const sourceRange = host.querySelector<HTMLElement>('[data-source-end]');
    if (sourceRange) {
      Object.defineProperty(sourceRange, 'getClientRects', { value: () => ({ length: 1 }) });
      vi.spyOn(sourceRange, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 100, 24));
    }
    const editBoundary = host.querySelector<HTMLElement>('[data-edit-boundary]');
    if (editBoundary) {
      Object.defineProperty(editBoundary, 'getClientRects', { value: () => ({ length: 1 }) });
      vi.spyOn(editBoundary, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24));
    }
    const width = projection.display.duration * 100;
    vi.spyOn(marker.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, width, 36)
    );
    marker.setPointerCapture = vi.fn();
    marker.hasPointerCapture = vi.fn(() => true);
    marker.releasePointerCapture = vi.fn();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    function pointer(type: string, x: number, altKey = false) {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 12, altKey });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => marker.dispatchEvent(event));
    }
    const initial = Number(marker.dataset['reviewSnapStart']);
    const result = freeze ? 8 : cut ? cutStart : 7;
    const target =
      speed || adjacentEdits
        ? editEndDisplay
        : projection.display.resultToDisplay(result, cut && !fractional ? 'end' : undefined);
    const offset = target > initial ? -3 : 3;
    const x = (target - initial) * 100 + offset;
    const delivered = () => (parseFloat(marker.style.left) * projection.display.duration) / 100;
    const savedTime = () => {
      expect(callbacks.movePosition).toHaveBeenCalledOnce();
      const [id, requested] = callbacks.movePosition.mock.calls[0]!;
      expect(id).toBe('anchor');
      return moveQuickEditWebcamPosition(camera, id, requested, projection.resultDuration)
        .positions[0]!.time;
    };
    if (fractionalNeighbor) {
      const x = (5.04 - initial) * 100;
      pointer('pointerdown', 0, true);
      pointer('pointermove', x, true);
      const previewTime = delivered();
      pointer('pointerup', x, true);
      expect(previewTime).toBeCloseTo(5.0002, 3);
      expect(projection.display.resultToDisplay(savedTime())).toBeCloseTo(previewTime, 3);
      return;
    }
    pointer('pointerdown', 0);
    pointer('pointermove', x);
    if ((speed || adjacentEdits) && editBoundary) {
      expect(editBoundary.dataset['reviewMagnetEdge']).toBe('end');
      const previewTime = delivered();
      pointer('pointerup', x);
      const saved = savedTime();
      expect(saved).toBe(adjacentEdits ? 1.317 : 2.033);
      expect(projection.display.resultToDisplay(saved)).toBeCloseTo(previewTime, 3);
      return;
    }
    if (editBoundary) {
      const previewTime = delivered();
      pointer('pointerup', x);
      const shownAfterSave = projection.display.resultToDisplay(savedTime());
      expect(shownAfterSave).toBeCloseTo(previewTime, 3);
      expect(shownAfterSave).toBeGreaterThan(5);
      return;
    }
    if (cut) {
      expect(hidden.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(delivered()).toBeCloseTo(2.97, 3);
      pointer('pointerup', x);
      expect(savedTime()).toBe(2.97);
      return;
    }
    expect(delivered()).toBeCloseTo(target, 3);
    expect(hidden.dataset['reviewMagnetEdge']).toBe(freeze ? 'end' : 'start');
    pointer('pointerup', x);
    expect(savedTime()).toBe(result);

    callbacks.movePosition.mockClear();
    pointer('pointerdown', 0);
    pointer('pointermove', x, true);
    const unsnapped = target + offset / 100;
    expect(delivered()).toBeCloseTo(unsnapped, 3);
    pointer('pointerup', x, true);
    expect(savedTime()).toBe(projection.display.displayToResult(unsnapped));

    callbacks.movePosition.mockClear();
    pointer('pointerdown', 0);
    pointer('pointermove', x);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    pointer('pointerup', x);
    expect(callbacks.movePosition).not.toHaveBeenCalled();
    expect(delivered()).toBeCloseTo(initial, 3);

    if (sourceRange) {
      const beforeFreeze = (2 - initial) * 100 + 3;
      pointer('pointerdown', 0);
      pointer('pointermove', beforeFreeze);
      expect(sourceRange.dataset['reviewMagnetEdge']).toBe('end');
      expect(delivered()).toBeCloseTo(2, 3);
      pointer('pointerup', beforeFreeze);
      expect(savedTime()).toBe(2);

      callbacks.movePosition.mockClear();
      const afterFreeze = (4 - initial) * 100 + 3;
      pointer('pointerdown', 0);
      pointer('pointermove', afterFreeze);
      expect(sourceRange.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(delivered()).toBeCloseTo(4.03, 3);
      pointer('pointerup', afterFreeze);
      expect(savedTime()).toBe(4.03);
    } else {
      pointer('pointerdown', 0);
      pointer('pointermove', x);
      const alt = (type: 'keydown' | 'keyup') =>
        act(() =>
          marker.dispatchEvent(
            new KeyboardEvent(type, { key: 'Alt', altKey: type === 'keydown', bubbles: true })
          )
        );
      alt('keydown');
      expect(hidden.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(delivered()).toBeCloseTo(unsnapped, 3);
      alt('keyup');
      expect(hidden.dataset['reviewMagnetEdge']).toBe('start');
      expect(delivered()).toBeCloseTo(target, 3);
      alt('keydown');
      pointer('pointerup', x, true);
      expect(savedTime()).toBe(unsnapped);

      callbacks.movePosition.mockClear();
      pointer('pointerdown', 0);
      pointer('pointermove', 300);
      expect(hidden.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(delivered()).toBeCloseTo(7.999, 3);
      pointer('pointerup', 300);
      expect(savedTime()).toBe(7.999);
    }
  } finally {
    vi.restoreAllMocks();
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
