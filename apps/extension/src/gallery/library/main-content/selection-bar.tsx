import { useContext } from 'react';
import { GalleryFolderContext } from '../folders/navigation';
import { galleryFile } from '../folders/items';
import { GalleryDeletionActions } from '../deletion/actions';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { isGalleryRemoteItem, isGalleryScenarioExportItem } from '../items';
import { getGalleryPrimaryShortcut } from '../keyboard/shortcut-labels';
import { Archive, Download, FolderArchive, FolderInput, X } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import { GalleryTagInputDisclosure } from '../tags/disclosure';
import type { GalleryMainContentProps } from './types';

type GallerySelectionBarProps = Pick<
  GalleryMainContentProps,
  | 'allTags'
  | 'onApplySelectionTag'
  | 'onClearSelection'
  | 'onDeleteMany'
  | 'onSelectionBackup'
  | 'onSelectionTagDraftChange'
  | 'onSelectionZip'
  | 'selectedItems'
  | 'selectedSize'
  | 'selectionTagDraft'
> & {
  disabled?: boolean;
};

const gallerySelectionActionClassName = '!h-8 !min-h-8 !rounded-[4px] !px-2.5 !text-xs';

const galleryClearSelectionClassName = [
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px]',
  'text-[var(--sniptale-color-text-muted)] transition-colors',
  'hover:bg-[var(--sniptale-color-surface-canvas)]',
  'hover:text-[var(--sniptale-color-text-primary)]',
  'focus-visible:outline-none focus-visible:ring-2',
  'focus-visible:ring-[var(--sniptale-color-border-accent-strong)]',
].join(' ');

function GallerySelectionTagInput(
  props: Pick<
    GallerySelectionBarProps,
    | 'allTags'
    | 'disabled'
    | 'onApplySelectionTag'
    | 'onSelectionTagDraftChange'
    | 'selectionTagDraft'
  >
) {
  const disabled = Boolean(props.disabled);
  return (
    <fieldset disabled={disabled} className="contents">
      <GalleryTagInputDisclosure
        allTags={props.allTags ?? []}
        compact
        expandedClassName="w-max max-w-full shrink-0"
        explicitSubmit
        onChange={(value) => {
          if (!disabled) props.onSelectionTagDraftChange(value);
        }}
        onSubmit={(tag) => {
          if (!disabled) props.onApplySelectionTag(tag);
        }}
        placeholder={translate('gallery.app.selectionTagPlaceholder')}
        value={props.selectionTagDraft}
      />
    </fieldset>
  );
}

function GallerySelectionActions(
  props: Pick<
    GallerySelectionBarProps,
    'disabled' | 'onDeleteMany' | 'onSelectionBackup' | 'selectedItems'
  >
) {
  const disabled = Boolean(props.disabled);
  return (
    <>
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        disabled={disabled}
        aria-label={translate('gallery.app.selectionBackup')}
        title={translate('gallery.app.selectionBackup')}
        onClick={props.onSelectionBackup}
        className={gallerySelectionActionClassName}
      >
        <Archive className="h-4 w-4" aria-hidden="true" />
        <span className="hidden @[980px]:inline">{translate('gallery.app.selectionBackup')}</span>
      </ProductActionButton>
      {!props.selectedItems.some(isGalleryRemoteItem) && (
        <GalleryDeletionActions
          toolbar
          disabled={disabled}
          onDelete={(opening) => props.onDeleteMany(props.selectedItems, opening)}
        />
      )}
    </>
  );
}

export function GallerySelectionBar(props: GallerySelectionBarProps) {
  const {
    allTags,
    disabled = false,
    onApplySelectionTag,
    onClearSelection,
    onDeleteMany,
    onSelectionBackup,
    onSelectionTagDraftChange,
    onSelectionZip,
    selectedItems,
    selectedSize,
    selectionTagDraft,
  } = props;

  const view = useContext(GalleryFolderContext);
  if (selectedItems.length === 0) {
    return null;
  }

  const files = selectedItems.filter(galleryFile);
  const selectedMediaItemCount = files.length;
  const remote = selectedItems.some(isGalleryRemoteItem);
  const downloadsSingleOriginal = selectedMediaItemCount === 1;
  const legacy = files.some((item) => item.type === 'scenario-export' && !item.exportEntry.html);
  const downloadLabel = translate(
    downloadsSingleOriginal ? 'gallery.preview.downloadOriginal' : 'gallery.app.selectionZip'
  );

  return (
    <div
      role="toolbar"
      aria-label={translate('gallery.app.selectionActions')}
      className="@container flex min-h-8 min-w-0 flex-wrap items-center justify-start gap-2"
      data-ui="gallery.selection.toolbar"
    >
      <div
        className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap px-1 text-xs"
        data-ui="gallery.selection.summary"
      >
        <span className="font-medium text-[var(--sniptale-color-text-primary)]">
          {translate('gallery.app.selectedPrefix')} {selectedItems.length}
        </span>
        <span aria-hidden="true" className="text-[var(--sniptale-color-text-muted)]">
          ·
        </span>
        <span className="tabular-nums text-[var(--sniptale-color-text-secondary)]">
          {formatBytes(selectedSize, 2)}
        </span>
      </div>
      <ProductActionButton
        tone="secondary"
        compact
        data-command-chrome="true"
        type="button"
        disabled={disabled}
        aria-label={translate('gallery.app.clearSelection')}
        title={translate('gallery.app.clearSelection')}
        aria-keyshortcuts={disabled ? undefined : 'Escape'}
        onClick={onClearSelection}
        className={['sniptale-dismiss-button', galleryClearSelectionClassName].join(' ')}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
      <span
        aria-hidden="true"
        className="mx-0.5 h-5 w-px shrink-0 bg-[var(--sniptale-color-border-soft)]"
      />
      {view?.folders.snapshot && (
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={disabled}
          aria-label={translate('gallery.folders.move')}
          title={translate('gallery.folders.move')}
          onClick={() => view.folders.setDialog({ kind: 'place', items: selectedItems })}
          className={gallerySelectionActionClassName}
        >
          <FolderInput className="h-4 w-4" aria-hidden="true" />
          <span className="hidden @[980px]:inline">{translate('gallery.folders.move')}</span>
        </ProductActionButton>
      )}
      {!remote && selectedItems.some((item) => !isGalleryScenarioExportItem(item)) && (
        <GallerySelectionTagInput
          {...(allTags === undefined ? {} : { allTags })}
          disabled={disabled}
          onApplySelectionTag={onApplySelectionTag}
          onSelectionTagDraftChange={onSelectionTagDraftChange}
          selectionTagDraft={selectionTagDraft}
        />
      )}
      {legacy && <span role="status">{translate('gallery.folders.missing')}</span>}
      {files.length > 0 && !legacy && (
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={disabled}
          aria-label={downloadLabel}
          title={downloadLabel}
          onClick={() => {
            if (
              view?.folders.snapshot &&
              (files.length > 1 || remote || files.length !== selectedItems.length)
            )
              view.folders.setDialog({ kind: 'download', items: files });
            else onSelectionZip();
          }}
          className={gallerySelectionActionClassName}
        >
          {downloadsSingleOriginal ? (
            <Download className="h-4 w-4" aria-hidden="true" />
          ) : (
            <FolderArchive className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="hidden @[980px]:inline">{downloadLabel}</span>
        </ProductActionButton>
      )}
      {remote && <span className="text-xs">{translate('gallery.folders.remoteSelection')}</span>}
      <GallerySelectionActions
        disabled={disabled}
        onDeleteMany={onDeleteMany}
        onSelectionBackup={onSelectionBackup}
        selectedItems={selectedItems}
      />
    </div>
  );
}

/** Result actions use the same current filtered set and selection callback as the sidebar. */
export interface GalleryFoundResultsProps {
  count: number;
  disabled: boolean;
  onSelectAll(): void;
}

export function GalleryFoundResultsBar(props: GalleryFoundResultsProps) {
  return (
    <div
      role="toolbar"
      aria-label={translate('gallery.app.facetResults')}
      data-ui="gallery.results.toolbar"
      className="flex h-8 min-w-0 items-center gap-2"
    >
      <span className="whitespace-nowrap px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.app.facetResults')}:{' '}
        <span className="font-medium tabular-nums text-[var(--sniptale-color-text-primary)]">
          {props.count}
        </span>
      </span>
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        disabled={props.disabled || props.count === 0}
        className={gallerySelectionActionClassName}
        aria-keyshortcuts={
          props.disabled || props.count === 0 ? undefined : getGalleryPrimaryShortcut('A').aria
        }
        onClick={props.onSelectAll}
      >
        {translate('gallery.app.selectAllResults')}
      </ProductActionButton>
    </div>
  );
}

export function GalleryResultActions(
  props: GallerySelectionBarProps & {
    trashMode?: boolean;
    resultActions: GalleryFoundResultsProps & { visible: boolean };
  }
) {
  if (props.trashMode) return null;
  const selected = props.selectedItems.length > 0;
  if (!selected && !props.resultActions.visible) return null;
  return (
    <div className="min-w-0 shrink-0 pb-2">
      {selected ? (
        <GallerySelectionBar
          {...props}
          disabled={Boolean(props.disabled || props.resultActions.disabled)}
        />
      ) : (
        <GalleryFoundResultsBar {...props.resultActions} />
      )}
    </div>
  );
}
