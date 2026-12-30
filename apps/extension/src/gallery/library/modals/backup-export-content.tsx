import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Download, LoaderCircle, ShieldCheck } from 'lucide-react';
import { estimateArchiveFolderCount } from '../../../workflows/media-hub-backup/v6/folders';
import { folderItemKey, folderTree } from '../../../features/media-hub/folders/model';
import { galleryFolderTarget } from '../folders/items';
import { folderPath, GalleryFolderContext } from '../folders/navigation';
import { useContext, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS,
  createMediaHubBackupExportOptions,
  type MediaHubBackupExportOptions,
} from '../../../workflows/media-hub-backup/index';
import { formatNumber, getCurrentLocale, translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import { GalleryModalFrame } from './frame';
import type { BackupExportModalProps } from './types';

const statClassName = 'min-w-0 px-3 py-1.5';

const toggleClassName =
  'flex items-start gap-2.5 rounded-[var(--sniptale-control-radius)] border ' +
  'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)] ' +
  'px-3 py-2 text-left text-[13px] leading-[18px] font-medium transition-colors';

function SummaryStat(props: { label: string; value: string | number }) {
  return (
    <div className={statClassName}>
      <div className="truncate text-[11px] leading-4 font-medium text-[var(--sniptale-color-text-secondary)]">
        {props.label}
      </div>
      <div
        className="mt-0.5 truncate text-[13px] leading-[18px] font-semibold tabular-nums
        text-[var(--sniptale-color-text-primary)]"
      >
        {props.value}
      </div>
    </div>
  );
}

function DataClassRow(props: { count: number; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate">{props.label}</span>
      <span
        className="shrink-0 tabular-nums text-[12px] leading-[18px] font-medium
        text-[var(--sniptale-color-text-primary)]"
      >
        {props.count}
      </span>
    </div>
  );
}

function PrivacyToggle(props: {
  checked: boolean;
  description: string;
  disabled: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`${toggleClassName} ${
        props.disabled
          ? 'cursor-not-allowed opacity-60'
          : 'cursor-pointer hover:bg-[var(--sniptale-color-surface-hover)]'
      }`}
    >
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        className="sniptale-checkbox mt-0.5 shrink-0"
      />
      <span className="min-w-0">
        <span className="block font-medium text-[var(--sniptale-color-text-primary)]">
          {props.label}
        </span>
        <span className="mt-0.5 block text-[12px] leading-4 font-normal text-[var(--sniptale-color-text-secondary)]">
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
    <div
      className="mt-3 grid grid-cols-2 divide-y divide-[var(--sniptale-color-border-soft)]
      rounded-[var(--sniptale-control-radius)] border border-[var(--sniptale-color-border-soft)]
      bg-[var(--sniptale-color-surface-muted)] py-1 sm:grid-cols-5 sm:divide-x sm:divide-y-0"
    >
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
    <section className="mt-3 border-t border-[var(--sniptale-color-border-soft)] pt-3">
      <div
        className="flex items-center gap-1.5 text-[12px] leading-4 font-semibold
        text-[var(--sniptale-color-text-primary)]"
      >
        <ShieldCheck
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-[var(--sniptale-color-success)]"
        />
        {translate('gallery.backupExportModal.dataClassesTitle')}
      </div>
      <div
        className="mt-2 grid gap-x-6 gap-y-1 text-[12px] leading-[18px] font-medium
        text-[var(--sniptale-color-text-secondary)] sm:grid-cols-2"
      >
        {summary.folderCount !== undefined && (
          <DataClassRow count={summary.folderCount} label={translate('gallery.folders.folders')} />
        )}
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
  disabled: boolean;
  options: MediaHubBackupExportOptions;
  onChange: (patch: Partial<MediaHubBackupExportOptions>) => void;
}) {
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      <PrivacyToggle
        checked={props.options.includeDrafts}
        disabled={props.disabled}
        label={translate('gallery.backupExportModal.includeDrafts')}
        description={translate('gallery.backupExportModal.includeDraftsDescription')}
        onChange={(includeDrafts) => props.onChange({ includeDrafts })}
      />
      <PrivacyToggle
        checked={props.options.includeTelemetry}
        disabled={props.disabled}
        label={translate('gallery.backupExportModal.includeTelemetry')}
        description={translate('gallery.backupExportModal.includeTelemetryDescription')}
        onChange={(includeTelemetry) => props.onChange({ includeTelemetry })}
      />
      <PrivacyToggle
        checked={props.options.includeSourceMetadata}
        disabled={props.disabled}
        label={translate('gallery.backupExportModal.includeSourceMetadata')}
        description={translate('gallery.backupExportModal.includeSourceMetadataDescription')}
        onChange={(includeSourceMetadata) => props.onChange({ includeSourceMetadata })}
      />
      <PrivacyToggle
        checked={props.options.includeWebSnapshots}
        disabled={props.disabled}
        label={translate('gallery.backupExportModal.includeWebSnapshots')}
        description={translate('gallery.backupExportModal.includeWebSnapshotsDescription')}
        onChange={(includeWebSnapshots) => props.onChange({ includeWebSnapshots })}
      />
    </div>
  );
}

function BackupExportActions(props: {
  isExporting: boolean;
  staleFolder: boolean;
  requiresPreparation: boolean;
  options: MediaHubBackupExportOptions;
  onClose: () => void;
  onExport: (options: MediaHubBackupExportOptions) => void;
  onOptionsChange: (options: MediaHubBackupExportOptions) => void;
}) {
  const { selected, folderIds } = props.options;
  const emptyFolder =
    folderIds &&
    selected &&
    selected.mediaAssetIds.length === 0 &&
    selected.scenarioProjectIds.length === 0 &&
    selected.videoProjectIds.length === 0;
  const hasOptionalData =
    props.options.includeFolders === true ||
    props.options.includeDrafts ||
    props.options.includeTelemetry ||
    props.options.includeSourceMetadata ||
    props.options.includeWebSnapshots;

  return (
    <div
      className="sticky bottom-0 z-10 -mx-4 mt-4 flex shrink-0 flex-wrap items-center justify-end gap-2
      bg-[var(--sniptale-color-surface-panel)] px-4 py-3"
    >
      {hasOptionalData && !emptyFolder ? (
        <ProductActionButton
          compact
          type="button"
          className="mr-auto"
          disabled={props.isExporting}
          onClick={() =>
            props.onOptionsChange(
              createMediaHubBackupExportOptions({
                ...SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS,
                includeFolders: false,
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
      <ProductActionButton
        compact
        type="button"
        disabled={props.isExporting || props.staleFolder}
        {...(props.isExporting ? { 'aria-busy': true } : {})}
        onClick={() => props.onExport(props.options)}
      >
        {props.isExporting ? (
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
        ) : (
          <Download aria-hidden="true" className="h-4 w-4" />
        )}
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

function SelectedFolderPaths({ options }: { options: MediaHubBackupExportOptions }) {
  const view = useContext(GalleryFolderContext);
  if (!view?.folders.snapshot || options.scope !== 'selected' || !options.includeFolders)
    return null;
  const { folders } = view;
  const selected = new Set(options.folderItems?.map(folderItemKey));
  const paths = new Map<string, string>();
  const branch = new Set(options.folderIds);
  for (const id of branch) {
    const node = folders.index.byId.get(id);
    if (!node) continue;
    paths.set('folder:' + id, folderPath(folders, node.tree, id));
    for (const child of folders.index.children(node.tree, id)) branch.add(child.id);
  }
  for (const item of view.allItems) {
    const target = galleryFolderTarget(item);
    const key = folderItemKey(target);
    if (!selected.has(key) || (!options.includeWebSnapshots && item.kind === 'web-archive'))
      continue;
    const path = folderPath(folders, folderTree(target.kind), folders.index.location(target));
    paths.set('item:' + key, path + ' › ' + item.filename);
  }
  if (!paths.size) return null;
  return (
    <details className="mt-2 text-[13px]" open={paths.size <= 8}>
      <summary className="cursor-pointer py-1">{translate('gallery.folders.selected')}</summary>
      <ul className="sniptale-scroll-compact max-h-36 overflow-y-auto">
        {Array.from(paths, ([id, path]) => (
          <li className="break-all py-1" key={id}>
            {path}
          </li>
        ))}
      </ul>
    </details>
  );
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
      maxWidth="28rem"
      labelledBy={titleId}
      onKeyDown={keepFocusInDialog}
      onClose={close}
    >
      <div
        className="sticky bottom-0 z-10 -mx-4 mt-4 flex shrink-0 justify-end
        bg-[var(--sniptale-color-surface-panel)] px-4 py-3"
      >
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
  omittedRootCount,
  isExporting = false,
}: BackupExportModalProps & { isExporting?: boolean }) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const exporting = isExporting || isSubmitting;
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
  const folderSnapshot = useContext(GalleryFolderContext)?.folders.snapshot;
  const staleFolder = !!(
    draftOptions.includeFolders &&
    draftOptions.folderRevision &&
    draftOptions.folderRevision !== folderSnapshot?.revision
  );
  const omitted = omittedRootCount ?? currentSummary?.omittedRootCount ?? 0;
  const omittedMessage = translate('gallery.backupExportModal.omittedRoots').replace(
    '{count}',
    formatNumber(omitted, undefined, getCurrentLocale())
  );

  const handleExport = async (nextOptions: MediaHubBackupExportOptions) => {
    if (exporting || submittingRef.current || staleFolder) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await onExport(nextOptions);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (omittedRootCount !== undefined) {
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
      maxWidth="42rem"
      onClose={onClose}
    >
      {staleFolder && <p role="alert">{translate('gallery.folders.changed')}</p>}
      {currentSummary ? (
        <>
          <BackupExportSummaryGrid options={draftOptions} summary={currentSummary} />
          {omitted > 0 ? (
            <p
              role="status"
              className="mt-2.5 rounded-[var(--sniptale-control-radius)] bg-[var(--sniptale-color-surface-muted)]
                px-3 py-2 text-[12px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
            >
              {omittedMessage}
            </p>
          ) : null}
          <BackupDataClassesPanel summary={currentSummary} />
        </>
      ) : preparation ? (
        <div
          className="mt-3 space-y-1.5 rounded-[var(--sniptale-control-radius)] border
          border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-muted)]
          px-3 py-2.5 text-[12px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
        >
          <p>
            {translate('gallery.backupExportModal.scope')}:{' '}
            <span className="font-medium text-[var(--sniptale-color-text-primary)]">
              {translate(
                draftOptions.scope === 'selected'
                  ? 'gallery.backupExportModal.scopeSelected'
                  : 'gallery.backupExportModal.scopeAll'
              )}
            </span>
          </p>
          {folderSnapshot && draftOptions.includeFolders && !staleFolder && (
            <DataClassRow
              label={translate('gallery.folders.folders')}
              count={estimateArchiveFolderCount(folderSnapshot, draftOptions)}
            />
          )}
          {preparation.remoteBytesUpperBound > 0 && draftOptions === options && (
            <p>
              {translate('gallery.folders.downloadSize')} ·{' '}
              {formatBytes(preparation.remoteBytesUpperBound, 1)}
            </p>
          )}
          <p>{translate('gallery.backupExportModal.remotePreparation')}</p>
          <p>{translate('gallery.backupExportModal.nativePreparation')}</p>
        </div>
      ) : null}
      {!staleFolder && <SelectedFolderPaths options={draftOptions} />}
      <BackupPrivacyOptionsGrid
        disabled={exporting}
        options={draftOptions}
        onChange={(patch) => setDraftOptions((current) => updateOption(current, patch))}
      />
      <BackupExportActions
        isExporting={exporting}
        staleFolder={staleFolder}
        requiresPreparation={currentSummary === null}
        options={draftOptions}
        onClose={onClose}
        onExport={(nextOptions) => void handleExport(nextOptions)}
        onOptionsChange={setDraftOptions}
      />
    </GalleryModalFrame>
  );
}
