import { InformationDisclosure } from '../compact-inspector-controls/disclosure';
import { useAppLocale } from '../../platform/i18n/locale/hook';
import { translate } from '../../platform/i18n';
import { formatBytes } from '../../platform/i18n/format-bytes';
import type { VideoExportSizeStatus } from './use-size-estimate';

/** Advisory estimate stays separate from export admission and never promises an exact file size. */
export function VideoExportSizeHint({
  status,
  range,
}: {
  status: VideoExportSizeStatus | null;
  range?: string | undefined;
}) {
  useAppLocale();
  if (!status) return null;
  return (
    <div
      className={
        'sniptale-parameter-stack min-w-0 whitespace-normal break-words ' +
        'text-xs text-[var(--sniptale-color-text-muted)]'
      }
      data-ui="video.exportSizeEstimate"
      aria-live="polite"
    >
      {status.kind === 'ready' ? (
        <InformationDisclosure
          label={`${translate('videoEditor.exportDialog.estimatedSize')} ≈ ${formatBytes(status.estimate.bytes, 0)}`}
        >
          {range && <p className="tabular-nums">{range}</p>}
          <p>{translate('videoEditor.exportDialog.sizeEstimateHint')}</p>
        </InformationDisclosure>
      ) : (
        <p role="status" className="flex min-h-8 items-center">
          {status.kind === 'pending'
            ? translate('videoEditor.exportDialog.sizeEstimating')
            : translate('videoEditor.exportDialog.sizeUnavailable')}
        </p>
      )}
    </div>
  );
}
