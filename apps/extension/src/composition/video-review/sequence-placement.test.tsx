// @vitest-environment jsdom
import { act, type ContextType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previousInstant } from '../../features/video/review/montage/clock';
import { videoTrack } from '../../features/video/review/montage/clips';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceRange,
  SequenceSound,
} from '../../features/video/review/montage/model';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { InsertMonitorContext } from './sequence-insert-preview';
import { useInsertPosition } from './sequence-placement';

type InsertPositionResult = ReturnType<typeof useInsertPosition>;
type MonitorValue = NonNullable<ContextType<typeof InsertMonitorContext>>;

interface HarnessProps {
  sequence: ReviewSequence;
  trackId: string;
  cursor: number;
  requested: SequenceRange;
  still?: boolean;
  disabled?: boolean;
  onBack?: () => void;
  monitor?: MonitorValue | null;
  onParentKeyDown?: () => void;
  onParentPointerDown?: () => void;
}

let host: HTMLDivElement;
let lane: HTMLDivElement;
let root: Root;
let latest: InsertPositionResult | null = null;

function makeClip(
  id: string,
  start: number,
  duration: number,
  extra: Partial<SequenceClip> = {}
): SequenceClip {
  return {
    id,
    occurrenceId: `occ-${id}`,
    sourceId: 'A',
    start,
    sourceStart: 0,
    sourceEnd: duration,
    rate: 1,
    holds: [],
    ...extra,
  };
}

function makeSound(id: string, start: number, duration: number): SequenceSound {
  return {
    id,
    lane: 'music',
    sourceId: 'A',
    start,
    sourceStart: 0,
    sourceEnd: duration,
    rate: 1,
    holds: [],
    offset: 0,
    audio: { muted: false, volume: 1 },
    gains: [],
  };
}

function createMonitor(overrides: Partial<MonitorValue> = {}): MonitorValue {
  return {
    target: null,
    lane: { current: lane },
    duration: 12,
    frameRate: 25,
    active: true,
    activate: vi.fn(),
    ...overrides,
  };
}

function currentPosition(): InsertPositionResult {
  if (!latest) throw new Error('useInsertPosition did not render');
  return latest;
}

function Probe({
  sequence,
  trackId,
  cursor,
  requested,
  still = false,
  disabled = false,
  onBack = () => undefined,
  onParentKeyDown,
  onParentPointerDown,
}: Omit<HarnessProps, 'monitor'>) {
  const position = useInsertPosition(sequence, trackId, cursor, requested, still, disabled, onBack);
  latest = position;
  return (
    <div onKeyDown={onParentKeyDown} onPointerDown={onParentPointerDown}>
      {position.select}
      {position.marker}
    </div>
  );
}

function renderHarness(props: HarnessProps) {
  const { monitor = createMonitor(), ...probeProps } = props;
  act(() => {
    root.render(
      <InsertMonitorContext.Provider value={monitor}>
        <Probe {...probeProps} />
      </InsertMonitorContext.Provider>
    );
  });
}

function getSelectTrigger(): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.insertWhere')}"]`
  );
}

function openSelect(): HTMLButtonElement[] {
  const trigger = getSelectTrigger();
  if (!trigger) throw new Error('Select trigger not found');
  act(() => {
    trigger.click();
  });
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'));
}

function chooseOption(label: string) {
  const options = openSelect();
  const match = options.find((option) => option.textContent?.trim() === label);
  if (!match) {
    throw new Error(
      `Option "${label}" not found among: ${options.map((o) => o.textContent?.trim()).join(', ')}`
    );
  }
  act(() => {
    match.click();
  });
}

function getSlider(): HTMLDivElement {
  const slider = lane.querySelector<HTMLDivElement>('[role="slider"]');
  if (!slider) throw new Error('Insert axis slider not found');
  return slider;
}

function attachSliderStubs(slider: HTMLDivElement, width = 200, left = 100) {
  const captured = new Set<number>();
  const focus = vi.fn();
  const setPointerCapture = vi.fn((pointerId: number) => {
    captured.add(pointerId);
  });
  const hasPointerCapture = vi.fn((pointerId: number) => captured.has(pointerId));
  slider.getBoundingClientRect = () => new DOMRect(left, 0, width, 24);
  slider.focus = focus;
  slider.setPointerCapture = setPointerCapture;
  slider.hasPointerCapture = hasPointerCapture;
  return { captured, focus, setPointerCapture, hasPointerCapture };
}

function dispatchPointer(
  slider: HTMLDivElement,
  type: 'pointerdown' | 'pointermove',
  init: { clientX?: number; button?: number; pointerId?: number; altKey?: boolean } = {}
) {
  const { clientX = 100, button = 0, pointerId = 1, altKey = false } = init;
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
    clientX,
    altKey,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  act(() => {
    slider.dispatchEvent(event);
  });
  return event;
}

function dispatchKey(slider: HTMLDivElement, key: string) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
  });
  act(() => {
    slider.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  lane = document.createElement('div');
  document.body.append(host, lane);
  root = createRoot(host);
  latest = null;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  lane.remove();
  latest = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useInsertPosition', () => {
  it('omits controls when total duration is zero and handles missing track or lane', () => {
    const empty: ReviewSequence = {
      ...sequenceFixture(),
      tracks: [videoTrack('screen')],
      sounds: [],
      backgrounds: [],
    };
    const requested = { start: 0, end: 3 };

    renderHarness({
      sequence: empty,
      trackId: 'screen',
      cursor: 0,
      requested,
      monitor: null,
    });

    expect(currentPosition().time).toBe(0);
    expect(currentPosition().range).toEqual(requested);
    expect(currentPosition().limit).toBeUndefined();
    expect(currentPosition().trimTargets).toEqual([]);
    expect(getSelectTrigger()).toBeNull();
    expect(lane.querySelector('[role="slider"]')).toBeNull();

    renderHarness({
      sequence: empty,
      trackId: 'missing-track',
      cursor: 4,
      requested,
      monitor: createMonitor({ lane: { current: null }, duration: 10 }),
    });

    expect(currentPosition().time).toBe(4);
    expect(lane.querySelector('[role="slider"]')).toBeNull();

    const labels = openSelect().map((option) => option.textContent?.trim());
    expect(labels).not.toContain(translate('gallery.videoReview.insertTrackEnd'));
    expect(labels).toContain(
      `${translate('gallery.videoReview.insertGap')} · ${formatPreciseTime(0)} – ${formatPreciseTime(10)}`
    );
  });

  it('switches placement modes', () => {
    const base = sequenceFixture(12);
    const track = {
      ...videoTrack('screen'),
      clips: [
        makeClip('c1', 2, 2),
        makeClip('c2', 4, 2, { cut: { id: 'cut-bg', mode: 'background' } }),
        makeClip('c3', 6, 2, { cut: { id: 'cut-ripple', mode: 'ripple' } }),
        makeClip('c4', 6.0005, 1.9995),
        makeClip('c5', 10, 2),
      ],
    };
    const sequence: ReviewSequence = { ...base, tracks: [track] };
    const requested = { start: 1, end: 6 };
    const monitor = createMonitor({ duration: 15, frameRate: 25 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 3,
      requested,
      monitor,
    });

    const gapLabel = (start: number, end: number) =>
      `${translate('gallery.videoReview.insertGap')} · ${formatPreciseTime(start)} – ${formatPreciseTime(end)}`;

    const initialOptions = openSelect().map((option) => option.textContent?.trim());
    expect(initialOptions).toEqual([
      translate('gallery.videoReview.insertCursor'),
      translate('gallery.videoReview.insertBeginning'),
      translate('gallery.videoReview.insertTrackEnd'),
      translate('gallery.videoReview.insertProjectEnd'),
      gapLabel(0, 2),
      gapLabel(8, 10),
      gapLabel(12, 15),
    ]);
    // Close menu before next selection.
    act(() => {
      getSelectTrigger()?.click();
    });

    chooseOption(translate('gallery.videoReview.insertBeginning'));
    expect(currentPosition().time).toBe(0);
    expect(currentPosition().limit).toBeUndefined();

    chooseOption(translate('gallery.videoReview.insertTrackEnd'));
    expect(currentPosition().time).toBe(12);

    chooseOption(translate('gallery.videoReview.insertProjectEnd'));
    expect(currentPosition().time).toBe(15);

    chooseOption(translate('gallery.videoReview.insertCursor'));
    expect(currentPosition().time).toBe(3);

    act(() => {
      currentPosition().changeTrack();
    });
    expect(currentPosition().time).toBe(3);

    chooseOption(gapLabel(8, 10));
    expect(currentPosition().time).toBe(8);
    expect(currentPosition().limit).toBe(2);
    expect(currentPosition().range).toEqual({ start: 1, end: 3 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 3,
      requested: { start: 1, end: 2.5 },
      monitor,
    });
    expect(currentPosition().range).toEqual({ start: 1, end: 2.5 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 3,
      requested: { start: 1, end: 2.5 },
      still: true,
      monitor,
    });
    expect(currentPosition().range).toEqual({ start: 0, end: 2 });

    act(() => {
      currentPosition().changeTrack();
    });
    expect(currentPosition().time).toBe(8);
    expect(currentPosition().limit).toBeUndefined();
    expect(currentPosition().range).toEqual({ start: 1, end: 2.5 });

    const customOptions = openSelect().map((option) => option.textContent?.trim());
    expect(customOptions).toContain(translate('gallery.videoReview.insertCustom'));
    act(() => {
      getSelectTrigger()?.click();
    });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 3,
      requested,
      monitor: createMonitor({ duration: 12 }),
    });
    const fullTrackOptions = openSelect().map((option) => option.textContent?.trim());
    expect(fullTrackOptions).not.toContain(translate('gallery.videoReview.insertTrackEnd'));
    expect(fullTrackOptions).not.toContain(gapLabel(12, 15));
  });

  it('snaps near-edge cursor to clip seams', () => {
    const base = sequenceFixture(10);
    const track = {
      ...videoTrack('screen'),
      clips: [
        makeClip('c1', 2, 4),
        makeClip('c2', 6, 4, { cut: { id: 'cut-bg', mode: 'background' } }),
      ],
    };
    const sequence: ReviewSequence = { ...base, tracks: [track] };
    const requested = { start: 0, end: 2 };

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2.03,
      requested,
      monitor: createMonitor({ duration: 10, frameRate: 25 }),
    });
    expect(currentPosition().time).toBe(2);

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 5.97,
      requested,
      monitor: createMonitor({ duration: 10, frameRate: 25 }),
    });
    expect(currentPosition().time).toBe(6);

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 3.5,
      requested,
      monitor: createMonitor({ duration: 10, frameRate: 25 }),
    });
    expect(currentPosition().time).toBe(88 / 25);

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 4.5,
      requested,
      monitor: createMonitor({ duration: 10, frameRate: 25 }),
    });
    expect(currentPosition().time).toBe(113 / 25);

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 6.02,
      requested,
      monitor: createMonitor({ duration: 10, frameRate: 25 }),
    });
    expect(currentPosition().time).toBe(6);

    for (const invalidFps of [undefined, 0, -24, Number.NaN, Number.POSITIVE_INFINITY]) {
      renderHarness({
        sequence,
        trackId: 'screen',
        cursor: 2.02,
        requested,
        monitor: createMonitor({ duration: 10, frameRate: invalidFps }),
      });
      expect(currentPosition().time).toBe(2);

      renderHarness({
        sequence,
        trackId: 'screen',
        cursor: 2.05,
        requested,
        monitor: createMonitor({ duration: 10, frameRate: invalidFps }),
      });
      const position = currentPosition().time;
      expect(Number.isInteger(position * 30)).toBe(true);
      expect(Math.abs(position - 2.05)).toBeLessThanOrEqual(0.5 / 30 + Number.EPSILON * 2.05);
    }

    const gapSequence: ReviewSequence = {
      ...base,
      tracks: [{ ...videoTrack('screen'), clips: [makeClip('after', 0.1, 9.9)] }],
    };
    renderHarness({
      sequence: gapSequence,
      trackId: 'screen',
      cursor: 5,
      requested: { start: 1000, end: 1010 },
      monitor: createMonitor({ duration: 10 }),
    });
    chooseOption(
      `${translate('gallery.videoReview.insertGap')} · ${formatPreciseTime(0)} – ${formatPreciseTime(0.1)}`
    );
    const { time, range } = currentPosition();
    expect(time).toBe(0);
    expect(range.end).toBe(previousInstant(1000 + 0.1));
    expect(time + (range.end - range.start)).toBeLessThanOrEqual(0.1);
  });

  it('collects trim targets from visible tracks', () => {
    const base = sequenceFixture(10);
    const activeTrack = { ...videoTrack('screen'), clips: [makeClip('a1', 2, 3)] };
    const visibleTrack = {
      ...videoTrack('overlay'),
      visible: true,
      clips: [
        makeClip('b1', 4, 3),
        makeClip('b2', 7, 1, { cut: { id: 'cut-other', mode: 'background' } }),
      ],
    };
    const hiddenTrack = {
      ...videoTrack('hidden'),
      visible: false,
      clips: [makeClip('h1', 1, 8)],
    };
    const sequence: ReviewSequence = {
      ...base,
      tracks: [activeTrack, visibleTrack, hiddenTrack],
      sounds: [makeSound('s1', 3, 4.5)],
      composition: {
        initial: { items: [] },
        points: [
          {
            id: 'p1',
            time: 6.5,
            items: [],
            transition: { type: 'none', duration: 0 },
          },
        ],
      },
    };
    const monitor = createMonitor({ duration: 10 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2,
      requested: { start: 0, end: 4.5 },
      monitor,
    });

    const targets = [...currentPosition().trimTargets].sort((a, b) => a - b);
    expect(targets).toEqual([1, 2, 3, 4.5, 5, 5.5, 8]);

    const span = lane.querySelector<HTMLSpanElement>('.review-insert-span');
    expect(span?.dataset['aligned']).toBe('true');
    expect(span?.dataset['overflow']).toBeUndefined();
    expect(span?.style.left).toBe('20%');
    expect(span?.style.width).toBe('45%');

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2,
      requested: { start: 0, end: 4.2 },
      monitor,
    });
    expect(
      lane.querySelector<HTMLSpanElement>('.review-insert-span')?.dataset['aligned']
    ).toBeUndefined();

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2,
      requested: { start: 0, end: 9 },
      monitor,
    });
    const overflowSpan = lane.querySelector<HTMLSpanElement>('.review-insert-span');
    expect(overflowSpan?.dataset['overflow']).toBe('true');
    expect(overflowSpan?.style.width).toBe('80%');

    chooseOption(
      `${translate('gallery.videoReview.insertGap')} · ${formatPreciseTime(0)} – ${formatPreciseTime(2)}`
    );
    expect(currentPosition().trimTargets).toEqual([2]);
  });

  it('supports pointer dragging with snapping', () => {
    const base = sequenceFixture(10);
    const track = { ...videoTrack('screen'), clips: [makeClip('c1', 2, 4)] };
    const sequence: ReviewSequence = { ...base, tracks: [track] };
    const onParentPointerDown = vi.fn();
    const monitor = createMonitor({ duration: 10, frameRate: 10 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 5,
      requested: { start: 0, end: 2 },
      monitor,
      onParentPointerDown,
    });

    const slider = getSlider();
    const stubs = attachSliderStubs(slider, 200, 100);

    dispatchPointer(slider, 'pointerdown', { button: 2, clientX: 144, pointerId: 7 });
    expect(stubs.setPointerCapture).not.toHaveBeenCalled();
    expect(currentPosition().time).toBe(5);

    dispatchPointer(slider, 'pointermove', { clientX: 180, pointerId: 7 });
    expect(currentPosition().time).toBe(5);

    expect(onParentPointerDown).toHaveBeenCalledOnce();
    onParentPointerDown.mockClear();
    dispatchPointer(slider, 'pointerdown', { button: 0, clientX: 144, pointerId: 7 });
    expect(onParentPointerDown).not.toHaveBeenCalled();
    expect(stubs.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(stubs.setPointerCapture).toHaveBeenCalledWith(7);
    expect(currentPosition().time).toBe(2);
    expect(slider.getAttribute('aria-valuenow')).toBe('2');
    expect(slider.getAttribute('aria-valuetext')).toBe(formatPreciseTime(2));

    dispatchPointer(slider, 'pointermove', { clientX: 180, pointerId: 7 });
    expect(currentPosition().time).toBe(4);

    dispatchPointer(slider, 'pointermove', { clientX: 141, pointerId: 7, altKey: true });
    expect(currentPosition().time).toBe(2.05);

    dispatchPointer(slider, 'pointermove', { clientX: 141, pointerId: 7, altKey: false });
    expect(currentPosition().time).toBe(2);

    slider.getBoundingClientRect = () => new DOMRect(100, 0, 0, 24);
    dispatchPointer(slider, 'pointermove', { clientX: 180, pointerId: 7 });
    expect(currentPosition().time).toBe(2);

    slider.getBoundingClientRect = () => new DOMRect(100, 0, 200, 24);
    stubs.setPointerCapture.mockClear();
    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 5,
      requested: { start: 0, end: 2 },
      disabled: true,
      monitor,
    });

    expect(slider.tabIndex).toBe(-1);
    expect(slider.getAttribute('aria-disabled')).toBe('true');
    expect(getSelectTrigger()?.disabled).toBe(true);

    dispatchPointer(slider, 'pointerdown', { button: 0, clientX: 180, pointerId: 9 });
    expect(stubs.setPointerCapture).not.toHaveBeenCalled();
    dispatchPointer(slider, 'pointermove', { clientX: 180, pointerId: 7 });
    expect(currentPosition().time).toBe(2);
  });

  it('handles keyboard frame stepping', () => {
    const base = sequenceFixture(10);
    const track = { ...videoTrack('screen'), clips: [makeClip('c1', 2, 4)] };
    const sequence: ReviewSequence = { ...base, tracks: [track] };
    const onBack = vi.fn();
    const onParentKeyDown = vi.fn();
    const monitor = createMonitor({ duration: 10, frameRate: 10 });

    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2,
      requested: { start: 0, end: 2 },
      onBack,
      onParentKeyDown,
      monitor,
    });

    const slider = getSlider();
    expect(slider.tabIndex).toBe(0);

    const rightEvent = dispatchKey(slider, 'ArrowRight');
    expect(rightEvent.defaultPrevented).toBe(true);
    expect(onParentKeyDown).not.toHaveBeenCalled();
    expect(currentPosition().time).toBe(2.1);

    const leftEvent = dispatchKey(slider, 'ArrowLeft');
    expect(leftEvent.defaultPrevented).toBe(true);
    expect(currentPosition().time).toBe(2);

    const homeEvent = dispatchKey(slider, 'Home');
    expect(homeEvent.defaultPrevented).toBe(true);
    expect(currentPosition().time).toBe(0);

    dispatchKey(slider, 'ArrowLeft');
    expect(currentPosition().time).toBe(0);

    const endEvent = dispatchKey(slider, 'End');
    expect(endEvent.defaultPrevented).toBe(true);
    expect(currentPosition().time).toBe(10);

    dispatchKey(slider, 'ArrowRight');
    expect(currentPosition().time).toBe(10);

    const escapeEvent = dispatchKey(slider, 'Escape');
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onParentKeyDown).not.toHaveBeenCalled();

    const tabEvent = dispatchKey(slider, 'Tab');
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(onParentKeyDown).toHaveBeenCalledTimes(1);

    onBack.mockClear();
    renderHarness({
      sequence,
      trackId: 'screen',
      cursor: 2,
      requested: { start: 0, end: 2 },
      disabled: true,
      onBack,
      onParentKeyDown,
      monitor,
    });

    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape']) {
      const event = dispatchKey(slider, key);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(currentPosition().time).toBe(10);
    expect(onBack).not.toHaveBeenCalled();
  });
});
