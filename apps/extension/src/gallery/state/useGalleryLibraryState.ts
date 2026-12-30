import { maintainLibraryAssets } from '../../workflows/media-hub/maintenance';
import { subscribeToAssetResourceRelease } from '../../composition/persistence/assets/resource-sessions';
import { getLibraryTrashStorageBytes } from '../../composition/persistence/library-lifecycle';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import type { StorageEstimateInfo } from '../../features/media-hub/storage-capacity';
import { formatDateTime, getCurrentLocale, translate } from '../../platform/i18n';
import { createLogger } from '@sniptale/platform/observability/logger';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGallerySelectableItem,
  isGalleryVideoProjectItem,
  type GalleryItem,
  type GalleryMediaItem,
} from '../library/items';
import {
  readGalleryMediaRows,
  readGalleryPromotedVideoProject,
} from '../library/media-metadata-refresh';
import type { GalleryRefresh, GalleryTrashSize } from '../library/types';
import { loadGalleryLibrarySnapshot } from '../library/snapshot';

interface UseGalleryLibraryStateOptions {
  onBanner: (message: string) => void;
  onRefresh?: () => void;
  onPreviewItemRefresh: (items: GalleryItem[]) => void;
  onSelectionRefresh: (items: GalleryItem[]) => void;
}

type GalleryRefreshActionArgs = {
  completeCatalogueRef: React.MutableRefObject<boolean>;
  itemsRef: React.MutableRefObject<GalleryItem[]>;
  onBanner: (message: string) => void;
  onPreviewItemRefresh: (items: GalleryItem[]) => void;
  onRefresh?: (() => void) | undefined;
  onSelectionRefresh: (items: GalleryItem[]) => void;
  refreshEpochRef: React.MutableRefObject<number>;
  snapshotControllerRef: React.MutableRefObject<AbortController | null>;
  trashUsageControllerRef: React.MutableRefObject<AbortController | null>;
  setHasLoadedLibrarySnapshot: (hasLoaded: boolean) => void;
  setIsLoading: (isLoading: boolean) => void;
  setItems: (items: GalleryItem[]) => void;
  setTrashUsage: (value: GalleryTrashSize) => void;
  setStorageInfo: (value: StorageEstimateInfo | null) => void;
  storageInfoRef: React.MutableRefObject<StorageEstimateInfo | null>;
};

type GalleryRefreshRequest = {
  ids: readonly string[];
  includeLifecycle: boolean;
  promotedVideoProjectId?: string;
} | null;

const logger = createLogger({ namespace: 'GalleryLibraryState' });

function createMediaHubEventHandler(onBanner: (message: string) => void, refresh: GalleryRefresh) {
  return (
    event: Parameters<typeof subscribeToMediaHubEvents>[0] extends (event: infer T) => void
      ? T
      : never
  ) => {
    if (event.type === 'library-changed') {
      if (event.reason === 'update' && event.scope === 'media-metadata') {
        void refresh(event.assetIds);
      } else if (event.reason === 'update' && event.scope === 'media-lifecycle') {
        void refresh(event.assetIds, 'lifecycle');
      } else {
        void refresh();
      }
      return;
    }

    onBanner(event.message);
    void refresh();
  };
}

function applyGalleryRefreshResult(props: {
  itemsRef: React.MutableRefObject<GalleryItem[]>;
  nextItems: GalleryItem[];
  onPreviewItemRefresh: (items: GalleryItem[]) => void;
  onSelectionRefresh: (items: GalleryItem[]) => void;
  setHasLoadedLibrarySnapshot: (hasLoaded: boolean) => void;
  setItems: (items: GalleryItem[]) => void;
}) {
  const resolvedItems = resolveStableGalleryItems(props.itemsRef.current, props.nextItems);
  const itemsChanged = resolvedItems !== props.itemsRef.current;

  if (itemsChanged) {
    props.itemsRef.current = resolvedItems;
    props.setItems(resolvedItems);
    props.onSelectionRefresh(resolvedItems);
    props.onPreviewItemRefresh(resolvedItems);
  }

  props.setHasLoadedLibrarySnapshot(true);
}

function isStorageEstimateEqual(
  left: StorageEstimateInfo | null,
  right: StorageEstimateInfo
): boolean {
  return (
    left !== null &&
    left.isPersistent === right.isPersistent &&
    left.pressure === right.pressure &&
    left.remaining === right.remaining &&
    left.usage === right.usage &&
    left.usageRatio === right.usageRatio &&
    left.quota === right.quota
  );
}

function resolveStableGalleryItems(
  currentItems: GalleryItem[],
  nextItems: GalleryItem[]
): GalleryItem[] {
  if (areGalleryItemsEquivalent(currentItems, nextItems)) return currentItems;
  if (!Reflect.get(globalThis, 'sniptaleConnectedGallery')) return nextItems;
  const previous = new Map(currentItems.map((item) => [item.id, item]));
  return nextItems.map((item) => {
    const prior = previous.get(item.id);
    return prior && areGalleryItemsUiEquivalent(item, prior) ? prior : item;
  });
}

function areGalleryItemsEquivalent(left: GalleryItem[], right: GalleryItem[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every(
    (item, index) => item === right[index] || areGalleryItemsUiEquivalent(item, right[index])
  );
}

function areStringArraysEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined
) {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function areLifecyclesEqual(left: GalleryItem['lifecycle'], right: GalleryItem['lifecycle']) {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.trashedAt === right.trashedAt &&
      left.savedAt === right.savedAt &&
      left.storageClass === right.storageClass &&
      left.updatedAt === right.updatedAt)
  );
}

function areRecordingGroupMembersEqual(
  left: GalleryMediaItem['recordingGroup'],
  right: GalleryMediaItem['recordingGroup']
) {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.groupId === right.groupId &&
      left.order === right.order &&
      left.role === right.role &&
      left.sourceFavicon === right.sourceFavicon &&
      left.sourceLabel === right.sourceLabel &&
      left.sourceUrl === right.sourceUrl &&
      left.dimensions?.height === right.dimensions?.height &&
      left.dimensions?.width === right.dimensions?.width)
  );
}

function areRecordingGroupViewsEqual(
  left: GalleryMediaItem['recordingGroupView'],
  right: GalleryMediaItem['recordingGroupView']
) {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      areRecordingGroupMembersEqual(left, right) &&
      left.memberCount === right.memberCount &&
      left.projectId === right.projectId &&
      left.projectName === right.projectName)
  );
}

function areMediaSourcesEqual(left: GalleryMediaItem['source'], right: GalleryMediaItem['source']) {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'stored-asset':
      return right.kind === left.kind && left.assetId === right.assetId;
    case 'recording':
      return right.kind === left.kind && left.recordingId === right.recordingId;
    case 'project-export':
      return (
        right.kind === left.kind &&
        left.exportId === right.exportId &&
        left.projectId === right.projectId
      );
    case 'project-asset':
      return right.kind === left.kind && left.projectAssetId === right.projectAssetId;
    case 'web-snapshot':
      return right.kind === left.kind && left.snapshotId === right.snapshotId;
    case 'screenshot':
      return true;
  }
}

function areGalleryItemBaseFieldsEqual(left: GalleryItem, right: GalleryItem) {
  return (
    left.id === right.id &&
    left.folderVersionConflict === right.folderVersionConflict &&
    areRecordingGroupViewsEqual(left.recordingGroupView, right.recordingGroupView) &&
    left.entityId === right.entityId &&
    left.type === right.type &&
    left.kind === right.kind &&
    left.filename === right.filename &&
    left.originalFilename === right.originalFilename &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.expiresAt === right.expiresAt &&
    left.size === right.size &&
    left.mimeType === right.mimeType &&
    left.width === right.width &&
    left.height === right.height &&
    left.duration === right.duration &&
    left.hasThumbnail === right.hasThumbnail &&
    left.imageContentState === right.imageContentState &&
    left.presentationRevision === right.presentationRevision &&
    left.workspaceRevision === right.workspaceRevision &&
    left.sourceUrl === right.sourceUrl &&
    left.sourceTitle === right.sourceTitle &&
    left.sourceFavicon === right.sourceFavicon &&
    areStringArraysEqual(left.tags, right.tags) &&
    areLifecyclesEqual(left.lifecycle, right.lifecycle)
  );
}

function areGalleryItemsUiEquivalent(left: GalleryItem, right: GalleryItem | undefined): boolean {
  if (
    !right ||
    Reflect.get(left, 'libraryRevision') !== Reflect.get(right, 'libraryRevision') ||
    !areGalleryItemBaseFieldsEqual(left, right)
  )
    return false;
  if (isGalleryRemoteItem(left)) {
    return (
      isGalleryRemoteItem(right) &&
      areRecordingGroupMembersEqual(left.recordingGroup, right.recordingGroup) &&
      left.remote.materialized === right.remote.materialized &&
      left.remote.auxiliaryRecording === right.remote.auxiliaryRecording &&
      left.remote.scenarioExport?.format === right.remote.scenarioExport?.format &&
      left.remote.selection.operationId === right.remote.selection.operationId &&
      left.remote.selection.sourceDigest === right.remote.selection.sourceDigest &&
      left.remote.conflict === right.remote.conflict &&
      JSON.stringify(left.remote.versions) === JSON.stringify(right.remote.versions) &&
      left.remote.unavailable === right.remote.unavailable &&
      left.remote.deleted === right.remote.deleted
    );
  }
  if (isGalleryMediaItem(left)) {
    return (
      isGalleryMediaItem(right) &&
      left.savedIndependently === right.savedIndependently &&
      left.originalSaveId === right.originalSaveId &&
      areMediaSourcesEqual(left.source, right.source) &&
      areRecordingGroupMembersEqual(left.recordingGroup, right.recordingGroup) &&
      areRecordingGroupViewsEqual(left.recordingGroupView, right.recordingGroupView)
    );
  }
  if (left.type === 'quick-edit-project') {
    return (
      right.type === 'quick-edit-project' && left.unavailableReason === right.unavailableReason
    );
  }
  if (left.type === 'image-project') {
    return (
      right.type === 'image-project' &&
      left.sourceAvailable === right.sourceAvailable &&
      left.project.sourceMediaId === right.project.sourceMediaId
    );
  }
  if (isGalleryScenarioItem(left)) {
    return (
      isGalleryScenarioItem(right) &&
      left.project.id === right.project.id &&
      left.project.name === right.project.name &&
      left.project.updatedAt === right.project.updatedAt &&
      left.project.workspaceRevision === right.project.workspaceRevision &&
      left.project.availability === right.project.availability
    );
  }
  if (isGalleryScenarioExportItem(left)) {
    return (
      isGalleryScenarioExportItem(right) &&
      left.format === right.format &&
      left.exportEntry.id === right.exportEntry.id &&
      left.exportEntry.html?.assetId === right.exportEntry.html?.assetId &&
      left.exportEntry.projectId === right.exportEntry.projectId &&
      left.exportEntry.createdAt === right.exportEntry.createdAt &&
      left.project.id === right.project.id &&
      left.project.updatedAt === right.project.updatedAt &&
      left.project.workspaceRevision === right.project.workspaceRevision &&
      left.project.lifecycle?.trashedAt === right.project.lifecycle?.trashedAt &&
      left.project.lifecycle?.updatedAt === right.project.lifecycle?.updatedAt &&
      left.project.availability === right.project.availability
    );
  }
  return (
    isGalleryVideoProjectItem(left) &&
    isGalleryVideoProjectItem(right) &&
    left.thumbnailSourceMediaId === right.thumbnailSourceMediaId &&
    left.unavailableReason === right.unavailableReason &&
    left.project.id === right.project.id &&
    left.project.updatedAt === right.project.updatedAt &&
    left.project.clipCount === right.project.clipCount &&
    left.project.trackCount === right.project.trackCount &&
    left.project.retentionKind === right.project.retentionKind &&
    areStringArraysEqual(left.project.recordingIds, right.project.recordingIds)
  );
}

function useGalleryLibrarySubscriptions({
  onBanner,
  refresh,
}: {
  onBanner: (message: string) => void;
  refresh: GalleryRefresh;
}) {
  useEffect(() => {
    void refresh();
    const reconcile = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const changed = () => void refresh();
    window.addEventListener('sniptale-library-changed', changed);
    window.addEventListener('focus', reconcile);
    document.addEventListener('visibilitychange', reconcile);
    const unsubscribe = subscribeToMediaHubEvents(createMediaHubEventHandler(onBanner, refresh));
    return () => {
      unsubscribe();
      window.removeEventListener('sniptale-library-changed', changed);
      window.removeEventListener('focus', reconcile);
      document.removeEventListener('visibilitychange', reconcile);
    };
  }, [onBanner, refresh]);
}

function isCurrentGalleryRefreshEpoch(args: {
  refreshEpoch: number;
  refreshEpochRef: React.MutableRefObject<number>;
}) {
  return args.refreshEpochRef.current === args.refreshEpoch;
}

function loadGalleryTrashUsage(
  args: Pick<GalleryRefreshActionArgs, 'setTrashUsage'>,
  nextItems: GalleryItem[],
  signal: AbortSignal
) {
  if (
    !nextItems.some(
      (item) => item.lifecycle?.trashedAt !== undefined && isGallerySelectableItem(item)
    )
  ) {
    args.setTrashUsage({ status: 'ready', bytes: 0 });
  } else {
    void new Promise<void>((resolve) => setTimeout(resolve, 16))
      .then(() => {
        signal.throwIfAborted();
        const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
          | { read(query: { kind: 'trash-size' }): Promise<number> }
          | undefined;
        return connection
          ? connection.read({ kind: 'trash-size' })
          : getLibraryTrashStorageBytes({ signal });
      })
      .then((bytes) => {
        if (!signal.aborted) args.setTrashUsage({ status: 'ready', bytes });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        logger.warn('Failed to load gallery trash size', error);
        args.setTrashUsage({ status: 'unavailable' });
      });
  }
}

async function runGalleryRefresh(
  args: GalleryRefreshActionArgs,
  refreshEpoch: number,
  request: GalleryRefreshRequest,
  onFullRefresh: () => void
) {
  const isCurrent = () =>
    isCurrentGalleryRefreshEpoch({ refreshEpoch, refreshEpochRef: args.refreshEpochRef });
  const restartTrashUsage = () => {
    args.trashUsageControllerRef.current?.abort();
    const controller = new AbortController();
    args.trashUsageControllerRef.current = controller;
    args.setTrashUsage({ status: 'loading' });
    return controller;
  };
  // A connected Sync queue can change counterpart membership without a Gallery event.
  const canReadRows =
    !Reflect.get(globalThis, 'sniptaleConnectedGallery') &&
    request !== null &&
    args.completeCatalogueRef.current &&
    ((!request.includeLifecycle && request.promotedVideoProjectId === undefined) ||
      (await loadSyncConnection().then(
        (connection) => connection === null,
        () => false
      )));
  if (!isCurrent()) return;
  if (request !== null && canReadRows) {
    const nextItems =
      request.promotedVideoProjectId === undefined
        ? await readGalleryMediaRows(
            args.itemsRef.current,
            request.ids,
            areGalleryItemsUiEquivalent,
            request.includeLifecycle
          )
        : await readGalleryPromotedVideoProject(
            args.itemsRef.current,
            request.promotedVideoProjectId,
            request.ids,
            areGalleryItemsUiEquivalent
          );
    if (!isCurrent()) return;
    if (nextItems !== null) {
      applyGalleryRefreshResult({ ...args, nextItems });
      if (request.includeLifecycle) {
        loadGalleryTrashUsage(args, nextItems, restartTrashUsage().signal);
      }
      args.onRefresh?.();
      return;
    }
  }

  onFullRefresh();
  args.completeCatalogueRef.current = false;
  args.snapshotControllerRef.current?.abort();
  const snapshotController = new AbortController();
  args.snapshotControllerRef.current = snapshotController;
  const trashUsageController = restartTrashUsage();
  if (args.itemsRef.current.length === 0) {
    args.setIsLoading(true);
  }
  try {
    const snapshot = await loadGalleryLibrarySnapshot({
      signal: snapshotController.signal,
    });
    if (!isCurrent()) {
      return;
    }

    const { estimate, nextItems, remoteUnavailable } = snapshot;
    if (remoteUnavailable) {
      const checkedAt = snapshot.remoteCheckedAt;
      args.onBanner(
        checkedAt !== undefined
          ? translate('gallery.app.remoteCatalogStale').replace(
              '{date}',
              formatDateTime(
                checkedAt,
                { dateStyle: 'short', timeStyle: 'short' },
                getCurrentLocale()
              )
            )
          : translate('gallery.app.remoteCatalogFailed')
      );
    }
    applyGalleryRefreshResult({ ...args, nextItems });
    args.completeCatalogueRef.current = !remoteUnavailable;
    void Promise.resolve(estimate).then((value) => {
      if (snapshotController.signal.aborted) return;
      if (value && !isStorageEstimateEqual(args.storageInfoRef.current, value)) {
        args.storageInfoRef.current = value;
        args.setStorageInfo(value);
      }
    });
    loadGalleryTrashUsage(args, nextItems, trashUsageController.signal);
    args.onRefresh?.();
  } catch (error) {
    if (!isCurrent()) {
      return;
    }
    logger.error('Failed to refresh gallery library state', error);
    args.setTrashUsage({ status: 'unavailable' });
    args.onBanner(translate('common.states.error'));
  } finally {
    if (isCurrent()) {
      args.setIsLoading(false);
    }
  }
}

function useGalleryRefreshAction(args: GalleryRefreshActionArgs) {
  const {
    completeCatalogueRef,
    onBanner,
    itemsRef,
    onPreviewItemRefresh,
    onRefresh,
    onSelectionRefresh,
    refreshEpochRef,
    snapshotControllerRef,
    trashUsageControllerRef,
    setHasLoadedLibrarySnapshot,
    setIsLoading,
    setItems,
    setTrashUsage,
    setStorageInfo,
    storageInfoRef,
  } = args;

  const queueRef = useRef<{
    mounted: boolean;
    active?: GalleryRefreshRequest;
    pending?: GalleryRefreshRequest;
    running?: Promise<void>;
  }>({ mounted: false });

  useEffect(() => {
    const queue = queueRef.current;
    queue.mounted = true;
    return () => {
      queue.mounted = false;
      delete queue.pending;
      refreshEpochRef.current += 1;
    };
  }, [refreshEpochRef]);

  return useCallback<GalleryRefresh>(
    (mediaIds, scope) => {
      const queue = queueRef.current;
      if (!queue.mounted) return Promise.resolve();
      refreshEpochRef.current += 1;
      if (scope === 'lifecycle') trashUsageControllerRef.current?.abort();
      const currentProjectId =
        queue.pending?.promotedVideoProjectId ?? queue.active?.promotedVideoProjectId;
      const requestedProjectId =
        typeof scope === 'object' ? scope.promotedVideoProjectId : undefined;
      if (
        (!mediaIds?.length && requestedProjectId === undefined) ||
        queue.pending === null ||
        queue.active === null ||
        (currentProjectId !== undefined &&
          requestedProjectId !== undefined &&
          currentProjectId !== requestedProjectId)
      ) {
        queue.pending = null;
        if (queue.active !== null) {
          snapshotControllerRef.current?.abort();
          trashUsageControllerRef.current?.abort();
        }
      } else {
        const promotedVideoProjectId = requestedProjectId ?? currentProjectId;
        queue.pending = {
          ids: [
            ...new Set([
              ...(queue.active?.ids ?? []),
              ...(queue.pending?.ids ?? []),
              ...(mediaIds ?? []),
            ]),
          ],
          includeLifecycle:
            scope === 'lifecycle' ||
            queue.active?.includeLifecycle === true ||
            queue.pending?.includeLifecycle === true,
          ...(promotedVideoProjectId === undefined ? {} : { promotedVideoProjectId }),
        };
      }
      // Turn-local requests share the first read. In-flight requests share a trailing read.
      queue.running ??= Promise.resolve().then(async () => {
        try {
          while (queue.pending !== undefined) {
            const request = queue.pending;
            delete queue.pending;
            queue.active = request;
            try {
              await runGalleryRefresh(
                {
                  completeCatalogueRef,
                  onBanner,
                  itemsRef,
                  onPreviewItemRefresh,
                  onRefresh,
                  onSelectionRefresh,
                  refreshEpochRef,
                  snapshotControllerRef,
                  trashUsageControllerRef,
                  setHasLoadedLibrarySnapshot,
                  setIsLoading,
                  setItems,
                  setTrashUsage,
                  setStorageInfo,
                  storageInfoRef,
                },
                refreshEpochRef.current,
                request,
                () => {
                  queue.active = null;
                }
              );
            } finally {
              delete queue.active;
            }
          }
        } finally {
          delete queue.running;
        }
      });
      return queue.running;
    },
    [
      completeCatalogueRef,
      onBanner,
      itemsRef,
      onPreviewItemRefresh,
      onRefresh,
      onSelectionRefresh,
      refreshEpochRef,
      snapshotControllerRef,
      trashUsageControllerRef,
      setHasLoadedLibrarySnapshot,
      setIsLoading,
      setItems,
      setTrashUsage,
      setStorageInfo,
      storageInfoRef,
    ]
  );
}

export function useGalleryLibraryState({
  onBanner,
  onRefresh,
  onPreviewItemRefresh,
  onSelectionRefresh,
}: UseGalleryLibraryStateOptions) {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [trashUsage, setTrashUsage] = useState<GalleryTrashSize>({ status: 'loading' });
  const [storageInfo, setStorageInfo] = useState<StorageEstimateInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoadedLibrarySnapshot, setHasLoadedLibrarySnapshot] = useState(false);
  const completeCatalogueRef = useRef(false);
  const itemsRef = useRef<GalleryItem[]>([]);
  const refreshEpochRef = useRef(0);
  const trashUsageControllerRef = useRef<AbortController | null>(null);
  const snapshotControllerRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      snapshotControllerRef.current?.abort();
      trashUsageControllerRef.current?.abort();
    },
    []
  );
  const storageInfoRef = useRef<StorageEstimateInfo | null>(null);
  const refresh = useGalleryRefreshAction({
    completeCatalogueRef,
    itemsRef,
    onBanner,
    onPreviewItemRefresh,
    onRefresh,
    onSelectionRefresh,
    refreshEpochRef,
    snapshotControllerRef,
    trashUsageControllerRef,
    setHasLoadedLibrarySnapshot,
    setIsLoading,
    setItems,
    setTrashUsage,
    setStorageInfo,
    storageInfoRef,
  });

  useGalleryMaintenance(hasLoadedLibrarySnapshot, onBanner);
  useEffect(() => {
    const failed = () => onBanner(translate('gallery.app.trashCleanupFailed'));
    window.addEventListener('sniptale-maintenance-failed', failed);
    return () => window.removeEventListener('sniptale-maintenance-failed', failed);
  }, [onBanner]);
  useGalleryLibrarySubscriptions({ onBanner, refresh });

  return {
    hasLoadedLibrarySnapshot,
    isLoading,
    items,
    refresh,
    storageInfo,
    trashUsage,
  };
}

export function useGalleryMaintenance(
  hasLoadedLibrarySnapshot: boolean,
  onBanner: (message: string) => void
) {
  useEffect(() => {
    if (!hasLoadedLibrarySnapshot || Reflect.get(globalThis, 'sniptaleConnectedGallery')) return;
    const controller = new AbortController();
    let running = false;
    let blockedClaim: string | undefined;
    let readerReleased = false;
    let nextFocusPassAt = 0;
    let focusTimer: number | undefined;
    const schedule = () => {
      if (controller.signal.aborted || running || document.visibilityState === 'hidden') return;
      const waitMs = nextFocusPassAt - performance.now();
      const resumeBlockedClaim = readerReleased ? blockedClaim : undefined;
      if (!resumeBlockedClaim && waitMs > 0) {
        focusTimer ??= window.setTimeout(() => {
          focusTimer = undefined;
          schedule();
        }, waitMs);
        return;
      }
      window.clearTimeout(focusTimer);
      focusTimer = undefined;
      running = true;
      blockedClaim = undefined;
      readerReleased = false;
      void (async () => {
        try {
          const outcome = await maintainLibraryAssets(
            controller.signal,
            () => {
              if (!controller.signal.aborted) onBanner(translate('gallery.app.trashCleanupFailed'));
            },
            resumeBlockedClaim
          );
          if (outcome.kind !== 'busy') {
            if (outcome.kind === 'resource-blocked') blockedClaim = outcome.blockedClaim;
            nextFocusPassAt = performance.now() + outcome.waitMs;
          }
        } catch {
          logger.debug('Library maintenance deferred');
        } finally {
          running = false;
          if (blockedClaim && readerReleased) schedule();
        }
      })();
    };
    const unsubscribe = subscribeToAssetResourceRelease(() => {
      readerReleased = true;
      if (blockedClaim) schedule();
    });
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(focusTimer);
      unsubscribe();
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [hasLoadedLibrarySnapshot, onBanner]);
}
