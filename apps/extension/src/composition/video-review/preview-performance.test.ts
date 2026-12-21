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
  const pausedObserver = recorder.observer();
  expect(pausedObserver).toBeDefined();
  expect(pausedObserver?.('render')).toBeUndefined();
  expect(pausedObserver?.sampleGpuWork?.()).toBeUndefined();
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

it('aggregates GPU transfers and GL transition diagnostics per interval and drops stale writes', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.start();
  recorder.setPlayback(true, true);
  const initial = recorder.observer()!;
  initial.recordGpuTransfer!('texture', 1280 * 720 * 4);
  initial.recordGpuTransfer!('upload', 640 * 360 * 4);
  initial.recordGpuTransfer!('upload', -1);
  initial.recordGpuTransfer!('texture', 1.5);
  initial.recordGlTransitionPrepare!('prepared');
  initial.recordGlTransitionPrepare!('skipped');
  initial.recordGlTransitionFrame!('no-reuse', 960, 540);
  initial.recordGlTransitionFrame!('on-demand-reuse', 960, 540);
  initial.recordGlTransitionFrame!('prepared-hit', 1280, 720);
  initial.recordGlTransitionFrame!('prepared-hit', 0, 720);
  f.at(1000);
  recorder.sample();
  recorder.setPlayback(true, false);
  f.at(1500);
  recorder.setPlayback(true, true);
  // Stale observer from before pause cannot write into the resumed run.
  initial.recordGpuTransfer!('upload', 4096);
  initial.recordGlTransitionFrame!('no-reuse', 640, 360);
  initial.recordGlTransitionPrepare!('skipped');
  f.at(2500);
  recorder.sample();
  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(2);
  expect(report.samples[0]).toMatchObject({
    gpuTransfers: {
      uploads: 1,
      uploadBytes: 640 * 360 * 4,
      textures: 1,
      textureBytes: 1280 * 720 * 4,
    },
    glTransition: {
      preparedHit: 1,
      onDemandReuse: 1,
      noReuse: 1,
      prepareSucceeded: 1,
      prepareSkipped: 1,
      workingWidth: 1280,
      workingHeight: 720,
    },
  });
  expect(report.samples[1]?.gpuTransfers).toBeUndefined();
  expect(report.samples[1]?.glTransition).toBeUndefined();
});

it('records bounded GPU admission transitions during active recording and preserves mid-mode context', async () => {
  const f = fixture({ durationMs: 50000, samples: 10, events: 4 });
  const { recorder } = f;
  // Transitions outside recording are ignored and do not leak into the next recording.
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: 0,
    resultTime: 1.5,
    epoch: 1,
    mapRevision: 2,
    baselineSamples: 4,
    baselineIntervalMs: 40,
  });
  recorder.setPlayback(true, true);
  recorder.start();
  // Mid-active single mode surfaces on the next existing tick/sample without synthetic events.
  recorder.tick({ resultTime: 10.2, readyFrames: 2, gpuAdmissionMode: 'single' });
  f.at(1000);
  recorder.sample();
  recorder.gpuAdmission({
    from: 'single',
    mode: 'dual',
    reason: 'reverted',
    readyFrames: 0,
    resultTime: 11.2,
    epoch: 3,
    mapRevision: 12,
    seekRevision: 4,
    baselineIntervalMs: 42,
    probeSamples: 4,
    probeIntervalMs: 55,
  });
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: -1,
    resultTime: Number.NaN,
    epoch: 3,
    mapRevision: 12,
    baselineSamples: 4,
    baselineIntervalMs: 40,
  });
  recorder.gpuAdmission({
    from: 'probing',
    mode: 'dual',
    reason: 'update',
    readyFrames: 0,
  });
  f.at(2000);
  recorder.sample();
  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  expect(report.samples[0]?.context.gpuAdmissionMode).toBe('single');
  expect(report.samples[1]?.context.gpuAdmissionMode).toBe('dual');
  // start + playback + 2 admission events fit within limit=4; 3rd admission + stop are dropped.
  expect(report.events).toHaveLength(4);
  expect(report.droppedEvents).toBe(2);
  expect(report.events[2]).toEqual({
    kind: 'gpuAdmission',
    atMs: 1000,
    from: 'single',
    mode: 'dual',
    reason: 'reverted',
    readyFrames: 0,
    resultTime: 11.2,
    epoch: 3,
    mapRevision: 12,
    seekRevision: 4,
    baselineIntervalMs: 42,
    probeSamples: 4,
    probeIntervalMs: 55,
  });
  expect(report.events[3]).toEqual({
    kind: 'gpuAdmission',
    atMs: 1000,
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    epoch: 3,
    mapRevision: 12,
    baselineSamples: 4,
    baselineIntervalMs: 40,
  });
});

it('records GPU admission probe timeout transitions with partial probe metrics', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  f.at(200);
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: 0,
    resultTime: 1.5,
    epoch: 2,
    mapRevision: 4,
    baselineSamples: 4,
    baselineIntervalMs: 80,
  });
  f.at(660);
  recorder.gpuAdmission({
    from: 'probing',
    mode: 'dual',
    reason: 'timeout',
    readyFrames: 0,
    resultTime: 1.9,
    epoch: 2,
    mapRevision: 4,
    baselineIntervalMs: 80,
    probeSamples: 1,
    probeIntervalMs: 200,
  });
  f.at(1000);
  recorder.sample();
  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  expect(report.samples[0]?.context.gpuAdmissionMode).toBe('dual');
  expect(report.events.filter((entry) => entry.kind === 'gpuAdmission')).toEqual([
    {
      kind: 'gpuAdmission',
      atMs: 200,
      from: 'dual',
      mode: 'probing',
      reason: 'pressure',
      readyFrames: 0,
      resultTime: 1.5,
      epoch: 2,
      mapRevision: 4,
      baselineSamples: 4,
      baselineIntervalMs: 80,
    },
    {
      kind: 'gpuAdmission',
      atMs: 660,
      from: 'probing',
      mode: 'dual',
      reason: 'timeout',
      readyFrames: 0,
      resultTime: 1.9,
      epoch: 2,
      mapRevision: 4,
      baselineIntervalMs: 80,
      probeSamples: 1,
      probeIntervalMs: 200,
    },
  ]);
});

it('records slow transport clock progress (~0.65x wall) with ready reserve without reads when off', async () => {
  let now = 0;
  let clockState = {
    referenceKind: 'audio' as 'audio' | 'monotonic' | 'native' | 'none',
    reason: 'none' as 'none' | 'projection-pending' | 'audio-interrupted' | 'native-suspended',
    epoch: 1,
    mapRevision: 2,
    seekRevision: 3,
    resultTime: 10,
    graphTime: 50,
    outputTime: 49.95,
    nativeMediaTime: 10,
  };
  let throwOnRead = false;
  const readClock = vi.fn(() => {
    if (throwOnRead) throw new Error('clock read failed');
    return { ...clockState };
  });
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
    readClock,
    autoSample: false,
  });

  // Idle / recording off must not call readClock.
  recorder.setPlayback(true, true);
  recorder.tick({ readyFrames: 10 });
  recorder.publish({ resultTime: 10 });
  now = 1000;
  recorder.sample();
  expect(readClock).not.toHaveBeenCalled();

  // Active recording: slow clock (~0.65x wall) with 9-11 ready frames.
  recorder.start({ resultTime: 10 });
  expect(readClock).toHaveBeenCalledTimes(1);
  const readySequence = [10, 9, 11, 10];
  for (let frame = 0; frame < 20; frame++) {
    now = 1050 + frame * 45;
    if (frame % 5 === 0) recorder.tick({ readyFrames: readySequence[frame / 5]! });
    recorder.publish({ resultTime: 10 + (frame + 1) * 0.0325 });
  }
  now = 2000;
  clockState = {
    ...clockState,
    resultTime: 10.65,
    graphTime: 50.65,
    outputTime: 50.6,
    nativeMediaTime: 10.65,
  };
  recorder.sample();
  expect(readClock).toHaveBeenCalledTimes(2);

  // Generation change mid-interval marks sample non-comparable and omits deltas/rate.
  now = 3000;
  clockState = {
    ...clockState,
    seekRevision: 4,
    resultTime: 25,
    graphTime: 51.65,
    outputTime: 51.6,
    nativeMediaTime: 25,
  };
  recorder.sample();

  // Advisory failure: throwing readClock must not interrupt recording or throw.
  now = 4000;
  throwOnRead = true;
  recorder.sample();
  throwOnRead = false;

  // Paused recording must not read clock on idle samples.
  recorder.setPlayback(true, false);
  const readsAfterPause = readClock.mock.calls.length;
  now = 5000;
  recorder.sample();
  expect(readClock).toHaveBeenCalledTimes(readsAfterPause);

  await recorder.stop();
  const readsAfterStop = readClock.mock.calls.length;
  now = 6000;
  recorder.sample();
  expect(readClock).toHaveBeenCalledTimes(readsAfterStop);

  const report = save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(3);
  expect(report.samples[0]).toMatchObject({
    elapsedMs: 1000,
    fps: 20,
    publications: 20,
    readyEmptyTicks: 0,
    minReadyFrames: 9,
    peakReadyFrames: 11,
    clock: {
      referenceKind: 'audio',
      reason: 'none',
      comparable: true,
      epoch: 1,
      mapRevision: 2,
      seekRevision: 3,
    },
  });
  expect(report.samples[0]?.clock?.resultDeltaMs).toBeCloseTo(650, 3);
  expect(report.samples[0]?.clock?.resultRate).toBeCloseTo(0.65, 4);
  expect(report.samples[0]?.clock?.graphDeltaMs).toBeCloseTo(650, 3);
  expect(report.samples[0]?.clock?.outputDeltaMs).toBeCloseTo(650, 3);
  expect(report.samples[0]?.clock?.nativeMediaDeltaMs).toBeCloseTo(650, 3);

  expect(report.samples[1]?.clock).toEqual({
    referenceKind: 'audio',
    reason: 'none',
    comparable: false,
    epoch: 1,
    mapRevision: 2,
    seekRevision: 4,
  });
  expect(report.samples[2]?.clock).toBeUndefined();

  // Fresh start resets previous clock baseline and computes deltas only within the new recording.
  recorder.setPlayback(true, true);
  clockState = {
    referenceKind: 'audio',
    reason: 'native-suspended',
    epoch: 2,
    mapRevision: 2,
    seekRevision: 0,
    resultTime: 1,
    graphTime: 100,
    outputTime: 99.95,
    nativeMediaTime: 1,
  };
  recorder.start({ resultTime: 1 });
  now = 7000;
  clockState = {
    ...clockState,
    resultTime: 2,
    graphTime: 101,
    outputTime: 100.95,
    nativeMediaTime: 1,
  };
  recorder.sample();
  await recorder.stop();
  const second = save.mock.calls[1]![0];
  expect(second.samples[0]?.clock).toMatchObject({
    referenceKind: 'audio',
    reason: 'native-suspended',
    comparable: true,
    epoch: 2,
  });
  expect(second.samples[0]?.clock?.resultDeltaMs).toBeCloseTo(1000, 3);
  expect(second.samples[0]?.clock?.nativeMediaDeltaMs).toBeCloseTo(0, 3);
});

it('classifies same-frame fence, validation, and both barriers with outstanding counts and device work', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  // Frame 1: validation settles early, queue fence holds the frame; timestamp resolves later in same sample.
  f.at(100);
  const frame1 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  f.at(115);
  frame1.barrier('validation', 'completed');
  f.at(300);
  frame1.barrier('fence', 'completed');
  f.at(302);
  frame1.deviceWork(17.5);

  // Frame 2: fence settles early, validation holds the frame; unsampled device work and prior backlog = 1.
  f.at(310);
  const frame2 = observe.beginGpuFrame!({ priorOutstanding: 1, deviceWorkSampled: false })!;
  f.at(322);
  frame2.barrier('fence', 'completed');
  f.at(500);
  frame2.barrier('validation', 'completed');

  // Frame 3: both barriers settle together within tie tolerance; sampled timestamp unavailable, backlog = 2.
  f.at(510);
  const frame3 = observe.beginGpuFrame!({ priorOutstanding: 2, deviceWorkSampled: true })!;
  f.at(660);
  frame3.barrier('fence', 'completed');
  f.at(660.5);
  frame3.barrier('validation', 'completed');
  frame3.deviceWork(undefined);

  // Frame 4: fast barriers but highest same-frame device work; captured by worstDeviceWork.
  f.at(700);
  const frame4 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  f.at(718);
  frame4.barrier('validation', 'completed');
  f.at(720);
  frame4.barrier('fence', 'completed');
  f.at(721);
  frame4.deviceWork(42.25);

  f.at(1000);
  recorder.sample();
  await recorder.stop();

  const report = f.save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(1);
  expect(report.samples[0]?.gpuBarriers).toEqual({
    frames: 4,
    fenceGated: 2,
    validationGated: 1,
    bothGated: 1,
    withPriorOutstanding: 2,
    maxPriorOutstanding: 2,
    worstOverall: {
      gate: 'fence',
      fenceMs: 200,
      validationMs: 15,
      priorOutstanding: 0,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 17.5,
    },
    worstFence: {
      gate: 'fence',
      fenceMs: 200,
      validationMs: 15,
      priorOutstanding: 0,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 17.5,
    },
    worstValidation: {
      gate: 'validation',
      fenceMs: 12,
      validationMs: 190,
      priorOutstanding: 1,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'unsampled',
    },
    worstDeviceWork: {
      gate: 'fence',
      fenceMs: 20,
      validationMs: 18,
      priorOutstanding: 0,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 42.25,
    },
  });
  expect(report.events.map((entry) => entry.kind)).toEqual([
    'start',
    'playback',
    'gpuFrame',
    'gpuFrame',
    'gpuFrame',
    'gpuFrame',
    'stop',
  ]);
});

it('rejects stale/late GPU barrier and device-work callbacks across sample flush and generation reset', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const firstObserver = recorder.observer()!;

  // Late timestamp after sample flush must not mutate the closed sample or leak into the next interval.
  f.at(100);
  const frameA = firstObserver.beginGpuFrame!({ priorOutstanding: 1, deviceWorkSampled: true })!;
  f.at(120);
  frameA.barrier('validation', 'completed');
  f.at(260);
  frameA.barrier('fence', 'completed');
  f.at(1000);
  recorder.sample();
  f.at(1050);
  frameA.deviceWork(88);

  // Generation reset on pause/resume must reject pending callbacks from the previous observer.
  f.at(1100);
  const staleFrame = firstObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: true,
  })!;
  recorder.setPlayback(true, false);
  f.at(1500);
  recorder.setPlayback(true, true);
  staleFrame.barrier('fence', 'completed');
  staleFrame.barrier('validation', 'completed');
  staleFrame.deviceWork(99);
  expect(
    firstObserver.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })
  ).toBeUndefined();

  // Duplicate deviceWork and invalid values are ignored/sanitized in the active run.
  const currentObserver = recorder.observer()!;
  f.at(1600);
  const frameB = currentObserver.beginGpuFrame!({ priorOutstanding: -3, deviceWorkSampled: true })!;
  f.at(1620);
  frameB.barrier('fence', 'completed');
  f.at(1680);
  frameB.barrier('validation', 'completed');
  frameB.deviceWork(11);
  frameB.deviceWork(999);
  f.at(2600);
  recorder.sample();
  await recorder.stop();

  const report = f.save.mock.calls[0]![0];
  expect(report.samples.map((entry) => entry.atMs)).toEqual([1000, 1100, 2600]);
  const [firstSample, pauseFlushSample, resumedSample] = report.samples;
  expect(firstSample?.gpuBarriers).toMatchObject({
    frames: 1,
    fenceGated: 1,
    worstOverall: {
      gate: 'fence',
      fenceMs: 160,
      validationMs: 20,
      priorOutstanding: 1,
      deviceWork: 'pending',
    },
  });
  expect(firstSample?.gpuBarriers?.worstOverall?.deviceWorkMs).toBeUndefined();
  expect(firstSample?.gpuBarriers?.worstDeviceWork).toBeUndefined();
  expect(pauseFlushSample?.gpuBarriers).toBeUndefined();
  expect(resumedSample?.gpuBarriers).toMatchObject({
    frames: 1,
    validationGated: 1,
    withPriorOutstanding: 0,
    maxPriorOutstanding: 0,
    worstOverall: {
      gate: 'validation',
      fenceMs: 20,
      validationMs: 80,
      priorOutstanding: 0,
      deviceWork: 'measured',
      deviceWorkMs: 11,
    },
  });
});

it('performs no clock reads or observer allocations when recording is inactive', async () => {
  let now = 0;
  const nowSpy = vi.fn(() => now);
  const save = vi.fn(
    async (
      _report: PreviewDiagnosticReport,
      onState: (state: 'complete' | 'interrupted' | 'unconfirmed') => void
    ) => onState('complete')
  );
  const recorder = createReviewPreviewPerformance({
    save,
    now: nowSpy,
    autoSample: false,
  });

  recorder.setPlayback(true, true);
  expect(recorder.observer()).toBeUndefined();
  expect(recorder.begin('gpuFence')).toBeUndefined();
  recorder.tick({ readyFrames: 0 });
  recorder.publish({ resultTime: 1 });
  now = 1000;
  recorder.sample();
  expect(nowSpy).not.toHaveBeenCalled();

  recorder.start();
  await recorder.stop();
  nowSpy.mockClear();

  expect(recorder.observer()).toBeUndefined();
  recorder.tick({ readyFrames: 0 });
  recorder.publish({ resultTime: 2 });
  now = 2000;
  recorder.sample();
  expect(nowSpy).not.toHaveBeenCalled();
});

it('records pending quality readbacks, earliest slow fence, and same-gen predecessor in gpuBarriers', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.configuration({ targetFPS: 30 });
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  // Frame 1: fast settled predecessor (18ms fence < 66.67ms threshold), explicit 0 counts + 1 active presentation.
  f.at(100);
  const frame1 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  frame1.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 0,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  f.at(112);
  frame1.barrier('validation', 'completed');
  f.at(118);
  frame1.barrier('fence', 'completed');
  frame1.deviceWork(14);

  // Frame 2: earliest slow fence in interval 1 (279ms fence, 216ms validation, active preparations/materials/readbacks).
  f.at(130);
  const frame2 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  frame2.fenceState?.({
    pendingQualityReadbacks: 1,
    pendingPreparations: 2,
    pendingMaterials: 1,
    pendingPresentations: 1,
  });
  f.at(346);
  frame2.barrier('validation', 'completed');
  f.at(409);
  frame2.barrier('fence', 'completed');
  f.at(411);
  frame2.deviceWork(23);

  // Frame 3: even slower fence in interval 1 updates worstFence/worstOverall without replacing firstSlowFence.
  f.at(420);
  const frame3 = observe.beginGpuFrame!({ priorOutstanding: 1, deviceWorkSampled: false })!;
  frame3.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 1,
    pendingMaterials: 0,
    pendingPresentations: 2,
  });
  f.at(450);
  frame3.barrier('validation', 'completed');
  f.at(740);
  frame3.barrier('fence', 'completed');

  f.at(1000);
  recorder.sample();

  // Interval 2 (same playback generation): slow fence with explicit 0 counts pairs with Frame 3.
  f.at(1050);
  const frame4 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: false })!;
  frame4.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 0,
    pendingMaterials: 0,
    pendingPresentations: 0,
  });
  f.at(1070);
  frame4.barrier('validation', 'completed');
  f.at(1280);
  frame4.barrier('fence', 'completed');

  f.at(2000);
  recorder.sample();

  // Generation reset (pause -> resume): prior-gen predecessor must not leak; duplicate fenceState is ignored.
  recorder.setPlayback(true, false);
  f.at(2500);
  recorder.setPlayback(true, true);
  const resumedObserve = recorder.observer()!;
  f.at(2600);
  const frame5 = resumedObserve.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: false })!;
  frame5.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 0,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  frame5.fenceState?.({
    pendingQualityReadbacks: 9,
    pendingPreparations: 9,
    pendingMaterials: 9,
    pendingPresentations: 9,
  });
  f.at(2615);
  frame5.barrier('validation', 'completed');
  f.at(2810);
  frame5.barrier('fence', 'completed');

  f.at(3600);
  recorder.sample();
  await recorder.stop();

  const report = f.save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(3);
  expect(report.samples[0]?.gpuBarriers).toEqual({
    frames: 3,
    fenceGated: 3,
    validationGated: 0,
    bothGated: 0,
    withPriorOutstanding: 1,
    maxPriorOutstanding: 1,
    withPendingQualityReadbacks: 1,
    maxPendingQualityReadbacks: 1,
    worstOverall: {
      gate: 'fence',
      fenceMs: 320,
      validationMs: 30,
      priorOutstanding: 1,
      pendingQualityReadbacks: 0,
      pendingPreparations: 1,
      pendingMaterials: 0,
      pendingPresentations: 2,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'unsampled',
    },
    worstFence: {
      gate: 'fence',
      fenceMs: 320,
      validationMs: 30,
      priorOutstanding: 1,
      pendingQualityReadbacks: 0,
      pendingPreparations: 1,
      pendingMaterials: 0,
      pendingPresentations: 2,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'unsampled',
    },
    worstDeviceWork: {
      gate: 'fence',
      fenceMs: 279,
      validationMs: 216,
      priorOutstanding: 0,
      pendingQualityReadbacks: 1,
      pendingPreparations: 2,
      pendingMaterials: 1,
      pendingPresentations: 1,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 23,
    },
    firstSlowFence: {
      gate: 'fence',
      fenceMs: 279,
      validationMs: 216,
      priorOutstanding: 0,
      pendingQualityReadbacks: 1,
      pendingPreparations: 2,
      pendingMaterials: 1,
      pendingPresentations: 1,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 23,
      submittedAtMs: 130,
      settledAtMs: 409,
    },
    priorSettledBeforeFirstSlowFence: {
      gate: 'fence',
      fenceMs: 18,
      validationMs: 12,
      priorOutstanding: 0,
      pendingQualityReadbacks: 0,
      pendingPreparations: 0,
      pendingMaterials: 0,
      pendingPresentations: 1,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 14,
      submittedAtMs: 100,
      settledAtMs: 118,
    },
  });
  expect(report.samples[1]?.gpuBarriers).toMatchObject({
    frames: 1,
    withPendingQualityReadbacks: 0,
    maxPendingQualityReadbacks: 0,
    firstSlowFence: {
      gate: 'fence',
      fenceMs: 230,
      validationMs: 20,
      priorOutstanding: 0,
      pendingQualityReadbacks: 0,
      pendingPreparations: 0,
      pendingMaterials: 0,
      pendingPresentations: 0,
      submittedAtMs: 1050,
      settledAtMs: 1280,
    },
    priorSettledBeforeFirstSlowFence: {
      gate: 'fence',
      fenceMs: 320,
      validationMs: 30,
      priorOutstanding: 1,
      pendingQualityReadbacks: 0,
      pendingPreparations: 1,
      pendingMaterials: 0,
      pendingPresentations: 2,
      submittedAtMs: 420,
      settledAtMs: 740,
    },
  });
  expect(report.samples[2]?.gpuBarriers).toMatchObject({
    frames: 1,
    withPendingQualityReadbacks: 0,
    maxPendingQualityReadbacks: 0,
    firstSlowFence: {
      gate: 'fence',
      fenceMs: 210,
      validationMs: 15,
      priorOutstanding: 0,
      pendingQualityReadbacks: 0,
      pendingPreparations: 0,
      pendingMaterials: 0,
      pendingPresentations: 1,
      submittedAtMs: 2600,
      settledAtMs: 2810,
    },
  });
  expect(report.samples[2]?.gpuBarriers?.priorSettledBeforeFirstSlowFence).toBeUndefined();
});

it('records per-frame GPU trace chronology with device ordinals, timing, raster, transfers, and finish', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;
  const deviceA = { label: 'device-a' };
  const deviceB = { label: 'device-b' };

  f.at(100);
  const frame1 = observe.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: true,
    resultTime: 1.5,
    deviceKey: deviceA,
    workingWidth: 1280,
    workingHeight: 720,
    transfers: { uploads: 2, uploadBytes: 1024, textures: 1, textureBytes: 4096 },
  })!;
  frame1.fenceState?.({
    pendingQualityReadbacks: 1,
    pendingPreparations: 2,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  f.at(112);
  frame1.barrier('validation', 'completed');
  f.at(140);
  frame1.barrier('fence', 'completed');
  f.at(145);
  frame1.deviceWork(14.5, { startMs: -2.5, endMs: 12 });
  f.at(146);
  frame1.finish?.('completed');

  f.at(200);
  const frame2 = observe.beginGpuFrame!({
    priorOutstanding: 1,
    deviceWorkSampled: false,
    resultTime: 1.533,
    deviceKey: deviceA,
    workingWidth: 1280,
    workingHeight: 720,
  })!;
  f.at(215);
  frame2.finish?.('aborted');

  f.at(300);
  const frame3 = observe.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: true,
    resultTime: 1.566,
    deviceKey: deviceB,
    workingWidth: 960,
    workingHeight: 540,
  })!;
  f.at(310);
  frame3.barrier('fence', 'failed');
  f.at(318);
  frame3.barrier('validation', 'completed');
  f.at(325);
  frame3.deviceWork(undefined);

  f.at(1000);
  recorder.sample();
  await recorder.stop();

  const report = f.save.mock.calls[0]![0];
  expect(report.droppedGpuFrames).toBe(0);
  expect(report.limits.gpuFrames).toBe(4096);
  const gpuFrames = report.events.filter((entry) => entry.kind === 'gpuFrame');
  expect(gpuFrames).toEqual([
    {
      kind: 'gpuFrame',
      atMs: 100,
      frameSeq: 1,
      run: 1,
      rendererOrdinal: 1,
      resultTime: 1.5,
      workingWidth: 1280,
      workingHeight: 720,
      transfers: { uploads: 2, uploadBytes: 1024, textures: 1, textureBytes: 4096 },
      priorOutstanding: 0,
      pendingQualityReadbacks: 1,
      pendingPreparations: 2,
      pendingMaterials: 0,
      pendingPresentations: 1,
      submittedAtMs: 100,
      fenceAtMs: 140,
      fenceMs: 40,
      fenceOutcome: 'completed',
      validationAtMs: 112,
      validationMs: 12,
      validationOutcome: 'completed',
      gate: 'fence',
      settledAtMs: 140,
      finishOutcome: 'completed',
      finishedAtMs: 146,
      deviceWork: 'measured',
      deviceWorkMs: 14.5,
      deviceWorkAtMs: 145,
      gpuStartMs: -2.5,
      gpuEndMs: 12,
    },
    {
      kind: 'gpuFrame',
      atMs: 200,
      frameSeq: 2,
      run: 1,
      rendererOrdinal: 1,
      resultTime: 1.533,
      workingWidth: 1280,
      workingHeight: 720,
      priorOutstanding: 1,
      submittedAtMs: 200,
      fenceOutcome: 'pending',
      validationOutcome: 'pending',
      finishOutcome: 'aborted',
      finishedAtMs: 215,
      deviceWork: 'unsampled',
    },
    {
      kind: 'gpuFrame',
      atMs: 300,
      frameSeq: 3,
      run: 1,
      rendererOrdinal: 2,
      resultTime: 1.566,
      workingWidth: 960,
      workingHeight: 540,
      priorOutstanding: 0,
      submittedAtMs: 300,
      fenceAtMs: 310,
      fenceMs: 10,
      fenceOutcome: 'failed',
      validationAtMs: 318,
      validationMs: 18,
      validationOutcome: 'completed',
      gate: 'validation',
      settledAtMs: 318,
      finishOutcome: 'pending',
      deviceWork: 'unavailable',
      deviceWorkAtMs: 325,
    },
  ]);
});

it('retains late GPU frame completions across rollover/pause without mutating stopped or new recordings', async () => {
  const f = fixture();
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const firstObserve = recorder.observer()!;

  // Frame 1: deviceWork and finish arrive after sample rollover.
  f.at(100);
  const frame1 = firstObserve.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: true,
    resultTime: 2.0,
  })!;
  f.at(120);
  frame1.barrier('validation', 'completed');
  f.at(150);
  frame1.barrier('fence', 'completed');
  f.at(1000);
  recorder.sample();
  f.at(1040);
  frame1.deviceWork(18, { startMs: 10, endMs: 28 });
  f.at(1045);
  frame1.finish?.('completed');

  // Frame 2: settles after pause/resume generation reset within the same recording.
  f.at(1100);
  const frame2 = firstObserve.beginGpuFrame!({
    priorOutstanding: 1,
    deviceWorkSampled: true,
    resultTime: 2.5,
  })!;
  recorder.setPlayback(true, false);
  f.at(1400);
  recorder.setPlayback(true, true);
  f.at(1420);
  frame2.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 1,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  frame2.barrier('fence', 'completed');
  f.at(1450);
  frame2.barrier('validation', 'completed');
  f.at(1460);
  frame2.deviceWork(22, { startMs: 30, endMs: 52 });
  f.at(1465);
  frame2.finish?.('discarded');

  // Frame 3: still pending when recording stops.
  const resumedObserve = recorder.observer()!;
  f.at(1500);
  const frame3 = resumedObserve.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: true,
    resultTime: 3.0,
  })!;
  f.at(2400);
  recorder.sample();
  await recorder.stop();

  // Callbacks after stop must not mutate frozen report or leak into next recording.
  f.at(2500);
  frame3.barrier('fence', 'completed');
  frame3.barrier('validation', 'completed');
  frame3.deviceWork(99, { startMs: 60, endMs: 159 });
  frame3.finish?.('completed');

  recorder.start();
  f.at(3500);
  recorder.sample();
  await recorder.stop();

  const firstReport = f.save.mock.calls[0]![0];
  const secondReport = f.save.mock.calls[1]![0];
  expect(firstReport.samples[0]?.gpuBarriers?.worstOverall?.deviceWork).toBe('pending');
  expect(firstReport.samples[1]?.gpuBarriers).toBeUndefined();
  expect(firstReport.events.filter((entry) => entry.kind === 'gpuFrame')).toEqual([
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 1,
      run: 1,
      deviceWork: 'measured',
      deviceWorkMs: 18,
      deviceWorkAtMs: 1040,
      gpuStartMs: 10,
      gpuEndMs: 28,
      finishOutcome: 'completed',
      finishedAtMs: 1045,
    }),
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 2,
      run: 1,
      pendingPreparations: 1,
      pendingPresentations: 1,
      fenceAtMs: 1420,
      fenceMs: 320,
      fenceOutcome: 'completed',
      validationAtMs: 1450,
      validationMs: 350,
      validationOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 22,
      deviceWorkAtMs: 1460,
      gpuStartMs: 30,
      gpuEndMs: 52,
      finishOutcome: 'discarded',
      finishedAtMs: 1465,
      lateAfterRunReset: true,
    }),
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 3,
      run: 3,
      fenceOutcome: 'pending',
      validationOutcome: 'pending',
      deviceWork: 'pending',
      finishOutcome: 'pending',
    }),
  ]);
  expect(secondReport.events.filter((entry) => entry.kind === 'gpuFrame')).toEqual([]);
});

it('bounds GPU frame trace to last N frames separately from ordinary event cap', async () => {
  const f = fixture({ durationMs: 50000, samples: 10, events: 4, gpuFrames: 3 });
  const { recorder } = f;
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  for (let index = 1; index <= 5; index++) {
    f.at(index * 50);
    const frame = observe.beginGpuFrame!({
      priorOutstanding: 0,
      deviceWorkSampled: false,
      resultTime: index * 0.1,
    })!;
    f.at(index * 50 + 10);
    frame.barrier('fence', 'completed');
    frame.barrier('validation', 'completed');
  }
  f.at(400);
  recorder.configuration({ targetFPS: 30 });
  f.at(1000);
  recorder.sample();
  await recorder.stop();

  const report = f.save.mock.calls[0]![0];
  expect(report.droppedEvents).toBe(0);
  expect(report.droppedGpuFrames).toBe(2);
  expect(report.limits.gpuFrames).toBe(3);
  expect(
    report.events.filter((entry) => entry.kind !== 'gpuFrame').map((entry) => entry.kind)
  ).toEqual(['start', 'playback', 'configuration', 'stop']);
  expect(
    report.events.filter((entry) => entry.kind === 'gpuFrame').map((entry) => entry.frameSeq)
  ).toEqual([3, 4, 5]);
  expect(report.events.at(-1)).toMatchObject({ kind: 'stop', reason: 'user' });
});

it('traces visible paused GPU submissions across Play without sampling or polluting playback aggregates', async () => {
  let now = 0;
  const nowSpy = vi.fn(() => now);
  const save = vi.fn(
    async (
      _report: PreviewDiagnosticReport,
      onState: (state: 'complete' | 'interrupted' | 'unconfirmed') => void
    ) => onState('complete')
  );
  const recorder = createReviewPreviewPerformance({
    save,
    now: nowSpy,
    autoSample: false,
  });

  // Stopped while visible and paused: no observer and no clock reads.
  recorder.configuration({ targetFPS: 30 });
  recorder.setPlayback(true, false);
  expect(recorder.observer()).toBeUndefined();
  expect(nowSpy).not.toHaveBeenCalled();

  // Visible paused recording: trace-only observer with phases, GPU work sampling, and aggregates inactive.
  recorder.start();
  expect(recorder.active()).toBe(false);
  const pausedObserver = recorder.observer()!;
  expect(pausedObserver).toBeDefined();
  expect(pausedObserver('render')).toBeUndefined();
  expect(pausedObserver.sampleGpuWork?.()).toBeUndefined();
  pausedObserver.recordGpuAllocation?.(4096);
  pausedObserver.recordGpuTransfer?.('upload', 1024);
  pausedObserver.recordGlTransitionPrepare?.('prepared');
  pausedObserver.recordGlTransitionFrame?.('prepared-hit', 1280, 720);

  const deviceA = { label: 'device-a' };
  now = 100;
  const pausedSettled = pausedObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.25,
    deviceKey: deviceA,
    workingWidth: 1280,
    workingHeight: 720,
    transfers: { uploads: 1, uploadBytes: 2048, textures: 1, textureBytes: 4096 },
  })!;
  now = 120;
  pausedSettled.barrier('validation', 'completed');
  now = 140;
  pausedSettled.barrier('fence', 'completed');
  now = 145;
  pausedSettled.finish?.('completed');

  now = 200;
  const pausedPending = pausedObserver.beginGpuFrame!({
    priorOutstanding: 1,
    deviceWorkSampled: false,
    resultTime: 1.5,
    deviceKey: deviceA,
    workingWidth: 1280,
    workingHeight: 720,
  })!;

  // Sampling while paused emits no per-second sample.
  now = 1200;
  recorder.sample();

  // Transition to Play: stale paused observer cannot start frames, while pending frame settles into trace only.
  recorder.setPlayback(true, true);
  expect(
    pausedObserver.beginGpuFrame!({
      priorOutstanding: 0,
      deviceWorkSampled: false,
      resultTime: 1.55,
    })
  ).toBeUndefined();

  const playingObserver = recorder.observer()!;
  expect(playingObserver).not.toBe(pausedObserver);

  now = 1300;
  const playingFrame = playingObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.533,
    deviceKey: deviceA,
    workingWidth: 1280,
    workingHeight: 720,
  })!;
  now = 1310;
  playingFrame.barrier('validation', 'completed');
  now = 1318;
  playingFrame.barrier('fence', 'completed');
  now = 1320;
  playingFrame.finish?.('completed');

  // Old paused frame settles slowly after Play starts; retained in trace without polluting playback gpuBarriers.
  now = 1450;
  pausedPending.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 0,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  now = 1460;
  pausedPending.barrier('validation', 'completed');
  now = 1600;
  pausedPending.barrier('fence', 'completed');
  now = 1605;
  pausedPending.finish?.('completed');

  now = 2200;
  recorder.sample();

  // Hidden while recording: no observer and no clock reads from observer().
  recorder.setPlayback(false, false);
  nowSpy.mockClear();
  expect(recorder.observer()).toBeUndefined();
  expect(nowSpy).not.toHaveBeenCalled();

  await recorder.stop();

  const report = save.mock.calls[0]![0];
  expect(report.samples).toHaveLength(1);
  expect(report.samples[0]).toMatchObject({
    gpuWork: { requested: 0, unavailable: 0, count: 0, totalMs: 0, maxMs: 0 },
    gpuBarriers: {
      frames: 1,
      fenceGated: 1,
      validationGated: 0,
      bothGated: 0,
      withPriorOutstanding: 0,
      maxPriorOutstanding: 0,
      worstOverall: {
        gate: 'fence',
        fenceMs: 18,
        validationMs: 10,
        priorOutstanding: 0,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'unsampled',
      },
    },
  });
  expect(report.samples[0]?.gpuBarriers?.firstSlowFence).toBeUndefined();
  expect(report.samples[0]?.gpuBarriers?.priorSettledBeforeFirstSlowFence).toBeUndefined();
  expect(report.samples[0]?.gpuTransfers).toBeUndefined();
  expect(report.samples[0]?.peakGpuAllocatedBytes).toBeUndefined();
  expect(report.samples[0]?.glTransition).toBeUndefined();

  const frames = report.events.filter((entry) => entry.kind === 'gpuFrame');
  expect(frames).toEqual([
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 1,
      run: 1,
      rendererOrdinal: 1,
      resultTime: 1.25,
      workingWidth: 1280,
      workingHeight: 720,
      transfers: { uploads: 1, uploadBytes: 2048, textures: 1, textureBytes: 4096 },
      priorOutstanding: 0,
      submittedAtMs: 100,
      validationAtMs: 120,
      validationMs: 20,
      validationOutcome: 'completed',
      fenceAtMs: 140,
      fenceMs: 40,
      fenceOutcome: 'completed',
      gate: 'fence',
      settledAtMs: 140,
      finishOutcome: 'completed',
      finishedAtMs: 145,
      deviceWork: 'unsampled',
    }),
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 2,
      run: 1,
      rendererOrdinal: 1,
      resultTime: 1.5,
      priorOutstanding: 1,
      pendingPresentations: 1,
      submittedAtMs: 200,
      validationAtMs: 1460,
      validationMs: 1260,
      validationOutcome: 'completed',
      fenceAtMs: 1600,
      fenceMs: 1400,
      fenceOutcome: 'completed',
      gate: 'fence',
      settledAtMs: 1600,
      finishOutcome: 'completed',
      finishedAtMs: 1605,
      deviceWork: 'unsampled',
      lateAfterRunReset: true,
    }),
    expect.objectContaining({
      kind: 'gpuFrame',
      frameSeq: 3,
      run: 2,
      rendererOrdinal: 1,
      resultTime: 1.533,
      priorOutstanding: 0,
      submittedAtMs: 1300,
      validationAtMs: 1310,
      validationMs: 10,
      validationOutcome: 'completed',
      fenceAtMs: 1318,
      fenceMs: 18,
      fenceOutcome: 'completed',
      gate: 'fence',
      settledAtMs: 1318,
      finishOutcome: 'completed',
      finishedAtMs: 1320,
      deviceWork: 'unsampled',
    }),
  ]);
  expect(frames[0]?.lateAfterRunReset).toBeUndefined();
  expect(frames[2]?.lateAfterRunReset).toBeUndefined();

  // Disposed recorder returns no observer and performs no clock reads.
  recorder.setPlayback(true, false);
  recorder.start();
  expect(recorder.observer()).toBeDefined();
  recorder.dispose();
  nowSpy.mockClear();
  expect(recorder.observer()).toBeUndefined();
  expect(nowSpy).not.toHaveBeenCalled();
});

it('records presentation mode, acquire/handoff/publish timings, and late retention without idle reads', async () => {
  let now = 500;
  const nowSpy = vi.fn(() => now);
  const save = vi.fn(
    async (
      _report: PreviewDiagnosticReport,
      onState: (state: 'complete' | 'interrupted' | 'unconfirmed') => void
    ) => onState('complete')
  );
  const recorder = createReviewPreviewPerformance({
    save,
    now: nowSpy,
    autoSample: false,
  });

  // Stopped: no observer and no clock reads.
  recorder.setPlayback(true, true);
  expect(recorder.observer()).toBeUndefined();
  expect(nowSpy).not.toHaveBeenCalled();

  recorder.start();
  const playingObserver = recorder.observer()!;
  now = 600;
  expect(playingObserver.readTimeMs?.()).toBe(100);

  // Frame 1: offscreen-bitmap with acquire, handoff, and publish receipts.
  const frame1 = playingObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.0,
    presentationMode: 'offscreen-bitmap',
    acquireTextureAtMs: 98,
    acquireTextureMs: 3,
  })!;
  now = 610;
  frame1.barrier('validation', 'completed');
  now = 615;
  frame1.barrier('fence', 'completed');
  now = 618;
  const endHandoff1 = frame1.beginHandoff?.();
  now = 623;
  endHandoff1?.('completed');
  now = 625;
  frame1.finish?.('completed');
  now = 630;
  const endPublish1 = frame1.beginPublish?.();
  now = 634;
  endPublish1?.('completed');

  // Frame 2: direct-canvas without handoff, plus invalid negative acquire sanitized out.
  now = 700;
  const frame2 = playingObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.033,
    presentationMode: 'direct-canvas',
    acquireTextureAtMs: 199,
    acquireTextureMs: -1,
  })!;
  now = 710;
  const endPublish2 = frame2.beginPublish?.();
  now = 711;
  endPublish2?.('completed');
  frame2.finish?.('completed');

  // Frame 3: offscreen-canvas with failed publish does not record publishedAtMs/publishMs.
  now = 800;
  const frame3 = playingObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.066,
    presentationMode: 'offscreen-canvas',
  })!;
  now = 805;
  const endPublish3 = frame3.beginPublish?.();
  now = 809;
  endPublish3?.('failed');
  frame3.finish?.('failed');

  // Frame 4: submitted while paused, then handoff/publish complete late after Play run reset.
  now = 900;
  recorder.setPlayback(true, false);
  const pausedObserver = recorder.observer()!;
  now = 950;
  const frame4 = pausedObserver.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 1.1,
    presentationMode: 'offscreen-bitmap',
    acquireTextureAtMs: 449,
    acquireTextureMs: 2,
  })!;
  now = 1000;
  recorder.setPlayback(true, true);
  expect(pausedObserver.readTimeMs?.()).toBeUndefined();
  now = 1020;
  const endHandoff4 = frame4.beginHandoff?.();
  now = 1026;
  endHandoff4?.('completed');
  now = 1030;
  const endPublish4 = frame4.beginPublish?.();
  now = 1032;
  endPublish4?.('completed');
  frame4.finish?.('completed');

  await recorder.stop();

  const report = save.mock.calls[0]![0];
  const frames = report.events.filter((entry) => entry.kind === 'gpuFrame');
  expect(frames).toHaveLength(4);
  expect(frames[0]).toMatchObject({
    frameSeq: 1,
    presentationMode: 'offscreen-bitmap',
    acquireTextureAtMs: 98,
    acquireTextureMs: 3,
    handoffAtMs: 123,
    handoffMs: 5,
    publishedAtMs: 134,
    publishMs: 4,
  });
  expect(frames[1]).toMatchObject({
    frameSeq: 2,
    presentationMode: 'direct-canvas',
    acquireTextureAtMs: 199,
    publishedAtMs: 211,
    publishMs: 1,
  });
  expect(frames[1]?.acquireTextureMs).toBeUndefined();
  expect(frames[1]?.handoffAtMs).toBeUndefined();
  expect(frames[1]?.handoffMs).toBeUndefined();
  expect(frames[2]).toMatchObject({
    frameSeq: 3,
    presentationMode: 'offscreen-canvas',
  });
  expect(frames[2]?.publishedAtMs).toBeUndefined();
  expect(frames[2]?.publishMs).toBeUndefined();
  expect(frames[3]).toMatchObject({
    frameSeq: 4,
    presentationMode: 'offscreen-bitmap',
    acquireTextureAtMs: 449,
    acquireTextureMs: 2,
    handoffAtMs: 526,
    handoffMs: 6,
    publishedAtMs: 532,
    publishMs: 2,
    lateAfterRunReset: true,
  });
});

it('records cadence experiment stage counts, renderer identity, and control validity in archive', async () => {
  const f = fixture();
  const { recorder } = f;
  const gpuDeviceA = {};
  const gpuDeviceB = {};

  recorder.setPlayback(true, true);
  recorder.start({ resultTime: 1.0, sourceTime: 1.0, sourceKind: 'video' });
  const observer = recorder.observer()!;

  const emitFrames = (
    count: number,
    publishEvery: number,
    deviceKey: object,
    workingWidth: number,
    workingHeight: number
  ) => {
    for (let i = 0; i < count; i++) {
      f.advance(20);
      const endReq = observer('request');
      const endRender = observer('render');
      const frame = observer.beginGpuFrame?.({
        priorOutstanding: 1,
        deviceWorkSampled: false,
        resultTime: 1.0 + i * 0.016,
        deviceKey,
        workingWidth,
        workingHeight,
      });
      endRender?.('completed');
      frame?.finish?.('completed');
      endReq?.('completed');
      recorder.tick({ readyFrames: i % 2, gpuAdmissionMode: 'dual' });
      if (i % publishEvery === 0) {
        recorder.publish({ width: 1257, height: 707, gpuAdmissionMode: 'dual' });
      }
    }
  };

  // Experiment 1: valid 30/30 -> 60/30 -> 60/60 with constant raster, renderer, generation, and concurrency.
  recorder.cadenceExperiment({
    experimentId: 1,
    phase: 'start',
    stage: 'prep30-show30',
    previousPrepFps: 30,
    previousDisplayFps: 30,
    prepFps: 30,
    displayFps: 30,
    reason: 'sustained-degradation',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 1.5,
    readyFrames: 0,
    gpuAdmissionMode: 'dual',
    baselineSamples: 4,
    baselineIntervalMs: 70.5,
  });
  emitFrames(6, 1, gpuDeviceA, 1257, 707);

  recorder.cadenceExperiment({
    experimentId: 1,
    phase: 'switch',
    previousStage: 'prep30-show30',
    stage: 'prep60-show30',
    previousPrepFps: 30,
    previousDisplayFps: 30,
    prepFps: 60,
    displayFps: 30,
    reason: 'stage-complete',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 2.1,
    readyFrames: 1,
    gpuAdmissionMode: 'dual',
  });
  emitFrames(12, 2, gpuDeviceA, 1257, 707);

  recorder.cadenceExperiment({
    experimentId: 1,
    phase: 'switch',
    previousStage: 'prep60-show30',
    stage: 'prep60-show60',
    previousPrepFps: 60,
    previousDisplayFps: 30,
    prepFps: 60,
    displayFps: 60,
    reason: 'stage-complete',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 2.7,
    readyFrames: 1,
    gpuAdmissionMode: 'dual',
  });
  emitFrames(12, 1, gpuDeviceA, 1257, 707);

  recorder.cadenceExperiment({
    experimentId: 1,
    phase: 'complete',
    previousStage: 'prep60-show60',
    previousPrepFps: 60,
    previousDisplayFps: 60,
    prepFps: 30,
    displayFps: 30,
    reason: 'completed',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 3.3,
    readyFrames: 1,
    gpuAdmissionMode: 'dual',
  });

  // Experiment 2: control conditions change mid-comparison (working raster + renderer + admission mode).
  recorder.cadenceExperiment({
    experimentId: 2,
    phase: 'start',
    stage: 'prep30-show30',
    prepFps: 30,
    displayFps: 30,
    reason: 'sustained-degradation',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 3.4,
    readyFrames: 0,
    gpuAdmissionMode: 'dual',
  });
  emitFrames(4, 1, gpuDeviceA, 1257, 707);
  recorder.gpuAdmission({ from: 'dual', mode: 'single', reason: 'confirmed' });
  emitFrames(4, 1, gpuDeviceB, 942, 530);
  recorder.cadenceExperiment({
    experimentId: 2,
    phase: 'complete',
    previousStage: 'prep30-show30',
    prepFps: 30,
    displayFps: 30,
    reason: 'completed',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 3.6,
    readyFrames: 0,
    gpuAdmissionMode: 'single',
  });

  // Experiment 3: playback ends before completion -> marked incomplete automatically.
  recorder.cadenceExperiment({
    experimentId: 3,
    phase: 'start',
    stage: 'prep30-show30',
    prepFps: 30,
    displayFps: 30,
    reason: 'sustained-degradation',
    generation: 9,
    epoch: 2,
    mapRevision: 0,
    resultTime: 3.7,
    readyFrames: 0,
    gpuAdmissionMode: 'dual',
  });
  emitFrames(2, 1, gpuDeviceA, 1257, 707);
  recorder.setPlayback(true, false);

  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  const cadenceEvents = report.events.filter((entry) => entry.kind === 'cadenceExperiment');

  const exp1Complete = cadenceEvents.find(
    (entry) => entry.experimentId === 1 && entry.phase === 'complete'
  );
  expect(exp1Complete).toMatchObject({
    comparisonValid: true,
    controlConditionsChanged: false,
    invalidReasons: [],
  });
  expect(exp1Complete?.stages).toHaveLength(3);
  expect(exp1Complete?.stages?.[0]).toMatchObject({
    stage: 'prep30-show30',
    prepFps: 30,
    displayFps: 30,
    admittedFrames: 6,
    submittedGpuFrames: 6,
    renderedFrames: 6,
    publishedFrames: 6,
    rendererOrdinals: [1],
    workingSizes: [[1257, 707]],
    gpuAdmissionModes: ['dual'],
    generations: [9],
    controlConditionsChanged: false,
  });
  expect(exp1Complete?.stages?.[1]).toMatchObject({
    stage: 'prep60-show30',
    prepFps: 60,
    displayFps: 30,
    admittedFrames: 12,
    submittedGpuFrames: 12,
    renderedFrames: 12,
    publishedFrames: 6,
    rendererOrdinals: [1],
    controlConditionsChanged: false,
  });
  expect(exp1Complete?.stages?.[2]).toMatchObject({
    stage: 'prep60-show60',
    prepFps: 60,
    displayFps: 60,
    admittedFrames: 12,
    submittedGpuFrames: 12,
    renderedFrames: 12,
    publishedFrames: 12,
    rendererOrdinals: [1],
    controlConditionsChanged: false,
  });

  const exp2Complete = cadenceEvents.find(
    (entry) => entry.experimentId === 2 && entry.phase === 'complete'
  );
  expect(exp2Complete).toMatchObject({
    comparisonValid: false,
    controlConditionsChanged: true,
  });
  expect(exp2Complete?.invalidReasons).toEqual(
    expect.arrayContaining([
      'working-raster-changed',
      'gpu-admission-mode-changed',
      'renderer-changed',
    ])
  );

  const exp3Incomplete = cadenceEvents.find(
    (entry) => entry.experimentId === 3 && entry.phase === 'incomplete'
  );
  expect(exp3Incomplete).toMatchObject({
    reason: 'playback-ended',
    comparisonValid: false,
    invalidReasons: ['incomplete'],
  });
});

it('records cadence experiment status from start and skip reasons while keeping status across updates', async () => {
  const f = fixture();
  const { recorder } = f;

  recorder.configuration({ targetFPS: 30, requestedRenderer: 'gpu' });
  recorder.cadenceExperimentStatus({
    armed: true,
    activation: 'build-env',
    directPresentation: true,
  });
  // Later configuration updates from the editor must not clobber the session's armed status.
  recorder.configuration({ targetFPS: 60, requestedRenderer: 'gpu', seekRevision: 1 });
  recorder.setPlayback(true, true);
  recorder.start({ resultTime: 1, sourceTime: 1, sourceKind: 'video' });

  // Duplicate status reports while recording must not emit noisy events.
  recorder.cadenceExperimentStatus({
    armed: true,
    activation: 'build-env',
    directPresentation: true,
  });

  f.advance(250);
  recorder.cadenceExperiment({
    phase: 'skipped',
    reason: 'already-completed',
    generation: 3,
    epoch: 1,
    mapRevision: 0,
    seekRevision: 1,
    resultTime: 1.25,
    readyFrames: 0,
    gpuAdmissionMode: 'dual',
    baselineSamples: 4,
    baselineIntervalMs: 52.5,
  });
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: 0,
    resultTime: 1.25,
    epoch: 1,
    mapRevision: 0,
    seekRevision: 1,
    baselineSamples: 4,
    baselineIntervalMs: 52.5,
    cadenceExperimentSkipReason: 'already-completed',
  });

  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  expect(report.events[0]).toMatchObject({
    kind: 'start',
    atMs: 0,
    context: {
      targetFPS: 60,
      cadenceExperimentArmed: true,
      cadenceExperimentActivation: 'build-env',
    },
  });
  expect(report.events.filter((entry) => entry.kind === 'configuration')).toHaveLength(0);
  expect(report.events.filter((entry) => entry.kind === 'cadenceExperiment')).toEqual([
    expect.objectContaining({
      kind: 'cadenceExperiment',
      phase: 'skipped',
      reason: 'already-completed',
      generation: 3,
      epoch: 1,
      mapRevision: 0,
      seekRevision: 1,
      resultTime: 1.25,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      baselineSamples: 4,
      baselineIntervalMs: 52.5,
    }),
  ]);
  expect(report.events.filter((entry) => entry.kind === 'gpuAdmission')).toEqual([
    expect.objectContaining({
      kind: 'gpuAdmission',
      from: 'dual',
      mode: 'probing',
      reason: 'pressure',
      cadenceExperimentSkipReason: 'already-completed',
    }),
  ]);
});

it(
  'preserves exact cadence telemetry fields across phases and finalizes stage ' +
    'before rejecting invalid switch',
  async () => {
    const f = fixture();
    const { recorder } = f;

    recorder.setPlayback(true, true);
    recorder.start({ resultTime: 1, sourceTime: 1, sourceKind: 'video' });

    // Invalid skipped reason, invalid experimentId, and invalid start are ignored.
    recorder.cadenceExperiment({
      phase: 'skipped',
      reason: 'completed',
      generation: 1,
    });
    recorder.cadenceExperiment({
      experimentId: 0,
      phase: 'start',
      stage: 'prep30-show30',
      prepFps: 30,
      displayFps: 30,
    });
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'start',
      prepFps: 30,
      displayFps: 30,
    });

    f.advance(50);
    recorder.cadenceExperiment({
      phase: 'skipped',
      reason: 'no-position',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.05,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      baselineSamples: 4,
      baselineIntervalMs: 55.25,
    });

    f.advance(50);
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'start',
      stage: 'prep30-show30',
      previousPrepFps: 30,
      previousDisplayFps: 30,
      prepFps: 30,
      displayFps: 30,
      reason: 'sustained-degradation',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.1,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      baselineSamples: 4,
      baselineIntervalMs: 60.5,
    });

    // Mismatched experimentId is ignored without affecting active experiment.
    recorder.cadenceExperiment({
      experimentId: 99,
      phase: 'switch',
      previousStage: 'prep30-show30',
      stage: 'prep60-show30',
      prepFps: 60,
      displayFps: 30,
      reason: 'stage-complete',
    });

    f.advance(100);
    recorder.publish({ width: 1280, height: 720, gpuAdmissionMode: 'dual' });

    // Valid switch omits baseline fields and includes stageSummary.
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'switch',
      previousStage: 'prep30-show30',
      stage: 'prep60-show30',
      previousPrepFps: 30,
      previousDisplayFps: 30,
      prepFps: 60,
      displayFps: 30,
      reason: 'stage-complete',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.2,
      readyFrames: 1,
      gpuAdmissionMode: 'dual',
      baselineSamples: 99,
      baselineIntervalMs: 999,
    });

    f.advance(100);
    recorder.publish({ width: 1280, height: 720, gpuAdmissionMode: 'dual' });

    // Invalid switch (missing stage / non-positive fps) still finalizes the active stage before returning.
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'switch',
      previousStage: 'prep60-show30',
      prepFps: 0,
      displayFps: 60,
      reason: 'stage-complete',
      resultTime: 1.3,
    });

    // Subsequent incomplete event sees the finalized stage pushed before the invalid switch was rejected.
    f.advance(50);
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'incomplete',
      previousStage: 'prep60-show30',
      previousPrepFps: 60,
      previousDisplayFps: 30,
      prepFps: 30,
      displayFps: 30,
      reason: 'transport-changed',
      generation: 2,
      epoch: 1,
      mapRevision: 4,
      seekRevision: 5,
      resultTime: 1.35,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
    });

    // Stale follow-up for the already-reset experimentId is ignored.
    recorder.cadenceExperiment({
      experimentId: 1,
      phase: 'complete',
      previousStage: 'prep60-show30',
      prepFps: 30,
      displayFps: 30,
      reason: 'completed',
    });

    // Context cadence fields were cleared on reset.
    f.advance(100);
    recorder.sample();

    // sceneInvalidation keeps sanitized transport coordinates and drops invalid ones.
    recorder.sceneInvalidation({
      changeKind: 'seek',
      previousGeneration: 2,
      generation: 3,
      adopted: false,
      coalescing: false,
      active: true,
      playing: true,
      interacting: false,
      priming: false,
      deferFrames: false,
      activeGpuRenders: 0,
      hasActiveGpuRenders: false,
      hasBackgroundWork: false,
      hasPreparedSources: false,
      preparedSourceCount: 0,
      retainedPreparedSource: false,
      releasedPreparedSource: false,
      retiringSourceCount: 0,
      hasRetiringSources: false,
      hasRenderedRange: false,
      releasedRenderedRange: false,
      rendererRecovered: false,
      resultTime: 1.4,
      epoch: 2,
      mapRevision: -1,
      seekRevision: 6,
    });

    await recorder.stop();
    const report = f.save.mock.calls[0]![0];
    const cadenceEvents = report.events.filter((entry) => entry.kind === 'cadenceExperiment');
    expect(cadenceEvents.map((entry) => entry.phase)).toEqual([
      'skipped',
      'start',
      'switch',
      'incomplete',
    ]);

    expect(cadenceEvents[0]).toEqual({
      kind: 'cadenceExperiment',
      atMs: 50,
      phase: 'skipped',
      reason: 'no-position',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.05,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      baselineSamples: 4,
      baselineIntervalMs: 55.25,
    });

    expect(cadenceEvents[1]).toEqual({
      kind: 'cadenceExperiment',
      atMs: 100,
      experimentId: 1,
      phase: 'start',
      stage: 'prep30-show30',
      previousPrepFps: 30,
      previousDisplayFps: 30,
      prepFps: 30,
      displayFps: 30,
      reason: 'sustained-degradation',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.1,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      baselineSamples: 4,
      baselineIntervalMs: 60.5,
    });

    expect(cadenceEvents[2]).toEqual({
      kind: 'cadenceExperiment',
      atMs: 200,
      experimentId: 1,
      phase: 'switch',
      previousStage: 'prep30-show30',
      stage: 'prep60-show30',
      previousPrepFps: 30,
      previousDisplayFps: 30,
      prepFps: 60,
      displayFps: 30,
      reason: 'stage-complete',
      generation: 2,
      epoch: 1,
      mapRevision: 3,
      seekRevision: 4,
      resultTime: 1.2,
      readyFrames: 1,
      gpuAdmissionMode: 'dual',
      stageSummary: expect.objectContaining({
        stage: 'prep30-show30',
        publishedFrames: 1,
        endResultTime: 1.2,
      }),
    });
    expect(cadenceEvents[2]).not.toHaveProperty('baselineSamples');
    expect(cadenceEvents[2]).not.toHaveProperty('baselineIntervalMs');

    expect(cadenceEvents[3]).toEqual({
      kind: 'cadenceExperiment',
      atMs: 350,
      experimentId: 1,
      phase: 'incomplete',
      previousStage: 'prep60-show30',
      previousPrepFps: 60,
      previousDisplayFps: 30,
      prepFps: 30,
      displayFps: 30,
      reason: 'transport-changed',
      generation: 2,
      epoch: 1,
      mapRevision: 4,
      seekRevision: 5,
      resultTime: 1.35,
      readyFrames: 0,
      gpuAdmissionMode: 'dual',
      stageSummary: expect.objectContaining({
        stage: 'prep60-show30',
        endResultTime: 1.35,
      }),
      stages: [
        expect.objectContaining({ stage: 'prep30-show30', endResultTime: 1.2 }),
        expect.objectContaining({ stage: 'prep60-show30', endResultTime: 1.3 }),
        expect.objectContaining({ stage: 'prep60-show30', endResultTime: 1.35 }),
      ],
      comparisonValid: false,
      controlConditionsChanged: true,
      invalidReasons: ['transport-changed', 'incomplete'],
    });

    const lastSample = report.samples.at(-1)!;
    expect(lastSample.context.preparationFPS).toBeUndefined();
    expect(lastSample.context.displayFPS).toBeUndefined();
    expect(lastSample.context.cadenceExperimentStage).toBeUndefined();

    const invalidationEvent = report.events.find((entry) => entry.kind === 'sceneInvalidation');
    expect(invalidationEvent).toMatchObject({
      kind: 'sceneInvalidation',
      changeKind: 'seek',
      resultTime: 1.4,
      epoch: 2,
      seekRevision: 6,
    });
    expect(invalidationEvent).not.toHaveProperty('mapRevision');
  }
);

it('records paused playStart stages, correlates first advancing publication, and drops stale attempts', async () => {
  const f = fixture({ durationMs: 60_000, samples: 100, events: 10 });
  const { recorder } = f;

  // Ignored while recording is idle.
  recorder.playStart({ attemptId: 1, stage: 'play-request', cold: true, retry: false });

  recorder.setPlayback(true, false);
  recorder.start({ resultTime: 2 });
  f.at(15);
  recorder.playStart({
    attemptId: 1,
    stage: 'play-request',
    seekRevision: 3,
    mapRevision: 1,
    resultTime: 2,
    cold: true,
    retry: false,
  });
  f.at(80);
  recorder.playStart({
    attemptId: 1,
    stage: 'playing',
    durationMs: 65,
    seekRevision: 3,
    mapRevision: 1,
    resultTime: 2,
    outcome: 'ok',
    cold: true,
    retry: false,
  });
  recorder.setPlayback(true, true);

  // Same-timestamp publication is not advancing yet.
  f.at(95);
  recorder.publish({ acceptedResultTime: 2, route: 'decoded' });

  // First strictly advancing publication closes the startup loop once.
  f.at(112);
  recorder.publish({ acceptedResultTime: 2.033, route: 'decoded' });
  f.at(145);
  recorder.publish({ acceptedResultTime: 2.066, route: 'decoded' });

  // Pause clears any pending publication from an interrupted attempt.
  f.at(200);
  recorder.setPlayback(true, false);
  recorder.playStart({
    attemptId: 2,
    stage: 'play-request',
    resultTime: 2.1,
    cold: false,
    retry: false,
  });
  recorder.playStart({
    attemptId: 2,
    stage: 'playing',
    resultTime: 2.1,
    outcome: 'ok',
    cold: false,
    retry: false,
  });
  recorder.setPlayback(true, true);
  recorder.setPlayback(true, false);
  recorder.setPlayback(true, true);
  f.at(230);
  recorder.publish({ acceptedResultTime: 2.2, route: 'decoded' });

  // Invalid stage/attemptId are ignored; bounded event limit tracks droppedEvents.
  recorder.playStart({
    attemptId: 0,
    stage: 'play-request',
  });
  recorder.playStart({
    attemptId: 3,
    stage: 'unknown-stage' as never,
  });

  await recorder.stop();
  const report = f.save.mock.calls[0]![0];
  const playStartEvents = report.events.filter((entry) => entry.kind === 'playStart');
  expect(playStartEvents).toEqual([
    {
      kind: 'playStart',
      atMs: 15,
      attemptId: 1,
      stage: 'play-request',
      seekRevision: 3,
      mapRevision: 1,
      resultTime: 2,
      cold: true,
      retry: false,
    },
    {
      kind: 'playStart',
      atMs: 80,
      attemptId: 1,
      stage: 'playing',
      durationMs: 65,
      seekRevision: 3,
      mapRevision: 1,
      resultTime: 2,
      outcome: 'ok',
      cold: true,
      retry: false,
    },
    {
      kind: 'playStart',
      atMs: 112,
      attemptId: 1,
      stage: 'first-advancing-publication',
      durationMs: 32,
      seekRevision: 3,
      mapRevision: 1,
      resultTime: 2.033,
      outcome: 'ok',
      cold: true,
      retry: false,
    },
    {
      kind: 'playStart',
      atMs: 200,
      attemptId: 2,
      stage: 'play-request',
      resultTime: 2.1,
      cold: false,
      retry: false,
    },
    {
      kind: 'playStart',
      atMs: 200,
      attemptId: 2,
      stage: 'playing',
      resultTime: 2.1,
      outcome: 'ok',
      cold: false,
      retry: false,
    },
  ]);
  expect(report.droppedEvents).toBeGreaterThan(0);

  // Calls after stop are ignored.
  recorder.playStart({ attemptId: 4, stage: 'play-request' });
  expect(f.save).toHaveBeenCalledTimes(1);
});

it('rejects late playStart subphases, terminal events, and first advance after stop and restart', async () => {
  const f = fixture();
  const { recorder } = f;

  expect(recorder.readRecordingId()).toBeNull();
  recorder.setPlayback(true, false);
  recorder.start({ resultTime: 1 });
  const firstRecordingId = recorder.readRecordingId();
  expect(firstRecordingId).toBeGreaterThan(0);

  f.at(10);
  recorder.playStart({
    attemptId: 1,
    stage: 'play-request',
    seekRevision: 1,
    mapRevision: 0,
    resultTime: 1,
    cold: true,
    retry: false,
  });
  f.at(20);
  recorder.playStart({
    attemptId: 1,
    stage: 'audio-prepare-start',
    seekRevision: 1,
    mapRevision: 0,
    resultTime: 1,
    cold: true,
    retry: false,
  });

  // Stop and save recording 1 while attempt 1 is still pending, then start recording 2.
  await recorder.stop();
  expect(recorder.readRecordingId()).toBeNull();
  recorder.start({ resultTime: 1 });
  const secondRecordingId = recorder.readRecordingId();
  expect(secondRecordingId).toBeGreaterThan(firstRecordingId!);

  // Stale subphases, terminal events, and publications from attempt 1 must be rejected in recording 2.
  f.at(40);
  recorder.playStart({
    attemptId: 1,
    stage: 'audio-prepare-end',
    durationMs: 20,
    outcome: 'ok',
    resultTime: 1,
  });
  recorder.playStart({
    attemptId: 1,
    stage: 'playing',
    durationMs: 30,
    outcome: 'ok',
    resultTime: 1,
  });
  recorder.playStart({
    attemptId: 1,
    stage: 'attempt-end',
    durationMs: 30,
    outcome: 'aborted',
    reason: 'paused',
    resultTime: 1,
  });
  recorder.setPlayback(true, true);
  f.at(55);
  recorder.publish({ acceptedResultTime: 1.05, route: 'decoded' });

  // A new attempt admitted by play-request in recording 2 works normally.
  recorder.setPlayback(true, false);
  f.at(70);
  recorder.playStart({
    attemptId: 2,
    stage: 'play-request',
    seekRevision: 2,
    mapRevision: 0,
    resultTime: 1.1,
    cold: false,
    retry: false,
  });
  f.at(95);
  recorder.playStart({
    attemptId: 2,
    stage: 'playing',
    durationMs: 25,
    seekRevision: 2,
    mapRevision: 0,
    resultTime: 1.1,
    outcome: 'ok',
    cold: false,
    retry: false,
  });
  recorder.setPlayback(true, true);
  f.at(115);
  recorder.publish({ acceptedResultTime: 1.15, route: 'decoded' });

  await recorder.stop();
  expect(f.save).toHaveBeenCalledTimes(2);
  const firstPlayStart = f.save.mock.calls[0]![0].events.filter(
    (entry) => entry.kind === 'playStart'
  );
  const secondPlayStart = f.save.mock.calls[1]![0].events.filter(
    (entry) => entry.kind === 'playStart'
  );
  expect(firstPlayStart.map((entry) => [entry.attemptId, entry.stage])).toEqual([
    [1, 'play-request'],
    [1, 'audio-prepare-start'],
  ]);
  expect(secondPlayStart.map((entry) => [entry.attemptId, entry.stage])).toEqual([
    [2, 'play-request'],
    [2, 'playing'],
    [2, 'first-advancing-publication'],
  ]);
});
