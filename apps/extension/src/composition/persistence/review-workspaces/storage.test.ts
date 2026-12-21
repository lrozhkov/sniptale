import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { openDB } from 'idb';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  computeWorkspaceReferenceCounts,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import { createReviewWorkspaceStoreFixture } from './store.test-support';
import {
  createVideoWorkspaceStore,
  materializeWorkspaceHead,
  readAllWorkspaceStorage,
  readWorkspaceEffectSnapshots,
  readWorkspaceStorage,
  writeWorkspaceStorage,
} from './storage';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import type { ReviewOperation } from '../../../features/video/review/types';
import { parseVideoWorkspace } from './parser';
import type { VideoWorkspace } from './contracts';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  UNKNOWN_HISTORY_REFERENCES,
} from '../infrastructure/indexed-db/row-index-contract';
import { projectWorkspaceReferenceKeys } from './index-projection';

const stores = ['video_workspaces', 'video_workspace_history'];
const workspace: VideoWorkspace = {
  aggregateId: 'review',
  formatVersion: 1,
  source: { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 },
  sourceAssetId: 'bytes',
  revision: 1,
  cursor: 0,
  createdAt: 1,
  updatedAt: 1,
  advanced: createQuickEditAdvancedState(),
  history: [],
};

it('reads legacy rows without writes, then explicitly replaces and removes only owned physical rows', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  fixture.rows.get('video_workspaces')!.set('review', workspace);
  const before = structuredClone(fixture.rows);
  const reader = fixture.database.transaction(stores, 'readonly');
  expect(parseVideoWorkspace((await readWorkspaceStorage(reader, 'review')).logical)).toEqual(
    workspace
  );
  await reader.done;
  expect(fixture.rows).toEqual(before);
  const writer = fixture.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(writer).put(workspace);
  await writer.done;
  fixture.rows.get('video_workspace_history')!.set(JSON.stringify(['other', 0]), {
    aggregateId: 'other',
    ordinal: 0,
    advanced: 'opaque evidence',
  });
  const cleanup = fixture.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(cleanup).delete('review');
  await cleanup.done;
  expect(fixture.rows.get('video_workspaces')!.has('review')).toBe(false);
  expect([...fixture.rows.get('video_workspace_history')!.values()]).toEqual([
    { aggregateId: 'other', ordinal: 0, advanced: 'opaque evidence' },
  ]);
});

it('enumerates orphan evidence and refuses replacement without rewriting it', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  fixture.rows.get('video_workspace_history')!.set(JSON.stringify(['review', 0]), {
    aggregateId: 'review',
    ordinal: 0,
    advanced: workspace.advanced,
  });
  const before = structuredClone(fixture.rows);
  const tx = fixture.database.transaction(stores, 'readwrite');
  const participant = createVideoWorkspaceStore(tx);
  expect(await participant.getAll()).toEqual([
    expect.objectContaining({ aggregateId: 'review', formatVersion: 2 }),
  ]);
  await expect(participant.put(workspace)).rejects.toThrow('Invalid existing workspace');
  tx.abort();
  await tx.done.catch(() => undefined);
  expect(fixture.rows).toEqual(before);
});

it('reads exact workspace history and keeps orphan evidence in the full graph', async () => {
  const db = await openDB('review-repair-window', 1, {
    upgrade(database) {
      database.createObjectStore('video_workspaces', { keyPath: 'aggregateId' });
      database
        .createObjectStore('video_workspace_history', { keyPath: ['aggregateId', 'ordinal'] })
        .createIndex('aggregateId', 'aggregateId');
    },
  });
  try {
    const tx = db.transaction(stores, 'readwrite');
    const heads = tx.objectStore('video_workspaces');
    const history = tx.objectStore('video_workspace_history');
    const selected = { ...workspace, aggregateId: 'a-selected' };
    const unavailable = { ...workspace, aggregateId: 'c-unavailable' };
    const inRangeOrphan = { aggregateId: 'b-orphan', ordinal: 0, advanced: null };
    const outsideOrphan = { aggregateId: 'z-orphan', ordinal: 0, advanced: null };
    await heads.put(workspaceStorageHead(selected, []));
    await heads.put(workspaceStorageHead(unavailable, []));
    await history.put(workspaceStorageRows(selected)[0]);
    await history.put(inRangeOrphan);
    await history.put(outsideOrphan);
    await tx.done;

    const reader = db.transaction(stores);
    const headStore = reader.objectStore('video_workspaces');
    const selectedHead = await headStore.get(selected.aggregateId);
    expect(parseVideoWorkspace(await materializeWorkspaceHead(reader, selectedHead))).toEqual(
      selected
    );
    const unavailableHead = await headStore.get(unavailable.aggregateId);
    expect(parseVideoWorkspace(await materializeWorkspaceHead(reader, unavailableHead))).toBeNull();
    const full = await readAllWorkspaceStorage(reader);
    expect(full).toHaveLength(4);
    expect(full[3]).toMatchObject({ aggregateId: 'z-orphan', historyEvidence: [outsideOrphan] });
    await reader.done;
  } finally {
    db.close();
  }
});

it.each(
  ([2, 4, 5] as const).flatMap((formatVersion) =>
    (['cursor', 'branch', 'replace', 'rollover'] as const).map((kind) => ({ formatVersion, kind }))
  )
)(
  'reads back $kind in format $formatVersion and preserves project metadata and foreign evidence',
  async ({ formatVersion, kind }) => {
    const operation = (id: string, time: number): ReviewOperation => ({
      id,
      at: time,
      target: 'annotation',
      before: null,
      after: { id, text: id, anchor: { kind: 'point', time } },
    });
    const first = operation('first', 1);
    const second = operation('second', 2);
    const previous: VideoWorkspace = {
      ...workspace,
      formatVersion,
      ...(formatVersion === 4 || formatVersion === 5
        ? {
            project: {
              name: 'Retained project',
              lifecycle: {
                storageClass: 'library' as const,
                savedAt: 1,
                updatedAt: 2,
                trashedAt: 3,
              },
            },
          }
        : {}),
      history: [first, second],
      cursor: kind === 'branch' ? 1 : 2,
      baseline: {
        ...(formatVersion === 5 ? { sequence: sequenceFixture() } : {}),
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
      },
    };
    const fixture = createReviewWorkspaceStoreFixture(() => false);
    const initial = fixture.database.transaction(stores, 'readwrite');
    await createVideoWorkspaceStore(initial).put(previous);
    await initial.done;
    const foreign = { aggregateId: 'other', ordinal: 1, operation: first };
    fixture.rows.get('video_workspace_history')!.set(JSON.stringify(['other', 1]), foreign);
    let next: VideoWorkspace = { ...previous, revision: 2 };
    if (kind === 'cursor') next = { ...next, cursor: 1 };
    else if (kind === 'rollover')
      next = {
        ...next,
        cursor: 1,
        history: [second],
        baseline: {
          ...previous.baseline!,
          annotations: first.target === 'annotation' && first.after ? [first.after] : [],
        },
      };
    else next = { ...next, cursor: 2, history: [first, operation('replacement', 3)] };
    const tx = fixture.database.transaction(stores, 'readwrite');
    const storage = await readWorkspaceStorage(tx, 'review');
    await writeWorkspaceStorage(tx, {
      previous,
      workspace: next,
      storage,
      usageReferenceKeys: [],
      mode: kind === 'cursor' ? 'cursor' : kind === 'branch' ? 'append' : 'replace',
      ...(kind === 'rollover'
        ? { retentionStart: 1 }
        : kind === 'replace'
          ? { retentionStart: 0 }
          : {}),
    });
    await tx.done;
    const reader = fixture.database.transaction(stores, 'readonly');
    if (formatVersion === 5) {
      expect(fixture.rows.get('video_workspaces')!.get('review')).toMatchObject({
        formatVersion: 8,
        historyStart: kind === 'rollover' ? 1 : 0,
      });
      expect(await readWorkspaceEffectSnapshots(reader, 'review')).toEqual([]);
    }
    expect(parseVideoWorkspace((await readWorkspaceStorage(reader, 'review')).logical)).toEqual(
      next
    );
    await reader.done;
    expect(fixture.rows.get('video_workspace_history')!.get(JSON.stringify(['other', 1]))).toEqual(
      foreign
    );
  }
);

it.each([true, false])(
  'protects stored projects across clock changes (sequence first %s)',
  async (sequenceFirst) => {
    const sequence: VideoWorkspace = {
      ...workspace,
      formatVersion: 5,
      project: {
        name: 'Editing',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        sequence: sequenceFixture(),
        advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
      },
    };
    const previous = sequenceFirst ? sequence : workspace;
    const next = sequenceFirst ? workspace : sequence;
    const fixture = createReviewWorkspaceStoreFixture(() => false);
    const initial = fixture.database.transaction(stores, 'readwrite');
    await createVideoWorkspaceStore(initial).put(previous);
    await initial.done;
    const before = structuredClone(fixture.rows);
    const tx = fixture.database.transaction(stores, 'readwrite');
    await expect(createVideoWorkspaceStore(tx).put(next)).rejects.toThrow('clock replacement');
    await expect(
      writeWorkspaceStorage(tx, {
        storage: await readWorkspaceStorage(tx, previous.aggregateId),
        previous,
        workspace: next,
        usageReferenceKeys: [],
        mode: 'replace',
      })
    ).rejects.toThrow('clock replacement');
    await tx.done;
    expect(fixture.rows).toEqual(before);
  }
);

function projectedStorageFixture() {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  let historyReads = 0;
  let failHeadPut = false;
  const historyPuts: Array<{ id: string; ordinal: number }> = [];
  const database = withIndexedRowProjections({
    transaction: (names: string[], mode: IDBTransactionMode) => {
      const tx = fixture.database.transaction(names, mode);
      return {
        abort: () => tx.abort(),
        get done() {
          return tx.done;
        },
        objectStore: (name: string) => {
          const store = tx.objectStore(name);
          return {
            ...store,
            index: (indexName: string) => {
              const idx = store.index(indexName);
              return {
                ...idx,
                getAll: (key: IDBValidKey) => {
                  if (name === 'video_workspace_history' && indexName === 'aggregateId')
                    historyReads++;
                  return idx.getAll(key);
                },
              };
            },
            put: async (value: unknown): Promise<IDBValidKey> => {
              if (
                name === 'video_workspace_history' &&
                isRecord(value) &&
                typeof value['aggregateId'] === 'string' &&
                typeof value['ordinal'] === 'number'
              )
                historyPuts.push({ id: value['aggregateId'], ordinal: value['ordinal'] });
              if (name === 'video_workspaces' && failHeadPut)
                throw new DOMException('No space', 'QuotaExceededError');
              await store.put(value);
              return '';
            },
            add: async (value: unknown): Promise<IDBValidKey> => {
              await store.add(value);
              return '';
            },
            delete: async (key: IDBValidKey | IDBKeyRange): Promise<void> => {
              if (typeof key === 'string' || typeof key === 'number' || Array.isArray(key))
                await store.delete(key);
            },
            openCursor: async () => null,
          };
        },
      };
    },
  });
  return {
    rows: fixture.rows,
    database,
    reset() {
      historyReads = 0;
      historyPuts.length = 0;
    },
    stats: () => ({ historyReads, historyPuts: [...historyPuts] }),
    setFailHeadPut(value: boolean) {
      failHeadPut = value;
    },
  };
}

function format4Workspace(aggregateId: string, operations: ReviewOperation[]): VideoWorkspace {
  return {
    ...workspace,
    aggregateId,
    formatVersion: 4,
    project: {
      name: `Project ${aggregateId}`,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    history: operations,
    cursor: operations.length,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
    },
  };
}

function annotationOp(id: string, time: number): ReviewOperation {
  return {
    id,
    at: time,
    target: 'annotation',
    before: null,
    after: { id, text: id, anchor: { kind: 'point', time } },
  };
}

it('falls back conservatively on earlier unknown rows or interfering generic ops while preserving rows', async () => {
  const f = projectedStorageFixture();
  const op1 = annotationOp('op-1', 1);
  const op2 = annotationOp('op-2', 2);
  const op3 = annotationOp('op-3', 3);
  const initial = format4Workspace('review', [op1]);
  const seedTx = f.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seedTx).put(initial);
  await seedTx.done;

  // Earlier unknown recovery marker on unchanged row forces conservative fallback and clears marker.
  const rawRow1 = f.rows.get('video_workspace_history')!.get(JSON.stringify(['review', 1]));
  if (!isRecord(rawRow1)) throw new Error('Missing seeded row');
  f.rows.get('video_workspace_history')!.set(JSON.stringify(['review', 1]), {
    ...rawRow1,
    [ROW_REFERENCE_FIELD]: [UNKNOWN_HISTORY_REFERENCES],
  });
  f.reset();
  const v2: VideoWorkspace = { ...initial, revision: 2, history: [op1, op2], cursor: 2 };
  const tx1 = f.database.transaction(stores, 'readwrite');
  const storage1 = await readWorkspaceStorage(tx1, 'review');
  await writeWorkspaceStorage(tx1, {
    storage: storage1,
    previous: initial,
    workspace: v2,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx1.done;
  expect(f.stats().historyReads).toBe(2);
  const storedHistory1 = [...f.rows.get('video_workspace_history')!.values()];
  expect(
    storedHistory1.every(
      (row) =>
        isRecord(row) && Array.isArray(row[ROW_REFERENCE_FIELD]) && !row[ROW_REFERENCE_FIELD].length
    )
  ).toBe(true);
  expect(f.rows.get('video_workspace_history')!.get(JSON.stringify(['review', 1]))).toMatchObject({
    aggregateId: 'review',
    ordinal: 1,
    operation: op1,
    [ROW_REFERENCE_FIELD]: [],
  });

  // Interfering generic put between read and delta write forces conservative fallback.
  f.reset();
  const v3: VideoWorkspace = { ...v2, revision: 3, history: [op1, op2, op3], cursor: 3 };
  const tx2 = f.database.transaction(stores, 'readwrite');
  const storage2 = await readWorkspaceStorage(tx2, 'review');
  await tx2.objectStore('video_workspace_history').put({
    aggregateId: 'review',
    ordinal: 2,
    operation: op2,
  });
  await writeWorkspaceStorage(tx2, {
    storage: storage2,
    previous: v2,
    workspace: v3,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx2.done;
  expect(f.stats().historyReads).toBe(2);
  const head = f.rows.get('video_workspaces')!.get('review');
  const historyRows = [...f.rows.get('video_workspace_history')!.values()];
  expect(head).toMatchObject({
    formatVersion: 7,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(head, historyRows),
  });
  expect(
    historyRows.every(
      (row) =>
        isRecord(row) && Array.isArray(row[ROW_REFERENCE_FIELD]) && !row[ROW_REFERENCE_FIELD].length
    )
  ).toBe(true);
});

it('keeps parallel delta writers isolated and rolls back failed delta writes for clean retry', async () => {
  const f = projectedStorageFixture();
  const opA1 = annotationOp('a-1', 1);
  const opA2 = annotationOp('a-2', 2);
  const opB1 = annotationOp('b-1', 1);
  const opB2 = annotationOp('b-2', 2);
  const wsA = format4Workspace('review-a', [opA1]);
  const wsB = format4Workspace('review-b', [opB1]);
  const seed = f.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seed).put(wsA);
  await createVideoWorkspaceStore(seed).put(wsB);
  await seed.done;

  // Parallel transactions admit each workspace delta once without interfering.
  f.reset();
  const nextA: VideoWorkspace = { ...wsA, revision: 2, history: [opA1, opA2], cursor: 2 };
  const nextB: VideoWorkspace = { ...wsB, revision: 2, history: [opB1, opB2], cursor: 2 };
  const txA = f.database.transaction(stores, 'readwrite');
  const txB = f.database.transaction(stores, 'readwrite');
  const [storageA, storageB] = await Promise.all([
    readWorkspaceStorage(txA, 'review-a'),
    readWorkspaceStorage(txB, 'review-b'),
  ]);
  await Promise.all([
    writeWorkspaceStorage(txA, {
      storage: storageA,
      previous: wsA,
      workspace: nextA,
      usageReferenceKeys: [],
      mode: 'replace',
      retentionStart: 0,
    }),
    writeWorkspaceStorage(txB, {
      storage: storageB,
      previous: wsB,
      workspace: nextB,
      usageReferenceKeys: [],
      mode: 'replace',
      retentionStart: 0,
    }),
  ]);
  await Promise.all([txA.done, txB.done]);
  expect(f.stats().historyReads).toBe(2);
  expect(f.stats().historyPuts).toHaveLength(4);
  expect(f.stats().historyPuts).toEqual(
    expect.arrayContaining([
      { id: 'review-a', ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL },
      { id: 'review-a', ordinal: 2 },
      { id: 'review-b', ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL },
      { id: 'review-b', ordinal: 2 },
    ])
  );

  // Failure during head put rolls back the history put and blocks further writes on the aborted tx.
  const f2 = projectedStorageFixture();
  const seed2 = f2.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seed2).put(nextA);
  await seed2.done;
  const beforeFail = structuredClone(f2.rows);
  const nextA3: VideoWorkspace = {
    ...nextA,
    revision: 3,
    history: [opA1, opA2, annotationOp('a-3', 3)],
    cursor: 3,
  };
  f2.setFailHeadPut(true);
  const failedTx = f2.database.transaction(stores, 'readwrite');
  const failedStorage = await readWorkspaceStorage(failedTx, 'review-a');
  await expect(
    writeWorkspaceStorage(failedTx, {
      storage: failedStorage,
      previous: nextA,
      workspace: nextA3,
      usageReferenceKeys: [],
      mode: 'replace',
      retentionStart: 0,
    })
  ).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(f2.rows).toEqual(beforeFail);
  await expect(
    writeWorkspaceStorage(failedTx, {
      storage: failedStorage,
      previous: nextA,
      workspace: nextA3,
      usageReferenceKeys: [],
      mode: 'replace',
      retentionStart: 0,
    })
  ).rejects.toThrow();
  expect(f2.rows).toEqual(beforeFail);

  // Fresh retry succeeds with one history read and one put for ordinal 3.
  f2.setFailHeadPut(false);
  f2.reset();
  const retryTx = f2.database.transaction(stores, 'readwrite');
  const retryStorage = await readWorkspaceStorage(retryTx, 'review-a');
  await writeWorkspaceStorage(retryTx, {
    storage: retryStorage,
    previous: nextA,
    workspace: nextA3,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 0,
  });
  await retryTx.done;
  expect(f2.stats().historyReads).toBe(1);
  expect(f2.stats().historyPuts).toEqual([
    { id: 'review-a', ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL },
    { id: 'review-a', ordinal: 3 },
  ]);
  const reader = f2.database.transaction(stores, 'readonly');
  expect(parseVideoWorkspace((await readWorkspaceStorage(reader, 'review-a')).logical)).toEqual(
    nextA3
  );
  await reader.done;
});

it('isolates immutable read facts from nested row mutation and unbranded writers', async () => {
  const f = projectedStorageFixture();
  const webcam = (name: string) => ({
    ...createQuickEditWebcam(`project-asset:${name}`, workspace.source, workspace.source),
    enabled: false,
  });
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const op1: ReviewOperation = {
    id: 'op-1',
    at: 1,
    target: 'advancedContent',
    before,
    after: { ...before, webcam: webcam('kept') },
  };
  const op2 = annotationOp('op-2', 2);
  const op3 = annotationOp('op-3', 3);
  const initial = format4Workspace('review', [op1]);
  const seed = f.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seed).put(initial);
  await seed.done;

  // Returned storage.rows are deeply immutable, protecting read facts and durable row 1.
  f.reset();
  const v2: VideoWorkspace = { ...initial, revision: 2, history: [op1, op2], cursor: 2 };
  const tx1 = f.database.transaction(stores, 'readwrite');
  const storage1 = await readWorkspaceStorage(tx1, 'review');
  const row1 = storage1.rows.find((row) => isRecord(row) && row['ordinal'] === 1);
  const op = isRecord(row1) ? row1['operation'] : null;
  const after = isRecord(op) ? op['after'] : null;
  const webcamRow = isRecord(after) ? after['webcam'] : null;
  if (!isRecord(webcamRow)) throw new Error('Missing seeded webcam row');
  expect(() => {
    webcamRow['assetId'] = 'project-asset:tampered';
  }).toThrow(TypeError);
  expect(webcamRow['assetId']).toBe('project-asset:kept');
  await writeWorkspaceStorage(tx1, {
    storage: storage1,
    previous: initial,
    workspace: v2,
    usageReferenceKeys: ['forged-summary'],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx1.done;
  const head1 = f.rows.get('video_workspaces')!.get('review');
  const history1 = [...f.rows.get('video_workspace_history')!.values()];
  expect(f.stats().historyReads).toBe(1);
  expect(f.stats().historyPuts).toEqual([
    { id: 'review', ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL },
    { id: 'review', ordinal: 2 },
  ]);
  expect(f.rows.get('video_workspace_history')!.get(JSON.stringify(['review', 1]))).toMatchObject({
    aggregateId: 'review',
    ordinal: 1,
    operation: op1,
    [ROW_REFERENCE_FIELD]: ['project-asset:kept'],
  });
  expect(head1).toMatchObject({
    formatVersion: 7,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(head1, history1),
  });
  expect(head1).toHaveProperty(ROW_REFERENCE_FIELD, ['media:review', 'project-asset:kept']);

  // Unbranded storage copy falls back to conservative fresh read and ignores forged summaries.
  f.reset();
  const v3: VideoWorkspace = { ...v2, revision: 3, history: [op1, op2, op3], cursor: 3 };
  const tx2 = f.database.transaction(stores, 'readwrite');
  const storage2 = await readWorkspaceStorage(tx2, 'review');
  await writeWorkspaceStorage(tx2, {
    storage: { ...storage2 },
    previous: v2,
    workspace: v3,
    usageReferenceKeys: ['forged-summary'],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx2.done;
  expect(f.stats().historyReads).toBe(2);
  const head2 = f.rows.get('video_workspaces')!.get('review');
  const history2 = [...f.rows.get('video_workspace_history')!.values()];
  expect(head2).toMatchObject({
    formatVersion: 7,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(head2, history2),
  });
  expect(head2).toHaveProperty(ROW_REFERENCE_FIELD, ['media:review', 'project-asset:kept']);

  // Generic head put with forged metadata must freshly read history and recompute keys.
  f.reset();
  const tx3 = f.database.transaction(stores, 'readwrite');
  await tx3.objectStore('video_workspaces').put({
    ...workspaceStorageHead({ ...v3, revision: 4 }, ['forged-summary'], 0),
    [ROW_REFERENCE_FIELD]: ['media:forged'],
  });
  await tx3.done;
  expect(f.stats().historyReads).toBe(1);
  const head3 = f.rows.get('video_workspaces')!.get('review');
  const history3 = [...f.rows.get('video_workspace_history')!.values()];
  expect(head3).toMatchObject({
    formatVersion: 7,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(head3, history3),
  });
  expect(head3).toHaveProperty(ROW_REFERENCE_FIELD, ['media:review', 'project-asset:kept']);
});

it('persists physical format 6 with ordinal -1 across cursor, branch, rollover, and delete', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  const op1 = annotationOp('f6-1', 1);
  const op2 = annotationOp('f6-2', 2);
  const op3 = annotationOp('f6-3', 3);
  const initial = format4Workspace('review-f6', [op1, op2]);
  const seed = fixture.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seed).put(initial);
  await seed.done;

  const historyMap = () => fixture.rows.get('video_workspace_history')!;
  const currentKey = JSON.stringify(['review-f6', WORKSPACE_CURRENT_DOCUMENT_ORDINAL]);
  expect(fixture.rows.get('video_workspaces')!.get('review-f6')).toMatchObject({
    formatVersion: 7,
    hasEffectSnapshotsRow: false,
    historyStart: 0,
    historyLength: 2,
    cursor: 2,
  });
  expect(historyMap().get(currentKey)).toEqual({
    aggregateId: 'review-f6',
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document: replayReviewHistory(initial.history, 2, initial.source, initial.baseline!),
  });

  // Cursor move updates ordinal -1 to cursor 1 while keeping redo row ordinal 2 intact.
  const atCursor1: VideoWorkspace = { ...initial, revision: 2, cursor: 1 };
  const txCursor = fixture.database.transaction(stores, 'readwrite');
  await writeWorkspaceStorage(txCursor, {
    storage: await readWorkspaceStorage(txCursor, 'review-f6'),
    previous: initial,
    workspace: atCursor1,
    usageReferenceKeys: [],
    mode: 'cursor',
  });
  await txCursor.done;
  expect(historyMap().get(currentKey)).toEqual({
    aggregateId: 'review-f6',
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document: replayReviewHistory(atCursor1.history, 1, atCursor1.source, atCursor1.baseline!),
  });
  expect(historyMap().has(JSON.stringify(['review-f6', 2]))).toBe(true);

  // Branch append updates ordinal -1 and replaces redo tail.
  const branched: VideoWorkspace = { ...atCursor1, revision: 3, cursor: 2, history: [op1, op3] };
  const txBranch = fixture.database.transaction(stores, 'readwrite');
  await writeWorkspaceStorage(txBranch, {
    storage: await readWorkspaceStorage(txBranch, 'review-f6'),
    previous: atCursor1,
    workspace: branched,
    usageReferenceKeys: [],
    mode: 'append',
  });
  await txBranch.done;
  expect(historyMap().get(currentKey)).toEqual({
    aggregateId: 'review-f6',
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document: replayReviewHistory(branched.history, 2, branched.source, branched.baseline!),
  });

  // Rollover updates baseline ordinal 0, removes ordinal 1, and preserves current ordinal -1.
  const rolled: VideoWorkspace = {
    ...branched,
    revision: 4,
    cursor: 1,
    history: [op3],
    baseline: {
      ...branched.baseline!,
      annotations: op1.target === 'annotation' && op1.after ? [op1.after] : [],
    },
  };
  const txRoll = fixture.database.transaction(stores, 'readwrite');
  await writeWorkspaceStorage(txRoll, {
    storage: await readWorkspaceStorage(txRoll, 'review-f6'),
    previous: branched,
    workspace: rolled,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 1,
  });
  await txRoll.done;
  const reader = fixture.database.transaction(stores, 'readonly');
  expect(parseVideoWorkspace((await readWorkspaceStorage(reader, 'review-f6')).logical)).toEqual(
    rolled
  );
  await reader.done;
  expect(historyMap().has(JSON.stringify(['review-f6', 1]))).toBe(false);
  expect(historyMap().get(currentKey)).toEqual({
    aggregateId: 'review-f6',
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document: replayReviewHistory(rolled.history, 1, rolled.source, rolled.baseline!),
  });

  // Delete removes ordinal -1 and all owned rows while preserving foreign evidence.
  historyMap().set(JSON.stringify(['other', -1]), { aggregateId: 'other', ordinal: -1 });
  const delTx = fixture.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(delTx).delete('review-f6');
  await delTx.done;
  expect(fixture.rows.get('video_workspaces')!.has('review-f6')).toBe(false);
  expect(historyMap().has(currentKey)).toBe(false);
  expect([...historyMap().values()]).toEqual([{ aggregateId: 'other', ordinal: -1 }]);
});

it('cold-reads legacy format 5 without writes and refuses format 6 missing ordinal -1', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  const op1 = annotationOp('legacy-1', 1);
  const logical = format4Workspace('review-legacy-f5', [op1]);
  const {
    ui: legacyUi,
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    ...f7Head
  } = workspaceStorageHead(logical, [], 0);
  const legacyHead = { ...f7Head, formatVersion: 5 };
  const legacyRows = workspaceStorageRows(logical, 0)
    .filter((row) => row.ordinal !== -1)
    .map((row) => (row.ordinal === 0 ? { ...row, ui: legacyUi } : row));
  fixture.rows.get('video_workspaces')!.set(logical.aggregateId, legacyHead);
  for (const row of legacyRows) {
    fixture.rows
      .get('video_workspace_history')!
      .set(JSON.stringify([row.aggregateId, row.ordinal]), row);
  }
  const before = structuredClone(fixture.rows);
  const reader = fixture.database.transaction(stores, 'readonly');
  expect(
    parseVideoWorkspace((await readWorkspaceStorage(reader, logical.aggregateId)).logical)
  ).toEqual(logical);
  await reader.done;
  expect(fixture.rows).toEqual(before);

  // Format 6 head missing ordinal -1 must fail admission and refuse replacement.
  fixture.rows.get('video_workspaces')!.set(logical.aggregateId, {
    ...workspaceStorageHead(logical, [], 0),
  });
  const corruptBefore = structuredClone(fixture.rows);
  const writeTx = fixture.database.transaction(stores, 'readwrite');
  const participant = createVideoWorkspaceStore(writeTx);
  expect(parseVideoWorkspace(await participant.get(logical.aggregateId))).toBeNull();
  await expect(participant.put(logical)).rejects.toThrow('Invalid existing workspace');
  writeTx.abort();
  await writeTx.done.catch(() => undefined);
  expect(fixture.rows).toEqual(corruptBefore);
});

it.each(['append', 'cursor'] as const)(
  'promotes physical 4 logical 3 workspace to physical 6 on %s write',
  async (mode) => {
    const fixture = createReviewWorkspaceStoreFixture(() => false);
    const op1 = annotationOp('p4-1', 1);
    const op2 = annotationOp('p4-2', 2);
    const previous: VideoWorkspace = {
      ...workspace,
      aggregateId: 'review-p4',
      formatVersion: 3,
      project: {
        name: 'Legacy format 3',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      history: [op1],
      cursor: 1,
    };
    const seed = fixture.database.transaction(stores, 'readwrite');
    await createVideoWorkspaceStore(seed).put(previous);
    await seed.done;
    expect(fixture.rows.get('video_workspaces')!.get('review-p4')).toMatchObject({
      formatVersion: 4,
    });

    const next: VideoWorkspace = {
      ...previous,
      formatVersion: 4,
      revision: 2,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(previous.advanced),
      },
      history: mode === 'append' ? [op1, op2] : [op1],
      cursor: mode === 'append' ? 2 : 0,
    };
    const tx = fixture.database.transaction(stores, 'readwrite');
    const storage = await readWorkspaceStorage(tx, 'review-p4');
    const writtenFormat = await writeWorkspaceStorage(tx, {
      storage,
      previous,
      workspace: next,
      usageReferenceKeys: [],
      mode,
    });
    await tx.done;

    expect(writtenFormat).toBe(7);
    expect(fixture.rows.get('video_workspaces')!.get('review-p4')).toMatchObject({
      formatVersion: 7,
      hasEffectSnapshotsRow: false,
    });
    expect(
      fixture.rows
        .get('video_workspace_history')!
        .has(JSON.stringify(['review-p4', WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
    ).toBe(true);
    const reader = fixture.database.transaction(stores, 'readonly');
    expect(parseVideoWorkspace((await readWorkspaceStorage(reader, 'review-p4')).logical)).toEqual(
      next
    );
    await reader.done;
  }
);

it('reads/skips/deletes format 7 ordinal -2 effectSnapshots and upgrades format 6', async () => {
  const f = projectedStorageFixture();
  const op1 = annotationOp('ef-1', 1);
  const op2 = annotationOp('ef-2', 2);
  const initial: VideoWorkspace = {
    ...format4Workspace('review-f7-effects', [op1]),
    effectSnapshots: [],
  };
  const seed = f.database.transaction(stores, 'readwrite');
  await createVideoWorkspaceStore(seed).put(initial);
  await seed.done;

  // Format 7 readWorkspaceEffectSnapshots reads ordinal -2 when hasEffectSnapshotsRow is true.
  const readTx = f.database.transaction(stores, 'readonly');
  expect(
    await readWorkspaceEffectSnapshots(readTx, initial.aggregateId, { allowMissingHead: false })
  ).toEqual([]);
  await readTx.done;

  // Full-read delta with unchanged effectSnapshots must not rewrite ordinal -2.
  f.reset();
  const v2: VideoWorkspace = { ...initial, revision: 2, history: [op1, op2], cursor: 2 };
  const tx2 = f.database.transaction(stores, 'readwrite');
  await writeWorkspaceStorage(tx2, {
    storage: await readWorkspaceStorage(tx2, initial.aggregateId),
    previous: initial,
    workspace: v2,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx2.done;
  expect(
    f.stats().historyPuts.some((put) => put.ordinal === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
  ).toBe(false);
  expect(
    f.rows
      .get('video_workspace_history')!
      .has(JSON.stringify([initial.aggregateId, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL]))
  ).toBe(true);

  // Transitioning effectSnapshots from [] to undefined deletes ordinal -2 and flips head flag.
  f.reset();
  const { effectSnapshots: _removed, ...v3WithoutEffects } = v2;
  const v3: VideoWorkspace = { ...v3WithoutEffects, revision: 3 };
  const tx3 = f.database.transaction(stores, 'readwrite');
  await writeWorkspaceStorage(tx3, {
    storage: await readWorkspaceStorage(tx3, initial.aggregateId),
    previous: v2,
    workspace: v3,
    usageReferenceKeys: [],
    mode: 'replace',
    retentionStart: 0,
  });
  await tx3.done;
  expect(f.rows.get('video_workspaces')!.get(initial.aggregateId)).toMatchObject({
    formatVersion: 7,
    hasEffectSnapshotsRow: false,
  });
  expect(
    f.rows
      .get('video_workspace_history')!
      .has(JSON.stringify([initial.aggregateId, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL]))
  ).toBe(false);
  const readNoEffectsTx = f.database.transaction(stores, 'readonly');
  expect(
    await readWorkspaceEffectSnapshots(readNoEffectsTx, initial.aggregateId, {
      allowMissingHead: false,
    })
  ).toEqual([]);
  await readNoEffectsTx.done;

  // Legacy format 6 head with embedded effectSnapshots reads cleanly and upgrades atomically to format 7 on write.
  const fLegacy = createReviewWorkspaceStoreFixture(() => false);
  const { hasEffectSnapshotsRow: _ignored, ...f7Head } = workspaceStorageHead(initial, [], 0);
  const legacyF6Head = {
    ...f7Head,
    formatVersion: 6,
    referenceCounts: computeWorkspaceReferenceCounts(initial, false),
  };
  const legacyF6Rows = workspaceStorageRows(initial, 0)
    .filter((row) => row.ordinal !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
    .map((row) => (row.ordinal === 0 ? { ...row, effectSnapshots: initial.effectSnapshots } : row));
  fLegacy.rows.get('video_workspaces')!.set(initial.aggregateId, legacyF6Head);
  for (const row of legacyF6Rows) {
    fLegacy.rows
      .get('video_workspace_history')!
      .set(JSON.stringify([row.aggregateId, row.ordinal]), row);
  }
  const legacyReadTx = fLegacy.database.transaction(stores, 'readonly');
  expect(
    await readWorkspaceEffectSnapshots(legacyReadTx, initial.aggregateId, {
      allowMissingHead: false,
    })
  ).toEqual([]);
  await legacyReadTx.done;

  const upgradeTx = fLegacy.database.transaction(stores, 'readwrite');
  const upgradedFormat = await writeWorkspaceStorage(upgradeTx, {
    storage: await readWorkspaceStorage(upgradeTx, initial.aggregateId),
    previous: initial,
    workspace: v2,
    usageReferenceKeys: [],
    mode: 'append',
  });
  await upgradeTx.done;
  expect(upgradedFormat).toBe(7);
  expect(fLegacy.rows.get('video_workspaces')!.get(initial.aggregateId)).toMatchObject({
    formatVersion: 7,
    hasEffectSnapshotsRow: true,
  });
  expect(
    fLegacy.rows
      .get('video_workspace_history')!
      .get(JSON.stringify([initial.aggregateId, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL]))
  ).toEqual({
    aggregateId: initial.aggregateId,
    ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
    effectSnapshots: [],
  });
  expect(
    fLegacy.rows.get('video_workspace_history')!.get(JSON.stringify([initial.aggregateId, 0]))
  ).not.toHaveProperty('effectSnapshots');
});
