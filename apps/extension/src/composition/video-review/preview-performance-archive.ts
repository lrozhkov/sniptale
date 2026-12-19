import { sanitizeStructuredDiagnosticExportData } from '@sniptale/platform/observability/diagnostics/sanitizer';
import type { PreviewDiagnosticReport } from './preview-performance';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';

const sanitizedLine = (value: unknown) =>
  JSON.stringify(sanitizeStructuredDiagnosticExportData(value));

/** Build a regular ZIP with only fixed diagnostic facts after recording has stopped. */
export async function createPreviewPerformanceArchive(report: PreviewDiagnosticReport) {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const zip = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
    bufferedWrite: false,
  });
  const { samples, events, ...manifest } = report;
  const lines = (values: readonly unknown[]) =>
    values.length ? values.map(sanitizedLine).join('\n') + '\n' : '';
  try {
    await zip.add(
      'manifest.json',
      new TextReader(
        sanitizedLine({
          ...manifest,
          sampleCount: samples.length,
          eventCount: events.length,
          measurement: {
            time: 'relative wall-clock milliseconds; media and result positions in seconds',
            samples: 'playing intervals only; playback and settings changes are in the event log',
            publications: 'accepted composition frames; native route uses presented video frames',
            phases: 'wall times may overlap; fence includes queued work, not just this frame',
            gpuWork:
              'sampled device time, when supported; a request and its result can be in different samples',
            peakGpuAllocatedBytes:
              'tracked renderer allocations at submit, not total device memory',
            gpuAdmission:
              'discrete mode transitions only; absent events with dual context mean no probe started',
            playStart:
              'attempt-local startup stages; parallel audio and visual branches record completion independently',
          },
        })
      )
    );
    await zip.add('preview-samples.jsonl', new TextReader(lines(samples)));
    await zip.add('preview-events.jsonl', new TextReader(lines(events)));
    return await zip.close();
  } catch (error) {
    await zip.close().catch(() => undefined);
    throw error;
  }
}

export async function downloadPreviewPerformanceArchive(
  report: PreviewDiagnosticReport,
  onState: (state: 'complete' | 'interrupted' | 'unconfirmed') => void
) {
  const blob = await createPreviewPerformanceArchive(report);
  downloadGalleryBlob(blob, 'sniptale-preview-diagnostics.zip', undefined, undefined, onState);
}
