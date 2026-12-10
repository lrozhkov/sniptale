import type { ScenarioCatalogueSummary } from '../../../features/scenario/contracts/types/project';
import type { ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';
import type {
  GalleryItem,
  GalleryImageProjectItem,
  GalleryMediaItem,
  GalleryScenarioExportItem,
  GalleryScenarioItem,
  GalleryVideoProjectItem,
} from '../items';
import type { GalleryViewMode } from '../types';
import { getGalleryGridLayout } from '../grid-layout';

export function createGridMetricsFixture(args: {
  items: GalleryItem[];
  columnCount: number;
  gridWidth: number;
  viewMode: Exclude<GalleryViewMode, 'list'>;
  startRow?: number;
}) {
  return {
    columnCount: args.columnCount,
    rowTops: getGalleryGridLayout(args).rowTops,
    startRow: args.startRow ?? 0,
    totalRows: Math.ceil(args.items.length / args.columnCount),
  };
}

export function createMediaItem(overrides: Partial<GalleryMediaItem> = {}): GalleryMediaItem {
  return {
    id: overrides.id ?? 'asset-1',
    entityId: overrides.entityId ?? overrides.id ?? 'asset-1',
    kind: overrides.kind ?? 'image',
    filename: overrides.filename ?? 'capture.png',
    originalFilename: overrides.originalFilename ?? 'capture.png',
    mimeType: overrides.mimeType ?? 'image/png',
    size: overrides.size ?? 256,
    createdAt: overrides.createdAt ?? 1,
    updatedAt: overrides.updatedAt ?? 1,
    width: overrides.width ?? 1280,
    height: overrides.height ?? 720,
    duration: overrides.duration ?? null,
    source: overrides.source ?? { kind: 'screenshot' },
    sourceUrl: overrides.sourceUrl ?? null,
    sourceTitle: overrides.sourceTitle ?? null,
    sourceFavicon: overrides.sourceFavicon ?? null,
    tags: overrides.tags ?? [],
    hasThumbnail: overrides.hasThumbnail ?? false,
    ...(overrides.imageContentState === undefined
      ? {}
      : { imageContentState: overrides.imageContentState }),
    ...(overrides.lifecycle ? { lifecycle: overrides.lifecycle } : {}),
    ...(overrides.presentationRevision !== undefined
      ? { presentationRevision: overrides.presentationRevision }
      : {}),
    ...(overrides.workspaceRevision !== undefined
      ? { workspaceRevision: overrides.workspaceRevision }
      : {}),
    ...(overrides.recordingMetadata ? { recordingMetadata: overrides.recordingMetadata } : {}),
    ...(overrides.recordingGroup ? { recordingGroup: overrides.recordingGroup } : {}),
    ...(overrides.recordingGroupView ? { recordingGroupView: overrides.recordingGroupView } : {}),
    type: overrides.type ?? 'media',
  };
}

export function createImageProjectItem(): GalleryImageProjectItem {
  const lifecycle = { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 };
  const project = {
    aggregateId: 'image-edit',
    sourceMediaId: 'original-image',
    name: 'Image edit',
    lifecycle,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    width: 120,
    height: 80,
  };
  return {
    id: `image-project:${project.aggregateId}`,
    entityId: project.aggregateId,
    type: 'image-project',
    kind: 'image',
    project,
    filename: project.name,
    lifecycle,
    createdAt: 1,
    updatedAt: 1,
    hasThumbnail: true,
    size: 0,
    sourceTitle: null,
    sourceUrl: null,
    sourceFavicon: null,
    sourceAvailable: true,
    tags: [],
    duration: null,
    mimeType: 'application/x-sniptale-image-project',
    width: project.width,
    height: project.height,
  };
}

function createScenarioCatalogueSummary(
  overrides: Partial<ScenarioCatalogueSummary> = {}
): ScenarioCatalogueSummary {
  return {
    availability: overrides.availability ?? 'available',
    id: overrides.id ?? 'project-1',
    name: overrides.name ?? 'Scenario',
    createdAt: overrides.createdAt ?? 1,
    updatedAt: overrides.updatedAt ?? 1,
    tags: overrides.tags ?? [],
  };
}

export function createScenarioItem(
  overrides: Partial<GalleryScenarioItem> = {}
): GalleryScenarioItem {
  const project = createScenarioCatalogueSummary(overrides.project);

  return {
    id: overrides.id ?? `scenario:${project.id}`,
    entityId: overrides.entityId ?? project.id,
    kind: 'scenario',
    filename: overrides.filename ?? project.name,
    size: overrides.size ?? 0,
    createdAt: overrides.createdAt ?? project.createdAt,
    updatedAt: overrides.updatedAt ?? project.updatedAt,
    sourceUrl: overrides.sourceUrl ?? null,
    sourceTitle: overrides.sourceTitle ?? null,
    sourceFavicon: overrides.sourceFavicon ?? null,
    tags: overrides.tags ?? project.tags ?? [],
    hasThumbnail: overrides.hasThumbnail ?? false,
    width: null,
    height: null,
    duration: null,
    mimeType: 'application/x-sniptale-scenario',
    project,
    type: 'scenario',
  };
}

function createScenarioExportEntry(
  overrides: Partial<ScenarioExportEntry> = {}
): ScenarioExportEntry {
  return {
    ...(overrides.html ? { html: { ...overrides.html } } : {}),
    ...(overrides.trashState ? { trashState: { ...overrides.trashState } } : {}),
    id: overrides.id ?? 'export-1',
    projectId: overrides.projectId ?? 'project-1',
    format: overrides.format ?? 'html',
    filename: overrides.filename ?? 'scenario.html',
    createdAt: overrides.createdAt ?? 1,
    size: overrides.size ?? 1024,
  };
}

export function createScenarioExportItem(
  overrides: Partial<GalleryScenarioExportItem> = {}
): GalleryScenarioExportItem {
  const project = createScenarioCatalogueSummary(overrides.project);
  const exportEntry = createScenarioExportEntry({
    projectId: project.id,
    ...(overrides.format ? { format: overrides.format } : {}),
    ...overrides.exportEntry,
  });

  return {
    id: overrides.id ?? `scenario-export:${exportEntry.id}`,
    entityId: overrides.entityId ?? exportEntry.id,
    kind: 'scenario-export',
    filename: overrides.filename ?? exportEntry.filename,
    size: overrides.size ?? exportEntry.size,
    createdAt: overrides.createdAt ?? exportEntry.createdAt,
    updatedAt: overrides.updatedAt ?? exportEntry.createdAt,
    sourceUrl: overrides.sourceUrl ?? null,
    sourceTitle: overrides.sourceTitle ?? project.name,
    sourceFavicon: overrides.sourceFavicon ?? null,
    tags: overrides.tags ?? project.tags ?? [],
    hasThumbnail: overrides.hasThumbnail ?? false,
    width: null,
    height: null,
    duration: null,
    mimeType: 'application/x-sniptale-scenario-export',
    exportEntry,
    format: overrides.format ?? exportEntry.format,
    project,
    type: 'scenario-export',
  };
}

export function createVideoProjectItem(
  overrides: Partial<GalleryVideoProjectItem> = {}
): GalleryVideoProjectItem {
  const project = {
    clipCount: overrides.project?.clipCount ?? 1,
    createdAt: overrides.createdAt ?? 1,
    duration: overrides.duration ?? 30,
    height: overrides.height ?? 720,
    id: overrides.entityId ?? 'video-project-1',
    name: overrides.filename ?? 'Video project',
    thumbnailId:
      overrides.project?.thumbnailId ?? `video-project:${overrides.entityId ?? 'video-project-1'}`,
    thumbnailSourceMediaId: overrides.thumbnailSourceMediaId ?? 'project-asset:asset-1',
    retentionKind: overrides.project?.retentionKind ?? 'ordinary',
    recordingIds: overrides.project?.recordingIds ?? [],
    trackCount: overrides.project?.trackCount ?? 1,
    updatedAt: overrides.updatedAt ?? 2,
    width: overrides.width ?? 1280,
  };

  return {
    id: overrides.id ?? `video-project:${project.id}`,
    entityId: overrides.entityId ?? project.id,
    kind: 'video-project',
    filename: overrides.filename ?? project.name,
    size: overrides.size ?? 0,
    createdAt: overrides.createdAt ?? project.createdAt,
    updatedAt: overrides.updatedAt ?? project.updatedAt,
    sourceUrl: overrides.sourceUrl ?? null,
    sourceTitle: overrides.sourceTitle ?? null,
    sourceFavicon: overrides.sourceFavicon ?? null,
    tags: overrides.tags ?? [],
    hasThumbnail: overrides.hasThumbnail ?? false,
    width: overrides.width ?? project.width,
    height: overrides.height ?? project.height,
    duration: overrides.duration ?? project.duration,
    mimeType: 'application/x-sniptale-video-project',
    project: overrides.project ?? project,
    thumbnailSourceMediaId: overrides.thumbnailSourceMediaId ?? project.thumbnailSourceMediaId,
    type: 'video-project',
    unavailableReason: overrides.unavailableReason ?? null,
  };
}
