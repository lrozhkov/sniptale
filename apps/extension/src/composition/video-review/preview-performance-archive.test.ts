import { BlobReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { expect, it, vi } from 'vitest';
import {
  createPreviewPerformanceArchive,
  downloadPreviewPerformanceArchive,
} from './preview-performance-archive';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';

vi.mock('../../platform/media-utils/blob-download', () => ({ downloadGalleryBlob: vi.fn() }));

it('exports a regular ZIP with manifest and every fixed-code diagnostic row', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.configuration({
    targetFPS: 30,
    requestedRenderer: 'gpu',
    targetWidth: 1447,
    targetHeight: 810,
  });
  recorder.setPlayback(true, true);
  recorder.start();
  const finish = recorder.begin('gpuCompletion')!;
  const observe = recorder.observer()!;
  const gpuWork = observe.sampleGpuWork!()!;
  observe.recordGpuAllocation!(12_000_000);
  observe.recordGpuAllocation!(8_000_000);
  observe.recordGpuAllocation!(Number.NaN);
  now = 850;
  finish('completed');
  gpuWork(18);
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: 0,
    resultTime: 12.4,
    epoch: 2,
    mapRevision: 12,
    seekRevision: 5,
    baselineSamples: 4,
    baselineIntervalMs: 45,
  });
  now = 1000;
  recorder.sample();
  recorder.timelineRange({ start: 0, end: 25 });
  await recorder.stop();
  const blob = await createPreviewPerformanceArchive(captured!);
  expect(blob.type).toBe('application/zip');
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    expect(entries.map((entry) => entry.filename)).toEqual([
      'manifest.json',
      'preview-samples.jsonl',
      'preview-events.jsonl',
    ]);
    const files = new Map<string, string>();
    for (const entry of entries) {
      if (!entry.directory) files.set(entry.filename, await entry.getData(new TextWriter()));
    }
    expect(JSON.parse(files.get('manifest.json')!)).toMatchObject({
      format: 'sniptale-gallery-preview-diagnostics',
      version: 2,
      sampleCount: 1,
      stopReason: 'user',
    });
    const samples = files
      .get('preview-samples.jsonl')!
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(samples).toMatchObject([
      {
        fps: 0,
        phases: { gpuCompletion: { maxMs: 850 } },
        gpuWork: { requested: 1, count: 1, totalMs: 18, maxMs: 18, unavailable: 0 },
        peakGpuAllocatedBytes: 12_000_000,
        context: { targetWidth: 1447, gpuAdmissionMode: 'probing' },
      },
    ]);
    expect(files.get('preview-events.jsonl')).toContain('"kind":"timeline"');
    expect(files.get('preview-events.jsonl')).toContain('"kind":"gpuAdmission"');
    expect(files.get('preview-events.jsonl')).toContain('"reason":"pressure"');
    expect([...files.values()].join('')).not.toMatch(/sourceIdentity|projectId|snapshotId|assetId/);
  } finally {
    await zip.close();
  }
});

it('downloads an empty paused-session archive and refuses a failed ZIP without a partial download', async () => {
  const report: PreviewDiagnosticReport = {
    format: 'sniptale-gallery-preview-diagnostics',
    version: 2,
    durationMs: 0,
    stopReason: 'user',
    limits: { durationMs: 7200000, samples: 7200, events: 4096 },
    droppedEvents: 0,
    samples: [],
    events: [],
  };
  const download = vi.mocked(downloadGalleryBlob);
  download.mockClear();
  const onState = vi.fn();
  await downloadPreviewPerformanceArchive(report, onState);
  expect(download).toHaveBeenCalledExactlyOnceWith(
    expect.any(Blob),
    'sniptale-preview-diagnostics.zip',
    undefined,
    undefined,
    onState
  );
  const blob = download.mock.calls[0]![0];
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    for (const entry of entries) {
      if (!entry.directory && entry.filename.endsWith('.jsonl'))
        expect(await entry.getData(new TextWriter())).toBe('');
    }
  } finally {
    await zip.close();
  }

  download.mockClear();
  const failure = new Error('ZIP write failed');
  const add = vi.spyOn(ZipWriter.prototype, 'add').mockRejectedValueOnce(failure);
  try {
    await expect(downloadPreviewPerformanceArchive(report, onState)).rejects.toBe(failure);
    expect(download).not.toHaveBeenCalled();
  } finally {
    add.mockRestore();
  }
});

it('exports sanitized clock deltas and ready-frame minimum inside the existing preview-samples JSONL', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  let clock = {
    referenceKind: 'audio' as const,
    reason: 'none' as const,
    epoch: 1,
    mapRevision: 3,
    seekRevision: 2,
    resultTime: 4,
    graphTime: 20,
    outputTime: 19.95,
    nativeMediaTime: 4,
  };
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    readClock: () => ({ ...clock }),
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.setPlayback(true, true);
  recorder.start({ resultTime: 4 });
  recorder.tick({ readyFrames: 10 });
  now = 500;
  recorder.tick({ readyFrames: 9 });
  now = 1000;
  clock = {
    ...clock,
    resultTime: 4.65,
    graphTime: 20.65,
    outputTime: 20.6,
    nativeMediaTime: 4.65,
  };
  recorder.sample();
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    expect(entries.map((entry) => entry.filename)).toEqual([
      'manifest.json',
      'preview-samples.jsonl',
      'preview-events.jsonl',
    ]);
    const samplesEntry = entries.find((entry) => entry.filename === 'preview-samples.jsonl');
    if (!samplesEntry || samplesEntry.directory) throw new Error('Missing preview-samples.jsonl');
    const rawSamples = await samplesEntry.getData(new TextWriter());
    const [sample] = rawSamples
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(sample).toMatchObject({
      minReadyFrames: 9,
      peakReadyFrames: 10,
      clock: {
        referenceKind: 'audio',
        reason: 'none',
        comparable: true,
        epoch: 1,
        mapRevision: 3,
        seekRevision: 2,
      },
    });
    expect(sample.clock.resultDeltaMs).toBeCloseTo(650, 3);
    expect(sample.clock.resultRate).toBeCloseTo(0.65, 4);
    expect(sample.clock.graphDeltaMs).toBeCloseTo(650, 3);
    expect(sample.clock.outputDeltaMs).toBeCloseTo(650, 3);
    expect(sample.clock.nativeMediaDeltaMs).toBeCloseTo(650, 3);
    expect(rawSamples).not.toMatch(/sourceId|segmentId|projectId|snapshotId|assetId|identity/);
  } finally {
    await zip.close();
  }
});

it('exports bounded same-frame GPU barrier evidence with fixed gate codes in preview-samples JSONL', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  now = 100;
  const frame1 = observe.beginGpuFrame!({ priorOutstanding: 1, deviceWorkSampled: true })!;
  now = 243;
  frame1.barrier('validation', 'completed');
  now = 297;
  frame1.barrier('fence', 'completed');
  frame1.deviceWork(23);

  now = 400;
  const frame2 = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: false })!;
  now = 422;
  frame2.barrier('fence', 'completed');
  now = 612;
  frame2.barrier('validation', 'completed');

  now = 1000;
  recorder.sample();
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    expect(entries.map((entry) => entry.filename)).toEqual([
      'manifest.json',
      'preview-samples.jsonl',
      'preview-events.jsonl',
    ]);
    const samplesEntry = entries.find((entry) => entry.filename === 'preview-samples.jsonl');
    const eventsEntry = entries.find((entry) => entry.filename === 'preview-events.jsonl');
    if (!samplesEntry || samplesEntry.directory || !eventsEntry || eventsEntry.directory) {
      throw new Error('Missing preview archive entries');
    }
    const rawSamples = await samplesEntry.getData(new TextWriter());
    const rawEvents = await eventsEntry.getData(new TextWriter());
    const [sample] = rawSamples
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(sample.gpuBarriers).toEqual({
      frames: 2,
      fenceGated: 1,
      validationGated: 1,
      bothGated: 0,
      withPriorOutstanding: 1,
      maxPriorOutstanding: 1,
      worstOverall: {
        gate: 'validation',
        fenceMs: 22,
        validationMs: 212,
        priorOutstanding: 0,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'unsampled',
      },
      worstFence: {
        gate: 'fence',
        fenceMs: 197,
        validationMs: 143,
        priorOutstanding: 1,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'measured',
        deviceWorkMs: 23,
      },
      worstValidation: {
        gate: 'validation',
        fenceMs: 22,
        validationMs: 212,
        priorOutstanding: 0,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'unsampled',
      },
      worstDeviceWork: {
        gate: 'fence',
        fenceMs: 197,
        validationMs: 143,
        priorOutstanding: 1,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'measured',
        deviceWorkMs: 23,
      },
    });
    expect(rawEvents).not.toContain('gpuBarriers');
    expect(rawSamples).not.toMatch(/frameId|sourceId|projectId|snapshotId|assetId|identity/);
  } finally {
    await zip.close();
  }
});

it('exports pendingQualityReadbacks, firstSlowFence, and priorSettledBeforeFirstSlowFence in archive', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.configuration({ targetFPS: 30 });
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  now = 100;
  const predecessor = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  predecessor.fenceState?.({
    pendingQualityReadbacks: 0,
    pendingPreparations: 0,
    pendingMaterials: 0,
    pendingPresentations: 1,
  });
  now = 110;
  predecessor.barrier('validation', 'completed');
  now = 116;
  predecessor.barrier('fence', 'completed');
  predecessor.deviceWork(12);

  now = 150;
  const slow = observe.beginGpuFrame!({ priorOutstanding: 0, deviceWorkSampled: true })!;
  slow.fenceState?.({
    pendingQualityReadbacks: 1,
    pendingPreparations: 2,
    pendingMaterials: 1,
    pendingPresentations: 1,
  });
  now = 174;
  slow.barrier('validation', 'completed');
  now = 380;
  slow.barrier('fence', 'completed');
  slow.deviceWork(22.7);

  now = 1000;
  recorder.sample();
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    expect(entries.map((entry) => entry.filename)).toEqual([
      'manifest.json',
      'preview-samples.jsonl',
      'preview-events.jsonl',
    ]);
    const samplesEntry = entries.find((entry) => entry.filename === 'preview-samples.jsonl');
    const eventsEntry = entries.find((entry) => entry.filename === 'preview-events.jsonl');
    if (!samplesEntry || samplesEntry.directory || !eventsEntry || eventsEntry.directory) {
      throw new Error('Missing preview archive entries');
    }
    const rawSamples = await samplesEntry.getData(new TextWriter());
    const rawEvents = await eventsEntry.getData(new TextWriter());
    const [sample] = rawSamples
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(sample.gpuBarriers).toMatchObject({
      frames: 2,
      withPendingQualityReadbacks: 1,
      maxPendingQualityReadbacks: 1,
      worstFence: {
        gate: 'fence',
        fenceMs: 230,
        validationMs: 24,
        priorOutstanding: 0,
        pendingQualityReadbacks: 1,
        pendingPreparations: 2,
        pendingMaterials: 1,
        pendingPresentations: 1,
        deviceWork: 'measured',
        deviceWorkMs: 22.7,
      },
      firstSlowFence: {
        gate: 'fence',
        fenceMs: 230,
        validationMs: 24,
        priorOutstanding: 0,
        pendingQualityReadbacks: 1,
        pendingPreparations: 2,
        pendingMaterials: 1,
        pendingPresentations: 1,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'measured',
        deviceWorkMs: 22.7,
        submittedAtMs: 150,
        settledAtMs: 380,
      },
      priorSettledBeforeFirstSlowFence: {
        gate: 'fence',
        fenceMs: 16,
        validationMs: 10,
        priorOutstanding: 0,
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 1,
        fenceOutcome: 'completed',
        validationOutcome: 'completed',
        deviceWork: 'measured',
        deviceWorkMs: 12,
        submittedAtMs: 100,
        settledAtMs: 116,
      },
    });
    expect(rawEvents).not.toContain('gpuBarriers');
    expect(rawSamples).not.toMatch(/frameId|sourceId|projectId|snapshotId|assetId|identity/);
  } finally {
    await zip.close();
  }
});

it('exports per-frame GPU trace and scene invalidation events in preview-events JSONL with drop counts', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    limits: { durationMs: 50000, samples: 10, events: 16, gpuFrames: 2 },
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  const deviceKey = { gpu: 'shared' };
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;

  for (let index = 1; index <= 3; index++) {
    now = index * 100;
    const frame = observe.beginGpuFrame!({
      priorOutstanding: index - 1,
      deviceWorkSampled: true,
      resultTime: 1 + index * 0.1,
      deviceKey,
      workingWidth: 1280,
      workingHeight: 720,
      transfers: {
        uploads: index,
        uploadBytes: index * 512,
        textures: 1,
        textureBytes: 4096,
      },
    })!;
    frame.fenceState?.({
      pendingQualityReadbacks: 0,
      pendingPreparations: 1,
      pendingMaterials: 0,
      pendingPresentations: 1,
    });
    now = index * 100 + 12;
    frame.barrier('validation', 'completed');
    now = index * 100 + 25;
    frame.barrier('fence', 'completed');
    now = index * 100 + 28;
    frame.deviceWork(8.5, { startMs: index * 10, endMs: index * 10 + 8.5 });
    now = index * 100 + 29;
    frame.finish?.('completed');
  }

  now = 350;
  recorder.sceneInvalidation({
    changeKind: 'content',
    previousGeneration: 1,
    generation: 2,
    adopted: false,
    coalescing: false,
    active: true,
    playing: true,
    interacting: false,
    priming: false,
    deferFrames: false,
    activeGpuRenders: 1,
    hasActiveGpuRenders: true,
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
    resultTime: 1.35,
    epoch: 2,
    mapRevision: 3,
    seekRevision: 4,
  });

  now = 1000;
  recorder.sample();
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    expect(entries.map((entry) => entry.filename)).toEqual([
      'manifest.json',
      'preview-samples.jsonl',
      'preview-events.jsonl',
    ]);
    const manifestEntry = entries.find((entry) => entry.filename === 'manifest.json');
    const eventsEntry = entries.find((entry) => entry.filename === 'preview-events.jsonl');
    if (!manifestEntry || manifestEntry.directory || !eventsEntry || eventsEntry.directory) {
      throw new Error('Missing preview archive entries');
    }
    const manifest = JSON.parse(await manifestEntry.getData(new TextWriter()));
    expect(manifest).toMatchObject({
      format: 'sniptale-gallery-preview-diagnostics',
      version: 2,
      droppedEvents: 0,
      droppedGpuFrames: 1,
      limits: { durationMs: 50000, samples: 10, events: 16, gpuFrames: 2 },
    });
    const rawEvents = await eventsEntry.getData(new TextWriter());
    const events = rawEvents
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const gpuFrames = events.filter((entry) => entry.kind === 'gpuFrame');
    expect(gpuFrames).toHaveLength(2);
    expect(gpuFrames.map((entry) => entry.frameSeq)).toEqual([2, 3]);
    expect(gpuFrames[1]).toMatchObject({
      kind: 'gpuFrame',
      frameSeq: 3,
      run: 1,
      rendererOrdinal: 1,
      resultTime: 1.3,
      workingWidth: 1280,
      workingHeight: 720,
      transfers: { uploads: 3, uploadBytes: 1536, textures: 1, textureBytes: 4096 },
      pendingPreparations: 1,
      pendingPresentations: 1,
      fenceOutcome: 'completed',
      validationOutcome: 'completed',
      finishOutcome: 'completed',
      deviceWork: 'measured',
      deviceWorkMs: 8.5,
      deviceWorkAtMs: 328,
      gpuStartMs: 30,
      gpuEndMs: 38.5,
    });
    expect(events.filter((entry) => entry.kind === 'sceneInvalidation')).toEqual([
      expect.objectContaining({
        kind: 'sceneInvalidation',
        atMs: 350,
        changeKind: 'content',
        previousGeneration: 1,
        generation: 2,
        activeGpuRenders: 1,
        hasActiveGpuRenders: true,
        epoch: 2,
        mapRevision: 3,
        seekRevision: 4,
      }),
    ]);
    expect(rawEvents).not.toContain('deviceKey');
    expect(rawEvents).not.toContain('***');
    expect(rawEvents).not.toMatch(/sourceIdentity|sceneKey|projectId|snapshotId|assetId/);
  } finally {
    await zip.close();
  }
});

it('exports presentation mode, acquire/handoff sync durations, and publication receipt via sanitizer', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.setPlayback(true, true);
  recorder.start();
  const observe = recorder.observer()!;
  now = 100;
  const frame = observe.beginGpuFrame!({
    priorOutstanding: 0,
    deviceWorkSampled: false,
    resultTime: 2.5,
    presentationMode: 'offscreen-bitmap',
    acquireTextureAtMs: 99,
    acquireTextureMs: 2.5,
    transfers: { uploads: 2, uploadBytes: 1024, textures: 2, textureBytes: 1024 },
  })!;
  now = 110;
  frame.barrier('validation', 'completed');
  now = 115;
  frame.barrier('fence', 'completed');
  now = 116;
  const endHandoff = frame.beginHandoff?.();
  now = 120;
  endHandoff?.('completed');
  now = 121;
  frame.finish?.('completed');
  now = 125;
  const endPublish = frame.beginPublish?.();
  now = 128;
  endPublish?.('completed');

  await recorder.stop();
  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    const eventsEntry = entries.find((entry) => entry.filename === 'preview-events.jsonl');
    if (!eventsEntry || eventsEntry.directory) throw new Error('Missing preview-events.jsonl');
    const rawEvents = await eventsEntry.getData(new TextWriter());
    const events = rawEvents
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const gpuFrames = events.filter((entry) => entry.kind === 'gpuFrame');
    expect(gpuFrames).toHaveLength(1);
    expect(gpuFrames[0]).toMatchObject({
      kind: 'gpuFrame',
      frameSeq: 1,
      presentationMode: 'offscreen-bitmap',
      acquireTextureAtMs: 99,
      acquireTextureMs: 2.5,
      handoffAtMs: 120,
      handoffMs: 4,
      publishedAtMs: 128,
      publishMs: 3,
    });
    expect(rawEvents).not.toContain('***');
  } finally {
    await zip.close();
  }
});

it('exports cadence experiment armed/disabled status and skip reasons through archive sanitizer', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.configuration({ targetFPS: 30, requestedRenderer: 'gpu' });
  recorder.cadenceExperimentStatus({
    armed: false,
    activation: 'query',
    directPresentation: true,
    disabledReason: 'query-disabled',
  });
  recorder.setPlayback(true, true);
  recorder.start({ resultTime: 0.5, sourceTime: 0.5, sourceKind: 'video' });
  now = 200;
  recorder.gpuAdmission({
    from: 'dual',
    mode: 'probing',
    reason: 'pressure',
    readyFrames: 0,
    resultTime: 0.7,
    epoch: 1,
    mapRevision: 0,
    baselineSamples: 4,
    baselineIntervalMs: 58,
    cadenceExperimentSkipReason: 'query-disabled',
  });
  now = 300;
  recorder.cadenceExperiment({
    phase: 'skipped',
    reason: 'recorder-inactive',
    generation: 2,
    epoch: 1,
    mapRevision: 0,
    resultTime: 0.8,
    readyFrames: 0,
    gpuAdmissionMode: 'dual',
    baselineSamples: 4,
    baselineIntervalMs: 58,
  });
  now = 1000;
  recorder.sample();
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    const eventsEntry = entries.find((entry) => entry.filename === 'preview-events.jsonl');
    const samplesEntry = entries.find((entry) => entry.filename === 'preview-samples.jsonl');
    if (!eventsEntry || eventsEntry.directory || !samplesEntry || samplesEntry.directory) {
      throw new Error('Missing preview archive entries');
    }
    const rawEvents = await eventsEntry.getData(new TextWriter());
    const rawSamples = await samplesEntry.getData(new TextWriter());
    const events = rawEvents
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const samples = rawSamples
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    expect(events[0]).toMatchObject({
      kind: 'start',
      context: {
        cadenceExperimentArmed: false,
        cadenceExperimentActivation: 'query',
        cadenceExperimentDisabledReason: 'query-disabled',
      },
    });
    expect(events.filter((entry) => entry.kind === 'gpuAdmission')).toEqual([
      expect.objectContaining({
        kind: 'gpuAdmission',
        reason: 'pressure',
        cadenceExperimentSkipReason: 'query-disabled',
      }),
    ]);
    expect(events.filter((entry) => entry.kind === 'cadenceExperiment')).toEqual([
      expect.objectContaining({
        kind: 'cadenceExperiment',
        phase: 'skipped',
        reason: 'recorder-inactive',
        generation: 2,
      }),
    ]);
    expect(samples[0]).toMatchObject({
      context: {
        cadenceExperimentArmed: false,
        cadenceExperimentActivation: 'query',
        cadenceExperimentDisabledReason: 'query-disabled',
      },
    });
    expect(rawEvents).not.toContain('***');
    expect(rawSamples).not.toContain('***');
  } finally {
    await zip.close();
  }
});

it('exports sanitized fixed-code playStart events and manifest measurement note in the ZIP archive', async () => {
  let now = 0;
  let captured: PreviewDiagnosticReport | undefined;
  const recorder = createReviewPreviewPerformance({
    now: () => now,
    autoSample: false,
    save: async (report, onState) => {
      captured = report;
      onState('complete');
    },
  });
  recorder.setPlayback(true, false);
  recorder.start({ resultTime: 1 });
  now = 10;
  recorder.playStart({
    attemptId: 1,
    stage: 'play-request',
    seekRevision: 2,
    mapRevision: 1,
    resultTime: 1,
    cold: true,
    retry: false,
  });
  now = 55;
  recorder.playStart({
    attemptId: 1,
    stage: 'playing',
    durationMs: 45,
    seekRevision: 2,
    mapRevision: 1,
    resultTime: 1,
    outcome: 'ok',
    cold: true,
    retry: false,
  });
  recorder.setPlayback(true, true);
  now = 72;
  recorder.publish({ acceptedResultTime: 1.033, route: 'decoded' });
  await recorder.stop();

  const blob = await createPreviewPerformanceArchive(captured!);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const files = new Map<string, string>();
    for (const entry of await zip.getEntries()) {
      if (!entry.directory) files.set(entry.filename, await entry.getData(new TextWriter()));
    }
    const manifest = JSON.parse(files.get('manifest.json')!);
    expect(manifest.measurement.playStart).toContain('parallel audio and visual');
    const rawEvents = files.get('preview-events.jsonl')!;
    const events = rawEvents
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.kind === 'playStart');
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'playStart',
        attemptId: 1,
        stage: 'play-request',
        atMs: 10,
        cold: true,
        retry: false,
      }),
      expect.objectContaining({
        kind: 'playStart',
        attemptId: 1,
        stage: 'playing',
        atMs: 55,
        durationMs: 45,
        outcome: 'ok',
      }),
      expect.objectContaining({
        kind: 'playStart',
        attemptId: 1,
        stage: 'first-advancing-publication',
        atMs: 72,
        durationMs: 17,
        resultTime: 1.033,
        outcome: 'ok',
      }),
    ]);
    expect(rawEvents).not.toMatch(/sourceId|projectId|file|blob:|Error:/);
    expect(rawEvents).not.toContain('***');
  } finally {
    await zip.close();
  }
});
