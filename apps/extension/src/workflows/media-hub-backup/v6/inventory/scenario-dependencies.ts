import { getAllScenarioStoredProjects } from '../../../../composition/persistence/scenario/storage';
import type { RampFormat } from '../../../../features/video/review/speed-ramp-storage';
import type {
  RampWorkspaceSnapshot,
  RampWorkspace,
  VideoWorkspace,
} from '../../../../composition/persistence/review-workspaces/contracts';
import { readAllWorkspaceStorage } from '../../../../composition/persistence/review-workspaces/storage';
import { parseMediaLibraryEntry } from '../../../../composition/persistence/media-library/read-guards';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
} from '../../../../composition/persistence/projects/read-guards';
import { parseVideoWorkspace } from '../../../../composition/persistence/review-workspaces/parser';
import { collectReviewAssetReferences } from '../../../../composition/persistence/review-workspaces/asset-refs';
import {
  SCENARIO_ASSETS_STORE,
  VIDEO_PROJECTS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  type initDB,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { parseVideoProjectEntry } from '../../../../composition/persistence/projects/read-guards';
import {
  parseScenarioAssetEntry,
  parseScenarioProjectEntry,
} from '../../../../composition/persistence/scenario/read-guards';
import { collectVideoProjectReferences } from '../../../../composition/persistence/library-lifecycle/references';
import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import { scenarioLibraryMediaId } from '../../../../composition/persistence/scenario/library-publication';
import type { MediaHubBackupExportOptions, MediaHubBackupRootInventoryItem } from '../contracts';
import { parsePortableMediaMetadata } from '../root-codecs/media';
import {
  parsePortableScenarioProjectMetadata,
  parsePortableVideoProjectMetadata,
} from '../root-codecs/projects';
import type { VideoProjectEntry } from '../../../../composition/persistence/projects/contracts';
import { collectVideoProjectWorkspaceSources } from '../../../../composition/persistence/projects/history-contracts';

interface BackupDependencySelection {
  media: { required: Set<string>; selected: string[] };
  scenarios: { required: Set<string>; selected: string[] };
  omittedVideoProjectIds: ReadonlySet<string>;
}

function admittedVideoProjects(rows: unknown[], options: MediaHubBackupExportOptions) {
  return rows.flatMap((raw) => {
    const entry = parseVideoProjectEntry(raw);
    if (
      !entry ||
      (options.scope === 'selected' && !options.selected?.videoProjectIds.includes(entry.id)) ||
      (entry.lifecycle?.storageClass === 'temporary' && !options.includeDrafts)
    ) {
      return [];
    }
    return [entry];
  });
}

function indexScenarioAssets(rows: unknown[]) {
  return new Map(
    rows.flatMap((raw) => {
      const entry = parseScenarioAssetEntry(raw);
      return entry ? [[entry.id, entry] as const] : [];
    })
  );
}

function collectVideoDependencies(
  projects: readonly VideoProjectEntry[],
  scenarioAssets: ReturnType<typeof indexScenarioAssets>,
  published: ReadonlySet<string>,
  unavailableScenarioIds?: ReadonlySet<string>
) {
  const mediaIds = new Set<string>();
  const scenarioIds = new Set<string>();
  const omittedVideoProjectIds = new Set<string>();
  for (const entry of projects) {
    const projectScenarios = new Set<string>();
    for (const source of collectVideoProjectWorkspaceSources(entry)) {
      if (source.kind === 'scenario-project') projectScenarios.add(source.id);
      if (source.kind !== 'scenario-asset') continue;
      const scenarioAsset = scenarioAssets.get(source.id);
      if (!scenarioAsset) {
        throw new Error(`Selected video project requires a missing scenario asset: ${source.id}.`);
      }
      projectScenarios.add(scenarioAsset.projectId);
    }
    if (
      unavailableScenarioIds &&
      [...projectScenarios].some((id) => unavailableScenarioIds.has(id))
    ) {
      omittedVideoProjectIds.add(entry.id);
      continue;
    }
    for (const id of projectScenarios) scenarioIds.add(id);
    const references = collectVideoProjectReferences(entry);
    for (const id of references.projectAssetIds) {
      const mediaId = `project-asset:${id}`;
      if (published.has(mediaId)) mediaIds.add(mediaId);
    }
    for (const id of references.libraryMediaIds) mediaIds.add(id);
    for (const id of references.recordingIds) {
      mediaIds.add(createRecordingMediaId(id));
    }
  }
  return { mediaIds, scenarioIds, omittedVideoProjectIds };
}

function admittedScenarioIds(
  rows: unknown[],
  selectedIds: ReadonlySet<string> | null,
  includeDrafts: boolean
): Set<string> {
  return new Set(
    rows.flatMap((raw) => {
      const entry = parseScenarioProjectEntry(raw);
      return entry &&
        (selectedIds === null || selectedIds.has(entry.id)) &&
        (entry.lifecycle?.storageClass !== 'temporary' || includeDrafts)
        ? [entry.id]
        : [];
    })
  );
}

export async function resolveBackupDependencySelection(
  db: Awaited<ReturnType<typeof initDB>>,
  options: MediaHubBackupExportOptions,
  admission: {
    includeAllDependencies?: boolean;
    rampProjects?: ReadonlyMap<string, RampWorkspaceSnapshot>;
    admittedVideoProjects?: readonly VideoProjectEntry[];
    unavailableScenarioIds?: ReadonlySet<string>;
  } = {}
): Promise<BackupDependencySelection> {
  if (
    options.scope === 'all' &&
    !admission.includeAllDependencies &&
    !admission.unavailableScenarioIds?.size
  ) {
    return {
      media: { required: new Set(), selected: [] },
      scenarios: { required: new Set(), selected: [] },
      omittedVideoProjectIds: new Set(),
    };
  }
  const scenarioAssets = indexScenarioAssets(await db.getAll(SCENARIO_ASSETS_STORE));
  const projects =
    admission.admittedVideoProjects ??
    admittedVideoProjects(await db.getAll(VIDEO_PROJECTS_STORE), options);
  const publishedMedia = (await db.getAll(MEDIA_LIBRARY_STORE)).flatMap((raw) => {
    const media = parseMediaLibraryEntry(raw);
    return media ? [media] : [];
  });
  const published = new Set(publishedMedia.map((media) => media.id));
  const allMediaRoots = admission.unavailableScenarioIds?.size
    ? publishedMedia.filter((media) => media.savedIndependently !== false).map((media) => media.id)
    : published;
  const videoDependencies = collectVideoDependencies(
    projects,
    scenarioAssets,
    published,
    admission.unavailableScenarioIds
  );
  const selectedScenarioIds = new Set([
    ...(options.selected?.scenarioProjectIds ?? []),
    ...videoDependencies.scenarioIds,
  ]);
  const admittedScenarios = admittedScenarioIds(
    await getAllScenarioStoredProjects(db),
    options.scope === 'all' ? null : selectedScenarioIds,
    options.includeDrafts
  );
  for (const id of admission.unavailableScenarioIds ?? []) {
    selectedScenarioIds.delete(id);
    admittedScenarios.delete(id);
  }
  const selectedMediaIds = new Set(
    options.scope === 'all' ? allMediaRoots : (options.selected?.mediaAssetIds ?? [])
  );
  for (const mediaId of videoDependencies.mediaIds) selectedMediaIds.add(mediaId);
  for (const asset of scenarioAssets.values()) {
    if (!admittedScenarios.has(asset.projectId)) continue;
    const mediaId =
      asset.borrowedMediaId ?? asset.galleryAssetId ?? scenarioLibraryMediaId(asset.id);
    selectedMediaIds.add(mediaId);
    videoDependencies.mediaIds.add(mediaId);
  }
  const admittedProjects = projects.filter(
    (entry) => !videoDependencies.omittedVideoProjectIds.has(entry.id)
  );
  const reviewOwners = new Set(
    admittedProjects.flatMap((entry) =>
      [...collectVideoProjectReferences(entry).projectAssetIds].map((id) => `project-asset:${id}`)
    )
  );
  const projectIds = new Set(admittedProjects.map((entry) => entry.id));
  for (const raw of await db.getAll(PROJECT_EXPORTS_STORE)) {
    const entry = parseProjectExportEntry(raw);
    if (entry && projectIds.has(entry.projectId)) {
      const mediaId = `export:${entry.id}`;
      reviewOwners.add(mediaId);
      if (published.has(mediaId)) {
        selectedMediaIds.add(mediaId);
        videoDependencies.mediaIds.add(mediaId);
      }
    }
  }
  const reviews: (VideoWorkspace | RampWorkspace)[] = (
    await readAllWorkspaceStorage(
      db.transaction([VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE], 'readonly')
    )
  ).flatMap((raw) => {
    const workspace = parseVideoWorkspace(raw);
    return workspace ? [workspace] : [];
  });
  for (const { workspace } of admission.rampProjects?.values() ?? []) reviews.push(workspace);
  if (options.scope === 'all') {
    for (const workspace of reviews)
      if (workspace.sourceMediaId || workspace.formatVersion === 7)
        reviewOwners.add(workspace.aggregateId);
  }
  const origins = new Map<string, string>(
    (await db.getAll(PROJECT_ASSETS_STORE)).flatMap((raw) => {
      const entry = parseProjectAssetEntry(raw);
      return entry?.originMediaId
        ? [[`project-asset:${entry.id}`, entry.originMediaId] as const]
        : [];
    })
  );
  const reviewById = new Map(reviews.map((workspace) => [workspace.aggregateId, workspace]));
  const visited = new Set([...selectedMediaIds, ...reviewOwners]);
  const pending = [...visited];
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    pending.push(id);
  };
  const requireMedia = (id: string) => {
    videoDependencies.mediaIds.add(id);
    selectedMediaIds.add(id);
    visit(id);
  };
  for (const id of pending) {
    const origin = origins.get(id);
    if (origin) requireMedia(origin);

    const workspace = reviewById.get(id);
    if (!workspace) continue;
    for (const reference of collectReviewAssetReferences(workspace)) {
      if (published.has(reference)) requireMedia(reference);
      else visit(reference);
    }
  }
  return {
    media: { required: videoDependencies.mediaIds, selected: [...selectedMediaIds] },
    scenarios: {
      required: videoDependencies.scenarioIds,
      selected: [...selectedScenarioIds],
    },
    omittedVideoProjectIds: videoDependencies.omittedVideoProjectIds,
  };
}

/** Check the frozen export roots before an unavailable Library source can be omitted. */
export async function assertFailedMediaSourcesAreIndependent(args: {
  reader?: RampFormat | undefined;
  failures: ReadonlyMap<string, unknown>;
  media: readonly MediaHubBackupRootInventoryItem[];
  scenarios: readonly MediaHubBackupRootInventoryItem[];
  videos: readonly MediaHubBackupRootInventoryItem[];
  admittedVideoProjects: readonly VideoProjectEntry[];
}): Promise<void> {
  if (!args.failures.size) return;
  const check = (id: string | null | undefined) => {
    if (id && args.failures.has(id)) throw args.failures.get(id);
  };
  for (const root of args.media) {
    const { metadata } = await root.load();
    const item = parsePortableMediaMetadata(metadata, {
      allowLibraryRelationships: true,
      reader: args.reader,
    });
    check(item.linkedSourceMediaId);
    for (const source of item.reviewSources ?? []) check(source.libraryMediaId);
    check(item.projectAsset?.originMediaId);
    for (const asset of item.reviewAssets ?? []) {
      check(asset.libraryMediaId);
      check(asset.entry.originMediaId);
    }
  }
  for (const root of args.scenarios) {
    const { metadata } = await root.load();
    for (const { entry } of parsePortableScenarioProjectMetadata(metadata).assets) {
      check(entry.borrowedMediaId);
      check(entry.galleryAssetId);
      check(scenarioLibraryMediaId(entry.id));
    }
  }
  for (const entry of args.admittedVideoProjects) {
    const references = collectVideoProjectReferences(entry);
    for (const id of references.libraryMediaIds) check(id);
    for (const id of references.recordingIds) check(createRecordingMediaId(id));
  }
  for (const root of args.videos) {
    const { metadata } = await root.load();
    for (const asset of parsePortableVideoProjectMetadata(metadata).projectAssets) {
      check(asset.entry.originMediaId);
      check(asset.libraryMediaId);
    }
  }
}
