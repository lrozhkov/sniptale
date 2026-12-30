import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import {
  emptyFolderSnapshot,
  indexFolders,
  type FolderCommand,
  type FolderSnapshot,
  type FolderTree,
} from '../../features/media-hub/folders/model';
import type { GalleryFolderDialog, GalleryFolders } from '../library/types';
import type { GalleryItem } from '../library/items/types';
import {
  readGalleryFolders,
  saveGalleryFolderMode,
  writeGalleryFolders,
} from '../library/folders/connection';

export type { GalleryFolderDialog, GalleryFolders } from '../library/types';

function explicitLocation() {
  const params = new URLSearchParams(window.location.search);
  return ['folder', 'recordingId', 'mediaId', 'scope'].some((key) => params.has(key));
}

/** The open window owns location, expansion, search scope and draft intent. Only the mode persists. */
export function useGalleryFolders() {
  const [snapshot, setSnapshot] = useState<FolderSnapshot | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [folders, setFolders] = useState(false);
  const [tree, setTree] = useState<FolderTree>('files');
  const [path, setPath] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(() => new Set(['files', 'projects']));
  const [everywhere, setEverywhere] = useState(false);
  const [dialog, setDialog] = useState<GalleryFolderDialog | null>(null);
  const [route] = useState(explicitLocation);
  const modeChosen = useRef(route);
  const epoch = useRef(0);
  const invalidateReads = useCallback(() => {
    epoch.current++;
  }, []);
  const modeWrites = useRef(Promise.resolve());
  const accept = useCallback((next: FolderSnapshot) => {
    setSnapshot(next);
    setReadFailed(false);
  }, []);
  const refresh = useCallback(async () => {
    const current = ++epoch.current;
    try {
      const result = await readGalleryFolders();
      if (current !== epoch.current) return;
      accept(result.snapshot);
      if (!modeChosen.current) {
        modeChosen.current = true;
        setFolders(result.enabled);
      }
      return result.snapshot;
    } catch {
      if (current === epoch.current) setReadFailed(true);
    }
  }, [accept]);
  useEffect(() => {
    const changed = () => void refresh();
    const check = () => {
      if (document.visibilityState === 'visible') changed();
    };
    void refresh();
    const release = subscribeToMediaHubEvents((event) => {
      if (event.type === 'library-changed') changed();
    });
    window.addEventListener('sniptale-library-changed', changed);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      invalidateReads();
      release();
      window.removeEventListener('sniptale-library-changed', changed);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [invalidateReads, refresh]);
  const setMode = useCallback((value: boolean) => {
    modeChosen.current = true;
    setFolders(value);
    modeWrites.current = modeWrites.current
      .then(() => saveGalleryFolderMode(value))
      .catch(() => undefined);
  }, []);
  const apply = useCallback(
    async (command: FolderCommand, items: GalleryItem[] = []) => {
      const started = epoch.current;
      const next = await writeGalleryFolders(command, items);
      const changedDuringWrite = started !== epoch.current;
      invalidateReads();
      accept(next);
      if (changedDuringWrite) void refresh();
      return next;
    },
    [accept, invalidateReads, refresh]
  );
  const index = useMemo(() => indexFolders(snapshot ?? emptyFolderSnapshot()), [snapshot]);
  const folderId = path.findLast((id) => index.byId.get(id)?.tree === tree) ?? null;
  const ancestors = useMemo(() => index.path(folderId), [index, folderId]);
  useEffect(() => {
    if (path.length === ancestors.length && ancestors.every((node, i) => node.id === path[i]))
      return;
    setPath(ancestors.map((node) => node.id));
    setExpanded((previous) => new Set([...previous, tree, ...ancestors.map((node) => node.id)]));
  }, [ancestors, path, tree]);
  const open = useCallback(
    (branch: FolderTree, id: string | null) => {
      if (id !== null && index.byId.get(id)?.tree !== branch) return;
      const ids = index.path(id).map((node) => node.id);
      setTree(branch);
      setPath(ids);
      setExpanded((previous) => new Set([...previous, branch, ...ids]));
    },
    [index]
  );
  const toggle = useCallback((key: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const active = folders && snapshot !== null;
  const scope = useMemo(
    () => (active ? { index, tree, folderId, everywhere } : undefined),
    [active, index, tree, folderId, everywhere]
  );
  const importFolderId = active && tree === 'files' ? folderId : null;
  const offerImport = useCallback(
    (ids: string[]) => {
      if (importFolderId && ids.length)
        setDialog({ kind: 'import', ids, folderId: importFolderId });
    },
    [importFolderId]
  );
  return {
    active,
    readFailed,
    snapshot,
    index,
    tree,
    folderId,
    ancestors,
    scope,
    everywhere,
    expanded,
    toggle,
    setMode,
    setEverywhere,
    open,
    dialog,
    setDialog,
    refresh,
    apply,
    offerImport,
  } satisfies GalleryFolders;
}
