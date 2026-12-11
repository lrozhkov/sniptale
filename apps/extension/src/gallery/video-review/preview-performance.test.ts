import { expect, it, vi } from 'vitest';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';

function fixture(limits?: PreviewDiagnosticReport['limits']) {
  let now = 0;
  const save = vi.fn(
    async (
      _report: PreviewDiagnosticReport,
      onState: (state: 'complete' | 'interrupted' | 'unconfirmed') => void
    ) => {
      onState('complete');
    }
  );
  const recorder = createReviewPreviewPerformance({
    save,
    now: () => now,
    autoSample: false,
    ...(limits ? { limits } : {}),
  });
  return {
    recorder,
    save,
    at(value: number) {
      now = value;
    },
    advance(value: number) {
      now += value;
    },
  };
}

it('records the full session, including pause, viewport changes, and later recovered playback', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.configuration({ targetFPS: 30, requestedRenderer: 'gpu', resultTime: 2 });
  recorder.timelineRange({ start: 0, end: 240 });
  recorder.setPlayback(true, false);
  expect(recorder.begin('capture')).toBeUndefined();
  recorder.start();
  recorder.setPlayback(true, true);
  recorder.observe({ backend: 'gpu', resultTime: 2 });
  const finish = recorder.begin('capture')!;
  f.at(400);
  recorder.tick({ targetFPS: 30, resultTime: 2.4, readyFrames: 0 });
  f.at(850);
  finish('completed');
  recorder.publish({ resultTime: 2.85, route: 'decoded' });
  f.at(1000);
  recorder.sample();
  for (let second = 0; second < 35; second++) {
    for (let frame = 0; frame < 30; frame++) {
      f.advance(1000 / 30);
      recorder.publish({});
    }
    recorder.sample();
  }
  recorder.setPlayback(true, false);
  f.advance(5000);
  recorder.timelineRange({ start: 30, end: 60 });
  recorder.configuration({ targetFPS: 30, seekRevision: 2, resultTime: 30 });
  recorder.sample();
  expect(recorder.readStatus()).toBe('recording');
  await recorder.stop();
  expect(recorder.readStatus()).toBe('idle');
  const report = f.save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(36);
  expect(report.samples[0]).toMatchObject({
    fps: 1,
    publicationGapMs: 850,
    readyEmptyTicks: 1,
    phases: { capture: { completed: 1, maxMs: 850 } },
  });
  expect(report.samples.at(-1)?.fps).toBeCloseTo(30, 5);
  expect(report.events).toContainEqual(
    expect.objectContaining({ kind: 'timeline', start: 30, end: 60 })
  );
  expect(report.events).toContainEqual(
    expect.objectContaining({
      kind: 'configuration',
      context: { targetFPS: 30, seekRevision: 2, resultTime: 30 },
    })
  );
  expect(report.events.at(-1)).toMatchObject({ kind: 'stop', reason: 'user' });
  expect(recorder.begin('render')).toBeUndefined();
  f.advance(1000);
  recorder.sample();
  expect(report.samples).toHaveLength(36);
});

it('captures stalled phases and main-thread gaps without samples on pause', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  recorder.begin('gpuCompletion');
  f.at(100);
  recorder.tick({ targetFPS: 60, readyFrames: 1 });
  f.at(420);
  recorder.longTask(300);
  recorder.tick({ readyFrames: 0 });
  f.at(1200);
  recorder.sample();
  recorder.setPlayback(true, false);
  f.at(10000);
  recorder.sample();
  await recorder.stop();
  expect(f.save.mock.calls[0]![0].samples).toMatchObject([
    {
      fps: 0,
      elapsedMs: 1200,
      publicationGapMs: 1200,
      schedulerGapMs: 780,
      readyEmptyTicks: 1,
      longTasks: { count: 1, totalMs: 300, maxMs: 300 },
      phases: { gpuCompletion: { inFlight: 1, inFlightMaxMs: 1200, completed: 0 } },
    },
  ]);
});

it('does not attribute stale asynchronous completions to new playback or a later recording', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const finish = recorder.begin('render')!;
  recorder.setPlayback(true, false);
  f.at(5000);
  recorder.setPlayback(true, true);
  finish('completed');
  f.at(6000);
  recorder.sample();
  const oldObserver = recorder.observer()!;
  const stale = oldObserver('capture')!;
  await recorder.stop();
  recorder.start();
  stale('completed');
  expect(oldObserver('render')).toBeUndefined();
  recorder.publish({ resultTime: 1 });
  f.at(7000);
  recorder.sample();
  await recorder.stop();
  expect(f.save.mock.calls[0]![0].samples[0]?.phases.render.completed).toBe(0);
  expect(f.save.mock.calls[1]![0].samples[0]?.phases.capture.completed).toBe(0);
  expect(f.save.mock.calls[1]![0].samples[0]?.publications).toBe(1);
});

it('retains capped data and retries the identical report after download failure', async () => {
  const f = fixture({ durationMs: 50000, samples: 2, events: 3 });
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  recorder.configuration({ seekRevision: 1 });
  recorder.configuration({ seekRevision: 2 });
  f.at(1000);
  recorder.sample();
  f.at(2000);
  recorder.sample();
  expect(recorder.readStatus()).toBe('limit');
  expect(recorder.begin('render')).toBeUndefined();
  f.at(10000);
  recorder.sample();
  f.save.mockRejectedValueOnce(new Error('ZIP failed'));
  await recorder.stop();
  expect(recorder.readStatus()).toBe('failed');
  const frozen = f.save.mock.calls[0]![0];
  expect(frozen).toMatchObject({ stopReason: 'limit', durationMs: 2000, droppedEvents: 2 });
  expect(frozen.samples).toHaveLength(2);
  f.save.mockResolvedValueOnce(undefined);
  await recorder.retry();
  expect(f.save.mock.calls[1]![0]).toBe(frozen);
  expect(recorder.readStatus()).toBe('saving');
  recorder.start();
  expect(recorder.readStatus()).toBe('saving');
  f.save.mock.calls[1]![1]('interrupted');
  expect(recorder.readStatus()).toBe('failed');
  f.save.mockResolvedValueOnce(undefined);
  await recorder.retry();
  expect(f.save.mock.calls[2]![0]).toBe(frozen);
  f.save.mock.calls[2]![1]('unconfirmed');
  expect(recorder.readStatus()).toBe('failed');
  f.save.mockResolvedValueOnce(undefined);
  await recorder.retry();
  expect(f.save.mock.calls[3]![0]).toBe(frozen);
  expect(recorder.readStatus()).toBe('saving');
  recorder.start();
  expect(recorder.readStatus()).toBe('saving');
  f.save.mock.calls[3]![1]('complete');
  expect(recorder.readStatus()).toBe('idle');
});

it('cancels automatic sampling on stop and dispose', async () => {
  vi.useFakeTimers();
  let now = 0;
  const save = vi.fn(
    async (_report: PreviewDiagnosticReport, onState: (state: 'complete') => void) =>
      onState('complete')
  );
  const recorder = createReviewPreviewPerformance({ save, now: () => now });
  try {
    recorder.start();
    expect(vi.getTimerCount()).toBe(1);
    now = 1000;
    await vi.advanceTimersByTimeAsync(1000);
    await recorder.stop();
    expect(vi.getTimerCount()).toBe(0);
    recorder.start();
    recorder.dispose();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    recorder.dispose();
    vi.useRealTimers();
  }
});

it('records the current Start position rather than an earlier configuration clock', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.configuration({ targetFPS: 30, resultTime: 0, sourceTime: 3.2 });
  recorder.setPlayback(true, true);
  recorder.start({ resultTime: 6.2, sourceTime: 3.6, sourceKind: 'video' });
  f.at(1000);
  recorder.sample();
  await recorder.stop();
  const first = f.save.mock.calls[0]![0];
  expect(first.events[0]).toMatchObject({
    kind: 'start',
    atMs: 0,
    context: { targetFPS: 30, resultTime: 6.2, sourceTime: 3.6 },
  });
  // No scheduler tick was necessary to establish the initial position.
  expect(first.samples[0]).toMatchObject({ startResultTime: 6.2, context: { resultTime: 6.2 } });
  recorder.start();
  f.at(2000);
  recorder.sample();
  await recorder.stop();
  const second = f.save.mock.calls[1]![0];
  expect(second.events[0]).not.toMatchObject({ context: { resultTime: expect.any(Number) } });
  expect(second.samples[0]?.startResultTime).toBeNull();
});

it('limits GPU work sampling and discards a late readback from a paused run', async () => {
  const f = fixture();
  const { recorder } = f;
  expect(recorder.observer()).toBeUndefined();
  recorder.start();
  recorder.setPlayback(true, true);
  const initial = recorder.observer()!;
  const timed = initial.sampleGpuWork!()!;
  expect(initial.sampleGpuWork!()).toBeUndefined();
  timed(12);
  timed(999);
  f.at(249);
  expect(initial.sampleGpuWork!()).toBeUndefined();
  f.at(250);
  initial.sampleGpuWork!()!(undefined);
  f.at(500);
  const late = initial.sampleGpuWork!()!;
  f.at(600);
  recorder.setPlayback(true, false);
  expect(recorder.observer()).toBeUndefined();
  f.at(800);
  recorder.setPlayback(true, true);
  expect(initial.sampleGpuWork!()).toBeUndefined();
  late(999);
  const current = recorder.observer()!;
  current.sampleGpuWork!()!(6);
  f.at(1800);
  recorder.sample();
  await recorder.stop();
  expect(f.save.mock.calls[0]![0].samples.map((sample) => sample.gpuWork)).toEqual([
    { requested: 3, count: 1, totalMs: 12, maxMs: 12, unavailable: 1 },
    { requested: 1, count: 1, totalMs: 6, maxMs: 6, unavailable: 0 },
  ]);
});
