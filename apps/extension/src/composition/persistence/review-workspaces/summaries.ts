import { z } from 'zod';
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
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { isRampStorageVersion, type VideoWorkspaceProject } from './contracts';
import { USAGE_REFERENCE_INDEX, usageReferenceKey } from '../media-library/usage-index-keys';

const identity = z.string().min(1).max(256);
const sequenceSummary = z.strictObject({
  duration: z.number().nonnegative(),
  media: z
    .array(
      z
        .strictObject({
          mediaId: identity,
          assetId: identity,
          clips: z.int().nonnegative(),
          sounds: z.int().nonnegative(),
        })
        .refine((item) => item.clips + item.sounds > 0)
    )
    .refine((items) => new Set(items.map((item) => item.mediaId)).size === items.length),
});

export interface VideoWorkspaceSummary {
  aggregateId: string;
  sourceMediaId?: string;
  placements?: readonly { mediaId: string; clips: number; sounds: number; filename?: string }[];
  /** An independently saved original can start a separate project after a version refusal. */
  legacyOriginalId?: string;
  name: string;
  lifecycle: VideoWorkspaceProject['lifecycle'];
  createdAt: number;
  updatedAt: number;
  revision: number;
  generation?: string;
  hasRampFormat?: true;
  source: ReviewSource | null;
  unavailableReason:
    | 'invalid-workspace'
    | 'missing-source'
    | 'changed-source'
    | 'unsupported-version'
    | null;
}

type Transaction = ReturnType<Awaited<ReturnType<typeof initDB>>['transaction']>;
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function summaryHistoryCount(raw: Record<string, unknown>): number | null {
  const version = raw['formatVersion'];
  if (!('historyLength' in raw)) {
    return !('historyStart' in raw) && Array.isArray(raw['history']) ? raw['history'].length : null;
  }
  if (
    ['history', 'advanced', 'effectSnapshots', 'baseline', 'document'].some((key) => key in raw) ||
    (version === 6 || version === 7 || version === 8 || isRampStorageVersion(version)
      ? !parseWorkspaceUiState(raw['ui'])
      : 'ui' in raw) ||
    (version === 7 || version === 8 || isRampStorageVersion(version)
      ? typeof raw['hasEffectSnapshotsRow'] !== 'boolean'
      : 'hasEffectSnapshotsRow' in raw)
  )
    return null;
  const count = raw['historyLength'];
  const complete = version === 3 || (typeof version === 'number' && version >= 5);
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
  project: VideoWorkspaceProject | null,
  reader?: RampFormat
): boolean {
  const version = raw['formatVersion'];
  const physical = 'historyLength' in raw;
  const versions = physical ? [2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4];
  if (isRampStorageVersion(version)) {
    if (
      !physical ||
      reader !== readSpeedRamps ||
      (version === 9 && 'sequenceSummary' in raw) ||
      (raw['generation'] !== undefined && !identity.safeParse(raw['generation']).success)
    )
      return false;
  } else if (typeof version !== 'number' || !versions.includes(version)) return false;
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

function isSequenceHead(version: unknown, reader?: RampFormat) {
  return version === 8 || (version === 10 && reader === readSpeedRamps);
}

async function summarizeHead(
  tx: Transaction,
  raw: unknown,
  reader?: RampFormat
): Promise<VideoWorkspaceSummary | null> {
  if (
    !isRecord(raw) ||
    typeof raw['aggregateId'] !== 'string' ||
    !raw['aggregateId'] ||
    raw['aggregateId'].length > 256
  )
    return null;
  const aggregateId = raw['aggregateId'];
  const montage = isSequenceHead(raw['formatVersion'], reader);
  const summary = montage ? sequenceSummary.safeParse(raw['sequenceSummary']).data : undefined;
  const origin = typeof raw['sourceMediaId'] === 'string' ? raw['sourceMediaId'] : undefined;
  const entries = summary?.media ?? [
    { mediaId: origin ?? aggregateId, assetId: raw['sourceAssetId'] },
  ];
  const checked = await Promise.all(
    entries.map(async (entry) => {
      const media = parseMediaLibraryEntry(
        await tx.objectStore(MEDIA_LIBRARY_STORE).get(entry.mediaId)
      );
      const owner = media ? await readSummarySource(tx, media.source) : null;
      const microphone =
        montage &&
        media?.source.kind === 'recording' &&
        media.recordingGroup?.role === 'microphone' &&
        media.mimeType.startsWith('audio/webm');
      const reason =
        (!microphone && !media?.mimeType.startsWith('video/')) || !owner
          ? ('missing-source' as const)
          : owner.assetId !== entry.assetId
            ? ('changed-source' as const)
            : null;
      return { media, reason };
    })
  );
  const project = parseWorkspaceProject(raw['project']);
  const mediaId = montage
    ? (summary?.media.find((entry) => entry.clips > 0)?.mediaId ??
      checked.find((item) => item.media && item.media.recordingGroup?.role !== 'microphone')?.media
        ?.id ??
      summary?.media[0]?.mediaId)
    : origin;
  const source = parseReviewSource(raw['source']);
  const createdAt = timestamp(raw['createdAt']) ? raw['createdAt'] : 0;
  const updatedAt = timestamp(raw['updatedAt']) ? raw['updatedAt'] : createdAt;
  const revision =
    typeof raw['revision'] === 'number' &&
    Number.isSafeInteger(raw['revision']) &&
    raw['revision'] > 0
      ? raw['revision']
      : 0;
  const validEnvelope = isSummaryEnvelope(raw, project, reader) && (!montage || !!summary);
  const reason =
    !validEnvelope || !source
      ? 'invalid-workspace'
      : (checked.find((item) => item.reason)?.reason ?? (montage ? null : 'unsupported-version'));
  const original = checked[0]?.media;
  return {
    aggregateId,
    ...(mediaId ? { sourceMediaId: mediaId } : {}),
    ...(summary
      ? {
          placements: summary.media.map(({ mediaId, clips, sounds }, index) => {
            const { media, reason } = checked[index]!;
            return {
              mediaId,
              clips,
              sounds,
              ...(media && !reason ? { filename: media.filename } : {}),
            };
          }),
        }
      : {}),
    ...(reason === 'unsupported-version' &&
    !isRampStorageVersion(raw['formatVersion']) &&
    original &&
    original.savedIndependently !== false &&
    original.lifecycle?.trashedAt === undefined &&
    (!original.recordingGroup || original.recordingGroup.role === 'display')
      ? { legacyOriginalId: original.id }
      : {}),
    name: project?.name ?? checked[0]?.media?.filename ?? aggregateId,
    lifecycle: project?.lifecycle ?? { storageClass: 'library', savedAt: createdAt, updatedAt },
    createdAt,
    updatedAt,
    revision,
    ...(validEnvelope && isRampStorageVersion(raw['formatVersion'])
      ? { hasRampFormat: true as const }
      : {}),
    ...(typeof raw['generation'] === 'string' ? { generation: raw['generation'] } : {}),
    source: source && summary ? { ...source, duration: summary.duration } : source,
    unavailableReason: reason,
  };
}

/** Read project metadata and source locators without history, bytes, recovery or mutation. */
export async function listVideoWorkspaceSummaries(
  ids?: readonly string[],
  reader: RampFormat = readSpeedRamps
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
    const summaries = await Promise.all(heads.map((head) => summarizeHead(tx, head, reader)));
    return summaries.filter((summary) => summary !== null);
  });
}

/** Read only trashed Quick Edit project summaries via the sparse project.lifecycle.trashedAt index. */
export async function listTrashedVideoWorkspaceSummaries(
  options: { maxTrashedAt?: number; signal?: AbortSignal } = {},
  reader: RampFormat = readSpeedRamps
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
    const summarized = await Promise.all(heads.map((head) => summarizeHead(tx, head, reader)));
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

/** Finds saved, active projects with an active placement of the selected original. */
export async function listVideoProjectsForEditing(
  mediaId: string,
  reader: RampFormat = readSpeedRamps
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
      (isSequenceHead(row['formatVersion'], reader)
        ? sequenceSummary
            .safeParse(row['sequenceSummary'])
            .data?.media.some((item) => item.mediaId === mediaId)
        : (row['sourceMediaId'] ?? row['aggregateId']) === mediaId)
    )
      primary.set(row['aggregateId'], row);
  }
  const summaries = await Promise.all(
    [...primary.values()].map((row) => summarizeHead(tx, row, reader))
  );
  await tx.done;
  return summaries
    .filter((project): project is VideoWorkspaceSummary =>
      Boolean(project && !project.unavailableReason && project.lifecycle.trashedAt === undefined)
    )
    .sort((first, second) => second.updatedAt - first.updatedAt);
}
import { readUntilIndexedDbTransactionEnds } from '../infrastructure/indexed-db/transaction';
import { getTrashIndexRange } from '../infrastructure/indexed-db/read-primitives';
