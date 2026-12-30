import {
  ReviewPresentationContext,
  sequenceLibraryEntry,
  sequenceMicrophoneEntry,
  type PresentationCard,
} from './review-resources';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getMediaThumbnail } from '../persistence/media-library';
import { listPickerMedia } from '../library-preview/catalog';
import { usePickerFolders } from '../library-preview/folders';
import { useFolderNavigation } from '../../ui/library-folders';
import { listGallerySavedViews, type GallerySavedView } from '../persistence/gallery-saved-views';
import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { matchesLibraryFilters } from '../../features/media-hub/library-filters';

/** One cancellable listing attempt owns rows/views; filter choices remain caller-owned. */
export function usePresentationLibrary(
  kind: 'image' | 'video' | 'media' | 'sequence',
  appliedQuery: string,
  viewId: string,
  microphone = false,
  clear = () => {}
) {
  const connection = useContext(ReviewPresentationContext);
  const [rows, setRows] = useState<PresentationCard[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [savedViews, setSavedViews] = useState<GallerySavedView[]>([]);
  const remoteSequence = !!connection && kind === 'sequence';
  useEffect(() => {
    let active = true;
    setStatus('loading');
    setRows([]);
    setSavedViews([]);
    const listing = connection
      ? remoteSequence
        ? connection.list(true)
        : connection.list()
      : Promise.all([listPickerMedia(), listGallerySavedViews()]);
    void listing
      .then(([rows, savedViews]) => {
        if (!active) return;
        setRows(rows);
        setSavedViews(savedViews);
        setStatus('ready');
      })
      .catch(() => {
        if (active) setStatus('failed');
      });
    return () => {
      active = false;
    };
  }, [attempt, remoteSequence, connection]);
  const items = useMemo(
    () =>
      kind === 'sequence'
        ? rows.filter(microphone ? sequenceMicrophoneEntry : sequenceLibraryEntry)
        : rows.filter(
            (item) =>
              (kind === 'media'
                ? ['image', 'screenshot', 'video'].includes(item.kind)
                : kind === 'video'
                  ? item.kind === 'video'
                  : ['image', 'screenshot'].includes(item.kind)) &&
              item.savedIndependently !== false &&
              item.lifecycle?.trashedAt === undefined
          ),
    [rows, kind, microphone]
  );
  const views = useMemo(
    () =>
      savedViews.filter(
        (view) =>
          view.folderFilter === 'all' ||
          (microphone && view.folderFilter === 'audio') ||
          (view.folderFilter === 'screenshot' && kind !== 'video' && kind !== 'sequence') ||
          (view.folderFilter === 'recording' && kind !== 'image' && !microphone)
      ),
    [savedViews, kind, microphone]
  );

  const folders = useFolderNavigation(
    usePickerFolders(microphone ? 'video-microphone' : 'video-' + kind),
    items,
    appliedQuery,
    clear
  );
  const selected =
    !folders.enabled && viewId.startsWith('view:')
      ? views.find((view) => view.id === viewId.slice(5))
      : undefined;
  const activeViewId = selected
    ? viewId
    : viewId === 'section:image' && kind !== 'video'
      ? viewId
      : viewId === 'section:video' && kind !== 'image'
        ? viewId
        : 'section:all';
  const section =
    selected?.folderFilter === 'screenshot'
      ? 'image'
      : selected?.folderFilter === 'recording'
        ? 'video'
        : activeViewId === 'section:image'
          ? 'image'
          : activeViewId === 'section:video'
            ? 'video'
            : 'all';
  const visibleItems = items.filter(
    (item) =>
      folders.accepts(item) &&
      (folders.enabled ||
        section === 'all' ||
        (section === 'video'
          ? kind === 'sequence' || item.kind === 'video'
          : item.kind !== 'video')) &&
      item.filename.toLocaleLowerCase().includes(appliedQuery.trim().toLocaleLowerCase()) &&
      (!selected || matchesLibraryFilters(item, selected.filters, Date.now()))
  );
  return {
    folders,
    items,
    views,
    visibleItems,
    activeViewId,
    status,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** Visible tiles hold one disposable thumbnail URL, released on replacement or unmount. */
export function usePresentationLibraryThumbnail(mediaId: string, sequence = false) {
  const connection = useContext(ReviewPresentationContext);
  const anchor = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((item) => item.isIntersecting)) return;
      observer.disconnect();
      void (async () => {
        const data = sequence
          ? await connection?.thumbnail(mediaId, true)
          : await connection?.thumbnail(mediaId);
        if (!active) return;
        const blob = connection
          ? data
            ? await dataUrlToBlob(data)
            : undefined
          : (await getMediaThumbnail(mediaId))?.blob;
        if (!blob || !active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })().catch(() => undefined);
    });
    if (anchor.current) observer.observe(anchor.current);
    return () => {
      active = false;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mediaId, connection, sequence]);
  return { anchor, url };
}
