import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import {
  GallerySavedViewError,
  createGallerySavedView,
  deleteGallerySavedView,
  listGallerySavedViews,
  moveGallerySavedView,
  updateGallerySavedView,
  type GallerySavedView,
  type GallerySavedViewFilterSnapshot,
} from '../../composition/persistence/gallery-saved-views';
import type { GalleryFilterPreferences } from './filter-preferences';
import type { GalleryFacetFilters } from './types';

type Projection = { views: GallerySavedView[]; revision: string };
type RemoteViews = {
  read(query: { kind: 'views' }): Promise<Projection>;
  views(input: {
    revision: string;
    change: unknown;
  }): Promise<
    (Projection & { selected?: GallerySavedView }) | { error: GallerySavedViewError['code'] }
  >;
};
const versions = new WeakMap<GallerySavedView[], string>();
function connectedViews() {
  return Reflect.get(globalThis, 'sniptaleConnectedGallery') as RemoteViews | undefined;
}
async function loadViews() {
  const remote = connectedViews();
  if (!remote) return listGallerySavedViews();
  const { views, revision } = await remote.read({ kind: 'views' });
  versions.set(views, revision);
  return views;
}
const EMPTY_FACET_FILTERS: GalleryFacetFilters = {
  created: [],
  duration: [],
  format: [],
  resolution: [],
  size: [],
  source: [],
  updated: [],
};

function filterSnapshotKey(snapshot: GallerySavedViewFilterSnapshot): string {
  const sorted = (values: readonly string[]) =>
    [...values].sort((left, right) => left.localeCompare(right));
  return JSON.stringify({
    activeTags: sorted(snapshot.activeTags),
    facetFilters: Object.fromEntries(
      Object.entries(snapshot.facetFilters).map(([id, values]) => [id, sorted(values)])
    ),
    scope: snapshot.scope,
  });
}

async function reloadGallerySavedViewState(args: {
  applySavedView: (view: GallerySavedView) => void;
  clearActiveSavedView: () => void;
  getActiveSavedViewId: () => string | null;
  setLoadFailed: (failed: boolean) => void;
  setLoaded: (loaded: boolean) => void;
  setViews: (views: GallerySavedView[]) => void;
}): Promise<void> {
  try {
    const views = await loadViews();
    args.setViews(views);
    args.setLoaded(true);
    args.setLoadFailed(false);
    const activeId = args.getActiveSavedViewId();
    if (!activeId) return;
    const activeView = views.find((view) => view.id === activeId);
    if (activeView) args.applySavedView(activeView);
    else args.clearActiveSavedView();
  } catch (error) {
    args.setLoadFailed(true);
    args.setLoaded(true);
    throw error;
  }
}

function useLoadedGallerySavedViews(args: {
  filterPreferencesRef: MutableRefObject<GalleryFilterPreferences>;
  updateFilterPreferences: (
    update: (value: GalleryFilterPreferences) => GalleryFilterPreferences
  ) => void;
}) {
  const { filterPreferencesRef, updateFilterPreferences } = args;
  const [views, setViews] = useState<GallerySavedView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let epoch = 0;
    const refresh = () => {
      const ticket = ++epoch;
      void loadViews()
        .then((loadedViews) => {
          if (!active || ticket !== epoch) return;
          setLoadFailed(false);
          setViews(loadedViews);
          setLoaded(true);
          const activeId = filterPreferencesRef.current.activeSavedViewId;
          if (activeId && !loadedViews.some((view) => view.id === activeId)) {
            updateFilterPreferences((current) => ({ ...current, activeSavedViewId: null }));
          }
        })
        .catch(() => {
          if (active && ticket === epoch) {
            setLoadFailed(true);
            setLoaded(true);
          }
        });
    };
    refresh();
    window.addEventListener('sniptale-views-changed', refresh);
    return () => {
      active = false;
      window.removeEventListener('sniptale-views-changed', refresh);
    };
  }, [filterPreferencesRef, updateFilterPreferences]);
  return { loadFailed, loaded, setLoadFailed, setLoaded, setViews, views };
}

export function useGallerySavedViewState(args: {
  filterPreferences: GalleryFilterPreferences;
  filterPreferencesRef: MutableRefObject<GalleryFilterPreferences>;
  updateFilterPreferences: (
    update: (value: GalleryFilterPreferences) => GalleryFilterPreferences
  ) => void;
}) {
  const { filterPreferencesRef, updateFilterPreferences } = args;
  const savedViewCollection = useLoadedGallerySavedViews({
    filterPreferencesRef,
    updateFilterPreferences,
  });
  const savedViews = savedViewCollection.views;
  const remote = connectedViews();
  async function changeViews(change: unknown) {
    const revision = versions.get(savedViews);
    if (!revision || !remote) throw Error('stale');
    const result = await remote.views({ revision, change });
    if ('error' in result) throw new GallerySavedViewError(result.error, 'Cannot save view.');
    versions.set(result.views, result.revision);
    savedViewCollection.setViews(result.views);
    return result.selected;
  }

  const currentSnapshot = useMemo<GallerySavedViewFilterSnapshot>(
    () => ({
      activeTags: args.filterPreferences.activeTags,
      facetFilters: args.filterPreferences.facetFilters,
      scope: args.filterPreferences.scope,
    }),
    [
      args.filterPreferences.activeTags,
      args.filterPreferences.facetFilters,
      args.filterPreferences.scope,
    ]
  );
  const activeSavedView =
    savedViews.find((view) => view.id === args.filterPreferences.activeSavedViewId) ?? null;
  const isSavedViewDirty = Boolean(
    activeSavedView &&
    filterSnapshotKey(activeSavedView.filters) !== filterSnapshotKey(currentSnapshot)
  );

  const applySavedView = (view: GallerySavedView) => {
    args.updateFilterPreferences(() => ({
      activeSavedViewId: view.id,
      activeTags: [...view.filters.activeTags],
      facetFilters: structuredClone(view.filters.facetFilters),
      folderFilter: view.folderFilter,
      scope: view.filters.scope,
    }));
  };

  return {
    actions: {
      createSavedView: async (name: string) => {
        const folder = args.filterPreferencesRef.current.folderFilter;
        const input = {
          filters: {
            activeTags: args.filterPreferencesRef.current.activeTags,
            facetFilters: args.filterPreferencesRef.current.facetFilters,
            scope: args.filterPreferencesRef.current.scope,
          },
          folderFilter: folder,
          name,
        };
        const view = remote
          ? await changeViews({ action: 'create', ...input })
          : await createGallerySavedView(input);
        if (!view) throw Error('unavailable');
        if (!remote) savedViewCollection.setViews((current) => [...current, view]);
        applySavedView(view);
        return view;
      },
      deleteSavedView: async (id: string) => {
        const deleted = savedViews.find((view) => view.id === id);
        if (remote) await changeViews({ action: 'delete', id });
        else await deleteGallerySavedView(id);
        if (!remote)
          savedViewCollection.setViews((current) => current.filter((view) => view.id !== id));
        if (args.filterPreferencesRef.current.activeSavedViewId === id) {
          args.updateFilterPreferences((current) => ({
            ...current,
            activeSavedViewId: null,
            activeTags: [],
            facetFilters: EMPTY_FACET_FILTERS,
            folderFilter: deleted?.folderFilter ?? current.folderFilter,
            scope: 'all',
          }));
        }
      },
      moveSavedView: async (id: string, direction: 'down' | 'up') => {
        if (remote) {
          await changeViews({ action: 'move', id, direction });
          return;
        }
        const reordered = await moveGallerySavedView(id, direction);
        savedViewCollection.setViews(reordered);
      },
      reloadSavedViews: async () => {
        await reloadGallerySavedViewState({
          applySavedView,
          clearActiveSavedView: () =>
            args.updateFilterPreferences((current) => ({
              ...current,
              activeSavedViewId: null,
            })),
          getActiveSavedViewId: () => args.filterPreferencesRef.current.activeSavedViewId,
          setLoadFailed: savedViewCollection.setLoadFailed,
          setLoaded: savedViewCollection.setLoaded,
          setViews: savedViewCollection.setViews,
        });
      },
      selectSavedView: (id: string) => {
        const view = savedViews.find((candidate) => candidate.id === id);
        if (view) applySavedView(view);
      },
      updateSavedView: async () => {
        const id = args.filterPreferencesRef.current.activeSavedViewId;
        if (!id) throw new Error('No saved Gallery view is selected.');
        const filters = {
          activeTags: args.filterPreferencesRef.current.activeTags,
          facetFilters: args.filterPreferencesRef.current.facetFilters,
          scope: args.filterPreferencesRef.current.scope,
        };
        if (remote) {
          await changeViews({ action: 'update', id, filters });
          return;
        }
        const updated = await updateGallerySavedView(id, filters);
        savedViewCollection.setViews((current) =>
          current.map((view) => (view.id === updated.id ? updated : view))
        );
      },
    },
    resetToSavedView: () => {
      const view = savedViews.find(
        (candidate) => candidate.id === args.filterPreferencesRef.current.activeSavedViewId
      );
      if (view) applySavedView(view);
      return Boolean(view);
    },
    state: {
      activeSavedView,
      isSavedViewDirty,
      savedViews,
      savedViewsLoadFailed: savedViewCollection.loadFailed,
      savedViewsLoaded: savedViewCollection.loaded,
    },
  };
}
