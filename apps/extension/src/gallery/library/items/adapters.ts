import type { SyncRemoteCatalogCard } from '../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { GalleryRemoteRootItem } from './types';
import type { VideoWorkspaceSummary } from '../../../composition/persistence/review-workspaces/summaries';
import type { ImageWorkspaceProjectSummary } from '../../../composition/persistence/image-workspaces/read';
import type { MediaLibraryItem } from '../../../composition/persistence/media-library/contracts';
import type { VideoProjectListItem } from '../../../features/media-hub/video-project-list-items';
import type { ScenarioCatalogueSummary } from '../../../features/scenario/contracts/types/project';
import type { ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';
import type {
  GalleryItem,
  GalleryImageProjectItem,
  GalleryQuickEditProjectItem,
  GalleryScenarioExportItem,
  GalleryScenarioItem,
  GalleryVideoProjectItem,
} from './types';
import { createGalleryMediaItem } from './types';
import type { LibraryLifecycle } from '../../../contracts/settings/library-lifecycle';
import type { AggregatePresentationEntry } from '../../../composition/persistence/aggregate-presentations';
import { serializeAggregateRef } from '../../../composition/persistence/aggregate-presentations';

function resolveLifecycle(
  lifecycle: ScenarioCatalogueSummary['lifecycle'] | VideoProjectListItem['lifecycle'],
  updatedAt: number
): LibraryLifecycle {
  return lifecycle ?? { savedAt: updatedAt, storageClass: 'library' as const, updatedAt };
}

export function createScenarioGalleryItem(project: ScenarioCatalogueSummary): GalleryScenarioItem {
  return {
    createdAt: project.createdAt,
    entityId: project.id,
    expiresAt: null,
    filename: project.name,
    hasThumbnail: false,
    id: `scenario:${project.id}`,
    kind: 'scenario',
    lifecycle: resolveLifecycle(project.lifecycle, project.updatedAt),
    size: 0,
    sourceFavicon: null,
    sourceTitle: null,
    sourceUrl: null,
    tags: project.tags ?? [],
    updatedAt: project.updatedAt,
    width: null,
    height: null,
    duration: null,
    mimeType: 'application/x-sniptale-scenario',
    project,
    type: 'scenario',
  };
}

export function createScenarioExportGalleryItem(
  project: ScenarioCatalogueSummary,
  exportEntry: ScenarioExportEntry
): GalleryScenarioExportItem {
  return {
    createdAt: exportEntry.createdAt,
    entityId: exportEntry.id,
    exportEntry,
    expiresAt: null,
    filename: exportEntry.filename,
    format: exportEntry.format,
    hasThumbnail: false,
    id: `scenario-export:${exportEntry.id}`,
    kind: 'scenario-export',
    lifecycle: {
      storageClass: project.lifecycle?.storageClass ?? 'library',
      savedAt: project.lifecycle?.savedAt ?? exportEntry.createdAt,
      updatedAt: exportEntry.trashState?.updatedAt ?? exportEntry.createdAt,
      ...(exportEntry.trashState?.trashedAt !== undefined
        ? { trashedAt: exportEntry.trashState.trashedAt }
        : {}),
    },
    size: exportEntry.size,
    sourceFavicon: null,
    sourceTitle: project.name,
    sourceUrl: null,
    tags: project.tags ?? [],
    updatedAt: exportEntry.createdAt,
    width: null,
    height: null,
    duration: null,
    mimeType: 'application/x-sniptale-scenario-export',
    project,
    type: 'scenario-export',
  };
}

export function createVideoProjectGalleryItem(
  project: VideoProjectListItem
): GalleryVideoProjectItem {
  return {
    createdAt: project.createdAt,
    entityId: project.id,
    expiresAt: null,
    filename: project.name,
    hasThumbnail: false,
    id: `video-project:${project.id}`,
    kind: 'video-project',
    lifecycle: resolveLifecycle(project.lifecycle, project.updatedAt),
    size: 0,
    sourceFavicon: null,
    sourceTitle: null,
    sourceUrl: null,
    tags: [],
    updatedAt: project.updatedAt,
    width: project.width,
    height: project.height,
    duration: project.duration,
    mimeType: 'application/x-sniptale-video-project',
    project,
    thumbnailSourceMediaId: project.thumbnailSourceMediaId,
    type: 'video-project',
    unavailableReason: project.unavailableReason ?? null,
  };
}

export function createQuickEditProjectGalleryItem(
  project: VideoWorkspaceSummary
): GalleryQuickEditProjectItem {
  return {
    id: `quick-edit-project:${project.aggregateId}`,
    entityId: project.aggregateId,
    type: 'quick-edit-project',
    kind: 'video-project',
    project,
    filename: project.name,
    lifecycle: project.lifecycle,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    workspaceRevision: project.revision,
    expiresAt: null,
    hasThumbnail: false,
    size: 0,
    sourceFavicon: null,
    sourceTitle: null,
    sourceUrl: null,
    tags: [],
    width: project.source?.width ?? 0,
    height: project.source?.height ?? 0,
    duration: project.source?.duration ?? 0,
    mimeType: 'application/x-sniptale-video-project',
    unavailableReason: project.unavailableReason,
  };
}

export function createGalleryItems(args: {
  mediaItems: MediaLibraryItem[];
  imageProjects?: ImageWorkspaceProjectSummary[];
  quickEditProjects?: VideoWorkspaceSummary[];
  presentations?: AggregatePresentationEntry[];
  scenarioExportsByProjectId: Map<string, ScenarioExportEntry[]>;
  scenarioProjects: ScenarioCatalogueSummary[];
  thumbnailIds: Set<string>;
  videoProjects: VideoProjectListItem[];
}): GalleryItem[] {
  const presentations = new Map(
    (args.presentations ?? []).map((entry) => [
      serializeAggregateRef({ id: entry.aggregateId, kind: entry.aggregateKind }),
      entry,
    ])
  );
  const recordingProjects = new Map<string, { id: string; name: string }>();
  const originals = new Map(args.mediaItems.map((item) => [item.id, item]));
  const imageProjectItems = (args.imageProjects ?? []).map((project): GalleryImageProjectItem => {
    const original = originals.get(project.sourceMediaId);
    const presentation = presentations.get(
      serializeAggregateRef({ id: project.aggregateId, kind: 'image' })
    );
    return {
      id: `image-project:${project.aggregateId}`,
      entityId: project.aggregateId,
      type: 'image-project',
      kind: 'image',
      project,
      filename: project.name ?? original?.filename ?? project.aggregateId,
      lifecycle: project.lifecycle,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      workspaceRevision: project.revision,
      presentationRevision: presentation?.presentationRevision ?? null,
      hasThumbnail: Boolean(presentation),
      size: 0,
      sourceFavicon: null,
      sourceTitle: original?.sourceTitle ?? null,
      sourceUrl: original?.sourceUrl ?? null,
      sourceAvailable: original?.kind === 'screenshot' || original?.kind === 'image',
      tags: [],
      width: project.width,
      height: project.height,
      duration: null,
      mimeType: 'application/x-sniptale-image-project',
    };
  });
  args.videoProjects.forEach((project) => {
    (project.recordingIds ?? []).forEach((recordingId) => {
      if (!recordingProjects.has(recordingId)) {
        recordingProjects.set(recordingId, { id: project.id, name: project.name });
      }
    });
  });
  const rawMediaItems = args.mediaItems.map((media) => {
    const item = createGalleryMediaItem(media);
    if (
      (media.kind !== 'image' && media.kind !== 'screenshot') ||
      (media.source.kind !== 'screenshot' && media.source.kind !== 'stored-asset')
    ) {
      return item;
    }
    const presentation = presentations.get(serializeAggregateRef({ id: media.id, kind: 'image' }));
    if (
      !presentation &&
      media.source.kind === 'stored-asset' &&
      item.imageContentState !== 'original'
    )
      return item;
    return {
      ...item,
      hasThumbnail: Boolean(presentation) || item.imageContentState === 'original',
      presentationRevision: presentation?.presentationRevision ?? null,
      workspaceRevision: media.workspaceRevision ?? 0,
    };
  });
  const recordingGroupCounts = new Map<string, number>();
  rawMediaItems.forEach((item) => {
    if (!item.recordingGroup) return;
    recordingGroupCounts.set(
      item.recordingGroup.groupId,
      (recordingGroupCounts.get(item.recordingGroup.groupId) ?? 0) + 1
    );
  });
  const mediaItems = rawMediaItems.map((item) => {
    if (!item.recordingGroup || item.source.kind !== 'recording') return item;
    const memberCount = recordingGroupCounts.get(item.recordingGroup.groupId) ?? 1;
    if (memberCount < 2) return item;
    const project = recordingProjects.get(item.source.recordingId);
    return {
      ...item,
      recordingGroupView: {
        ...item.recordingGroup,
        memberCount,
        projectId: project?.id ?? null,
        projectName: project?.name ?? null,
      },
    };
  });
  const videoProjectItems = args.videoProjects.map((project) => {
    const item = createVideoProjectGalleryItem(project);
    const presentation = presentations.get(
      serializeAggregateRef({ id: project.id, kind: 'video-project' })
    );
    return {
      ...item,
      hasThumbnail: Boolean(presentation),
      presentationRevision: presentation?.presentationRevision ?? null,
      workspaceRevision: project.workspaceRevision ?? 0,
    };
  });
  const scenarioItems = args.scenarioProjects.map((project) => {
    const item = createScenarioGalleryItem(project);
    const presentation = presentations.get(
      serializeAggregateRef({ id: project.id, kind: 'scenario' })
    );
    return {
      ...item,
      hasThumbnail: Boolean(presentation),
      presentationRevision: presentation?.presentationRevision ?? null,
      workspaceRevision: project.workspaceRevision ?? 0,
    };
  });
  const exportItems = args.scenarioProjects.flatMap((project) =>
    (args.scenarioExportsByProjectId.get(project.id) ?? []).map((entry) => {
      const item = createScenarioExportGalleryItem(project, entry);
      return {
        ...item,
        hasThumbnail: args.thumbnailIds.has(item.id),
      };
    })
  );

  return [
    ...mediaItems,
    ...imageProjectItems,
    ...videoProjectItems,
    ...(args.quickEditProjects ?? []).map((project) => ({
      ...createQuickEditProjectGalleryItem(project),
      hasThumbnail: args.thumbnailIds.has(project.aggregateId),
    })),
    ...scenarioItems,
    ...exportItems,
  ].sort((left, right) => {
    return right.createdAt - left.createdAt;
  });
}

/** Remote metadata stays a presentation object and cannot stand in for a native persistence row. */
export function createRemoteRootGalleryItem(remote: SyncRemoteCatalogCard): GalleryRemoteRootItem {
  return {
    type: 'remote-root',
    remote,
    ...(remote.lifecycle ? { lifecycle: remote.lifecycle } : {}),
    id: JSON.stringify([
      'remote',
      remote.selection.rootKind,
      remote.selection.rootId,
      remote.selection.operationId,
      remote.selection.sourceDigest,
      ...(remote.scenarioExport ? [remote.scenarioExport.id] : []),
    ]),
    kind: remote.scenarioExport
      ? 'scenario-export'
      : (remote.mediaKind ??
        (remote.kind === 'video-review'
          ? 'video-project'
          : remote.kind === 'image-project'
            ? 'image'
            : remote.kind)),
    filename: remote.label,
    createdAt: remote.createdAt,
    updatedAt: remote.updatedAt,
    hasThumbnail: !remote.scenarioExport && !remote.deleted && !remote.unavailable,
    size: remote.size,
    sourceFavicon: null,
    sourceTitle: remote.sourceTitle ?? null,
    sourceUrl: remote.sourceUrl ?? null,
    tags: [...remote.tags],
    ...(remote.recordingGroup ? { recordingGroup: remote.recordingGroup } : {}),
    ...(remote.originalFilename ? { originalFilename: remote.originalFilename } : {}),
    duration: remote.duration ?? null,
    width: remote.width ?? null,
    height: remote.height ?? null,
    mimeType: remote.mimeType ?? 'application/x-sniptale-project',
  };
}
