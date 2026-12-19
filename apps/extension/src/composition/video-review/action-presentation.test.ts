import { expect, it, vi } from 'vitest';
import {
  changeRecordedClicks,
  changeRecordedKeys,
  changeRecordedActionAudio,
  moveReviewClickPosition,
} from './action-presentation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';

it('flushes before one functional typed audio batch and blocks failure or concurrent admission', async () => {
  const state = {
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: vi.fn(() => true),
    advanced: createQuickEditAdvancedState(),
    projected: { markers: [] },
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    activeSelection: { kind: 'telemetry', ref: { kind: 'signal', id: 'same' } },
    setMessage: vi.fn(),
    setClickAnimations: vi.fn(),
    setKeyAnimations: vi.fn(),
    setActionAudio: vi.fn(),
    flushAdvanced: vi.fn(async () => undefined),
    performAction: async (action: () => Promise<boolean>) => await action(),
  } as unknown as Parameters<typeof changeRecordedActionAudio>[0];
  const targets = [{ ref: { kind: 'signal' as const, id: 'same' }, family: 'typing' as const }];
  await changeRecordedActionAudio(state, targets, { presetId: 'typing-natural-v1' });
  expect(state.flushAdvanced).toHaveBeenCalledOnce();
  expect(state.setActionAudio).toHaveBeenCalledOnce();
  expect(vi.mocked(state.flushAdvanced).mock.invocationCallOrder[0]!).toBeLessThan(
    vi.mocked(state.setActionAudio).mock.invocationCallOrder[0]!
  );
  const update = vi.mocked(state.setActionAudio).mock.calls[0]![0];
  expect(update([])).toMatchObject([
    { ref: targets[0]!.ref, enabled: true, presetId: 'typing-natural-v1' },
  ]);
  expect(state.setMode).toHaveBeenCalledWith('advanced');
  expect(state.setActiveSelection).toHaveBeenCalledWith(state.activeSelection);
  vi.mocked(state.flushAdvanced).mockRejectedValueOnce(new Error('Save failed'));
  await changeRecordedActionAudio(state, targets, { volume: 0.1 });
  expect(state.setActionAudio).toHaveBeenCalledOnce();
  expect(state.setMessage).toHaveBeenCalledOnce();
  state.canStart = () => false;
  await changeRecordedActionAudio(state, targets, { enabled: true });
  expect(state.setActionAudio).toHaveBeenCalledOnce();
});
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

it('admits authored presentation only when editing is available, retaining the event selection', () => {
  const state = {
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: vi.fn(() => true),
    advanced: createQuickEditAdvancedState(),
    projected: { markers: [] },
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    activeSelection: { kind: 'telemetry', ref: { kind: 'action', id: 'key' } },
    setMessage: vi.fn(),
    setClickAnimations: vi.fn(),
    setKeyAnimations: vi.fn(),
  } as unknown as Parameters<typeof changeRecordedClicks>[0];
  changeRecordedKeys(state, ['key'], { enabled: true });
  expect(state.setKeyAnimations).toHaveBeenCalledOnce();
  expect(state.setMode).toHaveBeenCalledWith('advanced');
  expect(state.setActiveSelection).toHaveBeenCalledWith(state.activeSelection);
  const update = vi.mocked(state.setKeyAnimations).mock.calls[0]![0];
  expect(update([])).toMatchObject([{ id: 'key', enabled: true }]);
  state.advanced.ui.mode = 'advanced';
  changeRecordedKeys(state, ['key'], { offset: 0.1 });
  changeRecordedKeys(state, ['key'], null);
  expect(vi.mocked(state.setKeyAnimations).mock.calls[2]![0](update([]))).toEqual([]);
  expect(state.setMode).toHaveBeenCalledTimes(1);
  changeRecordedKeys(state, ['key'], { after: NaN });
  expect(state.setMessage).toHaveBeenCalledOnce();
  state.busy = true;
  changeRecordedKeys(state, ['key'], { enabled: true });
  expect(state.setKeyAnimations).toHaveBeenCalledTimes(3);
  state.busy = false;
  state.canStart = () => false;
  changeRecordedKeys(state, ['key'], { enabled: true });
  expect(state.setKeyAnimations).toHaveBeenCalledTimes(3);
  state.canStart = () => true;
  state.advanced.ui.mode = 'basic';
  changeRecordedClicks(state, ['click'], { effect: 'ripple' });
  expect(vi.mocked(state.setClickAnimations).mock.calls[0]![0]([])).toMatchObject([
    { id: 'click', effect: 'ripple' },
  ]);
  state.projected.markers = [
    {
      ref: { kind: 'action', id: 'click' },
      eventType: 'SELECTION',
      start: 1,
      end: 2,
      focusPoint: { x: 0.8, y: 0.7 },
    },
  ];
  changeRecordedClicks(state, ['click'], { gestureAppearance: 'area' });
  expect(vi.mocked(state.setClickAnimations).mock.lastCall![0]([])[0]!.gestureArea).toEqual({
    x: 0.8,
    y: 0.7,
    width: 0.01,
    height: 0.01,
  });
  changeRecordedClicks(state, ['click'], { after: NaN });
  expect(state.setMessage).toHaveBeenCalledTimes(2);
});

it('uses local drainAdvanced for action audio instead of durable flush', async () => {
  const drainAdvanced = vi.fn(async () => undefined);
  const flushAdvanced = vi.fn(async () => undefined);
  const state = {
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: vi.fn(() => true),
    advanced: createQuickEditAdvancedState(),
    projected: { markers: [] },
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    activeSelection: { kind: 'telemetry', ref: { kind: 'signal', id: 'same' } },
    setMessage: vi.fn(),
    setClickAnimations: vi.fn(),
    setKeyAnimations: vi.fn(),
    setActionAudio: vi.fn(),
    drainAdvanced,
    flushAdvanced,
    performAction: async (action: () => Promise<boolean>) => await action(),
  } as unknown as Parameters<typeof changeRecordedActionAudio>[0];
  const targets = [{ ref: { kind: 'signal' as const, id: 'same' }, family: 'typing' as const }];
  await changeRecordedActionAudio(state, targets, { presetId: 'typing-natural-v1' });
  expect(drainAdvanced).toHaveBeenCalledOnce();
  expect(flushAdvanced).not.toHaveBeenCalled();
  expect(drainAdvanced.mock.invocationCallOrder[0]!).toBeLessThan(
    vi.mocked(state.setActionAudio).mock.invocationCallOrder[0]!
  );
});

it('moves authored mouse clicks in video coordinates and resets style offset synchronously', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        id: 'authored-click',
        family: 'mouse',
        start: 1.2,
        end: 1.4,
        label: 'Click',
        button: 0,
        x: 0.2,
        y: 0.3,
      },
    ],
    overrides: [],
  };
  advanced.clickAnimations = [
    { ...REVIEW_CLICK_DEFAULT, id: 'authored-click', effect: 'ripple', x: 0.1, y: -0.05 },
  ];
  const setInteractionTimeline = vi.fn();
  const setClickAnimations = vi.fn();
  const state = {
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: vi.fn(() => true),
    advanced,
    projected: { markers: [] },
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    activeSelection: { kind: 'telemetry', ref: { kind: 'action', id: 'authored-click' } },
    setMessage: vi.fn(),
    setInteractionTimeline,
    setClickAnimations,
    setKeyAnimations: vi.fn(),
  } as unknown as Parameters<typeof moveReviewClickPosition>[0];

  expect(moveReviewClickPosition(state, 'authored-click', { x: 0.75, y: 0.6 })).toBe(true);
  expect(setInteractionTimeline).toHaveBeenCalledOnce();
  expect(setClickAnimations).toHaveBeenCalledOnce();

  const nextTimeline = setInteractionTimeline.mock.calls[0]![0](advanced.interactionTimeline);
  expect(nextTimeline.presses[0]).toMatchObject({
    id: 'authored-click',
    start: 1.2,
    end: 1.4,
    x: 0.75,
    y: 0.6,
  });
  const nextClicks = setClickAnimations.mock.calls[0]![0](advanced.clickAnimations);
  expect(nextClicks[0]).toMatchObject({
    id: 'authored-click',
    effect: 'ripple',
    x: 0,
    y: 0,
  });
});

it('moves recorded clicks via style offset without mutating telemetry and blocks locked tracks', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.clickAnimations = [
    { ...REVIEW_CLICK_DEFAULT, id: 'rec-click', effect: 'magnify', color: '#ff0000ff' },
  ];
  const recordedMarker = {
    ref: { kind: 'action' as const, id: 'rec-click' },
    eventType: 'CLICK' as const,
    start: 2.5,
    end: 2.7,
    focusPoint: { x: 0.4, y: 0.25 },
  };
  const gestureMarker = {
    ref: { kind: 'action' as const, id: 'rec-drag' },
    eventType: 'CLICK' as const,
    start: 3.0,
    end: 4.0,
    focusPoint: { x: 0.5, y: 0.5 },
    gesture: {
      type: 'drag' as const,
      completion: 'released' as const,
      downTime: 3.0,
      upTime: 4.0,
      path: [{ time: 3.0, x: 0.5, y: 0.5 }],
    },
  };
  const setInteractionTimeline = vi.fn();
  const setClickAnimations = vi.fn();
  const state = {
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: vi.fn(() => true),
    advanced,
    projected: { markers: [recordedMarker, gestureMarker] },
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    activeSelection: { kind: 'telemetry', ref: { kind: 'action', id: 'rec-click' } },
    setMessage: vi.fn(),
    setInteractionTimeline,
    setClickAnimations,
    setKeyAnimations: vi.fn(),
  } as unknown as Parameters<typeof moveReviewClickPosition>[0];

  expect(moveReviewClickPosition(state, 'rec-click', { x: 0.65, y: 0.75 })).toBe(true);
  expect(setInteractionTimeline).not.toHaveBeenCalled();
  expect(setClickAnimations).toHaveBeenCalledOnce();
  const nextClicks = setClickAnimations.mock.calls[0]![0](advanced.clickAnimations);
  expect(nextClicks[0]).toMatchObject({
    id: 'rec-click',
    effect: 'magnify',
    color: '#ff0000ff',
  });
  expect(nextClicks[0]!.x).toBeCloseTo(0.25, 6);
  expect(nextClicks[0]!.y).toBeCloseTo(0.5, 6);
  // Original recorded telemetry marker remains completely untouched.
  expect(recordedMarker.focusPoint).toEqual({ x: 0.4, y: 0.25 });
  expect(recordedMarker.start).toBe(2.5);
  expect(recordedMarker.end).toBe(2.7);

  // Gesture cues are excluded from point-click repositioning.
  expect(moveReviewClickPosition(state, 'rec-drag', { x: 0.8, y: 0.8 })).toBe(false);
  expect(setClickAnimations).toHaveBeenCalledOnce();

  // Locked mouse track blocks mutation.
  advanced.ui.lockedTracks = { mouse: true };
  expect(moveReviewClickPosition(state, 'rec-click', { x: 0.1, y: 0.1 })).toBe(false);
  expect(setClickAnimations).toHaveBeenCalledOnce();
});
