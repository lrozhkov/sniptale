import { beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import {
  applyReviewOperation,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import type { ReviewOperation } from '../../../features/video/review/types';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { collectReviewAssetReferences } from './asset-refs';
import {
  createReviewWorkspaceStoreFixture,
  replaceLegacyWorkspaceFixture,
  fixtureWorkspaceValue,
} from './store.test-support';
import type { VideoWorkspace } from './contracts';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import { ROW_REFERENCE_FIELD } from '../infrastructure/indexed-db/row-index-contract';
import {
  projectWorkspaceHistoryRowReferenceKeys,
  projectWorkspaceReferenceKeys,
} from './index-projection';

const observed = vi.hoisted(() => ({
  database: vi.fn(),
  parse: vi.fn(),
  parseAdmitted: vi.fn(),
  inspect: vi.fn(),
  parseOperation: vi.fn(),
  loadAdvancedContent: vi.fn(),
  replay: vi.fn(),
  encode: vi.fn(),
  sameValue: vi.fn(),
  reads: 0,
  writes: 0,
  failWrite: false,
}));
vi.mock('../../../features/video/review/validation', async (load) => {
  const actual = await load<typeof import('../../../features/video/review/validation')>();
  observed.parseOperation.mockImplementation(actual.parseReviewOperation);
  return {
    ...actual,
    parseReviewOperation: observed.parseOperation,
  };
});
vi.mock('../../../features/video/review/advanced/validation', async (load) => {
  const actual = await load<typeof import('../../../features/video/review/advanced/validation')>();
  observed.loadAdvancedContent.mockImplementation(actual.loadQuickEditAdvancedContentState);
  return {
    ...actual,
    loadQuickEditAdvancedContentState: observed.loadAdvancedContent,
  };
});
vi.mock('./history-retention', async (load) => {
  const actual = await load<typeof import('./history-retention')>();
  observed.sameValue.mockImplementation(actual.sameReviewWorkspaceValue);
  return {
    ...actual,
    sameReviewWorkspaceValue: observed.sameValue,
  };
});
vi.mock('../../../features/video/review/document', async (load) => {
  const actual = await load<typeof import('../../../features/video/review/document')>();
  observed.replay.mockImplementation(actual.replayReviewHistory);
  observed.encode.mockImplementation(actual.createReviewAdvancedContentOperation);
  return {
    ...actual,
    replayReviewHistory: observed.replay,
    createReviewAdvancedContentOperation: observed.encode,
  };
});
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
vi.mock('../infrastructure/indexed-db/core', () => ({
  initDB: observed.database,
  MEDIA_LIBRARY_STORE: 'media_library',
  VIDEO_WORKSPACES_STORE: 'video_workspaces',
  VIDEO_WORKSPACE_HISTORY_STORE: 'video_workspace_history',
  VIDEO_WORKSPACE_DRAFTS_STORE: 'video_workspace_drafts',
}));
vi.mock('../assets/opfs-store', async (load) => ({
  ...(await load<typeof import('../assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: async (operation: (db: unknown) => Promise<unknown>) =>
    operation(await observed.database()),
}));

import {
  commitVideoWorkspace,
  commitVideoWorkspaceWithProjection,
  moveVideoWorkspaceHistory,
  openVideoWorkspace,
  readVideoWorkspace,
  saveVideoWorkspaceAdvanced,
  saveVideoWorkspaceDraft,
  saveVideoWorkspaceSnapshot,
  saveVideoWorkspaceSnapshotWithProjection,
} from './store';

const id = 'recording:beta-v1-recording';
const assetId = 'beta-v1-recording-asset';
const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
let rows: Map<string, Map<string, unknown>>;

beforeEach(() => {
  observed.parse.mockClear();
  observed.parseAdmitted.mockClear();
  observed.inspect.mockClear();
  observed.parseOperation.mockClear();
  observed.loadAdvancedContent.mockClear();
  observed.replay.mockClear();
  observed.encode.mockClear();
  observed.sameValue.mockClear();
  observed.reads = observed.writes = 0;
  observed.failWrite = false;
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  rows = fixture.rows;
  observed.database.mockResolvedValue({
    transaction(stores: string[], mode: string) {
      const tx = fixture.database.transaction(stores, mode);
      return {
        abort: () => tx.abort(),
        get done() {
          return tx.done;
        },
        objectStore(name: string) {
          const store = tx.objectStore(name);
          return {
            ...store,
            get(key: string) {
              if (name === 'video_workspaces') observed.reads++;
              return store.get(key);
            },
            put(value: Parameters<typeof store.put>[0]) {
              if (name === 'video_workspaces') observed.writes++;
              if (name === 'video_workspaces' && observed.failWrite)
                throw new DOMException('No space', 'QuotaExceededError');
              return store.put(value);
            },
          };
        },
      };
    },
  });
});

function workspace(historyLength: number, fragments = 10): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  const content = {
    ...reviewAdvancedContentBaseline(advanced),
    text: {
      version: 1 as const,
      fragments: Array.from({ length: fragments }, (_, index) => ({
        id: `fragment-${index}`,
        start: (index * source.duration) / fragments,
        end: ((index + 1) * source.duration) / fragments,
        text: 'Synthetic text for the autosave admission regression.',
        originalText: '',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'result' as const,
        alignment: 'manual' as const,
        showInVideo: false,
      })),
    },
  };
  const history: ReviewOperation[] = [];
  let before = reviewAdvancedContentBaseline(advanced);
  for (let index = 0; index < historyLength; index++) {
    const after = {
      ...content,
      audio: { ...content.audio, original: { volume: 1, muted: index % 2 === 1 } },
    };
    history.push({
      id: `operation-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before,
      after,
    });
    before = after;
  }
  return {
    aggregateId: id,
    formatVersion: 1,
    source,
    sourceAssetId: assetId,
    revision: 1,
    history,
    cursor: history.length,
    advanced,
    createdAt: 1,
    updatedAt: 1,
  };
}

function identity(value: VideoWorkspace) {
  return { aggregateId: id, expectedSourceAssetId: assetId, expectedRevision: value.revision };
}

it.each(['redo', 'baseline', 'typing', 'source', 'revision', 'duplicate', 'before'] as const)(
  'freshly refuses %s corruption on native warm append before any write',
  async (corruption) => {
    const legacy = workspace(2);
    const native: VideoWorkspace = {
      ...legacy,
      formatVersion: 2,
      baseline: replayReviewHistory(
        [],
        0,
        legacy.source,
        reviewAdvancedContentBaseline(legacy.advanced)
      ),
      cursor: 0,
    };
    rows.get('video_workspaces')!.set(id, workspaceStorageHead(native, []));
    for (const row of workspaceStorageRows(native))
      rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
    const admitted = await readVideoWorkspace(id);
    if (!admitted) throw new Error('Missing native warm fixture');
    let operation: unknown = {
      id: 'warm-candidate',
      at: 100,
      target: 'sourceAudio',
      before: { volume: 1, muted: false },
      after: { volume: 0.8, muted: false },
    };
    const head = rows.get('video_workspaces')!.get(id);
    if (!isRecord(head)) throw new Error('Missing native head');
    if (corruption === 'typing') head['typing'] = { actionId: 'unbound' };
    if (corruption === 'source') head['sourceAssetId'] = 'changed-source';
    if (corruption === 'revision') head['revision'] = Number.MAX_SAFE_INTEGER;
    if (corruption === 'redo' || corruption === 'baseline') {
      const key = JSON.stringify([id, corruption === 'redo' ? 2 : 0]);
      const row = rows.get('video_workspace_history')!.get(key);
      if (!isRecord(row)) throw new Error('Missing retained evidence');
      if (corruption === 'redo') row['operation'] = { id: 'bad-redo', target: 'unsupported' };
      else row['baseline'] = { corrupt: true };
    }
    if (corruption === 'duplicate') {
      head['cursor'] = 2;
      operation = { ...parameterEdit(legacy), id: legacy.history[0]!.id };
    }
    if (corruption === 'before')
      operation = {
        id: 'invalid-before',
        at: 100,
        target: 'sourceAudio',
        before: { volume: 0.3, muted: false },
        after: { volume: 0.8, muted: false },
      };
    const previous = structuredClone(rows);
    observed.writes = 0;
    await expect(
      commitVideoWorkspace({
        ...identity(native),
        operation,
        expectedRevision: corruption === 'revision' ? Number.MAX_SAFE_INTEGER : native.revision,
      })
    ).rejects.toThrow();
    expect(observed.writes).toBe(0);
    expect(rows).toEqual(previous);
  }
);

it('does not encode retained compound operations again on a warm native append', async () => {
  const previous = workspace(10, 200);
  let before = reviewAdvancedContentBaseline(previous.advanced);
  previous.history = previous.history.map((operation, index) => {
    if (operation.target !== 'advancedContent') throw new Error('Invalid compound fixture.');
    const after = {
      ...operation.after,
      text: {
        ...operation.after.text,
        version: 1 as const,
        fragments: operation.after.text!.fragments.map((fragment, fragmentIndex) => ({
          ...fragment,
          text: `${fragment.text} ${index}-${fragmentIndex}`,
        })),
      },
    };
    const next = { ...operation, before, after };
    before = after;
    return next;
  });
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const cold = await commitVideoWorkspace({
    ...identity(previous),
    operation: parameterEdit(previous),
  });
  // Crossing the retained count promotes the complete baseline into physical format3.
  let warm = cold;
  for (let index = warm.workspace.history.length; index <= 50; index++) {
    const operation = parameterEdit(warm.workspace);
    warm = await commitVideoWorkspace({
      ...identity(warm.workspace),
      operation: { ...operation, id: `warmup-${index}` },
    });
  }
  observed.encode.mockClear();
  observed.parse.mockClear();
  observed.inspect.mockClear();
  const operation = { ...parameterEdit(warm.workspace), id: 'ordinary-warm' };
  observed.encode.mockClear();
  const { snapshot: result, document } = await commitVideoWorkspaceWithProjection({
    ...identity(warm.workspace),
    operation,
  });
  expect(observed.encode.mock.calls.map(([operation]) => operation.id)).toEqual([]);
  expect(observed.parse.mock.calls.length + observed.inspect.mock.calls.length).toBe(1);
  expect(result.workspace.history.at(-1)).toEqual(operation);
  expect((await readVideoWorkspace(id))?.workspace).toEqual(result.workspace);
  expect(Object.keys(result).sort()).toEqual(['draft', 'workspace']);
  expect(document).toEqual(
    replayReviewHistory(
      result.workspace.history,
      result.workspace.cursor,
      result.workspace.source,
      reviewDocumentBaseline(result.workspace)
    )
  );
});

function parameterEdit(value: VideoWorkspace): ReviewOperation {
  const before = replayReviewHistory(
    value.history,
    value.cursor,
    value.source,
    reviewAdvancedContentBaseline(value.advanced)
  ).advancedContent;
  const operation = createReviewAdvancedContentOperation({
    id: 'parameter-edit',
    at: 1000,
    before,
    after: {
      ...before,
      audio: {
        ...before.audio,
        original: { ...before.audio.original, muted: !before.audio.original.muted },
      },
    },
  });
  if (!operation) throw new Error('Missing parameter fixture change');
  return operation;
}

it.each([
  { historyLength: 2, fragments: 10 },
  { historyLength: 80, fragments: 200 },
])('admits previous and candidate once for $historyLength retained operations', async (size) => {
  const previous = workspace(size.historyLength, size.fragments);
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const operation = parameterEdit(previous);
  observed.replay.mockClear();
  const result = await commitVideoWorkspace({
    ...identity(previous),
    operation,
  });
  expect(observed.parse.mock.calls.length + observed.inspect.mock.calls.length).toBe(2);
  expect(observed.reads).toBe(1);
  expect(observed.writes).toBe(1);
  expect(operation.target).toBe('sourceAudio');
  const removed = Math.max(0, previous.cursor + 1 - 50);
  const prefixReplays = observed.replay.mock.calls.filter(([history]) => history.length > 0);
  expect(prefixReplays).toHaveLength(removed > 0 ? 1 : 0);
  if (removed > 0) expect(prefixReplays[0]?.[1]).toBe(removed);
  expect(observed.replay).toHaveBeenCalledTimes(2 + (removed > 0 ? 1 : 0));
  expect(
    result.workspace.history.slice(0, previous.cursor - removed).map(({ id, at }) => ({ id, at }))
  ).toEqual(previous.history.slice(removed).map(({ id, at }) => ({ id, at })));
  assertSameRetainedProjections(previous, result.workspace);
  expect(result.workspace.cursor).toBe(previous.cursor + 1 - removed);
  expect(result.workspace.revision).toBe(2);
  expect(Object.keys(result).sort()).toEqual(['draft', 'workspace']);
  const persisted = await readVideoWorkspace(id);
  if (!persisted) throw new Error('Missing persisted workspace');
  expect(persisted.workspace.history.at(-1)).toEqual(operation);
  expect(
    new TextEncoder().encode(JSON.stringify(persisted.workspace.history.at(-1))).byteLength
  ).toBeLessThan(300);
});

it('still rejects corrupt unapplied redo before any write', async () => {
  const previous = workspace(2);
  replaceLegacyWorkspaceFixture(rows, id, {
    ...previous,
    cursor: 0,
    history: [...previous.history, { ...previous.history[0], id: 'invalid-redo' }],
  });
  const before = structuredClone(rows);
  await expect(
    commitVideoWorkspace({ ...identity(previous), operation: parameterEdit(previous) })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(rows).toEqual(before);
  expect(observed.writes).toBe(0);
});

function assertSameRetainedProjections(previous: VideoWorkspace, next: VideoWorkspace) {
  const start = previous.history.findIndex((operation) => operation.id === next.history[0]?.id);
  expect(start).toBeGreaterThanOrEqual(0);
  let original = replayReviewHistory(
    previous.history,
    start,
    previous.source,
    reviewDocumentBaseline(previous)
  );
  let compact = replayReviewHistory([], 0, next.source, reviewDocumentBaseline(next));
  expect(compact).toEqual(original);
  for (const [index, operation] of previous.history.slice(start).entries()) {
    original = applyReviewOperation(original, operation, previous.source);
    const replacement = next.history[index];
    if (!replacement) throw new Error('Missing retained history step');
    compact = applyReviewOperation(compact, replacement, next.source);
    expect(compact).toEqual(original);
  }
  expect(collectReviewAssetReferences(next)).toEqual(collectReviewAssetReferences(previous));
}

it('bounds legacy gain history while preserving its baseline and projections', async () => {
  const previous = workspace(80, 200);
  const unchanged = structuredClone(previous);
  replaceLegacyWorkspaceFixture(rows, id, previous);
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual(previous.history);
  expect(observed.writes).toBe(0);
  expect(rows.get('video_workspaces')!.get(id)).toEqual(unchanged);
  const result = await commitVideoWorkspace({
    ...identity(previous),
    operation: parameterEdit(previous),
  });
  // Allow bounded Format 6 head metadata (~48 B/op for 50 op IDs + fixed digest/schema fields)
  // while still preventing uncompacted full legacy gain history payloads (>1 MB).
  const compactedStorageBudget = 100_000 + 50 * 48;
  expect(
    new TextEncoder().encode(
      JSON.stringify([
        rows.get('video_workspaces')!.get(id),
        ...rows.get('video_workspace_history')!.values(),
      ])
    ).byteLength
  ).toBeLessThan(compactedStorageBudget);
  expect(result.workspace.history).toHaveLength(50);
  expect(result.workspace.baseline?.advancedContent.text?.fragments).toHaveLength(200);
  expect(result.workspace.history.every((operation) => operation.target === 'sourceAudio')).toBe(
    true
  );
  expect(result.workspace.history.slice(0, 49).map(({ id, at }) => ({ id, at }))).toEqual(
    previous.history.slice(31).map(({ id, at }) => ({ id, at }))
  );
  assertSameRetainedProjections(previous, result.workspace);
  expect(previous).toEqual(unchanged);
  expect((await readVideoWorkspace(id))?.workspace).toEqual(result.workspace);
});

it('retains all redo references and steps when a cursor mutation compacts legacy gain', async () => {
  const previous = workspace(0);
  const webcam = (name: string) => createQuickEditWebcam(`project-asset:${name}`, source, source);
  previous.advanced.webcam = webcam('baseline');
  previous.advanced.recoveryV1 = JSON.stringify({ webcam: webcam('recovery') });
  const before = reviewAdvancedContentBaseline(previous.advanced);
  const first = { ...before, webcam: webcam('redo') };
  previous.history = [
    { id: 'compound', at: 1, target: 'advancedContent', before, after: first },
    {
      id: 'gain-redo',
      at: 2,
      target: 'advancedContent',
      before: first,
      after: {
        ...first,
        audio: { ...first.audio, original: { ...first.audio.original, muted: true } },
      },
    },
  ];
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const result = await moveVideoWorkspaceHistory({ ...identity(previous), direction: 'redo' });
  expect(result.workspace.cursor).toBe(1);
  expect(result.workspace.history.map((operation) => operation.target)).toEqual([
    'advancedContent',
    'sourceAudio',
  ]);
  assertSameRetainedProjections(previous, result.workspace);
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(result.workspace));
});

it('preserves exact legacy rows when a compacted workspace put fails', async () => {
  const previous = workspace(2);
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const original = structuredClone(rows);
  observed.failWrite = true;
  await expect(
    commitVideoWorkspace({ ...identity(previous), operation: parameterEdit(previous) })
  ).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(rows).toEqual(original);
});

it('still rejects an invalid candidate without publishing a partial revision', async () => {
  const previous = workspace(2);
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const before = structuredClone(rows);
  await expect(
    commitVideoWorkspace({
      ...identity(previous),
      operation: { ...parameterEdit(previous), id: previous.history[0]!.id },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(rows).toEqual(before);
  expect(observed.writes).toBe(0);
});

it('derives retained usage keys for every workspace writer without accepting imported keys', async () => {
  const previous = workspace(0);
  const webcam = (name: string) => ({
    ...createQuickEditWebcam(`project-asset:${name}`, source, source),
    enabled: false,
  });
  previous.advanced.webcam = webcam('current');
  previous.advanced.recoveryV1 = JSON.stringify({ webcam: webcam('recovery') });
  previous.history = [
    {
      id: 'retained-redo',
      at: 1,
      target: 'advancedContent',
      before: reviewAdvancedContentBaseline(previous.advanced),
      after: { ...reviewAdvancedContentBaseline(previous.advanced), webcam: webcam('redo') },
    },
  ];
  replaceLegacyWorkspaceFixture(rows, id, { ...previous, usageReferenceKeys: ['forged'] });
  const moved = await moveVideoWorkspaceHistory({ ...identity(previous), direction: 'redo' });
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(moved.workspace));
  const advanced = await saveVideoWorkspaceAdvanced({
    ...identity(moved.workspace),
    advanced: moved.workspace.advanced,
  });
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(advanced.workspace));
  const saved = await saveVideoWorkspaceSnapshot({
    ...identity(advanced.workspace),
    expectedDraftRevision: null,
    workspace: { ...advanced.workspace, usageReferenceKeys: ['forged'] },
    draft: null,
  });
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(saved.workspace));
  const draft = await saveVideoWorkspaceDraft({
    ...identity(saved.workspace),
    expectedDraftRevision: null,
    annotation: { id: 'recovery-field', text: 'Recovery', anchor: { kind: 'point', time: 1 } },
    before: null,
  });
  const discarded = await saveVideoWorkspaceDraft({
    ...identity(draft.workspace),
    expectedDraftRevision: draft.draft!.revision,
    annotation: null,
    before: null,
  });
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(discarded.workspace));
  rows.get('video_workspaces')!.delete(id);
  rows.get('video_workspace_history')!.clear();
  const opened = await openVideoWorkspace(id, source);
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(opened.workspace));
  const reopened = await openVideoWorkspace(id, source);
  const unchanged = await moveVideoWorkspaceHistory({
    ...identity(opened.workspace),
    direction: 'undo',
  });
  const writesBeforeRead = observed.writes;
  const read = await readVideoWorkspace(id);
  expect(observed.writes).toBe(writesBeforeRead);
  for (const result of [
    moved,
    advanced,
    saved,
    draft,
    discarded,
    opened,
    reopened,
    unchanged,
    read,
  ])
    expect(Object.keys(result ?? {}).sort()).toEqual(['draft', 'workspace']);
});

it('uses transient previous admission and retains redo across a buffered save retry', async () => {
  const previous = { ...workspace(2), cursor: 1 };
  replaceLegacyWorkspaceFixture(rows, id, previous);
  const candidate = structuredClone(previous);
  const request = {
    ...identity(previous),
    expectedDraftRevision: null,
    workspace: candidate,
    draft: null,
  };
  const before = structuredClone(rows);
  observed.failWrite = true;
  await expect(saveVideoWorkspaceSnapshot(request)).rejects.toThrow('No space');
  expect(rows).toEqual(before);
  expect(observed.inspect.mock.calls[0]?.[1]).toBe('transient');

  observed.failWrite = false;
  observed.inspect.mockClear();
  const saved = await saveVideoWorkspaceSnapshot(request);

  expect(observed.inspect.mock.calls[0]?.[0]).toMatchObject({ revision: previous.revision });
  expect(observed.inspect.mock.calls[0]?.[1]).toBe('transient');
  expect(saved.workspace.revision).toBe(previous.revision + 1);
  expect(saved.workspace.cursor).toBe(1);
  expect(saved.workspace.history.map(({ id }) => id)).toEqual(['operation-0', 'operation-1']);
  assertSameRetainedProjections(candidate, saved.workspace);
  for (const [index, operation] of saved.workspace.history.entries()) {
    expect(operation).not.toBe(candidate.history[index]);
    expect(Object.isFrozen(operation)).toBe(true);
    expect(Object.isFrozen(operation.before)).toBe(true);
    expect(Object.isFrozen(operation.after)).toBe(true);
  }
  expect(fixtureWorkspaceValue(rows, id)).toEqual(withReviewWorkspaceUsage(saved.workspace));
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace).toEqual(saved.workspace);
  expect(reopened?.workspace.history.every((operation) => Object.isFrozen(operation))).toBe(true);
});

it('refuses corrupt stored redo during a valid buffered save without writing', async () => {
  const candidate = workspace(2);
  replaceLegacyWorkspaceFixture(rows, id, {
    ...candidate,
    cursor: 0,
    history: [...candidate.history, { ...candidate.history[0], id: 'invalid-redo' }],
  });
  const before = structuredClone(rows);
  await expect(
    saveVideoWorkspaceSnapshot({
      ...identity(candidate),
      expectedDraftRevision: null,
      workspace: candidate,
      draft: null,
    })
  ).rejects.toMatchObject({
    code: 'invalid',
    diagnostic: {
      check: 'history-replay',
      reason: 'before-mismatch',
      operationIndex: 2,
      target: 'advancedContent',
      cursor: 0,
      historyLength: 3,
    },
  });
  expect(observed.inspect).toHaveBeenCalledTimes(1);
  expect(observed.writes).toBe(0);
  expect(rows).toEqual(before);
});

it(
  'saves warm format5 buffer through indexed row projections with one history read, ' +
    'one put per changed row, and rollback-safe retry',
  async () => {
    const fixture = createReviewWorkspaceStoreFixture(() => false);
    rows = fixture.rows;
    let [historyReads, failHeadPut] = [0, false];
    const historyPuts: number[] = [];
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
                    typeof value['ordinal'] === 'number'
                  )
                    historyPuts.push(value['ordinal']);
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
      })
    );
    const base = workspace(0);
    const webcam = (name: string) => ({
      ...createQuickEditWebcam(`project-asset:${name}`, source, source),
      enabled: false,
    });
    base.advanced.webcam = webcam('baseline');
    const before = reviewAdvancedContentBaseline(base.advanced);
    const after0 = { ...before, audio: { ...before.audio, original: { volume: 1, muted: true } } };
    const seed: VideoWorkspace = {
      ...base,
      formatVersion: 2,
      baseline: replayReviewHistory([], 0, base.source, before),
      cursor: 1,
      history: [
        { id: 'op-0', at: 1, target: 'advancedContent', before, after: after0 },
        {
          id: 'op-1',
          at: 2,
          target: 'advancedContent',
          before: after0,
          after: { ...after0, webcam: webcam('redo') },
        },
      ],
    };
    replaceLegacyWorkspaceFixture(rows, id, seed);
    const warm = await saveVideoWorkspaceSnapshot({
      ...identity(seed),
      expectedDraftRevision: null,
      workspace: seed,
      draft: null,
    });
    expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 6 });
    const added: ReviewOperation = {
      id: 'op-2',
      at: 3,
      target: 'annotation',
      before: null,
      after: { id: 'note-1', text: 'Warm', anchor: { kind: 'point', time: 1 } },
    };
    const request = {
      ...identity(warm.workspace),
      expectedDraftRevision: null,
      workspace: { ...warm.workspace, cursor: 2, history: [...warm.workspace.history, added] },
      draft: {
        aggregateId: id,
        revision: 1,
        before: null,
        updatedAt: 10,
        annotation: { id: 'draft-1', text: 'Draft', anchor: { kind: 'point', time: 2 } },
      },
    };
    const beforeSave = structuredClone(rows);
    failHeadPut = true;
    await expect(saveVideoWorkspaceSnapshot(request)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    expect(rows).toEqual(beforeSave);
    failHeadPut = false;
    historyReads = 0;
    historyPuts.length = 0;
    observed.inspect.mockClear();
    const saved = await saveVideoWorkspaceSnapshot(request);
    const [saveHistoryReads, saveHistoryPuts, saveInspectCalls] = [
      historyReads,
      [...historyPuts],
      observed.inspect.mock.calls.length,
    ];
    const storedHead = rows.get('video_workspaces')!.get(id);
    const storedHistory = [...rows.get('video_workspace_history')!.values()];
    expect(storedHead).toMatchObject({
      formatVersion: 6,
      [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(storedHead, storedHistory),
    });
    for (const row of storedHistory) {
      expect(row).toHaveProperty(ROW_REFERENCE_FIELD, projectWorkspaceHistoryRowReferenceKeys(row));
    }
    expect(
      rows
        .get('video_workspace_history')!
        .get(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
    ).toMatchObject({
      document: replayReviewHistory(
        saved.workspace.history,
        saved.workspace.cursor,
        saved.workspace.source,
        reviewDocumentBaseline(saved.workspace)
      ),
    });
    expect([saved.workspace.revision, saved.workspace.cursor, saved.draft?.revision]).toEqual([
      warm.workspace.revision + 1,
      2,
      1,
    ]);
    expect(saved.workspace.history.map(({ id }) => id)).toEqual(['op-0', 'op-1', 'op-2']);
    expect(await readVideoWorkspace(id)).toEqual(saved);
    await expect(saveVideoWorkspaceSnapshot(request)).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      saveVideoWorkspaceSnapshot({
        ...request,
        expectedRevision: saved.workspace.revision,
        expectedDraftRevision: null,
      })
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(saveHistoryReads).toBe(1);
    expect(saveHistoryPuts).toEqual([WORKSPACE_CURRENT_DOCUMENT_ORDINAL, 3]);
    expect(saveInspectCalls).toBe(1);
  }
);

it('avoids redundant snapshot parse and unchanged history re-encode on warm format5 save', async () => {
  const base = workspace(4, 20);
  const webcam = (name: string) => ({
    ...createQuickEditWebcam(`project-asset:${name}`, source, source),
    enabled: false,
  });
  base.advanced.webcam = webcam('baseline');
  let before = reviewAdvancedContentBaseline(base.advanced);
  const oldHistory: ReviewOperation[] = base.history.map((operation, index) => {
    if (operation.target !== 'advancedContent') throw new Error('Invalid compound fixture.');
    const beforeWebcam = before.webcam;
    if (!beforeWebcam) throw new Error('Invalid webcam fixture.');
    const after =
      index === 3
        ? { ...before, webcam: webcam('redo') }
        : {
            ...operation.after,
            webcam: beforeWebcam,
            text: {
              ...operation.after.text!,
              fragments: operation.after.text!.fragments.map((fragment, fragmentIndex) => ({
                ...fragment,
                text: `${fragment.text} ${index}-${fragmentIndex}`,
              })),
            },
          };
    const next = { ...operation, id: `op-${index}`, before, after };
    before = after;
    return next;
  });
  const seed: VideoWorkspace = {
    ...base,
    formatVersion: 2,
    baseline: replayReviewHistory([], 0, base.source, reviewAdvancedContentBaseline(base.advanced)),
    cursor: 3,
    history: oldHistory,
  };
  replaceLegacyWorkspaceFixture(rows, id, seed);
  const warm = await saveVideoWorkspaceSnapshot({
    ...identity(seed),
    expectedDraftRevision: null,
    workspace: seed,
    draft: null,
  });
  expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 6 });
  const last = warm.workspace.history[3];
  if (!last || last.target !== 'advancedContent') throw new Error('Missing warm compound op.');
  const opAudio: ReviewOperation = {
    id: 'op-audio',
    at: 10,
    target: 'advancedContent',
    before: last.after,
    after: {
      ...last.after,
      audio: {
        ...last.after.audio,
        original: { ...last.after.audio.original, muted: !last.after.audio.original.muted },
      },
    },
  };
  const candidate: VideoWorkspace = structuredClone({
    ...warm.workspace,
    cursor: 3,
    history: [...warm.workspace.history, opAudio],
  });
  const request = {
    ...identity(warm.workspace),
    expectedDraftRevision: null,
    workspace: candidate,
    draft: {
      aggregateId: id,
      revision: 1,
      before: null,
      updatedAt: 20,
      annotation: { id: 'draft-1', text: 'Draft', anchor: { kind: 'point', time: 1 } },
    },
  };
  const beforeSave = structuredClone(rows);
  observed.failWrite = true;
  await expect(saveVideoWorkspaceSnapshot(request)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(rows).toEqual(beforeSave);
  observed.failWrite = false;
  observed.parse.mockClear();
  observed.parseAdmitted.mockClear();
  observed.inspect.mockClear();
  observed.encode.mockClear();
  observed.replay.mockClear();
  const saved = await saveVideoWorkspaceSnapshot(request);
  const [parseCalls, admittedParseCalls, inspectCalls, inspectLifetime, replayCalls, encodedIds] = [
    observed.parse.mock.calls.length,
    observed.parseAdmitted.mock.calls.length,
    observed.inspect.mock.calls.length,
    observed.inspect.mock.calls[0]?.[1],
    observed.replay.mock.calls.length,
    observed.encode.mock.calls.map(([operation]) => operation.id),
  ];
  expect([saved.workspace.revision, saved.workspace.cursor, saved.draft?.revision]).toEqual([
    warm.workspace.revision + 1,
    3,
    1,
  ]);
  expect(saved.workspace.history.map(({ id }) => id)).toEqual([
    'op-0',
    'op-1',
    'op-2',
    'op-3',
    'op-audio',
  ]);
  expect(saved.workspace.history.map(({ target }) => target)).toEqual([
    'advancedContent',
    'advancedContent',
    'advancedContent',
    'advancedContent',
    'sourceAudio',
  ]);
  assertSameRetainedProjections(candidate, saved.workspace);
  for (const [index, operation] of saved.workspace.history.entries()) {
    expect(operation).not.toBe(candidate.history[index]);
    expect(Object.isFrozen(candidate.history[index])).toBe(false);
    expect(Object.isFrozen(operation)).toBe(true);
    if (operation.target === 'advancedContent' || operation.target === 'sourceAudio') {
      expect(Object.isFrozen(operation.before)).toBe(true);
      expect(Object.isFrozen(operation.after)).toBe(true);
    }
  }
  expect(await readVideoWorkspace(id)).toEqual(saved);
  await expect(saveVideoWorkspaceSnapshot(request)).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    saveVideoWorkspaceSnapshot({
      ...request,
      expectedRevision: saved.workspace.revision,
      expectedDraftRevision: null,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  const redoRow = rows.get('video_workspace_history')!.get(JSON.stringify([id, 5]));
  if (!isRecord(redoRow)) throw new Error('Missing stored redo row.');
  redoRow['operation'] = { id: 'bad-redo', target: 'unsupported' };
  const [corruptBefore, writesBeforeCorrupt] = [structuredClone(rows), observed.writes];
  await expect(
    saveVideoWorkspaceSnapshot({
      ...identity(saved.workspace),
      expectedDraftRevision: saved.draft!.revision,
      workspace: saved.workspace,
      draft: saved.draft,
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(observed.writes).toBe(writesBeforeCorrupt);
  expect(rows).toEqual(corruptBefore);
  expect([inspectCalls, inspectLifetime]).toEqual([1, 'transient']);
  expect([parseCalls, admittedParseCalls]).toEqual([0, 1]);
  expect(replayCalls).toBe(2);
  expect(encodedIds).toEqual(['op-audio']);
});

it('falls back cleanly when warm format5 save triggers history compaction', async () => {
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
              put: async (value: unknown): Promise<IDBValidKey> => {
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
    })
  );
  const base = workspace(0);
  const ops: ReviewOperation[] = Array.from({ length: 50 }, (_, index) => ({
    id: `op-${index}`,
    at: index + 1,
    target: 'annotation',
    before: null,
    after: { id: `n-${index}`, text: `Note ${index}`, anchor: { kind: 'point', time: 1 } },
  }));
  const seed: VideoWorkspace = {
    ...base,
    formatVersion: 2,
    baseline: replayReviewHistory([], 0, base.source, reviewAdvancedContentBaseline(base.advanced)),
    cursor: ops.length,
    history: ops,
  };
  replaceLegacyWorkspaceFixture(rows, id, seed);
  const warm = await saveVideoWorkspaceSnapshot({
    ...identity(seed),
    expectedDraftRevision: null,
    workspace: seed,
    draft: null,
  });
  const overflowOp: ReviewOperation = {
    id: 'op-50',
    at: 51,
    target: 'annotation',
    before: null,
    after: { id: 'n-50', text: 'Note 50', anchor: { kind: 'point', time: 2 } },
  };
  const candidate: VideoWorkspace = {
    ...warm.workspace,
    cursor: warm.workspace.history.length + 1,
    history: [...warm.workspace.history, overflowOp],
  };
  const saved = await saveVideoWorkspaceSnapshot({
    ...identity(warm.workspace),
    expectedDraftRevision: null,
    workspace: candidate,
    draft: null,
  });
  const storedHead = rows.get('video_workspaces')!.get(id);
  const storedHistory = [...rows.get('video_workspace_history')!.values()];
  expect(storedHead).toMatchObject({
    formatVersion: 6,
    historyStart: 1,
    historyLength: 50,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(storedHead, storedHistory),
  });
  for (const row of storedHistory) {
    expect(row).toHaveProperty(ROW_REFERENCE_FIELD, projectWorkspaceHistoryRowReferenceKeys(row));
  }
  expect(
    rows
      .get('video_workspace_history')!
      .has(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
  ).toBe(true);
  expect(saved.workspace.history).toHaveLength(50);
  expect(saved.workspace.history[0]?.id).toBe('op-1');
  expect(saved.workspace.history.at(-1)?.id).toBe('op-50');
  assertSameRetainedProjections(candidate, saved.workspace);
  expect(await readVideoWorkspace(id)).toEqual(saved);
});

it('compares unchanged operations structurally once across warm format5 save and indexed delta', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  rows = fixture.rows;
  let historyReads = 0;
  const historyPuts: number[] = [];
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
                  typeof value['ordinal'] === 'number'
                )
                  historyPuts.push(value['ordinal']);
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
    })
  );
  const base = workspace(4, 20);
  const webcam = (name: string) => ({
    ...createQuickEditWebcam(`project-asset:${name}`, source, source),
    enabled: false,
  });
  base.advanced.webcam = webcam('baseline');
  let before = reviewAdvancedContentBaseline(base.advanced);
  const oldHistory: ReviewOperation[] = base.history.map((operation, index) => {
    if (operation.target !== 'advancedContent') throw new Error('Invalid compound fixture.');
    const beforeWebcam = before.webcam;
    if (!beforeWebcam) throw new Error('Invalid webcam fixture.');
    const after =
      index === 3
        ? { ...before, webcam: webcam('redo') }
        : {
            ...operation.after,
            webcam: beforeWebcam,
            text: {
              ...operation.after.text!,
              fragments: operation.after.text!.fragments.map((fragment, fragmentIndex) => ({
                ...fragment,
                text: `${fragment.text} ${index}-${fragmentIndex}`,
              })),
            },
          };
    const next = { ...operation, id: `op-${index}`, before, after };
    before = after;
    return next;
  });
  const seed: VideoWorkspace = {
    ...base,
    formatVersion: 2,
    baseline: replayReviewHistory([], 0, base.source, reviewAdvancedContentBaseline(base.advanced)),
    cursor: 3,
    history: oldHistory,
  };
  replaceLegacyWorkspaceFixture(rows, id, seed);
  const warm = await saveVideoWorkspaceSnapshot({
    ...identity(seed),
    expectedDraftRevision: null,
    workspace: seed,
    draft: null,
  });
  const last = warm.workspace.history[3];
  if (!last || last.target !== 'advancedContent') throw new Error('Missing warm compound op.');
  const opAudio: ReviewOperation = {
    id: 'op-audio',
    at: 10,
    target: 'advancedContent',
    before: last.after,
    after: {
      ...last.after,
      audio: {
        ...last.after.audio,
        original: { ...last.after.audio.original, muted: !last.after.audio.original.muted },
      },
    },
  };
  const candidate: VideoWorkspace = {
    ...warm.workspace,
    cursor: 3,
    history: [...warm.workspace.history, opAudio],
  };
  historyReads = 0;
  historyPuts.length = 0;
  observed.sameValue.mockClear();
  observed.inspect.mockClear();
  observed.parseOperation.mockClear();
  observed.loadAdvancedContent.mockClear();
  observed.encode.mockClear();
  const saved = await saveVideoWorkspaceSnapshot({
    ...identity(warm.workspace),
    expectedDraftRevision: null,
    workspace: candidate,
    draft: null,
  });
  const nonIdenticalOperationIds = observed.sameValue.mock.calls
    .filter(
      ([left, right]) =>
        !Object.is(left, right) &&
        isRecord(left) &&
        isRecord(right) &&
        typeof left['id'] === 'string' &&
        typeof left['target'] === 'string'
    )
    .map(([left]) => (left as Record<string, unknown>)['id']);
  expect(nonIdenticalOperationIds).toEqual([]);
  const transientOperationIds = observed.parseOperation.mock.calls
    .filter(([, , lifetime]) => lifetime === 'transient')
    .map(([raw]) => (isRecord(raw) ? raw['id'] : null));
  expect(transientOperationIds).toEqual([]);
  // Baseline for captured + new op-audio before/after + fresh in-tx baseline; 0 for op-0..op-3.
  expect(observed.loadAdvancedContent).toHaveBeenCalledTimes(4);
  for (let index = 0; index < 4; index++) {
    expect(saved.workspace.history[index]).toBe(warm.workspace.history[index]);
  }
  expect(historyReads).toBe(1);
  expect(historyPuts).toEqual([5]);
  expect(observed.inspect).toHaveBeenCalledTimes(1);
  expect(observed.inspect.mock.calls[0]?.[1]).toBe('transient');
  expect(observed.encode.mock.calls.map(([operation]) => operation.id)).toEqual(['op-audio']);
  const storedHead = rows.get('video_workspaces')!.get(id);
  const storedHistory = [...rows.get('video_workspace_history')!.values()];
  expect(storedHead).toMatchObject({
    formatVersion: 6,
    [ROW_REFERENCE_FIELD]: projectWorkspaceReferenceKeys(storedHead, storedHistory),
  });
  expect(storedHead).toHaveProperty(ROW_REFERENCE_FIELD, [
    `media:${id}`,
    'project-asset:baseline',
    'project-asset:redo',
  ]);
  for (const row of storedHistory) {
    expect(row).toHaveProperty(ROW_REFERENCE_FIELD, projectWorkspaceHistoryRowReferenceKeys(row));
  }
});

it('returns exact projection on format upgrade, warm format5 compaction, and corrupt redo refusal', async () => {
  const format5Base = workspace(0);
  const overflowOps: ReviewOperation[] = Array.from({ length: 50 }, (_, index) => ({
    id: `f5-op-${index}`,
    at: index + 1,
    target: 'annotation',
    before: null,
    after: { id: `f5-note-${index}`, text: `Note ${index}`, anchor: { kind: 'point', time: 1 } },
  }));
  const format5Seed: VideoWorkspace = {
    ...format5Base,
    formatVersion: 2,
    baseline: replayReviewHistory(
      [],
      0,
      format5Base.source,
      reviewAdvancedContentBaseline(format5Base.advanced)
    ),
    cursor: 49,
    history: overflowOps,
  };
  replaceLegacyWorkspaceFixture(rows, id, format5Seed);
  observed.parse.mockClear();
  observed.parseAdmitted.mockClear();
  observed.inspect.mockClear();
  const warm = await saveVideoWorkspaceSnapshotWithProjection({
    ...identity(format5Seed),
    expectedDraftRevision: null,
    workspace: format5Seed,
    draft: null,
  });
  expect(Object.keys(warm).sort()).toEqual(['document', 'snapshot']);
  expect(Object.keys(warm.snapshot).sort()).toEqual(['draft', 'workspace']);
  expect([
    observed.parse.mock.calls.length,
    observed.parseAdmitted.mock.calls.length,
    observed.inspect.mock.calls.length,
    observed.inspect.mock.calls[0]?.[1],
  ]).toEqual([1, 1, 1, 'transient']);
  expect(warm.snapshot.workspace.formatVersion).toBe(4);
  expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 6 });
  expect(warm.document).toEqual(
    replayReviewHistory(
      warm.snapshot.workspace.history,
      warm.snapshot.workspace.cursor,
      warm.snapshot.workspace.source,
      reviewDocumentBaseline(warm.snapshot.workspace)
    )
  );
  const overflowOp: ReviewOperation = {
    id: 'f5-op-50',
    at: 51,
    target: 'annotation',
    before: null,
    after: { id: 'f5-note-50', text: 'Note 50', anchor: { kind: 'point', time: 2 } },
  };
  observed.parse.mockClear();
  observed.parseAdmitted.mockClear();
  observed.inspect.mockClear();
  const compacted = await saveVideoWorkspaceSnapshotWithProjection({
    ...identity(warm.snapshot.workspace),
    expectedDraftRevision: null,
    workspace: {
      ...warm.snapshot.workspace,
      cursor: 50,
      history: [...warm.snapshot.workspace.history, overflowOp],
    },
    draft: null,
  });
  expect(Object.keys(compacted).sort()).toEqual(['document', 'snapshot']);
  expect(Object.keys(compacted.snapshot).sort()).toEqual(['draft', 'workspace']);
  expect([
    observed.parse.mock.calls.length,
    observed.parseAdmitted.mock.calls.length,
    observed.inspect.mock.calls.length,
    observed.inspect.mock.calls[0]?.[1],
  ]).toEqual([0, 1, 1, 'transient']);
  expect(compacted.snapshot.workspace.history).toHaveLength(50);
  expect(compacted.snapshot.workspace.cursor).toBe(49);
  expect(compacted.document).toEqual(
    replayReviewHistory(
      compacted.snapshot.workspace.history,
      compacted.snapshot.workspace.cursor,
      compacted.snapshot.workspace.source,
      reviewDocumentBaseline(compacted.snapshot.workspace)
    )
  );
  expect(await readVideoWorkspace(id)).toEqual(compacted.snapshot);

  const redoRow = rows.get('video_workspace_history')!.get(JSON.stringify([id, 51]));
  if (!isRecord(redoRow)) throw new Error('Missing stored redo row.');
  redoRow['operation'] = { id: 'bad-redo', target: 'unsupported' };
  const [corruptBefore, writesBeforeCorrupt] = [structuredClone(rows), observed.writes];
  await expect(
    saveVideoWorkspaceSnapshotWithProjection({
      ...identity(compacted.snapshot.workspace),
      expectedDraftRevision: null,
      workspace: compacted.snapshot.workspace,
      draft: null,
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(observed.writes).toBe(writesBeforeCorrupt);
  expect(rows).toEqual(corruptBefore);
});

it('falls back to parseReviewOperation only for unmatched redo-branch operations on warm format5 save', async () => {
  const base = workspace(3, 10);
  let before = reviewAdvancedContentBaseline(base.advanced);
  const compoundHistory: ReviewOperation[] = base.history.map((operation, index) => {
    if (operation.target !== 'advancedContent') throw new Error('Invalid compound fixture.');
    const after = {
      ...operation.after,
      text: {
        ...operation.after.text!,
        fragments: operation.after.text!.fragments.map((fragment, fragmentIndex) => ({
          ...fragment,
          text: `${fragment.text} branch-${index}-${fragmentIndex}`,
        })),
      },
    };
    const next = { ...operation, id: `branch-op-${index}`, before, after };
    before = after;
    return next;
  });
  const seed: VideoWorkspace = {
    ...base,
    formatVersion: 2,
    baseline: replayReviewHistory([], 0, base.source, reviewAdvancedContentBaseline(base.advanced)),
    cursor: 2,
    history: compoundHistory,
  };
  replaceLegacyWorkspaceFixture(rows, id, seed);
  const warm = await saveVideoWorkspaceSnapshot({
    ...identity(seed),
    expectedDraftRevision: null,
    workspace: seed,
    draft: null,
  });
  const branchOp: ReviewOperation = {
    id: 'branch-op-new',
    at: 10,
    target: 'annotation',
    before: null,
    after: { id: 'note-branch', text: 'New branch', anchor: { kind: 'point', time: 1 } },
  };
  observed.parseOperation.mockClear();
  observed.loadAdvancedContent.mockClear();
  const saved = await saveVideoWorkspaceSnapshot({
    ...identity(warm.workspace),
    expectedDraftRevision: null,
    workspace: {
      ...warm.workspace,
      cursor: 3,
      history: [...warm.workspace.history.slice(0, 2), branchOp],
    },
    draft: null,
  });
  const transientOperationIds = observed.parseOperation.mock.calls
    .filter(([, , lifetime]) => lifetime === 'transient')
    .map(([raw]) => (isRecord(raw) ? raw['id'] : null));
  expect(transientOperationIds).toEqual(['branch-op-2']);
  // Captured baseline (1) + fresh in-tx baseline (1) + unmatched redo op-2 before/after (2).
  expect(observed.loadAdvancedContent).toHaveBeenCalledTimes(4);
  expect(saved.workspace.history[0]).toBe(warm.workspace.history[0]);
  expect(saved.workspace.history[1]).toBe(warm.workspace.history[1]);
  expect(saved.workspace.history[2]).toEqual(branchOp);
});

// Exercise rollover and refusal with a small budget; actual defaults have browser capacity proof.
vi.mock('../../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 50, maxBytes: 8 * 1024 * 1024 }),
}));
