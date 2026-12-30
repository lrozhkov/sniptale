import { useEffect, useRef, useState } from 'react';
import {
  listPickerMedia,
  usePickerPreparation,
  type PickerMedia,
} from '../library-preview/catalog';
import { usePickerFolders } from '../library-preview/folders';
import { useFolderNavigation } from '../../ui/library-folders';
import { listGallerySavedViews, type GallerySavedView } from '../persistence/gallery-saved-views';
import { matchesLibraryFilters } from '../../features/media-hub/library-filters';

/** Disposable picker state; browsing never loads or decodes audio bytes. */
export function useAudioLibraryState(surface = 'audio') {
  const [items, setItems] = useState<PickerMedia[]>([]);
  const [views, setViews] = useState<GallerySavedView[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [viewId, setViewId] = useState('');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [composing, setComposing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    let active = true;
    setStatus('loading');
    const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
      | { read(input: unknown): Promise<[PickerMedia[], GallerySavedView[]]> }
      | undefined;
    const library = connection
      ? connection.read({ kind: 'audio-library' })
      : Promise.all([listPickerMedia(), listGallerySavedViews()]);
    void library.then(
      ([media, saved]) => {
        if (!active) return;
        setItems(
          media
            .filter(
              (item) =>
                item.kind === 'audio' &&
                item.savedIndependently !== false &&
                item.lifecycle?.trashedAt === undefined
            )
            .sort((a, b) => b.createdAt - a.createdAt)
        );
        setViews(
          saved.filter((view) => view.folderFilter === 'audio' || view.folderFilter === 'all')
        );
        setStatus('ready');
      },
      () => {
        if (active) setStatus('failed');
      }
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  useEffect(() => {
    if (composing) return;
    timer.current = setTimeout(() => setAppliedQuery(query), 250);
    return () => clearTimeout(timer.current);
  }, [query, composing]);
  const folders = useFolderNavigation(usePickerFolders(surface), items, appliedQuery, () => {
    clearTimeout(timer.current);
    setQuery('');
    setAppliedQuery('');
  });
  const preparation = usePickerPreparation();
  const selected = !folders.enabled && views.find((view) => view.id === viewId);
  const needle = appliedQuery.trim().toLocaleLowerCase();
  const visible = items.filter(
    (item) =>
      folders.accepts(item) &&
      item.filename.toLocaleLowerCase().includes(needle) &&
      (!selected || matchesLibraryFilters(item, selected.filters, Date.now()))
  );
  let emptyReason: 'library' | 'search' | 'view' | null = null;
  if (status === 'ready' && visible.length === 0) {
    if (items.length === 0) emptyReason = 'library';
    else emptyReason = needle ? 'search' : 'view';
  }
  return {
    folders,
    cancel: preparation.cancel,
    withAudio(id: string, action: (id: string) => Promise<void>) {
      const item = items.find((item) => item.id === id);
      if (!item) return Promise.reject(Error('Selection changed'));
      return preparation.run([item], ([target]) => {
        if (target) return action(target);
      });
    },
    withSelection(ids: readonly string[], action: (ids: string[]) => Promise<void>) {
      const rows = new Map(items.map((item) => [item.id, item]));
      const selected = ids.flatMap((id) => rows.get(id) ?? []);
      if (selected.length !== ids.length) return Promise.reject(Error('Selection changed'));
      return preparation.run(selected, action);
    },
    status,
    views,
    viewId,
    setViewId,
    query,
    setQuery,
    setComposing,
    items,
    visible,
    emptyReason,
    retry: () => setAttempt((value) => value + 1),
    applyQuery: () => {
      if (composing) return;
      clearTimeout(timer.current);
      setAppliedQuery(query);
    },
  };
}
