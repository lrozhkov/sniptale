import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Download, ShieldCheck } from 'lucide-react';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import {
  SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS,
  createMediaHubBackupExportOptions,
  type MediaHubBackupExportOptions,
} from '../../../workflows/media-hub-backup/index';
import { formatNumber, getCurrentLocale, translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import { GalleryModalFrame } from './frame';
import type { BackupExportModalProps } from './types';

const statClassName =
  'border-r border-[var(--sniptale-color-border-soft)] px-3 py-1 last:border-r-0';

const toggleClassName =
  'flex cursor-pointer items-start gap-3 rounded-[4px] border border-[var(--sniptale-color-border-soft)] ' +
  'bg-[var(--sniptale-color-surface-input)] px-3 py-2.5 text-left text-[13px] leading-[18px] font-medium';

function SummaryStat(props: { label: string; value: string | number }) {
  return (
    <div className={statClassName}>
      <div className="text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-secondary)]">
        {props.label}
      </div>
      <div className="mt-1 text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
        {props.value}
      </div>
    </div>
  );
}

function DataClassRow(props: { count: number; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>{props.label}</span>
      <span className="tabular-nums text-[13px] leading-[18px] text-[var(--sniptale-color-text-primary)]">
        {props.count}
      </span>
    </div>
  );
}

function PrivacyToggle(props: {
  checked: boolean;
  description: string;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={toggleClassName}>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        className="sniptale-checkbox mt-0.5"
      />
      <span>
        <span className="block font-medium text-[var(--sniptale-color-text-primary)]">
          {props.label}
        </span>
        <span className="mt-1 block text-sm leading-5 font-normal text-[var(--sniptale-color-text-secondary)]">
          {props.description}
        </span>
      </span>
    </label>
  );
}

function updateOption(
  options: MediaHubBackupExportOptions,
  patch: Partial<MediaHubBackupExportOptions>
): MediaHubBackupExportOptions {
  return createMediaHubBackupExportOptions({ ...options, ...patch });
}

function BackupExportSummaryGrid(props: {
  options: MediaHubBackupExportOptions;
  summary: NonNullable<BackupExportModalProps['summary']>;
}) {
  const scopeLabel =
    props.options.scope === 'selected'
      ? translate('gallery.backupExportModal.scopeSelected')
      : translate('gallery.backupExportModal.scopeAll');

  return (
    <div className="mt-4 grid rounded-[4px] border border-[var(--sniptale-color-border-soft)] py-2 md:grid-cols-5">
      <SummaryStat
        label={translate('gallery.backupExportModal.assets')}
        value={props.summary.assetCount}
      />
      <SummaryStat
        label={translate('gallery.backupExportModal.projects')}
        value={props.summary.videoProjectCount + props.summary.scenarioProjectCount}
      />
      <SummaryStat
        label={translate('gallery.backupExportModal.approximateSize')}
        value={formatBytes(props.summary.approximateSizeBytes, 1)}
      />
      <SummaryStat label={translate('gallery.backupExportModal.scope')} value={scopeLabel} />
      <SummaryStat
        label={translate('gallery.backupExportModal.drafts')}
        value={props.summary.draftCount}
      />
    </div>
  );
}

function BackupDataClassesPanel({
  summary,
}: {
  summary: NonNullable<BackupExportModalProps['summary']>;
}) {
  return (
    <section className="mt-4 border-t border-[var(--sniptale-color-border-soft)] pt-4">
      <div
        className="flex items-center gap-2 text-[13px] leading-[18px] font-semibold
        text-[var(--sniptale-color-text-primary)]"
      >
        <ShieldCheck className="h-4 w-4 text-[var(--sniptale-color-success)]" />
        {translate('gallery.backupExportModal.dataClassesTitle')}
      </div>
      <div
        className="mt-3 grid gap-2 text-[13px] leading-[18px] font-medium
        text-[var(--sniptale-color-text-secondary)] md:grid-cols-2"
      >
        <DataClassRow
          count={summary.assetCount}
          label={translate('gallery.backupExportModal.classMedia')}
        />
        <DataClassRow
          count={summary.draftCount}
          label={translate('gallery.backupExportModal.classDrafts')}
        />
        <DataClassRow
          count={summary.videoProjectCount + summary.scenarioProjectCount}
          label={translate('gallery.backupExportModal.classProjects')}
        />
        <DataClassRow
          count={summary.sourceMetadataCount}
          label={translate('gallery.backupExportModal.classSourceMetadata')}
        />
        <DataClassRow
          count={summary.recordingCount}
          label={translate('gallery.backupExportModal.classTelemetry')}
        />
        <DataClassRow
          count={summary.webSnapshotCount}
          label={translate('gallery.backupExportModal.classWebSnapshots')}
        />
        <DataClassRow
          count={summary.savedViewCount}
          label={translate('gallery.backupExportModal.classSavedViews')}
        />
      </div>
    </section>
  );
}

function BackupPrivacyOptionsGrid(props: {
  options: MediaHubBackupExportOptions;
  onChange: (patch: Partial<MediaHubBackupExportOptions>) => void;
}) {
  return (
    <div className="mt-4 grid gap-2 md:grid-cols-2">
      <PrivacyToggle
        checked={props.options.includeDrafts}
        label={translate('gallery.backupExportModal.includeDrafts')}
        description={translate('gallery.backupExportModal.includeDraftsDescription')}
        onChange={(includeDrafts) => props.onChange({ includeDrafts })}
      />
      <PrivacyToggle
        checked={props.options.includeTelemetry}
        label={translate('gallery.backupExportModal.includeTelemetry')}
        description={translate('gallery.backupExportModal.includeTelemetryDescription')}
        onChange={(includeTelemetry) => props.onChange({ includeTelemetry })}
      />
      <PrivacyToggle
        checked={props.options.includeSourceMetadata}
        label={translate('gallery.backupExportModal.includeSourceMetadata')}
        description={translate('gallery.backupExportModal.includeSourceMetadataDescription')}
        onChange={(includeSourceMetadata) => props.onChange({ includeSourceMetadata })}
      />
      <PrivacyToggle
        checked={props.options.includeWebSnapshots}
        label={translate('gallery.backupExportModal.includeWebSnapshots')}
        description={translate('gallery.backupExportModal.includeWebSnapshotsDescription')}
        onChange={(includeWebSnapshots) => props.onChange({ includeWebSnapshots })}
      />
    </div>
  );
}

function BackupExportActions(props: {
  requiresPreparation: boolean;
  options: MediaHubBackupExportOptions;
  onClose: () => void;
  onExport: (options: MediaHubBackupExportOptions) => void;
  onOptionsChange: (options: MediaHubBackupExportOptions) => void;
}) {
  const hasOptionalData =
    props.options.includeDrafts ||
    props.options.includeTelemetry ||
    props.options.includeSourceMetadata ||
    props.options.includeWebSnapshots;

  return (
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      {hasOptionalData ? (
        <ProductActionButton
          compact
          type="button"
          onClick={() =>
            props.onOptionsChange(
              createMediaHubBackupExportOptions({
                ...SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS,
                scope: props.options.scope,
                ...(props.options.selected === undefined
                  ? {}
                  : { selected: props.options.selected }),
              })
            )
          }
          tone="secondary"
        >
          {translate('gallery.backupExportModal.supportBundle')}
        </ProductActionButton>
      ) : null}
      <ProductActionButton compact type="button" onClick={props.onClose} tone="secondary">
        {translate('common.actions.cancel')}
      </ProductActionButton>
      <ProductActionButton compact type="button" onClick={() => props.onExport(props.options)}>
        <Download className="h-4 w-4" />
        {translate(
          props.requiresPreparation
            ? 'gallery.backupExportModal.downloadAndExport'
            : 'gallery.backupExportModal.export'
        )}
      </ProductActionButton>
    </div>
  );
}

function useBackupExportDraft({
  onInspect,
  options,
  summary,
}: Pick<BackupExportModalProps, 'onInspect' | 'options' | 'summary'>) {
  const [draftOptions, setDraftOptions] = useState(options);
  const [currentSummary, setCurrentSummary] = useState(summary);

  useEffect(() => {
    setDraftOptions(options);
    setCurrentSummary(summary);
  }, [options, summary]);

  useEffect(() => {
    let isCurrent = true;
    if (summary === null) return;

    void onInspect(draftOptions)
      .then((nextSummary) => {
        if (isCurrent) {
          setCurrentSummary(nextSummary);
        }
      })
      .catch(() => undefined);

    return () => {
      isCurrent = false;
    };
  }, [draftOptions, onInspect, summary]);

  return { currentSummary, draftOptions, setDraftOptions };
}

function BackupExportCompletion(props: {
  message: string;
  onClose: () => void;
  focusReturn: HTMLElement | null;
}) {
  const titleId = useId();
  const close = () => {
    const focusedDialog = document.activeElement?.closest('[role="dialog"]');
    props.onClose();
    if (
      focusedDialog?.getAttribute('aria-labelledby') === titleId &&
      props.focusReturn?.isConnected
    )
      props.focusReturn.focus({ preventScroll: true });
  };
  const keepFocusInDialog = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const buttons =
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    const start = event.shiftKey ? buttons[0] : buttons[buttons.length - 1];
    const end = event.shiftKey ? buttons[buttons.length - 1] : buttons[0];
    if (event.target === start && end) {
      event.preventDefault();
      end.focus();
    }
  };
  return (
    <GalleryModalFrame
      title={
        <span id={titleId} role="heading" aria-level={2}>
          {translate('gallery.backupExportModal.completed')}
        </span>
      }
      description={props.message}
      maxWidthClassName="max-w-md"
      labelledBy={titleId}
      onKeyDown={keepFocusInDialog}
      onClose={close}
    >
      <div className="mt-4 flex justify-end">
        <ProductActionButton compact type="button" autoFocus onClick={close}>
          {translate('common.actions.close')}
        </ProductActionButton>
      </div>
    </GalleryModalFrame>
  );
}

export function BackupExportModalContent({
  options,
  onInspect,
  summary,
  preparation,
  onClose,
  onExport,
  skippedScreenshotCount,
}: BackupExportModalProps) {
  const [focusReturn] = useState(() => {
    const opener = document.activeElement;
    if (
      opener instanceof HTMLElement &&
      opener !== document.body &&
      !opener.closest('[role="menu"]')
    )
      return opener;
    return document.querySelector<HTMLElement>('[data-ui="gallery.header.storage"] > button');
  });
  const { currentSummary, draftOptions, setDraftOptions } = useBackupExportDraft({
    onInspect,
    options,
    summary,
  });
  const omitted = skippedScreenshotCount ?? currentSummary?.skippedScreenshotCount ?? 0;
  const omittedMessage = translate('gallery.backupExportModal.skippedScreenshots').replace(
    '{count}',
    formatNumber(omitted, undefined, getCurrentLocale())
  );

  if (skippedScreenshotCount !== undefined) {
    return (
      <BackupExportCompletion
        message={omittedMessage}
        onClose={onClose}
        focusReturn={focusReturn}
      />
    );
  }

  return (
    <GalleryModalFrame
      title={translate('gallery.backupExportModal.title')}
      description={translate('gallery.backupExportModal.description')}
      maxWidthClassName="max-w-3xl"
      onClose={onClose}
    >
      {currentSummary ? (
        <>
          <BackupExportSummaryGrid options={draftOptions} summary={currentSummary} />
          {omitted > 0 ? (
            <p
              role="status"
              className="mt-3 text-sm leading-5 text-[var(--sniptale-color-text-secondary)]"
            >
              {omittedMessage}
            </p>
          ) : null}
          <BackupDataClassesPanel summary={currentSummary} />
        </>
      ) : preparation ? (
        <div className="mt-4 space-y-3 text-sm leading-5 text-[var(--sniptale-color-text-secondary)]">
          <p>
            {translate('gallery.backupExportModal.scope')}:{' '}
            <span className="text-[var(--sniptale-color-text-primary)]">
              {translate(
                draftOptions.scope === 'selected'
                  ? 'gallery.backupExportModal.scopeSelected'
                  : 'gallery.backupExportModal.scopeAll'
              )}
            </span>
          </p>
          <p>{translate('gallery.backupExportModal.remotePreparation')}</p>
          <p>{translate('gallery.backupExportModal.nativePreparation')}</p>
        </div>
      ) : null}
      <BackupPrivacyOptionsGrid
        options={draftOptions}
        onChange={(patch) => setDraftOptions((current) => updateOption(current, patch))}
      />
      <BackupExportActions
        requiresPreparation={currentSummary === null}
        options={draftOptions}
        onClose={onClose}
        onExport={(nextOptions) => void onExport(nextOptions)}
        onOptionsChange={setDraftOptions}
      />
    </GalleryModalFrame>
  );
}
