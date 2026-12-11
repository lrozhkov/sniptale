import { BlobReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { expect, it, vi } from 'vitest';
import {
  createPreviewPerformanceArchive,
  downloadPreviewPerformanceArchive,
} from './preview-performance-archive';
import { downloadGalleryBlob } from '../shared/download';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';

vi.mock('../shared/download', () => ({ downloadGalleryBlob: vi.fn() }));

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
        context: { targetWidth: 1447 },
      },
    ]);
    expect(files.get('preview-events.jsonl')).toContain('"kind":"timeline"');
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
