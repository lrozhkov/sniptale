import { readUntilIndexedDbTransactionEnds } from '../infrastructure/indexed-db/transaction';
import { getScenarioStoredProject } from '../scenario/storage';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { materializeWorkspaceHead, parseWorkspaceUsage } from '../review-workspaces/storage';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  IMAGE_WORKSPACES_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  SCENARIO_ASSETS_STORE,
  PROJECT_ASSETS_STORE,
} from '../infrastructure/indexed-db/core';
import { parseMediaLibraryEntry } from './read-guards';
import { parseProjectAssetEntry, parseVideoProjectEntry } from '../projects/read-guards';
import { parseScenarioAssetEntry, parseScenarioProjectEntry } from '../scenario/read-guards';
import {
  isVideoPrimaryMediaSource,
  mediaDependencyTarget,
  reviewWorkspaceUsesMedia,
  scenarioChildUsesMedia,
  videoHistoryUsesMedia,
  videoSourceUsesMedia,
} from './dependencies';
import {
  activeReviewMedia,
  USAGE_INDEX_MARKER,
  USAGE_REFERENCE_INDEX,
  usageReferenceKey,
} from './usage-index-keys';
import type { MediaAssetProjectUsage } from './contracts';
import {
  ROW_REFERENCE_INDEX,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';

type Database = Awaited<ReturnType<typeof initDB>>;
type IndexedProjectUsage = MediaAssetProjectUsage & { historyOnly?: true };

/** Missing legacy coverage is not evidence that a material has no consumers. */
class ProjectUsageIndexPendingError extends Error {
  constructor() {
    super('Project usage index is not ready.');
    this.name = 'ProjectUsageIndexPendingError';
  }
}

export async function isProjectUsageIndexReady(db: Database): Promise<boolean> {
  // Both counts share one snapshot, so concurrent puts cannot conceal missing legacy rows.
  const stores = [VIDEO_PROJECTS_STORE, VIDEO_WORKSPACES_STORE];
  const tx = db.transaction(stores, 'readonly');
  const counts = await Promise.all(
    stores.map(async (name) => {
      const store = tx.objectStore(name);
      const [all, indexed] = await Promise.all([
        store.count(),
        store.index(USAGE_REFERENCE_INDEX).count(USAGE_INDEX_MARKER),
      ]);
      return all === indexed;
    })
  );
  await tx.done;
  return counts.every(Boolean);
}

/** Inspector-only lookup: no global documents, recovery, hashing or mutation. */
export async function readIndexedProjectUsage(
  mediaId: string,
  includeReviewHistory = false,
  reader?: RampFormat
): Promise<IndexedProjectUsage[]> {
  const db = await initDB();
  const root = parseMediaLibraryEntry(await db.get(MEDIA_LIBRARY_STORE, mediaId));
  if (!root) return [];
  if (!(await isProjectUsageIndexReady(db))) throw new ProjectUsageIndexPendingError();
  const canonical: unknown =
    root.source.kind === 'stored-asset' && mediaId.startsWith('scenario-asset:')
      ? await db.get(SCENARIO_ASSETS_STORE, mediaId.slice('scenario-asset:'.length))
      : undefined;
  const [privateRows, borrowed, frozen]: [unknown[], unknown[], unknown[]] = await Promise.all([
    db.getAllFromIndex(PROJECT_ASSETS_STORE, 'originMediaId', mediaId),
    db.getAllFromIndex(SCENARIO_ASSETS_STORE, 'borrowedMediaId', mediaId),
    db.getAllFromIndex(SCENARIO_ASSETS_STORE, 'galleryAssetId', mediaId),
  ]);
  const media = mediaDependencyTarget(
    root,
    privateRows.map(parseProjectAssetEntry).filter((row) => row !== null)
  );
  const children = [...borrowed, ...frozen, canonical]
    .map(parseScenarioAssetEntry)
    .filter((row) => row !== null)
    .filter((row) => scenarioChildUsesMedia(row, media));
  const childIds = new Set(children.map((child) => child.id));
  const keys = new Set([usageReferenceKey('library-asset', mediaId)]);
  if (root.source.kind === 'recording')
    keys.add(usageReferenceKey('recording', root.source.recordingId));
  if (root.source.kind === 'project-asset')
    keys.add(usageReferenceKey('project-asset', root.source.projectAssetId));
  for (const id of media.privateProjectAssetIds ?? [])
    keys.add(usageReferenceKey('project-asset', id));
  for (const id of childIds) keys.add(usageReferenceKey('scenario-asset', id));
  const [videos, reviews, scenarios, images] = await Promise.all([
    Promise.all(
      [...keys].map((key) => db.getAllFromIndex(VIDEO_PROJECTS_STORE, USAGE_REFERENCE_INDEX, key))
    ),
    readIndexedReviews(
      db,
      [...keys],
      includeReviewHistory ? mediaId : undefined,
      reader ?? readSpeedRamps
    ),
    Promise.all(
      [...new Set(children.map((child) => child.projectId))].map((id) =>
        getScenarioStoredProject(db, id)
      )
    ),
    db.getAllFromIndex(
      IMAGE_WORKSPACES_STORE,
      ROW_REFERENCE_INDEX,
      rowReferenceKey('media', mediaId)
    ),
  ]);
  const usages = await projectUsageFromMatches({
    db,
    root,
    media,
    childIds,
    videos: videos.flat(),
    reviews,
    includeReviewHistory,
    scenarios,
  });
  return [...usages, ...linkedImageProjectUsage(root, images)];
}

/** Names from corrupt documents can fall back to the original without discarding the link. */
export function linkedImageProjectUsage(
  original: { id: string; filename: string },
  rows: readonly unknown[]
): MediaAssetProjectUsage[] {
  const projects: MediaAssetProjectUsage[] = [];
  for (const row of rows) {
    if (
      !isRecord(row) ||
      row['sourceMediaId'] !== original.id ||
      typeof row['aggregateId'] !== 'string' ||
      !row['aggregateId'] ||
      row['aggregateId'] === original.id
    )
      continue;
    const name = isRecord(row['document']) ? row['document']['displayName'] : undefined;
    projects.push({
      id: row['aggregateId'],
      kind: 'image',
      name: (typeof name === 'string' && name.trim()) || original.filename,
      primary: true,
    });
  }
  return projects;
}

/** Admit only indexed candidates and project the same identity rules as the authoritative graph. */
async function projectUsageFromMatches(args: {
  db: Database;
  root: NonNullable<ReturnType<typeof parseMediaLibraryEntry>>;
  media: ReturnType<typeof mediaDependencyTarget>;
  childIds: ReadonlySet<string>;
  videos: unknown[];
  reviews: unknown[];
  includeReviewHistory: boolean;
  scenarios: unknown[];
}): Promise<IndexedProjectUsage[]> {
  const { db, root, media, childIds, videos, reviews, scenarios } = args;
  const result = new Map<string, IndexedProjectUsage>();
  for (const entry of videos.map(parseVideoProjectEntry)) {
    if (!entry) continue;
    const primary = isVideoPrimaryMediaSource(entry.project, media);
    if (
      primary ||
      entry.project.assets.some((asset) => videoSourceUsesMedia(asset.source, media, childIds)) ||
      videoHistoryUsesMedia(entry.history?.sources ?? [], media, childIds)
    )
      result.set(`video:${entry.id}`, {
        id: entry.id,
        kind: 'video',
        name: entry.project.name,
        primary,
      });
  }
  for (const entry of scenarios.map(parseScenarioProjectEntry)) {
    if (entry)
      result.set(`scenario:${entry.id}`, {
        id: entry.id,
        kind: 'scenario',
        name: entry.project.name,
        primary: false,
      });
  }
  for (const workspace of reviews.map(parseWorkspaceUsage)) {
    if (!workspace) continue;
    const primary = activeReviewMedia(workspace).has(root.id);
    const active = primary || reviewWorkspaceUsesMedia(workspace, media, false);
    if (!active && (!args.includeReviewHistory || !reviewWorkspaceUsesMedia(workspace, media)))
      continue;
    const owner = workspace.project
      ? null
      : parseMediaLibraryEntry(
          await db.get(MEDIA_LIBRARY_STORE, workspace.sourceMediaId ?? workspace.aggregateId)
        );
    result.set(`review:${workspace.aggregateId}`, {
      id: workspace.aggregateId,
      kind: 'review',
      name: workspace.project?.name ?? owner?.filename ?? root.filename,
      primary,
      ...(!active ? { historyOnly: true } : {}),
    });
  }
  return [...result.values()];
}

/** Matching heads and immutable operations share one snapshot; no global workspace scan. */
async function readIndexedReviews(
  db: Database,
  keys: string[],
  retainedId?: string,
  reader?: RampFormat
): Promise<unknown[]> {
  const tx = db.transaction([VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE], 'readonly');
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    const store = tx.objectStore(VIDEO_WORKSPACES_STORE);
    const reads = keys.map((key) => store.index(USAGE_REFERENCE_INDEX).getAll(key));
    if (retainedId)
      reads.push(store.index(ROW_REFERENCE_INDEX).getAll(rowReferenceKey('media', retainedId)));
    const heads = new Map<string, unknown>();
    for (const head of (await Promise.all(reads)).flat()) {
      if (isRecord(head) && typeof head['aggregateId'] === 'string')
        heads.set(head['aggregateId'], head);
    }
    return Promise.all(
      [...heads.values()].map((head) => materializeWorkspaceHead(tx, head, reader))
    );
  });
}
