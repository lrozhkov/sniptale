import { createReviewCommandFixture } from './editor-fixture.test-support';
import { expect, it, vi } from 'vitest';
import { useReviewCommentActions } from './use-review-comments';
it('uses command admission pause adapters for point and range comments', () => {
  const nativePause = vi.fn(),
    pause = vi.fn(),
    seek = vi.fn(),
    change = vi.fn();
  const input = {
    commands: createReviewCommandFixture(() => ({ duration: 10, time: 4 }), { pause }),
    composer: { change },
    time: 4,
    playbackRange: null,
    video: { current: { pause: nativePause } },
    pause,
    seek,
    setSelection: vi.fn(),
    setSelected: vi.fn(),
    setCutting: vi.fn(),
    canStart: () => true,
    busy: false,
    exporterPhase: 'idle',
  } as unknown as Parameters<typeof useReviewCommentActions>[0];
  const point = { id: 'point', text: 'Comment', anchor: { kind: 'point' as const, time: 4 } };
  useReviewCommentActions(input).select(point);
  useReviewCommentActions(input).add();
  expect(pause).toHaveBeenCalledTimes(2);
  expect(nativePause).not.toHaveBeenCalled();
  expect(seek).toHaveBeenCalledWith(4, false);
  const fallback = useReviewCommentActions({
    ...input,
    pause: undefined,
    commands: createReviewCommandFixture(() => ({ duration: 10, time: 4 }), { pause: nativePause }),
  });
  fallback.select({ ...point, anchor: { kind: 'range', start: 3, end: 5 } });
  fallback.add();
  expect(nativePause).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenCalledTimes(2);
});

it('retains a pre-captured command context anchor when adding a note', () => {
  let time = 2;
  const pause = vi.fn();
  const seek = vi.fn();
  const change = vi.fn();
  const commands = createReviewCommandFixture(() => ({ duration: 10, time }), { pause });
  const captured = commands.capture()!;
  time = 7;
  const actions = useReviewCommentActions({
    commands,
    composer: { change },
    time,
    playbackRange: null,
    video: { current: { pause: vi.fn() } },
    pause,
    seek,
    setSelection: vi.fn(),
    setSelected: vi.fn(),
    setCutting: vi.fn(),
    canStart: () => true,
    busy: false,
    exporterPhase: 'idle',
  } as unknown as Parameters<typeof useReviewCommentActions>[0]);
  actions.add(undefined, captured);
  expect(pause).toHaveBeenCalledOnce();
  expect(seek).toHaveBeenCalledWith(2, false);
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({ anchor: { kind: 'point', time: 2 }, text: '' }),
    null
  );
});

it('routes M to the connected task composer without a competing blank draft', () => {
  const change = vi.fn();
  const target = vi.fn();
  let attached = true;
  const args = {
    commands: createReviewCommandFixture(() => ({ duration: 10, time: 6.7 }), { pause: vi.fn() }),
    composer: { change },
    review: { target, getSnapshot: () => (attached ? { id: 'lease' } : null) },
    seek: vi.fn(),
    setCutting: vi.fn(),
    setSelection: vi.fn(),
    canStart: () => true,
    busy: false,
    exporterPhase: 'idle',
  } as unknown as Parameters<typeof useReviewCommentActions>[0];
  const actions = useReviewCommentActions(args);
  const inline = vi.fn();
  actions.add(undefined, undefined, inline);
  expect(inline).toHaveBeenCalledWith({ kind: 'point', time: 6.7 });
  expect(target).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  actions.add();
  expect(change).not.toHaveBeenCalled();
  expect(target).toHaveBeenCalledWith({ kind: 'compose', anchor: { kind: 'point', time: 6.7 } });
  attached = false;
  actions.add();
  expect(target).toHaveBeenCalledOnce();
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({ text: '', anchor: { kind: 'point', time: 6.7 } }),
    null
  );
});

it('targets just the visible composer and seeks to the telemetry event', () => {
  const change = vi.fn(),
    target = vi.fn(),
    seek = vi.fn(),
    setSelection = vi.fn();
  let attached = true;
  const actions = useReviewCommentActions({
    commands: createReviewCommandFixture(() => ({ duration: 10, time: 6 })),
    composer: { change },
    review: { target, getSnapshot: () => (attached ? { id: 'task' } : null) },
    seek,
    setSelection,
    setCutting: vi.fn(),
    canStart: () => true,
    busy: false,
    exporterPhase: 'idle',
  } as unknown as Parameters<typeof useReviewCommentActions>[0]);
  const marker = {
    ref: { kind: 'signal', id: 'typing' },
    eventType: 'typing',
    start: 2,
    end: 6,
    focusPoint: { x: 0.2, y: 0.7 },
  } as const;
  const anchor = { kind: 'point', time: 2 };
  actions.add(marker);
  expect(target).toHaveBeenCalledWith({ kind: 'compose', anchor, telemetryRef: marker.ref });
  expect(change).not.toHaveBeenCalled();
  expect(seek).toHaveBeenLastCalledWith(2, false);
  expect(setSelection).toHaveBeenCalledWith(anchor);
  attached = false;
  actions.add(marker);
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({ text: '', anchor, telemetryRef: marker.ref }),
    null
  );
  expect(target).toHaveBeenCalledTimes(1);
});
