import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { CheckCircle2, Ban, LoaderCircle, XCircle } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { formatBytes } from '../../platform/i18n/format-bytes';
import type { ActiveImportState } from './import-types';

const mediaImportStatusPresentation = {
  cancelled: { Icon: Ban, key: 'gallery.importModal.mediaProgressCancelled' },
  cancelling: { Icon: LoaderCircle, key: 'gallery.importModal.mediaProgressCancelling' },
  completed: { Icon: CheckCircle2, key: 'gallery.importModal.mediaProgressCompleted' },
  failed: { Icon: XCircle, key: 'gallery.importModal.mediaProgressFailed' },
  running: { Icon: LoaderCircle, key: 'gallery.importModal.mediaProgressRunning' },
} as const;

function statusPresentation(state: ActiveImportState) {
  const { status } = state;
  if (state.kind === 'media-files') {
    const presentation = mediaImportStatusPresentation[status];
    return { Icon: presentation.Icon, title: translate(presentation.key) };
  }
  if (status === 'completed') {
    return { Icon: CheckCircle2, title: translate('gallery.importModal.progressCompleted') };
  }
  if (status === 'failed') {
    return { Icon: XCircle, title: translate('gallery.importModal.progressFailed') };
  }
  if (status === 'cancelled') {
    return { Icon: Ban, title: translate('gallery.importModal.progressCancelled') };
  }
  return {
    Icon: LoaderCircle,
    title:
      status === 'cancelling'
        ? translate('gallery.importModal.progressCancelling')
        : translate('gallery.importModal.progressRunning'),
  };
}

function progressValue(state: ActiveImportState): number {
  if (state.status === 'completed') return 100;
  if (state.totalRoots > 0)
    return Math.min(100, (state.progress.rootsComplete / state.totalRoots) * 100);
  if (state.totalBytes > 0)
    return Math.min(100, (state.progress.bytesRead / state.totalBytes) * 100);
  return 0;
}

function statusToneClasses(status: ActiveImportState['status']) {
  if (status === 'completed') {
    return {
      icon: 'text-[var(--sniptale-color-success)]',
      bar: 'bg-[var(--sniptale-color-success)]',
    };
  }
  if (status === 'failed') {
    return {
      icon: 'text-[var(--sniptale-color-danger)]',
      bar: 'bg-[var(--sniptale-color-danger)]',
    };
  }
  if (status === 'cancelled') {
    return {
      icon: 'text-[var(--sniptale-color-text-secondary)]',
      bar: 'bg-[var(--sniptale-color-text-muted)]',
    };
  }
  return {
    icon: 'animate-spin text-[var(--sniptale-color-accent)]',
    bar: 'bg-[var(--sniptale-color-accent)]',
  };
}

export function GalleryImportProgressCard(props: {
  inline?: boolean;
  state: ActiveImportState;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const { Icon, title } = statusPresentation(props.state);
  const active = props.state.status === 'running' || props.state.status === 'cancelling';
  const value = progressValue(props.state);
  const roundedValue = Math.round(value);
  const tone = statusToneClasses(props.state.status);
  if (
    !props.inline &&
    props.state.kind === 'media-files' &&
    props.state.status === 'completed' &&
    props.state.result?.skipped === 0 &&
    !props.state.failedFilenames?.length
  ) {
    return (
      <aside
        data-ui="gallery.import-progress"
        role="status"
        className="fixed bottom-4 right-4 z-40 flex items-center gap-3
          rounded-[var(--sniptale-radius-md)] border border-[var(--sniptale-control-edge)]
          bg-[var(--sniptale-color-surface-panel)] px-3 py-2 text-[13px]
          text-[var(--sniptale-color-text-primary)] shadow-lg"
      >
        <Icon aria-hidden="true" size={16} className={tone.icon} />
        <span>
          {title} · {translate('gallery.importModal.mediaImported')} {props.state.result.imported}
        </span>
        <ProductActionButton compact type="button" onClick={props.onDismiss} tone="secondary">
          {translate('common.actions.close')}
        </ProductActionButton>
      </aside>
    );
  }
  return (
    <aside
      data-ui="gallery.import-progress"
      aria-live="polite"
      className={
        props.inline
          ? 'mt-2 rounded-[var(--sniptale-control-radius)] border border-[var(--sniptale-color-border-soft)] ' +
            'bg-[var(--sniptale-color-surface-muted)] p-3 text-[var(--sniptale-color-text-primary)]'
          : 'sniptale-compact-workspace sniptale-modal-scroll fixed right-4 bottom-4 z-40 ' +
            'max-h-[calc(100dvh-2rem)] w-[min(380px,calc(100vw-2rem))] overflow-y-auto overscroll-contain ' +
            'rounded-[var(--sniptale-radius-md)] border border-[var(--sniptale-control-edge)] ' +
            'bg-[var(--sniptale-color-surface-panel)] p-3.5 text-[var(--sniptale-color-text-primary)] shadow-lg'
      }
    >
      <div className="flex items-start gap-2.5">
        <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${tone.icon}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0 truncate text-[13px] leading-[18px] font-semibold">{title}</div>
            <span
              className="shrink-0 text-[12px] leading-4 font-medium tabular-nums
              text-[var(--sniptale-color-text-secondary)]"
            >
              {roundedValue}%
            </span>
          </div>
          <div className="mt-0.5 break-words text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
            {props.state.file.name}
          </div>
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={translate('gallery.importModal.progressLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={roundedValue}
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--sniptale-color-surface-hover)]"
      >
        <div className={`h-full transition-[width] ${tone.bar}`} style={{ width: `${value}%` }} />
      </div>
      <div
        className="mt-2 flex justify-between gap-3 text-[12px] leading-4 tabular-nums
        text-[var(--sniptale-color-text-secondary)]"
      >
        <span>
          {formatBytes(props.state.progress.bytesRead)} / {formatBytes(props.state.totalBytes)}
        </span>
        <span>
          {props.state.progress.rootsComplete} / {props.state.totalRoots}{' '}
          {translate('gallery.importModal.progressRoots')}
        </span>
      </div>
      {props.state.progress.currentFilename ? (
        <div className="mt-1.5 break-words text-[12px] leading-4 text-[var(--sniptale-color-text-muted)]">
          {props.state.progress.currentFilename}
        </div>
      ) : null}
      {props.state.result ? (
        <div className="mt-2 text-[12px] leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]">
          {translate(
            props.state.kind === 'media-files'
              ? 'gallery.importModal.mediaImported'
              : 'gallery.importModal.progressImported'
          )}
          : {props.state.result.imported}. {translate('gallery.importModal.progressSkipped')}:{' '}
          {props.state.result.skipped}.
        </div>
      ) : null}
      {props.state.failedFilenames?.length ? (
        <div
          className="mt-2.5 select-text rounded-[var(--sniptale-control-radius)] border
          border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-muted)]
          px-2.5 py-2 text-[12px] leading-[18px] font-normal text-[var(--sniptale-color-danger)]"
        >
          <div className="font-medium">{translate('gallery.importModal.mediaFilesSkipped')}:</div>
          <ul
            className="sniptale-modal-scroll mt-1 max-h-24 space-y-0.5 overflow-y-auto"
            role="list"
          >
            {props.state.failedFilenames.map((filename, index) => (
              <li key={`${filename}-${index}`} className="break-words" title={filename}>
                {filename}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-3 flex justify-end">
        {active ? (
          <ProductActionButton
            compact
            type="button"
            disabled={props.state.status === 'cancelling'}
            onClick={props.onCancel}
            tone="secondary"
          >
            {translate('common.actions.cancel')}
          </ProductActionButton>
        ) : (
          <ProductActionButton compact type="button" onClick={props.onDismiss} tone="secondary">
            {translate('common.actions.close')}
          </ProductActionButton>
        )}
      </div>
    </aside>
  );
}
