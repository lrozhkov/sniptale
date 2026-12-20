import type { QuickEditAdvancedContent } from '../../../features/video/review/advanced/types';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import { sameReviewValue } from '../../../features/video/review/history-value';
import { retainedSequenceSources, sequenceCarrier } from './sequence-sources';
import { readWorkspaceStorage, type WorkspaceStorageReadTransaction } from './storage';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import type { VideoWorkspace, VideoWorkspaceDraft, VideoWorkspaceSnapshot } from './contracts';
import { parseVideoWorkspace, parseRetainedVideoWorkspaceDraft } from './parser';
import {
  assertPortableReviewAssetRefs,
  decodePortableReviewAssetRefs,
  remapReviewAssetReferences,
} from './asset-refs';

/** Portable review includes all history and field recovery, but no local OPFS identity. */
export interface PortableVideoReview {
  workspace: Omit<VideoWorkspace, 'sourceAssetId' | 'typing' | 'sourceMediaId' | 'generation'>;
  draft: VideoWorkspaceDraft | null;
  primaryMediaId?: string;
}

export interface RestoredSequenceSource {
  mediaId: string;
  assetId: string;
  recordingId?: string;
  groupId?: string;
}

/** Project image references have a separate map. One physical file can have several media owners. */
function mapSources(
  workspace: PortableVideoReview['workspace'],
  map: (source: SequenceSource) => SequenceSource
): PortableVideoReview['workspace'] {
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

function portableSequence(
  workspace: PortableVideoReview['workspace']
): Pick<PortableVideoReview, 'workspace' | 'primaryMediaId'> {
  if (workspace.formatVersion !== 5) return { workspace };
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
  return parsePortableVideoReviewShape(value, aggregateId, false);
}

function parsePortableVideoReviewShape(
  value: unknown,
  aggregateId: string,
  allowLocalAssetIds: boolean
): PortableVideoReview {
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
  const workspace = parseVideoWorkspace({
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
  if (workspace.formatVersion === 5) {
    if (
      typeof primaryMediaId !== 'string' ||
      primaryMediaId !== sequenceCarrier(workspace)?.mediaId ||
      retainedSequenceSources(workspace).some((item) => item.assetId !== item.mediaId)
    )
      throw new Error('Portable sequence references are invalid.');
  } else if (primaryMediaId !== undefined) throw new Error('Unexpected review source table.');
  const { sourceAssetId: _localId, ...portable } = workspace;
  return {
    workspace: portable,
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
  const workspace = parseVideoWorkspace(raw);
  if (
    !workspace ||
    (workspace.formatVersion === 5
      ? sequenceCarrier(workspace)?.assetId
      : workspace.sourceAssetId) !== args.sourceAssetId
  ) {
    throw new Error('Video review source is missing or changed.');
  }
  const {
    sourceAssetId: _localId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation,
    ...portable
  } = workspace;
  const result = parsePortableVideoReviewShape(
    { ...portableSequence(portable), draft: rawDraft === undefined ? null : rawDraft },
    args.aggregateId,
    true
  );
  if (args.expectedSnapshot) {
    const {
      sourceAssetId,
      typing: _expectedTyping,
      sourceMediaId: _expectedMediaId,
      generation: expectedGeneration,
      ...expectedWorkspace
    } = args.expectedSnapshot.workspace;
    const expected = parsePortableVideoReviewShape(
      { ...portableSequence(expectedWorkspace), draft: args.expectedSnapshot.draft },
      args.aggregateId,
      true
    );
    if (
      sourceAssetId !== workspace.sourceAssetId ||
      !sameReviewValue(
        retainedSequenceSources(workspace),
        retainedSequenceSources(expectedWorkspace)
      ) ||
      generation !== expectedGeneration ||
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

function remapRecordingBindings(
  review: PortableVideoReview,
  targets: ReadonlyMap<string, string>
): PortableVideoReview {
  const content = <T extends QuickEditAdvancedContent>(value: T): T => {
    if (!value.cursorFocusPath) return value;
    return {
      ...value,
      cursorFocusPath: {
        ...value.cursorFocusPath,
        segments: value.cursorFocusPath.segments.map((segment) => ({
          ...segment,
          binding:
            segment.binding.kind === 'recording-source' && targets.has(segment.binding.recordingId)
              ? { ...segment.binding, recordingId: targets.get(segment.binding.recordingId)! }
              : segment.binding,
        })),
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

/** Rebinds a verified portable review to the restored video and its new local byte object. */
export function prepareVideoReviewRestore(args: {
  review: PortableVideoReview;
  sourceAggregateId: string;
  targetAggregateId: string;
  sourceAssetId: string;
  /** Restored project-asset id map for review audio and image references. */
  assetIdMap?: ReadonlyMap<string, string>;
  recordingIdMap?: ReadonlyMap<string, string>;
  sequenceSources?: ReadonlyMap<string, RestoredSequenceSource>;
}): VideoWorkspaceSnapshot {
  let review = parsePortableVideoReviewShape(args.review, args.sourceAggregateId, true);
  const recordings = new Map(args.recordingIdMap);
  let sourceMediaId: string | undefined;
  if (review.workspace.formatVersion === 5) {
    const sources = args.sequenceSources;
    const primary = review.primaryMediaId && sources?.get(review.primaryMediaId);
    if (
      !sources ||
      !primary ||
      primary.assetId !== args.sourceAssetId ||
      new Set(retainedSequenceSources(review.workspace).map((source) => source.mediaId)).size !==
        sources.size ||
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
  }
  if (recordings.size) review = remapRecordingBindings(review, recordings);
  const workspace = parseVideoWorkspace({
    ...review.workspace,
    aggregateId: args.targetAggregateId,
    sourceAssetId: args.sourceAssetId,
    ...(sourceMediaId ? { sourceMediaId } : {}),
  });
  if (!workspace) throw new Error('Restored video review is invalid.');
  const snapshot: VideoWorkspaceSnapshot = {
    workspace,
    draft: review.draft ? { ...review.draft, aggregateId: args.targetAggregateId } : null,
  };
  return remapReviewAssetReferences(snapshot, args.assetIdMap ?? new Map());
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
