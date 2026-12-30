import type { QuickEditAdvancedContent } from '../../../features/video/review/advanced/types';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import { sameReviewValue } from '../../../features/video/review/history-value';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  matchesSequenceOriginal,
  retainedSequenceSources,
  sequenceCarrier,
  type SequenceOriginal,
} from './sequence-sources';
import { readWorkspaceStorage, type WorkspaceStorageReadTransaction } from './storage';
import { materializeAndInspectWorkspaceStorage } from './storage-format';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  isRampStorageVersion,
  type RampWorkspace,
  type RampWorkspaceSnapshot,
  type VideoWorkspace,
  type VideoWorkspaceDraft,
  type VideoWorkspaceSnapshot,
} from './contracts';
import {
  inspectVideoWorkspace,
  parseVideoWorkspace,
  parseRetainedVideoWorkspaceDraft,
} from './parser';
import {
  assertPortableReviewAssetRefs,
  decodePortableReviewAssetRefs,
  encodePortableReviewAssetRefs,
  remapReviewAssetReferences,
} from './asset-refs';

export type ArchiveSnapshot = VideoWorkspaceSnapshot | RampWorkspaceSnapshot;
export function isRampSnapshot(snapshot: ArchiveSnapshot): snapshot is RampWorkspaceSnapshot {
  return snapshot.workspace.formatVersion === 6 || snapshot.workspace.formatVersion === 7;
}

/** One full read for inventory and restore conflict admission, in the caller's transaction. */
export async function readArchiveSnapshot(
  tx: WorkspaceStorageReadTransaction,
  id: string,
  reader?: RampFormat
): Promise<ArchiveSnapshot | null> {
  const [stored, rawDraft] = await Promise.all([
    readWorkspaceStorage(tx, id),
    tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(id),
  ]);
  if (stored.head === undefined && !stored.rows.length && rawDraft === undefined) return null;
  const snapshot = <W extends Workspace>(workspace: W | null | undefined) => {
    if (!workspace || workspace.aggregateId !== id)
      throw new Error('Quick project changed before backup.');
    const draft =
      rawDraft === undefined ? null : parseRetainedVideoWorkspaceDraft(rawDraft, workspace);
    if (rawDraft !== undefined && draft?.aggregateId !== id)
      throw new Error('Quick project changed before backup.');
    return { workspace, draft };
  };
  if (
    reader === readSpeedRamps &&
    isRecord(stored.head) &&
    isRampStorageVersion(stored.head['formatVersion'])
  ) {
    const { inspected } = materializeAndInspectWorkspaceStorage(stored.head, stored.rows, reader);
    return snapshot(inspected?.workspace);
  }
  return snapshot(parseVideoWorkspace(stored.logical));
}

type Workspace = VideoWorkspace | RampWorkspace;
type Reader<W extends Workspace> = (value: unknown) => W | null;
type PortableWorkspace<W extends Workspace> = Omit<
  W,
  'sourceAssetId' | 'typing' | 'sourceMediaId' | 'generation'
>;

function portableFields<W extends Workspace>(workspace: W): PortableWorkspace<W> {
  const {
    sourceAssetId: _localId,
    typing: _typing,
    sourceMediaId: _mediaId,
    generation: _generation,
    ...portable
  } = workspace;
  return portable;
}

interface PortableReview<W extends Workspace> {
  workspace: PortableWorkspace<W>;
  draft: VideoWorkspaceDraft | null;
  primaryMediaId?: string;
}

/** Portable review includes all history and field recovery, but no local OPFS identity. */
export type PortableVideoReview = PortableReview<VideoWorkspace>;

/** Only explicitly admitted linked Library projects may use this family. */
export type PortableRampReview = PortableReview<RampWorkspace>;

export function isPortableRampReview(
  value: PortableVideoReview | PortableRampReview
): value is PortableRampReview {
  return value.workspace.formatVersion === 6 || value.workspace.formatVersion === 7;
}

export function parsePortableRampReview(
  value: unknown,
  aggregateId: string,
  reader: RampFormat
): PortableRampReview {
  if (reader !== readSpeedRamps) throw new Error('Unsupported review format.');
  return parsePortableVideoReviewShape(value, aggregateId, false, readRampWorkspace);
}

export interface RestoredSequenceSource {
  mediaId: string;
  assetId: string;
  recordingId?: string;
  groupId?: string;
}

/** Project image references have a separate map. One physical file can have several media owners. */
function mapSources<T extends PortableWorkspace<Workspace>>(
  workspace: T,
  map: (source: SequenceSource) => SequenceSource
): T {
  const baseline = workspace.baseline;
  const sequence = baseline?.sequence;
  if (!baseline || !sequence) throw new Error('Review sequence is unavailable.');
  return {
    ...workspace,
    baseline: { ...baseline, sequence: { ...sequence, sources: sequence.sources.map(map) } },
    history: workspace.history.map((operation) => {
      if (operation.target !== 'sequence' || !operation.change.sources) return operation;
      const { sources } = operation.change;
      return {
        ...operation,
        change: {
          ...operation.change,
          sources: { ...sources, before: sources.before.map(map), after: sources.after.map(map) },
        },
      };
    }),
  };
}

function portableSequence<T extends PortableWorkspace<Workspace>>(
  workspace: T
): { workspace: T; primaryMediaId?: string } {
  if (workspace.formatVersion !== 5 && workspace.formatVersion !== 7) return { workspace };
  const carrier = sequenceCarrier(workspace);
  if (!carrier?.mediaId) throw new Error('Review carrier is unavailable.');
  return {
    primaryMediaId: carrier.mediaId,
    workspace: mapSources(workspace, (source) => {
      if (!source.mediaId) throw new Error('Review media is unavailable.');
      return { ...source, assetId: source.mediaId };
    }),
  };
}

/** Validates portable state and its association before archive publication. */
export function parsePortableVideoReview(value: unknown, aggregateId: string): PortableVideoReview {
  return parsePortableVideoReviewShape(value, aggregateId, false, parseVideoWorkspace);
}

function parsePortableVideoReviewShape<W extends Workspace>(
  value: unknown,
  aggregateId: string,
  allowLocalAssetIds: boolean,
  read: Reader<W>
): PortableReview<W> {
  if (
    !isRecord(value) ||
    !isRecord(value['workspace']) ||
    'sourceAssetId' in value['workspace'] ||
    'typing' in value['workspace'] ||
    'sourceMediaId' in value['workspace'] ||
    'generation' in value['workspace']
  ) {
    throw new Error('Portable video review is invalid.');
  }
  if (!allowLocalAssetIds) assertPortableReviewAssetRefs(value['workspace']);
  const workspace = read({
    ...(decodePortableReviewAssetRefs(value['workspace']) as Record<string, unknown>),
    sourceAssetId: 'portable',
  });
  const draft =
    value['draft'] === null ? null : parseRetainedVideoWorkspaceDraft(value['draft'], workspace);
  if (
    !workspace ||
    workspace.aggregateId !== aggregateId ||
    (value['draft'] !== null && (!draft || draft.aggregateId !== aggregateId))
  ) {
    throw new Error('Portable video review association is invalid.');
  }
  const primaryMediaId = value['primaryMediaId'];
  if (workspace.formatVersion === 5 || workspace.formatVersion === 7) {
    if (
      typeof primaryMediaId !== 'string' ||
      primaryMediaId !== sequenceCarrier(workspace)?.mediaId ||
      retainedSequenceSources(workspace).some((item) => item.assetId !== item.mediaId)
    )
      throw new Error('Portable sequence references are invalid.');
  } else if (primaryMediaId !== undefined) throw new Error('Unexpected review source table.');
  return {
    workspace: portableFields(workspace),
    draft,
    ...(typeof primaryMediaId === 'string' ? { primaryMediaId } : {}),
  };
}

/** Snapshot reader supplied by the canonical database owner. */
export interface VideoReviewBackupDatabase {
  /** A sync capture already contains the logical review and has no physical history rows. */
  readonly frozenReview?: VideoWorkspaceSnapshot;
  transaction(
    stores: string[],
    mode: 'readonly'
  ): WorkspaceStorageReadTransaction & { done: Promise<unknown> };
}

async function readSidecars(
  db: VideoReviewBackupDatabase,
  id: string
): Promise<[unknown, unknown]> {
  const frozen = db.frozenReview;
  if (frozen && frozen.workspace.aggregateId === id)
    return [frozen.workspace, frozen.draft ?? undefined];
  const tx = db.transaction(
    [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    'readonly'
  );
  const [raw, draft] = await Promise.all([
    readWorkspaceStorage(tx, id).then((stored) => stored.logical),
    tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(id),
  ]);
  await tx.done;
  return [raw, draft];
}

/** Reads both authoritative sidecars, refusing corrupt or stale-source backups. */
export async function readVideoReviewForBackup(args: {
  db: VideoReviewBackupDatabase;
  aggregateId: string;
  sourceAssetId: string;
  expectedSnapshot?: VideoWorkspaceSnapshot | undefined;
}): Promise<PortableVideoReview | undefined> {
  const [raw, rawDraft] = await readSidecars(args.db, args.aggregateId);
  if (raw === undefined && rawDraft === undefined && !args.expectedSnapshot) return undefined;
  return prepareBackup(raw, rawDraft, args, parseVideoWorkspace);
}

function prepareBackup<W extends Workspace>(
  raw: unknown,
  rawDraft: unknown,
  args: {
    aggregateId: string;
    sourceAssetId: string;
    expectedSnapshot?: { workspace: W; draft: VideoWorkspaceDraft | null } | undefined;
  },
  read: Reader<W>
): PortableReview<W> {
  const workspace = read(raw);
  if (
    !workspace ||
    (workspace.formatVersion === 5 || workspace.formatVersion === 7
      ? sequenceCarrier(workspace)?.assetId
      : workspace.sourceAssetId) !== args.sourceAssetId
  ) {
    throw new Error('Video review source is missing or changed.');
  }
  const portable = portableFields(workspace);
  const result = parsePortableVideoReviewShape(
    { ...portableSequence(portable), draft: rawDraft === undefined ? null : rawDraft },
    args.aggregateId,
    true,
    read
  );
  if (args.expectedSnapshot) {
    const expectedWorkspace = args.expectedSnapshot.workspace;
    const expected = parsePortableVideoReviewShape(
      {
        ...portableSequence(portableFields(expectedWorkspace)),
        draft: args.expectedSnapshot.draft,
      },
      args.aggregateId,
      true,
      read
    );
    if (
      expectedWorkspace.sourceAssetId !== workspace.sourceAssetId ||
      !sameReviewValue(
        retainedSequenceSources(workspace),
        retainedSequenceSources(expectedWorkspace)
      ) ||
      workspace.generation !== expectedWorkspace.generation ||
      JSON.stringify(result) !== JSON.stringify(expected)
    )
      throw new Error('Video review changed before backup. Retry the backup.');
  }
  return result;
}

/** Recording aliases change only source bindings; history identities and authored values remain intact. */
export function remapVideoReviewRecordingSource(
  review: PortableVideoReview,
  sourceRecordingId: string,
  targetRecordingId: string
): PortableVideoReview {
  return remapRecordingBindings(review, new Map([[sourceRecordingId, targetRecordingId]]));
}

function remapRecordingBindings<W extends Workspace>(
  review: PortableReview<W>,
  targets: ReadonlyMap<string, string>
): PortableReview<W> {
  const version = review.workspace.formatVersion;
  const requireAliases = version === 6 || version === 7;
  const content = <T extends QuickEditAdvancedContent>(value: T): T => {
    if (!value.cursorFocusPath) return value;
    return {
      ...value,
      cursorFocusPath: {
        ...value.cursorFocusPath,
        segments: value.cursorFocusPath.segments.map((segment) => {
          const { binding } = segment;
          if (binding.kind !== 'recording-source') return { ...segment };
          const recordingId = targets.get(binding.recordingId);
          if (recordingId === undefined) {
            if (requireAliases) throw new Error('Review recording alias is missing.');
            return { ...segment };
          }
          return { ...segment, binding: { ...binding, recordingId } };
        }),
      },
    };
  };
  const workspace = review.workspace;
  return {
    ...review,
    workspace: {
      ...workspace,
      advanced: content(workspace.advanced),
      ...(workspace.baseline
        ? {
            baseline: {
              ...workspace.baseline,
              advancedContent: content(workspace.baseline.advancedContent),
            },
          }
        : {}),
      history: workspace.history.map((operation) =>
        operation.target === 'sequence' && operation.content
          ? {
              ...operation,
              content: {
                before: content(operation.content.before),
                after: content(operation.content.after),
              },
            }
          : operation.target === 'advancedContent' ||
              operation.target === 'timelineDeleteBatch' ||
              operation.target === 'timelineInsertBatch'
            ? { ...operation, before: content(operation.before), after: content(operation.after) }
            : operation
      ),
    },
  };
}

interface RestoreTarget {
  sourceAggregateId: string;
  targetAggregateId: string;
  sourceAssetId: string;
  /** Restored project-asset id map for review audio and image references. */
  assetIdMap?: ReadonlyMap<string, string>;
  recordingIdMap?: ReadonlyMap<string, string>;
}

interface RestoreSources extends RestoreTarget {
  sequenceSources?: ReadonlyMap<string, RestoredSequenceSource>;
}

/** Rebinds a verified portable review to the restored video and its new local byte object. */
export function prepareVideoReviewRestore(
  args: RestoreSources & { review: PortableVideoReview }
): VideoWorkspaceSnapshot {
  const review = parsePortableVideoReviewShape(
    args.review,
    args.sourceAggregateId,
    true,
    parseVideoWorkspace
  );
  const snapshot = restoreReview(review, args, parseVideoWorkspace);
  return remapReviewAssetReferences(snapshot, args.assetIdMap ?? new Map());
}

function restoreReview<W extends Workspace>(
  review: PortableReview<W>,
  args: RestoreSources,
  read: Reader<W>
) {
  const recordings = new Map(args.recordingIdMap);
  let sourceMediaId: string | undefined;
  const { baseline, history, formatVersion } = review.workspace;
  if (formatVersion === 5 || formatVersion === 7) {
    if (!baseline?.sequence) throw new Error('Review sequence is unavailable.');
    const retained = retainedSequenceSources({ baseline, history, formatVersion });
    const sources = args.sequenceSources;
    const primary = review.primaryMediaId && sources?.get(review.primaryMediaId);
    if (
      !sources ||
      !primary ||
      primary.assetId !== args.sourceAssetId ||
      new Set(retained.map((source) => source.mediaId)).size !== sources.size ||
      new Set([...sources.values()].map((item) => item.mediaId)).size !== sources.size
    )
      throw new Error('Restored sequence source inventory is invalid.');
    sourceMediaId = primary.mediaId;
    const groups = new Map<string, string>();
    for (const [sourceId, target] of sources) {
      if (sourceId.startsWith('recording:')) {
        const id = sourceId.slice('recording:'.length);
        if (
          !target.recordingId ||
          target.mediaId !== 'recording:' + target.recordingId ||
          (recordings.has(id) && target.recordingId !== recordings.get(id))
        )
          throw new Error('Restored recording source is inconsistent.');
        recordings.set(id, target.recordingId);
      }
    }
    review = {
      ...review,
      workspace: mapSources(review.workspace, (source) => {
        const target = source.mediaId ? sources.get(source.mediaId) : undefined;
        if (!target?.mediaId || !target.assetId)
          throw new Error('Restored sequence source is unresolved.');
        const recording = source.recording;
        const item = { ...source, mediaId: target.mediaId, assetId: target.assetId };
        if (!recording) return item;
        if (formatVersion === 7 && source.mediaId !== 'recording:' + recording.id)
          throw new Error('Portable recording identity is inconsistent.');
        if (!target.recordingId || !target.groupId)
          throw new Error('Restored recording group is unresolved.');
        if (groups.has(recording.groupId) && groups.get(recording.groupId) !== target.groupId)
          throw new Error('Restored recording group is inconsistent.');
        groups.set(recording.groupId, target.groupId);
        return {
          ...item,
          recording: { ...recording, id: target.recordingId, groupId: target.groupId },
        };
      }),
    };
    if (formatVersion === 7 && new Set(groups.values()).size !== groups.size)
      throw new Error('Restored recording groups overlap.');
  }
  if (recordings.size || formatVersion === 6 || formatVersion === 7)
    review = remapRecordingBindings(review, recordings);
  const workspace = read({
    ...review.workspace,
    aggregateId: args.targetAggregateId,
    sourceAssetId: args.sourceAssetId,
    ...(sourceMediaId ? { sourceMediaId } : {}),
  });
  if (!workspace) throw new Error('Restored video review is invalid.');
  return {
    workspace,
    draft: review.draft ? { ...review.draft, aggregateId: args.targetAggregateId } : null,
  };
}

type Originals = ReadonlyMap<string, SequenceOriginal>;

function readRampWorkspace(value: unknown) {
  return inspectVideoWorkspace(value, readSpeedRamps).workspace;
}

function checkOriginals(workspace: RampWorkspace, originals: Originals | undefined) {
  const sources = retainedSequenceSources(workspace);
  if (new Set(sources.map((source) => source.mediaId)).size !== (originals?.size ?? 0))
    throw new Error('Review original inventory is inconsistent.');
  for (const source of sources) {
    const original = source.mediaId && originals?.get(source.mediaId);
    if (!original || !matchesSequenceOriginal(source, original))
      throw new Error('Review original changed.');
  }
}

/** Full wire transfer. Only the linked archive owner can supply every original. */
export function preparePortableRampReview(args: {
  snapshot: RampWorkspaceSnapshot;
  expectedSnapshot: RampWorkspaceSnapshot;
  aggregateId: string;
  sourceAssetId: string;
  originals?: Originals;
}): PortableRampReview {
  const expected = readRampWorkspace(args.expectedSnapshot.workspace);
  if (!expected || args.snapshot.workspace.sourceMediaId !== expected.sourceMediaId)
    throw new Error('Video review changed before backup. Retry the backup.');
  checkOriginals(expected, args.originals);
  const review = prepareBackup(
    args.snapshot.workspace,
    args.snapshot.draft,
    { ...args, expectedSnapshot: { workspace: expected, draft: args.expectedSnapshot.draft } },
    readRampWorkspace
  );
  const encoded = encodePortableReviewAssetRefs(review);
  assertPortableReviewAssetRefs(encoded.workspace);
  return encoded;
}

/** Restore in memory from wire data and independently supplied destination originals. */
export function prepareRampReviewRestore(
  args: RestoreTarget & { review: unknown; originals?: Originals }
): RampWorkspaceSnapshot {
  const review = parsePortableVideoReviewShape(
    args.review,
    args.sourceAggregateId,
    false,
    readRampWorkspace
  );
  const sequenceSources = new Map<string, RestoredSequenceSource>();
  const restored = new Map<string, SequenceOriginal>();
  for (const [sourceId, original] of args.originals ?? []) {
    const { media, ref } = original;
    // The wire prefix is "export:" for a project-export. The catalogue owner is checked below.
    const prefix = media.id.slice(0, media.id.indexOf(':') + 1);
    if (!prefix || !sourceId.startsWith(prefix) || sourceId.length === prefix.length)
      throw new Error('Restored review original has a different owner.');
    sequenceSources.set(sourceId, {
      mediaId: media.id,
      assetId: ref.assetId,
      ...(media.source.kind === 'recording' ? { recordingId: media.source.recordingId } : {}),
      ...(media.recordingGroup ? { groupId: media.recordingGroup.groupId } : {}),
    });
    restored.set(media.id, original);
  }
  const rebound = restoreReview(review, { ...args, sequenceSources }, readRampWorkspace);
  checkOriginals(rebound.workspace, restored);
  const snapshot = remapReviewAssetReferences(rebound, args.assetIdMap ?? new Map());
  const workspace = readRampWorkspace(snapshot.workspace);
  if (!workspace) throw new Error('Restored video review is invalid.');
  return { workspace, draft: snapshot.draft };
}

/** Must be called inside the original media publication transaction. */
export async function putVideoReviewRestore(args: {
  review: VideoWorkspaceSnapshot;
  workspaces: { put(value: VideoWorkspace): Promise<unknown> };
  drafts: {
    put(value: VideoWorkspaceDraft): Promise<unknown>;
    delete(key: string): Promise<unknown>;
  };
}): Promise<void> {
  await args.workspaces.put(
    withReviewWorkspaceUsage({ ...args.review.workspace, generation: crypto.randomUUID() })
  );
  if (args.review.draft) await args.drafts.put(args.review.draft);
  else await args.drafts.delete(args.review.workspace.aggregateId);
}
