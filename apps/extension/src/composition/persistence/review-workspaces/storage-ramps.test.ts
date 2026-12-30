import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
  UNKNOWN_HISTORY_REFERENCES,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';
import {
  USAGE_REFERENCE_INDEX,
  USAGE_INDEX_MARKER,
  usageReferenceKey,
} from '../media-library/usage-index-keys';
import { sequenceBackupWorkspace, workspace } from './backup-restore.test-support';
import type { RampWorkspace, VideoWorkspace } from './contracts';
import { parseVideoWorkspace } from './parser';
import {
  commitWorkspacePointDelta,
  readWorkspaceEffectSnapshots,
  readWorkspacePointHead,
  readWorkspaceStorage,
  readWorkspaceStorageWithInspection,
  inspectStoredWorkspace,
  writeWorkspaceStorage,
  replaceRampWorkspaceStorage,
  replaceWorkspaceStorage,
} from './storage';
import {
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import { createReviewWorkspaceStoreFixture } from './store.test-support';

const heads = 'video_workspaces';
const history = 'video_workspace_history';
const stores = [heads, history];

function review(): VideoWorkspace {
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const sha256 = createHash('sha256').update(source).digest('hex');
  return {
    ...workspace,
    formatVersion: 4,
    source: { ...workspace.source, duration: 12 },
    project: { name: 'Review', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 } },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
    },
    effectSnapshots: [
      {
        id: 'effect:' + sha256,
        schemaVersion: 'sniptale.animation.v1',
        kind: 'standalone',
        documentId: readReviewAnnotationEffectDocument(source)!.id,
        sha256,
        source,
        retainedByteLength: new TextEncoder().encode(source).byteLength,
        assets: [],
      },
    ],
  };
}

function reviewWithRedo(input: VideoWorkspace): RampWorkspace {
  const ramp = {
    version: 1,
    mode: 'speed',
    curve: 'smooth',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    windowStart: 0,
    windowEnd: 2.45,
  } as const;
  const { effectSnapshots: _previous, ...model } = input;
  return {
    ...model,
    formatVersion: 6,
    revision: input.revision + 1,
    history: [
      {
        id: 'speed',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed',
          kind: 'speed',
          start: 2,
          end: 10,
          requestedStart: 2,
          requestedEnd: 10,
          rate: 4,
          audio: 'speed',
          ramp,
        },
      },
    ],
  };
}

it('replaces complete Review and Sequence snapshots with both indexes', async () => {
  const native = await openDB('complete-ramp-replacement', 1, {
    upgrade(db) {
      const head = db.createObjectStore(heads, { keyPath: 'aggregateId' });
      const rows = db.createObjectStore(history, { keyPath: ['aggregateId', 'ordinal'] });
      rows.createIndex('aggregateId', 'aggregateId');
      head.createIndex(USAGE_REFERENCE_INDEX, USAGE_REFERENCE_INDEX, { multiEntry: true });
      for (const store of [head, rows])
        store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
    },
  });
  const db = withIndexedRowProjections(native);
  try {
    for (const old of [review(), sequenceBackupWorkspace(0)]) {
      const { aggregateId: id, revision, cursor, updatedAt } = old;
      const writer = db.transaction(stores, 'readwrite');
      const rows = writer.objectStore(history);
      for (const row of workspaceStorageRows(old, 17)) await rows.put(row);
      const ack = {
        aggregateId: id,
        cursor,
        revision,
        updatedAt,
        historyStart: 17,
        historyLength: old.history.length,
        requestToken: 'old',
        draftRevision: null,
      };
      await writer.objectStore(heads).put({
        ...workspaceStorageHead(old, [USAGE_INDEX_MARKER], 17),
        lastDelta: { requestToken: 'old', requestDigest: 'a'.repeat(64), ack },
      });
      await writer.done;
      const sequence = old.formatVersion === 5;
      expect(await native.get(heads, id)).toMatchObject({
        formatVersion: sequence ? 8 : 7,
        lastDelta: { ack },
      });
      const next: RampWorkspace = sequence
        ? { ...old, formatVersion: 7, revision: revision + 1 }
        : reviewWithRedo(old);
      const tx = db.transaction(stores, 'readwrite');
      const saved = await replaceRampWorkspaceStorage(tx, next);
      await tx.done;
      const reader = db.transaction(stores, 'readonly');
      const stored = await readWorkspaceStorage(reader, id);
      const full = await readWorkspaceStorageWithInspection(reader, id, 'retained');
      expect((full.inspected ?? inspectStoredWorkspace(full.storage)).workspace).toEqual(saved);
      expect(await readWorkspaceEffectSnapshots(reader, id)).toBeNull();
      await reader.done;
      expect(parseVideoWorkspace(stored.logical)).toBeNull();
      expect(stored.head).toMatchObject({
        formatVersion: sequence ? 10 : 9,
        historyStart: 0,
        hasEffectSnapshotsRow: false,
      });
      expect(stored.head).not.toHaveProperty('lastDelta');
      expect(await native.getAllKeysFromIndex(history, 'aggregateId', id)).toEqual(
        (sequence ? [-1, 0, 1, 2] : [-1, 0, 1]).map((ordinal) => [id, ordinal])
      );
      const { inspected } = materializeAndInspectWorkspaceStorage(
        stored.head,
        stored.rows,
        readSpeedRamps
      );
      expect(inspected?.workspace).toEqual(saved);
      expect(saved).toMatchObject(next);
      for (const store of stores)
        expect(
          await native.countFromIndex(store, ROW_REFERENCE_INDEX, UNKNOWN_HISTORY_REFERENCES)
        ).toBe(0);
      expect(
        await native.getAllKeysFromIndex(
          heads,
          USAGE_REFERENCE_INDEX,
          usageReferenceKey('library-asset', 'recording:one')
        )
      ).toContain(id);
      if (sequence) {
        expect(
          await native.getAllKeysFromIndex(
            heads,
            ROW_REFERENCE_INDEX,
            rowReferenceKey('media', 'project-asset:two')
          )
        ).toEqual([id]);
        expect(
          await native.getAllKeysFromIndex(
            heads,
            USAGE_REFERENCE_INDEX,
            usageReferenceKey('library-asset', 'project-asset:two')
          )
        ).toEqual([]);
      }
    }
  } finally {
    native.close();
  }
});

it('rolls back row and head failures and retries the same snapshot', async () => {
  let failing = '';
  const fixture = createReviewWorkspaceStoreFixture((store) => store === failing);
  const old = review();
  const next = reviewWithRedo(old);
  const write = () => fixture.database.transaction(stores, 'readwrite');
  const seed = write();
  await replaceWorkspaceStorage(seed, old, []);
  await replaceWorkspaceStorage(seed, sequenceBackupWorkspace(1), []);
  await seed.done;
  const before = structuredClone(fixture.rows);
  const invalid = write();
  await expect(replaceRampWorkspaceStorage(invalid, { ...next, cursor: 9 })).rejects.toThrow();
  await invalid.done;
  expect(fixture.rows).toEqual(before);
  for (failing of [history, heads]) {
    const tx = write();
    await expect(replaceRampWorkspaceStorage(tx, next)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    tx.abort();
    await tx.done.catch(() => undefined);
    expect(fixture.rows).toEqual(before);
  }
  failing = '';
  const retry = write();
  await replaceRampWorkspaceStorage(retry, next);
  await retry.done;
  expect(fixture.rows.get(heads)!.get(old.aggregateId)).toMatchObject({ formatVersion: 9 });
  expect(fixture.rows.get(heads)!.get(sequenceBackupWorkspace(1).aggregateId)).toEqual(
    before.get(heads)!.get(sequenceBackupWorkspace(1).aggregateId)
  );
  const read = fixture.database.transaction(stores, 'readonly');
  const result = await readWorkspaceStorage(read, old.aggregateId);
  expect(result.rows).toHaveLength(3);
  expect(
    materializeAndInspectWorkspaceStorage(result.head, result.rows, readSpeedRamps).inspected
      ?.workspace
  ).toMatchObject(next);
  await read.done;
});

it('refuses legacy deltas against ramp storage without a projection adapter', async () => {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  for (const old of [review(), sequenceBackupWorkspace(0)]) {
    const id = old.aggregateId;
    const tx = fixture.database.transaction(stores, 'readwrite');
    await replaceRampWorkspaceStorage(
      tx,
      old.formatVersion === 5 ? { ...old, formatVersion: 7 } : reviewWithRedo(old)
    );
    await tx.done;
    const original = structuredClone(fixture.rows);
    const point = fixture.database.transaction(stores, 'readwrite');
    const handle = await readWorkspacePointHead(point, id);
    expect
      .soft(
        await commitWorkspacePointDelta(point, handle, {
          aggregateId: id,
          head: workspaceStorageHead(old, []),
          deleteOrdinals: [1],
          putRows: [],
        })
      )
      .toBe(false);
    await point.done;
    expect(fixture.rows).toEqual(original);
    const write = fixture.database.transaction(stores, 'readwrite');
    const storage = await readWorkspaceStorage(write, id);
    await expect
      .soft(
        writeWorkspaceStorage(write, {
          storage,
          previous: old,
          workspace: old,
          mode: 'cursor',
          usageReferenceKeys: [],
        })
      )
      .rejects.toThrow();
    await write.done;
    expect(fixture.rows).toEqual(original);
    const incomplete = fixture.database.transaction(stores, 'readwrite');
    await incomplete
      .objectStore(heads)
      .put({ aggregateId: id, formatVersion: old.formatVersion === 5 ? 10 : 9 });
    expect.soft(await readWorkspaceEffectSnapshots(incomplete, id)).toBeNull();
    incomplete.abort();
    await incomplete.done.catch(() => undefined);
  }
});
