import { useContext } from 'react';
import { GalleryFolderContext } from '../folders/navigation';
import { GalleryAudioPreview } from './audio-preview';
import { Skeleton } from '@sniptale/ui/skeleton';
import { SearchX, Trash2 } from 'lucide-react';
import { GalleryThumbnailProvider } from '../ui/thumbnail-provider';
import { useGalleryGridKeyboard } from './use-grid-keyboard';
import type { GalleryCardNavigation } from './keyboard-navigation';
import { useMemo, type Ref } from 'react';
import { GalleryListHeader } from './list-header';
import { buildGalleryListLayout } from './recording-units';
import { translate } from '../../../platform/i18n';
import { GalleryEmptyState } from './empty-state';
import type { GalleryMainContentProps } from './types';
import { GalleryGridCanvas, GalleryMediaList } from './grid-cards';
import { RemoteReviewMenuHost } from './review-menu';

function GalleryLoadingState({ viewMode }: { viewMode: GalleryMainContentProps['viewMode'] }) {
  const isList = viewMode === 'list';
  const isCompact = viewMode === 'compact-grid';
  return (
    <div
      role="status"
      className={isList ? 'divide-y divide-[var(--sniptale-color-border-subtle)]' : 'space-y-4'}
    >
      <span className="sr-only">{translate('gallery.app.loading')}</span>
      {isList ? (
        Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex h-[94px] items-center gap-3 px-3">
            <Skeleton shape="circle" className="h-5 w-5 shrink-0" />
            <Skeleton shape="circle" className="h-5 w-5 shrink-0" />
            <Skeleton shape="block" className="h-[72px] w-32 shrink-0 rounded-[4px]" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton shape="line" className="h-3.5 w-48 max-w-full" />
              <Skeleton shape="line" className="h-3 w-32 max-w-full" />
            </div>
            <Skeleton shape="line" className="h-3 w-20 shrink-0" />
          </div>
        ))
      ) : (
        <div
          className={
            isCompact
              ? 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-[18px]'
              : 'grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-[18px]'
          }
        >
          {Array.from({ length: isCompact ? 8 : 6 }, (_, index) => (
            <div
              key={index}
              className="overflow-hidden rounded-[4px] border border-[var(--sniptale-color-border-soft)]
                bg-[var(--sniptale-color-surface-panel)]"
            >
              <Skeleton shape="block" className="aspect-video w-full rounded-none" />
              <div
                className={
                  isCompact
                    ? 'flex h-[58px] items-center justify-between gap-2 border-t ' +
                      'border-[var(--sniptale-color-border-soft)] px-3'
                    : 'flex h-[72px] flex-col justify-center gap-2 border-t ' +
                      'border-[var(--sniptale-color-border-soft)] px-3'
                }
              >
                <Skeleton shape="line" className={isCompact ? 'h-3 w-24' : 'h-3.5 w-2/3'} />
                {isCompact ? (
                  <Skeleton shape="line" className="h-3 w-12" />
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton shape="line" className="h-3 w-24" />
                    <Skeleton shape="line" className="h-3 w-12" />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GalleryEmptyContent(
  props: Pick<GalleryMainContentProps, 'folderFilter' | 'libraryEmpty'>
) {
  const view = useContext(GalleryFolderContext);
  if (!view?.folders.active) return <GalleryEmptyState {...props} />;
  return (
    <p
      role="status"
      className="py-6 text-center text-[13px] text-[var(--sniptale-color-text-secondary)]"
    >
      {translate(view.query.trim() ? 'gallery.folders.noMatches' : 'gallery.folders.empty')}
    </p>
  );
}

function renderGalleryGridContent(
  props: Pick<
    GalleryMainContentProps,
    | 'trashMode'
    | 'trashItemCount'
    | 'filteredItems'
    | 'filteredScenarioProjects'
    | 'folderFilter'
    | 'gridMetrics'
    | 'gridWidth'
    | 'isLoading'
    | 'libraryEmpty'
    | 'onPreviewOpen'
    | 'onRecordingGroupOpen'
    | 'onProjectOpen'
    | 'onScenarioPreviewOpen'
    | 'onToggleSelection'
    | 'search'
    | 'selectedIds'
    | 'viewMode'
    | 'visibleItems'
  > & { navigation?: GalleryCardNavigation; layout?: ReturnType<typeof buildGalleryListLayout> }
) {
  if (props.isLoading) {
    return <GalleryLoadingState viewMode={props.viewMode} />;
  }

  if (props.filteredItems.length === 0) {
    if (props.trashMode) {
      const isEmptyTrash = props.trashItemCount === 0 || !props.search.trim();
      return (
        <div
          role="status"
          className="flex h-full min-h-32 flex-col items-center justify-center p-6 text-center"
        >
          <div
            className="mb-3 flex h-11 w-11 items-center justify-center rounded-[var(--sniptale-radius-md)]
              border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-canvas)]
              text-[var(--sniptale-color-text-secondary)]"
          >
            {isEmptyTrash ? (
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            ) : (
              <SearchX className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <p className="max-w-md text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]">
            {translate(isEmptyTrash ? 'gallery.app.trashEmpty' : 'gallery.app.trashNoResults')}
          </p>
        </div>
      );
    }
    return (
      <GalleryEmptyContent folderFilter={props.folderFilter} libraryEmpty={props.libraryEmpty} />
    );
  }

  return props.viewMode === 'list' ? (
    <GalleryMediaList {...props} />
  ) : (
    <GalleryGridCanvas {...props} />
  );
}

export function GalleryGrid(
  props: Pick<
    GalleryMainContentProps,
    | 'keyboardEnabled'
    | 'previewOpen'
    | 'navigationContext'
    | 'onSelectRange'
    | 'trashMode'
    | 'trashItemCount'
    | 'filteredItems'
    | 'filteredScenarioProjects'
    | 'folderFilter'
    | 'gridMetrics'
    | 'gridWidth'
    | 'gridViewportRef'
    | 'isLoading'
    | 'libraryEmpty'
    | 'onPreviewOpen'
    | 'onRecordingGroupOpen'
    | 'onProjectOpen'
    | 'onScenarioPreviewOpen'
    | 'onToggleSelection'
    | 'search'
    | 'selectedIds'
    | 'viewMode'
    | 'visibleItems'
  >
) {
  const keyboard = useGalleryGridKeyboard({
    ...props,
    keyboardEnabled: props.keyboardEnabled && !props.isLoading,
  });
  const showTable = props.viewMode === 'list' && !props.isLoading && props.filteredItems.length > 0;
  const layout = useMemo(
    () => (showTable ? buildGalleryListLayout(props.filteredItems) : null),
    [props.filteredItems, showTable]
  );
  const activeMaterialRendered = props.visibleItems.some(
    (item) => item.id === keyboard.navigation.activeId
  );
  return (
    <GalleryAudioPreview
      disabled={Boolean(props.previewOpen || props.trashMode)}
      items={props.filteredItems}
      navigationContext={props.navigationContext}
    >
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-lg"
        role={layout ? 'table' : undefined}
        aria-rowcount={layout?.rowCount}
      >
        {layout && (
          <div
            className="sniptale-scroll-compact shrink-0 overflow-hidden
            [scrollbar-gutter:stable] bg-[var(--sniptale-color-surface-panel)]"
          >
            <div className="gallery-list">
              <GalleryListHeader />
            </div>
          </div>
        )}
        <div
          onKeyDown={keyboard.onKeyDown}
          aria-label={translate(props.trashMode ? 'gallery.app.trashTitle' : 'gallery.app.title')}
          ref={props.gridViewportRef as Ref<HTMLDivElement>}
          data-ui="gallery.content.surface"
          tabIndex={props.filteredItems.length === 0 || !activeMaterialRendered ? 0 : -1}
          className={[
            'sniptale-scroll-compact min-h-0 flex-1 overflow-x-hidden overflow-y-auto ' +
              'overscroll-contain [scrollbar-gutter:stable]',
            props.viewMode === 'list' ? 'gallery-list p-0' : 'p-4',
          ].join(' ')}
        >
          <RemoteReviewMenuHost {...props}>
            <GalleryThumbnailProvider snapshot={props.filteredItems}>
              {renderGalleryGridContent({
                ...props,
                ...(layout ? { layout } : {}),
                navigation: keyboard.navigation,
                onToggleSelection: keyboard.onPointerToggle,
              })}
            </GalleryThumbnailProvider>
          </RemoteReviewMenuHost>
        </div>
      </div>
    </GalleryAudioPreview>
  );
}
