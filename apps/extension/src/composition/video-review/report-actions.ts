import { createOutputFilename } from '../../workflows/file-naming/index';
import type { ReviewExportReceipt } from '../../workflows/video-review/export-lifecycle';
import { translate } from '../../platform/i18n';
import {
  collectReviewReportSources,
  createVideoReviewReport,
} from '../../workflows/video-review/report';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import type { LoadedReview } from './use-session';

/** Copy and download share the exact committed revision and summary with exact non-cursor telemetry. */
export async function exportReviewReport(
  resource: LoadedReview,
  action: 'copy' | 'download',
  exportReceipt?: ReviewExportReceipt
) {
  await resource.session.flush();
  const report = await reviewReportText(resource, exportReceipt);
  if (action === 'copy') await navigator.clipboard.writeText(report);
  else
    downloadGalleryBlob(
      new Blob([report], { type: 'text/markdown;charset=utf-8' }),
      await createOutputFilename({
        category: 'documents',
        type: 'video-review',
        title: resource.filename,
        extension: 'sniptale-video-review.md',
      })
    );
}

/** Render the same saved report for the UI and for an admitted agent export. */
export async function reviewReportText(
  resource: LoadedReview,
  exportReceipt?: ReviewExportReceipt
) {
  const { snapshot, document } = resource.session.getSnapshot();
  if (document.sequence && !resource.sequenceMedia) throw new Error('missing-sequence-media');
  const sequenceSources =
    document.sequence && resource.sequenceMedia
      ? await collectReviewReportSources(document.sequence, resource.sequenceMedia)
      : undefined;
  return createVideoReviewReport({
    snapshot,
    ...(sequenceSources ? { sequenceSources } : {}),
    filename: resource.filename,
    telemetry: resource.telemetry,
    ...(resource.provenance ? { provenance: resource.provenance } : {}),
    ...(exportReceipt ? { exportReceipt } : {}),
    labels: {
      title: translate('gallery.videoReview.reportTitle'),
      source: translate('gallery.videoReview.reportSource'),
      timeline: translate('gallery.videoReview.reportTimeline'),
      machineData: translate('gallery.videoReview.reportData'),
      comment: translate('gallery.videoReview.reportComment'),
      cut: translate('gallery.videoReview.reportCut'),
      speed: translate('gallery.videoReview.reportSpeed'),
      transition: translate('gallery.videoReview.transitionMode'),
      telemetry: translate('gallery.videoReview.reportTelemetry'),
      excluded: translate('gallery.videoReview.reportExcluded'),
      empty: translate('gallery.videoReview.reportEmpty'),
      cursorSummary: (count) =>
        translate('gallery.videoReview.reportCursorSummary').replace('{count}', String(count)),
    },
  });
}
