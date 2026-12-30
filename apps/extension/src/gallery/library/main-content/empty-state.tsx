import { SearchX } from 'lucide-react';
import { ApplicationMark } from '../../../ui/application-mark';
import { translate } from '../../../platform/i18n';
import type { GalleryMainContentProps } from './types';

export function GalleryEmptyState(props: {
  folderFilter: GalleryMainContentProps['folderFilter'];
  libraryEmpty: boolean;
}) {
  const isStartState = props.libraryEmpty && props.folderFilter === 'all';
  const title = isStartState
    ? translate('gallery.app.emptyLibraryTitle')
    : props.folderFilter === 'scenario'
      ? translate('gallery.app.emptyScenarioTitle')
      : translate('gallery.app.emptyTitle');
  const description = isStartState
    ? translate('gallery.app.emptyLibraryDescription')
    : props.folderFilter === 'scenario'
      ? translate('gallery.app.emptyScenarioDescription')
      : translate('gallery.app.emptyDescription');

  return (
    <div
      className="flex h-full min-h-32 flex-col items-center justify-center rounded-[4px]
        p-6 text-center text-[var(--sniptale-color-text-muted)]"
    >
      <div
        className="mb-3 flex h-11 w-11 items-center justify-center rounded-[var(--sniptale-radius-md)]
          border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-canvas)]
          text-[var(--sniptale-color-text-secondary)]"
      >
        {isStartState ? (
          <ApplicationMark name="library" size={20} />
        ) : (
          <SearchX className="h-5 w-5" aria-hidden="true" />
        )}
      </div>
      <div className="text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
        {title}
      </div>
      <div className="mt-1.5 max-w-md text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]">
        {description}
      </div>
    </div>
  );
}
