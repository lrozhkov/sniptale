import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createReviewCaptionSettings } from '../../../features/video/review/text-document';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import type { ReviewDocument, ReviewOperation } from '../../../features/video/review/types';
import { reviewOperationEncodedBytes } from '../../../features/video/review/validation';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  withRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { createProjectAssetEntry } from '../projects/index.test-support';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';
import type { VideoWorkspace } from './contracts';
import {
  projectWorkspaceHistoryRowReferenceKeys,
  projectWorkspaceReferenceKeys,
} from './index-projection';
import { deleteVideoWorkspaceProject } from './project-commands';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  computeReviewDocumentDigest,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import { createReviewWorkspaceStoreFixture } from './store.test-support';

const observed = vi.hoisted(() => ({
  database: vi.fn(),
  writes: Promise.resolve<unknown>(undefined),
  parse: vi.fn(),
  parseAdmitted: vi.fn(),
  inspect: vi.fn(),
  replay: vi.fn(),
  materialize: vi.fn(),
  lifecycleLock: vi.fn(),
  listReadyJournals: vi.fn(),
  headGets: 0,
  headPuts: 0,
  historyPointGets: [] as number[],
  historyGetAllCalls: 0,
  historyGetAllKeysCalls: 0,
  historyPuts: [] as number[],
  historyDeletes: [] as number[],
  failHeadPut: false,
  beforeHeadPut: null as (() => Promise<void>) | null,
}));

vi.mock('./parser', async (load) => {
  const actual = await load<typeof import('./parser')>();
  observed.parse.mockImplementation(actual.parseVideoWorkspace);
  observed.parseAdmitted.mockImplementation(actual.parseAdmittedVideoWorkspace);
  observed.inspect.mockImplementation(actual.inspectVideoWorkspace);
  return {
    ...actual,
    parseVideoWorkspace: observed.parse,
    parseAdmittedVideoWorkspace: observed.parseAdmitted,
    inspectVideoWorkspace: observed.inspect,
  };
});
vi.mock('../../../features/video/review/document', async (load) => {
  const actual = await load<typeof import('../../../features/video/review/document')>();
  observed.replay.mockImplementation(actual.replayReviewHistory);
  return {
    ...actual,
    replayReviewHistory: observed.replay,
  };
});
vi.mock('./storage-format', async (load) => {
  const actual = await load<typeof import('./storage-format')>();
  observed.materialize.mockImplementation(actual.materializeWorkspaceStorage);
  return {
    ...actual,
    materializeWorkspaceStorage: observed.materialize,
  };
});
vi.mock('../infrastructure/indexed-db/core', async (load) => ({
  ...(await load<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: observed.database,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    const pending = observed.writes.then(async () => operation(await observed.database()));
    observed.writes = pending.catch(() => undefined);
    return pending;
  },
}));
vi.mock('../infrastructure/mutation-barrier', async (load) => ({
  ...(await load<typeof import('../infrastructure/mutation-barrier')>()),
  runWithDurableAssetLifecycleLock: async <T>(
    operation: (permit: unknown) => Promise<T>
  ): Promise<T> => {
    observed.lifecycleLock();
    return operation({} as never);
  },
}));
vi.mock('../assets/opfs-store', async (load) => ({
  ...(await load<typeof import('../assets/opfs-store')>()),
  listReadyJournals: async () => {
    observed.listReadyJournals();
    return [];
  },
}));
vi.mock('../assets', async (load) => ({
  ...(await load<typeof import('../assets')>()),
  completePhysicalDeleteOperation: async () => undefined,
}));

import {
  openVideoWorkspace,
  publishVideoWorkspaceDelta,
  readVideoWorkspace,
  saveVideoWorkspaceDraft,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspaceDeltaAck,
} from './store';

const id = 'recording:beta-v1-recording';
const assetId = 'beta-v1-recording-asset';
const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
const COMPACT_ACK_KEYS = new Set([
  'aggregateId',
  'revision',
  'draftRevision',
  'cursor',
  'historyLength',
  'historyStart',
  'updatedAt',
  'requestToken',
  'typing',
  'checkpointReceipt',
]);

let rows: Map<string, Map<string, unknown>>;

function resetCounters() {
  observed.parse.mockClear();
  observed.parseAdmitted.mockClear();
  observed.inspect.mockClear();
  observed.replay.mockClear();
  observed.materialize.mockClear();
  observed.lifecycleLock.mockClear();
  observed.listReadyJournals.mockClear();
  observed.headGets = 0;
  observed.headPuts = 0;
  observed.historyPointGets.length = 0;
  observed.historyGetAllCalls = 0;
  observed.historyGetAllKeysCalls = 0;
  observed.historyPuts.length = 0;
  observed.historyDeletes.length = 0;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function seedProjectAsset(name: string) {
  const refAssetId = `${name}-asset`;
  rows.get('project_assets')!.set(
    name,
    createProjectAssetEntry({
      id: name,
      assetId: refAssetId,
      mimeType: source.mimeType,
      size: source.size,
    })
  );
  rows.get('asset_refs')!.set(refAssetId, {
    assetId: refAssetId,
    createdAt: 1,
    mimeType: source.mimeType,
    size: source.size,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${refAssetId}` },
  });
  rows.get('asset_owners')!.set(JSON.stringify(['project-asset', name, 'body']), {
    assetId: refAssetId,
    ownerKind: 'project-asset',
    ownerId: name,
    role: 'body',
  });
}

function buildAnnotationHistory(count: number, prefix = 'op'): ReviewOperation[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    at: index + 1,
    target: 'annotation' as const,
    before: null,
    after: {
      id: `note-${prefix}-${index}`,
      text: `Seeded note ${index}`,
      anchor: { kind: 'point' as const, time: (index % 10) + 1 },
    },
  }));
}

function seedFormat6Workspace(options: {
  history: ReviewOperation[];
  cursor?: number;
  historyStart?: number;
  revision?: number;
  generation?: string;
  advanced?: VideoWorkspace['advanced'];
  baseline?: ReviewDocument;
  effectSnapshots?: VideoWorkspace['effectSnapshots'];
  typing?: VideoWorkspace['typing'];
}): VideoWorkspace {
  const advanced = options.advanced ?? createQuickEditAdvancedState();
  const baseline =
    options.baseline ??
    ({
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    } satisfies ReviewDocument);
  const workspace: VideoWorkspace = {
    aggregateId: id,
    generation: options.generation ?? 'gen-format6-1',
    formatVersion: 4,
    project: {
      name: 'beta-v1.webm',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    },
    baseline,
    ...(options.effectSnapshots ? { effectSnapshots: options.effectSnapshots } : {}),
    ...(options.typing ? { typing: options.typing } : {}),
    source,
    sourceAssetId: assetId,
    revision: options.revision ?? 1,
    history: options.history,
    cursor: options.cursor ?? options.history.length,
    advanced,
    createdAt: 1,
    updatedAt: 1,
  };
  const historyStart = options.historyStart ?? 0;
  const currentDocument = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    baseline
  );
  const indexed = withReviewWorkspaceUsage(workspace);
  const head = workspaceStorageHead(workspace, indexed.usageReferenceKeys, historyStart);
  const physicalRows = workspaceStorageRows(workspace, historyStart, currentDocument);
  const headRefKeys = projectWorkspaceReferenceKeys(head, physicalRows);
  rows.get('video_workspaces')!.set(id, withRowReferenceMetadata(head, headRefKeys));
  for (const row of physicalRows) {
    rows
      .get('video_workspace_history')!
      .set(
        JSON.stringify([id, row.ordinal]),
        withRowReferenceMetadata(row, projectWorkspaceHistoryRowReferenceKeys(row))
      );
  }
  return workspace;
}

function assertCompactAck(ack: VideoWorkspaceDeltaAck, forbiddenUserStrings: string[]) {
  for (const key of Object.keys(ack)) {
    expect(COMPACT_ACK_KEYS.has(key)).toBe(true);
  }
  expect(ack).not.toHaveProperty('workspace');
  expect(ack).not.toHaveProperty('history');
  expect(ack).not.toHaveProperty('baseline');
  expect(ack).not.toHaveProperty('document');
  expect(ack).not.toHaveProperty('advanced');
  expect(ack).not.toHaveProperty('draft');
  const serialized = JSON.stringify(ack);
  for (const secret of forbiddenUserStrings) {
    expect(serialized).not.toContain(secret);
  }
}

function assertZeroFullPathWork() {
  expect(observed.historyGetAllCalls).toBe(0);
  expect(observed.historyGetAllKeysCalls).toBe(0);
  expect(observed.parse).not.toHaveBeenCalled();
  expect(observed.parseAdmitted).not.toHaveBeenCalled();
  expect(observed.inspect).not.toHaveBeenCalled();
  expect(observed.replay).not.toHaveBeenCalled();
  expect(observed.materialize).not.toHaveBeenCalled();
}

function assertFormat6RowRefs() {
  const storedHead = rows.get('video_workspaces')!.get(id);
  const storedHistory = [...rows.get('video_workspace_history')!.values()].filter(
    (row) => isRecord(row) && row['aggregateId'] === id
  );
  expect(storedHead).toMatchObject({
    formatVersion: 7,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(storedHead, storedHistory),
  });
  for (const row of storedHistory) {
    expect(row).toHaveProperty(ROW_REFERENCE_FIELD, projectWorkspaceHistoryRowReferenceKeys(row));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  observed.writes = Promise.resolve();
  observed.failHeadPut = false;
  observed.beforeHeadPut = null;
  resetCounters();
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  rows = fixture.rows;
  observed.database.mockResolvedValue(
    withIndexedRowProjections({
      transaction: (stores: string[], mode: IDBTransactionMode) => {
        const tx = fixture.database.transaction(stores, mode);
        return {
          abort: () => tx.abort(),
          get done() {
            return tx.done;
          },
          objectStore: (name: string) => {
            const store = tx.objectStore(name);
            return {
              ...store,
              get: (key: IDBValidKey) => {
                if (name === 'video_workspaces') observed.headGets++;
                if (
                  name === 'video_workspace_history' &&
                  Array.isArray(key) &&
                  typeof key[1] === 'number'
                ) {
                  observed.historyPointGets.push(key[1]);
                }
                return store.get(key);
              },
              index: (indexName: string) => {
                const idx = store.index(indexName);
                return {
                  ...idx,
                  getAll: (key: IDBValidKey) => {
                    if (name === 'video_workspace_history' && indexName === 'aggregateId') {
                      observed.historyGetAllCalls++;
                    }
                    return idx.getAll(key);
                  },
                  getAllKeys: (key: IDBValidKey, count?: number) => {
                    if (name === 'video_workspace_history' && indexName === 'aggregateId') {
                      observed.historyGetAllKeysCalls++;
                    }
                    return idx.getAllKeys(key, count);
                  },
                };
              },
              put: async (value: unknown): Promise<IDBValidKey> => {
                if (name === 'video_workspaces') {
                  if (observed.beforeHeadPut) await observed.beforeHeadPut();
                  if (observed.failHeadPut) {
                    throw new DOMException('No space', 'QuotaExceededError');
                  }
                  observed.headPuts++;
                }
                if (
                  name === 'video_workspace_history' &&
                  isRecord(value) &&
                  typeof value['ordinal'] === 'number'
                ) {
                  observed.historyPuts.push(value['ordinal']);
                }
                await store.put(value);
                return '';
              },
              add: async (value: unknown): Promise<IDBValidKey> => {
                await store.add(value);
                return '';
              },
              delete: async (key: IDBValidKey | IDBKeyRange): Promise<void> => {
                if (
                  name === 'video_workspace_history' &&
                  Array.isArray(key) &&
                  typeof key[1] === 'number'
                ) {
                  observed.historyDeletes.push(key[1]);
                }
                if (typeof key === 'string' || typeof key === 'number' || Array.isArray(key)) {
                  await store.delete(key);
                }
              },
              openCursor: async () => null,
            };
          },
        };
      },
    })
  );
});

it.each(['append', 'ui'] as const)(
  'publishes %s delta on an 818-op format 6 workspace with bounded point I/O and exact cold reload',
  async (kind) => {
    const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(818) });
    const nextUi = {
      ...seeded.advanced.ui,
      overlaysVisible: !seeded.advanced.ui.overlaysVisible,
      liveSeekEnabled: !seeded.advanced.ui.liveSeekEnabled,
    };
    const appendedOp: ReviewOperation = {
      id: 'op-818',
      at: 900,
      target: 'annotation',
      before: null,
      after: {
        id: 'note-818',
        text: 'Private user annotation payload',
        anchor: { kind: 'point', time: 4 },
      },
    };
    const request: PublishVideoWorkspaceDeltaRequest = {
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: `attempt-${kind}-818`,
      delta:
        kind === 'append' ? { kind: 'append', operation: appendedOp } : { kind: 'ui', ui: nextUi },
    };

    resetCounters();
    const ack = await publishVideoWorkspaceDelta(request);

    assertZeroFullPathWork();
    expect(observed.headGets).toBe(1);
    expect(observed.headPuts).toBe(1);
    expect(observed.historyDeletes).toEqual([]);
    if (kind === 'append') {
      expect(observed.historyPointGets.length).toBeLessThanOrEqual(2);
      expect(observed.historyPointGets).toContain(WORKSPACE_CURRENT_DOCUMENT_ORDINAL);
      expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        819,
      ]);
      expect(ack).toMatchObject({
        aggregateId: id,
        revision: seeded.revision + 1,
        draftRevision: null,
        cursor: 819,
        historyLength: 819,
        historyStart: 0,
        requestToken: request.requestToken,
      });
    } else {
      expect(observed.historyPointGets).toEqual([]);
      expect(observed.historyPuts).toEqual([]);
      expect(ack).toMatchObject({
        aggregateId: id,
        revision: seeded.revision + 1,
        draftRevision: null,
        cursor: 818,
        historyLength: 818,
        historyStart: 0,
        requestToken: request.requestToken,
      });
    }
    assertCompactAck(ack, ['Private user annotation payload', 'Seeded note 0']);
    assertFormat6RowRefs();

    const reloaded = await readVideoWorkspace(id);
    if (!reloaded) throw new Error('Expected cold reload after narrow delta.');
    expect(reloaded.workspace.revision).toBe(ack.revision);
    expect(reloaded.workspace.cursor).toBe(ack.cursor);
    expect(reloaded.workspace.history).toHaveLength(ack.historyLength);
    if (kind === 'append') {
      expect(reloaded.workspace.history.at(-1)).toEqual(appendedOp);
    } else {
      expect(reloaded.workspace.advanced.ui).toEqual(nextUi);
    }
    const storedCurrent = rows
      .get('video_workspace_history')!
      .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL])) as
      | { document: ReviewDocument }
      | undefined;
    expect(storedCurrent?.document).toEqual(
      replayReviewHistory(
        reloaded.workspace.history,
        reloaded.workspace.cursor,
        reloaded.workspace.source,
        reviewDocumentBaseline(reloaded.workspace)
      )
    );
  }
);

it.each(['redo-branch', 'typing', 'undo', 'compaction'] as const)(
  'handles %s narrow delta with bounded I/O, exact cold reload, and retention refs',
  async (scenario) => {
    if (scenario === 'redo-branch') {
      seedProjectAsset('redo-cam');
      seedProjectAsset('branch-cam');
      const advanced = createQuickEditAdvancedState();
      const baseContent = reviewAdvancedContentBaseline(advanced);
      const redoCam = {
        ...createQuickEditWebcam('project-asset:redo-cam', source, source),
        enabled: false,
      };
      const branchCam = {
        ...createQuickEditWebcam('project-asset:branch-cam', source, source),
        enabled: false,
      };
      const op0 = buildAnnotationHistory(1, 'keep')[0]!;
      const op1: ReviewOperation = {
        id: 'redo-op-1',
        at: 2,
        target: 'advancedContent',
        before: baseContent,
        after: { ...baseContent, webcam: redoCam },
      };
      const seeded = seedFormat6Workspace({ history: [op0, op1], cursor: 1, advanced });
      const branchOp: ReviewOperation = {
        id: 'branch-op-1',
        at: 3,
        target: 'advancedContent',
        before: baseContent,
        after: { ...baseContent, webcam: branchCam },
      };

      resetCounters();
      const ack = await publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: seeded.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: 'attempt-redo-branch',
        delta: { kind: 'append', operation: branchOp },
      });

      expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
      expect(observed.listReadyJournals).toHaveBeenCalledTimes(1);
      expect(observed.historyGetAllCalls).toBeGreaterThan(0);
      expect(observed.parse).toHaveBeenCalled();
      expect(observed.inspect).toHaveBeenCalled();
      // Full fallback writes 2 heads: generic invalidation on delete, then replacement + receipt.
      expect(observed.headPuts).toBe(2);
      expect([...observed.historyDeletes].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        0,
        1,
        2,
      ]);
      // Generic replacement writes each row unadmitted first, then head admission rewrites refs.
      expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        0,
        0,
        1,
        1,
        2,
        2,
      ]);
      expect(ack).toMatchObject({ cursor: 2, historyLength: 2, historyStart: 0 });
      assertFormat6RowRefs();
      const storedHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
      expect(storedHead).toMatchObject({
        lastDelta: { requestToken: 'attempt-redo-branch', ack },
      });
      const headRefs = storedHead[ROW_REFERENCE_FIELD] as string[];
      expect(headRefs).toContain('project-asset:branch-cam');
      expect(headRefs).not.toContain('project-asset:redo-cam');
      const reloaded = await readVideoWorkspace(id);
      expect(reloaded?.workspace.history.map((op) => op.id)).toEqual(['keep-0', 'branch-op-1']);
      return;
    }

    if (scenario === 'typing') {
      const advanced = createQuickEditAdvancedState();
      advanced.text = {
        version: 1,
        fragments: [
          {
            id: 'fragment-0',
            start: 0,
            end: 3,
            text: 'Initial',
            originalText: 'Initial',
            revision: 0,
            timingRevision: 0,
            timeDomain: 'result',
            alignment: 'manual',
            showInVideo: false,
          },
        ],
      };
      const baseContent = reviewAdvancedContentBaseline(advanced);
      const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(3), advanced });
      const actionId = '11111111-1111-4111-8111-111111111111';
      const writeId1 = '22222222-2222-4222-8222-222222222222';
      const writeId2 = '33333333-3333-4333-8333-333333333333';
      const target = { kind: 'text' as const, fragmentId: 'fragment-0', field: 'text' as const };
      const after1 = {
        ...baseContent,
        text: {
          ...baseContent.text!,
          fragments: [{ ...baseContent.text!.fragments[0]!, text: 'Typed A', revision: 1 }],
        },
      };
      const after2 = {
        ...baseContent,
        text: {
          ...baseContent.text!,
          fragments: [{ ...baseContent.text!.fragments[0]!, text: 'Typed AB', revision: 2 }],
        },
      };

      resetCounters();
      const firstAck = await publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: seeded.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: 'attempt-typing-1',
        delta: {
          kind: 'typing',
          change: {
            actionId,
            target,
            writeId: writeId1,
            continuation: false,
            before: baseContent,
            after: after1,
            at: 10,
          },
        },
      });
      assertZeroFullPathWork();
      assertCompactAck(firstAck, ['Typed A', 'Initial']);
      expect(firstAck).toMatchObject({
        cursor: 4,
        historyLength: 4,
        typing: { actionId, target, writeId: writeId1, operationId: actionId },
      });

      resetCounters();
      const secondAck = await publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: firstAck.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: 'attempt-typing-2',
        delta: {
          kind: 'typing',
          change: {
            actionId,
            target,
            writeId: writeId2,
            continuation: true,
            before: after1,
            after: after2,
            at: 11,
          },
        },
      });
      assertZeroFullPathWork();
      assertCompactAck(secondAck, ['Typed AB', 'Typed A']);
      expect([...observed.historyPointGets].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        4,
      ]);
      expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        4,
      ]);
      expect(secondAck).toMatchObject({
        cursor: 4,
        historyLength: 4,
        typing: { actionId, target, writeId: writeId2, operationId: actionId },
      });
      assertFormat6RowRefs();
      const reloaded = await readVideoWorkspace(id);
      const tail = reloaded?.workspace.history.at(-1);
      expect(tail?.target).toBe('advancedContent');
      if (tail?.target === 'advancedContent') {
        expect(tail.before.text?.fragments[0]?.text).toBe('Initial');
        expect(tail.after.text?.fragments[0]?.text).toBe('Typed AB');
      }
      return;
    }

    if (scenario === 'undo') {
      const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(3), cursor: 3 });
      resetCounters();
      const ack = await publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: seeded.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: 'attempt-undo',
        delta: { kind: 'cursor', direction: 'undo' },
      });
      assertZeroFullPathWork();
      expect([...observed.historyPointGets].sort((a, b) => a - b)).toEqual([
        WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
        3,
      ]);
      expect(observed.historyPuts).toEqual([WORKSPACE_CURRENT_DOCUMENT_ORDINAL]);
      expect(observed.historyDeletes).toEqual([]);
      expect(ack).toMatchObject({
        revision: seeded.revision + 1,
        cursor: 2,
        historyLength: 3,
        historyStart: 0,
      });
      assertFormat6RowRefs();
      const reloaded = await readVideoWorkspace(id);
      expect(reloaded?.workspace.cursor).toBe(2);
      const storedCurrent = rows
        .get('video_workspace_history')!
        .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL])) as {
        document: ReviewDocument;
      };
      expect(storedCurrent.document.annotations).toHaveLength(2);
      return;
    }

    // compaction: crossing EDITOR_HISTORY_LIMITS.maxActions folds oldest prefix into ordinal 0
    seedProjectAsset('compacted-cam');
    const advanced = createQuickEditAdvancedState();
    const baseContent = reviewAdvancedContentBaseline(advanced);
    const compactedCam = {
      ...createQuickEditWebcam('project-asset:compacted-cam', source, source),
      enabled: false,
    };
    const firstCamOp: ReviewOperation = {
      id: 'op-compact-0',
      at: 1,
      target: 'advancedContent',
      before: baseContent,
      after: { ...baseContent, webcam: compactedCam },
    };
    const restOps = buildAnnotationHistory(EDITOR_HISTORY_LIMITS.maxActions - 1, 'fill');
    const seeded = seedFormat6Workspace({ history: [firstCamOp, ...restOps], advanced });
    const overflowOp: ReviewOperation = {
      id: 'op-overflow',
      at: EDITOR_HISTORY_LIMITS.maxActions + 1,
      target: 'annotation',
      before: null,
      after: { id: 'note-overflow', text: 'Overflow note', anchor: { kind: 'point', time: 5 } },
    };

    resetCounters();
    const ack = await publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-compaction',
      delta: { kind: 'append', operation: overflowOp },
    });

    expect(observed.historyGetAllCalls).toBe(0);
    expect(observed.historyDeletes).toEqual([1]);
    expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
      WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
      0,
      EDITOR_HISTORY_LIMITS.maxActions + 1,
    ]);
    expect(ack).toMatchObject({
      revision: seeded.revision + 1,
      cursor: EDITOR_HISTORY_LIMITS.maxActions,
      historyLength: EDITOR_HISTORY_LIMITS.maxActions,
      historyStart: 1,
    });
    assertFormat6RowRefs();
    expect(rows.get('video_workspace_history')!.get(JSON.stringify([id, 0]))).toHaveProperty(
      ROW_REFERENCE_FIELD,
      ['project-asset:compacted-cam']
    );
    const reloaded = await readVideoWorkspace(id);
    expect(reloaded?.workspace.history).toHaveLength(EDITOR_HISTORY_LIMITS.maxActions);
    expect(reloaded?.workspace.history[0]?.id).toBe('fill-0');
    expect(reloaded?.workspace.history.at(-1)).toEqual(overflowOp);
    expect(reloaded?.workspace.baseline?.advancedContent.webcam?.assetId).toBe(
      'project-asset:compacted-cam'
    );
  }
);

it('handles unchanged-ref redo-branch narrowly with bounded point I/O and exact cold reload', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(3, 'keep'), cursor: 1 });
  const branchOp: ReviewOperation = {
    id: 'branch-op-1',
    at: 4,
    target: 'annotation',
    before: null,
    after: { id: 'note-branch-1', text: 'Branch note', anchor: { kind: 'point', time: 2 } },
  };

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-redo-branch-narrow',
    delta: { kind: 'append', operation: branchOp },
  });

  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.listReadyJournals).not.toHaveBeenCalled();
  expect(observed.headPuts).toBe(1);
  expect([...observed.historyPointGets].sort((a, b) => a - b)).toEqual([
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    2,
    3,
  ]);
  expect(observed.historyDeletes).toEqual([3]);
  expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    2,
  ]);
  expect(ack).toMatchObject({ cursor: 2, historyLength: 2, historyStart: 0 });
  assertFormat6RowRefs();
  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.history.map((op) => op.id)).toEqual(['keep-0', 'branch-op-1']);
});

it.each(['parallel', 'delete-restore-same-identity', 'retry-abort', 'lost-ack'] as const)(
  'enforces deterministic concurrency invariants for %s',
  async (scenario) => {
    const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(2) });
    const makeAppend = (
      suffix: string,
      expectedRevision = seeded.revision,
      requestToken?: string
    ) =>
      ({
        aggregateId: id,
        expectedRevision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: requestToken ?? `attempt-${scenario}-${suffix}`,
        delta: {
          kind: 'append',
          operation: {
            id: `op-${suffix}`,
            at: 50,
            target: 'annotation',
            before: null,
            after: {
              id: `note-${suffix}`,
              text: `Text ${suffix}`,
              anchor: { kind: 'point', time: 2 },
            },
          },
        },
      }) satisfies PublishVideoWorkspaceDeltaRequest;

    if (scenario === 'parallel') {
      const gate = deferred();
      let entered = false;
      observed.beforeHeadPut = async () => {
        if (!entered) {
          entered = true;
          await gate.promise;
        }
      };
      const first = publishVideoWorkspaceDelta(makeAppend('first'));
      const second = publishVideoWorkspaceDelta(makeAppend('second'));
      gate.resolve();
      const [r1, r2] = await Promise.allSettled([first, second]);
      expect([r1.status, r2.status].sort()).toEqual(['fulfilled', 'rejected']);
      const rejected = r1.status === 'rejected' ? r1 : r2;
      if (rejected.status === 'rejected') {
        expect(rejected.reason).toMatchObject({ code: 'conflict' });
      }
      const reloaded = await readVideoWorkspace(id);
      expect(reloaded?.workspace.history).toHaveLength(3);
      expect(reloaded?.workspace.history.at(-1)?.id).toBe('op-first');
      return;
    }

    if (scenario === 'delete-restore-same-identity') {
      // 1) Trash + restore advances revision and fences stale pre-trash delta.
      await moveStoredItemsToTrash(
        [{ kind: 'quick-edit-project', id, expectedRevision: seeded.revision }],
        100
      );
      await restoreStoredItemsFromTrash(
        [{ kind: 'quick-edit-project', id, expectedRevision: seeded.revision + 1 }],
        200
      );
      const afterRestore = structuredClone(rows);
      await expect(publishVideoWorkspaceDelta(makeAppend('stale-pre-trash'))).rejects.toMatchObject(
        {
          code: 'conflict',
        }
      );
      expect(rows).toEqual(afterRestore);

      // 2) Delete + reopen same identity fences delayed writer with old generation/revision.
      const currentAfterRestore = await readVideoWorkspace(id);
      if (!currentAfterRestore) throw new Error('Expected restored workspace.');
      await deleteVideoWorkspaceProject(id, currentAfterRestore.workspace.revision);
      const reopened = await openVideoWorkspace(id, source);
      const beforeDelayed = structuredClone(rows);
      await expect(
        publishVideoWorkspaceDelta(
          makeAppend('delayed-old-gen', currentAfterRestore.workspace.revision)
        )
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(rows).toEqual(beforeDelayed);
      expect((await readVideoWorkspace(id))?.workspace.generation).toBe(
        reopened.workspace.generation
      );
      return;
    }

    if (scenario === 'retry-abort') {
      const request = makeAppend('retryable');
      const beforeAbort = structuredClone(rows);
      observed.failHeadPut = true;
      await expect(publishVideoWorkspaceDelta(request)).rejects.toMatchObject({
        name: 'QuotaExceededError',
      });
      expect(rows).toEqual(beforeAbort);

      observed.failHeadPut = false;
      resetCounters();
      const ack = await publishVideoWorkspaceDelta(request);
      assertZeroFullPathWork();
      expect(ack).toMatchObject({
        revision: seeded.revision + 1,
        cursor: 3,
        historyLength: 3,
        requestToken: request.requestToken,
      });
      expect((await readVideoWorkspace(id))?.workspace.history.at(-1)?.id).toBe('op-retryable');
      return;
    }

    // lost-ack: exact replay returns compact ACK with 0 writes; token reuse with mutated attempt is refused.
    const request = makeAppend('lost-ack', seeded.revision, 'attempt-token-exact-binding');
    const firstAck = await publishVideoWorkspaceDelta(request);
    const persistedAfterCommit = structuredClone(rows);

    resetCounters();
    const replayedAck = await publishVideoWorkspaceDelta(request);
    assertZeroFullPathWork();
    expect(observed.headPuts).toBe(0);
    expect(observed.historyPuts).toEqual([]);
    expect(observed.historyDeletes).toEqual([]);
    expect(replayedAck).toEqual(firstAck);
    assertCompactAck(replayedAck, ['Text lost-ack']);
    expect(rows).toEqual(persistedAfterCommit);

    // Same token reused for a different operation payload or different expectedDraftRevision must fail.
    resetCounters();
    await expect(
      publishVideoWorkspaceDelta(
        makeAppend('different-payload', seeded.revision, request.requestToken)
      )
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      publishVideoWorkspaceDelta({
        ...request,
        expectedDraftRevision: 1,
      })
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(observed.headPuts).toBe(0);
    expect(observed.historyPuts).toEqual([]);
    expect(rows).toEqual(persistedAfterCommit);
  }
);

it.each([
  'missing-current',
  'malformed-current',
  'malformed-baseline',
  'malformed-affected-op',
  'invalid-head-format',
] as const)('refuses %s on narrow delta publication without any write', async (corruption) => {
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(
      corruption === 'malformed-baseline' ? EDITOR_HISTORY_LIMITS.maxActions : 2
    ),
  });
  if (corruption === 'missing-current') {
    rows
      .get('video_workspace_history')!
      .delete(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]));
  } else if (corruption === 'malformed-current') {
    const row = rows
      .get('video_workspace_history')!
      .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL])) as Record<string, unknown>;
    row['document'] = { corrupt: true };
  } else if (corruption === 'malformed-baseline') {
    const row = rows.get('video_workspace_history')!.get(JSON.stringify([id, 0])) as Record<
      string,
      unknown
    >;
    row['baseline'] = { corrupt: true };
  } else if (corruption === 'malformed-affected-op') {
    const row = rows.get('video_workspace_history')!.get(JSON.stringify([id, 2])) as Record<
      string,
      unknown
    >;
    row['operation'] = { id: 'bad-op', target: 'unsupported' };
  } else {
    const head = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
    head['formatVersion'] = 8;
  }

  const before = structuredClone(rows);
  resetCounters();
  const delta: PublishVideoWorkspaceDeltaRequest['delta'] =
    corruption === 'malformed-affected-op'
      ? { kind: 'cursor', direction: 'undo' }
      : {
          kind: 'append',
          operation: {
            id: 'candidate-op',
            at: 99,
            target: 'annotation',
            before: null,
            after: { id: 'note-cand', text: 'Candidate', anchor: { kind: 'point', time: 1 } },
          },
        };

  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: `attempt-corrupt-${corruption}`,
      delta,
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(observed.headPuts).toBe(0);
  expect(observed.historyPuts).toEqual([]);
  expect(observed.historyDeletes).toEqual([]);
  expect(rows).toEqual(before);
});

it.each([5, 6] as const)(
  'refuses legacy formatVersion %i head on narrow delta publication with conflict and zero writes',
  async (legacyFormatVersion) => {
    const seeded = seedFormat6Workspace({
      history: buildAnnotationHistory(2),
    });
    const head = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
    head['formatVersion'] = legacyFormatVersion;

    const before = structuredClone(rows);
    resetCounters();
    await expect(
      publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: seeded.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: `attempt-legacy-format-${legacyFormatVersion}`,
        delta: {
          kind: 'append',
          operation: {
            id: 'candidate-op',
            at: 99,
            target: 'annotation',
            before: null,
            after: { id: 'note-cand', text: 'Candidate', anchor: { kind: 'point', time: 1 } },
          },
        },
      })
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(observed.headPuts).toBe(0);
    expect(observed.historyPuts).toEqual([]);
    expect(observed.historyDeletes).toEqual([]);
    expect(rows).toEqual(before);
  }
);

it('commits an atomic mixed batch (appends + ui + draft) with bounded I/O and cold reload', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(10) });
  const nextUi = {
    ...seeded.advanced.ui,
    overlaysVisible: !seeded.advanced.ui.overlaysVisible,
  };
  const opA: ReviewOperation = {
    id: 'batch-op-1',
    at: 100,
    target: 'annotation',
    before: null,
    after: { id: 'batch-note-1', text: 'Batch first', anchor: { kind: 'point', time: 2 } },
  };
  const opB: ReviewOperation = {
    id: 'batch-op-2',
    at: 101,
    target: 'annotation',
    before: null,
    after: { id: 'batch-note-2', text: 'Batch second', anchor: { kind: 'point', time: 3 } },
  };
  const draftAnnotation = {
    id: 'draft-note',
    text: 'In-progress draft',
    anchor: { kind: 'point' as const, time: 4 },
  };

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-batch-mixed',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'append', operation: opA },
        { kind: 'ui', ui: nextUi },
        { kind: 'append', operation: opB },
        { kind: 'draft', annotation: draftAnnotation, before: null },
      ],
    },
  });

  assertZeroFullPathWork();
  expect(observed.headGets).toBe(1);
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([]);
  expect(observed.historyPointGets).not.toContain(0);
  expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    11,
    12,
  ]);
  expect(ack).toMatchObject({
    aggregateId: id,
    revision: seeded.revision + 1,
    draftRevision: 1,
    cursor: 12,
    historyLength: 12,
    historyStart: 0,
    requestToken: 'attempt-batch-mixed',
  });
  assertCompactAck(ack, ['Batch first', 'Batch second', 'In-progress draft']);
  assertFormat6RowRefs();

  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.history.slice(-2)).toEqual([opA, opB]);
  expect(reloaded?.workspace.advanced.ui).toEqual(nextUi);
  expect(reloaded?.draft?.annotation).toEqual(draftAnnotation);
});

it('publishes cut changes with authored text spanning Freeze and accepts subsequent lane edits', async () => {
  const advanced = createQuickEditAdvancedState();
  const content = reviewAdvancedContentBaseline(advanced);
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const hold = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 5,
    frameDuration: 0.04,
  };
  const phrase = {
    id: 'narration',
    start: 3.5,
    end: 7.5,
    text: 'One two',
    originalText: 'One two',
    revision: 1,
    timingRevision: 1,
    alignment: 'word' as const,
    timeDomain: 'result' as const,
    showInVideo: false,
    words: [
      { text: 'One', start: 3.5, end: 5 },
      { text: 'two', start: 6, end: 7.5 },
    ],
  };
  const seeded = seedFormat6Workspace({
    history: [],
    advanced,
    baseline: {
      annotations: [],
      edits: [cut, hold],
      canvasComments: [],
      advancedContent: { ...content, text: { version: 1, fragments: [phrase] } },
    },
  });
  const publish = (
    revised: number,
    token: string,
    delta: PublishVideoWorkspaceDeltaRequest['delta']
  ) =>
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: revised,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: token,
      delta,
    });
  const transition = { ...cut, transition: { type: 'dissolve' as const, before: 0.2, after: 0.2 } };
  const moved = { ...transition, start: 1.5, end: 2.5, requestedStart: 1.5, requestedEnd: 2.5 };
  const resized = { ...moved, end: 3, requestedEnd: 3 };
  let revision = seeded.revision;
  for (const [index, [before, after]] of [
    [cut, transition],
    [transition, moved],
    [moved, resized],
  ].entries()) {
    const operation: ReviewOperation = {
      id: `cut-change-${index}`,
      at: index + 1,
      target: 'edit',
      before: before!,
      after: after!,
    };
    const ack = await publish(revision, `attempt-cut-${index}`, { kind: 'append', operation });
    revision = ack.revision;
    const reopened = await readVideoWorkspace(id);
    expect(reopened?.workspace.history.at(-1)).toMatchObject({
      id: operation.id,
      preserveTextAnchors: true,
      preserveResultText: true,
      preserveHeldResultText: true,
    });
    const workspace = reopened!.workspace;
    const document = replayReviewHistory(
      workspace.history,
      workspace.cursor,
      source,
      reviewDocumentBaseline(workspace)
    );
    expect(document.advancedContent.text?.fragments).toEqual([
      {
        ...phrase,
        start: index === 2 ? 3 : 3.5,
        end: index === 2 ? 7 : 7.5,
        words:
          index === 2
            ? [
                { text: 'One', start: 3, end: 4.5 },
                { text: 'two', start: 5.5, end: 7 },
              ]
            : phrase.words,
      },
    ]);
  }
  const workspace = (await readVideoWorkspace(id))!.workspace;
  const before = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    source,
    reviewDocumentBaseline(workspace)
  );
  const change: ReviewOperation = {
    id: 'neighbor-lane',
    at: 4,
    target: 'advancedContent',
    before: before.advancedContent,
    after: {
      ...before.advancedContent,
      background: {
        enabled: true,
        type: 'solid',
        color: '#123456',
        layout: { padding: 12, cornerRadius: 8 },
      },
    },
  };
  const accepted = await publish(revision, 'attempt-neighbor', {
    kind: 'append',
    operation: change,
  });
  const undo = await publish(accepted.revision, 'attempt-undo-neighbor', {
    kind: 'cursor',
    direction: 'undo',
  });
  const redo = await publish(undo.revision, 'attempt-redo-neighbor', {
    kind: 'cursor',
    direction: 'redo',
  });
  const reopened = (await readVideoWorkspace(id))!.workspace;
  expect(reopened.revision).toBe(redo.revision);
  const current = replayReviewHistory(
    reopened.history,
    reopened.cursor,
    source,
    reviewDocumentBaseline(reopened)
  );
  expect(current.advancedContent.background).toMatchObject({ enabled: true, color: '#123456ff' });
  expect(current.advancedContent.text).toEqual(before.advancedContent.text);
  expect(current.edits).toContainEqual(resized);
});

it('restores covered result-clock text through a later durable Cut removal', async () => {
  const advanced = createQuickEditAdvancedState();
  const content = reviewAdvancedContentBaseline(advanced);
  const phrase = {
    id: 'hidden',
    start: 4,
    end: 6,
    text: 'One two',
    originalText: 'One two',
    revision: 1,
    timingRevision: 1,
    alignment: 'word' as const,
    timeDomain: 'result' as const,
    showInVideo: true,
    words: [
      { text: 'One', start: 4, end: 5 },
      { text: 'two', start: 5, end: 6 },
    ],
  };
  const seeded = seedFormat6Workspace({
    history: [],
    advanced,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: { ...content, text: { version: 1, fragments: [phrase] } },
    },
  });
  const cut = {
    id: 'cover',
    kind: 'cut' as const,
    start: 3,
    end: 7,
    requestedStart: 3,
    requestedEnd: 7,
  };
  const publish = (revision: number, operation: ReviewOperation) =>
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: operation.id,
      delta: { kind: 'append', operation },
    });
  const covered = await publish(seeded.revision, {
    id: 'cover',
    at: 1,
    target: 'edit',
    before: null,
    after: cut,
  });
  const current = (await readVideoWorkspace(id))!.workspace;
  const hidden = replayReviewHistory(
    current.history,
    current.cursor,
    source,
    reviewDocumentBaseline(current)
  );
  expect(hidden.advancedContent.text?.fragments[0]?.sourceAnchor?.words).toEqual([
    { text: 'One', start: 0, end: 1 },
    { text: 'two', start: 1, end: 2 },
  ]);
  await publish(covered.revision, {
    id: 'uncover',
    at: 2,
    target: 'edit',
    before: cut,
    after: null,
  });
  const restored = (await readVideoWorkspace(id))!.workspace;
  const doc = replayReviewHistory(
    restored.history,
    restored.cursor,
    source,
    reviewDocumentBaseline(restored)
  );
  expect(doc.advancedContent.text?.fragments[0]).toMatchObject(phrase);
});

it('canonicalizes advancedContent sourceAudio parity after full before-state admission', async () => {
  const seeded = seedFormat6Workspace({ history: [] });
  const baseContent = reviewAdvancedContentBaseline(seeded.advanced);
  resetCounters();

  // Mismatched non-audio before state must fail admission before sourceAudio compaction.
  const mismatchedBefore = { ...baseContent, actionsEnabled: !baseContent.actionsEnabled };
  const beforeRows = structuredClone(rows);
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-audio-mismatch',
      delta: {
        kind: 'append',
        operation: {
          id: 'bad-audio-op',
          at: 1,
          target: 'advancedContent',
          before: mismatchedBefore,
          after: {
            ...mismatchedBefore,
            audio: {
              ...mismatchedBefore.audio,
              original: { ...mismatchedBefore.audio.original, muted: true },
            },
          },
        },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(rows).toEqual(beforeRows);

  // Valid source-audio-only advancedContent compacts to sourceAudio with buffered writer parity.
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-audio-valid',
    delta: {
      kind: 'append',
      operation: {
        id: 'compact-audio-op',
        at: 2,
        target: 'advancedContent',
        before: baseContent,
        after: {
          ...baseContent,
          audio: {
            ...baseContent.audio,
            original: { ...baseContent.audio.original, muted: true, volume: 0.6 },
          },
        },
      },
    },
  });
  expect(ack.revision).toBe(seeded.revision + 1);
  assertZeroFullPathWork();
  assertFormat6RowRefs();
  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.history[0]).toEqual({
    id: 'compact-audio-op',
    at: 2,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: true, volume: 0.6 },
  });
  expect(reloaded?.storageFormatVersion).toBe(7);
});

it('skips lifecycle lock and OPFS journal scan when advancedContent keeps retained refs unchanged', async () => {
  seedProjectAsset('retained-cam');
  seedProjectAsset('added-cam');
  const advanced = createQuickEditAdvancedState();
  const retainedCam = {
    ...createQuickEditWebcam('project-asset:retained-cam', source, source),
    enabled: false,
  };
  advanced.webcam = retainedCam;
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(818),
    advanced,
  });
  const updatedCam = { ...retainedCam, offsetSeconds: 1.5 };
  const unchangedRefOp: ReviewOperation = {
    id: 'op-unchanged-ref-818',
    at: 901,
    target: 'advancedContent',
    before: baseContent,
    after: { ...baseContent, webcam: updatedCam },
  };

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-unchanged-ref-818',
    delta: { kind: 'append', operation: unchangedRefOp },
  });

  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.listReadyJournals).not.toHaveBeenCalled();
  expect(observed.headGets).toBe(1);
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([]);
  expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    819,
  ]);
  expect(ack).toMatchObject({
    aggregateId: id,
    revision: seeded.revision + 1,
    draftRevision: null,
    cursor: 819,
    historyLength: 819,
    historyStart: 0,
    requestToken: 'attempt-unchanged-ref-818',
  });
  assertFormat6RowRefs();

  const reloaded = await readVideoWorkspace(id);
  if (!reloaded) throw new Error('Expected cold reload after unchanged-ref delta.');
  expect(reloaded.workspace.revision).toBe(ack.revision);
  expect(reloaded.workspace.cursor).toBe(819);
  expect(reloaded.workspace.history).toHaveLength(819);
  expect(reloaded.workspace.history.at(-1)).toEqual(unchangedRefOp);
  const storedCurrent = rows
    .get('video_workspace_history')!
    .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL])) as
    | { document: ReviewDocument }
    | undefined;
  expect(storedCurrent?.document).toEqual(
    replayReviewHistory(
      reloaded.workspace.history,
      reloaded.workspace.cursor,
      reloaded.workspace.source,
      reviewDocumentBaseline(reloaded.workspace)
    )
  );

  // True added ref must abort prewrite attempt before writes and retry under lifecycle lock.
  const addedCam = {
    ...createQuickEditWebcam('project-asset:added-cam', source, source),
    enabled: false,
  };
  const addedRefOp: ReviewOperation = {
    id: 'op-added-ref-819',
    at: 902,
    target: 'advancedContent',
    before: { ...baseContent, webcam: updatedCam },
    after: { ...baseContent, webcam: addedCam },
  };

  resetCounters();
  const addedAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ack.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-added-ref-819',
    delta: { kind: 'append', operation: addedRefOp },
  });

  // True added ref must route through full areNewReviewSourcesAvailable admission under lock.
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.listReadyJournals).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  expect(addedAck.revision).toBe(ack.revision + 1);
  assertFormat6RowRefs();
  const afterAdded = await readVideoWorkspace(id);
  expect(afterAdded?.workspace.history.at(-1)).toEqual(addedRefOp);
});

it('skips ordinal 0 I/O for UI-only and mixed append+UI deltas on format 6 with effectSnapshots', async () => {
  const effectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = 'b'.repeat(64);
  const effectSnapshots: NonNullable<VideoWorkspace['effectSnapshots']> = [
    {
      id: `effect:${sha}`,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      documentId: effectDoc.id,
      sha256: sha,
      source: effectSource,
      retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
      assets: [],
    },
  ];
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(1), effectSnapshots });
  const ui1 = { ...seeded.advanced.ui, tracks: { ...seeded.advanced.ui.tracks, zoom: false } };
  const ui2 = { ...ui1, overlaysVisible: false };
  const op: ReviewOperation = {
    id: 'mixed-op-1',
    at: 50,
    target: 'annotation',
    before: null,
    after: { id: 'mixed-note', text: 'Mixed', anchor: { kind: 'point', time: 2 } },
  };
  const req = (
    expectedRevision: number,
    requestToken: string,
    delta: PublishVideoWorkspaceDeltaRequest['delta']
  ) => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken,
    delta,
  });

  resetCounters();
  const uiAck = await publishVideoWorkspaceDelta(
    req(seeded.revision, 'attempt-effect-ui-only', { kind: 'ui', ui: ui1 })
  );
  assertZeroFullPathWork();
  expect(observed.historyPointGets).toEqual([]);
  expect(observed.historyPuts).toEqual([]);
  assertCompactAck(uiAck, ['callout']);
  assertFormat6RowRefs();

  resetCounters();
  const mixedAck = await publishVideoWorkspaceDelta(
    req(uiAck.revision, 'attempt-effect-mixed', {
      kind: 'batch',
      steps: [
        { kind: 'append', operation: op },
        { kind: 'ui', ui: ui2 },
      ],
    })
  );
  assertZeroFullPathWork();
  expect(observed.historyPointGets).not.toContain(0);
  expect([...observed.historyPuts].sort((a, b) => a - b)).toEqual([
    WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    2,
  ]);
  assertCompactAck(mixedAck, ['Mixed', 'callout']);
  assertFormat6RowRefs();

  const beforeInvalid = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta(
      req(mixedAck.revision, 'attempt-effect-invalid-ui', {
        kind: 'ui',
        ui: { mode: 'invalid' } as never,
      })
    )
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeInvalid]);

  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.advanced.ui).toEqual(ui2);
  expect(reopened?.workspace.effectSnapshots).toEqual(effectSnapshots);
  expect(reopened?.workspace.history.at(-1)).toEqual(op);
  expect(reopened?.workspace).not.toHaveProperty('ui');
  expect(rows.get('video_workspace_history')!.get(JSON.stringify([id, 0]))).not.toHaveProperty(
    'ui'
  );
});

it('tracks historyOperationIds and rejects duplicate op IDs across history and batches before writes', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(2, 'dup') });
  const req = (
    expectedRevision: number,
    requestToken: string,
    delta: PublishVideoWorkspaceDeltaRequest['delta']
  ) => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken,
    delta,
  });

  // Duplicate against retained history fails before any writes.
  const beforeDup = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta(
      req(seeded.revision, 'attempt-dup-existing', {
        kind: 'append',
        operation: {
          id: 'dup-0',
          at: 10,
          target: 'annotation',
          before: null,
          after: { id: 'n-dup', text: 'Dup', anchor: { kind: 'point', time: 1 } },
        },
      })
    )
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeDup]);

  // Duplicate within the same batch fails before any writes.
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta(
      req(seeded.revision, 'attempt-dup-batch', {
        kind: 'batch',
        steps: [
          {
            kind: 'append',
            operation: {
              id: 'batch-dup-id',
              at: 11,
              target: 'annotation',
              before: null,
              after: { id: 'n-b1', text: 'B1', anchor: { kind: 'point', time: 1 } },
            },
          },
          {
            kind: 'append',
            operation: {
              id: 'batch-dup-id',
              at: 12,
              target: 'annotation',
              before: null,
              after: { id: 'n-b2', text: 'B2', anchor: { kind: 'point', time: 2 } },
            },
          },
        ],
      })
    )
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeDup]);

  // Undo + append updates historyOperationIds cleanly and cold read verifies exact match.
  const ack = await publishVideoWorkspaceDelta(
    req(seeded.revision, 'attempt-truncate-and-append', {
      kind: 'batch',
      steps: [
        { kind: 'cursor', direction: 'undo' },
        {
          kind: 'append',
          operation: {
            id: 'dup-new-1',
            at: 13,
            target: 'annotation',
            before: null,
            after: { id: 'n-new', text: 'New', anchor: { kind: 'point', time: 3 } },
          },
        },
      ],
    })
  );
  expect(ack.revision).toBe(seeded.revision + 1);
  const storedHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  expect(storedHead['historyOperationIds']).toEqual(['dup-0', 'dup-new-1']);
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.history.map((op) => op.id)).toEqual(['dup-0', 'dup-new-1']);
});

it('validates effect closure from head effectSchemas without baseline reads and rejects violations', async () => {
  const baseEffectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  // Declare enter+hold phases with exitStart === op (90) so exit phase is genuinely absent.
  const effectSource = JSON.stringify({
    ...(JSON.parse(baseEffectSource) as Record<string, unknown>),
    id: 'custom-callout-no-exit',
    phases: { enterEnd: 8, exitStart: 90 },
  });
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = 'c'.repeat(64);
  const snapshotId = `effect:${sha}`;
  const effectSnapshots: NonNullable<VideoWorkspace['effectSnapshots']> = [
    {
      id: snapshotId,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      documentId: effectDoc.id,
      sha256: sha,
      source: effectSource,
      retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
      assets: [],
    },
  ];
  const validInstance = {
    id: 'fx-1',
    snapshotId,
    enabled: true,
    start: 1,
    end: 4,
    attachment: 'content' as const,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    controls: { opacity: 100, fontSize: 24 },
    anchors: { tip: { x: 0.5, y: 0.5 } },
    order: 0,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [validInstance] };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({ history: [], advanced, effectSnapshots });
  const req = (
    expectedRevision: number,
    requestToken: string,
    nextInstance: typeof validInstance & Record<string, unknown>
  ): PublishVideoWorkspaceDeltaRequest => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken,
    delta: {
      kind: 'append',
      operation: {
        id: `op-${requestToken}`,
        at: 20,
        target: 'advancedContent',
        before: baseContent,
        after: {
          ...baseContent,
          annotationEffects: { enabled: true, instances: [nextInstance] },
        },
      },
    },
  });

  // Ordinary numeric control edit succeeds narrowly without reading ordinal 0 baseline.
  resetCounters();
  const okAck = await publishVideoWorkspaceDelta(
    req(seeded.revision, 'fx-ok', { ...validInstance, controls: { opacity: 75, fontSize: 28 } })
  );
  assertZeroFullPathWork();
  expect(observed.historyPointGets).not.toContain(0);
  expect(okAck.revision).toBe(seeded.revision + 1);

  const curContent = {
    ...baseContent,
    annotationEffects: {
      enabled: true,
      instances: [{ ...validInstance, controls: { opacity: 75, fontSize: 28 } }],
    },
  };
  const badCases = [
    { name: 'unknown-snapshot', patch: { snapshotId: `effect:${'d'.repeat(64)}` } },
    { name: 'source-bounds', patch: { end: source.duration + 1 } },
    { name: 'control-range', patch: { controls: { opacity: 75, fontSize: 999 } } },
    { name: 'bound-handle-control', patch: { controls: { opacity: 75, tipX: 10 } } },
    { name: 'missing-handle', patch: { anchors: {} } },
    { name: 'illegal-phase-tempo', patch: { phaseTempo: { exit: 1.5 } } },
  ];
  for (const bad of badCases) {
    const beforeBad = structuredClone(rows);
    resetCounters();
    await expect(
      publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: okAck.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: `fx-bad-${bad.name}`,
        delta: {
          kind: 'append',
          operation: {
            id: `op-bad-${bad.name}`,
            at: 21,
            target: 'advancedContent',
            before: curContent,
            after: {
              ...curContent,
              annotationEffects: {
                enabled: true,
                instances: [{ ...validInstance, ...bad.patch }],
              },
            },
          },
        },
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeBad]);
  }
});

it('deletes pre-existing on-disk op row when its pending batch replacement is truncated', async () => {
  const actionId = '11111111-1111-4111-8111-111111111111';
  const writeId1 = '22222222-2222-4222-8222-222222222222';
  const writeId2 = '33333333-3333-4333-8333-333333333333';
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'frag-1',
        start: 0,
        end: 2,
        text: 'a',
        originalText: 'a',
        revision: 0,
        timingRevision: 0,
        alignment: 'manual',
        timeDomain: 'result',
        showInVideo: false,
      },
    ],
  };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const afterTyping1 = {
    ...baseContent,
    text: {
      ...baseContent.text!,
      fragments: [{ ...baseContent.text!.fragments[0]!, text: 'ab', revision: 1 }],
    },
  };
  const afterTyping2 = {
    ...baseContent,
    text: {
      ...baseContent.text!,
      fragments: [{ ...baseContent.text!.fragments[0]!, text: 'abc', revision: 2 }],
    },
  };
  const op1: ReviewOperation = {
    id: 'pre-op-1',
    at: 1,
    target: 'annotation',
    before: null,
    after: { id: 'n1', text: 'One', anchor: { kind: 'point', time: 1 } },
  };
  const op2: ReviewOperation = {
    id: actionId,
    at: 2,
    target: 'advancedContent',
    before: baseContent,
    after: afterTyping1,
  };
  const seeded = seedFormat6Workspace({
    history: [op1, op2],
    cursor: 2,
    advanced,
    typing: {
      actionId,
      writeId: writeId1,
      target: { kind: 'text', fragmentId: 'frag-1', field: 'text' },
      operationId: actionId,
    },
  });

  // Batch replaces pre-existing ordinal 2 via typing continuation, undoes twice, then appends at 1.
  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'batch-step-1',
    delta: {
      kind: 'batch',
      steps: [
        {
          kind: 'typing',
          change: {
            actionId,
            writeId: writeId2,
            continuation: true,
            target: { kind: 'text', fragmentId: 'frag-1', field: 'text' },
            before: afterTyping1,
            after: afterTyping2,
            at: 3,
          },
        },
        { kind: 'cursor', direction: 'undo' },
        { kind: 'cursor', direction: 'undo' },
        {
          kind: 'append',
          operation: {
            id: 'replacement-op-1',
            at: 4,
            target: 'annotation',
            before: null,
            after: { id: 'n-rep', text: 'Rep', anchor: { kind: 'point', time: 2 } },
          },
        },
      ],
    },
  });
  expect(ack.historyLength).toBe(1);
  expect(rows.get('video_workspace_history')!.has(JSON.stringify([id, 2]))).toBe(false);
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.history.map((op) => op.id)).toEqual(['replacement-op-1']);
});

it('enforces baselineSchemaVersion legacy behavior flag thresholds on narrow edit append', async () => {
  const advanced = { ...createQuickEditAdvancedState(), schemaVersion: 42 as never };
  const seeded = seedFormat6Workspace({ history: [], advanced });
  const beforeRows = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-legacy-schema-edit',
      delta: {
        kind: 'append',
        operation: {
          id: 'legacy-cut',
          at: 10,
          target: 'edit',
          before: null,
          after: {
            id: 'cut-legacy',
            kind: 'cut',
            start: 1,
            end: 2,
            requestedStart: 1,
            requestedEnd: 2,
          },
        },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeRows]);
});

it('routes new resource binding slot reusing retained asset through full admission under lock', async () => {
  seedProjectAsset('shared-audio');
  const clip1 = {
    id: 'clip-1',
    assetId: 'project-asset:shared-audio',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.audio = { ...advanced.audio, music: [clip1] };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({ history: [], advanced });

  // Parameter-only edit on an existing clip binding stays lock-free on the narrow path.
  const quietClip1 = { ...clip1, volume: 0.5 };
  const afterParam = { ...baseContent, audio: { ...baseContent.audio, music: [quietClip1] } };
  resetCounters();
  const paramAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-audio-param-only',
    delta: {
      kind: 'append',
      operation: {
        id: 'op-audio-param-only',
        at: 9,
        target: 'advancedContent',
        before: baseContent,
        after: afterParam,
      },
    },
  });
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();

  // Re-binding an already-retained project-asset into a new clip slot must route under lock.
  const clip2 = { ...quietClip1, id: 'clip-2', timelineStart: 2 };
  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: paramAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-reused-asset-new-slot',
    delta: {
      kind: 'append',
      operation: {
        id: 'op-reused-audio-slot',
        at: 10,
        target: 'advancedContent',
        before: afterParam,
        after: { ...afterParam, audio: { ...afterParam.audio, music: [quietClip1, clip2] } },
      },
    },
  });
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.listReadyJournals).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  expect(ack.revision).toBe(paramAck.revision + 1);
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.history.at(-1)?.id).toBe('op-reused-audio-slot');
});

it('clears active typing and advances revision on boundary undo and redo as local', async () => {
  const actionId = '44444444-4444-4444-8444-444444444444';
  const writeId = '55555555-5555-4555-8555-555555555555';
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'frag-b',
        start: 0,
        end: 2,
        text: 'hi',
        originalText: 'hi',
        revision: 1,
        timingRevision: 0,
        alignment: 'manual',
        timeDomain: 'result',
        showInVideo: false,
      },
    ],
  };
  const seeded = seedFormat6Workspace({
    history: [],
    cursor: 0,
    advanced,
    typing: {
      actionId,
      writeId,
      target: { kind: 'text', fragmentId: 'frag-b', field: 'text' },
      operationId: null,
    },
  });

  // Boundary undo at cursor 0 with active typing clears typing and bumps revision.
  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-boundary-undo-typing',
    delta: { kind: 'cursor', direction: 'undo' },
  });
  assertZeroFullPathWork();
  expect(ack.revision).toBe(seeded.revision + 1);
  expect(ack.typing).toBeUndefined();
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.typing).toBeUndefined();
});

it('falls back to full admission when redo truncation prunes a redo-only effect snapshot', async () => {
  const effectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = 'e'.repeat(64);
  const snapshotId = `effect:${sha}`;
  const effectSnapshots: NonNullable<VideoWorkspace['effectSnapshots']> = [
    {
      id: snapshotId,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      documentId: effectDoc.id,
      sha256: sha,
      source: effectSource,
      retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
      assets: [],
    },
  ];
  const baseContent = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const redoOp: ReviewOperation = {
    id: 'redo-only-fx',
    at: 2,
    target: 'advancedContent',
    before: baseContent,
    after: {
      ...baseContent,
      annotationEffects: {
        enabled: true,
        instances: [
          {
            id: 'fx-redo',
            snapshotId,
            enabled: true,
            start: 1,
            end: 3,
            attachment: 'content',
            transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
            controls: { opacity: 100 },
            anchors: { tip: { x: 0.5, y: 0.5 } },
            order: 0,
          },
        ],
      },
    },
  };
  const seeded = seedFormat6Workspace({ history: [redoOp], cursor: 0, effectSnapshots });

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-prune-redo-only-fx',
    delta: {
      kind: 'append',
      operation: {
        id: 'new-branch-note',
        at: 3,
        target: 'annotation',
        before: null,
        after: { id: 'bn-1', text: 'Branch', anchor: { kind: 'point', time: 1 } },
      },
    },
  });
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  expect(ack.revision).toBe(seeded.revision + 1);
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.effectSnapshots).toEqual([]);
  const storedHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  expect(storedHead['effectSchemas']).toEqual([]);
});

it('rejects stale lastDelta idempotent retry when current draft revision changed independently', async () => {
  const seeded = seedFormat6Workspace({ history: [] });
  const req: PublishVideoWorkspaceDeltaRequest = {
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-draft-drift-token',
    delta: {
      kind: 'append',
      operation: {
        id: 'op-before-draft',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'n-d1', text: 'First', anchor: { kind: 'point', time: 1 } },
      },
    },
  };
  const firstAck = await publishVideoWorkspaceDelta(req);
  expect(firstAck.draftRevision).toBeNull();

  // Independent draft write advances draft revision without touching workspace head revision.
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: firstAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    annotation: { id: 'draft-1', text: 'Unsaved', anchor: { kind: 'point', time: 2 } },
    before: null,
  });

  await expect(publishVideoWorkspaceDelta(req)).rejects.toMatchObject({ code: 'conflict' });
});

it('verifies currentDocumentDigest before apply and rejects malformed head typing without writes', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(1, 'dig') });
  const headKey = id;
  const rawHead = rows.get('video_workspaces')!.get(headKey) as Record<string, unknown>;

  // Tampered currentDocumentDigest must refuse before applying delta with zero writes.
  rows.get('video_workspaces')!.set(headKey, { ...rawHead, currentDocumentDigest: '0'.repeat(64) });
  const beforeDigest = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-bad-digest',
      delta: {
        kind: 'append',
        operation: {
          id: 'op-after-bad-digest',
          at: 5,
          target: 'annotation',
          before: null,
          after: { id: 'n-x', text: 'X', anchor: { kind: 'point', time: 1 } },
        },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeDigest]);

  // Malformed typing shape / invalid operationId constraint must refuse with zero writes.
  rows.get('video_workspaces')!.set(headKey, {
    ...rawHead,
    typing: {
      actionId: '66666666-6666-4666-8666-666666666666',
      writeId: '77777777-7777-4777-8777-777777777777',
      target: { kind: 'text', fragmentId: 'frag-1', field: 'text' },
      operationId: null,
    },
  });
  const beforeTyping = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-bad-typing-head',
      delta: { kind: 'ui', ui: seeded.advanced.ui },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeTyping]);
});

function sha256Hex(text: string): string {
  return Array.from(sha256(new TextEncoder().encode(text)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

function makeTextAdvanced(text: string, revision = 0) {
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'frag-cov',
        start: 0,
        end: 3,
        text,
        originalText: 'Start',
        revision,
        timingRevision: 0,
        timeDomain: 'result',
        alignment: 'manual',
        showInVideo: false,
      },
    ],
  };
  return advanced;
}

it('handles narrow redo, boundary no-ops, non-invertible undo, and cursor jump fallback', async () => {
  const [op0, op2] = buildAnnotationHistory(2, 'nav');
  const cutOp: ReviewOperation = {
    id: 'nav-cut-1',
    at: 2,
    target: 'edit',
    before: null,
    after: {
      id: 'cut-nav-1',
      kind: 'cut',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    },
    preserveTextAnchors: true,
  };
  const seeded = seedFormat6Workspace({ history: [op0!, cutOp, op2!], cursor: 2 });
  const req = (
    expectedRevision: number,
    requestToken: string,
    delta: PublishVideoWorkspaceDeltaRequest['delta']
  ): PublishVideoWorkspaceDeltaRequest => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken,
    delta,
  });

  // 1) Narrow redo (2 -> 3) with zero full-path work.
  resetCounters();
  const redoAck = await publishVideoWorkspaceDelta(
    req(seeded.revision, 'nav-redo-narrow', { kind: 'cursor', direction: 'redo' })
  );
  assertZeroFullPathWork();
  expect(observed.historyPuts).toEqual([WORKSPACE_CURRENT_DOCUMENT_ORDINAL]);
  expect(redoAck).toMatchObject({ revision: seeded.revision + 1, cursor: 3, historyLength: 3 });

  // 2) Boundary redo at end without typing is a no-op with zero writes.
  resetCounters();
  const noopRedoAck = await publishVideoWorkspaceDelta(
    req(redoAck.revision, 'nav-redo-noop', { kind: 'cursor', direction: 'redo' })
  );
  assertZeroFullPathWork();
  expect(observed.headPuts).toBe(0);
  expect(observed.historyPuts).toEqual([]);
  expect(noopRedoAck.revision).toBe(redoAck.revision);

  // 3) Narrow undo op2 (3 -> 2), then non-invertible edit undo op1 (2 -> 1) via full fallback.
  const undo2Ack = await publishVideoWorkspaceDelta(
    req(redoAck.revision, 'nav-undo-2', { kind: 'cursor', direction: 'undo' })
  );
  resetCounters();
  const editUndoAck = await publishVideoWorkspaceDelta(
    req(undo2Ack.revision, 'nav-undo-edit-fallback', { kind: 'cursor', direction: 'undo' })
  );
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  expect(editUndoAck).toMatchObject({ revision: undo2Ack.revision + 1, cursor: 1 });
  const afterEditUndo = await readVideoWorkspace(id);
  expect(afterEditUndo?.workspace.cursor).toBe(1);

  // 4) Non-adjacent cursor jump by entryId (1 -> 3) and to start (3 -> 0) via full fallback.
  resetCounters();
  const jumpEndAck = await publishVideoWorkspaceDelta(
    req(editUndoAck.revision, 'nav-jump-entry', {
      kind: 'cursor',
      direction: { entryId: op2!.id },
    })
  );
  expect(observed.inspect).toHaveBeenCalled();
  expect(jumpEndAck.cursor).toBe(3);

  resetCounters();
  const jumpStartAck = await publishVideoWorkspaceDelta(
    req(jumpEndAck.revision, 'nav-jump-start', { kind: 'cursor', direction: 'start' })
  );
  expect(observed.inspect).toHaveBeenCalled();
  expect(jumpStartAck.cursor).toBe(0);

  // 5) Boundary undo no-op (narrow) and cursor jump no-op (fallback) at cursor 0.
  resetCounters();
  const noopUndoAck = await publishVideoWorkspaceDelta(
    req(jumpStartAck.revision, 'nav-undo-noop', { kind: 'cursor', direction: 'undo' })
  );
  assertZeroFullPathWork();
  expect(observed.headPuts).toBe(0);
  expect(noopUndoAck.revision).toBe(jumpStartAck.revision);

  resetCounters();
  const noopJumpAck = await publishVideoWorkspaceDelta(
    req(jumpStartAck.revision, 'nav-jump-noop', { kind: 'cursor', direction: 'start' })
  );
  expect(observed.inspect).toHaveBeenCalled();
  expect(observed.headPuts).toBe(0);
  expect(noopJumpAck.revision).toBe(jumpStartAck.revision);

  // 6) Corrupt untouched historical row is refused during full fallback with zero writes.
  const op1Row = rows.get('video_workspace_history')!.get(JSON.stringify([id, 1])) as Record<
    string,
    unknown
  >;
  op1Row['operation'] = { id: 'corrupt', target: 'unknown' };
  const beforeCorrupt = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta(
      req(jumpStartAck.revision, 'nav-jump-corrupt', {
        kind: 'cursor',
        direction: { entryId: op2!.id },
      })
    )
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], beforeCorrupt]);
});

it('executes mixed batch steps (ui, typing, draft, consumeDraft) via full fallback', async () => {
  const advanced = makeTextAdvanced('Start', 0);
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(2, 'fb'),
    cursor: 2,
    advanced,
  });
  const nextUi = { ...seeded.advanced.ui, overlaysVisible: !seeded.advanced.ui.overlaysVisible };
  const actionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const writeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const target = { kind: 'text' as const, fragmentId: 'frag-cov', field: 'text' as const };
  const afterTyping = {
    ...baseContent,
    text: {
      ...baseContent.text!,
      fragments: [{ ...baseContent.text!.fragments[0]!, text: 'Start A', revision: 1 }],
    },
  };
  const draftAnn = {
    id: 'fb-draft-note',
    text: 'Fallback draft',
    anchor: { kind: 'point' as const, time: 2 },
  };

  // Cursor jump first triggers full fallback for the entire batch (cursor + ui + typing + draft).
  resetCounters();
  const ack1 = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fb-batch-1',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'cursor', direction: 'start' },
        { kind: 'ui', ui: nextUi },
        {
          kind: 'typing',
          change: {
            actionId,
            target,
            writeId,
            continuation: false,
            before: baseContent,
            after: afterTyping,
            at: 20,
          },
        },
        { kind: 'draft', annotation: draftAnn, before: null },
      ],
    },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(ack1).toMatchObject({
    revision: seeded.revision + 1,
    cursor: 1,
    historyLength: 1,
    draftRevision: 1,
    typing: { actionId, target, writeId, operationId: actionId },
  });
  const mid = await readVideoWorkspace(id);
  expect(mid?.workspace.advanced.ui).toEqual(nextUi);
  expect(mid?.draft?.annotation).toEqual(draftAnn);

  // Consume draft inside full fallback (cursor jump + append consuming draftRevision 1).
  resetCounters();
  const ack2 = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ack1.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: 1,
    expectedGeneration: seeded.generation,
    requestToken: 'fb-batch-consume-draft',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'cursor', direction: 'start' },
        {
          kind: 'append',
          operation: {
            id: 'fb-consume-op',
            at: 21,
            target: 'annotation',
            before: null,
            after: draftAnn,
          },
          consumeDraftRevision: 1,
        },
      ],
    },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(ack2.draftRevision).toBeNull();
  expect(rows.get('video_workspace_drafts')!.has(id)).toBe(false);

  // Save draft narrowly, then clear it inside full fallback (cursor jump + null draft).
  const draftSaved = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ack2.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fb-save-draft-2',
    delta: { kind: 'draft', annotation: draftAnn, before: null },
  });
  expect(draftSaved.draftRevision).toBe(1);

  resetCounters();
  const clearedAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: draftSaved.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: 1,
    expectedGeneration: seeded.generation,
    requestToken: 'fb-clear-draft',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'cursor', direction: 'start' },
        { kind: 'draft', annotation: null, before: null },
      ],
    },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(clearedAck.draftRevision).toBeNull();
  expect(rows.get('video_workspace_drafts')!.has(id)).toBe(false);
});

it('falls back on large redo branch, large compaction, and effect-snapshot compaction', async () => {
  // 1) Large redo branch (> 64 ops) routes to full fallback.
  const largeRedoSeeded = seedFormat6Workspace({
    history: buildAnnotationHistory(68, 'lredo'),
    cursor: 2,
  });
  resetCounters();
  const redoAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: largeRedoSeeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: largeRedoSeeded.generation,
    requestToken: 'large-redo-branch',
    delta: {
      kind: 'append',
      operation: {
        id: 'lredo-branch',
        at: 100,
        target: 'annotation',
        before: null,
        after: { id: 'note-lr', text: 'Branch', anchor: { kind: 'point', time: 1 } },
      },
    },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(redoAck).toMatchObject({ cursor: 3, historyLength: 3 });

  // 2) Large compaction (> 16 overflow ops in one batch) routes to full fallback.
  const maxActions = EDITOR_HISTORY_LIMITS.maxActions;
  const largeCompactSeeded = seedFormat6Workspace({
    history: buildAnnotationHistory(maxActions, 'lcmp'),
  });
  const extraSteps = buildAnnotationHistory(18, 'over').map((operation) => ({
    kind: 'append' as const,
    operation,
  }));
  resetCounters();
  const compactAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: largeCompactSeeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: largeCompactSeeded.generation,
    requestToken: 'large-compaction',
    delta: { kind: 'batch', steps: extraSteps },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(compactAck.historyLength).toBe(maxActions);

  // 3) Compaction when effectSchemas are present routes to full fallback.
  const effectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = sha256Hex(effectSource);
  const fxSeeded = seedFormat6Workspace({
    history: buildAnnotationHistory(maxActions, 'fxcmp'),
    effectSnapshots: [
      {
        id: `effect:${sha}`,
        schemaVersion: 'sniptale.animation.v1',
        kind: 'standalone',
        documentId: effectDoc.id,
        sha256: sha,
        source: effectSource,
        retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
        assets: [],
      },
    ],
  });
  resetCounters();
  const fxCompactAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: fxSeeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: fxSeeded.generation,
    requestToken: 'fx-compaction',
    delta: {
      kind: 'append',
      operation: {
        id: 'fxcmp-overflow',
        at: maxActions + 2,
        target: 'annotation',
        before: null,
        after: { id: 'note-fxc', text: 'Over', anchor: { kind: 'point', time: 2 } },
      },
    },
  });
  expect(observed.inspect).toHaveBeenCalled();
  expect(fxCompactAck.historyLength).toBe(maxActions);
});

it('handles baseline typing, same-batch coalescing, boundary redo, and typing conflicts', async () => {
  const action1 = '11111111-1111-4111-8111-111111111112';
  const action2 = '22222222-2222-4222-8222-222222222223';
  const write1 = '33333333-3333-4333-8333-333333333334';
  const write2 = '44444444-4444-4444-8444-444444444445';
  const write3 = '55555555-5555-4555-8555-555555555556';
  const target = { kind: 'text' as const, fragmentId: 'frag-cov', field: 'text' as const };
  const adv1 = makeTextAdvanced('A', 1);
  const contentA = reviewAdvancedContentBaseline(adv1);
  const withText = (text: string, rev: number) => ({
    ...contentA,
    text: {
      ...contentA.text!,
      fragments: [{ ...contentA.text!.fragments[0]!, text, revision: rev }],
    },
  });
  const contentAB = withText('AB', 2);
  const contentABC = withText('ABC', 3);
  const contentABCD = withText('ABCD', 4);

  const seeded = seedFormat6Workspace({
    history: [],
    cursor: 0,
    advanced: adv1,
    typing: { actionId: action1, writeId: write1, target, operationId: null },
  });
  const req = (
    expectedRevision: number,
    requestToken: string,
    delta: PublishVideoWorkspaceDeltaRequest['delta']
  ): PublishVideoWorkspaceDeltaRequest => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken,
    delta,
  });

  // 1) Baseline-folded typing continuation (operationId: null) updates ordinal 0 narrowly.
  resetCounters();
  const baseAck = await publishVideoWorkspaceDelta(
    req(seeded.revision, 'typing-base-cont', {
      kind: 'typing',
      change: {
        actionId: action1,
        target,
        writeId: write2,
        continuation: true,
        before: contentA,
        after: contentAB,
        at: 10,
      },
    })
  );
  assertZeroFullPathWork();
  expect(observed.historyPuts).toContain(0);
  expect(baseAck.typing).toEqual({
    actionId: action1,
    target,
    writeId: write2,
    operationId: null,
  });

  // 2) Typing conflict guards: mismatched before, wrong continuation actionId, duplicate active id.
  await expect(
    publishVideoWorkspaceDelta(
      req(baseAck.revision, 'typing-bad-before', {
        kind: 'typing',
        change: {
          actionId: action1,
          target,
          writeId: write3,
          continuation: true,
          before: contentA,
          after: contentABC,
          at: 11,
        },
      })
    )
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    publishVideoWorkspaceDelta(
      req(baseAck.revision, 'typing-bad-cont-id', {
        kind: 'typing',
        change: {
          actionId: action2,
          target,
          writeId: write3,
          continuation: true,
          before: contentAB,
          after: contentABC,
          at: 11,
        },
      })
    )
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    publishVideoWorkspaceDelta(
      req(baseAck.revision, 'typing-dup-active', {
        kind: 'typing',
        change: {
          actionId: action1,
          target,
          writeId: write3,
          continuation: false,
          before: contentAB,
          after: contentABC,
          at: 11,
        },
      })
    )
  ).rejects.toMatchObject({ code: 'conflict' });

  // 3) Boundary redo at cursor === historyLength with active typing clears typing.
  resetCounters();
  const clearRedoAck = await publishVideoWorkspaceDelta(
    req(baseAck.revision, 'typing-boundary-redo', { kind: 'cursor', direction: 'redo' })
  );
  assertZeroFullPathWork();
  expect(clearRedoAck.revision).toBe(baseAck.revision + 1);
  expect(clearRedoAck.typing).toBeUndefined();

  // 4) Same-batch typing start + continuation coalesces pending row in memory narrowly.
  resetCounters();
  const batchAck = await publishVideoWorkspaceDelta(
    req(clearRedoAck.revision, 'typing-same-batch', {
      kind: 'batch',
      steps: [
        {
          kind: 'typing',
          change: {
            actionId: action2,
            target,
            writeId: write2,
            continuation: false,
            before: contentAB,
            after: contentABC,
            at: 12,
          },
        },
        {
          kind: 'typing',
          change: {
            actionId: action2,
            target,
            writeId: write3,
            continuation: true,
            before: contentABC,
            after: contentABCD,
            at: 13,
          },
        },
      ],
    })
  );
  assertZeroFullPathWork();
  expect(batchAck.historyLength).toBe(1);
  const reloaded = await readVideoWorkspace(id);
  const tail = reloaded?.workspace.history[0];
  expect(tail?.target).toBe('advancedContent');
  if (tail?.target === 'advancedContent') {
    expect(tail.before.text?.fragments[0]?.text).toBe('AB');
    expect(tail.after.text?.fragments[0]?.text).toBe('ABCD');
  }

  // 5) Reusing historical actionId as a new non-continuation after clearing typing fails invalid.
  const closedAck = await publishVideoWorkspaceDelta(
    req(batchAck.revision, 'typing-close-redo', { kind: 'cursor', direction: 'redo' })
  );
  await expect(
    publishVideoWorkspaceDelta(
      req(closedAck.revision, 'typing-dup-history', {
        kind: 'typing',
        change: {
          actionId: action2,
          target,
          writeId: write1,
          continuation: false,
          before: contentABCD,
          after: contentABC,
          at: 14,
        },
      })
    )
  ).rejects.toMatchObject({ code: 'invalid' });

  // 6) Head typing pointing to a missing fragment in currentDoc is rejected as invalid.
  const head = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  rows.get('video_workspaces')!.set(id, {
    ...head,
    typing: {
      actionId: action2,
      writeId: write3,
      target: { kind: 'text', fragmentId: 'missing-frag', field: 'text' },
      operationId: action2,
    },
  });
  await expect(
    publishVideoWorkspaceDelta(
      req(closedAck.revision, 'typing-missing-frag', { kind: 'cursor', direction: 'undo' })
    )
  ).rejects.toMatchObject({ code: 'invalid' });
});

it('verifies effectSnapshots under prewrite lock and rejects bad targets, head, or digest', async () => {
  const effectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = sha256Hex(effectSource);
  const snapshotId = `effect:${sha}`;
  const validSnapshot: NonNullable<VideoWorkspace['effectSnapshots']>[number] = {
    id: snapshotId,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effectDoc.id,
    sha256: sha,
    source: effectSource,
    retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
    assets: [],
  };
  const seeded = seedFormat6Workspace({ history: [] });
  const baseContent = reviewAdvancedContentBaseline(seeded.advanced);
  const validInstance = {
    id: 'fx-prewrite-1',
    snapshotId,
    enabled: true,
    start: 1,
    end: 4,
    attachment: 'content' as const,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    controls: { opacity: 100, fontSize: 24 },
    anchors: { tip: { x: 0.5, y: 0.5 } },
    order: 0,
  };
  const fxOp: ReviewOperation = {
    id: 'op-add-fx-snap',
    at: 10,
    target: 'advancedContent',
    before: baseContent,
    after: { ...baseContent, annotationEffects: { enabled: true, instances: [validInstance] } },
  };

  // 1) effectSnapshots on non-advancedContent step fails invalid before lock.
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'fx-wrong-target',
      delta: {
        kind: 'append',
        operation: buildAnnotationHistory(1, 'badfx')[0]!,
        effectSnapshots: [validSnapshot],
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });

  // 2) Missing head in prepareDeltaReadySources fails with conflict.
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: 'recording:missing-fx-head',
      expectedRevision: 1,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      requestToken: 'fx-missing-head',
      delta: { kind: 'append', operation: fxOp, effectSnapshots: [validSnapshot] },
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  // 3) Tampered snapshot digest fails verification with invalid.
  const badSha = 'a'.repeat(64);
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'fx-bad-digest',
      delta: {
        kind: 'append',
        operation: fxOp,
        effectSnapshots: [{ ...validSnapshot, id: `effect:${badSha}`, sha256: badSha }],
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });

  // 4) Valid standalone effectSnapshots succeeds under prewrite lock via full fallback.
  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fx-valid-add',
    delta: { kind: 'append', operation: fxOp, effectSnapshots: [validSnapshot] },
  });
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.effectSnapshots).toEqual([validSnapshot]);

  // 5) Redo truncation of a non-effect annotation op stays narrow even when effectSchemas exist.
  const [ann1, ann2] = buildAnnotationHistory(2, 'fxann');
  const ackAnn1 = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ack.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fx-ann-1',
    delta: { kind: 'append', operation: ann1! },
  });
  const ackUndo = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ackAnn1.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fx-ann-undo',
    delta: { kind: 'cursor', direction: 'undo' },
  });
  resetCounters();
  const ackBranch = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: ackUndo.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'fx-ann-branch',
    delta: { kind: 'append', operation: ann2! },
  });
  assertZeroFullPathWork();
  expect(ackBranch.historyLength).toBe(2);
});

it('retires removed project-asset narrowly, promotes temporary primary, and manages drafts', async () => {
  seedProjectAsset('redo-only-cam');
  const advanced = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const redoCam = {
    ...createQuickEditWebcam('project-asset:redo-only-cam', source, source),
    enabled: false,
  };
  const op0 = buildAnnotationHistory(1, 'ret')[0]!;
  const op1: ReviewOperation = {
    id: 'ret-cam-op',
    at: 2,
    target: 'advancedContent',
    before: baseContent,
    after: { ...baseContent, webcam: redoCam },
  };
  const seeded = seedFormat6Workspace({ history: [op0, op1], cursor: 1, advanced });

  // 1) Narrow redo-branch removing redo-only-cam (no added ref) retires privately under lock.
  resetCounters();
  const retireAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'retire-narrow',
    delta: {
      kind: 'append',
      operation: {
        id: 'ret-branch-note',
        at: 3,
        target: 'annotation',
        before: null,
        after: { id: 'n-ret', text: 'Branch', anchor: { kind: 'point', time: 1 } },
      },
    },
  });
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(rows.get('asset_operations')!.size).toBeGreaterThan(0);
  expect(retireAck.historyLength).toBe(2);

  // 2) Temporary primary source is promoted to library on narrow delta publication.
  const mediaRow = rows.get('media_library')!.get(id) as Record<string, unknown>;
  rows.get('media_library')!.set(id, {
    ...mediaRow,
    lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 },
  });
  const recRow = rows.get('recordings')!.get('beta-v1-recording') as Record<string, unknown>;
  rows.get('recordings')!.set('beta-v1-recording', {
    ...recRow,
    lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 },
  });
  const promoAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: retireAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'promote-temp-primary',
    delta: { kind: 'ui', ui: { ...seeded.advanced.ui, overlaysVisible: false } },
  });
  const promotedMedia = rows.get('media_library')!.get(id) as {
    lifecycle?: { storageClass?: string };
  };
  expect(promotedMedia.lifecycle?.storageClass).toBe('library');

  // 3) Draft save, mismatched consume conflict, valid consume, clear, and no-op clear.
  const draftAnn = {
    id: 'n-draft-narrow',
    text: 'Narrow draft',
    anchor: { kind: 'point' as const, time: 2 },
  };
  const draftAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: promoAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'draft-save-narrow',
    delta: { kind: 'draft', annotation: draftAnn, before: null },
  });
  expect(draftAck.draftRevision).toBe(1);

  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: draftAck.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: 1,
      expectedGeneration: seeded.generation,
      requestToken: 'draft-consume-mismatch',
      delta: {
        kind: 'append',
        operation: {
          id: 'op-bad-consume',
          at: 5,
          target: 'annotation',
          before: null,
          after: draftAnn,
        },
        consumeDraftRevision: 9,
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  const consumedAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: draftAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: 1,
    expectedGeneration: seeded.generation,
    requestToken: 'draft-consume-ok',
    delta: {
      kind: 'append',
      operation: {
        id: 'op-good-consume',
        at: 6,
        target: 'annotation',
        before: null,
        after: draftAnn,
      },
      consumeDraftRevision: 1,
    },
  });
  expect(consumedAck.draftRevision).toBeNull();
  expect(rows.get('video_workspace_drafts')!.has(id)).toBe(false);

  const draftAck2 = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: consumedAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'draft-save-2',
    delta: { kind: 'draft', annotation: draftAnn, before: null },
  });
  const clearedAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: draftAck2.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: 1,
    expectedGeneration: seeded.generation,
    requestToken: 'draft-clear-ok',
    delta: { kind: 'draft', annotation: null, before: null },
  });
  expect(clearedAck.draftRevision).toBeNull();

  resetCounters();
  const noopClearAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: clearedAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'draft-clear-noop',
    delta: { kind: 'draft', annotation: null, before: null },
  });
  expect(observed.headPuts).toBe(0);
  expect(noopClearAck.revision).toBe(clearedAck.revision);
});

it('rejects bad requests, changed-source, missing media, corrupt draft, and stale legacy head', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(1, 'err') });
  const baseReq: PublishVideoWorkspaceDeltaRequest = {
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'err-req',
    delta: { kind: 'ui', ui: seeded.advanced.ui },
  };

  // Malformed request fields and empty batch.
  await expect(publishVideoWorkspaceDelta({ ...baseReq, requestToken: '' })).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(
    publishVideoWorkspaceDelta({ ...baseReq, expectedRevision: 0 })
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    publishVideoWorkspaceDelta({ ...baseReq, delta: { kind: 'batch', steps: [] } })
  ).rejects.toMatchObject({ code: 'invalid' });

  // Corrupted draft row fails with invalid.
  rows.get('video_workspace_drafts')!.set(id, { aggregateId: id, revision: 'bad' });
  await expect(publishVideoWorkspaceDelta(baseReq)).rejects.toMatchObject({ code: 'invalid' });
  rows.get('video_workspace_drafts')!.delete(id);

  // Changed source assetId on live recording fails with changed-source.
  const rec = rows.get('recordings')!.get('beta-v1-recording') as Record<string, unknown>;
  rows.get('recordings')!.set('beta-v1-recording', { ...rec, assetId: 'replaced-asset-id' });
  await expect(publishVideoWorkspaceDelta(baseReq)).rejects.toMatchObject({
    code: 'changed-source',
  });
  rows.get('recordings')!.set('beta-v1-recording', rec);

  // Missing media_library entry fails with missing-media.
  const media = rows.get('media_library')!.get(id);
  rows.get('media_library')!.delete(id);
  await expect(publishVideoWorkspaceDelta(baseReq)).rejects.toMatchObject({
    code: 'missing-media',
  });
  rows.get('media_library')!.set(id, media);

  // Stale legacy format 5 head fails with conflict; invalid format 6 head cursor fails invalid.
  const head = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  rows.get('video_workspaces')!.set(id, { ...head, formatVersion: 5 });
  await expect(
    publishVideoWorkspaceDelta({ ...baseReq, expectedRevision: seeded.revision + 5 })
  ).rejects.toMatchObject({ code: 'conflict' });
  // Direct publishVideoWorkspaceDelta on legacy format 6 head refuses with conflict and zero writes.
  rows.get('video_workspaces')!.set(id, { ...head, formatVersion: 6 });
  const beforeLegacyF6 = structuredClone(rows);
  resetCounters();
  await expect(publishVideoWorkspaceDelta(baseReq)).rejects.toMatchObject({ code: 'conflict' });
  expect([observed.headPuts, observed.historyPuts, observed.historyDeletes, rows]).toEqual([
    0,
    [],
    [],
    beforeLegacyF6,
  ]);
  rows.get('video_workspaces')!.set(id, { ...head, cursor: 99 });
  await expect(publishVideoWorkspaceDelta(baseReq)).rejects.toMatchObject({ code: 'invalid' });
});

it('preserves per-action compaction for maxActions + append + start in one batch', async () => {
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(max, 'lim') });
  const overflow = buildAnnotationHistory(1, 'lim-over')[0]!;
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'tok-lim-start',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'append', operation: overflow },
        { kind: 'cursor', direction: 'start' },
      ],
    },
  });
  expect(ack).toMatchObject({
    revision: 2,
    cursor: 0,
    historyLength: max,
    historyStart: 0,
    requestToken: 'tok-lim-start',
  });
  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.baseline?.annotations.map((a) => a.id)).toEqual(['note-lim-0']);
  expect([reloaded?.workspace.history[0]?.id, reloaded?.workspace.history.at(-1)]).toEqual([
    'lim-1',
    overflow,
  ]);
  const cur = rows
    .get('video_workspace_history')!
    .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL])) as { document: ReviewDocument };
  expect(cur.document).toEqual(reloaded?.workspace.baseline);
});

it('refuses divergent op IDs, baseline schema mismatch, and unsupported legacy ops with no writes', async () => {
  const seeded = seedFormat6Workspace({ history: buildAnnotationHistory(2, 'c'), cursor: 2 });
  const hist = rows.get('video_workspace_history')!;
  const head = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  const expectRefused = async (tok: string, delta: PublishVideoWorkspaceDeltaRequest['delta']) => {
    resetCounters();
    await expect(
      publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: seeded.revision,
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: tok,
        delta,
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect([
      observed.headPuts,
      observed.historyPuts.length,
      observed.historyDeletes.length,
    ]).toEqual([0, 0, 0]);
  };
  const row2 = hist.get(JSON.stringify([id, 2])) as {
    aggregateId: string;
    ordinal: number;
    operation: ReviewOperation;
  };
  hist.set(JSON.stringify([id, 2]), {
    ...row2,
    operation: { ...row2.operation, id: 'divergent-undo' },
  });
  await expectRefused('bad-undo', { kind: 'cursor', direction: 'undo' });
  rows.get('video_workspaces')!.set(id, { ...head, cursor: 1 });
  const nextOp: ReviewOperation = {
    id: 'c-new',
    at: 9,
    target: 'annotation',
    before: null,
    after: { id: 'n-new', text: 'N', anchor: { kind: 'point', time: 1 } },
  };
  await expectRefused('bad-redo-trunc', { kind: 'append', operation: nextOp });
  rows.get('video_workspaces')!.set(id, { ...head, cursor: 1, baselineSchemaVersion: 42 });
  hist.set(JSON.stringify([id, 2]), {
    ...row2,
    operation: {
      id: 'c-1',
      at: 2,
      target: 'edit',
      before: null,
      after: { id: 'e-1', kind: 'cut', requestedStart: 1, requestedEnd: 2, start: 1, end: 2 },
      preserveAnnotationTextAnchors: true,
    },
  });
  await expectRefused('bad-legacy-op', { kind: 'append', operation: nextOp });
  seedFormat6Workspace({ history: buildAnnotationHistory(EDITOR_HISTORY_LIMITS.maxActions, 'k') });
  const row1 = hist.get(JSON.stringify([id, 1])) as {
    aggregateId: string;
    ordinal: number;
    operation: ReviewOperation;
  };
  hist.set(JSON.stringify([id, 1]), {
    ...row1,
    operation: { ...row1.operation, id: 'divergent-compact' },
  });
  await expectRefused('bad-compact-id', { kind: 'append', operation: { ...nextOp, id: 'k-over' } });
  hist.set(JSON.stringify([id, 1]), row1);
  const baseRow = hist.get(JSON.stringify([id, 0])) as {
    aggregateId: string;
    ordinal: 0;
    baseline: ReviewDocument;
  };
  hist.set(JSON.stringify([id, 0]), {
    ...baseRow,
    baseline: {
      ...baseRow.baseline,
      advancedContent: { ...baseRow.baseline.advancedContent, schemaVersion: 42 },
    },
  });
  await expectRefused('bad-base-schema', {
    kind: 'append',
    operation: { ...nextOp, id: 'k-over2' },
  });
  const maxHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  rows.get('video_workspaces')!.set(id, { ...maxHead, baselineSchemaVersion: 42 });
  await expectRefused('bad-base-schema-older', {
    kind: 'append',
    operation: { ...nextOp, id: 'k-over3' },
  });
});

function loadCalloutEffectFixture() {
  const effectSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const sha = sha256Hex(effectSource);
  const snapshotId = `effect:${sha}`;
  const snapshot: NonNullable<VideoWorkspace['effectSnapshots']>[number] = {
    id: snapshotId,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effectDoc.id,
    sha256: sha,
    source: effectSource,
    retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
    assets: [],
  };
  const makeInstance = (opacity = 100) => ({
    id: 'fx-cap-1',
    snapshotId,
    enabled: true,
    start: 1,
    end: 4,
    attachment: 'content' as const,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    controls: { opacity, fontSize: 24 },
    anchors: { tip: { x: 0.5, y: 0.5 } },
    order: 0,
  });
  return { snapshot, snapshotId, makeInstance };
}

function buildByteCapAnnotationHistory(prefix: string, reservedTailBytes = 0): ReviewOperation[] {
  const limit = EDITOR_HISTORY_LIMITS.maxBytes - 1 - reservedTailBytes;
  const noteA = {
    id: `note-${prefix}-0`,
    text: 'a'.repeat(99_000),
    anchor: { kind: 'point' as const, time: 1 },
  };
  const noteB = {
    id: `note-${prefix}-0`,
    text: 'b'.repeat(99_000),
    anchor: { kind: 'point' as const, time: 1 },
  };
  const firstOp: ReviewOperation = {
    id: `${prefix}-0`,
    at: 1,
    target: 'annotation',
    before: null,
    after: noteA,
  };
  const ops: ReviewOperation[] = [firstOp];
  let totalBytes = reviewOperationEncodedBytes(firstOp) + 1;
  const baseUpdateWeight =
    reviewOperationEncodedBytes({
      id: `${prefix}-1`,
      at: 2,
      target: 'annotation',
      before: noteA,
      after: noteB,
    }) + 1;
  let current = noteA;
  let index = 1;
  while (true) {
    const next = current === noteA ? noteB : noteA;
    const weight = baseUpdateWeight + (String(index).length - 1) + (String(index + 1).length - 1);
    if (totalBytes + weight > limit) break;
    ops.push({
      id: `${prefix}-${index}`,
      at: index + 1,
      target: 'annotation',
      before: current,
      after: next,
    });
    totalBytes += weight;
    current = next;
    index++;
  }
  while (limit - totalBytes > 500) {
    const padLength = Math.min(99_000, limit - totalBytes - 300);
    const padOp: ReviewOperation = {
      id: `${prefix}-${index}`,
      at: index + 1,
      target: 'annotation',
      before: null,
      after: {
        id: `note-${prefix}-${index}`,
        text: 'p'.repeat(padLength),
        anchor: { kind: 'point', time: 1 },
      },
    };
    const weight = reviewOperationEncodedBytes(padOp) + 1;
    if (totalBytes + weight > limit) break;
    ops.push(padOp);
    totalBytes += weight;
    index++;
  }
  return ops;
}

it('compacts narrowly at byte cap when effectSnapshots are proven retained', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();

  // Byte cap (< maxActions) with active effect in baseline/currentDoc on a legacy-style head
  // without effectSnapshotReferenceCounts (Layer A direct witness proof).
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const byteHistory = buildByteCapAnnotationHistory('bytefx', 0);
  expect(byteHistory.length).toBeLessThan(EDITOR_HISTORY_LIMITS.maxActions);
  const seededByte = seedFormat6Workspace({
    history: byteHistory,
    advanced,
    effectSnapshots: [snapshot],
  });
  const storedByteHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  delete storedByteHead['effectSnapshotReferenceCounts'];

  const byteOverflowOp: ReviewOperation = {
    id: 'bytefx-over-opacity',
    at: byteHistory.length + 10,
    target: 'advancedContent',
    before: baseContent,
    after: {
      ...baseContent,
      annotationEffects: { enabled: true, instances: [makeInstance(80)] },
    },
  };
  resetCounters();
  const byteAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seededByte.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seededByte.generation,
    requestToken: 'attempt-byte-cap-retained-fx',
    delta: { kind: 'append', operation: byteOverflowOp },
  });
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([1]);
  expect(byteAck).toMatchObject({
    revision: seededByte.revision + 1,
    cursor: byteHistory.length,
    historyLength: byteHistory.length,
    historyStart: 1,
  });
  assertFormat6RowRefs();
  const reloadedByte = await readVideoWorkspace(id);
  expect(reloadedByte?.workspace.effectSnapshots).toEqual([snapshot]);
  expect(reloadedByte?.workspace.baseline?.annotations.map((entry) => entry.id)).toEqual([
    'note-bytefx-0',
  ]);
  expect(reloadedByte?.workspace.history[0]?.id).toBe('bytefx-1');
  expect(reloadedByte?.workspace.history.at(-1)).toEqual(byteOverflowOp);
});

it('compacts narrowly at maxActions cap when effectSnapshots are proven retained', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();

  // maxActions cap with middle-history-only effect (neither baseline nor currentDoc
  // references snapshotId; proven retained via head effectSnapshotReferenceCounts).
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const cleanAdvanced = createQuickEditAdvancedState();
  const cleanBase = reviewAdvancedContentBaseline(cleanAdvanced);
  const withFx = {
    ...cleanBase,
    annotationEffects: { enabled: true, instances: [makeInstance(100)] },
  };
  const middleHistory: ReviewOperation[] = [
    buildAnnotationHistory(1, 'midfx-old')[0]!,
    { id: 'midfx-add', at: 2, target: 'advancedContent', before: cleanBase, after: withFx },
    { id: 'midfx-rem', at: 3, target: 'advancedContent', before: withFx, after: cleanBase },
    ...buildAnnotationHistory(max - 3, 'midfx-tail').map((op, index) => ({ ...op, at: index + 4 })),
  ];
  const seededMid = seedFormat6Workspace({
    history: middleHistory,
    advanced: cleanAdvanced,
    effectSnapshots: [snapshot],
  });
  const midOverflowOp: ReviewOperation = {
    id: 'midfx-over',
    at: max + 10,
    target: 'annotation',
    before: null,
    after: { id: 'note-midfx-over', text: 'Middle over', anchor: { kind: 'point', time: 2 } },
  };
  resetCounters();
  const midAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seededMid.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seededMid.generation,
    requestToken: 'attempt-max-cap-middle-fx',
    delta: { kind: 'append', operation: midOverflowOp },
  });
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([1]);
  expect(midAck).toMatchObject({
    revision: seededMid.revision + 1,
    cursor: max,
    historyLength: max,
    historyStart: 1,
  });
  assertFormat6RowRefs();
  const reloadedMid = await readVideoWorkspace(id);
  expect(reloadedMid?.workspace.effectSnapshots).toEqual([snapshot]);
  expect(reloadedMid?.workspace.baseline?.annotations.map((entry) => entry.id)).toEqual([
    'note-midfx-old-0',
  ]);
  expect(reloadedMid?.workspace.history[0]?.id).toBe('midfx-add');
  expect(reloadedMid?.workspace.history.at(-1)).toEqual(midOverflowOp);
});

it('compacts multi-step batches at cap with retained effectSnapshots without mid-batch fallback', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'batchfx'),
    advanced,
    effectSnapshots: [snapshot],
  });
  const after1 = {
    ...baseContent,
    annotationEffects: { enabled: true, instances: [makeInstance(90)] },
  };
  const after2 = {
    ...baseContent,
    annotationEffects: { enabled: true, instances: [makeInstance(80)] },
  };
  const op1: ReviewOperation = {
    id: 'batchfx-over-1',
    at: max + 1,
    target: 'advancedContent',
    before: baseContent,
    after: after1,
  };
  const op2: ReviewOperation = {
    id: 'batchfx-over-2',
    at: max + 2,
    target: 'advancedContent',
    before: after1,
    after: after2,
  };
  const nextUi = { ...seeded.advanced.ui, overlaysVisible: !seeded.advanced.ui.overlaysVisible };

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-batch-cap-retained-fx',
    delta: {
      kind: 'batch',
      steps: [
        { kind: 'append', operation: op1 },
        { kind: 'append', operation: op2 },
        { kind: 'ui', ui: nextUi },
      ],
    },
  });

  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([1, 2]);
  expect(ack).toMatchObject({
    revision: seeded.revision + 1,
    cursor: max,
    historyLength: max,
    historyStart: 2,
  });
  assertFormat6RowRefs();

  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.history).toHaveLength(max);
  expect(reloaded?.workspace.history.slice(-2)).toEqual([op1, op2]);
  expect(reloaded?.workspace.advanced.ui).toEqual(nextUi);
  expect(reloaded?.workspace.effectSnapshots).toEqual([snapshot]);
  expect(reloaded?.workspace.baseline?.annotations.map((entry) => entry.id)).toEqual([
    'note-batchfx-0',
    'note-batchfx-1',
  ]);
});

it('falls back under lock when compaction drops last effect ref and refuses corrupt ordinal 0', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const cleanAdvanced = createQuickEditAdvancedState();
  const cleanBase = reviewAdvancedContentBaseline(cleanAdvanced);
  const withFx = {
    ...cleanBase,
    annotationEffects: { enabled: true, instances: [makeInstance(100)] },
  };
  const dropHistory: ReviewOperation[] = [
    { id: 'dropfx-add', at: 1, target: 'advancedContent', before: cleanBase, after: withFx },
    { id: 'dropfx-rem', at: 2, target: 'advancedContent', before: withFx, after: cleanBase },
    ...buildAnnotationHistory(max - 2, 'dropfx-tail').map((op, index) => ({
      ...op,
      at: index + 3,
    })),
  ];
  const seededDrop = seedFormat6Workspace({
    history: dropHistory,
    advanced: cleanAdvanced,
    effectSnapshots: [snapshot],
  });

  // Folding both dropfx-add and dropfx-rem removes the final reference to snapshotId.
  resetCounters();
  const dropAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seededDrop.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seededDrop.generation,
    requestToken: 'attempt-drop-last-fx-ref',
    delta: {
      kind: 'batch',
      steps: [
        {
          kind: 'append',
          operation: {
            id: 'dropfx-over-1',
            at: max + 1,
            target: 'annotation',
            before: null,
            after: { id: 'note-drop-1', text: 'Over 1', anchor: { kind: 'point', time: 1 } },
          },
        },
        {
          kind: 'append',
          operation: {
            id: 'dropfx-over-2',
            at: max + 2,
            target: 'annotation',
            before: null,
            after: { id: 'note-drop-2', text: 'Over 2', anchor: { kind: 'point', time: 2 } },
          },
        },
      ],
    },
  });
  expect(observed.lifecycleLock).toHaveBeenCalledTimes(1);
  expect(observed.inspect).toHaveBeenCalled();
  expect(dropAck.historyLength).toBe(max);

  // Subsequent append prunes the now-unreferenced effectSnapshot and clears head.effectSchemas.
  resetCounters();
  await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: dropAck.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seededDrop.generation,
    requestToken: 'attempt-prune-after-drop',
    delta: {
      kind: 'append',
      operation: {
        id: 'dropfx-over-3',
        at: max + 3,
        target: 'annotation',
        before: null,
        after: { id: 'note-drop-3', text: 'Over 3', anchor: { kind: 'point', time: 3 } },
      },
    },
  });
  const prunedReload = await readVideoWorkspace(id);
  expect(prunedReload?.workspace.effectSnapshots).toEqual([]);
  const prunedHead = rows.get('video_workspaces')!.get(id) as Record<string, unknown>;
  expect(prunedHead['effectSchemas']).toEqual([]);

  // Raw corruption on ordinal 0 effectSnapshots diverging from head.effectSchemas is refused with zero writes.
  const activeAdvanced = createQuickEditAdvancedState();
  activeAdvanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const seededCorrupt = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'corruptfx'),
    advanced: activeAdvanced,
    effectSnapshots: [snapshot],
  });
  const baseRow = rows.get('video_workspace_history')!.get(JSON.stringify([id, 0])) as Record<
    string,
    unknown
  >;
  rows.get('video_workspace_history')!.set(JSON.stringify([id, 0]), {
    ...baseRow,
    effectSnapshots: [],
  });
  const beforeCorrupt = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seededCorrupt.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seededCorrupt.generation,
      requestToken: 'corrupt-over-1',
      delta: {
        kind: 'append',
        operation: {
          id: 'corruptfx-over',
          at: max + 1,
          target: 'annotation',
          before: null,
          after: { id: 'note-corrupt-over', text: 'Over', anchor: { kind: 'point', time: 1 } },
        },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, observed.historyDeletes, rows]).toEqual([
    0,
    [],
    [],
    beforeCorrupt,
  ]);
});

it('enforces deterministic concurrency and idempotency invariants during narrow effect-snapshot compaction at cap', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const baseContent = reviewAdvancedContentBaseline(advanced);

  // 1) Parallel writers at cap: winner compacts narrowly, stale loser rejects conflict.
  const seededParallel = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'parfx'),
    advanced,
    effectSnapshots: [snapshot],
  });
  const makeCapReq = (
    suffix: string,
    opacity: number,
    expectedRevision: number,
    generation: string,
    requestToken?: string
  ): PublishVideoWorkspaceDeltaRequest => ({
    aggregateId: id,
    expectedRevision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: generation,
    requestToken: requestToken ?? `attempt-capfx-${suffix}`,
    delta: {
      kind: 'append',
      operation: {
        id: `capfx-op-${suffix}`,
        at: max + 5,
        target: 'advancedContent',
        before: baseContent,
        after: {
          ...baseContent,
          annotationEffects: { enabled: true, instances: [makeInstance(opacity)] },
        },
      },
    },
  });

  const gate = deferred();
  let entered = false;
  observed.beforeHeadPut = async () => {
    if (!entered) {
      entered = true;
      await gate.promise;
    }
  };
  resetCounters();
  const first = publishVideoWorkspaceDelta(
    makeCapReq('first', 90, seededParallel.revision, seededParallel.generation!)
  );
  const second = publishVideoWorkspaceDelta(
    makeCapReq('second', 80, seededParallel.revision, seededParallel.generation!)
  );
  gate.resolve();
  const [r1, r2] = await Promise.allSettled([first, second]);
  expect([r1.status, r2.status].sort()).toEqual(['fulfilled', 'rejected']);
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  const rejected = r1.status === 'rejected' ? r1 : r2;
  if (rejected.status === 'rejected') {
    expect(rejected.reason).toMatchObject({ code: 'conflict' });
  }
  const parallelReload = await readVideoWorkspace(id);
  expect(parallelReload?.workspace.history).toHaveLength(max);
  expect(parallelReload?.workspace.history.at(-1)?.id).toBe('capfx-op-first');
  expect(parallelReload?.workspace.effectSnapshots).toEqual([snapshot]);

  // 2) Aborted tx retry + lost-ACK idempotent replay + mismatched digest conflict at cap.
  observed.beforeHeadPut = null;
  const seededRetry = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'retfx'),
    advanced,
    effectSnapshots: [snapshot],
  });
  const retryReq = makeCapReq(
    'retryable',
    75,
    seededRetry.revision,
    seededRetry.generation!,
    'attempt-capfx-token'
  );
  const beforeAbort = structuredClone(rows);
  observed.failHeadPut = true;
  await expect(publishVideoWorkspaceDelta(retryReq)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(rows).toEqual(beforeAbort);

  observed.failHeadPut = false;
  resetCounters();
  const committedAck = await publishVideoWorkspaceDelta(retryReq);
  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(committedAck).toMatchObject({
    revision: seededRetry.revision + 1,
    cursor: max,
    historyLength: max,
    historyStart: 1,
    requestToken: retryReq.requestToken,
  });
  const persistedAfterCommit = structuredClone(rows);

  resetCounters();
  const replayedAck = await publishVideoWorkspaceDelta(retryReq);
  assertZeroFullPathWork();
  expect([observed.headPuts, observed.historyPuts, observed.historyDeletes]).toEqual([0, [], []]);
  expect(replayedAck).toEqual(committedAck);
  expect(rows).toEqual(persistedAfterCommit);

  resetCounters();
  await expect(
    publishVideoWorkspaceDelta(
      makeCapReq(
        'mutated',
        70,
        seededRetry.revision,
        seededRetry.generation!,
        retryReq.requestToken
      )
    )
  ).rejects.toMatchObject({ code: 'conflict' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], persistedAfterCommit]);

  // 3) Delayed write after deletion or recreation with a new generation refuses conflict at cap.
  const seededRecreate = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'recfx'),
    advanced,
    effectSnapshots: [snapshot],
  });
  const delayedReq = makeCapReq(
    'delayed',
    65,
    seededRecreate.revision,
    seededRecreate.generation!,
    'attempt-capfx-delayed'
  );
  rows.get('video_workspaces')!.delete(id);
  const afterDelete = structuredClone(rows);
  resetCounters();
  await expect(publishVideoWorkspaceDelta(delayedReq)).rejects.toMatchObject({ code: 'conflict' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], afterDelete]);

  seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'recfx-new'),
    advanced,
    effectSnapshots: [snapshot],
    generation: 'gen-recreated-cap',
  });
  const afterRecreate = structuredClone(rows);
  resetCounters();
  await expect(publishVideoWorkspaceDelta(delayedReq)).rejects.toMatchObject({ code: 'conflict' });
  expect([observed.headPuts, observed.historyPuts, rows]).toEqual([0, [], afterRecreate]);
});

it('keeps immutable effectSnapshots on ordinal -2 without ordinal -2 I/O during cap compaction', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(max, 'splitfx'),
    advanced,
    effectSnapshots: [snapshot],
  });
  const beforeEffectSnapshotsRow = structuredClone(
    rows.get('video_workspace_history')!.get(JSON.stringify([id, -2]))
  );
  const overflowOp: ReviewOperation = {
    id: 'splitfx-over',
    at: max + 1,
    target: 'advancedContent',
    before: baseContent,
    after: {
      ...baseContent,
      annotationEffects: { enabled: true, instances: [makeInstance(85)] },
    },
  };

  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'attempt-cap-split-effect-snapshots',
    delta: { kind: 'append', operation: overflowOp },
  });

  assertZeroFullPathWork();
  expect(observed.lifecycleLock).not.toHaveBeenCalled();
  expect(observed.headPuts).toBe(1);
  expect(observed.historyDeletes).toEqual([1]);
  expect(observed.historyPointGets).not.toContain(-2);
  expect(observed.historyPuts).not.toContain(-2);
  expect(observed.historyDeletes).not.toContain(-2);
  expect(ack).toMatchObject({
    revision: seeded.revision + 1,
    cursor: max,
    historyLength: max,
    historyStart: 1,
  });

  const storedBaseline = rows.get('video_workspace_history')!.get(JSON.stringify([id, 0]));
  const storedEffectSnapshots = rows.get('video_workspace_history')!.get(JSON.stringify([id, -2]));
  expect(storedBaseline).toBeDefined();
  expect(storedBaseline).not.toHaveProperty('effectSnapshots');
  const baselineBytes = new TextEncoder().encode(JSON.stringify(storedBaseline)).byteLength;
  const effectSnapshotsBytes = new TextEncoder().encode(JSON.stringify([snapshot])).byteLength;
  expect(baselineBytes).toBeLessThan(effectSnapshotsBytes);
  expect(storedEffectSnapshots).toMatchObject({
    aggregateId: id,
    ordinal: -2,
    effectSnapshots: [snapshot],
  });
  expect(storedEffectSnapshots).toEqual(beforeEffectSnapshotsRow);

  const reloaded = await readVideoWorkspace(id);
  expect(reloaded?.workspace.effectSnapshots).toEqual([snapshot]);

  // Unproxied removal of ordinal -2 is detected and refused on cold full read.
  rows.get('video_workspace_history')!.delete(JSON.stringify([id, -2]));
  await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
});

it('invalidates format 7 head on proxied ordinal -2 mutation and refuses narrow delta with zero writes', async () => {
  const { snapshot, makeInstance } = loadCalloutEffectFixture();
  const advanced = createQuickEditAdvancedState();
  advanced.annotationEffects = { enabled: true, instances: [makeInstance(100)] };
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(2, 'proxy-fx'),
    advanced,
    effectSnapshots: [snapshot],
  });

  // Proxied raw delete of ordinal -2 invalidates the format 7 head.
  const db = await observed.database();
  const tx = db.transaction(['video_workspaces', 'video_workspace_history'], 'readwrite');
  await tx.objectStore('video_workspace_history').delete([id, -2]);
  await tx.done;

  const afterProxyDelete = structuredClone(rows);
  resetCounters();
  await expect(
    publishVideoWorkspaceDelta({
      aggregateId: id,
      expectedRevision: seeded.revision,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: 'attempt-after-proxy-delete-neg2',
      delta: {
        kind: 'append',
        operation: {
          id: 'proxy-fx-over',
          at: 3,
          target: 'annotation',
          before: null,
          after: { id: 'note-proxy-over', text: 'Over', anchor: { kind: 'point', time: 1 } },
        },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect([observed.headPuts, observed.historyPuts, observed.historyDeletes, rows]).toEqual([
    0,
    [],
    [],
    afterProxyDelete,
  ]);
});

function installPreviousRows(version = 49) {
  const head = rows.get('video_workspaces')!.get(id);
  const history = rows.get('video_workspace_history')!;
  const current = history.get(JSON.stringify([id, -1]));
  const baseline = history.get(JSON.stringify([id, 0]));
  const change = history.get(JSON.stringify([id, 1]));
  if (!isRecord(head) || !isRecord(current) || !isRecord(baseline) || !isRecord(change))
    throw new Error('Missing fixture');
  function asLegacy(value: unknown): unknown {
    return JSON.parse(
      JSON.stringify(value, (key, entry: unknown) => (key === 'schemaVersion' ? version : entry))
    );
  }
  for (const row of [current, baseline, change]) Object.assign(row, asLegacy(row));
  head['baselineSchemaVersion'] = version;
  head['currentDocumentDigest'] = computeReviewDocumentDigest(current['document']);
  return head;
}

it('compacts schema 49 on the first overflow without losing retained history', async () => {
  const seeded = seedFormat6Workspace({
    history: buildAnnotationHistory(EDITOR_HISTORY_LIMITS.maxActions),
  });
  installPreviousRows();
  resetCounters();
  const ack = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: seeded.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    expectedGeneration: seeded.generation,
    requestToken: 'legacy-overflow',
    delta: { kind: 'append', operation: buildAnnotationHistory(1, 'extra')[0]! },
  });
  expect(ack.historyStart).toBe(1);
  expect(observed.historyGetAllCalls).toBe(0);
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.baseline?.annotations[0]?.id).toBe('note-op-0');
  expect(reopened?.workspace.history.at(-1)?.id).toBe('extra-0');
});

it.each([49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68])(
  'admits schema %i without rewriting evidence and reopens after undo and redo',
  async (version) => {
    const advanced = createQuickEditAdvancedState();
    const before = reviewAdvancedContentBaseline(advanced);
    const seeded = seedFormat6Workspace({
      history: [
        {
          target: 'advancedContent',
          id: 'legacy',
          at: 1,
          before,
          after: { ...before, actionsEnabled: false },
        },
      ],
    });
    const head = installPreviousRows(version);
    const digest = head['currentDocumentDigest'];
    head['currentDocumentDigest'] = '0'.repeat(64);
    await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
    head['currentDocumentDigest'] = digest;
    head['baselineSchemaVersion'] = advanced.schemaVersion;
    await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
    head['baselineSchemaVersion'] = version;
    const evidence = structuredClone(rows);
    expect((await readVideoWorkspace(id))?.workspace.cursor).toBe(1);
    expect(rows).toEqual(evidence);
    for (const direction of ['undo', 'redo'] as const) {
      const request = {
        aggregateId: id,
        expectedRevision: seeded.revision + (direction === 'undo' ? 0 : 1),
        expectedSourceAssetId: assetId,
        expectedDraftRevision: null,
        expectedGeneration: seeded.generation,
        requestToken: 'legacy-' + direction,
        delta: { kind: 'cursor' as const, direction },
      };
      resetCounters();
      const ack = await publishVideoWorkspaceDelta(request);
      assertZeroFullPathWork();
      expect((await publishVideoWorkspaceDelta(request)).revision).toBe(ack.revision);
      const reopened = await readVideoWorkspace(id);
      expect(reopened?.workspace.cursor).toBe(direction === 'undo' ? 0 : 1);
      expect(
        replayReviewHistory(
          reopened!.workspace.history,
          reopened!.workspace.cursor,
          source,
          reopened!.workspace.baseline
        ).advancedContent.actionsEnabled
      ).toBe(direction === 'undo' ? before.actionsEnabled : false);
    }
  }
);

async function expectFirstChangeAtCurrentSchema(
  version: number,
  operation: Extract<ReviewOperation, { target: 'advancedContent' }>
) {
  const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const seeded = seedFormat6Workspace({
    history: [{ target: 'advancedContent', id: 'legacy', at: 1, before, after: operation.before }],
  });
  installPreviousRows(version);
  const evidence = structuredClone(rows);
  expect((await readVideoWorkspace(id))?.workspace.cursor).toBe(1);
  expect(rows).toEqual(evidence);
  const commands = [
    { kind: 'append', operation },
    { kind: 'cursor', direction: 'undo' },
    { kind: 'cursor', direction: 'redo' },
  ] as const;
  for (const [index, delta] of commands.entries()) {
    const request = {
      aggregateId: id,
      expectedRevision: seeded.revision + index,
      expectedSourceAssetId: assetId,
      expectedDraftRevision: null,
      expectedGeneration: seeded.generation,
      requestToken: operation.id + '-' + index,
      delta,
    };
    const ack = await publishVideoWorkspaceDelta(request);
    expect((await publishVideoWorkspaceDelta(request)).revision).toBe(ack.revision);
    const { workspace } = (await readVideoWorkspace(id))!;
    expect(workspace.history).toHaveLength(2);
    expect(workspace.cursor).toBe(index === 1 ? 1 : 2);
    const current = replayReviewHistory(
      workspace.history,
      workspace.cursor,
      source,
      workspace.baseline
    );
    expect(current.advancedContent).toEqual(index === 1 ? operation.before : operation.after);
  }
}

it('retains the first font change over a schema 63 baseline through retries and undo/redo', async () => {
  const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const content = { ...before, actionsEnabled: false };
  const captions = createReviewCaptionSettings();
  captions.style.font = `face-file-${'d'.repeat(64)}`;
  await expectFirstChangeAtCurrentSchema(63, {
    target: 'advancedContent',
    id: 'selected-font',
    at: 2,
    before: content,
    after: { ...content, captions },
  });
});

it.each(['normalization', 'speech'] as const)(
  'preserves schema 64 fonts across the first audio change, retry, undo and redo (%s)',
  async (kind) => {
    const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
    const captions = createReviewCaptionSettings();
    captions.style.font = `face-file-${'d'.repeat(64)}`;
    const content = { ...before, captions };
    const audio: typeof before.audio =
      kind === 'normalization'
        ? { ...content.audio, normalization: 'tutorial-v1' }
        : {
            ...content.audio,
            speechEnhancement: [
              {
                kind: 'original',
                id: 'original',
                denoise: false,
                phrases: [{ start: 0, end: 1, gain: 1.2, clarity: false }],
              },
            ],
          };
    await expectFirstChangeAtCurrentSchema(64, {
      target: 'advancedContent',
      id: 'first-audio',
      at: 2,
      before: content,
      after: { ...content, audio },
    });
  }
);

function legacyArrow(id = 'pointer', order = 0) {
  return {
    id,
    kind: 'arrow' as const,
    strokeWidth: 4,
    start: 1,
    end: 3,
    order,
    enabled: true,
    fullFrame: false,
    x: 0.25,
    y: 0.375,
    width: 0.5,
    height: 0.25,
    rotation: 0,
    radius: 0,
    opacity: 1,
    fill: '#17191fff',
  };
}

it('preserves schema 65 audio through the first graphic group, retry, undo and redo', async () => {
  const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const lane = {
    enabled: true,
    instances: [],
    shapeClips: [legacyArrow(), { ...legacyArrow('second', 1), y: 0.625 }],
  };
  const content = {
    ...before,
    annotationEffects: lane,
    audio: { ...before.audio, normalization: 'tutorial-v1' as const },
  };
  const group = {
    id: 'group',
    name: 'Group',
    members: ['pointer', 'second'],
    x: 0.5,
    y: 0.625,
    width: 0.5,
    height: 0.5,
    rotation: 0,
    scale: 1,
  };
  await expectFirstChangeAtCurrentSchema(65, {
    target: 'advancedContent',
    id: 'first-group',
    at: 2,
    before: content,
    after: { ...content, annotationEffects: { ...lane, graphicGroups: [group] } },
  });
});

it('preserves schema 66 groups and library fonts through peak correction, retry, undo and redo', async () => {
  const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const captions = createReviewCaptionSettings();
  captions.style.font = `face-file-${'d'.repeat(64)}`;
  const content = {
    ...before,
    captions,
    audio: { ...before.audio, normalization: 'tutorial-v1' as const },
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [legacyArrow(), { ...legacyArrow('second', 1), y: 0.625 }],
      graphicGroups: [
        {
          id: 'group',
          name: 'Group',
          members: ['pointer', 'second'],
          x: 0.5,
          y: 0.625,
          width: 0.5,
          height: 0.5,
          rotation: 0,
          scale: 1,
        },
      ],
    },
  };
  const peakReduction = {
    count: 1,
    signal: 'c'.repeat(64),
    dips: [
      { start: 12000, end: 12480, db: 5 },
      { start: 16800, end: 17040, db: 4.5 },
    ],
  };
  await expectFirstChangeAtCurrentSchema(66, {
    target: 'advancedContent',
    id: 'first-peak-reduction',
    at: 2,
    before: content,
    after: { ...content, audio: { ...content.audio, peakReduction } },
  });
});

it('adds privacy over schema 67 through publication, retry, undo and redo', async () => {
  const before = {
    ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
    actionsEnabled: false,
  };
  const shapeClips = [createReviewPrivacy(0, 1, 0, 'cover'), createReviewPrivacy(0, 2, 1, 'blur')];
  await expectFirstChangeAtCurrentSchema(67, {
    target: 'advancedContent',
    id: 'first-privacy',
    at: 2,
    before,
    after: { ...before, annotationEffects: { enabled: true, instances: [], shapeClips } },
  });
});

it('preserves schema 68 privacy across the first caption margin, retry, undo and redo', async () => {
  const captions = createReviewCaptionSettings();
  const before = {
    ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
    captions,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [createReviewPrivacy(0, 1, 0, 'cover')],
    },
  };
  await expectFirstChangeAtCurrentSchema(68, {
    target: 'advancedContent',
    id: 'first-caption-margin',
    at: 2,
    before,
    after: { ...before, captions: { ...captions, style: { ...captions.style, margin: 0 } } },
  });
});

it('reopens a schema 57 arrow over an older baseline without changing its digest', async () => {
  const before = reviewAdvancedContentBaseline(createQuickEditAdvancedState());
  const after = {
    ...before,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [legacyArrow()],
    },
  };
  seedFormat6Workspace({
    history: [{ target: 'advancedContent', id: 'legacy', at: 1, before, after }],
  });
  const head = installPreviousRows(57);
  const baseline = rows.get('video_workspace_history')!.get(JSON.stringify([id, 0]));
  Object.assign(
    baseline!,
    JSON.parse(
      JSON.stringify(baseline, (key, value: unknown) => (key === 'schemaVersion' ? 49 : value))
    )
  );
  head['baselineSchemaVersion'] = 49;
  const evidence = structuredClone(rows);
  expect((await readVideoWorkspace(id))?.workspace.cursor).toBe(1);
  expect(rows).toEqual(evidence);
});
