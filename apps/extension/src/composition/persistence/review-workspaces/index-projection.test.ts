import { expect, it, vi } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import type { ReviewOperation } from '../../../features/video/review/types';
import { sequenceBackupWorkspace, workspace } from './backup-restore.test-support';
import type { VideoWorkspace } from './contracts';
import {
  getAdmittedVideoWorkspaceSnapshot,
  inspectVideoWorkspace,
  parseAdmittedVideoWorkspace,
} from './parser';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  prepareRampWorkspaceStorage,
  workspaceStorageBaselineRow,
  workspaceStorageCurrentDocumentRow,
  workspaceStorageHead,
  workspaceStorageOperationRow,
  workspaceStorageRows,
  type VideoWorkspaceHistoryRow,
} from './storage-format';
import {
  commitAdmittedWorkspaceDelta,
  commitAdmittedWorkspacePointDelta,
  createWorkspaceIndexMutation,
  projectWorkspaceHistoryRowReferenceKeys,
  projectWorkspaceReferenceKeys,
  readAdmittedWorkspacePointHead,
  readAdmittedWorkspacePointRow,
  readAdmittedWorkspaceSnapshot,
  readAdmittedWorkspaceStorage,
} from './index-projection';
import {
  ROW_REFERENCE_FIELD,
  UNKNOWN_HISTORY_REFERENCES,
  rowReferenceKey,
  stripRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';

it('projects an image retained only by the content half of a sequence command in redo', () => {
  const input = sequenceBackupWorkspace(1);
  const op = input.history[1]!;
  if (op.target !== 'sequence') throw Error('Expected sequence');
  const before = input.baseline!.advancedContent;
  const after = {
    ...before,
    background: {
      ...before.background,
      rememberedImage: { assetId: 'project-asset:pending', imageFit: 'cover' as const },
    },
  };
  op.content = { before, after };
  const rows = workspaceStorageRows(input);
  const redo = rows.find((row) => row.ordinal === 2)!;
  expect(projectWorkspaceHistoryRowReferenceKeys(redo)).toEqual(['project-asset:pending']);
  const head = workspaceStorageHead(input, []);
  expect(projectWorkspaceReferenceKeys(head, rows)).toContain('project-asset:pending');
});

it('includes both archived aggregate and source identities in scoped workspace admission', () => {
  const value = { ...workspace, aggregateId: 'archived-copy', sourceMediaId: 'original' };
  const head = workspaceStorageHead(value, ['forged-summary']);
  expect(projectWorkspaceReferenceKeys(head, workspaceStorageRows(value))).toEqual([
    'media:archived-copy',
    'media:original',
  ]);
  expect(projectWorkspaceReferenceKeys(head, [])).toEqual([UNKNOWN_HISTORY_REFERENCES]);
});

function fixtureRowKey(value: unknown): string {
  if (!isRecord(value) || typeof value['aggregateId'] !== 'string')
    throw new Error('Invalid fixture');
  return 'ordinal' in value
    ? JSON.stringify([value['aggregateId'], value['ordinal']])
    : value['aggregateId'];
}

interface FixtureCursor {
  readonly value: unknown;
  update(value: unknown): Promise<unknown>;
  continue(): Promise<FixtureCursor | null>;
}

function workspaceFixture() {
  const tables = new Map<string, Map<string, unknown>>();
  const rows = (name: string) => {
    let table = tables.get(name);
    if (!table) {
      table = new Map();
      tables.set(name, table);
    }
    return table;
  };
  const readHistory = vi.fn(async (name: string, id: IDBValidKey) =>
    [...rows(name).values()].filter((row) => isRecord(row) && row['aggregateId'] === id)
  );
  const put = vi.fn(async (name: string, value: unknown) => {
    const key = fixtureRowKey(value);
    rows(name).set(key, value);
    return key;
  });
  const add = async (name: string, value: unknown) => {
    if (rows(name).has(fixtureRowKey(value))) throw new Error('ConstraintError');
    return put(name, value);
  };
  const cursor = (name: string, keys: string[], offset: number): FixtureCursor | null => {
    const key = keys[offset];
    if (key === undefined) return null;
    return {
      value: rows(name).get(key),
      update: async (value: unknown) => rows(name).set(key, value),
      continue: async () => cursor(name, keys, offset + 1),
    };
  };
  const objectStore = (name: string) => ({
    get: async (key: IDBValidKey) => rows(name).get(String(key)),
    put: async (value: unknown) => put(name, value),
    add: async (value: unknown) => add(name, value),
    delete: async (key: IDBValidKey | IDBKeyRange) => {
      rows(name).delete(typeof key === 'string' ? key : JSON.stringify(key));
    },
    clear: async () => rows(name).clear(),
    index: (_index: string) => ({ getAll: async (id: IDBValidKey) => readHistory(name, id) }),
    openCursor: async () => cursor(name, [...rows(name).keys()], 0),
  });
  return {
    rows,
    readHistory,
    put,
    tx: { objectStore },
    mutation: createWorkspaceIndexMutation({ objectStore }),
  };
}

const review = { ...workspace, aggregateId: 'review', sourceMediaId: 'original' };
const history = workspaceStorageRows(review);
const head = workspaceStorageHead(review, ['forged-summary']);

async function admitWorkspace(fixture: ReturnType<typeof workspaceFixture>) {
  for (const row of history) await fixture.mutation.put('video_workspace_history', row, 'put');
  await fixture.mutation.put('video_workspaces', head, 'put');
}

function expectHistoryMarkers(fixture: ReturnType<typeof workspaceFixture>, markers: string[]) {
  expect([...fixture.rows('video_workspace_history').values()]).toEqual(
    history.map((row) => ({ ...row, [ROW_REFERENCE_FIELD]: markers }))
  );
}

it('blocks orphan and late history claims until the parent snapshot is admitted', async () => {
  const fixture = workspaceFixture();
  for (const row of history) await fixture.mutation.put('video_workspace_history', row, 'put');
  expectHistoryMarkers(fixture, [UNKNOWN_HISTORY_REFERENCES]);
  await fixture.mutation.put('video_workspaces', head, 'put');
  expectHistoryMarkers(fixture, []);
  await fixture.mutation.put('video_workspace_history', history[0], 'put');
  expect([...fixture.rows('video_workspace_history').values()]).toContainEqual({
    ...history[0],
    [ROW_REFERENCE_FIELD]: [UNKNOWN_HISTORY_REFERENCES],
  });
  await fixture.mutation.put('video_workspaces', head, 'put');
  await fixture.mutation.delete('video_workspaces', 'review');
  expectHistoryMarkers(fixture, [UNKNOWN_HISTORY_REFERENCES]);
  expect(
    [...fixture.rows('video_workspace_history').values()].map(stripRowReferenceMetadata)
  ).toEqual(history);
});

it('keeps malformed, incomplete, and cross-aggregate history conservative despite imported summaries', () => {
  expect(projectWorkspaceReferenceKeys(null, history)).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(
    projectWorkspaceReferenceKeys(head, [{ ...history[0], aggregateId: 'other' }, history[1]])
  ).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(projectWorkspaceReferenceKeys({ ...head, historyLength: 0 }, history)).toEqual([
    UNKNOWN_HISTORY_REFERENCES,
  ]);
  const decoratedHead = { ...head, [ROW_REFERENCE_FIELD]: ['media:forged'] };
  const decoratedRows = history.map((row) => ({ ...row, [ROW_REFERENCE_FIELD]: ['media:forged'] }));
  expect(projectWorkspaceReferenceKeys(decoratedHead, decoratedRows)).toEqual([
    'media:review',
    'media:original',
  ]);
});

it('invalidates the retained head before deleting history and admits a replacement only when complete', async () => {
  const fixture = workspaceFixture();
  await admitWorkspace(fixture);
  await fixture.mutation.delete('video_workspace_history', ['review', 0]);
  expect(fixture.rows('video_workspaces').get('review')).toEqual({
    ...head,
    [ROW_REFERENCE_FIELD]: [UNKNOWN_HISTORY_REFERENCES],
  });
  await fixture.mutation.put('video_workspaces', head, 'put');
  expect(fixture.rows('video_workspaces').get('review')).toHaveProperty(ROW_REFERENCE_FIELD, [
    UNKNOWN_HISTORY_REFERENCES,
  ]);
  await fixture.mutation.put('video_workspace_history', history[0], 'put');
  await fixture.mutation.put('video_workspaces', head, 'put');
  expect(fixture.rows('video_workspaces').get('review')).toHaveProperty(ROW_REFERENCE_FIELD, [
    'media:review',
    'media:original',
  ]);
});

it.each(['video_workspaces', 'video_workspace_history'])(
  'marks retained evidence unknown when clearing %s',
  async (store) => {
    const fixture = workspaceFixture();
    await admitWorkspace(fixture);
    await fixture.mutation.clear(store);
    expect(fixture.rows(store).size).toBe(0);
    const retained = store === 'video_workspaces' ? 'video_workspace_history' : 'video_workspaces';
    for (const row of fixture.rows(retained).values()) {
      expect(row).toHaveProperty(ROW_REFERENCE_FIELD, [UNKNOWN_HISTORY_REFERENCES]);
    }
  }
);

it('preserves native add uniqueness for history and heads', async () => {
  const fixture = workspaceFixture();
  for (const row of history) await fixture.mutation.put('video_workspace_history', row, 'add');
  await fixture.mutation.put('video_workspaces', head, 'add');
  await expect(fixture.mutation.put('video_workspaces', head, 'add')).rejects.toThrow(
    'ConstraintError'
  );
  await expect(fixture.mutation.put('video_workspace_history', history[0], 'add')).rejects.toThrow(
    'ConstraintError'
  );
  expectHistoryMarkers(fixture, []);
});

it('does not publish a head when scoped history cannot be read and permits a fresh retry', async () => {
  const fixture = workspaceFixture();
  for (const row of history) await fixture.mutation.put('video_workspace_history', row, 'put');
  fixture.readHistory.mockRejectedValueOnce(new Error('ReadError'));
  await expect(fixture.mutation.put('video_workspaces', head, 'put')).rejects.toThrow('ReadError');
  expect(fixture.rows('video_workspaces').size).toBe(0);
  expectHistoryMarkers(fixture, [UNKNOWN_HISTORY_REFERENCES]);
  await fixture.mutation.put('video_workspaces', head, 'put');
  expectHistoryMarkers(fixture, []);
});

it('refuses ambiguous deletion keys before removing retained evidence', async () => {
  const fixture = workspaceFixture();
  await admitWorkspace(fixture);
  await expect(fixture.mutation.delete('video_workspace_history', 'review')).rejects.toThrow(
    'aggregate identity'
  );
  await expect(fixture.mutation.delete('video_workspaces', ['review', 0])).rejects.toThrow(
    'aggregate identity'
  );
  expect(fixture.rows('video_workspaces').size).toBe(1);
  expectHistoryMarkers(fixture, []);
});

it('clears admitted history markers after recovery in a later transaction', async () => {
  const fixture = workspaceFixture();
  for (const row of history) await fixture.mutation.put('video_workspace_history', row, 'put');
  expectHistoryMarkers(fixture, [UNKNOWN_HISTORY_REFERENCES]);
  const recovered = createWorkspaceIndexMutation(fixture.tx);
  await recovered.put('video_workspaces', head, 'put');
  expectHistoryMarkers(fixture, []);
  fixture.put.mockClear();
  await createWorkspaceIndexMutation(fixture.tx).put('video_workspaces', head, 'put');
  expect(fixture.put.mock.calls.map(([store]) => store)).toEqual(['video_workspaces']);
});

it('does not retain immutable operation copies during one-shot reference projection', () => {
  const head = workspaceStorageHead(workspace, []);
  const rows = workspaceStorageRows(workspace);
  const clone = vi.spyOn(globalThis, 'structuredClone');
  try {
    expect(projectWorkspaceReferenceKeys(head, rows)).toEqual(['media:recording:one']);
    expect(clone).not.toHaveBeenCalled();
  } finally {
    clone.mockRestore();
  }
});

it('falls back conservatively for unknown history rows, interfering writes, cross-tx reads, and abort', async () => {
  const fixture = workspaceFixture();
  await admitWorkspace(fixture);
  const bind = (
    mutation: ReturnType<typeof createWorkspaceIndexMutation>,
    aborted = () => false
  ) => {
    const wrapped = {};
    mutation.bindTransaction(wrapped, {
      mode: 'readwrite',
      afterPending: (run) => run(),
      serialized: (run) => run(),
      isAborted: aborted,
    });
    return wrapped;
  };
  const nextHead = workspaceStorageHead({ ...review, revision: 2 }, []);
  const delta = { aggregateId: 'review', deleteOrdinals: [], putRows: [], head: nextHead };

  // Earlier recovery marker on a history row must refuse fast-path admission.
  const unknownRow = { ...history[0], [ROW_REFERENCE_FIELD]: [UNKNOWN_HISTORY_REFERENCES] };
  fixture.rows('video_workspace_history').set(fixtureRowKey(history[0]), unknownRow);
  const m1 = createWorkspaceIndexMutation(fixture.tx);
  const tx1 = bind(m1);
  const s1 = await readAdmittedWorkspaceStorage(tx1, 'review')!;
  expect(await commitAdmittedWorkspaceDelta(tx1, s1, delta)).toBe(false);
  await m1.put('video_workspaces', nextHead, 'put');
  expectHistoryMarkers(fixture, []);

  // Interfering generic write between read and delta commit invalidates fast-path admission.
  const m2 = createWorkspaceIndexMutation(fixture.tx);
  const tx2 = bind(m2);
  const s2 = await readAdmittedWorkspaceStorage(tx2, 'review')!;
  await m2.put('video_workspace_history', history[0], 'put');
  expect(await commitAdmittedWorkspaceDelta(tx2, s2, delta)).toBe(false);
  await m2.put('video_workspaces', nextHead, 'put');
  expectHistoryMarkers(fixture, []);

  // Cross-transaction read reuse must be refused.
  const m3 = createWorkspaceIndexMutation(fixture.tx);
  const tx3 = bind(m3);
  const s3 = await readAdmittedWorkspaceStorage(tx3, 'review')!;
  const tx4 = bind(createWorkspaceIndexMutation(fixture.tx));
  expect(await commitAdmittedWorkspaceDelta(tx4, s3, delta)).toBe(false);

  // Aborted transaction rejects without issuing any write.
  let aborted = false;
  const tx5 = bind(createWorkspaceIndexMutation(fixture.tx), () => aborted);
  const s5 = await readAdmittedWorkspaceStorage(tx5, 'review')!;
  aborted = true;
  fixture.put.mockClear();
  await expect(commitAdmittedWorkspaceDelta(tx5, s5, delta)).rejects.toThrow('aborted');
  expect(fixture.put).not.toHaveBeenCalled();
});

it('refuses mismatched physical deltas and ignores forged head summaries', async () => {
  const fixture = workspaceFixture();
  await admitWorkspace(fixture);
  const mutation = createWorkspaceIndexMutation(fixture.tx);
  const tx = {};
  mutation.bindTransaction(tx, {
    mode: 'readwrite',
    afterPending: (run) => run(),
    serialized: (run) => run(),
    isAborted: () => false,
  });
  const s = await readAdmittedWorkspaceStorage(tx, 'review')!;
  const nextHead = workspaceStorageHead({ ...review, revision: 2 }, []);
  const mismatched = [
    { aggregateId: 'review', deleteOrdinals: [0], putRows: [], head: nextHead },
    {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [],
      head: { ...nextHead, historyLength: 2 },
    },
    {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [{ ...history[0]!, aggregateId: 'other' }],
      head: nextHead,
    },
    {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [history[1]!, history[1]!],
      head: nextHead,
    },
  ];
  fixture.put.mockClear();
  for (const delta of mismatched) {
    expect(await commitAdmittedWorkspaceDelta(tx, s, delta)).toBe(false);
  }
  expect(
    await commitAdmittedWorkspaceDelta(
      tx,
      { ...s },
      { aggregateId: 'review', deleteOrdinals: [], putRows: [], head: nextHead }
    )
  ).toBe(false);
  expect(fixture.put).not.toHaveBeenCalled();

  const forgedHead = {
    ...workspaceStorageHead({ ...review, revision: 2 }, ['forged-summary']),
    [ROW_REFERENCE_FIELD]: ['media:forged'],
  };
  fixture.readHistory.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx, s, {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [],
      head: forgedHead,
    })
  ).toBe(true);
  expect(fixture.readHistory).not.toHaveBeenCalled();
  expect(fixture.rows('video_workspaces').get('review')).toHaveProperty(ROW_REFERENCE_FIELD, [
    'media:review',
    'media:original',
  ]);
});

it('falls back when an admitted workspace is mutated or mismatched against the physical delta', async () => {
  const fixture = workspaceFixture();
  await admitWorkspace(fixture);
  const mutation = createWorkspaceIndexMutation(fixture.tx);
  const tx = {};
  mutation.bindTransaction(tx, {
    mode: 'readwrite',
    afterPending: (run) => run(),
    serialized: (run) => run(),
    isAborted: () => false,
  });
  const s = await readAdmittedWorkspaceStorage(tx, 'review')!;
  const genericParsed = inspectVideoWorkspace({ ...review, revision: 2 }, 'transient').workspace;
  if (!genericParsed) throw new Error('Expected generic parsed workspace');
  expect(getAdmittedVideoWorkspaceSnapshot(genericParsed)).toBeNull();
  const admitted = parseAdmittedVideoWorkspace({ ...review, revision: 2 });
  if (!admitted) throw new Error('Expected admitted workspace');

  // Mutating the returned workspace envelope must not bypass physical delta verification.
  admitted.revision = 99;
  const invalidHead = { ...workspaceStorageHead(admitted, []), historyLength: 99 };
  fixture.put.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx, s, {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [],
      head: invalidHead,
      admittedWorkspace: admitted,
    })
  ).toBe(false);
  expect(fixture.put).not.toHaveBeenCalled();

  // Valid physical delta still commits with exact keys derived independently of forged summaries.
  const validNext = parseAdmittedVideoWorkspace({ ...review, revision: 2 });
  if (!validNext) throw new Error('Expected valid next workspace');
  const validHead = {
    ...workspaceStorageHead(validNext, ['forged-summary']),
    [ROW_REFERENCE_FIELD]: ['media:forged'],
  };
  fixture.readHistory.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx, s, {
      aggregateId: 'review',
      deleteOrdinals: [],
      putRows: [],
      head: validHead,
      admittedWorkspace: validNext,
    })
  ).toBe(true);
  expect(fixture.readHistory).not.toHaveBeenCalled();
  expect(fixture.rows('video_workspaces').get('review')).toHaveProperty(ROW_REFERENCE_FIELD, [
    'media:review',
    'media:original',
  ]);
});

it('binds aligned format5 reads without deep-freezing unchanged raw rows and refuses mismatched deltas', async () => {
  const fixture = workspaceFixture();
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const op1: ReviewOperation = {
    id: 'op-1',
    at: 1,
    target: 'advancedContent',
    before,
    after: {
      ...before,
      webcam: {
        ...createQuickEditWebcam('project-asset:kept', workspace.source, workspace.source),
        enabled: false,
      },
    },
  };
  const op2: ReviewOperation = {
    id: 'op-2',
    at: 2,
    target: 'annotation',
    before: null,
    after: { id: 'note-2', text: 'Note 2', anchor: { kind: 'point', time: 1 } },
  };
  const initial: VideoWorkspace = {
    ...workspace,
    aggregateId: 'review-f5',
    formatVersion: 4,
    project: {
      name: 'Aligned Project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: before,
    },
    history: [op1],
    cursor: 1,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
  };
  const legacyRows = workspaceStorageRows(initial)
    .filter((row) => row.ordinal !== WORKSPACE_CURRENT_DOCUMENT_ORDINAL)
    .map((row) => (row.ordinal === 0 ? { ...row, ui: initial.advanced.ui } : row));
  for (const row of legacyRows) {
    await fixture.mutation.put('video_workspace_history', row, 'put');
  }
  const {
    ui: _ui,
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    historyBytes: _historyBytes,
    historyOperationIds: _historyOperationIds,
    effectSchemas: _effectSchemas,
    baselineSchemaVersion: _baselineSchemaVersion,
    currentDocumentDigest: _currentDocumentDigest,
    referenceCounts: _referenceCounts,
    lastDelta: _lastDelta,
    ...legacyHeadBase
  } = workspaceStorageHead(initial, []);
  await fixture.mutation.put('video_workspaces', { ...legacyHeadBase, formatVersion: 5 }, 'put');

  const capturedNext = parseAdmittedVideoWorkspace({
    ...initial,
    revision: 2,
    history: [op1, op2],
    cursor: 2,
  });
  if (!capturedNext) throw new Error('Expected admitted next workspace');

  const bind = (mutation: ReturnType<typeof createWorkspaceIndexMutation>) => {
    const tx = {};
    mutation.bindTransaction(tx, {
      mode: 'readwrite',
      afterPending: (run) => run(),
      serialized: (run) => run(),
      isAborted: () => false,
    });
    return tx;
  };

  // Aligned canonical read skips deepFreeze on matched raw row 1 while isolating read facts.
  const tx1 = bind(createWorkspaceIndexMutation(fixture.tx));
  const read1 = await readAdmittedWorkspaceSnapshot(tx1, 'review-f5', 'transient', capturedNext)!;
  expect(read1.inspected?.workspace?.history[0]).toBe(capturedNext.history[0]);
  expect(Object.isFrozen(read1.storage.head)).toBe(true);
  const row0 = read1.storage.rows.find((row) => isRecord(row) && row['ordinal'] === 0);
  const row1 = read1.storage.rows.find((row) => isRecord(row) && row['ordinal'] === 1);
  expect(Object.isFrozen(row0)).toBe(true);
  expect(Object.isFrozen(row1)).toBe(false);
  const op = isRecord(row1) ? row1['operation'] : null;
  const after = isRecord(op) ? op['after'] : null;
  const webcamRow = isRecord(after) ? after['webcam'] : null;
  if (!isRecord(webcamRow)) throw new Error('Missing raw webcam row');
  webcamRow['assetId'] = 'project-asset:tampered';

  fixture.readHistory.mockClear();
  const nextHead = {
    ...workspaceStorageHead(capturedNext, ['forged-summary'], 0),
    [ROW_REFERENCE_FIELD]: ['media:forged'],
  };
  expect(
    await commitAdmittedWorkspaceDelta(tx1, read1.storage, {
      aggregateId: 'review-f5',
      deleteOrdinals: [],
      putRows: [
        workspaceStorageCurrentDocumentRow(capturedNext),
        workspaceStorageBaselineRow(capturedNext),
        workspaceStorageOperationRow(capturedNext, 1, 0),
      ],
      head: nextHead,
      admittedWorkspace: capturedNext,
    })
  ).toBe(true);
  expect(fixture.readHistory).not.toHaveBeenCalled();
  expect(fixture.rows('video_workspaces').get('review-f5')).toHaveProperty(ROW_REFERENCE_FIELD, [
    'media:review-f5',
    'project-asset:kept',
  ]);
  // Restore in-memory fixture row1 (real IDB clones on read) before exercising aligned read2.
  webcamRow['assetId'] = 'project-asset:kept';

  // Mismatched or unbranded admitted workspace on an aligned read must fall back conservatively.
  const tx2 = bind(createWorkspaceIndexMutation(fixture.tx));
  const read2 = await readAdmittedWorkspaceSnapshot(tx2, 'review-f5', 'transient', capturedNext)!;
  const otherAdmitted = parseAdmittedVideoWorkspace(
    structuredClone({ ...capturedNext, revision: 3 })
  );
  if (!otherAdmitted) throw new Error('Expected separate admitted workspace');
  fixture.put.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx2, read2.storage, {
      aggregateId: 'review-f5',
      deleteOrdinals: [],
      putRows: [],
      head: workspaceStorageHead(otherAdmitted, [], 0),
      admittedWorkspace: otherAdmitted,
    })
  ).toBe(false);
  expect(
    await commitAdmittedWorkspaceDelta(tx2, read2.storage, {
      aggregateId: 'review-f5',
      deleteOrdinals: [],
      putRows: [],
      head: workspaceStorageHead(otherAdmitted, [], 0),
    })
  ).toBe(false);
  expect(fixture.put).not.toHaveBeenCalled();
});

it('falls back to full parsing for malformed Date, Map, sparse array, extra key, or mismatched alignWith', () => {
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const opBatch: ReviewOperation = {
    id: 'op-batch',
    at: 1,
    target: 'editBatch',
    operations: [
      {
        before: {
          id: 'cut-1',
          kind: 'cut',
          start: 0,
          end: 0.5,
          requestedStart: 0,
          requestedEnd: 0.5,
        },
        after: null,
      },
      {
        before: {
          id: 'cut-2',
          kind: 'cut',
          start: 1,
          end: 1.5,
          requestedStart: 1,
          requestedEnd: 1.5,
        },
        after: null,
      },
    ],
  };
  const opContent: ReviewOperation = {
    id: 'op-content',
    at: 2,
    target: 'advancedContent',
    before,
    after: {
      ...before,
      text: {
        version: 1,
        fragments: [
          {
            id: 'frag-0',
            start: 0,
            end: 1,
            text: 'Exact fragment',
            originalText: '',
            revision: 0,
            timingRevision: 0,
            timeDomain: 'result',
            alignment: 'manual',
            showInVideo: false,
          },
        ],
      },
    },
  };
  const initial: VideoWorkspace = {
    ...workspace,
    aggregateId: 'review-strict-align',
    formatVersion: 4,
    project: {
      name: 'Strict Align Project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    baseline: {
      annotations: [],
      edits: [
        { id: 'cut-1', kind: 'cut', start: 0, end: 0.5, requestedStart: 0, requestedEnd: 0.5 },
        { id: 'cut-2', kind: 'cut', start: 1, end: 1.5, requestedStart: 1, requestedEnd: 1.5 },
      ],
      canvasComments: [],
      advancedContent: before,
    },
    history: [opBatch, opContent],
    cursor: 2,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
  };
  const admitted = parseAdmittedVideoWorkspace(initial);
  if (!admitted) throw new Error('Expected admitted workspace');

  // Exact structural match reuses immutable parser-issued operation references.
  const exact = inspectVideoWorkspace(structuredClone(initial), 'transient', admitted);
  expect(exact.failure).toBeNull();
  expect(exact.workspace?.history[0]).toBe(admitted.history[0]);
  expect(exact.workspace?.history[1]).toBe(admitted.history[1]);

  const cloneRaw = () => structuredClone(initial) as unknown as Record<string, unknown>;

  // Malformed Date in place of a plain object must match unaligned rejection.
  const withDate = cloneRaw();
  const dateOp = (withDate['history'] as Record<string, unknown>[])[1]!;
  (dateOp['after'] as Record<string, unknown>)['audio'] = new Date();
  const dateAligned = inspectVideoWorkspace(withDate, 'transient', admitted);
  expect(dateAligned).toEqual(inspectVideoWorkspace(withDate, 'transient'));
  expect(dateAligned.failure).toMatchObject({
    check: 'history-operation',
    reason: 'invalid',
    operationIndex: 1,
  });

  // Malformed Map in place of a plain object must match unaligned rejection.
  const withMap = cloneRaw();
  const mapOp = (withMap['history'] as Record<string, unknown>[])[1]!;
  (mapOp['after'] as Record<string, unknown>)['audio'] = new Map();
  const mapAligned = inspectVideoWorkspace(withMap, 'transient', admitted);
  expect(mapAligned).toEqual(inspectVideoWorkspace(withMap, 'transient'));
  expect(mapAligned.failure).toMatchObject({
    check: 'history-operation',
    reason: 'invalid',
    operationIndex: 1,
  });

  // Sparse array with matching length must not match a dense admitted array.
  const withSparse = cloneRaw();
  const sparseOp = (withSparse['history'] as Record<string, unknown>[])[1]!;
  const sparseFragments: unknown[] = [];
  sparseFragments.length = 1;
  ((sparseOp['after'] as Record<string, unknown>)['text'] as Record<string, unknown>)['fragments'] =
    sparseFragments;
  const sparseAligned = inspectVideoWorkspace(withSparse, 'transient', admitted);
  expect(sparseAligned).toEqual(inspectVideoWorkspace(withSparse, 'transient'));
  expect(sparseAligned.failure).toMatchObject({
    check: 'history-operation',
    reason: 'invalid',
    operationIndex: 1,
  });

  // Extra key on a strict editBatch step must match unaligned rejection.
  const withStrictExtraKey = cloneRaw();
  const batchOp = (withStrictExtraKey['history'] as Record<string, unknown>[])[0]!;
  const batchSteps = batchOp['operations'] as Record<string, unknown>[];
  batchSteps[0] = { ...batchSteps[0], extra: 1 };
  const strictExtraAligned = inspectVideoWorkspace(withStrictExtraKey, 'transient', admitted);
  expect(strictExtraAligned).toEqual(inspectVideoWorkspace(withStrictExtraKey, 'transient'));
  expect(strictExtraAligned.failure).toMatchObject({
    check: 'history-operation',
    reason: 'invalid',
    operationIndex: 0,
  });

  // Extra top-level key or extra array property falls back to transient parse rather than reusing.
  const withTopExtra = cloneRaw();
  const topExtraHistory = withTopExtra['history'] as Record<string, unknown>[];
  topExtraHistory[1] = { ...topExtraHistory[1], extra: 'ignored' };
  const topExtraAligned = inspectVideoWorkspace(withTopExtra, 'transient', admitted);
  expect(topExtraAligned.failure).toBeNull();
  expect(topExtraAligned.workspace?.history[0]).toBe(admitted.history[0]);
  expect(topExtraAligned.workspace?.history[1]).not.toBe(admitted.history[1]);
  expect('extra' in (topExtraAligned.workspace?.history[1] ?? {})).toBe(false);

  const withArrayExtra = cloneRaw();
  const arrayExtraOp = (withArrayExtra['history'] as Record<string, unknown>[])[1]!;
  const arrayExtraFragments = (
    (arrayExtraOp['after'] as Record<string, unknown>)['text'] as Record<string, unknown>
  )['fragments'] as unknown[] & { extra?: number };
  arrayExtraFragments.extra = 1;
  const arrayExtraAligned = inspectVideoWorkspace(withArrayExtra, 'transient', admitted);
  expect(arrayExtraAligned.failure).toBeNull();
  expect(arrayExtraAligned.workspace?.history[1]).not.toBe(admitted.history[1]);

  // Mismatched source duration or unbranded alignWith must not reuse references.
  const differentDuration = structuredClone(initial);
  differentDuration.source.duration = 4;
  const durationResult = inspectVideoWorkspace(differentDuration, 'transient', admitted);
  expect(durationResult.failure).toBeNull();
  expect(durationResult.workspace?.history[0]).not.toBe(admitted.history[0]);
  expect(durationResult.workspace?.history[1]).not.toBe(admitted.history[1]);

  const unbranded = inspectVideoWorkspace(initial, 'transient').workspace;
  expect(unbranded).not.toBeNull();
  expect(getAdmittedVideoWorkspaceSnapshot(unbranded)).toBeNull();
  const unbrandedResult = inspectVideoWorkspace(structuredClone(initial), 'transient', unbranded);
  expect(unbrandedResult.failure).toBeNull();
  expect(unbrandedResult.workspace?.history[0]).not.toBe(unbranded?.history[0]);
  expect(unbrandedResult.workspace?.history[1]).not.toBe(unbranded?.history[1]);
});

function format6RetentionWorkspace(): VideoWorkspace {
  const baseContent = reviewAdvancedContentBaseline(workspace.advanced);
  const baseCam = {
    ...createQuickEditWebcam('project-asset:base-cam', workspace.source, workspace.source),
    enabled: false,
  };
  const currentCam = {
    ...createQuickEditWebcam('project-asset:current-cam', workspace.source, workspace.source),
    enabled: false,
  };
  const withBaseCam = { ...baseContent, webcam: baseCam };
  const withCurrentCam = { ...baseContent, webcam: currentCam };
  const withRedoMusic = {
    ...withCurrentCam,
    audio: {
      ...withCurrentCam.audio,
      music: [
        {
          id: 'redo-clip',
          assetId: 'project-asset:redo-music',
          timelineStart: 0,
          sourceOffset: 0,
          duration: 1,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      ],
    },
  };
  const op1: ReviewOperation = {
    id: 'op-apply-cam',
    at: 1,
    target: 'advancedContent',
    before: withBaseCam,
    after: withCurrentCam,
  };
  const op2: ReviewOperation = {
    id: 'op-redo-music',
    at: 2,
    target: 'advancedContent',
    before: withCurrentCam,
    after: withRedoMusic,
  };
  return {
    ...workspace,
    aggregateId: 'review-f6-refs',
    sourceMediaId: 'original',
    formatVersion: 4,
    project: {
      name: 'Format 6 Refs',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withBaseCam },
    advanced: { ...workspace.advanced, webcam: baseCam },
    history: [op1, op2],
    cursor: 1,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
  };
}

it('projects per-row retention refs for format 6 ordinal -1, baseline, applied, and redo rows', async () => {
  const ws = format6RetentionWorkspace();
  const f6Head = workspaceStorageHead(ws, ['forged-summary'], 0);
  const f6Rows = workspaceStorageRows(ws, 0);
  expect(f6Head.formatVersion).toBe(7);

  const rowCurrent = f6Rows.find((row) => row.ordinal === WORKSPACE_CURRENT_DOCUMENT_ORDINAL)!;
  const rowBaseline = f6Rows.find((row) => row.ordinal === 0)!;
  const rowApplied = f6Rows.find((row) => row.ordinal === 1)!;
  const rowRedo = f6Rows.find((row) => row.ordinal === 2)!;
  expect(projectWorkspaceHistoryRowReferenceKeys(rowCurrent)).toEqual([
    'project-asset:current-cam',
  ]);
  expect(projectWorkspaceHistoryRowReferenceKeys(rowBaseline)).toEqual(['project-asset:base-cam']);
  expect(projectWorkspaceHistoryRowReferenceKeys(rowApplied)).toEqual(
    expect.arrayContaining(['project-asset:base-cam', 'project-asset:current-cam'])
  );
  expect(projectWorkspaceHistoryRowReferenceKeys(rowRedo)).toEqual(
    expect.arrayContaining(['project-asset:current-cam', 'project-asset:redo-music'])
  );
  expect(
    projectWorkspaceHistoryRowReferenceKeys({ aggregateId: ws.aggregateId, ordinal: -2 })
  ).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(
    projectWorkspaceHistoryRowReferenceKeys({
      aggregateId: ws.aggregateId,
      ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
      effectSnapshots: [{ assets: [{ assetId: 'project-asset:effect-sprite' }] }],
    })
  ).toEqual(['project-asset:effect-sprite']);
  expect(
    projectWorkspaceHistoryRowReferenceKeys({
      aggregateId: ws.aggregateId,
      ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
      effectSnapshots: [{ assets: [{ assetId: 'project-asset:effect-sprite' }] }],
      extra: true,
    })
  ).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(
    projectWorkspaceHistoryRowReferenceKeys({ aggregateId: ws.aggregateId, ordinal: -3 })
  ).toEqual([UNKNOWN_HISTORY_REFERENCES]);

  const fixture = workspaceFixture();
  for (const row of f6Rows) {
    await fixture.mutation.put('video_workspace_history', row, 'put');
  }
  for (const row of fixture.rows('video_workspace_history').values()) {
    expect(row).toHaveProperty(ROW_REFERENCE_FIELD, [UNKNOWN_HISTORY_REFERENCES]);
  }
  await fixture.mutation.put('video_workspaces', f6Head, 'put');

  expect(fixture.rows('video_workspaces').get(ws.aggregateId)).toHaveProperty(
    ROW_REFERENCE_FIELD,
    expect.arrayContaining([
      'media:review-f6-refs',
      'media:original',
      'project-asset:base-cam',
      'project-asset:current-cam',
      'project-asset:redo-music',
    ])
  );
  expect(fixture.rows('video_workspace_history').get(fixtureRowKey(rowCurrent))).toHaveProperty(
    ROW_REFERENCE_FIELD,
    ['project-asset:current-cam']
  );
  expect(fixture.rows('video_workspace_history').get(fixtureRowKey(rowBaseline))).toHaveProperty(
    ROW_REFERENCE_FIELD,
    ['project-asset:base-cam']
  );
  expect(fixture.rows('video_workspace_history').get(fixtureRowKey(rowRedo))).toHaveProperty(
    ROW_REFERENCE_FIELD,
    expect.arrayContaining(['project-asset:current-cam', 'project-asset:redo-music'])
  );

  // Deleting ordinal -1 invalidates the head before removing ordinal -1.
  await fixture.mutation.delete('video_workspace_history', [
    ws.aggregateId,
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  ]);
  expect(fixture.rows('video_workspaces').get(ws.aggregateId)).toHaveProperty(ROW_REFERENCE_FIELD, [
    UNKNOWN_HISTORY_REFERENCES,
  ]);

  // Re-admitting restores per-row keys; deleting head marks all rows including redo unknown.
  await fixture.mutation.put('video_workspace_history', rowCurrent, 'put');
  await fixture.mutation.put('video_workspaces', f6Head, 'put');
  await fixture.mutation.delete('video_workspaces', ws.aggregateId);
  for (const row of fixture.rows('video_workspace_history').values()) {
    expect(row).toHaveProperty(ROW_REFERENCE_FIELD, [UNKNOWN_HISTORY_REFERENCES]);
  }
});

it('admits format 6 delta updates including ordinal -1 and refuses deleting ordinal -1', async () => {
  const ws = format6RetentionWorkspace();
  const fixture = workspaceFixture();
  for (const row of workspaceStorageRows(ws, 0)) {
    await fixture.mutation.put('video_workspace_history', row, 'put');
  }
  await fixture.mutation.put('video_workspaces', workspaceStorageHead(ws, [], 0), 'put');

  const mutation = createWorkspaceIndexMutation(fixture.tx);
  const tx = {};
  mutation.bindTransaction(tx, {
    mode: 'readwrite',
    afterPending: (run) => run(),
    serialized: (run) => run(),
    isAborted: () => false,
  });
  const s = await readAdmittedWorkspaceStorage(tx, ws.aggregateId)!;
  const nextAtRedo = parseAdmittedVideoWorkspace({ ...ws, revision: 2, cursor: 2 });
  if (!nextAtRedo) throw new Error('Expected admitted next format 6 workspace');
  const nextHead = {
    ...workspaceStorageHead(nextAtRedo, ['forged-summary'], 0),
    [ROW_REFERENCE_FIELD]: ['media:forged'],
  };
  const nextCurrent = workspaceStorageCurrentDocumentRow(nextAtRedo);

  // Deleting ordinal -1 through a delta must be refused without writes.
  fixture.put.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx, s, {
      aggregateId: ws.aggregateId,
      deleteOrdinals: [WORKSPACE_CURRENT_DOCUMENT_ORDINAL],
      putRows: [],
      head: nextHead,
      admittedWorkspace: nextAtRedo,
    })
  ).toBe(false);
  expect(fixture.put).not.toHaveBeenCalled();

  // Valid cursor delta updates ordinal -1 per-row refs and head without re-reading history.
  fixture.readHistory.mockClear();
  expect(
    await commitAdmittedWorkspaceDelta(tx, s, {
      aggregateId: ws.aggregateId,
      deleteOrdinals: [],
      putRows: [nextCurrent],
      head: nextHead,
      admittedWorkspace: nextAtRedo,
    })
  ).toBe(true);
  expect(fixture.readHistory).not.toHaveBeenCalled();
  expect(fixture.rows('video_workspace_history').get(fixtureRowKey(nextCurrent))).toHaveProperty(
    ROW_REFERENCE_FIELD,
    expect.arrayContaining(['project-asset:current-cam', 'project-asset:redo-music'])
  );
});

it('invalidates new format 6 head metadata and lastDelta receipt on generic raw writes', async () => {
  const ws = format6RetentionWorkspace();
  const fixture = workspaceFixture();
  const f6Rows = workspaceStorageRows(ws, 0);
  for (const row of f6Rows) {
    await fixture.mutation.put('video_workspace_history', row, 'put');
  }
  const f6Head = {
    ...workspaceStorageHead(ws, [], 0),
    lastDelta: {
      requestToken: 'tok-raw-invalidate',
      requestDigest: 'f'.repeat(64),
      ack: {
        aggregateId: ws.aggregateId,
        revision: ws.revision,
        draftRevision: null,
        cursor: ws.cursor,
        historyLength: ws.history.length,
        historyStart: 0,
        updatedAt: ws.updatedAt,
        requestToken: 'tok-raw-invalidate',
      },
    },
  };
  await fixture.mutation.put('video_workspaces', f6Head, 'put');
  const admittedHead = fixture.rows('video_workspaces').get(ws.aggregateId) as Record<
    string,
    unknown
  >;
  expect(admittedHead['historyOperationIds']).toEqual(['op-apply-cam', 'op-redo-music']);
  expect(admittedHead['baselineSchemaVersion']).toBe(ws.baseline?.advancedContent.schemaVersion);
  expect(admittedHead['currentDocumentDigest']).toMatch(/^[0-9a-f]{64}$/);
  expect(admittedHead['effectSchemas']).toEqual([]);
  expect(admittedHead['lastDelta']).toBeDefined();

  // Generic raw history write must invalidate all Format 6 derived metadata and receipt.
  await fixture.mutation.put('video_workspace_history', f6Rows[0], 'put');
  const invalidatedHead = fixture.rows('video_workspaces').get(ws.aggregateId) as Record<
    string,
    unknown
  >;
  expect(invalidatedHead[ROW_REFERENCE_FIELD]).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(invalidatedHead).not.toHaveProperty('hasEffectSnapshotsRow');
  expect(invalidatedHead).not.toHaveProperty('historyOperationIds');
  expect(invalidatedHead).not.toHaveProperty('effectSchemas');
  expect(invalidatedHead).not.toHaveProperty('baselineSchemaVersion');
  expect(invalidatedHead).not.toHaveProperty('currentDocumentDigest');
  expect(invalidatedHead).not.toHaveProperty('historyBytes');
  expect(invalidatedHead).not.toHaveProperty('referenceCounts');
  expect(invalidatedHead).not.toHaveProperty('lastDelta');
});

it('invalidates format 7 head on raw -2 delete; refuses -2/baseline snapshots', async () => {
  const ws: VideoWorkspace = { ...format6RetentionWorkspace(), effectSnapshots: [] };
  const fixture = workspaceFixture();
  const rows = workspaceStorageRows(ws, 0);
  for (const row of rows) {
    await fixture.mutation.put('video_workspace_history', row, 'put');
  }
  const head = workspaceStorageHead(ws, [], 0);
  await fixture.mutation.put('video_workspaces', head, 'put');

  const mutation = createWorkspaceIndexMutation(fixture.tx);
  const tx = {};
  mutation.bindTransaction(tx, {
    mode: 'readwrite',
    afterPending: (run) => run(),
    serialized: (run) => run(),
    isAborted: () => false,
  });
  const handle = await readAdmittedWorkspacePointHead(tx, ws.aggregateId)!;
  expect(handle.head).toMatchObject({ formatVersion: 7, hasEffectSnapshotsRow: true });

  // Point delta must refuse reading, putting, or deleting ordinal -2, and refuse effectSnapshots on ordinal 0.
  expect(
    await readAdmittedWorkspacePointRow(tx, handle, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
  ).toBeUndefined();
  fixture.put.mockClear();
  expect(
    await commitAdmittedWorkspacePointDelta(tx, handle, {
      aggregateId: ws.aggregateId,
      deleteOrdinals: [],
      putRows: [
        {
          aggregateId: ws.aggregateId,
          ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
          effectSnapshots: [],
        },
      ],
      head,
    })
  ).toBe(false);
  expect(
    await commitAdmittedWorkspacePointDelta(tx, handle, {
      aggregateId: ws.aggregateId,
      deleteOrdinals: [WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL],
      putRows: [],
      head,
    })
  ).toBe(false);
  const malformedBaselineRow = {
    ...workspaceStorageBaselineRow(ws),
    effectSnapshots: [],
  } as unknown as VideoWorkspaceHistoryRow;
  expect(
    await commitAdmittedWorkspacePointDelta(tx, handle, {
      aggregateId: ws.aggregateId,
      deleteOrdinals: [],
      putRows: [malformedBaselineRow],
      head,
    })
  ).toBe(false);
  expect(fixture.put).not.toHaveBeenCalled();

  // Raw proxy delete on [id, -2] invalidates the format 7 head including hasEffectSnapshotsRow.
  await fixture.mutation.delete('video_workspace_history', [
    ws.aggregateId,
    WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  ]);
  const invalidated = fixture.rows('video_workspaces').get(ws.aggregateId) as Record<
    string,
    unknown
  >;
  expect(invalidated[ROW_REFERENCE_FIELD]).toEqual([UNKNOWN_HISTORY_REFERENCES]);
  expect(invalidated).not.toHaveProperty('hasEffectSnapshotsRow');
  expect(invalidated).not.toHaveProperty('historyOperationIds');
});

it('keeps unknown references until a complete ramp head verifies the rows', async () => {
  const fixture = workspaceFixture();
  const model = { ...sequenceBackupWorkspace(0), formatVersion: 7 as const };
  const id = model.aggregateId;
  const { head, rows } = prepareRampWorkspaceStorage(model, () => ['forged'])!;
  const readHead = () => fixture.rows('video_workspaces').get(id);
  const writeHead = () => fixture.mutation.put('video_workspaces', head, 'put');
  const writeRow = (row: unknown) => fixture.mutation.put('video_workspace_history', row, 'put');
  const unknown = {
    [ROW_REFERENCE_FIELD]: [UNKNOWN_HISTORY_REFERENCES],
    usageReferenceKeys: [],
  };
  const redo = rows.at(-1)!;
  for (const row of rows.slice(0, -1)) await writeRow(row);
  await writeHead();
  expect(readHead()).toMatchObject(unknown);
  await writeRow(redo);
  expect(readHead()).toMatchObject(unknown);
  await writeHead();
  const verified = {
    [ROW_REFERENCE_FIELD]: expect.arrayContaining([
      rowReferenceKey('media', 'recording:one'),
      rowReferenceKey('media', 'project-asset:two'),
    ]),
  };
  expect(readHead()).toMatchObject(verified);
  expect(readHead()).not.toHaveProperty('usageReferenceKeys', ['forged']);
  for (const row of fixture.rows('video_workspace_history').values())
    expect(row).toMatchObject({ [ROW_REFERENCE_FIELD]: [] });
  await writeRow({ ...redo, operation: null });
  expect(readHead()).toMatchObject(unknown);
  await writeHead();
  expect(readHead()).toMatchObject(unknown);
  await writeRow(redo);
  await writeHead();
  expect(readHead()).toMatchObject(verified);
  await fixture.mutation.delete('video_workspace_history', [id, 0]);
  expect(readHead()).toMatchObject(unknown);
});
