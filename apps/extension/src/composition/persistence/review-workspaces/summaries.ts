import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseReviewSource } from '../../../features/video/review/validation';
import type { ReviewSource } from '../../../features/video/review/types';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  TRASHED_AT_INDEX,
} from '../infrastructure/indexed-db/core';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { parseProjectAssetEntry, parseProjectExportEntry } from '../projects/read-guards';
import { parseWorkspaceProject } from './project-metadata';
import { parseWorkspaceUiState } from './storage-format';
import type { VideoWorkspaceProject } from './contracts';
import { USAGE_REFERENCE_INDEX, usageReferenceKey } from '../media-library/usage-index-keys';

export interface VideoWorkspaceSummary {
  aggregateId: string;
  sourceMediaId?: string;
  name: string;
  lifecycle: VideoWorkspaceProject['lifecycle'];
  createdAt: number;
  updatedAt: number;
  revision: number;
  source: ReviewSource | null;
  unavailableReason: 'invalid-workspace' | 'missing-source' | 'changed-source' | null;
}

type Transaction = ReturnType<Awaited<ReturnType<typeof initDB>>['transaction']>;
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function summaryHistoryCount(raw: Record<string, unknown>): number | null {
  if (!('historyLength' in raw)) {
    return !('historyStart' in raw) && Array.isArray(raw['history']) ? raw['history'].length : null;
  }
  if (
    ['history', 'advanced', 'effectSnapshots', 'baseline', 'document'].some((key) => key in raw) ||
    (raw['formatVersion'] === 6 || raw['formatVersion'] === 7
      ? !parseWorkspaceUiState(raw['ui'])
      : 'ui' in raw) ||
    (raw['formatVersion'] === 7
      ? typeof raw['hasEffectSnapshotsRow'] !== 'boolean'
      : 'hasEffectSnapshotsRow' in raw)
  )
    return null;
  const count = raw['historyLength'];
  const complete =
    raw['formatVersion'] === 3 ||
    raw['formatVersion'] === 5 ||
    raw['formatVersion'] === 6 ||
    raw['formatVersion'] === 7;
  const start = complete ? raw['historyStart'] : 0;
  return typeof count === 'number' &&
    Number.isSafeInteger(count) &&
    count >= 0 &&
    typeof start === 'number' &&
    Number.isSafeInteger(start) &&
    start >= 0 &&
    Number.isSafeInteger(start + count)
    ? count
    : null;
}

function isSummaryEnvelope(
  raw: Record<string, unknown>,
  project: VideoWorkspaceProject | null
): boolean {
  const version = raw['formatVersion'];
  const physical = 'historyLength' in raw;
  const versions = physical ? [2, 3, 4, 5, 6, 7] : [1, 2, 3, 4];
  if (typeof version !== 'number' || !versions.includes(version)) return false;
  const requiresProject = physical ? version >= 4 : version >= 3;
  if (requiresProject ? !project : 'project' in raw) return false;
  const count = summaryHistoryCount(raw);
  const cursor = raw['cursor'];
  const revision = raw['revision'];
  return (
    typeof count === 'number' &&
    Number.isSafeInteger(count) &&
    count >= 0 &&
    typeof cursor === 'number' &&
    Number.isSafeInteger(cursor) &&
    cursor >= 0 &&
    cursor <= count &&
    typeof revision === 'number' &&
    Number.isSafeInteger(revision) &&
    revision > 0 &&
    timestamp(raw['createdAt']) &&
    timestamp(raw['updatedAt']) &&
    raw['updatedAt'] >= raw['createdAt'] &&
    (raw['sourceMediaId'] === undefined ||
      (typeof raw['sourceMediaId'] === 'string' &&
        raw['sourceMediaId'].length > 0 &&
        raw['sourceMediaId'].length <= 256)) &&
    typeof raw['sourceAssetId'] === 'string' &&
    raw['sourceAssetId'].length > 0 &&
    raw['sourceAssetId'].length <= 256
  );
}

async function readSummarySource(
  tx: Transaction,
  source: import('../media-library/contracts').MediaAssetSource
) {
  switch (source.kind) {
    case 'recording':
      return parseRecordingEntry(await tx.objectStore(STORE_NAME).get(source.recordingId));
    case 'project-asset':
      return parseProjectAssetEntry(
        await tx.objectStore(PROJECT_ASSETS_STORE).get(source.projectAssetId)
      );
    case 'project-export':
      return parseProjectExportEntry(
        await tx.objectStore(PROJECT_EXPORTS_STORE).get(source.exportId)
      );
    case 'screenshot':
    case 'stored-asset':
    case 'web-snapshot':
      return null;
  }
}

async function summarizeHead(tx: Transaction, raw: unknown): Promise<VideoWorkspaceSummary | null> {
  if (
    !isRecord(raw) ||
    typeof raw['aggregateId'] !== 'string' ||
    !raw['aggregateId'] ||
    raw['aggregateId'].length > 256
  )
    return null;
  const aggregateId = raw['aggregateId'];
  const media = parseMediaLibraryEntry(
    await tx
      .objectStore(MEDIA_LIBRARY_STORE)
      .get(typeof raw['sourceMediaId'] === 'string' ? raw['sourceMediaId'] : aggregateId)
  );
  const project = parseWorkspaceProject(raw['project']);
  const source = parseReviewSource(raw['source']);
  const createdAt = timestamp(raw['createdAt']) ? raw['createdAt'] : 0;
  const updatedAt = timestamp(raw['updatedAt']) ? raw['updatedAt'] : createdAt;
  const revision =
    typeof raw['revision'] === 'number' &&
    Number.isSafeInteger(raw['revision']) &&
    raw['revision'] > 0
      ? raw['revision']
      : 0;
  const validEnvelope = isSummaryEnvelope(raw, project);
  const sourceRow = media ? await readSummarySource(tx, media.source) : null;
  return {
    aggregateId,
    ...(typeof raw['sourceMediaId'] === 'string' ? { sourceMediaId: raw['sourceMediaId'] } : {}),
    name: project?.name ?? media?.filename ?? aggregateId,
    lifecycle: project?.lifecycle ?? { storageClass: 'library', savedAt: createdAt, updatedAt },
    createdAt,
    updatedAt,
    revision,
    source,
    unavailableReason:
      !validEnvelope || !source
        ? 'invalid-workspace'
        : !media || !media.mimeType.startsWith('video/') || !sourceRow
          ? 'missing-source'
          : sourceRow.assetId !== raw['sourceAssetId']
            ? 'changed-source'
            : null,
  };
}

/** Read project metadata and source locators without history, bytes, recovery or mutation. */
export async function listVideoWorkspaceSummaries(
  ids?: readonly string[]
): Promise<VideoWorkspaceSummary[]> {
  const db = await initDB();
  const tx = db.transaction(
    [
      VIDEO_WORKSPACES_STORE,
      MEDIA_LIBRARY_STORE,
      STORE_NAME,
      PROJECT_ASSETS_STORE,
      PROJECT_EXPORTS_STORE,
    ],
    'readonly'
  );
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    const store = tx.objectStore(VIDEO_WORKSPACES_STORE);
    const heads = ids
      ? await Promise.all([...new Set(ids)].map((id) => store.get(id)))
      : await store.getAll();
    const summaries = await Promise.all(heads.map((head) => summarizeHead(tx, head)));
    return summaries.filter((summary) => summary !== null);
  });
}

/** Read only trashed Quick Edit project summaries via the sparse project.lifecycle.trashedAt index. */
export async function listTrashedVideoWorkspaceSummaries(
  options: { maxTrashedAt?: number; signal?: AbortSignal } = {}
): Promise<VideoWorkspaceSummary[]> {
  options.signal?.throwIfAborted();
  const range = getTrashIndexRange(options.maxTrashedAt);
  if (!range) return [];
  const db = await initDB();
  options.signal?.throwIfAborted();
  const tx = db.transaction(
    [
      VIDEO_WORKSPACES_STORE,
      MEDIA_LIBRARY_STORE,
      STORE_NAME,
      PROJECT_ASSETS_STORE,
      PROJECT_EXPORTS_STORE,
    ],
    'readonly'
  );
  const summaries = await readUntilIndexedDbTransactionEnds(tx, async () => {
    const heads = await tx
      .objectStore(VIDEO_WORKSPACES_STORE)
      .index(TRASHED_AT_INDEX)
      .getAll(range);
    options.signal?.throwIfAborted();
    const summarized = await Promise.all(heads.map((head) => summarizeHead(tx, head)));
    return summarized.filter((summary): summary is VideoWorkspaceSummary => {
      const trashedAt = summary?.lifecycle.trashedAt;
      return (
        summary !== null &&
        summary.unavailableReason !== 'invalid-workspace' &&
        trashedAt !== undefined &&
        (options.maxTrashedAt === undefined || trashedAt <= options.maxTrashedAt)
      );
    });
  });
  options.signal?.throwIfAborted();
  return summaries;
}

/** Finds saved, active projects whose main source is the original selected in Gallery. */
export async function listVideoProjectsForEditing(
  mediaId: string
): Promise<VideoWorkspaceSummary[]> {
  const db = await initDB();
  const tx = db.transaction(
    [
      VIDEO_WORKSPACES_STORE,
      MEDIA_LIBRARY_STORE,
      STORE_NAME,
      PROJECT_ASSETS_STORE,
      PROJECT_EXPORTS_STORE,
    ],
    'readonly'
  );
  const workspaces = tx.objectStore(VIDEO_WORKSPACES_STORE);
  const legacyRead: Promise<unknown> = workspaces.get(mediaId);
  const linkedRead: Promise<unknown[]> = workspaces
    .index(USAGE_REFERENCE_INDEX)
    .getAll(usageReferenceKey('library-asset', mediaId));
  const [legacy, linked] = await Promise.all([legacyRead, linkedRead]);
  const primary = new Map<string, unknown>();
  for (const row of [legacy, ...linked]) {
    if (
      isRecord(row) &&
      typeof row['aggregateId'] === 'string' &&
      (row['sourceMediaId'] ?? row['aggregateId']) === mediaId
    )
      primary.set(row['aggregateId'], row);
  }
  const summaries = await Promise.all([...primary.values()].map((row) => summarizeHead(tx, row)));
  await tx.done;
  return summaries
    .filter((project): project is VideoWorkspaceSummary =>
      Boolean(project && !project.unavailableReason && project.lifecycle.trashedAt === undefined)
    )
    .sort((first, second) => second.updatedAt - first.updatedAt);
}
import { readUntilIndexedDbTransactionEnds } from '../infrastructure/indexed-db/transaction';
import { getTrashIndexRange } from '../infrastructure/indexed-db/read-primitives';
