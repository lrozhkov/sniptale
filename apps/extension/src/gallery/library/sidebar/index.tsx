import { useContext } from 'react';
import { GalleryFolderTree, GalleryFolderContext } from '../folders/navigation';
import { GalleryDeletionActions } from '../deletion/actions';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useId, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Info,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { formatNumber, getCurrentLocale, translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import type { GallerySidebarProps } from './types';
import type { GalleryTrashSummary } from '../types';
import { InspectorShellFrame, InspectorShellPanel } from '@sniptale/ui/inspector-shell';
import { GalleryFacetFilters, GalleryFilterActions, GalleryFolderList } from './sections';
import { TrashRetentionControls } from './trash-retention-controls';
import { useTrashRetentionPolicy } from './trash-retention-state';

const GALLERY_SIDEBAR_EXPANDED_WIDTH_CLASS = 'w-[var(--gallery-rail-width,244px)]';

const gallerySidebarPanelClassName = [
  'flex flex-col overflow-hidden rounded-[4px] border-0 !bg-transparent !shadow-none',
].join(' ');

function GalleryTrashSummaryText({
  summary,
  compact = false,
}: {
  summary: GalleryTrashSummary | undefined;
  compact?: boolean;
}) {
  const size = summary?.size;
  const sizeText =
    size?.status === 'ready'
      ? formatBytes(size.bytes)
      : translate(
          size?.status === 'unavailable'
            ? 'gallery.app.trashSizeUnavailable'
            : 'gallery.app.trashSizeLoading'
        );

  return (
    <>
      <span className={compact ? undefined : 'text-[var(--sniptale-color-text-primary)]'}>
        {compact ? null : `${translate('gallery.app.trashSummaryCount')}: `}
        {formatNumber(summary?.count ?? 0, undefined, getCurrentLocale())}
      </span>
      {compact ? <span aria-hidden="true">·</span> : null}
      {compact ? (
        <span title={translate('gallery.app.trashSizeExplanation')}>{sizeText}</span>
      ) : (
        <span
          className="flex items-center gap-1.5 text-xs leading-4 font-normal text-[var(--sniptale-color-text-muted)]"
          title={translate('gallery.app.trashSizeExplanation')}
        >
          <Info size={13} className="shrink-0" aria-hidden="true" />
          <span>
            {translate('gallery.app.trashTotalSize')}: {sizeText}
          </span>
        </span>
      )}
    </>
  );
}

function GalleryTrashReturnBar(props: {
  busy?: boolean | undefined;
  onTrashModeChange?: ((value: boolean) => void) | undefined;
}) {
  return (
    <div
      data-ui="gallery.trash.return"
      className="shrink-0 border-b border-[var(--sniptale-color-border-subtle)] px-1 pt-1 pb-2"
    >
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        data-command-surface="field"
        disabled={props.busy}
        className="w-full min-w-0 !justify-start [&>.sniptale-command-content]:w-full"
        aria-label={translate('gallery.app.returnToLibrary')}
        onClick={() => props.onTrashModeChange?.(false)}
      >
        <span
          className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-[13px]
          leading-[18px] font-medium"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{translate('gallery.app.returnToLibrary')}</span>
        </span>
      </ProductActionButton>
    </div>
  );
}

export function GallerySidebar(props: GallerySidebarProps) {
  const view = useContext(GalleryFolderContext);
  const [collapsed, setCollapsed] = useState(false);
  const compact = collapsed && !props.trashMode;
  const contentId = useId();
  const toggleLabel = translate(
    compact ? 'gallery.app.sidebarExpand' : 'gallery.app.sidebarCollapse'
  );
  return (
    <InspectorShellFrame
      collapsed={compact}
      expandedWidthClassName={GALLERY_SIDEBAR_EXPANDED_WIDTH_CLASS}
      className="overflow-hidden border-r-0 bg-transparent"
      dataUi="gallery.sidebar.shell"
    >
      <InspectorShellPanel dataUi="gallery.sidebar.panel" className={gallerySidebarPanelClassName}>
        {props.trashMode ? (
          <GalleryTrashReturnBar busy={props.busy} onTrashModeChange={props.onTrashModeChange} />
        ) : null}
        <div
          id={contentId}
          data-ui="gallery.sidebar.scroll"
          className={[
            'sniptale-scroll-compact min-h-0 flex-1 overflow-y-auto overscroll-contain px-1',
            compact ? 'py-1.5' : 'py-1 [scrollbar-gutter:stable]',
          ].join(' ')}
        >
          {props.trashMode ? (
            <GalleryTrashControls {...props} />
          ) : (
            <>
              <GalleryFolderTree compact={compact} expand={() => setCollapsed(false)} />
              {!view?.folders.active && <GalleryFolderList {...props} compact={compact} />}
              <div hidden={compact}>
                {props.countsKnown ? <GalleryFacetFilters {...props} /> : null}
              </div>
            </>
          )}
        </div>
        {!props.trashMode && props.countsKnown && !compact && <GalleryFilterActions {...props} />}
        {!props.trashMode ? (
          <GallerySidebarFooter
            {...props}
            compact={compact}
            toggle={
              <ProductActionButton
                tone="secondary"
                compact
                type="button"
                data-ui="gallery.sidebar.toggle"
                aria-label={toggleLabel}
                title={toggleLabel}
                aria-expanded={!compact}
                aria-controls={contentId}
                className="h-8 w-8 shrink-0"
                onClick={() => setCollapsed((value) => !value)}
              >
                {compact ? (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                )}
              </ProductActionButton>
            }
          />
        ) : null}
      </InspectorShellPanel>
    </InspectorShellFrame>
  );
}

function getTrashCountPresentation(
  props: Pick<GallerySidebarProps, 'countsKnown' | 'trashSummary'>
) {
  const count = props.trashSummary?.count ?? 0;
  const fullCount = formatNumber(count, undefined, getCurrentLocale());
  const countLabel = props.countsKnown ? fullCount : translate('gallery.app.trashCountLoading');
  const compactCount = props.countsKnown
    ? formatNumber(
        count,
        count >= 1000 ? { notation: 'compact', maximumFractionDigits: 1 } : undefined,
        getCurrentLocale()
      )
    : countLabel;
  return { countLabel, compactCount };
}

function GallerySidebarFooter(
  props: Pick<
    GallerySidebarProps,
    'busy' | 'countsKnown' | 'trashSummary' | 'onTrashModeChange'
  > & { compact?: boolean; toggle?: ReactNode }
) {
  const sizeDescriptionId = useId();
  const { countLabel, compactCount } = getTrashCountPresentation(props);
  return (
    <div
      data-ui="gallery.sidebar.footer"
      className={`flex shrink-0 items-center gap-1.5 border-t
        border-[var(--sniptale-color-border-subtle)] px-1 pt-2 pb-1 ${
          props.compact ? 'justify-center' : ''
        }`}
    >
      <div hidden={props.compact} className="min-w-0 flex-1">
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={props.busy}
          aria-describedby={sizeDescriptionId}
          className="w-full min-w-0 !justify-between [&>.sniptale-command-content]:w-full"
          aria-label={`${translate('gallery.app.trashTitle')}: ${countLabel}`}
          onClick={() => props.onTrashModeChange?.(true)}
        >
          <span
            className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-[13px]
            leading-[18px] font-medium"
          >
            <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{translate('gallery.app.trashTitle')}</span>
          </span>
          <span
            data-ui="gallery.trash.footerCount"
            title={countLabel}
            aria-hidden="true"
            className="max-w-24 shrink-0 truncate text-xs leading-4 font-normal tabular-nums
                text-[var(--sniptale-color-text-secondary)]"
          >
            {compactCount}
          </span>
        </ProductActionButton>
      </div>
      {props.toggle}
      <span id={sizeDescriptionId} data-ui="gallery.trash.footerSummary" className="sr-only">
        {translate('gallery.app.trashSizeExplanation')}
        {props.countsKnown ? (
          <GalleryTrashSummaryText summary={props.trashSummary} compact />
        ) : null}
      </span>
    </div>
  );
}

function GalleryTrashControls(props: GallerySidebarProps) {
  const trashRetention = useTrashRetentionPolicy();
  const empty = props.countsKnown && props.trashSummary?.count === 0;
  return (
    <section className="flex flex-col gap-3 pb-3" aria-label={translate('gallery.app.trashTitle')}>
      <div
        data-ui="gallery.trash.summary"
        role="status"
        className="flex flex-col gap-1 px-2 py-1.5 text-[13px] leading-[18px] font-medium tabular-nums
          text-[var(--sniptale-color-text-secondary)]"
      >
        {props.countsKnown ? (
          <GalleryTrashSummaryText summary={props.trashSummary} />
        ) : (
          translate('gallery.app.trashCountLoading')
        )}
      </div>
      {!empty && (
        <div
          data-ui="gallery.trash.selection"
          className="space-y-2 border-t border-[var(--sniptale-color-border-subtle)] pt-3"
        >
          <div className="flex min-h-8 items-center justify-between gap-2 px-2">
            <p className="text-[13px] leading-[18px] font-medium tabular-nums" role="status">
              {translate('gallery.app.selectedPrefix')}{' '}
              {formatNumber(props.selectedCount ?? 0, undefined, getCurrentLocale())}
            </p>
            {props.selectedCount ? (
              <ProductActionButton
                tone="secondary"
                compact
                data-command-chrome="true"
                type="button"
                aria-label={translate('gallery.app.trashDeselectAll')}
                title={translate('gallery.app.trashDeselectAll')}
                disabled={props.busy}
                className="sniptale-dismiss-button h-8 w-8 shrink-0"
                onClick={props.onClearSelection}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </ProductActionButton>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <ProductActionButton
              tone="secondary"
              compact
              type="button"
              disabled={props.busy || !props.filteredItemCount || props.allFilteredSelected}
              className="w-full !justify-start"
              onClick={props.onSelectAll}
            >
              <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
              {translate('gallery.app.trashSelectAll')}
            </ProductActionButton>
            <ProductActionButton
              tone={props.selectedCount ? 'primary' : 'secondary'}
              compact
              type="button"
              disabled={props.busy || !props.selectedCount}
              className="w-full !justify-start"
              onClick={props.onRestoreTrash}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {translate('gallery.app.restoreTrash')}
            </ProductActionButton>
          </div>
          <div className="border-t border-[var(--sniptale-color-border-subtle)] pt-2">
            <GalleryDeletionActions
              sidebar
              trashMode
              disabled={props.busy || !props.selectedCount}
              onDelete={(opening) => props.onDeleteTrash?.(opening)}
            />
          </div>
        </div>
      )}
      <TrashRetentionControls {...trashRetention} />
      {!empty && (
        <div
          data-ui="gallery.trash.empty"
          className="border-t border-[var(--sniptale-color-border-subtle)] pt-3"
        >
          <GalleryDeletionActions
            sidebar
            trashMode
            emptyTrash
            disabled={props.busy || !props.trashSummary?.count}
            onDelete={(opening) => props.onEmptyTrash?.(opening)}
          />
        </div>
      )}
    </section>
  );
}
