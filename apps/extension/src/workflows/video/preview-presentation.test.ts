import { expect, it, vi } from 'vitest';
import {
  createReviewPreviewPresentation,
  createReviewDisplayCadence,
  resolveBufferedSurfaceCapacity,
  createReviewPresentationPaintClock,
  ReviewObsoletePresentation,
  type ReviewPresentationState,
} from './preview-presentation';

it.each([30, 60])(
  'paces %s FPS within the physical display interval when audio observations cross the frame grid',
  (fps) => {
    const project = createReviewDisplayCadence();
    const transport = { epoch: 1, mapRevision: 1 };
    const shown: number[] = [];
    const origin = 2.3;
    for (let tick = 0; tick < 120; tick++) {
      const refresh = (tick * 1000) / 60;
      const delay = tick % 3 === 0 ? 2 : 0.1;
      const audio = origin + (refresh + delay + (tick % 4 === 0 ? -3 : 1)) / 1000;
      const { expectedTime: time } = project(
        { ...transport, time: audio, fps },
        refresh,
        refresh + delay
      );
      expect(time).toBeLessThanOrEqual(audio + 3 / 60);
      expect(audio - time).toBeLessThan(2 / fps);
      shown.push(Math.floor(time * fps + 1e-7));
    }
    for (let i = 6; i < shown.length; i++) {
      expect(shown[i]! - shown[i - 60 / fps]!).toBe(1);
    }
    const afterSeek = { epoch: 2, mapRevision: 1, time: 0.31, fps };
    const reset = project(afterSeek, 3000, 3000);
    expect(reset.expectedTime).toBeCloseTo(0.31 - 0.25 / fps, 7);
    expect(reset.latestTime).toBe(reset.expectedTime);
  }
);

it.each([30, 60])(
  'selects the ready %s FPS frame covering the expected physical display time',
  (fps) => {
    for (let phase = 0; phase < 36; phase++) {
      const project = createReviewDisplayCadence();
      const transport = { epoch: 1, mapRevision: 1 };
      const origin = 1.5 + phase / (36 * fps);
      for (let tick = 0; tick < 60; tick++) {
        const refresh = (tick * 1000) / 60,
          delay = tick % 3 === 0 ? 2 : 0.1;
        const time = origin + (refresh + delay) / 1000;
        const { expectedTime: eligible } = project(
          { ...transport, time, fps },
          refresh,
          refresh + delay
        );
        const frame = Math.floor(eligible * fps + 1e-7);
        if (tick > 4) {
          const displayTime = origin + (refresh + (2.5 * 1000) / 60) / 1000;
          expect(displayTime - frame / fps).toBeGreaterThanOrEqual(-1e-7);
          expect(displayTime - frame / fps).toBeLessThan(1 / fps + 1e-7);
        }
      }
    }
  }
);

it.each([30, 60])(
  'uses the elapsed physical refresh phase when the %s FPS callback arrives late',
  (fps) => {
    const project = createReviewDisplayCadence();
    const transport = { epoch: 1, mapRevision: 1, fps };
    const period = 1000 / 60;
    const origin = 1.8;
    for (let tick = 0; tick <= 6; tick++) {
      const refresh = tick * period;
      project({ ...transport, time: origin + refresh / 1000 }, refresh, refresh);
    }
    const scheduled = 7 * period;
    const now = 10 * period + 2;
    const audio = origin + now / 1000;
    const interval = project({ ...transport, time: audio }, scheduled, now);
    expect(interval.expectedTime).toBeCloseTo(origin + (12.5 * period) / 1000 + 0.0002, 6);
    expect(interval.latestTime).toBeLessThanOrEqual(audio + Math.min(3 / 60, 3 / fps));
    const next = 11 * period;
    expect(
      project({ ...transport, time: origin + next / 1000 }, next, next).expectedTime
    ).toBeCloseTo(origin + (13.5 * period) / 1000 + 0.0002, 6);
  }
);

it('derives the horizon from the display and discards it after a long refresh gap', () => {
  const project = createReviewDisplayCadence();
  const transport = { epoch: 1, mapRevision: 1 };
  const sample = (refresh: number) =>
    project({ ...transport, time: 1 + refresh / 1000, fps: 60 }, refresh, refresh).expectedTime;
  expect(sample(0)).toBeLessThanOrEqual(1);
  for (let i = 1; i < 10; i++) sample((i * 1000) / 120);
  expect(sample((10 * 1000) / 120)).toBeCloseTo(1 + 12.5 / 120 + 0.0002, 7);
  expect(sample(2000)).toBeLessThanOrEqual(3);
});

it.each([
  [30, 4.15],
  [60, 4.157],
] as const)(
  'admits a ready frame on a different %s FPS grid at its own display deadline',
  (fps, entry) => {
    const project = createReviewDisplayCadence();
    const transport = { epoch: 1, mapRevision: 1 };
    const period = 1000 / 60;
    const firstObservation = entry + 0.002 - ((6 + 2.5) * period) / 1000;
    const observations = Array.from({ length: 7 }, (_, index) => {
      const refresh = index * period;
      const time = firstObservation + refresh / 1000;
      return project({ ...transport, time, fps }, refresh, refresh).expectedTime;
    });
    expect(observations[5]).toBeLessThan(entry);
    expect(observations[6]).toBeGreaterThanOrEqual(entry);
    expect(observations[6]).toBeLessThan(entry + 1 / fps);
  }
);

it.each([
  [0.092, true],
  [0.13, true],
  [0.19, true],
  [0.3, false],
] as const)(
  'retains the nominal display estimate within %s ms of clock precision',
  (differenceMs, due) => {
    const project = createReviewDisplayCadence();
    const transport = { epoch: 1, mapRevision: 1 };
    const entry = 1.8;
    const period = 1000 / 60;
    const firstObservation = entry - ((6 + 2.5) * period + differenceMs) / 1000;
    const observations = Array.from({ length: 7 }, (_, index) => {
      const refresh = index * period;
      return project(
        { ...transport, time: firstObservation + refresh / 1000, fps: 30 },
        refresh,
        refresh
      ).expectedTime;
    });
    expect(observations[5]).toBeLessThan(entry);
    expect(observations[6]! >= entry).toBe(due);
  }
);

it.each([
  { epoch: 2, mapRevision: 1 },
  { epoch: 1, mapRevision: 2 },
])('re-anchors the display when the transport identity changes to %o', (next) => {
  const project = createReviewDisplayCadence();
  const period = 1000 / 60;
  for (let tick = 0; tick < 4; tick++) {
    const refresh = tick * period;
    project({ epoch: 1, mapRevision: 1, fps: 30, time: 1 + refresh / 1000 }, refresh, refresh);
  }
  const refresh = 4 * period;
  const time = 1 + refresh / 1000 - 0.008;
  expect(project({ ...next, fps: 30, time }, refresh, refresh).expectedTime).toBeCloseTo(
    time + (2.5 * period) / 1000 + 0.0002,
    7
  );
});

it.each([
  [30, 60],
  [60, 60],
  [30000 / 1001, 60000 / 1001],
  [24000 / 1001, 120],
  [60, 57.5],
  [60, 30],
])(
  'bounds the admissible phase for %s FPS on a %s Hz display without accumulated drift',
  (fps, hz) => {
    const project = createReviewDisplayCadence();
    const transport = { epoch: 1, mapRevision: 1 };
    const origin = 2.357;
    let firstTime = 0;
    let lastTime = 0;
    for (let tick = 0; tick < 360; tick++) {
      const refresh = Math.round((tick * 10000) / hz) / 10;
      const delay = tick % 3 === 0 ? 2 : 0.1;
      const audio = origin + (refresh + delay + (tick % 4 === 0 ? -0.1 : 0.1)) / 1000;
      const { expectedTime, latestTime } = project(
        { ...transport, time: audio, fps },
        refresh,
        refresh + delay
      );
      expect(latestTime).toBeGreaterThanOrEqual(expectedTime);
      expect(latestTime - expectedTime).toBeLessThanOrEqual(0.5 / fps + 1e-7);
      expect(latestTime).toBeLessThanOrEqual(audio + Math.min(3 / hz + 0.0003, 3 / fps));
      const sampledTime = Math.floor(latestTime * fps + 1e-7) / fps;
      expect(sampledTime - expectedTime).toBeLessThanOrEqual(0.5 / fps + 1e-7);
      expect(expectedTime - sampledTime).toBeLessThan(1 / fps + 1e-7);
      if (tick === 6) firstTime = sampledTime;
      if (tick === 359) lastTime = sampledTime;
    }
    expect(Math.abs(lastTime - firstTime - (359 - 6) / hz)).toBeLessThan(1 / fps + 0.001);
  }
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
function fixture(
  allowPreparedPlayingFrames = false,
  maximumInFlight: 1 | 2 | 3 | 4 = 1,
  coalesce = false,
  publicationReady?: () => boolean,
  fillPlaybackDeadlines?: () => boolean,
  canCapture?: (request: { time: number }) => boolean,
  canAdoptPlayingScene?: (
    previous: string,
    next: string,
    active: readonly { scene: string; generation: string; time: number }[]
  ) => boolean,
  canBufferPlayback?: () => boolean | undefined
) {
  let time = 0;
  let id = 0;
  const ticks = new Map<number, (refresh?: number) => void>();
  const events: string[] = [];
  const lease = (value: string) => ({
    value,
    release: vi.fn(() => {
      events.push(`release ${value}`);
    }),
  });
  const prepared = lease('prepared');
  const captured = lease('captured');
  const completed = lease('completed');
  const publishTimes: number[] = [];
  const dependencies = {
    ...(coalesce
      ? {
          canCoalesceInteraction: (left: string, right: string) =>
            left.startsWith('drag:') && right.startsWith('drag:'),
        }
      : {}),
    ...(canAdoptPlayingScene ? { canAdoptPlayingScene } : {}),
    allowPreparedPlayingFrames,
    ...(publicationReady ? { publicationReady } : {}),
    ...(fillPlaybackDeadlines ? { fillPlaybackDeadlines } : {}),
    ...(canCapture ? { canCapture } : {}),
    ...(canBufferPlayback ? { canBufferPlayback } : {}),
    maximumInFlight: () => maximumInFlight,
    requestTick: (callback: (refresh?: number) => void) => {
      ticks.set(++id, callback);
      return id;
    },
    cancelTick: (key: number) => {
      ticks.delete(key);
    },
    now: () => time,
    sampleTime: vi.fn(() => time / 1000),
    prepare: vi.fn(async (_request: unknown, _signal: AbortSignal) => {
      events.push('prepare');
      return prepared;
    }),
    capture: vi.fn(
      (
        _prepared: string,
        _time: number,
        _signal: AbortSignal
      ): typeof captured | Promise<typeof captured> => {
        events.push('capture');
        return captured;
      }
    ),
    render: vi.fn(
      (
        _prepared: string,
        _captured: string,
        _request: unknown,
        _signal: AbortSignal,
        _retainCapture?: () => () => void
      ): typeof completed | Promise<typeof completed> => {
        events.push('render');
        return completed;
      }
    ),
    publish: vi.fn((_completed: string) => {
      events.push('publish');
      publishTimes.push(time);
    }),
    onError: vi.fn(),
  };
  const scheduler = createReviewPreviewPresentation(dependencies);
  const state: ReviewPresentationState<string> = {
    scene: 'scene',
    generation: '1',
    visible: true,
    playing: true,
    interacting: false,
    frameRate: 30,
    detailedPaused: false,
    pausedTime: 1.234567,
  };
  const step = async (now: number, refresh?: number) => {
    time = now;
    const callbacks = [...ticks.values()];
    ticks.clear();
    callbacks.forEach((callback) => callback(refresh));
    await flush();
  };
  return {
    scheduler,
    dependencies,
    state,
    step,
    ticks,
    events,
    lease,
    prepared,
    captured,
    completed,
    publishTimes,
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
  };
}

it.each([false, true])(
  'stages one advancing frame before the clock starts and publishes it without another render (prepared tick %s)',
  async (preparedTick) => {
    const f = fixture(preparedTick, 3);
    const gate = deferred<typeof f.completed>();
    const primed = vi.fn();
    const phases: (string | undefined)[] = [];
    const requestTick = f.dependencies.requestTick;
    Object.assign(f.dependencies, {
      requestTick(callback: () => void, phase?: string) {
        phases.push(phase);
        return requestTick(callback);
      },
    });
    let audioTime = 0;
    Object.assign(f.dependencies, {
      onPrimed: primed,
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
    });
    f.dependencies.sampleTime.mockReturnValueOnce(1 / 30);
    f.dependencies.render.mockReturnValueOnce(gate.promise);
    const preparing = { ...f.state, priming: true };
    try {
      f.scheduler.update(preparing);
      expect(phases).toEqual([]);
      await f.step(0);
      expect(f.dependencies.render).toHaveBeenCalledOnce();
      expect(primed).not.toHaveBeenCalled();
      gate.resolve(f.completed);
      await flush();
      await f.step(100);
      expect(primed).toHaveBeenCalledOnce();
      expect(f.dependencies.publish).not.toHaveBeenCalled();
      expect(f.dependencies.render).toHaveBeenCalledOnce();
      expect(f.completed.release).not.toHaveBeenCalled();
      expect(f.scheduler.update(f.state)).toBe(true);
      expect(phases.at(-1)).toBe(preparedTick ? 'prepared-playing-frame' : 'after-paint');
      audioTime = 2 / 30;
      await f.step(116);
      expect(f.dependencies.publish).toHaveBeenCalledOnce();
      expect(f.dependencies.render).toHaveBeenCalledOnce();
      expect(f.completed.release).toHaveBeenCalledOnce();
    } finally {
      f.scheduler.dispose();
    }
  }
);

it('releases a staged Play frame on cancellation and does not publish it after a new scene', async () => {
  const f = fixture(true, 3);
  const primed = vi.fn();
  Object.assign(f.dependencies, { onPrimed: primed });
  const preparing = { ...f.state, priming: true };
  try {
    f.scheduler.update(preparing);
    await f.step(0);
    expect(primed).toHaveBeenCalledOnce();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    f.scheduler.update({ ...f.state, visible: false, playing: false });
    await flush();
    expect(f.completed.release).toHaveBeenCalledOnce();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    expect(f.scheduler.update({ ...f.state, scene: 'different', generation: '2' })).toBe(false);
    await f.step(100);
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  } finally {
    f.scheduler.dispose();
  }
});

it('primes current Play frame without a paint tick and keeps live publication tick-scheduled', async () => {
  const f = fixture(true, 3);
  const staleGate = deferred<typeof f.completed>();
  const currentGate = deferred<typeof f.completed>();
  const staleOutput = f.lease('stale');
  const primed = vi.fn();
  let audioTime = 0;
  const settle = async () => {
    await flush();
    await flush();
    await flush();
  };
  Object.assign(f.dependencies, {
    onPrimed: primed,
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
  });
  f.dependencies.sampleTime.mockReturnValue(1 / 30);
  f.dependencies.render
    .mockReturnValueOnce(staleGate.promise)
    .mockReturnValueOnce(currentGate.promise);
  try {
    f.scheduler.update({ ...f.state, priming: true, scene: 'stale', generation: '1' });
    await settle();
    expect(f.dependencies.render).toHaveBeenCalledOnce();
    const staleSignal = f.dependencies.render.mock.calls[0]![3];
    f.scheduler.update({ ...f.state, priming: true, scene: 'current', generation: '2' });
    expect(staleSignal.aborted).toBe(true);
    staleGate.resolve(staleOutput);
    await settle();
    expect(staleOutput.release).toHaveBeenCalledOnce();
    expect(f.captured.release).toHaveBeenCalledOnce();
    expect(f.prepared.release).toHaveBeenCalledOnce();
    expect(primed).not.toHaveBeenCalled();
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
    expect(f.dependencies.render.mock.calls[1]![2]).toMatchObject({
      scene: 'current',
      generation: '2',
    });
    currentGate.resolve(f.completed);
    await settle();
    expect(primed).toHaveBeenCalledOnce();
    expect(primed.mock.calls[0]![0]).toMatchObject({
      scene: 'current',
      generation: '2',
      time: 1 / 30,
    });
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    expect(f.completed.release).not.toHaveBeenCalled();
    expect(f.ticks.size).toBe(0);
    expect(f.scheduler.update({ ...f.state, scene: 'current', generation: '2' })).toBe(true);
    await settle();
    expect(f.ticks.size).toBe(1);
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    audioTime = 2 / 30;
    await f.step(116);
    expect(f.dependencies.publish).toHaveBeenCalledExactlyOnceWith(
      'completed',
      {
        scene: 'current',
        generation: '2',
        quality: 'selected',
        time: 1 / 30,
        deadlineSlots: 3,
      },
      false,
      2 / 30 - 0.25 / 30
    );
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
    expect(f.completed.release).toHaveBeenCalledOnce();
    expect(f.dependencies.onError).not.toHaveBeenCalled();
  } finally {
    staleGate.resolve(staleOutput);
    currentGate.resolve(f.completed);
    f.scheduler.dispose();
  }
});

it('coalesces synchronous priming updates before microtask without duplicating or leaving prior ticks', async () => {
  const f = fixture(true, 3);
  const primed = vi.fn();
  const settle = async () => {
    await flush();
    await flush();
    await flush();
  };
  let allowCapture = true;
  Object.assign(f.dependencies, {
    onPrimed: primed,
    canCapture: () => allowCapture,
  });
  try {
    f.scheduler.update({ ...f.state, playing: false });
    expect(f.ticks.size).toBe(1);
    f.scheduler.update({ ...f.state, priming: true, scene: 'stale', generation: '1' });
    expect(f.ticks.size).toBe(0);
    f.scheduler.wake();
    f.scheduler.update({ ...f.state, priming: true, scene: 'current', generation: '2' });
    await settle();
    expect(f.dependencies.prepare).toHaveBeenCalledOnce();
    expect(f.dependencies.prepare.mock.calls[0]![0]).toMatchObject({
      scene: 'current',
      generation: '2',
    });
    expect(f.dependencies.render).toHaveBeenCalledOnce();
    expect(primed).toHaveBeenCalledOnce();
    expect(f.ticks.size).toBe(0);
    allowCapture = false;
    f.scheduler.update({ ...f.state, priming: true, scene: 'blocked', generation: '3' });
    await settle();
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
    expect(f.dependencies.render).toHaveBeenCalledOnce();
    expect(primed).toHaveBeenCalledOnce();
    expect(f.ticks.size).toBe(0);
    expect(f.dependencies.onError).not.toHaveBeenCalled();
  } finally {
    f.scheduler.dispose();
  }
});

it.each(['capture', 'render'] as const)(
  'reports priming %s failure once, releases leases and stops without a paint tick',
  async (stage) => {
    const f = fixture(true, 3);
    const primed = vi.fn();
    const failure = new Error(`priming ${stage} failed`);
    const settle = async () => {
      await flush();
      await flush();
      await flush();
    };
    Object.assign(f.dependencies, { onPrimed: primed });
    if (stage === 'capture') f.dependencies.capture.mockRejectedValueOnce(failure);
    else f.dependencies.render.mockRejectedValueOnce(failure);
    try {
      f.scheduler.update({ ...f.state, priming: true });
      await settle();
      await settle();
      expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(failure);
      expect(f.dependencies.prepare).toHaveBeenCalledOnce();
      expect(f.prepared.release).toHaveBeenCalledOnce();
      expect(f.captured.release).toHaveBeenCalledTimes(stage === 'render' ? 1 : 0);
      expect(primed).not.toHaveBeenCalled();
      expect(f.ticks.size).toBe(0);
    } finally {
      f.scheduler.dispose();
    }
  }
);

it('publishes the ready frame while advisory preparation still owns its captured inputs', async () => {
  const f = fixture();
  const held = deferred<void>();
  let releaseInputs: (() => void) | undefined;
  f.dependencies.render.mockImplementationOnce((_, __, ___, ____, retainCapture) => {
    releaseInputs = retainCapture!();
    void held.promise.then(releaseInputs);
    return f.completed;
  });
  try {
    f.scheduler.update(f.state);
    await f.step(0);
    expect(f.dependencies.publish).toHaveBeenCalledOnce();
    expect(f.completed.release).toHaveBeenCalledOnce();
    expect(f.captured.release).not.toHaveBeenCalled();
    held.resolve();
    await flush();
    releaseInputs?.();
    expect(f.captured.release).toHaveBeenCalledOnce();
  } finally {
    held.resolve();
    f.scheduler.dispose();
  }
});

it('observes every playing refresh while a regular frame owns the only render slot', async () => {
  const f = fixture();
  const held = deferred<typeof f.completed>();
  const observed: number[] = [];
  const clock = vi.fn(() => observed.push(f.dependencies.now()));
  const bufferedDisplayClock = vi.fn(() => undefined);
  Object.assign(f.dependencies, { observePlaybackClock: clock, bufferedDisplayClock });
  f.dependencies.render.mockReturnValueOnce(held.promise);
  try {
    f.scheduler.update(f.state);
    for (const tick of [0, 16, 33, 50]) await f.step(tick);
    expect(f.dependencies.render).toHaveBeenCalledOnce();
    expect(f.dependencies.sampleTime).toHaveBeenCalledOnce();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    expect(bufferedDisplayClock).not.toHaveBeenCalled();
    expect(observed).toEqual([0, 16, 33, 50]);
    held.resolve(f.completed);
    await flush();
    f.scheduler.update({ ...f.state, playing: false });
    await f.step(66);
    expect(observed).toEqual([0, 16, 33, 50]);
  } finally {
    held.resolve(f.completed);
    f.scheduler.dispose();
  }
});

it.each(['invalidate', 'dispose'] as const)(
  'holds captured input through pending render and releases late output after %s',
  async (kind) => {
    const f = fixture();
    const waiting = deferred<typeof f.completed>();
    f.dependencies.render.mockReturnValueOnce(waiting.promise);
    f.scheduler.update(f.state);
    await f.step(0);
    expect(f.dependencies.render).toHaveBeenCalledOnce();
    const signal = f.dependencies.render.mock.calls[0]![3];
    expect(f.captured.release).not.toHaveBeenCalled();
    expect(f.prepared.release).not.toHaveBeenCalled();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    if (kind === 'invalidate') f.scheduler.update({ ...f.state, generation: '2', scene: 'new' });
    else f.scheduler.dispose();
    expect(signal.aborted).toBe(true);
    await f.step(40);
    expect(f.dependencies.prepare).toHaveBeenCalledOnce();
    waiting.resolve(f.completed);
    await flush();
    expect(f.completed.release).toHaveBeenCalledOnce();
    expect(f.captured.release).toHaveBeenCalledOnce();
    expect(f.prepared.release).toHaveBeenCalledOnce();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    if (kind === 'invalidate') {
      await f.step(80);
      expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
      expect(f.dependencies.publish).toHaveBeenCalledOnce();
    }
    f.scheduler.dispose();
  }
);

it.each([15, 24, 30, 60])(
  'keeps %i FPS publication slots within one browser tick without source callbacks',
  async (frameRate) => {
    const f = fixture();
    f.scheduler.update({ ...f.state, frameRate });
    for (let now = 0; now <= 1000; now += 5) await f.step(now);
    expect(f.publishTimes.length).toBe(Math.floor(frameRate) + 1);
    for (let i = 0; i < f.publishTimes.length; i++) {
      const slot = (i * 1000) / frameRate;
      expect(f.publishTimes[i]!).toBeGreaterThanOrEqual(slot - 0.1);
      expect(f.publishTimes[i]!).toBeLessThanOrEqual(slot + 5);
    }
    expect(f.dependencies.capture.mock.calls.at(-1)![1]).toBeGreaterThan(0.9);
    expect(f.dependencies.onError).not.toHaveBeenCalled();
    f.scheduler.dispose();
    expect(f.ticks.size).toBe(0);
  }
);

it('keeps one active prepare and only the latest pending description without capturing ahead', async () => {
  const f = fixture();
  const wait = deferred<typeof f.prepared>();
  f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
  f.scheduler.update(f.state);
  await f.step(0);
  const signal = f.dependencies.prepare.mock.calls[0]![1];
  f.scheduler.update({ ...f.state, generation: '2', scene: 'second' });
  await f.step(50);
  f.scheduler.update({ ...f.state, generation: '3', scene: 'latest' });
  await f.step(100);
  expect(signal.aborted).toBe(true);
  expect(f.dependencies.prepare).toHaveBeenCalledOnce();
  expect(f.dependencies.capture).not.toHaveBeenCalled();
  wait.resolve(f.prepared);
  await flush();
  expect(f.prepared.release).toHaveBeenCalledOnce();
  await f.step(150);
  expect(f.dependencies.prepare.mock.calls[1]![0]).toMatchObject({
    scene: 'latest',
    generation: '3',
  });
  expect(f.dependencies.capture.mock.calls[0]![1]).toBe(0.15);
  expect(f.events.slice(-6)).toEqual([
    'capture',
    'render',
    'publish',
    'release completed',
    'release captured',
    'release prepared',
  ]);
  f.scheduler.dispose();
});

it('renders detailed pause exactly once at the supplied time and cancels it on resume', async () => {
  const f = fixture();
  const paused = { ...f.state, playing: false, detailedPaused: true };
  f.scheduler.update(paused);
  await f.step(500);
  expect(f.dependencies.prepare.mock.calls[0]![0]).toMatchObject({
    quality: 'detailed',
    time: paused.pausedTime,
  });
  expect(f.dependencies.capture.mock.calls[0]![1]).toBe(paused.pausedTime);
  expect(f.dependencies.sampleTime).not.toHaveBeenCalled();
  expect(f.ticks.size).toBe(0);
  const wait = deferred<typeof f.prepared>();
  f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
  f.scheduler.update({ ...paused, pausedTime: 2.345678 });
  await f.step(550);
  f.scheduler.update({ ...paused, playing: true });
  expect(f.dependencies.prepare.mock.calls[1]![1].aborted).toBe(true);
  wait.resolve(f.prepared);
  await flush();
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  await f.step(600);
  expect(f.dependencies.prepare.mock.calls[2]![0]).toMatchObject({ quality: 'selected' });
  expect(f.dependencies.capture.mock.calls[1]![1]).toBe(0.6);
  f.scheduler.dispose();
});

it.each(['hide', 'dispose', 'seek'] as const)(
  'rejects a stale prepared result after %s and releases it',
  async (reason) => {
    const f = fixture();
    const wait = deferred<typeof f.prepared>();
    f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
    f.scheduler.update(f.state);
    await f.step(0);
    if (reason === 'dispose') f.scheduler.dispose();
    else f.scheduler.update({ ...f.state, visible: reason !== 'hide', generation: 'new' });
    wait.resolve(f.prepared);
    await flush();
    expect(f.prepared.release).toHaveBeenCalledOnce();
    expect(f.dependencies.capture).not.toHaveBeenCalled();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    expect(f.dependencies.onError).not.toHaveBeenCalled();
    if (reason !== 'seek') expect(f.ticks.size).toBe(0);
    f.scheduler.dispose();
  }
);

it.each(['prepare', 'capture', 'render', 'publish'] as const)(
  'reports %s failure once, releases leases and recovers on explicit retry',
  async (stage) => {
    const f = fixture();
    const error = new Error('failed');
    if (stage === 'prepare') f.dependencies.prepare.mockRejectedValueOnce(error);
    else
      f.dependencies[stage].mockImplementationOnce(() => {
        throw error;
      });
    f.scheduler.update(f.state);
    await f.step(0);
    expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(f.prepared.release).toHaveBeenCalledTimes(stage === 'prepare' ? 0 : 1);
    expect(f.captured.release).toHaveBeenCalledTimes(
      stage === 'render' || stage === 'publish' ? 1 : 0
    );
    expect(f.completed.release).toHaveBeenCalledTimes(stage === 'publish' ? 1 : 0);
    expect(f.ticks.size).toBe(0);
    await f.step(100);
    expect(f.dependencies.prepare).toHaveBeenCalledOnce();
    f.scheduler.invalidate();
    await f.step(150);
    expect(f.dependencies.publish).toHaveBeenCalled();
    f.scheduler.dispose();
  }
);

it('ignores stale preparation rejection and checks generation after synchronous render', async () => {
  const f = fixture();
  const wait = deferred<typeof f.prepared>();
  f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
  f.scheduler.update(f.state);
  await f.step(0);
  f.scheduler.invalidate();
  wait.reject(new Error('aborted preparation'));
  await flush();
  expect(f.dependencies.onError).not.toHaveBeenCalled();
  f.dependencies.render.mockImplementationOnce(() => {
    f.scheduler.dispose();
    return f.completed;
  });
  await f.step(50);
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  expect(f.completed.release).toHaveBeenCalledOnce();
  expect(f.captured.release).toHaveBeenCalledOnce();
  expect(f.prepared.release).toHaveBeenCalledOnce();
});

it.each(['playing', 'interacting'] as const)(
  'admits slow %s composition without an extra publication-period idle',
  async (mode) => {
    const f = fixture();
    f.dependencies.render.mockImplementation(() => {
      f.advance(50);
      return f.completed;
    });
    f.scheduler.update({
      ...f.state,
      playing: mode === 'playing',
      interacting: mode === 'interacting',
    });
    await f.step(0);
    expect(f.publishTimes).toEqual([50]);
    if (mode === 'interacting')
      f.scheduler.update({
        ...f.state,
        playing: false,
        interacting: true,
        generation: '2',
        scene: 'changed',
      });
    await f.step(66);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
    expect(f.publishTimes).toEqual([50, 116]);
    expect(f.completed.release).toHaveBeenCalledTimes(2);
    f.scheduler.dispose();
  }
);

it('holds early completed frames until publication cadence instead of discarding rendered work', async () => {
  const f = fixture();
  f.dependencies.render.mockImplementationOnce(() => {
    f.advance(50);
    return f.completed;
  });
  f.scheduler.update(f.state);
  await f.step(0);
  await f.step(66);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  expect(f.publishTimes).toEqual([50]);
  expect(f.completed.release).toHaveBeenCalledTimes(1);
  expect(f.captured.release).toHaveBeenCalledTimes(1);
  expect(f.prepared.release).toHaveBeenCalledTimes(1);
  await f.step(100);
  expect(f.publishTimes).toEqual([50, 100]);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  expect(f.completed.release).toHaveBeenCalledTimes(2);
  expect(f.dependencies.onError).not.toHaveBeenCalled();
  f.scheduler.dispose();
});

it('retains a detailed pause request until publication cadence permits its exact-time one shot', async () => {
  const f = fixture();
  f.dependencies.render.mockImplementationOnce(() => {
    f.advance(50);
    return f.completed;
  });
  f.scheduler.update(f.state);
  await f.step(0);
  const paused = { ...f.state, playing: false, detailedPaused: true, pausedTime: 2.345678 };
  f.scheduler.update(paused);
  await f.step(66);
  expect(f.dependencies.prepare).toHaveBeenCalledOnce();
  expect(f.ticks.size).toBe(1);
  await f.step(84);
  expect(f.dependencies.capture.mock.lastCall![1]).toBe(paused.pausedTime);
  expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({
    quality: 'detailed',
    time: paused.pausedTime,
  });
  expect(f.publishTimes).toEqual([50, 84]);
  expect(f.ticks.size).toBe(0);
  await f.step(200);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  f.scheduler.dispose();
});

it('renders a paused interaction only after scene changes or explicit source invalidation', async () => {
  const f = fixture();
  const state = { ...f.state, playing: false, interacting: true };
  f.scheduler.update(state);
  await f.step(0);
  await f.step(40);
  await f.step(80);
  expect(f.dependencies.prepare).toHaveBeenCalledOnce();
  f.scheduler.update({ ...state, scene: 'changed', generation: '2' });
  await f.step(120);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  f.scheduler.invalidate();
  await f.step(160);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
  f.scheduler.update({ ...state, interacting: false, detailedPaused: true });
  await f.step(200);
  expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({ quality: 'detailed' });
  f.scheduler.dispose();
  expect(f.ticks.size).toBe(0);
});

it('retains a changed paused interaction after a completion falls before the publication cap', async () => {
  const f = fixture();
  f.dependencies.render.mockImplementationOnce(() => {
    f.advance(50);
    return f.completed;
  });
  const state = { ...f.state, playing: false, interacting: true };
  f.scheduler.update(state);
  await f.step(0);
  f.scheduler.update({ ...state, scene: 'changed', generation: '2' });
  await f.step(66);
  expect(f.publishTimes).toEqual([50]);
  await f.step(100);
  expect(f.publishTimes).toEqual([50, 100]);
  expect(f.dependencies.onError).not.toHaveBeenCalled();
  f.scheduler.dispose();
});

it.each(['invalidate', 'hidden', 'dispose'] as const)(
  'releases a completed frame waiting for cadence after %s',
  async (reason) => {
    const f = fixture();
    f.dependencies.render.mockImplementationOnce(() => {
      f.advance(50);
      return f.completed;
    });
    f.scheduler.update(f.state);
    await f.step(0);
    await f.step(66);
    expect(f.completed.release).toHaveBeenCalledTimes(1);
    if (reason === 'dispose') f.scheduler.dispose();
    else if (reason === 'hidden') f.scheduler.update({ ...f.state, visible: false });
    else f.scheduler.invalidate();
    await flush();
    expect(f.completed.release).toHaveBeenCalledTimes(2);
    expect(f.captured.release).toHaveBeenCalledTimes(2);
    expect(f.prepared.release).toHaveBeenCalledTimes(2);
    expect(f.publishTimes).toEqual([50]);
    expect(f.dependencies.onError).not.toHaveBeenCalled();
    f.scheduler.dispose();
    expect(f.ticks.size).toBe(0);
  }
);

it('keeps 30 FPS cadence when browser ticks are quantized to tenths of a millisecond', async () => {
  const f = fixture();
  f.scheduler.update(f.state);
  for (let frame = 0; frame <= 10; frame++) await f.step(Math.round((frame * 1000) / 3) / 10);
  expect(f.publishTimes).toHaveLength(11);
  f.scheduler.dispose();
});

it('publishes every available tick when no frame-rate limit is selected', async () => {
  const f = fixture();
  f.scheduler.update({ ...f.state, frameRate: null });
  for (let now = 0; now <= 30; now += 5) await f.step(now);
  expect(f.publishTimes).toEqual([0, 5, 10, 15, 20, 25, 30]);
  f.scheduler.dispose();
});

it('admits browser preparation after paint and cancels both callback phases', () => {
  vi.useFakeTimers();
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  try {
    const clock = createReviewPresentationPaintClock();
    const run = vi.fn();
    const cancelledFrame = clock.requestTick(run);
    clock.cancelTick(cancelledFrame);
    expect(frames.size).toBe(0);
    const cancelledTask = clock.requestTick(run);
    frames.get(id)!(0);
    clock.cancelTick(cancelledTask);
    vi.runOnlyPendingTimers();
    expect(run).not.toHaveBeenCalled();
    clock.requestTick(run);
    frames.get(id)!(0);
    expect(run).not.toHaveBeenCalled();
    vi.runOnlyPendingTimers();
    expect(run).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

function browserClockFixture(
  allowPreparedPlayingFrames: boolean,
  canAdoptPlayingScene?: (
    previous: string,
    next: string,
    active: readonly { scene: string; generation: string; time: number }[]
  ) => boolean
) {
  vi.useFakeTimers();
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  const f = fixture(
    allowPreparedPlayingFrames,
    1,
    false,
    undefined,
    undefined,
    undefined,
    canAdoptPlayingScene
  );
  Object.assign(f.dependencies, createReviewPresentationPaintClock());
  return {
    ...f,
    frames,
    async frame(time: number) {
      f.advance(time - now);
      now = time;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(time));
      await flush();
    },
    async task() {
      await vi.runOnlyPendingTimersAsync();
      await flush();
    },
    dispose() {
      f.scheduler.dispose();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}

it('admits only opted-in successfully published steady playing frames without another task', async () => {
  const f = browserClockFixture(true);
  try {
    f.scheduler.update(f.state);
    await f.frame(0);
    expect(f.dependencies.prepare).not.toHaveBeenCalled();
    await f.task();
    expect(f.dependencies.publish).toHaveBeenCalledOnce();
    await f.frame(40);
    expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    f.scheduler.update({ ...f.state, generation: '2', scene: 'latest' });
    await f.frame(80);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
    await f.task();
    expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({
      generation: '2',
      scene: 'latest',
    });
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
    f.scheduler.invalidate();
    await f.frame(120);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(3);
    await f.task();
    expect(f.dependencies.publish).toHaveBeenCalledTimes(4);
    f.scheduler.dispose();
    expect(f.frames.size).toBe(0);
  } finally {
    f.dispose();
  }
});

it('keeps non-opted-in playing producers behind the after-paint task', async () => {
  const f = browserClockFixture(false);
  try {
    f.scheduler.update(f.state);
    await f.frame(0);
    await f.task();
    await f.frame(40);
    expect(f.dependencies.publish).toHaveBeenCalledOnce();
    await f.task();
    expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  } finally {
    f.dispose();
  }
});

it.each([
  { playing: false, interacting: false, detailedPaused: true },
  { playing: true, interacting: true, detailedPaused: false },
])('keeps paused and interacting admission after paint: %j', async (mode) => {
  const f = browserClockFixture(true);
  try {
    f.scheduler.update({ ...f.state, ...mode });
    await f.frame(0);
    expect(f.dependencies.prepare).not.toHaveBeenCalled();
    await f.task();
    f.scheduler.update({ ...f.state, ...mode, scene: 'changed', generation: '2' });
    await f.frame(40);
    expect(f.dependencies.prepare).toHaveBeenCalledOnce();
    await f.task();
    expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  } finally {
    f.dispose();
  }
});

it('revokes prepared frame admission across visibility and failed publication', async () => {
  const f = browserClockFixture(true);
  try {
    f.scheduler.update(f.state);
    await f.frame(0);
    await f.task();
    f.scheduler.update({ ...f.state, visible: false });
    f.scheduler.update(f.state);
    await f.frame(40);
    expect(f.dependencies.publish).toHaveBeenCalledOnce();
    f.dependencies.publish.mockImplementationOnce(() => {
      throw new Error('publication failed');
    });
    await f.task();
    expect(f.dependencies.onError).toHaveBeenCalledOnce();
    f.scheduler.invalidate();
    await f.frame(80);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
    await f.task();
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});

async function warmConcurrentFixture() {
  const f = fixture(true, 2);
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(0);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  f.dependencies.prepare.mockClear();
  f.dependencies.capture.mockClear();
  f.dependencies.render.mockClear();
  f.dependencies.publish.mockClear();
  f.prepared.release.mockClear();
  f.captured.release.mockClear();
  f.completed.release.mockClear();
  return f;
}

it('overlaps two playing renders, backpressures a third and publishes reversed completions in order', async () => {
  const f = await warmConcurrentFixture();
  const first = deferred<typeof f.completed>();
  const second = deferred<typeof f.completed>();
  const one = f.lease('one'),
    two = f.lease('two');
  f.dependencies.render.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(17);
  await f.step(34);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  await f.step(51);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  second.resolve(two);
  await flush();
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  first.resolve(one);
  await flush();
  await flush();
  expect(f.dependencies.publish.mock.calls[0]?.[0]).toBe('one');
  await f.step(68);
  await flush();
  expect(f.dependencies.publish.mock.calls[1]?.[0]).toBe('two');
  f.scheduler.dispose();
  await flush();
  expect(one.release).toHaveBeenCalledOnce();
  expect(two.release).toHaveBeenCalledOnce();
});

it.each(['invalidate', 'dispose'] as const)(
  'drains both active requests after %s before another generation can prepare',
  async (operation) => {
    const f = await warmConcurrentFixture();
    const one = deferred<typeof f.completed>(),
      two = deferred<typeof f.completed>();
    const first = f.lease('one'),
      second = f.lease('two');
    f.dependencies.render.mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
    f.scheduler.update({ ...f.state, frameRate: 60 });
    await f.step(17);
    await f.step(34);
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
    if (operation === 'dispose') f.scheduler.dispose();
    else f.scheduler.update({ ...f.state, generation: 'next', frameRate: 60 });
    for (const call of f.dependencies.render.mock.calls) expect(call[3].aborted).toBe(true);
    two.resolve(second);
    await flush();
    await f.step(51);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
    one.resolve(first);
    await flush();
    await flush();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    expect(first.release).toHaveBeenCalledOnce();
    expect(second.release).toHaveBeenCalledOnce();
    expect(f.captured.release).toHaveBeenCalledTimes(2);
    await f.step(68);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(operation === 'dispose' ? 2 : 3);
    f.scheduler.dispose();
    await flush();
  }
);

it('aborts the sibling request after a render failure and retains its input until it settles', async () => {
  const f = await warmConcurrentFixture();
  const one = deferred<typeof f.completed>(),
    two = deferred<typeof f.completed>();
  f.dependencies.render.mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(17);
  await f.step(34);
  const failure = new Error('queue failed');
  one.reject(failure);
  await flush();
  expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(f.dependencies.render.mock.calls[1]![3].aborted).toBe(true);
  expect(f.captured.release).toHaveBeenCalledTimes(1);
  two.resolve(f.completed);
  await flush();
  await flush();
  expect(f.captured.release).toHaveBeenCalledTimes(2);
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  await f.step(68);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  f.scheduler.dispose();
});

it('keeps cold scene preparation single until its first frame has published', async () => {
  const f = fixture(true, 2);
  const preparing = deferred<typeof f.prepared>();
  f.dependencies.prepare.mockReturnValueOnce(preparing.promise);
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(0);
  await f.step(17);
  expect(f.dependencies.prepare).toHaveBeenCalledOnce();
  expect(f.dependencies.render).not.toHaveBeenCalled();
  preparing.resolve(f.prepared);
  await flush();
  await flush();
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  f.scheduler.dispose();
});

it('finishes a compatible paused gesture frame before preparing only the latest pending position', async () => {
  const f = fixture(false, 1, true);
  const wait = deferred<typeof f.prepared>();
  f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
  f.scheduler.update({ ...f.state, playing: false, interacting: true, scene: 'drag:1' });
  await f.step(0);
  const signal = f.dependencies.prepare.mock.calls[0]![1];
  f.scheduler.update({
    ...f.state,
    playing: false,
    interacting: true,
    generation: '2',
    scene: 'drag:2',
  });
  f.scheduler.update({
    ...f.state,
    playing: false,
    interacting: true,
    generation: '3',
    scene: 'drag:3',
  });
  await f.step(50);
  expect(signal.aborted).toBe(false);
  wait.resolve(f.prepared);
  await flush();
  await flush();
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  expect(f.dependencies.prepare).toHaveBeenCalledOnce();
  await f.step(100);
  expect(f.dependencies.prepare.mock.calls.at(-1)![0]).toMatchObject({
    scene: 'drag:3',
    generation: '3',
  });
  expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  f.scheduler.dispose();
});

it('publishes the latest compatible gesture without waiting for a playback tick', async () => {
  const f = fixture(false, 1, true);
  const scheduler = createReviewPreviewPresentation({
    ...f.dependencies,
    allowImmediateInteractionFrames: true,
  });
  const state = { ...f.state, playing: false, interacting: true, scene: 'drag:1' };
  scheduler.update(state);
  await f.step(0);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  const drawing = deferred<typeof f.completed>();
  f.dependencies.render.mockReturnValueOnce(drawing.promise);
  scheduler.update({ ...state, scene: 'drag:2', generation: '2' });
  await flush();
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
  scheduler.update({ ...state, scene: 'drag:3', generation: '3' });
  scheduler.update({ ...state, scene: 'drag:4', generation: '4' });
  await flush();
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);
  drawing.resolve(f.completed);
  await flush();
  await flush();
  expect(f.dependencies.prepare.mock.calls.at(-1)?.[0]).toMatchObject({ scene: 'drag:4' });
  expect(f.dependencies.publish).toHaveBeenCalledTimes(3);

  scheduler.update({ ...state, scene: 'drag:5', generation: '5' });
  scheduler.update({ ...state, scene: 'drag:5', generation: '6', pausedTime: 2 });
  await flush();
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(3);
  await f.step(40);
  expect(f.dependencies.prepare.mock.calls.at(-1)?.[0]).toMatchObject({ time: 2, generation: '6' });
  scheduler.dispose();
});

it.each(['seek', 'end', 'scene'] as const)(
  'still cancels an interacting frame after incompatible %s',
  async (change) => {
    const f = fixture(false, 1, true),
      wait = deferred<typeof f.prepared>();
    f.dependencies.prepare.mockImplementationOnce(() => wait.promise);
    const initial = { ...f.state, playing: false, interacting: true, scene: 'drag:1' };
    f.scheduler.update(initial);
    await f.step(0);
    const signal = f.dependencies.prepare.mock.calls[0]![1];
    f.scheduler.update({
      ...initial,
      generation: '2',
      ...(change === 'seek'
        ? { pausedTime: 2 }
        : change === 'end'
          ? { interacting: false }
          : { scene: 'replacement' }),
    });
    expect(signal.aborted).toBe(true);
    wait.resolve(f.prepared);
    await flush();
    await flush();
    expect(f.dependencies.publish).not.toHaveBeenCalled();
    f.scheduler.dispose();
  }
);

it('retains a ready frame until the result clock reaches its deadline and cancels it on seek', async () => {
  let due = false;
  const f = fixture(true, 1, false, () => due);
  f.scheduler.update(f.state);
  await f.step(0);
  expect(f.dependencies.render).toHaveBeenCalledOnce();
  await f.step(40);
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  expect(f.completed.release).not.toHaveBeenCalled();
  due = true;
  await f.step(56);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  due = false;
  await f.step(96);
  f.scheduler.invalidate();
  await f.step(113);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  expect(f.completed.release).toHaveBeenCalledTimes(2);
  f.scheduler.dispose();
});

it('returns to the ordinary cadence without delay after eagerly filling the deadline queue', async () => {
  let filling = false;
  const f = fixture(
    true,
    1,
    false,
    () => true,
    () => filling
  );
  f.scheduler.update(f.state);
  await f.step(0);
  filling = true;
  for (let tick = 16; tick <= 160; tick += 16) await f.step(tick);
  filling = false;
  const count = f.dependencies.publish.mock.calls.length;
  await f.step(194);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(count + 1);
  f.scheduler.dispose();
});

it('reclaims a full queue of outgoing frames when one missed refresh crosses the cut', async () => {
  const targets = [0.9, 0.94, 0.97, 1.07];
  const outputs = targets.map((time) => ({
    time,
    image: { value: String(time), release: vi.fn() },
  }));
  let audioTime = 0,
    filled = 0;
  const f = fixture(
    true,
    3,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (audioTime ? filled < targets.length : undefined)
  );
  f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
  f.dependencies.render.mockImplementation(
    (_prepared, _captured, request) =>
      outputs.find((output) => output.time === (request as { time: number }).time)?.image ??
      f.completed
  );
  Object.assign(f.dependencies, {
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
    publicationReady: (request: { time: number }, displayTime?: number) =>
      displayTime === undefined || request.time < 1 === displayTime < 1,
  });
  f.scheduler.update(f.state);
  await f.step(0);
  audioTime = 0.88;
  await f.step(880);
  for (let turn = 0; turn < 24; turn++) await flush();
  expect(filled).toBe(3);
  for (const { image } of outputs) expect(image.release).not.toHaveBeenCalled();
  audioTime = 1.04;
  await f.step(1040);
  for (let turn = 0; turn < 24; turn++) await flush();
  for (const { image } of outputs.slice(0, 3)) expect(image.release).toHaveBeenCalledOnce();
  expect(filled).toBe(4);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['completed']);
  audioTime = 1.12;
  await f.step(1120);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['completed', '1.07']);
  expect(outputs[3]!.image.release).toHaveBeenCalledOnce();
  f.scheduler.dispose();
});

it.each([0.284, 0.008])(
  'publishes the ready cut frame within the physical refresh interval when its PTS is %s ms beyond the point estimate',
  async (differenceMs) => {
    const entry = 1;
    const period = 1000 / 60;
    const origin = entry - ((6 + 2.5) * period + 0.2 + differenceMs) / 1000;
    const targets = [entry - 0.005, entry, entry + 0.012];
    let audioTime = 0;
    let filled = 0;
    const f = fixture(
      true,
      3,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (audioTime ? filled < targets.length : undefined)
    );
    const outputs = targets.map((time) => f.lease(String(time)));
    f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
    f.dependencies.render.mockImplementation(
      (_prepared, _captured, request) =>
        outputs[targets.indexOf((request as { time: number }).time)] ?? f.completed
    );
    Object.assign(f.dependencies, {
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
      publicationReady: (request: { time: number }, displayTime?: number) =>
        displayTime === undefined ||
        (request.time <= displayTime && request.time < entry === displayTime < entry),
    });
    f.scheduler.update(f.state);
    await f.step(0);
    for (let tick = 1; tick <= 5; tick++) {
      audioTime = origin + (tick * period) / 1000;
      await f.step(tick * period);
      for (let turn = 0; turn < 24; turn++) await flush();
    }
    expect(filled).toBe(3);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['completed']);
    audioTime = origin + (6 * period) / 1000;
    await f.step(6 * period);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      String(entry),
    ]);
    expect(outputs[0]!.release).toHaveBeenCalledOnce();
    expect(outputs[1]!.release).toHaveBeenCalledOnce();
    expect(outputs[2]!.release).not.toHaveBeenCalled();
    audioTime = origin + (7 * period) / 1000;
    await f.step(7 * period);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      String(entry),
      String(targets[2]),
    ]);
    f.scheduler.dispose();
  }
);

it('does not discard the nominal outgoing frame when the next interval is still rendering', async () => {
  const period = 1000 / 60;
  const origin = 1 - ((6 + 2.5) * period + 0.5) / 1000;
  const targets = [0.995, 1];
  let audioTime = 0;
  let filled = 0;
  const f = fixture(
    true,
    2,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (audioTime ? filled < targets.length : undefined)
  );
  const outgoing = f.lease('outgoing');
  const incoming = f.lease('incoming');
  const held = deferred<typeof incoming>();
  f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
  f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
    const { time } = request as { time: number };
    return time === targets[0] ? outgoing : time === targets[1] ? held.promise : f.completed;
  });
  Object.assign(f.dependencies, {
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
    publicationReady: (request: { time: number }, displayTime?: number) =>
      displayTime === undefined ||
      (request.time <= displayTime && request.time < 1 === displayTime < 1),
  });
  f.scheduler.update(f.state);
  await f.step(0);
  for (let tick = 1; tick <= 6; tick++) {
    audioTime = origin + (tick * period) / 1000;
    await f.step(tick * period);
    for (let turn = 0; turn < 24; turn++) await flush();
  }
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
    'completed',
    'outgoing',
  ]);
  expect(outgoing.release).toHaveBeenCalledOnce();
  held.resolve(incoming);
  for (let turn = 0; turn < 24; turn++) await flush();
  audioTime = origin + (7 * period) / 1000;
  await f.step(7 * period);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
    'completed',
    'outgoing',
    'incoming',
  ]);
  f.scheduler.dispose();
});

it.each([0.4, 0.92])(
  'keeps the chosen physical phase when a ready PTS misses the interval edge by %s ms',
  async (jitterMs) => {
    const period = 1000 / 60;
    const targets = [1.9, 1.9 + 1 / 30, 1.9 + 2 / 30];
    const origin = targets[0]! + 0.00005 - (9 * period) / 1000;
    let audioTime = 0;
    let filled = 0;
    const f = fixture(
      true,
      3,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (audioTime ? filled < targets.length : undefined)
    );
    const outputs = targets.map((time) => f.lease(String(time)));
    f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
    f.dependencies.render.mockImplementation(
      (_prepared, _captured, request) =>
        outputs[targets.indexOf((request as { time: number }).time)] ?? f.completed
    );
    Object.assign(f.dependencies, {
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
      publicationReady: (request: { time: number }, displayTime?: number) =>
        displayTime === undefined || request.time <= displayTime,
    });
    f.scheduler.update(f.state);
    await f.step(0);
    for (let tick = 1; tick <= 7; tick++) {
      audioTime = origin + (tick * period) / 1000;
      await f.step(tick * period);
      for (let turn = 0; turn < 24; turn++) await flush();
    }
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      String(targets[0]),
    ]);
    audioTime = origin + (8 * period - jitterMs) / 1000;
    await f.step(8 * period);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      String(targets[0]),
      String(targets[1]),
    ]);
    expect(outputs[2]!.release).not.toHaveBeenCalled();
    audioTime = targets[0]!;
    await f.step(8 * period + 200);
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
    f.scheduler.dispose();
  }
);

it.each([
  [30000 / 1001, 60000 / 1001],
  [24000 / 1001, 120],
  [40, 60],
])('retains physical cadence for %s FPS on %s Hz without phase drift', async (fps, hz) => {
  const period = 1000 / hz;
  const targets = Array.from({ length: 180 }, (_, i) => 2 + i / fps);
  const origin = targets[0]! + 0.00005 - (9 * period) / 1000;
  let audioTime = 0;
  let filled = 0;
  const f = fixture(
    true,
    4,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (audioTime ? filled < targets.length : undefined)
  );
  f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
  f.dependencies.render.mockImplementation((_a, _b, request) =>
    f.lease(String((request as { time: number }).time))
  );
  Object.assign(f.dependencies, {
    maximumQueuedFrames: () => 8,
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps }),
    publicationReady: (request: { time: number }, displayTime?: number) =>
      displayTime === undefined || request.time <= displayTime,
  });
  f.scheduler.update({ ...f.state, frameRate: fps });
  await f.step(0);
  for (let tick = 1; tick <= 240; tick++) {
    const refresh = Math.round(tick * period * 10) / 10;
    audioTime = origin + (refresh + (tick % 3 === 0 ? -0.6 : 0.1)) / 1000;
    await f.step(refresh);
    for (let turn = 0; turn < 24; turn++) await flush();
  }
  const shown = f.dependencies.publish.mock.calls.slice(1).map(([value]) => Number(value));
  const times = f.publishTimes.slice(1);
  expect(shown.length).toBeGreaterThan(40);
  for (let i = 1; i < shown.length; i++) {
    expect(shown[i]!).toBeGreaterThan(shown[i - 1]!);
    expect(Math.abs((times[i]! - times[0]!) / 1000 - (shown[i]! - shown[0]!))).toBeLessThan(
      1 / fps + 0.001
    );
  }
  f.scheduler.dispose();
});

it('publishes a due ready frame on a late display callback even with the next frame blocked', async () => {
  const period = 1000 / 60;
  const origin = 1.8;
  let audioTime = 0;
  let filled = 0;
  const f = fixture(
    true,
    2,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (audioTime ? filled < 2 : undefined)
  );
  const ready = f.lease('due-ready');
  const future = deferred<typeof ready>();
  const targets = [2, 2 + 1 / 30];
  f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
  f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
    const time = (request as { time: number }).time;
    return time === targets[0] ? ready : time === targets[1] ? future.promise : f.completed;
  });
  Object.assign(f.dependencies, {
    maximumQueuedFrames: () => 2,
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
  });
  f.scheduler.update(f.state);
  try {
    await f.step(0);
    for (let tick = 1; tick <= 6; tick++) {
      const refresh = tick * period;
      audioTime = origin + refresh / 1000;
      await f.step(refresh, refresh);
      for (let turn = 0; turn < 24; turn++) await flush();
    }
    expect(f.scheduler.readyFrameCount()).toBe(1);
    expect(f.dependencies.publish).toHaveBeenCalledOnce();
    const now = 10 * period + 2;
    audioTime = origin + now / 1000;
    await f.step(now, 7 * period);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      'due-ready',
    ]);
    expect(f.publishTimes.at(-1)).toBe(now);
  } finally {
    future.resolve(f.lease('future'));
    f.scheduler.dispose();
    await flush();
  }
});

it('retains the cadence of a ready frame selected one refresh ahead of the old phase', async () => {
  const period = 1000 / 60;
  const targets = [2, 2 + 1 / 30, 2 + 2 / 30];
  const origin = targets[1]! - (10 * period) / 1000 + 0.00005;
  let audioTime = 0;
  let filled = 0;
  const f = fixture(
    true,
    3,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (audioTime ? filled < targets.length : undefined)
  );
  const outputs = targets.map((time) => f.lease(String(time)));
  const first = deferred<(typeof outputs)[number]>();
  f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
  f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
    const index = targets.indexOf((request as { time: number }).time);
    return index === 0 ? first.promise : (outputs[index] ?? f.completed);
  });
  Object.assign(f.dependencies, {
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
    publicationReady: (request: { time: number }, displayTime?: number) =>
      displayTime === undefined || request.time <= displayTime,
  });
  f.scheduler.update(f.state);
  await f.step(0);
  for (let tick = 1; tick <= 5; tick++) {
    audioTime = origin + (tick * period) / 1000;
    await f.step(tick * period);
    for (let turn = 0; turn < 24; turn++) await flush();
  }
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  first.resolve(outputs[0]!);
  for (let turn = 0; turn < 24; turn++) await flush();
  for (let tick = 6; tick <= 8; tick++) {
    audioTime = origin + (tick * period) / 1000;
    await f.step(tick * period);
    for (let turn = 0; turn < 24; turn++) await flush();
  }
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
    'completed',
    String(targets[0]),
    String(targets[1]),
  ]);
  expect(f.publishTimes.at(-1)).toBeCloseTo(7 * period, 6);
  expect(outputs[2]!.release).not.toHaveBeenCalled();
  audioTime = origin + (9 * period - 0.5) / 1000;
  await f.step(9 * period);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
    'completed',
    String(targets[0]),
    String(targets[1]),
    String(targets[2]),
  ]);
  expect(f.publishTimes.at(-1)! - f.publishTimes.at(-2)!).toBeCloseTo(1000 / 30, 6);
  expect(outputs[2]!.release).toHaveBeenCalledOnce();
  f.scheduler.dispose();
});

it.each([
  { elapsedRefreshes: 1, continuation: 'ready', lagMs: 9.65, selected: 1 },
  { elapsedRefreshes: 1, continuation: 'ready', lagMs: 16.73, selected: 1 },
  { elapsedRefreshes: 1, continuation: 'ready', lagMs: 16.919, selected: 1 },
  { elapsedRefreshes: 1, continuation: 'ready', lagMs: 24.9, selected: 1 },
  { elapsedRefreshes: 1, continuation: 'ready', lagMs: 25.5, selected: 3, holdFollowing: true },
  { elapsedRefreshes: 2, continuation: 'ready', lagMs: 9.65, selected: 3 },
  { elapsedRefreshes: 1, continuation: 'expired', lagMs: 9.65, selected: 2 },
  { elapsedRefreshes: 1, continuation: 'pending', lagMs: 9.65, selected: 2 },
  { elapsedRefreshes: 1, continuation: 'last-opportunity', lagMs: 6, selected: 2 },
])(
  'preserves a legal sequential phase after $elapsedRefreshes refreshes ($continuation, $lagMs ms)',
  async ({ elapsedRefreshes, continuation, lagMs, selected, holdFollowing }) => {
    const fps = 60;
    const period = 1000 / fps;
    const targets = Array.from({ length: 4 }, (_, index) => (107 + index) / fps);
    const origin = targets[0]! + lagMs / 1000 - (8.5 * period) / 1000 - 0.0002;
    let audioTime = 0;
    let filled = 0;
    const f = fixture(
      true,
      4,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (audioTime ? filled < targets.length : undefined)
    );
    const outputs = targets.map((time) => f.lease(String(time)));
    const first = deferred<(typeof outputs)[number]>();
    const next = deferred<(typeof outputs)[number]>();
    const following = deferred<void>();
    f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
    f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
      const index = targets.indexOf((request as { time: number }).time);
      if (index === 0) return first.promise;
      if (index === 1) return next.promise;
      if (index >= 2 && holdFollowing) return following.promise.then(() => outputs[index]!);
      return outputs[index] ?? f.completed;
    });
    const boundary = targets[2]! + 0.004;
    const contains = (request: { time: number }, displayTime: number) =>
      continuation !== 'last-opportunity' || request.time < boundary === displayTime < boundary;
    Object.assign(f.dependencies, {
      maximumQueuedFrames: () => 4,
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps }),
      publicationIntervalContains: contains,
      publicationReady: (request: { time: number }, displayTime?: number) =>
        displayTime === undefined ||
        (request.time <= displayTime &&
          contains(request, displayTime) &&
          !(continuation === 'expired' && request.time === targets[1])),
    });
    f.scheduler.update({ ...f.state, frameRate: fps });
    try {
      await f.step(0);
      for (let tick = 1; tick <= 5; tick++) {
        audioTime = origin + (tick * period) / 1000;
        await f.step(tick * period);
        for (let turn = 0; turn < 24; turn++) await flush();
      }
      expect(f.dependencies.publish).toHaveBeenCalledOnce();
      first.resolve(outputs[0]!);
      for (let turn = 0; turn < 24; turn++) await flush();
      audioTime = origin + (6 * period) / 1000;
      await f.step(6 * period);
      expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
        'completed',
        String(targets[0]),
      ]);
      if (continuation !== 'pending') next.resolve(outputs[1]!);
      following.resolve();
      for (let turn = 0; turn < 24; turn++) await flush();
      audioTime = origin + ((6 + elapsedRefreshes) * period) / 1000;
      await f.step((6 + elapsedRefreshes) * period);
      expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
        'completed',
        String(targets[0]),
        String(targets[selected]),
      ]);
      if (continuation === 'last-opportunity') {
        audioTime = origin + (8 * period) / 1000;
        await f.step(8 * period);
        expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
          'completed',
          String(targets[0]),
          String(targets[2]),
          String(targets[3]),
        ]);
      }
      if (selected === 1) {
        expect(outputs[2]!.release).not.toHaveBeenCalled();
        for (let tick = 8; tick <= 9; tick++) {
          audioTime = origin + (tick * period) / 1000;
          await f.step(tick * period);
        }
        expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
          'completed',
          ...targets.map(String),
        ]);
      }
    } finally {
      first.resolve(outputs[0]!);
      next.resolve(outputs[1]!);
      following.resolve();
      f.scheduler.dispose();
      await flush();
    }
  }
);

it.each([
  { offset: 0.001, expires: true },
  { offset: 0.0024, expires: true },
  { offset: 0.0024, expires: false },
])(
  'uses the last valid refresh only for expiring intervals ($offset, $expires)',
  async ({ offset, expires }) => {
    const fps = 39.52;
    const outgoing = 1219 / fps;
    const boundary = outgoing + 0.005;
    const incoming = 1220 / fps;
    const later = 1221 / fps;
    const targets = [outgoing, incoming, later];
    const period = 1000 / 60;
    const origin = boundary + offset - ((6 + 2.5) * period) / 1000;
    let audioTime = 0;
    let filled = 0;
    const f = fixture(
      true,
      3,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (audioTime ? filled < targets.length : undefined)
    );
    const outputs = targets.map((time) => f.lease(String(time)));
    f.dependencies.sampleTime.mockImplementation(() => (audioTime ? targets[filled++]! : 0));
    f.dependencies.render.mockImplementation(
      (_prepared, _captured, request) =>
        outputs[targets.indexOf((request as { time: number }).time)] ?? f.completed
    );
    Object.assign(f.dependencies, {
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps }),
      publicationFirstUse: (request: { time: number }) =>
        expires && request.time === incoming ? boundary : undefined,
      publicationIntervalContains: (request: { time: number }, displayTime: number) =>
        !expires || request.time < boundary === displayTime < boundary,
      publicationReady: (request: { time: number }, displayTime?: number) =>
        displayTime === undefined ||
        (request.time <= displayTime &&
          (!expires || request.time < boundary === displayTime < boundary)),
    });
    f.scheduler.update({ ...f.state, frameRate: fps });
    await f.step(0);
    for (let tick = 1; tick <= 5; tick++) {
      audioTime = origin + (tick * period) / 1000;
      await f.step(tick * period);
      for (let turn = 0; turn < 24; turn++) await flush();
    }
    expect(filled).toBe(3);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(
      expires ? ['completed', String(outgoing)] : ['completed']
    );
    if (expires) expect(f.publishTimes.at(-1)).toBeCloseTo(5 * period, 6);
    audioTime = origin + (6 * period) / 1000;
    await f.step(6 * period);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(
      expires ? ['completed', String(outgoing), String(incoming)] : ['completed', String(outgoing)]
    );
    expect(outputs[0]!.release).toHaveBeenCalledOnce();
    expect(outputs[1]!.release).toHaveBeenCalledTimes(expires ? 1 : 0);
    expect(outputs[2]!.release).not.toHaveBeenCalled();
    audioTime = origin + (7 * period) / 1000;
    await f.step(7 * period);
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
    f.scheduler.dispose();
  }
);

it.each(['ready', 'cancelled', 'failed'] as const)(
  'admits the next media sample independently of a pending required input (%s)',
  async (resolution) => {
    let filling = false;
    let sampled = 0;
    const f = fixture(
      true,
      4,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (filling ? true : undefined)
    );
    const firstInput = deferred<void>();
    const firstCapture = { ...f.lease('first media'), ready: firstInput.promise };
    const secondCapture = f.lease('second media');
    const firstMedia = deferred<typeof firstCapture>();
    const firstOutput = f.lease('first output');
    const secondOutput = f.lease('second output');
    const observed: string[] = [];
    Object.assign(f.dependencies, {
      performanceObserver: () => (phase: string) => (outcome: string) =>
        observed.push(`${phase}:${outcome}`),
      maximumQueuedFrames: () => 2,
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: 0, fps: 30 }),
    });
    f.dependencies.sampleTime.mockImplementation(() => (filling ? 1 + sampled++ / 30 : 0));
    f.scheduler.update(f.state);
    await f.step(0);
    f.dependencies.capture
      .mockClear()
      .mockImplementationOnce(() => firstMedia.promise)
      .mockImplementationOnce(() => secondCapture);
    f.dependencies.render
      .mockClear()
      .mockImplementation((_prepared, captured) =>
        captured === firstCapture.value ? firstOutput : secondOutput
      );
    filling = true;
    try {
      await f.step(16);
      for (let turn = 0; turn < 12; turn++) await flush();
      expect(f.dependencies.capture).toHaveBeenCalledTimes(1);
      expect(f.dependencies.render).not.toHaveBeenCalled();
      firstMedia.resolve(firstCapture);
      for (let turn = 0; turn < 12; turn++) await flush();
      expect(f.dependencies.capture).toHaveBeenCalledTimes(2);
      expect(f.dependencies.render.mock.calls.map(([, captured]) => captured)).toEqual([
        secondCapture.value,
      ]);
      expect(firstCapture.release).not.toHaveBeenCalled();
      expect(secondCapture.release).toHaveBeenCalledOnce();
      expect(f.scheduler.readyFrameCount()).toBe(0);
      const failure = new Error('Required input failed');
      if (resolution === 'ready') {
        firstInput.resolve();
        for (let turn = 0; turn < 12; turn++) await flush();
        expect(f.scheduler.readyFrameCount()).toBe(2);
        expect(firstCapture.release).toHaveBeenCalledOnce();
      } else if (resolution === 'failed') {
        firstInput.reject(failure);
        for (let turn = 0; turn < 12; turn++) await flush();
        expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(failure);
        expect(observed).toContain('inputs:failed');
        expect(observed).toContain('request:failed');
        expect(observed).toContain('request:aborted');
        expect(firstCapture.release).toHaveBeenCalledOnce();
        expect(secondOutput.release).toHaveBeenCalledOnce();
      }
      f.scheduler.invalidate();
      for (let turn = 0; turn < 12; turn++) await flush();
      expect(firstCapture.release).toHaveBeenCalledOnce();
      expect(secondOutput.release).toHaveBeenCalledOnce();
      if (resolution !== 'failed') expect(f.dependencies.onError).not.toHaveBeenCalled();
    } finally {
      firstMedia.resolve(firstCapture);
      firstInput.resolve();
      f.scheduler.dispose();
    }
  }
);

it.each([7, 12])(
  'retains %s ready frames while limiting rendering and cancelling the entire queue on seek',
  async (capacity) => {
    let filling = false;
    let sampled = 0;
    const f = fixture(
      true,
      4,
      false,
      undefined,
      () => true,
      undefined,
      undefined,
      () => (filling ? true : undefined)
    );
    const targets = Array.from({ length: capacity }, (_, index) => ({
      time: 1 + index / 30,
      image: { value: `ready-${index}`, release: vi.fn() },
    }));
    Object.assign(f.dependencies, {
      maximumQueuedFrames: () => capacity,
      bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: 0, fps: 30 }),
    });
    f.dependencies.sampleTime.mockImplementation(() => (filling ? targets[sampled++]!.time : 0));
    f.scheduler.update(f.state);
    await f.step(0);
    const first = deferred<(typeof targets)[number]['image']>();
    const second = deferred<(typeof targets)[number]['image']>();
    f.dependencies.render
      .mockClear()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementation(
        (_prepared, _captured, request) =>
          targets.find((target) => target.time === (request as { time: number }).time)!.image
      );
    filling = true;
    await f.step(16);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
    expect(f.scheduler.readyFrameCount()).toBe(0);
    second.resolve(targets[1]!.image);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(f.scheduler.readyFrameCount()).toBe(0);
    first.resolve(targets[0]!.image);
    for (let turn = 0; turn < capacity * 6; turn++) await flush();
    expect(sampled).toBe(capacity);
    expect(f.scheduler.readyFrameCount()).toBe(capacity);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['completed']);
    for (const { image } of targets) expect(image.release).not.toHaveBeenCalled();
    f.scheduler.invalidate();
    await flush();
    expect(f.scheduler.readyFrameCount()).toBe(0);
    for (const { image } of targets) expect(image.release).toHaveBeenCalledOnce();
    f.scheduler.dispose();
  }
);

it('cancels a superseded decode before it can delay the prepared segment', async () => {
  let time = 0;
  const f = fixture(
    true,
    4,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (time > 0 ? true : undefined)
  );
  const pending = deferred<typeof f.captured>();
  const obsolete = f.lease('outgoing capture');
  let outgoing: AbortSignal | undefined;
  Object.assign(f.dependencies, {
    captureObsolete: (request: { time: number }) => time >= 1 && request.time < 1,
  });
  f.dependencies.sampleTime.mockImplementation(() => time);
  f.scheduler.update(f.state);
  await f.step(0);
  f.dependencies.capture.mockImplementationOnce((_prepared, _time, signal) => {
    outgoing = signal;
    return pending.promise;
  });
  time = 0.96;
  await f.step(960);
  expect(outgoing?.aborted).toBe(false);
  time = 1.01;
  await f.step(1010);
  expect(outgoing?.aborted).toBe(true);
  // An owner that settles after cancellation still owes its lease to the scheduler.
  pending.resolve(obsolete);
  for (let turn = 0; turn < 4; turn++) await flush();
  await f.step(1040);
  expect(f.dependencies.capture.mock.calls.at(-1)?.[1]).toBe(1.01);
  expect(obsolete.release).toHaveBeenCalledOnce();
  expect(f.dependencies.render.mock.calls.some(([, capture]) => capture === obsolete.value)).toBe(
    false
  );
  expect(f.dependencies.onError).not.toHaveBeenCalled();
  f.scheduler.dispose();
});

it('prepares images between refreshes, releases sources and presents the latest due frame once', async () => {
  let time = 0,
    target = 0,
    samples = 0;
  const f = fixture(
    true,
    4,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (target ? samples < 4 : undefined)
  );
  f.dependencies.sampleTime.mockImplementation(() => (target ? ++samples / 60 : 0));
  const ready = Array.from({ length: 5 }, (_, i) => f.lease('image-' + i));
  f.dependencies.render.mockImplementation(
    (_prepared, _captured, request) => ready[Math.round((request as { time: number }).time * 60)]!
  );
  Object.assign(f.dependencies, {
    publicationReady: (request: { time: number }) => request.time <= time,
  });
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(0);
  target = 1;
  await f.step(16.7);
  for (let turn = 0; turn < 24; turn++) await flush();
  expect(samples).toBe(4);
  expect(f.captured.release).toHaveBeenCalledTimes(5);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['image-0']);
  time = 2 / 60;
  await f.step(33.4);
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['image-0', 'image-2']);
  f.scheduler.invalidate();
  f.scheduler.dispose();
  for (let turn = 0; turn < 8; turn++) await flush();
  for (const image of ready) expect(image.release).toHaveBeenCalledOnce();
});

it('holds one decoded source ahead of two GPU draws and releases it on seek without drawing it', async () => {
  let playing = false,
    sample = 0;
  const f = fixture(
    true,
    4,
    false,
    undefined,
    () => true,
    undefined,
    undefined,
    () => (playing ? true : undefined)
  );
  f.dependencies.sampleTime.mockImplementation(() => (playing ? ++sample / 60 : 0));
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(0);
  const first = deferred<typeof f.completed>(),
    second = deferred<typeof f.completed>();
  f.dependencies.render
    .mockClear()
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  f.dependencies.capture.mockClear();
  const waiting = f.lease('next decoded source');
  f.dependencies.capture
    .mockImplementationOnce(() => f.captured)
    .mockImplementationOnce(() => f.captured)
    .mockImplementationOnce(() => waiting);
  playing = true;
  await f.step(16.7);
  for (let turn = 0; turn < 24; turn++) await flush();
  expect(f.dependencies.capture).toHaveBeenCalledTimes(3);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  f.scheduler.invalidate();
  f.scheduler.dispose();
  for (let turn = 0; turn < 8; turn++) await flush();
  expect(waiting.release).toHaveBeenCalledOnce();
  first.resolve(f.completed);
  second.resolve(f.completed);
  await flush();
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
});

it('retains publication order when an intake tick skips a frame between two ready results', async () => {
  let due = true;
  const f = fixture(
    true,
    3,
    false,
    () => due,
    () => true,
    ({ time }) => time !== 0.032
  );
  f.scheduler.update(f.state);
  await f.step(0);
  due = false;
  await f.step(16);
  await f.step(32);
  await f.step(48);
  due = true;
  await f.step(64);
  for (let turn = 0; turn < 12; turn++) await flush();
  expect(f.dependencies.render).toHaveBeenCalledTimes(4);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(4);
  f.scheduler.dispose();
});

it('skips obsolete presentation without failing siblings or breaking publication order', async () => {
  const f = fixture(
    true,
    3,
    false,
    () => true,
    () => true
  );
  f.scheduler.update({ ...f.state, frameRate: 60 });
  await f.step(0);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  f.dependencies.prepare.mockClear();
  f.dependencies.capture.mockClear();
  f.dependencies.render.mockClear();
  f.dependencies.publish.mockClear();
  const prepared1 = f.lease('prepared-1');
  const prepared2 = f.lease('prepared-2');
  const prepared3 = f.lease('prepared-3');
  const captured1 = f.lease('captured-1');
  const captured2 = f.lease('captured-2');
  const captured3 = f.lease('captured-3');
  const completed1 = f.lease('one');
  const completed3 = f.lease('three');
  const one = deferred<typeof f.completed>();
  const two = deferred<typeof f.completed>();
  const three = deferred<typeof f.completed>();
  f.dependencies.prepare
    .mockResolvedValueOnce(prepared1)
    .mockResolvedValueOnce(prepared2)
    .mockResolvedValueOnce(prepared3);
  f.dependencies.capture
    .mockReturnValueOnce(captured1)
    .mockReturnValueOnce(captured2)
    .mockReturnValueOnce(captured3);
  f.dependencies.render
    .mockReturnValueOnce(one.promise)
    .mockReturnValueOnce(two.promise)
    .mockReturnValueOnce(three.promise);
  await f.step(16);
  await f.step(32);
  await f.step(48);
  expect(f.dependencies.render).toHaveBeenCalledTimes(3);
  const signal1 = f.dependencies.render.mock.calls[0]![3];
  const signal3 = f.dependencies.render.mock.calls[2]![3];
  three.resolve(completed3);
  await flush();
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  two.reject(new ReviewObsoletePresentation());
  await flush();
  await flush();
  expect(f.dependencies.onError).not.toHaveBeenCalled();
  expect(signal1.aborted).toBe(false);
  expect(signal3.aborted).toBe(false);
  expect(prepared2.release).toHaveBeenCalledOnce();
  expect(captured2.release).toHaveBeenCalledOnce();
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  one.resolve(completed1);
  for (let turn = 0; turn < 8; turn++) await flush();
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['one', 'three']);
  expect(completed1.release).toHaveBeenCalledOnce();
  expect(captured1.release).toHaveBeenCalledOnce();
  expect(prepared1.release).toHaveBeenCalledOnce();
  expect(completed3.release).toHaveBeenCalledOnce();
  expect(captured3.release).toHaveBeenCalledOnce();
  expect(prepared3.release).toHaveBeenCalledOnce();
  const realAbort = new DOMException('Render aborted.', 'AbortError');
  f.dependencies.render.mockRejectedValueOnce(realAbort);
  await f.step(64);
  expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(realAbort);
  f.scheduler.dispose();
});

it('keeps prepared-playing cadence while an adopted scene drains the active frame', async () => {
  const adopt = vi.fn(
    (
      _previous: string,
      next: string,
      _active: readonly { scene: string; generation: string; time: number }[]
    ) => next.startsWith('window:')
  );
  const f = browserClockFixture(true, adopt);
  try {
    f.scheduler.update({ ...f.state, scene: 'window:1', generation: '1' });
    await f.frame(0);
    await f.task();
    expect(f.dependencies.publish).toHaveBeenCalledOnce();

    const inFlight = deferred<typeof f.completed>();
    const activeCompleted = f.lease('in-flight');
    f.dependencies.render.mockReturnValueOnce(inFlight.promise);
    await f.frame(40);
    expect(f.dependencies.render).toHaveBeenCalledTimes(2);
    const signal = f.dependencies.render.mock.calls[1]![3];

    f.scheduler.update({ ...f.state, scene: 'window:2', generation: '2' });
    expect(adopt).toHaveBeenCalledOnce();
    expect(adopt.mock.calls[0]![2]).toEqual([
      expect.objectContaining({ scene: 'window:1', generation: '1' }),
    ]);
    expect(signal.aborted).toBe(false);

    // While draining, the next scene must not prepare early.
    await f.frame(80);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);

    inFlight.resolve(activeCompleted);
    await flush();
    await flush();
    expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
    expect(activeCompleted.release).toHaveBeenCalledOnce();

    // After drain, the new scene prepares and publishes directly on prepared-playing-frame (no timer task).
    await f.frame(120);
    expect(vi.getTimerCount()).toBe(0);
    expect(f.dependencies.prepare).toHaveBeenCalledTimes(3);
    expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({
      scene: 'window:2',
      generation: '2',
    });
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});

it('drains two requests across repeated adoptions and aborts both on a hard update', async () => {
  const adopt = vi.fn(
    (
      _previous: string,
      next: string,
      _active: readonly { scene: string; generation: string; time: number }[]
    ) => next.startsWith('window:')
  );
  const f = fixture(true, 2, false, undefined, undefined, undefined, adopt);
  f.scheduler.update({ ...f.state, scene: 'window:1', generation: '1', frameRate: 60 });
  await f.step(0);
  expect(f.dependencies.publish).toHaveBeenCalledOnce();
  f.dependencies.prepare.mockClear();
  f.dependencies.render.mockClear();
  f.dependencies.publish.mockClear();

  const first = deferred<typeof f.completed>();
  const second = deferred<typeof f.completed>();
  const one = f.lease('one');
  const two = f.lease('two');
  f.dependencies.render.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

  await f.step(17);
  await f.step(34);
  expect(f.dependencies.render).toHaveBeenCalledTimes(2);
  const signal1 = f.dependencies.render.mock.calls[0]![3];
  const signal2 = f.dependencies.render.mock.calls[1]![3];

  // Repeated soft updates must both inspect the two actual active requests on window:1.
  f.scheduler.update({ ...f.state, scene: 'window:2', generation: '2', frameRate: 60 });
  f.scheduler.update({ ...f.state, scene: 'window:3', generation: '3', frameRate: 60 });
  expect(adopt).toHaveBeenCalledTimes(2);
  expect(adopt.mock.calls[1]![2].map((entry) => entry.scene)).toEqual(['window:1', 'window:1']);
  expect(signal1.aborted).toBe(false);
  expect(signal2.aborted).toBe(false);

  // Neither soft update may prepare while either old request is still active.
  await f.step(51);
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);

  first.resolve(one);
  await flush();
  await flush();
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['one']);
  await f.step(68);
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(2);

  second.resolve(two);
  await flush();
  await flush();
  expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['one', 'two']);
  expect(one.release).toHaveBeenCalledOnce();
  expect(two.release).toHaveBeenCalledOnce();

  // After both settle, only the newest pending scene (window:3) prepares.
  await f.step(85);
  expect(f.dependencies.prepare).toHaveBeenCalledTimes(3);
  expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({
    scene: 'window:3',
    generation: '3',
  });
  expect(f.dependencies.publish).toHaveBeenCalledTimes(3);

  // Two-slot capacity resumes after window:3 publishes; a hard update while draining aborts both.
  const third = deferred<typeof f.completed>();
  const fourth = deferred<typeof f.completed>();
  const three = f.lease('three');
  const four = f.lease('four');
  f.dependencies.render.mockReturnValueOnce(third.promise).mockReturnValueOnce(fourth.promise);
  await f.step(119);
  await f.step(136);
  expect(f.dependencies.render).toHaveBeenCalledTimes(5);
  const signal3 = f.dependencies.render.mock.calls[3]![3];
  const signal4 = f.dependencies.render.mock.calls[4]![3];

  f.scheduler.update({ ...f.state, scene: 'window:4', generation: '4', frameRate: 60 });
  expect(signal3.aborted).toBe(false);
  expect(signal4.aborted).toBe(false);

  f.scheduler.update({ ...f.state, scene: 'hard:5', generation: '5', frameRate: 60 });
  expect(signal3.aborted).toBe(true);
  expect(signal4.aborted).toBe(true);

  third.resolve(three);
  fourth.resolve(four);
  await flush();
  await flush();
  expect(three.release).toHaveBeenCalledOnce();
  expect(four.release).toHaveBeenCalledOnce();
  expect(f.dependencies.publish).toHaveBeenCalledTimes(3);

  await f.step(153);
  expect(f.dependencies.prepare.mock.lastCall![0]).toMatchObject({
    scene: 'hard:5',
    generation: '5',
  });
  f.scheduler.dispose();
});

it('propagates render failure from a draining adopted frame and aborts its sibling', async () => {
  const f = fixture(true, 2, false, undefined, undefined, undefined, () => true);
  f.scheduler.update({ ...f.state, scene: 'window:1', generation: '1', frameRate: 60 });
  await f.step(0);
  f.dependencies.publish.mockClear();
  const one = deferred<typeof f.completed>();
  const two = deferred<typeof f.completed>();
  f.dependencies.render.mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
  await f.step(17);
  await f.step(34);
  const siblingSignal = f.dependencies.render.mock.calls.at(-1)![3];
  f.scheduler.update({ ...f.state, scene: 'window:2', generation: '2', frameRate: 60 });
  expect(siblingSignal.aborted).toBe(false);

  const failure = new Error('draining render failed');
  one.reject(failure);
  await flush();
  expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(siblingSignal.aborted).toBe(true);
  two.resolve(f.completed);
  await flush();
  await flush();
  expect(f.dependencies.publish).not.toHaveBeenCalled();
  f.scheduler.dispose();
});

it('publishes requested samples while later capture waits, without inventing samples', async () => {
  const f = fixture(false, 2);
  const nextCapture = deferred<typeof f.captured>();
  const firstDraw = deferred<typeof f.completed>();
  f.dependencies.capture.mockReturnValueOnce(f.captured).mockReturnValueOnce(nextCapture.promise);
  f.dependencies.render.mockReturnValueOnce(firstDraw.promise);
  const dependencies = {
    ...f.dependencies,
    requestDriven: true,
    canCoalesceRequests: () => true,
    canAdmitRequest: () => true,
    canShareDraw: () => true,
    sampleTime: () => -1,
  };
  const scheduler = createReviewPreviewPresentation(dependencies);
  scheduler.update({ ...f.state, scene: 'first', pausedTime: 1 });
  await f.step(0);
  await flush();
  scheduler.update({ ...f.state, scene: 'second', pausedTime: 2 });
  await f.step(34);
  await flush();
  expect(f.dependencies.capture.mock.calls.map((call) => call[1])).toEqual([1, 2]);
  firstDraw.resolve(f.completed);
  await flush();
  await f.step(68);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(1);
  nextCapture.resolve(f.captured);
  await flush();
  await f.step(102);
  await flush();
  expect(f.dependencies.publish).toHaveBeenCalledTimes(2);
  await f.step(136);
  expect(f.dependencies.capture).toHaveBeenCalledTimes(2);
  expect(f.ticks.size).toBe(0);
  scheduler.dispose();
});

it('publishes a completed request-driven buffered output while the next exact scene is blocked', async () => {
  const f = fixture(true, 3);
  const stalled = Promise.withResolvers<typeof f.captured>();
  let next = 0;
  let audio = 0;
  const points = [1 / 30, 2 / 30];
  Object.assign(f.dependencies, {
    requestDriven: true,
    publicationReady: () => true,
    canBufferPlayback: () => next < points.length,
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audio, fps: 30 }),
    createBufferedSample: () => {
      const time = points[next++];
      return time === undefined ? undefined : { scene: String(time), time };
    },
  });
  const ready = f.lease('ready');
  f.dependencies.capture.mockImplementation((_prepared, time) =>
    time === points[1] ? stalled.promise : f.captured
  );
  f.dependencies.render.mockImplementation((_prepared, _captured, request) =>
    (request as { time: number }).time === points[0] ? ready : f.completed
  );
  f.scheduler.update({ ...f.state, pausedTime: 0 });
  try {
    for (let turn = 0; turn < 12; turn++) await flush();
    await f.step(0);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(next).toBe(2);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual(['completed']);
    audio = 1.5 / 30;
    await f.step(50);
    expect(f.dependencies.publish.mock.calls.map(([value]) => value)).toEqual([
      'completed',
      'ready',
    ]);
    expect(ready.release).toHaveBeenCalledOnce();
  } finally {
    stalled.resolve(f.captured);
    f.scheduler.dispose();
  }
});

it('bounds pending surfaces including the visible front at the actual raster', () => {
  expect(resolveBufferedSurfaceCapacity({ width: 1280, height: 720 }, 4)).toBe(4);
  expect(resolveBufferedSurfaceCapacity({ width: 1920, height: 1080 }, 7)).toBe(7);
  expect(resolveBufferedSurfaceCapacity({ width: 3840, height: 2160 }, 4)).toBe(1);
  expect(resolveBufferedSurfaceCapacity({ width: 0, height: 720 }, 4)).toBe(0);
});

it.each(['ready', 'cancelled'] as const)(
  'observes distinct async presentation phases without changing required input admission (%s)',
  async (resolution) => {
    const f = fixture();
    const input = deferred<void>();
    const capture = { ...f.captured, ready: input.promise };
    f.dependencies.capture.mockReturnValueOnce(capture);
    const observed: string[] = [];
    Object.assign(f.dependencies, {
      performanceObserver: () => (phase: string) => {
        observed.push(`start:${phase}`);
        return (outcome: string) => observed.push(`end:${phase}:${outcome}`);
      },
    });
    f.scheduler.update(f.state);
    await f.step(0);
    expect(observed).toEqual([
      'start:request',
      'start:prepare',
      'end:prepare:completed',
      'start:capture',
      'end:capture:completed',
      'start:inputs',
    ]);
    expect(f.dependencies.render).not.toHaveBeenCalled();
    if (resolution === 'ready') {
      input.resolve();
      for (let turn = 0; turn < 12; turn++) await flush();
      expect(observed).toContain('end:inputs:completed');
      expect(observed).toContain('end:render:completed');
      expect(observed).toContain('start:ready');
      await f.step(40);
      expect(observed).toContain('end:publish:completed');
      expect(observed).toContain('end:request:completed');
      expect(f.dependencies.publish).toHaveBeenCalled();
    } else {
      f.scheduler.dispose();
      for (let turn = 0; turn < 12; turn++) await flush();
      expect(observed).toContain('end:inputs:aborted');
      expect(observed).toContain('end:request:aborted');
      expect(f.dependencies.render).not.toHaveBeenCalled();
      expect(f.captured.release).toHaveBeenCalledOnce();
    }
    f.scheduler.dispose();
  }
);

it('retains the originating render failure when scheduler recovery aborts its controller', async () => {
  const f = fixture();
  const observed: string[] = [];
  Object.assign(f.dependencies, {
    performanceObserver: () => (phase: string) => (outcome: string) =>
      observed.push(`${phase}:${outcome}`),
  });
  const failure = new Error('Draw failed');
  f.dependencies.render.mockRejectedValueOnce(failure);
  f.scheduler.update(f.state);
  await f.step(0);
  for (let turn = 0; turn < 12; turn++) await flush();
  expect(f.dependencies.onError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(observed).toContain('render:failed');
  expect(observed).toContain('request:failed');
  f.scheduler.dispose();
});

it('carries the observation receipt of an admitted request through delayed render and publication', async () => {
  const f = fixture();
  let run = 1;
  const phases: string[] = [];
  const gate = deferred<typeof f.completed>();
  const observed = () => {
    const generation = run;
    return (phase: string) => {
      if (generation !== run) return;
      phases.push(`${generation}:${phase}`);
      return () => {};
    };
  };
  Object.assign(f.dependencies, { performanceObserver: observed });
  f.dependencies.render.mockReturnValueOnce(gate.promise);
  f.scheduler.update(f.state);
  await f.step(0);
  const request = f.dependencies.render.mock.calls[0]![2] as {
    performanceObserver?: ReturnType<typeof observed>;
  };
  expect(request.performanceObserver).toBeDefined();
  run = 2;
  expect(request.performanceObserver?.('gpuSetup')).toBeUndefined();
  gate.resolve(f.completed);
  for (let turn = 0; turn < 12; turn++) await flush();
  expect(phases).not.toContain('2:ready');
  expect(phases).not.toContain('2:publish');
  expect(f.dependencies.publish).toHaveBeenCalled();
  f.scheduler.dispose();
});

it('forwards the observation receipt for visible paused and scrub renders only while active', async () => {
  const f = fixture();
  let recording = true;
  const observed: string[] = [];
  const observer = (phase: string) => {
    observed.push(`start:${phase}`);
    return (outcome: string) => observed.push(`end:${phase}:${outcome}`);
  };
  Object.assign(f.dependencies, {
    performanceObserver: () => (recording ? observer : undefined),
  });

  f.scheduler.update({
    ...f.state,
    scene: 'paused',
    visible: true,
    playing: false,
    interacting: false,
    pausedTime: 1.5,
  });
  await f.step(0);
  for (let turn = 0; turn < 12; turn++) await flush();
  const pausedRequest = f.dependencies.render.mock.calls[0]![2] as {
    performanceObserver?: typeof observer;
  };
  expect(pausedRequest.performanceObserver).toBe(observer);
  expect(observed).toContain('start:request');
  expect(observed).toContain('end:render:completed');
  expect(observed).toContain('end:publish:completed');
  expect(observed).toContain('end:request:completed');

  observed.length = 0;
  f.scheduler.update({
    ...f.state,
    scene: 'drag:1',
    visible: true,
    playing: false,
    interacting: true,
    pausedTime: 2.0,
  });
  await f.step(40);
  for (let turn = 0; turn < 12; turn++) await flush();
  const scrubRequest = f.dependencies.render.mock.calls[1]![2] as {
    performanceObserver?: typeof observer;
  };
  expect(scrubRequest.performanceObserver).toBe(observer);
  expect(observed).toContain('end:render:completed');
  expect(observed).toContain('end:request:completed');

  recording = false;
  observed.length = 0;
  f.scheduler.update({
    ...f.state,
    scene: 'paused-off',
    visible: true,
    playing: false,
    interacting: false,
    pausedTime: 3.0,
  });
  await f.step(80);
  for (let turn = 0; turn < 12; turn++) await flush();
  const offRequest = f.dependencies.render.mock.calls[2]![2] as {
    performanceObserver?: typeof observer;
  };
  expect(offRequest.performanceObserver).toBeUndefined();
  expect(observed).toEqual([]);
  expect(f.dependencies.publish).toHaveBeenCalledTimes(3);
  f.scheduler.dispose();
});

it('serializes buffered draw admission and lookahead while canShareDraw is false, then restores overlap', async () => {
  const f = fixture(true, 3);
  let allowShared = false;
  let audioTime = 0;
  let nextSample = 0;
  let activeRenders = 0;
  let maxConcurrentWhileExclusive = 0;
  let maxConcurrentWhileShared = 0;
  let captures = 0;
  const renders: Array<{
    time: number;
    gate: ReturnType<typeof deferred<ReturnType<typeof f.lease>>>;
    lease: ReturnType<typeof f.lease>;
  }> = [];
  const published: number[] = [];
  Object.assign(f.dependencies, {
    canShareDraw: () => allowShared,
    canBufferPlayback: () => true,
    maximumQueuedFrames: () => 6,
    bufferedDisplayClock: () => ({ epoch: 1, mapRevision: 1, time: audioTime, fps: 30 }),
    sampleTime: vi.fn(() => {
      const value = nextSample / 30;
      nextSample++;
      return value;
    }),
  });
  f.dependencies.capture.mockImplementation(() => {
    captures++;
    return f.lease(`captured-${captures}`);
  });
  f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
    const time = (request as { time: number }).time;
    if (time === 0) return f.lease('frame-0');
    activeRenders++;
    if (!allowShared)
      maxConcurrentWhileExclusive = Math.max(maxConcurrentWhileExclusive, activeRenders);
    else maxConcurrentWhileShared = Math.max(maxConcurrentWhileShared, activeRenders);
    const gate = deferred<ReturnType<typeof f.lease>>();
    const lease = f.lease(`frame-${Math.round(time * 30)}`);
    renders.push({ time, gate, lease });
    return gate.promise.finally(() => {
      activeRenders--;
    });
  });
  Object.assign(f.dependencies, {
    publish: vi.fn((_completed: string, request: { time: number }) => {
      published.push(request.time);
    }),
  });

  f.scheduler.update({ ...f.state, pausedTime: 0 });
  try {
    // Publish initial frame so buffered playback begins.
    await f.step(0, 0);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(published).toEqual([0]);

    // Trigger buffered fill while canShareDraw is false: 1 draw + 1 decoded lookahead.
    await f.step(16, 16);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(activeRenders).toBe(1);
    expect(maxConcurrentWhileExclusive).toBe(1);
    expect(renders).toHaveLength(1);
    // Initial frame + 1 drawing + 1 decoded lookahead = 3 captures (not 4).
    expect(captures).toBe(3);

    // Finish first exclusive draw -> second waiting frame starts solo, third decodes.
    renders[0]!.gate.resolve(renders[0]!.lease);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(activeRenders).toBe(1);
    expect(maxConcurrentWhileExclusive).toBe(1);
    expect(renders).toHaveLength(2);
    expect(captures).toBe(4);

    // Restore shared draws -> the already-queued exclusive frame finishes, then two draws overlap.
    allowShared = true;
    renders[1]!.gate.resolve(renders[1]!.lease);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(activeRenders).toBe(1);
    expect(renders).toHaveLength(3);

    renders[2]!.gate.resolve(renders[2]!.lease);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(activeRenders).toBe(2);
    expect(maxConcurrentWhileShared).toBe(2);
    expect(renders).toHaveLength(5);

    // Resolve remaining renders and advance clock to publish in order.
    renders[3]!.gate.resolve(renders[3]!.lease);
    renders[4]!.gate.resolve(renders[4]!.lease);
    for (let turn = 0; turn < 12; turn++) await flush();
    audioTime = 6 / 30;
    await f.step(200, 200);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(published.length).toBeGreaterThanOrEqual(2);
    expect(published.at(-1)).toBeGreaterThan(0);
    for (const item of renders.slice(0, 5)) expect(item.lease.release).toHaveBeenCalledOnce();
  } finally {
    for (const item of renders) item.gate.resolve(item.lease);
    f.scheduler.dispose();
  }
});

it('decouples prep and display cadence (30/30, 60/30, 60/60) without invalidation or lease leaks', async () => {
  const f = fixture(true, 4);
  let prepFps = 30;
  let displayFps = 30;
  let audioTime = 1;
  let lastSampleTime = 1;
  const leases: Array<ReturnType<typeof f.lease>> = [];
  const preparedTimes: number[] = [];
  const publishedTimes: number[] = [];
  const stagePublished = { s30_30: 0, s60_30: 0, s60_60: 0 };
  const stagePrepared = { s30_30: 0, s60_30: 0, s60_60: 0 };
  let activeStage: keyof typeof stagePublished = 's30_30';
  let activeLeases = 0;
  let peakActiveLeases = 0;
  let initialized = false;

  Object.assign(f.dependencies, {
    canShareDraw: () => true,
    canBufferPlayback: () => true,
    maximumQueuedFrames: () => 5,
    bufferedDisplayClock: () => ({
      epoch: 1,
      mapRevision: 1,
      time: audioTime,
      fps: displayFps,
      displayFps,
    }),
    sampleTime: vi.fn(() => {
      if (!initialized) {
        initialized = true;
        return 1;
      }
      const nextIndex = Math.floor(lastSampleTime * prepFps + 1e-6) + 1;
      lastSampleTime = nextIndex / prepFps;
      return lastSampleTime;
    }),
  });

  f.dependencies.render.mockImplementation((_prepared, _captured, request) => {
    const time = (request as { time: number }).time;
    const base = f.lease(`frame-${time.toFixed(4)}`);
    activeLeases++;
    peakActiveLeases = Math.max(peakActiveLeases, activeLeases);
    const wrapped = {
      value: base.value,
      release: vi.fn(() => {
        activeLeases--;
        base.release();
      }),
    };
    leases.push(wrapped);
    if (time > 1) {
      preparedTimes.push(time);
      stagePrepared[activeStage]++;
    }
    return wrapped;
  });

  Object.assign(f.dependencies, {
    publish: vi.fn((_completed: string, request: { time: number }) => {
      const time = request.time;
      publishedTimes.push(time);
      if (time > 1) stagePublished[activeStage]++;
    }),
  });

  f.scheduler.update({ ...f.state, pausedTime: 1 });
  try {
    // Initial frame publishes to enter buffered playback.
    await f.step(0, 0);
    for (let turn = 0; turn < 12; turn++) await flush();
    expect(publishedTimes).toEqual([1]);

    const period60 = 1000 / 60;
    const runStage = async (
      stage: keyof typeof stagePublished,
      nextPrepFps: number,
      nextDisplayFps: number,
      startTick: number,
      tickCount: number
    ) => {
      activeStage = stage;
      prepFps = nextPrepFps;
      displayFps = nextDisplayFps;
      for (let i = 0; i < tickCount; i++) {
        const tickIndex = startTick + i;
        const refresh = tickIndex * period60;
        audioTime = 1 + refresh / 1000;
        await f.step(refresh, refresh);
        for (let turn = 0; turn < 10; turn++) await flush();
      }
    };

    // 36 ticks at 60Hz = 600ms per stage.
    await runStage('s30_30', 30, 30, 1, 36);
    await runStage('s60_30', 60, 30, 37, 36);
    await runStage('s60_60', 60, 60, 73, 36);

    // Strictly monotonic published frame times (no duplicate or stale publications).
    for (let i = 1; i < publishedTimes.length; i++) {
      expect(publishedTimes[i]!).toBeGreaterThan(publishedTimes[i - 1]!);
    }

    // 30/30 baseline: ~18 frames prepared and ~18 published in 600ms.
    expect(stagePrepared.s30_30).toBeGreaterThanOrEqual(15);
    expect(stagePrepared.s30_30).toBeLessThanOrEqual(24);
    expect(stagePublished.s30_30).toBeGreaterThanOrEqual(15);
    expect(stagePublished.s30_30).toBeLessThanOrEqual(20);

    // 60/30: preparation doubles (~36 in 600ms) while display stays capped at ~30Hz (~18 in 600ms).
    expect(stagePrepared.s60_30).toBeGreaterThanOrEqual(30);
    expect(stagePublished.s60_30).toBeGreaterThanOrEqual(15);
    expect(stagePublished.s60_30).toBeLessThanOrEqual(20);
    expect(stagePrepared.s60_30).toBeGreaterThan(stagePublished.s60_30 + 10);

    // 60/60: both preparation and display run at ~60Hz (~36 in 600ms).
    expect(stagePrepared.s60_60).toBeGreaterThanOrEqual(30);
    expect(stagePublished.s60_60).toBeGreaterThanOrEqual(30);
    expect(stagePublished.s60_60).toBeGreaterThan(stagePublished.s60_30 + 10);

    // Ready pool and leases stay strictly bounded (queuedCapacity 5 + 1 in-flight/front slack).
    expect(peakActiveLeases).toBeLessThanOrEqual(7);
  } finally {
    f.scheduler.dispose();
  }
  for (let turn = 0; turn < 8; turn++) await flush();
  expect(activeLeases).toBe(0);
  expect(leases.length).toBeGreaterThan(0);
  for (const lease of leases) expect(lease.release).toHaveBeenCalledOnce();
});
