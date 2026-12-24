import { ChevronDown } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useLayoutEffect, useRef, useState, type Ref } from 'react';
import { formatNumber, getCurrentLocale, translate } from '../../../platform/i18n';
import { FOLDER_LABELS, getGalleryFolderIcon } from '../ui';
import { SIDEBAR_FOLDERS } from '../constants';
import type { FolderFilter } from '../types';
import type { GallerySidebarProps } from './types';
import { GallerySavedViewRows } from './saved-views';
import { getRenderedGalleryFolders, isGalleryFolderAvailable } from './folder-visibility';

const PROJECT_FOLDERS: readonly FolderFilter[] = ['image-project', 'video-project', 'scenario'];

type FolderListProps = Pick<
  GallerySidebarProps,
  | 'activeSavedView'
  | 'counts'
  | 'countsKnown'
  | 'countsLoading'
  | 'folderFilter'
  | 'onDeleteSavedView'
  | 'onFolderFilterChange'
  | 'onMoveSavedView'
  | 'onSavedViewSelect'
  | 'savedViews'
  | 'savedViewsLoadFailed'
  | 'savedViewsLoaded'
> & {
  /** Icon-only presentation; selection and filter authority stay with the caller. */
  compact?: boolean;
};

const activeFolderClassName = [
  'border-transparent',
  'bg-[var(--sniptale-color-surface-hover)]',
  'text-[var(--sniptale-color-text-primary-strong)]',
  'shadow-[inset_0_0_0_1px_var(--sniptale-color-border-subtle)]',
].join(' ');
const inactiveFolderClassName = [
  'border-transparent text-[var(--sniptale-color-text-secondary)]',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'hover:text-[var(--sniptale-color-text-primary)]',
].join(' ');

function GalleryFolderRow(
  props: FolderListProps & {
    buttonRef?: Ref<HTMLButtonElement>;
    categories?: { folded: boolean; toggle: () => void };
    summary: boolean;
    folder: FolderFilter;
    onFocus: () => void;
  }
) {
  const Icon = getGalleryFolderIcon(props.folder);
  const viewCount =
    props.savedViews?.filter((view) => view.folderFilter === props.folder).length ?? 0;
  const hasViews = !props.compact && props.countsKnown && props.savedViewsLoaded && viewCount > 0;
  const [folded, setCollapsed] = useState<boolean>();
  const collapsed =
    props.summary ||
    (props.categories?.folded ?? folded ?? (viewCount > 1 && props.folderFilter !== props.folder));
  const active =
    props.folderFilter === props.folder && (props.compact || collapsed || !props.activeSavedView);
  const disclosure = props.categories
    ? translate(collapsed ? 'gallery.app.expandCategories' : 'gallery.app.collapseCategories')
    : translate(collapsed ? 'gallery.app.savedViewExpand' : 'gallery.app.savedViewCollapse');

  const hasToggle = !props.summary && (hasViews || Boolean(props.categories));
  const count = props.counts[props.folder] ?? 0;
  const fullCount = formatNumber(count, undefined, getCurrentLocale());
  const displayCount = formatNumber(
    count,
    count >= 1000 ? { notation: 'compact', maximumFractionDigits: 1 } : undefined,
    getCurrentLocale()
  );

  return (
    <div
      className={
        hasToggle
          ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-0.5 gap-y-0.5'
          : 'flex flex-col gap-0.5'
      }
      data-gallery-folder={props.folder}
      onFocusCapture={props.onFocus}
    >
      <button
        ref={props.buttonRef}
        type="button"
        aria-pressed={active}
        aria-label={props.compact ? FOLDER_LABELS[props.folder] : undefined}
        title={props.compact ? FOLDER_LABELS[props.folder] : undefined}
        onClick={() => props.onFolderFilterChange(props.folder)}
        className={[
          'group/folder flex w-full min-w-0 items-center rounded-[4px] border text-left transition-colors',
          props.compact ? 'h-8 justify-center' : 'h-8 justify-between gap-2 px-2',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset',
          'focus-visible:ring-[var(--sniptale-color-text-primary)]',
          active ? activeFolderClassName : inactiveFolderClassName,
        ].join(' ')}
      >
        <span className="inline-flex min-w-0 items-center gap-2 text-[13px] leading-[18px] font-medium">
          <Icon
            className={[
              'h-4 w-4 shrink-0 transition-colors',
              active
                ? 'text-[var(--sniptale-color-accent-emphasis)]'
                : 'text-[var(--sniptale-color-text-muted)] ' +
                  'group-hover/folder:text-[var(--sniptale-color-text-primary)]',
            ].join(' ')}
            aria-hidden="true"
          />
          {!props.compact ? <span className="truncate">{FOLDER_LABELS[props.folder]}</span> : null}
        </span>
        {props.compact ? null : props.countsKnown ? (
          <span
            title={count >= 1000 ? fullCount : undefined}
            className={[
              'min-w-6 shrink-0 text-right text-xs leading-4 tabular-nums transition-colors',
              active
                ? 'font-medium text-[var(--sniptale-color-text-primary)]'
                : 'font-normal text-[var(--sniptale-color-text-muted)]',
            ].join(' ')}
          >
            {displayCount}
          </span>
        ) : (
          <span
            aria-hidden="true"
            className="h-4 w-5 animate-pulse rounded-full bg-[var(--sniptale-color-surface-hover)]
              motion-reduce:animate-none"
          />
        )}
      </button>
      {hasToggle && (
        <ProductActionButton
          compact
          data-ui={props.categories ? 'gallery.sidebar.categories' : undefined}
          tone="secondary"
          data-command-chrome="true"
          className="sniptale-library-utility size-8 shrink-0"
          aria-expanded={!collapsed}
          aria-label={
            props.categories ? disclosure : disclosure + ' · ' + FOLDER_LABELS[props.folder]
          }
          title={disclosure}
          onClick={props.categories?.toggle ?? (() => setCollapsed(!collapsed))}
        >
          <ChevronDown
            aria-hidden="true"
            size={14}
            className={
              collapsed
                ? '-rotate-90 motion-safe:transition-transform'
                : 'motion-safe:transition-transform'
            }
          />
        </ProductActionButton>
      )}
      {hasViews && !collapsed ? (
        <div className={hasToggle ? 'col-span-full' : undefined}>
          <GallerySavedViewRows
            activeSavedView={props.activeSavedView ?? null}
            folder={props.folder}
            savedViews={props.savedViews ?? []}
            {...(props.onDeleteSavedView ? { onDeleteSavedView: props.onDeleteSavedView } : {})}
            {...(props.onMoveSavedView ? { onMoveSavedView: props.onMoveSavedView } : {})}
            {...(props.onSavedViewSelect ? { onSavedViewSelect: props.onSavedViewSelect } : {})}
          />
        </div>
      ) : null}
    </div>
  );
}

function GalleryFolderPlaceholders() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-3 pt-3"
      data-ui="gallery.sidebar.folderLoading"
    >
      <div className="h-3 w-16 rounded bg-[var(--sniptale-color-surface-hover)]" />
      <div className="h-8 rounded-[4px] bg-[var(--sniptale-color-surface-hover)]" />
      <div className="h-8 rounded-[4px] bg-[var(--sniptale-color-surface-hover)]" />
    </div>
  );
}

export function GalleryFolderList(props: FolderListProps) {
  const { counts, countsKnown, folderFilter, onFolderFilterChange } = props;
  const [focusedFolder, setFocusedFolder] = useState<FolderFilter | null>(null);
  const [folded, setFolded] = useState(false);
  const allButtonRef = useRef<HTMLButtonElement>(null);
  const folders = props.countsKnown
    ? getRenderedGalleryFolders({
        activeSavedView: Boolean(props.activeSavedView) && !props.compact,
        counts: props.counts,
        focusedFolder,
        folderFilter: props.folderFilter,
      })
    : (['all'] as FolderFilter[]);
  const projects = folders.filter((folder) => PROJECT_FOLDERS.includes(folder));
  const originals = folders.filter(
    (folder) => folder !== 'all' && !PROJECT_FOLDERS.includes(folder)
  );
  const hiddenSavedViewFolders =
    props.countsKnown && props.savedViewsLoaded
      ? SIDEBAR_FOLDERS.filter(
          (folder) =>
            !folders.includes(folder) &&
            props.savedViews?.some((view) => view.folderFilter === folder)
        )
      : [];

  useLayoutEffect(() => {
    if (!countsKnown) return;
    const focusedDisappeared =
      focusedFolder !== null && !isGalleryFolderAvailable(counts, focusedFolder);
    const activeDisappeared =
      !props.activeSavedView && !isGalleryFolderAvailable(counts, folderFilter);
    if (focusedDisappeared) allButtonRef.current?.focus();
    if (activeDisappeared) onFolderFilterChange('all');
  }, [
    counts,
    countsKnown,
    focusedFolder,
    folderFilter,
    onFolderFilterChange,
    props.activeSavedView,
  ]);

  const canFold = !props.compact && (folders.length > 1 || hiddenSavedViewFolders.length > 0);
  const summary = canFold && folded;
  const renderRow = (folder: FolderFilter) => (
    <GalleryFolderRow
      key={folder}
      {...props}
      {...(folder === 'all' ? { buttonRef: allButtonRef } : {})}
      {...(folder === 'all' && canFold
        ? { categories: { folded, toggle: () => setFolded((value) => !value) } }
        : {})}
      summary={summary && folder !== 'all'}
      folder={folder}
      onFocus={() => setFocusedFolder(folder)}
    />
  );

  return (
    <div
      aria-busy={props.countsLoading ?? false}
      className="flex shrink-0 flex-col gap-0.5"
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusedFolder(null);
      }}
    >
      {renderRow('all')}
      {summary ? (
        folderFilter !== 'all' ? (
          renderRow(folderFilter)
        ) : null
      ) : props.countsKnown ? (
        <>
          {!props.compact && projects.length > 0 ? (
            <div
              className="px-2 pt-3 pb-1 text-[11px] leading-4 font-medium tracking-[0.02em]
              text-[var(--sniptale-color-text-muted)]"
            >
              {translate('gallery.preview.projectsHeading')}
            </div>
          ) : null}
          {projects.map(renderRow)}
          {!props.compact && originals.length > 0 ? (
            <div
              className="px-2 pt-3 pb-1 text-[11px] leading-4 font-medium tracking-[0.02em]
              text-[var(--sniptale-color-text-muted)]"
            >
              {translate('gallery.preview.materialsHeading')}
            </div>
          ) : null}
          {originals.map(renderRow)}
          {!props.compact && hiddenSavedViewFolders.length > 0 ? (
            <section
              data-ui="gallery.sidebar.hiddenSavedViews"
              className="mt-2 border-t border-[var(--sniptale-color-border-subtle)]"
            >
              <h3
                className="px-2 pt-2.5 pb-1 text-[11px] leading-4 font-medium tracking-[0.02em]
                text-[var(--sniptale-color-text-muted)]"
              >
                {translate('gallery.app.savedViewsHeading')}
              </h3>
              {hiddenSavedViewFolders.map((folder) => (
                <div key={folder} className="mt-1.5 space-y-1">
                  <p className="px-2 text-xs leading-4 text-[var(--sniptale-color-text-muted)]">
                    {FOLDER_LABELS[folder]}
                  </p>
                  <GallerySavedViewRows
                    activeSavedView={props.activeSavedView ?? null}
                    folder={folder}
                    savedViews={props.savedViews ?? []}
                    {...(props.onDeleteSavedView
                      ? { onDeleteSavedView: props.onDeleteSavedView }
                      : {})}
                    {...(props.onMoveSavedView ? { onMoveSavedView: props.onMoveSavedView } : {})}
                    {...(props.onSavedViewSelect
                      ? { onSavedViewSelect: props.onSavedViewSelect }
                      : {})}
                  />
                </div>
              ))}
            </section>
          ) : null}
        </>
      ) : (
        !props.compact && <GalleryFolderPlaceholders />
      )}
      {!props.compact && props.savedViewsLoadFailed ? (
        <p className="px-2 py-1 text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.app.savedViewLoadFailed')}
        </p>
      ) : null}
    </div>
  );
}
