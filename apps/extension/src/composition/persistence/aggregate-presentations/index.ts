import { commitScenarioPresentationCacheInTransaction } from '../sync-capture/presentation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { SCENARIO_CAPTURE_STORES } from '../sync-capture/scenario-snapshot';
import { readScenarioStorage } from '../scenario/storage';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  VIDEO_PROJECTS_STORE,
  initDB,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  createAggregatePresentationKey,
  type AggregatePresentationEntry,
  type AggregateRef,
} from './contracts';
import { parseAggregatePresentationEntry } from './parser';
import { parseVideoProjectEntry } from '../projects/read-guards';
import { parseScenarioProjectEntry } from '../scenario/read-guards';

export * from './contracts';

export async function getAggregatePresentation(
  ref: AggregateRef,
  options?: { throwOnUnreadable?: boolean; signal?: AbortSignal }
): Promise<AggregatePresentationEntry | undefined> {
  options?.signal?.throwIfAborted();
  const db = await initDB();
  options?.signal?.throwIfAborted();
  const raw: unknown = await db.get(
    AGGREGATE_PRESENTATIONS_STORE,
    createAggregatePresentationKey(ref)
  );
  options?.signal?.throwIfAborted();
  const entry = parseAggregatePresentationEntry(raw);
  if (options?.throwOnUnreadable && !entry && raw !== undefined)
    throw new Error('Aggregate preview metadata is invalid.');
  return entry ?? undefined;
}

export async function listAggregatePresentations(): Promise<AggregatePresentationEntry[]> {
  const db = await initDB();
  return (await db.getAll(AGGREGATE_PRESENTATIONS_STORE))
    .map(parseAggregatePresentationEntry)
    .filter((entry): entry is AggregatePresentationEntry => entry !== null);
}

export async function deleteAggregatePresentation(ref: AggregateRef): Promise<void> {
  await runWithIndexedDbMutation((db) =>
    db.delete(AGGREGATE_PRESENTATIONS_STORE, createAggregatePresentationKey(ref))
  );
}

export async function getAggregatePreviewBlob(
  ref: AggregateRef,
  options?: { throwOnUnreadable?: boolean }
): Promise<Blob | undefined> {
  return (await getAggregatePresentation(ref, options))?.previewBlob;
}

export async function commitProjectAggregatePresentation(args: {
  expectedWorkspaceRevision: number;
  previewBlob?: Blob;
  ref: { id: string; kind: 'scenario' | 'video-project' };
  thumbnailBlob: Blob;
}): Promise<AggregatePresentationEntry> {
  return runWithIndexedDbMutation(async (db) => {
    const rootStoreName =
      args.ref.kind === 'scenario' ? SCENARIO_PROJECTS_STORE : VIDEO_PROJECTS_STORE;
    const tx = db.transaction(
      [
        ...(args.ref.kind === 'scenario' ? SCENARIO_CAPTURE_STORES : []),
        rootStoreName,
        SCENARIO_PROJECT_HISTORY_STORE,
        SCENARIO_PROJECT_UNITS_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
      ],
      'readwrite'
    );
    try {
      const rawRoot: unknown =
        args.ref.kind === 'scenario'
          ? (await readScenarioStorage(tx, args.ref.id)).logical
          : await tx.objectStore(rootStoreName).get(args.ref.id);
      const root =
        args.ref.kind === 'scenario'
          ? parseScenarioProjectEntry(rawRoot)
          : parseVideoProjectEntry(rawRoot);
      if (!root) throw new Error(`Stored ${args.ref.kind} ${args.ref.id} was not found.`);
      if ((root.workspaceRevision ?? 0) !== args.expectedWorkspaceRevision) {
        throw new Error(`Stored ${args.ref.kind} ${args.ref.id} changed during preview rendering.`);
      }
      const entry: AggregatePresentationEntry = {
        aggregateId: args.ref.id,
        aggregateKind: args.ref.kind,
        presentationRevision: args.expectedWorkspaceRevision,
        ...(args.previewBlob ? { previewBlob: args.previewBlob } : {}),
        thumbnailBlob: args.thumbnailBlob,
        updatedAt: Date.now(),
      };
      if (args.ref.kind === 'scenario') {
        await commitScenarioPresentationCacheInTransaction(tx, entry);
      } else {
        await tx.objectStore(AGGREGATE_PRESENTATIONS_STORE).put(entry);
      }
      await tx.done;
      return entry;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}
