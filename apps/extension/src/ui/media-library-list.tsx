import { SearchX, FolderOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  SelectableMaterialCard,
  SelectableMaterialGrid,
} from '@sniptale/ui/material-browser/selectable-card';
import { translate } from '../platform/i18n';
import { PickerDirectories, PickerResultPath, type FolderNavigation } from './library-folders';
export function mediaDisplayName(filename: string) {
  return (
    filename.replace(
      /\.(?:avif|bmp|gif|heic|jpe?g|png|svg|webp|mkv|mov|mp4|m4v|webm|aac|flac|m4a|mp3|ogg|opus|wav)$/i,
      ''
    ) || filename
  );
}

/** Presentation only; acquisition, filters and thumbnail lifetime remain with each owner. */
export function MediaLibraryList<T extends { id: string; filename: string }>(props: {
  label: string;
  status: 'loading' | 'ready' | 'failed';
  total: number;
  items: readonly T[];
  emptyLabel: string;
  busy: boolean;
  navigation?: FolderNavigation | undefined;
  unavailable?(item: T): boolean;
  onRetry(): void;
  onSelect(id: string): void;
  thumbnail(item: T): ReactNode;
  details?(item: T): string;
  renderCard?(item: T, card: ReactNode): ReactNode;
}) {
  const status =
    props.status === 'loading' ? (
      <p>{translate('settings.editor.backgrounds.loading')}</p>
    ) : props.status === 'failed' ? (
      <button onClick={props.onRetry}>{translate('settings.editor.backgrounds.retry')}</button>
    ) : props.total === 0 ? (
      <p>{props.emptyLabel}</p>
    ) : props.items.length === 0 && !props.navigation?.directories.length ? (
      <p>{translate('settings.editor.backgrounds.noResults')}</p>
    ) : undefined;
  if (props.renderCard && status && !props.navigation?.searching) {
    const Icon = props.total ? SearchX : FolderOpen;
    return (
      <div
        role="status"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-auto px-4 py-2
          text-center text-sm text-[var(--sniptale-color-text-secondary)]"
      >
        {props.status === 'ready' && <Icon size={28} strokeWidth={1.5} aria-hidden />}
        {props.status === 'ready' && props.total
          ? translate('gallery.videoReview.noMediaMatches')
          : status}
      </div>
    );
  }
  return (
    <SelectableMaterialGrid label={props.label} status={status}>
      {props.navigation && props.status === 'ready' && (
        <PickerDirectories navigation={props.navigation} empty={!props.items.length} />
      )}
      {props.items.map((item) => {
        const conflict = props.unavailable?.(item);
        const title = props.renderCard ? mediaDisplayName(item.filename) : item.filename;
        const card = (
          <SelectableMaterialCard
            key={item.id}
            disabled={props.busy || !!conflict}
            title={conflict ? title + ' · ' + translate('shared.libraryPicker.conflict') : title}
            onSelect={() => props.onSelect(item.id)}
          >
            {props.details ? (
              <span className="block h-full w-full" title={props.details(item)}>
                {props.thumbnail(item)}
              </span>
            ) : (
              props.thumbnail(item)
            )}
          </SelectableMaterialCard>
        );
        const content = props.renderCard ? props.renderCard(item, card) : card;
        return props.navigation?.searching ? (
          <div className="grid min-w-0" key={item.id}>
            {content}
            <PickerResultPath navigation={props.navigation} item={item} />
          </div>
        ) : (
          content
        );
      })}
    </SelectableMaterialGrid>
  );
}
