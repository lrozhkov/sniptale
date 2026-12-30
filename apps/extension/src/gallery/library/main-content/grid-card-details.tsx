import {
  FolderCardLocation,
  GalleryFolderContext,
  shouldShowFolderPath,
} from '../folders/navigation';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { formatBytes, formatCompactBytes } from '../../../platform/i18n/format-bytes';
import { isGalleryMediaItem, type GalleryItem } from '../items';
import { galleryFilenameParts, formatDate, getRecordingGroupRoleLabel } from '../ui';
import { translate } from '../../../platform/i18n';
import { GalleryProjectOpenAction, getGalleryProjectSummary } from '../ui/project-presentation';
import { GalleryGridCardDate } from './grid-card-date';
import { useContext, type ReactNode } from 'react';

interface GalleryCardDetailsProps {
  leading?: ReactNode;
  compact?: boolean;
  item: GalleryItem;
  onPreviewOpen: (item: GalleryItem) => void;
}

export function isGalleryPreviewUnavailable(item: GalleryItem): boolean {
  return (
    isGalleryMediaItem(item) &&
    item.source.kind === 'screenshot' &&
    item.workspaceRevision !== undefined &&
    item.presentationRevision !== undefined &&
    item.presentationRevision !== item.workspaceRevision
  );
}

export function GalleryPreviewRecovery(props: { onOpen?: () => void }) {
  return (
    <div
      className="absolute inset-0 z-[5] flex flex-col items-center justify-center gap-2 p-2
        bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_82%,transparent)]
        backdrop-blur-[2px]"
      data-ui="gallery.preview-unavailable"
    >
      <span
        className="rounded-[4px] border border-[var(--sniptale-color-border-soft)]
          bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_92%,transparent)]
          px-2.5 py-1 text-center text-xs font-medium text-[var(--sniptale-color-text-primary)] shadow-sm"
      >
        {translate('gallery.app.previewUnavailable')}
      </span>
      {props.onOpen ? (
        <ProductActionButton
          tone="secondary"
          compact
          className="max-w-full !h-auto !whitespace-normal"
          type="button"
          onClick={props.onOpen}
        >
          {translate('gallery.app.openEditorToRetryPreview')}
        </ProductActionButton>
      ) : null}
    </div>
  );
}

const FILENAME_DISTINGUISHING_TAIL_LENGTH = 12;

function splitFilenameForDisplay(filename: string) {
  const parts = galleryFilenameParts(filename);
  const extension = /^\.[a-z0-9]{1,8}$/iu.test(parts.extension) ? parts.extension : '';
  const stem = extension ? parts.stem : filename;
  const stemCharacters = Array.from(stem);

  if (stemCharacters.length <= FILENAME_DISTINGUISHING_TAIL_LENGTH * 2) {
    return { extension, leading: stem, trailing: '' };
  }

  return {
    extension,
    leading: stemCharacters.slice(0, -FILENAME_DISTINGUISHING_TAIL_LENGTH).join(''),
    trailing: stemCharacters.slice(-FILENAME_DISTINGUISHING_TAIL_LENGTH).join(''),
  };
}

function GalleryFilenameLabel({ filename }: { filename: string }) {
  const { extension, leading, trailing } = splitFilenameForDisplay(filename);

  return (
    <span
      aria-hidden="true"
      className="flex w-full min-w-0 items-baseline overflow-hidden"
      data-ui="gallery.filename"
    >
      <span className="min-w-[3ch] shrink truncate">{leading}</span>
      {trailing || extension ? (
        <span className="flex max-w-[55%] min-w-0 shrink-0 items-baseline">
          {trailing ? <span className="min-w-0 truncate">{trailing}</span> : null}
          {extension ? <span className="gallery-format shrink-0">{extension.slice(1)}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

function GalleryRecordingGroupLabel({ item }: Pick<GalleryCardDetailsProps, 'item'>) {
  if (!item.recordingGroupView) return null;
  const role = getRecordingGroupRoleLabel(item.recordingGroupView.role);
  const group = `${translate('gallery.preview.recordingGroup')} ${item.recordingGroupView.memberCount}`;
  return (
    <div
      className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px]
        text-[var(--sniptale-color-text-secondary)]"
      title={item.recordingGroupView.sourceLabel ?? `${role} · ${group}`}
    >
      <span className="truncate font-medium">{role}</span>
      <span aria-hidden="true">·</span>
      <span className="shrink-0">{group}</span>
    </div>
  );
}

export function getGallerySourcePresentation(item: GalleryItem) {
  let hostname: string | null = null;

  if (item.sourceUrl) {
    try {
      const parsedUrl = new URL(item.sourceUrl);
      if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
        hostname = parsedUrl.hostname.replace(/^www\./iu, '') || null;
      }
    } catch {
      hostname = null;
    }
  }

  const recordingSource = isGalleryMediaItem(item)
    ? (item.recordingGroupView?.sourceLabel ?? null)
    : null;
  const stem = galleryFilenameParts(item.filename).stem.trim();
  const sourceTitle =
    item.sourceTitle && item.sourceTitle.trim() !== stem ? item.sourceTitle.trim() : null;
  const label = recordingSource ?? sourceTitle ?? hostname;
  const detail = hostname && hostname !== label ? hostname : null;

  return {
    detail,
    label,
    title: [sourceTitle ?? recordingSource, hostname].filter(Boolean).join(' · '),
  };
}

export function GalleryListDetails(
  props: GalleryCardDetailsProps & {
    editorActions?: ReactNode;
    previewUnavailable?: boolean;
    onRetryPreview?: () => void;
    onProjectOpen?: (item: GalleryItem) => void;
  }
) {
  const showingPath = shouldShowFolderPath(useContext(GalleryFolderContext), props.item);
  const tagsLabel = props.item.tags.join(', ');
  const source = getGallerySourcePresentation(props.item);
  const contextSummary = [source.label, source.detail, tagsLabel].filter(Boolean).join(' · ');
  const projectSummary = getGalleryProjectSummary(props.item);
  const createdDate = formatDate(props.item.createdAt);
  const listProjectStatus =
    projectSummary && projectSummary !== createdDate
      ? projectSummary
      : props.item.type === 'image-project'
        ? translate('gallery.preview.imageProject')
        : null;

  return (
    <>
      <div className="flex min-w-0 items-center gap-2" role="cell">
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <button
            type="button"
            onClick={() => props.onPreviewOpen(props.item)}
            className="group/list-title block w-full min-w-0 cursor-pointer rounded-[2px] text-left
            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sniptale-color-focus-ring)]"
            title={props.item.filename}
            aria-label={props.item.filename}
          >
            <div
              className="text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]
              transition-colors group-hover/list-title:text-[var(--sniptale-color-accent)]"
            >
              <GalleryFilenameLabel filename={props.item.filename} />
            </div>
            <GalleryRecordingGroupLabel item={props.item} />
            {!listProjectStatus && !showingPath && contextSummary ? (
              <span
                className="gallery-list-context mt-0.5 truncate
              text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
              >
                {contextSummary}
              </span>
            ) : null}
          </button>
          <FolderCardLocation item={props.item} list />
          {listProjectStatus ? (
            <div className="mt-0.5 flex min-w-0 items-center text-xs leading-4">
              <span
                className="min-w-0 shrink truncate text-[var(--sniptale-color-text-muted)]"
                title={listProjectStatus}
              >
                {listProjectStatus}
              </span>
              {!showingPath && contextSummary ? (
                <span
                  className="gallery-list-context ml-1 min-w-0 shrink
                  truncate text-[var(--sniptale-color-text-secondary)]"
                  title={contextSummary}
                >
                  {`· ${contextSummary}`}
                </span>
              ) : null}
            </div>
          ) : null}
          {props.onProjectOpen && projectSummary ? (
            <div
              className="mt-0.5 -ml-2 flex min-w-0 items-center [&_button]:!w-fit
            [&_button]:!max-w-full [&_button]:!px-2 [&_button]:!whitespace-nowrap [&_button]:truncate"
            >
              <GalleryProjectOpenAction
                item={props.item}
                layout="list"
                onOpen={props.onProjectOpen}
              />
            </div>
          ) : null}
          {props.previewUnavailable ? (
            <div
              className="mt-0.5 flex min-w-0 flex-nowrap items-center
            gap-1.5 text-xs leading-4 text-[var(--sniptale-color-warning)]"
            >
              <span
                role="status"
                className="min-w-0 truncate"
                title={translate('gallery.app.previewUnavailable')}
              >
                {translate('gallery.app.previewUnavailable')}
              </span>
              {props.onRetryPreview ? (
                <ProductActionButton
                  tone="secondary"
                  compact
                  type="button"
                  className="shrink-0 !whitespace-nowrap"
                  onClick={props.onRetryPreview}
                >
                  {translate('gallery.app.openEditorToRetryPreview')}
                </ProductActionButton>
              ) : null}
            </div>
          ) : null}
        </div>
        {props.editorActions ? (
          <div
            className="shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100
              group-focus-within:opacity-100"
          >
            {props.editorActions}
          </div>
        ) : null}
      </div>
      <div
        className="min-w-0 text-xs text-[var(--sniptale-color-text-secondary)]"
        title={source.title || undefined}
        role="cell"
        data-ui="gallery.list.source"
      >
        <div
          className={
            source.label
              ? source.detail
                ? 'truncate font-medium'
                : 'truncate'
              : 'truncate text-[var(--sniptale-color-text-dim)]'
          }
        >
          {source.label || '—'}
        </div>
        {source.detail ? (
          <div className="mt-0.5 truncate text-[12px] text-[var(--sniptale-color-text-muted)]">
            {source.detail}
          </div>
        ) : null}
      </div>
      <div className="truncate text-xs text-[var(--sniptale-color-text-secondary)]" role="cell">
        <GalleryGridCardDate items={[props.item]} presentation="list" />
      </div>
      <div
        className={
          tagsLabel
            ? 'truncate text-xs text-[var(--sniptale-color-text-secondary)]'
            : 'truncate text-xs text-[var(--sniptale-color-text-dim)]'
        }
        title={tagsLabel || undefined}
        role="cell"
      >
        {tagsLabel || '—'}
      </div>
      <div
        className={
          props.item.size > 0
            ? 'whitespace-nowrap text-right text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]'
            : 'text-right text-xs text-[var(--sniptale-color-text-dim)]'
        }
        role="cell"
      >
        {props.item.size > 0 ? formatBytes(props.item.size) : '—'}
      </div>
    </>
  );
}

export function GalleryGridDetails(props: GalleryCardDetailsProps) {
  const size =
    props.item.size > 0
      ? props.compact
        ? formatCompactBytes(props.item.size)
        : formatBytes(props.item.size)
      : null;
  const projectKindLabel =
    !props.compact && props.item.type === 'image-project'
      ? translate('gallery.preview.imageProject')
      : null;
  return (
    <div
      className={
        props.compact
          ? `group/gallery-caption relative h-[58px] w-full shrink-0 border-t border-[var(--sniptale-color-border-soft)]
          flex flex-col justify-center gap-0.5 pl-2 pr-2.5 text-left`
          : `group/gallery-caption relative grid h-[72px] w-full shrink-0 content-center
          grid-cols-[32px_minmax(0,1fr)] grid-rows-[24px_16px] gap-x-2 gap-y-1
          border-t border-[var(--sniptale-color-border-soft)] px-3 text-left`
      }
      data-ui={props.compact ? 'gallery.compact.details' : 'gallery.large.details'}
    >
      {props.leading}
      {props.compact ? (
        <>
          <div
            className="pointer-events-none w-full min-w-0 pl-9 text-[13px] leading-[18px] font-medium
              text-[var(--sniptale-color-text-primary)] transition-colors
              group-hover/gallery-caption:text-[var(--sniptale-color-text-primary-strong)]"
          >
            <GalleryFilenameLabel filename={props.item.filename} />
          </div>
          <div
            data-ui="gallery.compact.metadata"
            className="pointer-events-none flex min-w-0 w-full items-center justify-between gap-2 pl-9
            whitespace-nowrap text-xs tabular-nums text-[var(--sniptale-color-text-muted)]"
          >
            <GalleryGridCardDate items={[props.item]} />
            {size ? <span className="shrink-0">{size}</span> : null}
          </div>
        </>
      ) : (
        <>
          <div
            className="pointer-events-none col-start-2 row-start-1 flex h-6 min-w-0 items-center
            text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]
            transition-colors group-hover/gallery-caption:text-[var(--sniptale-color-text-primary-strong)]"
          >
            <GalleryFilenameLabel filename={props.item.filename} />
          </div>
          <div
            data-ui="gallery.large.metadata"
            className="pointer-events-none col-start-2 row-start-2 flex min-w-0 items-center justify-between gap-2
              whitespace-nowrap text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]"
          >
            <GalleryGridCardDate items={[props.item]} />
            {size ? (
              <span className="shrink-0">{size}</span>
            ) : projectKindLabel ? (
              <span className="truncate text-[var(--sniptale-color-text-muted)]">
                {projectKindLabel}
              </span>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
