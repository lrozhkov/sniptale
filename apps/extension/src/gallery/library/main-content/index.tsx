import { GalleryFolderLevel } from '../folders/navigation';
import { GalleryResultActions, type GalleryFoundResultsProps } from './selection-bar';
import { GalleryGrid } from './grid';
import { GalleryHeaderBanner } from './header';
import type { GalleryMainContentProps } from './types';

export function GalleryMainContent(
  props: GalleryMainContentProps & {
    resultActions?: GalleryFoundResultsProps & { visible: boolean };
  }
) {
  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden [&>*:not(.sniptale-scroll-compact)]:mr-3">
      {props.banner ? (
        <div className="shrink-0 pb-3">
          <GalleryHeaderBanner banner={props.banner} onBannerDismiss={props.onBannerDismiss} />
        </div>
      ) : null}
      <GalleryFolderLevel count={props.filteredItems.length} />
      {props.resultActions && (
        <GalleryResultActions {...props} resultActions={props.resultActions} />
      )}
      {props.children}
      <GalleryGrid {...props} />
    </main>
  );
}
